// Ajunta peces pròximes per reduir les peticions HTTP. Cada peça conserva el gzip original.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DETAIL_SHOW, initialCamera, tileWindow } from '../../src/tile-window.js';

const [, , source, output] = process.argv;
const meta = JSON.parse(readFileSync(join(source, 'map.json')));
const target = 160 * 1024;
let group = 0;

function bundle(tiles) {
  let parts = [], start = 0;
  function flush() {
    if (!parts.length) return;
    writeFileSync(join(output, group + '.pack'), Buffer.concat(parts));
    group++;
    parts = [];
    start = 0;
  }
  for (const tile of tiles.sort((a, b) => a.x - b.x || a.z - b.z)) {
    const bytes = readFileSync(join(source, tile.f + '.gz'));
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
bundle([...first]);
bundle(tiles.filter(t => !first.has(t) && !t.d));
bundle(tiles.filter(t => !first.has(t) && t.d));
bundle([...meta.roofChunks]);
meta.atlas.bundled = true;
writeFileSync(join(output, 'map.json'), JSON.stringify(meta));
