// Publication d'un post dans un event (contrat : docs/api.md)
const request = require("supertest");
const { assertTestDatabase, clearDatabase, closeDatabase, createLoggedUser } = require("./setup/db");

assertTestDatabase();
const app = require("../app");
const Event = require("../models/events");
const Participant = require("../models/participants");

beforeEach(clearDatabase);
afterAll(closeDatabase);

// Crée un event dont l'utilisateur connecté est participant
async function setup() {
  const { user, auth } = await createLoggedUser();
  const event = await Event.create({ title: "Anniv", type: "anniv", format: "virtual", organiser: user._id });
  await Participant.create({ event: event._id, user: user._id, role: "organiser", status: "accepted" });
  return { user, auth, event };
}

describe("POST /publications", () => {
  it("publie un post dans l'event", async () => {
    const { user, auth, event } = await setup();

    const res = await request(app)
      .post("/publications")
      .set(auth)
      .send({ event: event._id, kind: "post", post: { content: "Hâte d'y être !" } });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.publication).toMatchObject({
      event: String(event._id),
      author: String(user._id),
      kind: "post",
      post: { content: "Hâte d'y être !" },
    });
  });

  it("refuse un type de publication inconnu (400)", async () => {
    const { auth, event } = await setup();

    const res = await request(app).post("/publications").set(auth).send({ event: event._id, kind: "video" });

    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });
});
