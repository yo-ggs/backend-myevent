// Création d'un event et participation (contrat : docs/api.md)
const request = require("supertest");
const { assertTestDatabase, clearDatabase, closeDatabase, createLoggedUser } = require("./setup/db");

assertTestDatabase();
const app = require("../app");
const Event = require("../models/events");
const Participant = require("../models/participants");

const newEvent = {
  title: "Apéro de fin de formation",
  type: "apero",
  date: "2027-01-15T19:00:00.000Z",
  format: "inPerson",
  visibility: "public",
  location: { address: "1 rue de Rivoli", city: "Paris", type: "Point", coordinates: [2.35, 48.85] },
};

// Ce que le front envoie à POST /events : une adresse en texte (la route cherche elle-même les coordonnées)
const newEventBody = {
  title: "Apéro de fin de formation",
  type: "apero",
  date: "2027-01-15T19:00:00.000Z",
  format: "inPerson",
  visibility: "public",
  showGuestList: true,
  address: "1 rue de Rivoli, Paris",
};

// Fausse réponse de l'API de géocodage (data.geopf.fr) : les tests ne dépendent pas d'internet
const geocodageReponse = {
  features: [
    {
      geometry: { type: "Point", coordinates: [2.35, 48.85] },
      properties: { label: "1 Rue de Rivoli 75001 Paris", postcode: "75001", city: "Paris" },
    },
  ],
};

beforeAll(() => Participant.init()); // construit l'index unique { event, user }
beforeEach(clearDatabase);
afterAll(closeDatabase);

describe("POST /events", () => {
  // fetch est remplacé par une fausse version : aucun vrai appel à l'API de géocodage
  beforeEach(() => {
    jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => geocodageReponse });
  });
  afterEach(() => jest.restoreAllMocks());

  it("crée l'event (201) et inscrit son créateur comme organisateur", async () => {
    const { user, auth } = await createLoggedUser();

    const res = await request(app).post("/events").set(auth).send(newEventBody);

    expect(res.statusCode).toBe(201);
    expect(res.body.result).toBe(true);
    expect(res.body.event.organiser).toBe(String(user._id));
    expect(res.body.event.location).toMatchObject({ city: "Paris", type: "Point", coordinates: [2.35, 48.85] });

    const organiser = await Participant.findOne({ event: res.body.event._id, user: user._id });
    expect(organiser).toMatchObject({ role: "organiser", status: "accepted" });
  });

  it("refuse un event sur place sans adresse (400)", async () => {
    const { auth } = await createLoggedUser();
    const { address, ...sansAdresse } = newEventBody;

    const res = await request(app).post("/events").set(auth).send(sansAdresse);

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
    expect(await Event.countDocuments()).toBe(0);
  });

  it("refuse un utilisateur non connecté (401)", async () => {
    const res = await request(app).post("/events").send(newEventBody);
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});

describe("POST /events/:eventId/join", () => {
  it("ajoute l'utilisateur à un event public", async () => {
    const { user: organiser } = await createLoggedUser("organiser");
    const { user, auth } = await createLoggedUser("guest");
    const event = await Event.create({ ...newEvent, organiser: organiser._id });

    const res = await request(app).post(`/events/${event._id}/join`).set(auth);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    const participant = await Participant.findOne({ event: event._id, user: user._id });
    expect(participant).toMatchObject({ role: "guest", status: "accepted" });
  });

  it("refuse de rejoindre deux fois le même event (409)", async () => {
    const { user: organiser } = await createLoggedUser("organiser");
    const { auth } = await createLoggedUser("guest");
    const event = await Event.create({ ...newEvent, organiser: organiser._id });

    await request(app).post(`/events/${event._id}/join`).set(auth);
    const res = await request(app).post(`/events/${event._id}/join`).set(auth);

    expect(res.statusCode).toBe(409);
    expect(res.body.result).toBe(false);
  });
});
