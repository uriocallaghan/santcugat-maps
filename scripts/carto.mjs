// Extreu de la base topogràfica municipal 1:500 (data-raw/santcugat-carto/carto_sc.gpkg, del núvol públic de
// l'Ajuntament) els elements puntuals i lineals que fa servir el mapa, a data-raw/santcugat/carto.json:
//   points: { nom: [[x, z, rotació], …] }   (x, z locals en metres; rotació en graus tal com ve)
//   lines:  { nom: [[[x, z], …], …] }
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { BBOX, RAW } from './config.mjs';
const db = new DatabaseSync(RAW + 'santcugat-carto/carto_sc.gpkg', { readOnly: true });
const POINTS = ['Arbre', 'Fanals_Bacul', 'Fanals_Columna', 'Fanals_Paret', 'Fanals_Terra', 'Fanals_DobleBacul', 'Fanals_Quadrat', 'Paperera', 'Pilona', 'SenyalTransit', 'Semafor', 'Font', 'Hidrant', 'Embornal', 'RegClavegueram_Rodo', 'Bustia', 'ParadaBus',
  'Fletxa', 'Fletxa_Dreta', 'Fletxa_Esquerra', 'Fletxa_RectaDreta', 'Fletxa_RectaEsquerra', 'Fletxa_Bidireccional', 'Fletxa_Tridireccional', 'CediuPas', 'Stop', 'Bici', 'LimitVelocitat30',
  'ContenidorRebuig', 'ContenidorRebuig2', 'ContenidorVidre', 'ContenidorOrganic', 'ContenidorOrganic2', 'ContenidorEnvasos', 'ContenidorPaper', 'ContenidorPaper2', 'ContenidorRoba', 'PalElecFusta', 'TorreElectrica_Gran', 'TorreElectrica_Mitjana'];
const LINES = ['Banc_Linia', 'MarquesinaBus', 'ParterreGespa', 'Jardinera_Linia'];
const L = (x, y) => [+(x - BBOX.minE).toFixed(2), +(BBOX.maxN - y).toFixed(2)];
// GeoPackage: capçalera 'GP', versió, flags (bits 1–3: mida de l'envolupant), srs; després WKB
function wkb(buf) {
  const env = [0, 32, 48, 48, 64][(buf[3] >> 1) & 7];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 8 + env;
  const read = () => {
    const le = dv.getUint8(o) === 1; o += 1;
    const t = dv.getUint32(o, le); o += 4;
    const base = t % 1000, dim = t >= 3000 ? 4 : t >= 1000 ? 3 : 2;
    const pt = () => { const p = L(dv.getFloat64(o, le), dv.getFloat64(o + 8, le)); o += 8 * dim; return p; };
    const ring = () => { const n = dv.getUint32(o, le); o += 4; return Array.from({ length: n }, pt); };
    if (base === 1) return [[pt()]];
    if (base === 2) return [ring()];
    if (base === 3) { const n = dv.getUint32(o, le); o += 4; return Array.from({ length: n }, ring); }
    const n = dv.getUint32(o, le); o += 4;
    const out = []; for (let i = 0; i < n; i++) out.push(...read());
    return out;
  };
  return read();
}
const out = { points: {}, lines: {} };
for (const n of POINTS) {
  out.points[n] = db.prepare('select geom, rotation from "02_carto_punts" where fea_name = ?').all(n).map((r) => { const p = wkb(r.geom)[0][0]; return [p[0], p[1], +(+r.rotation || 0).toFixed(1)]; });
  console.log(n, out.points[n].length);
}
for (const n of LINES) {
  out.lines[n] = db.prepare('select geom from "03_carto_linies" where fea_name = ?').all(n).flatMap((r) => wkb(r.geom));
  console.log(n, out.lines[n].length);
}
fs.writeFileSync(RAW + 'santcugat/carto.json', JSON.stringify(out));

// Carrers reals → data-raw/santcugat/carto_streets.json
//   polys: { nom: [[anell exterior, forats…], …] }  voreres, illes, passos de vianants i franges pintades
//   lines: { nom: [[[x, z], …], …] }                línies pintades i vorades
const SP = ['Vorera', 'Vorera_Parterre', 'Vorera_Plaça', 'Vorera_CarrilBici', 'Vorera_Terra', 'Vorera_Escala', 'IllaUrbana', 'Illa_espai_verd', 'Espai_verd', 'Espai_natural_Collserola', 'Espai_natural_Galliners', 'Espai_torrent_riera',
  'Carrer_Vianantitzat', 'Calçada', 'Calçada_a_nivell', 'PasVianantsFranges', 'FranjaPinturaBlanca', 'FranjaPinturaGroga', 'LiniaDetencio', 'Escocell'];
const SL = ['LiniaBlancaCont', 'LiniaBlancaDiscont', 'LiniaGrogaCont', 'LiniaGrogaDiscont', 'LiniaVerdaCont', 'LiniaVerdaDiscont', 'LiniaBlavaCont', 'Vorada', 'VoradaGual', 'VoradaPasVianants'];
// polígon: [anells]; multipolígon: diversos polígons; les corbes (6 elements) es descarten
function wkbPolys(buf) {
  const env = [0, 32, 48, 48, 64][(buf[3] >> 1) & 7];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 8 + env;
  const read = () => {
    const le = dv.getUint8(o) === 1; o += 1;
    const t = dv.getUint32(o, le); o += 4;
    const base = t % 1000, dim = t >= 3000 ? 4 : t >= 1000 ? 3 : 2;
    const pt = () => { const p = L(dv.getFloat64(o, le), dv.getFloat64(o + 8, le)); o += 8 * dim; return p; };
    const ring = () => { const n = dv.getUint32(o, le); o += 4; return Array.from({ length: n }, pt); };
    if (base === 3) { const n = dv.getUint32(o, le); o += 4; return [Array.from({ length: n }, ring)]; }
    if (base === 6 || base === 7) { const n = dv.getUint32(o, le); o += 4; const r = []; for (let i = 0; i < n; i++) r.push(...read()); return r; }
    throw new Error('tipus ' + t);
  };
  try { return read(); } catch { return []; }
}
const st = { polys: {}, lines: {} };
for (const n of SP) {
  st.polys[n] = db.prepare('select geom from "04_carto_poligons" where fea_name = ?').all(n).flatMap((r) => wkbPolys(r.geom)).filter((pl) => pl.length && pl[0].length > 3);
  console.log(n, st.polys[n].length);
}
for (const n of SL) {
  st.lines[n] = db.prepare('select geom from "03_carto_linies" where fea_name = ?').all(n).flatMap((r) => wkb(r.geom)).filter((l) => l.length > 1);
  console.log(n, st.lines[n].length);
}
fs.writeFileSync(RAW + 'santcugat/carto_streets.json', JSON.stringify(st));

