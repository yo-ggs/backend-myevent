// Token de connexion (JWT) : création (modules/token) et lecture dans le header (modules/auth)
const jwt = require('jsonwebtoken');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

assertTestDatabase();
const User = require('../models/users');
const createToken = require('../modules/token');
const getUserFromHeaders = require('../modules/auth');

const DAY = 24 * 60 * 60; // en secondes, comme les dates d'un JWT

// Header envoyé par le front
const bearer = (token) => ({ authorization: `Bearer ${token}` });

beforeEach(clearDatabase);
afterAll(closeDatabase);

describe('createToken', () => {
  it("crée un JWT signé qui contient l'id de l'utilisateur et sa version de token", async () => {
    const { user } = await createLoggedUser();

    const payload = jwt.verify(createToken(user), process.env.JWT_SECRET);

    expect(payload.userId).toBe(user.id);
    expect(payload.tokenVersion).toBe(0);
  });

  it('le token est valable 30 jours', async () => {
    const { user } = await createLoggedUser();

    const payload = jwt.verify(createToken(user), process.env.JWT_SECRET);

    expect(payload.exp - payload.iat).toBe(30 * DAY);
  });
});

describe('getUserFromHeaders', () => {
  it("renvoie l'utilisateur du token, sans son mot de passe", async () => {
    const { user, token } = await createLoggedUser();
    await User.updateOne({ _id: user._id }, { password: 'hash' });

    const found = await getUserFromHeaders(bearer(token));

    expect(found.id).toBe(user.id);
    expect(found.password).toBeUndefined();
  });

  it.each([
    ['sans header', {}],
    ['sans « Bearer »', { authorization: 'abc' }],
    ['avec un token qui n’est pas un JWT', bearer('abc123')],
  ])('renvoie null %s', async (_, headers) => {
    await createLoggedUser();

    expect(await getUserFromHeaders(headers)).toBeNull();
  });

  it('renvoie null si le token est signé avec une autre clé', async () => {
    const { user } = await createLoggedUser();
    const fake = jwt.sign({ userId: user.id, tokenVersion: 0 }, 'une-autre-cle');

    expect(await getUserFromHeaders(bearer(fake))).toBeNull();
  });

  it('renvoie null si le token a expiré', async () => {
    const { user } = await createLoggedUser();
    const yesterday = Math.floor(Date.now() / 1000) - DAY;
    const expired = jwt.sign(
      { userId: user.id, tokenVersion: 0, exp: yesterday },
      process.env.JWT_SECRET,
    );

    expect(await getUserFromHeaders(bearer(expired))).toBeNull();
  });

  it("renvoie null après une déconnexion (version de token changée)", async () => {
    const { user, token } = await createLoggedUser();
    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });

    expect(await getUserFromHeaders(bearer(token))).toBeNull();
  });

  it("renvoie null si le compte n'existe plus", async () => {
    const { user, token } = await createLoggedUser();
    await User.deleteOne({ _id: user._id });

    expect(await getUserFromHeaders(bearer(token))).toBeNull();
  });
});
