import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { encodeCmds } from '../src/flatgen.js';
import { encodeBld, packBldTile } from '../src/bldgen.js';
import { decodeTile } from '../src/decode.js';
import { splitDense } from '../scripts/atlas/dense.mjs';
import { partition, firstView, splitFlat, sameTriangles } from '../scripts/atlas/first-view.mjs';

const qmax = 65535;
const cut = (l, t, r) => r < 10000 ? 'a' : 'b';
test('Un carrer superposat conserva l’ordre de pintura i els atributs de cada triangle', async () => {
  const disc = (x, ci) => ({ t: 2, ci, lvl: 1, r: 4, seg: 12, p: [x, 8000] });
  const commands = [disc(9200, 3), disc(10000, 4), disc(1800, 1),
    { t: 1, ci: 7, lvl: 2, pts: [[2000, 2000], [3000, 4000]], w: 2,
      dash: [1, 2], caps: [1, 0], tans: [0, null] },
    { t: 0, ci: 2, lvl: 3, rings: [[[400, 400], [800, 400], [400, 800]]] }];
  const raw = gzipSync(encodeCmds(commands));
  const parts = splitFlat({ f: 'f.bin' }, raw, cut, qmax);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].meta.n, 24);
  assert(await sameTriangles(raw, parts, 8, qmax));
  assert.equal(await sameTriangles(gzipSync(encodeCmds([disc(9200, 8), ...commands.slice(1)])), parts, 8, qmax), false);
});

test('Les plantes que travessen el límit no es tallen i es preserven les cobertes', async () => {
  const block = x => ({ R: [[[x, 1000], [x + 1200, 1000], [x, 2200]]],
    yTop: 1400, yCap: 1280, col: [1, 2, 3], mode: 3 });
  const raw = packBldTile(encodeBld([block(100), block(9600)]), new Uint8Array());
  const { idx } = await decodeTile({ buf: raw.buffer });
  const bytes = gzipSync(raw);
  const parts = await splitDense({ f: 'b.bin', n: idx.length }, bytes, cut);
  assert.equal(parts.length, 2);
  assert(await sameTriangles(bytes, parts));
  assert.equal(await sameTriangles(bytes, [parts[0], parts[0]]), false);
});

test('Una peça interior no es divideix i un volum amb ombra llarga manté el marge', () => {
  const meta = { size: 8000, muni: [0, 0, 8000, 8000], atlas: {view: { x: 4000, z: 4000, h: 5200 }} };
  const phone = firstView(meta, 390 / 844);
  assert.equal(partition([phone], { bounds: [3990, 3990, 4010, 4010] }), undefined);
  assert.equal(phone.side(3000, 4000, 3200, 4200, 0), 'w');
  assert.equal(phone.side(3000, 4000, 3200, 4200, 70), 'c');
});
