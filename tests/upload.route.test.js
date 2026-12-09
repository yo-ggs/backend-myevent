const request = require('supertest');
const { assertTestDatabase, closeDatabase } = require('./setup/db');

// Cloudinary est remplacé par une fausse version : aucun vrai fichier n'est envoyé pendant les tests
jest.mock('../config/cloudinary', () => ({
  uploader: {
    upload: jest.fn().mockResolvedValue({
      secure_url: 'https://res.cloudinary.com/demo/photo.jpg',
      public_id: 'myevent/tests/photo',
      resource_type: 'image',
      width: 800,
      height: 600,
    }),
  },
}));

assertTestDatabase();
const app = require('../app');

afterAll(closeDatabase);

describe('POST /api/upload', () => {
  it("envoie une image et renvoie l'objet media", async () => {
    const res = await request(app)
      .post('/api/upload')
      .field('folder', 'tests')
      .attach('file', Buffer.from('fake-image'), {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.statusCode).toBe(200);
    expect(res.body.result).toBe(true);
    expect(res.body.media).toMatchObject({
      url: expect.any(String),
      publicId: 'myevent/tests/photo',
    });
  });

  it("renvoie 400 si aucun fichier n'est envoyé", async () => {
    const res = await request(app).post('/api/upload');
    expect(res.statusCode).toBe(400);
    expect(res.body.result).toBe(false);
  });
});
