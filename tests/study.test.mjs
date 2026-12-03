import test from 'node:test';
import assert from 'node:assert/strict';
import { dataFingerprint, parseStudy, serializeStudy, slugify, STUDY_FORMAT, studyFileName } from '../study.mjs';

const ports = [
  { slot: 2, name: 'Base Sud', coordinates: [46.1234567, -21.4567891], radiusKm: 80 },
  { slot: 0, name: 'Base Nord', coordinates: [49.3, -13.7], radiusKm: 120 }
];

function sample(overrides = {}) {
  return serializeStudy({
    name: '  Étude Nord / Sud  ',
    ports,
    excludedDistricts: new Set(['Mandritsara', 'Ambatondrazaka']),
    basemap: 'map-standard',
    nextRadiusKm: 50,
    showLabels: false,
    view: { center: [-18.91234567, 47.5], zoom: 6.5 },
    fingerprint: 'abc',
    summary: { coveredCsb: 120 },
    savedAt: new Date('2026-12-03T10:00:00Z'),
    ...overrides
  });
}

test('a saved study reopens identically', () => {
  const study = parseStudy(JSON.stringify(sample()));
  assert.equal(study.name, 'Étude Nord / Sud');
  assert.equal(study.basemap, 'map-standard');
  assert.equal(study.showLabels, false);
  assert.equal(study.nextRadiusKm, 50);
  assert.deepEqual(study.view, { center: [-18.912346, 47.5], zoom: 6.5 });
  assert.deepEqual(study.ports.map(p => [p.slot, p.name, p.radiusKm]), [[0, 'Base Nord', 120], [2, 'Base Sud', 80]]);
  assert.deepEqual(study.ports[1].coordinates, [46.123457, -21.456789]);
  assert.deepEqual(study.excludedDistricts, ['Ambatondrazaka', 'Mandritsara']);
  assert.equal(study.savedAt.toISOString(), '2026-12-03T10:00:00.000Z');
  assert.equal(study.data, 'abc');
});

test('invalid files are rejected with a French message', () => {
  assert.throws(() => parseStudy(''), /vide/);
  assert.throws(() => parseStudy('{oops'), /JSON valide/);
  assert.throws(() => parseStudy('{"format":"autre"}'), /pas une étude/);
  assert.throws(() => parseStudy(JSON.stringify({ ...sample(), version: 99 })), /plus récente/);
  const badPort = sample();
  badPort.ports[0].latitude = 120;
  assert.throws(() => parseStudy(JSON.stringify(badPort)), /coordonnées invalides/);
  const badRadius = sample();
  badRadius.ports[0].radiusKm = 500;
  assert.throws(() => parseStudy(JSON.stringify(badRadius)), /rayon invalide/);
  const tooMany = sample();
  tooMany.ports = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, latitude: -19, longitude: 47, radiusKm: 10 }));
  assert.throws(() => parseStudy(JSON.stringify(tooMany)), /plus de 8/);
  assert.throws(() => parseStudy('x'.repeat(1024 * 1024 + 1)), /volumineux/);
});

test('duplicate or missing port numbers are reassigned, missing names get a default', () => {
  const study = sample();
  study.ports = [
    { number: 1, latitude: -19, longitude: 47, radiusKm: 10 },
    { number: 1, name: 'Doublon', latitude: -18, longitude: 47, radiusKm: 10 },
    { latitude: -17, longitude: 47, radiusKm: 10 }
  ];
  const parsed = parseStudy(JSON.stringify(study));
  assert.deepEqual(parsed.ports.map(p => [p.slot, p.name]), [[0, 'Drone port 1'], [1, 'Doublon'], [2, 'Drone port 3']]);
});

test('optional settings fall back to defaults', () => {
  const parsed = parseStudy(JSON.stringify({ format: STUDY_FORMAT, version: 1, ports: [] }));
  assert.equal(parsed.name, 'Étude sans titre');
  assert.equal(parsed.basemap, 'map-dark');
  assert.equal(parsed.view, null);
  assert.deepEqual(parsed.excludedDistricts, []);
});

test('file names and data fingerprint', () => {
  assert.equal(slugify('Étude Nord-Est #2 (révisée)'), 'etude-nord-est-2-revisee');
  assert.equal(slugify('***'), 'etude');
  assert.equal(studyFileName('Côte Est', new Date(2026, 11, 3, 0, 21)), 'etude_cote-est_2026-12-03.json'); // local date, not UTC
  assert.equal(dataFingerprint({ 'b.json': '1234567890abcdef', 'a.json': 'ffff' }), 'a.json:ffff|b.json:1234567890ab');
});
