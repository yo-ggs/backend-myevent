// Petite page web affichée après un clic sur un lien reçu par e-mail (modules/htmlPage.js)
const htmlPage = require('../modules/htmlPage');

test('affiche le logo myEvent (cornet + confettis) au-dessus du titre et du message', () => {
  const page = htmlPage('Compte activé', 'Ton compte est activé.');

  // Le logo est un dessin SVG, lisible par les lecteurs d'écran
  expect(page).toContain('<svg class="logo"');
  expect(page).toContain('aria-label="myEvent"');
  // Le cornet rose et le carré prune de l'app
  expect(page).toContain('fill="#FF3D8B"');
  expect(page).toContain('url(#prune)');

  // Le logo vient avant le titre, puis le message
  expect(page.indexOf('<svg class="logo"')).toBeLessThan(page.indexOf('<h1>Compte activé</h1>'));
  expect(page).toContain('<p>Ton compte est activé.</p>');
  expect(page).toContain('<title>Compte activé · MyEvent</title>');
});
