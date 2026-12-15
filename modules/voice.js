// Voix de l'organisateur IA (route POST /ai/speech) : le texte lu par une voix de synthèse,
// plus naturelle que la voix du téléphone, avec OpenRouter (route /audio/speech).
// Changer de voix : les variables OPEN_ROUTER_VOICE_MODEL et OPEN_ROUTER_VOICE.
const { callOpenRouter } = require('./openRouter');

// Voxtral (Mistral), voix française « Marie neutre », choisie le 15/12/2026 après écoute de
// 7 voix : ~1,2 s, ~0,001 $ par phrase, MP3 d'environ 25 Ko pour une phrase.
const DEFAULT_VOICE_MODEL = 'mistralai/voxtral-mini-tts-3-0';
const DEFAULT_VOICE = 'fr_marie_neutral';

// Renvoie { mimeType, base64 } : la phrase lue, en MP3
async function speak(text) {
  const audio = await callOpenRouter(
    '/audio/speech',
    {
      model: process.env.OPEN_ROUTER_VOICE_MODEL || DEFAULT_VOICE_MODEL,
      voice: process.env.OPEN_ROUTER_VOICE || DEFAULT_VOICE,
      input: text,
      response_format: 'mp3',
    },
    { audio: true },
  );
  return { mimeType: 'audio/mpeg', base64: audio.toString('base64') };
}

module.exports = { speak };
