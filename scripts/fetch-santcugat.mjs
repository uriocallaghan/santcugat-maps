// Dades obertes del geoportal de l'Ajuntament de Sant Cugat (geociutat.santcugat.cat), a data-raw/santcugat/:
//   pij_arbrat.json          inventari d'arbres (41.964 punts, EPSG:25831; WMS GetFeatureInfo amb filtre)
//   pij_ug_espaisverds.json  unitats de gestió d'espais verds (polígons, lon/lat) amb la categoria
//   pij_fonts.json, mob_elements_reductors_edicio.json  fonts i reductors de velocitat
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { RAW } from './config.mjs';
const B = 'https://geociutat.santcugat.cat/apps/giscube-admin';
const DIR = RAW + 'santcugat/';
await fs.mkdir(DIR, { recursive: true });
const get = async (file, url) => {
  if (existsSync(DIR + file)) { console.log('ja hi és', file); return; }
  const r = await fetch(url, { headers: { 'User-Agent': 'map-builder/1.0' } });
  if (!r.ok) throw new Error(file + ' ' + r.status);
  await fs.writeFile(DIR + file, Buffer.from(await r.arrayBuffer()));
  console.log('ok', file);
};
for (const n of ['pij_ug_espaisverds', 'pij_fonts', 'mob_elements_reductors_edicio']) await get(n + '.json', `${B}/layerserver/geojsonlayers/${n}`);
await get('pij_arbrat.json', `${B}/qgisserver/services/pij_arbrat?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&LAYERS=pij_arbrat&QUERY_LAYERS=pij_arbrat&CRS=EPSG:25831&BBOX=415000,4586000,428000,4597000&WIDTH=1300&HEIGHT=1100&I=1&J=1&FILTER=${encodeURIComponent('pij_arbrat:"id" > 0')}&FEATURE_COUNT=200000&INFO_FORMAT=application/json&WITH_GEOMETRY=true`);
