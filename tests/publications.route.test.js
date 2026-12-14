// Publications d'un event (écran 5a) :
// POST /events/:id/publications · GET /events/:id/publications · DELETE /publications/:id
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

// Event avec un organisateur connecté
async function setup({ visibility = 'public', date } = {}) {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Anniv',
    type: 'anniv',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    visibility,
    date,
    organiser: organiser._id,
  });
  await Participant.create({
    event: event._id,
    user: organiser._id,
    role: 'organiser',
    status: 'accepted',
  });
  return { event, organiser, organiserAuth };
}

async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

const publish = (event, auth, body) =>
  request(app).post(`/events/${event._id}/publications`).set(auth).send(body);

describe('POST /events/:id/publications (kind = post)', () => {
  it.each(['organiser', 'coorganiser'])(
    '%s peut publier un post (texte, lien, photos)',
    async (role) => {
      const { event, organiserAuth } = await setup();
      const auth =
        role === 'organiser'
          ? organiserAuth
          : (await addParticipant(event, `token-${role}`, role)).auth;

      const res = await publish(event, auth, {
        kind: 'post',
        post: {
          content: 'Le DJ a confirmé !',
          url: 'https://cagnotte.test',
          media: [photo(1), photo(2)],
        },
      });

      expect(res.statusCode).toBe(201);
      expect(res.body.result).toBe(true);
      expect(res.body.publication).toMatchObject({
        event: String(event._id),
        kind: 'post',
        post: { content: 'Le DJ a confirmé !', url: 'https://cagnotte.test' },
      });
      expect(res.body.publication.post.media).toHaveLength(2);
      expect(res.body.publication.author).toMatchObject({ firstname: 'Test' }); // populate
      expect(await Publication.countDocuments()).toBe(1);
    },
  );

  it('une photo seule (sans texte) suffit', async () => {
    const { event, organiserAuth } = await setup();
    const res = await publish(event, organiserAuth, { kind: 'post', post: { media: [photo(1)] } });
    expect(res.statusCode).toBe(201);
  });

  it('guest → refusé (403)', async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-guest', 'guest');
    const res = await publish(event, auth, { kind: 'post', post: { content: 'Coucou' } });
    expect(res.statusCode).toBe(403);
    expect(await Publication.countDocuments()).toBe(0);
  });

  it('non-participant → refusé (403)', async () => {
    const { event } = await setup();
    const { auth } = await createLoggedUser('token-inconnu');
    const res = await publish(event, auth, { kind: 'post', post: { content: 'Coucou' } });
    expect(res.statusCode).toBe(403);
  });

  it("coorganiser qui n'a pas encore accepté son invitation → refusé (403)", async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-coorga', 'coorganiser', 'invited');
    const res = await publish(event, auth, { kind: 'post', post: { content: 'Coucou' } });
    expect(res.statusCode).toBe(403);
  });

  it('non connecté → 401', async () => {
    const { event } = await setup();
    const res = await request(app)
      .post(`/events/${event._id}/publications`)
      .send({ kind: 'post', post: { content: 'Coucou' } });
    expect(res.statusCode).toBe(401);
  });

  it('post vide (ni texte ni photo) → 400, même avec un lien', async () => {
    const { event, organiserAuth } = await setup();
    const vide = await publish(event, organiserAuth, { kind: 'post', post: { content: '   ' } });
    const lienSeul = await publish(event, organiserAuth, {
      kind: 'post',
      post: { url: 'https://cagnotte.test' },
    });
    expect(vide.statusCode).toBe(400);
    expect(lienSeul.statusCode).toBe(400);
  });

  it("refuse plus de 4 photos, un lien qui n'est pas http(s) et une photo hors de notre Cloudinary (400)", async () => {
    const { event, organiserAuth } = await setup();
    const tropDePhotos = await publish(event, organiserAuth, {
      kind: 'post',
      post: { media: [1, 2, 3, 4, 5].map(photo) },
    });
    const mauvaisLien = await publish(event, organiserAuth, {
      kind: 'post',
      post: { content: 'Hey', url: 'javascript:alert(1)' },
    });
    const photoExterne = await publish(event, organiserAuth, {
      kind: 'post',
      post: { media: [{ url: 'https://exemple.com/image.jpg', publicId: 'x' }] },
    });
    expect(tropDePhotos.statusCode).toBe(400);
    expect(mauvaisLien.statusCode).toBe(400);
    expect(photoExterne.statusCode).toBe(400);
  });

  it('accepte 4 photos (le maximum)', async () => {
    const { event, organiserAuth } = await setup();
    const res = await publish(event, organiserAuth, {
      kind: 'post',
      post: { media: [1, 2, 3, 4].map(photo) },
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.publication.post.media).toHaveLength(4);
  });

  it('kind inconnu ou pas encore disponible (poll) → 400', async () => {
    const { event, organiserAuth } = await setup();
    const inconnu = await publish(event, organiserAuth, { kind: 'video' });
    const sondage = await publish(event, organiserAuth, { kind: 'poll', poll: { question: '?' } });
    expect(inconnu.statusCode).toBe(400);
    expect(sondage.statusCode).toBe(400);
  });

  it('event inconnu → 404', async () => {
    const { organiserAuth } = await setup();
    const res = await request(app)
      .post('/events/64b000000000000000000000/publications')
      .set(organiserAuth)
      .send({ kind: 'post', post: { content: 'Hey' } });
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /events/:id/publications (kind = countdown)', () => {
  it.each(['organiser', 'coorganiser'])('%s publie un compte à rebours', async (role) => {
    const date = new Date(Date.now() + 3600000);
    const { event, organiserAuth } = await setup({ date });
    const auth = role === 'organiser' ? organiserAuth : (await addParticipant(event, role, role)).auth;
    const body = { kind: 'countdown', countdownText: '  Départ  ' };
    if (role === 'organiser') body.countdownTo = '2000-01-01';
    const res = await publish(event, auth, body);
    expect(res.statusCode).toBe(201);
    expect(res.body.publication).toMatchObject({
      kind: 'countdown',
      countdownTo: date.toISOString(),
      countdownText: 'Départ',
    });
  });

  it('refuse un invité et un événement dont la date est passée', async () => {
    const { event, organiserAuth } = await setup({ date: new Date(Date.now() + 3600000) });
    const { auth } = await addParticipant(event, 'guest');
    const body = { kind: 'countdown' };
    expect((await publish(event, auth, body)).statusCode).toBe(403);
    await Event.updateOne({ _id: event._id }, { date: new Date('2000-01-01') });
    expect((await publish(event, organiserAuth, body)).statusCode).toBe(400);
  });
});

describe('GET /events/:id/publications', () => {
  it("renvoie le fil trié du plus récent au plus ancien, avec l'auteur (populate)", async () => {
    const { event, organiser } = await setup();
    await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'post',
      post: { content: '1er' },
      createdAt: new Date('2026-12-01'),
    });
    await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'countdown',
      countdownTo: new Date('2027-01-15'),
      createdAt: new Date('2026-12-03'),
    });
    await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'post',
      post: { content: '3e' },
      createdAt: new Date('2026-12-05'),
    });

    const res = await request(app).get(`/events/${event._id}/publications`);

    expect(res.statusCode).toBe(200);
    expect(res.body.publications.map((p) => p.kind)).toEqual(['post', 'countdown', 'post']);
    expect(res.body.publications[0].post.content).toBe('3e');
    expect(res.body.publications[0].author).toMatchObject({ firstname: 'Test' });
  });

  it("n'affiche pas les publications d'un autre event", async () => {
    const { event, organiser } = await setup();
    const autre = await Event.create({
      title: 'Autre',
      type: 'autre',
      format: 'virtual',
      visibility: 'public',
      organiser: organiser._id,
    });
    await Publication.create({
      event: autre._id,
      author: organiser._id,
      kind: 'post',
      post: { content: 'Ailleurs' },
    });

    const res = await request(app).get(`/events/${event._id}/publications`);
    expect(res.body.publications).toHaveLength(0);
  });

  it("event privé : même contrôle d'accès que le détail (non-invité → 403)", async () => {
    const { event } = await setup({ visibility: 'private' });
    const { auth } = await createLoggedUser('token-inconnu');
    const res = await request(app).get(`/events/${event._id}/publications`).set(auth);
    expect(res.statusCode).toBe(403);
  });
});

describe('DELETE /publications/:id', () => {
  // Un post avec 2 photos, publié par un coorganisateur
  async function setupPost() {
    const base = await setup();
    const coorganiser = await addParticipant(base.event, 'token-coorga', 'coorganiser');
    const publication = await Publication.create({
      event: base.event._id,
      author: coorganiser.user._id,
      kind: 'post',
      post: { content: 'Photos', media: [photo(1), photo(2)] },
    });
    return { ...base, coorganiser, publication };
  }

  it("l'auteur supprime sa publication et ses images Cloudinary", async () => {
    const { coorganiser, publication } = await setupPost();

    const res = await request(app).delete(`/publications/${publication._id}`).set(coorganiser.auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(await Publication.countDocuments()).toBe(0);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledTimes(2);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/publications/photo1');
  });

  it("l'organisateur peut supprimer la publication d'un autre", async () => {
    const { organiserAuth, publication } = await setupPost();
    const res = await request(app).delete(`/publications/${publication._id}`).set(organiserAuth);
    expect(res.statusCode).toBe(200);
    expect(await Publication.countDocuments()).toBe(0);
  });

  it.each(['coorganiser', 'guest'])(
    "un %s qui n'est pas l'auteur ne peut pas supprimer (403)",
    async (role) => {
      const { event, publication } = await setupPost();
      const { auth } = await addParticipant(event, `token-autre-${role}`, role);

      const res = await request(app).delete(`/publications/${publication._id}`).set(auth);

      expect(res.statusCode).toBe(403);
      expect(await Publication.countDocuments()).toBe(1);
      expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
    },
  );

  it('non connecté → 401, publication inconnue → 404', async () => {
    const { organiserAuth, publication } = await setupPost();
    const sansToken = await request(app).delete(`/publications/${publication._id}`);
    const inconnue = await request(app)
      .delete('/publications/64b000000000000000000000')
      .set(organiserAuth);
    expect(sansToken.statusCode).toBe(401);
    expect(inconnue.statusCode).toBe(404);
  });
});
