import sharp from 'sharp';
import { existsSync, readFileSync, writeFileSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { halfH } from '../../src/tile-window.js';
import { elevationPixels } from '../../src/elevation.js';

export async function compactHeight(meta, output) {
  const path = join(output, 'grid.bin');
  if (!existsSync(path)) return;
  const raw = readFileSync(path);
  unlinkSync(path);
  const side = Math.sqrt(raw.length / 4);
  const compressed = gzipSync(raw, { level: 9 });
  const original = join(output, 'height.webp');
  if (compressed.length >= statSync(original).size) return;
  const reference = await sharp(original).raw().toBuffer();
  const grid = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  if (!reference.equals(elevationPixels(grid, side, meta.px / 2, meta.size, false))) return;
  meta.atlas.grid = side;
  writeFileSync(path + '.gz', compressed);
  unlinkSync(original);
}

// La capa R continua sent exacta a tot el terme. Per a G/B fem servir la
// font sense pèrdua i incloem una vista general al peu del retall perquè
// fins i tot un salt de càmera tingui cobertura durant la descàrrega.
export async function focusTexture(meta, original, output, view, aspect) {
  if (!original) return;
  const px = meta.px, scale = px / meta.size;
  const pad = Math.max(64, Math.ceil(320 * scale));
  const hh = halfH * view.h * scale;
  const left = Math.max(0, Math.floor(view.x * scale - hh * aspect) - pad);
  const top = Math.max(0, Math.floor(view.z * scale - hh) - pad);
  const width = Math.min(px, Math.ceil(view.x * scale + hh * aspect) + pad) - left;
  const height = Math.min(px, Math.ceil(view.z * scale + hh) + pad) - top;
  if (width * height > px * px * 0.52) return;
  const data = await sharp(join(original, 'fx.webp')).removeAlpha().raw().toBuffer();
  if (data.length !== px * px * 3) throw Error('Mida de textura incorrecta');
  for (let i = 0; i < data.length; i += 3) data[i] = 0;
  const raw = { width: px, height: px, channels: 3 };
  const small = Math.min(width, 128);
  const overview = await sharp(data, { raw }).resize(small, small).raw().toBuffer();
  // Aïlla la finestra de les vores negres del resum en codificar blocs WebP.
  const base = Math.ceil(height / 16) * 16 + 16;
  const combined = Buffer.alloc(width * (base + small) * 3);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * px + left) * 3;
    data.copy(combined, y * width * 3, start, start + width * 3);
  }
  for (let y = height; y < base; y++) {
    combined.copy(combined, y * width * 3, (height - 1) * width * 3, height * width * 3);
  }
  for (let y = 0; y < small; y++) overview.copy(combined, (base + y) * width * 3, y * small * 3, (y + 1) * small * 3);
  const focus = await sharp(combined, { raw: { width, height: base + small, channels: 3 } })
    .webp({ quality: 93, effort: 4 }).toBuffer();
  if (focus.length > statSync(join(output, 'fx_gb.webp')).size * 0.65) return;
  // Compara G/B amb la font abans de permetre que substitueixin el mapa sencer.
  const reference = await sharp(join(output, 'fx_gb.webp'))
    .extract({ left, top, width, height }).raw().toBuffer();
  const candidate = await sharp(focus).extract({ left: 0, top: 0, width, height }).raw().toBuffer();
  let previous = 0, next = 0;
  for (let i = 0; i < reference.length; i++) {
    if (i % 3 === 0) continue;
    previous += (combined[i] - reference[i]) ** 2;
    next += (combined[i] - candidate[i]) ** 2;
  }
  if (next > previous) return;
  writeFileSync(join(output, 'focus.webp'), focus);
  meta.atlas.focus = { left, top, width, height, small };
}
