// Àrea de treball en UTM 31N (EPSG:25831), metres.
// Quadrat de 12 km que cobreix Sant Cugat, Valldoreix, la Floresta, Mira-sol i la carena de Collserola fins al Tibidabo.
export const BBOX = { minE: 416500, minN: 4584500, maxE: 428500, maxN: 4596500 };
export const SIZE = BBOX.maxE - BBOX.minE; // 12000 m

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const RAW = fileURLToPath(new URL('../data-raw/', import.meta.url));
// OUT_DIR: una altra carpeta de sortida (per provar sense trepitjar public/data)
export const OUT = process.env.OUT_DIR ? join(process.env.OUT_DIR, '/') : fileURLToPath(new URL('../public/data/', import.meta.url));


// Caixa WGS84 per a Overpass. Els extrems no cauen tots a la mateixa diagonal de la quadrícula UTM.
export function osmBounds(project) {
  const corners = [BBOX.minE, BBOX.maxE].flatMap((e) => [BBOX.minN, BBOX.maxN].map((n) => project([e, n])));
  const lon = corners.map((p) => p[0]), lat = corners.map((p) => p[1]);
  return [Math.min(...lat), Math.min(...lon), Math.max(...lat), Math.max(...lon)].join(',');
}

// Quantització de les coordenades X/Z de tota la geometria (carrers, edificis, cobertes): passos de 500 m / 65536 =
// 7,6 mm. Cada vèrtex guarda la peça de 500 m on cau (1 byte per eix) i la posició dins la peça (16 bits).
// (Abans eren 16 bits sobre els 12 km: passos de 18 cm, i res no quedava recte.)
export const QTILE = 500;
export const QX = 65536 / QTILE;
export const QMAX = Math.ceil(SIZE / QTILE) * 65536 - 1;
export const qvx = (v) => Math.min(QMAX, Math.max(0, Math.round(v * QX)));
