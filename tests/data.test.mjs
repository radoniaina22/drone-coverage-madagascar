import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOutputs, OUTPUTS, readSources, ROOT, SOURCES, sha256, simplifyRing } from '../scripts/prepare-data.mjs';

const read = path => readFileSync(join(ROOT, path), 'utf8');

test('simplifyRing removes near-collinear points and keeps the ring closed', () => {
  const ring = [[0, 0], [0.5, 0.00001], [1, 0], [1, 1], [0.5, 1.00001], [0, 1], [0, 0]];
  const simplified = simplifyRing(ring, 0.001);
  assert.deepEqual(simplified, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
});

test('simplifyRing reports rings that collapse below the tolerance', () => {
  assert.equal(simplifyRing([[0, 0], [0.0001, 0], [0.0001, 0.0001], [0, 0.0001], [0, 0]], 0.001), null);
});

test('prepared data matches the current source files (run scripts/prepare-data.mjs if this fails)', () => {
  const prepared = JSON.parse(read(OUTPUTS.csb));
  const sources = readSources();
  for (const [key, path] of Object.entries(SOURCES)) {
    assert.equal(prepared.sources[path], sha256(sources[key]), `${path} a changé depuis la dernière préparation`);
  }
  const rebuilt = buildOutputs(sources);
  for (const key of Object.keys(OUTPUTS)) assert.equal(read(OUTPUTS[key]), rebuilt[key], `${OUTPUTS[key]} n’est pas à jour`);
});

test('prepared CSB keep the documented attribution counts', () => {
  const { csb, regions, districts } = JSON.parse(read(OUTPUTS.csb));
  assert.equal(csb.length, 2011);
  assert.equal(csb.filter(row => row[4] === -1).length, 10);
  assert.equal(csb.filter(row => row[3] === -1).length, 3);
  for (const [, , , region, district] of csb) {
    assert.ok(region === -1 || regions[region]);
    assert.ok(district === -1 || districts[district]);
  }
});

test('every label point lies inside its own simplified area', async () => {
  const { prepareBoundaries, findBoundary } = await import('../geo.mjs');
  for (const key of ['regions', 'districts']) {
    const collection = JSON.parse(read(OUTPUTS[key]));
    const boundaries = prepareBoundaries(collection);
    for (const feature of collection.features) {
      const own = boundaries.filter(boundary => boundary.name === feature.properties.name);
      assert.equal(findBoundary(own, feature.properties.label), feature.properties.name, `${feature.properties.name} : étiquette hors de la zone`);
    }
  }
});

test('simplified boundaries keep every named area with valid rings', () => {
  for (const key of ['regions', 'districts']) {
    const source = JSON.parse(read(SOURCES[key]));
    const simplified = JSON.parse(read(OUTPUTS[key]));
    assert.deepEqual(simplified.features.map(f => f.properties.name), source.features.map(f => f.properties.name));
    for (const feature of simplified.features) {
      assert.ok(feature.geometry.coordinates.length > 0, feature.properties.name);
      for (const polygon of feature.geometry.coordinates) {
        for (const ring of polygon) {
          assert.ok(ring.length >= 4);
          assert.deepEqual(ring[0], ring.at(-1));
        }
      }
    }
  }
});

test('pre-computed routes match their sources (run scripts/prepare-routes.mjs with OSRM if this fails)', async () => {
  const { ROUTES_OUTPUT, routeSourceHashes } = await import('../scripts/prepare-routes.mjs');
  const { createRouteLookup } = await import('../routes.mjs');
  const table = JSON.parse(read(ROUTES_OUTPUT));
  assert.deepEqual(table.sources, routeSourceHashes(), `${ROUTES_OUTPUT} n’est plus à jour`);
  const { csb, districts } = JSON.parse(read(OUTPUTS.csb));
  const lookup = createRouteLookup(table, csb.length);
  csb.forEach(([, , , , district], index) => {
    const route = lookup(index, districts[district]);
    if (route.status !== 'missing_origin') assert.ok(route.origin, `CSB ${index} : chef-lieu absent du fichier des trajets`);
  });
});
