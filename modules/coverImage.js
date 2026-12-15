// Photo de couverture dessinée par l'IA (route POST /ai/cover-image), avec OpenRouter
// (route /images, qui accepte tous les modèles d'images : Flux, Nano Banana...).
// Changer de modèle : la variable OPEN_ROUTER_IMAGE_MODEL.
const { assistantError, callOpenRouter } = require('./openRouter');

// Flux 3 klein : ~6 s, ~0,01 $ l'image, JPEG 1248×832. Nano Banana 2.1 (google/gemini-nano-banana-2.1,
// un peu plus fidèle, ~9 s, ~0,04 $) est refusé par Google chez OpenRouter depuis le 15/12/2026
// (erreur 403 « account flagged ») : on y reviendra avec OPEN_ROUTER_IMAGE_MODEL quand il remarchera.
const DEFAULT_IMAGE_MODEL = 'black-forest-labs/flux-3-image-klein';

// Le nom lisible des types de l'app (un type libre, « Baptême », est gardé tel quel)
const TYPE_NAMES = {
  anniv: 'anniversaire',
  mariage: 'mariage',
  apero: 'apéro',
  concert: 'concert',
};

// La demande envoyée au modèle : la description de l'utilisateur, l'événement, et pas de texte
// dans l'image (les modèles écrivent souvent le titre, avec des fautes)
function coverPrompt({ description, title, type }) {
  const event = [title, TYPE_NAMES[type] ?? type].filter(Boolean).join(', ');
  return [
    `Photo de couverture pour un événement${event ? ` (${event})` : ''}.`,
    `L'image : ${description}.`,
    'Photo réaliste, lumineuse et chaleureuse, format paysage.',
    'Aucun texte, aucune lettre, aucun chiffre, aucun logo.',
  ].join(' ');
}

// Renvoie { mimeType, base64 } : l'image au format paysage 3:2 (la couverture de l'app est en 7:5)
async function generateCover({ description, title, type }) {
  const data = await callOpenRouter('/images', {
    model: process.env.OPEN_ROUTER_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
    prompt: coverPrompt({ description, title, type }),
    aspect_ratio: '3:2',
  });
  // L'image arrive en base64, avec son type : { data: [{ b64_json, media_type }] }
  const image = data.data?.[0];
  if (!image?.b64_json) {
    throw assistantError('image', `Réponse sans image : ${JSON.stringify(data).slice(0, 300)}`);
  }
  return { mimeType: image.media_type ?? 'image/jpeg', base64: image.b64_json };
}

module.exports = { generateCover, coverPrompt };
