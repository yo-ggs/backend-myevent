// Coorganisateurs (écran « Coorganisateur ») :
// - POST   /events/:id/coorganisers           envoyer des demandes (organisateur)
// - DELETE /events/:id/coorganisers/:userId   retirer un coorganisateur / annuler une demande
// - PUT    /events/:id/coorganiser-request    répondre à une demande (invité + coorganisateur, invité seulement, refuser)
// - GET    /notifications                     la notif dit si la demande est encore en attente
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

// Un event avec son organisateur
async function createEvent() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Rooftop d’hiver',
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
async function addParticipant(event, token, role = 'guest', status = 'accepted', extra = {}) {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status, ...extra });
  return { user, auth };
}

const participation = (event, user) => Participant.findOne({ event: event._id, user: user._id });

const sendRequests = (event, auth, userIds) =>
  request(app).post(`/events/${event._id}/coorganisers`).set(auth).send({ userIds });

const removeCoorganiser = (event, auth, userId) =>
  request(app).delete(`/events/${event._id}/coorganisers/${userId}`).set(auth);

const answer = (event, auth, choice) =>
  request(app).put(`/events/${event._id}/coorganiser-request`).set(auth).send({ choice });

describe('POST /events/:id/coorganisers (envoyer des demandes)', () => {
  it('un user pas encore invité → invité avec la demande + notification « coorganiserRequest »', async () => {
    const { event, organiser, organiserAuth } = await createEvent();
    const { user: bob } = await createLoggedUser('token-bob');

    const res = await sendRequests(event, organiserAuth, [String(bob._id)]);

    expect(res.statusCode).toBe(200);
    expect(res.body.requested).toEqual([String(bob._id)]);
    expect(await participation(event, bob)).toMatchObject({
      role: 'guest',
      status: 'invited',
      coorganiserRequest: true,
    });
    const notif = await Notification.findOne({ recipient: bob._id, type: 'coorganiserRequest' });
    expect(String(notif.sender)).toBe(String(organiser._id));
    expect(String(notif.event)).toBe(String(event._id));
  });

  it('un invité qui participe déjà → la demande est ajoutée à sa ligne', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    await sendRequests(event, organiserAuth, [String(guest._id)]);

    expect(await participation(event, guest)).toMatchObject({
      role: 'guest',
      status: 'accepted',
      coorganiserRequest: true,
    });
  });

  it('coorganisateurs et demandes déjà en attente sont ignorés', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');
    const { user: pending } = await addParticipant(event, 'token-pending', 'guest', 'invited', {
      coorganiserRequest: true,
    });

    const res = await sendRequests(event, organiserAuth, [String(admin._id), String(pending._id)]);

    expect(res.body).toMatchObject({
      requested: [],
      alreadyCoorganisers: [String(admin._id)],
      alreadyRequested: [String(pending._id)],
    });
    expect(await Notification.countDocuments({ type: 'coorganiserRequest' })).toBe(0);
  });

  it('un coorganisateur ne peut pas ajouter de coorganisateur → 403', async () => {
    const { event } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'coorganiser');
    const { user: bob } = await createLoggedUser('token-bob');

    const res = await sendRequests(event, adminAuth, [String(bob._id)]);

    expect(res.statusCode).toBe(403);
    expect(await participation(event, bob)).toBeNull();
  });

  it('un invité ne peut pas ajouter de coorganisateur → 403', async () => {
    const { event } = await createEvent();
    const { auth: guestAuth } = await addParticipant(event, 'token-guest');
    const { user: bob } = await createLoggedUser('token-bob');

    expect((await sendRequests(event, guestAuth, [String(bob._id)])).statusCode).toBe(403);
  });

  it('userIds vide → 400 ; sans être connecté → 401', async () => {
    const { event, organiserAuth } = await createEvent();

    expect((await sendRequests(event, organiserAuth, [])).statusCode).toBe(400);
    const res = await request(app).post(`/events/${event._id}/coorganisers`).send({ userIds: [] });
    expect(res.statusCode).toBe(401);
  });
});

describe('DELETE /events/:id/coorganisers/:userId (retirer)', () => {
  it("l'organisateur retire un coorganisateur → il redevient invité", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: admin } = await addParticipant(event, 'token-admin', 'coorganiser');

    const res = await removeCoorganiser(event, organiserAuth, admin._id);

    expect(res.statusCode).toBe(200);
    expect((await participation(event, admin)).role).toBe('guest');
  });

  it('un coorganisateur peut se retirer lui-même → il redevient invité', async () => {
    const { event } = await createEvent();
    const { user: admin, auth: adminAuth } = await addParticipant(
      event,
      'token-admin',
      'coorganiser',
    );

    const res = await removeCoorganiser(event, adminAuth, admin._id);

    expect(res.statusCode).toBe(200);
    expect((await participation(event, admin)).role).toBe('guest');
  });

  it('un coorganisateur ne peut pas retirer un autre coorganisateur → 403', async () => {
    const { event } = await createEvent();
    const { auth: adminAuth } = await addParticipant(event, 'token-admin', 'coorganiser');
    const { user: admin2 } = await addParticipant(event, 'token-admin2', 'coorganiser');

    const res = await removeCoorganiser(event, adminAuth, admin2._id);

    expect(res.statusCode).toBe(403);
    expect((await participation(event, admin2)).role).toBe('coorganiser');
  });

  it("personne ne peut retirer l'organisateur → 403", async () => {
    const { event, organiser, organiserAuth } = await createEvent();

    const res = await removeCoorganiser(event, organiserAuth, organiser._id);

    expect(res.statusCode).toBe(403);
    expect((await participation(event, organiser)).role).toBe('organiser');
  });

  it('annuler une demande à quelqu’un qui n’avait pas répondu → invitation et notif supprimées', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: bob } = await createLoggedUser('token-bob');
    await sendRequests(event, organiserAuth, [String(bob._id)]);

    const res = await removeCoorganiser(event, organiserAuth, bob._id);

    expect(res.statusCode).toBe(200);
    expect(await participation(event, bob)).toBeNull();
    expect(await Notification.countDocuments({ type: 'coorganiserRequest' })).toBe(0);
  });

  it('annuler une demande à un invité qui participe déjà → il reste invité', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');
    await sendRequests(event, organiserAuth, [String(guest._id)]);

    await removeCoorganiser(event, organiserAuth, guest._id);

    expect(await participation(event, guest)).toMatchObject({
      role: 'guest',
      status: 'accepted',
      coorganiserRequest: false,
    });
  });

  it("un invité sans demande n'est pas coorganisateur → 400", async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest } = await addParticipant(event, 'token-guest');

    expect((await removeCoorganiser(event, organiserAuth, guest._id)).statusCode).toBe(400);
  });
});

describe('PUT /events/:id/coorganiser-request (répondre)', () => {
  // Bob reçoit une demande alors qu'il n'est pas encore invité
  async function bobGetsARequest() {
    const created = await createEvent();
    const { user: bob, auth: bobAuth } = await createLoggedUser('token-bob');
    await sendRequests(created.event, created.organiserAuth, [String(bob._id)]);
    return { ...created, bob, bobAuth };
  }

  it('« invité + coorganisateur » → accepté, rôle admin, organisateur prévenu', async () => {
    const { event, organiser, bob, bobAuth } = await bobGetsARequest();

    const res = await answer(event, bobAuth, 'both');

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ role: 'coorganiser', status: 'accepted' });
    expect(await participation(event, bob)).toMatchObject({
      role: 'coorganiser',
      status: 'accepted',
      coorganiserRequest: false,
    });
    expect(await Notification.countDocuments({ recipient: organiser._id, type: 'joined' })).toBe(1);
  });

  it('« invité seulement » → accepté, rôle invité', async () => {
    const { event, bob, bobAuth } = await bobGetsARequest();

    const res = await answer(event, bobAuth, 'guest');

    expect(res.body).toMatchObject({ role: 'guest', status: 'accepted' });
    expect(await participation(event, bob)).toMatchObject({
      role: 'guest',
      status: 'accepted',
      coorganiserRequest: false,
    });
  });

  it('« refuser » sans avoir accepté l’invitation → plus aucune participation', async () => {
    const { event, bob, bobAuth } = await bobGetsARequest();

    const res = await answer(event, bobAuth, 'decline');

    expect(res.statusCode).toBe(200);
    expect(await participation(event, bob)).toBeNull();
  });

  it('« refuser » quand on participait déjà → on reste invité', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest, auth: guestAuth } = await addParticipant(event, 'token-guest');
    await sendRequests(event, organiserAuth, [String(guest._id)]);

    await answer(event, guestAuth, 'decline');

    expect(await participation(event, guest)).toMatchObject({
      role: 'guest',
      status: 'accepted',
      coorganiserRequest: false,
    });
  });

  // Déjà invité (pas encore répondu, avec sa notif « invitation ») quand la demande arrive
  async function invitedGuestGetsARequest() {
    const created = await createEvent();
    const { user: guest, auth: guestAuth } = await addParticipant(
      created.event,
      'token-guest',
      'guest',
      'invited',
    );
    await Notification.create({
      recipient: guest._id,
      sender: created.organiser._id,
      event: created.event._id,
      type: 'invitation',
    });
    await sendRequests(created.event, created.organiserAuth, [String(guest._id)]);
    return { ...created, guest, guestAuth };
  }

  const invitationNotifs = (guest) =>
    Notification.countDocuments({ recipient: guest._id, type: 'invitation' });

  it('demande à un invité sans réponse → statusBeforeRequest « invited », sa notif d’invitation disparaît', async () => {
    const { event, guest } = await invitedGuestGetsARequest();

    expect(await participation(event, guest)).toMatchObject({
      status: 'invited',
      coorganiserRequest: true,
      statusBeforeRequest: 'invited',
    });
    expect(await invitationNotifs(guest)).toBe(0);
  });

  it('« refuser » quand on était invité sans avoir répondu → plus aucune participation', async () => {
    const { event, guest, guestAuth } = await invitedGuestGetsARequest();

    const res = await answer(event, guestAuth, 'decline');

    expect(res.body).toMatchObject({ role: null, status: null });
    expect(await participation(event, guest)).toBeNull();
  });

  it('« coorganisateur » quand on était déjà invité → accepté et coorganisateur', async () => {
    const { event, guest, guestAuth } = await invitedGuestGetsARequest();

    const res = await answer(event, guestAuth, 'both');

    expect(res.body).toMatchObject({ role: 'coorganiser', status: 'accepted' });
    expect(await participation(event, guest)).toMatchObject({
      role: 'coorganiser',
      status: 'accepted',
      coorganiserRequest: false,
    });
  });

  it('annuler la demande à un invité d’avant la demande → il retrouve son invitation et sa notif', async () => {
    const { event, organiserAuth, guest } = await invitedGuestGetsARequest();

    await removeCoorganiser(event, organiserAuth, guest._id);

    expect(await participation(event, guest)).toMatchObject({
      status: 'invited',
      coorganiserRequest: false,
    });
    expect(await invitationNotifs(guest)).toBe(1);
    expect(await Notification.countDocuments({ type: 'coorganiserRequest' })).toBe(0);
  });

  it('GET /notifications : statusBeforeRequest « invited » et la date de l’invitation sont renvoyés', async () => {
    const { event, guest, guestAuth } = await invitedGuestGetsARequest();

    const res = await request(app).get('/notifications').set(guestAuth);

    const { createdAt } = await participation(event, guest);
    expect(res.body.notifications).toHaveLength(1);
    expect(res.body.notifications[0]).toMatchObject({
      type: 'coorganiserRequest',
      requestPending: true,
      statusBeforeRequest: 'invited',
      invitedAt: createdAt.toISOString(),
    });
  });

  it('invité qui a déjà accepté : statusBeforeRequest « accepted », puis « coorganisateur » → coorganisateur', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: guest, auth: guestAuth } = await addParticipant(event, 'token-guest');
    await sendRequests(event, organiserAuth, [String(guest._id)]);

    // La notif n'aura que « Coorganisateur » et « Refuser d'être coorganisateur »
    const notifs = await request(app).get('/notifications').set(guestAuth);
    expect(notifs.body.notifications[0]).toMatchObject({
      type: 'coorganiserRequest',
      requestPending: true,
      statusBeforeRequest: 'accepted',
    });

    const res = await answer(event, guestAuth, 'both');

    expect(res.body).toMatchObject({ role: 'coorganiser', status: 'accepted' });
    expect(await participation(event, guest)).toMatchObject({
      role: 'coorganiser',
      status: 'accepted',
      coorganiserRequest: false,
    });
  });

  it('pas de demande en attente → 404 ; choix inconnu → 400', async () => {
    const { event, bobAuth } = await bobGetsARequest();

    expect((await answer(event, bobAuth, 'boss')).statusCode).toBe(400);
    await answer(event, bobAuth, 'guest');
    expect((await answer(event, bobAuth, 'both')).statusCode).toBe(404);
  });

  it('GET /notifications : requestPending passe de true à false après la réponse', async () => {
    const { event, bobAuth } = await bobGetsARequest();

    const before = await request(app).get('/notifications').set(bobAuth);
    expect(before.body.notifications[0]).toMatchObject({
      type: 'coorganiserRequest',
      requestPending: true,
      participantRole: 'guest',
    });

    await answer(event, bobAuth, 'both');

    const after = await request(app).get('/notifications').set(bobAuth);
    expect(after.body.notifications[0]).toMatchObject({
      requestPending: false,
      participantRole: 'coorganiser',
    });
  });
});

describe('GET /events/:id/participants', () => {
  it('renvoie coorganiserRequest pour afficher « En attente »', async () => {
    const { event, organiserAuth } = await createEvent();
    const { user: bob } = await createLoggedUser('token-bob');
    await sendRequests(event, organiserAuth, [String(bob._id)]);

    const res = await request(app).get(`/events/${event._id}/participants`).set(organiserAuth);

    const bobRow = res.body.participants.find((p) => String(p.user._id) === String(bob._id));
    expect(bobRow).toMatchObject({ role: 'guest', status: 'invited', coorganiserRequest: true });
  });
});
