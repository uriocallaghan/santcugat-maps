import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// L'atles executa cada compilació en un procés amb dades i sortida pròpies.
export const JOB = process.env.ATLAS_JOB ? JSON.parse(readFileSync(process.env.ATLAS_JOB, 'utf8')) : null;
// Quadrat de 12 km que cobreix Sant Cugat, Valldoreix, la Floresta, Mira-sol i la carena de Collserola fins al Tibidabo.
export const BBOX = JOB?.bbox ?? { minE: 416500, minN: 4584500, maxE: 428500, maxN: 4596500 };
export const SIZE = BBOX.maxE - BBOX.minE;
if (JOB && (!process.env.OUT_DIR || SIZE !== BBOX.maxN - BBOX.minN || SIZE <= 0 || SIZE > 64000 || SIZE % 1000)) {
  throw new Error('Cal OUT_DIR i un quadrat mètric en múltiples d’1 km, fins a 64 km');
}
export const CRS = JOB?.crs ?? 'EPSG:25831';
export const RAW = JOB ? dirname(resolve(process.env.ATLAS_JOB)) + sep : fileURLToPath(new URL('../data-raw/', import.meta.url));

// OUT_DIR: una altra carpeta de sortida (per provar sense trepitjar public/data)
export const OUT = process.env.OUT_DIR ? resolve(process.env.OUT_DIR) + sep : fileURLToPath(new URL('../public/data/', import.meta.url));


// Quantització de les coordenades X/Z de tota la geometria (carrers, edificis, cobertes): passos de 500 m / 65536 =
// 7,6 mm. Cada vèrtex guarda la peça de 500 m on cau (1 byte per eix) i la posició dins la peça (16 bits).
// (Abans eren 16 bits sobre els 12 km: passos de 18 cm, i res no quedava recte.)
export const QTILE = 500;
export const QX = 65536 / QTILE;
export const QMAX = Math.ceil(SIZE / QTILE) * 65536 - 1;
export const qvx = (v) => Math.min(QMAX, Math.max(0, Math.round(v * QX)));
