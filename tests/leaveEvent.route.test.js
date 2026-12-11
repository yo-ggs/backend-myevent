// Quitter un event : DELETE /events/:id/participation
// « Quitter l'événement » (ou « Refuser » une invitation) = ne plus faire partie de l'event du tout :
// la ligne participants est supprimée, l'event privé n'est plus visible.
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

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterAll(closeDatabase);

// Event privé avec son organisateur
async function setup() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Rooftop',
    type: 'autre',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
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

async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

const leave = (event, auth) => request(app).delete(`/events/${event._id}/participation`).set(auth);

describe('DELETE /events/:id/participation', () => {
  it.each(['accepted', 'declined', 'invited'])(
    'un participant (%s) quitte l’event : sa ligne est supprimée et il ne voit plus l’event privé',
    async (status) => {
      const { event } = await setup();
      const { user, auth } = await addParticipant(event, `token-${status}`, 'guest', status);

      const res = await leave(event, auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.result).toBe(true);
      expect(await Participant.findOne({ event: event._id, user: user._id })).toBeNull();
      expect((await request(app).get(`/events/${event._id}`).set(auth)).statusCode).toBe(403);
    },
  );

  it('un admin ou un editor peut aussi quitter l’event', async () => {
    const { event } = await setup();
    const { user, auth } = await addParticipant(event, 'token-admin', 'coorganiser');

    expect((await leave(event, auth)).statusCode).toBe(200);
    expect(await Participant.findOne({ event: event._id, user: user._id })).toBeNull();
  });

  it("l'organisateur ne peut pas quitter son propre event (403) : il doit le supprimer", async () => {
    const { event, organiser, organiserAuth } = await setup();

    const res = await leave(event, organiserAuth);

    expect(res.statusCode).toBe(403);
    expect(await Participant.findOne({ event: event._id, user: organiser._id })).not.toBeNull();
  });

  it('ne supprime que sa propre participation', async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-a');
    const { user: autre } = await addParticipant(event, 'token-b');

    await leave(event, auth);

    expect(await Participant.findOne({ event: event._id, user: autre._id })).not.toBeNull();
    expect(await Participant.countDocuments({ event: event._id })).toBe(2); // organisateur + token-b
  });

  it('non connecté → 401, pas participant → 404, event inconnu ou id invalide → 404', async () => {
    const { event } = await setup();
    const { auth } = await createLoggedUser('token-inconnu');

    expect((await request(app).delete(`/events/${event._id}/participation`)).statusCode).toBe(401);
    expect((await leave(event, auth)).statusCode).toBe(404);
    expect(
      (await request(app).delete('/events/64b000000000000000000000/participation').set(auth))
        .statusCode,
    ).toBe(404);
    expect(
      (await request(app).delete('/events/pas-un-id/participation').set(auth)).statusCode,
    ).toBe(404);
  });
});
