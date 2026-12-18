// Rectangle conservador en metres. Un carrer o una teulada pot excedir la quadrícula de la peça.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeTile } from '../../src/decode.js';
import { QX } from '../../src/flatgen.js';

const [, , source, output] = process.argv;
const meta = JSON.parse(readFileSync(join(source, 'map.json')));
const qmax = Math.ceil(meta.size / 500) * 65536 - 1;

function bounds(vertices, flat) {
  const stride = flat ? 8 : 12;
  const tile = flat ? 5 : 10;
  const zOffset = flat ? 2 : 4;
  const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < vertices.length; i += stride) {
    const x = (vertices[i + tile] * 65536 + data.getUint16(i, true)) / QX;
    const z = (vertices[i + tile + 1] * 65536 + data.getUint16(i + zOffset, true)) / QX;
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  return [Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1)];
}

for (const [kind, tiles] of [['flat', meta.flatTiles], ['bld', meta.chunks], ['rd', meta.roofChunks]]) {
  for (const tile of tiles) {
    const raw = gunzipSync(readFileSync(join(source, tile.f + '.gz')));
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const { v, idx } = await decodeTile({ buf, qmax, kind });
    const count = v.length / (kind === 'flat' ? 8 : 12);
    if (!Number.isInteger(count) || idx.length % 3) throw Error(tile.f);
    for (const i of idx) if (i >= count) throw Error(tile.f);
    if (count) tile.bounds = bounds(v, kind === 'flat');
  }
}
meta.atlas.compact = true;
writeFileSync(join(output, 'map.json'), JSON.stringify(meta));
