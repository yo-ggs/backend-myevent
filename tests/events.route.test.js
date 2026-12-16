// Création d'un event et participation (contrat : docs/api.md)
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

const newEvent = {
  title: 'Apéro de fin de formation',
  type: 'apero',
  date: '2027-01-15T19:00:00.000Z',
  format: 'inPerson',
  visibility: 'public',
  location: {
    address: '1 rue de Rivoli',
    city: 'Paris',
    type: 'Point',
    coordinates: [2.35, 48.85],
  },
};

// Ce que le front envoie à POST /events : une adresse en texte (la route cherche elle-même les coordonnées)
const newEventBody = {
  title: 'Apéro de fin de formation',
  type: 'apero',
  date: '2027-01-15T19:00:00.000Z',
  format: 'inPerson',
  visibility: 'public',
  showGuestList: true,
  address: '1 rue de Rivoli, Paris',
};

// Fausse réponse de l'API de géocodage (data.geopf.fr) : les tests ne dépendent pas d'internet
const geocodageReponse = {
  features: [
    {
      geometry: { type: 'Point', coordinates: [2.35, 48.85] },
      properties: { label: '1 Rue de Rivoli 75001 Paris', postcode: '75001', city: 'Paris' },
    },
  ],
};

beforeAll(() => Participant.init()); // construit l'index unique { event, user }
beforeEach(clearDatabase);
afterAll(closeDatabase);

describe('POST /events', () => {
  // fetch est remplacé par une fausse version : aucun vrai appel à l'API de géocodage
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => geocodageReponse });
  });
  afterEach(() => jest.restoreAllMocks());

  it("crée l'event (201) et inscrit son créateur comme organisateur", async () => {
    const { user, auth } = await createLoggedUser();

    const res = await request(app).post('/events').set(auth).send(newEventBody);

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    expect(res.body.event.organiser).toBe(String(user._id));
    expect(res.body.event.location).toMatchObject({
      city: 'Paris',
      type: 'Point',
      coordinates: [2.35, 48.85],
    });

    const organiser = await Participant.findOne({ event: res.body.event._id, user: user._id });
    expect(organiser).toMatchObject({ role: 'organiser', status: 'accepted' });
  });

  it('description facultative : enregistrée sans les espaces autour, absente si vide', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, description: '  Chacun apporte un plat.  ' });
    const sansDescription = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, description: '   ' });

    expect(res.statusCode).toBe(201);
    expect(res.body.event.description).toBe('Chacun apporte un plat.');
    expect(sansDescription.statusCode).toBe(201);
    expect(sansDescription.body.event.description).toBeUndefined();
  });

  it('refuse une description de plus de 1000 caractères (400)', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, description: 'a'.repeat(1001) });

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('La description ne doit pas dépasser 1000 caractères.');
    expect(await Event.countDocuments()).toBe(0);
  });

  it('lieu « nom, adresse » (bar trouvé dans OpenStreetMap) → nom gardé, coordonnées de l’adresse', async () => {
    const { auth } = await createLoggedUser();
    const address = 'Le Comptoir général, 80 Quai de Jemmapes 75010 Paris';

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, address });

    expect(res.statusCode).toBe(201);
    expect(res.body.event.location).toMatchObject({ address, coordinates: [2.35, 48.85] });
    expect(String(global.fetch.mock.calls[0][0])).toContain('data.geopf.fr'); // l'IGN place le point
  });

  it('refuse un event sur place sans adresse (400)', async () => {
    const { auth } = await createLoggedUser();
    const { address, ...sansAdresse } = newEventBody;

    const res = await request(app).post('/events').set(auth).send(sansAdresse);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(await Event.countDocuments()).toBe(0);
  });

  it('lieu en texte libre (« Chez moi ») → enregistré dans place, sans géocodage ni coordonnées', async () => {
    const { auth } = await createLoggedUser();
    const { address, ...sansAdresse } = newEventBody;

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...sansAdresse, place: '  Chez moi  ' });

    expect(res.statusCode).toBe(201);
    expect(res.body.event.place).toBe('Chez moi'); // espaces retirés
    expect(res.body.event.location).toBeUndefined(); // pas sur la carte
    expect(global.fetch).not.toHaveBeenCalled(); // pas d'appel à l'API de géocodage
  });

  it('adresse proposée → géocodée (location), pas de place', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app).post('/events').set(auth).send(newEventBody);

    expect(res.statusCode).toBe(201);
    expect(res.body.event.location).toMatchObject({ city: 'Paris', type: 'Point' });
    expect(res.body.event.place).toBeUndefined();
  });

  it('lieu en texte libre de plus de 100 caractères → 400', async () => {
    const { auth } = await createLoggedUser();
    const { address, ...sansAdresse } = newEventBody;

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...sansAdresse, place: 'a'.repeat(101) });

    expect(res.statusCode).toBe(400);
    expect(await Event.countDocuments()).toBe(0);
  });

  it('refuse un nom de plus de 32 caractères (400), accepte 32 tout juste', async () => {
    const { auth } = await createLoggedUser();

    const tropLong = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, title: 'a'.repeat(33) });
    expect(tropLong.statusCode).toBe(400);
    expect(await Event.countDocuments()).toBe(0);

    const pile = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, title: 'a'.repeat(32) });
    expect(pile.statusCode).toBe(201);
  });

  it('refuse un utilisateur non connecté (401)', async () => {
    const res = await request(app).post('/events').send(newEventBody);
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });

  it('type créé via « Autre » → enregistré tel quel dans type (espaces retirés)', async () => {
    const { auth } = await createLoggedUser();

    const res = await request(app)
      .post('/events')
      .set(auth)
      .send({ ...newEventBody, type: '  Baptême  ' });

    expect(res.statusCode).toBe(201);
    expect(res.body.event.type).toBe('Baptême');
  });

  it('type vide ou trop long (plus de 30 caractères) → 400', async () => {
    const { auth } = await createLoggedUser();

    for (const type of ['   ', 'a'.repeat(31)]) {
      const res = await request(app)
        .post('/events')
        .set(auth)
        .send({ ...newEventBody, type });

      expect(res.statusCode).toBe(400);
      expect(res.body.result).toBe(false);
    }
  });

  it('un événement terminé reste consultable et refuse invitations et inscriptions', async () => {
    const { user: organiser, auth: organiserAuth } = await createLoggedUser('past-organiser');
    const { user: guest, auth } = await createLoggedUser('past-guest');
    const event = await Event.create({ ...newEvent, date: new Date('2000-01-01'), organiser: organiser._id });
    await Participant.create({ event: event._id, user: organiser._id, role: 'organiser', status: 'accepted' });
    const detail = await request(app).get(`/events/${event._id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.isFinished).toBe(true);
    expect((await request(app).post(`/events/${event._id}/join`).set(auth)).statusCode).toBe(409);
    const invite = await request(app).post(`/events/${event._id}/invite`)
      .set(organiserAuth).send({ userIds: [guest._id] });
    expect(invite.statusCode).toBe(409);
    await Participant.create({ event: event._id, user: guest._id, role: 'guest', status: 'invited' });
    const accept = await request(app).put(`/events/${event._id}/participation`)
      .set(auth).send({ status: 'accepted' });
    expect(accept.statusCode).toBe(409);
  });

  describe('POST /events/:eventId/join', () => {
    it("ajoute l'utilisateur à un event public", async () => {
      const { user: organiser } = await createLoggedUser('organiser');
      const { user, auth } = await createLoggedUser('guest');
      const event = await Event.create({ ...newEvent, organiser: organiser._id });

      const res = await request(app).post(`/events/${event._id}/join`).set(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.result).toBe(true);
      const participant = await Participant.findOne({ event: event._id, user: user._id });
      expect(participant).toMatchObject({ role: 'guest', status: 'accepted' });
    });

    it('refuse de rejoindre deux fois le même event (409)', async () => {
      const { user: organiser } = await createLoggedUser('organiser');
      const { auth } = await createLoggedUser('guest');
      const event = await Event.create({ ...newEvent, organiser: organiser._id });

      await request(app).post(`/events/${event._id}/join`).set(auth);
      const res = await request(app).post(`/events/${event._id}/join`).set(auth);

      expect(res.statusCode).toBe(409);
      expect(res.body.result).toBe(false);
    });
  });

  // Lien d'invitation partagé (carte Trello « partager un lien d'invitation ») :
  // la personne qui clique est ajoutée en invitée, puis choisit elle-même si elle participe
  describe('POST /events/join/:inviteToken', () => {
    const TOKEN = 'lien-invitation-123';

    // Un event (privé : le lien marche aussi pour eux) avec son lien d'invitation
    async function createEventWithLink(extra = {}) {
      const { user: organiser, auth: organiserAuth } = await createLoggedUser('organiser');
      const event = await Event.create({
        ...newEvent,
        visibility: 'private',
        organiser: organiser._id,
        inviteToken: TOKEN,
        ...extra,
      });
      await Participant.create({
        event: event._id,
        user: organiser._id,
        role: 'organiser',
        status: 'accepted',
      });
      return { event, organiser, organiserAuth };
    }

    const join = (auth, token = TOKEN) =>
      request(app)
        .post(`/events/join/${token}`)
        .set(auth ?? {});

    it("bon lien → ajouté en invité (guest, invited), même si l'event est privé, et renvoie eventId", async () => {
      const { event } = await createEventWithLink();
      const { user, auth } = await createLoggedUser('guest');

      const res = await join(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ result: true, eventId: String(event._id) });
      const participant = await Participant.findOne({ event: event._id, user: user._id });
      expect(participant).toMatchObject({ role: 'guest', status: 'invited' });
    });

    it("pas de notification à l'organisateur : elle partira quand l'invité acceptera", async () => {
      await createEventWithLink();
      const { auth } = await createLoggedUser('guest');

      await join(auth);

      expect(await Notification.countDocuments()).toBe(0);
    });

    it('déjà invité → reste invité, sans doublon', async () => {
      const { event } = await createEventWithLink();
      const { user, auth } = await createLoggedUser('guest');
      await Participant.create({ event: event._id, user: user._id, status: 'invited' });

      const res = await join(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.eventId).toBe(String(event._id));
      const rows = await Participant.find({ event: event._id, user: user._id });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('invited');
    });

    it('déjà participant (accepted) → ne change rien, sans doublon', async () => {
      const { event } = await createEventWithLink();
      const { user, auth } = await createLoggedUser('guest');
      await Participant.create({ event: event._id, user: user._id, status: 'accepted' });

      const res = await join(auth);

      expect(res.statusCode).toBe(200);
      const rows = await Participant.find({ event: event._id, user: user._id });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('accepted');
    });

    it('avait refusé (declined) → repasse en invité, pour pouvoir choisir à nouveau', async () => {
      const { event } = await createEventWithLink();
      const { user, auth } = await createLoggedUser('guest');
      await Participant.create({ event: event._id, user: user._id, status: 'declined' });

      const res = await join(auth);

      expect(res.statusCode).toBe(200);
      const rows = await Participant.find({ event: event._id, user: user._id });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('invited');
    });

    it("l'organisateur qui clique sur son propre lien garde son rôle", async () => {
      const { event, organiser, organiserAuth } = await createEventWithLink();

      const res = await join(organiserAuth);

      expect(res.statusCode).toBe(200);
      const rows = await Participant.find({ event: event._id, user: organiser._id });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'organiser', status: 'accepted' });
    });

    it('lien inconnu → 404, personne ajouté', async () => {
      await createEventWithLink();
      const { auth } = await createLoggedUser('guest');

      const res = await join(auth, 'faux-lien');

      expect(res.statusCode).toBe(404);
      expect(res.body.result).toBe(false);
      expect(await Participant.countDocuments()).toBe(1); // seulement l'organisateur
    });

    it('pas connecté → 401', async () => {
      await createEventWithLink();

      const res = await join();

      expect(res.statusCode).toBe(401);
      expect(res.body.result).toBe(false);
    });

    it('event terminé → 409, personne ajouté', async () => {
      await createEventWithLink({ date: '2020-01-01T19:00:00.000Z' });
      const { auth } = await createLoggedUser('guest');

      const res = await join(auth);

      expect(res.statusCode).toBe(409);
      expect(res.body).toEqual({ result: false, error: 'Cet événement est terminé.' });
      expect(await Participant.countDocuments()).toBe(1);
    });
  });

  describe('POST /events/:eventId/invite', () => {
    // Crée un event et la ligne participants de son organisateur (comme le fera POST /events)
    async function createEventWithOrganiser() {
      const { user: organiser, auth } = await createLoggedUser('organiser');
      const event = await Event.create({ ...newEvent, organiser: organiser._id });
      await Participant.create({
        event: event._id,
        user: organiser._id,
        role: 'organiser',
        status: 'accepted',
      });
      return { event, organiser, auth };
    }

    it("l'organisateur invite des users : lignes participants « invited » + notifications", async () => {
      const { event, organiser, auth } = await createEventWithOrganiser();
      const { user: bob } = await createLoggedUser('bob');
      const { user: chloe } = await createLoggedUser('chloe');

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id, chloe._id] });

      expect(res.statusCode).toBe(200);
      expect(res.body.result).toBe(true);
      expect(res.body.invited).toHaveLength(2);

      const invitedBob = await Participant.findOne({ event: event._id, user: bob._id });
      expect(invitedBob).toMatchObject({ role: 'guest', status: 'invited' });
      expect(String(invitedBob.invitedBy)).toBe(String(organiser._id));

      const notifications = await Notification.find({ event: event._id, type: 'invitation' });
      expect(notifications).toHaveLength(2);
      expect(String(notifications[0].sender)).toBe(String(organiser._id));
    });

    it('un coorganisateur peut aussi inviter', async () => {
      const { event } = await createEventWithOrganiser();
      const { user: coorganiser, auth } = await createLoggedUser('coorga');
      await Participant.create({
        event: event._id,
        user: coorganiser._id,
        role: 'coorganiser',
        status: 'accepted',
      });
      const { user: bob } = await createLoggedUser('bob');

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(200);
      expect(res.body.invited).toHaveLength(1);
    });

    it('refuse un invité (guest) qui veut inviter (403)', async () => {
      const { event } = await createEventWithOrganiser();
      const { user: guest, auth } = await createLoggedUser('guest');
      await Participant.create({
        event: event._id,
        user: guest._id,
        role: 'guest',
        status: 'accepted',
      });
      const { user: bob } = await createLoggedUser('bob');

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(403);
      expect(res.body.result).toBe(false);
      expect(await Participant.findOne({ event: event._id, user: bob._id })).toBeNull();
    });

    it("refuse un coorganisateur qui n'a pas encore accepté l'invitation (403)", async () => {
      const { event } = await createEventWithOrganiser();
      const { user: coorganiser, auth } = await createLoggedUser('coorga');
      await Participant.create({
        event: event._id,
        user: coorganiser._id,
        role: 'coorganiser',
        status: 'invited',
      });
      const { user: bob } = await createLoggedUser('bob');

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(403);
      expect(res.body.result).toBe(false);
      expect(await Participant.findOne({ event: event._id, user: bob._id })).toBeNull();
    });

    it("refuse un user connecté qui ne participe pas à l'event (403)", async () => {
      const { event } = await createEventWithOrganiser();
      const { auth } = await createLoggedUser('intrus');
      const { user: bob } = await createLoggedUser('bob');

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(403);
      expect(res.body.result).toBe(false);
      expect(await Participant.findOne({ event: event._id, user: bob._id })).toBeNull();
    });

    it("n'invite pas deux fois le même user (pas de doublon)", async () => {
      const { event, auth } = await createEventWithOrganiser();
      const { user: bob } = await createLoggedUser('bob');

      await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });
      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(200);
      expect(res.body.invited).toHaveLength(0);
      expect(res.body.alreadyParticipants).toEqual([String(bob._id)]);
      expect(await Participant.countDocuments({ event: event._id, user: bob._id })).toBe(1);
      expect(await Notification.countDocuments({ recipient: bob._id })).toBe(1);
    });

    it('refuse une liste vide ou absente (400)', async () => {
      const { event, auth } = await createEventWithOrganiser();

      const res = await request(app)
        .post(`/events/${event._id}/invite`)
        .set(auth)
        .send({ userIds: [] });

      expect(res.statusCode).toBe(400);
      expect(res.body.result).toBe(false);
    });

    it("renvoie 404 si l'event n'existe pas", async () => {
      const { auth } = await createLoggedUser('organiser');
      const { user: bob } = await createLoggedUser('bob');

      const res = await request(app)
        .post('/events/665f00000000000000000000/invite')
        .set(auth)
        .send({ userIds: [bob._id] });

      expect(res.statusCode).toBe(404);
      expect(res.body.result).toBe(false);
    });

    it('refuse un utilisateur non connecté (401)', async () => {
      const { event } = await createEventWithOrganiser();

      const res = await request(app).post(`/events/${event._id}/invite`).send({ userIds: [] });

      expect(res.statusCode).toBe(401);
      expect(res.body.result).toBe(false);
    });
  });

  describe('GET /events/:eventId/participants', () => {
    // Crée un event et la ligne participants de son organisateur (comme le fera POST /events)
    async function createEventWithOrganiser() {
      const { user: organiser, auth } = await createLoggedUser('organiser');
      const event = await Event.create({ ...newEvent, organiser: organiser._id });
      await Participant.create({
        event: event._id,
        user: organiser._id,
        role: 'organiser',
        status: 'accepted',
      });
      return { event, organiser, auth };
    }

    it("l'organisateur voit tous les participants, avec leur rôle et leur statut", async () => {
      const { event, organiser, auth } = await createEventWithOrganiser();
      const { user: bob } = await createLoggedUser('bob');
      await Participant.create({
        event: event._id,
        user: bob._id,
        role: 'guest',
        status: 'invited',
        invitedBy: organiser._id,
      });

      const res = await request(app).get(`/events/${event._id}/participants`).set(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.result).toBe(true);
      expect(res.body.participants).toHaveLength(2);
      const bobRow = res.body.participants.find((p) => p.user._id === String(bob._id));
      expect(bobRow).toMatchObject({ role: 'guest', status: 'invited' });
      expect(bobRow.user).toHaveProperty('firstname');
      expect(bobRow.user).not.toHaveProperty('email');
      expect(bobRow.user).not.toHaveProperty('token');
    });

    it('refuse sans token (401)', async () => {
      const { event } = await createEventWithOrganiser();
      const res = await request(app).get(`/events/${event._id}/participants`);
      expect(res.statusCode).toBe(401);
    });

    it('liste visible (showGuestList) : un guest qui participe voit tous les participants avec leur statut', async () => {
      const { event } = await createEventWithOrganiser();
      await Event.updateOne({ _id: event._id }, { showGuestList: true });
      const { user: guest, auth } = await createLoggedUser('guest-accepted');
      await Participant.create({ event: event._id, user: guest._id, role: 'guest', status: 'accepted' });
      const { user: other } = await createLoggedUser('guest-invited');
      await Participant.create({ event: event._id, user: other._id, role: 'guest', status: 'invited' });

      const res = await request(app).get(`/events/${event._id}/participants`).set(auth);

      expect(res.statusCode).toBe(200);
      expect(res.body.participants).toHaveLength(3);
      expect(res.body.participants.map((p) => p.status).sort()).toEqual(
        ['accepted', 'accepted', 'invited'],
      );
    });

    it.each(['declined', 'invited'])(
      'liste visible (showGuestList) : un guest %s (ne participe pas) est refusé (403)',
      async (status) => {
        const { event } = await createEventWithOrganiser();
        await Event.updateOne({ _id: event._id }, { showGuestList: true });
        const { user: guest, auth } = await createLoggedUser(`guest-${status}`);
        await Participant.create({ event: event._id, user: guest._id, role: 'guest', status });

        const res = await request(app).get(`/events/${event._id}/participants`).set(auth);

        expect(res.statusCode).toBe(403);
        expect(res.body.result).toBe(false);
      },
    );

    it("liste masquée par l'organisateur (showGuestList = false) : un guest est refusé (403)", async () => {
      const { event } = await createEventWithOrganiser();
      await Event.updateOne({ _id: event._id }, { showGuestList: false });
      const { user: guest, auth } = await createLoggedUser('guest');
      await Participant.create({
        event: event._id,
        user: guest._id,
        role: 'guest',
        status: 'accepted',
      });

      const res = await request(app).get(`/events/${event._id}/participants`).set(auth);

      expect(res.statusCode).toBe(403);
      expect(res.body.result).toBe(false);
    });

    it("refuse un utilisateur qui ne fait pas partie de l'event (403), même si la liste est visible", async () => {
      const { event } = await createEventWithOrganiser();
      await Event.updateOne({ _id: event._id }, { showGuestList: true });
      const { auth } = await createLoggedUser('inconnu');

      const res = await request(app).get(`/events/${event._id}/participants`).set(auth);

      expect(res.statusCode).toBe(403);
    });

    it("renvoie 404 si l'event n'existe pas ou si l'id est mal formé", async () => {
      const { auth } = await createLoggedUser('someone');
      expect(
        (await request(app).get('/events/665f1c2b9d3e4a0012345678/participants').set(auth))
          .statusCode,
      ).toBe(404);
      expect((await request(app).get('/events/pas-un-id/participants').set(auth)).statusCode).toBe(
        404,
      );
    });
  });
});
