const express = require('express');

const getUserFromHeaders = require('../modules/auth');
const { runEventAssistant } = require('../modules/eventAssistant');

const router = express.Router();

// Une conversation : 30 messages au plus, 2000 caractères au plus par message
const MAX_MESSAGES = 30;
const MAX_LENGTH = 2000;

// Vrai si messages est une conversation texte valide qui commence et finit par l'utilisateur
function isValidConversation(messages) {
  return (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every(
      (message) =>
        ['user', 'assistant'].includes(message?.role) &&
        typeof message.content === 'string' &&
        message.content.trim() !== '' &&
        message.content.length <= MAX_LENGTH,
    ) &&
    messages[0].role === 'user' &&
    messages.at(-1).role === 'user'
  );
}

// POST /ai/event-assistant : un message de l'utilisateur → la réponse de l'assistant.
// Le front garde la conversation (texte seulement) et la renvoie en entier à chaque message.
router.post('/event-assistant', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour utiliser l’assistant.',
    });
  }

  const { messages } = req.body ?? {};

  if (!isValidConversation(messages)) {
    return res.status(400).json({
      result: false,
      error: `Conversation invalide (${MAX_MESSAGES} messages et ${MAX_LENGTH} caractères par message au maximum).`,
    });
  }

  try {
    // Le token de l'utilisateur part au serveur MCP, qui le renvoie au backend pour chaque action
    const { reply, draft, onMap } = await runEventAssistant({ token: user.token, messages });
    return res.json({ result: true, reply, draft, onMap });
  } catch (error) {
    console.error('Erreur assistant IA', error.message);
    // Limite de requêtes Mistral atteinte (2 par minute avec l'offre gratuite)
    if (error.status === 429) {
      return res.status(429).json({
        result: false,
        error: 'Trop de demandes à l’assistant. Réessaie dans une minute.',
      });
    }
    return res.status(502).json({
      result: false,
      error: 'L’assistant est indisponible pour le moment. Réessaie, ou utilise le formulaire.',
    });
  }
});

module.exports = router;
