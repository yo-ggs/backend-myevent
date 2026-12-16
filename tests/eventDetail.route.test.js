// Détail d'un event : GET /events/:id (écran 5a)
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

beforeAll(() => Participant.init()); // index unique { event, user }
beforeEach(clearDatabase);
afterAll(closeDatabase);

// Crée un event (public ou privé) avec son organisateur
async function createEvent({ visibility = 'public', showGuestList = true } = {}) {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: "Rooftop d'hiver",
    type: 'autre',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    date: new Date('2027-01-15T19:00:00.000Z'),
    visibility,
    showGuestList,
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

// Ajoute un participant à l'event et renvoie son header Authorization
async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

describe('GET /events/:id', () => {
  it("event public : visible par tous, même sans être connecté, avec l'organisateur (populate)", async () => {
    const { event } = await createEvent({ visibility: 'public' });

    const res = await request(app).get(`/events/${event._id}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.event.title).toBe("Rooftop d'hiver");
    // populate : on reçoit le prénom et le nom, pas seulement l'id
    expect(res.body.event.organiser).toMatchObject({ firstname: 'Test', lastname: 'User' });
    expect(res.body.event.organiser.password).toBeUndefined();
    expect(res.body.event.organiser.token).toBeUndefined();
    expect(res.body.myRole).toBeNull(); // pas connecté → pas de rôle
  });

  it("event privé : refusé à un utilisateur connecté qui n'est pas invité (403)", async () => {
    const { event } = await createEvent({ visibility: 'private' });
    const { auth } = await createLoggedUser('token-inconnu');

    const res = await request(app).get(`/events/${event._id}`).set(auth);

    expect(res.statusCode).toBe(403);
    expect(res.body.result).toBe(false);
  });

  it('event privé : refusé sans être connecté (401)', async () => {
    const { event } = await createEvent({ visibility: 'private' });

    const res = await request(app).get(`/events/${event._id}`);

    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });

  it("event privé : visible par un invité qui n'a pas encore répondu, sans rôle actif", async () => {
    const { event } = await createEvent({ visibility: 'private' });
    const { auth } = await addParticipant(event, 'token-invite', 'guest', 'invited');

    const res = await request(app).get(`/events/${event._id}`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.myRole).toBeNull(); // le rôle ne compte qu'une fois l'invitation acceptée
    expect(res.body.myStatus).toBe('invited');
  });

  it("event privé : un participant « je ne participe pas » (declined) garde l'accès, sans rôle actif", async () => {
    const { event } = await createEvent({ visibility: 'private' });
    const { auth } = await addParticipant(event, 'token-pas-sur', 'guest', 'declined');

    const res = await request(app).get(`/events/${event._id}`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.myStatus).toBe('declined');
    expect(res.body.myRole).toBeNull(); // il pourra repasser à « je participe »
  });

  it('renvoie le rôle du user connecté', async () => {
    const { event, organiserAuth } = await createEvent();
    const { auth: coorganiserAuth } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const asOrganiser = await request(app).get(`/events/${event._id}`).set(organiserAuth);
    const asCoorganiser = await request(app).get(`/events/${event._id}`).set(coorganiserAuth);

    expect(asOrganiser.body.myRole).toBe('organiser');
    expect(asCoorganiser.body.myRole).toBe('coorganiser');
  });

  it('showGuestList = true : renvoie uniquement les participants acceptés, avec leur nom', async () => {
    const { event } = await createEvent({ showGuestList: true });
    const { auth } = await addParticipant(event, 'token-a', 'guest', 'accepted');
    await addParticipant(event, 'token-b', 'guest', 'invited');
    await addParticipant(event, 'token-c', 'guest', 'declined');

    const res = await request(app).get(`/events/${event._id}`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.participants).toHaveLength(2); // organisateur + token-a
    expect(res.body.participantsCount).toBe(2);
    expect(res.body.participants[0].user).toMatchObject({ firstname: 'Test', lastname: 'User' });
  });

  it.each(['invited', 'declined'])(
    'showGuestList = true : liste masquée pour un invité %s (il doit participer), compteur gardé',
    async (status) => {
      const { event } = await createEvent({ showGuestList: true });
      const { auth } = await addParticipant(event, `token-${status}`, 'guest', status);

      const res = await request(app).get(`/events/${event._id}`).set(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.participants).toBeNull();
      expect(res.body.participantsCount).toBe(1); // l'organisateur
    },
  );

  it('showGuestList = true : liste masquée pour un visiteur non connecté (event public)', async () => {
    const { event } = await createEvent({ showGuestList: true });

    const res = await request(app).get(`/events/${event._id}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.participants).toBeNull();
  });

  it('showGuestList = false : la liste est masquée pour un invité', async () => {
    const { event } = await createEvent({ showGuestList: false });
    const { auth } = await addParticipant(event, 'token-guest', 'guest', 'accepted');

    const res = await request(app).get(`/events/${event._id}`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.participants).toBeNull();
  });

  it("showGuestList = false : l'organisateur voit quand même la liste (pour gérer l'event)", async () => {
    const { event, organiserAuth } = await createEvent({ showGuestList: false });
    await addParticipant(event, 'token-guest', 'guest', 'accepted');

    const res = await request(app).get(`/events/${event._id}`).set(organiserAuth);

    expect(res.body.participants).toHaveLength(2);
  });

  it("renvoie la dernière publication de l'event (ou null)", async () => {
    const { event, organiser } = await createEvent();

    const vide = await request(app).get(`/events/${event._id}`);
    expect(vide.body.lastPublication).toBeNull();

    await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'post',
      post: { content: 'Ancien' },
      createdAt: new Date('2026-12-01'),
    });
    await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'post',
      post: { content: 'Récent' },
      createdAt: new Date('2026-12-05'),
    });

    const res = await request(app).get(`/events/${event._id}`);
    expect(res.body.lastPublication.post.content).toBe('Récent');
    expect(res.body.lastPublication.author).toMatchObject({ firstname: 'Test' });
  });

  it('event inconnu ou id invalide (404)', async () => {
    const inconnu = await request(app).get('/events/64b000000000000000000000');
    const invalide = await request(app).get('/events/pas-un-id');

    expect(inconnu.statusCode).toBe(404);
    expect(invalide.statusCode).toBe(404);
  });
});
