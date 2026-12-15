const express = require('express');

const getUserFromHeaders = require('../modules/auth');
const { runEventAssistant } = require('../modules/eventAssistant');
const { transcribe } = require('../modules/openRouter');

const router = express.Router();

// Une conversation : 30 messages au plus, 2000 caractères au plus par message
const MAX_MESSAGES = 30;
const MAX_LENGTH = 2000;

// Le message affiché pour chaque cause de panne (error.reason, donné par modules/openRouter.js
// et modules/eventAssistant.js). Il dit d'où vient le problème : OpenRouter, le serveur MCP ou le .env.
const ERRORS = {
  config: {
    status: 500,
    error: 'Assistant mal configuré : OPEN_ROUTER_API_KEY ou MCP_URL manquant.',
  },
  mcp: {
    status: 502,
    error: 'Serveur MCP injoignable. S’il est en veille (Render), réessaie dans une minute.',
  },
  llmLimit: { status: 429, error: 'IA : trop de demandes. Réessaie dans une minute.' },
  llmCredit: {
    status: 502,
    error: 'IA : crédit OpenRouter épuisé. Ajoute du crédit sur openrouter.ai.',
  },
  llmKey: { status: 502, error: 'IA : clé refusée. Vérifie OPEN_ROUTER_API_KEY.' },
  llm: { status: 502, error: 'L’IA (OpenRouter) ne répond pas. Réessaie dans une minute.' },
};
const UNKNOWN_ERROR = {
  status: 502,
  error: 'L’assistant est indisponible pour le moment. Réessaie, ou remplis le formulaire.',
};

// Répond avec le message de la panne, et garde le détail technique dans les logs (Render → Logs)
function sendAssistantError(res, error) {
  console.error('Erreur assistant IA', error.reason ?? 'inconnue', error.message);
  const { status, error: message } = ERRORS[error.reason] ?? UNKNOWN_ERROR;
  return res
    .status(status)
    .json({ result: false, error: message, reason: error.reason ?? 'unknown' });
}

// Enregistrement vocal : 10 Mo au plus (une minute d'audio en .m4a pèse moins de 1 Mo)
const MAX_AUDIO_SIZE = 10 * 1024 * 1024;
const AUDIO_EXTENSIONS = /\.(m4a|mp4|aac|mp3|wav|webm|ogg|caf)$/i;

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
// Le front garde la conversation (texte seulement) et la renvoie en entier à chaque message,
// avec form : le formulaire de création tel qu'il est (l'IA sait ce qui est déjà rempli).
router.post('/event-assistant', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour utiliser l’assistant.',
    });
  }

  const { messages, form } = req.body ?? {};

  if (!isValidConversation(messages)) {
    return res.status(400).json({
      result: false,
      error: `Conversation invalide (${MAX_MESSAGES} messages et ${MAX_LENGTH} caractères par message au maximum).`,
    });
  }

  try {
    // Le token de l'utilisateur part au serveur MCP, qui le renvoie au backend pour chaque action
    const { reply, draft, missing } = await runEventAssistant({
      token: user.token,
      messages,
      form,
    });
    return res.json({ result: true, reply, draft, missing });
  } catch (error) {
    return sendAssistantError(res, error);
  }
});

// POST /ai/transcribe : un enregistrement vocal (champ audio, multipart) → le texte dit.
// La clé OpenRouter reste ici, jamais dans l'app.
router.post('/transcribe', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour utiliser l’assistant.',
    });
  }

  const audio = req.files?.audio;
  const isAudio =
    audio &&
    !Array.isArray(audio) &&
    (audio.mimetype.startsWith('audio/') || AUDIO_EXTENSIONS.test(audio.name));

  if (!isAudio || audio.size > MAX_AUDIO_SIZE) {
    return res.status(400).json({
      result: false,
      error: 'Envoie un seul enregistrement audio (10 Mo maximum).',
    });
  }

  try {
    const text = await transcribe(audio);
    return res.json({ result: true, text });
  } catch (error) {
    return sendAssistantError(res, error);
  }
});

module.exports = router;
