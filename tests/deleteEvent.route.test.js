// Supprimer un event : DELETE /events/:id
// Réservé au créateur de l'event (event.organiser). Supprime aussi tout ce qui est lié à l'event :
// participants, publications, messages, notifications, et les images Cloudinary (couverture + photos des posts).
const request = require('supertest');
const {
  assertTestDatabase,
  clearDatabase,
  closeDatabase,
  createLoggedUser,
} = require('./setup/db');

// Cloudinary simulé : aucun vrai appel pendant les tests
jest.mock('../config/cloudinary', () => ({
  uploader: { destroy: jest.fn().mockResolvedValue({ result: 'ok' }) },
}));
const cloudinary = require('../config/cloudinary');

assertTestDatabase();
const app = require('../app');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Publication = require('../models/publications');
const Message = require('../models/messages');
const Notification = require('../models/notifications');

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterEach(() => jest.clearAllMocks());
afterAll(closeDatabase);

const media = (name) => ({
  url: `https://res.cloudinary.com/test/image/upload/${name}.jpg`,
  publicId: `myevent/${name}`,
});

// Un event complet (couverture, participants, post avec photo, message, notification)
// + un autre event qui ne doit pas être touché
async function setup() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Rooftop',
    type: 'autre',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    visibility: 'private',
    organiser: organiser._id,
    coverImage: media('cover'),
  });
  await Participant.create({
    event: event._id,
    user: organiser._id,
    role: 'organiser',
    status: 'accepted',
  });
  await Publication.create({
    event: event._id,
    author: organiser._id,
    kind: 'post',
    post: { content: 'Hey', media: [media('photo1')] },
  });
  await Message.create({ event: event._id, sender: organiser._id, content: 'Salut' });
  await Notification.create({ recipient: organiser._id, event: event._id, type: 'invitation' });

  const other = await Event.create({
    title: 'Autre',
    type: 'autre',
    format: 'virtual',
    visibility: 'public',
    organiser: organiser._id,
  });
  await Participant.create({
    event: other._id,
    user: organiser._id,
    role: 'organiser',
    status: 'accepted',
  });
  await Publication.create({
    event: other._id,
    author: organiser._id,
    kind: 'post',
    post: { content: 'Autre post' },
  });

  return { event, other, organiser, organiserAuth };
}

async function addParticipant(event, token, role, status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

describe('DELETE /events/:id', () => {
  it('le créateur supprime son event et tout ce qui est lié', async () => {
    const { event, other, organiserAuth } = await setup();

    const res = await request(app).delete(`/events/${event._id}`).set(organiserAuth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(await Event.findById(event._id)).toBeNull();
    expect(await Participant.countDocuments({ event: event._id })).toBe(0);
    expect(await Publication.countDocuments({ event: event._id })).toBe(0);
    expect(await Message.countDocuments({ event: event._id })).toBe(0);
    expect(await Notification.countDocuments({ event: event._id })).toBe(0);
    // l'autre event n'est pas touché
    expect(await Event.findById(other._id)).not.toBeNull();
    expect(await Participant.countDocuments({ event: other._id })).toBe(1);
    expect(await Publication.countDocuments({ event: other._id })).toBe(1);
  });

  it('supprime aussi les images Cloudinary (couverture + photos des posts)', async () => {
    const { event, organiserAuth } = await setup();

    await request(app).delete(`/events/${event._id}`).set(organiserAuth);

    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/cover');
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('myevent/photo1');
  });

  it.each(['admin', 'editor', 'guest'])(
    "un %s ne peut pas supprimer l'event (403)",
    async (role) => {
      const { event } = await setup();
      const { auth } = await addParticipant(event, `token-${role}`, role);

      const res = await request(app).delete(`/events/${event._id}`).set(auth);

      expect(res.statusCode).toBe(403);
      expect(await Event.findById(event._id)).not.toBeNull();
      expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
    },
  );

  it("un utilisateur qui n'a rien à voir avec l'event → 403", async () => {
    const { event } = await setup();
    const { auth } = await createLoggedUser('token-inconnu');
    const res = await request(app).delete(`/events/${event._id}`).set(auth);
    expect(res.statusCode).toBe(403);
  });

  it('non connecté → 401, event inconnu ou id invalide → 404', async () => {
    const { event, organiserAuth } = await setup();
    const sansToken = await request(app).delete(`/events/${event._id}`);
    const inconnu = await request(app)
      .delete('/events/64b000000000000000000000')
      .set(organiserAuth);
    const invalide = await request(app).delete('/events/pas-un-id').set(organiserAuth);
    expect(sansToken.statusCode).toBe(401);
    expect(inconnu.statusCode).toBe(404);
    expect(invalide.statusCode).toBe(404);
  });
});
