const mongoose = require('mongoose');

const participantSchema = mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'events', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'users', required: true },
    role: {
      type: String,
      enum: ['organiser', 'coorganiser', 'guest'], // éditeur supprimé : éditeur = invité
      default: 'guest',
    },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'users' },
    status: {
      type: String,
      enum: ['invited', 'accepted', 'declined'],
      default: 'invited',
    },
    // Demande de coorganisation en attente de réponse (écran « Coorganisateur » → notif)
    coorganiserRequest: { type: Boolean, default: false },
    // Statut de l'invitation au moment de la demande de coorganisation :
    // 'accepted' → la notif n'a que 2 boutons ; 'invited' → la demande remplace l'invitation
    statusBeforeRequest: { type: String, enum: ['invited', 'accepted', null], default: null },
    // Demande « devenir organisateur » en attente (sur la ligne du coorganisateur choisi) :
    // 'transfer' → l'organisateur deviendra coorganisateur ; 'leave' → il quittera l'event
    organiserRequest: { type: String, enum: ['transfer', 'leave', null], default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Un utilisateur ne peut apparaître qu'une seule fois par event
participantSchema.index({ event: 1, user: 1 }, { unique: true });

const Participant = mongoose.model('participants', participantSchema);

module.exports = Participant;
