// Publications d'un event (écran 5a) :
//   POST   /events/:id/publications   publier un post (organiser, coorganiser)
//   GET    /events/:id/publications   fil de l'event, du plus récent au plus ancien
//   PUT    /publications/:id          modifier son post (texte, lien, photos) — auteur uniquement
//   DELETE /publications/:id          supprimer une publication et ses images Cloudinary
//   PUT    /publications/:id/pin      épingler / désépingler un post (un seul par event)
//   PUT    /publications/:id/vote     voter à un sondage, changer ou retirer son vote
// Ce routeur est monté sur "/" dans app.js : les chemins ci-dessous sont donc complets.
const express = require('express');
const mongoose = require('mongoose');

const getUserFromHeaders = require('../modules/auth');
const { getEventAccess, MANAGER_ROLES } = require('../modules/eventAccess');
const Publication = require('../models/publications');
const Participant = require('../models/participants');
const cloudinary = require('../config/cloudinary');

const router = express.Router();

const MAX_PHOTOS = 4; // même limite que le formulaire du front
// Sondages : mêmes limites que la fenêtre « Nouveau sondage » du front
const POLL_QUESTION_MAX = 120;
const POLL_OPTION_MAX = 60;
const POLL_OPTIONS_MIN = 2;
const POLL_OPTIONS_MAX = 20;
const AUTHOR_FIELDS = 'firstname lastname avatar'; // champs du user renvoyés avec une publication

/* Publier un post ou un compte à rebours dans un event.
   Les photos sont d'abord envoyées par le front à POST /api/upload : on reçoit ici leur { url, publicId }. */
router.post('/events/:id/publications', async (req, res) => {
  try {
    // 1. Qui publie ?
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Tu dois être connecté pour publier.' });
    }

    // 2. L'event existe-t-il, et le user y a-t-il accès ?
    const access = await getEventAccess(req.params.id, user);
    if (access.error) {
      return res.status(access.error.status).json({ result: false, error: access.error.message });
    }

    // 3. Seuls l'organisateur, les coorganisateurs (invitation acceptée) publient
    if (!MANAGER_ROLES.includes(access.myRole)) {
      return res.status(403).json({
        result: false,
        error: "Seuls l'organisateur et les coorganisateurs peuvent publier.",
      });
    }

    const { kind, post, countdownText } = req.body ?? {};
    if (kind === 'countdown') {
      const target = access.event.date ? new Date(access.event.date) : null;
      if (!target || !(target.getTime() > Date.now())) {
        return res.status(400).json({
          result: false,
          error: 'La date de début de l’événement doit être dans le futur.',
        });
      }
      if (countdownText !== undefined && (typeof countdownText !== 'string' || countdownText.trim().length > 120)) {
        return res.status(400).json({ result: false, error: 'Le texte doit faire 120 caractères maximum.' });
      }
      const publication = await Publication.create({
        event: access.event._id,
        author: user._id,
        kind,
        countdownTo: target,
        countdownText: countdownText?.trim() || undefined,
      });
      await publication.populate('author', AUTHOR_FIELDS);
      return res.status(201).json({ result: true, publication });
    }

    if (kind === 'poll') {
      const { poll } = req.body;
      const question = typeof poll?.question === 'string' ? poll.question.trim() : '';
      if (!question || question.length > POLL_QUESTION_MAX) {
        return res.status(400).json({
          result: false,
          error: `La question est obligatoire (${POLL_QUESTION_MAX} caractères maximum).`,
        });
      }
      const rawOptions = poll.options;
      const labels = Array.isArray(rawOptions)
        ? rawOptions.map((o) => (typeof o?.label === 'string' ? o.label.trim() : ''))
        : [];
      const optionsOk =
        labels.length >= POLL_OPTIONS_MIN &&
        labels.length <= POLL_OPTIONS_MAX &&
        labels.every((l) => l && l.length <= POLL_OPTION_MAX) &&
        new Set(labels.map((l) => l.toLowerCase())).size === labels.length;
      if (!optionsOk) {
        return res.status(400).json({
          result: false,
          error: `De ${POLL_OPTIONS_MIN} à ${POLL_OPTIONS_MAX} options différentes, ${POLL_OPTION_MAX} caractères maximum.`,
        });
      }
      if (poll.multipleChoice !== undefined && typeof poll.multipleChoice !== 'boolean') {
        return res
          .status(400)
          .json({ result: false, error: 'multipleChoice doit valoir true ou false.' });
      }
      let closesAt;
      if (poll.closesAt !== undefined && poll.closesAt !== null) {
        closesAt = typeof poll.closesAt === 'string' ? new Date(poll.closesAt) : null;
        if (!closesAt || !(closesAt.getTime() > Date.now())) {
          return res
            .status(400)
            .json({ result: false, error: 'Choisis une date de clôture dans le futur.' });
        }
      }
      const publication = await Publication.create({
        event: access.event._id,
        author: user._id,
        kind,
        poll: {
          question,
          options: labels.map((label) => ({ label })),
          multipleChoice: poll.multipleChoice === true,
          closesAt,
        },
      });
      await publication.populate('author', AUTHOR_FIELDS);
      return res.status(201).json({ result: true, publication });
    }

    if (kind !== 'post') {
      return res.status(400).json({ result: false, error: 'Type de publication invalide.' });
    }

    // 5. Contenu du post : du texte OU au moins une photo (un lien seul ne suffit pas)
    const content = typeof post?.content === 'string' ? post.content.trim() : '';
    const url = typeof post?.url === 'string' ? post.url.trim() : '';
    const media = post?.media ?? [];

    if (url && !/^https?:\/\/\S+$/i.test(url)) {
      return res
        .status(400)
        .json({ result: false, error: 'Le lien doit commencer par http:// ou https://.' });
    }

    // Les photos doivent venir de NOTRE compte Cloudinary (envoyées par POST /api/upload)
    const cloudinaryPrefix = `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/`;
    const mediaOk =
      Array.isArray(media) &&
      media.length <= MAX_PHOTOS &&
      media.every(
        (m) =>
          typeof m?.url === 'string' &&
          m.url.startsWith(cloudinaryPrefix) &&
          typeof m?.publicId === 'string' &&
          m.publicId,
      );
    if (!mediaOk) {
      return res
        .status(400)
        .json({ result: false, error: `Photos invalides (${MAX_PHOTOS} maximum).` });
    }

    if (!content && media.length === 0) {
      return res
        .status(400)
        .json({ result: false, error: 'Écris un message ou ajoute au moins une photo.' });
    }

    // 6. Enregistrement (on ne garde que les champs connus du sous-document media)
    const publication = await Publication.create({
      event: access.event._id,
      author: user._id,
      kind: 'post',
      post: {
        content: content || undefined,
        url: url || undefined,
        media: media.map(({ url: mediaUrl, publicId, resourceType, width, height }) => ({
          url: mediaUrl,
          publicId,
          resourceType,
          width,
          height,
        })),
      },
    });
    await publication.populate('author', AUTHOR_FIELDS);

    return res.status(201).json({ result: true, publication });
  } catch (error) {
    console.error('Erreur publication', error.message);
    return res.status(500).json({ result: false, error: 'Impossible de publier.' });
  }
});

/* Fil des publications d'un event, du plus récent au plus ancien.
   Même contrôle d'accès que GET /events/:id (event privé → participants seulement). */
router.get('/events/:id/publications', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers); // peut être null : un event public est visible sans compte
    const access = await getEventAccess(req.params.id, user);
    if (access.error) {
      return res.status(access.error.status).json({ result: false, error: access.error.message });
    }

    const publications = await Publication.find({ event: access.event._id })
      .sort({ createdAt: -1 })
      .populate('author', AUTHOR_FIELDS)
      .populate('post.comments.author', AUTHOR_FIELDS);

    return res.json({ result: true, publications });
  } catch (error) {
    console.error('Erreur fil des publications', error.message);
    return res
      .status(500)
      .json({ result: false, error: 'Impossible de charger les publications.' });
  }
});

/* Supprimer une publication : l'auteur, ou l'organisateur de l'event (modération).
   Les images Cloudinary du post sont supprimées aussi. */
router.delete('/publications/:id', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res
        .status(401)
        .json({ result: false, error: 'Tu dois être connecté pour supprimer.' });
    }

    const publication = mongoose.isValidObjectId(req.params.id)
      ? await Publication.findById(req.params.id)
      : null;
    if (!publication) {
      return res.status(404).json({ result: false, error: 'Publication introuvable.' });
    }

    const isAuthor = String(publication.author) === String(user._id);
    const participation = await Participant.findOne({
      event: publication.event,
      user: user._id,
      status: 'accepted',
    });
    const isOrganiser = participation?.role === 'organiser';

    if (!isAuthor && !isOrganiser) {
      return res.status(403).json({
        result: false,
        error: "Seul l'auteur ou l'organisateur peut supprimer cette publication.",
      });
    }

    await Publication.deleteOne({ _id: publication._id });

    // Supprime les images sur Cloudinary. allSettled : un échec Cloudinary ne bloque pas la suppression.
    const media = publication.post?.media ?? [];
    const results = await Promise.allSettled(
      media.map((m) =>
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
    console.error('Erreur suppression publication', error.message);
    return res
      .status(500)
      .json({ result: false, error: 'Impossible de supprimer la publication.' });
  }
});

/* Épingler / désépingler un post : PUT /publications/:id/pin  (body : { pinned: true | false })
   Réservé à l'organisateur, aux coorganisateurs de l'event (invitation acceptée).
   Un seul post épinglé par event : en épingler un désépingle les autres. */
router.put('/publications/:id/pin', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Tu dois être connecté pour épingler.' });
    }

    const publication = mongoose.isValidObjectId(req.params.id)
      ? await Publication.findById(req.params.id)
      : null;
    if (!publication) {
      return res.status(404).json({ result: false, error: 'Publication introuvable.' });
    }

    const participation = await Participant.findOne({
      event: publication.event,
      user: user._id,
      status: 'accepted',
    });
    if (!MANAGER_ROLES.includes(participation?.role)) {
      return res.status(403).json({
        result: false,
        error: "Seuls l'organisateur et les coorganisateurs peuvent épingler.",
      });
    }

    const { pinned } = req.body ?? {};
    if (typeof pinned !== 'boolean') {
      return res.status(400).json({ result: false, error: 'pinned doit valoir true ou false.' });
    }
    if (publication.kind !== 'post') {
      return res.status(400).json({ result: false, error: 'Seul un post peut être épinglé.' });
    }

    // Épingler : on désépingle d'abord les autres publications de cet event
    if (pinned) {
      await Publication.updateMany(
        { event: publication.event, _id: { $ne: publication._id }, pinned: true },
        { pinned: false },
      );
    }
    publication.pinned = pinned;
    await publication.save();
    await publication.populate('author', AUTHOR_FIELDS);

    return res.json({ result: true, publication });
  } catch (error) {
    console.error('Erreur épinglage', error.message);
    return res.status(500).json({ result: false, error: "Impossible d'épingler la publication." });
  }
});

/* Modifier son post : PUT /publications/:id  (body : { post: { content, url, media } }, comme à la création)
   Réservé à l'auteur. Les photos absentes du nouveau tableau media sont supprimées de Cloudinary.
   Les nouvelles photos sont d'abord envoyées par le front à POST /api/upload. */
router.put('/publications/:id', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Tu dois être connecté pour modifier.' });
    }

    const publication = mongoose.isValidObjectId(req.params.id)
      ? await Publication.findById(req.params.id)
      : null;
    if (!publication) {
      return res.status(404).json({ result: false, error: 'Publication introuvable.' });
    }
    if (String(publication.author) !== String(user._id)) {
      return res
        .status(403)
        .json({ result: false, error: "Seul l'auteur peut modifier cette publication." });
    }
    if (publication.kind !== 'post') {
      return res.status(400).json({ result: false, error: 'Seul un post peut être modifié.' });
    }

    // Mêmes règles qu'à la création
    const post = req.body?.post;
    const content = typeof post?.content === 'string' ? post.content.trim() : '';
    const url = typeof post?.url === 'string' ? post.url.trim() : '';
    const media = post?.media ?? [];

    if (url && !/^https?:\/\/\S+$/i.test(url)) {
      return res
        .status(400)
        .json({ result: false, error: 'Le lien doit commencer par http:// ou https://.' });
    }

    const cloudinaryPrefix = `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/`;
    const mediaOk =
      Array.isArray(media) &&
      media.length <= MAX_PHOTOS &&
      media.every(
        (m) =>
          typeof m?.url === 'string' &&
          m.url.startsWith(cloudinaryPrefix) &&
          typeof m?.publicId === 'string' &&
          m.publicId,
      );
    if (!mediaOk) {
      return res
        .status(400)
        .json({ result: false, error: `Photos invalides (${MAX_PHOTOS} maximum).` });
    }

    if (!content && media.length === 0) {
      return res
        .status(400)
        .json({ result: false, error: 'Écris un message ou ajoute au moins une photo.' });
    }

    // Photos retirées : celles d'avant qui ne sont plus dans le nouveau tableau
    const keptIds = media.map((m) => m.publicId);
    const removed = (publication.post?.media ?? []).filter((m) => !keptIds.includes(m.publicId));

    publication.post.content = content || undefined;
    publication.post.url = url || undefined;
    publication.post.media = media.map(
      ({ url: mediaUrl, publicId, resourceType, width, height }) => ({
        url: mediaUrl,
        publicId,
        resourceType,
        width,
        height,
      }),
    );
    await publication.save();
    await publication.populate('author', AUTHOR_FIELDS);

    // Supprime les photos retirées sur Cloudinary. allSettled : un échec ne bloque pas la modification.
    const results = await Promise.allSettled(
      removed.map((m) =>
        m.resourceType === 'video'
          ? cloudinary.uploader.destroy(m.publicId, { resource_type: 'video' })
          : cloudinary.uploader.destroy(m.publicId),
      ),
    );
    results
      .filter((r) => r.status === 'rejected')
      .forEach((r) => console.error('Erreur suppression Cloudinary', r.reason?.message));

    return res.json({ result: true, publication });
  } catch (error) {
    console.error('Erreur modification publication', error.message);
    return res.status(500).json({ result: false, error: 'Impossible de modifier la publication.' });
  }
});

/* Voter à un sondage : PUT /publications/:id/vote  (body : { optionIds: [...] })
   Tout participant qui a accepté l'invitation. Le nouveau choix remplace l'ancien ; [] retire son vote.
   Choix unique : une option au plus. Sondage clos (closesAt passé) : plus de vote. */
router.put('/publications/:id/vote', async (req, res) => {
  try {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: 'Tu dois être connecté pour voter.' });
    }

    const publication = mongoose.isValidObjectId(req.params.id)
      ? await Publication.findById(req.params.id)
      : null;
    if (!publication) {
      return res.status(404).json({ result: false, error: 'Publication introuvable.' });
    }

    const participation = await Participant.findOne({
      event: publication.event,
      user: user._id,
      status: 'accepted',
    });
    if (!participation) {
      return res.status(403).json({
        result: false,
        error: 'Seuls les participants qui ont accepté l’invitation peuvent voter.',
      });
    }

    if (publication.kind !== 'poll' || !publication.poll) {
      return res.status(400).json({ result: false, error: 'On ne peut voter qu’à un sondage.' });
    }
    const { poll } = publication;
    if (poll.closesAt && poll.closesAt.getTime() <= Date.now()) {
      return res.status(400).json({ result: false, error: 'Ce sondage est clos.' });
    }

    const { optionIds } = req.body ?? {};
    const existingIds = poll.options.map((o) => String(o._id));
    const choiceOk =
      Array.isArray(optionIds) &&
      optionIds.every((id) => existingIds.includes(String(id))) &&
      new Set(optionIds.map(String)).size === optionIds.length &&
      (poll.multipleChoice || optionIds.length <= 1);
    if (!choiceOk) {
      return res.status(400).json({ result: false, error: 'Choix invalide pour ce sondage.' });
    }

    // Mes anciens votes sont retirés, puis remplacés par les options choisies.
    // Mises à jour atomiques ($pull / $addToSet) : deux personnes qui votent en même temps
    // ne s'écrasent pas leurs votes.
    await Publication.updateOne(
      { _id: publication._id },
      { $pull: { 'poll.options.$[].votes': user._id } },
    );
    if (optionIds.length > 0) {
      await Publication.updateOne(
        { _id: publication._id },
        { $addToSet: { 'poll.options.$[chosen].votes': user._id } },
        {
          arrayFilters: [
            {
              'chosen._id': { $in: optionIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
            },
          ],
        },
      );
    }
    const updated = await Publication.findById(publication._id).populate('author', AUTHOR_FIELDS);

    return res.json({ result: true, publication: updated });
  } catch (error) {
    console.error('Erreur vote sondage', error.message);
    return res.status(500).json({ result: false, error: 'Impossible d’enregistrer le vote.' });
  }
});

module.exports = router;
