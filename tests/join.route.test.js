// Lien d'invitation partagé depuis l'app : GET /join/:token?app=<lien vers l'app> (contrat : docs/api.md)
// Les messageries ne rendent cliquables que les liens https : la page renvoie vers l'app avec un bouton.
const request = require('supertest');
const { assertTestDatabase, closeDatabase } = require('./setup/db');

assertTestDatabase();
const app = require('../app');

afterAll(closeDatabase);

const open = (path) => request(app).get(path);

describe('GET /join/:token', () => {
  it('Expo Go : le bouton ouvre le lien exp:// reçu dans ?app', async () => {
    const appLink = 'exp://192.168.100.69:8081/--/event/tok123';
    const res = await open(`/join/tok123?app=${encodeURIComponent(appLink)}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain(`href="${appLink}"`);
    expect(res.text).toContain('Ouvrir dans myEvent');
  });

  it('app installée : le lien myevent:// reçu dans ?app est gardé', async () => {
    const res = await open(`/join/tok123?app=${encodeURIComponent('myevent://event/tok123')}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('href="myevent://event/tok123"');
  });

  it('sans ?app : le bouton ouvre myevent://event/<token>', async () => {
    const res = await open('/join/k7P60hQXW-E1FJiH1igvytnzTbgU1vT_');

    expect(res.status).toBe(200);
    expect(res.text).toContain('href="myevent://event/k7P60hQXW-E1FJiH1igvytnzTbgU1vT_"');
  });

  it("?app vers un autre site : ignoré, on n'envoie pas l'invité ailleurs que dans l'app", async () => {
    const res = await open(`/join/tok123?app=${encodeURIComponent('https://site-pirate.com')}`);

    expect(res.status).toBe(200);
    expect(res.text).not.toContain('site-pirate');
    expect(res.text).toContain('href="myevent://event/tok123"');
  });

  it('?app avec un guillemet : ignoré (il ne doit pas casser la page)', async () => {
    const piege = 'exp://x/--/event/tok123" onclick="alert(1)';
    const res = await open(`/join/tok123?app=${encodeURIComponent(piege)}`);

    expect(res.status).toBe(200);
    expect(res.text).not.toContain('alert(1)');
    expect(res.text).toContain('href="myevent://event/tok123"');
  });

  it('token avec des caractères interdits → 400, page « Lien invalide »', async () => {
    const res = await open(`/join/${encodeURIComponent('<script>')}`);

    expect(res.status).toBe(400);
    expect(res.text).toContain('Lien invalide');
    expect(res.text).not.toContain('<script>');
  });
});
