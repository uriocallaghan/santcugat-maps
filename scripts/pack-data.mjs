// Prepara public/data per servir-lo lleuger:
//  - *.bin → *.bin.gz (gzip -9): el visor els descomprimeix amb DecompressionStream (la meitat de bytes)
//  - fx.webp → fx_r.webp (densitat d'arbres, sense pèrdua) + fx_gb.webp (relleu i oclusió, amb pèrdua): ~1 MB en comptes de ~2,3
// Ús: node scripts/pack-data.mjs  (després de data:build)
import fs from 'node:fs';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { OUT as D } from './config.mjs'; // (public/data, o OUT_DIR)
let a = 0, b = 0;
for (const f of fs.readdirSync(D).filter((f) => f.endsWith('.bin'))) {
  const raw = fs.readFileSync(D + f), gz = zlib.gzipSync(raw, { level: 9 });
  fs.writeFileSync(D + f + '.gz', gz);
  a += raw.length; b += gz.length;
}
console.log(`bin: ${(a / 1e6).toFixed(1)} MB → ${(b / 1e6).toFixed(1)} MB`);
const { data, info } = await sharp(D + 'fx.webp').raw().toBuffer({ resolveWithObject: true });
const n = info.width * info.height, c = info.channels;
const R = Buffer.alloc(n), GB = Buffer.alloc(n * 3);
for (let i = 0; i < n; i++) { R[i] = data[i * c]; GB[i * 3 + 1] = data[i * c + 1]; GB[i * 3 + 2] = data[i * c + 2]; }
await sharp(R, { raw: { width: info.width, height: info.height, channels: 1 } }).webp({ lossless: true, effort: 6 }).toFile(D + 'fx_r.webp');
await sharp(GB, { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ quality: 88, effort: 6 }).toFile(D + 'fx_gb.webp');
console.log('fx:', fs.statSync(D + 'fx_r.webp').size + fs.statSync(D + 'fx_gb.webp').size, 'bytes');
