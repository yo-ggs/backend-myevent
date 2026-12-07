const mongoose = require('mongoose');

// Sous-document Media
const mediaSchema = mongoose.Schema({
    url: String,
    publicId: String,
}, { _id: false });

// Schéma Message
const messageSchema = mongoose.Schema({

    event: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'events',
    },

    sender: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'users',
    },

    content: String,

    attachment: mediaSchema,
    
// pour que plusieurs utilisateurs puissent lire le message, on met un tableau d'ID d'utilisateurs qui ont lu le message
    readBy: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'users',
    }],

    createdAt: {
        type: Date,
        default: Date.now,
    },
});

const Message = mongoose.model('messages', messageSchema);

module.exports = Message;