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

describe('GET /events/explore : recherche par titre (q)', () => {
  it('sans tenir compte des accents ni des majuscules, dans les deux sens', async () => {
    await setup();
    expect((await explore([['q', 'apero']])).titles).toEqual(['Apéro quais']);
    expect((await explore([['q', 'APÉRO']])).titles).toEqual(['Apéro quais']);
    expect((await explore([['q', 'mariage lea']])).titles).toEqual(['Mariage Léa']);
    expect((await explore([['q', 'concért']])).titles).toEqual(['Concert jazz']);
    // type personnalisé (hors liste) : trouvé aussi sans accent
    expect((await explore([['q', 'bapteme']])).titles).toEqual(['Baptême Tom']);
  });

  it('ne plante pas sur les caractères spéciaux', async () => {
    await setup();
    const { res, titles } = await explore([['q', 'c++ (jazz']]);
    expect(res.statusCode).toBe(200);
    expect(titles).toEqual([]);
  });
});

describe('GET /events/explore : plusieurs plages de dates', () => {
  const day = (n) => new Date(Date.now() + n * 24 * 3600 * 1000);

  // Events publics dans 2, 10 et 20 jours
  async function setupDates() {
    const { user } = await createLoggedUser('token-orga');
    for (const [title, n] of [
      ['Dans 2 jours', 2],
      ['Dans 10 jours', 10],
      ['Dans 20 jours', 20],
    ]) {
      await Event.create({
        title,
        type: 'apero',
        date: day(n),
        format: 'virtual',
        visibility: 'public',
        organiser: user._id,
      });
    }
  }
  const range = (from, to) => [
    ['dateFrom', day(from).toISOString()],
    ['dateTo', day(to).toISOString()],
  ];

  it('une plage : comme avant', async () => {
    await setupDates();
    const { titles } = await explore(range(1, 3));
    expect(titles).toEqual(['Dans 2 jours']);
  });

  it('deux plages : les events de l’une ou de l’autre', async () => {
    await setupDates();
    const { titles } = await explore([...range(1, 3), ...range(19, 21)]);
    expect(titles).toEqual(['Dans 2 jours', 'Dans 20 jours']);
  });

  it('plage incomplète ou à l’envers → 400', async () => {
    await setupDates();
    const missingEnd = [...range(1, 3), ['dateFrom', day(19).toISOString()]];
    expect((await explore(missingEnd)).res.statusCode).toBe(400);
    expect((await explore(range(5, 4))).res.statusCode).toBe(400);
  });

  it('plus de 6 plages → 400', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => range(i, i + 1)).flat();
    expect((await explore(seven)).res.statusCode).toBe(400);
  });
});
