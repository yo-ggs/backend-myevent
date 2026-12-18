// Inscription, validation de l'e-mail et connexion (contrat : docs/api.md)
const request = require('supertest');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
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

// Cloudinary est remplacé par une fausse version : aucune vraie photo n'est envoyée
jest.mock('../config/cloudinary', () => ({
  uploader: {
    upload: jest.fn().mockResolvedValue({
      secure_url: 'https://res.cloudinary.com/demo/avatar.jpg',
      public_id: 'myevent/tests/avatar',
    }),
    destroy: jest.fn().mockResolvedValue({ result: 'ok' }),
  },
}));

assertTestDatabase();
require('../models/connection'); // la connexion est ouverte par bin/www, que les tests ne lancent pas
const app = require('../app');
const User = require('../models/users');
const Participant = require('../models/participants');
const sendEmail = require('../modules/sendEmail');
const cloudinary = require('../config/cloudinary');

const newUser = {
  firstname: 'Alice',
  lastname: 'Martin',
  email: 'alice@test.fr',
  password: 'motdepasse',
};

beforeAll(() => User.init()); // construit l'index unique sur email
beforeEach(async () => {
  await clearDatabase();
  sendEmail.mockClear(); // remet à zéro le compteur d'appels entre deux tests
});
afterAll(closeDatabase);

describe('POST /users/signup', () => {
  it('crée le compte sans photo et renvoie un token', async () => {
    const res = await request(app).post('/users/signup').send(newUser);

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    // le token est un JWT signé par le serveur, avec l'id du nouveau compte
    const payload = jwt.verify(res.body.token, process.env.JWT_SECRET);
    expect(payload.userId).toBe(res.body.user.id);
    expect(res.body.user).toMatchObject({
      firstname: 'Alice',
      lastname: 'Martin',
      email: newUser.email,
    });
    expect(res.body.user.avatar).toBeUndefined(); // la photo est facultative

    const user = await User.findOne({ email: newUser.email });
    expect(user.password).not.toBe(newUser.password); // le mot de passe est hashé
  });

  it('crée le compte avec une photo envoyée sur Cloudinary', async () => {
    const res = await request(app)
      .post('/users/signup')
      .field(newUser)
      .attach('photo', Buffer.from('fake-image'), {
        filename: 'avatar.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.statusCode).toBe(201);
    expect(res.body.user.avatar).toMatchObject({
      url: 'https://res.cloudinary.com/demo/avatar.jpg',
      publicId: 'myevent/tests/avatar',
    });
  });

  it("crée un compte non validé et envoie l'e-mail avec le token de vérification", async () => {
    const res = await request(app).post('/users/signup').send(newUser);

    const user = await User.findOne({ email: newUser.email });
    expect(user.isVerified).toBe(false);
    expect(user.verificationToken).toEqual(expect.any(String));
    expect(user.verificationToken).not.toBe(res.body.token); // différent du token de connexion

    // e-mail envoyé à l'adresse du compte, avec le lien de validation dans le texte
    expect(sendEmail).toHaveBeenCalledWith(
      newUser.email,
      expect.any(String),
      expect.stringContaining(`/users/verify/${user.verificationToken}`),
    );
    expect(JSON.stringify(res.body)).not.toContain(user.verificationToken); // jamais renvoyé au front
  });

  it("crée quand même le compte si l'e-mail ne part pas", async () => {
    sendEmail.mockResolvedValueOnce({
      data: null,
      error: { message: 'Resend indisponible' },
    });
    jest.spyOn(console, 'error').mockImplementationOnce(() => {}); // évite l'erreur attendue dans la sortie

    const res = await request(app).post('/users/signup').send(newUser);

    expect(res.statusCode).toBe(201);
    expect(await User.findOne({ email: newUser.email })).not.toBeNull();
  });

  it('refuse un champ manquant (400)', async () => {
    const res = await request(app).post('/users/signup').send({ email: 'alice@test.fr' });
    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });

  it('refuse un email déjà utilisé par un compte validé (409)', async () => {
    await request(app).post('/users/signup').send(newUser);
    await User.updateOne({ email: newUser.email }, { isVerified: true });
    const res = await request(app).post('/users/signup').send(newUser);
    expect(res.statusCode).toBe(409);
    expect(res.body.result).toBe(false);
  });

  it('adresse prise par un compte jamais validé : il est supprimé (avec sa photo) et le nouveau est créé', async () => {
    const old = await User.create({
      ...newUser,
      firstname: 'Jean',
      isVerified: false,
      avatar: { url: 'https://res.cloudinary.com/demo/old.jpg', publicId: 'myevent/old' },
    });
    cloudinary.uploader.destroy.mockClear();

    const res = await request(app).post('/users/signup').send(newUser);

    expect(res.statusCode).toBe(201);
    expect(await User.findById(old._id)).toBeNull();
    const users = await User.find({ email: newUser.email });
    expect(users).toHaveLength(1);
    expect(users[0].firstname).toBe('Alice');
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/old');
  });

  it('un compte non validé expire dans 24 h (supprimé par MongoDB, index TTL)', async () => {
    const before = Date.now();
    await request(app).post('/users/signup').send(newUser);

    const user = await User.findOne({ email: newUser.email });
    const in24h = before + 24 * 60 * 60 * 1000;
    expect(user.expiresAt.getTime()).toBeGreaterThanOrEqual(in24h);
    expect(user.expiresAt.getTime()).toBeLessThan(in24h + 60 * 1000);
    // l'index TTL existe bien sur expiresAt
    const indexes = await User.collection.indexes();
    expect(indexes).toContainEqual(
      expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 }),
    );
  });

  it("l'e-mail de validation est mis en forme, avec un bouton « Valider mon adresse e-mail »", async () => {
    await request(app).post('/users/signup').send(newUser);

    const user = await User.findOne({ email: newUser.email });
    const [, subject, html] = sendEmail.mock.calls[0];
    expect(subject).toBe('Confirme ton adresse e-mail');
    expect(html).toContain('<!DOCTYPE html>'); // e-mail complet (modules/emailLayout.js)
    expect(html).toMatch(
      new RegExp(
        `<a href="[^"]*/users/verify/${user.verificationToken}"[^>]*>\\s*Valider mon adresse e-mail`,
      ),
    );
  });
});

// La route est ouverte depuis l'e-mail, dans le navigateur : elle répond par une page HTML
describe('GET /users/verify/:token', () => {
  it('valide le compte avec le bon token et supprime le token', async () => {
    await request(app).post('/users/signup').send(newUser);
    const { verificationToken } = await User.findOne({ email: newUser.email });

    const res = await request(app).get(`/users/verify/${verificationToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Adresse validée');
    const user = await User.findOne({ email: newUser.email });
    expect(user.isVerified).toBe(true);
    expect(user.verificationToken).toBeUndefined();
    expect(user.expiresAt).toBeUndefined(); // compte validé : plus de suppression automatique
  });

  it('refuse un token inconnu (400)', async () => {
    const res = await request(app).get('/users/verify/token-inconnu');
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Lien invalide');
  });

  it('refuse un lien déjà utilisé (400)', async () => {
    await request(app).post('/users/signup').send(newUser);
    const { verificationToken } = await User.findOne({ email: newUser.email });
    await request(app).get(`/users/verify/${verificationToken}`);

    const res = await request(app).get(`/users/verify/${verificationToken}`);

    expect(res.statusCode).toBe(400);
    expect(res.text).toContain('Lien invalide');
  });
});

describe('POST /users/resend-email', () => {
  it("génère un nouveau token qui remplace l'ancien et renvoie l'e-mail", async () => {
    const { user, auth } = await createLoggedUser('token-test', { isVerified: false });
    user.verificationToken = 'ancien-token';
    await user.save();

    const res = await request(app).post('/users/resend-email').set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    const updated = await User.findById(user._id);
    expect(updated.verificationToken).toEqual(expect.any(String));
    expect(updated.verificationToken).not.toBe('ancien-token');
    // encore 24 h pour valider : le délai de suppression automatique repart
    expect(updated.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
    expect(sendEmail).toHaveBeenCalledWith(
      user.email,
      expect.any(String),
      expect.stringContaining(`/users/verify/${updated.verificationToken}`),
    );

    expect(sendEmail.mock.calls[0][2]).toContain('Valider mon adresse e-mail'); // même e-mail mis en forme

    // l'ancien lien ne fonctionne plus, le nouveau oui
    expect((await request(app).get('/users/verify/ancien-token')).statusCode).toBe(400);
    expect((await request(app).get(`/users/verify/${updated.verificationToken}`)).statusCode).toBe(
      200,
    );
  });

  it("adresse corrigée : remplace l'e-mail du compte et envoie le lien à la nouvelle adresse", async () => {
    const { user, auth } = await createLoggedUser('token-test', { isVerified: false });

    const res = await request(app)
      .post('/users/resend-email')
      .set(auth)
      .send({ email: '  Corrigee@Test.fr ' });

    expect(res.statusCode).toBe(200);
    expect(res.body.email).toBe('corrigee@test.fr');
    const updated = await User.findById(user._id);
    expect(updated.email).toBe('corrigee@test.fr');
    expect(sendEmail).toHaveBeenCalledWith('corrigee@test.fr', expect.any(String), expect.any(String));
  });

  it('adresse corrigée déjà utilisée (409) ou mal formée (400) : rien ne change', async () => {
    const { user, auth } = await createLoggedUser('token-test', { isVerified: false });
    await User.create({ firstname: 'A', lastname: 'B', email: 'prise@test.fr' });

    const taken = await request(app).post('/users/resend-email').set(auth).send({ email: 'prise@test.fr' });
    const invalid = await request(app).post('/users/resend-email').set(auth).send({ email: 'pas-un-mail' });

    expect(taken.statusCode).toBe(409);
    expect(invalid.statusCode).toBe(400);
    expect((await User.findById(user._id)).email).toBe(user.email);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await request(app).post('/users/resend-email');
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });

  it('refuse un compte déjà validé (400)', async () => {
    const { user, auth } = await createLoggedUser();
    user.isVerified = true;
    await user.save();

    const res = await request(app).post('/users/resend-email').set(auth);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("renvoie 500 si l'e-mail ne part pas", async () => {
    const { auth } = await createLoggedUser('token-test', { isVerified: false });
    sendEmail.mockResolvedValueOnce({
      data: null,
      error: { message: 'Resend indisponible' },
    });
    jest.spyOn(console, 'error').mockImplementationOnce(() => {});

    const res = await request(app).post('/users/resend-email').set(auth);

    expect(res.statusCode).toBe(500);
    expect(res.body.result).toBe(false);
  });
});

describe('compte dont l’e-mail n’est pas encore validé', () => {
  it('est refusé (403) sur les routes protégées', async () => {
    const { auth } = await createLoggedUser('non-valide', { isVerified: false });

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ name: 'Apéro', type: 'apero', date: new Date(Date.now() + 86400000) });

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ result: false, error: 'Valide ton adresse e-mail pour continuer.' });
  });

  it('garde l’accès aux routes appelées pendant la validation de l’e-mail', async () => {
    const { auth } = await createLoggedUser('non-valide', { isVerified: false });

    expect((await request(app).get('/users/me').set(auth)).statusCode).toBe(200);
    // l'app lit les notifications toutes les 5 s dès l'inscription ; les modifier reste refusé
    expect((await request(app).get('/notifications').set(auth)).statusCode).toBe(200);
    expect((await request(app).patch('/notifications/read-all').set(auth)).statusCode).toBe(403);
    expect((await request(app).post('/users/resend-email').set(auth)).statusCode).toBe(200);
    expect((await request(app).post('/users/signout').set(auth)).statusCode).toBe(200);
  });
});

describe('GET /users/me', () => {
  it('renvoie le user connecté avec isVerified', async () => {
    const { user, auth } = await createLoggedUser('token-test', { isVerified: false });

    const res = await request(app).get('/users/me').set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.user).toMatchObject({
      email: user.email,
      isVerified: false,
    });
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.verificationToken).toBeUndefined();
  });

  it('indique isVerified = true après le clic sur le lien', async () => {
    const { user, auth } = await createLoggedUser();
    user.verificationToken = 'lien-test';
    await user.save();
    await request(app).get('/users/verify/lien-test');

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.user.isVerified).toBe(true);
  });

  it('renvoie les compteurs : events créés et participations (sans ses propres events)', async () => {
    const { user, auth } = await createLoggedUser();
    const eventId = () => new mongoose.Types.ObjectId(); // faux event : countDocuments ne vérifie pas qu'il existe
    await Participant.insertMany([
      { event: eventId(), user: user._id, role: 'organiser', status: 'accepted' }, // créé
      { event: eventId(), user: user._id, role: 'organiser', status: 'accepted' }, // créé
      { event: eventId(), user: user._id, role: 'guest', status: 'accepted' }, // participation
      { event: eventId(), user: user._id, role: 'coorganiser', status: 'accepted' }, // participation (co-organisateur)
      { event: eventId(), user: user._id, role: 'guest', status: 'invited' }, // pas encore accepté
      { event: eventId(), user: user._id, role: 'guest', status: 'declined' }, // refusé
    ]);

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.stats).toEqual({ created: 2, participations: 2 });
  });

  it('renvoie des compteurs à 0 pour un nouveau compte', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app).get('/users/me').set(auth);

    expect(res.body.stats).toEqual({ created: 0, participations: 0 });
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await request(app).get('/users/me');
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

describe('POST /users/signin', () => {
  // L'utilisateur est créé directement en base (mot de passe hashé avec bcrypt),
  // pour ne pas dépendre de la route signup.
  const createUser = (isVerified) =>
    User.create({
      firstname: newUser.firstname,
      lastname: newUser.lastname,
      email: newUser.email,
      password: bcrypt.hashSync(newUser.password, 10),
      isVerified,
    });

  it("connecte l'utilisateur vérifié et renvoie le user et son token", async () => {
    const user = await createUser(true);

    const res = await request(app)
      .post('/users/signin')
      .send({ email: newUser.email, password: newUser.password });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    // le token est un JWT signé par le serveur, avec l'id du compte
    expect(jwt.verify(res.body.token, process.env.JWT_SECRET).userId).toBe(user.id);
    // et il donne accès aux routes protégées
    const me = await request(app)
      .get('/users/me')
      .set({ Authorization: `Bearer ${res.body.token}` });
    expect(me.statusCode).toBe(200);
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
    const res = await request(app).post('/users/signin').send({ email: newUser.email });

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });
});

describe('PUT /users/me', () => {
  it('modifie le prénom et le nom, et renvoie le user mis à jour', async () => {
    const { user, auth } = await createLoggedUser();

    const res = await request(app)
      .put('/users/me')
      .set(auth)
      .send({ firstname: 'Alicia', lastname: 'Dupont' });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.user).toMatchObject({
      id: user.id,
      firstname: 'Alicia',
      lastname: 'Dupont',
      email: user.email,
    });
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.token).toBeUndefined();

    const inDb = await User.findById(user._id);
    expect(inDb.firstname).toBe('Alicia');
    expect(inDb.lastname).toBe('Dupont');
  });

  it('retire les espaces avant et après', async () => {
    const { user, auth } = await createLoggedUser();

    await request(app)
      .put('/users/me')
      .set(auth)
      .send({ firstname: '  Alicia ', lastname: ' Dupont  ' });

    const inDb = await User.findById(user._id);
    expect(inDb.firstname).toBe('Alicia');
    expect(inDb.lastname).toBe('Dupont');
  });

  it('ne modifie pas les autres champs (email, tokenVersion…)', async () => {
    const { user, auth } = await createLoggedUser();

    await request(app)
      .put('/users/me')
      .set(auth)
      .send({ firstname: 'Alicia', lastname: 'Dupont', email: 'pirate@test.fr', tokenVersion: 5 });

    const inDb = await User.findById(user._id);
    expect(inDb.email).toBe(user.email);
    expect(inDb.tokenVersion).toBe(0);
  });

  it.each([
    ['prénom absent', { lastname: 'Dupont' }],
    ['nom absent', { firstname: 'Alicia' }],
    ['prénom vide (que des espaces)', { firstname: '   ', lastname: 'Dupont' }],
  ])('refuse une requête invalide : %s (400)', async (_cas, body) => {
    const { user, auth } = await createLoggedUser();

    const res = await request(app).put('/users/me').set(auth).send(body);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    const inDb = await User.findById(user._id);
    expect(inDb.firstname).toBe('Test'); // rien n'a changé
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await request(app)
      .put('/users/me')
      .send({ firstname: 'Alicia', lastname: 'Dupont' });

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

describe('PUT /users/me/avatar', () => {
  // Fausse photo envoyée comme un vrai formulaire (champ « photo », même nom qu'à l'inscription)
  const sendPhoto = (auth) =>
    request(app).put('/users/me/avatar').set(auth).attach('photo', Buffer.from('fake-image'), {
      filename: 'avatar.jpg',
      contentType: 'image/jpeg',
    });

  beforeEach(() => {
    cloudinary.uploader.upload.mockClear();
    cloudinary.uploader.destroy.mockClear();
  });

  it('envoie la photo sur Cloudinary, l’enregistre et renvoie le user mis à jour', async () => {
    const { user, auth } = await createLoggedUser();

    const res = await sendPhoto(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.user).toMatchObject({
      id: user.id,
      firstname: user.firstname,
      email: user.email,
      avatar: {
        url: 'https://res.cloudinary.com/demo/avatar.jpg',
        publicId: 'myevent/tests/avatar',
      },
    });
    expect(res.body.user.token).toBeUndefined();
    expect(cloudinary.uploader.upload).toHaveBeenCalledTimes(1);

    const inDb = await User.findById(user._id);
    expect(inDb.avatar.publicId).toBe('myevent/tests/avatar');
  });

  it('supprime l’ancienne photo sur Cloudinary', async () => {
    const { user, auth } = await createLoggedUser();
    user.avatar = {
      url: 'https://res.cloudinary.com/demo/ancienne.jpg',
      publicId: 'myevent/ancienne',
    };
    await user.save();

    await sendPhoto(auth);

    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/ancienne');
  });

  it('ne supprime rien sur Cloudinary si le user n’avait pas de photo', async () => {
    const { auth } = await createLoggedUser();

    await sendPhoto(auth);

    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it('refuse une requête sans photo (400)', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app).put('/users/me/avatar').set(auth);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(cloudinary.uploader.upload).not.toHaveBeenCalled();
  });

  it('refuse un fichier qui n’est pas une image (400)', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app)
      .put('/users/me/avatar')
      .set(auth)
      .attach('photo', Buffer.from('fake-pdf'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      });

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(cloudinary.uploader.upload).not.toHaveBeenCalled();
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await sendPhoto({});

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
    expect(cloudinary.uploader.upload).not.toHaveBeenCalled();
  });
});

describe('PUT /users/me/password', () => {
  // User connecté avec un vrai mot de passe hashé (createLoggedUser n'en met pas)
  const createUserWithPassword = async () => {
    const { user, auth } = await createLoggedUser();
    user.password = bcrypt.hashSync('ancien-mdp', 10);
    user.isVerified = true; // pour pouvoir tester signin ensuite
    await user.save();
    return { user, auth };
  };

  const changePassword = (auth, body) =>
    request(app).put('/users/me/password').set(auth).send(body);

  it('enregistre le nouveau mot de passe, hashé avec bcrypt', async () => {
    const { user, auth } = await createUserWithPassword();

    const res = await changePassword(auth, {
      currentPassword: 'ancien-mdp',
      newPassword: 'nouveau-mdp',
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.password).toBeUndefined();

    const inDb = await User.findById(user._id);
    expect(inDb.password).not.toBe('nouveau-mdp'); // jamais en clair
    expect(bcrypt.compareSync('nouveau-mdp', inDb.password)).toBe(true);
    expect(bcrypt.compareSync('ancien-mdp', inDb.password)).toBe(false);
  });

  it('après le changement : signin marche avec le nouveau, plus avec l’ancien', async () => {
    const { user, auth } = await createUserWithPassword();
    await changePassword(auth, { currentPassword: 'ancien-mdp', newPassword: 'nouveau-mdp' });

    const withNew = await request(app)
      .post('/users/signin')
      .send({ email: user.email, password: 'nouveau-mdp' });
    const withOld = await request(app)
      .post('/users/signin')
      .send({ email: user.email, password: 'ancien-mdp' });

    expect(withNew.statusCode).toBe(200);
    expect(withOld.statusCode).toBe(401);
  });

  it('refuse un mot de passe actuel incorrect (403) et ne change rien', async () => {
    const { user, auth } = await createUserWithPassword();

    const res = await changePassword(auth, {
      currentPassword: 'mauvais-mdp',
      newPassword: 'nouveau-mdp',
    });

    expect(res.statusCode).toBe(403);
    expect(res.body.result).toBe(false);
    const inDb = await User.findById(user._id);
    expect(bcrypt.compareSync('ancien-mdp', inDb.password)).toBe(true);
  });

  it.each([
    ['mot de passe actuel absent', { newPassword: 'nouveau-mdp' }],
    ['nouveau mot de passe absent', { currentPassword: 'ancien-mdp' }],
    ['nouveau mot de passe vide', { currentPassword: 'ancien-mdp', newPassword: '' }],
  ])('refuse une requête invalide : %s (400)', async (_cas, body) => {
    const { user, auth } = await createUserWithPassword();

    const res = await changePassword(auth, body);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    const inDb = await User.findById(user._id);
    expect(bcrypt.compareSync('ancien-mdp', inDb.password)).toBe(true);
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await changePassword(
      {},
      {
        currentPassword: 'ancien-mdp',
        newPassword: 'nouveau-mdp',
      },
    );

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

describe('POST /users/signout', () => {
  it('l’ancien token ne permet plus d’accéder aux routes protégées', async () => {
    const { user, auth } = await createLoggedUser();

    const res = await request(app).post('/users/signout').set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);

    // l'ancien token est refusé
    const me = await request(app).get('/users/me').set(auth);
    expect(me.statusCode).toBe(401);

    // la version de token a augmenté en base : les tokens déjà donnés ne marchent plus
    const inDb = await User.findById(user._id);
    expect(inDb.tokenVersion).toBe(1);
  });

  it('permet de se reconnecter ensuite avec email et mot de passe', async () => {
    const { user, auth } = await createLoggedUser();
    user.password = bcrypt.hashSync('motdepasse', 10);
    user.isVerified = true;
    await user.save();
    await request(app).post('/users/signout').set(auth);

    const res = await request(app)
      .post('/users/signin')
      .send({ email: user.email, password: 'motdepasse' });

    expect(res.statusCode).toBe(200);
    // le token renvoyé par signin est le nouveau, et il fonctionne
    const me = await request(app)
      .get('/users/me')
      .set({ Authorization: `Bearer ${res.body.token}` });
    expect(me.statusCode).toBe(200);
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await request(app).post('/users/signout');

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

describe('GET /users/search', () => {
  let auth;
  const add = (firstname, lastname) =>
    User.create({
      firstname,
      lastname,
      email: `${lastname.toLowerCase()}@test.fr`,
      isVerified: true,
    });

  beforeEach(async () => {
    ({ auth } = await createLoggedUser()); // le user connecté s'appelle « Test User »
    await Promise.all([
      add('Bea', 'Lopez'),
      add('Béa', 'Morel'),
      add('Éloïse', 'Durand'),
      add('Jean-Pierre', 'Roux'),
      add('Bob', 'Martin'),
      add('Kamal', 'Diallo'),
    ]);
  });

  const search = (q) => request(app).get('/users/search').query({ q }).set(auth);
  const names = (res) => res.body.users.map((u) => `${u.firstname} ${u.lastname}`);

  it('refuse sans token (401)', async () => {
    const res = await request(app).get('/users/search').query({ q: 'b' });
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });

  it('renvoie une liste vide si q est vide ou ne contient que des espaces', async () => {
    expect((await search('   ')).body.users).toEqual([]);
  });

  it('cherche dès la 1re lettre, triés par prénom puis nom', async () => {
    expect(names(await search('b'))).toEqual(['Bea Lopez', 'Béa Morel', 'Bob Martin']);
  });

  it('ignore les accents dans les deux sens', async () => {
    expect(names(await search('bea'))).toEqual(['Bea Lopez', 'Béa Morel']);
    expect(names(await search('BÉA'))).toEqual(['Bea Lopez', 'Béa Morel']);
    expect(names(await search('elo'))).toEqual(['Éloïse Durand']);
  });

  it('cherche le début des mots, pas le milieu', async () => {
    expect(names(await search('ma'))).toEqual(['Bob Martin']); // pas Kamal
    expect(names(await search('pierre'))).toEqual(['Jean-Pierre Roux']);
  });

  it('accepte « Prénom Nom » dans les deux ordres', async () => {
    expect(names(await search('bob ma'))).toEqual(['Bob Martin']);
    expect(names(await search('ma bob'))).toEqual(['Bob Martin']);
    expect(names(await search('bob mo'))).toEqual([]);
  });

  it('ne renvoie ni soi-même ni les champs privés', async () => {
    expect(names(await search('t'))).toEqual([]); // « Test User » = le user connecté
    const [bob] = (await search('bob')).body.users;
    expect(bob).not.toHaveProperty('email');
    expect(bob).not.toHaveProperty('password');
    expect(bob).not.toHaveProperty('token');
  });

  it('renvoie 10 résultats au maximum', async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => add('Zoé', `Nom${i}`)));
    expect((await search('z')).body.users).toHaveLength(10);
  });

  it('ne renvoie pas les comptes non validés', async () => {
    await User.create({ firstname: 'Bobby', lastname: 'Faute', email: 'bobby@test.com' });
    expect(names(await search('bob'))).toEqual(['Bob Martin']);
  });

  it('ne plante pas sur les caractères spéciaux', async () => {
    const res = await search('(');
    expect(res.statusCode).toBe(200);
    expect(res.body.users).toEqual([]);
  });
});
