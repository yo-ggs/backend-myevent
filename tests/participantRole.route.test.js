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
const Notification = require('../models/notifications');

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

  it("l'organisateur transmet son rôle : une demande est envoyée, rien ne change encore → 200", async () => {
    const { event, organiser, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');

    const res = await changeRole(event, admin._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ result: true, requested: true });
    expect(await Participant.findOne({ event: event._id, user: admin._id })).toMatchObject({
      role: 'coorganiser',
      organiserRequest: 'transfer',
    });
    expect(await roleInDb(event, organiser)).toBe('organiser');
    const notif = await Notification.findOne({ recipient: admin._id, type: 'organiserRequest' });
    expect(String(notif.sender)).toBe(String(organiser._id));
  });

  it('une demande déjà en attente → 409', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');
    const { user: admin2 } = await addParticipant(event, 'token-admin2', 'coorganiser');
    await changeRole(event, admin._id, organiserAuth, 'organiser');

    const res = await changeRole(event, admin2._id, organiserAuth, 'organiser');

    expect(res.statusCode).toBe(409);
    expect((await Participant.findOne({ event: event._id, user: admin2._id })).organiserRequest).toBeNull();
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

const answer = (event, auth, accept) =>
  request(app).put(`/events/${event._id}/organiser-request`).set(auth).send({ accept });

// Un coorganisateur reçoit une demande (transfer ou leave)
async function coorganiserGetsARequest(kind = 'transfer') {
  const created = await createEvent();
  const { user: admin, auth: adminAuth } = await addParticipant(
    created.event,
    'token-admin',
    'coorganiser',
  );
  if (kind === 'transfer') {
    await changeRole(created.event, admin._id, created.organiserAuth, 'organiser');
  } else {
    await request(app)
      .delete(`/events/${created.event._id}/participation`)
      .set(created.organiserAuth)
      .send({ newOrganiserId: String(admin._id) });
  }
  return { ...created, admin, adminAuth };
}

describe('DELETE /events/:id/organiser-request (annuler la demande)', () => {
  const cancel = (event, auth) =>
    request(app).delete(`/events/${event._id}/organiser-request`).set(auth);

  it('l’organisateur annule : demande effacée, notif supprimée, il peut en renvoyer une', async () => {
    const { event, organiserAuth, admin } = await coorganiserGetsARequest('transfer');

    const res = await cancel(event, organiserAuth);

    expect(res.statusCode).toBe(200);
    expect((await Participant.findOne({ event: event._id, user: admin._id })).organiserRequest).toBeNull();
    expect(await Notification.countDocuments({ type: 'organiserRequest' })).toBe(0);
    expect((await changeRole(event, admin._id, organiserAuth, 'organiser')).statusCode).toBe(200);
  });

  it('un coorganisateur ne peut pas annuler → 403', async () => {
    const { event, admin, adminAuth } = await coorganiserGetsARequest('transfer');

    expect((await cancel(event, adminAuth)).statusCode).toBe(403);
    expect((await Participant.findOne({ event: event._id, user: admin._id })).organiserRequest).toBe(
      'transfer',
    );
  });

  it('aucune demande en attente → 404', async () => {
    const { event, organiserAuth } = await createEvent();

    expect((await cancel(event, organiserAuth)).statusCode).toBe(404);
  });
});

describe('PUT /events/:id/organiser-request (répondre à la demande)', () => {
  it('accepter un transfert → il devient organisateur, l’ancien devient coorganisateur et est prévenu', async () => {
    const { event, organiser, admin, adminAuth } = await coorganiserGetsARequest('transfer');

    const res = await answer(event, adminAuth, true);

    expect(res.statusCode).toBe(200);
    expect(res.body.role).toBe('organiser');
    expect(await roleInDb(event, admin)).toBe('organiser');
    expect(await roleInDb(event, organiser)).toBe('coorganiser');
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(admin._id));
    expect(
      await Notification.countDocuments({ recipient: organiser._id, type: 'organiserRequestAccepted' }),
    ).toBe(1);
  });

  it('accepter un départ → il devient organisateur, l’ancien quitte l’event', async () => {
    const { event, organiser, admin, adminAuth } = await coorganiserGetsARequest('leave');

    await answer(event, adminAuth, true);

    expect(await roleInDb(event, admin)).toBe('organiser');
    expect(await Participant.findOne({ event: event._id, user: organiser._id })).toBeNull();
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(admin._id));
  });

  it('refuser → rien ne change, l’organisateur reçoit « organiserRequestDeclined »', async () => {
    const { event, organiser, admin, adminAuth } = await coorganiserGetsARequest('leave');

    const res = await answer(event, adminAuth, false);

    expect(res.body.role).toBe('coorganiser');
    expect(await Participant.findOne({ event: event._id, user: admin._id })).toMatchObject({
      role: 'coorganiser',
      organiserRequest: null,
    });
    expect(await roleInDb(event, organiser)).toBe('organiser');
    const notif = await Notification.findOne({
      recipient: organiser._id,
      type: 'organiserRequestDeclined',
    });
    expect(String(notif.sender)).toBe(String(admin._id));
  });

  it('pas de demande en attente → 404 ; accept manquant → 400', async () => {
    const { event, adminAuth } = await coorganiserGetsARequest();

    expect((await answer(event, adminAuth, 'oui')).statusCode).toBe(400);
    await answer(event, adminAuth, false);
    expect((await answer(event, adminAuth, true)).statusCode).toBe(404);
  });

  it('GET /notifications : la demande (en attente, kind) et le refus (autres coorganisateurs)', async () => {
    const { event, organiserAuth, adminAuth } = await coorganiserGetsARequest('leave');
    await addParticipant(event, 'token-admin2', 'coorganiser');

    const before = await request(app).get('/notifications').set(adminAuth);
    expect(before.body.notifications[0]).toMatchObject({
      type: 'organiserRequest',
      requestPending: true,
      requestKind: 'leave',
    });

    await answer(event, adminAuth, false);

    const after = await request(app).get('/notifications').set(adminAuth);
    expect(after.body.notifications[0]).toMatchObject({ requestPending: false });
    const orga = await request(app).get('/notifications').set(organiserAuth);
    expect(orga.body.notifications[0]).toMatchObject({
      type: 'organiserRequestDeclined',
      otherCoorganisers: 1,
      event: { visibility: 'private' },
    });
  });
});
