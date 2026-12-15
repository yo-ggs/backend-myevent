// Photo de couverture : modules/coverImage.js (OpenRouter, modèle d'images)
// OpenRouter (fetch) est remplacé par un faux : pas de réseau, pas de crédit dépensé.
const { generateCover, coverPrompt } = require('../modules/coverImage');

beforeEach(() => {
  process.env.OPEN_ROUTER_API_KEY = 'cle-test';
  delete process.env.OPEN_ROUTER_IMAGE_MODEL;
  global.fetch = jest.fn();
});

// Réponse d'OpenRouter avec une image (format chat/completions, image en « data URL »)
const imageAnswer = (url) => ({
  ok: true,
  json: async () => ({
    choices: [{ message: { role: 'assistant', images: [{ image_url: { url } }] } }],
  }),
});
const sentBody = () => JSON.parse(fetch.mock.calls[0][1].body);

describe('coverPrompt', () => {
  it('décrit l’image, l’événement (type lisible) et interdit le texte dans l’image', () => {
    const prompt = coverPrompt({
      description: 'Une table de raclette',
      title: 'Raclette',
      type: 'apero',
    });

    expect(prompt).toContain('(Raclette, apéro)');
    expect(prompt).toContain("L'image : Une table de raclette.");
    expect(prompt).toContain('Aucun texte');
  });

  it('garde un type libre tel quel, et marche sans titre', () => {
    expect(coverPrompt({ description: 'Une église', type: 'Baptême' })).toContain('(Baptême)');
    expect(coverPrompt({ description: 'Une église' })).toContain('pour un événement.');
  });
});

describe('generateCover', () => {
  it('demande une image paysage au modèle choisi, et renvoie son type et son contenu', async () => {
    fetch.mockResolvedValue(imageAnswer('data:image/jpeg;base64,QUJD'));

    const image = await generateCover({ description: 'Une table de raclette' });

    expect(fetch.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions');
    const body = sentBody();
    expect(body.model).toBe('google/gemini-nano-banana-2.1');
    expect(body.modalities).toEqual(['image', 'text']);
    expect(body.image_config).toEqual({ aspect_ratio: '3:2' });
    expect(body.messages[0].content).toContain('Une table de raclette');
    expect(image).toEqual({ mimeType: 'image/jpeg', base64: 'QUJD' });
  });

  it('utilise le modèle choisi dans OPEN_ROUTER_IMAGE_MODEL', async () => {
    process.env.OPEN_ROUTER_IMAGE_MODEL = 'autre/modele-image';
    fetch.mockResolvedValue(imageAnswer('data:image/png;base64,QUJD'));

    await generateCover({ description: 'Une fête' });

    expect(sentBody().model).toBe('autre/modele-image');
  });

  it('réponse sans image → erreur « image »', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Je ne peux pas.' } }] }),
    });

    await expect(generateCover({ description: 'Une fête' })).rejects.toMatchObject({
      reason: 'image',
    });
  });

  it('crédit épuisé chez OpenRouter → erreur « llmCredit »', async () => {
    fetch.mockResolvedValue({ ok: false, status: 402, json: async () => ({ error: 'crédit' }) });

    await expect(generateCover({ description: 'Une fête' })).rejects.toMatchObject({
      reason: 'llmCredit',
    });
  });
});
