const express = require('express');
const fs = require('node:fs/promises');
const uid2 = require('uid2');
const uniqid = require('uniqid');

const getUserFromHeaders = require('../modules/auth');
const Event = require('../models/events');
const Participant = require('../models/participants');
const cloudinary = require('../config/cloudinary');

const router = express.Router();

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
    typeof title !== 'string' ||
    !title.trim() ||
    typeof date !== 'string' ||
    Number.isNaN(Date.parse(date)) ||
    !['anniv', 'mariage', 'apero', 'concert', 'autre'].includes(type) ||
    !['inPerson', 'virtual'].includes(format) ||
    !['public', 'private'].includes(visibility) ||
    ![true, false, 'true', 'false'].includes(showGuestList)
  ) {
    return res.status(400).json({
      result: false,
      error: 'Vérifie les champs obligatoires de ton événement.',
    });
  }

  // Le format détermine si on attend une adresse ou un lien.
  if (format === 'inPerson' && (typeof address !== 'string' || !address.trim())) {
    return res.status(400).json({
      result: false,
      error: 'Indique une adresse pour un événement sur place.',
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

    // Chercher les coordonnées avant d’envoyer la couverture.
    if (format === 'inPerson') {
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
      format,
      ...(format === 'inPerson' ? { location } : { onlineUrl: onlineUrl.trim() }),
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

module.exports = router;