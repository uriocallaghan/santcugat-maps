// Descarrega les dades en brut: relleu 5 m (ICGC) i edificis/vies (OpenStreetMap).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import proj4 from 'proj4';
import { BBOX, RAW } from './config.mjs';

proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
await fs.mkdir(RAW, { recursive: true });

async function get(url, file, opts) {
  if (existsSync(file)) return console.log('  ja hi és', file.split('/').pop());
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, opts);
    const ct = r.headers.get('content-type') || '';
    if (r.ok && !ct.includes('xml')) {
      await fs.writeFile(file, Buffer.from(await r.arrayBuffer()));
      return console.log('  ok', file.split('/').pop());
    }
    console.log('  error', r.status, 'reintentant…');
    await new Promise((s) => setTimeout(s, 3000 * (i + 1)));
  }
  throw new Error('No s\'ha pogut descarregar ' + url);
}

// 1) Relleu: MET 5 m de l'ICGC via WCS (ARC/INFO ASCII grid)
console.log('Relleu (ICGC MET5)…');
const pad = 10;
const w = (BBOX.maxE - BBOX.minE) / 5 + 2 * pad, h = (BBOX.maxN - BBOX.minN) / 5 + 2 * pad;
await get(
  `https://geoserveis.icgc.cat/icc_mdt/wcs/service?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&COVERAGE=icc:met` /* el servidor hi afegeix el '5' (icc:met5) */ +
    `&CRS=EPSG:25831&BBOX=${BBOX.minE - pad * 5},${BBOX.minN - pad * 5},${BBOX.maxE + pad * 5},${BBOX.maxN + pad * 5}` +
    `&WIDTH=${w}&HEIGHT=${h}&FORMAT=ARCGRID&INTERPOLATION=bilinear`,
  RAW + 'dem.asc'
);

// 2) OpenStreetMap: edificis, vies, arbres i llocs
console.log('OpenStreetMap (Overpass)…');
const [w0, s0] = proj4('EPSG:25831', 'EPSG:4326', [BBOX.minE, BBOX.minN]);
const [e1, n1] = proj4('EPSG:25831', 'EPSG:4326', [BBOX.maxE, BBOX.maxN]);
const bb = `${s0},${w0},${n1},${e1}`;
const q = `[out:json][timeout:180];
(
  way["building"](${bb});
  relation["building"](${bb});
  way["highway"~"motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian"](${bb});
  way["railway"="rail"](${bb});
);
out geom;`;
await get('https://overpass-api.de/api/interpreter', RAW + 'osm.json', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'sant-cugat-3d-map/0.1' },
  body: 'data=' + encodeURIComponent(q),
});
console.log('Fet.');
