// Voix de l'organisateur IA : modules/voice.js (OpenRouter, synthèse vocale)
// OpenRouter (fetch) est remplacé par un faux : pas de réseau, pas de crédit dépensé.
const { speak } = require('../modules/voice');

beforeEach(() => {
  process.env.OPEN_ROUTER_API_KEY = 'cle-test';
  delete process.env.OPEN_ROUTER_VOICE_MODEL;
  delete process.env.OPEN_ROUTER_VOICE;
  global.fetch = jest.fn();
});

// Réponse d'OpenRouter : le fichier MP3 lui-même (ici les octets de « mp3 »)
const audioAnswer = () => ({
  ok: true,
  arrayBuffer: async () => new TextEncoder().encode('mp3').buffer,
});
const sentBody = () => JSON.parse(fetch.mock.calls[0][1].body);

describe('speak', () => {
  it('demande la phrase en MP3 à la voix Voxtral « Marie », et la renvoie en base64', async () => {
    fetch.mockResolvedValue(audioAnswer());

    const audio = await speak('Quel jour et à quelle heure ?');

    expect(audio).toEqual({
      mimeType: 'audio/mpeg',
      base64: Buffer.from('mp3').toString('base64'),
    });
    expect(fetch.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/audio/speech');
    expect(sentBody()).toEqual({
      model: 'mistralai/voxtral-mini-tts-3-0',
      voice: 'fr_marie_neutral',
      input: 'Quel jour et à quelle heure ?',
      response_format: 'mp3',
    });
  });

  it('utilise le modèle et la voix du .env quand ils sont donnés', async () => {
    process.env.OPEN_ROUTER_VOICE_MODEL = 'autre/modele';
    process.env.OPEN_ROUTER_VOICE = 'autre_voix';
    fetch.mockResolvedValue(audioAnswer());

    await speak('Salut');

    expect(sentBody()).toMatchObject({ model: 'autre/modele', voice: 'autre_voix' });
  });

  it('lance une erreur avec sa cause quand OpenRouter refuse (crédit épuisé)', async () => {
    fetch.mockResolvedValue({ ok: false, status: 402, json: async () => ({ error: 'crédit' }) });

    await expect(speak('Salut')).rejects.toMatchObject({ reason: 'llmCredit' });
  });
});
