// Inscription et connexion (contrat : docs/api.md)
const request = require("supertest");
const { assertTestDatabase, clearDatabase, closeDatabase } = require("./setup/db");

assertTestDatabase();
const app = require("../app");
const User = require("../models/users");

const newUser = { firstname: "Alice", lastname: "Martin", email: "alice@test.fr", password: "motdepasse" };

beforeAll(() => User.init()); // construit l'index unique sur email
beforeEach(clearDatabase);
afterAll(closeDatabase);

describe("POST /users/signup", () => {
  it("crée le compte et renvoie un token", async () => {
    const res = await request(app).post("/users/signup").send(newUser);

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.token).toEqual(expect.any(String));

    const user = await User.findOne({ email: newUser.email });
    expect(user.password).not.toBe(newUser.password); // le mot de passe est hashé
  });

  it("refuse un champ manquant (400)", async () => {
    const res = await request(app).post("/users/signup").send({ email: "alice@test.fr" });
    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });

  it("refuse un email déjà utilisé (409)", async () => {
    await request(app).post("/users/signup").send(newUser);
    const res = await request(app).post("/users/signup").send(newUser);
    expect(res.statusCode).toBe(409);
    expect(res.body.result).toBe(false);
  });
});

describe("POST /users/signin", () => {
  beforeEach(() => request(app).post("/users/signup").send(newUser));

  it("connecte l'utilisateur et renvoie un token", async () => {
    const res = await request(app).post("/users/signin").send({ email: newUser.email, password: newUser.password });
    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.token).toEqual(expect.any(String));
  });

  it("refuse un mauvais mot de passe (401)", async () => {
    const res = await request(app).post("/users/signin").send({ email: newUser.email, password: "mauvais" });
    expect(res.statusCode).toBe(401);
    expect(res.body.result).toBe(false);
  });
});
