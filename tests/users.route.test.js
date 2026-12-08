// Inscription et connexion (contrat : docs/api.md)
const request = require('supertest');
const bcrypt = require('bcrypt');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
} = require('./setup/db');

assertTestDatabase();
const app = require('../app');
const User = require('../models/users');

const newUser = {
  firstname: 'Alice',
  lastname: 'Martin',
  email: 'alice@test.fr',
  password: 'motdepasse',
};

beforeAll(() => User.init()); // construit l'index unique sur email
beforeEach(async () => {
  await clearDatabase();
  sendVerificationEmail.mockClear(); // remet à zéro le compteur d'appels entre deux tests
});
afterAll(closeDatabase);

describe('POST /users/signup', () => {
  it('crée le compte et renvoie un token', async () => {
    const res = await request(app).post('/users/signup').send(newUser);

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ firstname: "Alice", lastname: "Martin", email: newUser.email });
    expect(res.body.user.avatar).toBeUndefined(); // la photo est facultative

    const user = await User.findOne({ email: newUser.email });
    expect(user.password).not.toBe(newUser.password); // le mot de passe est hashé
  });

  it('refuse un champ manquant (400)', async () => {
    const res = await request(app)
      .post('/users/signup')
      .send({ email: 'alice@test.fr' });
    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });

  it('refuse un email déjà utilisé (409)', async () => {
    await request(app).post('/users/signup').send(newUser);
    const res = await request(app).post('/users/signup').send(newUser);
    expect(res.statusCode).toBe(409);
    expect(res.body.result).toBe(false);
  });
});

describe('POST /users/signin', () => {
  // L'utilisateur est créé directement en base (mot de passe hashé avec bcrypt),
  // pour ne pas dépendre de la route signup (qui exige une photo et appelle Cloudinary).
  const createUser = (isVerified) =>
    User.create({
      firstname: newUser.firstname,
      lastname: newUser.lastname,
      email: newUser.email,
      password: bcrypt.hashSync(newUser.password, 10),
      token: 'token-signin-test',
      isVerified,
    });

  it("connecte l'utilisateur vérifié et renvoie le user et son token", async () => {
    await createUser(true);

    const res = await request(app)
      .post('/users/signin')
      .send({ email: newUser.email, password: newUser.password });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.token).toBe('token-signin-test');
    expect(res.body.user.email).toBe(newUser.email);
    expect(res.body.user.password).toBeUndefined(); // le hash ne part jamais vers le front
    expect(res.body.user.onboardingDone).toBe(false); // utilisé par le front pour la redirection
  });

  it('refuse un mauvais mot de passe (401)', async () => {
    await createUser(true);

    const res = await request(app)
      .post('/users/signin')
      .send({ email: newUser.email, password: 'mauvais' });

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
    expect(res.body.error).toBe('Email ou mot de passe incorrect');
    expect(res.body.token).toBeUndefined();
  });

  it('refuse un email inconnu (401, même message)', async () => {
    const res = await request(app)
      .post('/users/signin')
      .send({ email: 'inconnu@test.fr', password: newUser.password });

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
    expect(res.body.error).toBe('Email ou mot de passe incorrect');
  });

  it('bloque un email non vérifié (403)', async () => {
    await createUser(false);

    const res = await request(app)
      .post('/users/signin')
      .send({ email: newUser.email, password: newUser.password });

    expect(res.statusCode).toBe(403);
    expect(res.body.result).toBe(false);
    expect(res.body.token).toBeUndefined();
  });

  it('refuse une requête incomplète (400)', async () => {
    const res = await request(app)
      .post('/users/signin')
      .send({ email: newUser.email });

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });
});
