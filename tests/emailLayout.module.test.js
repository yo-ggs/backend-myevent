// Mise en forme des e-mails envoyés par MyEvent (modules/emailLayout.js)
// emailLayout(titre, message, texteDuBouton, lien) → le HTML complet de l'e-mail
const emailLayout = require('../modules/emailLayout');

const LINK = 'https://backend-myevent.onrender.com/users/verify/abc123';
const html = emailLayout(
  'Confirme ton adresse e-mail',
  'Bienvenue sur MyEvent ! Valide ton adresse pour activer ton compte.',
  'Valider mon compte',
  LINK,
);

test('est un document HTML complet, en français, lisible sur téléphone', () => {
  expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  expect(html).toContain('<html lang="fr">');
  expect(html).toContain('<meta charset="utf-8"');
  expect(html).toContain('name="viewport"');
});

test('affiche « myEvent », le titre et le message, dans cet ordre', () => {
  expect(html).toContain('myEvent');
  expect(html).toContain('Confirme ton adresse e-mail');
  expect(html).toContain('Bienvenue sur MyEvent ! Valide ton adresse pour activer ton compte.');
  expect(html.indexOf('myEvent')).toBeLessThan(html.indexOf('Confirme ton adresse e-mail'));
  expect(html.indexOf('Confirme ton adresse e-mail')).toBeLessThan(html.indexOf('Bienvenue'));
});

test('le lien est un bouton rose avec son texte', () => {
  // le bouton est un vrai lien <a> (les boutons <button> ne marchent pas dans un e-mail)
  expect(html).toMatch(new RegExp(`<a href="${LINK}"[^>]*>\\s*Valider mon compte\\s*</a>`));
  expect(html).toContain('#FF3D8B'); // rose de l'app
});

test('le lien est aussi écrit en entier, si le bouton ne s’affiche pas', () => {
  // au moins 2 fois : dans le bouton et en texte
  expect(html.split(LINK).length - 1).toBeGreaterThanOrEqual(2);
});

test('pas de SVG ni de <style> : Gmail les supprime, les styles sont écrits sur chaque balise', () => {
  expect(html).not.toContain('<svg');
  expect(html).not.toContain('<style');
  expect(html).toContain('style="');
});
