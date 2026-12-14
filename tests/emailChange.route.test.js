// Changement d'adresse email depuis le Profil (contrat : docs/api.md)
// L'adresse ne change qu'au clic sur le lien envoyé à la NOUVELLE adresse.
const request = require('supertest');
const bcrypt = require('bcrypt');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

// L'envoi d'e-mail est remplacé par une fausse version : aucun vrai e-mail ne part pendant les tests
jest.mock('../modules/sendEmail', () =>
  jest.fn().mockResolvedValue({ data: { id: 'email-test' }, error: null }),
);

assertTestDatabase();
const app = require('../app');
const User = require('../models/users');
const sendEmail = require('../modules/sendEmail');

const DAY = 24 * 60 * 60 * 1000;

// User connecté, compte validé, avec un vrai mot de passe hashé
async function createUser() {
  const { user, auth } = await createLoggedUser();
  user.email = 'alice@test.fr';
  user.password = bcrypt.hashSync('motdepasse', 10);
  user.isVerified = true;
  await user.save();
  return { user, auth };
}

// Demande de changement d'email
const askChange = (auth, body) => request(app).put('/users/me/email').set(auth).send(body);

// Clic sur le lien reçu par e-mail
const confirm = (token) => request(app).get(`/users/confirm-email/${token}`);

beforeAll(() => User.init()); // construit l'index unique sur email
beforeEach(async () => {
  await clearDatabase();
  sendEmail.mockClear();
});
afterAll(closeDatabase);

describe('PUT /users/me/email', () => {
  it('met la nouvelle adresse en attente, sans toucher à email ni à isVerified', async () => {
    const { user, auth } = await createUser();

    const res = await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.pendingEmail).toBe('nouvelle@test.fr');

    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe('alice@test.fr'); // l'adresse actuelle reste active
    expect(inDb.isVerified).toBe(true); // le compte reste vérifié
    expect(inDb.pendingEmail).toBe('nouvelle@test.fr');
    expect(inDb.emailChangeToken).toEqual(expect.any(String));
    expect(inDb.emailChangeToken).not.toBe(inDb.token); // différent du token de connexion
  });

  it('le lien expire 24 h après la demande', async () => {
    const { user, auth } = await createUser();
    const before = Date.now();

    await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    const inDb = await User.findById(user._id);
    const expires = inDb.emailChangeExpires.getTime();
    expect(expires).toBeGreaterThanOrEqual(before + DAY);
    expect(expires).toBeLessThanOrEqual(Date.now() + DAY);
  });

  it('envoie le lien à la NOUVELLE adresse', async () => {
    const { user, auth } = await createUser();

    await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    const inDb = await User.findById(user._id);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      'nouvelle@test.fr',
      expect.any(String),
      expect.stringContaining(`/users/confirm-email/${inDb.emailChangeToken}`),
    );
    // e-mail mis en forme (modules/emailLayout.js), avec un bouton
    const html = sendEmail.mock.calls[0][2];
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toMatch(
      new RegExp(
        `<a href="[^"]*/users/confirm-email/${inDb.emailChangeToken}"[^>]*>\\s*Confirmer cette adresse`,
      ),
    );
  });

  it('enregistre la nouvelle adresse en minuscules et sans espaces', async () => {
    const { user, auth } = await createUser();

    await askChange(auth, { newEmail: '  Nouvelle@Test.FR ', password: 'motdepasse' });

    const inDb = await User.findById(user._id);
    expect(inDb.pendingEmail).toBe('nouvelle@test.fr');
  });

  it('une nouvelle demande écrase la précédente (nouvelle adresse, nouveau token)', async () => {
    const { user, auth } = await createUser();
    await askChange(auth, { newEmail: 'faute@test.fr', password: 'motdepasse' });
    const first = await User.findById(user._id);

    await askChange(auth, { newEmail: 'bonne@test.fr', password: 'motdepasse' });

    const second = await User.findById(user._id);
    expect(second.pendingEmail).toBe('bonne@test.fr');
    expect(second.emailChangeToken).not.toBe(first.emailChangeToken);
  });

  it('refuse un mauvais mot de passe (403) et ne met rien en attente', async () => {
    const { user, auth } = await createUser();

    const res = await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'mauvais' });

    expect(res.statusCode).toBe(403);
    expect(res.body.result).toBe(false);
    const inDb = await User.findById(user._id);
    expect(inDb.pendingEmail).toBeUndefined();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuse une adresse déjà utilisée par un autre compte (409)', async () => {
    const { user, auth } = await createUser();
    await User.create({ firstname: 'Bob', lastname: 'Durand', email: 'bob@test.fr' });

    const res = await askChange(auth, { newEmail: 'Bob@test.fr', password: 'motdepasse' });

    expect(res.statusCode).toBe(409);
    expect(res.body.result).toBe(false);
    const inDb = await User.findById(user._id);
    expect(inDb.pendingEmail).toBeUndefined();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuse sa propre adresse actuelle (409)', async () => {
    const { auth } = await createUser();

    const res = await askChange(auth, { newEmail: 'alice@test.fr', password: 'motdepasse' });

    expect(res.statusCode).toBe(409);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['nouvelle adresse absente', { password: 'motdepasse' }],
    ['mot de passe absent', { newEmail: 'nouvelle@test.fr' }],
    ['nouvelle adresse vide', { newEmail: '   ', password: 'motdepasse' }],
  ])('refuse une requête invalide : %s (400)', async (_cas, body) => {
    const { auth } = await createUser();

    const res = await askChange(auth, body);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('e-mail impossible à envoyer → 500', async () => {
    const { auth } = await createUser();
    sendEmail.mockResolvedValueOnce({ data: null, error: new Error('SMTP en panne') });
    jest.spyOn(console, 'error').mockImplementation(() => {}); // pas de log rouge dans les tests

    const res = await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    expect(res.statusCode).toBe(500);
    expect(res.body.result).toBe(false);
    console.error.mockRestore();
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await askChange({}, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

// La route est ouverte depuis l'e-mail, dans le navigateur : elle répond par une page HTML
describe('GET /users/confirm-email/:token', () => {
  // Fait une demande et renvoie le token reçu « par e-mail »
  async function askAndGetToken(auth, newEmail = 'nouvelle@test.fr') {
    await askChange(auth, { newEmail, password: 'motdepasse' });
    // le token est lu en base : c'est celui du lien envoyé par e-mail
    const user = await User.findOne({ pendingEmail: newEmail });
    return user.emailChangeToken;
  }

  it('remplace email par la nouvelle adresse et vide les 3 champs', async () => {
    const { user, auth } = await createUser();
    const token = await askAndGetToken(auth);

    const res = await confirm(token);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Adresse modifiée');
    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe('nouvelle@test.fr');
    expect(inDb.isVerified).toBe(true);
    expect(inDb.pendingEmail).toBeUndefined();
    expect(inDb.emailChangeToken).toBeUndefined();
    expect(inDb.emailChangeExpires).toBeUndefined();
  });

  it('après validation : signin marche avec la nouvelle adresse, plus avec l’ancienne', async () => {
    const { auth } = await createUser();
    await confirm(await askAndGetToken(auth));

    const withNew = await request(app)
      .post('/users/signin')
      .send({ email: 'nouvelle@test.fr', password: 'motdepasse' });
    const withOld = await request(app)
      .post('/users/signin')
      .send({ email: 'alice@test.fr', password: 'motdepasse' });

    expect(withNew.statusCode).toBe(200);
    expect(withOld.statusCode).toBe(401);
  });

  it('refuse un token inconnu (400)', async () => {
    const res = await confirm('token-inconnu');

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Lien invalide ou expiré');
  });

  it('refuse un lien déjà utilisé (400)', async () => {
    const { auth } = await createUser();
    const token = await askAndGetToken(auth);
    await confirm(token);

    const res = await confirm(token);

    expect(res.statusCode).toBe(400);
  });

  it('refuse un lien expiré (400) et garde l’adresse actuelle', async () => {
    const { user, auth } = await createUser();
    const token = await askAndGetToken(auth);
    await User.updateOne({ _id: user._id }, { emailChangeExpires: new Date(Date.now() - 1000) });

    const res = await confirm(token);

    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Lien invalide ou expiré');
    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe('alice@test.fr');
  });

  it('après une nouvelle demande, l’ancien lien est refusé et le nouveau marche', async () => {
    const { user, auth } = await createUser();
    const oldToken = await askAndGetToken(auth, 'faute@test.fr');
    const newToken = await askAndGetToken(auth, 'bonne@test.fr');

    const withOld = await confirm(oldToken);
    expect(withOld.statusCode).toBe(400);

    const withNew = await confirm(newToken);
    expect(withNew.statusCode).toBe(200);
    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe('bonne@test.fr');
  });

  it('refuse si l’adresse a été prise entre-temps par un autre compte (409)', async () => {
    const { user, auth } = await createUser();
    const token = await askAndGetToken(auth);
    await User.create({ firstname: 'Bob', lastname: 'Durand', email: 'nouvelle@test.fr' });

    const res = await confirm(token);

    expect(res.statusCode).toBe(409);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Adresse déjà utilisée');
    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe('alice@test.fr');
  });
});

describe('GET /users/me : pendingEmail', () => {
  it('renvoie pendingEmail quand une demande est en cours', async () => {
    const { auth } = await createUser();
    await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.user.email).toBe('alice@test.fr');
    expect(res.body.user.pendingEmail).toBe('nouvelle@test.fr');
    expect(res.body.user.emailChangeToken).toBeUndefined(); // le token ne part que par e-mail
  });

  it('ne renvoie pas pendingEmail si la demande a expiré', async () => {
    const { user, auth } = await createUser();
    await askChange(auth, { newEmail: 'nouvelle@test.fr', password: 'motdepasse' });
    await User.updateOne({ _id: user._id }, { emailChangeExpires: new Date(Date.now() - 1000) });

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.user.pendingEmail).toBeUndefined();
  });

  it('ne renvoie pas pendingEmail sans demande en cours', async () => {
    const { auth } = await createUser();

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.user.pendingEmail).toBeUndefined();
  });
});
