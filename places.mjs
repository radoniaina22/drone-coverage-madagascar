export async function searchPlaces(query, signal) {
  const url = new URL('https://photon.komoot.io/api/');
  url.search = new URLSearchParams({ q: query, countrycode: 'MG', limit: '6', lang: 'fr' });
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Le service de recherche est indisponible (${response.status}).`);
  const data = await response.json();
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Réponse de recherche invalide.');
  return data.features.map(feature => {
    const coordinates = feature.geometry?.coordinates;
    const properties = feature.properties;
    if (feature.geometry?.type !== 'Point' || !Array.isArray(coordinates) ||
        typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number' ||
        !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1]) ||
        Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90 || !properties) {
      throw new Error('Un résultat de recherche contient des coordonnées invalides.');
    }
    const label = [...new Set([properties.name, properties.street, properties.city, properties.county, properties.state, properties.country]
      .filter(value => typeof value === 'string' && value.trim()))].join(', ');
    if (!label) throw new Error('Un résultat de recherche ne contient pas de nom.');
    return { label, coordinates: [coordinates[0], coordinates[1]] };
  });
}
