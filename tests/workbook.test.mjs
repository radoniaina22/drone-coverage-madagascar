import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPoint, summarizePorts } from '../coverage.mjs';
import { buildWorkbookSheets } from '../workbook.mjs';
import { createXlsx } from '../xlsx.mjs';

const ports = [
  { id: 'a', slot: 0, name: 'Port Nord', coordinates: [47, -18.5], radiusKm: 60 },
  { id: 'b', slot: 1, name: 'Port Sud', coordinates: [47, -19.3], radiusKm: 40 }
];
const establishments = [
  { name: 'CSB2 Alpha', coordinates: [47, -18.6], region: 'Analamanga', district: 'Ambohidratrimo' },
  { name: 'CSB1 Beta', coordinates: [47, -19.0], region: 'Analamanga', district: 'Antananarivo Atsimondrano' },
  { name: 'CSB1 Gamma', coordinates: [47, -21.0], region: null, district: null }
];

function state(routeResults = null) {
  const assessments = establishments.map(csb => Object.assign(csb, assessPoint(csb.coordinates, ports)));
  const summary = summarizePorts(assessments, ports);
  const covered = establishments.filter(csb => csb.serving);
  return { establishments, covered, ports, portStats: summary.perPort, overlap: summary.overlap, routeResults, routeRunning: false, now: new Date(2026, 11, 2) };
}

test('workbook lists covered CSB with their serving port and overlap count', () => {
  const sheets = buildWorkbookSheets(state());
  assert.deepEqual(sheets.map(sheet => sheet.name), ['Établissements couverts', 'Drone ports', 'Synthèse districts', 'Synthèse régions', 'Paramètres']);
  const [main, portsSheet] = sheets;
  assert.equal(main.rows.length, 2);
  const beta = main.rows.find(row => row[2] === 'CSB1 Beta');
  assert.equal(beta[5], 'Port Sud'); // ~33 km from Sud, ~56 km from Nord: both cover it, Sud serves
  assert.equal(beta[7], 2);
  assert.deepEqual(portsSheet.rows.map(row => row.slice(0, 2)), [[1, 'Port Nord'], [2, 'Port Sud']]);
  assert.deepEqual(portsSheet.rows.map(row => row.slice(5)), [[2, 1, 1], [1, 1, 0]]);
});

test('road columns are added only when routes were calculated', () => {
  const s = state();
  const routes = new Map([[s.covered[0], { status: 'ok', distance: 12345, origin: { name: 'Chef-lieu', outsideBoundary: true } }]]);
  const [withRoutes] = buildWorkbookSheets({ ...s, routeResults: routes });
  assert.equal(withRoutes.columns.length, 12);
  const [without] = buildWorkbookSheets(s);
  assert.equal(without.columns.length, 8);
});

test('the workbook can be serialised', () => {
  const bytes = createXlsx(buildWorkbookSheets(state()));
  assert.ok(bytes.length > 1000);
});

test('excluded districts are listed in their own sheet and in the parameters', () => {
  const exclusions = [{ district: 'Arivonimamo', region: 'Itasy', count: 12 }];
  const sheets = buildWorkbookSheets({ ...state(), exclusions });
  const sheet = sheets.find(s => s.name === 'Districts exclus');
  assert.deepEqual(sheet.rows, [['Arivonimamo', 'Itasy', 12]]);
  const params = sheets.find(s => s.name === 'Paramètres').rows;
  assert.deepEqual(params.find(row => row[0] === 'CSB retirés par les exclusions'), ['CSB retirés par les exclusions', 12]);
  assert.equal(buildWorkbookSheets(state()).some(s => s.name === 'Districts exclus'), false);
});
