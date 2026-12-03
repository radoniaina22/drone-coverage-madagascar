import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, findBoundary, prepareBoundaries } from '../geo.mjs';

test('distance géodésique et inclusion à la limite du rayon', () => {
  assert.equal(distanceKm([47, -19], [47, -19]), 0);
  const distance = distanceKm([0, 0], [1, 0]);
  assert.ok(Math.abs(distance - 111.195) < 0.01);
  assert.ok(distance <= 111.2);
  assert.ok(distance > 111.1);
});

test('classement spatial des polygones, trous et multipolygones', () => {
  const square = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
  const hole = [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]];
  const island = [[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]];
  const boundaries = prepareBoundaries({ features: [
    { properties: { shapeName: 'A' }, geometry: { type: 'Polygon', coordinates: [square, hole] } },
    { properties: { shapeName: 'B' }, geometry: { type: 'MultiPolygon', coordinates: [[island]] } }
  ] });
  assert.equal(findBoundary(boundaries, [0.5, 0.5]), 'A');
  assert.equal(findBoundary(boundaries, [0, 0.5]), 'A');
  assert.equal(findBoundary(boundaries, [1.5, 1.5]), null);
  assert.equal(findBoundary(boundaries, [10.5, 10.5]), 'B');
  assert.equal(findBoundary(boundaries, [5, 5]), null);
});

test('prise en charge des noms des limites fournies', () => {
  const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
  const boundaries = prepareBoundaries({ features: [
    { properties: { name: 'District fourni' }, geometry: { type: 'MultiPolygon', coordinates: [[square]] } }
  ] });
  assert.equal(findBoundary(boundaries, [0.5, 0.5]), 'District fourni');
  assert.throws(() => prepareBoundaries({ features: [
    { properties: {}, geometry: { type: 'Polygon', coordinates: [square] } }
  ] }), /Nom administratif/);
});
