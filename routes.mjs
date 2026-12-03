import { findBoundary } from './geo.mjs';

const OSRM = 'http://127.0.0.1:5000';
const SNAP_RADIUS_METERS = 1000;
const BATCH_SIZE = 50;

export function parseOrigins(collection) {
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features) || !collection.features.length) {
    throw new Error('Fichier GeoJSON des chefs-lieux invalide.');
  }
  const origins = new Map();
  for (const feature of collection.features) {
    const district = feature?.properties?.district;
    const name = feature?.properties?.chef_lieu;
    const coordinates = feature?.geometry?.coordinates;
    if (feature?.type !== 'Feature' || typeof district !== 'string' || !district.trim() ||
        typeof name !== 'string' || !name.trim() || origins.has(district)) {
      throw new Error('District ou chef-lieu invalide ou dupliqué.');
    }
    if (feature.geometry?.type !== 'Point' || !Array.isArray(coordinates) || coordinates.length !== 2 ||
        !coordinates.every(Number.isFinite) || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90) {
      throw new Error(`Coordonnées invalides pour ${district}.`);
    }
    origins.set(district, { name, coordinates });
  }
  return origins;
}

export function alignDistrictOrigins(origins, districts) {
  const normalize = name => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const aliases = new Map(Object.entries({
    'Ambato Boeni': 'Ambato-Boeny',
    'Ankazoabo': 'Ankazoabo Sud',
    'Antanambao Manampontsy': 'Antanambao Manampotsy',
    'Befotaka': 'Befotaka Atsimo',
    'Beloha': 'Beloha-Androy',
    'Betioky Atsimo': 'Betioky Sud',
    'Manakara Atsimo': 'Manakara',
    'Mananara-Avaratra': 'Mananara-Nord',
    'Port-Berge (Boriziny-Vaovao)': 'Port-Bergé',
    'Taolagnaro': 'Tôlanaro',
    'Toliary-I': 'Toliara I',
    'Toliary-II': 'Toliara II'
  }).map(([district, source]) => [normalize(district), normalize(source)]));
  const byName = new Map();
  for (const [name, origin] of origins) {
    const key = normalize(name);
    if (!key || byName.has(key)) throw new Error(`Nom de chef-lieu ambigu : ${name}.`);
    byName.set(key, origin);
  }
  const aligned = new Map();
  const names = new Set();
  const used = new Set();
  for (const district of districts) {
    const key = normalize(district.name);
    if (!key || names.has(key)) throw new Error(`Nom de district ambigu : ${district.name}.`);
    names.add(key);
    const alias = aliases.get(key);
    if (alias && byName.has(alias) && byName.has(key)) throw new Error(`Chefs-lieux ambigus pour ${district.name}.`);
    const source = alias && byName.has(alias) ? alias : key;
    const origin = byName.get(source);
    if (origin && used.has(source)) throw new Error(`Chef-lieu associé à plusieurs districts : ${district.name}.`);
    if (origin) used.add(source);
    aligned.set(district.name, origin
      ? { ...origin, outsideBoundary: findBoundary([district], origin.coordinates) !== district.name }
      : null);
  }
  return aligned;
}

export const ROUTE_STATUSES = ['missing_origin', 'no_origin_road', 'no_destination_road', 'no_route'];

/**
 * Reads the pre-computed road table (data/app/routes.json, built by scripts/prepare-routes.mjs).
 * Returns lookup(index, district) → { status, origin, distance } with the same shape calculateRoutes
 * reports, where index is the CSB position in data/app/csb.json. One origin object per district.
 */
export function createRouteLookup(table, csbCount) {
  const invalid = () => new Error('Fichier des trajets précalculés invalide. Relancez « node scripts/prepare-routes.mjs ».');
  if (!Array.isArray(table?.routes) || !table.origins || typeof table.origins !== 'object') throw invalid();
  if (table.routes.length !== csbCount) throw new Error('Les trajets précalculés ne correspondent plus aux CSB. Relancez « node scripts/prepare-routes.mjs ».');
  for (const entry of table.routes) {
    if (!(typeof entry === 'number' ? Number.isFinite(entry) && entry >= 0 : ROUTE_STATUSES.includes(entry))) throw invalid();
  }
  const origins = new Map();
  for (const [district, value] of Object.entries(table.origins)) {
    const [name, lon, lat, outside] = Array.isArray(value) ? value : [];
    if (typeof name !== 'string' || !Number.isFinite(lon) || !Number.isFinite(lat)) throw invalid();
    origins.set(district, { name, coordinates: [lon, lat], outsideBoundary: outside === 1 });
  }
  return (index, district) => {
    const entry = table.routes[index];
    const origin = (district && origins.get(district)) || undefined;
    if (typeof entry === 'number') return { status: 'ok', origin, distance: entry };
    return entry === 'missing_origin' ? { status: entry } : { status: entry ?? 'missing_origin', origin };
  };
}

async function request(path, params, signal) {
  const url = new URL(path, OSRM);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', redirect: 'error' });
    const data = await response.json();
    if (data.code === 'NoSegment' || data.code === 'NoTable') return data;
    if (!response.ok || data.code !== 'Ok') throw new Error(`OSRM : ${data.message || data.code || response.status}.`);
    return data;
  } catch (error) {
    if (timedOut && !signal?.aborted) throw new Error('Le moteur routier local ne répond pas dans le délai imparti.');
    if (error instanceof TypeError && !signal?.aborted) throw new Error('Le moteur routier local est inaccessible.');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export async function calculateRoutes(csbs, origins, { signal, onResult = () => {} } = {}) {
  const groups = new Map();
  for (const csb of csbs) {
    const origin = origins.get(csb.district);
    if (!origin) {
      onResult(csb, { status: 'missing_origin' });
      continue;
    }
    const key = csb.district;
    if (!groups.has(key)) groups.set(key, { origin, csbs: [] });
    groups.get(key).csbs.push(csb);
  }
  const checkCancelled = () => { if (signal?.aborted) throw new DOMException('Calcul annulé.', 'AbortError'); };
  for (const { origin, csbs: group } of groups.values()) {
    checkCancelled();
    const nearest = await request(`/nearest/v1/driving/${origin.coordinates.join(',')}`, { number: '1', radiuses: String(SNAP_RADIUS_METERS) }, signal);
    if (nearest.code === 'NoSegment') {
      for (const csb of group) onResult(csb, { status: 'no_origin_road', origin });
      continue;
    }
    if (!Array.isArray(nearest.waypoints) || !nearest.waypoints.length) throw new Error('Réponse OSRM invalide pour le point de départ.');

    async function routeBatch(batch) {
      checkCancelled();
      const points = [origin.coordinates, ...batch.map(csb => csb.coordinates)];
      const result = await request(`/table/v1/driving/${points.map(point => point.join(',')).join(';')}`, {
        sources: '0',
        destinations: batch.map((_, i) => i + 1).join(';'),
        annotations: 'distance',
        radiuses: points.map(() => SNAP_RADIUS_METERS).join(';')
      }, signal);
      if (result.code === 'NoSegment') {
        if (batch.length === 1) {
          onResult(batch[0], { status: 'no_destination_road', origin });
        } else {
          const middle = Math.floor(batch.length / 2);
          await routeBatch(batch.slice(0, middle));
          await routeBatch(batch.slice(middle));
        }
        return;
      }
      if (result.code === 'NoTable') {
        for (const csb of batch) onResult(csb, { status: 'no_route', origin });
        return;
      }
      const distances = result.distances?.[0];
      if (!Array.isArray(distances) || distances.length !== batch.length) {
        throw new Error('Matrice OSRM invalide.');
      }
      for (let i = 0; i < batch.length; i++) {
        const distance = distances[i];
        if (distance === null) onResult(batch[i], { status: 'no_route', origin });
        else if (Number.isFinite(distance) && distance >= 0) {
          onResult(batch[i], { status: 'ok', origin, distance });
        } else throw new Error('Distance OSRM invalide.');
      }
    }
    for (let i = 0; i < group.length; i += BATCH_SIZE) await routeBatch(group.slice(i, i + BATCH_SIZE));
  }
}
