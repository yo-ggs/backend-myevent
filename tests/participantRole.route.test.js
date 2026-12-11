// Transmettre le rôle d'organisateur : PUT /events/:id/participants/:userId/role avec { role: 'organiser' }
// Nommer ou retirer un coorganisateur passe maintenant par les demandes (tests/coorganisers.route.test.js).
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

beforeAll(() => Participant.init()); // index unique { event, user }
beforeEach(clearDatabase);
afterAll(closeDatabase);

// Un event avec son organisateur (créateur)
async function createEvent() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Soirée rôles',
    type: 'apero',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    date: new Date('2027-01-15T19:00:00.000Z'),
    visibility: 'private',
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

// Ajoute un participant et renvoie son user et son header Authorization
async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

const changeRole = (event, userId, auth, role) =>
  request(app)
    .put(`/events/${event._id}/participants/${userId}/role`)
    .set(auth ?? {})
    .send({ role });

const roleInDb = async (event, user) =>
  (await Participant.findOne({ event: event._id, user: user._id })).role;

describe('PUT /events/:id/participants/:userId/role (transmettre son rôle)', () => {
  it('sans être connecté → 401', async () => {
    const { event } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');

    const res = await changeRole(event, admin._id, null, 'organiser');

    expect(res.statusCode).toBe(401);
  });

  it("l'organisateur transmet son rôle à un coorganisateur : il devient coorganisateur → 200", async () => {
    const { event, organiser, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');

    const res = await changeRole(event, admin._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(200);
    expect(res.body.participant.role).toBe('organiser');
    expect(res.body.myRole).toBe('coorganiser');
    expect(await roleInDb(event, admin)).toBe('organiser');
    expect(await roleInDb(event, organiser)).toBe('coorganiser');
    // le nouvel organisateur devient aussi l'organisateur de l'event (il peut le supprimer)
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(admin._id));
  });

  it('nommer directement un coorganisateur (admin) ou un invité → 400 (il faut une demande)', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    for (const role of ['coorganiser', 'guest', 'boss']) {
      const res = await changeRole(event, guest._id, organiserAuth, role);
      expect(res.statusCode).toBe(400);
    }
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("le rôle d'organisateur ne se transmet qu'à un coorganisateur → 400", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(400);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("un coorganisateur ne peut pas prendre ni donner le rôle d'organisateur → 403", async () => {
    const { event, organiser } = await createEvent();
    const { user: admin, auth: adminAuth } = await addParticipant(
      event,
      'token-admin',
      'coorganiser',
    );
    const { user: admin2 } = await addParticipant(event, 'token-admin2', 'coorganiser');

    expect((await changeRole(event, admin2._id, adminAuth, 'organiser')).statusCode).toBe(403);
    expect((await changeRole(event, admin._id, adminAuth, 'organiser')).statusCode).toBe(403);
    expect(await roleInDb(event, organiser)).toBe('organiser');
  });

  it("user qui ne participe pas à l'event → 404", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: stranger } = await createLoggedUser('token-stranger');

    const res = await changeRole(event, stranger._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(404);
  });

  it('event introuvable → 404', async () => {
    const { organiserAuth, organiser } = await createEvent();

    const res = await request(app)
      .put(`/events/000000000000000000000000/participants/${organiser._id}/role`)
      .set(organiserAuth)
      .send({ role: 'organiser' });

    expect(res.statusCode).toBe(404);
  });
});
