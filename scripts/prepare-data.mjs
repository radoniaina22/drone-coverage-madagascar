// Prepares the lightweight files loaded by the app at startup.
//
//   node scripts/prepare-data.mjs
//
// Inputs (unchanged, provided by the user):
//   data/etablissements.geojson, data/regions-fournies.geojson, data/districts-fournis.geojson
// Outputs:
//   data/app/csb.json              CSB1/CSB2 with their region and district, pre-computed on the
//                                  full-resolution boundaries (same result as the former in-browser lookup)
//   data/app/regions.geojson       simplified boundaries, used only to draw highlights
//   data/app/districts.geojson
//
// Re-run this script whenever an input file changes; tests/data.test.mjs fails if outputs are stale.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBoundary, prepareBoundaries } from '../geo.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCES = {
  establishments: 'data/etablissements.geojson',
  regions: 'data/regions-fournies.geojson',
  districts: 'data/districts-fournis.geojson'
};
export const OUTPUTS = {
  csb: 'data/app/csb.json',
  regions: 'data/app/regions.geojson',
  districts: 'data/app/districts.geojson'
};
// ~110 m: invisible at the zoom levels where whole districts are shown, divides the size by ~10.
export const TOLERANCE_DEGREES = 0.001;
const PRECISION = 5;

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Same selection rules as the app always used: valid points whose name starts with CSB1 / CSB2. */
export function selectCsb(collection) {
  const result = [];
  for (const feature of collection.features) {
    const name = feature.properties?.name;
    const coordinates = feature.geometry?.coordinates;
    if (typeof name !== 'string' || !/^CSB\s*[12]/i.test(name) || feature.geometry?.type !== 'Point' ||
        !Array.isArray(coordinates) || coordinates.length < 2 || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1]) ||
        Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90) continue;
    result.push({ name, coordinates: [coordinates[0], coordinates[1]] });
  }
  return result;
}

export function attribute(csbs, regionData, districtData) {
  const regions = prepareBoundaries(regionData);
  const districts = prepareBoundaries(districtData);
  return csbs.map(csb => ({ ...csb, region: findBoundary(regions, csb.coordinates), district: findBoundary(districts, csb.coordinates) }));
}

function segmentDistance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Iterative Douglas–Peucker on an open polyline; keeps both ends. */
function simplifyLine(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let index = -1;
    let max = tolerance;
    for (let i = first + 1; i < last; i++) {
      const distance = segmentDistance(points[i], points[first], points[last]);
      if (distance > max) { max = distance; index = i; }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Simplifies a closed ring (first point == last point). Returns null when it collapses. */
export function simplifyRing(ring, tolerance) {
  const open = ring.slice(0, -1);
  if (open.length < 4) return ring;
  // Split at the vertex farthest from the start so both halves have distinct anchors.
  let far = 1;
  let best = -1;
  for (let i = 1; i < open.length; i++) {
    const d = Math.hypot(open[i][0] - open[0][0], open[i][1] - open[0][1]);
    if (d > best) { best = d; far = i; }
  }
  const a = simplifyLine(open.slice(0, far + 1), tolerance);
  const b = simplifyLine([...open.slice(far), open[0]], tolerance);
  const result = [...a, ...b.slice(1)];
  return result.length >= 4 ? result : null;
}

const round = value => Math.round(value * 10 ** PRECISION) / 10 ** PRECISION;

export function simplifyCollection(collection, tolerance = TOLERANCE_DEGREES) {
  return {
    type: 'FeatureCollection',
    features: collection.features.map(feature => {
      const geometry = feature.geometry;
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const simplified = [];
      for (const rings of polygons) {
        const outer = simplifyRing(rings[0], tolerance);
        if (!outer) continue; // islet smaller than the tolerance
        const holes = rings.slice(1).map(ring => simplifyRing(ring, tolerance)).filter(Boolean);
        simplified.push([outer, ...holes].map(ring => ring.map(([x, y]) => [round(x), round(y)])));
      }
      if (!simplified.length) {
        // Never drop a whole boundary: fall back to its largest outer ring, unsimplified.
        const largest = polygons.reduce((best, rings) => (rings[0].length > best[0].length ? rings : best));
        simplified.push([largest[0].map(([x, y]) => [round(x), round(y)])]);
      }
      // Label anchor: pole of inaccessibility of the largest part, so it always sits inside the area.
      const largest = simplified.reduce((best, rings) => (Math.abs(ringArea(rings[0])) > Math.abs(ringArea(best[0])) ? rings : best));
      const label = labelPoint(largest).map(round);
      return { type: 'Feature', properties: { name: feature.properties.name, label }, geometry: { type: 'MultiPolygon', coordinates: simplified } };
    })
  };
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return area / 2;
}

/** Distance from a point to the polygon outline, positive inside, negative outside. */
function signedDistance(x, y, rings) {
  let inside = false;
  let min = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      min = Math.min(min, segmentDistance([x, y], [ax, ay], [bx, by]));
    }
  }
  return (inside ? 1 : -1) * min;
}

/**
 * Pole of inaccessibility (the "polylabel" algorithm): the interior point farthest from the
 * outline, found by quadtree refinement down to `precision` degrees. Unlike the centroid it is
 * always inside, even for crescent or multi-lobed districts.
 */
export function labelPoint(rings, precision = 0.002) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of rings[0]) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const size = Math.min(maxX - minX, maxY - minY);
  if (!size) return [minX, minY];
  const cell = (x, y, h) => {
    const d = signedDistance(x, y, rings);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  const cells = [];
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) cells.push(cell(x + size / 2, y + size / 2, size / 2));
  let best = cell((minX + maxX) / 2, (minY + maxY) / 2, 0);
  while (cells.length) {
    cells.sort((a, b) => a.max - b.max);
    const current = cells.pop();
    if (current.d > best.d) best = current;
    if (current.max - best.d <= precision) continue;
    const h = current.h / 2;
    cells.push(cell(current.x - h, current.y - h, h), cell(current.x + h, current.y - h, h), cell(current.x - h, current.y + h, h), cell(current.x + h, current.y + h, h));
  }
  return [best.x, best.y];
}

/** Builds every output from the raw source buffers (pure: no file access). */
export function buildOutputs(buffers) {
  const [establishments, regions, districts] = ['establishments', 'regions', 'districts'].map(key => JSON.parse(buffers[key]));
  const csbs = attribute(selectCsb(establishments), regions, districts);
  const regionNames = [...new Set(csbs.map(csb => csb.region).filter(Boolean))].sort();
  const districtNames = [...new Set(csbs.map(csb => csb.district).filter(Boolean))].sort();
  const csb = {
    note: 'Fichier généré par scripts/prepare-data.mjs — ne pas modifier à la main.',
    sources: Object.fromEntries(Object.entries(SOURCES).map(([key, path]) => [path, sha256(buffers[key])])),
    regions: regionNames,
    districts: districtNames,
    // [name, longitude, latitude, region index or -1, district index or -1]
    csb: csbs.map(({ name, coordinates: [lon, lat], region, district }) => [name, lon, lat, regionNames.indexOf(region), districtNames.indexOf(district)])
  };
  return {
    csb: JSON.stringify(csb),
    regions: JSON.stringify(simplifyCollection(regions)),
    districts: JSON.stringify(simplifyCollection(districts))
  };
}

export function readSources() {
  return Object.fromEntries(Object.entries(SOURCES).map(([key, path]) => [key, readFileSync(join(ROOT, path))]));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const started = performance.now();
  const outputs = buildOutputs(readSources());
  for (const [key, path] of Object.entries(OUTPUTS)) {
    mkdirSync(dirname(join(ROOT, path)), { recursive: true });
    writeFileSync(join(ROOT, path), outputs[key]);
    console.log(`${path.padEnd(28)} ${(Buffer.byteLength(outputs[key]) / 1024).toFixed(0).padStart(6)} Ko`);
  }
  console.log(`Terminé en ${((performance.now() - started) / 1000).toFixed(1)} s.`);
}
