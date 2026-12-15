const express = require('express');

const getUserFromHeaders = require('../modules/auth');
const { runEventAssistant } = require('../modules/eventAssistant');
const { generateCover } = require('../modules/coverImage');

const router = express.Router();

// Une conversation : 30 messages au plus, 2000 caractères au plus par message
const MAX_MESSAGES = 30;
const MAX_LENGTH = 2000;

// Le message affiché pour chaque cause de panne (error.reason, donné par modules/openRouter.js
// et modules/eventAssistant.js). Il dit d'où vient le problème : OpenRouter, le serveur MCP ou le .env.
const ERRORS = {
  config: {
    status: 500,
    error: 'Organisateur IA mal configuré : OPEN_ROUTER_API_KEY ou MCP_URL manquant.',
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
  image: {
    status: 502,
    error: 'L’image n’a pas pu être dessinée. Réessaie, ou choisis une photo.',
  },
};
const UNKNOWN_ERROR = {
  status: 502,
  error: 'L’organisateur IA est indisponible pour le moment. Réessaie, ou remplis le formulaire.',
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

// Vrai si audio est un seul enregistrement vocal de 10 Mo au plus
function isValidAudio(audio) {
  return (
    !!audio &&
    !Array.isArray(audio) &&
    (audio.mimetype.startsWith('audio/') || AUDIO_EXTENSIONS.test(audio.name)) &&
    audio.size <= MAX_AUDIO_SIZE
  );
}

// Lit un champ JSON envoyé en texte dans un formulaire multipart (null s'il est illisible)
function parseJson(text, fallback) {
  if (text === undefined) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// POST /ai/event-assistant : un message de l'utilisateur → la réponse de l'assistant.
// Le front garde la conversation (texte seulement) et la renvoie en entier à chaque message,
// avec form : le formulaire de création tel qu'il est (l'IA sait ce qui est déjà rempli).
// Deux façons d'envoyer le nouveau message :
// - en texte : JSON { messages, form }, messages finit par le message de l'utilisateur ;
// - à la voix : multipart avec audio (l'enregistrement), messages et form (en texte JSON).
//   messages est alors la conversation d'avant ; le backend transcrit l'audio et l'ajoute.
//   Un seul envoi au lieu de deux : la transcription et la connexion au serveur MCP vont en même temps.
router.post('/event-assistant', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour utiliser l’organisateur IA.',
    });
  }

  const audio = req.files?.audio;
  const messages = audio ? parseJson(req.body?.messages, []) : req.body?.messages;
  const form = audio ? parseJson(req.body?.form, {}) : req.body?.form;

  if (audio !== undefined && !isValidAudio(audio)) {
    return res.status(400).json({
      result: false,
      error: 'Envoie un seul enregistrement audio (10 Mo maximum).',
    });
  }

  // À la voix, la conversation d'avant est vide ou finit par l'assistant :
  // le message de l'utilisateur y sera ajouté après la transcription
  const before = Array.isArray(messages) && messages.at(-1)?.role !== 'user';
  const voiceConversation = before ? [...messages, { role: 'user', content: 'audio' }] : null;
  const conversation = audio ? voiceConversation : messages;
  if (!isValidConversation(conversation)) {
    return res.status(400).json({
      result: false,
      error: `Conversation invalide (${MAX_MESSAGES} messages et ${MAX_LENGTH} caractères par message au maximum).`,
    });
  }

  try {
    // Le token de l'utilisateur part au serveur MCP, qui le renvoie au backend pour chaque action
    const { heard, reply, draft, missing, cover } = await runEventAssistant({
      token: user.token,
      messages,
      form,
      audio,
    });
    return res.json({ result: true, heard, reply, draft, missing, ...(cover && { cover }) });
  } catch (error) {
    return sendAssistantError(res, error);
  }
});

// Description de l'image : 3 à 500 caractères. Titre et type : facultatifs, 100 caractères au plus.
const isText = (value, min, max) =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;

// POST /ai/cover-image : { description, title, type } → la photo de couverture dessinée par l'IA.
// Demandée par l'assistant (« Décris-moi l'image »). Le front l'enregistre comme une photo de la
// galerie, puis l'envoie avec POST /events. Environ 9 s et 0,04 $ par image.
router.post('/cover-image', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);

  if (!user) {
    return res.status(401).json({
      result: false,
      error: 'Tu dois être connecté pour utiliser l’organisateur IA.',
    });
  }

  const { description, title, type } = req.body ?? {};
  if (
    !isText(description, 3, 500) ||
    (title !== undefined && !isText(title, 0, 100)) ||
    (type !== undefined && !isText(type, 0, 100))
  ) {
    return res.status(400).json({
      result: false,
      error: 'Décris l’image (500 caractères au maximum).',
    });
  }

  try {
    const image = await generateCover({ description: description.trim(), title, type });
    return res.json({ result: true, image });
  } catch (error) {
    return sendAssistantError(res, error);
  }
});

module.exports = router;
