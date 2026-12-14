const mongoose = require('mongoose');

// Sous-document Media partagé (fichier sur Cloudinary)
const mediaSchema = require('./media');

// Schéma User
const userSchema = mongoose.Schema({
  firstname: String,
  lastname: String,

  email: {
    type: String,
    unique: true,
    lowercase: true, // enregistre toujours l'email en minuscules
    trim: true, // retire les espaces avant/après
  },

  password: String,

  googleId: {
    type: String,
    unique: true,
    sparse: true,
  },

  avatar: mediaSchema,

  city: String,

  isVerified: {
    type: Boolean,
    default: false,
  },

  verificationToken: String,

  onboardingDone: {
    type: Boolean,
    default: false,
  },

  token: {
    type: String,
    unique: true,
    sparse: true, // plusieurs users sans token ne déclenchent pas d'erreur de doublon
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },

  // Changement d'email : la nouvelle adresse attend le clic sur le lien (24 h)
  pendingEmail: {
    type: String,
    lowercase: true, // comme email
    trim: true,
  },
  emailChangeToken: String,
  emailChangeExpires: Date,

  // Mot de passe oublié : lien reçu par e-mail, valable 1 h
  resetPasswordToken: String,
  resetPasswordExpires: Date,
});

// Création du modèle
const User = mongoose.model('users', userSchema);

module.exports = User;
