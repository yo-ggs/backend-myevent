const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema({
  title: String,
  description: String,

  coverImage: String,

  type: String,
  date: Date,
  format: String,

  location: {
    address: String,
    postalCode: String,
    city: String,
    type: String,
    coordinates: {
      lat: Number,
      lng: Number,
    },
  },

  onlineUrl: String,
  visibility: String,
  showGuestList: Boolean,
  inviteToken: String,

  createdAt: {
    type: Date,
    default: Date.now,
  },

  organiser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
  },
});

const Event = mongoose.model('events', eventSchema);

module.exports = Event;
