// Supprimer son compte : DELETE /users/me (contrat : docs/api.md)
// Demande le mot de passe actuel. Supprime le user, sa photo, ses participations, les events qu'il organise
// (avec tout leur contenu), et dans les events des autres : ses posts, messages, notifications, likes, votes et commentaires.
const request = require('supertest');
const bcrypt = require('bcrypt');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

// Cloudinary simulé : aucun vrai appel pendant les tests
jest.mock('../config/cloudinary', () => ({
  uploader: { destroy: jest.fn().mockResolvedValue({ result: 'ok' }) },
}));
const cloudinary = require('../config/cloudinary');

assertTestDatabase();
const app = require('../app');
const User = require('../models/users');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Publication = require('../models/publications');
const Message = require('../models/messages');
const Notification = require('../models/notifications');

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterEach(() => jest.clearAllMocks());
afterAll(closeDatabase);

const media = (name) => ({
  url: `https://res.cloudinary.com/test/image/upload/${name}.jpg`,
  publicId: `myevent/${name}`,
});

const newEvent = (title, organiser) =>
  Event.create({
    title,
    type: 'autre',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    visibility: 'private',
    organiser,
  });

const deleteAccount = (auth, body) => request(app).delete('/users/me').set(auth).send(body);

// Alice (qui supprime son compte) et Bob (qui garde le sien), avec :
// - « Anniversaire d'Alice » : organisé par Alice, Bob invité, avec post, message et notification
// - « Soirée de Bob » : organisé par Bob, Alice invitée (guest), avec des contenus des deux
async function setup() {
  const { user: alice, auth } = await createLoggedUser('token-alice');
  alice.password = bcrypt.hashSync('motdepasse', 10);
  alice.avatar = media('avatar-alice');
  await alice.save();
  const { user: bob, auth: bobAuth } = await createLoggedUser('token-bob');

  // Event d'Alice : il doit disparaître entièrement
  const aliceEvent = await newEvent("Anniversaire d'Alice", alice._id);
  aliceEvent.coverImage = media('cover-alice');
  await aliceEvent.save();
  await Participant.create([
    { event: aliceEvent._id, user: alice._id, role: 'organiser', status: 'accepted' },
    { event: aliceEvent._id, user: bob._id, role: 'guest', status: 'accepted' },
  ]);
  await Publication.create({
    event: aliceEvent._id,
    author: bob._id, // même le post de Bob part avec l'event
    kind: 'post',
    post: { content: 'Joyeux anniversaire', media: [media('photo-bob-chez-alice')] },
  });
  await Message.create({ event: aliceEvent._id, sender: bob._id, content: 'Hâte !' });
  await Notification.create({ recipient: bob._id, event: aliceEvent._id, type: 'invitation' });

  // Event de Bob : il reste, seuls les contenus d'Alice disparaissent
  const bobEvent = await newEvent('Soirée de Bob', bob._id);
  await Participant.create([
    { event: bobEvent._id, user: bob._id, role: 'organiser', status: 'accepted' },
    { event: bobEvent._id, user: alice._id, role: 'guest', status: 'accepted', invitedBy: bob._id },
  ]);
  const alicePost = await Publication.create({
    event: bobEvent._id,
    author: alice._id,
    kind: 'post',
    post: { content: 'Photo de la soirée', media: [media('photo-alice-chez-bob')] },
  });
  const bobPost = await Publication.create({
    event: bobEvent._id,
    author: bob._id,
    kind: 'post',
    post: {
      content: 'Merci à tous',
      likes: [alice._id, bob._id],
      comments: [
        { author: alice._id, content: 'Top soirée' },
        { author: bob._id, content: 'Merci !' },
      ],
    },
  });
  const bobPoll = await Publication.create({
    event: bobEvent._id,
    author: bob._id,
    kind: 'poll',
    poll: {
      question: 'On refait ça ?',
      options: [
        { label: 'Oui', votes: [alice._id, bob._id] },
        { label: 'Non', votes: [] },
      ],
    },
  });
  const aliceMessage = await Message.create({
    event: bobEvent._id,
    sender: alice._id,
    content: 'Merci Bob',
  });
  const bobMessage = await Message.create({
    event: bobEvent._id,
    sender: bob._id,
    content: 'Avec plaisir',
  });
  await Notification.create([
    { recipient: alice._id, sender: bob._id, event: bobEvent._id, type: 'invitation' }, // reçue par Alice
    { recipient: bob._id, sender: alice._id, event: bobEvent._id, type: 'joined' }, // envoyée par Alice
    { recipient: bob._id, event: bobEvent._id, type: 'reminder' }, // ne concerne pas Alice
  ]);

  return {
    alice,
    bob,
    auth,
    bobAuth,
    aliceEvent,
    bobEvent,
    alicePost,
    bobPost,
    bobPoll,
    aliceMessage,
    bobMessage,
  };
}

const ok = (auth) => deleteAccount(auth, { password: 'motdepasse' });

describe('DELETE /users/me', () => {
  it('supprime le compte : le user est introuvable et son token ne marche plus', async () => {
    const { alice, auth } = await setup();

    const res = await ok(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(await User.findById(alice._id)).toBeNull();
    expect((await request(app).get('/users/me').set(auth)).statusCode).toBe(401);
  });

  it('après la suppression, on ne peut plus se connecter avec ce compte', async () => {
    const { alice, auth } = await setup();
    alice.isVerified = true;
    await alice.save();

    await ok(auth);

    const signin = await request(app)
      .post('/users/signin')
      .send({ email: alice.email, password: 'motdepasse' });
    expect(signin.statusCode).toBe(401);
  });

  it('supprime sa photo de profil sur Cloudinary', async () => {
    const { auth } = await setup();

    await ok(auth);

    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/avatar-alice');
  });

  it('supprime les events qu’il organise, avec tout leur contenu et leurs images', async () => {
    const { auth, aliceEvent } = await setup();

    await ok(auth);

    expect(await Event.findById(aliceEvent._id)).toBeNull();
    expect(await Participant.countDocuments({ event: aliceEvent._id })).toBe(0);
    expect(await Publication.countDocuments({ event: aliceEvent._id })).toBe(0);
    expect(await Message.countDocuments({ event: aliceEvent._id })).toBe(0);
    expect(await Notification.countDocuments({ event: aliceEvent._id })).toBe(0);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/cover-alice');
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/photo-bob-chez-alice');
  });

  it('dans les events des autres : supprime ses participations, posts (et photos) et messages', async () => {
    const { alice, auth, bob, bobEvent, alicePost, aliceMessage } = await setup();

    await ok(auth);

    expect(await Event.findById(bobEvent._id)).not.toBeNull(); // l'event de Bob reste
    expect(await Participant.countDocuments({ user: alice._id })).toBe(0);
    expect(await Participant.countDocuments({ event: bobEvent._id, user: bob._id })).toBe(1);
    expect(await Publication.findById(alicePost._id)).toBeNull();
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/photo-alice-chez-bob');
    expect(await Message.findById(aliceMessage._id)).toBeNull();
  });

  it('coorganisateur d’un event des autres : il est juste retiré, l’event et son organisateur restent', async () => {
    const { alice, auth, bob } = await setup();
    const brunch = await newEvent('Brunch de Bob', bob._id);
    await Participant.create([
      { event: brunch._id, user: bob._id, role: 'organiser', status: 'accepted' },
      { event: brunch._id, user: alice._id, role: 'coorganiser', status: 'accepted' },
    ]);

    await ok(auth);

    expect(await Event.findById(brunch._id)).not.toBeNull();
    expect(await Participant.findOne({ event: brunch._id, user: alice._id })).toBeNull();
    expect(await Participant.findOne({ event: brunch._id, user: bob._id })).not.toBeNull();
  });

  it('supprime ses notifications, reçues et envoyées, et garde celles des autres', async () => {
    const { alice, auth, bob } = await setup();

    await ok(auth);

    expect(await Notification.countDocuments({ recipient: alice._id })).toBe(0);
    expect(await Notification.countDocuments({ sender: alice._id })).toBe(0);
    expect(await Notification.countDocuments({ recipient: bob._id, type: 'reminder' })).toBe(1);
  });

  it('retire ses likes, ses votes et ses commentaires des publications des autres', async () => {
    const { alice, auth, bob, bobPost, bobPoll } = await setup();

    await ok(auth);

    const post = await Publication.findById(bobPost._id);
    expect(post.post.likes.map(String)).toEqual([String(bob._id)]);
    expect(post.post.comments.map((c) => c.content)).toEqual(['Merci !']);

    const poll = await Publication.findById(bobPoll._id);
    expect(poll.poll.options[0].votes.map(String)).toEqual([String(bob._id)]);
    expect(poll.poll.options.map((o) => o.label)).toEqual(['Oui', 'Non']); // le sondage reste entier
    expect(JSON.stringify(post)).not.toContain(String(alice._id));
  });

  it('ne touche pas aux contenus de Bob', async () => {
    const { auth, bobAuth, bobPost, bobPoll, bobMessage } = await setup();

    await ok(auth);

    expect(await Publication.findById(bobPost._id)).not.toBeNull();
    expect(await Publication.findById(bobPoll._id)).not.toBeNull();
    expect(await Message.findById(bobMessage._id)).not.toBeNull();
    expect((await request(app).get('/users/me').set(bobAuth)).statusCode).toBe(200);
  });

  it('supprime quand même le compte si Cloudinary ne répond pas', async () => {
    const { alice, auth } = await setup();
    cloudinary.uploader.destroy.mockRejectedValue(new Error('Cloudinary indisponible'));
    jest.spyOn(console, 'error').mockImplementation(() => {}); // pas de log rouge dans les tests

    const res = await ok(auth);

    expect(res.statusCode).toBe(200);
    expect(await User.findById(alice._id)).toBeNull();
    console.error.mockRestore();
    cloudinary.uploader.destroy.mockResolvedValue({ result: 'ok' });
  });

  it('refuse un mauvais mot de passe (403) et ne supprime rien', async () => {
    const { alice, auth, aliceEvent, alicePost } = await setup();

    const res = await deleteAccount(auth, { password: 'mauvais' });

    expect(res.statusCode).toBe(403);
    expect(res.body.result).toBe(false);
    expect(await User.findById(alice._id)).not.toBeNull();
    expect(await Event.findById(aliceEvent._id)).not.toBeNull();
    expect(await Publication.findById(alicePost._id)).not.toBeNull();
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it('refuse une requête sans mot de passe (400)', async () => {
    const { alice, auth } = await setup();

    const res = await deleteAccount(auth, {});

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(await User.findById(alice._id)).not.toBeNull();
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    await setup();

    const res = await deleteAccount({}, { password: 'motdepasse' });

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
    expect(await User.countDocuments()).toBe(2);
  });
});
