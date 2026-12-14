// Explorer : GET /events/explore
// Filtres type et city répétables (6 valeurs au plus chacun) : un event correspond s'il a
// l'un des types choisis ET l'une des villes choisies.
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

beforeAll(() => Event.init());
beforeEach(clearDatabase);
afterAll(closeDatabase);

const inAWeek = () => new Date(Date.now() + 7 * 24 * 3600 * 1000);

// Events publics à venir : Concert à Lyon, Apéro à Paris, Mariage à Lyon, Baptême (autre) à Nantes
async function setup() {
  const { user } = await createLoggedUser('token-orga');
  const event = (title, type, city) =>
    Event.create({
      title,
      type,
      date: inAWeek(),
      format: 'inPerson',
      visibility: 'public',
      location: { city, type: 'Point', coordinates: [4.83, 45.76] },
      organiser: user._id,
    });
  await event('Concert jazz', 'concert', 'Lyon');
  await event('Apéro quais', 'apero', 'Paris');
  await event('Mariage Léa', 'mariage', 'Lyon');
  await event('Baptême Tom', 'Baptême', 'Nantes');
}

// GET /events/explore avec les paramètres donnés (tableau de [nom, valeur], noms répétables)
async function explore(params) {
  const res = await request(app).get('/events/explore?' + new URLSearchParams(params).toString());
  return { res, titles: (res.body.events ?? []).map((event) => event.title).sort() };
}

describe('GET /events/explore : plusieurs types et plusieurs villes', () => {
  it('un seul type et une seule ville : comme avant', async () => {
    await setup();
    const { res, titles } = await explore([
      ['type', 'concert'],
      ['city', 'Lyon'],
    ]);
    expect(res.statusCode).toBe(200);
    expect(titles).toEqual(['Concert jazz']);
  });

  it('plusieurs types : l’un ou l’autre', async () => {
    await setup();
    const { titles } = await explore([
      ['type', 'concert'],
      ['type', 'apero'],
    ]);
    expect(titles).toEqual(['Apéro quais', 'Concert jazz']);
  });

  it('« autre » avec un type connu : les types hors liste en plus', async () => {
    await setup();
    const { titles } = await explore([
      ['type', 'autre'],
      ['type', 'apero'],
    ]);
    expect(titles).toEqual(['Apéro quais', 'Baptême Tom']);
  });

  it('plusieurs villes : l’une ou l’autre (sans tenir compte des majuscules)', async () => {
    await setup();
    const { titles } = await explore([
      ['city', 'paris'],
      ['city', 'Nantes'],
    ]);
    expect(titles).toEqual(['Apéro quais', 'Baptême Tom']);
  });

  it('types ET villes : les deux filtres se combinent', async () => {
    await setup();
    const { titles } = await explore([
      ['type', 'concert'],
      ['type', 'mariage'],
      ['type', 'apero'],
      ['city', 'Lyon'],
    ]);
    expect(titles).toEqual(['Concert jazz', 'Mariage Léa']);
  });

  it('plus de 6 types ou 6 villes → 400', async () => {
    const sevenTypes = Array.from({ length: 7 }, () => ['type', 'concert']);
    const sevenCities = Array.from({ length: 7 }, (_, i) => ['city', 'Ville ' + i]);
    expect((await explore(sevenTypes)).res.statusCode).toBe(400);
    expect((await explore(sevenCities)).res.statusCode).toBe(400);
  });
});
