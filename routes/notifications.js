const express = require('express');
const requireAuth = require('../middlewares/requireAuth');
const Notification = require('../models/notifications');
const Participant = require('../models/participants');

const router = express.Router();

// La liste reste lisible avant la validation de l'e-mail : l'app la demande toutes les 5 s
// dès l'inscription (elle est vide pour un compte non validé). Le reste exige un compte validé.
const isList = (req) => req.method === 'GET' && req.path === '/';
router.use((req, res, next) =>
  requireAuth('Non connecté.', { allowUnverified: isList(req) })(req, res, next),
);

router.get('/', async (req, res) => {
  const recipient = req.user._id;
  const notifications = await Notification.find({ recipient })
    .sort({ createdAt: -1 })
    .select('sender event type isRead createdAt')
    .populate('sender', 'firstname lastname')
    .populate('event', 'title date visibility')
    .lean();

  // Une seule lecture pour les invitations et les deux types de demandes.
  const types = ['invitation', 'coorganiserRequest', 'organiserRequest'];
  const related = notifications.filter(({ type, event }) => event && types.includes(type));
  if (related.length > 0) {
    const ids = [...new Set(related.map(({ event }) => String(event._id)))];
    const participations = await Participant.find({ user: recipient, event: { $in: ids } })
      .select('event status role coorganiserRequest statusBeforeRequest createdAt organiserRequest')
      .lean();
    const byEvent = new Map(participations.map((p) => [String(p.event), p]));
    const seenRequests = new Set();

    for (const notification of related) {
      const eventId = String(notification.event._id);
      const participation = byEvent.get(eventId);
      if (notification.type === 'invitation') {
        notification.participationStatus = participation?.status ?? null;
        continue;
      }

      notification.participantRole = participation?.role ?? null;
      if (notification.type === 'coorganiserRequest') {
        notification.requestPending = participation?.coorganiserRequest === true;
        notification.statusBeforeRequest = participation?.statusBeforeRequest ?? null;
        notification.invitedAt =
          participation?.statusBeforeRequest === 'invited' ? participation.createdAt : null;
        continue;
      }

      // Les notifications sont triées par date décroissante. Seule la dernière
      // demande de transmission de chaque événement peut encore être en attente.
      const pending = !seenRequests.has(eventId) && !!participation?.organiserRequest;
      seenRequests.add(eventId);
      notification.requestPending = pending;
      notification.requestKind = pending ? participation.organiserRequest : null;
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
    { recipient: req.user._id, isRead: false },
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
      { _id: id, recipient: req.user._id },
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
