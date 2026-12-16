// Recherche sans tenir compte des accents ni des majuscules : utilisée par la recherche
// d'utilisateurs (routes/users.js) et par la recherche d'events d'Explorer (routes/events.js).

// Variantes de chaque lettre : « e » trouve aussi é, è, ê, ë
const VARIANTS = {
  a: 'aàâäáã',
  c: 'cç',
  e: 'eéèêë',
  i: 'iîïíì',
  o: 'oôöóò',
  u: 'uùûüú',
  y: 'yÿý',
  n: 'nñ',
};

// Texte tapé → morceau de regex qui le trouve avec ou sans accents (« soiree » trouve « Soirée »).
// À utiliser avec l'option i (majuscules ignorées).
function accentPattern(text) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // « Béa » tapé → « Bea »
    .toLowerCase()
    .split('')
    .map(
      (ch) =>
        VARIANTS[ch]
          ? `[${VARIANTS[ch]}${VARIANTS[ch].toUpperCase()}]`
          : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), // « . » ou « ( » ne cassent pas la regex
    )
    .join('');
}

module.exports = accentPattern;
