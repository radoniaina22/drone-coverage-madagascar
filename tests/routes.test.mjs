import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRoutes, createRouteLookup, parseOrigins, alignDistrictOrigins } from '../routes.mjs';
import { prepareBoundaries } from '../geo.mjs';

const point = (district, name, coordinates) => ({
  type: 'Feature',
  properties: { district, chef_lieu: name },
  geometry: { type: 'Point', coordinates }
});

test('lecture des chefs-lieux et rejet des données mal formées', () => {
  const origins = parseOrigins({ type: 'FeatureCollection', features: [point('A', 'Ville, centre', [47, -19])] });
  assert.deepEqual(origins.get('A').coordinates, [47, -19]);
  assert.equal(origins.get('A').name, 'Ville, centre');
  assert.throws(() => parseOrigins({ type: 'FeatureCollection', features: [point('A', 'Ville', [47, null])] }), /Coordonnées invalides/);
  assert.throws(() => parseOrigins({ type: 'FeatureCollection', features: [point('A', 'Ville', [47, -19]), point('A', 'Ville', [47, -19])] }), /dupliqué/);
  assert.throws(() => parseOrigins({ features: [] }), /invalide/);
});

test('rapprochement des noms, variantes explicites et signalement des points hors limites', () => {
  const square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
  const districts = prepareBoundaries({ features: [
    { properties: { name: 'Fenerive Est' }, geometry: { type: 'Polygon', coordinates: [square] } },
    { properties: { name: 'Autre' }, geometry: { type: 'Polygon', coordinates: [square] } },
    { properties: { name: 'Ambato Boeni' }, geometry: { type: 'Polygon', coordinates: [square] } },
    { properties: { name: 'Sans source' }, geometry: { type: 'Polygon', coordinates: [square] } }
  ] });
  const matched = { coordinates: [1, 1] };
  const aligned = alignDistrictOrigins(new Map([
    ['Fénérive-Est', matched],
    ['Autre', { coordinates: [3, 3] }],
    ['Ambato-Boeny', { coordinates: [1, 1] }]
  ]), districts);
  assert.deepEqual(aligned.get('Fenerive Est'), { ...matched, outsideBoundary: false });
  assert.equal(aligned.get('Autre').outsideBoundary, true);
  assert.equal(aligned.get('Ambato Boeni').outsideBoundary, false);
  assert.equal(aligned.get('Sans source'), null);
  assert.throws(() => alignDistrictOrigins(new Map([['A-B', null], ['AB', null]]), districts), /ambigu/);
  assert.throws(() => alignDistrictOrigins(new Map([
    ['Ambato Boeni', matched], ['Ambato-Boeny', matched]
  ]), districts), /ambigu/);
});

test('calcul local par district, segmentation des points non raccordés et trajets introuvables', async t => {
  const origins = new Map([['A', { name: 'Ville', coordinates: [47, -19] }], ['B', null]]);
  const csbs = [
    { district: 'A', coordinates: [47.1, -19] },
    { district: 'A', coordinates: [47.2, -19] },
    { district: 'A', coordinates: [47.3, -19] },
    { district: 'B', coordinates: [48, -19] }
  ];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(url.origin, 'http://127.0.0.1:5000');
    assert.equal(options.redirect, 'error');
    if (url.pathname.includes('/nearest/')) return { ok: true, json: async () => ({ code: 'Ok', waypoints: [{}] }) };
    const coords = url.pathname.split('/').pop().split(';');
    assert.equal(url.searchParams.get('annotations'), 'distance');
    assert.ok(url.searchParams.get('radiuses').split(';').every(value => value === '1000'));
    if (coords.some(coord => coord.startsWith('47.2,'))) {
      return { ok: false, json: async () => ({ code: 'NoSegment' }) };
    }
    return { ok: true, json: async () => ({
      code: 'Ok',
      distances: [coords.slice(1).map(coord => coord.startsWith('47.3,') ? null : 12300)]
    }) };
  });
  const results = new Map();
  await calculateRoutes(csbs, origins, { onResult: (csb, result) => results.set(csb, result) });
  assert.equal(results.get(csbs[0]).distance, 12300);
  assert.equal('duration' in results.get(csbs[0]), false);
  assert.equal(results.get(csbs[1]).status, 'no_destination_road');
  assert.equal(results.get(csbs[2]).status, 'no_route');
  assert.equal(results.get(csbs[3]).status, 'missing_origin');
  assert.equal(calls.filter(url => url.pathname.includes('/nearest/')).length, 1);
});

test('origine non raccordée et erreurs du moteur non présentées comme des trajets', async t => {
  const csb = { district: 'A', coordinates: [47, -19] };
  const origins = new Map([['A', { name: 'Ville', coordinates: [47, -19] }]]);
  const mock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, json: async () => ({ code: 'NoSegment' }) }));
  const results = [];
  await calculateRoutes([csb], origins, { onResult: (_, result) => results.push(result) });
  assert.equal(results[0].status, 'no_origin_road');
  mock.mock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({ code: 'Error', message: 'Échec' }) }));
  await assert.rejects(calculateRoutes([csb], origins), /Échec/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(calculateRoutes([csb], origins, { signal: controller.signal }), { name: 'AbortError' });
});

test('découpage des grandes matrices et vérification des réponses', async t => {
  const csbs = Array.from({ length: 51 }, (_, i) => ({ district: 'A', coordinates: [47 + i / 1000, -19] }));
  const origins = new Map([['A', { name: 'Ville', coordinates: [47, -19] }]]);
  const sizes = [];
  const mock = t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname.includes('/nearest/')) return { ok: true, json: async () => ({ code: 'Ok', waypoints: [{}] }) };
    const size = url.searchParams.get('destinations').split(';').length;
    sizes.push(size);
    return { ok: true, json: async () => ({ code: 'Ok', distances: [Array(size).fill(100)] }) };
  });
  let count = 0;
  await calculateRoutes(csbs, origins, { onResult: () => count++ });
  assert.deepEqual(sizes, [50, 1]);
  assert.equal(count, 51);
  mock.mock.mockImplementation(async url => ({
    ok: true,
    json: async () => url.pathname.includes('/nearest/')
      ? { code: 'Ok', waypoints: [{}] }
      : { code: 'Ok', distances: [[-1]] }
  }));
  await assert.rejects(calculateRoutes(csbs.slice(0, 1), origins), /invalide/);
});

test('lecture des trajets précalculés, avec un chef-lieu partagé par district', () => {
  const table = {
    origins: { A: ['Ville', 47, -19, 0], B: ['Bourg', 48, -20, 1] },
    routes: [12345, 'no_destination_road', 'missing_origin', 'no_origin_road', 678]
  };
  const lookup = createRouteLookup(table, 5);
  const first = lookup(0, 'A');
  assert.deepEqual(first, { status: 'ok', origin: { name: 'Ville', coordinates: [47, -19], outsideBoundary: false }, distance: 12345 });
  assert.equal(lookup(4, 'A').origin, first.origin);
  assert.deepEqual(lookup(1, 'B'), { status: 'no_destination_road', origin: { name: 'Bourg', coordinates: [48, -20], outsideBoundary: true } });
  assert.deepEqual(lookup(2, null), { status: 'missing_origin' });
  assert.equal(lookup(3, 'A').status, 'no_origin_road');
  assert.throws(() => createRouteLookup(table, 4), /ne correspondent plus/);
  assert.throws(() => createRouteLookup({ ...table, routes: [1, 'inconnu', 2, 3, 4] }, 5), /invalide/);
  assert.throws(() => createRouteLookup({ ...table, routes: [-1, 1, 2, 3, 4] }, 5), /invalide/);
  assert.throws(() => createRouteLookup({ origins: { A: ['Ville', null, -19, 0] }, routes: [] }, 0), /invalide/);
  assert.throws(() => createRouteLookup(null, 0), /invalide/);
});
