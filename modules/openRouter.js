// Appels à OpenRouter (https://openrouter.ai) : une seule clé pour le LLM de l'assistant
// (chat/completions) et pour la transcription de la voix (audio/transcriptions).
// Changer d'IA : changer de modèle dans le .env (OPEN_ROUTER_MODEL, OPEN_ROUTER_TRANSCRIBE_MODEL).

const OPEN_ROUTER_URL = 'https://openrouter.ai/api/v1';

// Transcription testée le 15/12/2026 sur une phrase en français : exacte, ~1,4 s, ~0,00003 $
const DEFAULT_TRANSCRIBE_MODEL = 'openai/whisper-large-v3-turbo';

// Une erreur avec sa cause (reason), pour que la route affiche un message clair
// (voir ERRORS dans routes/ai.js) : config, mcp, llmKey, llmCredit, llmLimit ou llm
function assistantError(reason, message) {
  return Object.assign(new Error(message), { reason });
}

// La cause selon le code HTTP d'OpenRouter
const REASONS = { 401: 'llmKey', 402: 'llmCredit', 429: 'llmLimit' };

// POST vers OpenRouter. body : un objet (envoyé en JSON) ou un FormData (fichier audio).
// Renvoie la réponse JSON, ou lance une erreur avec sa cause.
// audio : true pour la synthèse vocale, qui renvoie le fichier audio lui-même (un Buffer), pas du JSON.
async function callOpenRouter(path, body, { audio = false } = {}) {
  if (!process.env.OPEN_ROUTER_API_KEY) {
    throw assistantError('config', 'OPEN_ROUTER_API_KEY manquant dans le .env');
  }
  const isForm = body instanceof FormData;
  const response = await fetch(`${OPEN_ROUTER_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPEN_ROUTER_API_KEY}`,
      // Pour un FormData, fetch met lui-même le bon Content-Type (multipart)
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  }).catch((error) => {
    // Pas de réponse du tout (réseau, délai de 60 s dépassé)
    throw assistantError('llm', `OpenRouter injoignable : ${error.message}`);
  });

  // Synthèse vocale réussie : le fichier audio (une erreur, elle, arrive en JSON comme les autres)
  if (audio && response.ok) {
    const bytes = await response.arrayBuffer().catch((error) => {
      throw assistantError('llm', `Audio d’OpenRouter illisible : ${error.message}`);
    });
    return Buffer.from(bytes);
  }

  // null si la réponse est illisible (pas du JSON, ou délai de 60 s dépassé pendant la lecture)
  const data = await response.json().catch(() => null);
  // OpenRouter peut aussi répondre 200 avec un champ error (panne du fournisseur du modèle)
  if (!response.ok || !data || data.error) {
    const detail = `OpenRouter HTTP ${response.status} : ${JSON.stringify(data)?.slice(0, 300)}`;
    throw assistantError(REASONS[response.status] ?? 'llm', detail);
  }
  return data;
}

// Transforme un enregistrement (fichier reçu par express-fileupload) en texte, en français
async function transcribe(audio) {
  const form = new FormData();
  form.append('file', new Blob([audio.data], { type: audio.mimetype }), audio.name);
  form.append('model', process.env.OPEN_ROUTER_TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL);
  form.append('language', 'fr');

  const data = await callOpenRouter('/audio/transcriptions', form);
  return (data.text ?? '').trim();
}

module.exports = { assistantError, callOpenRouter, transcribe };
