// Épingler un post : PUT /publications/:id/pin  (body : { pinned: true | false })
// Un seul post épinglé par event : en épingler un désépingle les autres.
const request = require('supertest');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

assertTestDatabase();
const app = require('../app');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Publication = require('../models/publications');

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterAll(closeDatabase);

// Event avec son organisateur et deux posts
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
  const post1 = await Publication.create({
    event: event._id,
    author: organiser._id,
    kind: 'post',
    post: { content: 'Post 1' },
  });
  const post2 = await Publication.create({
    event: event._id,
    author: organiser._id,
    kind: 'post',
    post: { content: 'Post 2' },
  });
  return { event, organiser, organiserAuth, post1, post2 };
}

async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

const pin = (publication, auth, pinned = true) =>
  request(app).put(`/publications/${publication._id}/pin`).set(auth).send({ pinned });

describe('PUT /publications/:id/pin', () => {
  it("un nouveau post n'est pas épinglé par défaut", async () => {
    const { post1 } = await setup();
    expect(post1.pinned).toBe(false);
  });

  it.each(['organiser', 'coorganiser'])('%s peut épingler un post', async (role) => {
    const { event, organiserAuth, post1 } = await setup();
    const auth =
      role === 'organiser'
        ? organiserAuth
        : (await addParticipant(event, `token-${role}`, role)).auth;

    const res = await pin(post1, auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.publication.pinned).toBe(true);
    expect((await Publication.findById(post1._id)).pinned).toBe(true);
  });

  it('un seul post épinglé par event : épingler le 2e désépingle le 1er', async () => {
    const { organiserAuth, post1, post2 } = await setup();

    await pin(post1, organiserAuth);
    await pin(post2, organiserAuth);

    expect((await Publication.findById(post1._id)).pinned).toBe(false);
    expect((await Publication.findById(post2._id)).pinned).toBe(true);
  });

  it("n'affecte pas les posts épinglés d'un autre event", async () => {
    const { organiser, organiserAuth, post1 } = await setup();
    const autre = await Event.create({
      title: 'Autre',
      type: 'autre',
      format: 'virtual',
      visibility: 'public',
      organiser: organiser._id,
    });
    const ailleurs = await Publication.create({
      event: autre._id,
      author: organiser._id,
      kind: 'post',
      post: { content: 'Ailleurs' },
      pinned: true,
    });

    await pin(post1, organiserAuth);

    expect((await Publication.findById(ailleurs._id)).pinned).toBe(true);
  });

  it('pinned: false désépingle le post', async () => {
    const { organiserAuth, post1 } = await setup();
    await pin(post1, organiserAuth, true);

    const res = await pin(post1, organiserAuth, false);

    expect(res.statusCode).toBe(200);
    expect((await Publication.findById(post1._id)).pinned).toBe(false);
  });

  it('guest, non-participant ou coorganiser pas encore accepté → refusé (403)', async () => {
    const { event, post1 } = await setup();
    const guest = await addParticipant(event, 'token-guest', 'guest');
    const inconnu = await createLoggedUser('token-inconnu');
    const coorganiserInvite = await addParticipant(event, 'token-coorga', 'coorganiser', 'invited');

    for (const { auth } of [guest, inconnu, coorganiserInvite]) {
      const res = await pin(post1, auth);
      expect(res.statusCode).toBe(403);
    }
    expect((await Publication.findById(post1._id)).pinned).toBe(false);
  });

  it('seul un post peut être épinglé : un compte à rebours → 400', async () => {
    const { event, organiser, organiserAuth } = await setup();
    const countdown = await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'countdown',
      countdownTo: new Date('2027-01-15'),
    });

    const res = await pin(countdown, organiserAuth);

    expect(res.statusCode).toBe(400);
  });

  it('pinned doit être true ou false → sinon 400', async () => {
    const { organiserAuth, post1 } = await setup();
    const res = await request(app)
      .put(`/publications/${post1._id}/pin`)
      .set(organiserAuth)
      .send({ pinned: 'oui' });
    expect(res.statusCode).toBe(400);
  });

  it('non connecté → 401, publication inconnue → 404', async () => {
    const { organiserAuth, post1 } = await setup();
    const sansToken = await request(app)
      .put(`/publications/${post1._id}/pin`)
      .send({ pinned: true });
    const inconnue = await request(app)
      .put('/publications/64b000000000000000000000/pin')
      .set(organiserAuth)
      .send({ pinned: true });
    expect(sansToken.statusCode).toBe(401);
    expect(inconnue.statusCode).toBe(404);
  });
});
