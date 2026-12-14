// Modifier un post : PUT /publications/:id  (body : { post: { content, url, media } }, même forme qu'à la création)
// Réservé à l'auteur. Les photos retirées sont supprimées de Cloudinary. 4 photos maximum.
const request = require('supertest');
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

// Les photos d'un post doivent venir de NOTRE compte Cloudinary
process.env.CLOUDINARY_CLOUD_NAME = 'myevent-test';
const photo = (n) => ({
  url: `https://res.cloudinary.com/myevent-test/image/upload/v1/myevent/publications/photo${n}.jpg`,
  publicId: `myevent/publications/photo${n}`,
});

assertTestDatabase();
const app = require('../app');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Publication = require('../models/publications');

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterEach(() => jest.clearAllMocks());
afterAll(closeDatabase);

async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

// Event avec son organisateur, et un post de 2 photos publié par un coorganisateur (l'auteur)
async function setup() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Anniv',
    type: 'anniv',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    visibility: 'public',
    organiser: organiser._id,
  });
  await Participant.create({
    event: event._id,
    user: organiser._id,
    role: 'organiser',
    status: 'accepted',
  });
  const author = await addParticipant(event, 'token-auteur', 'coorganiser');
  const publication = await Publication.create({
    event: event._id,
    author: author.user._id,
    kind: 'post',
    pinned: true,
    post: { content: 'Avant', url: 'https://cagnotte.test', media: [photo(1), photo(2)] },
  });
  return { event, organiserAuth, author, publication };
}

const update = (publication, auth, post) =>
  request(app).put(`/publications/${publication._id}`).set(auth).send({ post });

describe('PUT /publications/:id', () => {
  it("l'auteur modifie le texte, le lien et les photos ; la photo retirée part de Cloudinary", async () => {
    const { author, publication } = await setup();

    const res = await update(publication, author.auth, {
      content: '  Après  ',
      url: 'https://billetterie.test',
      media: [photo(1), photo(3)], // garde la 1, retire la 2, ajoute la 3
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.publication.post.content).toBe('Après');
    expect(res.body.publication.author.firstname).toBeDefined(); // auteur renvoyé comme dans le fil
    expect(res.body.publication.pinned).toBe(true); // l'épinglage ne bouge pas

    const saved = await Publication.findById(publication._id);
    expect(saved.post.content).toBe('Après');
    expect(saved.post.url).toBe('https://billetterie.test');
    expect(saved.post.media.map((m) => m.publicId)).toEqual([
      'myevent/publications/photo1',
      'myevent/publications/photo3',
    ]);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledTimes(1);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/publications/photo2');
  });

  it("l'auteur peut retirer le lien et toutes les photos s'il reste du texte", async () => {
    const { author, publication } = await setup();

    const res = await update(publication, author.auth, {
      content: 'Juste du texte',
      url: '',
      media: [],
    });

    expect(res.statusCode).toBe(200);
    const saved = await Publication.findById(publication._id);
    expect(saved.post.url).toBeUndefined();
    expect(saved.post.media).toHaveLength(0);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledTimes(2);
  });

  it('accepte 4 photos (le maximum)', async () => {
    const { author, publication } = await setup();
    const res = await update(publication, author.auth, { media: [1, 2, 3, 4].map(photo) });
    expect(res.statusCode).toBe(200);
    expect(res.body.publication.post.media).toHaveLength(4);
  });

  it.each([
    ['plus de 4 photos', { content: 'Hey', media: [1, 2, 3, 4, 5].map(photo) }],
    ['un post vide (ni texte ni photo)', { content: '   ', media: [] }],
    ["un lien qui n'est pas http(s)", { content: 'Hey', url: 'javascript:alert(1)' }],
    [
      'une photo hors de notre Cloudinary',
      { media: [{ url: 'https://exemple.com/a.jpg', publicId: 'x' }] },
    ],
  ])('refuse %s (400) et ne change rien', async (_label, post) => {
    const { author, publication } = await setup();

    const res = await update(publication, author.auth, post);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect((await Publication.findById(publication._id)).post.content).toBe('Avant');
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it("l'organisateur ne peut pas modifier le post d'un autre (403)", async () => {
    const { organiserAuth, publication } = await setup();
    const res = await update(publication, organiserAuth, { content: 'Piraté' });
    expect(res.statusCode).toBe(403);
    expect((await Publication.findById(publication._id)).post.content).toBe('Avant');
  });

  it.each(['coorganiser', 'guest'])("un %s qui n'est pas l'auteur → 403", async (role) => {
    const { event, publication } = await setup();
    const { auth } = await addParticipant(event, `token-autre-${role}`, role);
    const res = await update(publication, auth, { content: 'Piraté' });
    expect(res.statusCode).toBe(403);
    expect((await Publication.findById(publication._id)).post.content).toBe('Avant');
  });

  it('seul un post se modifie : un compte à rebours → 400', async () => {
    const { event, author } = await setup();
    const countdown = await Publication.create({
      event: event._id,
      author: author.user._id,
      kind: 'countdown',
      countdownTo: new Date('2027-01-01'),
    });
    const res = await update(countdown, author.auth, { content: 'Hey' });
    expect(res.statusCode).toBe(400);
  });

  it('non connecté → 401, publication inconnue ou id invalide → 404', async () => {
    const { author, publication } = await setup();
    const sansToken = await request(app)
      .put(`/publications/${publication._id}`)
      .send({ post: { content: 'x' } });
    const inconnue = await request(app)
      .put('/publications/64b000000000000000000000')
      .set(author.auth)
      .send({ post: { content: 'x' } });
    const invalide = await request(app)
      .put('/publications/pas-un-id')
      .set(author.auth)
      .send({ post: { content: 'x' } });
    expect(sansToken.statusCode).toBe(401);
    expect(inconnue.statusCode).toBe(404);
    expect(invalide.statusCode).toBe(404);
  });
});
