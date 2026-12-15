// Transforme une adresse en coordonnées avec l'API publique data.geopf.fr (même service que POST /events).
// Renvoie { location } au format GeoJSON attendu par le modèle events, ou { error: { status, message } }.
async function geocodeAddress(address) {
  const url = new URL('https://data.geopf.fr/geocodage/search');
  url.searchParams.set('q', address.trim());
  url.searchParams.set('limit', '1');

  let data;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Géocodage HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    console.error('Erreur géocodage', error.message);
    return {
      error: { status: 502, message: 'Le service de recherche d’adresse est indisponible.' },
    };
  }

  const match = data.features?.[0];
  const coordinates = match?.geometry?.coordinates;
  if (
    match?.geometry?.type !== 'Point' ||
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !coordinates.every(Number.isFinite)
  ) {
    return {
      error: { status: 400, message: 'Adresse introuvable. Vérifie la rue et le code postal.' },
    };
  }

  // Un lieu choisi dans la liste de l'app (OpenStreetMap) arrive sous la forme « nom, adresse »
  // (« Le Comptoir général, 80 Quai de Jemmapes 75010 Paris ») : on garde le nom du lieu.
  // Une adresse simple (pas de virgule) prend le libellé propre de l'IGN.
  const isPlace = address.includes(',');
  return {
    location: {
      address: isPlace ? address.trim() : (match.properties?.label ?? address.trim()),
      postalCode: match.properties?.postcode,
      city: match.properties?.city,
      type: 'Point',
      coordinates, // [longitude, latitude]
    },
  };
}

module.exports = geocodeAddress;
