const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/users');

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('myevent_test'));
}, 120_000);

afterAll(async () => {
  try {
    await mongoose.disconnect();
  } finally {
    await mongo?.stop();
  }
});

test('GET /users répond via Express', async () => {
  await request(app).get('/users').expect(200);
});

test('le modèle User utilise la base MongoDB temporaire', async () => {
  const email = 'jest@example.test';
  await User.create({ email });

  const user = await User.findOne({ email });
  expect(user.email).toBe(email);
});
