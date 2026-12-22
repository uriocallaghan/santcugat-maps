import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { hasBlock, withTracks, readBlock, trackCommands, tracksUrl, CREDIT } from '../src/camins.js';
import { decodeCmds, QX } from '../src/flatgen.js';

const roles = ['water', 'path', 'track'];
const meta = () => ({
  atlas: { id: '431299', crs: 'EPSG:25831', credits: ['OSM'] }, roles, palette: [[0, 1], [2, .88]], size: 6000,
  bbox: { minE: 339000, minN: 4554000, maxE: 345000, maxN: 4560000 }, muni: [200, 200, 5800, 5800], flatTiles: [{ f: 'g_0.bin' }],
});
// Cel·la 22_303 (origen 330000, 4545000), blocs 8 (3, 1) i 18 (3, 3): una línia de tres punts a cada un.
function file() {
  const bytes = [], sizes = new Uint32Array(25);
  const put = (v) => { while (v > 127) { bytes.push(128 | (v & 127)); v >>= 7; } bytes.push(v); };
  const line = (kind, pts) => { let x = 0, y = 0; put(2 * pts.length + kind); for (const [u, v] of pts) { for (const d of [u - x, v - y]) put(d < 0 ? -2 * d - 1 : 2 * d); [x, y] = [u, v]; } };
  for (const [k, kind, y] of [[8, 0, 6000], [18, 1, 18000]]) { const n = bytes.length; line(kind, [[18200, y + 200], [18400, y + 200], [18300, y + 900]]); sizes[k] = bytes.length - n; }
  return Uint8Array.from([...new Uint8Array(sizes.buffer), ...bytes]).buffer;
}

test('Les peces de camins només cobreixen els blocs amb dades i no toquen les metadades compartides', () => {
  const m = meta(), before = structuredClone(m), index = { '22_303': 1 << 8 | 1 << 18 };
  assert(hasBlock(113, 1516, index) && !hasBlock(114, 1516, index) && !hasBlock(108, 1516, index));
  const next = withTracks(m, index);
  assert.deepEqual(m, before);
  assert.deepEqual(next.flatTiles.slice(1).map(t => t.f), ['camins/113_1518']);
  assert.deepEqual(next.palette, [[0, 1], [2, .88], [2, 1], [1, 1]]);
  assert.deepEqual(next.atlas.credits, ['OSM', CREDIT]);
  assert.equal(tracksUrl('camins/113_1518'), '/camins-v1/22_303.bin');
  assert.equal(withTracks(m, {}), m);
  const foreign = { ...m, atlas: { ...m.atlas, crs: 'EPSG:32632' } };
  assert.equal(withTracks(foreign, index), foreign);
});

test('Un bloc es converteix en ordres amb les coordenades del municipi', () => {
  const [line] = readBlock(file(), 113, 1518);
  assert.deepEqual(line, { kind: 1, pts: [339100, 4554100, 339200, 4554100, 339150, 4554450] });
  const m = withTracks(meta(), { '22_303': 1 << 18 }), seen = [];
  const out = decodeCmds(trackCommands(file(), 'camins/113_1518', m), m.size * QX - 1, c => seen.push(c));
  assert.equal(seen.length, 1);
  assert.equal(m.roles[m.palette[seen[0].ci][0]], 'path');
  assert.deepEqual(seen[0].pts.map(p => p.map(v => Math.round(v / QX * 10) / 10)), [[100, 5900], [200, 5900], [150, 5550]]);
  assert(out.idx.length > 0);
  // fora del quadrat del municipi no en queda res, i la peça buida és vàlida
  assert.equal(decodeCmds(trackCommands(file(), 'camins/113_1516', m), m.size * QX - 1).idx.length, 0);
});

test('Sense connexió amb els camins el municipi es carrega igualment', async (t) => {
  const { openMap } = await import('../src/map-data.js');
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'setTimeout', (fn) => { queueMicrotask(fn); });
  t.mock.method(globalThis, 'fetch', async (url) => url.endsWith('current.json')
    ? Response.json({ version: 'b'.repeat(64), gz: true, meta: { ...meta(), atlas: { ...meta().atlas, schema: 1 } } })
    : url.startsWith('/camins-v1/') ? new Response('', { status: 503 }) : new Response(gzipSync('')));
  const map = await openMap('431299');
  assert.equal(decodeCmds(await map.binary('camins/113_1518'), 6000 * QX - 1).idx.length, 0);
});
