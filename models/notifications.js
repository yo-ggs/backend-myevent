const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
    required: true,
  },

  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
    default: null,
  },

  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'events',
    default: null,
  },

  type: {
    type: String,
    enum: ['invitation', 'joined', 'reminder', 'message'],
    required: true,
  },

  isRead: {
    type: Boolean,
    default: false,
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },
});

const Notification = mongoose.model('notifications', notificationSchema);

module.exports = Notification;
