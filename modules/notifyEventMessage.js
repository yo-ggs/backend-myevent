const Participant = require('../models/participants');
const Notification = require('../models/notifications');

async function notifyEventMessage({ event, sender }, session) {
  const recipients = await Participant.distinct('user', {
    event,
    status: 'accepted',
    user: { $ne: sender },
  }).session(session ?? null);

  if (recipients.length === 0) return;

  await Notification.insertMany(
    recipients.map((recipient) => ({
      recipient,
      sender,
      event,
      type: 'message',
    })),
    { session },
  );
}

module.exports = notifyEventMessage;
