const express = require('express');
const getUserFromHeaders = require('../modules/auth');
const Notification = require('../models/notifications');
const Participant = require('../models/participants');

const router = express.Router();

router.use(async (req, res, next) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }

  res.locals.recipient = user._id;
  next();
});

router.get('/', async (req, res) => {
  const recipient = res.locals.recipient;
  const notifications = await Notification.find({ recipient })
    .sort({ createdAt: -1 })
    .select('sender event type isRead createdAt')
    .populate('sender', 'firstname lastname')
    .populate('event', 'title date visibility')
    .lean();

  // Une invitation déjà traitée doit afficher son statut quand l'écran se recharge.
  const invitations = notifications.filter(({ type, event }) => type === 'invitation' && event);
  if (invitations.length > 0) {
    const participations = await Participant.find({
      user: recipient,
      event: { $in: invitations.map(({ event }) => event._id) },
    })
      .select('event status')
      .lean();
    const statusByEvent = new Map(
      participations.map(({ event, status }) => [String(event), status]),
    );

    for (const notification of invitations) {
      notification.participationStatus = statusByEvent.get(String(notification.event._id)) ?? null;
    }
  }

  // Une demande de coorganisation : encore en attente ? (sinon les boutons de réponse disparaissent)
  const requests = notifications.filter(
    ({ type, event }) => type === 'coorganiserRequest' && event,
  );
  if (requests.length > 0) {
    const participations = await Participant.find({
      user: recipient,
      event: { $in: requests.map(({ event }) => event._id) },
    })
      .select('event role coorganiserRequest statusBeforeRequest createdAt')
      .lean();
    const byEvent = new Map(participations.map((p) => [String(p.event), p]));

    for (const notification of requests) {
      const participation = byEvent.get(String(notification.event._id));
      notification.requestPending = participation?.coorganiserRequest === true;
      notification.participantRole = participation?.role ?? null; // null : invitation refusée
      // 'accepted' : 2 boutons seulement ; 'invited' : message « déjà invité » + 3 boutons
      notification.statusBeforeRequest = participation?.statusBeforeRequest ?? null;
      // Date d'envoi de l'invitation remplacée par la demande (pour le message « déjà invité »)
      notification.invitedAt =
        participation?.statusBeforeRequest === 'invited' ? participation.createdAt : null;
    }
  }

  // Demande « devenir organisateur » : encore en attente ? transfert ou départ de l'organisateur ?
  // Seule la plus récente d'un event peut être en attente (les notifs sont triées de la plus récente).
  const organiserRequests = notifications.filter(
    ({ type, event }) => type === 'organiserRequest' && event,
  );
  if (organiserRequests.length > 0) {
    const participations = await Participant.find({
      user: recipient,
      event: { $in: organiserRequests.map(({ event }) => event._id) },
    })
      .select('event role organiserRequest')
      .lean();
    const byEvent = new Map(participations.map((p) => [String(p.event), p]));
    const seen = new Set();

    for (const notification of organiserRequests) {
      const eventId = String(notification.event._id);
      const participation = byEvent.get(eventId);
      const pending = !seen.has(eventId) && !!participation?.organiserRequest;
      seen.add(eventId);
      notification.requestPending = pending;
      notification.requestKind = pending ? participation.organiserRequest : null;
      notification.participantRole = participation?.role ?? null;
    }
  }

  // Refus de devenir organisateur : reste-t-il d'autres coorganisateurs à qui transmettre le rôle ?
  const declines = notifications.filter(
    ({ type, event }) => type === 'organiserRequestDeclined' && event,
  );
  for (const notification of declines) {
    notification.otherCoorganisers = await Participant.countDocuments({
      event: notification.event._id,
      role: 'coorganiser',
      status: 'accepted',
      user: { $ne: notification.sender?._id ?? null },
    });
  }

  return res.json({ result: true, notifications });
});

router.patch('/read-all', async (req, res) => {
  const result = await Notification.updateMany(
    { recipient: res.locals.recipient, isRead: false },
    { $set: { isRead: true } },
  );

  return res.json({ result: true, modifiedCount: result.modifiedCount });
});

function setReadState(isRead) {
  return async (req, res) => {
    const { id } = req.params;

    if (!/^[a-f0-9]{24}$/i.test(id)) {
      return res
        .status(400)
        .json({ result: false, error: 'Identifiant de notification invalide.' });
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, recipient: res.locals.recipient },
      { $set: { isRead } },
      { returnDocument: 'after' },
    )
      .select('_id isRead')
      .lean();

    if (!notification) {
      return res.status(404).json({ result: false, error: 'Notification introuvable.' });
    }

    return res.json({ result: true, notification });
  };
}

router.put('/:id/read', setReadState(true));
router.patch('/:id/unread', setReadState(false));

module.exports = router;
