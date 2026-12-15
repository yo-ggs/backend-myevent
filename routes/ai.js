const express = require('express');

const getUserFromHeaders = require('../modules/auth');
const { runEventAssistant } = require('../modules/eventAssistant');

const router = express.Router();

// Une conversation : 30 messages au plus, 2000 caractères au plus par message
const MAX_MESSAGES = 30;
const MAX_LENGTH = 2000;

// Le message affiché pour chaque cause de panne (error.reason, donné par modules/eventAssistant.js).
// Il dit d'où vient le problème : Mistral, le serveur MCP ou la configuration du backend.
const ERRORS = {
  config: { status: 500, error: 'Assistant mal configuré : MISTRAL_API_KEY ou MCP_URL manquant.' },
  mcp: {
    status: 502,
    error: 'Serveur MCP injoignable. S’il est en veille (Render), réessaie dans une minute.',
  },
  mistralLimit: {
    status: 429,
    error: 'Mistral : trop de demandes (limite par minute). Réessaie dans une minute.',
  },
  mistralModel: {
    status: 502,
    error: 'Mistral : ce modèle n’est pas autorisé avec cette clé. Vérifie MISTRAL_MODEL.',
  },
  mistralKey: { status: 502, error: 'Mistral : clé refusée. Vérifie MISTRAL_API_KEY.' },
  mistral: { status: 502, error: 'Mistral ne répond pas. Réessaie dans une minute.' },
};
const UNKNOWN_ERROR = {
  status: 502,
  error: 'L’assistant est indisponible pour le moment. Réessaie, ou utilise le formulaire.',
};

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
    // Le détail technique (code HTTP, adresse…) reste dans les logs du serveur (Render → Logs)
    console.error('Erreur assistant IA', error.reason ?? 'inconnue', error.message);
    const { status, error: message } = ERRORS[error.reason] ?? UNKNOWN_ERROR;
    return res
      .status(status)
      .json({ result: false, error: message, reason: error.reason ?? 'unknown' });
  }
});

module.exports = router;
