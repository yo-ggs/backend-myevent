// À lancer UNE seule fois, après la fusion : node scripts/migrate-roles.js
// Renomme les rôles déjà enregistrés en base :
// - admin  → coorganiser
// - editor → guest (éditeur = invité)
require('dotenv').config();
const mongoose = require('mongoose');
require('../models/connection');
const Participant = require('../models/participants');

(async () => {
  try {
    const coorg = await Participant.collection.updateMany(
      { role: 'coorganiser' },
      { $set: { role: 'coorganiser' } },
    );
    const guests = await Participant.collection.updateMany(
      { role: 'editor' },
      { $set: { role: 'guest' } },
    );
    console.log(
      `${coorg.modifiedCount} admin → coorganiser, ${guests.modifiedCount} editor → guest`,
    );
  } catch (error) {
    console.error('Migration impossible :', error.message);
  } finally {
    await mongoose.disconnect();
  }
})();
