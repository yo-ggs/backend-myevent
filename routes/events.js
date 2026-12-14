const express = require('express');
const fs = require('node:fs/promises');
const uid2 = require('uid2');
const uniqid = require('uniqid');

const mongoose = require('mongoose');

const getUserFromHeaders = require('../modules/auth');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Notification = require('../models/notifications');
const User = require('../models/users');
const cloudinary = require('../config/cloudinary');
const Publication = require('../models/publications');
const { getEventAccess, MANAGER_ROLES } = require('../modules/eventAccess');
const Message = require('../models/messages');
const geocodeAddress = require('../modules/geocode');

const router = express.Router();

// Nom d'un event : 32 caractères maximum (affiché sur 2 lignes de 16 dans l'app)
const TITLE_MAX = 32;

// Type personnalisé (« Autre ») : 30 caractères maximum, comme dans l'app
const CUSTOM_TYPE_MAX = 30;

// Lieu en texte libre (« Chez moi ») : 100 caractères maximum
const PLACE_MAX = 100;

// Vrai si c'est un texte non vide
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

// app.js ajoute le préfixe /api/events. Ici, '/' donne POST /api/events.
router.post('/', async (req, res) => {
  // 1. Retrouver le créateur grâce au token envoyé dans le header Authorization.
  const creator = await getUserFromHeaders(req.headers);

  if (!creator) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour créer un événement.',
    });
  }

  // address : adresse choisie dans les suggestions (géocodée → visible sur la carte)
  // place : lieu en texte libre (« Chez moi »), sans coordonnées
  const { title, date, type, format, address, place, onlineUrl, visibility, showGuestList } =
    req.body ?? {};

  // Le formulaire avec une photo peut envoyer 'true' ou 'false' en texte.
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    typeof date !== 'string' ||
    Number.isNaN(Date.parse(date)) ||
    typeof type !== 'string' ||
    !type.trim() ||
    type.trim().length > CUSTOM_TYPE_MAX ||
    !['inPerson', 'virtual'].includes(format) ||
    !['public', 'private'].includes(visibility) ||
    ![true, false, 'true', 'false'].includes(showGuestList)
  ) {
    return res.status(400).json({
      result: false,
      error: 'Vérifie les champs obligatoires de ton événement.',
    });
  }

  if (title.trim().length > TITLE_MAX) {
    return res.status(400).json({
      result: false,
      error: `Le nom ne doit pas dépasser ${TITLE_MAX} caractères.`,
    });
  }

  // Sur place : une adresse proposée OU un lieu en texte libre
  if (format === 'inPerson' && !isFilled(address) && !isFilled(place)) {
    return res.status(400).json({
      result: false,
      error: 'Indique une adresse ou un lieu pour un événement sur place.',
    });
  }
  if (format === 'inPerson' && !isFilled(address) && place.trim().length > PLACE_MAX) {
    return res.status(400).json({
      result: false,
      error: `Le lieu ne doit pas dépasser ${PLACE_MAX} caractères.`,
    });
  }

  if (format === 'virtual' && (typeof onlineUrl !== 'string' || !onlineUrl.trim())) {
    return res.status(400).json({
      result: false,
      error: 'Indique un lien pour un événement en ligne.',
    });
  }

  // 3. Récupérer la couverture facultative dans les fichiers du formulaire.
  const cover = req.files?.coverImage;

  if (cover && (Array.isArray(cover) || !cover.mimetype.startsWith('image/'))) {
    return res.status(400).json({
      result: false,
      error: 'Ajoute une seule image de couverture.',
    });
  }

  // On garde l’événement accessible dans le catch pour pouvoir le retirer
  // si la création de la ligne Participant échoue.
  let event;

  try {
    let location;

    // Chercher les coordonnées avant d’envoyer la couverture (seulement pour une adresse proposée).
    if (format === 'inPerson' && isFilled(address)) {
      const url = new URL('https://data.geopf.fr/geocodage/search');
      url.searchParams.set('q', address.trim());
      url.searchParams.set('limit', '1');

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
        console.error('Erreur géocodage', error.message);
        return res.status(502).json({
          result: false,
          error: 'Le service de recherche d’adresse est indisponible.',
        });
      }

      const match = data.features?.[0];
      const coordinates = match?.geometry?.coordinates;

      if (
        match?.geometry?.type !== 'Point' ||
        !Array.isArray(coordinates) ||
        coordinates.length !== 2 ||
        !coordinates.every(Number.isFinite)
      ) {
        return res.status(400).json({
          result: false,
          error: 'Adresse introuvable. Vérifie la rue et le code postal.',
        });
      }

      location = {
        address: match.properties?.label ?? address.trim(),
        postalCode: match.properties?.postcode,
        city: match.properties?.city,
        type: 'Point',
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
          resource_type: 'image',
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
      type: type.trim(),
      format,
      // Sur place : l'adresse géocodée (location) ou le lieu en texte libre (place)
      ...(format === 'inPerson'
        ? location
          ? { location }
          : { place: place.trim() }
        : { onlineUrl: onlineUrl.trim() }),
      visibility,
      // 'false' doit devenir le booléen false avant l’enregistrement.
      showGuestList: showGuestList === true || showGuestList === 'true',
      inviteToken: uid2(32),
      organiser: creator._id,
      coverImage,
    });

    // 5. Ajouter le créateur à la liste des participants de l’événement.
    await Participant.create({
      event: event._id,
      user: creator._id,
      role: 'organiser',
      status: 'accepted',
    });
  } catch (error) {
    if (event) {
      await Event.deleteOne({ _id: event._id }).catch(console.error);
    }

    console.error('Erreur création événement', error.message);
    return res.status(500).json({
      result: false,
      error: 'Impossible de créer l’événement.',
    });
  }

  // 6. Répondre 201 une fois l’événement et le participant enregistrés.
  return res.status(201).json({ result: true, event });
});

// Rôles qui ont le droit d'inviter (et de modifier l'event)
const ROLES_QUI_GERENT = ['organiser', 'coorganiser'];
const EVENT_FINISHED_MESSAGE = 'Cet événement est terminé.';

function isEventFinished(event) {
  return event?.date != null && new Date(event.date).getTime() <= Date.now();
}

/* Inviter des users : crée leurs lignes participants (status = invited) et leur envoie une notification.
   Le routeur est monté sur /events dans app.js : ce chemin donne donc POST /events/:id/invite */
router.post('/:id/invite', async (req, res) => {
  try {
    // 1. Qui fait la demande ? (header Authorization: Bearer <token>)
    const inviter = await getUserFromHeaders(req.headers);
    if (!inviter) {
      return res.status(401).json({ result: false, error: 'Non connecté.' });
    }

    // 2. L'event existe-t-il ? (isValidObjectId évite un crash si l'id est mal formé)
    const eventId = req.params.id;
    const event = mongoose.isValidObjectId(eventId) ? await Event.findById(eventId) : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Event introuvable.' });
    }

    // 3. L'inviteur a-t-il le droit ? On cherche SA ligne dans participants pour cet event.
    // status "accepted" : un coorganisateur doit d'abord avoir accepté son rôle avant de pouvoir agir
    const inviterParticipation = await Participant.findOne({
      event: event._id,
      user: inviter._id,
      status: 'accepted',
    });
    if (!inviterParticipation || !ROLES_QUI_GERENT.includes(inviterParticipation.role)) {
      return res.status(403).json({
        result: false,
        error: "Seuls l'organisateur et les coorganisateurs peuvent inviter.",
      });
    }

    if (isEventFinished(event)) {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    // 4. La liste des users à inviter : un tableau d'ids, non vide
    const { userIds } = req.body ?? {};
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        result: false,
        error: "userIds doit être un tableau d'ids non vide.",
      });
    }

    // On garde les ids valides, sans doublon, et sans l'inviteur lui-même
    const idsDemandes = [...new Set(userIds.map(String))].filter(
      (id) => mongoose.isValidObjectId(id) && id !== String(inviter._id),
    );

    // On ne garde que les users qui existent vraiment en base
    const usersTrouves = await User.find({ _id: { $in: idsDemandes } }).select('_id');
    const idsExistants = usersTrouves.map((user) => String(user._id));

    // 5. On retire ceux qui ont déjà une ligne participants pour cet event (invité, accepté ou refusé)
    const dejaLa = await Participant.find({
      event: event._id,
      user: { $in: idsExistants },
    }).select('user');
    const alreadyParticipants = dejaLa.map((participant) => String(participant.user));
    const aInviter = idsExistants.filter((id) => !alreadyParticipants.includes(id));

    // 6. Création des lignes participants : invité, en attente de réponse
    await Participant.insertMany(
      aInviter.map((userId) => ({
        event: event._id,
        user: userId,
        role: 'guest',
        status: 'invited',
        invitedBy: inviter._id,
      })),
    );

    // 7. Une notification « invitation » pour chaque nouvel invité
    await Notification.insertMany(
      aInviter.map((userId) => ({
        recipient: userId,
        sender: inviter._id,
        event: event._id,
        type: 'invitation',
      })),
    );

    return res.json({ result: true, invited: aInviter, alreadyParticipants });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Liste des participants d'un event (écran 04c : savoir qui est déjà invité).
   Réservée à ceux qui peuvent inviter : la règle showGuestList des guests n'est pas concernée. */
router.get('/:id/participants', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Non connecté.' });
    }

    const eventId = req.params.id;
    const event = mongoose.isValidObjectId(eventId) ? await Event.findById(eventId) : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Event introuvable.' });
    }

    // Qui peut voir la liste (écran « Les invités » et écran Inviter) :
    // - organiser, coorganiser (rôle accepté) : toujours
    // - les autres participants, quel que soit leur statut : seulement si l'organisateur l'a laissée visible
    const me = await Participant.findOne({ event: event._id, user: user._id });
    const isManager = me?.status === 'accepted' && ROLES_QUI_GERENT.includes(me.role);
    if (!me || (!isManager && !event.showGuestList)) {
      return res.status(403).json({
        result: false,
        error: "Tu n'as pas accès à la liste des invités de cet événement.",
      });
    }

    const participants = await Participant.find({ event: event._id })
      .populate('user', 'firstname lastname avatar') // jamais email, token, password
      .select('user role status coorganiserRequest organiserRequest');

    return res.json({ result: true, participants });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* ---------- Coorganisateurs (écran « Coorganisateur ») ----------
   - l'organisateur envoie des demandes de coorganisation, retire un coorganisateur,
     annule une demande, et peut transmettre son rôle à un coorganisateur
   - un coorganisateur (admin) ne peut ni ajouter ni retirer un autre coorganisateur :
     il peut seulement se retirer lui-même (il redevient invité)
   - la personne qui reçoit une demande choisit dans ses notifs :
     invité + coorganisateur, invité seulement, ou refuser les deux */

// La ligne participants du user connecté pour cet event, si son invitation est acceptée
const findMyParticipation = (event, user) =>
  Participant.findOne({ event: event._id, user: user._id, status: 'accepted' });

// Vérifie le user connecté et l'event. Renvoie { user, event } ou envoie l'erreur (et renvoie null).
async function loadUserAndEvent(req, res) {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    res.status(401).json({ result: false, error: 'Non connecté.' });
    return null;
  }
  const event = mongoose.isValidObjectId(req.params.id)
    ? await Event.findById(req.params.id)
    : null;
  if (!event) {
    res.status(404).json({ result: false, error: 'Event introuvable.' });
    return null;
  }
  return { user, event };
}

/* Demande « devenir organisateur » envoyée à un coorganisateur (successor = sa ligne participants).
   kind : 'transfer' (l'organisateur deviendra coorganisateur) ou 'leave' (il quittera l'event).
   Rien ne change tant que le coorganisateur n'a pas accepté (PUT /:id/organiser-request).
   Renvoie false si une demande est déjà en attente pour cet event. */
async function sendOrganiserRequest(event, organiserId, successor, kind) {
  const alreadyPending = await Participant.exists({
    event: event._id,
    organiserRequest: { $ne: null },
  });
  if (alreadyPending) return false;

  successor.organiserRequest = kind;
  await successor.save();
  await Notification.create({
    recipient: successor.user,
    sender: organiserId,
    event: event._id,
    type: 'organiserRequest',
  });
  return true;
}

const PENDING_ORGANISER_REQUEST =
  'Une demande pour devenir organisateur est déjà en attente : attends la réponse du coorganisateur.';

/* Transmettre le rôle d'organisateur à un coorganisateur : envoie une demande.
   Seul l'organisateur le peut ; s'il est accepté, il devient coorganisateur. Seul rôle accepté : « organiser ». */
router.put('/:id/participants/:userId/role', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;
    const { userId } = req.params;

    if (req.body?.role !== 'organiser') {
      return res.status(400).json({
        result: false,
        error:
          'Rôle invalide : utilise les demandes de coorganisation pour nommer un coorganisateur.',
      });
    }

    const me = await findMyParticipation(event, user);
    if (!me || me.role !== 'organiser') {
      return res
        .status(403)
        .json({ result: false, error: "Seul l'organisateur peut transmettre son rôle." });
    }

    const target = mongoose.isValidObjectId(userId)
      ? await Participant.findOne({ event: event._id, user: userId, status: 'accepted' })
      : null;
    if (!target) {
      return res.status(404).json({ result: false, error: 'Participant introuvable.' });
    }
    if (target.role !== 'coorganiser') {
      return res.status(400).json({
        result: false,
        error: "Le rôle d'organisateur se transmet à un coorganisateur.",
      });
    }

    if (!(await sendOrganiserRequest(event, user._id, target, 'transfer'))) {
      return res.status(409).json({ result: false, error: PENDING_ORGANISER_REQUEST });
    }
    return res.json({ result: true, requested: true });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Annuler la demande « devenir organisateur » en attente (organisateur seulement).
   La demande est effacée et sa notification disparaît chez le coorganisateur. */
router.delete('/:id/organiser-request', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;

    const me = await findMyParticipation(event, user);
    if (!me || me.role !== 'organiser') {
      return res
        .status(403)
        .json({ result: false, error: "Seul l'organisateur peut annuler sa demande." });
    }

    const target = await Participant.findOne({
      event: event._id,
      organiserRequest: { $ne: null },
    });
    if (!target) {
      return res
        .status(404)
        .json({ result: false, error: 'Aucune demande pour devenir organisateur en attente.' });
    }

    target.organiserRequest = null;
    await target.save();
    await Notification.deleteMany({
      recipient: target.user,
      event: event._id,
      type: 'organiserRequest',
    });
    return res.json({ result: true });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Répondre à une demande « devenir organisateur » (le coorganisateur qui l'a reçue).
   Body : { accept: true | false }
   - true  → il devient organisateur (et events.organiser) ; l'ancien organisateur devient
             coorganisateur ('transfer') ou quitte l'event ('leave'), et reçoit « organiserRequestAccepted »
   - false → la demande est effacée ; l'organisateur reçoit « organiserRequestDeclined » */
router.put('/:id/organiser-request', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;

    const { accept } = req.body ?? {};
    if (typeof accept !== 'boolean') {
      return res.status(400).json({ result: false, error: 'accept doit valoir true ou false.' });
    }

    const me = await Participant.findOne({ event: event._id, user: user._id });
    if (!me?.organiserRequest) {
      return res
        .status(404)
        .json({ result: false, error: 'Aucune demande pour devenir organisateur en attente.' });
    }

    const kind = me.organiserRequest;
    const oldOrganiser = await Participant.findOne({ event: event._id, role: 'organiser' });
    me.organiserRequest = null;

    if (!accept) {
      await me.save();
      if (oldOrganiser) {
        await Notification.create({
          recipient: oldOrganiser.user,
          sender: user._id,
          event: event._id,
          type: 'organiserRequestDeclined',
        });
      }
      return res.json({ result: true, role: me.role });
    }

    me.role = 'organiser';
    await me.save();
    // Le nouvel organisateur devient aussi l'organisateur de l'event (il pourra le supprimer)
    await Event.updateOne({ _id: event._id }, { organiser: me.user });

    if (oldOrganiser) {
      if (kind === 'leave') {
        await Participant.deleteOne({ _id: oldOrganiser._id });
      } else {
        oldOrganiser.role = 'coorganiser';
        await oldOrganiser.save();
      }
      await Notification.create({
        recipient: oldOrganiser.user,
        sender: user._id,
        event: event._id,
        type: 'organiserRequestAccepted',
      });
    }

    return res.json({ result: true, role: me.role });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Envoyer des demandes de coorganisation (organisateur seulement).
   Body : { userIds: [...] }. Pour chaque user :
   - déjà organisateur ou coorganisateur → ignoré (alreadyCoorganisers)
   - demande déjà en attente → ignoré (alreadyRequested)
   - déjà invité ou participant → on ajoute la demande à sa ligne participants
   - pas encore invité → on l'invite (guest, invited) avec la demande
   Chaque nouvelle demande crée une notification « coorganiserRequest ». */
router.post('/:id/coorganisers', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;

    const me = await findMyParticipation(event, user);
    if (!me || me.role !== 'organiser') {
      return res.status(403).json({
        result: false,
        error: "Seul l'organisateur peut ajouter des coorganisateurs.",
      });
    }

    if (isEventFinished(event)) {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    const { userIds } = req.body ?? {};
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res
        .status(400)
        .json({ result: false, error: "userIds doit être un tableau d'ids non vide." });
    }

    // Ids valides, sans doublon, sans l'organisateur lui-même, et qui existent en base
    const ids = [...new Set(userIds.map(String))].filter(
      (id) => mongoose.isValidObjectId(id) && id !== String(user._id),
    );
    const existingUsers = await User.find({ _id: { $in: ids } }).select('_id');

    const requested = [];
    const alreadyCoorganisers = [];
    const alreadyRequested = [];

    for (const { _id: userId } of existingUsers) {
      const participation = await Participant.findOne({ event: event._id, user: userId });

      if (participation && ['organiser', 'coorganiser'].includes(participation.role)) {
        alreadyCoorganisers.push(String(userId));
        continue;
      }
      if (participation?.coorganiserRequest) {
        alreadyRequested.push(String(userId));
        continue;
      }

      if (participation) {
        participation.coorganiserRequest = true;
        // Une invitation refusée ne compte pas : la personne est réinvitée avec la demande
        participation.statusBeforeRequest =
          participation.status === 'declined' ? null : participation.status;
        // Invitation sans réponse : la demande la remplace, sa notif disparaît
        if (participation.status === 'invited') {
          await Notification.deleteMany({
            recipient: userId,
            event: event._id,
            type: 'invitation',
          });
        }
        if (participation.status === 'declined') participation.status = 'invited';
        await participation.save();
      } else {
        await Participant.create({
          event: event._id,
          user: userId,
          role: 'guest',
          status: 'invited',
          invitedBy: user._id,
          coorganiserRequest: true,
        });
      }

      await Notification.create({
        recipient: userId,
        sender: user._id,
        event: event._id,
        type: 'coorganiserRequest',
      });
      requested.push(String(userId));
    }

    return res.json({ result: true, requested, alreadyCoorganisers, alreadyRequested });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Retirer un coorganisateur ou annuler une demande.
   - l'organisateur retire un coorganisateur (il redevient invité) ou annule une demande en attente
     (si la personne n'avait pas encore répondu à l'invitation, l'invitation est annulée aussi)
   - un coorganisateur peut seulement se retirer lui-même (il redevient invité) */
router.delete('/:id/coorganisers/:userId', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;
    const { userId } = req.params;

    const me = await findMyParticipation(event, user);
    if (!me || !['organiser', 'coorganiser'].includes(me.role)) {
      return res.status(403).json({
        result: false,
        error: "Seuls l'organisateur et les coorganisateurs peuvent faire ça.",
      });
    }

    const isMe = String(user._id) === String(userId);
    if (me.role === 'coorganiser' && !isMe) {
      return res.status(403).json({
        result: false,
        error: 'Un coorganisateur peut seulement se retirer lui-même.',
      });
    }

    const target = mongoose.isValidObjectId(userId)
      ? await Participant.findOne({ event: event._id, user: userId })
      : null;
    if (!target) {
      return res.status(404).json({ result: false, error: 'Participant introuvable.' });
    }
    if (target.role === 'organiser') {
      return res.status(403).json({
        result: false,
        error: "L'organisateur ne peut pas être retiré : il peut transmettre son rôle.",
      });
    }

    // Coorganisateur → redevient invité (sa demande « devenir organisateur » en attente tombe)
    if (target.role === 'coorganiser') {
      target.role = 'guest';
      target.organiserRequest = null;
      await target.save();
      return res.json({ result: true, participant: { user: target.user, role: target.role } });
    }

    // Demande en attente → annulée. L'invitation aussi si elle est venue avec la demande
    // et que la personne n'a pas encore répondu. Invitée avant la demande : elle retrouve
    // son invitation et sa notif (supprimée quand la demande l'a remplacée).
    if (target.coorganiserRequest) {
      await Notification.deleteMany({
        recipient: target.user,
        event: event._id,
        type: 'coorganiserRequest',
      });
      if (target.status === 'invited' && target.statusBeforeRequest !== 'invited') {
        await Participant.deleteOne({ _id: target._id });
        return res.json({ result: true, participant: null });
      }
      if (target.status === 'invited' && target.statusBeforeRequest === 'invited') {
        await Notification.create({
          recipient: target.user,
          sender: user._id,
          event: event._id,
          type: 'invitation',
        });
      }
      target.coorganiserRequest = false;
      await target.save();
      return res.json({ result: true, participant: { user: target.user, role: target.role } });
    }

    return res
      .status(400)
      .json({ result: false, error: "Ce participant n'est pas coorganisateur." });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Répondre à une demande de coorganisation (la personne qui l'a reçue).
   Body : { choice } :
   - 'both'    → invité + coorganisateur (invitation acceptée, rôle admin)
   - 'guest'   → invité seulement (invitation acceptée, rôle guest)
   - 'decline' → refuse les deux : si l'invitation n'était pas encore acceptée, elle est supprimée
                 (une invitation sans réponse est remplacée par la demande) ;
                 si la personne participait déjà, elle reste invitée
   Invitation déjà acceptée avant la demande (statusBeforeRequest 'accepted') :
   l'app ne propose que 'both' (« Coorganisateur ») et 'decline'. */
const COORGANISER_CHOICES = ['both', 'guest', 'decline'];

router.put('/:id/coorganiser-request', async (req, res) => {
  try {
    const loaded = await loadUserAndEvent(req, res);
    if (!loaded) return;
    const { user, event } = loaded;

    const { choice } = req.body ?? {};
    if (!COORGANISER_CHOICES.includes(choice)) {
      return res.status(400).json({ result: false, error: 'Choix invalide.' });
    }

    const participation = await Participant.findOne({ event: event._id, user: user._id });
    if (!participation?.coorganiserRequest) {
      return res
        .status(404)
        .json({ result: false, error: 'Aucune demande de coorganisation en attente.' });
    }

    const wasAccepted = participation.status === 'accepted';

    if (choice === 'decline') {
      // Pas encore accepté : refuser retire tout (la demande remplaçait l'invitation)
      if (!wasAccepted) {
        await Participant.deleteOne({ _id: participation._id });
        return res.json({ result: true, role: null, status: null });
      }
      participation.coorganiserRequest = false;
      await participation.save();
      return res.json({ result: true, role: participation.role, status: participation.status });
    }

    if (isEventFinished(event)) {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    participation.coorganiserRequest = false;
    participation.status = 'accepted';
    if (choice === 'both') participation.role = 'coorganiser';
    await participation.save();

    // Nouvelle participation : l'organisateur est prévenu (comme quand un invité accepte)
    if (!wasAccepted && String(event.organiser) !== String(user._id)) {
      await Notification.create({
        recipient: event.organiser,
        sender: user._id,
        event: event._id,
        type: 'joined',
      });
    }

    return res.json({ result: true, role: participation.role, status: participation.status });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});
// notif accept ou decline
router.put('/:id/participation', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour répondre à une invitation.',
    });
  }

  const { id } = req.params;
  const { status } = req.body ?? {};

  if (!/^[a-f0-9]{24}$/i.test(id)) {
    return res.status(400).json({
      result: false,
      error: 'Identifiant d’événement invalide.',
    });
  }

  if (status !== 'accepted' && status !== 'declined') {
    return res.status(400).json({
      result: false,
      error: 'Le statut doit être accepted ou declined.',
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

      if (status === 'accepted') {
        const event = await Event.findById(id).select('date').session(session);
        if (isEventFinished(event)) return 'finished';
      }

      participant.status = status;
      await participant.save({ session });

      if (status === 'accepted') {
        // Récupérer les organisateurs de l’événement et exclure l’expéditeur.
        const recipients = await Participant.distinct('user', {
          event: id,
          role: 'organiser',
          user: { $ne: user._id },
        }).session(session);

        if (recipients.length > 0) {
          await Notification.insertMany(
            recipients.map((recipient) => ({
              recipient,
              sender: user._id,
              event: id,
              type: 'joined',
            })),
            { session },
          );
        }
      }

      return participant;
    });

    if (participant === 'finished') {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    if (!participant) {
      return res.status(404).json({
        result: false,
        error: 'Aucune participation trouvée pour cet événement.',
      });
    }

    return res.json({ result: true, participant });
  } catch (error) {
    console.error('Erreur mise à jour participation', error.message);
    return res.status(500).json({
      result: false,
      error: 'Impossible de modifier la participation.',
    });
  }
});

// ⚠️ GET /me doit rester AVANT GET /:id : sinon Express prend « me » pour un id d'event (404).
//En tant qu'utilisateur je peux voir ma page d'accueil
router.get('/me', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour consulter tes événements.',
    });
  }

  // Inclure aussi les invitations qui attendent une réponse.
  const participations = await Participant.find({
    user: user._id,
    status: { $in: ['invited', 'accepted'] },
  })
    .select('event role status')
    .populate({
      path: 'event',
      select: 'title date format location place onlineUrl organiser coverImage.url',
      populate: {
        path: 'organiser',
        select: 'firstname lastname',
      },
    })
    .lean();

  // Après populate, la date se trouve dans chaque événement.
  // Une référence à un événement supprimé peut donner event: null.
  const events = participations
    .filter(({ event }) => event != null)
    .map(({ event, role, status }) => ({ ...event, myRole: role, myStatus: status }))
    .sort((a, b) => {
      const firstDate = a.date?.getTime() ?? Infinity;
      const secondDate = b.date?.getTime() ?? Infinity;
      return firstDate - secondDate;
    });

  return res.json({ result: true, events });
});

function escapeExploreSearch(value) {
  return value.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
}

function exploreDistanceMeters(origin, [longitude, latitude]) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(latitude - origin.latitude);
  const longitudeDelta = radians(longitude - origin.longitude);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(origin.latitude)) *
      Math.cos(radians(latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.sqrt(Math.min(1, a))));
}

// Explorer : 6 valeurs au plus par filtre (type=concert&type=apero, city=Lyon&city=Paris,
// dateFrom=…&dateTo=…&dateFrom=…&dateTo=… pour plusieurs plages de dates)
const EXPLORE_MAX_VALUES = 6;

// Lister les événements visibles dans Explorer, avec un filtre facultatif par titre.
// type, city et les plages de dates peuvent être répétés : dans un même filtre les valeurs
// s'additionnent (Lyon OU Paris), et les filtres se combinent entre eux (type ET ville ET date).
router.get('/explore', async (req, res) => {
  try {
    const { q, lat, lng } = req.query;
    // une valeur → [valeur] ; plusieurs (paramètre répété) → tableau ; absent → []
    const list = (value) => [value ?? []].flat();
    const types = list(req.query.type);
    const cities = list(req.query.city);
    const dateFroms = list(req.query.dateFrom);
    const dateTos = list(req.query.dateTo);
    const values = [q, lat, lng, ...types, ...cities, ...dateFroms, ...dateTos];
    if (
      [types, cities, dateFroms].some((values) => values.length > EXPLORE_MAX_VALUES) ||
      values.some(
        (value) => value !== undefined && (typeof value !== 'string' || value.length > 100),
      )
    ) {
      return res.status(400).json({ result: false, error: 'Filtres Explorer invalides.' });
    }

    // Plages de dates : un début et une fin par plage, le début avant la fin
    const ranges = dateFroms.map((from, index) => ({
      start: new Date(from),
      end: new Date(dateTos[index]),
    }));
    if (dateFroms.length !== dateTos.length || ranges.some(({ start, end }) => !(start < end))) {
      return res.status(400).json({ result: false, error: 'Dates de recherche invalides.' });
    }

    const hasOrigin = lat !== undefined || lng !== undefined;
    const latitude = lat?.trim() ? Number(lat) : NaN;
    const longitude = lng?.trim() ? Number(lng) : NaN;
    if (hasOrigin && (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180))) {
      return res.status(400).json({ result: false, error: 'Coordonnées invalides.' });
    }
    const origin = hasOrigin ? { latitude, longitude } : null;

    const user = await getUserFromHeaders(req.headers);
    const visibleEvents = [{ visibility: 'public' }];

    if (user) {
      const invitedEventIds = await Participant.distinct('event', {
        user: user._id,
        status: { $in: ['invited', 'accepted'] },
      });
      visibleEvents.push({ visibility: 'private', _id: { $in: invitedEventIds } });
    }

    const filters = { $or: visibleEvents, date: { $gt: new Date() }, $and: [] };
    if (q?.trim()) {
      const match = { $regex: escapeExploreSearch(q.trim()), $options: 'i' };
      filters.$and.push({ $or: [{ title: match }, { type: { ...match, $nin: TYPES } }] });
    }
    // Types : l'un des types choisis ; « autre » = tout type qui n'est pas dans la liste
    const selectedTypes = types.map((value) => value.trim()).filter(Boolean);
    if (selectedTypes.length) {
      const knownTypes = selectedTypes.filter((value) => value !== 'autre');
      const typeConditions = [];
      if (knownTypes.length) typeConditions.push({ type: { $in: knownTypes } });
      if (selectedTypes.includes('autre')) {
        typeConditions.push({ type: { $nin: TYPES.filter((value) => value !== 'autre') } });
      }
      filters.$and.push({ $or: typeConditions });
    }
    // Villes : l'une des villes choisies (nom exact, sans tenir compte des majuscules)
    const selectedCities = cities.map((value) => value.trim()).filter(Boolean);
    if (selectedCities.length) {
      filters['location.city'] = {
        $in: selectedCities.map((name) => new RegExp('^' + escapeExploreSearch(name) + '$', 'i')),
      };
    }
    // Dates : dans l'une des plages choisies
    if (ranges.length) {
      filters.$and.push({
        $or: ranges.map(({ start, end }) => ({ date: { $gte: start, $lt: end } })),
      });
    }
    if (!filters.$and.length) delete filters.$and; // MongoDB refuse un $and vide
    if (origin) {
      filters.location = {
        $near: {
          $geometry: { type: 'Point', coordinates: [origin.longitude, origin.latitude] },
        },
      };
    }

    const query = Event.find(filters).select(
      'title type date format location place visibility coverImage.url',
    );
    if (!origin) query.sort({ date: 1 });
    const events = await query.lean();
    const counts = await Participant.aggregate([
      { $match: { event: { $in: events.map(({ _id }) => _id) }, status: 'accepted' } },
      { $group: { _id: '$event', count: { $sum: 1 } } },
    ]);
    const countByEvent = new Map(counts.map(({ _id, count }) => [String(_id), count]));

    return res.json({
      result: true,
      events: events.map((event) => ({
        ...event,
        participantsCount: countByEvent.get(String(event._id)) ?? 0,
        distanceMeters:
          origin && event.location?.coordinates?.length === 2
            ? exploreDistanceMeters(origin, event.location.coordinates)
            : null,
      })),
    });
  } catch (error) {
    console.error('Erreur Explorer :', error.message);
    return res.status(500).json({ result: false, error: 'Impossible de charger les événements.' });
  }
});

/* Détail d'un event (écran 5a) : GET /events/:id
   - event public : visible par tous, même sans compte ; event privé : participants (invité ou accepté) seulement
   - renvoie l'organisateur (populate), les participants acceptés si showGuestList = true
     (les gestionnaires les voient toujours), le rôle du user connecté et la dernière publication */
router.get('/:id', async (req, res) => {
  try {
    // Le token est facultatif : sans token, user = null (visiteur d'un event public)
    const user = await getUserFromHeaders(req.headers);
    const access = await getEventAccess(req.params.id, user);
    if (access.error) {
      return res.status(access.error.status).json({ result: false, error: access.error.message });
    }

    const { event, myRole, myStatus } = access;
    const isManager = MANAGER_ROLES.includes(myRole);

    await event.populate('organiser', 'firstname lastname avatar');

    // Participants acceptés, du plus ancien au plus récent (l'organisateur en premier)
    const accepted = await Participant.find({ event: event._id, status: 'accepted' })
      .sort({ createdAt: 1 })
      .select('user role')
      .populate('user', 'firstname lastname avatar');

    // La liste est masquée aux invités si l'organisateur l'a cachée ; les gestionnaires la voient toujours
    const participants = event.showGuestList || isManager ? accepted : null;

    const lastPublication = await Publication.findOne({ event: event._id })
      .sort({ createdAt: -1 })
      .populate('author', 'firstname lastname avatar');

    // Le token d'invitation ne sert qu'aux gestionnaires : on ne l'envoie pas aux autres
    const eventData = event.toObject();
    if (!isManager) delete eventData.inviteToken;

    return res.json({
      result: true,
      event: eventData,
      isFinished: isEventFinished(event),
      myRole,
      myStatus,
      participants,
      participantsCount: accepted.length,
      lastPublication,
    });
  } catch (error) {
    console.error('Erreur détail event', error.message);
    return res.status(500).json({ result: false, error: "Impossible de charger l'événement." });
  }
});

/* Supprimer un event : DELETE /events/:id — réservé au créateur (event.organiser).
   Supprime aussi tout ce qui est lié : participants, publications, messages, notifications,
   et les images Cloudinary (couverture + photos des posts). */
router.delete('/:id', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res
        .status(401)
        .json({ result: false, error: 'Tu dois être connecté pour supprimer un événement.' });
    }

    const event = mongoose.isValidObjectId(req.params.id)
      ? await Event.findById(req.params.id)
      : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Événement introuvable.' });
    }

    if (String(event.organiser) !== String(user._id)) {
      return res
        .status(403)
        .json({ result: false, error: "Seul le créateur de l'événement peut le supprimer." });
    }

    // Images à supprimer sur Cloudinary : la couverture + les photos de tous les posts de l'event
    const publications = await Publication.find({ event: event._id }).select('post.media');
    const images = [
      ...(event.coverImage?.publicId ? [event.coverImage] : []),
      ...publications.flatMap((p) => p.post?.media ?? []),
    ];

    // Suppression en base : l'event et tout ce qui le référence
    await Promise.all([
      Participant.deleteMany({ event: event._id }),
      Publication.deleteMany({ event: event._id }),
      Message.deleteMany({ event: event._id }),
      Notification.deleteMany({ event: event._id }),
    ]);
    await Event.deleteOne({ _id: event._id });

    // Cloudinary : allSettled, un échec d'image ne bloque pas la suppression de l'event
    const results = await Promise.allSettled(
      images.map((m) =>
        m.resourceType === 'video'
          ? cloudinary.uploader.destroy(m.publicId, { resource_type: 'video' })
          : cloudinary.uploader.destroy(m.publicId),
      ),
    );
    results
      .filter((r) => r.status === 'rejected')
      .forEach((r) => console.error('Erreur suppression Cloudinary', r.reason?.message));

    return res.json({ result: true });
  } catch (error) {
    console.error('Erreur suppression événement', error.message);
    return res.status(500).json({ result: false, error: "Impossible de supprimer l'événement." });
  }
});

// Valeurs acceptées (mêmes listes que le modèle events)
const TYPES = ['anniv', 'mariage', 'apero', 'concert', 'autre'];
const VISIBILITIES = ['public', 'private'];

/* Modifier un event : PUT /events/:id (écran 04b « Personnaliser mon event »)
   Champs modifiables : title, date, type, description, visibility, address (en personne) ou onlineUrl (en ligne),
   et la couverture (fichier "coverImage"). Seuls les champs envoyés sont modifiés.
   Réservé à l'organisateur et aux coorganisateurs (invitation acceptée). */
router.put('/:id', async (req, res) => {
  try {
    // 1. Qui modifie ?
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res
        .status(401)
        .json({ result: false, error: 'Tu dois être connecté pour modifier un événement.' });
    }

    // 2. L'event existe-t-il ?
    const event = mongoose.isValidObjectId(req.params.id)
      ? await Event.findById(req.params.id)
      : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Événement introuvable.' });
    }

    // 3. A-t-il le droit ? (sa ligne participants, invitation acceptée)
    const participation = await Participant.findOne({
      event: event._id,
      user: user._id,
      status: 'accepted',
    });
    if (!MANAGER_ROLES.includes(participation?.role)) {
      return res.status(403).json({
        result: false,
        error: "Seuls l'organisateur et les coorganisateurs peuvent modifier l'événement.",
      });
    }

    // 4. Vérifier les champs envoyés (un champ absent n'est pas modifié)
    const { title, date, type, description, visibility, address, place, onlineUrl, showGuestList } =
      req.body ?? {};
    const invalid = (error) => res.status(400).json({ result: false, error });

    if (title !== undefined && (typeof title !== 'string' || !title.trim()))
      return invalid('Le nom ne peut pas être vide.');
    if (title !== undefined && title.trim().length > TITLE_MAX)
      return invalid(`Le nom ne doit pas dépasser ${TITLE_MAX} caractères.`);
    if (date !== undefined && (typeof date !== 'string' || Number.isNaN(Date.parse(date))))
      return invalid('Date invalide.');
    if (
      type !== undefined &&
      (typeof type !== 'string' || !type.trim() || type.trim().length > CUSTOM_TYPE_MAX)
    )
      return invalid('Type d’événement invalide.');
    if (visibility !== undefined && !VISIBILITIES.includes(visibility))
      return invalid('Visibilité invalide.');
    // envoyé en JSON (true / false) ou dans un formulaire ('true' / 'false')
    if (showGuestList !== undefined && ![true, false, 'true', 'false'].includes(showGuestList))
      return invalid('showGuestList doit valoir true ou false.');
    if (
      description !== undefined &&
      (typeof description !== 'string' || description.length > 1000)
    ) {
      return invalid('Description invalide (1000 caractères maximum).');
    }
    if (address !== undefined) {
      if (event.format !== 'inPerson')
        return invalid('Cet événement est en ligne : modifie son lien, pas son adresse.');
      if (typeof address !== 'string' || !address.trim()) return invalid('Indique une adresse.');
    }
    if (place !== undefined) {
      if (event.format !== 'inPerson')
        return invalid('Cet événement est en ligne : modifie son lien, pas son lieu.');
      if (!isFilled(place)) return invalid('Indique un lieu.');
      if (place.trim().length > PLACE_MAX)
        return invalid(`Le lieu ne doit pas dépasser ${PLACE_MAX} caractères.`);
    }

    if (onlineUrl !== undefined) {
      if (event.format !== 'virtual')
        return invalid('Cet événement est sur place : modifie son adresse, pas son lien.');
      if (typeof onlineUrl !== 'string' || !/^https?:\/\/\S+$/i.test(onlineUrl.trim()))
        return invalid('Lien invalide (https://…).');
    }

    const cover = req.files?.coverImage;
    if (cover && (Array.isArray(cover) || !cover.mimetype.startsWith('image/'))) {
      return invalid('Ajoute une seule image de couverture.');
    }

    // 5. Nouvelle adresse : on cherche ses coordonnées avant de modifier quoi que ce soit
    if (address !== undefined) {
      const geo = await geocodeAddress(address);
      if (geo.error)
        return res.status(geo.error.status).json({ result: false, error: geo.error.message });
      event.location = geo.location;
      event.place = undefined; // l'adresse remplace le lieu en texte libre
    } else if (place !== undefined) {
      // Lieu en texte libre : plus de coordonnées (l'event quitte la carte)
      event.place = place.trim();
      event.location = undefined;
    }

    // 6. Nouvelle couverture : on l'envoie sur Cloudinary (l'ancienne sera supprimée après l'enregistrement)
    const oldCover = cover ? event.coverImage : null;
    if (cover) {
      const coverPath = `./tmp/${uniqid()}.jpg`;
      try {
        await cover.mv(coverPath);
        const image = await cloudinary.uploader.upload(coverPath, { resource_type: 'image' });
        event.coverImage = { url: image.secure_url, publicId: image.public_id };
      } finally {
        await fs.unlink(coverPath).catch(() => {});
      }
    }

    // 7. Les autres champs
    if (title !== undefined) event.title = title.trim();
    if (date !== undefined) event.date = new Date(date);
    if (type !== undefined) event.type = type;
    if (visibility !== undefined) event.visibility = visibility;
    if (showGuestList !== undefined)
      event.showGuestList = showGuestList === true || showGuestList === 'true';
    if (description !== undefined) event.description = description.trim();
    if (onlineUrl !== undefined) event.onlineUrl = onlineUrl.trim();

    await event.save();

    // 8. L'ancienne couverture n'est supprimée qu'une fois la nouvelle enregistrée
    if (oldCover?.publicId) {
      await cloudinary.uploader.destroy(oldCover.publicId).catch((error) => {
        console.error('Erreur suppression ancienne couverture', error.message);
      });
    }

    await event.populate('organiser', 'firstname lastname avatar');
    return res.json({ result: true, event });
  } catch (error) {
    console.error('Erreur modification événement', error.message);
    return res.status(500).json({ result: false, error: "Impossible de modifier l'événement." });
  }
});

/* Quitter un event : DELETE /events/:id/participation
   « Quitter l'événement » (écran 5a) ou « Refuser » une invitation (Notifications) :
   on ne fait plus partie de l'event, la ligne participants est supprimée (un event privé n'est plus visible).
   L'organisateur ne peut pas quitter son propre event : il doit le supprimer. */
router.delete('/:id/participation', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res
        .status(401)
        .json({ result: false, error: 'Tu dois être connecté pour quitter un événement.' });
    }

    const event = mongoose.isValidObjectId(req.params.id)
      ? await Event.findById(req.params.id)
      : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Événement introuvable.' });
    }

    const participation = await Participant.findOne({ event: event._id, user: user._id });
    if (!participation) {
      return res
        .status(404)
        .json({ result: false, error: 'Tu ne fais pas partie de cet événement.' });
    }
    if (participation.role === 'organiser') {
      // L'organisateur part seulement s'il transmet son rôle à un coorganisateur :
      // on lui envoie une demande, et l'organisateur quitte quand elle est acceptée
      const { newOrganiserId } = req.body ?? {};
      if (!newOrganiserId) {
        return res.status(403).json({
          result: false,
          error:
            "Pour quitter l'événement, transmets d'abord ton rôle à un coorganisateur (ou supprime l'événement).",
        });
      }
      const successor = mongoose.isValidObjectId(newOrganiserId)
        ? await Participant.findOne({
            event: event._id,
            user: newOrganiserId,
            role: 'coorganiser',
            status: 'accepted',
          })
        : null;
      if (!successor) {
        return res.status(400).json({
          result: false,
          error: "Le rôle d'organisateur se transmet à un coorganisateur de l'événement.",
        });
      }
      if (!(await sendOrganiserRequest(event, user._id, successor, 'leave'))) {
        return res.status(409).json({ result: false, error: PENDING_ORGANISER_REQUEST });
      }
      return res.json({ result: true, requested: true });
    }

    // Un coorganisateur qui part : sa demande « devenir organisateur » en attente tombe avec sa ligne
    await Participant.deleteOne({ _id: participation._id });
    return res.json({ result: true });
  } catch (error) {
    console.error('Erreur quitter événement', error.message);
    return res.status(500).json({ result: false, error: "Impossible de quitter l'événement." });
  }
});

/* Rejoindre un event avec son lien d'invitation (lien partagé depuis l'écran « Inviter »).
   Le user devient invité (guest, invited), puis choisit lui-même s'il participe.
   Marche aussi pour un event privé : avoir le lien, c'est être invité. */
router.post('/join/:inviteToken', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Non connecté.' });
    }

    const event = await Event.findOne({ inviteToken: req.params.inviteToken });
    if (!event) {
      return res.status(404).json({ result: false, error: "Ce lien d'invitation n'est pas valide." });
    }
    if (isEventFinished(event)) {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    const participant = await Participant.findOne({ event: event._id, user: user._id });
    if (!participant) {
      // 1re fois : ajouté en invité
      await Participant.create({
        event: event._id,
        user: user._id,
        role: 'guest',
        status: 'invited',
      });
    } else if (participant.status === 'declined') {
      // il avait refusé : il peut choisir à nouveau
      participant.status = 'invited';
      await participant.save();
    }
    // déjà invité ou participant (ou organisateur) : rien à changer

    return res.json({ result: true, eventId: event._id });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

/* Rejoindre un event public (contrat : docs/api.md).
   Crée une ligne participants : invité (guest), invitation acceptée. Prévient l'organisateur. */
router.post('/:id/join', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Non connecté.' });
    }

    const eventId = req.params.id;
    const event = mongoose.isValidObjectId(eventId) ? await Event.findById(eventId) : null;
    if (!event) {
      return res.status(404).json({ result: false, error: 'Event introuvable.' });
    }

    // Un event privé se rejoint seulement sur invitation
    if (event.visibility === 'private') {
      return res
        .status(403)
        .json({ result: false, error: 'Cet event est privé : il faut une invitation.' });
    }

    if (isEventFinished(event)) {
      return res.status(409).json({ result: false, error: EVENT_FINISHED_MESSAGE });
    }

    // Déjà une ligne participants (invité, accepté ou refusé) → 409
    const existing = await Participant.findOne({ event: event._id, user: user._id });
    if (existing) {
      return res.status(409).json({ result: false, error: 'Tu participes déjà à cet event.' });
    }

    await Participant.create({
      event: event._id,
      user: user._id,
      role: 'guest',
      status: 'accepted',
    });

    // Notification « joined » pour l'organisateur (comme quand un invité accepte)
    if (String(event.organiser) !== String(user._id)) {
      await Notification.create({
        recipient: event.organiser,
        sender: user._id,
        event: event._id,
        type: 'joined',
      });
    }

    return res.json({ result: true });
  } catch (error) {
    return res.status(500).json({ result: false, error: error.message });
  }
});

module.exports = router;
