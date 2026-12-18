// Ajunta peces pròximes per reduir les peticions HTTP. Cada peça té un interval gzip independent.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DETAIL_SHOW, initialCamera, tileWindow } from '../../src/tile-window.js';

import { splitDense } from './dense.mjs';
import { focusTexture, compactHeight } from './raster.mjs';

const [, , source, output, original] = process.argv;
const meta = JSON.parse(readFileSync(join(source, 'map.json')));
const payload = new Map();
const chunks = [];
for (const tile of meta.chunks) {
  const bytes = readFileSync(join(source, tile.f + '.gz'));
  const parts = await splitDense(tile, bytes);
  if (parts) {
    for (const part of parts) {
      chunks.push(part.meta);
      payload.set(part.meta, part.bytes);
    }
  } else {
    chunks.push(tile);
    payload.set(tile, bytes);
  }
}
meta.chunks = chunks;
let group = 0;

function bundle(tiles, initial = false) {
  const target = (initial ? 320 : 256) * 1024;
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
    const bytes = payload.get(tile) ?? readFileSync(join(source, tile.f + '.gz'));
    if (start + bytes.length > target) flush();
    tile.pack = [group, start, bytes.length];
    parts.push(bytes);
    start += bytes.length;
  }
  flush();
}

// L'enquadrament de referència només decideix quines peces viatgen juntes.
// El visor sempre tria les peces amb la càmera i el sol reals.
const aspect = 16 / 9;
const view = initialCamera(meta, new URLSearchParams(), aspect);
const select = tileWindow(view, aspect, [252, 15]);
const tiles = [...meta.flatTiles, ...meta.chunks];
const first = new Set(select(tiles.filter(t => !t.d || view.h < DETAIL_SHOW)));
// Agrupa primer les peces comunes al mòbil i a l'escriptori.
const phone = 390 / 844;
const portrait = initialCamera(meta, new URLSearchParams(), phone);
const common = new Set(tileWindow(portrait, phone, [252, 15])([...first]));
const ordered = [...common, ...[...first].filter(t => !common.has(t))];
bundle(ordered, true);
await compactHeight(meta, output);
await focusTexture(meta, original, output, view, aspect);
bundle(tiles.filter(t => !first.has(t) && !t.d));
bundle(tiles.filter(t => !first.has(t) && t.d));
bundle([...meta.roofChunks]);
meta.atlas.bundled = true;
writeFileSync(join(output, 'map.json'), JSON.stringify(meta));
