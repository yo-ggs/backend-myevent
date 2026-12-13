const mongoose = require('mongoose');
const mediaSchema = require('./media'); // sous-doc Media partagé (fichier sur Cloudinary)

const eventSchema = new mongoose.Schema({
  title: String,
  description: String,

  coverImage: mediaSchema,

  type: {
    type: String,
    trim: true,
    maxlength: 30,
  },

  // Précision quand type vaut 'autre' (ex. « Baptême »)
  customType: {
    type: String,
    trim: true,
    maxlength: 30,
  },
  date: Date,
  format: {
    type: String,
    enum: ['inPerson', 'virtual'],
  },

  // Format GeoJSON pour la recherche par distance ($near, $geoWithin).
  // Event en présentiel : remplir type: 'Point' + coordinates.
  // Event virtuel : ne pas envoyer de location du tout (sinon l'index 2dsphere refuse le document).
  location: {
    address: String,
    postalCode: String,
    city: String,
    type: { type: String, enum: ['Point'] },
    coordinates: { type: [Number], default: undefined }, // [longitude, latitude] (dans cet ordre)
  },

  // Lieu en texte libre (ex. « Chez moi ») quand l'organisateur ne choisit pas une adresse proposée.
  // Pas de coordonnées : l'event n'apparaît pas sur la carte. Event sur place : location OU place.
  place: { type: String, trim: true, maxlength: 100 },

  onlineUrl: String,
  visibility: {
    type: String,
    enum: ['public', 'private'],
  },
  showGuestList: Boolean,
  inviteToken: {
    type: String,
    unique: true,
    sparse: true,
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },

  organiser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
    required: true,
  },
});

// Index géographique : nécessaire pour la recherche d'events autour d'un point
eventSchema.index({ location: '2dsphere' });

const Event = mongoose.model('events', eventSchema);

module.exports = Event;
