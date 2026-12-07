const mongoose = require('mongoose');

// Sous-document Media
const mediaSchema = mongoose.Schema({
    url: String,
    publicId: String,
}, { _id: false });

// Schéma User
const userSchema = mongoose.Schema({
    firstname: String,
    lastname: String,

    email: {
        type: String,
        unique: true,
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
    },

    createdAt: {
        type: Date,
        default: Date.now,
    },
});

// Création du modèle
const User = mongoose.model('users', userSchema);

module.exports = User;