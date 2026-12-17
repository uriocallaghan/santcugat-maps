import assert from 'node:assert/strict';
import test from 'node:test';
import { mapUrl, searchMaps } from '../src/map-search.js';

test('El nom exacte precedeix els prefixos i les coincidències parcials', () => {
  const maps = ['Sant Pere de Ribes', 'Ribes de Freser', 'Ribes'].map(name => ({ name }));
  assert.deepEqual(searchMaps(maps, 'RIBES'), [maps[2], maps[1], maps[0]]);
  assert.deepEqual(searchMaps(maps, 'inexistent'), []);
});

test('La cerca tolera accents, apòstrofs i paraules omeses', () => {
  const maps = [{ name: "l'Ametlla del Vallès" }, { name: 'Llívia' }];
  for (const query of ['L’AMETLLA', 'lametlla', 'ametlla valles']) {
    assert.deepEqual(searchMaps(maps, query), [maps[0]]);
  }
  assert.deepEqual(searchMaps(maps, 'llivia'), [maps[1]]);
});

test("Canviar de terme manté la làmina i descarta l'enquadrament anterior", () => {
  const from = 'https://example.org/?map=a&x=1&z=2&h=300#campanya';
  const target = mapUrl('b', from);
  assert.equal(target.href, 'https://example.org/?map=b#campanya');
  assert.equal(mapUrl(null, target).href, 'https://example.org/#campanya');
});
