// Modifier un event : PUT /events/:id (écran 04b « Personnaliser mon event »)
// Champs modifiables : title, date, type, description, visibility, lieu (address / onlineUrl), couverture (coverImage).
// Seuls les champs envoyés sont modifiés. Réservé à organiser et coorganiser (invitation acceptée).
const request = require('supertest');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

// Cloudinary simulé : la nouvelle couverture "part" et renvoie une url, l'ancienne est supprimée
jest.mock('../config/cloudinary', () => ({
  uploader: {
    upload: jest.fn().mockResolvedValue({
      secure_url: 'https://res.cloudinary.com/test/image/upload/nouvelle.jpg',
      public_id: 'myevent/nouvelle',
    }),
    destroy: jest.fn().mockResolvedValue({ result: 'ok' }),
  },
}));
const cloudinary = require('../config/cloudinary');

assertTestDatabase();
const app = require('../app');
const Event = require('../models/events');
const Participant = require('../models/participants');

// Fausse réponse de l'API de géocodage (data.geopf.fr) : les tests ne dépendent pas d'internet
const geocodage = {
  features: [
    {
      geometry: { type: 'Point', coordinates: [4.83, 45.76] },
      properties: { label: "14 Rue d'Austerlitz 69004 Lyon", postcode: '69004', city: 'Lyon' },
    },
  ],
};

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});
afterAll(closeDatabase);

// Event en présentiel avec une couverture, et son organisateur
async function setup() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Rooftop',
    type: 'autre',
    format: 'inPerson',
    visibility: 'private',
    showGuestList: true,
    date: new Date('2027-01-15T19:00:00.000Z'),
    description: 'Ancienne description',
    location: {
      address: '1 Rue de Rivoli 75001 Paris',
      city: 'Paris',
      type: 'Point',
      coordinates: [2.35, 48.85],
    },
    coverImage: {
      url: 'https://res.cloudinary.com/test/image/upload/ancienne.jpg',
      publicId: 'myevent/ancienne',
    },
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

async function addParticipant(event, token, role, status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

const update = (event, auth, body) => request(app).put(`/events/${event._id}`).set(auth).send(body);

describe('PUT /events/:id', () => {
  it.each(['organiser', 'coorganiser'])(
    '%s peut modifier le nom, la date, le type, la description et la visibilité',
    async (role) => {
      const { event, organiserAuth } = await setup();
      const auth =
        role === 'organiser'
          ? organiserAuth
          : (await addParticipant(event, `token-${role}`, role)).auth;

      const res = await update(event, auth, {
        title: "Rooftop d'hiver",
        date: '2027-02-01T20:00:00.000Z',
        type: 'concert',
        description: 'Vin chaud et DJ',
        visibility: 'public',
      });

      expect(res.statusCode).toBe(200);
      expect(res.body.result).toBe(true);
      expect(res.body.event).toMatchObject({
        title: "Rooftop d'hiver",
        type: 'concert',
        description: 'Vin chaud et DJ',
        visibility: 'public',
        date: '2027-02-01T20:00:00.000Z',
      });
      expect(res.body.event.organiser).toMatchObject({ firstname: 'Test' }); // populate, comme GET /events/:id
      const saved = await Event.findById(event._id);
      expect(saved.title).toBe("Rooftop d'hiver");
    },
  );

  it('modifie le réglage « Afficher la liste des invités » (showGuestList)', async () => {
    const { event, organiserAuth } = await setup();

    const res = await update(event, organiserAuth, { showGuestList: false });

    expect(res.statusCode).toBe(200);
    expect(res.body.event.showGuestList).toBe(false);
    expect((await Event.findById(event._id)).showGuestList).toBe(false);
    // une valeur qui n'est pas un booléen est refusée
    expect((await update(event, organiserAuth, { showGuestList: 'peut-être' })).statusCode).toBe(
      400,
    );
  });

  it('ne modifie que les champs envoyés', async () => {
    const { event, organiserAuth } = await setup();

    await update(event, organiserAuth, { visibility: 'public' });

    const saved = await Event.findById(event._id);
    expect(saved.visibility).toBe('public');
    expect(saved.title).toBe('Rooftop');
    expect(saved.description).toBe('Ancienne description');
    expect(saved.coverImage.publicId).toBe('myevent/ancienne');
  });

  it("changer l'adresse → nouvelles coordonnées (géocodage)", async () => {
    const { event, organiserAuth } = await setup();
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => geocodage });

    const res = await update(event, organiserAuth, { address: "14 rue d'Austerlitz, Lyon" });

    expect(res.statusCode).toBe(200);
    expect(res.body.event.location).toMatchObject({
      city: 'Lyon',
      postalCode: '69004',
      type: 'Point',
      coordinates: [4.83, 45.76],
    });
  });

  it("adresse introuvable → 400, l'event garde son lieu", async () => {
    const { event, organiserAuth } = await setup();
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => ({ features: [] }) });

    const res = await update(event, organiserAuth, { address: 'zzzz' });

    expect(res.statusCode).toBe(400);
    expect((await Event.findById(event._id)).location.city).toBe('Paris');
  });

  it('lieu en texte libre (« Chez moi ») → place enregistré, coordonnées supprimées, sans géocodage', async () => {
    const { event, organiserAuth } = await setup();
    const fetchSpy = jest.spyOn(global, 'fetch');

    const res = await update(event, organiserAuth, { place: '  Chez moi  ' });

    expect(res.statusCode).toBe(200);
    expect(res.body.event.place).toBe('Chez moi');
    expect(res.body.event.location).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('revenir à une adresse proposée → coordonnées, et le lieu en texte libre est effacé', async () => {
    const { event, organiserAuth } = await setup();
    await update(event, organiserAuth, { place: 'Chez moi' });
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => geocodage });

    const res = await update(event, organiserAuth, { address: "14 rue d'Austerlitz, Lyon" });

    expect(res.statusCode).toBe(200);
    expect(res.body.event.location).toMatchObject({ city: 'Lyon', type: 'Point' });
    expect(res.body.event.place).toBeUndefined();
  });

  it('lieu vide ou event en ligne → 400', async () => {
    const { event, organiserAuth } = await setup();

    expect((await update(event, organiserAuth, { place: '   ' })).statusCode).toBe(400);
    await Event.updateOne({ _id: event._id }, { format: 'virtual', $unset: { location: 1 } });
    expect((await update(event, organiserAuth, { place: 'Chez moi' })).statusCode).toBe(400);
  });

  it("changer la couverture : envoie la nouvelle sur Cloudinary puis supprime l'ancienne", async () => {
    const { event, organiserAuth } = await setup();

    const res = await request(app)
      .put(`/events/${event._id}`)
      .set(organiserAuth)
      .attach('coverImage', Buffer.from('fausse image'), {
        filename: 'cover.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.statusCode).toBe(200);
    expect(cloudinary.uploader.upload).toHaveBeenCalledTimes(1);
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/ancienne');
    expect(res.body.event.coverImage).toMatchObject({ publicId: 'myevent/nouvelle' });
  });

  it('champs invalides → 400 (nom vide, type inconnu, date invalide, visibilité inconnue)', async () => {
    const { event, organiserAuth } = await setup();
    for (const body of [
      { title: '  ' },
      { title: 'a'.repeat(33) }, // 32 caractères maximum (2 lignes de 16 dans l'app)

      { date: 'pas une date' },
      { visibility: 'secret' },
    ]) {
      const res = await update(event, organiserAuth, body);
      expect(res.statusCode).toBe(400);
    }
    expect((await Event.findById(event._id)).title).toBe('Rooftop');
  });

  it('guest, non-participant ou coorganiser pas encore accepté → refusé (403)', async () => {
    const { event } = await setup();
    const guest = await addParticipant(event, 'token-guest', 'guest');
    const inconnu = await createLoggedUser('token-inconnu');
    const coorganiserInvite = await addParticipant(event, 'token-coorga', 'coorganiser', 'invited');

    for (const { auth } of [guest, inconnu, coorganiserInvite]) {
      const res = await update(event, auth, { title: 'Piraté' });
      expect(res.statusCode).toBe(403);
    }
    expect((await Event.findById(event._id)).title).toBe('Rooftop');
  });

  it('non connecté → 401, event inconnu → 404', async () => {
    const { event, organiserAuth } = await setup();
    const sansToken = await request(app).put(`/events/${event._id}`).send({ title: 'X' });
    const inconnu = await request(app)
      .put('/events/64b000000000000000000000')
      .set(organiserAuth)
      .send({ title: 'X' });
    expect(sansToken.statusCode).toBe(401);
    expect(inconnu.statusCode).toBe(404);
  });
});
