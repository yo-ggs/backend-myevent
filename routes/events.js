const express = require("express");
const fs = require("node:fs/promises");
const uid2 = require("uid2");
const uniqid = require("uniqid");

const mongoose = require("mongoose");

const getUserFromHeaders = require("../modules/auth");
const Event = require("../models/events");
const Participant = require("../models/participants");
const Notification = require("../models/notifications");
const User = require("../models/users");
const cloudinary = require("../config/cloudinary");

const router = express.Router();

// app.js ajoute le préfixe /api/events. Ici, '/' donne POST /api/events.
router.post("/", async (req, res) => {
  // 1. Retrouver le créateur grâce au token envoyé dans le header Authorization.
  const creator = await getUserFromHeaders(req.headers);

  if (!creator) {
    return res.status(401).json({
      result: false,
      error: "Tu dois être connecté pour créer un événement.",
    });
  }

  // 2. Récupérer les champs texte. La date contient aussi l’heure.
  const {
    title,
    date,
    type,
    format,
    address,
    onlineUrl,
    visibility,
    showGuestList,
  } = req.body ?? {};

  // Le formulaire avec une photo peut envoyer 'true' ou 'false' en texte.
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof date !== "string" ||
    Number.isNaN(Date.parse(date)) ||
    !["anniv", "mariage", "apero", "concert", "autre"].includes(type) ||
    !["inPerson", "virtual"].includes(format) ||
    !["public", "private"].includes(visibility) ||
    ![true, false, "true", "false"].includes(showGuestList)
  ) {
    return res.status(400).json({
      result: false,
      error: "Vérifie les champs obligatoires de ton événement.",
    });
  }

  // Le format détermine si on attend une adresse ou un lien.
  if (
    format === "inPerson" &&
    (typeof address !== "string" || !address.trim())
  ) {
    return res.status(400).json({
      result: false,
      error: "Indique une adresse pour un événement sur place.",
    });
  }

  if (
    format === "virtual" &&
    (typeof onlineUrl !== "string" || !onlineUrl.trim())
  ) {
    return res.status(400).json({
      result: false,
      error: "Indique un lien pour un événement en ligne.",
    });
  }

  // 3. Récupérer la couverture facultative dans les fichiers du formulaire.
  const cover = req.files?.coverImage;

  if (cover && (Array.isArray(cover) || !cover.mimetype.startsWith("image/"))) {
    return res.status(400).json({
      result: false,
      error: "Ajoute une seule image de couverture.",
    });
  }

  // On garde l’événement accessible dans le catch pour pouvoir le retirer
  // si la création de la ligne Participant échoue.
  let event;

  try {
    let location;

    // Chercher les coordonnées avant d’envoyer la couverture.
    if (format === "inPerson") {
      const url = new URL("https://data.geopf.fr/geocodage/search");
      url.searchParams.set("q", address.trim());
      url.searchParams.set("limit", "1");

      let data;
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
          throw new Error(`Géocodage HTTP ${response.status}`);
        }
        data = await response.json();
      } catch (error) {
        console.error("Erreur géocodage", error.message);
        return res.status(502).json({
          result: false,
          error: "Le service de recherche d’adresse est indisponible.",
        });
      }

      const match = data.features?.[0];
      const coordinates = match?.geometry?.coordinates;

      if (
        match?.geometry?.type !== "Point" ||
        !Array.isArray(coordinates) ||
        coordinates.length !== 2 ||
        !coordinates.every(Number.isFinite)
      ) {
        return res.status(400).json({
          result: false,
          error: "Adresse introuvable. Vérifie la rue et le code postal.",
        });
      }

      location = {
        address: match.properties?.label ?? address.trim(),
        postalCode: match.properties?.postcode,
        city: match.properties?.city,
        type: "Point",
        coordinates,
      };
    }

    let coverImage;

    if (cover) {
      // uniqid donne un nom unique à la copie temporaire sur le serveur.
      const coverPath = `./tmp/${uniqid()}.jpg`;

      try {
        await cover.mv(coverPath);

        const image = await cloudinary.uploader.upload(coverPath, {
          resource_type: "image",
        });

        // MongoDB garde l’URL et l’identifiant Cloudinary de la photo.
        coverImage = {
          url: image.secure_url,
          publicId: image.public_id,
        };
      } finally {
        // Supprime la copie locale même si l’upload échoue.
        await fs.unlink(coverPath).catch(() => {});
      }
    }

    // 4. Enregistrer l’événement avec son créateur et son token d’invitation.
    event = await Event.create({
      title: title.trim(),
      date: new Date(date),
      type,
      format,
      ...(format === "inPerson"
        ? { location }
        : { onlineUrl: onlineUrl.trim() }),
      visibility,
      // 'false' doit devenir le booléen false avant l’enregistrement.
      showGuestList: showGuestList === true || showGuestList === "true",
      inviteToken: uid2(32),
      organiser: creator._id,
      coverImage,
    });

    // 5. Ajouter le créateur à la liste des participants de l’événement.
    await Participant.create({
      event: event._id,
      user: creator._id,
      role: "organiser",
      status: "accepted",
    });
  } catch (error) {
    if (event) {
      await Event.deleteOne({ _id: event._id }).catch(console.error);
    }

    console.error("Erreur création événement", error.message);
    return res.status(500).json({
      result: false,
      error: "Impossible de créer l’événement.",
    });
  }

  // 6. Répondre 201 une fois l’événement et le participant enregistrés.
  return res.status(201).json({ result: true, event });
});

// Rôles qui ont le droit d'inviter (et de modifier l'event)
const ROLES_QUI_GERENT = ["organiser", "admin", "editor"];

/* Inviter des users : crée leurs lignes participants (status = invited) et leur envoie une notification.
   Le routeur est monté sur /events dans app.js : ce chemin donne donc POST /events/:id/invite */
router.post("/:id/invite", async (req, res) => {
  try {
    // 1. Qui fait la demande ? (header Authorization: Bearer <token>)
    const inviter = await getUserFromHeaders(req.headers);
    if (!inviter) {
      return res.status(401).json({ result: false, error: "Non connecté." });
    }

    // 2. L'event existe-t-il ? (isValidObjectId évite un crash si l'id est mal formé)
    const eventId = req.params.id;
    const event = mongoose.isValidObjectId(eventId)
      ? await Event.findById(eventId)
      : null;
    if (!event) {
      return res
        .status(404)
        .json({ result: false, error: "Event introuvable." });
    }

    // 3. L'inviteur a-t-il le droit ? On cherche SA ligne dans participants pour cet event.
    // status "accepted" : un éditeur ou un admin doit d'abord avoir accepté son rôle avant de pouvoir agir
    const inviterParticipation = await Participant.findOne({
      event: event._id,
      user: inviter._id,
      status: "accepted",
    });
    if (
      !inviterParticipation ||
      !ROLES_QUI_GERENT.includes(inviterParticipation.role)
    ) {
      return res.status(403).json({
        result: false,
        error:
          "Seuls l'organisateur, les admins et les éditeurs peuvent inviter.",
      });
    }

    // 4. La liste des users à inviter : un tableau d'ids, non vide
    const { userIds } = req.body ?? {};
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res
        .status(400)
        .json({
          result: false,
          error: "userIds doit être un tableau d'ids non vide.",
        });
    }

    // On garde les ids valides, sans doublon, et sans l'inviteur lui-même
    const idsDemandes = [...new Set(userIds.map(String))].filter(
      (id) => mongoose.isValidObjectId(id) && id !== String(inviter._id),
    );

    // On ne garde que les users qui existent vraiment en base
    const usersTrouves = await User.find({ _id: { $in: idsDemandes } }).select(
      "_id",
    );
    const idsExistants = usersTrouves.map((user) => String(user._id));

    // 5. On retire ceux qui ont déjà une ligne participants pour cet event (invité, accepté ou refusé)
    const dejaLa = await Participant.find({
      event: event._id,
      user: { $in: idsExistants },
    }).select("user");
    const alreadyParticipants = dejaLa.map((participant) =>
      String(participant.user),
    );
    const aInviter = idsExistants.filter(
      (id) => !alreadyParticipants.includes(id),
    );

    // 6. Création des lignes participants : invité, en attente de réponse
    await Participant.insertMany(
      aInviter.map((userId) => ({
        event: event._id,
        user: userId,
        role: "guest",
        status: "invited",
        invitedBy: inviter._id,
      })),
    );

    // 7. Une notification « invitation » pour chaque nouvel invité
    await Notification.insertMany(
      aInviter.map((userId) => ({
        recipient: userId,
        sender: inviter._id,
        event: event._id,
        type: "invitation",
      })),
    );

    return res.json({ result: true, invited: aInviter, alreadyParticipants });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Liste des participants d'un event (écran 04c : savoir qui est déjà invité).
   Réservée à ceux qui peuvent inviter : la règle showGuestList des guests n'est pas concernée. */
router.get("/:id/participants", async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: "Non connecté." });
    }

    const eventId = req.params.id;
    const event = mongoose.isValidObjectId(eventId)
      ? await Event.findById(eventId)
      : null;
    if (!event) {
      return res
        .status(404)
        .json({ result: false, error: "Event introuvable." });
    }

    // Même règle que pour inviter : organiser, admin ou editor, rôle accepté
    const me = await Participant.findOne({
      event: event._id,
      user: user._id,
      status: "accepted",
    });
    if (!me || !ROLES_QUI_GERENT.includes(me.role)) {
      return res.status(403).json({
        result: false,
        error:
          "Seuls l'organisateur, les admins et les éditeurs peuvent voir la liste.",
      });
    }

    const participants = await Participant.find({ event: event._id })
      .populate("user", "firstname lastname avatar") // jamais email, token, password
      .select("user role status");

    return res.json({ result: true, participants });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

// notif accept ou decline
router.put("/:id/participation", async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: "Tu dois être connecté pour répondre à une invitation.",
    });
  }

  const { id } = req.params;
  const { status } = req.body ?? {};

  if (!/^[a-f0-9]{24}$/i.test(id)) {
    return res.status(400).json({
      result: false,
      error: "Identifiant d’événement invalide.",
    });
  }

  if (status !== "accepted" && status !== "declined") {
    return res.status(400).json({
      result: false,
      error: "Le statut doit être accepted ou declined.",
    });
  }

  try {
    const participant = await Participant.db.transaction(async (session) => {
      // Chercher uniquement la participation de l’utilisateur connecté.
      const participant = await Participant.findOne({
        event: id,
        user: user._id,
      }).session(session);

      // Si le statut est déjà le même, il n’y a rien à enregistrer.
      if (!participant || participant.status === status) {
        return participant;
      }

      participant.status = status;
      await participant.save({ session });

      if (status === "accepted") {
        // Récupérer les organisateurs de l’événement et exclure l’expéditeur.
        const recipients = await Participant.distinct("user", {
          event: id,
          role: "organiser",
          user: { $ne: user._id },
        }).session(session);

        if (recipients.length > 0) {
          await Notification.insertMany(
            recipients.map((recipient) => ({
              recipient,
              sender: user._id,
              event: id,
              type: "joined",
            })),
            { session },
          );
        }
      }

      return participant;
    });

    if (!participant) {
      return res.status(404).json({
        result: false,
        error: "Aucune participation trouvée pour cet événement.",
      });
    }

    return res.json({ result: true, participant });
  } catch (error) {
    console.error("Erreur mise à jour participation", error.message);
    return res.status(500).json({
      result: false,
      error: "Impossible de modifier la participation.",
    });
  }
});

//En tant qu'utilisateur je peux voir ma page d'accueil
router.get("/me", async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: "Tu dois être connecté pour consulter tes événements.",
    });
  }

  // Retrouver les événements où ma participation est acceptée.
  const participations = await Participant.find({
    user: user._id,
    status: "accepted",
  })
    .select("event")
    .populate({
      path: "event",
      select: "title date format location onlineUrl organiser",
      populate: {
        path: "organiser",
        select: "firstname lastname",
      },
    })
    .lean();

  // Après populate, la date se trouve dans chaque événement.
  // Une référence à un événement supprimé peut donner event: null.
  const events = participations
    .map(({ event }) => event)
    .filter((event) => event != null)
    .sort((a, b) => {
      const firstDate = a.date?.getTime() ?? Infinity;
      const secondDate = b.date?.getTime() ?? Infinity;
      return firstDate - secondDate;
    });

  return res.json({ result: true, events });
});

module.exports = router;
