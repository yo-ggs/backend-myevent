// Mot de passe oublié depuis l'écran « Se connecter » (contrat : docs/api.md)
// 1. POST /users/forgot-password envoie un lien valable 1 h
// 2. GET /users/reset-password/:token affiche un formulaire (page HTML)
// 3. POST /users/reset-password/:token enregistre le nouveau mot de passe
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

const HOUR = 60 * 60 * 1000;

// User connecté, compte validé, avec un vrai mot de passe hashé
async function createUser() {
  const { user, auth } = await createLoggedUser();
  user.email = 'alice@test.fr';
  user.password = bcrypt.hashSync('ancien', 10);
  user.isVerified = true;
  await user.save();
  return { user, auth };
}

// Demande depuis l'app (écran « Mot de passe oublié »)
const askReset = (body) => request(app).post('/users/forgot-password').send(body);

// Clic sur le lien reçu par e-mail
const openLink = (token) => request(app).get(`/users/reset-password/${token}`);

// Envoi du formulaire de la page : un formulaire HTML envoie du « x-www-form-urlencoded »
const submitForm = (token, body) =>
  request(app).post(`/users/reset-password/${token}`).type('form').send(body);

// Fait une demande et renvoie le token reçu « par e-mail » (lu en base)
async function askAndGetToken(email = 'alice@test.fr') {
  await askReset({ email });
  const user = await User.findOne({ email });
  return user.resetPasswordToken;
}

const signin = (password) =>
  request(app).post('/users/signin').send({ email: 'alice@test.fr', password });

beforeAll(() => User.init()); // construit l'index unique sur email
beforeEach(async () => {
  await clearDatabase();
  sendEmail.mockClear();
});
afterAll(closeDatabase);

describe('POST /users/forgot-password', () => {
  it('crée un token valable 1 h, différent du token de connexion', async () => {
    const { user, auth } = await createUser();
    const before = Date.now();

    const res = await askReset({ email: 'alice@test.fr' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ result: true });
    const inDb = await User.findById(user._id);
    expect(inDb.resetPasswordToken).toEqual(expect.any(String));
    expect(auth.Authorization).not.toContain(inDb.resetPasswordToken);
    const expires = inDb.resetPasswordExpires.getTime();
    expect(expires).toBeGreaterThanOrEqual(before + HOUR);
    expect(expires).toBeLessThanOrEqual(Date.now() + HOUR);
  });

  it('ne change pas encore le mot de passe', async () => {
    await createUser();

    await askReset({ email: 'alice@test.fr' });

    expect((await signin('ancien')).statusCode).toBe(200);
  });

  it('envoie un e-mail mis en forme avec le lien vers le formulaire', async () => {
    await createUser();

    await askReset({ email: 'alice@test.fr' });

    const inDb = await User.findOne({ email: 'alice@test.fr' });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      'alice@test.fr',
      expect.any(String),
      expect.stringContaining(`/users/reset-password/${inDb.resetPasswordToken}`),
    );
    const html = sendEmail.mock.calls[0][2];
    expect(html).toContain('<!DOCTYPE html>'); // modules/emailLayout.js
  });

  it('retrouve le compte même avec des majuscules et des espaces', async () => {
    await createUser();

    const res = await askReset({ email: '  Alice@Test.FR ' });

    expect(res.statusCode).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('email inconnu : même réponse (pour ne pas révéler qui a un compte), sans e-mail', async () => {
    await createUser();

    const res = await askReset({ email: 'inconnu@test.fr' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ result: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('une nouvelle demande remplace la précédente (nouveau token)', async () => {
    await createUser();
    const first = await askAndGetToken();

    const second = await askAndGetToken();

    expect(second).not.toBe(first);
  });

  it.each([
    ['email absent', {}],
    ['email vide', { email: '   ' }],
  ])('refuse une requête invalide : %s (400)', async (_cas, body) => {
    const res = await askReset(body);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('e-mail impossible à envoyer → 500', async () => {
    await createUser();
    sendEmail.mockResolvedValueOnce({ data: null, error: new Error('Brevo en panne') });
    jest.spyOn(console, 'error').mockImplementation(() => {}); // pas de log rouge dans les tests

    const res = await askReset({ email: 'alice@test.fr' });

    expect(res.statusCode).toBe(500);
    expect(res.body.result).toBe(false);
    console.error.mockRestore();
  });
});

// Ouvert depuis l'e-mail, dans le navigateur : répond par une page HTML
describe('GET /users/reset-password/:token', () => {
  it('affiche un formulaire qui renvoie vers la même adresse en POST', async () => {
    await createUser();
    const token = await askAndGetToken();

    const res = await openLink(token);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toMatch(/<form[^>]*method="post"/i);
    expect(res.text).toMatch(/<input[^>]*name="password"/);
  });

  it('refuse un token inconnu (400)', async () => {
    const res = await openLink('token-inconnu');

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Lien invalide ou expiré');
    expect(res.text).not.toMatch(/<form/i);
  });

  it('refuse un lien expiré (400)', async () => {
    const { user } = await createUser();
    const token = await askAndGetToken();
    await User.updateOne({ _id: user._id }, { resetPasswordExpires: new Date(Date.now() - 1000) });

    const res = await openLink(token);

    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Lien invalide ou expiré');
  });
});

describe('POST /users/reset-password/:token', () => {
  it('change le mot de passe : signin marche avec le nouveau, plus avec l’ancien', async () => {
    await createUser();
    const token = await askAndGetToken();

    const res = await submitForm(token, { password: 'nouveau' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Mot de passe modifié');
    expect((await signin('nouveau')).statusCode).toBe(200);
    expect((await signin('ancien')).statusCode).toBe(401);
  });

  it('enregistre le mot de passe hashé et vide le token et l’expiration', async () => {
    const { user } = await createUser();
    const token = await askAndGetToken();

    await submitForm(token, { password: 'nouveau' });

    const inDb = await User.findById(user._id);
    expect(inDb.password).not.toBe('nouveau');
    expect(bcrypt.compareSync('nouveau', inDb.password)).toBe(true);
    expect(inDb.resetPasswordToken).toBeUndefined();
    expect(inDb.resetPasswordExpires).toBeUndefined();
  });

  it('déconnecte les sessions ouvertes (l’ancien token de connexion ne marche plus)', async () => {
    const { auth } = await createUser();
    const token = await askAndGetToken();

    await submitForm(token, { password: 'nouveau' });

    const res = await request(app).get('/users/me').set(auth);
    expect(res.statusCode).toBe(401);
  });

  it('refuse un lien déjà utilisé (400)', async () => {
    await createUser();
    const token = await askAndGetToken();
    await submitForm(token, { password: 'nouveau' });

    const res = await submitForm(token, { password: 'encore' });

    expect(res.statusCode).toBe(400);
    expect((await signin('nouveau')).statusCode).toBe(200);
  });

  it('refuse un lien expiré (400) et garde l’ancien mot de passe', async () => {
    const { user } = await createUser();
    const token = await askAndGetToken();
    await User.updateOne({ _id: user._id }, { resetPasswordExpires: new Date(Date.now() - 1000) });

    const res = await submitForm(token, { password: 'nouveau' });

    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Lien invalide ou expiré');
    expect((await signin('ancien')).statusCode).toBe(200);
  });

  it('après une nouvelle demande, l’ancien lien est refusé', async () => {
    await createUser();
    const oldToken = await askAndGetToken();
    await askAndGetToken();

    const res = await submitForm(oldToken, { password: 'nouveau' });

    expect(res.statusCode).toBe(400);
  });

  it('refuse un mot de passe vide (400) sans consommer le lien', async () => {
    await createUser();
    const token = await askAndGetToken();

    const res = await submitForm(token, { password: '   ' });

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect((await signin('ancien')).statusCode).toBe(200);
    // le lien marche encore : l'utilisateur peut réessayer
    expect((await openLink(token)).statusCode).toBe(200);
  });
});
