// Assistant IA : modules/findAddress.js (le lieu dit → une adresse, avec l'IGN)
// Le service de l'IGN (fetch) est remplacé par un faux : réponses mesurées en vrai le 15/12/2026.
const { findAddress } = require('../modules/findAddress');

// Une réponse de l'IGN : [score, type, libellé] pour chaque adresse trouvée
const ign = (...results) => ({
  ok: true,
  json: async () => ({
    features: results.map(([score, type, label]) => ({ properties: { score, type, label } })),
  }),
});

beforeEach(() => {
  global.fetch = jest.fn();
});

describe('findAddress', () => {
  it('cherche le texte sur le service de l’IGN (5 adresses, comme la liste de l’app)', async () => {
    fetch.mockResolvedValue(ign());

    await findAddress('Lyon');

    const url = fetch.mock.calls[0][0];
    expect(url.origin + url.pathname).toBe('https://data.geopf.fr/geocodage/search');
    expect(url.searchParams.get('q')).toBe('Lyon');
    expect(url.searchParams.get('limit')).toBe('5');
  });

  it('une ville du même nom → la ville, même si une rue a le même score', async () => {
    fetch.mockResolvedValue(
      ign([0.953, 'street', 'Saint Malo 56800 Ploërmel'], [0.953, 'municipality', 'Saint-Malo']),
    );

    expect(await findAddress('saint malo')).toBe('Saint-Malo');
  });

  it('« à Lyon » → Lyon', async () => {
    fetch.mockResolvedValue(ign([0.964, 'municipality', 'Lyon'], [0.856, 'street', 'Lyonne']));

    expect(await findAddress('à Lyon')).toBe('Lyon');
  });

  it('une adresse loin devant les autres → cette adresse', async () => {
    fetch.mockResolvedValue(
      ign(
        [0.964, 'housenumber', '10 Rue de la Paix 75002 Paris'],
        [0.652, 'housenumber', '10 Rue de la Paix 95240 Cormeilles-en-Parisis'],
      ),
    );

    expect(await findAddress('10 rue de la paix Paris')).toBe('10 Rue de la Paix 75002 Paris');
  });

  it.each([
    // « Chez moi » existe comme rue, mais pas loin devant les autres
    ['Chez moi', [0.943, 'street', 'Chez Moi 03170 Doyet'], [0.857, 'locality', 'Chez Moinet']],
    // Sans ville : plusieurs villes ont la même adresse
    [
      '12 avenue des champs elysees',
      [0.968, 'housenumber', '12 Avenue des Champs Elysées 02500 Hirson'],
      [0.957, 'housenumber', '12 Avenue des Champs Élysées 43770 Chadrac'],
    ],
    // Un nom de lieu : score faible
    ['Le Perchoir Paris', [0.431, 'street', 'Allée du Perchoir 64200 Biarritz']],
  ])('doute (« %s ») → null : l’utilisateur choisira dans la liste', async (text, ...results) => {
    fetch.mockResolvedValue(ign(...results));

    expect(await findAddress(text)).toBeNull();
  });

  it('rien trouvé, erreur HTTP ou service injoignable → null', async () => {
    fetch
      .mockResolvedValueOnce(ign())
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new TypeError('fetch failed'));

    expect(await findAddress('xyz')).toBeNull();
    expect(await findAddress('xyz')).toBeNull();
    expect(await findAddress('xyz')).toBeNull();
  });
});
