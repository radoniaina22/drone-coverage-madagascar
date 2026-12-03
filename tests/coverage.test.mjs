import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCsb, assessPoint, isValidRadius, MAX_PORTS, nextPortSlot, portColor, summarizePorts } from '../coverage.mjs';

// 1° of latitude ≈ 111.2 km along a meridian.
const portA = { id: 'a', slot: 0, coordinates: [47, -19], radiusKm: 50 };
const portB = { id: 'b', slot: 1, coordinates: [47, -18.5], radiusKm: 100 };

test('a point is served by the nearest covering port, not the nearest port', () => {
  const small = { id: 's', slot: 0, coordinates: [47, -19], radiusKm: 5 };
  const result = assessPoint([47, -19.2], [small, portB]); // ~22 km from small, ~78 km from B
  assert.equal(result.nearest.port, small);
  assert.equal(result.serving.port, portB);
  assert.deepEqual(result.covering.map(c => c.port.id), ['b']);
});

test('points outside every radius are not covered but keep their nearest port', () => {
  const result = assessPoint([47, -21], [portA, portB]);
  assert.equal(result.serving, null);
  assert.equal(result.covering.length, 0);
  assert.equal(result.nearest.port, portA);
  assert.ok(Math.abs(result.nearest.distance - 222.4) < 1);
});

test('without ports nothing is covered', () => {
  assert.deepEqual(assessPoint([47, -19], []), { nearest: null, covering: [], serving: null });
});

test('the radius boundary is inclusive', () => {
  const port = { id: 'p', slot: 0, coordinates: [47, -19], radiusKm: 0 };
  assert.equal(assessPoint([47, -19], [port]).serving.port, port);
});

test('port statistics count coverage, overlaps and exclusive coverage', () => {
  const points = [[47, -19], [47, -18.7], [47, -18], [47, -21]].map(point => assessPoint(point, [portA, portB]));
  const summary = summarizePorts(points, [portA, portB]);
  assert.equal(summary.covered, 3);
  assert.equal(summary.overlap, 2);
  assert.deepEqual(summary.perPort.get('a'), { covered: 2, exclusive: 0, served: 1 });
  assert.deepEqual(summary.perPort.get('b'), { covered: 3, exclusive: 1, served: 2 });
});

test('slots are reused after deletion and capped', () => {
  assert.equal(nextPortSlot([]), 0);
  assert.equal(nextPortSlot([{ slot: 0 }, { slot: 2 }]), 1);
  assert.equal(nextPortSlot(Array.from({ length: MAX_PORTS }, (_, slot) => ({ slot }))), -1);
});

test('colours and radius validation', () => {
  assert.notEqual(portColor(portA), portColor(portB));
  assert.equal(portColor(portA, 'light'), '#a21caf');
  assert.ok(isValidRadius(1) && isValidRadius(300));
  assert.ok(!isValidRadius(0) && !isValidRadius(301) && !isValidRadius(NaN));
});

test('CSB of an excluded district are not covered but keep the ports in range', () => {
  const excluded = new Set(['Arivonimamo']);
  const inExcluded = assessCsb({ coordinates: [47, -19], district: 'Arivonimamo' }, [portA, portB], excluded);
  assert.equal(inExcluded.excluded, true);
  assert.equal(inExcluded.serving, null);
  assert.equal(inExcluded.covering.length, 0);
  assert.deepEqual(inExcluded.inRange.map(c => c.port.id), ['a', 'b']);
  assert.equal(summarizePorts([inExcluded], [portA, portB]).covered, 0);

  const elsewhere = assessCsb({ coordinates: [47, -19], district: 'Miarinarivo' }, [portA, portB], excluded);
  assert.equal(elsewhere.excluded, false);
  assert.equal(elsewhere.serving.port, portA);

  const outOfRange = assessCsb({ coordinates: [47, -23], district: 'Arivonimamo' }, [portA], excluded);
  assert.equal(outOfRange.excluded, false, 'only CSB that would be covered count as excluded');

  const noDistrict = assessCsb({ coordinates: [47, -19], district: null }, [portA], excluded);
  assert.equal(noDistrict.excluded, false);
});
