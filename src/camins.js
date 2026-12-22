// Camins de l'ICGC (Referencial Topogràfic Territorial) on OpenStreetMap no en té cap. Els genera scripts/atlas/camins.py.
//
// Fitxers de 15 × 15 km en UTM 31N, amb 25 blocs de 3 km. A cada municipi, cada bloc que toca el terme és una peça
// plana més, de detall (de lluny els camins ja s'han fos): es converteix a les mateixes ordres que la resta (flatgen) i passa pel mateix descodificador.
import cells from './camins-celles.json' with { type: 'json' };
import { encodeCmds, QX, STEP } from './flatgen.js';

const FOLDER = '/camins-v1/', CELL = 15000, BLOCK = 3000, SIDE = CELL / BLOCK, UNIT = 0.5;
// amplada (m) segons el tipus: 0 camí, 1 corriol
const WIDTH = [2.6, 1.4], ROLE = ['track', 'path'], LEVEL = 2;
export const CREDIT = 'Camins que falten a OpenStreetMap: adaptats del Referencial Topogràfic Territorial v1 (2024) de l’Institut Cartogràfic i Geològic de Catalunya (ICGC), CC BY 4.0 https://www.icgc.cat/ https://creativecommons.org/licenses/by/4.0/deed.ca';

const cellOf = (i, j) => Math.floor(i / SIDE) + '_' + Math.floor(j / SIDE);
const blockOf = (i, j) => (j % SIDE) * SIDE + i % SIDE;

// Un bloc és present si té el bit corresponent a la seva cel·la.
export function hasBlock(e, n, index = cells) {
  return !!(index[cellOf(e, n)] >> blockOf(e, n) & 1);
}

// Afegeix les peces i la paleta a una còpia de les metadades. Les originals es comparteixen entre municipis veïns.
export function withTracks(meta, index = cells) {
  const { atlas, bbox, muni, flatTiles, roles, palette, size } = meta;
  if (atlas?.crs !== 'EPSG:25831' || !flatTiles || !muni) return meta;
  const tiles = [], w = bbox.minE + muni[0], e = bbox.minE + muni[2], s = bbox.maxN - muni[3], n = bbox.maxN - muni[1];
  for (let j = Math.floor(s / BLOCK); j * BLOCK < n; j++) for (let i = Math.floor(w / BLOCK); i * BLOCK < e; i++) {
    if (!hasBlock(i, j, index)) continue;
    const x0 = Math.max(0, i * BLOCK - bbox.minE), z0 = Math.max(0, bbox.maxN - (j + 1) * BLOCK);
    const x1 = Math.min(size, (i + 1) * BLOCK - bbox.minE), z1 = Math.min(size, bbox.maxN - j * BLOCK);
    tiles.push({ f: 'camins/' + i + '_' + j, d: 1, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 + 3, bounds: [x0 - 3, z0 - 3, x1 + 3, z1 + 3] });
  }
  if (!tiles.length) return meta;
  const colors = palette.slice();
  for (const name of ROLE) if (colorOf(roles, colors, name) < 0) colors.push([roles.indexOf(name), 1]);
  if (colors.length > 256 || roles.indexOf('track') < 0 || roles.indexOf('path') < 0) return meta;
  return { ...meta, palette: colors, flatTiles: [...flatTiles, ...tiles], atlas: { ...atlas, credits: [...(atlas.credits || []), CREDIT] } };
}
const colorOf = (roles, palette, name) => palette.findIndex(([r, v]) => roles[r] === name && v === 1);

export const isTracks = (name) => name.startsWith('camins/');
export function tracksUrl(name) {
  const [i, j] = name.slice(7).split('_').map(Number);
  return FOLDER + cellOf(i, j) + '.bin';
}

// Línies d'un bloc: [{ kind, pts: [est, nord, …] en metres }]
// Capçalera: 25 mides (uint32). Línia: 2·punts + tipus, i diferències en zig-zag de mig metre des de l'origen de la cel·la.
export function readBlock(buffer, i, j) {
  const sizes = new Uint32Array(buffer, 0, SIDE * SIDE), k = blockOf(i, j), b = new Uint8Array(buffer);
  let p = sizes.byteLength;
  for (let q = 0; q < k; q++) p += sizes[q];
  const end = p + sizes[k], lines = [], ox = Math.floor(i / SIDE) * CELL, oy = Math.floor(j / SIDE) * CELL;
  if (end > b.length) throw new Error('Camins truncats');
  const next = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c > 127); return v; };
  const delta = () => { const v = next(); return v & 1 ? -(v + 1) / 2 : v / 2; };
  let x = 0, y = 0;
  while (p < end) {
    const head = next(), pts = [];
    for (let q = head >> 1; q > 0; q--) { x += delta(); y += delta(); pts.push(ox + x * UNIT, oy + y * UNIT); }
    lines.push({ kind: head & 1, pts });
  }
  return lines;
}

// Ordres de dibuix en les coordenades locals del municipi. Fora del quadrat no hi ha coordenades: la línia es talla.
export function trackCommands(buffer, name, { bbox, size, roles, palette }) {
  const [i, j] = name.slice(7).split('_').map(Number), cmds = [], grid = QX / STEP;
  const color = ROLE.map((role) => colorOf(roles, palette, role));
  for (const { kind, pts } of readBlock(buffer, i, j)) {
    let run = [];
    const flush = () => {
      if (run.length > 1) cmds.push({ t: 1, ci: color[kind], lvl: LEVEL, w: WIDTH[kind], caps: [1, 1], pts: run });
      run = [];
    };
    for (let q = 0; q < pts.length; q += 2) {
      const x = pts[q] - bbox.minE, z = bbox.maxN - pts[q + 1];
      if (x > 2 && z > 2 && x < size - 2 && z < size - 2) run.push([Math.round(x * grid) * STEP, Math.round(z * grid) * STEP]);
      else flush();
    }
    flush();
  }
  const out = encodeCmds(cmds);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}
