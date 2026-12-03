import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces } from '../places.mjs';

test('recherche des lieux malgaches et conversion des résultats', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({
      type: 'FeatureCollection',
      features: [{
        geometry: { type: 'Point', coordinates: [47.52, -18.91] },
        properties: { name: 'Antananarivo', city: 'Antananarivo', state: 'Analamanga', country: 'Madagascar' }
      }]
    })
  }));
  const signal = new AbortController().signal;
  assert.deepEqual(await searchPlaces('Antananarivo', signal), [
    { label: 'Antananarivo, Analamanga, Madagascar', coordinates: [47.52, -18.91] }
  ]);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url.searchParams.get('q'), 'Antananarivo');
  assert.equal(url.searchParams.get('countrycode'), 'MG');
  assert.equal(options.signal, signal);
});

test('gestion des résultats vides et des erreurs du service', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ type: 'FeatureCollection', features: [] })
  }));
  assert.deepEqual(await searchPlaces('lieu inconnu'), []);
  fetchMock.mock.mockImplementation(async () => ({ ok: false, status: 503 }));
  await assert.rejects(searchPlaces('lieu'), /503/);
  fetchMock.mock.mockImplementation(async () => ({
    ok: true, json: async () => ({ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [null, 1] }, properties: {} }] })
  }));
  await assert.rejects(searchPlaces('lieu'), /coordonnées invalides/);
});
