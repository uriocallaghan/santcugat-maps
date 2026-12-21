import { excludedPool } from '../src/pools.js';
import { downhillCorners, partyWalls, railGauge, portWidth } from './urban.mjs';
import { measurePlanes, measureRoofs } from './lidar.mjs';
import { packMesh } from './pack-mesh.mjs';
// Reconstrucció zenital estilitzada a partir de dades (sense fotografia):
//   public/data/cover.webp   color base del sòl (usos del sòl d'OSM), 4 m/px
//   public/data/fx.png       R = densitat d'arbres, G = ombrejat del relleu, B = aigua
//   public/data/f_*, d_*.bin carrers, voreres, vies, pistes, piscines (triangles 2D amb color), en peces (scripts/flattiles.mjs)
//   public/data/b_x_z.bin    edificis amb teulades a quatre aigües (3D, amb color), en peces de 2 km
//   public/data/r_x_z.bin    detall de cobertes per a la vista de prop (scripts/roofs.mjs), en peces d'1 km
//   public/data/meta.json
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import proj4 from 'proj4';
import earcut from 'earcut';
import { MeshoptEncoder } from 'meshoptimizer';
await MeshoptEncoder.ready;
import { BBOX, SIZE, RAW, OUT, QX, QMAX, qvx, JOB, CRS } from './config.mjs';
import { parseCatastro, parseParcels } from './catastro.mjs';
import { analyseParcels, parcelFences } from './parcels.mjs';
import { streetSurfaces, realSurfaces, offsetRing, cleanRing as cleanRingC, asphaltClipper, cleanPoly } from './streets.mjs';
import { createGen, encodeCmds, angQ, STEP as CSTEP } from '../src/flatgen.js';
import { clipLine } from './clip-line.mjs';
import { cmdTiles } from './flattiles.mjs';
import { building, encodeBld, packBldTile } from '../src/bldgen.js';
import { createRoofDetail, insetRing, unionPolys, insideRing } from './roofs.mjs';
import { roofDirections } from './roofdir.mjs';

proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
const toUTM = proj4('EPSG:4326', CRS).forward;
await fs.mkdir(OUT, { recursive: true });

const PX = Math.min(4096, SIZE / 4);
const RES = SIZE / PX; // el detall vectorial és independent de la resolució del sòl
const load = async (n) => (existsSync(RAW + n) ? JSON.parse(await fs.readFile(RAW + n, 'utf8')).elements : []);
const els = JOB ? await load('osm.json') : [
  ...(await load('osm_full.json')), // polígons grans sencers (sense retallar): han d'anar primer
  ...(await load('osm.json')),
  ...(await load('osm_landuse.json')),
  ...(await load('osm_natural.json')),
  ...(await load('osm_leisure.json')),
  ...(await load('osm_water.json')),
  ...(await load('osm_trees.json')),
  ...(await load('osm_paths.json')),
  ...(await load('osm_lamps.json')), // fanals reals (highway=street_lamp)
  ...(await load('osm_nodes.json')), // passos de vianants, semàfors, stops i cediu el pas
  ...(await load('osm_barriers.json')), // bardisses, murs i reixes; illetes de trànsit
  ...(await load('osm_railx.json')), // andanes, estacions, topalls
  ...(await load('osm_furniture.json')), // bancs, papereres, contenidors, parades de bus, pilones
];
// dades obertes de l'Ajuntament (scripts/fetch-santcugat.mjs): arbres inventariats i espais verds
const loadGJ = async (n) => (existsSync(RAW + 'santcugat/' + n) ? JSON.parse(await fs.readFile(RAW + 'santcugat/' + n, 'utf8')).features : []);
const MUNI_TREES_RAW = await loadGJ('pij_arbrat.json');
const MUNI_GREEN_RAW = await loadGJ('pij_ug_espaisverds.json');
// base topogràfica municipal 1:500 (scripts/carto.mjs): fanals, arbres, mobiliari, tapes i fletxes pintades, on són de debò
const CARTO = existsSync(RAW + 'santcugat/carto.json') ? JSON.parse(await fs.readFile(RAW + 'santcugat/carto.json', 'utf8')) : null;
const cpCache = new Map();
const CP = (n) => {
  // sense repetits (a 30 cm): a la base municipal la meitat dels pals elèctrics i uns quants fanals hi són dues vegades
  if (!cpCache.has(n)) { const seenP = new Set(); cpCache.set(n, (CARTO?.points[n] || []).filter((q) => { const k = Math.round(q[0] / 0.3) + ',' + Math.round(q[1] / 0.3); if (seenP.has(k)) return false; seenP.add(k); return true; })); }
  return cpCache.get(n);
};
// carrers reals de la mateixa base: voreres, illes, passos de vianants i línies pintades (STREETS=0 els desactiva)
const STREETS = CARTO && process.env.STREETS !== '0' && existsSync(RAW + 'santcugat/carto_streets.json') ? JSON.parse(await fs.readFile(RAW + 'santcugat/carto_streets.json', 'utf8')) : null;
const SPo = (n) => STREETS?.polys[n] || [], SLi = (n) => STREETS?.lines[n] || [];
const REAL_LAMPS = CARTO ? ['Fanals_Bacul', 'Fanals_DobleBacul', 'Fanals_Columna', 'Fanals_Quadrat', 'Fanals_Paret', 'Fanals_Terra'].flatMap((n) => CP(n).map((q) => [q[0], q[1], n.slice(7)])) : null;
const LAMP_PTS = [];
const FLAT_TILES = []; // peces de la capa plana (map.json) // [x, z, força] de cada fanal (reals i col·locats)
// elimina duplicats (mateix element en diverses consultes)
const seen = new Set();
const elements = els.filter((e) => { const k = e.type + e.id; if (seen.has(k)) return false; seen.add(k); return true; });
console.log(elements.length, 'elements OSM');

// coordenades locals: x = est (m des de minE), z = sud (m des de maxN)
const P = (pt) => { const [e, n] = toUTM([pt.lon, pt.lat]); return [e - BBOX.minE, BBOX.maxN - n]; };

// ---------- geometria ----------
const key = (p) => p[0].toFixed(2) + ',' + p[1].toFixed(2);
function stitch(ways) {
  // uneix trams de relacions multipolígon en anells tancats
  const rings = [], open = ways.map((w) => w.slice());
  while (open.length) {
    let ring = open.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 5000) {
      const end = key(ring[ring.length - 1]);
      const i = open.findIndex((w) => key(w[0]) === end || key(w[w.length - 1]) === end);
      if (i < 0) break;
      const w = open.splice(i, 1)[0];
      ring = ring.concat(key(w[0]) === end ? w.slice(1) : w.reverse().slice(1));
    }
    if (ring.length > 2) rings.push(ring);
  }
  return rings;
}
// retorna [{outer, inners}] o null. Les geometries retallades al bbox poden tenir punts nuls.
// Quan un anell surt de l'àrea, enlloc de tallar recte el fem passar per fora, resseguint el marc
const M = 300;
function perim(p) {
  const x = Math.min(Math.max(p[0], -M), SIZE + M), z = Math.min(Math.max(p[1], -M), SIZE + M), W = SIZE + 2 * M;
  const d = [z + M, SIZE + M - x, SIZE + M - z, x + M]; // distància a cada costat: dalt, dreta, baix, esquerra
  const side = d.indexOf(Math.min(...d));
  return [0 * W + (x + M), 1 * W + (z + M), 2 * W + (SIZE + M - x), 3 * W + (SIZE + M - z)][side];
}
const CORNERS = [[SIZE + M, -M], [SIZE + M, SIZE + M], [-M, SIZE + M], [-M, -M]]; // en acabar cada costat
function bridge(a, b) {
  const W = SIZE + 2 * M, T = 4 * W;
  const ta = perim(a), tb = perim(b);
  let fwd = (tb - ta + T) % T;
  const out = [];
  if (fwd <= T / 2) {
    for (let k = 1; k <= 4; k++) { const c = k * W; if (((c - ta + T) % T) < fwd && ((c - ta + T) % T) > 0) out.push(CORNERS[(k - 1) % 4]); }
    out.sort((p, q) => ((perim(p) - ta + T) % T) - ((perim(q) - ta + T) % T));
  } else {
    const back = T - fwd;
    for (let k = 0; k < 4; k++) { const c = k * W; if (((ta - c + T) % T) < back && ((ta - c + T) % T) > 0) out.push(CORNERS[(k + 3) % 4]); }
    out.sort((p, q) => ((ta - perim(p) + T) % T) - ((ta - perim(q) + T) % T));
  }
  return out;
}
const outside = (p) => p[0] < 0 || p[1] < 0 || p[0] > SIZE || p[1] > SIZE;
function joinGaps(geom) {
  // geometria amb nuls → punts, unint els trams per fora del marc
  const out = []; let gap = false;
  for (const pt of geom) {
    if (!pt) { gap = true; continue; }
    const q = P(pt);
    if (gap && out.length) out.push(...bridge(out[out.length - 1], q));
    out.push(q); gap = false;
  }
  return out;
}
const closeRing = (r) => {
  if (r.length < 3 || key(r[0]) === key(r[r.length - 1])) return r;
  const a = r[r.length - 1], b = r[0];
  return outside(a) || outside(b) ? [...r, ...bridge(a, b), r[0]] : [...r, r[0]];
};
function polygons(el) {
  if (el.type === 'way' && el.geometry?.length > 3) {
    const raw = el.geometry;
    const a = raw[0], b = raw[raw.length - 1];
    const closed = !a || !b || (a.lat === b.lat && a.lon === b.lon);
    if (!closed) return null;
    const g = joinGaps(raw);
    if (g.length < 3) return null;
    return [{ outer: closeRing(g), inners: [] }];
  }
  if (el.type === 'relation' && el.members) {
    const pieces = (role) => el.members
      .filter((m) => (role === 'inner' ? m.role === 'inner' : m.role !== 'inner') && m.geometry?.length > 1)
      .map((m) => joinGaps(m.geometry)).filter((g) => g.length > 1);
    const outs = stitch(pieces('outer')).map(closeRing);
    const ins = stitch(pieces('inner')).map(closeRing);
    if (!outs.length) return null;
    // assigna cada forat a l'anell exterior que el conté
    const res = outs.map((o) => ({ outer: o, inners: [] }));
    for (const h of ins) {
      const o = res.find((r) => inside(h[0], r.outer)) || res[0];
      o.inners.push(h);
    }
    return res;
  }
  return null;
}
function splitNull(geom) {
  const out = []; let cur = [];
  for (const pt of geom) { if (pt) cur.push(P(pt)); else { if (cur.length > 1) out.push(cur); cur = []; } }
  if (cur.length > 1) out.push(cur);
  return out;
}
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const lineOf = (el) => (el.type === 'way' && el.geometry?.length > 1 ? el.geometry.filter(Boolean).map(P) : null);
const linesOf = (el) => (el.type === 'way' && el.geometry?.length > 1 ? splitNull(el.geometry) : []);
function area(r) {
  let a = 0;
  for (let k = 0, j = r.length - 1; k < r.length; j = k++) a += (r[j][0] - r[k][0]) * (r[j][1] + r[k][1]);
  return a / 2;
}
function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}
function osmHeight(t, a, id) {
  const r = hash(id);
  if (t.height) { const v = parseFloat(t.height); if (v > 0) return v; }
  if (t['building:levels']) { const l = parseFloat(t['building:levels']); if (l > 0) return l * 3 + 0.5; }
  const b = t.building;
  if (['roof', 'carport', 'canopy'].includes(b)) return 3.5;
  if (['shed', 'garage', 'garages', 'hut', 'kiosk', 'service', 'ruins'].includes(b)) return 3;
  if (['house', 'detached', 'semidetached_house', 'bungalow', 'farm', 'terrace'].includes(b)) return 6.5;
  if (['industrial', 'warehouse', 'manufacture', 'retail', 'commercial', 'supermarket'].includes(b)) return 8 + r * 3;
  if (b === 'apartments') return 12.5 + Math.floor(r * 3) * 3;
  if (a < 60) return 3.5;
  if (a < 220) return 6.5;
  return 9.5 + Math.floor(r * 2) * 3;
}
// quadrilàter (traient vèrtexs gairebé alineats)
function cleanQuad(ring) {
  const ids = [], n = ring.length;
  for (let k = 0; k < n; k++) {
    const a = ring[(k - 1 + n) % n], b = ring[k], c2 = ring[(k + 1) % n];
    const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c2[0] - b[0], c2[1] - b[1]];
    const cr = (d1[0] * d2[1] - d1[1] * d2[0]) / ((Math.hypot(...d1) * Math.hypot(...d2)) || 1);
    if (Math.abs(cr) > 0.26) ids.push(k);
  }
  if (ids.length !== 4) return null;
  const pts = ids.map((k) => ring[k]);
  if (Math.abs(area(pts)) < 0.85 * Math.abs(area(ring))) return null;
  // un vèrtex que gira menys de 15° no compta com a cantonada, però pot quedar a més d'un metre del costat del
  // quadrilàter: la teulada (que es fa sobre el quadrilàter) deixava una escletxa o un voladís de més
  for (let k = 0; k < n; k++) {
    if (ids.includes(k)) continue;
    const p = ring[k]; let d = 1e9;
    for (let j = 0; j < 4; j++) {
      const A = pts[j], B = pts[(j + 1) % 4], ex = B[0] - A[0], ez = B[1] - A[1];
      const t = Math.max(0, Math.min(1, ((p[0] - A[0]) * ex + (p[1] - A[1]) * ez) / (ex * ex + ez * ez || 1)));
      d = Math.min(d, Math.hypot(p[0] - A[0] - ex * t, p[1] - A[1] - ez * t));
    }
    if (d > 0.25) return null;
  }
  return { pts, ids };
}
function obb(ring) {
  let best = null;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!L) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    let mn = [1e9, 1e9], mx = [-1e9, -1e9];
    for (const p of ring) { const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux; mn = [Math.min(mn[0], u), Math.min(mn[1], v)]; mx = [Math.max(mx[0], u), Math.max(mx[1], v)]; }
    const dims = [mx[0] - mn[0], mx[1] - mn[1]];
    if (!best || dims[0] * dims[1] < best[0] * best[1]) best = dims;
  }
  return best || [1, 1];
}
function starShaped(ring, c) {
  let sign = 0;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length];
    const cr = (a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0]);
    if (Math.abs(cr) < 1e-6) continue;
    if (!sign) sign = Math.sign(cr); else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}
const bbOf = (r) => r.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [1e9, 1e9, -1e9, -1e9]);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// ---------- 0) edificis: cadastre (volums amb plantes reals) + OSM on el cadastre no arriba ----------
// L'atles conserva tots els anells (illes i forats) amb la regla parell-senar.
console.log('Terme municipal…');
async function boundary() {
  if (JOB) {
    const rings = JSON.parse(await fs.readFile(RAW + 'boundary.json', 'utf8'));
    return rings.map((ring) => ring.map(([e, n]) => [e - BBOX.minE, BBOX.maxN - n]));
  }
  const muniEl = JSON.parse(await fs.readFile(RAW + 'osm_muni.json', 'utf8')).elements[0];
  return stitch(muniEl.members.filter((m) => m.role === 'outer' && m.geometry?.length > 1).map((m) => m.geometry.map(P))).map(closeRing);
}
const MUNI = await boundary();
const muniBuf = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}"><rect width="100%" height="100%" fill="#000"/><path fill="#fff" fill-rule="evenodd" d="${MUNI.map((r) => 'M' + r.map((p) => (p[0] / RES).toFixed(1) + ' ' + (p[1] / RES).toFixed(1)).join('L') + 'Z').join('')}"/></svg>`), { limitInputPixels: false })
  .removeAlpha().extractChannel(0).raw().toBuffer();
const inMuni = (x, z, pad = 0) => {
  for (const [dx, dz] of pad ? [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]] : [[0, 0]]) {
    const c = Math.floor((x + dx) / RES), r = Math.floor((z + dz) / RES);
    if (c >= 0 && r >= 0 && c < PX && r < PX && muniBuf[r * PX + c] > 127) return true;
  }
  return false;
};
let mb = [1e9, 1e9, -1e9, -1e9];
for (const r of MUNI) for (const [x, z] of r) mb = [Math.min(mb[0], x), Math.min(mb[1], z), Math.max(mb[2], x), Math.max(mb[3], z)];
mb = [Math.max(0, mb[0]), Math.max(0, mb[1]), Math.min(SIZE, mb[2]), Math.min(SIZE, mb[3])];
// (la màscara del visor es desa més avall, quan ja se sap quins edifici es conserven: «màscara suau per al visor»)
console.log('  extensió', mb.map((v) => Math.round(v)).join(', '));

console.log('Cadastre…');
const cat = await parseCatastro();
{
  // volums repetits exactament (mateixos vèrtexs i plantes): un de sol, o les dues cobertes es barallen
  const seenPart = new Set(), n0 = cat.parts.length;
  cat.parts = cat.parts.filter((q) => { const k = q[1] + '|' + q[2][0].map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).sort().join(';'); if (seenPart.has(k)) return false; seenPart.add(k); return true; });
  if (n0 !== cat.parts.length) console.log(`  ${n0 - cat.parts.length} volums del cadastre repetits`);
}
const CELL = 20;
const occ = new Set();
const cellOf = (x, z) => Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
const centroid = (r) => r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]);
const openRing = (r) => (r.length > 1 && key(r[0]) === key(r[r.length - 1]) ? r.slice(0, -1) : r);
let BLD = []; // { outer, holes, h, use, floors, id }
for (const [use, floors, poly, cond, ref] of cat.parts) {
  const outer = openRing(poly[0]);
  if (outer.length < 3) continue;
  for (const p of outer) occ.add(cellOf(p[0], p[1]));
  const c = centroid(outer);
  occ.add(cellOf(c[0], c[1]));
  // Descartem errors de 50 o 100 plantes en casetes petites sense retallar les torres urbanes.
  const invalidTower = floors >= 40 && (!JOB || Math.abs(area(outer)) < 80);
  const f = invalidTower ? 1 : Math.min(floors, JOB ? 130 : 30);
  BLD.push({ outer, holes: poly.slice(1).map(openRing).filter((h) => h.length > 2), floors: f, h: use === 3 && f === 1 ? 7 : f * 3 + 0.5, use, cond: cond || 0, ref, id: Math.floor(c[0] / 14) + '_' + Math.floor(c[1] / 14) });
}
BLD = BLD.filter((b) => inMuni(...centroid(b.outer)));
const nCat = BLD.length;
const writeMask = async () => {
  // màscara suau per al visor (8 m/px). Els edificis que es conserven (centre dins del terme) hi entren sencers, amb
  // uns 8 m al voltant: abans la vora del terme en tallava algun pel mig i el fonia amb el fons.
  const mk = Buffer.from(muniBuf);
  let nEdge = 0;
  for (const b of BLD) {
    const bb = bbOf(b.outer);
    if (inMuni(bb[0] - 8, bb[1] - 8) && inMuni(bb[2] + 8, bb[1] - 8) && inMuni(bb[0] - 8, bb[3] + 8) && inMuni(bb[2] + 8, bb[3] + 8)) continue;
    nEdge++;
    for (let r = Math.floor(bb[1] / RES) - 2; r <= Math.floor(bb[3] / RES) + 2; r++) for (let c = Math.floor(bb[0] / RES) - 2; c <= Math.floor(bb[2] / RES) + 2; c++) {
      if (c < 0 || r < 0 || c >= PX || r >= PX || mk[r * PX + c] > 127) continue;
      const x = (c + 0.5) * RES, z = (r + 0.5) * RES;
      if ([[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8], [6, 6], [-6, 6], [6, -6], [-6, -6]].some(([dx, dz]) => inside([x + dx, z + dz], b.outer))) mk[r * PX + c] = 255;
    }
  }
  await sharp(mk, { raw: { width: PX, height: PX, channels: 1 } }).resize(PX / 2, PX / 2).blur(1.2).webp({ quality: 92 }).toFile(OUT + 'mask.webp');
  console.log(`  màscara del terme: ${nEdge} edificis a la vora hi entren sencers`);
};
const catG = new Map();
for (const b of BLD) { const bb = bbOf(b.outer); for (let i = Math.floor(bb[0] / 50); i <= Math.floor(bb[2] / 50); i++) for (let j = Math.floor(bb[1] / 50); j <= Math.floor(bb[3] / 50); j++) { const k = j * 4096 + i; let l = catG.get(k); if (!l) catG.set(k, (l = [])); l.push(b.outer); } }
const inCat = (p) => (catG.get(Math.floor(p[1] / 50) * 4096 + Math.floor(p[0] / 50)) || []).some((r) => inside(p, r));
const catCovered = (outer) => {
  const bb = bbOf(outer); let n = 0, k = 0;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { const p = [bb[0] + ((bb[2] - bb[0]) * (i + 0.5)) / 8, bb[1] + ((bb[3] - bb[1]) * (j + 0.5)) / 8]; if (inside(p, outer)) { n++; if (inCat(p)) k++; } }
  return n ? k / n : +inCat(centroid(outer));
};
for (const el of elements) {
  const t = el.tags || {};
  if (!t.building || t.building === 'no' || t.location === 'underground') continue;
  for (const poly of polygons(el) || []) {
    const outer = openRing(poly.outer);
    if (outer.length < 3) continue;
    const c = centroid(outer);
    // Ja el tenim del cadastre? Abans es mirava si la cel·la de 20 m del centre tenia cap vèrtex del cadastre: les naus
    // grans (sense vèrtexs a prop del centre) es duplicaven sobre els volums reals (61 edificis, les 13 cobertes més
    // grans del terme) i d'altres es perdien per un vèrtex veí. Ara es mira quanta planta cobreix el cadastre.
    if (catCovered(outer) > 0.25) continue;
    const a = Math.abs(area(outer));
    const h = osmHeight(t, a, el.id);
    const b = t.building;
    const use = ['industrial', 'warehouse', 'manufacture', 'retail', 'commercial', 'supermarket'].includes(b) ? 3 : ['school', 'university', 'public', 'hospital', 'office', 'college'].includes(b) ? 6 : 1;
    BLD.push({ outer, holes: poly.inners.map(openRing).filter((h2) => h2.length > 2), floors: Math.max(1, Math.round(h / 3)), h, use, id: 'o' + el.id });
  }
}
BLD = BLD.filter((b) => inMuni(...centroid(b.outer)));
// Assignació conservadora del material a plantes cadastrals o d'OSM.
// Cap extrapolació per altitud, municipi o tipus de carrer.
const materials = new Map();
for (const el of elements) {
  const material = el.tags?.['roof:material'];
  if (!['slate', 'metal', 'zinc', 'steel', 'roof_tiles', 'tiles'].includes(material) || el.type === 'node') continue;
  for (const poly of polygons(el) || []) {
    const r = openRing(poly.outer);
    if (r.length < 3) continue;
    const [x0,z0,x1,z1] = bbOf(r);
    for (let x = Math.floor(x0/50); x <= Math.floor(x1/50); x++)
      for (let z = Math.floor(z0/50); z <= Math.floor(z1/50); z++) {
        const k = x + z * 4096;
        if (!materials.has(k)) materials.set(k, []);
        materials.get(k).push({ material, r, holes: poly.inners });
      }
  }
}
if (materials.size) for (const b of BLD) {
  const c = centroid(b.outer);
  const local = materials.get(Math.floor(c[0]/50) + Math.floor(c[1]/50)*4096);
  if (!local) continue;
  const match = local.filter(({r, holes}) => b.outer.every(([x,z]) => {
    const p = [.95*x + .05*c[0], .95*z + .05*c[1]];
    return inside(p,r) && !holes.some(h => inside(p,h));
  }));
  if (match.length === 1) b.material = match[0].material;
}
if (JOB?.sources.lidar) {
  JOB.measuredRoofs = await measureRoofs(RAW, BLD, bbOf);
  console.log(`  ${JOB.measuredRoofs} volums amb mesures LiDAR`);
}
if (JOB?.heightData) {
  JOB.heightData.planes = await measurePlanes(RAW, BLD, bbOf);
  console.log('  Models LiDAR', JSON.stringify(JOB.heightData));
}
console.log(`  ${nCat} volums del cadastre + ${BLD.length - nCat} edificis d'OSM`);
await writeMask();
// piscines: cadastre + les d'OSM que no hi siguin
const POOLS = cat.pools.map(openRing).filter((r) => r.length > 2 && inMuni(...centroid(r)));
{
  const pocc = new Set(POOLS.map((r) => { const c = centroid(r); return Math.floor(c[0] / 8) + ',' + Math.floor(c[1] / 8); }));
  for (const el of elements) {
    const t = el.tags || {};
    if (t.leisure !== 'swimming_pool' || t.indoor || t.location === 'indoor') continue;
    for (const poly of polygons(el) || []) {
      const r = openRing(poly.outer), c = centroid(r);
      let near = false;
      for (let i = -1; i <= 1 && !near; i++) for (let j = -1; j <= 1; j++) if (pocc.has(Math.floor(c[0] / 8) + i + ',' + (Math.floor(c[1] / 8) + j))) near = true;
      if (!near && inMuni(c[0], c[1])) POOLS.push(r);
    }
  }
}
console.log(`  ${POOLS.length} piscines`);
// parcel·les del cadastre: jardins (confirmats amb l'ortofoto) i, més avall, tanques
console.log('Parcel·les…');
const hasOrtho = ['0_0', '0_1', '1_0', '1_1'].every((n) => existsSync(RAW + `ortho_${n}.jpg`));
const PARCELS = hasOrtho ? await analyseParcels({ parcels: await parseParcels(), BLD, POOLS, inMuni, RAW, SIZE }) : [];
const GARDENS = PARCELS.filter((q) => q.garden);

// ---------- vies: amplades de calçada (compartides per carrers, fanals, marques i arbres) ----------
const ROAD = {
  motorway: [11, '#4d5663', 0], trunk: [10, '#505966', 0], primary: [11, '#535c68', 1], secondary: [9.5, '#57606b', 1],
  tertiary: [8, '#5b646e', 1], residential: [6.5, '#606972', 1], unclassified: [6, '#666e76', 0], living_street: [5.5, '#8e9092', 1],
  pedestrian: [6, '#dbd0b9', 0], service: [3.6, '#70777e', 0],
  // enllaços (rampes d'entrada i sortida): un carril
  motorway_link: [6.5, '#4d5663', 0], trunk_link: [6.5, '#505966', 0], primary_link: [6.5, '#535c68', 0], secondary_link: [6, '#57606b', 0], tertiary_link: [6, '#5b646e', 0],
  track: [2.6, '#cdb994', 0], path: [1.4, '#dccdab', 0], footway: [1.8, '#e5dcc9', 0], cycleway: [2, '#c58a75', 0], bridleway: [1.6, '#d2c09c', 0], steps: [1.6, '#cfc6b3', 0],
};
const CAR = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
const baseClass = (k) => k.replace('_link', '');
// amplada de la calçada: etiqueta width si és versemblant, si no carrils × 3,4 m a les vies principals, si no la típica de la classe
function carWidth(t) {
  const k = t.highway, base = ROAD[k][0];
  const wTag = parseFloat(t.width);
  if (wTag >= 3 && wTag <= 30 && !['pedestrian', 'footway', 'path', 'track'].includes(k)) return Math.min(Math.max(wTag, base * 0.7), base * 2);
  const lanes = +t.lanes || 0;
  return lanes && ['motorway', 'trunk', 'primary', 'secondary'].includes(k) ? Math.max(base, lanes * 3.4) : base;
}
// Túnels curts (menys de 26 m en total): no són túnels sinó passos sota un pont — el carrer que passa per sota de la
// via del tren, la via que passa per sota d'un carrer. Es dibuixen a cel obert (el que passa per sobre es pinta al
// damunt) i sense boques: les dues lloses de 6 m feien més que el túnel sencer i tapaven el pont, i el carrer de sota
// desapareixia o tallava les vies.
const SHORT_TUN = new Set();
{
  const isTun = (t) => t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage';
  const tw = elements.filter((e) => e.type === 'way' && e.tags && isTun(e.tags) && (ROAD[e.tags.highway] || e.tags.railway === 'rail'));
  const par = new Map();
  const find = (k) => { while (par.get(k) !== k) { par.set(k, par.get(par.get(k))); k = par.get(k); } return k; };
  for (const e of tw) {
    const ks = ['w' + e.id, ...linesOf(e).flatMap((l) => [l[0], l[l.length - 1]]).map((q) => (e.tags.railway ? 'r' : 'c') + key(q))];
    for (const k of ks) if (!par.has(k)) par.set(k, k);
    for (const k of ks.slice(1)) par.set(find(k), find(ks[0]));
  }
  const tlen = new Map();
  for (const e of tw) { const r = find('w' + e.id); tlen.set(r, (tlen.get(r) || 0) + linesOf(e).reduce((t, l) => t + l.reduce((u, q, i) => (i ? u + Math.hypot(q[0] - l[i - 1][0], q[1] - l[i - 1][1]) : 0), 0), 0)); }
  for (const e of tw) if (tlen.get(find('w' + e.id)) < 26) SHORT_TUN.add(e.id);
  console.log(`  ${SHORT_TUN.size} trams en túnel curt (passos sota pont), dibuixats a cel obert`);
}
const surfaceWay = t => (!t.tunnel || t.tunnel === 'no' || t.tunnel === 'building_passage') && t.location !== 'underground';
const roads = elements.filter((e) => e.type === 'way' && ROAD[e.tags?.highway] && (surfaceWay(e.tags) || SHORT_TUN.has(e.id)) && e.tags.area !== 'yes' && e.tags.highway !== 'bus_stop');
const rails = elements.filter((e) => e.type === 'way' && e.tags?.railway === 'rail' && (surfaceWay(e.tags) || SHORT_TUN.has(e.id)));
// boques de túnel: extrem d'un tram en túnel que toca una via a cel obert. d: direcció cap a dins, hw: mitja amplada
const PORTALS = [];
{
  const isTun = (t) => t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage';
  const open = new Set();
  for (const e of elements) {
    if (e.type !== 'way' || !e.tags || (isTun(e.tags) && !SHORT_TUN.has(e.id)) || !(ROAD[e.tags.highway] || e.tags.railway === 'rail')) continue;
    for (const l of linesOf(e)) for (const p of [l[0], l[l.length - 1]]) open.add(key(p));
  }
  for (const e of elements) {
    const t = e.tags || {};
    if (e.type !== 'way' || !isTun(t) || SHORT_TUN.has(e.id)) continue;
    const car = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'].includes(t.highway);
    if (!car && t.railway !== 'rail') continue;
    for (const l of linesOf(e)) for (const atStart of [true, false]) {
      const L = atStart ? l : l.slice().reverse(), P0 = L[0];
      if (!open.has(key(P0))) continue;
      // direcció a ~8 m dins del túnel
      let acc = 0, q = L[1];
      for (let i = 1; i < L.length; i++) { acc += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); q = L[i]; if (acc >= 8) break; }
      const dx = q[0] - P0[0], dz = q[1] - P0[1], dl = Math.hypot(dx, dz);
      if (dl < 1) continue;
      PORTALS.push({ P: P0, d: [dx / dl, dz / dl], hw: car ? carWidth(t) / 2 : 3.5, tags: t, line: L, car, k: key(P0) });
    }
  }
}
// índex espacial dels segments de calçada: [ax, az, bx, bz, mitja amplada, id de la via]
const SEGC = 16, segGrid = new Map();
function addSeg(a, b, hw, id, sw = 0) {
  const s0 = [a[0], a[1], b[0], b[1], hw, id, sw];
  // (16 m de marge: les consultes amb tolerància — onCarriage(p, 14), nearSidewalk — només miren la cel·la del punt i
  // no trobaven el segment de la cel·la del costat: l'11 % dels punts a 8 m d'una calçada quedaven sense carrer)
  const pad = hw + 16;
  const c0 = Math.floor((Math.min(a[0], b[0]) - pad) / SEGC), c1 = Math.floor((Math.max(a[0], b[0]) + pad) / SEGC);
  const r0 = Math.floor((Math.min(a[1], b[1]) - pad) / SEGC), r1 = Math.floor((Math.max(a[1], b[1]) + pad) / SEGC);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const k = r * 4096 + c; let l = segGrid.get(k); if (!l) segGrid.set(k, (l = [])); l.push(s0); }
}
function segDist(p, s0) {
  const dx = s0[2] - s0[0], dz = s0[3] - s0[1], L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - s0[0]) * dx + (p[1] - s0[1]) * dz) / L2));
  return Math.hypot(p[0] - s0[0] - t * dx, p[1] - s0[1] - t * dz);
}
// és dins d'alguna calçada (amb marge)? Retorna el segment més invasiu o null
function onCarriage(p, margin = 0) {
  const l = segGrid.get(Math.floor(p[1] / SEGC) * 4096 + Math.floor(p[0] / SEGC));
  if (!l) return null;
  let best = null, bd = 0;
  for (const s0 of l) { const d = s0[4] + margin - segDist(p, s0); if (d > bd) { bd = d; best = s0; } }
  return best;
}
// és dins de la vorera dibuixada (2,5 m a cada costat de les calçades amb vorera), amb una tolerància?
function nearSidewalk(p, tol = 0) {
  const l = segGrid.get(Math.floor(p[1] / SEGC) * 4096 + Math.floor(p[0] / SEGC));
  return !!l && l.some((s0) => s0[6] && segDist(p, s0) < s0[4] + 2.5 - tol);
}
// treu un punt de la vorera dibuixada (cap a fora, 15 cm més enllà de la vora); null si caldria moure'l més de maxMove
function outOfSidewalk(p, maxMove = 2.5) {
  let q = p, moved = 0;
  for (let it = 0; it < 3; it++) {
    const l = segGrid.get(Math.floor(q[1] / SEGC) * 4096 + Math.floor(q[0] / SEGC));
    const s0 = l && l.find((s1) => s1[6] && segDist(q, s1) < s1[4] + 2.5);
    if (!s0) return q;
    const dx = s0[2] - s0[0], dz = s0[3] - s0[1], L2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((q[0] - s0[0]) * dx + (q[1] - s0[1]) * dz) / L2));
    const c = [s0[0] + dx * t, s0[1] + dz * t], d = Math.hypot(q[0] - c[0], q[1] - c[1]);
    if (d < 0.5) return null;
    const need = s0[4] + 2.65 - d;
    moved += need;
    if (moved > maxMove) return null;
    q = [c[0] + ((q[0] - c[0]) / d) * (s0[4] + 2.65), c[1] + ((q[1] - c[1]) / d) * (s0[4] + 2.65)];
  }
  return nearSidewalk(q) ? null : q;
}
// és dins d'una calçada que no sigui la via id (i no és un gual)?
const driveway = new Set();
function onOtherCarriage(p, id, m = 0.05) {
  const l = segGrid.get(Math.floor(p[1] / SEGC) * 4096 + Math.floor(p[0] / SEGC));
  return !!l && l.some((s0) => s0[5] !== id && !driveway.has(s0[5]) && segDist(p, s0) < s0[4] - m);
}
// ---------- línies centrals suavitzades ----------
// Catmull-Rom centrípeta que passa per tots els vèrtexs d'OSM (les cruïlles queden on són), densificada segons la curvatura.
// Als extrems, si la via continua en una altra (node amb només dues vies), la tangent segueix la via veïna.
// Els girs molt tancats (> 55°) es tracten com a cantonades: no es suavitzen i la franja hi posa una unió rodona.
// Les rotondes es reconstrueixen sobre el cercle ajustat (interpolació polar entre vèrtexs).
function dedupe(l) {
  const out = [l[0]];
  for (let i = 1; i < l.length; i++) {
    if (Math.hypot(l[i][0] - out[out.length - 1][0], l[i][1] - out[out.length - 1][1]) > 0.25) out.push(l[i]);
    else if (i === l.length - 1 && out.length > 1) out[out.length - 1] = l[i];
  }
  return out;
}
const catOf = (k) => (CAR.includes(k) || k === 'pedestrian' ? 'car' : 'minor');
const rawL = new Map(), nodeUse = new Map(), endUse = new Map(), rawOwner = new Map();
for (const w of roads) {
  const ls = linesOf(w).map(dedupe).filter((l) => l.length > 1);
  rawL.set(w.id, ls);
  ls.forEach((l, i) => rawOwner.set(l, [w, i]));
  const cat = catOf(w.tags.highway);
  for (const l of ls) l.forEach((p, i) => {
    const k = cat + '|' + key(p);
    nodeUse.set(k, (nodeUse.get(k) || 0) + 1);
    if (i === 0 || i === l.length - 1) { let e = endUse.get(k); if (!e) endUse.set(k, (e = [])); e.push([l, i === 0]); }
  });
}
const turn = (a, b, c) => {
  const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
  const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
  return Math.acos(Math.max(-1, Math.min(1, (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2))));
};
const CORNER = (55 * Math.PI) / 180;
function phantom(l, atStart, cat) {
  const n = l.length, p = atStart ? l[0] : l[n - 1], inner = atStart ? l[1] : l[n - 2];
  let q = null;
  if (key(l[0]) === key(l[n - 1])) q = atStart ? l[n - 2] : l[1]; // via tancada
  else {
    const k = cat + '|' + key(p);
    const e = (endUse.get(k) || []).filter(([o]) => o !== l);
    if (nodeUse.get(k) === 2 && e.length === 1) { const [o, st] = e[0]; q = st ? o[1] : o[o.length - 2]; }
  }
  if (!q || turn(inner, p, q) > CORNER) return null;
  return q;
}
function crPoint(P0, P1, P2, P3, u) {
  const d = (a, b) => Math.max(Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])), 1e-3);
  const t0 = 0, t1 = t0 + d(P0, P1), t2 = t1 + d(P1, P2), t3 = t2 + d(P2, P3), t = t1 + (t2 - t1) * u;
  const L = (A, B, ta, tb) => [(A[0] * (tb - t) + B[0] * (t - ta)) / (tb - ta), (A[1] * (tb - t) + B[1] * (t - ta)) / (tb - ta)];
  const A1 = L(P0, P1, t0, t1), A2 = L(P1, P2, t1, t2), A3 = L(P2, P3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  return L(B1, B2, t1, t2);
}
function smoothLine(l, ph0, ph1) {
  if (l.length < 2) return l;
  // Als trams llargs (nodes a 80–140 m amb girs de 30–55°) la corba es bombava fins a 7 m fora de l'eix real del
  // carrer. Dos punts d'ajuda a 12 m de cada vèrtex: el tram llarg queda recte i el gir s'arrodoneix a prop del vèrtex.
  {
    const D = 12, c = [l[0]];
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i], b = l[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 3 * D) c.push([a[0] + ((b[0] - a[0]) * D) / L, a[1] + ((b[1] - a[1]) * D) / L], [b[0] - ((b[0] - a[0]) * D) / L, b[1] - ((b[1] - a[1]) * D) / L]);
      c.push(b);
    }
    l = c;
  }
  const n = l.length;
  const corner = l.map((p, i) => i > 0 && i < n - 1 && turn(l[i - 1], p, l[i + 1]) > CORNER);
  const out = [l[0]];
  for (let i = 0; i < n - 1; i++) {
    const p1 = l[i], p2 = l[i + 1], len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const p0 = i > 0 && !corner[i] ? l[i - 1] : i === 0 && ph0 ? ph0 : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = i + 2 < n && !corner[i + 1] ? l[i + 2] : i + 2 === n && ph1 ? ph1 : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const th = Math.max(turn(p0, p1, p2), turn(p1, p2, p3));
    // subdivisions: fletxa (sagita) < 5 cm i trams de 1,8 m com a mínim
    const k = th < 0.03 ? 1 : Math.max(1, Math.min(Math.ceil(len / 1.8), Math.ceil(Math.sqrt((len * th) / 0.4))));
    for (let j = 1; j < k; j++) out.push(crPoint(p0, p1, p2, p3, j / k));
    out.push(p2);
  }
  return out;
}
// rotondes: grups de vies junction=roundabout connectades, amb el cercle ajustat (Kåsa)
const ROUND = new Map();
{
  const rb = roads.filter((w) => w.tags.junction === 'roundabout' || w.tags.junction === 'circular');
  const par = new Map(rb.map((w) => [w.id, w.id]));
  const find = (a) => { while (par.get(a) !== a) a = par.get(a); return a; };
  const at = new Map();
  for (const w of rb) for (const l of rawL.get(w.id)) for (const p of [l[0], l[l.length - 1]]) { const k = key(p); if (at.has(k)) par.set(find(w.id), find(at.get(k))); else at.set(k, w.id); }
  const groups = new Map();
  for (const w of rb) { const g = find(w.id); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(w); }
  for (const ws of groups.values()) {
    const pts = new Map();
    for (const w of ws) for (const l of rawL.get(w.id)) for (const p of l) pts.set(key(p), p);
    const P2 = [...pts.values()];
    if (P2.length < 5) continue;
    const mx = P2.reduce((a, p) => a + p[0], 0) / P2.length, mz = P2.reduce((a, p) => a + p[1], 0) / P2.length;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (const p of P2) { const u = p[0] - mx, v = p[1] - mz; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
    const det = suu * svv - suv * suv;
    if (Math.abs(det) < 1e-9) continue;
    const b1 = (suuu + suvv) / 2, b2 = (svvv + svuu) / 2;
    const uc = (b1 * svv - b2 * suv) / det, vc = (b2 * suu - b1 * suv) / det;
    const cx = mx + uc, cz = mz + vc;
    const rs = P2.map((p) => Math.hypot(p[0] - cx, p[1] - cz)), r = rs.reduce((a, b) => a + b, 0) / rs.length;
    const rms = Math.sqrt(rs.reduce((a, b) => a + (b - r) ** 2, 0) / rs.length);
    if (r < 4 || r > 120 || rms > 0.15 * r) continue;
    for (const w of ws) ROUND.set(w.id, [cx, cz]);
  }
}
function roundLine(l, [cx, cz]) {
  const out = [l[0]];
  for (let i = 0; i + 1 < l.length; i++) {
    const a = l[i], b = l[i + 1];
    const aa = Math.atan2(a[1] - cz, a[0] - cx), ra = Math.hypot(a[0] - cx, a[1] - cz), rb2 = Math.hypot(b[0] - cx, b[1] - cz);
    let dA = Math.atan2(b[1] - cz, b[0] - cx) - aa;
    while (dA > Math.PI) dA -= 2 * Math.PI;
    while (dA < -Math.PI) dA += 2 * Math.PI;
    const k = Math.max(1, Math.ceil((Math.abs(dA) * Math.max(ra, rb2)) / 1.2));
    for (let j = 1; j < k; j++) { const f = j / k, ang = aa + dA * f, rr = ra + (rb2 - ra) * f; out.push([cx + Math.cos(ang) * rr, cz + Math.sin(ang) * rr]); }
    out.push(b);
  }
  return out;
}
const smoothC = new Map();
// línies centrals suavitzades d'una via (vies de roads)
function centre(w) {
  let r = smoothC.get(w.id);
  if (r) return r;
  const cat = catOf(w.tags.highway), rc = ROUND.get(w.id);
  r = rawL.get(w.id).map((l) => (rc ? roundLine(l, rc) : smoothLine(l, phantom(l, true, cat), phantom(l, false, cat))));
  smoothC.set(w.id, r);
  r.forEach((S, i) => Object.defineProperty(S, 'tan', { get: () => S._tan || (S._tan = joinTans(w, i, S)) }));
  return r;
}
// Tangent compartida als extrems on la via continua en una altra (o es tanca sobre si mateixa): la bisectriu del
// darrer tram d'aquesta línia i el primer de la veïna. Els dos trams tallen la franja amb la mateixa normal, així
// que a les unions a mitja corba no queda cap falca buida (ni solapament) a calçades, voreres, vorades i marques.
function joinTans(w, i, S) {
  const cat = catOf(w.tags.highway), l = rawL.get(w.id)[i], n = S.length;
  const unit = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], d = Math.hypot(dx, dz); return d > 1e-6 ? [dx / d, dz / d] : null; };
  const out = [null, null];
  if (n < 2) return out;
  for (const atStart of [true, false]) {
    if (!phantom(l, atStart, cat)) continue;
    let N = null; // línia suavitzada veïna, orientada en el sentit de la marxa a través de la unió
    if (key(l[0]) === key(l[l.length - 1])) N = S;
    else {
      const e = (endUse.get(cat + '|' + key(atStart ? l[0] : l[l.length - 1])) || []).filter(([o]) => o !== l);
      if (e.length !== 1) continue;
      const [o, st] = e[0], ow = rawOwner.get(o);
      if (!ow) continue;
      const S2 = centre(ow[0])[ow[1]];
      // el veí comença a la unió (st) o hi acaba
      N = atStart ? (st ? S2.slice().reverse() : S2) : (st ? S2 : S2.slice().reverse());
    }
    if (N.length < 2) continue;
    const own = atStart ? unit(S[0], S[1]) : unit(S[n - 2], S[n - 1]);
    const nb = atStart ? unit(N[N.length - 2], N[N.length - 1]) : unit(N[0], N[1]);
    if (!own || !nb) continue;
    const t = unit([0, 0], [own[0] + nb[0], own[1] + nb[1]]);
    if (t) out[atStart ? 0 : 1] = t;
  }
  return out;
}
// línies suavitzades genèriques (vies del tren, rieres): sense continuïtat entre vies
const smoothAny = (l) => { l = dedupe(l); return l.length > 1 ? smoothLine(l, null, null) : l; };
for (const w of roads) {
  if (!CAR.includes(w.tags.highway)) continue;
  const hw = carWidth(w.tags) / 2, sw = ROAD[w.tags.highway][2] && !['no', 'none'].includes(w.tags.sidewalk) ? 1 : 0;
  if (w.tags.service === 'driveway') driveway.add(w.id);
  for (const l of centre(w)) for (let i = 0; i + 1 < l.length; i++) addSeg(l[i], l[i + 1], hw, w.id, sw);
}

// ---------- fanals: els reals d'OSM i, on no n'hi ha de mapats, col·locats al llarg dels carrers reals ----------
console.log('Fanals…');
{
  // densitat d'edificis (cel·les de 50 m) per saber si una via és urbana
  const UB = 50, ub = new Map();
  for (const b of BLD) { const c = centroid(b.outer), k = Math.floor(c[1] / UB) * 4096 + Math.floor(c[0] / UB); ub.set(k, (ub.get(k) || 0) + 1); }
  const urban = (p, min = 3) => {
    let n = 0; const c = Math.floor(p[0] / UB), r = Math.floor(p[1] / UB);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) n += ub.get((r + j) * 4096 + c + i) || 0;
    return n >= min;
  };
  // edificis per cel·la, per no posar un fanal a sobre d'un edifici
  const bg = new Map();
  for (const b of BLD) {
    let mn = [1e9, 1e9], mx = [-1e9, -1e9];
    for (const p of b.outer) { mn = [Math.min(mn[0], p[0]), Math.min(mn[1], p[1])]; mx = [Math.max(mx[0], p[0]), Math.max(mx[1], p[1])]; }
    for (let r = Math.floor(mn[1] / UB); r <= Math.floor(mx[1] / UB); r++) for (let c = Math.floor(mn[0] / UB); c <= Math.floor(mx[0] / UB); c++) { const k = r * 4096 + c; let l = bg.get(k); if (!l) bg.set(k, (l = [])); l.push(b.outer); }
  }
  const inBld = (p) => (bg.get(Math.floor(p[1] / UB) * 4096 + Math.floor(p[0] / UB)) || []).some((r) => inside(p, r));
  // parcs i jardins
  const parks = [];
  for (const el of elements) {
    const t = el.tags || {};
    if (!['park', 'garden', 'playground'].includes(t.leisure)) continue;
    for (const poly of polygons(el) || []) {
      let mn = [1e9, 1e9], mx = [-1e9, -1e9];
      for (const p of poly.outer) { mn = [Math.min(mn[0], p[0]), Math.min(mn[1], p[1])]; mx = [Math.max(mx[0], p[0]), Math.max(mx[1], p[1])]; }
      parks.push({ r: poly.outer, mn, mx });
    }
  }
  const inPark = (p) => parks.some((q) => p[0] >= q.mn[0] && p[0] <= q.mx[0] && p[1] >= q.mn[1] && p[1] <= q.mx[1] && inside(p, q.r));
  // fanals en una graella de 25 m per comprovar distàncies
  const LG = 25, osmG = new Map(), putG = new Map();
  const gAdd = (g, p) => { const k = Math.floor(p[1] / LG) * 4096 + Math.floor(p[0] / LG); let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(p); };
  const gNear = (g, p, d) => {
    const c = Math.floor(p[0] / LG), r = Math.floor(p[1] / LG);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const q of g.get((r + j) * 4096 + c + i) || []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < d) return true;
    return false;
  };
  const LP = Math.min(4096, SIZE / 8), lampCell = SIZE / LP;
  const lampBuf = Buffer.alloc(LP * LP * 4);
  for (let i = 3; i < lampBuf.length; i += 4) lampBuf[i] = 255;
  let nOsm = 0, nPut = 0;
  const putLamp = (p, bright) => {
    const cx = Math.floor(p[0] / lampCell), cz = Math.floor(p[1] / lampCell);
    if (cx < 0 || cz < 0 || cx >= LP || cz >= LP) return;
    const k = (cz * LP + cx) * 4;
    if (lampBuf[k + 2] >= bright) return; // una per cel·la: la més forta
    lampBuf[k] = Math.min(255, Math.round(((p[0] - cx * lampCell) / lampCell) * 255));
    lampBuf[k + 1] = Math.min(255, Math.round(((p[1] - cz * lampCell) / lampCell) * 255));
    lampBuf[k + 2] = bright;
  };
  const CLASS_B = { primary: 255, secondary: 255, trunk: 255, motorway: 250, tertiary: 245, residential: 235, unclassified: 230, living_street: 225, service: 195, pedestrian: 210 };
  const brightOf = (k) => (k.endsWith('_link') ? 240 : CLASS_B[k] || 170);
  // via més propera a un punt (per donar força als fanals d'OSM)
  const wayById = new Map(roads.map((w) => [w.id, w]));
  // 1) fanals reals: els de la base topogràfica municipal si hi és (llavors no se'n col·loca cap d'inventat)
  for (const q of REAL_LAMPS || []) {
    const p = [q[0], q[1]];
    if (!inMuni(p[0], p[1])) continue;
    const s0 = q[2] === 'Terra' ? null : onCarriage(p, 14);
    const k = s0 ? wayById.get(s0[5])?.tags.highway : null;
    putLamp(p, q[2] === 'Terra' ? 120 : k ? brightOf(k) : inPark(p) ? 170 : 210);
    gAdd(osmG, p); nOsm++;
  }
  for (const el of elements) {
    if (REAL_LAMPS) break;
    if (el.type !== 'node' || (el.tags?.highway !== 'street_lamp' && el.tags?.man_made !== 'street_lamp')) continue;
    const p = P(el);
    if (!inMuni(p[0], p[1])) continue;
    const s0 = onCarriage(p, 14);
    const k = s0 ? wayById.get(s0[5])?.tags.highway : null;
    putLamp(p, k ? brightOf(k) : inPark(p) ? 170 : 210);
    gAdd(osmG, p); nOsm++;
  }
  // 2) fanals col·locats
  const place = (p, bright, minGap = 11) => {
    if (REAL_LAMPS || !inMuni(p[0], p[1]) || gNear(osmG, p, 20) || gNear(putG, p, minGap)) return;
    putLamp(p, bright); gAdd(putG, p); nPut++;
  };
  // enllaços d'autopista: els seus extrems marquen les cruïlles
  const linkEnds = new Set();
  for (const w of roads) if (w.tags.highway === 'motorway_link') for (const l of linesOf(w)) { linkEnds.add(key(l[0])); linkEnds.add(key(l[l.length - 1])); }
  for (const w of roads) {
    const t = w.tags, k = t.highway, lit = t.lit === 'yes' || t.lit === '24/7' || t.lit === 'automatic';
    if (t.lit === 'no' || t.lit === 'disused') continue;
    let spacing, mode, bright = brightOf(k), test = (p) => urban(p);
    if (k === 'motorway') { if (!lit) continue; spacing = 35; mode = 'junction'; test = () => true; }
    else if (k === 'motorway_link') { if (!lit) continue; spacing = 35; mode = 'one'; test = () => true; }
    else if (k === 'trunk') { if (!lit) continue; spacing = 32; mode = 'alt'; test = () => true; }
    else if (k.endsWith('_link')) { spacing = 30; mode = 'one'; if (lit) test = () => true; }
    else if (['primary', 'secondary'].includes(k)) { spacing = 30; mode = 'both'; }
    else if (['tertiary', 'residential', 'unclassified', 'living_street'].includes(k)) { spacing = k === 'living_street' ? 25 : 27; mode = 'alt'; }
    else if (k === 'pedestrian') { spacing = 24; mode = 'alt'; }
    else if (k === 'service') {
      if (t.service === 'driveway' && !lit) continue;
      spacing = t.service === 'parking_aisle' ? 32 : 30; mode = 'one'; test = (p) => urban(p, 5);
    } else if (['footway', 'cycleway', 'path', 'steps'].includes(k)) {
      if (['sidewalk', 'crossing', 'traffic_island'].includes(t.footway) || t.footway === 'link') continue;
      spacing = 35; mode = 'one';
      if (!lit) { if (k === 'path' || k === 'steps') continue; test = (p) => inPark(p) || urban(p, 8); }
      else test = () => true;
    } else continue; // pistes, camins de bosc, corriols: res
    if (lit && !mode) continue;
    const hw = (CAR.includes(k) ? carWidth(t) : ROAD[k][0]) / 2;
    const off = CAR.includes(k) || k === 'pedestrian' ? hw + 1 : hw + 0.6;
    for (const l of centre(w)) {
      const cum = [0];
      for (let i = 1; i < l.length; i++) cum.push(cum[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
      const len = cum[cum.length - 1];
      if (len < 6) continue;
      const near = mode === 'junction' ? l.filter((q) => linkEnds.has(key(q))) : null;
      if (mode === 'junction' && !near.length) continue;
      let s1 = Math.min((0.25 + hash(w.id + 'f') * 0.5) * spacing, len / 2), i = 0, n = 0;
      for (; s1 <= len - 3; s1 += spacing, n++) {
        while (i < l.length - 2 && cum[i + 1] < s1) i++;
        const a = l[i], b = l[i + 1], sl = cum[i + 1] - cum[i] || 1, f = (s1 - cum[i]) / sl;
        const c = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        if (near && !near.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 150)) continue;
        if (!test(c)) continue;
        const nx = -(b[1] - a[1]) / sl, nz = (b[0] - a[0]) / sl;
        const sides = mode === 'both' || mode === 'junction' ? [1, -1] : mode === 'alt' ? [n % 2 ? 1 : -1] : [hash(w.id + 's') < 0.5 ? 1 : -1];
        for (const sd of sides) {
          let p = [c[0] + nx * off * sd, c[1] + nz * off * sd];
          // a sobre d'un edifici: fanal de façana, arran de vorera
          if (inBld(p)) { p = [c[0] + nx * (hw + 0.35) * sd, c[1] + nz * (hw + 0.35) * sd]; if (inBld(p)) continue; }
          if (onCarriage(p, 0.4)) continue; // mai dins d'una altra calçada
          place(p, bright);
        }
      }
    }
  }
  // places i zones de vianants (polígons): fanals al voltant i, si són grans, també a dins
  for (const el of elements) {
    const t = el.tags || {};
    if (!((t.highway === 'pedestrian' && t.area === 'yes') || t.place === 'square')) continue;
    if (t.lit === 'no') continue;
    for (const poly of polygons(el) || []) {
      const r = openRing(poly.outer), sg = Math.sign(area(r)) || 1;
      const a = Math.abs(area(r));
      if (a < 150) continue;
      let acc = 11;
      for (let k = 0; k < r.length; k++) {
        const p0 = r[k], p1 = r[(k + 1) % r.length], sl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (!sl) continue;
        const nx = (-(p1[1] - p0[1]) / sl) * sg, nz = ((p1[0] - p0[0]) / sl) * sg;
        for (; acc <= sl; acc += 22) {
          const f = acc / sl;
          for (const d of [2.5, -2.5]) {
            const p = [p0[0] + (p1[0] - p0[0]) * f + nx * d, p0[1] + (p1[1] - p0[1]) * f + nz * d];
            if (!inside(p, r) || inBld(p) || onCarriage(p, 0.4)) continue;
            place(p, 210); break;
          }
        }
        acc -= sl;
      }
      if (a > 2500) {
        let mn = [1e9, 1e9], mx = [-1e9, -1e9];
        for (const p of r) { mn = [Math.min(mn[0], p[0]), Math.min(mn[1], p[1])]; mx = [Math.max(mx[0], p[0]), Math.max(mx[1], p[1])]; }
        for (let z = mn[1] + 14; z < mx[1]; z += 28) for (let x = mn[0] + 14; x < mx[0]; x += 28) {
          const p = [x + (hash(el.id + '_' + x) - 0.5) * 4, z + (hash(el.id + '_' + z) - 0.5) * 4];
          if (inside(p, r) && !inBld(p) && !onCarriage(p, 0.4) && !gNear(putG, p, 14)) place(p, 210);
        }
      }
    }
  }
  await sharp(lampBuf, { raw: { width: LP, height: LP, channels: 4 } }).webp({ lossless: true, effort: 6 }).toFile(OUT + 'lamps.webp');
  let nCells = 0; for (let i = 2; i < lampBuf.length; i += 4) if (lampBuf[i]) nCells++;
  // els mateixos fanals, com a punts, per posar-hi la columna en 3D (mobiliari, capa de prop)
  for (let k = 0; k < LP * LP; k++) if (lampBuf[k * 4 + 2]) LAMP_PTS.push([((k % LP) + lampBuf[k * 4] / 255) * lampCell, (Math.floor(k / LP) + lampBuf[k * 4 + 1] / 255) * lampCell, lampBuf[k * 4 + 2]]);
  console.log(`  ${nOsm} fanals d'OSM + ${nPut} col·locats → ${nCells} cel·les`);
}
if (process.env.ONLY === 'lamps') process.exit(0);

// ---------- 1) cobertura del sòl (SVG → ràster) ----------
const COVER = [
  // [test, color de referència (no s'usa al visor), densitat d'arbres (0–255), ordre]. Classe = índex + 1; 0 = terra base
  [(t) => ['farmland', 'farmyard', 'orchard', 'vineyard', 'allotments'].includes(t.landuse), '#d8cba0', 5, 1],
  [(t) => ['meadow', 'grass', 'village_green', 'recreation_ground'].includes(t.landuse) || t.natural === 'grassland', '#98ad74', 12, 2],
  [(t) => t.natural === 'heath' || t.natural === 'scrub', '#8a966a', 95, 3],
  [(t) => ['brownfield', 'construction', 'greenfield', 'landfill', 'quarry'].includes(t.landuse) || t.natural === 'bare_rock' || t.natural === 'sand', '#d8c8a8', 0, 3],
  [(t) => t.landuse === 'forest' || t.natural === 'wood', '#5b7350', 238, 4],
  [(t) => t.landuse === 'residential', '#a5ab88', 105, 5],
  [(t) => ['industrial', 'commercial', 'retail', 'railway', 'garages'].includes(t.landuse), '#bdbab2', 6, 5],
  [(t) => ['school', 'university', 'college', 'hospital'].includes(t.amenity) || t.landuse === 'education', '#c8bea8', 45, 6],
  [(t) => t.landuse === 'cemetery' || t.amenity === 'grave_yard', '#a6aa8a', 70, 6],
  [(t) => t.leisure === 'golf_course', '#8fae74', 28, 6],
  [(t) => t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'playground', '#8aa970', 110, 7],
  [(t) => t.leisure === 'sports_centre' || t.leisure === 'stadium', '#bfbba6', 10, 8],
  [(t) => t.leisure === 'track', '#cf9c8a', 0, 9],
  [(t) => t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin', '#6aa9a8', 0, 10],
];
let terrainAt;
// SKIP_RASTER=1: no refà els ràsters (cover, fx, height), per iterar ràpid sobre la geometria
if (!process.env.SKIP_RASTER) {
const s = 1 / RES;
const ringPath = (r) => 'M' + r.map((p) => (p[0] * s).toFixed(1) + ' ' + (p[1] * s).toFixed(1)).join('L') + 'Z';
const coverLayers = COVER.map(() => []);
const densLayers = COVER.map(() => []);
for (const el of elements) {
  const t = el.tags || {};
  if (t.building) continue;
  const ci = COVER.findIndex(([test]) => test(t));
  if (ci < 0) continue;
  const polys = polygons(el);
  if (!polys) continue;
  const d = polys.map((p) => ringPath(p.outer) + p.inners.map(ringPath).join('')).join('');
  let color = COVER[ci][1];
  if (t.leisure === 'pitch') color = { tennis: '#2f6fb5', basketball: '#b8563c', padel: '#2a7fb0', multi: '#3f8f6a', athletics: '#b9553c' }[t.sport] || (hash(el.id) < 0.5 ? '#4f9c3a' : '#57a440');
  coverLayers[ci].push(`<path fill="rgb(${ci + 1},0,0)" d="${d}"/>`);
  densLayers[ci].push(`<path fill="rgb(${COVER[ci][2]},${COVER[ci][2]},${COVER[ci][2]})" d="${d}"/>`);
}
const order = COVER.map((c, i) => [c[3], i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const svg = (bg, layers, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="0 0 ${PX} ${PX}" shape-rendering="${bg === '#000' && layers === coverLayers ? 'crispEdges' : 'auto'}"><rect width="100%" height="100%" fill="${bg}"/><g fill-rule="evenodd">${order.map((i) => layers[i].join('')).join('')}</g>${extra}</svg>`;

// Densitat d'arbres: les copes del visor (graella de 3,3 m, radi fins a 2,5 m) es posen on R ho diu, llegint R amb filtre
// lineal (4 m/px). Perquè cap copa caigui en una calçada o en un terrat, R ha de ser 0 en tota la zona prohibida, i amb el
// filtre lineal això vol dir que cada texel ha de ser 0 si la zona prohibida toca el seu suport (±4 m al voltant del centre).
// Es pinten les zones prohibides a 2 m/px i s'erosiona a 4 m/px. Dues zones:
//   - general (densitat dels usos del sòl): calçades + 3 m, vies del tren, edificis + 2,5 m, piscines, pistes, aparcaments, places;
//   - arbres reals d'OSM (natural=tree, tree_row): calçades + 0,3 m, vies del tren, edificis + 0,5 m, piscines.
const FR = RES / 2, FPX = PX * 2, fs2 = 1 / FR;
const fpath = (l) => 'M' + l.map((p) => (p[0] * fs2).toFixed(2) + ' ' + (p[1] * fs2).toFixed(2)).join('L');
const fring = (r) => fpath(r) + 'Z';
function forbidSvg(roadM, bldM, extra) {
  let o = '';
  for (const w of roads) {
    const k = w.tags.highway;
    if (!CAR.includes(k) && !(k === 'pedestrian' && extra)) continue;
    const wd = (carWidth(w.tags) + 2 * (k === 'pedestrian' ? 1 : roadM)) * fs2;
    for (const l of centre(w)) o += `<path d="${fpath(l)}" stroke-width="${wd.toFixed(2)}"/>`;
  }
  for (const w of rails) for (const l of linesOf(w)) o += `<path d="${fpath(l)}" stroke-width="${((7 + 2 * roadM) * fs2).toFixed(2)}"/>`;
  let b = '';
  for (const q of BLD) b += `<path d="${fring(q.outer)}"/>`;
  let pz = '';
  for (const r of POOLS) pz += `<path d="${fring(r)}"/>`;
  if (extra) {
    for (const el of elements) {
      const t = el.tags || {};
      if (el.type === 'node') continue;
      if (t.leisure === 'pitch' || (t.amenity === 'parking' && t.parking !== 'underground' && !['grass'].includes(t.surface)) || (t.highway === 'pedestrian' && t.area === 'yes') || t.leisure === 'swimming_pool' || t.leisure === 'track')
        for (const poly of polygons(el) || []) pz += `<path d="${fring(poly.outer)}"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FPX}" height="${FPX}" viewBox="0 0 ${FPX} ${FPX}"><rect width="100%" height="100%" fill="#000"/>` +
    `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${o}</g>` +
    `<g fill="#fff" stroke="#fff" stroke-width="${(2 * bldM * fs2).toFixed(2)}" stroke-linejoin="round">${b}</g>` +
    `<g fill="#fff" stroke="#fff" stroke-width="${(1 * fs2).toFixed(2)}">${pz}</g></svg>`;
}
// erosió: texel de 4 m prohibit si algun píxel de 2 m del seu suport (±4 m) ho és
function erode(fine) {
  const out = new Uint8Array(PX * PX);
  // primer per files, després per columnes (màxim en una finestra de 4 píxels fins: 2c-1 … 2c+2)
  const tmp = new Uint8Array(PX * FPX);
  for (let y = 0; y < FPX; y++) for (let c = 0; c < PX; c++) {
    let m = 0;
    for (let x = 2 * c - 1; x <= 2 * c + 2; x++) if (x >= 0 && x < FPX && fine[y * FPX + x] > 8) { m = 1; break; }
    tmp[y * PX + c] = m;
  }
  for (let r = 0; r < PX; r++) for (let c = 0; c < PX; c++) {
    let m = 0;
    for (let y = 2 * r - 1; y <= 2 * r + 2; y++) if (y >= 0 && y < FPX && tmp[y * PX + c]) { m = 1; break; }
    out[r * PX + c] = m;
  }
  return out;
}
const sv = { unlimited: true, limitInputPixels: false };
console.log('Zones sense arbres…');
const fineGen = await sharp(Buffer.from(forbidSvg(3, 2.5, true)), sv).removeAlpha().extractChannel(0).raw().toBuffer();
const fineOsm = await sharp(Buffer.from(forbidSvg(0.3, 0.5, false)), sv).removeAlpha().extractChannel(0).raw().toBuffer();
const noGen = erode(fineGen), noOsm = erode(fineOsm);
// arbres sols i fileres d'OSM (només els que no cauen en una calçada o un edifici)
let treeDots = '', nTree = 0, nTreeOff = 0;
// edificis per cel·la de 50 m (per saber si un punt és dins d'un edifici)
const bldG = new Map();
for (const b of BLD) {
  let mn = [1e9, 1e9], mx = [-1e9, -1e9];
  for (const p of b.outer) { mn = [Math.min(mn[0], p[0]), Math.min(mn[1], p[1])]; mx = [Math.max(mx[0], p[0]), Math.max(mx[1], p[1])]; }
  for (let r = Math.floor(mn[1] / 50); r <= Math.floor(mx[1] / 50); r++) for (let c = Math.floor(mn[0] / 50); c <= Math.floor(mx[0] / 50); c++) { const k = r * 4096 + c; let l = bldG.get(k); if (!l) bldG.set(k, (l = [])); l.push(b.outer); }
}
const inBldAny = (p) => (bldG.get(Math.floor(p[1] / 50) * 4096 + Math.floor(p[0] / 50)) || []).some((r) => inside(p, r));
for (const el of elements) {
  const t = el.tags || {};
  if (t.natural === 'tree' && el.type === 'node') {
    let p = P(el);
    // la posició d'OSM i l'amplada de la calçada són aproximades: un arbre que cau a la calçada es porta a la vorera (1 m de la vora)
    for (let it = 0; it < 3; it++) {
      const sg = onCarriage(p, 0.3);
      if (!sg) break;
      const dx = sg[2] - sg[0], dz = sg[3] - sg[1], L2 = dx * dx + dz * dz || 1e-9;
      const tt = Math.max(0, Math.min(1, ((p[0] - sg[0]) * dx + (p[1] - sg[1]) * dz) / L2));
      const q = [sg[0] + dx * tt, sg[1] + dz * tt];
      let nx = p[0] - q[0], nz = p[1] - q[1], nl = Math.hypot(nx, nz);
      if (nl < 0.05) { nx = -dz; nz = dx; nl = Math.hypot(nx, nz); }
      p = [q[0] + (nx / nl) * (sg[4] + 1), q[1] + (nz / nl) * (sg[4] + 1)];
    }
    if (onCarriage(p, 0.3) || inBldAny(p)) { nTreeOff++; continue; }
    nTree++;
    treeDots += `<circle cx="${(p[0] * s).toFixed(2)}" cy="${(p[1] * s).toFixed(2)}" r="${(3.2 * s).toFixed(2)}"/>`;
  } else if (t.natural === 'tree_row' && el.type === 'way') {
    for (const l of linesOf(el)) treeDots += `<path fill="none" stroke="#fff" stroke-width="${(5 * s).toFixed(2)}" stroke-linecap="round" d="M${l.map((p) => (p[0] * s).toFixed(1) + ' ' + (p[1] * s).toFixed(1)).join('L')}"/>`;
  }
}
{
  // inventari municipal d'arbres: un punt per arbre, amb el radi segons l'amplada de capçada
  const RAD = { estreta: 2.2, mitjana: 3.1, ampla: 4.1, molt_ampla: 5.3 };
  let nM = 0, nOff = 0;
  for (const f of MUNI_TREES_RAW) {
    const pr = f.properties || {}, c = f.geometry?.coordinates?.[0];
    if (!c || ['mort', 'anul.lar', 'anullat'].includes(pr.estat)) continue;
    const p = [c[0] - BBOX.minE, BBOX.maxN - c[1]];
    if (!inMuni(p[0], p[1]) || onCarriage(p, 0.2) || inBldAny(p)) { nOff++; continue; }
    const r = RAD[pr.mida_capcada] || (pr.fase === 'jove' ? 2 : 2.9);
    treeDots += `<circle cx="${(p[0] * s).toFixed(2)}" cy="${(p[1] * s).toFixed(2)}" r="${(r * s).toFixed(2)}"/>`;
    nM++;
  }
  console.log(`  ${nM} arbres de l'inventari municipal (${nOff} descartats)`);
  // arbres de la base topogràfica (tots els arbres aïllats, públics i privats)
  let nC = 0;
  for (const q of CP('Arbre')) {
    const p = [q[0], q[1]];
    if (!inMuni(p[0], p[1]) || onCarriage(p, 0.2) || inBldAny(p)) continue;
    treeDots += `<circle cx="${(p[0] * s).toFixed(2)}" cy="${(p[1] * s).toFixed(2)}" r="${(2.5 * s).toFixed(2)}"/>`;
    nC++;
  }
  if (CARTO) console.log(`  ${nC} arbres de la base topogràfica`);
}
console.log(`  ${nTree} arbres d'OSM (${nTreeOff} descartats: dins d'un edifici o sense lloc fora de la calçada)`);
// oclusió ambiental: taca dels edificis (més fosca com més alts), difuminada
let aoPaths = '';
for (const b of BLD) {
  const floors = b.rise == null ? b.floors : b.h / 3;
  const g = Math.min(255, Math.round(70 + floors * 38));
  aoPaths += `<path fill-rule="evenodd" fill="rgb(${g},${g},${g})" d="${[b.outer, ...b.holes].map(ringPath).join('')}"/>`;
}
console.log('Ràsters…');
const coverBuf = await sharp(Buffer.from(svg('#000', coverLayers)), sv).removeAlpha().raw().toBuffer();
// jardins privats (parcel·les amb vegetació a l'ortofoto): densitat segons la seva fracció de verd, per sobre dels usos
const gardenDens = GARDENS.map((q) => `<path fill-rule="evenodd" fill="rgb(${q.dens},${q.dens},${q.dens})" d="${q.polys.map((pl) => pl.map(ringPath).join('')).join('')}"/>`).join('');
const genBuf = await sharp(Buffer.from(svg('#000', densLayers, gardenDens)), sv).removeAlpha().extractChannel(0).raw().toBuffer();
const osmBuf = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="0 0 ${PX} ${PX}"><rect width="100%" height="100%" fill="#000"/><g fill="#fff">${treeDots}</g></svg>`), sv).removeAlpha().extractChannel(0).raw().toBuffer();
// Copes reals vistes a l'ortofoto (l'ortofoto no es mostra mai): a cada cel·la de 4 m, la fracció de píxels de copa
// (verd oliva fosc: més verd que blau i fosc; la gespa és més clara i l'ombra sobre paviment, blavosa). Així surten els
// arbres de places, rambles, mitjanes, voreres i parcs on són de debò, encara que no estiguin mapats a OSM.
const canopy = JOB?.sources.lidar ? await fs.readFile(RAW + 'canopy.bin') : new Uint8Array(PX * PX);
if (hasOrtho) {
  const T = 4096, OP = T * 2, so = OP / SIZE, tiles = {};
  for (const n of ['0_0', '0_1', '1_0', '1_1']) tiles[n] = await sharp(RAW + `ortho_${n}.jpg`).removeAlpha().raw().toBuffer();
  const isCan = (i, j) => {
    if (i < 0 || j < 0 || i >= OP || j >= OP) return 0;
    const tb = tiles[(i >= T ? 1 : 0) + '_' + (j >= T ? 1 : 0)], k = ((j % T) * T + (i % T)) * 3;
    const r = tb[k], g = tb[k + 1], b = tb[k + 2], lum = 0.3 * r + 0.59 * g + 0.11 * b;
    return lum < 88 && g > b + 9 && r - g < 14 && lum > 18 ? 1 : 0;
  };
  let nC = 0;
  for (let r = 0; r < PX; r++) for (let c = 0; c < PX; c++) {
    const ci = (c + 0.5) * RES * so, cj = (r + 0.5) * RES * so;
    let k = 0, n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { k += isCan(Math.floor(ci + di * 0.9), Math.floor(cj + dj * 0.9)); n++; }
    const f = k / n, v = Math.round(Math.max(0, Math.min(1, (f - 0.3) / 0.5)) * 235);
    canopy[r * PX + c] = v; if (v) nC++;
  }
  console.log(`  copes de l'ortofoto: ${((nC * RES * RES) / 1e6).toFixed(2)} km²`);
}
const densBuf = Buffer.alloc(PX * PX);
{
  let lost = 0, tot = 0;
  for (let i = 0; i < PX * PX; i++) {
    const g = noGen[i] ? 0 : genBuf[i], o = noOsm[i] ? 0 : Math.max(osmBuf[i], canopy[i]);
    densBuf[i] = Math.max(g, o);
    tot += genBuf[i] > 0; lost += genBuf[i] > 0 && noGen[i];
  }
  console.log(`  ${((lost / tot) * 100).toFixed(1)} % de la superfície amb arbres treta per calçades i edificis`);
}
const aoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="0 0 ${PX} ${PX}"><rect width="100%" height="100%" fill="#000"/>${aoPaths}</svg>`;
const aoBuf = await sharp(Buffer.from(aoSvg), sv).removeAlpha().extractChannel(0).blur(2.4).raw().toBuffer();

// ---------- 2) ombrejat del relleu ----------
const asc = await fs.readFile(RAW + 'dem.asc', 'utf8');
const lines = asc.split('\n');
const hdr = {};
for (let i = 0; i < 6; i++) { const [k, v] = lines[i].trim().split(/\s+/); hdr[k.toUpperCase()] = +v; }
const nc = hdr.NCOLS, nr = hdr.NROWS, cs = hdr.CELLSIZE, x0 = hdr.XLLCORNER - BBOX.minE, zTop = BBOX.maxN - (hdr.YLLCORNER + nr * cs);
const dem = new Float32Array(nc * nr);
{ let p = 0; for (let i = 6; i < lines.length && p < dem.length; i++) for (const t of lines[i].trim().split(/\s+/)) if (t) dem[p++] = +t; }
const H = (x, z) => {
  const fx = Math.min(Math.max((x - x0) / cs - 0.5, 0), nc - 1.001), fz = Math.min(Math.max((z - zTop) / cs - 0.5, 0), nr - 1.001);
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
  return (dem[iz * nc + ix] * (1 - tx) + dem[iz * nc + ix + 1] * tx) * (1 - tz) + (dem[(iz + 1) * nc + ix] * (1 - tx) + dem[(iz + 1) * nc + ix + 1] * tx) * tz;
};
terrainAt = H;
// llum del nord-oest (convenció cartogràfica) combinada amb una mica de llum zenital
const fx = Buffer.alloc(PX * PX * 3);
const L1 = [-0.5, 0.7, -0.5], n1l = Math.hypot(...L1);
for (let r = 0; r < PX; r++)
  for (let c = 0; c < PX; c++) {
    const x = (c + 0.5) * RES, z = (r + 0.5) * RES, e = RES * 1.5;
    const dx = (H(x + e, z) - H(x - e, z)) / (2 * e), dz = (H(x, z + e) - H(x, z - e)) / (2 * e);
    const nx = -dx, ny = 1, nz = -dz, nl = Math.hypot(nx, ny, nz);
    const lam = (nx * L1[0] + ny * L1[1] + nz * L1[2]) / (nl * n1l);
    const hs = Math.max(0, Math.min(1, 0.25 + 0.75 * lam + 0.0 * (ny / nl)));
    const k = (r * PX + c) * 3;
    fx[k] = muniBuf[r * PX + c] > 127 ? densBuf[r * PX + c] : 0;
    // G i B en passos de 4: el fitxer sense pèrdua queda en ~2,3 MB (en lloc de 3,8)
    fx[k + 1] = Math.min(252, Math.round((hs * 255) / 4) * 4);
    fx[k + 2] = aoBuf[r * PX + c] & 0xfc; // oclusió ambiental dels edificis
    coverBuf[k + 1] = 0;
    coverBuf[k + 2] = 0;
  }
const raw3 = { raw: { width: PX, height: PX, channels: 3 } };
// alçada del terreny a 8 m/px, en decímetres (16 bits a G/B): per a corbes de nivell
{
  const HP = PX / 2, hb = Buffer.alloc(HP * HP * 3);
  for (let r = 0; r < HP; r++)
    for (let c = 0; c < HP; c++) {
      const hd = Math.round(Math.min(65535, Math.max(0, H(((c + 0.5) * SIZE) / HP, ((r + 0.5) * SIZE) / HP) * 10)));
      const k = (r * HP + c) * 3;
      hb[k + 1] = hd >> 8; hb[k + 2] = hd & 255;
    }
  await sharp(hb, { raw: { width: HP, height: HP, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(OUT + 'height.webp');
}
// R = classe del sòl: sense pèrdua, perquè la classe ha de ser exacta
await sharp(coverBuf, raw3).webp({ lossless: true, effort: 5 }).toFile(OUT + 'cover.webp');
await sharp(fx, raw3).webp({ lossless: true, effort: 6 }).toFile(OUT + 'fx.webp'); // sense pèrdua: els zeros de densitat han de ser exactes

} // fi de SKIP_RASTER
// ---------- 3) geometria plana: carrers, voreres, vies, piscines ----------
console.log('Carrers…');
const flat = { pos: [], col: [], idx: [] };
// Cada entrada de la paleta és [rol, modulació]. Els estils del visor donen un color a cada rol.
const ROLES = ['water', 'path', 'track', 'footway', 'cycleway', 'sidewalk', 'rail', 'railtrack', 'road', 'marking', 'poolrim', 'pool', 'parking', 'parkingdirt', 'pitch', 'pitchhard', 'pitchclay', 'pitchline', 'plaza', 'kerb', 'gutter', 'garden', 'sleeper', 'railsteel', 'platform', 'manhole', 'markingy', 'markingg', 'markingb', 'drybed'];
const PALETTE = [];
const pal = (c) => { const k = c.join(','); let i = PALETTE.findIndex((q) => q.join(',') === k); if (i < 0) { i = PALETTE.length; PALETTE.push(c); } return i; };
const role = (name, mod = 1) => { const r = ROLES.indexOf(name); if (r < 0) throw new Error('rol ' + name); return [r, +mod.toFixed(2)]; };
const layers = []; // [ordre, fn] per dibuixar en ordre
const Q = QX;
const qv = qvx;
// Les ordres de dibuix (polígon, línia, cercle) es desen tal qual a les peces de la capa plana i el visor les torna
// a executar amb el mateix codi (src/flatgen.js): els triangles d'aquí i els del visor són els mateixos. Les
// coordenades d'entrada ja es quantitzen aquí (passos de 7,6 mm), perquè totes dues bandes partissin del mateix.
const CMDS = [];
const gen = createGen(flat, QMAX);
const qi = (p) => [Math.min(QMAX - 1, Math.round(qv(p[0]) / CSTEP) * CSTEP), Math.min(QMAX - 1, Math.round(qv(p[1]) / CSTEP) * CSTEP)];
// anell sense punts sobrers: fora els que no s'aparten més d'1 cm de la recta (les corbes de la base municipal en
// tenen molts; un 22 % dels punts de la capa base), i els repetits després de quantitzar
const ringQ = (r) => {
  const open = key(r[0]) === key(r[r.length - 1]) ? r.slice(0, -1) : r;
  const s2 = open.length > 4 ? simplify([...open, open[0]], 0.01).slice(0, -1) : open;
  const R = [];
  for (const p of s2.length >= 3 ? s2 : open) { const q = qi(p); if (!R.length || q[0] !== R[R.length - 1][0] || q[1] !== R[R.length - 1][1]) R.push(q); }
  while (R.length > 1 && R[0][0] === R[R.length - 1][0] && R[0][1] === R[R.length - 1][1]) R.pop();
  return R;
};
function pushPoly(outer, inners, color, retry = true) {
  const R = [outer, ...inners].map(ringQ).filter((r, k) => k === 0 || r.length >= 3);
  if (R[0].length < 3) return;
  const rings = R.map((r) => r.map((p) => [p[0] / Q, p[1] / Q]));
  // Si l'àrea triangulada no quadra amb la del polígon, earcut ha fallat (estelles d'un mil·límetre que s'autocreuen,
  // forats d'un centímetre quadrat, anells que es toquen en un punt): sortien tascons de vorada o de vorera pintats per
  // sobre de la calçada. Llavors es neteja el polígon (streets.mjs: cleanPoly) i es torna a triangular.
  if (retry) {
    const flatPts = [], holes = [];
    for (let k = 0; k < rings.length; k++) { if (k) holes.push(flatPts.length / 2); for (const p of rings[k]) flatPts.push(p[0], p[1]); }
    const tri = earcut(flatPts, holes.length ? holes : null);
    let ta = 0;
    for (let i = 0; i < tri.length; i += 3) { const a = tri[i] * 2, b = tri[i + 1] * 2, c = tri[i + 2] * 2; ta += Math.abs((flatPts[a] - flatPts[c]) * (flatPts[b + 1] - flatPts[a + 1]) - (flatPts[a] - flatPts[b]) * (flatPts[c + 1] - flatPts[a + 1])) / 2; }
    const pa = Math.abs(area(rings[0])) - rings.slice(1).reduce((t, h) => t + Math.abs(area(h)), 0);
    if (Math.abs(ta - pa) > 0.02 + pa * 1e-4) { for (const e of cleanPoly(outer, inners)) pushPoly(e.outer, e.holes, color, false); return; }
  }
  const ci = pal(color), v0 = flat.pos.length / 2, i0 = flat.idx.length;
  gen.poly(rings, ci);
  CMDS.push({ t: 0, ci, v0, nt: (flat.idx.length - i0) / 3, rings: R });
}
function pushLine(pts, width, color, dash = 0, caps = false, tol = 0.5) {
  const tans = dash ? null : pts.tan;
  pts = simplify(pts, tol);
  const [cap0, cap1] = Array.isArray(caps) ? caps : [caps, caps];
  // Reservem els dos codis extrems per detectar la saturació dels paquets antics.
  for (const part of clipLine(pts, CSTEP / Q, (QMAX - 1 - CSTEP) / Q)) {
    const first = part[0] === pts[0], last = part.at(-1) === pts.at(-1);
    emitLine(part, width, color, dash, first && cap0, last && cap1,
      tans && [first && tans[0], last && tans[1]]);
  }
}
function emitLine(pts, width, color, dash, cap0, cap1, tans) {
  const P = [];
  for (const p of pts) { const q = qi(p); if (!P.length || q[0] !== P[P.length - 1][0] || q[1] !== P[P.length - 1][1]) P.push(q); }
  if (P.length < 2) return;
  const w = Math.round(width * 1000) / 1000, dq = dash ? [Math.round(dash[0] * 1000) / 1000, Math.round(dash[1] * 1000) / 1000] : 0;
  const tq = tans && (tans[0] || tans[1]) ? [tans[0] ? angQ(tans[0]) : null, tans[1] ? angQ(tans[1]) : null] : null;
  const tf = tq && tq.map((a) => (a == null ? null : [Math.cos((a / 4096) * 2 * Math.PI), Math.sin((a / 4096) * 2 * Math.PI)]));
  const ci = pal(color), v0 = flat.pos.length / 2, i0 = flat.idx.length;
  gen.line(P.map((p) => [p[0] / Q, p[1] / Q]), w, ci, dq, !!cap0, !!cap1, tf);
  CMDS.push({ t: 1, ci, v0, nt: (flat.idx.length - i0) / 3, pts: P, w, dash: dq, caps: [!!cap0, !!cap1], tans: tq });
}
function grow(ring, d) {
  const c = ring.reduce((a, q) => [a[0] + q[0] / ring.length, a[1] + q[1] / ring.length], [0, 0]);
  return ring.map((q) => { const l = Math.hypot(q[0] - c[0], q[1] - c[1]) || 1; return [q[0] + ((q[0] - c[0]) / l) * d, q[1] + ((q[1] - c[1]) / l) * d]; });
}
function disc(p, r, color, seg = 8) {
  const q = qi(p), rr = Math.round(r * 1000) / 1000, ci = pal(color), v0 = flat.pos.length / 2, i0 = flat.idx.length;
  gen.disc([q[0] / Q, q[1] / Q], rr, ci, seg);
  CMDS.push({ t: 2, ci, v0, nt: (flat.idx.length - i0) / 3, p: q, r: rr, seg });
}
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  // línia tancada (primer = últim): es parteix pel punt més llunyà i se simplifica cada meitat (si no, la recta de
  // referència fa zero i tota la línia es reduïa a un punt: bucles de gir, rotondes d'una sola via)
  const n0 = pts.length - 1;
  if (n0 >= 3 && Math.hypot(pts[0][0] - pts[n0][0], pts[0][1] - pts[n0][1]) < 1e-6) {
    let far = 1, fd = -1;
    for (let i = 1; i < n0; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    const A = simplify(pts.slice(0, far + 1), tol), B = simplify(pts.slice(far), tol);
    return [...A, ...B.slice(1)];
  }
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, az] = pts[a], [bx, bz] = pts[b], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function dashed(pts, [on, offLen]) {
  const out = []; let cur = [], acc = 0, drawing = true;
  for (let i = 0; i < pts.length - 1; i++) {
    let a = pts[i]; const b = pts[i + 1];
    let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (segLen > 0) {
      const lim = drawing ? on : offLen, step = Math.min(lim - acc, segLen), t = step / segLen;
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (drawing) { if (!cur.length) cur.push(a); cur.push(p); }
      acc += step; segLen -= step; a = p;
      if (acc >= lim - 1e-6) { if (drawing && cur.length) out.push(cur); cur = []; drawing = !drawing; acc = 0; }
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

const rank = Object.keys(ROAD);
const ROAD_MOD = { pedestrian: 1, motorway: 0.8, trunk: 0.83, primary: 0.87, secondary: 0.9, tertiary: 0.94, residential: 1, unclassified: 1.03, living_street: 1.14, service: 1.06 };
const MINOR_ROLE = { path: role('path'), track: role('track'), bridleway: role('path'), footway: role('footway'), cycleway: role('cycleway'), steps: role('footway') };
const water = elements.filter((e) => e.type === 'way' && ['river', 'stream', 'canal'].includes(e.tags?.waterway) && surfaceWay(e.tags));

// jardins: parcel·les residencials amb vegetació (cadastre + ortofoto) i gespa i jardins mapats a OSM, sota de tot
{
  let nOsmG = 0;
  for (const q of GARDENS) for (const pl of q.polys) pushPoly(pl[0], pl.slice(1), role('garden', q.mod));
  for (const el of elements) {
    const t = el.tags || {};
    if (el.type === 'node' || t.building || !(t.leisure === 'garden' || t.landuse === 'grass' || (t.landuse === 'village_green'))) continue;
    for (const poly of polygons(el) || []) {
      const r = openRing(poly.outer), a = Math.abs(area(r));
      if (a > 30000 || !inMuni(...centroid(r))) continue; // els prats grans ja els fa el sòl
      pushPoly(poly.outer, poly.inners, role('garden', hash(el.id) < 0.5 ? 1 : 0.96)); nOsmG++;
    }
  }
  // Gespa de vora nítida: els parcs, prats i gespes grans d'OSM i els espais verds que manté l'Ajuntament (parcs,
  // jardins, mitjanes i rotondes, verd d'equipaments) es dibuixen com a polígons, no amb el ràster de 4 m (que deixava
  // les vores borroses i fora de lloc). Camins, places, pistes i carrers s'hi pinten a sobre.
  let nPark = 0, nMuniG = 0;
  for (const el of elements) {
    const t = el.tags || {};
    if (el.type === 'node' || t.building) continue;
    const big = t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'village_green';
    const park = t.leisure === 'park' || t.leisure === 'golf_course' || t.landuse === 'recreation_ground' || (t.landuse === 'meadow' && !t.meadow) || t.natural === 'grassland';
    if (!big && !park) continue;
    for (const poly of polygons(el) || []) {
      const r = openRing(poly.outer), a = Math.abs(area(r));
      if ((big && a <= 30000) || a > 2.5e6 || !(inMuni(...centroid(r)) || r.some((q) => inMuni(q[0], q[1])))) continue;
      pushPoly(poly.outer, poly.inners, role('garden', park ? 0.98 : 1)); nPark++;
    }
  }
  const GREEN_MOD = { parcs: 0.99, jardins: 1, 'elements de vialitat': 0.97, 'espais verds en equipaments': 1, 'altres espais lliures': 0.93, "espais de transició amb l'entorn": 0.92, 'espais vinculats a la xarxa hidrogràfica': 0.94 };
  const LL = (c) => { const [e, n] = toUTM([c[0], c[1]]); return [e - BBOX.minE, BBOX.maxN - n]; };
  for (const f of MUNI_GREEN_RAW) {
    const md = GREEN_MOD[f.properties?.categoria];
    if (!md || !f.geometry) continue;
    for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const rings = poly.map((r) => r.map(LL)).filter((r) => r.length > 3);
      if (!rings.length || Math.abs(area(openRing(rings[0]))) < 4) continue;
      pushPoly(rings[0], rings.slice(1), role('garden', md)); nMuniG++;
    }
  }
  for (const l of CARTO?.lines.ParterreGespa || []) { const r = openRing(l); if (r.length > 2 && key(l[0]) === key(l[l.length - 1]) && inMuni(r[0][0], r[0][1])) { pushPoly(l, [], role('garden')); nMuniG++; } }
  console.log(`  gespa nítida: ${nPark} parcs i prats d'OSM, ${nMuniG} espais verds municipals`);
  console.log(`  ${GARDENS.length} jardins de parcel·la, ${nOsmG} gespes i jardins d'OSM`);
}

// aparcaments i pistes esportives, nítids
for (const el of elements) {
  const t = el.tags || {};
  if (t.amenity === 'parking' && t.parking !== 'underground' && !t.building) {
    const dirt = ['dirt', 'gravel', 'unpaved', 'ground', 'grass', 'fine_gravel', 'compacted', 'sand'].includes(t.surface);
    for (const poly of polygons(el) || []) pushPoly(poly.outer, poly.inners, role(dirt ? 'parkingdirt' : 'parking'));
  }
}
for (const el of elements) {
  const t = el.tags || {};
  if (t.leisure !== 'pitch') continue;
  const color = ['tennis', 'padel'].includes(t.sport) ? role('pitchhard', 0.95 + hash(el.id) * 0.1) : ['basketball', 'athletics', 'multi'].includes(t.sport) ? role('pitchclay', 0.95 + hash(el.id) * 0.1) : role('pitch', 0.95 + hash(el.id) * 0.1);
  for (const poly of polygons(el) || []) {
    pushPoly(poly.outer, poly.inners, color);
    const ins = offsetRing(cleanRingC(openRing(poly.outer)), -0.6), pl = ins.length === 1 ? ins[0].outer : grow(openRing(poly.outer), -0.6);
    // línia de perímetre només a les pistes que en tenen (no a un skatepark, una pista de petanca o un picador), i
    // només si el desplaçament cap endins dona un sol anell (en pistes primes o en L sortia per fora)
    if (ins.length === 1 && !['skateboard', 'equestrian', 'boules', 'beachvolleyball', 'athletics', 'climbing', 'bmx', 'archery', 'shooting', 'karting', 'motor'].includes(t.sport)) pushLine(pl.concat([pl[0], pl[1]]), 0.22, role('pitchline'), 0, false, 0.02);
  }
}
let triPrev = 0;
const stage = (n) => { if (process.env.STAGES) console.log('   ', n, (flat.idx.length / 3 - triPrev) | 0); triPrev = flat.idx.length / 3; };
stage('aparcaments i pistes');
// ordre: rieres, camins, places, voreres, vies, carrers (de menors a majors), ponts, carrils bici, marques, piscines
for (const w of water) {
  const t = w.tags, river = t.waterway === 'river';
  const width = +t.width >= .5 && +t.width <= 100 ? +t.width : river ? 8 : 2.2;
  // Un curs estacional no es representa com a sec permanent.
  const color = t.dry === 'yes' ? role('drybed') : role('water', t.intermittent === 'yes' || t.seasonal === 'yes' ? .82 : 1);
  for (const l of linesOf(w)) river ? pushLine(smoothAny(l), width, color, 0, false, .05) : pushLine(l, width, color);
}
stage('rieres');
// La màscara final del terme es manté. Respectem els buits dels molls.
for (const el of elements) {
  const t = el.tags || {}, w = portWidth(t);
  if (!w || el.type === 'node' || t.highway) continue;
  const color = t.man_made === 'pier' ? role('sidewalk') : role('track', .88);
  if (el.type === 'relation' || (el.geometry?.length >= 4 &&
      el.geometry[0].lon === el.geometry.at(-1).lon && el.geometry[0].lat === el.geometry.at(-1).lat && t.area !== 'no')) {
    for (const poly of polygons(el) || []) if (poly.outer.length >= 4) pushPoly(openRing(poly.outer), poly.inners.map(openRing), color);
  } else for (const line of linesOf(el)) if (line.length >= 2) pushLine(line, w, color, 0, false, .03);
}
for (const k of ['path', 'track', 'bridleway', 'footway', 'cycleway', 'steps'])
  for (const w of roads.filter((r) => r.tags.highway === k)) {
    // corriols i pistes: prims, com abans; voreres i carrils bici: suavitzats
    if (k === 'footway' || k === 'cycleway') for (const l of centre(w)) pushLine(l, ROAD[k][0], MINOR_ROLE[k], 0, false, 0.15);
    else for (const l of linesOf(w)) pushLine(l, ROAD[k][0], MINOR_ROLE[k]);
  }
stage('camins');
// zones de vianants (polígons highway=pedestrian, area=yes)
for (const el of elements) {
  const t = el.tags || {};
  if (el.type === 'node' || !(t.highway === 'pedestrian' && t.area === 'yes')) continue;
  for (const poly of polygons(el) || []) pushPoly(poly.outer, poly.inners, role('plaza'));
}
// tap rodó només als extrems on la via no continua en una altra (cruïlles i finals)
const portalK = new Set(PORTALS.map((q) => q.k));
const capsOf = (w, i) => { const l = rawL.get(w.id)[i]; return [!phantom(l, true, 'car') && !portalK.has(key(l[0])), !phantom(l, false, 'car') && !portalK.has(key(l[l.length - 1]))]; };
// ---------- cantonades arrodonides a les cruïlles ----------
// A cada node on es troben dues o més vies (de cotxe, o dues de vianants), per a cada parell de braços veïns (en ordre
// angular) es calcula un arc de radi R tangent a les dues vores de calçada (radi de gir real: ~4 m als carrers, 5–8 m a
// les vies principals). La falca entre la cantonada viva i l'arc es pinta de calçada; la vorada i la rigola segueixen
// l'arc, i la vora de fora de la vorera també s'arrodoneix (arc tangent a les dues vores exteriors).
const FILLETS = [];
{
  const R_OF = { motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, residential: 4, unclassified: 4, living_street: 3, service: 2.5, pedestrian: 3 };
  const rOf = (k) => (k.endsWith('_link') ? 7 : R_OF[k] || 3.5);
  const fwys = roads.filter((w) => (CAR.includes(w.tags.highway) || w.tags.highway === 'pedestrian') && !['driveway', 'parking_aisle'].includes(w.tags.service));
  const at = new Map();
  for (const w of fwys) for (const l of rawL.get(w.id)) for (const p of l) { const k = key(p); let a = at.get(k); if (!a) at.set(k, (a = new Set())); a.add(w); }
  const lvl = (t) => (+t.layer || 0) + ((t.bridge && t.bridge !== 'no') ? 10 : 0) + (t.tunnel && t.tunnel !== 'no' ? -10 : 0);
  const cr = (a, b) => a[0] * b[1] - a[1] * b[0];
  for (const [k, ws] of at) {
    if (ws.size < 2) continue;
    const W = [...ws];
    if (new Set(W.map((w) => lvl(w.tags))).size > 1) continue; // pont sobre una altra via: no és cruïlla
    const nPed = W.filter((w) => w.tags.highway === 'pedestrian').length;
    if (nPed && nPed < W.length) continue; // vianants + cotxes: la zona de vianants és elevada, la vorada continua
    // braços: direcció (a ~6 m) i llargada fins a la cruïlla següent
    const arms = [];
    let node = null;
    for (const w of W) for (const l of centre(w)) for (let i = 0; i < l.length; i++) {
      if (key(l[i]) !== k) continue;
      node = l[i];
      for (const dir of [1, -1]) {
        let j = i, acc = 0, dpt = null, len = 0;
        while (j + dir >= 0 && j + dir < l.length) {
          const a = l[j], b = l[j + dir]; acc += Math.hypot(b[0] - a[0], b[1] - a[1]); j += dir;
          if (!dpt && acc >= 6) {
            const f = (acc - 6) / Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]));
            dpt = [b[0] + f * (a[0] - b[0]), b[1] + f * (a[1] - b[1])];
          }
          len = acc;
          if ((at.get(key(b))?.size || 0) >= 2) break;
        }
        if (j === i) continue;
        if (!dpt) dpt = l[j];
        const dx = dpt[0] - l[i][0], dz = dpt[1] - l[i][1], dl = Math.hypot(dx, dz);
        if (dl < 0.5) continue;
        arms.push({ w, d: [dx / dl, dz / dl], len, a: Math.atan2(dz, dx), e: carWidth(w.tags) / 2, sw: !!ROAD[w.tags.highway][2] && !['no', 'none'].includes(w.tags.sidewalk) });
      }
    }
    if (arms.length < 2 || !node) continue;
    arms.sort((p, q) => p.a - q.a);
    for (let i = 0; i < arms.length; i++) {
      const A = arms[i], B = arms[(i + 1) % arms.length];
      if (A === B || (arms.length === 2 && i === 1 && A.w === B.w)) continue;
      let th = B.a - A.a; if (th <= 0) th += 2 * Math.PI;
      if (th < (25 * Math.PI) / 180 || th > (160 * Math.PI) / 180) continue;
      const sn = Math.sin(th);
      const nA = [-A.d[1], A.d[0]], nB = [B.d[1], -B.d[0]];
      // punt de les dues vores desplaçades (eA + r, eB + r): t al llarg de A, s al llarg de B
      const solve = (eA, eB) => { const v = [nB[0] * eB - nA[0] * eA, nB[1] * eB - nA[1] * eA]; return [cr(v, B.d) / sn, cr(v, A.d) / sn]; };
      const fil = (eA, eB, R) => {
        const [t, s2] = solve(eA + R, eB + R), [tk, sk] = solve(eA, eB);
        const C = [node[0] + nA[0] * (eA + R) + A.d[0] * t, node[1] + nA[1] * (eA + R) + A.d[1] * t];
        const K = [node[0] + nA[0] * eA + A.d[0] * tk, node[1] + nA[1] * eA + A.d[1] * tk];
        const TA = [node[0] + nA[0] * eA + A.d[0] * t, node[1] + nA[1] * eA + A.d[1] * t];
        const TB = [node[0] + nB[0] * eB + B.d[0] * s2, node[1] + nB[1] * eB + B.d[1] * s2];
        return { C, K, TA, TB, t, s: s2, R };
      };
      let R = (rOf(A.w.tags.highway) + rOf(B.w.tags.highway)) / 2;
      if (ROUND.has(A.w.id) || ROUND.has(B.w.id)) R = Math.max(R, 6);
      // el punt de tangència no pot passar de la meitat del braç (ni de 25 m): si cal, radi més petit
      const f0 = fil(A.e, B.e, 0), f1 = fil(A.e, B.e, 1);
      const lim = (len, v0, v1) => (v1 - v0 > 1e-6 ? (Math.min(len * 0.5, 25) - v0) / (v1 - v0) : 99);
      R = Math.min(R, lim(A.len, f0.t, f1.t), lim(B.len, f0.s, f1.s));
      if (!(R >= 0.8)) continue;
      const f = fil(A.e, B.e, R);
      if (f.t <= 0 || f.s <= 0) continue;
      // vora de fora de la vorera (2,5 m): arc tangent a les dues vores exteriors, una mica més tancat
      let fs = null;
      if (A.sw && B.sw) {
        const Rs = Math.max(1, R - 1.5), g = fil(A.e + 2.5, B.e + 2.5, Rs);
        if (g.t > 0 && g.s > 0 && g.t < A.len * 0.6 && g.s < B.len * 0.6) fs = g;
      }
      const narrow = A.e <= B.e ? A.w : B.w;
      FILLETS.push({ ...f, fs, kerb: A.sw && B.sw, ped: nPed > 0, k: narrow.tags.highway, rKC: Math.hypot(f.K[0] - f.C[0], f.K[1] - f.C[1]) });
    }
  }
}
// arc de C, de P a Q pel camí curt, radi r
function arcPts(C, P, Q, r) {
  const a0 = Math.atan2(P[1] - C[1], P[0] - C[0]);
  let da = Math.atan2(Q[1] - C[1], Q[0] - C[0]) - a0;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  const n = Math.max(3, Math.min(16, Math.ceil((Math.abs(da) * r) / 0.5)));
  return Array.from({ length: n + 1 }, (_, i) => [C[0] + Math.cos(a0 + (da * i) / n) * r, C[1] + Math.sin(a0 + (da * i) / n) * r]);
}
// falca entre la cantonada viva K i l'arc
const filletPoly = (f) => [f.K, ...arcPts(f.C, f.TA, f.TB, f.R)];
// ---------- superfícies de carrer: unió de polígons (scripts/streets.mjs) ----------
// calçades a cel obert per classe, voreres, illetes, vorades i rigoles, totes del mateix contorn
const carOrder = ['service', 'pedestrian', 'living_street', 'unclassified', 'residential', 'tertiary_link', 'tertiary', 'secondary_link', 'secondary', 'primary_link', 'primary', 'trunk_link', 'trunk', 'motorway_link', 'motorway'];
const isBridge = (t) => (t.bridge && t.bridge !== 'no') || +t.layer > 0;
// boques de túnel alineades amb el final de la via a cel obert (la calçada s'hi talla perpendicular i la llosa hi
// encaixa): direcció dels darrers ~4 m de la línia suavitzada que arriba a la boca
{
  const ends = new Map();
  const addEnd = (L) => {
    for (const atEnd of [false, true]) {
      const A = atEnd ? L : L.slice().reverse(), P = A[A.length - 1];
      let j = A.length - 2, acc = 0;
      while (j > 0 && acc < 4) { acc += Math.hypot(A[j + 1][0] - A[j][0], A[j + 1][1] - A[j][1]); if (acc < 4) j--; }
      const dx = P[0] - A[j][0], dz = P[1] - A[j][1], dl = Math.hypot(dx, dz);
      if (dl > 0.3) ends.set(key(P), [dx / dl, dz / dl]);
    }
  };
  for (const w of roads) if (CAR.includes(w.tags.highway)) for (const l of centre(w)) addEnd(l);
  for (const w of rails) for (const l of linesOf(w)) addEnd(dedupe(l));
  let nA = 0;
  for (const q of PORTALS) { const d = ends.get(q.k); if (d && d[0] * q.d[0] + d[1] * q.d[1] > 0.5) { q.d = d; nA++; } }
  console.log(`  ${nA} de ${PORTALS.length} boques alineades amb la via`);
}
const SURF = (() => {
  const t0 = Date.now(), items = [];
  for (const w of roads) {
    const t = w.tags, k = t.highway;
    if (!CAR.includes(k) || isBridge(t)) continue;
    const sw = !!ROAD[k][2] && !['no', 'none'].includes(t.sidewalk);
    const kerbless = ['driveway', 'parking_aisle', 'drive-through'].includes(t.service);
    const under = (+t.layer || 0) < 0;
    // (trossos de via de menys de 4 m sense cap connexió: restes de geometria que falta a les dades, no carrers)
    const lone = (l) => { let L = 0; for (let i = 1; i < l.length; i++) L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return L < 4 && [l[0], l[l.length - 1]].every((p) => (nodeUse.get('car|' + key(p)) || 0) <= 1); };
    for (const l of centre(w)) if (!lone(l)) items.push({ line: simplify(l, 0.04), width: carWidth(t), cls: carOrder.indexOf(k), sidewalk: sw && !kerbless && !under, kerbless, under });
  }
  const fillets = FILLETS.filter((f) => !f.ped).map((f) => ({ poly: filletPoly(f), cls: carOrder.indexOf(f.k) }));
  const swFillets = FILLETS.filter((f) => f.fs && !f.ped).map((f) => filletPoly(f.fs));
  // boques de túnel: la calçada (i la vorera) s'acaben en sec a la boca
  const cuts = PORTALS.map((q) => { const n = [-q.d[1], q.d[0]], L = q.hw + 3, D = q.hw + 4; return [[0, -L], [D, -L], [D, L], [0, L]].map(([a, b]) => [q.P[0] + q.d[0] * a + n[0] * b, q.P[1] + q.d[1] * a + n[1] * b]); });
  const r = streetSurfaces({ items, fillets, swFillets, cuts, SIZE });
  if (STREETS) {
    const t1 = Date.now();
    const land = [];
    for (const [n, urban, kerb] of [['Vorera', 1, 1], ['Vorera_Parterre', 1, 1], ['Vorera_Plaça', 1, 1], ['Vorera_CarrilBici', 1, 1], ['Vorera_Terra', 1, 1], ['Vorera_Escala', 1, 1], ['Carrer_Vianantitzat', 1, 1], ['IllaUrbana', 1, 0], ['Illa_espai_verd', 0, 0], ['Espai_verd', 0, 0], ['Espai_natural_Collserola', 0, 0], ['Espai_natural_Galliners', 0, 0], ['Espai_torrent_riera', 0, 0]])
      for (const rings of SPo(n)) land.push({ rings, urban: !!urban, kerb: !!kerb });
    // els ponts també surten de la base (que és una vista zenital: el tauler és la calçada que es veu)
    for (const w of roads) if (CAR.includes(w.tags.highway) && isBridge(w.tags)) for (const l of centre(w)) items.push({ line: simplify(l, 0.04), width: carWidth(w.tags), cls: carOrder.indexOf(w.tags.highway), bridge: true, viaduct: ['motorway', 'motorway_link', 'trunk', 'trunk_link'].includes(w.tags.highway) });
    realSurfaces(r, { items, cuts, land, asphalt: [...SPo('Calçada'), ...SPo('Calçada_a_nivell')], rails: rails.flatMap((w) => linesOf(w).map(smoothAny)).filter((l) => l.length > 1), SIZE });
    console.log(`  carrers reals (base topogràfica): ${r.stats.real} peces, ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  }
  if (process.env.DIAG) {
    const D = r.diag || [];
    console.log('DIAG vorada sobre asfalt:', D.length, 'trossos,', D.reduce((n, d) => n + d[2], 0).toFixed(0), 'm²');
    // vies a prop de cada tros (per saber quina mena de via ho provoca)
    const tagsNear = (x, z) => roads.filter((w) => CAR.includes(w.tags.highway) && centre(w).some((l) => l.some((p) => Math.hypot(p[0] - x, p[1] - z) < 12))).map((w) => w.tags.highway + (w.tags.service ? ':' + w.tags.service : '') + (isBridge(w.tags) ? ':BRIDGE' : '') + (w.tags.layer ? ':L' + w.tags.layer : '') + (w.tags.sidewalk ? ':sw=' + w.tags.sidewalk : ''));
    const cnt = {};
    for (const d of D) for (const t of new Set(tagsNear(d[0], d[1]))) cnt[t] = (cnt[t] || 0) + 1;
    console.log('DIAG vies a prop:', JSON.stringify(Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 25)));
    for (const d of D.sort((a, b) => b[2] - a[2]).slice(0, 12)) console.log('DIAG', d.join(' '), tagsNear(d[0], d[1]).join(' | '));
  }
  console.log(`  superfícies de carrer: ${r.stats.tiles} peces, ${r.stats.holes} illes, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const nv = (arr) => arr.reduce((n, e) => n + e.outer.length + e.holes.reduce((m, h) => m + h.length, 0), 0);
  console.log('    vèrtexs: vorera', nv(r.sidewalk), 'calçada', [...r.road.values()].reduce((n, a) => n + nv(a), 0), 'illes', nv(r.island), 'rigola', nv(r.gutter), 'vorada', nv(r.kerb));
  return r;
})();
for (const e of SURF.sidewalk) pushPoly(e.outer, e.holes, role('sidewalk'));
if (STREETS) {
  // carrers de vianants d'OSM a sota de tot: les voreres i places reals els tapen on n'hi ha
  for (const w of roads.filter((r) => r.tags.highway === 'pedestrian')) centre(w).forEach((l, i) => pushLine(l, carWidth(w.tags), role('plaza'), 0, capsOf(w, i), 0.12));
  // voreres reals (i les seves variants), amb els escocells dels arbres
  const any = (rings) => rings[0].some((q) => inMuni(q[0], q[1]));
  let nV = 0;
  for (const [n, rl] of [['Vorera', role('sidewalk')], ['Vorera_Escala', role('sidewalk', 0.95)], ['Vorera_Plaça', role('plaza')], ['Carrer_Vianantitzat', role('plaza')], ['Vorera_Terra', role('path')], ['Vorera_CarrilBici', role('cycleway')], ['Vorera_Parterre', role('garden', 0.99)]])
    for (const rings of SPo(n)) if (any(rings)) { pushPoly(rings[0], rings.slice(1), rl); nV++; }
  for (const rings of SPo('Illa_espai_verd')) if (any(rings) && Math.abs(area(openRing(rings[0]))) < 3000) pushPoly(rings[0], rings.slice(1), role('garden', 0.97));
  let nE = 0;
  for (const rings of SPo('Escocell')) if (any(rings)) { pushPoly(rings[0], [], role('track', 0.8)); nE++; }
  console.log(`  ${nV} voreres reals, ${nE} escocells`);
}
// ---------- revisió automàtica de la geometria de carrer (QA=1 la mostra amb els llocs) ----------
const QA = { issues: {}, at: {} };
const qaAdd = (kind, p, extra = '') => { if (!inMuni(p[0], p[1])) return; QA.issues[kind] = (QA.issues[kind] || 0) + 1; (QA.at[kind] ||= []).push(p.map((v) => Math.round(v)).join(' ') + (extra ? ' ' + extra : '')); };
// asfalt: peces de calçada (amb forats) indexades per cel·les de 50 m
const asph = new Map();
for (const arr of SURF.road.values()) for (const e of arr) {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const q of e.outer) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[1]); x1 = Math.max(x1, q[0]); z1 = Math.max(z1, q[1]); }
  e.bb = [x0, z0, x1, z1];
  for (let j = Math.floor(z0 / 50); j <= Math.floor(z1 / 50); j++) for (let i = Math.floor(x0 / 50); i <= Math.floor(x1 / 50); i++) { const k = j * 4096 + i; let l = asph.get(k); if (!l) asph.set(k, (l = [])); l.push(e); }
}
const onAsphalt = (p) => (asph.get(Math.floor(p[1] / 50) * 4096 + Math.floor(p[0] / 50)) || []).some((e) => p[0] >= e.bb[0] && p[0] <= e.bb[2] && p[1] >= e.bb[1] && p[1] <= e.bb[3] && inside(p, e.outer) && !e.holes.some((h) => inside(p, h)));
{
  const areaOf = (e) => Math.abs(area(e.outer)) - e.holes.reduce((a, h) => a + Math.abs(area(h)), 0);
  const cOf = (r) => r.reduce((a, q) => [a[0] + q[0] / r.length, a[1] + q[1] / r.length], [0, 0]);
  const brd = (e) => e.outer.some((q) => Math.abs(q[0] / 400 - Math.round(q[0] / 400)) < 3e-5 || Math.abs(q[1] / 400 - Math.round(q[1] / 400)) < 3e-5);
  for (const e of SURF.kerb) if (areaOf(e) < 0.12 && !brd(e)) qaAdd('vorada: tros solt < 0,7 m', cOf(e.outer));
  for (const e of SURF.sidewalk) if (areaOf(e) < 0.5 && !brd(e)) qaAdd('vorera: bocí < 0,5 m²', cOf(e.outer));
  for (const e of SURF.gutter) if (areaOf(e) < 0.1 && !brd(e)) qaAdd('rigola: tros solt', cOf(e.outer));
  for (const d of SURF.diag || []) qaAdd('vorada sobre asfalt', d);
}
stage('places i voreres');
const railL = rails.flatMap((w) => linesOf(w).map(smoothAny));
// Via del tren: esplanada (rail), llit de balast per via (railtrack), travesses de formigó cada 60 cm i els dos carrils
// d'acer amb l'ample real (1.435 mm FGC, 1.668 mm Adif). De lluny, travesses i carrils es fonen amb el balast (visor).
const alongLine = (l, step, s0, fn) => {
  let acc = -s0;
  for (let i = 0; i + 1 < l.length; i++) {
    const a = l[i], b = l[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    let t = acc < 0 ? -acc : (step - (acc % step)) % step;
    for (; t <= L; t += step) fn([a[0] + d[0] * t, a[1] + d[1] * t], d);
    acc += L;
  }
};
const offsetPts = (l, o) => l.map((b, i) => {
  const a = l[Math.max(i - 1, 0)], c = l[Math.min(i + 1, l.length - 1)];
  let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
  const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
  d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
  if (i === 0) d1 = d2; if (i === l.length - 1) d2 = d1;
  let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
  const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
  const mi = 1 / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
  return [b[0] + nx * o * mi, b[1] + nz * o * mi];
});
const railW = rails.map((w) => ({ w, lines: linesOf(w).map(smoothAny).filter((l) => l.length > 1) }));
for (const l of railL) pushLine(l, 6.2, role('rail'), 0, false, 0.12);
for (const l of railL) pushLine(l, 3.5, role('railtrack'), 0, false, 0.12);
{
  const SL = role('sleeper'), SL2 = role('sleeper', 0.93), ST = role('railsteel');
  let nS = 0, km = 0;
  for (const { w, lines } of railW) {
    const hg = railGauge(w.tags) / 2 + 0.035;
    for (const l of lines) {
      alongLine(l, 0.6, 0.3, (p, d) => {
        if (!inMuni(p[0], p[1], 30)) return;
        const n = [-d[1], d[0]], a = Math.max(.72, hg + .54), b = 0.13;
        pushPoly([[p[0] - n[0] * a - d[0] * b, p[1] - n[1] * a - d[1] * b], [p[0] + n[0] * a - d[0] * b, p[1] + n[1] * a - d[1] * b], [p[0] + n[0] * a + d[0] * b, p[1] + n[1] * a + d[1] * b], [p[0] - n[0] * a + d[0] * b, p[1] - n[1] * a + d[1] * b]], [], nS % 7 === 3 ? SL2 : SL);
        nS++; km += 0.0006;
      });
    }
  }
  for (const { w, lines } of railW) {
    const hg = railGauge(w.tags) / 2 + 0.035;
    for (const l of lines) for (const sd of [-1, 1]) pushLine(offsetPts(l, sd * hg), 0.15, ST, 0, false, 0.02);
  }
  console.log(`  via: ${nS} travesses (${km.toFixed(1)} km de via al terme)`);
}
// andanes: llosa de formigó amb la vora de seguretat pintada
{
  let nP = 0;
  for (const el of elements) {
    const t = el.tags || {};
    if (el.type === 'node' || !(t.railway === 'platform' || (t.public_transport === 'platform' && (t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes')))) continue;
    if (t.tunnel === 'yes' || t.location === 'underground' || +t.layer < 0 || +t.level < 0) continue;
    const polys = polygons(el) || [];
    if (polys.length) {
      for (const poly of polys) {
        const r = openRing(poly.outer);
        if (r.length < 3 || !inMuni(...centroid(r), 30)) continue;
        pushPoly(poly.outer, poly.inners, role('platform'));
        pushLine([...r, r[0], r[1]], 0.35, role('marking', 0.9), 0, false, 0.02);
        nP++;
      }
    } else for (const l of linesOf(el)) { const q = dedupe(l); if (q.length > 1 && inMuni(q[0][0], q[0][1], 30)) { pushLine(q, 3.2, role('platform'), 0, false, 0.05); nP++; } }
  }
  console.log(`  ${nP} andanes`);
}
stage('tren');
const roadCol = (k) => (k === 'pedestrian' ? role('plaza') : role('road', ROAD_MOD[baseClass(k)]));
// carrers de vianants (color de plaça), com abans; les calçades, de les superfícies unides, de menys a més importants
if (!STREETS) for (const w of roads.filter((r) => r.tags.highway === 'pedestrian')) centre(w).forEach((l, i) => pushLine(l, carWidth(w.tags), roadCol('pedestrian'), 0, capsOf(w, i), 0.12));
if (!STREETS) for (const f of FILLETS) if (f.ped) pushPoly(filletPoly(f), [], roadCol(f.k));
// primer el que passa per sota (només la part que es veu) i els gores; després les calçades del nivell del carrer
for (const c of [...SURF.under.keys()].sort((a, b) => a - b)) for (const e of SURF.under.get(c)) pushPoly(e.outer, e.holes, roadCol(carOrder[c]));
for (const e of SURF.gore) pushPoly(e.outer, e.holes, roadCol('residential'));
for (const c of [...SURF.road.keys()].sort((a, b) => a - b)) for (const e of SURF.road.get(c)) pushPoly(e.outer, e.holes, roadCol(carOrder[c]));
for (const e of SURF.island) pushPoly(e.outer, e.holes, role('sidewalk'));
console.log(`  ${FILLETS.length} cantonades arrodonides (${FILLETS.filter((f) => f.fs).length} amb la vorera arrodonida)`);
stage('calçades');
// els ponts, per sobre de tot el que passa per sota
if (!STREETS) {
  const bridges = roads.filter(w => carOrder.includes(w.tags.highway) && isBridge(w.tags));
  const level = w => Number.isFinite(+w.tags.layer) ? +w.tags.layer : 1;
  bridges.sort((a, b) => level(a) - level(b) || carOrder.indexOf(a.tags.highway) - carOrder.indexOf(b.tags.highway));
  for (const w of bridges) for (const l of centre(w)) pushLine(l, carWidth(w.tags), roadCol(w.tags.highway), 0, false, .12);
}
// dins del túnel: la calçada (o la via) continua uns 25 m, cada cop més fosca
{
  const cut = (L, s0, s1) => {
    const out = []; let acc = 0;
    for (let i = 0; i + 1 < L.length; i++) {
      const a = L[i], b = L[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const lerp = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (acc + l >= s0 && acc <= s1) { if (!out.length) out.push(lerp(Math.max(0, (s0 - acc) / l))); out.push(lerp(Math.min(1, (s1 - acc) / l))); }
      acc += l;
    }
    return out;
  };
  // (dins el túnel no es dibuixa res: la boca és un mur travesser i més enllà hi ha el terreny de sobre. Abans s'hi
  // pintaven 6,4 m de via o calçada fosca, sota una llosa que ja no hi és.)
  void cut;
  console.log(`  ${PORTALS.length} boques de túnel`, process.env.STAGES ? PORTALS.filter((q) => inMuni(q.P[0], q.P[1])).map((q) => q.P.map(Math.round).join(",")).join(" ") : "");
}

// ---------- marques vials, a partir de les etiquetes d'OSM ----------
console.log('Marques vials…');
{
  const MK = role('marking'), MKF = role('marking', 0.85), CYC = role('cycleway');
  // amplades reals (Norma 8.2-IC: 10–15 cm a les vies urbanes, 15–30 cm a les autopistes), com a mínim 15 cm perquè no
  // desapareguin amb l'antialiàsing a mitja distància
  const markW = (k) => ({ motorway: 0.2, trunk: 0.2, primary: 0.17, secondary: 0.16 })[baseClass(k)] || 0.15;
  const edgeW = (k) => (['motorway', 'trunk'].includes(baseClass(k)) ? 0.3 : markW(k));
  const wayById = new Map(roads.map((w) => [w.id, w]));
  const isCar = (w) => CAR.includes(w.tags.highway);
  const rankOf = (k) => carOrder.indexOf(k);
  // calçades que passen per cada node: clau → [{ w, hw }]
  const carAt = new Map();
  for (const w of roads) {
    if (!isCar(w) && w.tags.highway !== 'pedestrian') continue;
    const hw = carWidth(w.tags) / 2;
    for (const l of rawL.get(w.id)) for (const p of l) { const k = key(p); let a = carAt.get(k); if (!a) carAt.set(k, (a = [])); if (!a.some((o) => o.w === w)) a.push({ w, hw }); }
  }
  // geometria d'una via: línies suavitzades amb la distància acumulada
  const geoC = new Map();
  const geo = (w) => {
    let g = geoC.get(w.id);
    if (g) return g;
    g = centre(w).map((S) => { const cum = [0]; for (let i = 1; i < S.length; i++) cum.push(cum[i - 1] + Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1])); return { S, cum, len: cum[cum.length - 1] }; });
    geoC.set(w.id, g);
    return g;
  };
  // punt més proper sobre una via: { g, s, p, d }
  const locate = (w, p) => {
    let best = null;
    for (const g of geo(w)) for (let i = 0; i + 1 < g.S.length; i++) {
      const a = g.S[i], b = g.S[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
      const q = [a[0] + dx * t, a[1] + dz * t], dd = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (!best || dd < best.dist) { const l = Math.sqrt(L2); best = { g, s: g.cum[i] + l * t, p: q, d: [dx / l, dz / l], dist: dd }; }
    }
    return best;
  };
  const atS = (g, s) => {
    s = Math.max(0, Math.min(g.len, s));
    let i = 0; while (i < g.S.length - 2 && g.cum[i + 1] < s) i++;
    const a = g.S[i], b = g.S[i + 1], l = g.cum[i + 1] - g.cum[i] || 1, f = (s - g.cum[i]) / l;
    return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
  };
  const subLine = (g, s0, s1) => {
    const out = [atS(g, s0).p];
    for (let i = 0; i < g.S.length; i++) if (g.cum[i] > s0 && g.cum[i] < s1) out.push(g.S[i]);
    out.push(atS(g, s1).p);
    // si arriba a l'extrem de la via, conserva la tangent compartida amb la veïna
    const T = g.S.tan;
    if (T && ((s0 <= 1e-6 && T[0]) || (s1 >= g.len - 1e-6 && T[1]))) out.tan = [s0 <= 1e-6 ? T[0] : null, s1 >= g.len - 1e-6 ? T[1] : null];
    return out;
  };
  function offsetLine(L, o) {
    if (!o) return L;
    const tans = L.tan || [null, null];
    return L.map((b, i) => {
      const a = L[Math.max(i - 1, 0)], c = L[Math.min(i + 1, L.length - 1)];
      let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
      const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
      d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
      if (i === 0) d1 = d2; if (i === L.length - 1) d2 = d1;
      if (i === 0 && tans[0]) d1 = d2 = tans[0];
      if (i === L.length - 1 && tans[1]) d1 = d2 = tans[1];
      let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      const m = o / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
      return [b[0] + nx * m, b[1] + nz * m];
    });
  }
  // trams permesos d'una línia: [0, len] menys les finestres excloses
  const allowed = (len, ex) => {
    ex = ex.filter(([a, b]) => b > 0 && a < len).sort((a, b) => a[0] - b[0]);
    const out = []; let s0 = 0;
    for (const [a, b] of ex) { if (a > s0) out.push([s0, a]); s0 = Math.max(s0, b); }
    if (s0 < len) out.push([s0, len]);
    return out.filter(([a, b]) => b - a > 1.5);
  };
  // índex de calçades de pont, per no pintar marques de carrers que hi passen per sota
  const bridgeSegs = new Map();
  for (const w of roads) if (isCar(w) && isBridge(w.tags)) for (const l of centre(w)) for (let i = 0; i + 1 < l.length; i++) {
    const a = l[i], b = l[i + 1], hw = carWidth(w.tags) / 2, cx = Math.floor((a[0] + b[0]) / 2 / 32), cz = Math.floor((a[1] + b[1]) / 2 / 32);
    for (let j = -1; j <= 1; j++) for (let i2 = -1; i2 <= 1; i2++) { const k = (cz + j) * 4096 + cx + i2; let q = bridgeSegs.get(k); if (!q) bridgeSegs.set(k, (q = [])); q.push([a[0], a[1], b[0], b[1], hw, w.id]); }
  }
  const underBridge = (p, id) => (bridgeSegs.get(Math.floor(p[1] / 32) * 4096 + Math.floor(p[0] / 32)) || []).some((s0) => s0[5] !== id && segDist(p, s0) < s0[4] + 0.5);

  // passos de vianants i nodes de control (semàfors, stops, cediu el pas), situats sobre la seva via
  const CROSS = [], CTRL = [];
  let nCand = 0, nMiss = 0;
  const carVert = new Map(); // clau → vies de cotxe amb aquest vèrtex
  for (const w of roads) if (isCar(w)) for (const l of rawL.get(w.id)) for (const p of l) { const k = key(p); let a = carVert.get(k); if (!a) carVert.set(k, (a = [])); if (!a.includes(w)) a.push(w); }
  const placeNode = (p) => {
    const ws = carVert.get(key(p));
    let w = ws ? ws.slice().sort((a, b) => rankOf(b.tags.highway) - rankOf(a.tags.highway))[0] : null;
    if (!w) { const s0 = onCarriage(p, 0.5); w = s0 ? wayById.get(s0[5]) : null; }
    if (!w || w.tags.highway === 'service' && !ws) return null;
    const loc = locate(w, p);
    return loc && loc.dist < carWidth(w.tags) / 2 + 0.5 ? { w, ...loc, onVertex: !!ws, k: key(p) } : null;
  };
  for (const el of elements) {
    if (el.type !== 'node' || !el.tags) continue;
    const t = el.tags, hwy = t.highway || '';
    const p = P(el);
    if (!inMuni(p[0], p[1], 50)) continue;
    const isCross = hwy.includes('crossing') || (hwy === 'traffic_signals' && t.crossing && t.crossing !== 'no');
    if (isCross && t.railway !== 'crossing') {
      const m = t['crossing:markings'] || '';
      if (['unmarked', 'no', 'informal'].includes(t.crossing) || m === 'no' || t.crossing === 'unmarked') continue;
      const loc = placeNode(p);
      nCand++; if (!loc) nMiss++;
      if (loc) CROSS.push({ ...loc, kind: /dots|dashes/.test(m) && !/zebra/.test(m) ? 'dots' : 'zebra' });
    }
    if (['traffic_signals', 'stop', 'give_way'].some((v) => hwy.split(';').includes(v))) {
      const loc = placeNode(p);
      if (loc) CTRL.push({ ...loc, kind: hwy.includes('traffic_signals') ? 'signals' : hwy.includes('stop') ? 'stop' : 'give_way', dir: t.direction || t['traffic_signals:direction'] || '' });
    }
  }
  const crossByG = new Map(), crossByK = new Map();
  for (const c of CROSS) { if (!crossByG.has(c.g)) crossByG.set(c.g, []); crossByG.get(c.g).push(c); if (c.onVertex) crossByK.set(c.k, c); }
  const crossLen = (w) => (['primary', 'secondary', 'trunk', 'tertiary'].includes(baseClass(w.tags.highway)) ? 4 : 3);
  const onewayOf = (t) => ['yes', 'true', '1', '-1'].includes(t.oneway) || t.junction === 'roundabout' || t.junction === 'circular' || (['motorway', 'motorway_link'].includes(t.highway) && t.oneway !== 'no');
  const bandOf = new Map();
  let nLong = 0, nZebra = 0, nStop = 0, nCyc = 0, nPark = 0;

  // 1) carrils bici, aparcament i línies longitudinals
  const strips = [], lines = [], arrows = [];
  // cada línia i franja recorda si és d'una via per sota (layer < 0): es retalla al seu propi asfalt visible
  let curUnder = false;
  for (const arr of [strips, lines]) arr.push = (...a) => { for (const x of a) x.under = curUnder; return Array.prototype.push.apply(arr, a); };
  for (const w of roads) {
    if (!isCar(w)) continue;
    curUnder = (+w.tags.layer || 0) < 0;
    const t = w.tags, k = t.highway, bk = baseClass(k), W = carWidth(t), hwid = W / 2;
    const ow = onewayOf(t), rb = t.junction === 'roundabout' || t.junction === 'circular';
    const main = ['motorway', 'trunk', 'primary'].includes(bk);
    // carrils i sentits
    let L = +t.lanes || 0, F = +t['lanes:forward'] || 0, B = +t['lanes:backward'] || 0;
    if (ow) { L = L || (['motorway', 'trunk', 'primary', 'secondary'].includes(k) ? Math.max(1, Math.floor(W / 3.4)) : rb ? Math.max(1, Math.round(W / 4.5)) : 1); F = L; B = 0; }
    else { if (!L) L = F + B || 2; if (!F && !B) { F = Math.ceil(L / 2); B = L - F; } else if (!F) F = Math.max(0, L - B); else if (!B) B = Math.max(0, L - F); L = F + B; }
    // franja de circulació, descomptant aparcament i carrils bici a cada costat (+n = dreta del sentit de la via)
    const laneish = (v) => v === 'lane' || v === 'opposite_lane';
    const cycR = laneish(t['cycleway:right']) || laneish(t['cycleway:both']) || t.cycleway === 'lane';
    const cycL = laneish(t['cycleway:left']) || laneish(t['cycleway:both']) || (t.cycleway === 'lane' && !ow) || t.cycleway === 'opposite_lane';
    const parkOf = (side) => {
      const v = t[`parking:${side}`] || t['parking:both'] || t[`parking:lane:${side}`] || t['parking:lane:both'];
      if (!['lane', 'parallel', 'diagonal', 'perpendicular', 'marked'].includes(v)) return null;
      const o = t[`parking:${side}:orientation`] || t['parking:both:orientation'] || (['diagonal', 'perpendicular'].includes(v) ? v : 'parallel');
      return { o, depth: o === 'perpendicular' ? 4.8 : o === 'diagonal' ? 4.2 : 2.2 };
    };
    let pR = parkOf('right'), pL = parkOf('left');
    const minTravel = ow ? 3 : 5.5;
    const cycW = 1.5;
    if (W - (pR?.depth || 0) - (pL?.depth || 0) - (cycR ? cycW : 0) - (cycL ? cycW : 0) < minTravel) { pR = pL = null; } // les amplades no hi caben: no ho inventem
    let lo = -hwid + (pL?.depth || 0), hi = hwid - (pR?.depth || 0);
    const cR = cycR && hi - lo - cycW * (cycL ? 2 : 1) >= minTravel - 0.5, cL = cycL && hi - lo - cycW * (cycR ? 2 : 1) >= minTravel - 0.5;
    const cycLo = lo, cycHi = hi;
    if (cR) hi -= cycW; if (cL) lo += cycW;
    // sentit únic de categoria terciària sense carrils etiquetats: tants carrils com càpiguen a la franja de circulació
    if (ow && !rb && !t.lanes && ['tertiary', 'tertiary_link'].includes(k)) L = F = Math.max(1, Math.floor((hi - lo) / 3.25));
    bandOf.set(w.id, { lo, hi, B, L, F, ow, rev: t.oneway === '-1' });
    const noLines = t.lane_markings === 'no' || ['living_street', 'service'].includes(k);
    const mw = markW(k);
    for (const g of geo(w)) {
      if (g.len < 3) continue;
      // finestres a les cruïlles (amplada de l'altra calçada + 1 m), als passos de vianants i sota els ponts
      const exAll = [], exMain = [];
      for (let i = 0; i < g.S.length; i++) {
        const others = (carAt.get(key(g.S[i])) || []).filter((o) => o.w !== w);
        if (others.length) {
          const h = Math.max(...others.map((o) => o.hw)) + 1, hm = Math.max(0, ...others.filter((o) => o.w.tags.highway !== 'service').map((o) => o.hw + 1));
          exAll.push([g.cum[i] - h, g.cum[i] + h]);
          if (hm) exMain.push([g.cum[i] - hm, g.cum[i] + hm]);
        }
      }
      // passos de vianants situats en aquesta línia o en un vèrtex compartit (via partida al pas)
      for (const c of crossByG.get(g) || []) { const h = crossLen(w) / 2 + 0.6; exAll.push([c.s - h, c.s + h]); exMain.push([c.s - h, c.s + h]); }
      for (let i = 0; i < g.S.length; i++) { const c = crossByK.get(key(g.S[i])); if (c && c.g !== g) { const h = crossLen(c.w) / 2 + 0.6; exAll.push([g.cum[i] - h, g.cum[i] + h]); exMain.push([g.cum[i] - h, g.cum[i] + h]); } }
      if (!isBridge(t)) {
        let run = -1;
        for (let i = 0; i <= g.S.length; i++) {
          const ub = i < g.S.length && underBridge(g.S[i], w.id);
          if (ub && run < 0) run = i;
          if (!ub && run >= 0) { const r = [g.cum[run] - 1.5, g.cum[Math.min(i, g.S.length - 1)] + 1.5]; exAll.push(r); exMain.push(r); run = -1; }
        }
      }
      const pcsAll = allowed(g.len, exAll), pcsMain = allowed(g.len, exMain);
      // carrils bici: franja de color al llarg de la vorera, amb línia contínua al costat dels cotxes
      for (const [s0, s1] of pcsAll) {
        const base = subLine(g, s0, s1);
        if (cR) { strips.push([offsetLine(base, cycHi - cycW / 2), cycW, CYC]); lines.push([offsetLine(base, hi), mw, MK, 0]); nCyc++; }
        if (cL) { strips.push([offsetLine(base, cycLo + cycW / 2), cycW, CYC]); lines.push([offsetLine(base, lo), mw, MK, 0]); nCyc++; }
        // aparcament en filera o en bateria: línia de fons i separadors, tènues
        for (const [pk, sd] of [[pR, 1], [pL, -1]]) {
          if (!pk) continue;
          const kerb = sd * hwid, inner = sd * (hwid - pk.depth);
          lines.push([offsetLine(base, inner), 0.15, MKF, 0]);
          const step = pk.o === 'parallel' ? 5 : 2.6;
          for (let s = s0 + step / 2; s < s1 - 0.5; s += step) {
            const { p, d } = atS(g, s), n = [-d[1], d[0]];
            lines.push([[[p[0] + n[0] * inner, p[1] + n[1] * inner], [p[0] + n[0] * kerb * 0.98, p[1] + n[1] * kerb * 0.98]], 0.15, MKF, 0]);
          }
          nPark++;
        }
      }
      if (noLines) continue;
      // vores (vies principals, enllaços i rotondes)
      if (main || rb) {
        const ew = edgeW(k);
        // a les rotondes, la vora de l'illa surt del contorn de l'illa (un sol anell continu, més avall): aquí no
        let islSide = 0;
        if (rb && ROUND.get(w.id)) { const c = ROUND.get(w.id), { p, d } = atS(g, g.len / 2); islSide = Math.sign((c[0] - p[0]) * -d[1] + (c[1] - p[1]) * d[0]); }
        for (const [s0, s1] of rb ? allowed(g.len, []) : pcsAll) { if (!cL && !pL && !(islSide && Math.sign(lo) === islSide)) lines.push([offsetLine(subLine(g, s0, s1), lo + 0.35), ew, MK, 0]); }
        for (const [s0, s1] of pcsAll) { if (!cR && !pR && !(islSide && Math.sign(hi) === islSide)) lines.push([offsetLine(subLine(g, s0, s1), hi - 0.35), ew, MK, 0]); }
        nLong++;
      }
      // eix i separadors de carril
      if (L >= 2) {
        const lw = (hi - lo) / L;
        const dashLane = ['motorway', 'trunk'].includes(bk) && !rb ? [9, 13] : rb ? [2, 3] : [3, 5];
        const major = ['primary', 'secondary', 'trunk', 'tertiary'].includes(bk);
        for (const [s0, s1] of pcsMain) {
          // a l'arribada a una cruïlla o a un pas de vianants (extrem del tram tallat per una finestra) la línia es fa contínua
          const parts = (D) => {
            const a0 = s0 > 0.01 && !rb, a1 = s1 < g.len - 0.01 && !rb, len = s1 - s0;
            if (!a0 && !a1) return [[s0, s1, false]];
            if (len < (a0 && a1 ? 2 * D : D) + 6) return [[s0, s1, true]];
            const out = [];
            const m0 = a0 ? s0 + D : s0, m1 = a1 ? s1 - D : s1;
            if (a0) out.push([s0, m0, true]);
            out.push([m0, m1, false]);
            if (a1) out.push([m1, s1, true]);
            return out;
          };
          for (let j = 1; j < L; j++) {
            const o = lo + j * lw, centreL = !ow && j === B;
            if (centreL && ['primary', 'secondary', 'trunk'].includes(bk) && L >= 4) { const base = subLine(g, s0, s1); lines.push([offsetLine(base, o - 0.17), mw, MK, 0]); lines.push([offsetLine(base, o + 0.17), mw, MK, 0]); continue; }
            const dash = centreL ? (['primary', 'secondary', 'trunk'].includes(bk) ? [5, 3.5] : [3, 5]) : dashLane;
            for (const [a, b, solid] of parts(centreL ? (major ? 15 : 10) : ['motorway', 'trunk'].includes(bk) ? 0 : 20)) if (b - a > 1) lines.push([offsetLine(subLine(g, a, b), o), mw, MK, solid ? 0 : dash]);
          }
          nLong++;
        }
      }
      {
        // fletxes de direcció als carrils d'arribada (turn:lanes): a 3 m de la línia de detenció i, si hi cap, 25 m abans
        const lw2 = (hi - lo) / L;
        const turnDone = new Set();
        for (const [tag, sd] of ow ? [['turn:lanes', t.oneway === '-1' ? -1 : 1]] : [['turn:lanes:forward', 1], ['turn:lanes:backward', -1]]) {
          const v = t[tag] || (ow ? '' : !B && t['turn:lanes'] ? t['turn:lanes'] : '');
          if (!v || rb) continue;
          const ls = v.split('|'), nL = ow ? L : sd > 0 ? F : B;
          if (ls.length !== nL) continue;
          const pc = sd > 0 ? pcsMain[pcsMain.length - 1] : pcsMain[0];
          if (!pc || (sd > 0 ? pc[1] > g.len - 0.01 : pc[0] < 0.01)) continue; // no acaba en una cruïlla
          const tip = sd > 0 ? pc[1] - 3 : pc[0] + 3, room = pc[1] - pc[0];
          for (const back of room > 40 ? [0, 25] : room > 9 ? [0] : []) {
            const sb = tip - sd * (5 + back);
            ls.forEach((val, j) => {
              const o = ow ? (sd > 0 ? lo + (j + 0.5) * lw2 : hi - (j + 0.5) * lw2) : sd > 0 ? lo + (B + j + 0.5) * lw2 : lo + (B - 1 - j + 0.5) * lw2;
              arrows.push([g, sb, sd, o, val, w.id]);
            });
            turnDone.add(sd);
          }
        }
        // fletxes de sentit on OSM no diu res dels girs: a cada carril, abans d'arribar a la cruïlla i en entrar al tram.
        // Als carrers de sentit únic sempre; als de doble sentit només a les vies amb línia central (terciàries amunt).
        if (!CARTO && !rb && !noLines && !isBridge(t)) for (const sd of ow ? [t.oneway === '-1' ? -1 : 1] : ['primary', 'secondary', 'tertiary', 'trunk'].includes(bk) ? [1, -1] : []) {
          if (turnDone.has(sd)) continue;
          const nL = ow ? L : sd > 0 ? F : B;
          if (!nL || lw2 < 2.4) continue;
          for (const pc of pcsMain) {
            const room = pc[1] - pc[0], spots = [];
            const endsAtJ = sd > 0 ? pc[1] < g.len - 0.01 : pc[0] > 0.01, startsAtJ = sd > 0 ? pc[0] > 0.01 : pc[1] < g.len - 0.01;
            if (room >= 22 && endsAtJ) spots.push(sd > 0 ? pc[1] - 8 : pc[0] + 8);
            if (room >= 48 && startsAtJ) spots.push(sd > 0 ? pc[0] + 5 : pc[1] - 5);
            for (const sb of spots) for (let j = 0; j < nL; j++) {
              const o = ow ? (sd > 0 ? lo + (j + 0.5) * lw2 : hi - (j + 0.5) * lw2) : sd > 0 ? lo + (B + j + 0.5) * lw2 : lo + (B - 1 - j + 0.5) * lw2;
              arrows.push([g, sb, sd, o, 'through', w.id]);
            }
          }
        }
      }
    }
  }
  // ---------- trens: les vies tal com s'han dibuixat, les andanes i les estacions (scripts/rails.mjs) ----------
  if (!JOB) { // la simulació i les dades en directe són específiques de l'FGC a Sant Cugat
    const out = { SIZE, lines: [], platforms: [], stations: [] };
    for (const { w, lines } of railW) {
      const t = w.tags;
      const fgc = /Generalitat|FGC/i.test(t.operator || '');
      for (const l of lines) out.lines.push({ id: w.id, fgc, usage: t.usage || '', service: t.service || '', name: t.name || '', layer: (t.bridge && t.bridge !== 'no') ? Math.max(1, +t.layer || 1) : +t.layer || 0, pts: l.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]) });
    }
    for (const el of elements) {
      const t = el.tags || {};
      if (el.type === 'node' && ['station', 'halt', 'stop'].includes(t.railway || t.public_transport === 'stop_position' && t.train === 'yes' && 'stop')) out.stations.push([...P(el).map((v) => Math.round(v * 100) / 100), t.name || '', t.operator || t.network || '']);
      if (el.type === 'node' || !(t.railway === 'platform' || (t.public_transport === 'platform' && (t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes')))) continue;
      if (t.tunnel === 'yes' || t.location === 'underground' || +t.layer < 0 || +t.level < 0) continue;
      for (const poly of polygons(el) || []) { const r = openRing(poly.outer); if (r.length > 2) out.platforms.push(r.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100])); }
      if (!(polygons(el) || []).length) for (const l of linesOf(el)) { const q = dedupe(l); if (q.length > 1) out.platforms.push(q.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100])); }
    }
    await fs.writeFile(RAW + 'rails_in.json', JSON.stringify(out));
    console.log(`  trens: ${out.lines.length} línies de via, ${out.platforms.length} andanes, ${out.stations.length} estacions`);
    const { buildRails } = await import('./rails.mjs');
    await buildRails(out, OUT);
    if (process.env.RAILS_ONLY) process.exit(0);
  }
  // ---------- trànsit: trams de via entre cruïlles, amb els carrils tal com s'han pintat (scripts/lanes.mjs) ----------
  {
    const { exportLaneInput } = await import('./lanes.mjs');
    await exportLaneInput({ roads, isCar, geo, subLine, bandOf, carWidth, carVert, rankOf, key, elements, P, RAW, OUT, SIZE, asphalt: [...[...SURF.road.values()].flat(), ...[...SURF.under.values()].flat(), ...SURF.gore] });
    if (process.env.LANES_ONLY) process.exit(0);
  }
  stage('ponts');
  // 0) vorades: pedra clara (18 cm) arran de la calçada i rigola fosca (35 cm) just a dins: el carrer queda més baix
  //    que la vorera. Surten del contorn de la unió de calçades (scripts/streets.mjs) on a fora hi ha vorera o una illa.
  {
    const KB = role('kerb'), GT = role('gutter');
    let nK = 0, nI = 0;
    // illetes de trànsit mapades com a àrea: vorera elevada amb vorada i rigola al voltant
    const islands = [];
    for (const el of elements) {
      const t = el.tags || {};
      if (el.type !== 'way' || !(t['area:highway'] === 'traffic_island' || t.traffic_calming === 'island' || (t.area === 'yes' && t.footway === 'traffic_island'))) continue;
      for (const poly of polygons(el) || []) {
        const r = openRing(poly.outer);
        if (r.length < 3 || Math.abs(area(r)) < 1.5 || Math.abs(area(r)) > 3000 || !inMuni(...centroid(r))) continue;
        islands.push(r); nI++;
      }
    }
    // vorades i rigoles de les calçades: contorn de la unió (scripts/streets.mjs)
    for (const e of SURF.gutter) pushPoly(e.outer, e.holes, GT);
    for (const e of SURF.kerb) { pushPoly(e.outer, e.holes, KB); nK++; }
    for (const r of islands) { const g2 = insetRing(r, -0.3); if (g2) pushPoly(g2, [], GT); }
    for (const r of islands) pushPoly(r, [], role('sidewalk'));
    for (const r of islands) pushLine([...r, r[0]], 0.18, KB, 0, false, 0.05);
    console.log(`  ${nK} trams de vorada, ${nI} illetes de trànsit`);
  }
  stage('vorades');
  // vora interior de les rotondes: anell continu a 45 cm de la vorada de l'illa
  {
    const centres = [...new Set([...ROUND.values()])];
    let nR = 0;
    for (const isl of SURF.islandRings) {
      if (!centres.some((c) => Math.hypot(c[0] - isl.c[0], c[1] - isl.c[1]) < Math.max(3, Math.sqrt(isl.area / Math.PI) * 0.5))) continue;
      // només illes rodones (les allargades són mitjanes, no el centre d'una rotonda)
      let per = 0; for (let i = 0; i < isl.ring.length; i++) { const a = isl.ring[i], b = isl.ring[(i + 1) % isl.ring.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
      if ((4 * Math.PI * isl.area) / (per * per) < 0.75) continue;
      if (STREETS) continue; // (amb la base topogràfica, les línies pintades són les reals)
      for (const e of offsetRing(isl.ring, 0.45, false)) { const o = e.outer; pushLine([...o, o[0], o[1]], 0.15, MK, 0, false, 0.02); nR++; }
    }
    console.log(`  ${nR} rotondes amb la vora de l'illa contínua`);
  }
  // cap línia pintada fora de l'asfalt: cada línia es retalla (Clipper, exacte) a la calçada unida i als ponts; així
  // no surten de les boques de túnel, de les cruïlles ni de les vores
  delete lines.push; delete strips.push;
  // On la base municipal té marques pintades (a menys de ~30 m), manen les reals; on no en té cap (vies ràpides, carrers
  // que la base no cobreix), es mantenen les deduïdes d'OSM
  const MKC = 30, mkCov = new Set(), arrCov = new Map();
  const cov = (p) => { const i = Math.floor(p[0] / MKC), j = Math.floor(p[1] / MKC); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (mkCov.has((j + b) * 4096 + i + a)) return true; return false; };
  if (STREETS) {
    const mark = (q) => mkCov.add(Math.floor(q[1] / MKC) * 4096 + Math.floor(q[0] / MKC));
    for (const n of ['LiniaBlancaCont', 'LiniaBlancaDiscont', 'LiniaGrogaCont']) for (const l of SLi(n)) for (const q of l) mark(q);
    for (const n of ['PasVianantsFranges', 'FranjaPinturaBlanca', 'LiniaDetencio']) for (const rings of SPo(n)) mark(rings[0][0]);
    const keep = (it) => { const l = it[0]; return !cov(l[0]) && !cov(l[l.length >> 1]) && !cov(l[l.length - 1]); };
    const nl = lines.filter(keep), ns = strips.filter(keep);
    console.log(`  marques d'OSM fora de la cobertura de la base: ${nl.length} de ${lines.length} línies, ${ns.length} de ${strips.length} franges`);
    lines.length = 0; lines.push(...nl); strips.length = 0; strips.push(...ns);
  }
  const clipUnder = asphaltClipper([...SURF.under.values()].flat());
  const clipGround = asphaltClipper([...SURF.road.values()].flat(), roads.filter((w) => CAR.includes(w.tags.highway) && isBridge(w.tags)).flatMap((w) => centre(w).map((l) => ({ line: l, width: carWidth(w.tags) }))));
  let nClip = 0;
  const nLines = lines.length; // (els trams nous s'afegeixen al final: no s'han de tornar a retallar)
  for (let i = 0; i < nLines; i++) {
    const [l, wd, c, dash] = lines[i], runs = lines[i].under ? clipUnder(l) : clipGround(l);
    if (runs.length !== 1 || runs[0].length !== l.length) nClip++;
    lines[i] = null;
    // (les discontínues es tornen a partir sobre cada tram)
    for (const r of runs) lines.push([simplify(r, 0.02), wd, c, dash, true]);
  }
  for (let i = lines.length - 1; i >= 0; i--) if (!lines[i]) lines.splice(i, 1);
  console.log(`  ${nClip} línies retallades a l'asfalt`);
  for (const st of strips) { const [l, wd, c] = st; for (const r of st.under ? clipUnder(l) : clipGround(l)) pushLine(r, wd, c, 0, false, 0.12); }
  for (const [l, wd, c, dash] of lines) pushLine(l, wd, c, dash, false, 0.12);
  stage('línies');
  // fletxes: tija i cap(s) segons turn:lanes (through, left, right, slight_*, combinades amb ';'); 5 m de llarg
  {
    let nA = 0;
    // amb la base topogràfica: les fletxes pintades de debò (punt = centre del símbol, rotació = sentit de la marxa,
    // en graus antihoraris des de l'est); sense, les deduïdes de turn:lanes
    const REAL_ARROWS = CARTO ? [['Fletxa', 'through'], ['Fletxa_Dreta', 'right'], ['Fletxa_Esquerra', 'left'], ['Fletxa_RectaDreta', 'through;right'], ['Fletxa_RectaEsquerra', 'through;left'], ['Fletxa_Bidireccional', 'left;right'], ['Fletxa_Tridireccional', 'through;left;right']]
      .flatMap(([n, val]) => CP(n).filter((q) => inMuni(q[0], q[1]) && q[2] !== 0).map((q) => { const a = (q[2] * Math.PI) / 180, e = [Math.cos(a), -Math.sin(a)]; return { val, e, rt: [-e[1], e[0]], base: [q[0] - e[0] * 2.5, q[1] - e[1] * 2.5] }; })) : null;
    // (rotació 0 = sense dada a la base: es descarten.) Les de turn:lanes d'OSM es dibuixen on no hi ha cap fletxa real a 35 m
    const AG = 35, aG = new Set();
    for (const it of REAL_ARROWS || []) aG.add(Math.floor(it.base[1] / AG) * 4096 + Math.floor(it.base[0] / AG));
    const nearReal = (p) => { const ci = Math.floor(p[0] / AG), cj = Math.floor(p[1] / AG); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (aG.has((cj + b) * 4096 + ci + a)) return true; return false; };
    const ALL = REAL_ARROWS ? [...REAL_ARROWS, ...arrows] : arrows;
    for (const it of ALL) {
      const real = !Array.isArray(it);
      const val = real ? it.val : it[4];
      const parts = val.split(';').filter((v) => ['through', 'left', 'right', 'slight_left', 'slight_right'].includes(v));
      if (!parts.length) continue;
      let e, rt, base;
      if (real) ({ e, rt, base } = it);
      else {
        const [g, sb, sd, o, , wid] = it;
        const { p, d } = atS(g, sb), n = [-d[1], d[0]];
        e = [d[0] * sd, d[1] * sd]; rt = [n[0] * sd, n[1] * sd];
        base = [p[0] + n[0] * o, p[1] + n[1] * o];
        if (onOtherCarriage(base, wid, 0.5) || underBridge(base, wid) || (REAL_ARROWS && nearReal(base))) continue;
      }
      const W = (u, v) => [base[0] + e[0] * u + rt[0] * v, base[1] + e[1] * u + rt[1] * v];
      const head = (B, hx, hv) => { const l = Math.hypot(hx, hv), ux = hx / l, uv = hv / l; pushPoly([W(B[0] + ux * 1.3, B[1] + uv * 1.3), W(B[0] - uv * 0.42, B[1] + ux * 0.42), W(B[0] + uv * 0.42, B[1] - ux * 0.42)], [], MK); };
      const turnOnly = !parts.includes('through');
      pushLine([W(0, 0), W(turnOnly ? 2.6 : 3.7, 0)], 0.2, MK, 0, false, 0);
      if (!turnOnly) head([3.7, 0], 1, 0);
      for (const v of parts) {
        if (v === 'through') continue;
        const sg = v.endsWith('left') ? -1 : 1, slight = v.startsWith('slight');
        const a0 = slight ? 2.3 : 1.9, end = slight ? [3.4, sg * 0.5] : [2.6, sg * 0.75];
        pushLine([W(a0, 0), W(end[0], end[1])], 0.2, MK, 0, false, 0);
        head(end, slight ? 1 : 0.35, sg * (slight ? 0.55 : 1));
      }
      nA++;
    }
    console.log(`  ${nA} fletxes de carril${REAL_ARROWS ? ' (pintades, de la base topogràfica)' : ''}`);
    // tapes de clavegueram i embornals, on són de debò (només de prop)
    let nT = 0;
    for (const q of CP('RegClavegueram_Rodo')) if (inMuni(q[0], q[1])) { disc([q[0], q[1]], 0.33, role('manhole'), 8); nT++; }
    for (const q of CP('Embornal')) if (inMuni(q[0], q[1])) {
      const a = (q[2] * Math.PI) / 180, u = [Math.cos(a), -Math.sin(a)];
      pushLine([[q[0] - u[0] * 0.3, q[1] - u[1] * 0.3], [q[0] + u[0] * 0.3, q[1] + u[1] * 0.3]], 0.34, role('manhole', 0.8), 0, false, 0); nT++;
    }
    if (CARTO) console.log(`  ${nT} tapes i embornals`);
  }
  stage('fletxes');

  // 2) passos de vianants: franges de 0,5 m (zebra) o dues fileres de quadrats, de vorera a vorera
  for (const c of CROSS) {
    if (STREETS && cov(c.p)) continue;
    const W = carWidth(c.w.tags), Lz = crossLen(c.w), n = [-c.d[1], c.d[0]];
    if (c.kind === 'zebra') {
      const nb = Math.max(2, Math.floor((W - 0.6 + 0.5) / 1.0)), span = nb * 1.0 - 0.5;
      for (let i = 0; i < nb; i++) {
        const o = -span / 2 + 0.25 + i * 1.0, q = [c.p[0] + n[0] * o, c.p[1] + n[1] * o];
        pushLine([[q[0] - c.d[0] * Lz / 2, q[1] - c.d[1] * Lz / 2], [q[0] + c.d[0] * Lz / 2, q[1] + c.d[1] * Lz / 2]], 0.5, MK, 0, false, 0);
      }
    } else {
      for (const sd of [-1, 1]) {
        const q = [c.p[0] + c.d[0] * sd * Lz / 2, c.p[1] + c.d[1] * sd * Lz / 2];
        pushLine([[q[0] - n[0] * (W / 2 - 0.3), q[1] - n[1] * (W / 2 - 0.3)], [q[0] + n[0] * (W / 2 - 0.3), q[1] + n[1] * (W / 2 - 0.3)]], 0.4, MK, [0.5, 0.5], false, 0);
      }
    }
    nZebra++;
  }
  // 3) línies de detenció (semàfors i stops) i de cediu el pas, al costat d'arribada
  const transverse = (w, g, s, sd, off, kind) => {
    // sd = +1: trànsit en el sentit de la via (arriba per darrere del node); -1: en sentit contrari
    const bd = bandOf.get(w.id); if (!bd) return;
    const W2 = carWidth(w.tags) / 2;
    // la línia ha de quedar dins del tram de la via: si cau més enllà del seu extrem (via curta abans d'una corba o
    // d'una altra cruïlla), quedaria tallada en diagonal sobre la corba; no es posa
    if (s - sd * off < 1 || s - sd * off > g.len - 1) return;
    const { p, d } = atS(g, s - sd * off), n = [-d[1], d[0]];
    // en una corba la línia sortiria girada respecte al carrer d'arribada: no es posa
    { const d2 = atS(g, s - sd * (off + 4)).d; if (d[0] * d2[0] + d[1] * d2[1] < 0.94) return; }
    const cl = bd.ow ? -W2 : bd.lo + bd.B * ((bd.hi - bd.lo) / bd.L);
    const [a, b] = sd > 0 ? [bd.ow ? -W2 + 0.2 : cl + 0.15, W2 - 0.2] : [-W2 + 0.2, cl - 0.15];
    if (b - a < 1.5) return;
    const P0 = [p[0] + n[0] * a, p[1] + n[1] * a], P1 = [p[0] + n[0] * b, p[1] + n[1] * b];
    if (kind === 'give_way') {
      pushLine([P0, P1], 0.4, MK, [0.6, 0.4], false, 0);
      // triangle de cediu el pas, amb la punta cap al conductor
      const mid = (a + b) / 2, q = atS(g, s - sd * (off + 2.2)).p, tip = atS(g, s - sd * (off + 5.4)).p;
      const c0 = [q[0] + n[0] * mid, q[1] + n[1] * mid], c1 = [tip[0] + n[0] * mid, tip[1] + n[1] * mid];
      pushPoly([[c0[0] + n[0] * 0.6, c0[1] + n[1] * 0.6], [c1[0], c1[1]], [c0[0] - n[0] * 0.6, c0[1] - n[1] * 0.6]], [], MK);
    } else pushLine([P0, P1], kind === 'stop' ? 0.4 : 0.35, MK, 0, false, 0);
    nStop++;
  };
  const crossNear = (w, g, s, sd) => {
    // pas de vianants just abans del node (en el sentit d'arribada): la línia va davant del pas
    let best = null;
    for (const c of crossByG.get(g) || []) { const ds = (s - c.s) * sd; if (ds >= -0.5 && ds < 15 && (!best || ds < best)) best = ds; }
    return best;
  };
  for (const c of CTRL) {
    const { w, g, s } = c, t = w.tags, ow = onewayOf(t), rev = t.oneway === '-1';
    const others = c.onVertex ? (carAt.get(c.k) || []).filter((o) => o.w !== w) : [];
    let jobs = []; // [via, geometria, s, sentit, distància]
    const dirs = (ww, gg, ss) => {
      const o = onewayOf(ww.tags), r = ww.tags.oneway === '-1';
      const atEnd = ss > gg.len - 0.5, atStart = ss < 0.5;
      const out = [];
      if (!atStart && (!o || !r)) out.push(1);
      if (!atEnd && (!o || r)) out.push(-1);
      return out;
    };
    if (c.dir === 'forward' || c.dir === 'backward') {
      const sd = (c.dir === 'forward') !== rev ? 1 : -1;
      if (!ow || sd === (rev ? -1 : 1)) jobs.push([w, g, s, sd]);
    } else if (others.length) {
      // node de cruïlla: semàfors a totes les entrades; stop i cediu el pas només a la via de menys categoria
      const all = [{ w }, ...others].map((o) => o.w).filter((ww) => CAR.includes(ww.tags.highway));
      const minR = Math.min(...all.map((ww) => rankOf(ww.tags.highway)));
      for (const ww of all) {
        if (c.kind !== 'signals' && rankOf(ww.tags.highway) !== minR) continue;
        const loc = locate(ww, c.p); if (!loc || loc.dist > 0.5) continue;
        for (const sd of dirs(ww, loc.g, loc.s)) jobs.push([ww, loc.g, loc.s, sd]);
      }
    } else if (c.kind === 'signals') { for (const sd of dirs(w, g, s)) jobs.push([w, g, s, sd]); }
    else {
      // stop o cediu el pas a mig carrer: cap a la cruïlla més propera (a menys de 40 m)
      let best = null;
      for (let i = 0; i < g.S.length; i++) if ((carAt.get(key(g.S[i])) || []).some((o) => o.w !== w)) { const ds = g.cum[i] - s; if (Math.abs(ds) < 40 && Math.abs(ds) > 0.5 && (!best || Math.abs(ds) < Math.abs(best))) best = ds; }
      if (best !== null) { const sd = best > 0 ? 1 : -1; if (!ow || sd === (rev ? -1 : 1)) jobs.push([w, g, s, sd]); }
    }
    for (const [ww, gg, ss, sd] of jobs) {
      let off = 0;
      if (others.length) off = Math.max(...[{ w }, ...others].filter((o) => o.w !== ww).map((o) => carWidth(o.w.tags) / 2)) + 1.5;
      const cn = crossNear(ww, gg, ss, sd);
      if (cn !== null) off = Math.max(off, cn + crossLen(ww) / 2 + 1);
      if (!STREETS || !cov(atS(gg, ss).p)) transverse(ww, gg, ss, sd, off, c.kind);
    }
  }
  if (STREETS) {
    // triangles de cediu el pas pintats (punt = centre, rotació = sentit de la marxa): la punta mira cap al conductor
    for (const q of CP('CediuPas')) if (inMuni(q[0], q[1]) && q[2] !== 0) {
      const a = (q[2] * Math.PI) / 180, e = [Math.cos(a), -Math.sin(a)], n = [-e[1], e[0]];
      const T = [[q[0] - e[0] * 1.6, q[1] - e[1] * 1.6], [q[0] + e[0] * 1.6 + n[0] * 0.65, q[1] + e[1] * 1.6 + n[1] * 0.65], [q[0] + e[0] * 1.6 - n[0] * 0.65, q[1] + e[1] * 1.6 - n[1] * 0.65]];
      pushLine([...T, T[0], T[1]], 0.16, MK, 0, false, 0);
    }
    // marques vials reals: línies contínues i discontínues (blanques, grogues, verdes i blaves), franges dels passos de
    // vianants, zebrats i línies de detenció, tal com són pintades
    const inM = (q) => inMuni(q[0], q[1]);
    let nL = 0, nP = 0;
    for (const [n, rl, dash] of [['LiniaBlancaCont', MK, 0], ['LiniaBlancaDiscont', MK, [2, 3]], ['LiniaGrogaCont', role('markingy'), 0], ['LiniaGrogaDiscont', role('markingy'), [1, 1]], ['LiniaVerdaCont', role('markingg'), 0], ['LiniaVerdaDiscont', role('markingg'), [1, 1]], ['LiniaBlavaCont', role('markingb'), 0]])
      for (const l of SLi(n)) if (inM(l[0]) || inM(l[l.length - 1])) {
        const q = dedupe(l);
        if (q.length < 2) continue;
        // els traços gruixuts dels carrils de sortida i els galons venen dibuixats com un contorn tancat petit: s'omplen
        // (abans es resseguien amb una línia i sortien rombes i galons buits)
        const closed = !dash && q.length >= 4 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 0.05;
        if (closed && q.reduce((t, a, i) => (i ? t + Math.hypot(a[0] - q[i - 1][0], a[1] - q[i - 1][1]) : 0), 0) < 14) pushPoly(q.slice(0, -1), [], rl);
        else pushLine(q, 0.15, rl, dash, false, 0.02);
        nL++;
      }
    for (const [n, rl] of [['PasVianantsFranges', MK], ['FranjaPinturaBlanca', MK], ['LiniaDetencio', MK], ['FranjaPinturaGroga', role('markingy')]])
      for (const rings of SPo(n)) if (inM(rings[0][0])) { pushPoly(rings[0], rings.slice(1), rl); nP++; }
    console.log(`  marques reals: ${nL} línies, ${nP} franges (passos de vianants, zebrats, detenció)`);
  }
  stage('passos i detenció');
  console.log(`  passos candidats al terme: ${nCand}, sense calçada: ${nMiss}`);
  console.log(`  ${nZebra} passos de vianants, ${nStop} línies de detenció, ${nLong} trams amb línies, ${nCyc} carrils bici, ${nPark} trams d'aparcament`);
}
// Ponts del tren i passeres: es tornen a pintar al final, per sobre del carrer (i de les seves marques) que creuen.
// Abans la via es pintava sempre abans que les calçades i el carrer de sota li passava pel damunt; i les passeres de
// vianants sobre la via quedaven tapades pel balast.
{
  let nRB = 0, nFB = 0, nRU = 0;
  const SL = role('sleeper'), ST = role('railsteel');
  const drawTrack = (l, hg) => {
    pushLine(l, 6.2, role('rail'), 0, false, 0.12);
    pushLine(l, 3.5, role('railtrack'), 0, false, 0.12);
    alongLine(l, 0.6, 0.3, (p, d) => {
      const n = [-d[1], d[0]], a = Math.max(.72, hg + .54), b = 0.13;
      pushPoly([[p[0] - n[0] * a - d[0] * b, p[1] - n[1] * a - d[1] * b], [p[0] + n[0] * a - d[0] * b, p[1] + n[1] * a - d[1] * b], [p[0] + n[0] * a + d[0] * b, p[1] + n[1] * a + d[1] * b], [p[0] - n[0] * a + d[0] * b, p[1] - n[1] * a + d[1] * b]], [], SL);
    });
    for (const sd of [-1, 1]) pushLine(offsetPts(l, sd * hg), 0.15, ST, 0, false, 0.02);
  };
  // tram d'una línia entre dues distàncies des de l'inici
  const sub = (L, s0, s1) => {
    const out = []; let acc = 0;
    for (let i = 0; i + 1 < L.length; i++) {
      const a = L[i], b = L[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > 0 && acc + len >= s0 && acc <= s1) { const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (!out.length) out.push(at(Math.max(0, (s0 - acc) / len))); out.push(at(Math.min(1, (s1 - acc) / len))); }
      acc += len;
    }
    return out;
  };
  // carrers en pas sota la via (túnel curt): [a, b, mitja amplada]
  const under = roads.filter((w) => SHORT_TUN.has(w.id)).flatMap((w) => linesOf(w).flatMap((l) => l.slice(1).map((b, i) => [l[i], b, CAR.includes(w.tags.highway) ? carWidth(w.tags) / 2 : (ROAD[w.tags.highway]?.[0] || 3) / 2])));
  for (const { w, lines } of railW) {
    const hg = railGauge(w.tags) / 2 + 0.035;
    for (const l of lines) {
      if (!inMuni(l[0][0], l[0][1], 60) && !inMuni(l[l.length - 1][0], l[l.length - 1][1], 60)) continue;
      if (isBridge(w.tags)) { drawTrack(l, hg); nRB++; continue; }
      // la via no està marcada com a pont però un carrer hi passa per sota: es repinta el tros de via de damunt
      let acc = 0;
      for (let i = 0; i + 1 < l.length; i++) {
        const a = l[i], b = l[i + 1], rx = b[0] - a[0], rz = b[1] - a[1], len = Math.hypot(rx, rz);
        for (const [c, d, hw] of under) {
          const sx = d[0] - c[0], sz = d[1] - c[1], den = rx * sz - rz * sx;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const piece = sub(l, acc + t * len - hw - 6, acc + t * len + hw + 6);
          if (piece.length > 1) { drawTrack(piece, hg); nRU++; }
        }
        acc += len;
      }
    }
  }
  for (const k of ['path', 'footway', 'cycleway', 'steps'])
    for (const w of roads.filter((r) => r.tags.highway === k && isBridge(r.tags))) for (const l of centre(w)) { if (inMuni(l[0][0], l[0][1], 60)) { pushLine(l, ROAD[k][0] + 0.6, role('sidewalk'), 0, false, 0.15); pushLine(l, ROAD[k][0], MINOR_ROLE[k], 0, false, 0.15); nFB++; } }
  console.log(`  ${nRB} ponts del tren, ${nRU} trossos de via sobre un pas inferior i ${nFB} passeres pintats per sobre del que creuen`);
  stage('ponts del tren i passeres');
}
// coronament de pedra: franja de 0,9 m de gruix exacte al voltant del vas (desplaçament de Clipper, cantonades en
// mitra). El mateix anell net serveix per a l'aigua plana i per a la piscina 3D (RD.pool), així que coincideixen.
const cleanRing = (r) => cleanRingC(r);
// (fora les «piscines» de menys de 3 m² — un punt d'aigua amb un coronament de 90 cm — i les que el cadastre situa
// damunt la calçada; i on el coronament de 90 cm trepitjaria l'asfalt, es fa més estret)
const POOLC = POOLS.map((r) => cleanRing(r)).filter((r) => r && r.length > 2 && Math.abs(area(r)) >= 3 && !excludedPool(JOB?.id, r) && r.filter(onAsphalt).length < r.length / 2);
for (const r of POOLC) {
  const d = [0.9, 0.5, 0.25].find((w) => !offsetRing(r, w).some((e) => e.outer.some(onAsphalt))) || 0.25;
  for (const e of offsetRing(r, d)) pushPoly(e.outer, [...e.holes, r], role('poolrim'));
}
// aigua vista des de dalt (la paleta només té 64 entrades: 6 tons de piscina en total):
// franja fosca de rajola a la línia d'aigua, vora poc fonda més clara, i el fons que s'enfosqueix cap a l'extrem fondo
{
  let nDeep = 0;
  const inset1 = (r, d) => { const e = offsetRing(r, -d); return e.length === 1 && !e[0].holes.length ? e[0].outer : null; };
  for (const r of POOLC) {
    const v = hash(r[0][0] + '_' + r[0][1]);
    pushPoly(r, [], role('pool', 0.78)); // línia d'aigua
    // (totes les peces del desplaçament: en vasos en L o amb estrenyiments l'anell es parteix en dos, i abans la
    // piscina es quedava en el to de la línia d'aigua o en el de la vora)
    const shallowAll = offsetRing(r, -0.25);
    if (!shallowAll.length) continue;
    for (const e of shallowAll) pushPoly(e.outer, e.holes, role('pool', 1.08));
    const midAll = offsetRing(r, -0.85);
    for (const e of midAll) pushPoly(e.outer, e.holes, role('pool', v < 0.5 ? 1 : 0.94));
    const mid = midAll.length === 1 && !midAll[0].holes.length ? midAll[0].outer : null;
    if (!mid) continue;
    // extrem fondo: la meitat del vas cap a un dels dos caps de l'eix llarg (de forma determinista)
    let best = null;
    for (let k = 0; k < r.length; k++) {
      const a = r[k], b = r[(k + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.5) continue;
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
      let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
      for (const p of r) { const u = p[0] * ux + p[1] * uz, w = -p[0] * uz + p[1] * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
      if (!best || (u1 - u0) * (w1 - w0) < best.ar) best = (u1 - u0) >= (w1 - w0) ? { ar: (u1 - u0) * (w1 - w0), ux, uz, u0, u1, W: w1 - w0 } : { ar: (u1 - u0) * (w1 - w0), ux: -uz, uz: ux, u0: w0, u1: w1, W: u1 - u0 };
    }
    if (!best || best.W < 2.6 || best.u1 - best.u0 < 4.5) continue;
    const sgn = v * 7 % 1 < 0.5 ? 1 : -1, L = best.u1 - best.u0;
    // semiplà: s·(u - umig) ≥ desplaçament
    const cut = (poly, off) => {
      const um = (best.u0 + best.u1) / 2 + sgn * off, out = [];
      const f = (p) => sgn * (p[0] * best.ux + p[1] * best.uz - um);
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
        if (fp >= 0) out.push(p);
        if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
      }
      return out.length > 2 && Math.abs(area(out)) > 0.5 ? out : null;
    };
    const d1 = cut(mid, -0.05 * L);
    if (d1) pushPoly(d1, [], role('pool', 0.88));
    const deep = inset1(r, 1.5);
    const d2 = deep && cut(deep, 0.18 * L);
    if (d2) { pushPoly(d2, [], role('pool', 0.82)); nDeep++; }
  }
  console.log(`  piscines: ${nDeep} amb zona fonda`);
}
{
  const nv = flat.pos.length / 2;
  const v = new Uint8Array(nv * 8), dv = new DataView(v.buffer);
  // x, z: posició dins la peça de 500 m (16 bits); byte 4: color; bytes 5 i 6: peça en x i en z
  for (let i = 0; i < nv; i++) { const x = flat.pos[i * 2], z = flat.pos[i * 2 + 1]; dv.setUint16(i * 8, x & 0xffff, true); dv.setUint16(i * 8 + 2, z & 0xffff, true); v[i * 8 + 4] = flat.col[i]; v[i * 8 + 5] = x >> 16; v[i * 8 + 6] = z >> 16; }
  const buf = packMesh(v, 8, flat.idx, false); // l'ordre dels triangles és l'ordre de pintat
  await fs.writeFile(RAW + 'flat.bin', buf); // (sencer, per a revisions: node scripts/flattiles.mjs data-raw/flat.bin)
  // al visor, en peces de 1,2 km (base i detall), amb el nivell de pintat a cada vèrtex (scripts/flattiles.mjs)
  for (const f of (await fs.readdir(OUT)).filter((f) => /^([fd]_\d+_\d+|flat)\.bin(\.gz)?$/.test(f))) await fs.unlink(OUT + f);
  // (les ordres de dibuix, no els triangles: el visor les torna a executar amb src/flatgen.js)
  const tiles = cmdTiles({ cmds: CMDS, nv, roleOf: (c) => ROLES[PALETTE[c][0]], SIZE, encodeCmds, QX: Q });
  for (const t of tiles) await fs.writeFile(OUT + t.f, t.buf);
  FLAT_TILES.push(...tiles.map(({ buf: _, ...m }) => m));
  console.log(`  capa plana: ${tiles.length} peces (${tiles.filter((t) => t.d).length} de detall)`);
  console.log('  revisió de carrers:', JSON.stringify(QA.issues));
  if (process.env.QA) for (const [k, l] of Object.entries(QA.at)) console.log('QA', k, '→', l.slice(0, 10).join(' · '));
  // mostra de cruïlles per revisar a ull (QA_OUT=fitxer): una cantonada de cada ~37a, dins el terme, ordenades a l'atzar fix
  if (process.env.QA_OUT) {
    const ks = FILLETS.filter((f) => inMuni(f.K[0], f.K[1], -30)).map((f) => f.K.map(Math.round));
    const pick = ks.filter((_, i) => i % 37 === 0).sort((a, b) => hash(a.join()) - hash(b.join()));
    await fs.writeFile(process.env.QA_OUT, JSON.stringify({ junctions: pick, issues: QA.at }));
  }
  console.log('  paleta:', PALETTE.length, 'entrades');
  console.log(`  ${nv} vèrtexs, ${flat.idx.length / 3} triangles, ${(buf.length / 1e6).toFixed(1)} MB`);
}

// ---------- 4) edificis ----------
console.log('Edificis…');
const TERRA = ['#d7b3a0', '#cfa893', '#dfc0ae', '#c9a391', '#d9b7a5', '#e3c8b8', '#c99680'];
const TERRAT = ['#e2d2c6', '#dac9bc', '#e8dbd0', '#d6c6ba'];
const FLAT = ['#ebe7df', '#e1ddd4', '#f1ede6', '#d7d3cb', '#e6e2d9', '#d0cdc6'];
const METAL = ['#e3e6e8', '#d6dbde', '#cbd1d6', '#eaebea', '#c1c9cf', '#dadfe0'];
// tipus de coberta: 0 teula, 1 terrat de rajola, 2 terrat clar, 3 metall, 4 volum de coberta
function roofStyle(b, a) {
  if (b.forceStyle) return b.forceStyle;
  if (b.material) {
    const metal = ['metal','zinc','steel'].includes(b.material);
    const kind = metal ? 'metal' : b.rise < .55 ? 'flat' : 'tile';
    return { col: [metal ? 3 : 0, Math.floor(hash(b.id) * 255), b.use | (b.material === 'slate' ? 128 : 0)],
      hip: b.gable != null || (kind === 'tile' && a > 22), kind };
  }
  if (b.gable != null) {
    const metal = b.use === 3;
    return { col: [metal ? 3 : 0, Math.floor(hash(b.id) * 255), b.use], hip: true, kind: metal ? 'metal' : 'tile' };
  }
  if (b.rise < 0.55) {
    const metal = b.use === 3;
    return { col: [metal ? 3 : 2, Math.floor(hash(b.id) * 255), b.use], hip: false, kind: metal ? 'metal' : 'flat' };
  }
  if (b.rise >= 1 && b.use === 1 && a < 450) {
    return { col: [0, Math.floor(hash(b.id) * 255), b.use], hip: true, kind: 'tile' };
  }
  const r = hash(b.id + 'c');
  if (b.use === 3 || (b.use === 5 && a > 400) || a > 3000) return { col: [3, Math.floor(hash(b.id) * 255), b.use], hip: false, kind: 'metal' };
  if (b.use === 1 || b.use === 0 || b.use === 2) {
    if (b.floors <= 3 && a < 450 && r < 0.74) return { col: [0, Math.floor(hash(b.id) * 255), b.use], hip: a > 22, kind: 'tile' };
    if (b.floors > 3 && r < 0.38) return { col: [1, Math.floor(hash(b.id) * 255), b.use], hip: false, kind: 'flat' };
    if (r > 0.9) return { col: [0, Math.floor(hash(b.id) * 255), b.use], hip: b.floors <= 4 && a < 600, kind: 'tile' };
  }
  return { col: [2, Math.floor(hash(b.id) * 255), b.use], hip: false, kind: 'flat' };
}
const QY = 65535 / 400;
// alçada quantitzada, sempre dins dels 16 bits (una alçada negativa o de més de 400 m donaria la volta i faria una agulla)
const qy = (y) => Math.max(0, Math.min(65535, Math.round(y * QY)));
// Una casa, una teulada. El cadastre parteix cada casa en molts volums (planta baixa, pis, golfes, porxo, torreta).
// Per a cada edifici de teula (mateixa referència): la unió de TOTS els seus volums fa una sola planta (els forats
// que omple un altre volum no són patis; els que queden sí), coberta una sola vegada al ràfec dominant (el nombre de
// plantes amb més superfície); les parets de tots els volums s'igualen a aquest ràfec. Si els volums més alts són
// prou grans (≥ 25 % de la superfície), formen un cos més alt amb la seva teulada, per sobre de la principal (que
// no pot pujar més amunt del ràfec d'aquest cos).
let nMerged = 0, nMergedParts = 0, nTall = 0;
{
  const byRef = new Map();
  for (const b of BLD) if (b.ref && b.cond !== 1) { if (!byRef.has(b.ref)) byRef.set(b.ref, []); byRef.get(b.ref).push(b); }
  const ar = (b) => Math.abs(area(b.outer)) - b.holes.reduce((t, hh) => t + Math.abs(area(hh)), 0);
  const modeH = (set) => { const fa = new Map(); for (const b of set) fa.set(b.floors, (fa.get(b.floors) || 0) + ar(b)); return [...fa.entries()].reduce((x, y) => (y[1] > x[1] ? y : x))[0]; };
  for (const parts of byRef.values()) {
    if (parts.length < 2 || parts.length > 60 || parts.some(b => b.material !== parts[0].material)) continue;
    const tot = parts.reduce((t, b) => t + ar(b), 0);
    // de teula si ho és la major part de la superfície (cada volum amb el seu tipus)
    const aTile = parts.filter((b) => roofStyle(b, ar(b)).kind === 'tile').reduce((t, b) => t + ar(b), 0);
    if (aTile < 0.5 * tot) continue;
    const U = unionPolys(parts.map((b) => ({ outer: b.outer, holes: b.holes })));
    if (!U) continue;
    const lead = parts.reduce((x, y) => (ar(y) > ar(x) ? y : x));
    const st0 = roofStyle(lead, ar(lead)), st = { col: [0, st0.col[1], st0.col[2]], hip: false, kind: 'tile' };
    for (const piece of U) {
      const set = parts.filter((b) => insideRing(centroid(b.outer), piece.outer) && !piece.holes.some((hh) => insideRing(centroid(b.outer), hh)));
      if (!set.length) continue;
      // el ràfec dominant és el d'aquesta casa, no el de tota la finca: un garatge o un cobert d'una planta separat de
      // la casa de dues quedava alçat a l'alçada de la casa (1.700 peces, amb ombres llargues)
      const F = modeH(set);
      const measured = set.filter(b => b.rise != null && b.floors === F).map(b => b.h).sort((a, b) => a - b);
      const hD = measured[Math.floor(measured.length / 2)] ?? F * 3 + 0.5;
      const tallOwn = set.filter((b) => b.floors > F).reduce((t, b) => t + ar(b), 0) >= 0.25 * set.reduce((t, b) => t + ar(b), 0);
      const g = 'g' + lead.ref + '_' + nMerged;
      const isTall = (b) => tallOwn && b.floors > F;
      const low = set.filter((b) => !isTall(b));
      const head = (low.length ? low : set).reduce((x, y) => (ar(y) > ar(x) ? y : x));
      for (const b of set) { b.grp = g; b.forceStyle = st; b.roofSkip = true; if (!isTall(b)) b.h = hD; }
      head.roofSkip = false; head.roofRing = piece.outer; head.roofHoles = piece.holes; head.roofH = hD;
      // cossos més alts: la seva pròpia teulada, al seu ràfec
      const tl = set.filter(isTall);
      if (tl.length) {
        const T = unionPolys(tl.map((b) => ({ outer: b.outer, holes: b.holes })));
        if (T) for (const tp of T) {
          const ts = tl.filter((b) => insideRing(centroid(b.outer), tp.outer));
          if (!ts.length) continue;
          const hT = modeH(ts) * 3 + 0.5, th = ts.reduce((x, y) => (ar(y) > ar(x) ? y : x));
          for (const b of ts) b.h = hT;
          (th.tallRoofs ||= []).push({ ring: tp.outer, holes: tp.holes, h: hT });
          head.capY = Math.min(head.capY ?? Infinity, hT);
          nTall++;
        }
      }
      nMerged++; nMergedParts += set.length;
    }
  }
  console.log(`  una teulada per casa: ${nMerged} cases de ${nMergedParts} volums, ${nTall} cossos més alts amb teulada pròpia`);
}
const TB = Math.ceil(SIZE / 2000), tileSize = SIZE / TB;
const chunks = Array.from({ length: TB * TB }, () => ({ bp: [], bc: [], bi: [], cmds: [] }));
let nb = 0, ntri = 0, nbox = 0, npar = 0, nruin = 0, neave = 0, nTileFlat = 0;
// capa de detall de cobertes (r_*.bin): només es dibuixa de prop
const RD = createRoofDetail({ SIZE, QY, BLD, centroid, PARCELS });
{
  // boques del costat (dues calçades, dues vies): una sola boca que les cobreix totes
  const used = new Set();
  for (const q of PORTALS) {
    if (used.has(q) || !inMuni(q.P[0], q.P[1], 50)) continue;
    const grp = [q]; used.add(q);
    for (let grow2 = true; grow2; ) {
      grow2 = false;
      for (const o of PORTALS) {
        if (used.has(o) || o.d[0] * q.d[0] + o.d[1] * q.d[1] < 0.85) continue;
        if (grp.some((g) => Math.hypot(g.P[0] - o.P[0], g.P[1] - o.P[1]) < g.hw + o.hw + 4)) { grp.push(o); used.add(o); grow2 = true; }
      }
    }
    const n = [-q.d[1], q.d[0]];
    let lo = 1e9, hi = -1e9, s0 = 0;
    for (const g of grp) { const l = (g.P[0] - q.P[0]) * n[0] + (g.P[1] - q.P[1]) * n[1]; lo = Math.min(lo, l - g.hw); hi = Math.max(hi, l + g.hw); s0 += (g.P[0] - q.P[0]) * q.d[0] + (g.P[1] - q.P[1]) * q.d[1]; }
    s0 /= grp.length;
    const mid = (lo + hi) / 2, P = [q.P[0] + n[0] * mid + q.d[0] * s0, q.P[1] + n[1] * mid + q.d[1] * s0];
    RD.portal(P, q.d, (hi - lo) / 2);
  }
}
// piscines en 3D a la capa de prop
for (const r of POOLC) RD.pool(r);
for (const b of BLD) {
  // (4 cm: amb 15, un vèrtex compartit es treia en un volum i es conservava al del costat, i quedava una escletxa)
  let outer = simplify(b.outer, 0.04);
  if (outer.length < 3) continue;
  const a = Math.abs(area(outer));
  // (abans es descartava per sota de 4 m²: 700 volums petits envoltats d'altres deixaven un pou fins a terra)
  if (a < 0.5) continue;
  if (area(outer) > 0) outer = outer.slice().reverse();
  const holes = b.holes;
  const c = centroid(outer);
  if (c[0] < 0 || c[0] >= SIZE || c[1] < 0 || c[1] >= SIZE) continue;
  // amb algun vèrtex fora del quadrat de 12 km, la quantització l'aixafava contra la vora
  if (outer.some((p) => p[0] < 0 || p[0] > SIZE || p[1] < 0 || p[1] > SIZE)) continue;
  const ch = chunks[Math.floor(c[1] / tileSize) * TB + Math.floor(c[0] / tileSize)];
  const { bp, bc, bi } = ch;
  const h = b.h;
  const { col, hip, kind } = roofStyle(b, a);
  const off = bp.length / 3;
  const all = [outer, ...holes];
  const quad = hip && !holes.length ? cleanQuad(outer) : null;
  // estat del cadastre: les ruïnes no tenen coberta
  const ruin = b.cond === 1;
  const key = b.id + '_' + c[0].toFixed(1) + '_' + c[1].toFixed(1);
  const myBoxes = [];
  // ampit dels terrats (barana d'obra de ~1 m i 25 cm de gruix): la paret puja fins a dalt de l'ampit i el terrat queda a dins
  const parapet = !quad && !ruin && kind === 'flat' && b.floors >= 2 && a >= 35;
  const PH = parapet ? 0.9 + hash(b.id + 'p') * 0.2 : 0, PT = 0.25;
  // parets, terrat pla, llosa i ampit: una ordre amb la planta (src/bldgen.js, que el visor torna a executar); la
  // resta (teulades inclinades, quatre aigües, caixes d'escala) va com a triangles a bp/bc/bi
  const RQ = all.map((r) => r.map(qi));
  const BC = { R: RQ, yTop: qy(h + PH), col: col.slice(0, 3), mode: 0, yCap: 0 };
  BC.col[2] += 256 * downhillCorners(outer, terrainAt);
  ch.cmds.push(BC);
  void off;
  if (ruin) nruin++;
  else if (quad) {
    // Dues aigües si hi ha dos plans mesurats. Per defecte, quatre aigües.
    let [v0, v1, v2, v3] = quad.pts, ids = quad.ids;
    const gable = b.forceStyle ? null : b.gable;
    if (gable != null ? gable === 1 : Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) < Math.hypot(v2[0] - v1[0], v2[1] - v1[1])) { [v0, v1, v2, v3] = [v1, v2, v3, v0]; ids = [ids[1], ids[2], ids[3], ids[0]]; }
    const L = (Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) + Math.hypot(v2[0] - v3[0], v2[1] - v3[1])) / 2;
    const W = (Math.hypot(v2[0] - v1[0], v2[1] - v1[1]) + Math.hypot(v3[0] - v0[0], v3[1] - v0[1])) / 2;
    const cx = (v0[0] + v1[0] + v2[0] + v3[0]) / 4, cz = (v0[1] + v1[1] + v2[1] + v3[1]) / 4;
    const ax = ((v1[0] - v0[0]) + (v2[0] - v3[0])) / 2, az2 = ((v1[1] - v0[1]) + (v2[1] - v3[1])) / 2, al = Math.hypot(ax, az2) || 1;
    const half = Math.max(L - W, 0) / 2, rh = b.rise >= 1 ? Math.min(b.rise, W * 0.4) : Math.min(W * 0.2, 2.6);
    // (els quatre vèrtexs de dalt de les parets, propis d'aquesta malla: les parets van a l'ordre)
    const tq = bp.length / 3;
    for (let k = 0; k < 4; k++) { const q = RQ[0][ids[k]]; bp.push(q[0], qy(h + PH), q[1]); bc.push(...col, 255); }
    const r0 = bp.length / 3;
    if (gable != null) {
      // Els extrems cauen exactament sobre les parets dels frontons.
      for (const [a0, a1] of [[v0, v3], [v1, v2]]) bp.push(qv((a0[0] + a1[0]) / 2), qy(h + rh), qv((a0[1] + a1[1]) / 2));
    } else {
      bp.push(qv(cx - (ax / al) * half), qy(h + rh), qv(cz - (az2 / al) * half));
      bp.push(qv(cx + (ax / al) * half), qy(h + rh), qv(cz + (az2 / al) * half));
    }
    bc.push(...col, 255, ...col, 255);
    const T = (k) => tq + k, R0 = r0, R1 = r0 + 1;
    bi.push(T(0), T(1), R1, T(0), R1, R0, T(1), T(2), R1, T(2), T(3), R0, T(2), R0, R1, T(3), T(0), R0);
    // ràfec de 35 cm amb cantell: la teulada surt de la paret i hi deixa una ratlla d'ombra
    // (només als costats on a fora no hi ha cap altre edifici ni una altra parcel·la)
    const eOffs = RD.eaveOffsets(b, [v0, v1, v2, v3], 0.35);
    if (gable != null) eOffs[1] = eOffs[3] = 0;
    const eave = eOffs.some(Boolean) && insetRing([v0, v1, v2, v3], eOffs.map((d) => -d));
    if (eave) {
      const yE = h - 0.35 * (rh / Math.max(W / 2, 0.5)), e0 = bp.length / 3;
      for (const q of eave) { bp.push(qv(q[0]), qy(yE), qv(q[1]), qv(q[0]), qy((yE - 0.14)), qv(q[1])); bc.push(...col, 255, ...col, 210); }
      for (let k = 0; k < 4; k++) {
        if (!eOffs[k]) continue;
        const k1 = (k + 1) % 4, E = e0 + k * 2, E1 = e0 + k1 * 2;
        bi.push(T(k), T(k1), E1, T(k), E1, E, E, E1, E1 + 1, E, E1 + 1, E + 1);
      }
      neave++;
    }
    // detall de prop (carener, aiguafons, xemeneies): sobre els vèrtexs tal com s'han guardat
    const dq = (i) => [bp[i * 3] / Q, bp[i * 3 + 1] / QY, bp[i * 3 + 2] / Q];
    const tl = [T(0), T(1), R1, T(0), R1, R0, T(1), T(2), R1, T(2), T(3), R0, T(2), R0, R1, T(3), T(0), R0];
    const tris = [];
    for (let k = 0; k < tl.length; k += 3) tris.push([dq(tl[k]), dq(tl[k + 1]), dq(tl[k + 2])]);
    if (gable == null) RD.quadRoof(b, [0, 1, 2, 3].map((k) => dq(T(k))), dq(R0), dq(R1), tris, col, key, a);
  } else if (false) {
    const rh = Math.min(Math.sqrt(a) * 0.24, 4);
    const apex = bp.length / 3;
    bp.push(qv(c[0]), qy((h + rh)), qv(c[1]));
    bc.push(...col, 255);
    const m = outer.length;
    for (let k = 0; k < m; k++) bi.push(off + k * 2 + 1, apex, off + ((k + 1) % m) * 2 + 1);
  } else {
    // teula: la superfície de la teulada va a aquesta mateixa peça de b_* (es veu de lluny i de prop) i la llosa
    // plana queda 30 cm per sota, tapada; els volums d'una casa fusionada els cobreix la teulada del cap de colla
    let roofed = false;
    if (kind === 'tile' && !ruin) {
      const tgt = { p: bp, c: bc, i: bi, maxY: 0 };
      if (b.roofSkip) roofed = true;
      else roofed = RD.tileRoof(b, b.roofRing || outer, h, col, key, b.roofRing ? b.roofHoles : holes, tgt, b.capY ?? Infinity);
      for (const [k, tr] of (b.tallRoofs || []).entries()) RD.tileRoof(b, tr.ring, tr.h, col, key + 't' + k, tr.holes, tgt);
    }
    if (kind === 'tile' && !ruin && !roofed) {
      nTileFlat++;
      // la teulada d'una casa fusionada no ha sortit: una tapa plana al ràfec sobre tota la planta (si no, els altres
      // volums de la casa quedaven 30 cm enfonsats i sense coberta)
      if (b.roofRing) {
        const fp2 = [], hl2 = [];
        for (const r of [b.roofRing, ...(b.roofHoles || [])]) { if (r !== b.roofRing) hl2.push(fp2.length / 2); for (const p of r) fp2.push(p[0], p[1]); }
        const t2 = earcut(fp2, hl2.length ? hl2 : null), o5 = bp.length / 3;
        for (let k = 0; k < fp2.length; k += 2) { bp.push(qv(fp2[k]), qy(h), qv(fp2[k + 1])); bc.push(...col, 255); }
        for (let k = 0; k < t2.length; k += 3) bi.push(o5 + t2[k], o5 + t2[k + 1], o5 + t2[k + 2]);
      }
    }
    // llosa plana 30 cm per sota de la teulada, terrat amb ampit, o terrat pla a dalt de les parets (a l'ordre)
    if (roofed) { BC.mode = 2; BC.yCap = qy(h - 0.3); }
    else if (parapet) { BC.mode = 3; BC.yCap = qy(h); npar++; }
    else BC.mode = 1;
    // volums de coberta: caixes d'escala, màquines, lluernes
    if (kind !== 'tile' && a > 110 && (b.floors >= 2 || kind === 'metal')) {
      const n = a > 4000 ? 9 : a > 1500 ? 6 : a > 700 ? 4 : a > 300 ? 2 : 1;
      let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
      for (const p of outer) { mnx = Math.min(mnx, p[0]); mnz = Math.min(mnz, p[1]); mxx = Math.max(mxx, p[0]); mxz = Math.max(mxz, p[1]); }
      // orientació del costat més llarg, perquè les caixes quedin alineades amb l'edifici
      let ang = 0, bl = 0;
      for (let k = 0; k < outer.length; k++) { const p = outer[k], q = outer[(k + 1) % outer.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > bl) { bl = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
      const ca = Math.cos(ang), sa = Math.sin(ang);
      for (let i = 0; i < n; i++) {
        for (let tr = 0; tr < 6; tr++) {
          const k2 = b.id + '_' + i + '_' + tr;
          const px = mnx + hash(k2 + 'x') * (mxx - mnx), pz = mnz + hash(k2 + 'z') * (mxz - mnz);
          const big = kind === 'metal';
          const w = (big ? 2.5 : 1.6) + hash(k2 + 'w') * (big ? 6 : 3.2), d = (big ? 1.5 : 1.4) + hash(k2 + 'd') * (big ? 3 : 2.6);
          const cs4 = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => [px + (u * ca - v * sa) / 2, pz + (u * sa + v * ca) / 2]);
          const m4 = [[-w - 1.6, -d - 1.6], [w + 1.6, -d - 1.6], [w + 1.6, d + 1.6], [-w - 1.6, d + 1.6]].map(([u, v]) => [px + (u * ca - v * sa) / 2, pz + (u * sa + v * ca) / 2]);
          // tot el marge dins la planta (cantonades, mitjos dels costats i centre), cap vèrtex de la planta ni cap pati
          // a dins, i sense encavalcar-se amb una altra caixa (abans només es miraven les quatre cantonades: 553 parelles
          // encavalcades i caixes penjades sobre patis i entrants)
          const mids = m4.map((q, k) => { const r = m4[(k + 1) % 4]; return [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2]; });
          if (![...m4, ...mids, [px, pz]].every((q) => inside(q, outer) && !holes.some((hh) => inside(q, hh)))) continue;
          if (all.some((r) => r.some((q) => inside(q, m4))) || myBoxes.some((o) => o.some((q) => inside(q, m4)) || m4.some((q) => inside(q, o)))) continue;
          const bh = 1.1 + hash(k2 + 'h') * (big ? 1.4 : 2.2);
          const t2 = hash(k2 + 'c');
          const bcol = [4, Math.floor(t2 * 255), b.use];
          const o2 = bp.length / 3;
          for (const q of cs4) { bp.push(qv(q[0]), qy(h), qv(q[1]), qv(q[0]), qy((h + bh)), qv(q[1])); bc.push(...bcol, 130, ...bcol, 255); }
          for (let k = 0; k < 4; k++) { const a0 = o2 + k * 2, a1 = o2 + ((k + 1) % 4) * 2; bi.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1); }
          bi.push(o2 + 1, o2 + 3, o2 + 5, o2 + 1, o2 + 5, o2 + 7);
          myBoxes.push(cs4);
          nbox++;
          break;
        }
      }
    }
    // detall de prop: aiguavessos de teula per a qualsevol planta, o aparells i lluernes als terrats i naus
    if (kind !== 'tile') RD.flatRoof(b, outer, holes, h, parapet ? PT : 0, myBoxes, kind, a, key);
  }
  nb++;
}
const chunkMeta = [];
let bytes = 0;
for (let k = 0; k < chunks.length; k++) {
  const { bp, bc, bi, cmds } = chunks[k];
  const nv = bp.length / 3;
  if (!nv && !cmds.length) continue;
  const v = new Uint8Array(nv * 12), dv = new DataView(v.buffer);
  let maxY = 0;
  for (const c of cmds) maxY = Math.max(maxY, c.yTop / QY);
  partyWalls(cmds);
  const og = { p: [], c: [], i: [] };
  for (const c of cmds) building(og, c.R, c.yTop, c.col, c.mode, c.yCap);
  for (let i = 0; i < nv; i++) {
    // x, y, z (x i z dins la peça de 500 m), color (4 bytes), peça en x i en z (bytes 10 i 11)
    dv.setUint16(i * 12, bp[i * 3] & 0xffff, true); dv.setUint16(i * 12 + 2, bp[i * 3 + 1], true); dv.setUint16(i * 12 + 4, bp[i * 3 + 2] & 0xffff, true);
    for (let j = 0; j < 4; j++) v[i * 12 + 6 + j] = bc[i * 4 + j];
    v[i * 12 + 10] = bp[i * 3] >> 16; v[i * 12 + 11] = bp[i * 3 + 2] >> 16;
    maxY = Math.max(maxY, bp[i * 3 + 1] / QY);
  }
  // (la direcció del pendent de cada cara de coberta, src/roofdir.js, la calcula el visor sobre aquests triangles: les
  // ordres no tenen cap cara inclinada)
  const mesh = nv ? packMesh(v, 12, bi, true) : Buffer.alloc(0);
  const buf = Buffer.from(packBldTile(encodeBld(cmds), mesh));
  bytes += buf.length; ntri += bi.length / 3 + og.i.length / 3;
  const tx = k % TB, tz = Math.floor(k / TB);
  await fs.writeFile(OUT + `b_${tx}_${tz}.bin`, buf);
  chunkMeta.push({ f: `b_${tx}_${tz}.bin`, x: (tx + 0.5) * tileSize, z: (tz + 0.5) * tileSize, r: tileSize * 0.75 + 60, h: Math.ceil(maxY), n: bi.length + og.i.length });
}
console.log(`  ${nb} volums, ${nbox} volums de coberta, ${npar} terrats amb ampit, ${neave} ràfecs, ${nruin} ruïnes, ${ntri} triangles, ${(bytes / 1e6).toFixed(1)} MB`);
// tanques de parcel·la (murs i bardisses) a la capa de prop
{
  const barriers = [];
  for (const el of elements) {
    const t = el.tags || {};
    if (el.type !== 'way' || !['hedge', 'wall', 'fence'].includes(t.barrier)) continue;
    const hgt = parseFloat(t.height), wd = parseFloat(t.width);
    for (const l of linesOf(el)) barriers.push({ id: el.id, type: t.barrier, line: dedupe(l), height: hgt > 0.3 && hgt < 4 ? hgt : 0, width: wd > 0.2 && wd < 3 ? wd : 0 });
  }
  const t0 = RD.stats.tFence || 0;
  const fst = parcelFences({ list: PARCELS, BLD, POOLS, barriers, inMuni, onCarriage, nearSidewalk, outOfSidewalk, RD });
  console.log(`  tanques: ${barriers.length} barreres d'OSM → ${fst.osm} trams (${(fst.osmLen / 1000).toFixed(1)} km); parcel·les: ${fst.street} façanes, ${fst.side} costats, ${(fst.len / 1000).toFixed(1)} km, ${fst.skipped} sense lloc; ${(RD.stats.tFence || 0) - t0} triangles`);
}
// ---------- mobiliari urbà i catenària (capa de prop, amb ombra) ----------
{
  const PR = RD.props, G = 40;
  const mkIndex = () => {
    const m = new Map();
    return {
      add(a, b, hw, tag) {
        const sg = [a[0], a[1], b[0], b[1], hw, tag];
        for (let i = Math.floor(Math.min(a[0], b[0]) / G); i <= Math.floor(Math.max(a[0], b[0]) / G); i++) for (let j = Math.floor(Math.min(a[1], b[1]) / G); j <= Math.floor(Math.max(a[1], b[1]) / G); j++) {
          const k = j * 4096 + i; let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(sg);
        }
      },
      // segment més proper: { q (punt), d (direcció), n (de la línia cap a p), dist, hw, tag }
      near(p, maxD, skip) {
        let best = null;
        const R = Math.ceil(maxD / G);
        for (let i = Math.floor(p[0] / G) - R; i <= Math.floor(p[0] / G) + R; i++) for (let j = Math.floor(p[1] / G) - R; j <= Math.floor(p[1] / G) + R; j++) for (const sg of m.get(j * 4096 + i) || []) {
          if (skip !== undefined && sg[5] === skip) continue;
          const dx = sg[2] - sg[0], dz = sg[3] - sg[1], L2 = dx * dx + dz * dz || 1e-9;
          const t = Math.max(0, Math.min(1, ((p[0] - sg[0]) * dx + (p[1] - sg[1]) * dz) / L2));
          const q = [sg[0] + dx * t, sg[1] + dz * t], dist = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (dist <= maxD && (!best || dist < best.dist)) { const L = Math.sqrt(L2); best = { q, d: [dx / L, dz / L], dist, hw: sg[4], tag: sg[5] }; }
        }
        if (best) best.n = best.dist > 0.05 ? [(p[0] - best.q[0]) / best.dist, (p[1] - best.q[1]) / best.dist] : [-best.d[1], best.d[0]];
        return best;
      },
    };
  };
  const carIx = mkIndex(), anyIx = mkIndex(), railIx = mkIndex();
  for (const w of roads) {
    const car = CAR.includes(w.tags.highway), hw = carWidth(w.tags) / 2;
    for (const l of linesOf(w)) for (let i = 0; i + 1 < l.length; i++) { if (car) carIx.add(l[i], l[i + 1], hw, w.id); anyIx.add(l[i], l[i + 1], hw, w.id); }
  }
  for (const e of elements) if (e.type === 'way' && MINOR_ROLE[e.tags?.highway]) for (const l of linesOf(e)) for (let i = 0; i + 1 < l.length; i++) anyIx.add(l[i], l[i + 1], 1, e.id);
  railW.forEach(({ lines }, k) => { for (const l of lines) for (let i = 0; i + 1 < l.length; i++) railIx.add(l[i], l[i + 1], 1.3, k); });
  const ang = (deg) => { const a = (deg * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; }; // 0 = nord
  const st = {};
  const cnt = (k) => { st[k] = (st[k] || 0) + 1; };
  // fora de la calçada: si el punt cau sobre l'asfalt (posició aproximada d'OSM), es porta a la vorera del seu costat
  const offRoad = (p, nr, gap) => (nr && nr.dist < nr.hw + gap ? [nr.q[0] + nr.n[0] * (nr.hw + gap), nr.q[1] + nr.n[1] * (nr.hw + gap)] : p);
  // fanals: els mateixos punts que fan llum de nit (lamps.webp). A tocar d'una calçada, columna amb braç cap al carrer
  // (més alta a les vies amples); a places, parcs i camins, fanal de vianants
  if (CARTO) {
    const In = (q) => inMuni(q[0], q[1]);
    for (const q of REAL_LAMPS) {
      if (!In(q)) continue;
      let p = [q[0], q[1]];
      if (q[2] === 'Bacul' || q[2] === 'DobleBacul') {
        const nr = carIx.near(p, 14);
        const d = nr ? [-nr.n[0], -nr.n[1]] : [1, 0], big = nr && nr.hw > 4.4;
        if (nr) p = offRoad(p, nr, 0.3);
        PR.lamp(p, d, big ? 10 : 8, big ? 2 : 1.4);
        if (q[2] === 'DobleBacul') PR.lamp(p, [-d[0], -d[1]], big ? 10 : 8, big ? 2 : 1.4);
        cnt('fanals de bàcul');
      } else if (q[2] === 'Columna' || q[2] === 'Quadrat') { PR.lantern(p); cnt('fanals de columna'); }
    }
    for (const q of CP('Paperera')) if (In(q)) { PR.bin(q); cnt('papereres'); }
    for (const q of CP('Pilona')) if (In(q)) { PR.bollard(q); cnt('pilones'); }
    for (const q of CP('Font')) if (In(q)) { PR.fountain(q); cnt('fonts'); }
    for (const q of CP('SenyalTransit')) if (In(q)) { PR.post(q, 2.5, 'galva', 0.3); cnt('senyals'); }
    for (const q of CP('Semafor')) if (In(q)) { PR.post(q, 3.6, 'steel', 0.28, 'steel'); cnt('semàfors'); }
    for (const q of CP('PalElecFusta')) if (In(q) && !onCarriage(q, 0)) { PR.post(q, 8, 'wood', 0); cnt('pals elèctrics'); }
    const CONT = { ContenidorRebuig: 'galva', ContenidorRebuig2: 'galva', ContenidorVidre: 'green', ContenidorOrganic: 'brown', ContenidorOrganic2: 'brown', ContenidorEnvasos: 'yellow', ContenidorPaper: 'blue', ContenidorPaper2: 'blue', ContenidorRoba: 'concrete' };
    for (const [n, col] of Object.entries(CONT)) for (const q of CP(n)) if (In(q)) {
      const a = (q[2] * Math.PI) / 180, nr = carIx.near(q, 12);
      PR.container(q, q[2] ? [Math.cos(a), -Math.sin(a)] : nr ? nr.d : [1, 0], col); cnt('contenidors');
    }
    // bancs: a la base són el contorn (segments); cada banc surt dels seus dos costats llargs
    const segOf = new Map();
    for (const l of CARTO.lines.Banc_Linia || []) for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i], b = l[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1.1 || L > 8) continue;
      const k = Math.round((a[0] + b[0]) / 2 / 1.5) + ',' + Math.round((a[1] + b[1]) / 2 / 1.5);
      if (segOf.has(k)) continue;
      segOf.set(k, [a, b, L]);
    }
    const used = [];
    for (const [a, b, L] of segOf.values()) {
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!In(c) || used.some((o) => Math.hypot(o[0] - c[0], o[1] - c[1]) < 1)) continue;
      used.push(c); if (used.length > 400) used.shift();
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nr = anyIx.near(c, 14);
      let f = [-u[1], u[0]];
      if (nr && f[0] * nr.n[0] + f[1] * nr.n[1] > 0) f = [-f[0], -f[1]];
      PR.bench(c, u, f, L); cnt('bancs');
    }
    for (const l of CARTO.lines.MarquesinaBus || []) {
      const r = openRing(l);
      if (r.length === 4 && In(r[0])) { PR.canopy(r, 2.6); cnt('marquesines'); }
    }
  }
  for (const [x, z, br] of CARTO ? [] : LAMP_PTS) {
    let p = [x, z];
    if (!inMuni(x, z) || railIx.near(p, 2.5)) continue;
    const nr = carIx.near(p, 12);
    if (nr && br >= 190 && nr.dist < nr.hw + 4) {
      p = offRoad(p, nr, 0.45);
      const big = nr.hw > 4.4;
      PR.lamp(p, [-nr.n[0], -nr.n[1]], big ? 10 : 8, big ? 2 : 1.4); cnt('fanals');
    } else { PR.lantern(p); cnt('fanals de vianants'); }
  }
  for (const el of elements) {
    const t = el.tags || {};
    if (el.type !== 'node' || el.lat === undefined) continue;
    let p = P(el);
    if (!inMuni(p[0], p[1])) continue;
    if (CARTO && (['bench', 'waste_basket', 'drinking_water', 'recycling', 'waste_disposal'].includes(t.amenity) || t.barrier === 'bollard' || (t.highway === 'bus_stop' && t.shelter === 'yes'))) continue;
    if (t.amenity === 'bench') {
      const nr = anyIx.near(p, 14);
      let u, f;
      if (t.direction !== undefined && isFinite(+t.direction)) { f = ang(+t.direction); u = [-f[1], f[0]]; }
      else if (nr) { u = nr.d; f = [-nr.n[0], -nr.n[1]]; }
      else { u = [1, 0]; f = [0, 1]; }
      if (onCarriage(p, 0)) continue;
      PR.bench(p, u, f); cnt('bancs');
    } else if (t.amenity === 'waste_basket') { if (!onCarriage(p, 0)) { PR.bin(p); cnt('papereres'); } }
    else if (t.barrier === 'bollard') { PR.bollard(p); cnt('pilones'); }
    else if (t.amenity === 'drinking_water') { if (!onCarriage(p, 0)) { PR.fountain(p); cnt('fonts'); } }
    else if (t.leisure === 'picnic_table') { PR.table(p, ang(hash(el.id) * 180)); cnt('taules'); }
    else if (t.amenity === 'recycling' || t.amenity === 'waste_disposal') {
      if (t.recycling_type === 'centre') continue;
      const nr = carIx.near(p, 12), u = nr ? nr.d : [1, 0];
      const cols = t.amenity === 'waste_disposal' ? ['green'] : ['yellow', 'blue', 'green'];
      cols.forEach((c, k) => { const o = (k - (cols.length - 1) / 2) * 2.05; PR.container([p[0] + u[0] * o, p[1] + u[1] * o], u, c); });
      cnt('illes de contenidors');
    } else if (t.highway === 'bus_stop') {
      const nr = carIx.near(p, 14);
      if (!nr) continue;
      if (t.shelter === 'yes') { const q = offRoad(p, nr, 1.7); PR.shelter(q, nr.d, [-nr.n[0], -nr.n[1]]); cnt('marquesines'); }
      else { PR.sign(offRoad(p, nr, 0.6)); cnt('pals de parada'); }
    } else if (t.railway === 'buffer_stop') { const nr = railIx.near(p, 4); if (nr) { PR.buffer(p, nr.d); cnt('topalls'); } }
  }
  // catenària: un pal cada 50 m al costat lliure de cada via (les vies del mig d'una platja de vies no en porten)
  for (let k = 0; k < railW.length; k++) {
    const { w, lines } = railW[k];
    if (w.tags.electrified === 'no' || ['yard', 'spur', 'crossover'].includes(w.tags.service)) continue;
    for (const l of lines) alongLine(l, 50, 14 + (hash(w.id) * 20), (p, d) => {
      if (!inMuni(p[0], p[1])) return;
      const n = [-d[1], d[0]];
      for (const sd of hash(w.id + 7) < 0.5 ? [1, -1] : [-1, 1]) {
        const c = [p[0] + n[0] * sd * 3.1, p[1] + n[1] * sd * 3.1];
        if (railIx.near(c, 2.5, k) || onCarriage(c, 0.3)) continue;
        PR.mast(c, [-n[0] * sd, -n[1] * sd], 3.3); cnt('pals de catenària');
        return;
      }
    });
  }
  console.log('  mobiliari:', JSON.stringify(st));
}
const roofOut = await RD.write(fs, OUT, MeshoptEncoder);
console.log('  detall de cobertes:', JSON.stringify(RD.stats));
console.log('  revisió de teulades:', JSON.stringify(RD.chk), `; ${nTileFlat} volums de teula sense teulada generada`);
console.log(`  ${roofOut.meta.length} peces r_*, ${roofOut.tris} triangles, ${(roofOut.bytes / 1e6).toFixed(1)} MB`);

// colors de vies menors (camins, pistes, serveis, voreres): s'esvaeixen de lluny
const MINOR = ['path', 'track', 'footway', 'cycleway', 'sidewalk', 'marking'].map((n) => ROLES.indexOf(n));
const atlas = JOB ? { ...JOB, counts: { cadastre: nCat, osmBuildings: BLD.length - nCat, buildings: nb, pools: POOLS.length, roads: roads.length } } : undefined;
await fs.writeFile(OUT + 'map.json', JSON.stringify({ atlas, roofAz: 1, size: SIZE, res: RES, px: PX, yRange: 400, bbox: BBOX, muni: mb, palette: PALETTE, roles: ROLES, minor: MINOR, classes: COVER.length + 1, flatTiles: FLAT_TILES, chunks: chunkMeta, roofChunks: roofOut.meta }));
console.log('Fet.');
