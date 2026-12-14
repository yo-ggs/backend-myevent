// Quitter un event : DELETE /events/:id/participation
// « Quitter l'événement » (ou « Refuser » une invitation) = ne plus faire partie de l'event du tout :
// la ligne participants est supprimée, l'event privé n'est plus visible.
const request = require('supertest');
const { assertTestDatabase, clearDatabase, closeDatabase, createLoggedUser } = require('./setup/db');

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
  await Participant.create({ event: event._id, user: organiser._id, role: 'organiser', status: 'accepted' });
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

  it('un coorganisateur peut aussi quitter l’event', async () => {
    const { event } = await setup();
    const { user, auth } = await addParticipant(event, 'token-coorga', 'coorganiser');

    expect((await leave(event, auth)).statusCode).toBe(200);
    expect(await Participant.findOne({ event: event._id, user: user._id })).toBeNull();
  });

  it("l'organisateur sans successeur ne peut pas quitter (403) : il doit transmettre son rôle ou supprimer l'event", async () => {
    const { event, organiser, organiserAuth } = await setup();

    const res = await leave(event, organiserAuth);

    expect(res.statusCode).toBe(403);
    expect(await Participant.findOne({ event: event._id, user: organiser._id })).not.toBeNull();
  });

  it("l'organisateur qui quitte envoie une demande au coorganisateur : il reste jusqu'à l'acceptation", async () => {
    const { event, organiser, organiserAuth } = await setup();
    const { user: coorga } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const res = await request(app)
      .delete(`/events/${event._id}/participation`)
      .set(organiserAuth)
      .send({ newOrganiserId: String(coorga._id) });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ result: true, requested: true });
    expect(await Participant.findOne({ event: event._id, user: organiser._id })).toMatchObject({
      role: 'organiser',
    });
    expect(await Participant.findOne({ event: event._id, user: coorga._id })).toMatchObject({
      role: 'coorganiser',
      organiserRequest: 'leave',
    });
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(organiser._id));
  });

  it("successeur qui n'est pas coorganisateur → 400, rien ne change", async () => {
    const { event, organiser, organiserAuth } = await setup();
    const { user: guest } = await addParticipant(event, 'token-guest');

    const res = await request(app)
      .delete(`/events/${event._id}/participation`)
      .set(organiserAuth)
      .send({ newOrganiserId: String(guest._id) });

    expect(res.statusCode).toBe(400);
    expect(await Participant.findOne({ event: event._id, user: organiser._id })).toMatchObject({
      role: 'organiser',
    });
    expect((await Participant.findOne({ event: event._id, user: guest._id })).role).toBe('guest');
    expect(String((await Event.findById(event._id)).organiser)).toBe(String(organiser._id));
  });

  it('ne supprime que sa propre participation', async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-a');
    const { user: autre } = await addParticipant(event, 'token-b');

    await leave(event, auth);

    expect(await Participant.findOne({ event: event._id, user: autre._id })).not.toBeNull();
    expect(await Participant.countDocuments({ event: event._id })).toBe(2); // organisateur + token-b
  });

  it("non connecté → 401, pas participant → 404, event inconnu ou id invalide → 404", async () => {
    const { event } = await setup();
    const { auth } = await createLoggedUser('token-inconnu');

    expect((await request(app).delete(`/events/${event._id}/participation`)).statusCode).toBe(401);
    expect((await leave(event, auth)).statusCode).toBe(404);
    expect((await request(app).delete('/events/64b000000000000000000000/participation').set(auth)).statusCode).toBe(404);
    expect((await request(app).delete('/events/pas-un-id/participation').set(auth)).statusCode).toBe(404);
  });
});
