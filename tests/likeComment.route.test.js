// Likes et commentaires d'un post :
//   POST   /publications/:id/like                          j'aime / je n'aime plus (bascule)
//   POST   /publications/:id/comments                      ajouter un commentaire { content }
//   DELETE /publications/:id/comments/:commentId           l'auteur, l'organisateur ou un coorganisateur
//   POST   /publications/:id/comments/:commentId/like      j'aime / je n'aime plus un commentaire
// Réservé aux participants qui ont accepté l'invitation, et aux posts (pas aux sondages ni comptes à rebours).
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

async function addParticipant(event, token, role = 'guest', status = 'accepted') {
  const { user, auth } = await createLoggedUser(token);
  await Participant.create({ event: event._id, user: user._id, role, status });
  return { user, auth };
}

// Event avec son organisateur, un invité confirmé et un post de l'organisateur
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
  const guest = await addParticipant(event, 'token-guest');
  const post = await Publication.create({
    event: event._id,
    author: organiser._id,
    kind: 'post',
    post: { content: 'Le DJ a confirmé' },
  });
  return { event, organiser, organiserAuth, guest, post };
}

const like = (publication, auth) =>
  request(app).post(`/publications/${publication._id}/like`).set(auth);
const comment = (publication, auth, content) =>
  request(app).post(`/publications/${publication._id}/comments`).set(auth).send({ content });
const deleteComment = (publication, commentId, auth) =>
  request(app).delete(`/publications/${publication._id}/comments/${commentId}`).set(auth);
const likeComment = (publication, commentId, auth) =>
  request(app).post(`/publications/${publication._id}/comments/${commentId}/like`).set(auth);

const likesOf = async (publication) =>
  (await Publication.findById(publication._id)).post.likes.map(String);
const commentsOf = async (publication) =>
  (await Publication.findById(publication._id)).post.comments;

describe('POST /publications/:id/like', () => {
  it("un invité confirmé aime le post, puis n'aime plus (bascule)", async () => {
    const { guest, post } = await setup();
    const me = String(guest.user._id);

    const first = await like(post, guest.auth);
    expect(first.statusCode).toBe(200);
    expect(first.body).toEqual({ result: true, liked: true, likes: [me] });
    expect(await likesOf(post)).toEqual([me]);

    const second = await like(post, guest.auth);
    expect(second.body).toEqual({ result: true, liked: false, likes: [] });
    expect(await likesOf(post)).toEqual([]);
  });

  it('les likes des autres restent', async () => {
    const { organiser, organiserAuth, guest, post } = await setup();
    await like(post, organiserAuth);
    await like(post, guest.auth);
    await like(post, guest.auth); // l'invité retire le sien
    expect(await likesOf(post)).toEqual([String(organiser._id)]);
  });

  it.each([
    ['invitation pas encore acceptée', 'invited'],
    ['« je ne participe pas »', 'declined'],
  ])('%s → 403', async (_label, status) => {
    const { event, post } = await setup();
    const { auth } = await addParticipant(event, `token-${status}`, 'guest', status);
    const res = await like(post, auth);
    expect(res.statusCode).toBe(403);
    expect(await likesOf(post)).toEqual([]);
  });

  it("quelqu'un qui ne fait pas partie de l'event (même public) → 403", async () => {
    const { post } = await setup();
    const { auth } = await createLoggedUser('token-visiteur');
    expect((await like(post, auth)).statusCode).toBe(403);
  });

  it('un sondage ou un compte à rebours ne se like pas → 400', async () => {
    const { event, organiser, guest } = await setup();
    const countdown = await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'countdown',
      countdownTo: new Date('2099-01-01'),
    });
    expect((await like(countdown, guest.auth)).statusCode).toBe(400);
  });

  it('non connecté → 401, publication inconnue ou id invalide → 404', async () => {
    const { guest, post } = await setup();
    expect((await request(app).post(`/publications/${post._id}/like`)).statusCode).toBe(401);
    expect(
      (await request(app).post('/publications/64b000000000000000000000/like').set(guest.auth))
        .statusCode,
    ).toBe(404);
    expect(
      (await request(app).post('/publications/pas-un-id/like').set(guest.auth)).statusCode,
    ).toBe(404);
  });
});

describe('POST /publications/:id/comments', () => {
  it('un invité confirmé commente : texte nettoyé, auteur renvoyé, enregistré sur le post', async () => {
    const { guest, post } = await setup();

    const res = await comment(post, guest.auth, '  Trop bien !  ');

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    expect(res.body.comment.content).toBe('Trop bien !');
    expect(res.body.comment._id).toBeDefined();
    expect(res.body.comment.author._id).toBe(String(guest.user._id));
    expect(res.body.comment.author.firstname).toBeDefined();
    expect(res.body.comment.likes).toEqual([]);

    const saved = await commentsOf(post);
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toBe('Trop bien !');
    expect(String(saved[0].author)).toBe(String(guest.user._id));
  });

  it('les commentaires s’ajoutent à la suite', async () => {
    const { organiserAuth, guest, post } = await setup();
    await comment(post, guest.auth, 'Premier');
    await comment(post, organiserAuth, 'Deuxième');
    expect((await commentsOf(post)).map((c) => c.content)).toEqual(['Premier', 'Deuxième']);
  });

  it.each([
    ['vide', '   '],
    ['absent', undefined],
    ['de plus de 500 caractères', 'a'.repeat(501)],
    ['qui n’est pas du texte', 42],
  ])('refuse un commentaire %s (400)', async (_label, content) => {
    const { guest, post } = await setup();
    const res = await comment(post, guest.auth, content);
    expect(res.statusCode).toBe(400);
    expect(await commentsOf(post)).toHaveLength(0);
  });

  it('accepte 500 caractères (le maximum)', async () => {
    const { guest, post } = await setup();
    expect((await comment(post, guest.auth, 'a'.repeat(500))).statusCode).toBe(201);
  });

  it("invitation pas acceptée ou pas dans l'event → 403", async () => {
    const { event, post } = await setup();
    const invited = await addParticipant(event, 'token-invited', 'guest', 'invited');
    const { auth: visitor } = await createLoggedUser('token-visiteur');
    expect((await comment(post, invited.auth, 'Hey')).statusCode).toBe(403);
    expect((await comment(post, visitor, 'Hey')).statusCode).toBe(403);
    expect(await commentsOf(post)).toHaveLength(0);
  });

  it('un sondage ne se commente pas → 400', async () => {
    const { event, organiser, guest } = await setup();
    const poll = await Publication.create({
      event: event._id,
      author: organiser._id,
      kind: 'poll',
      poll: { question: 'Q ?', options: [{ label: 'A' }, { label: 'B' }] },
    });
    expect((await comment(poll, guest.auth, 'Hey')).statusCode).toBe(400);
  });

  it('non connecté → 401, publication inconnue → 404', async () => {
    const { guest, post } = await setup();
    const sansToken = await request(app)
      .post(`/publications/${post._id}/comments`)
      .send({ content: 'Hey' });
    const inconnue = await request(app)
      .post('/publications/64b000000000000000000000/comments')
      .set(guest.auth)
      .send({ content: 'Hey' });
    expect(sansToken.statusCode).toBe(401);
    expect(inconnue.statusCode).toBe(404);
  });
});

describe('DELETE /publications/:id/comments/:commentId', () => {
  // Un commentaire de l'invité sur le post
  async function setupComment() {
    const base = await setup();
    const res = await comment(base.post, base.guest.auth, 'Mon commentaire');
    return { ...base, commentId: res.body.comment._id };
  }

  it("l'auteur supprime son commentaire", async () => {
    const { guest, post, commentId } = await setupComment();
    const res = await deleteComment(post, commentId, guest.auth);
    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(await commentsOf(post)).toHaveLength(0);
  });

  it("l'organisateur supprime le commentaire d'un autre", async () => {
    const { organiserAuth, post, commentId } = await setupComment();
    expect((await deleteComment(post, commentId, organiserAuth)).statusCode).toBe(200);
    expect(await commentsOf(post)).toHaveLength(0);
  });

  it("un coorganisateur supprime le commentaire d'un autre", async () => {
    const { event, post, commentId } = await setupComment();
    const { auth } = await addParticipant(event, 'token-coorga', 'coorganiser');
    expect((await deleteComment(post, commentId, auth)).statusCode).toBe(200);
    expect(await commentsOf(post)).toHaveLength(0);
  });

  it('un autre invité ne peut pas supprimer le commentaire (403)', async () => {
    const { event, post, commentId } = await setupComment();
    const { auth } = await addParticipant(event, 'token-autre');
    expect((await deleteComment(post, commentId, auth)).statusCode).toBe(403);
    expect(await commentsOf(post)).toHaveLength(1);
  });

  it("un coorganisateur dont l'invitation n'est pas acceptée ne peut pas (403)", async () => {
    const { event, post, commentId } = await setupComment();
    const { auth } = await addParticipant(event, 'token-coorga-attente', 'coorganiser', 'invited');
    expect((await deleteComment(post, commentId, auth)).statusCode).toBe(403);
    expect(await commentsOf(post)).toHaveLength(1);
  });

  it('supprime seulement le commentaire visé', async () => {
    const { organiserAuth, guest, post, commentId } = await setupComment();
    await comment(post, organiserAuth, 'Celui-là reste');
    await deleteComment(post, commentId, guest.auth);
    expect((await commentsOf(post)).map((c) => c.content)).toEqual(['Celui-là reste']);
  });

  it('commentaire inconnu ou id invalide → 404, non connecté → 401', async () => {
    const { guest, post, commentId } = await setupComment();
    expect((await deleteComment(post, '64b000000000000000000000', guest.auth)).statusCode).toBe(
      404,
    );
    expect((await deleteComment(post, 'pas-un-id', guest.auth)).statusCode).toBe(404);
    expect(
      (await request(app).delete(`/publications/${post._id}/comments/${commentId}`)).statusCode,
    ).toBe(401);
  });
});

describe('POST /publications/:id/comments/:commentId/like', () => {
  it("j'aime un commentaire, puis je n'aime plus (bascule) ; les likes du post ne bougent pas", async () => {
    const { organiserAuth, guest, post } = await setup();
    const { body } = await comment(post, organiserAuth, 'Hâte !');
    const me = String(guest.user._id);

    const first = await likeComment(post, body.comment._id, guest.auth);
    expect(first.statusCode).toBe(200);
    expect(first.body).toEqual({ result: true, liked: true, likes: [me] });
    expect((await commentsOf(post))[0].likes.map(String)).toEqual([me]);
    expect(await likesOf(post)).toEqual([]);

    const second = await likeComment(post, body.comment._id, guest.auth);
    expect(second.body).toEqual({ result: true, liked: false, likes: [] });
  });

  it("pas dans l'event → 403, commentaire inconnu → 404", async () => {
    const { organiserAuth, post } = await setup();
    const { body } = await comment(post, organiserAuth, 'Hâte !');
    const { auth: visitor } = await createLoggedUser('token-visiteur');
    expect((await likeComment(post, body.comment._id, visitor)).statusCode).toBe(403);
    expect((await likeComment(post, '64b000000000000000000000', organiserAuth)).statusCode).toBe(
      404,
    );
  });
});
