// Changer le rôle d'un participant : PUT /events/:id/participants/:userId/role (écran 04a « Ajout de coorganisateur »)
// Règles :
// - l'organisateur change tous les rôles, et peut transmettre son rôle à un coorganisateur (admin)
// - un coorganisateur (admin) change les rôles des éditeurs et des invités, jamais celui de l'organisateur
//   ni celui d'un autre coorganisateur
// - un éditeur ou un invité ne peut rien changer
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

describe('PUT /events/:id/participants/:userId/role', () => {
  it('sans être connecté → 401', async () => {
    const { event } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, null, 'admin');

    expect(res.statusCode).toBe(401);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("l'organisateur passe un invité en coorganisateur (admin) → 200", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, 'admin');

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.participant.role).toBe('admin');
    expect(await roleInDb(event, guest)).toBe('admin');
  });

  it("l'organisateur repasse un coorganisateur en éditeur → 200", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'admin');

    const res = await changeRole(event, admin._id, organiserAuth, 'editor');

    expect(res.statusCode).toBe(200);
    expect(await roleInDb(event, admin)).toBe('editor');
  });

  it('un coorganisateur passe un invité en éditeur → 200', async () => {
    const { event } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'admin');
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, adminAuth, 'editor');

    expect(res.statusCode).toBe(200);
    expect(await roleInDb(event, guest)).toBe('editor');
  });

  it('un coorganisateur ne peut pas modifier un autre coorganisateur → 403', async () => {
    const { event } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'admin');
    const { user: otherAdmin } = await addParticipant(event, 'token-admin2', 'admin');

    const res = await changeRole(event, otherAdmin._id, adminAuth, 'guest');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, otherAdmin)).toBe('admin');
  });

  it.each(['editor', 'guest'])('un %s ne peut pas changer les rôles → 403', async (role) => {
    const { event } = await createEvent();
    const { auth } = await addParticipant(event, 'token-moi', role);
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, auth, 'admin');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("un coorganisateur ne peut pas retirer son rôle à l'organisateur (créateur) → 403", async () => {
    const { event, organiser } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'admin');

    const res = await changeRole(event, organiser._id, adminAuth, 'guest');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, organiser)).toBe('organiser');
  });

  it("l'organisateur ne peut pas se retirer son propre rôle (il doit le transmettre) → 403", async () => {
    const { event, organiser, organiserAuth } = await createEvent();

    const res = await changeRole(event, organiser._id, organiserAuth, 'guest');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, organiser)).toBe('organiser');
  });

  it("l'organisateur transmet son rôle à un coorganisateur : il devient coorganisateur → 200", async () => {
    const { event, organiser, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'admin');

    const res = await changeRole(event, admin._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(200);
    expect(res.body.participant.role).toBe('organiser');
    expect(res.body.myRole).toBe('admin');
    expect(await roleInDb(event, admin)).toBe('organiser');
    expect(await roleInDb(event, organiser)).toBe('admin');
    // le nouvel organisateur devient aussi l'organisateur de l'event (il peut le supprimer)
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(admin._id));
  });

  it("le rôle d'organisateur ne se transmet qu'à un coorganisateur → 400", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(400);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("un coorganisateur ne peut pas donner le rôle d'organisateur → 403", async () => {
    const { event } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'admin');
    const { user: editor } = await addParticipant(event, 'token-editor', 'editor');

    const res = await changeRole(event, editor._id, adminAuth, 'organiser');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, editor)).toBe('editor');
  });

  it('rôle inconnu → 400', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, 'boss');

    expect(res.statusCode).toBe(400);
  });

  it("participant qui n'a pas encore accepté l'invitation → 400", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: pending } = await addParticipant(event, 'token-pending', 'guest', 'invited');

    const res = await changeRole(event, pending._id, organiserAuth, 'admin');

    expect(res.statusCode).toBe(400);
    expect(await roleInDb(event, pending)).toBe('guest');
  });

  it("user qui ne participe pas à l'event → 404", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: stranger } = await createLoggedUser('token-stranger');

    const res = await changeRole(event, stranger._id, organiserAuth, 'admin');

    expect(res.statusCode).toBe(404);
  });

  it('event introuvable → 404', async () => {
    const { organiserAuth, organiser } = await createEvent();

    const res = await request(app)
      .put(`/events/000000000000000000000000/participants/${organiser._id}/role`)
      .set(organiserAuth)
      .send({ role: 'admin' });

    expect(res.statusCode).toBe(404);
  });
});
