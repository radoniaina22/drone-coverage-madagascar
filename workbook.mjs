// Builds the sheets of the Excel export from the coverage state (pure, no DOM).
// Each covered CSB is expected to carry `serving` ({ port, distance }) and `covering` (array).
import { APP_COPYRIGHT, APP_NAME } from './about.mjs';
import { routeText } from './report.mjs';

const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
const alphabetical = (a, b) => a.localeCompare(b, 'fr');
const regionOf = csb => csb.region || 'Région non déterminée';
const districtOf = csb => csb.district || 'District non déterminé';

export function sortCsbs(csbs) {
  return [...csbs].sort((a, b) => alphabetical(regionOf(a), regionOf(b)) || alphabetical(districtOf(a), districtOf(b)) || alphabetical(a.name, b.name));
}

/**
 * @param {{ establishments: any[], covered: any[], ports: any[], portStats: Map<string, any>,
 *           overlap: number, routeResults: Map<any, any> | null, routeRunning: boolean, now: Date }} state
 * @returns sheets for createXlsx()
 */
export function buildWorkbookSheets({ establishments, covered, ports, portStats, overlap, exclusions = [], studyName = '', routeResults, routeRunning, now }) {
  const sorted = sortCsbs(covered);

  const columns = [
    { header: 'Région', width: 24 },
    { header: 'District', width: 26 },
    { header: 'Établissement', width: 38 },
    { header: 'Latitude', width: 11, style: 'decimal4' },
    { header: 'Longitude', width: 11, style: 'decimal4' },
    { header: 'Drone port desservant', width: 22 },
    { header: 'Distance au drone port (km)', width: 16, style: 'decimal1' },
    { header: 'Nombre de ports couvrant', width: 12, style: 'integer' }
  ];
  if (routeResults) {
    columns.push(
      { header: 'Distance routière (km)', width: 14, style: 'decimal1' },
      { header: 'Statut du trajet', width: 36 },
      { header: 'Chef-lieu de départ', width: 26 },
      { header: 'Chef-lieu hors limite du district', width: 16 }
    );
  }
  const rows = sorted.map(csb => {
    const row = [regionOf(csb), districtOf(csb), csb.name, round(csb.coordinates[1], 6), round(csb.coordinates[0], 6),
      csb.serving.port.name, round(csb.serving.distance, 2), csb.covering.length];
    if (routeResults) {
      const route = routeResults.get(csb);
      row.push(
        route?.status === 'ok' ? round(route.distance / 1000, 2) : '',
        route?.status === 'ok' ? 'Calculé' : routeText(route),
        route?.origin?.name || '',
        route?.origin ? (route.origin.outsideBoundary ? 'Oui (à vérifier)' : 'Non') : ''
      );
    }
    return row;
  });

  const portRows = ports.map(port => {
    const stats = portStats.get(port.id);
    return [port.slot + 1, port.name, round(port.coordinates[1], 6), round(port.coordinates[0], 6), port.radiusKm, stats.covered, stats.served, stats.exclusive];
  });

  const byDistrict = new Map();
  for (const csb of sorted) {
    const key = `${regionOf(csb)}\u0000${districtOf(csb)}`;
    if (!byDistrict.has(key)) byDistrict.set(key, []);
    byDistrict.get(key).push(csb);
  }
  const districtRows = [...byDistrict.values()].map(list => {
    const distances = list.map(csb => csb.serving.distance);
    const portNames = [...new Set(list.map(csb => csb.serving.port.name))].sort(alphabetical).join(', ');
    return [regionOf(list[0]), districtOf(list[0]), list.length, portNames,
      round(distances.reduce((a, b) => a + b, 0) / distances.length, 2), round(Math.min(...distances), 2), round(Math.max(...distances), 2)];
  });

  const byRegion = new Map();
  for (const csb of sorted) {
    const entry = byRegion.get(regionOf(csb)) || { districts: new Set(), count: 0 };
    entry.districts.add(districtOf(csb));
    entry.count++;
    byRegion.set(regionOf(csb), entry);
  }
  const regionRows = [...byRegion].map(([region, entry]) => [region, entry.districts.size, entry.count, round(entry.count / sorted.length, 4)]);

  const params = [
    ['Étude', studyName || 'Étude sans titre'],
    ['Application', `${APP_NAME} — ${APP_COPYRIGHT}`],
    ['Date de l’export', now.toLocaleString('fr-FR')],
    ['Nombre de drone ports', ports.length],
    ['Rayons de vol (km)', ports.map(port => `${port.name} : ${port.radiusKm}`).join(' · ')],
    ['CSB analysés', establishments.length],
    ['CSB couverts (au moins un port)', sorted.length],
    ['Part des CSB couverts', `${(sorted.length / establishments.length * 100).toFixed(1).replace('.', ',')} %`],
    ['CSB couverts par plusieurs ports', overlap],
    ['Districts exclus de l’étude', exclusions.length ? exclusions.map(entry => entry.district).join(', ') : 'Aucun'],
    ['CSB retirés par les exclusions', exclusions.reduce((sum, entry) => sum + entry.count, 0)],
    ['Districts concernés', new Set(sorted.filter(c => c.district).map(c => `${c.region || ''}\u0000${c.district}`)).size],
    ['Régions concernées', new Set(sorted.filter(c => c.region).map(c => c.region)).size],
    ['Calcul routier', routeResults ? (routeRunning ? 'En cours — résultats partiels' : 'Effectué (chef-lieu de district, distances précalculées, profil voiture OSRM sur OpenStreetMap)') : 'Non effectué'],
    ['Drone port desservant', 'Port le plus proche parmi ceux dont le rayon atteint le CSB.'],
    ['Méthode', 'Distance à vol d’oiseau (formule de Haversine), sans relief, météo, autonomie réelle, réglementation ni zones interdites.'],
    ['Limites administratives', 'Fournies par l’utilisateur ; attributions géographiques indicatives. Les catégories « non déterminée » ne sont pas comptées comme districts ou régions connus.']
  ];

  const exclusionSheet = exclusions.length ? [{ name: 'Districts exclus', columns: [
    { header: 'District', width: 28 }, { header: 'Région', width: 24 },
    { header: 'CSB dans les rayons retirés de l’étude', width: 20, style: 'integer' }
  ], rows: exclusions.map(entry => [entry.district, entry.region || '', entry.count]) }] : [];

  return [
    { name: 'Établissements couverts', columns, rows },
    ...exclusionSheet,
    { name: 'Drone ports', columns: [
      { header: 'N°', width: 6, style: 'integer' }, { header: 'Nom', width: 24 }, { header: 'Latitude', width: 11, style: 'decimal4' },
      { header: 'Longitude', width: 11, style: 'decimal4' }, { header: 'Rayon (km)', width: 10, style: 'integer' },
      { header: 'CSB dans le rayon', width: 12, style: 'integer' }, { header: 'CSB desservis', width: 12, style: 'integer' },
      { header: 'CSB couverts uniquement par ce port', width: 18, style: 'integer' }
    ], rows: portRows },
    { name: 'Synthèse districts', columns: [
      { header: 'Région', width: 24 }, { header: 'District', width: 26 }, { header: 'CSB couverts', width: 12, style: 'integer' },
      { header: 'Drone ports desservants', width: 28 },
      { header: 'Distance moyenne (km)', width: 14, style: 'decimal1' }, { header: 'Distance min. (km)', width: 13, style: 'decimal1' }, { header: 'Distance max. (km)', width: 13, style: 'decimal1' }
    ], rows: districtRows },
    { name: 'Synthèse régions', columns: [
      { header: 'Région', width: 26 }, { header: 'Districts', width: 10, style: 'integer' }, { header: 'CSB couverts', width: 12, style: 'integer' }, { header: 'Part', width: 10, style: 'percent' }
    ], rows: regionRows },
    { name: 'Paramètres', columns: [{ header: 'Paramètre', width: 32 }, { header: 'Valeur', width: 90 }], rows: params }
  ];
}
