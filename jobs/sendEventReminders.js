const Event = require('../models/events');
const Participant = require('../models/participants');
const Notification = require('../models/notifications');

const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

async function sendEventReminders(now = new Date()) {
  const cutoff = new Date(now.getTime() + REMINDER_WINDOW_MS);
  const events = await Event.find({ date: { $gt: now, $lte: cutoff } }).select('_id').lean();

  const participants = await Participant.find({
    event: { $in: events.map((event) => event._id) },
    status: 'accepted',
  }).select('user event').lean();

  let createdCount = 0;
  for (const { user, event } of participants) {
    try {
      const result = await Notification.updateOne(
        { recipient: user, event, type: 'reminder' },
        { $setOnInsert: { isRead: false, createdAt: now } },
        { upsert: true },
      );

      createdCount += result.upsertedCount;
    } catch (error) {
      // Un autre lancement du job a pu créer ce rappel en même temps.
      if (error.code !== 11000) throw error;
    }
  }

  return createdCount;
}

async function run() {
  require('dotenv').config();
  const mongoose = require('mongoose');

  try {
    await mongoose.connect(process.env.CONNECTION_STRING);
    await Notification.createIndexes();
    const count = await sendEventReminders();
    console.log(`Rappels créés : ${count}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  run().catch((error) => {
    console.error('Échec de la génération des rappels :', error.message);
    process.exitCode = 1;
  });
}

module.exports = sendEventReminders;
