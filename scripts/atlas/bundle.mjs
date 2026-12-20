// Ajunta peces pròximes per reduir les peticions HTTP. Cada peça té un interval gzip independent.
import { readFileSync, writeFileSync, readdirSync, copyFileSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { firstView, partition, sameTriangles, splitFlat } from './first-view.mjs';
import { DETAIL_SHOW } from '../../src/tile-window.js';

import { splitDense } from './dense.mjs';
import { focusTexture, compactHeight } from './raster.mjs';

const [, , source, output, original] = process.argv;
const meta = JSON.parse(readFileSync(join(source, 'map.json')));
const payload = new Map();
const repack = meta.atlas.bundled;
// En repaquetar el pilot LiDAR es prova una divisió més fina. La cota de
// referència només agrupa components. La selecció conserva les alçades reals.
const fine = repack && process.argv.includes('--fine');
const packs = new Map();
function read(tile) {
  if (!repack) return readFileSync(join(source, tile.f + '.gz'));
  const [g, offset, length] = tile.pack;
  if (!packs.has(g)) packs.set(g, readFileSync(join(source, g + '.pack')));
  return packs.get(g).subarray(offset, offset + length);
}
const aspect = 16 / 9;
const desktop = firstView(meta, aspect), phone = firstView(meta, 390 / 844);
const views = [phone, desktop];
const view = desktop.view;
const firstTiles = desktop.golden([...meta.flatTiles.filter(t => !t.d), ...meta.chunks]);
const dense = firstTiles.reduce((n, t) => n + (t.pack?.[2] ?? read(t).length), 0) > 900000;

// Mateixes textures. Mesura les dades que canvien, incloent-hi el cost dels
// límits nous i totes les peces que comparteixen cada petició HTTP.
function initialSizes(folder) {
  const json = readFileSync(join(folder, 'map.json'));
  const m = JSON.parse(json);
  return views.flatMap(({ view, golden, model }) => {
    const layers = [...m.flatTiles.filter(t => !t.d || view.h < DETAIL_SHOW), ...m.chunks];
    return [golden, model].map(select => {
      const groups = new Set(select(layers).map(t => t.pack[0]));
      let bytes = json.length;
      for (const id of groups) bytes += statSync(join(folder, id + '.pack')).size;
      return bytes;
    });
  });
}
function keepOriginal() {
  for (const file of readdirSync(output)) if (/^\d+\.pack$/.test(file)) unlinkSync(join(output, file));
  for (const file of readdirSync(source)) {
    if (file === 'map.json' || /^\d+\.pack$/.test(file)) copyFileSync(join(source, file), join(output, file));
  }
}
if (repack && !dense) {
  keepOriginal();
  process.exit(0);
}

const qmax = Math.ceil(meta.size / 500) * 65536 - 1;
async function divide(tile, bytes, flat = false) {
  if (dense && tile.bounds && bytes.length > (fine ? 900 : 12000)) {
    const cut = partition(views, fine ? { ...tile, h: Math.min(tile.h || 0, 16) } : tile);
    if (cut) {
      const parts = flat ? splitFlat(tile, bytes, cut, qmax) : await splitDense(tile, bytes, cut);
      if (parts?.length > 1 && await sameTriangles(bytes, parts, flat ? 8 : 12, qmax)) return parts;
    }
  }
  return [{ meta: tile, bytes }];
}
const chunks = [];
for (const tile of meta.chunks) {
  const bytes = read(tile);
  const blocks = repack ? null : await splitDense(tile, bytes);
  for (const block of blocks ?? [{ meta: tile, bytes }]) {
    for (const part of await divide(block.meta, block.bytes)) {
      chunks.push(part.meta);
      payload.set(part.meta, part.bytes);
    }
  }
}
meta.chunks = chunks;
if (dense) {
  const flat = [];
  for (const tile of meta.flatTiles) {
    if (tile.d) { flat.push(tile); continue; }
    for (const part of await divide(tile, read(tile), true)) {
      flat.push(part.meta);
      payload.set(part.meta, part.bytes);
    }
  }
  meta.flatTiles = flat;
}
let group = 0;

function bundle(tiles, initial = false) {
  const target = (initial ? (fine ? 380 : 320) : 256) * 1024;
  if (!initial) tiles.sort((a, b) => a.x - b.x || a.z - b.z);
  let parts = [], start = 0;
  function flush() {
    if (!parts.length) return;
    writeFileSync(join(output, group + '.pack'), Buffer.concat(parts));
    group++;
    parts = [];
    start = 0;
  }
  for (const tile of tiles) {
    const bytes = payload.get(tile) ?? read(tile);
    if (start + bytes.length > target) flush();
    tile.pack = [group, start, bytes.length];
    parts.push(bytes);
    start += bytes.length;
  }
  flush();
}

// L'enquadrament de referència només decideix quines peces viatgen juntes.
// El visor sempre tria les peces amb la càmera i el sol reals.
const tiles = [...meta.flatTiles, ...meta.chunks];
const base = tiles.filter(t => !t.d || view.h < DETAIL_SHOW);
const first = new Set(desktop.golden(base));
const mobile = phone.golden(base);
const common = new Set(mobile.filter(t => first.has(t)));
const other = [...first].filter(t => !common.has(t));
if (dense) {
  // Cap fitxer de la primera vista vertical arrossega la franja lateral.
  bundle([...common], true);
  bundle(other, true);
} else {
  bundle([...common, ...other], true);
}
if (!repack) {
  await compactHeight(meta, output);
  await focusTexture(meta, original, output, view, aspect);
}
bundle(tiles.filter(t => !first.has(t) && !t.d));
bundle(tiles.filter(t => !first.has(t) && t.d));
bundle([...meta.roofChunks]);
meta.atlas.bundled = true;
writeFileSync(join(output, 'map.json'), JSON.stringify(meta));

if (repack) {
  const before = initialSizes(source), after = initialSizes(output);
  if (after.some((size, i) => size > before[i]) || after[0] >= before[0]) keepOriginal();
}
