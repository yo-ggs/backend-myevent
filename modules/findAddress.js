// Assistant IA : transforme le lieu dit par l'utilisateur (« Lyon », « 10 rue de la paix Paris »)
// en adresse, avec le service de l'IGN (le même que la liste d'adresses de l'app).
// Renvoie le libellé de l'adresse quand il n'y a pas de doute, sinon null : l'app montre alors
// toutes les adresses trouvées et l'utilisateur choisit.

// « Saint-Malo », « saint malo » et « Saint Malo » s'écrivent pareil une fois simplifiés
const simplify = (text) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^(a|au|aux|en) /, ''); // « à Lyon » → « lyon »

// Choisir seul seulement si le 1er résultat est sûr et loin devant le 2e (mesuré sur l'IGN :
// « 10 rue de la paix Paris » 0,96 contre 0,65 ; « chez moi » 0,94 contre 0,86 → liste)
const MIN_SCORE = 0.9;
const MIN_GAP = 0.2;

async function findAddress(text) {
  const url = new URL('https://data.geopf.fr/geocodage/search');
  url.searchParams.set('q', text);
  url.searchParams.set('limit', '5');
  url.searchParams.set('autocomplete', '1');

  let data;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    data = await response.json();
  } catch {
    return null; // service en panne : l'utilisateur choisira dans la liste
  }
  const results = (data.features ?? []).map((feature) => feature.properties);

  // 1. Une ville qui porte exactement ce nom (« Saint-Malo », pas la rue « Saint Malo » de Ploërmel)
  const city = results.find(
    (result) => result.type === 'municipality' && simplify(result.label) === simplify(text),
  );
  if (city) return city.label;

  // 2. Un résultat bien devant les autres
  const [first, second] = results;
  if (first && first.score >= MIN_SCORE && first.score - (second?.score ?? 0) >= MIN_GAP) {
    return first.label;
  }
  return null;
}

module.exports = { findAddress };
