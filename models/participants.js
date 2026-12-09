const mongoose = require('mongoose');

const participantSchema = mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'events', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'users', required: true },
    role: {
      type: String,
      enum: ['organiser', 'admin', 'editor', 'guest'],
      default: 'guest',
    },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'users' },
    status: {
      type: String,
      enum: ['invited', 'accepted', 'declined'],
      default: 'invited',
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Un utilisateur ne peut apparaître qu'une seule fois par event
participantSchema.index({ event: 1, user: 1 }, { unique: true });

const Participant = mongoose.model('participants', participantSchema);

module.exports = Participant;
