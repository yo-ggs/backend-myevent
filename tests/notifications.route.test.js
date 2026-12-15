const request = require('supertest');
const { assertTestDatabase, clearDatabase, closeDatabase, createLoggedUser } = require('./setup/db');

assertTestDatabase();
const app = require('../app');
const Event = require('../models/events');
const Participant = require('../models/participants');
const Notification = require('../models/notifications');

beforeEach(clearDatabase);
afterEach(() => jest.restoreAllMocks());
afterAll(closeDatabase);

test('regroupe les participations et ne marque en attente que la dernière transmission', async () => {
  const { user, auth } = await createLoggedUser();
  const { user: organiser } = await createLoggedUser('orga');
  const createEvent = (title) => Event.create({
    title, type: 'apero', format: 'virtual', onlineUrl: 'https://visio.test',
    date: new Date(Date.now() + 86400000), visibility: 'private', organiser: organiser._id,
  });
  const first = await createEvent('Premier');
  const second = await createEvent('Second');
  await Participant.create({
    event: first._id, user: user._id, role: 'coorganiser', status: 'accepted',
    organiserRequest: 'transfer',
  });
  const guest = await Participant.create({
    event: second._id, user: user._id, status: 'invited',
    coorganiserRequest: true, statusBeforeRequest: 'invited',
  });
  const notify = (event, type, time) => ({
    event: event._id, recipient: user._id, type, createdAt: new Date(time),
  });
  await Notification.insertMany([
    notify(first, 'organiserRequest', 1000),
    notify(second, 'coorganiserRequest', 2000),
    notify(first, 'organiserRequest', 3000),
    notify(second, 'invitation', 4000),
  ]);

  const find = jest.spyOn(Participant, 'find');
  const res = await request(app).get('/notifications').set(auth).expect(200);
  expect(find).toHaveBeenCalledTimes(1);
  const items = res.body.notifications;
  expect(items).toHaveLength(4);
  expect(items[0]).toMatchObject({ participationStatus: 'invited' });
  expect(items[1]).toMatchObject({ requestPending: true, requestKind: 'transfer' });
  expect(items[2]).toMatchObject({
    requestPending: true, participantRole: 'guest', statusBeforeRequest: 'invited',
    invitedAt: guest.createdAt.toISOString(),
  });
  expect(items[3]).toMatchObject({ requestPending: false, requestKind: null });
});

test('aucune recherche de participation pour une notification sans événement', async () => {
  const { user, auth } = await createLoggedUser();
  await Notification.create({ recipient: user._id, type: 'invitation' });
  const find = jest.spyOn(Participant, 'find');
  const res = await request(app).get('/notifications').set(auth).expect(200);
  expect(find).not.toHaveBeenCalled();
  expect(res.body.notifications[0]).not.toHaveProperty('participationStatus');
});
