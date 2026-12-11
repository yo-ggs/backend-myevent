// Changer le rôle d'un participant : PUT /events/:id/participants/:userId/role (écran 04a « Ajout de coorganisateur »)
// Rôles : organiser (un seul par event), coorganiser, guest.
// Règles :
// - l'organisateur change tous les rôles, et peut transmettre son rôle à un coorganisateur
// - un coorganisateur change le rôle des invités, jamais celui de l'organisateur ni celui d'un autre coorganisateur
// - un invité ne peut rien changer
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

    const res = await changeRole(event, guest._id, null, 'coorganiser');

    expect(res.statusCode).toBe(401);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("l'organisateur passe un invité en coorganisateur → 200", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, 'coorganiser');

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.participant.role).toBe('coorganiser');
    expect(await roleInDb(event, guest)).toBe('coorganiser');
  });

  it("l'organisateur repasse un coorganisateur en invité → 200", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: coorganiser } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const res = await changeRole(event, coorganiser._id, organiserAuth, 'guest');

    expect(res.statusCode).toBe(200);
    expect(await roleInDb(event, coorganiser)).toBe('guest');
  });

  it('un coorganisateur passe un invité en coorganisateur → 200', async () => {
    const { event } = await createEvent();
    const { auth: coorganiserAuth } = await addParticipant(event, 'token-coorga', 'coorganiser');
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, coorganiserAuth, 'coorganiser');

    expect(res.statusCode).toBe(200);
    expect(await roleInDb(event, guest)).toBe('coorganiser');
  });

  it('un coorganisateur ne peut pas modifier un autre coorganisateur → 403', async () => {
    const { event } = await createEvent();
    const { auth: coorganiserAuth } = await addParticipant(event, 'token-coorga', 'coorganiser');
    const { user: other } = await addParticipant(event, 'token-coorga2', 'coorganiser');

    const res = await changeRole(event, other._id, coorganiserAuth, 'guest');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, other)).toBe('coorganiser');
  });

  it('un invité ne peut pas changer les rôles → 403', async () => {
    const { event } = await createEvent();
    const { auth } = await addParticipant(event, 'token-moi', 'guest');
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, auth, 'coorganiser');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("un coorganisateur ne peut pas retirer son rôle à l'organisateur (créateur) → 403", async () => {
    const { event, organiser } = await createEvent();
    const { auth: coorganiserAuth } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const res = await changeRole(event, organiser._id, coorganiserAuth, 'guest');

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
    const { user: coorganiser } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const res = await changeRole(event, coorganiser._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(200);
    expect(res.body.participant.role).toBe('organiser');
    expect(res.body.myRole).toBe('coorganiser');
    expect(await roleInDb(event, coorganiser)).toBe('organiser');
    expect(await roleInDb(event, organiser)).toBe('coorganiser');
    // le nouvel organisateur devient aussi l'organisateur de l'event (il peut le supprimer)
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(coorganiser._id));
    // il n'y a toujours qu'un seul organisateur
    expect(await Participant.countDocuments({ event: event._id, role: 'organiser' })).toBe(1);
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
    const { auth: coorganiserAuth } = await addParticipant(event, 'token-coorga', 'coorganiser');
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, coorganiserAuth, 'organiser');

    expect(res.statusCode).toBe(403);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it.each(['boss', 'admin', 'editor'])('rôle inconnu (%s) → 400', async (role) => {
    // admin et editor ont été remplacés par coorganiser
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await changeRole(event, guest._id, organiserAuth, role);

    expect(res.statusCode).toBe(400);
    expect(await roleInDb(event, guest)).toBe('guest');
  });

  it("participant qui n'a pas encore accepté l'invitation → 400", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: pending } = await addParticipant(event, 'token-pending', 'guest', 'invited');

    const res = await changeRole(event, pending._id, organiserAuth, 'coorganiser');

    expect(res.statusCode).toBe(400);
    expect(await roleInDb(event, pending)).toBe('guest');
  });

  it("user qui ne participe pas à l'event → 404", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: stranger } = await createLoggedUser('token-stranger');

    const res = await changeRole(event, stranger._id, organiserAuth, 'coorganiser');

    expect(res.statusCode).toBe(404);
  });

  it('event introuvable → 404', async () => {
    const { organiserAuth, organiser } = await createEvent();

    const res = await request(app)
      .put(`/events/000000000000000000000000/participants/${organiser._id}/role`)
      .set(organiserAuth)
      .send({ role: 'coorganiser' });

    expect(res.statusCode).toBe(404);
  });
});
