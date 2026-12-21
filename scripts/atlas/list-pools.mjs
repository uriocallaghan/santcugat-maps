// Extreu només el contorn complet del vas, sense les vores ni els tons interiors.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCmds, isCmdTile, QX, STEP } from '../../src/flatgen.js';

for (const id of readdirSync('dist/atlas').filter(name => /^\d+$/.test(name))) {
  const dir = 'dist/atlas/' + id + '/';
  const { meta, version } = JSON.parse(readFileSync(dir + 'current.json'));
  const base = meta.palette.map(([role, tone]) => meta.roles[role] === 'pool' && tone === 0.78);
  if (!base.includes(true)) continue;
  const packs = {};
  for (const tile of meta.flatTiles.filter(t => !t.d)) {
    const [index, offset, length] = tile.pack;
    const pack = packs[index] ??= readFileSync(dir + version + '/' + index + '.pack');
    const bytes = gunzipSync(pack.subarray(offset, offset + length));
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (!isCmdTile(buf)) throw Error('Format desconegut a ' + dir);
    decodeCmds(buf, meta.size * QX - 1, ({ ci, rings }) => {
      if (!base[ci] || !rings) return;
      console.log(JSON.stringify([id, rings[0].map(([x,z]) => [x / STEP, z / STEP])]));
    });
  }
}
