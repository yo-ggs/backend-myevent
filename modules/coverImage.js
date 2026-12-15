// Photo de couverture dessinée par l'IA (route POST /ai/cover-image), avec OpenRouter.
// Changer de modèle : la variable OPEN_ROUTER_IMAGE_MODEL (un modèle qui sort des images
// par chat/completions, avec modalities).
const { assistantError, callOpenRouter } = require('./openRouter');

// Choisi le 15/12/2026 après l'essai de 3 modèles sur la même description :
// ~9 s, ~0,04 $ l'image, la plus fidèle à la description, ~1 Mo en JPEG
const DEFAULT_IMAGE_MODEL = 'google/gemini-nano-banana-2.1';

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
  const data = await callOpenRouter('/chat/completions', {
    model: process.env.OPEN_ROUTER_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
    messages: [{ role: 'user', content: coverPrompt({ description, title, type }) }],
    modalities: ['image', 'text'],
    image_config: { aspect_ratio: '3:2' },
  });
  // L'image arrive en « data URL » : data:image/jpeg;base64,....
  const url = data.choices?.[0]?.message?.images?.[0]?.image_url?.url ?? '';
  const match = url.match(/^data:(image\/[\w.+-]+);base64,(.+)$/);
  if (!match) {
    throw assistantError('image', `Réponse sans image : ${JSON.stringify(data).slice(0, 300)}`);
  }
  return { mimeType: match[1], base64: match[2] };
}

module.exports = { generateCover, coverPrompt };
