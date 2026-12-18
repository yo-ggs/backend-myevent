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

  // Compte pas encore validé : MongoDB le supprime tout seul à cette date (index TTL plus bas).
  // Fixée à l'inscription (24 h), retirée quand l'adresse est validée.
  expiresAt: Date,

  onboardingDone: {
    type: Boolean,
    default: false,
  },

  // Version du token de connexion (JWT, voir modules/token.js).
  // Augmente à la déconnexion et au changement de mot de passe oublié : les anciens tokens sont refusés.
  tokenVersion: {
    type: Number,
    default: 0,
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

// Index TTL : MongoDB supprime le document dès que expiresAt est passé (vérifié environ chaque minute).
// Les comptes validés n'ont pas de expiresAt : ils ne sont jamais supprimés.
userSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Création du modèle
const User = mongoose.model('users', userSchema);

module.exports = User;
