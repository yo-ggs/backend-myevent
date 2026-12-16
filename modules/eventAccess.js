// Règles d'accès à un event, partagées par GET /events/:id et les routes de publications.
const mongoose = require('mongoose');
const Event = require('../models/events');
const Participant = require('../models/participants');

// Rôles qui gèrent l'event : modifier, publier, voir la liste des invités même masquée
const MANAGER_ROLES = ['organiser', 'coorganiser'];

function canSeeGuests(participation, showGuestList) {
  return participation?.status === 'accepted' &&
    (MANAGER_ROLES.includes(participation.role) || !!showGuestList);
}

/**
 * Vérifie qu'un utilisateur (ou un visiteur non connecté, user = null) peut voir un event.
 * - event public : visible par tous
 * - event privé : il faut être connecté et présent dans participants (quel que soit le statut)
 *
 * Renvoie soit { error: { status, message } }, soit { event, participation, myRole, myStatus }.
 * myRole n'est rempli que si l'invitation est acceptée (même règle que POST /events/:id/invite).
 */
async function getEventAccess(eventId, user) {
  // isValidObjectId évite un crash de Mongoose si l'id est mal formé
  const event = mongoose.isValidObjectId(eventId) ? await Event.findById(eventId) : null;
  if (!event) {
    return { error: { status: 404, message: 'Événement introuvable.' } };
  }

  // La ligne participants du user connecté pour cet event (s'il y en a une)
  const participation = user
    ? await Participant.findOne({ event: event._id, user: user._id })
    : null;

  if (event.visibility === 'private') {
    if (!user) {
      return { error: { status: 401, message: 'Connecte-toi pour voir cet événement.' } };
    }
    // Toute personne présente dans participants voit l'event : acceptée, en attente,
    // ou « je ne participe pas pour l'instant » (declined). Quitter l'event supprime la ligne.
    if (!participation) {
      return { error: { status: 403, message: "Tu n'as pas accès à cet événement." } };
    }
  }

  return {
    event,
    participation,
    myRole: participation?.status === 'accepted' ? participation.role : null,
    myStatus: participation?.status ?? null,
  };
}

module.exports = { getEventAccess, canSeeGuests, MANAGER_ROLES };
