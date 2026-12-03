// Pre-computes the road distance from each district's chef-lieu to every CSB, so the online
// site (GitHub Pages) shows routes without any routing server.
//
//   node scripts/prepare-routes.mjs
//
// Needs the local OSRM container on 127.0.0.1:5000 (see README). CSB coordinates are only sent
// to that local engine. Inputs:
//   data/app/csb.json (run scripts/prepare-data.mjs first), data/chefs-lieux-districts-fournis.geojson,
//   data/districts-fournis.geojson (full resolution, for the "chef-lieu outside its district" check)
// Output:
//   data/app/routes.json   one entry per CSB of csb.json, in the same order: distance in metres,
//                          or a status code (see ROUTE_STATUSES in routes.mjs)
//
// Re-run after prepare-data.mjs, after a chefs-lieux change, or after rebuilding the OSRM network;
// tests/data.test.mjs fails if routes.json no longer matches its sources.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareBoundaries } from '../geo.mjs';
import { alignDistrictOrigins, calculateRoutes, parseOrigins } from '../routes.mjs';
import { ROOT, sha256 } from './prepare-data.mjs';

export const ROUTE_SOURCES = ['data/app/csb.json', 'data/chefs-lieux-districts-fournis.geojson', 'data/districts-fournis.geojson'];
export const ROUTES_OUTPUT = 'data/app/routes.json';
// Update when data/osrm is rebuilt from another extract.
export const NETWORK = 'Réseau OpenStreetMap (extrait Geofabrik du 1er décembre 2026), profil voiture OSRM';

export function routeSourceHashes() {
  return Object.fromEntries(ROUTE_SOURCES.map(path => [path, sha256(readFileSync(join(ROOT, path)))]));
}

async function main() {
  const started = performance.now();
  const read = path => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  const data = read(ROUTE_SOURCES[0]);
  const origins = alignDistrictOrigins(parseOrigins(read(ROUTE_SOURCES[1])), prepareBoundaries(read(ROUTE_SOURCES[2])));
  const csbs = data.csb.map(([, lon, lat, , districtIndex], index) => ({ index, coordinates: [lon, lat], district: data.districts[districtIndex] ?? null }));
  const routes = new Array(csbs.length).fill(null);
  const usedOrigins = {};
  await calculateRoutes(csbs, origins, {
    onResult(csb, result) {
      routes[csb.index] = result.status === 'ok' ? Math.round(result.distance) : result.status;
      if (result.origin) {
        const { name, coordinates: [lon, lat], outsideBoundary } = result.origin;
        usedOrigins[csb.district] = [name, lon, lat, outsideBoundary ? 1 : 0];
      }
      const done = routes.filter(entry => entry !== null).length;
      if (done % 100 === 0) process.stdout.write(`\r${done} / ${csbs.length} CSB`);
    }
  });
  if (routes.includes(null)) throw new Error('Certains CSB n’ont reçu aucun résultat.');
  const table = {
    note: 'Fichier généré par scripts/prepare-routes.mjs — ne pas modifier à la main.',
    sources: routeSourceHashes(),
    network: NETWORK,
    origins: Object.fromEntries(Object.entries(usedOrigins).sort(([a], [b]) => a.localeCompare(b))),
    routes
  };
  const output = JSON.stringify(table);
  writeFileSync(join(ROOT, ROUTES_OUTPUT), output);
  const count = status => routes.filter(entry => entry === status).length;
  console.log(`\r${ROUTES_OUTPUT} ${(Buffer.byteLength(output) / 1024).toFixed(0)} Ko`);
  console.log(`Trajets calculés : ${routes.filter(entry => typeof entry === 'number').length} · sans chef-lieu : ${count('missing_origin')} · départ non raccordé : ${count('no_origin_road')} · CSB non raccordé : ${count('no_destination_road')} · introuvables : ${count('no_route')}`);
  console.log(`Terminé en ${((performance.now() - started) / 1000).toFixed(1)} s.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
