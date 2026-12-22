// node scripts/atlas/osm-linies.mjs SITE SORTIDA K N : part K de N
// Exporta les vies que ja dibuixa cada paquet (vores de calçada, pistes i corriols d'OSM) en decímetres UTM, per saber
// on falta un camí (scripts/atlas/camins.py). Format: [nombre de punts, est, nord, …] en Int32.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCmds, QX } from '../../src/flatgen.js';
const [site, target, k, n] = process.argv.slice(2), out = [], MARGIN = 60;
for (const id of readdirSync(site + '/atlas').filter(f => /^\d{6}$/.test(f)).filter((_, i) => i % n === +k)) {
  const dir = site + '/atlas/' + id + '/', { version, meta } = JSON.parse(readFileSync(dir + 'current.json')), packs = {};
  const { minE, maxN } = meta.bbox, [x0, z0, x1, z1] = meta.muni;
  const add = (pts) => {
    const p = pts.map(([x, z]) => [x / QX, z / QX]);
    if (p.every(([x, z]) => x < x0 - MARGIN || x > x1 + MARGIN || z < z0 - MARGIN || z > z1 + MARGIN)) return;
    out.push(p.length);
    for (const [x, z] of p) out.push(Math.round((minE + x) * 10), Math.round((maxN - z) * 10));
  };
  for (const { pack: [index, at, length] } of meta.flatTiles.filter(t => !t.d)) {
    const pack = packs[index] ??= readFileSync(dir + version + '/' + index + '.pack');
    const b = gunzipSync(pack.subarray(at, at + length));
    decodeCmds(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), meta.size * QX - 1, (c) => {
      const role = meta.roles[meta.palette[c.ci][0]];
      if (!['path', 'track', 'footway', 'cycleway', 'road'].includes(role)) return;
      if (c.pts) add(c.pts);
      else if (c.rings && role === 'road') for (const r of c.rings) add([...r, r[0]]);
    });
  }
}
writeFileSync(target + '/osm-' + k + '.bin', new Uint8Array(Int32Array.from(out).buffer));
console.log(k, out.length);
