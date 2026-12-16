// Sondages d'un event :
//   POST /events/:id/publications  (kind = poll) : créer un sondage (organisateur, coorganisateurs)
//   PUT  /publications/:id/vote    (body : { optionIds: [...] }) : voter, changer ou retirer son vote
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
const Publication = require('../models/publications');

beforeAll(() => Participant.init());
beforeEach(clearDatabase);
afterAll(closeDatabase);

const inOneDay = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const options = (...labels) => labels.map((label) => ({ label }));

// Event avec un organisateur connecté
async function setup() {
  const { user: organiser, auth: organiserAuth } = await createLoggedUser('token-orga');
  const event = await Event.create({
    title: 'Anniv',
    type: 'anniv',
    format: 'virtual',
    onlineUrl: 'https://visio.test',
    visibility: 'public',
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

const publishPoll = (event, auth, poll) =>
  request(app).post(`/events/${event._id}/publications`).set(auth).send({ kind: 'poll', poll });

const vote = (publication, auth, optionIds) =>
  request(app).put(`/publications/${publication._id}/vote`).set(auth).send({ optionIds });

describe('POST /events/:id/publications (kind = poll)', () => {
  it("l'organisateur crée un sondage : question, options sans vote, choix unique par défaut", async () => {
    const { event, organiser, organiserAuth } = await setup();
    const closesAt = inOneDay();

    const res = await publishPoll(event, organiserAuth, {
      question: '  On mange quoi ?  ',
      options: options(' Pizzas ', 'Raclette'),
      closesAt,
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    const { publication } = res.body;
    expect(publication.kind).toBe('poll');
    expect(publication.author.firstname).toBeDefined(); // auteur renvoyé comme dans le fil
    expect(publication.poll.question).toBe('On mange quoi ?');
    expect(publication.poll.options.map((o) => o.label)).toEqual(['Pizzas', 'Raclette']);
    expect(publication.poll.options.every((o) => o._id && o.votes.length === 0)).toBe(true);
    expect(publication.poll.multipleChoice).toBe(false);
    expect(new Date(publication.poll.closesAt).toISOString()).toBe(closesAt);

    const saved = await Publication.findById(publication._id);
    expect(String(saved.author)).toBe(String(organiser._id));
  });

  it('un coorganisateur crée un sondage à choix multiple, sans date de clôture', async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-coorga', 'coorganiser');

    const res = await publishPoll(event, auth, {
      question: 'Quelles activités ?',
      options: options('Karaoké', 'Blind test', 'Jeux'),
      multipleChoice: true,
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.publication.poll.multipleChoice).toBe(true);
    expect(res.body.publication.poll.closesAt).toBeUndefined();
  });

  it('accepte 20 options (le maximum)', async () => {
    const { event, organiserAuth } = await setup();
    const labels = Array.from({ length: 20 }, (_, i) => `Option ${i + 1}`);
    const res = await publishPoll(event, organiserAuth, {
      question: 'Q ?',
      options: options(...labels),
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.publication.poll.options).toHaveLength(20);
  });

  it('un invité (guest) ne peut pas créer de sondage (403)', async () => {
    const { event } = await setup();
    const { auth } = await addParticipant(event, 'token-guest');
    const res = await publishPoll(event, auth, { question: 'Q ?', options: options('A', 'B') });
    expect(res.statusCode).toBe(403);
    expect(await Publication.countDocuments()).toBe(0);
  });

  it.each([
    ['sans question', { options: options('A', 'B') }],
    ['avec une question vide', { question: '   ', options: options('A', 'B') }],
    [
      'avec une question de plus de 120 caractères',
      { question: 'a'.repeat(121), options: options('A', 'B') },
    ],
    ['avec une seule option', { question: 'Q ?', options: options('A') }],
    [
      'avec plus de 20 options',
      { question: 'Q ?', options: options(...Array.from({ length: 21 }, (_, i) => `O${i}`)) },
    ],
    ['avec une option vide', { question: 'Q ?', options: options('A', '  ') }],
    [
      'avec une option de plus de 60 caractères',
      { question: 'Q ?', options: options('A', 'b'.repeat(61)) },
    ],
    ['avec deux options identiques', { question: 'Q ?', options: options('Pizzas', ' pizzas ') }],
    ['sans tableau d’options', { question: 'Q ?', options: 'A, B' }],
    [
      'avec multipleChoice qui n’est pas un booléen',
      { question: 'Q ?', options: options('A', 'B'), multipleChoice: 'oui' },
    ],
    [
      'avec une date de clôture passée',
      { question: 'Q ?', options: options('A', 'B'), closesAt: '2000-01-01T10:00:00.000Z' },
    ],
    [
      'avec une date de clôture invalide',
      { question: 'Q ?', options: options('A', 'B'), closesAt: 'demain' },
    ],
  ])('refuse un sondage %s (400)', async (_label, poll) => {
    const { event, organiserAuth } = await setup();
    const res = await publishPoll(event, organiserAuth, poll);
    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(await Publication.countDocuments()).toBe(0);
  });
});

describe('PUT /publications/:id/vote', () => {
  // Un sondage à 3 options publié par l'organisateur, et un invité qui a accepté
  async function setupPoll({ multipleChoice = false, closesAt } = {}) {
    const base = await setup();
    const publication = await Publication.create({
      event: base.event._id,
      author: base.organiser._id,
      kind: 'poll',
      poll: {
        question: 'On mange quoi ?',
        options: options('Pizzas', 'Raclette', 'Sushis'),
        multipleChoice,
        closesAt,
      },
    });
    const guest = await addParticipant(base.event, 'token-guest');
    const [pizzas, raclette, sushis] = publication.poll.options.map((o) => String(o._id));
    return { ...base, publication, guest, pizzas, raclette, sushis };
  }

  const votersOf = async (publication) => {
    const saved = await Publication.findById(publication._id);
    return saved.poll.options.map((o) => o.votes.map(String));
  };

  it('un invité vote, change son vote, puis le retire (choix unique)', async () => {
    const { publication, guest, pizzas, raclette } = await setupPoll();
    const me = String(guest.user._id);

    const first = await vote(publication, guest.auth, [pizzas]);
    expect(first.statusCode).toBe(200);
    expect(first.body.result).toBe(true);
    expect(first.body.publication.poll.options[0].votes).toEqual([me]);
    expect(first.body.publication.author.firstname).toBeDefined();
    expect(await votersOf(publication)).toEqual([[me], [], []]);

    await vote(publication, guest.auth, [raclette]); // change d'avis
    expect(await votersOf(publication)).toEqual([[], [me], []]);

    await vote(publication, guest.auth, []); // retire son vote
    expect(await votersOf(publication)).toEqual([[], [], []]);
  });

  it("le vote d'un participant ne touche pas aux votes des autres", async () => {
    const { organiserAuth, organiser, publication, guest, pizzas, sushis } = await setupPoll();

    await vote(publication, organiserAuth, [pizzas]);
    await vote(publication, guest.auth, [sushis]);

    expect(await votersOf(publication)).toEqual([
      [String(organiser._id)],
      [],
      [String(guest.user._id)],
    ]);
  });

  it('choix multiple : plusieurs options à la fois', async () => {
    const { publication, guest, pizzas, sushis } = await setupPoll({ multipleChoice: true });
    const me = String(guest.user._id);

    const res = await vote(publication, guest.auth, [pizzas, sushis]);

    expect(res.statusCode).toBe(200);
    expect(await votersOf(publication)).toEqual([[me], [], [me]]);
  });

  it.each([
    ['deux options en choix unique', ({ pizzas, raclette }) => [pizzas, raclette]],
    ['une option qui n’existe pas', () => ['64b000000000000000000000']],
    ['la même option deux fois', ({ pizzas }) => [pizzas, pizzas]],
    ['autre chose qu’un tableau', ({ pizzas }) => pizzas],
  ])('refuse %s (400) et ne change rien', async (_label, pick) => {
    const ctx = await setupPoll();
    const res = await vote(ctx.publication, ctx.guest.auth, pick(ctx));
    expect(res.statusCode).toBe(400);
    expect(await votersOf(ctx.publication)).toEqual([[], [], []]);
  });

  it('sondage clos (date de clôture passée) → 400', async () => {
    const { publication, guest, pizzas } = await setupPoll({ closesAt: new Date('2000-01-01') });
    const res = await vote(publication, guest.auth, [pizzas]);
    expect(res.statusCode).toBe(400);
    expect(await votersOf(publication)).toEqual([[], [], []]);
  });

  it.each([
    ['invitation pas encore acceptée', 'invited'],
    ['invitation refusée (ne participe pas)', 'declined'],
  ])('%s → 403', async (_label, status) => {
    const { event, publication, pizzas } = await setupPoll();
    const { auth } = await addParticipant(event, `token-${status}`, 'guest', status);
    const res = await vote(publication, auth, [pizzas]);
    expect(res.statusCode).toBe(403);
  });

  it("quelqu'un qui ne fait pas partie de l'event → 403", async () => {
    const { publication, pizzas } = await setupPoll();
    const { auth } = await createLoggedUser('token-inconnu');
    const res = await vote(publication, auth, [pizzas]);
    expect(res.statusCode).toBe(403);
  });

  it('on ne vote que sur un sondage : un post → 400', async () => {
    const { event, organiser, guest } = await setupPoll();
    const post = await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'post',
      post: { content: 'Hey' },
    });
    const res = await vote(post, guest.auth, []);
    expect(res.statusCode).toBe(400);
  });

  it('non connecté → 401, publication inconnue ou id invalide → 404', async () => {
    const { publication, guest, pizzas } = await setupPoll();
    const sansToken = await request(app)
      .put(`/publications/${publication._id}/vote`)
      .send({ optionIds: [pizzas] });
    const inconnue = await request(app)
      .put('/publications/64b000000000000000000000/vote')
      .set(guest.auth)
      .send({ optionIds: [pizzas] });
    const invalide = await request(app)
      .put('/publications/pas-un-id/vote')
      .set(guest.auth)
      .send({ optionIds: [pizzas] });
    expect(sansToken.statusCode).toBe(401);
    expect(inconnue.statusCode).toBe(404);
    expect(invalide.statusCode).toBe(404);
  });
});

describe('Ne plus participer retire mes votes', () => {
  // Sondage de l'organisateur où l'invité a voté, et un autre votant qui garde son vote
  async function votedPoll() {
    const { event, organiserAuth } = await setup();
    const { user: guest, auth } = await addParticipant(event, 'token-guest');
    const { user: other, auth: otherAuth } = await addParticipant(event, 'token-other');
    const created = await publishPoll(event, organiserAuth, {
      question: 'On mange quoi ?',
      options: options('Pizza', 'Sushi'),
    });
    const publication = created.body.publication;
    const [pizza] = publication.poll.options;
    await vote(publication, auth, [pizza._id]);
    await vote(publication, otherAuth, [pizza._id]);
    return { event, publication, guest, auth, other };
  }

  const votesOf = async (publication) =>
    (await Publication.findById(publication._id)).poll.options[0].votes.map(String);

  it('« Je ne participe pas » (declined) : mon vote est retiré, celui des autres reste', async () => {
    const { event, publication, guest, auth, other } = await votedPoll();

    const res = await request(app)
      .put(`/events/${event._id}/participation`)
      .set(auth)
      .send({ status: 'declined' });

    expect(res.statusCode).toBe(200);
    expect(await votesOf(publication)).toEqual([String(other._id)]);
    expect(await votesOf(publication)).not.toContain(String(guest._id));
  });

  it("quitter l'event : mon vote est retiré", async () => {
    const { event, publication, auth, other } = await votedPoll();

    const res = await request(app).delete(`/events/${event._id}/participation`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(await votesOf(publication)).toEqual([String(other._id)]);
  });
});
