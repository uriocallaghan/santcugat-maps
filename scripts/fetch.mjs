// Descarrega les dades en brut: relleu 5 m (ICGC) i edificis/vies (OpenStreetMap).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import proj4 from 'proj4';
import { BBOX, RAW, osmBounds } from './config.mjs';

proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
await fs.mkdir(RAW, { recursive: true });

async function get(url, file, opts) {
  if (existsSync(file)) return console.log('  ja hi és', file.split('/').pop());
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(210000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = Buffer.from(await r.arrayBuffer());
      if (file.endsWith('.json')) {
        const osm = JSON.parse(data);
        if (osm.remark || !Array.isArray(osm.elements)) throw new Error(osm.remark || 'Dades OSM incompletes');
      } else if (file.endsWith('.asc') && !/^\s*ncols\s+\d+/i.test(data.toString('ascii', 0, 100))) {
        throw new Error('Relleu ARCGRID no vàlid');
      } else if (file.endsWith('.jpg') && data.readUInt16BE(0) !== 0xffd8) {
        throw new Error('Ortofoto JPEG no vàlida');
      }
      await fs.writeFile(file + '.tmp', data);
      await fs.rename(file + '.tmp', file);
      return console.log('  ok', file.split('/').pop());
    } catch (error) {
      if (i === 3) throw new Error("No s'ha pogut descarregar " + file, { cause: error });
      console.log('  error', error.message, 'reintentant…');
      await new Promise((s) => setTimeout(s, 3000 * (i + 1)));
    }
  }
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
const bb = osmBounds((p) => proj4('EPSG:25831', 'EPSG:4326', p));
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
// L'anàlisi de vegetació i parcel·les llegeix quatre quadrants de 4096 píxels, numerats des del nord-oest.
const half = (BBOX.maxE - BBOX.minE) / 2;
for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
  const west = BBOX.minE + x * half, north = BBOX.maxN - y * half;
  const query = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'ortofoto_color_vigent',
    STYLES: '', CRS: 'EPSG:25831', BBOX: [west, north - half, west + half, north].join(','),
    WIDTH: '4096', HEIGHT: '4096', FORMAT: 'image/jpeg',
  });
  await get('https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?' + query, RAW + `ortho_${x}_${y}.jpg`);
}
console.log('Fet.');
