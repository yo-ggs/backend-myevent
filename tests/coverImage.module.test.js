// Photo de couverture : modules/coverImage.js (OpenRouter, modèle d'images)
// OpenRouter (fetch) est remplacé par un faux : pas de réseau, pas de crédit dépensé.
const { generateCover, coverPrompt } = require('../modules/coverImage');

beforeEach(() => {
  process.env.OPEN_ROUTER_API_KEY = 'cle-test';
  delete process.env.OPEN_ROUTER_IMAGE_MODEL;
  global.fetch = jest.fn();
});

// Réponse d'OpenRouter avec une image (route /images : l'image en base64, avec son type)
const imageAnswer = (b64_json, media_type) => ({
  ok: true,
  json: async () => ({ data: [{ b64_json, media_type }] }),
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
    fetch.mockResolvedValue(imageAnswer('QUJD', 'image/jpeg'));

    const image = await generateCover({ description: 'Une table de raclette' });

    expect(fetch.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/images');
    const body = sentBody();
    expect(body.model).toBe('black-forest-labs/flux-3-image-klein');
    expect(body.aspect_ratio).toBe('3:2');
    expect(body.prompt).toContain('Une table de raclette');
    expect(image).toEqual({ mimeType: 'image/jpeg', base64: 'QUJD' });
  });

  it('sans type dans la réponse, l’image est en JPEG', async () => {
    fetch.mockResolvedValue(imageAnswer('QUJD'));

    const image = await generateCover({ description: 'Une fête' });

    expect(image.mimeType).toBe('image/jpeg');
  });

  it('utilise le modèle choisi dans OPEN_ROUTER_IMAGE_MODEL', async () => {
    process.env.OPEN_ROUTER_IMAGE_MODEL = 'autre/modele-image';
    fetch.mockResolvedValue(imageAnswer('QUJD', 'image/png'));

    await generateCover({ description: 'Une fête' });

    expect(sentBody().model).toBe('autre/modele-image');
  });

  it('réponse sans image → erreur « image »', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [] }),
    });

    await expect(generateCover({ description: 'Une fête' })).rejects.toMatchObject({
      reason: 'image',
    });
  });

  it('réponse illisible (délai dépassé pendant la lecture) → erreur « llm »', async () => {
    fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('The operation was aborted due to timeout');
      },
    });

    await expect(generateCover({ description: 'Une fête' })).rejects.toMatchObject({
      reason: 'llm',
    });
  });

  it('crédit épuisé chez OpenRouter → erreur « llmCredit »', async () => {
    fetch.mockResolvedValue({ ok: false, status: 402, json: async () => ({ error: 'crédit' }) });

    await expect(generateCover({ description: 'Une fête' })).rejects.toMatchObject({
      reason: 'llmCredit',
    });
  });
});
