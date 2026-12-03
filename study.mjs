// Study file format (.json): save and reopen a coverage study. Pure functions, no DOM.
import { isValidRadius, MAX_PORTS } from './coverage.mjs';

export const STUDY_FORMAT = 'drone-coverage-study';
export const STUDY_VERSION = 1;
export const MAX_STUDY_BYTES = 1024 * 1024;
export const DEFAULT_STUDY_NAME = 'Étude sans titre';
const BASEMAPS = ['map-dark', 'map-standard', 'map-satellite'];
const MAX_NAME_LENGTH = 80;
const MAX_PORT_NAME_LENGTH = 40;

/** Short, stable identifier of the CSB dataset (from the source hashes in data/app/csb.json). */
export function dataFingerprint(sources) {
  return Object.keys(sources ?? {}).sort().map(path => `${path}:${String(sources[path]).slice(0, 12)}`).join('|');
}

/** File-name friendly version of a study name: "Étude Nord-Est #2" → "etude-nord-est-2". */
export function slugify(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'etude';
}

/** Local calendar date (YYYY-MM-DD): toISOString() is UTC and would show yesterday's date before 3 a.m. in Madagascar. */
export function localDate(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function studyFileName(name, date = new Date()) {
  return `etude_${slugify(name)}_${localDate(date)}.json`;
}

const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * @param {{ name: string, ports: any[], excludedDistricts: Iterable<string>, basemap: string, nextRadiusKm: number,
 *           showLabels: boolean, view: { center: [number, number], zoom: number } | null,
 *           fingerprint: string, summary: object, savedAt?: Date }} state
 */
export function serializeStudy({ name, ports, excludedDistricts, basemap, nextRadiusKm, showLabels, view, fingerprint, summary, savedAt = new Date() }) {
  return {
    format: STUDY_FORMAT,
    version: STUDY_VERSION,
    name: (name || '').trim() || DEFAULT_STUDY_NAME,
    savedAt: savedAt.toISOString(),
    data: fingerprint,
    settings: { basemap, nextRadiusKm, showLabels },
    view: view ? { center: [round(view.center[0], 6), round(view.center[1], 6)], zoom: round(view.zoom, 2) } : null,
    ports: [...ports].sort((a, b) => a.slot - b.slot).map(port => ({
      number: port.slot + 1,
      name: port.name,
      latitude: round(port.coordinates[1], 6),
      longitude: round(port.coordinates[0], 6),
      radiusKm: port.radiusKm
    })),
    excludedDistricts: [...excludedDistricts].sort((a, b) => a.localeCompare(b, 'fr')),
    summary
  };
}

function fail(message) {
  throw new Error(message);
}

const isLatitude = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 90;
const isLongitude = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 180;

/**
 * Validates a study file and returns a normalised study.
 * Port numbers are kept when valid and unique, otherwise reassigned to the first free slot.
 * @param {string} text file contents
 */
export function parseStudy(text) {
  if (typeof text !== 'string' || !text.trim()) fail('Le fichier est vide.');
  if (new TextEncoder().encode(text).length > MAX_STUDY_BYTES) fail('Le fichier est trop volumineux pour être une étude (1 Mo maximum).');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('Le fichier n’est pas un JSON valide.');
  }
  if (!raw || typeof raw !== 'object' || raw.format !== STUDY_FORMAT) fail('Ce fichier n’est pas une étude Drone Coverage.');
  if (!Number.isInteger(raw.version) || raw.version < 1) fail('Version d’étude invalide.');
  if (raw.version > STUDY_VERSION) fail('Cette étude a été enregistrée par une version plus récente de l’application.');

  if (!Array.isArray(raw.ports)) fail('La liste des drone ports est manquante.');
  if (raw.ports.length > MAX_PORTS) fail(`L’étude contient plus de ${MAX_PORTS} drone ports.`);
  const used = new Set();
  const pending = [];
  const ports = raw.ports.map((port, index) => {
    const label = `Drone port n° ${index + 1}`;
    if (!port || typeof port !== 'object') fail(`${label} : entrée invalide.`);
    if (!isLatitude(port.latitude) || !isLongitude(port.longitude)) fail(`${label} : coordonnées invalides.`);
    if (!isValidRadius(port.radiusKm)) fail(`${label} : rayon invalide (1 à 300 km).`);
    const result = {
      slot: null,
      name: typeof port.name === 'string' ? port.name.trim().slice(0, MAX_PORT_NAME_LENGTH) : '',
      coordinates: [port.longitude, port.latitude],
      radiusKm: port.radiusKm
    };
    const slot = Number.isInteger(port.number) ? port.number - 1 : -1;
    if (slot >= 0 && slot < MAX_PORTS && !used.has(slot)) {
      result.slot = slot;
      used.add(slot);
    } else {
      pending.push(result);
    }
    return result;
  });
  for (const port of pending) {
    port.slot = [...Array(MAX_PORTS).keys()].find(slot => !used.has(slot));
    used.add(port.slot);
  }
  for (const port of ports) port.name ||= `Drone port ${port.slot + 1}`;

  const excluded = raw.excludedDistricts ?? [];
  if (!Array.isArray(excluded) || excluded.some(name => typeof name !== 'string' || !name.trim())) fail('Liste des districts exclus invalide.');

  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const view = raw.view;
  const validView = view && Array.isArray(view.center) && isLatitude(view.center[0]) && isLongitude(view.center[1]) &&
    typeof view.zoom === 'number' && Number.isFinite(view.zoom) && view.zoom >= 0 && view.zoom <= 20;
  const savedAt = new Date(raw.savedAt);

  return {
    name: (typeof raw.name === 'string' ? raw.name.trim().slice(0, MAX_NAME_LENGTH) : '') || DEFAULT_STUDY_NAME,
    savedAt: Number.isNaN(savedAt.getTime()) ? null : savedAt,
    data: typeof raw.data === 'string' ? raw.data : null,
    basemap: BASEMAPS.includes(settings.basemap) ? settings.basemap : 'map-dark',
    nextRadiusKm: isValidRadius(settings.nextRadiusKm) ? settings.nextRadiusKm : null,
    showLabels: settings.showLabels !== false,
    view: validView ? { center: [view.center[0], view.center[1]], zoom: view.zoom } : null,
    ports: ports.sort((a, b) => a.slot - b.slot),
    excludedDistricts: [...new Set(excluded.map(name => name.trim()))],
    summary: raw.summary && typeof raw.summary === 'object' ? raw.summary : null
  };
}
