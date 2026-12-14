// Envoi d'un e-mail par l'API HTTP de Brevo (modules/sendEmail.js).
// Render (offre gratuite) bloque le SMTP : on n'utilise plus Nodemailer + Gmail.
// fetch est remplacé par un faux : aucun vrai e-mail n'est envoyé.
const sendEmail = require('../modules/sendEmail');

const fakeResponse = (status, body) => ({ ok: status < 300, status, json: async () => body });

beforeEach(() => {
  process.env.BREVO_API_KEY = 'cle-de-test';
  process.env.GMAIL_USER = 'myevent@test.fr';
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("appelle l'API de Brevo avec la clé, l'expéditeur MyEvent, le destinataire, le sujet et le HTML", async () => {
  const fetchSpy = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(fakeResponse(201, { messageId: '<abc@brevo>' }));

  await sendEmail('bob@test.fr', 'Active ton compte', '<p>Bonjour</p>');

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [url, options] = fetchSpy.mock.calls[0];
  expect(url).toBe('https://api.brevo.com/v3/smtp/email');
  expect(options.method).toBe('POST');
  expect(options.headers).toMatchObject({
    'api-key': 'cle-de-test',
    'Content-Type': 'application/json',
  });
  expect(JSON.parse(options.body)).toEqual({
    sender: { name: 'MyEvent', email: 'myevent@test.fr' },
    to: [{ email: 'bob@test.fr' }],
    subject: 'Active ton compte',
    htmlContent: '<p>Bonjour</p>',
  });
});

test('envoi réussi → { data, error: null }', async () => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(fakeResponse(201, { messageId: '<abc@brevo>' }));

  const result = await sendEmail('bob@test.fr', 'Sujet', '<p>Texte</p>');

  expect(result.error).toBeNull();
  expect(result.data).toEqual({ messageId: '<abc@brevo>' });
});

test('Brevo refuse (ex. clé invalide) → { data: null, error } avec le message de Brevo', async () => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(fakeResponse(401, { code: 'unauthorized', message: 'Key not found' }));

  const result = await sendEmail('bob@test.fr', 'Sujet', '<p>Texte</p>');

  expect(result.data).toBeNull();
  expect(result.error).toBeInstanceOf(Error);
  expect(result.error.message).toContain('Key not found');
});

test('réseau en panne → { data: null, error }, sans planter la route', async () => {
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fetch failed'));

  const result = await sendEmail('bob@test.fr', 'Sujet', '<p>Texte</p>');

  expect(result.data).toBeNull();
  expect(result.error.message).toBe('fetch failed');
});
