import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { readCoast, seaSpans, CELL, EAST, NORTH } from '../src/costa.js';

const rings = readCoast(gunzipSync(readFileSync(new URL('../src/costa.bin', import.meta.url))));
// 1 si el punt UTM cau en un tram de mar d'un quadrat de 10 km centrat al punt
const isSea = (e, n) => {
  const size = 10000, rows = 1250, s = seaSpans(rings, { minE: e - size / 2, maxN: n + size / 2 }, size, rows);
  for (let i = 0; i < s.length; i += 4) if (s[i] <= .5 && s[i + 1] > .5 && s[i + 2] <= .5 && s[i + 3] > .5) return true;
  return false;
};
test('la costa es llegeix sencera i és petita', () => {
  assert(rings.length > 10);
  assert(rings.every(r => r.length >= 6 && r.length % 2 === 0));
  assert(readFileSync(new URL('../src/costa.bin', import.meta.url)).length < 12000);
});
test('separa mar i terra a tota la costa', () => {
  for (const [name, e, n] of [['badia de Cadaqués', 523300, 4680700], ['davant de Barcelona', 434500, 4580000], ['golf de Roses', 512000, 4672000], ['davant de Tarragona', 355000, 4551000]])
    assert(isSea(e, n), name);
  for (const [name, e, n] of [['plaça de Catalunya', 430600, 4582200], ['Girona', 485500, 4648000], ['Tarragona', 353000, 4554000], ['Amposta', 296500, 4509500], ['Cervera de la Marenda', 513200, 4699500]])
    assert(!isSea(e, n), name);
});
test('un terme interior no té cap tram de mar i un de mar obert és un sol rectangle', () => {
  assert.equal(seaSpans(rings, { minE: 400000, maxN: 4650000 }, 8000, 1000).length, 0);
  const all = seaSpans(rings, { minE: 470000, maxN: 4560000 }, 8000, 1000);
  assert.deepEqual([...all], [0, 1, 0, 1]);
});
test('els trams són ordenats i dins del quadrat', () => {
  const s = seaSpans(rings, { minE: EAST + CELL * 28000, maxN: NORTH - CELL * 2000 }, 12000, 1500);
  assert(s.length > 4);
  for (let i = 0; i < s.length; i += 4) assert(s[i] >= 0 && s[i + 1] <= 1 && s[i] < s[i + 1] && s[i + 2] >= 0 && s[i + 2] < s[i + 3] && s[i + 3] <= 1);
});
