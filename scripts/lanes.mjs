import { laneClass } from './urban.mjs';
// Graf de carrils per al trànsit animat (src/traffic.js).
//
// build-map.mjs crida exportLaneInput() quan ja té les línies centrals suavitzades i les franges de carril (bandOf):
// desa els trams de via entre cruïlles a data-raw/lanes_in.json i en construeix public/data/lanes.bin.
// Per refer només el graf (sense tornar a fer tot el mapa): node scripts/lanes.mjs
//
// Model:
//  - carril: una línia desplaçada del centre de la via, amb el mateix desplaçament que les marques pintades
//    (lo + (j + ½)·amplada), en el sentit de la marxa. Circulació per la dreta.
//  - a cada cruïlla els carrils s'escurcen fins a la vora de l'altra calçada i s'uneixen amb connectors (corbes de
//    Bézier) que respecten els sentits, els turn:lanes i la posició del carril (esquerra gira a l'esquerra…).
//  - cada carril d'arribada porta el seu control: cap, cediu el pas (senyal, via secundària o entrada de rotonda),
//    stop, o semàfor (cruïlla i grup de fase per orientació).
//  - cada connector sap amb quins altres connectors de la mateixa cruïlla es creua (o comparteix sortida).
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ClipperLib from 'clipper-lib';
import sharp from 'sharp';
import { SIZE as MAP_SIZE } from './config.mjs';

const CLS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'cycleway'];
// pes de ruta (quants cotxes hi van) i velocitat per defecte (km/h)
const WT = { motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, unclassified: 1.4, residential: 1.1, living_street: 0.35, service: 0.12,
  motorway_link: 2.5, trunk_link: 2.5, primary_link: 2.5, secondary_link: 2, tertiary_link: 1.8, cycleway: 1 };
const SPD = { motorway: 120, trunk: 100, primary: 50, secondary: 50, tertiary: 40, unclassified: 40, residential: 30, living_street: 20, service: 15,
  motorway_link: 60, trunk_link: 60, primary_link: 40, secondary_link: 40, tertiary_link: 30, cycleway: 20 };

const r2 = (v) => Math.round(v * 100) / 100;

// ---------- 1) des de build-map: trams entre cruïlles ----------
export async function exportLaneInput(c) {
  const { roads, isCar, geo, subLine, bandOf, carWidth, carVert, rankOf, key, elements, P, RAW, OUT, SIZE, asphalt } = c;
  const deny = (v) => ['no', 'private', 'agricultural', 'forestry', 'delivery', 'permit', 'customers'].includes(v);
  const allow = (v) => ['yes', 'designated', 'destination', 'permissive'].includes(v);
  // nodes de control d'OSM (semàfors, stops, cediu el pas), per clau de vèrtex: tota l'àrea, no només el municipi
  const ctrlAt = new Map(), sigPts = [];
  for (const el of elements) {
    if (el.type !== 'node' || !el.tags) continue;
    const hwy = (el.tags.highway || '').split(';');
    const kind = hwy.includes('traffic_signals') ? 'signals' : hwy.includes('stop') ? 'stop' : hwy.includes('give_way') ? 'give_way' : null;
    if (!kind) continue;
    const p = P(el);
    if (p[0] < 0 || p[1] < 0 || p[0] > SIZE || p[1] > SIZE) continue;
    if (kind === 'signals') sigPts.push([r2(p[0]), r2(p[1])]);
    ctrlAt.set(key(p), [kind, el.tags.direction || el.tags['traffic_signals:direction'] || '']);
  }
  const nodeCtrl = [];
  const segs = [];
  let nOut = 0;
  // carrils bici (vies ciclistes i camins per a bicicletes): una xarxa només per a bicicletes, que creua els carrers
  const isBike = (w) => w.tags.highway === 'cycleway' || (['path', 'footway', 'track'].includes(w.tags.highway) && w.tags.bicycle === 'designated');
  const net = roads.filter((w) => isCar(w) || isBike(w));
  // vèrtexs compartits per dues vies de la xarxa (cotxes o bicis): hi ha cruïlla
  const netVert = new Map();
  for (const w of net) for (const g of geo(w)) for (const p of g.S) { const k = key(p); let a = netVert.get(k); if (!a) netVert.set(k, (a = new Set())); a.add(w.id); }
  for (const w of net) {
    const t = w.tags;
    if (isBike(w)) {
      const ow = t.oneway === 'yes' || t.oneway === '1' ? 1 : t.oneway === '-1' ? -1 : 0;
      const wd = Math.min(4, Math.max(1.6, parseFloat(t.width) || (ow ? 1.6 : 2.4)));
      const base = { w: w.id, cls: 14, rank: -1, spd: 20, wt: 1, rb: 0, hw: r2(wd / 2), lo: r2(-wd / 2), hi: r2(wd / 2), L: ow ? 1 : 2, F: 1, B: ow ? 0 : 1, ow, layer: (t.bridge && t.bridge !== 'no') ? Math.max(1, +t.layer || 1) : +t.layer || 0, tl: '', tlb: '', bike: 1 };
      for (const g of geo(w)) {
        if (g.len < 0.5) continue;
        const cuts = [0];
        for (let i = 1; i < g.S.length - 1; i++) if ((netVert.get(key(g.S[i])) || new Set()).size > 1) cuts.push(i);
        cuts.push(g.S.length - 1);
        for (let k = 0; k + 1 < cuts.length; k++) {
          const i0 = cuts[k], i1 = cuts[k + 1], s0 = g.cum[i0], s1 = g.cum[i1];
          if (s1 - s0 < 0.3) continue;
          segs.push({ ...base, a: key(g.S[i0]), b: key(g.S[i1]), len: r2(s1 - s0), pts: subLine(g, s0, s1).map((p) => [r2(p[0]), r2(p[1])]), ctrl: [] });
        }
      }
      continue;
    }
    if (t.area === 'yes' || t.service === 'emergency_access') { nOut++; continue; }
    const mv = t.motor_vehicle ?? t.motorcar ?? t.vehicle;
    if (deny(mv) || (deny(t.access) && !allow(mv))) { nOut++; continue; }
    const band = bandOf.get(w.id);
    if (!band) continue;
    const dest = t.access === 'destination' || mv === 'destination' || t.service === 'driveway' || t.service === 'parking_aisle';
    let spd = parseFloat(t.maxspeed);
    if (!(spd >= 5 && spd <= 140)) spd = SPD[t.highway] || 30;
    const rb = t.junction === 'roundabout' || t.junction === 'circular';
    const base = {
      w: w.id, cls: CLS.indexOf(t.highway), rank: rankOf(t.highway) + (rb ? 20 : 0), spd,
      wt: (WT[t.highway] || 1) * (dest ? 0.25 : 1), rb: rb ? 1 : 0, hw: r2(carWidth(t) / 2),
      lo: r2(band.lo), hi: r2(band.hi), L: band.L, F: band.F, B: band.B, ow: band.ow ? (band.rev ? -1 : 1) : 0,
      layer: (t.bridge && t.bridge !== 'no') ? Math.max(1, +t.layer || 1) : +t.layer || 0,
      tl: band.ow ? t['turn:lanes'] || '' : t['turn:lanes:forward'] || (!band.B && t['turn:lanes']) || '', tlb: band.ow ? '' : t['turn:lanes:backward'] || '',
    };
    for (const g of geo(w)) {
      if (g.len < 0.5) continue;
      // talls a cada vèrtex compartit amb una altra via de cotxe (o amb ella mateixa) i als extrems
      const cuts = [0];
      for (let i = 1; i < g.S.length - 1; i++) {
        const ws = netVert.get(key(g.S[i]));
        if (ws && ws.size > 1) cuts.push(i); // (també on hi creua un carril bici)
      }
      cuts.push(g.S.length - 1);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const i0 = cuts[k], i1 = cuts[k + 1], s0 = g.cum[i0], s1 = g.cum[i1];
        if (s1 - s0 < 0.3) continue;
        const pts = subLine(g, s0, s1).map((p) => [r2(p[0]), r2(p[1])]);
        segs.push({
          ...base, a: key(g.S[i0]), b: key(g.S[i1]), len: r2(s1 - s0), pts,
          // controls en vèrtexs interiors del tram (els dels extrems, a la cruïlla, van a nodeCtrl)
          ctrl: (() => {
            const o = [];
            for (let i = i0 + 1; i < i1; i++) { const q = ctrlAt.get(key(g.S[i])); if (q) o.push([r2(g.cum[i] - s0), q[0], q[1]]); }
            return o;
          })(),
        });
      }
    }
  }
  // stops i cediu el pas situats al vèrtex de la cruïlla mateix
  for (const [k, [kind]] of ctrlAt) if (kind !== 'signals' && (carVert.get(k) || []).length > 1) nodeCtrl.push([k, kind]);
  console.log(`  trànsit: ${segs.length} trams de via, ${segs.filter((s) => s.bike).length} de carril bici (${nOut} vies privades o prohibides fora)`);
  const tunnels = tunnelsFromOSM(elements, P);
  await fs.writeFile(RAW + 'lanes_in.json', JSON.stringify({ SIZE, segs, nodeCtrl, sigPts, tunnels }));
  // l'asfalt que es dibuixa (calçades reals de la base municipal, o les d'OSM), unit en un sol contorn: els carrils
  // s'hi encaixen perquè cap cotxe no circuli per sobre de la vorera, del carril bici o de l'aparcament
  const rings = unionAsphalt(asphalt || []);
  await fs.writeFile(RAW + 'lanes_asph.bin', packRings(rings));
  await buildLanes(segs, OUT, nodeCtrl, sigPts, rings, tunnels);
}
// Rotondes que OSM no marca com a tals (junction=roundabout): un anell tancat de vies d'un sol sentit, curt i sense
// cantonades (a cada nus el camí segueix gairebé recte). Sense la marca, els que hi entraven tenien la mateixa
// prioritat que els de dins, l'anell s'omplia i quedava travat per sempre. Una illa de cases de carrers d'un sentit
// no hi entra: té cantonades de 90°.
function markRoundabouts(segs) {
  const out = new Map(), dirAt = (s, end) => {
    const p = s.pts, f = s.ow === 1;
    const [a, b] = end ? (f ? [p[p.length - 2], p[p.length - 1]] : [p[1], p[0]]) : f ? [p[0], p[1]] : [p[p.length - 1], p[p.length - 2]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const E = [];
  for (const s of segs) {
    if (s.bike || !s.ow || s.layer) continue;
    const e = { s, from: s.ow === 1 ? s.a : s.b, to: s.ow === 1 ? s.b : s.a, d0: dirAt(s, false), d1: dirAt(s, true) };
    E.push(e);
    let a = out.get(e.from); if (!a) out.set(e.from, (a = [])); a.push(e);
  }
  let nRing = 0, nSeg = 0;
  const done = new Set();
  for (const e0 of E) {
    if (e0.s.rb || done.has(e0)) continue;
    // camí sense cantonades des del final de e0 fins al seu començament
    const path = [e0];
    const dfs = (e, len) => {
      if (len > 220 || path.length > 12) return false;
      for (const f of out.get(e.to) || []) {
        if (e.d1[0] * f.d0[0] + e.d1[1] * f.d0[1] < 0.72) continue; // (més de ~44° de gir: cantonada)
        if (f === e0) return path.length >= 2;
        if (path.includes(f)) continue;
        path.push(f);
        if (dfs(f, len + f.s.len)) return true;
        path.pop();
      }
      return false;
    };
    if (!dfs(e0, e0.s.len)) continue;
    // girar en total una volta (360°): no és pas un tram d'anada i tornada estrany
    let turn = 0;
    for (let k = 0; k < path.length; k++) {
      const e = path[k], p = e.s.ow === 1 ? e.s.pts : [...e.s.pts].reverse();
      for (let i = 1; i < p.length; i++) {
        const q = i + 1 < p.length ? p[i + 1] : null;
        if (!q) break;
        const a1 = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]), a2 = Math.atan2(q[1] - p[i][1], q[0] - p[i][0]);
        let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += d;
      }
      const n = path[(k + 1) % path.length];
      const a1 = Math.atan2(e.d1[1], e.d1[0]), a2 = Math.atan2(n.d0[1], n.d0[0]);
      let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += d;
    }
    if (Math.abs(Math.abs(turn) - 2 * Math.PI) > 0.8) continue;
    nRing++;
    for (const e of path) { done.add(e); if (!e.s.rb) { e.s.rb = 1; e.s.rank += 20; nSeg++; } }
  }
  console.log(`  trànsit: ${nRing} rotondes sense marcar a OSM (${nSeg} trams)`);
}
// Ratlles de places d'aparcament de la base municipal 1:500 (línies blanques, verdes, blaves i grogues): curtes (1,5 a
// 7 m), travesseres al carrer (més de ~30°) i amb un extrem a tocar de la vorera. edges(x, z, nx, nz, a, b) retalla
// l'interval [a, b] de l'asfalt sobre la normal fins a l'extrem interior de les places que hi ha a cada costat (si n'hi
// ha almenys dues a prop: una sèrie, no pas una ratlla solta).
export async function parkingBays() {
  const { RAW } = await import('./config.mjs');
  const f = RAW + 'santcugat/carto_streets.json';
  if (!existsSync(f) || process.env.NOBAYS) return null;
  const S = JSON.parse(await fs.readFile(f, 'utf8'));
  const segs = [];
  for (const n of ['LiniaBlancaCont', 'LiniaVerdaCont', 'LiniaBlavaCont', 'LiniaGrogaCont']) {
    for (const q of S.lines[n] || []) {
      if (q.length < 2) continue;
      let best = 0, A = q[0], B = q[q.length - 1];
      for (let a = 0; a < q.length; a++) for (let b = a + 1; b < q.length; b++) { const d = Math.hypot(q[a][0] - q[b][0], q[a][1] - q[b][1]); if (d > best) { best = d; A = q[a]; B = q[b]; } }
      if (best < 1.5 || best > 7) continue;
      segs.push([A[0], A[1], B[0], B[1], best]);
    }
  }
  const G = 8, grid = new Map();
  segs.forEach((g, k) => { const key = Math.floor((g[0] + g[2]) / 2 / G) + ',' + Math.floor((g[1] + g[3]) / 2 / G); let a = grid.get(key); if (!a) grid.set(key, (a = [])); a.push(k); });
  console.log(`  trànsit: ${segs.length} ratlles curtes de la base municipal (possibles places d'aparcament)`);
  const out = [0, 0];
  return {
    edges(x, z, nx, nz, a, b) {
      const tx = nz, tz = -nx; // (tangent del carrer)
      let lo = a, hi = b, nLo = 0, nHi = 0;
      const gx = Math.floor(x / G), gz = Math.floor(z / G);
      for (let u = -1; u <= 1; u++) for (let w = -1; w <= 1; w++) for (const k of grid.get(gx + u + ',' + (gz + w)) || []) {
        const [ax, az, bx, bz, L] = segs[k];
        const ua = (ax - x) * tx + (az - z) * tz, ub = (bx - x) * tx + (bz - z) * tz;
        if (Math.abs((ua + ub) / 2) > 7) continue; // (a prop d'aquesta secció del carrer)
        if (Math.abs(ub - ua) / L > 0.86) continue; // (paral·lela al carrer: no és una ratlla de plaça)
        const ta = (ax - x) * nx + (az - z) * nz, tb = (bx - x) * nx + (bz - z) * nz;
        const t0 = Math.min(ta, tb), t1 = Math.max(ta, tb);
        // un extrem a la vorera (a menys de 1,3 m de la vora de l'asfalt) i l'altre cap a dins
        if (Math.abs(t1 - b) < 1.3 && t0 > a + 1) { nHi++; if (Math.abs((ua + ub) / 2) < 3.5) hi = Math.min(hi, t0 - 0.2); }
        else if (Math.abs(t0 - a) < 1.3 && t1 < b - 1) { nLo++; if (Math.abs((ua + ub) / 2) < 3.5) lo = Math.max(lo, t1 + 0.2); }
      }
      out[0] = nLo >= 2 ? lo : a; out[1] = nHi >= 2 ? hi : b;
      return out.slice();
    },
  };
}
function unionAsphalt(polys) {
  const t0 = Date.now(), S = 100;
  const toP = (r, pos) => { const p = r.map((q) => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) })); if (ClipperLib.Clipper.Orientation(p) !== pos) p.reverse(); return p; };
  const c = new ClipperLib.Clipper();
  for (const e of polys) {
    if (!e.outer || e.outer.length < 3) continue;
    c.AddPath(toP(e.outer, true), ClipperLib.PolyType.ptSubject, true);
    for (const h of e.holes || []) if (h.length > 2) c.AddPath(toP(h, false), ClipperLib.PolyType.ptSubject, true);
  }
  const sol = new ClipperLib.Paths();
  c.Execute(ClipperLib.ClipType.ctUnion, sol, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const rings = closeSeams(sol.filter((p) => p.length > 2).map((p) => p.map((q) => [q.X / S, q.Y / S])));
  console.log(`  trànsit: asfalt unit, ${rings.length} contorns, ${rings.reduce((n, r) => n + r.length, 0)} vèrtexs, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return rings;
}
// Tancament morfològic (+4 cm i −4 cm): les peces de calçada de dues fulles de 400 m que no casen per un centímetre
// deixaven una escletxa d'amplada zero al contorn unit, i al costat d'aquesta escletxa la profunditat dins l'asfalt
// sortia girada (cotxes «fora» enmig de la calçada)
export function closeSeams(rings) {
  const S = 100, toP = (r) => r.map((q) => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }));
  const run = (paths, delta) => {
    const co = new ClipperLib.ClipperOffset(2, 25);
    co.AddPaths(paths, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
    const out = new ClipperLib.Paths(); co.Execute(out, delta); return out;
  };
  const out = run(run(rings.map(toP), 4), -4);
  return out.filter((p) => p.length > 2).map((p) => p.map((q) => [q.X / S, q.Y / S]));
}
function packRings(rings) {
  const n = rings.reduce((a, r) => a + r.length, 0);
  const head = new Int32Array([rings.length, ...rings.map((r) => r.length)]);
  const pts = new Float32Array(n * 2);
  let i = 0;
  for (const r of rings) for (const q of r) { pts[i++] = q[0]; pts[i++] = q[1]; }
  return Buffer.concat([Buffer.from(head.buffer), Buffer.from(pts.buffer)]);
}
export function unpackRings(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const nr = new Int32Array(ab, 0, 1)[0], lens = new Int32Array(ab, 4, nr);
  const pts = new Float32Array(ab, 4 + 4 * nr);
  const rings = []; let i = 0;
  for (let k = 0; k < nr; k++) { const r = []; for (let j = 0; j < lens[k]; j++) { r.push([pts[i], pts[i + 1]]); i += 2; } rings.push(r); }
  return rings;
}

// ---------- asfalt: índex de vores orientades (l'asfalt queda a l'esquerra de cada vora) ----------
export function asphaltIndex(rings) {
  let n = 0; for (const r of rings) n += r.length;
  const ax = new Float64Array(n), az = new Float64Array(n), bx = new Float64Array(n), bz = new Float64Array(n);
  // vora anterior i següent del mateix contorn (per al signe als vèrtexs)
  const prevE = new Int32Array(n), nextE = new Int32Array(n);
  let e = 0;
  for (const r of rings) {
    // contorns exteriors amb àrea positiva i forats amb àrea negativa (Clipper): a tots, l'asfalt és a l'esquerra
    const e0 = e;
    for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; ax[e] = p[0]; az[e] = p[1]; bx[e] = q[0]; bz[e] = q[1]; prevE[e] = i ? e - 1 : e0 + r.length - 1; nextE[e] = i + 1 < r.length ? e + 1 : e0; e++; }
  }
  const C = 6, cells = new Map();
  for (let i = 0; i < e; i++) {
    const x0 = Math.floor(Math.min(ax[i], bx[i]) / C), x1 = Math.floor(Math.max(ax[i], bx[i]) / C);
    const z0 = Math.floor(Math.min(az[i], bz[i]) / C), z1 = Math.floor(Math.max(az[i], bz[i]) / C);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const k = z * 8192 + x; let a = cells.get(k); if (!a) cells.set(k, (a = [])); a.push(i); }
  }
  const stamp = new Int32Array(e); let gen = 0;
  const near = (x0, z0, x1, z1, out) => {
    gen++; out.length = 0;
    for (let z = Math.floor(z0 / C); z <= Math.floor(z1 / C); z++) for (let x = Math.floor(x0 / C); x <= Math.floor(x1 / C); x++)
      for (const i of cells.get(z * 8192 + x) || []) if (stamp[i] !== gen) { stamp[i] = gen; out.push(i); }
    return out;
  };
  const buf = [];
  // profunditat dins l'asfalt (m, negativa a fora) del punt; null si no hi ha cap vora a menys de R
  const depth = (x, z, R = 8) => {
    near(x - R, z - R, x + R, z + R, buf);
    let best = R, bi = -1, bu = 0;
    for (const i of buf) {
      const ex = bx[i] - ax[i], ez = bz[i] - az[i], L2 = ex * ex + ez * ez || 1e-12;
      const u = Math.max(0, Math.min(1, ((x - ax[i]) * ex + (z - az[i]) * ez) / L2));
      const qx = ax[i] + ex * u, qz = az[i] + ez * u, d = Math.hypot(x - qx, z - qz);
      if (d < best - 1e-9) { best = d; bi = i; bu = u; }
    }
    if (bi < 0) return null;
    // costat: respecte de la vora; si el punt més proper és un vèrtex, amb les dues vores que s'hi troben (abans només
    // amb una, i als vèrtexs còncaus el signe sortia girat: punts del mig de la calçada «fora» de l'asfalt)
    const left = (i) => (bx[i] - ax[i]) * (z - az[i]) - (bz[i] - az[i]) * (x - ax[i]) > 0;
    let inside;
    if (bu > 0 && bu < 1) inside = left(bi);
    else {
      const e1 = bu <= 0 ? prevE[bi] : bi, e2 = bu <= 0 ? bi : nextE[bi];
      const turn = (bx[e1] - ax[e1]) * (bz[e2] - az[e2]) - (bz[e1] - az[e1]) * (bx[e2] - ax[e2]);
      inside = turn > 0 ? left(e1) && left(e2) : left(e1) || left(e2);
    }
    return inside ? best : -best;
  };
  // trams dins l'asfalt al llarg del raig p + n·t, t ∈ [t0, t1]
  const ray = (px, pz, nx, nz, t0, t1) => {
    const xs = [px + nx * t0, px + nx * t1], zs = [pz + nz * t0, pz + nz * t1];
    near(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), buf);
    const cr = [];
    for (const i of buf) {
      const ex = bx[i] - ax[i], ez = bz[i] - az[i];
      const den = nx * ez - nz * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = ax[i] - px, wz = az[i] - pz;
      const t = (wx * ez - wz * ex) / den, u = (wx * nz - wz * nx) / den;
      if (u < 0 || u >= 1 || t < t0 || t > t1) continue;
      cr.push([t, ex * nz - ez * nx < 0]); // true: surt de l'asfalt
    }
    cr.sort((a, b) => a[0] - b[0]);
    let inside;
    if (cr.length) inside = cr[0][1];
    else { const d = depth(px + nx * t0, pz + nz * t0, 3); if (d === null) return null; inside = d > 0; }
    const out = []; let a = inside ? t0 : null;
    for (const [t, leaving] of cr) {
      if (leaving && a !== null) { out.push([a, t]); a = null; }
      else if (!leaving && a === null) a = t;
    }
    if (a !== null) out.push([a, t1]);
    return out;
  };
  // com depth, però també lluny de qualsevol vora: dins (+R) o fora (−R) segons un raig horitzontal llarg (el mig d'una
  // autopista ampla, o una via sense cap asfalt a prop, no queden «sense resposta»)
  const depthFar = (x, z, R = 6) => {
    const d = depth(x, z, R);
    if (d !== null) return d;
    const iv = ray(x, z, 1, 0, -80, 80);
    if (!iv) return -R;
    for (const [a, b] of iv) if (a <= 0 && b >= 0) return R;
    return -R;
  };
  return { depth, depthFar, ray, n: e };
}

// ---------- 1b) túnels llargs ----------
// Els túnels llargs no es dibuixen ni són al graf (build-map.mjs només en fa servir els curts): la via s'acabava a la
// boca i els cotxes s'hi esvaïen. Aquí, de cada túnel de cotxes (trams en túnel units pels nodes, de 26 m o més), les
// boques (extrem que toca una via a cel obert) amb la direcció cap a dins. buildLanes hi uneix els carrils amb un tram
// invisible, com els trens.
const CAR_HW = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
export function tunnelsFromOSM(elements, P) {
  const isTun = (t) => t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage';
  const seenW = new Set();
  const ways = elements.filter((e) => e.type === 'way' && !seenW.has(e.id) && seenW.add(e.id) && e.tags && CAR_HW.includes(e.tags.highway) && e.geometry?.length > 1 && e.nodes?.length === e.geometry.length && e.geometry.every(Boolean));
  const tun = ways.filter((w) => isTun(w.tags));
  const par = new Map();
  const find = (k) => { while (par.get(k) !== k) { par.set(k, par.get(par.get(k))); k = par.get(k); } return k; };
  for (const w of tun) { const ks = ['w' + w.id, 'n' + w.nodes[0], 'n' + w.nodes[w.nodes.length - 1]]; for (const k of ks) if (!par.has(k)) par.set(k, k); for (const k of ks.slice(1)) par.set(find(k), find(ks[0])); }
  const pts = new Map(), len = new Map();
  for (const w of tun) {
    const L = w.geometry.map((g) => P(g)); pts.set(w.id, L);
    let l = 0; for (let i = 1; i < L.length; i++) l += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]);
    const r = find('w' + w.id); len.set(r, (len.get(r) || 0) + l);
  }
  // nodes de les vies a cel obert (i dels túnels curts, que es dibuixen com a carrer)
  const open = new Set();
  for (const w of ways) { if (isTun(w.tags) && len.get(find('w' + w.id)) >= 26) continue; for (const n of w.nodes) open.add(n); }
  const comps = new Map();
  for (const w of tun) {
    const r = find('w' + w.id);
    if (len.get(r) < 26) continue;
    const L = pts.get(w.id);
    for (const atStart of [true, false]) {
      const nid = atStart ? w.nodes[0] : w.nodes[w.nodes.length - 1];
      if (!open.has(nid)) continue;
      const Q = atStart ? L : L.slice().reverse(), P0 = Q[0];
      let acc = 0, q = Q[1];
      for (let i = 1; i < Q.length; i++) { acc += Math.hypot(Q[i][0] - Q[i - 1][0], Q[i][1] - Q[i - 1][1]); q = Q[i]; if (acc >= 8) break; }
      const dx = q[0] - P0[0], dz = q[1] - P0[1], dl = Math.hypot(dx, dz);
      if (dl < 0.5) continue;
      if (!comps.has(r)) comps.set(r, { len: Math.round(len.get(r)), portals: [] });
      comps.get(r).portals.push({ x: Math.round(P0[0] * 100) / 100, z: Math.round(P0[1] * 100) / 100, d: [dx / dl, dz / dl], hw: w.tags.highway });
    }
  }
  return [...comps.values()].filter((c) => c.portals.length >= 2);
}

// ---------- 2) graf de carrils ----------
function offsetLine(L, o) {
  if (!o) return L.map((p) => p.slice());
  return L.map((b, i) => {
    const a = L[Math.max(i - 1, 0)], c = L[Math.min(i + 1, L.length - 1)];
    let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
    d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
    if (i === 0) d1 = d2; if (i === L.length - 1) d2 = d1;
    let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const m = o / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
    return [b[0] + nx * m, b[1] + nz * m];
  });
}
const lenOf = (L) => { let s = 0; for (let i = 1; i < L.length; i++) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); return s; };
// retalla una polilínia entre les distàncies a i b
function cut(L, a, b) {
  const out = []; let s = 0;
  for (let i = 0; i + 1 < L.length; i++) {
    const p = L[i], q = L[i + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const at = (x) => { const f = l ? (x - s) / l : 0; return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; };
    if (!out.length && s + l >= a) out.push(at(a));
    if (out.length && s + l >= b) { out.push(at(b)); return out; }
    if (out.length && i + 1 < L.length - 1) out.push(q);
    s += l;
  }
  if (!out.length) out.push(L[L.length - 1]);
  out.push(L[L.length - 1]);
  return out;
}
// Douglas–Peucker (5 cm): els carrils rectes queden amb dos punts, les corbes amb els que calguin
function simplify(L, tol = 0.05) {
  if (L.length < 3) return L;
  const keep = new Uint8Array(L.length); keep[0] = keep[L.length - 1] = 1;
  const st = [[0, L.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(), a = L[i], b = L[j], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1e-9;
    let m = -1, md = tol;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((L[k][0] - a[0]) * dz - (L[k][1] - a[1]) * dx) / l; if (d > md) { md = d; m = k; } }
    if (m > 0) { keep[m] = 1; st.push([i, m], [m, j]); }
  }
  return L.filter((_, i) => keep[i]);
}
const dirAt = (L, end) => {
  // direcció de la marxa a l'inici (end=false) o al final (end=true), mirant 3 m enrere/endavant
  const n = L.length;
  let a, b;
  if (end) { b = L[n - 1]; a = L[n - 2]; let s = 0; for (let i = n - 2; i >= 0 && s < 3; i--) { a = L[i]; s += Math.hypot(L[i + 1][0] - L[i][0], L[i + 1][1] - L[i][1]); } }
  else { a = L[0]; b = L[1]; let s = 0; for (let i = 1; i < n && s < 3; i++) { b = L[i]; s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); } }
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
};
// cruïlla de dos segments (sense comptar els extrems compartits)
function segX(p, q, r, s) {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}
const ptSeg = (p, a, b) => { const ex = b[0] - a[0], ez = b[1] - a[1], L2 = ex * ex + ez * ez || 1e-12, u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / L2)); return Math.hypot(p[0] - a[0] - ex * u, p[1] - a[1] - ez * u); };
const minDist = (A, B) => { let m = Infinity; for (const p of A) for (let j = 0; j + 1 < B.length; j++) m = Math.min(m, ptSeg(p, B[j], B[j + 1])); for (const p of B) for (let j = 0; j + 1 < A.length; j++) m = Math.min(m, ptSeg(p, A[j], A[j + 1])); return m; };
const crosses = (A, B) => { for (let i = 0; i + 1 < A.length; i++) for (let j = 0; j + 1 < B.length; j++) if (segX(A[i], A[i + 1], B[j], B[j + 1])) return true; return false; };
const bez = (p0, p1, p2, p3, n = 8) => Array.from({ length: n + 1 }, (_, i) => {
  const t = i / n, u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
});
// moviments permesos d'un carril segons turn:lanes (l = esquerra, s = recte, r = dreta)
function movesOf(v) {
  const m = new Set();
  for (const x of (v || '').split(';')) {
    if (/left/.test(x) && !/merge/.test(x)) m.add('l');
    if (/right/.test(x) && !/merge/.test(x)) m.add('r');
    if (x === 'through' || x === 'none' || x === '' || /merge/.test(x)) m.add('s');
    if (/reverse/.test(x)) m.add('u');
  }
  return m;
}

async function filterMuniSegs(segs, OUT) {
  const maskPath = OUT + 'mask.webp';
  if (!existsSync(maskPath)) return segs;
  const { data, info } = await sharp(maskPath).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, C = info.channels, pad = 40;
  const offs = [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]];
  const inMask = (x, z) => {
    for (const [dx, dz] of offs) {
      const cx = Math.floor(((x + dx) / MAP_SIZE) * W), cz = Math.floor(((z + dz) / MAP_SIZE) * H);
      if (cx >= 0 && cz >= 0 && cx < W && cz < H && data[(cz * W + cx) * C] > 100) return true;
    }
    return false;
  };
  const segIn = (s) => {
    const pts = s.pts;
    for (let i = 0; i < pts.length; i++) {
      if (inMask(pts[i][0], pts[i][1])) return true;
      if (i) {
        const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.ceil(d / 30);
        for (let j = 1; j < k; j++) if (inMask(a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k)) return true;
      }
    }
    return false;
  };
  const keep = segs.filter(segIn);
  console.log(`  trànsit: ${keep.length} de ${segs.length} trams dins del terme municipal (+${pad} m de marge; ${segs.length - keep.length} fora descartats)`);
  return keep;
}

export async function buildLanes(segs, OUT, nodeCtrl = [], sigPts = [], rings = null, tunnels = []) {
  segs = await filterMuniSegs(segs, OUT);
  const ASP = rings && rings.length ? asphaltIndex(rings) : null;
  markRoundabouts(segs);
  const BAYS = await parkingBays();
  let nPark = 0, nLess = 0;
  // carrils de tram: [{ pts, seg, dir, j, n, a(node inici), b(node final) }]
  const nodeSegs = new Map(); // node → [{ seg, hw, w }]
  const addN = (k, s) => { let a = nodeSegs.get(k); if (!a) nodeSegs.set(k, (a = [])); a.push(s); };
  for (const s of segs) { addN(s.a, s); addN(s.b, s); }
  const lanes = [];
  let nFit = 0, nPts = 0;
  for (const s of segs) {
    // línia central densificada (≤ 3 m) amb la normal (bisectriu, com les marques) i el factor d'inglet
    const C = [];
    for (let i = 0; i < s.pts.length; i++) {
      if (i) { const a = s.pts[i - 1], b = s.pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.ceil(d / 3); for (let j = 1; j < k; j++) C.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]); }
      C.push(s.pts[i]);
    }
    const N = C.map((b, i) => {
      const a = C[Math.max(i - 1, 0)], c = C[Math.min(i + 1, C.length - 1)];
      let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
      const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
      d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
      if (i === 0) d1 = d2; if (i === C.length - 1) d2 = d1;
      let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      return [nx, nz, 1 / Math.max(nx * -d1[1] + nz * d1[0], 0.5)];
    });
    // franja de circulació a cada punt, encaixada a l'asfalt de veritat
    const lo = C.map(() => s.lo), hi = C.map(() => s.hi);
    // vores de l'asfalt de veritat a cada punt (en unitats de franja): cap carril no hi pot posar la carrosseria a fora
    const AL = C.map(() => NaN), AH = C.map(() => NaN);
    const wOf = (L) => Math.min(L * 2.3, 2.3 + (L - 1) * 2.6);
    let wMin = wOf(s.L);
    if (ASP && !s.bike) {
      const reach = Math.max(-s.lo, s.hi, s.hw) + 6;
      // primera passada: l'asfalt a cada punt i, si n'hi ha, el que en queda descomptant les places d'aparcament
      const BE = new Array(C.length).fill(null), PR = new Array(C.length).fill(null);
      for (let i = 0; i < C.length; i++) {
        const [nx, nz, m] = N[i];
        const iv = ASP.ray(C[i][0], C[i][1], nx, nz, -reach, reach);
        if (!iv || !iv.length) continue;
        const L0 = s.lo * m, H0 = s.hi * m;
        let best = null, bo = 0;
        for (const [ia, ib] of iv) { const o = Math.min(ib, H0) - Math.max(ia, L0); if (o > bo) { bo = o; best = [ia, ib]; } }
        if (!best) {
          let bd = 5;
          for (const [ia, ib] of iv) { if (ib - ia < 2.2) continue; const d = ia > H0 ? ia - H0 : L0 - ib; if (d < bd) { bd = d; best = [ia, ib]; } }
        }
        if (!best) continue;
        BE[i] = best;
        // (a les autopistes, vies ràpides i els seus enllaços no hi ha aparcament: les ratlles curtes són cebrats)
        if (BAYS && !(s.cls <= 1 || s.cls === 9 || s.cls === 10)) { const r = BAYS.edges(C[i][0], C[i][1], nx, nz, best[0], best[1]); if (r[0] !== best[0] || r[1] !== best[1]) PR[i] = r; }
      }
      // Places d'aparcament pintades (base municipal): la calçada per circular acaba on acaben les ratlles de les places.
      // Abans els carrils es repartien per tota l'amplada de l'asfalt, places incloses, i els cotxes hi passaven per sobre.
      // A OSM sovint la franja d'aparcament compta com a carril (lanes=2 on n'hi ha un i les places): si en un carrer d'un
      // sentit les places no deixen lloc per a tots els carrils en bona part del tram, un carril menys.
      {
        let nP = 0, narrow = 0;
        for (let i = 0; i < C.length; i++) if (PR[i]) { nP++; if ((PR[i][1] - PR[i][0]) / N[i][2] < wMin + 0.6) narrow++; }
        if (s.ow && s.L > 1 && nP >= C.length * 0.4 && narrow >= nP * 0.5) { s.L--; s.F = s.L; s.tl = ''; wMin = wOf(s.L); nLess++; }
      }
      for (let i = 0; i < C.length; i++) {
        const m = N[i][2];
        let best = BE[i];
        if (!best) continue;
        if (PR[i]) {
          // (si no hi cap ni així, es retallen les places tant com es pot: almenys l'amplada que calgui)
          const r = PR[i], need = Math.max(2.8, wMin * m + 0.6);
          if (r[1] - r[0] >= need) best = r;
          else {
            const cL = r[0] - best[0], cH = best[1] - r[1], def = Math.min(need, best[1] - best[0]) - (r[1] - r[0]);
            best = [r[0] - (def * cL) / (cL + cH), r[1] + (def * cH) / (cL + cH)];
          }
          nPark++;
        }
        AL[i] = best[0] / m; AH[i] = best[1] / m;
        const M = 0.3, A = (best[0] + M) / m, B = (best[1] - M) / m;
        let l = Math.max(s.lo, A), h = Math.min(s.hi, B);
        if (h - l < wMin) {
          // no hi cap: la franja mínima, tan a prop com es pugui d'on era, dins l'asfalt (si ni així no hi cap, centrada
          // a l'asfalt: abans s'arrambava a un costat i els cotxes trepitjaven la vorera)
          const w = Math.min(wMin, B - A), c = B - A <= w ? (A + B) / 2 : Math.max(A + w / 2, Math.min(B - w / 2, (s.lo + s.hi) / 2));
          l = c - w / 2; h = c + w / 2;
        }
        if (Math.abs(l - s.lo) > 0.05 || Math.abs(h - s.hi) > 0.05) nFit++;
        lo[i] = l; hi[i] = h;
      }
      // suavitzat al llarg del tram (mediana i mitjana): res de cops de volant
      const sm = (v) => {
        const md = v.map((_, i) => { const w = v.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b); return w[w.length >> 1]; });
        return md.map((_, i) => { const w = md.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length; });
      };
      const sl = sm(lo), sh = sm(hi);
      for (let i = 0; i < C.length; i++) { lo[i] = sl[i]; hi[i] = sh[i]; }
    }
    // separació mínima entre carrils: 2,05 m entre els dos sentits (es creuen sense tocar-se) i 2,5 m entre carrils
    // del mateix sentit (amb asfalt o sense)
    {
      const need = s.bike ? 0 : Math.max(s.ow === 0 && s.F && s.B ? 4.1 : 0, s.L > 1 ? s.L * 2.5 : 0);
      for (let i = 0; i < C.length; i++) if (hi[i] - lo[i] < need) { const c = (lo[i] + hi[i]) / 2; lo[i] = c - need / 2; hi[i] = c + need / 2; }
    }
    nPts += C.length;
    // posició de cada carril com a fracció de la franja (0 = lo, 1 = hi)
    const groups = [];
    if (s.ow === 1) for (let j = 0; j < s.L; j++) groups.push([1, j, s.L, (j + 0.5) / s.L]);
    else if (s.ow === -1) for (let j = 0; j < s.L; j++) groups.push([-1, j, s.L, (s.L - j - 0.5) / s.L]);
    else {
      for (let j = 0; j < s.F; j++) groups.push([1, j, s.F, (s.B + j + 0.5) / s.L]);
      for (let j = 0; j < s.B; j++) groups.push([-1, j, s.B, (s.B - j - 0.5) / s.L]);
    }
    // vores de l'asfalt sense forats (s'omplen amb el veí vàlid), mediana i, de prudència, la més estreta del costat
    {
      const fill = (v) => { let last = NaN; for (let i = 0; i < v.length; i++) if (v[i] === v[i]) last = v[i]; else v[i] = last; last = NaN; for (let i = v.length - 1; i >= 0; i--) if (v[i] === v[i]) last = v[i]; else v[i] = last; };
      fill(AL); fill(AH);
      if (AL[0] === AL[0]) {
        const med = (v) => v.map((_, i) => { const w = v.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b); return w[w.length >> 1]; });
        const ml = med(AL), mh = med(AH);
        for (let i = 0; i < C.length; i++) {
          AL[i] = Math.max(ml[i], ml[Math.max(0, i - 1)], ml[Math.min(C.length - 1, i + 1)]);
          AH[i] = Math.min(mh[i], mh[Math.max(0, i - 1)], mh[Math.min(C.length - 1, i + 1)]);
        }
      }
    }
    // mig ample del vehicle més ample que hi passa (furgoneta, 2 m) i un pèl de marge
    const HC = s.bike ? 0 : s.cls <= 4 || (s.cls >= 9 && s.cls <= 13) ? 1.3 : 1.02;
    for (const [dir, j, n, f] of groups) {
      // posició del carril dins la franja, i dins l'asfalt (la carrosseria sencera): si no hi cap, al mig de l'asfalt
      const O = C.map((_, i) => {
        let o = lo[i] + f * (hi[i] - lo[i]);
        if (AL[i] === AL[i]) { const a = AL[i] + HC, b = AH[i] - HC; o = a > b ? (AL[i] + AH[i]) / 2 : Math.max(a, Math.min(b, o)); }
        return o;
      });
      const O2 = O.map((o, i) => (O[Math.max(0, i - 1)] + o + O[Math.min(O.length - 1, i + 1)]) / 3);
      const L = C.map((p, i) => { const o = O2[i] * N[i][2]; return [p[0] + N[i][0] * o, p[1] + N[i][1] * o]; });
      if (dir < 0) L.reverse();
      lanes.push({ L, seg: s, dir, j, n, a: dir < 0 ? s.b : s.a, b: dir < 0 ? s.a : s.b, tl: (dir === 1 ? s.tl : s.tlb || (s.ow === -1 ? s.tl : '')) });
    }
  }
  if (ASP) console.log(`  trànsit: ${nFit} de ${nPts} punts de carril encaixats a l'asfalt real, ${nPark} arran de places d'aparcament (${nLess} trams amb un carril menys: l'altre era l'aparcament)`);
  // carrils que van sobretot per fora de l'asfalt dibuixat (un camí de servei sobre terra, una plaça): fora
  if (ASP) {
    let drop = 0;
    for (let k = lanes.length - 1; k >= 0; k--) {
      if (lanes[k].seg.bike || lanes[k].seg.layer > 0) continue; // (els carrils bici no són a l'asfalt de la calçada; els ponts, potser tampoc)
      // (cada metre; lluny de tota vora també compta: abans un carril pel mig d'una illa de cases «no tenia resposta» i
      // s'hi quedava, i els cotxes passaven per camins de terra i places)
      const L = lanes[k].L; let bad = 0, tot = 0;
      for (let i = 0; i + 1 < L.length; i++) {
        const a = L[i], b = L[i + 1], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
        for (let u = 0; u < m; u++) { const d = ASP.depthFar(a[0] + ((b[0] - a[0]) * u) / m, a[1] + ((b[1] - a[1]) * u) / m, 6); tot++; if (d < -0.4) bad++; }
      }
      if (tot >= 3 && (bad / tot > 0.25 || bad > 25)) { lanes.splice(k, 1); drop++; }
    }
    console.log(`  trànsit: ${drop} carrils fora (no passen per l'asfalt)`);
  }
  // carrils de vies diferents (al mateix nivell) que van a menys de 2 m l'un de l'altre durant més de 6 m: dues vies
  // d'OSM superposades (un anell de rotonda doble, un vial dibuixat dues vegades). Dos cotxes no hi caben: es deixa el
  // de la via més important.
  {
    const G = 8, cell = new Map();
    lanes.forEach((l, i) => { for (let k = 0; k < l.L.length; k++) { const q = l.L[k], key = Math.floor(q[1] / G) * 4096 + Math.floor(q[0] / G); let a = cell.get(key); if (!a) cell.set(key, (a = [])); if (a[a.length - 1] !== i) a.push(i); } });
    const dropSet = new Set();
    lanes.forEach((l, i) => {
      if (dropSet.has(i)) return;
      const cnt = new Map();
      // punts cada ~1,5 m
      for (let k = 0; k + 1 < l.L.length; k++) {
        const a = l.L[k], b = l.L[k + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.ceil(d / 1.5));
        for (let u = 0; u < m; u++) {
          const p = [a[0] + ((b[0] - a[0]) * u) / m, a[1] + ((b[1] - a[1]) * u) / m];
          const seen = new Set();
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (const j of cell.get((Math.floor(p[1] / G) + dz) * 4096 + Math.floor(p[0] / G) + dx) || []) {
            if (j === i || seen.has(j) || dropSet.has(j)) continue; seen.add(j);
            const o = lanes[j];
            if (o.seg.w === l.seg.w || o.seg.layer !== l.seg.layer || o.a === l.a || o.a === l.b || o.b === l.a || o.b === l.b) continue;
            let md = Infinity; for (let q = 0; q + 1 < o.L.length; q++) md = Math.min(md, ptSeg(p, o.L[q], o.L[q + 1]));
            // (un carril bici i un de cotxes: només si de debò es trepitgen, a menys d'1,5 m)
            if (md < (!!o.seg.bike !== !!l.seg.bike ? 1.5 : 2.0)) cnt.set(j, (cnt.get(j) || 0) + 1);
          }
        }
      }
      for (const [j, c] of cnt) if (c * 1.5 > 6) {
        const o = lanes[j], wl = l.seg.wt * (l.seg.rank + 2), wo = o.seg.wt * (o.seg.rank + 2);
        // un carril bici pintat sobre la calçada (contrasentit, vorera): fora el carril bici, la calçada es queda
        if (!!o.seg.bike !== !!l.seg.bike) dropSet.add(o.seg.bike ? j : i);
        else dropSet.add(wl >= wo ? j : i);
      }
    });
    for (const i of [...dropSet].sort((a, b) => b - a)) lanes.splice(i, 1);
    console.log(`  trànsit: ${dropSet.size} carrils superposats a un altre (vies duplicades) fora`);
  }
  // retall a cada cruïlla: fins a la vora de la calçada més ampla de les altres vies que hi arriben i, a les
  // incorporacions en angle tancat (bifurcacions, rampes), fins on el carril ja no toca cap carril de les altres vies
  // (a menys de 2,6 m s'hi tocarien dos cotxes): el tram on s'ajunten passa a ser part de la cruïlla
  const trimAt = (k, s) => { let r = 0; for (const o of nodeSegs.get(k) || []) if (o.w !== s.w) r = Math.max(r, o.hw + 0.6); return r; };
  const endsAt = new Map();
  for (const l of lanes) for (const k of [l.a, l.b]) { let e = endsAt.get(k); if (!e) endsAt.set(k, (e = [])); e.push(l); }
  // distància (des del node) fins on el carril deixa de tocar els carrils de les altres vies d'aquest node
  const clearFrom = (l, atEnd, k) => {
    const others = (endsAt.get(k) || []).filter((o) => o.seg.w !== l.seg.w && !!o.seg.bike === !!l.seg.bike); // (un carril bici al costat no escurça la calçada)
    if (!others.length) return 0;
    const L = atEnd ? l.L.slice().reverse() : l.L;
    let s = 0, last = 0;
    for (let i = 0; i < L.length; i++) {
      if (i) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]);
      if (s > 150) break;
      let m = Infinity;
      for (const o of others) for (let j = 0; j + 1 < o.L.length; j++) { const d = ptSeg(L[i], o.L[j], o.L[j + 1]); if (d < m) m = d; }
      if (m < 2.6) last = s + 1;
    }
    return last;
  };
  let nConv = 0;
  for (const l of lanes) {
    const len = lenOf(l.L);
    let t0 = trimAt(l.a, l.seg), t1 = trimAt(l.b, l.seg);
    const c0 = clearFrom(l, false, l.a), c1 = clearFrom(l, true, l.b);
    if (c0 > t0 + 0.5 || c1 > t1 + 0.5) nConv++;
    void 0;
    // el retall normal com a molt el 42 % del carril; el de les incorporacions, el que calgui (deixant-ne 2 m)
    const m0 = Math.max(Math.min(t0, len * 0.42), c0), m1 = Math.max(Math.min(t1, len * 0.42), c1);
    const sc = m0 + m1 > len - 2 ? (len - 2) / (m0 + m1) : 1;
    l._t = [Math.max(0, m0 * sc), Math.max(0, m1 * sc), len];
  }
  for (const l of lanes) {
    const [t0, t1, len] = l._t;
    if (t0 > 0.01 || t1 > 0.01) l.L = cut(l.L, t0, len - t1);
    l.L = simplify(l.L, 0.08);
    l.len = lenOf(l.L);
    l.d0 = dirAt(l.L, false); l.d1 = dirAt(l.L, true);
  }
  console.log(`  trànsit: ${nConv} carrils escurçats a les incorporacions en angle tancat`);
  // ---------- connexions a cada node ----------
  const inAt = new Map(), outAt = new Map();
  lanes.forEach((l, i) => {
    l.id = i;
    if (!inAt.has(l.b)) inAt.set(l.b, []); inAt.get(l.b).push(l);
    if (!outAt.has(l.a)) outAt.set(l.a, []); outAt.get(l.a).push(l);
  });
  let conns = []; // { from, to, L, node }
  let nNoTurn = 0, nTight = 0, nForced = 0;
  let direct = []; // [from, to] sense connector (continuació exacta)
  let nodeId = 0;
  const nodeOf = new Map();
  const buildConns = () => {
    conns = []; direct = []; nNoTurn = 0; nTight = 0; nForced = 0;
    const directCand = [];
    for (const [k, ins] of inAt) {
      const outs = outAt.get(k) || [];
      if (!outs.length) continue;
      // per tram d'arribada (via + sentit), els carrils d'esquerra a dreta
      const bySeg = new Map();
      for (const l of ins) { const q = l.seg.w + '/' + l.seg.a + '/' + l.dir; if (!bySeg.has(q)) bySeg.set(q, []); bySeg.get(q).push(l); }
      const outBySeg = new Map();
      for (const l of outs) { const q = l.seg.w + '/' + l.seg.a + '/' + l.dir; if (!outBySeg.has(q)) outBySeg.set(q, []); outBySeg.get(q).push(l); }
      const nWays = new Set((nodeSegs.get(k) || []).map((s) => s.w)).size;
      for (const inL of bySeg.values()) {
        inL.sort((p, q) => p.j - q.j);
        const n = inL.length, ref = inL[0];
        // destinacions: tots els trams de sortida menys el mateix tram en sentit contrari (gir en U)
        const cands = [];
        for (const outL of outBySeg.values()) {
          outL.sort((p, q) => p.j - q.j);
          const o = outL[0];
          const uturn = o.seg === ref.seg;
          const cr = ref.d1[0] * o.d0[1] - ref.d1[1] * o.d0[0], dt = ref.d1[0] * o.d0[0] + ref.d1[1] * o.d0[1];
          const ang = Math.atan2(cr, dt); // > 0: dreta (z cap al sud)
          const mv = uturn ? 'u' : Math.abs(ang) < 0.6 ? 's' : ang > 0 ? 'r' : 'l';
          cands.push({ outL, mv, uturn, ang });
        }
        // sense girs en U: un carrer sense sortida s'acaba (el cotxe hi «aparca» i desapareix)
        const use = cands.filter((c) => !c.uturn);
        // moviments de cada carril: turn:lanes si quadra, si no els de la seva posició
        const tl = ref.tl ? ref.tl.split('|') : [];
        const moves = inL.map((l, i) => {
          if (tl.length === n) { const m = movesOf(tl[i]); if (m.size) return m; }
          if (n === 1) return new Set(['l', 's', 'r', 'u']);
          const m = new Set(['s']);
          if (i === 0) m.add('l'), m.add('u');
          if (i === n - 1) m.add('r');
          return m;
        });
        // Cada carril d'arribada amb alguna sortida possible n'ha de tenir com a mínim una: abans, el carril del mig d'una
        // via de tres que arriba a una T (només «recte», i no hi ha recte), o un turn:lanes que no quadra amb les sortides,
        // o un gir descartat per la vorera, deixava el carril sense sortida i els cotxes s'hi esvaïen a mig carrer.
        // (els cotxes només compten les sortides de cotxe: un carril bici no és una continuació per a ells)
        const got = new Array(n).fill(0);
        const emit = (c, i, o, force) => {
          const m = c.outL.length;
          const A = inL[i], B = c.outL[Math.min(o, m - 1)];
          const p0 = A.L[A.L.length - 1], p3 = B.L[0], d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
          if (d < 0.35 && nWays === 1) { directCand.push([A, B, k, c.mv]); if (!B.seg.bike || A.seg.bike) got[i]++; return; }
          // obertura de la corba (les dues nanses, que poden ser diferents): la que manté la carrosseria sencera dins
          // l'asfalt, mirant el centre i els dos costats del vehicle (abans només el centre: als girs tancats el cotxe
          // passava amb mitja carrosseria per sobre de la vorera)
          const curve = (f, g = f) => bez(p0, [p0[0] + A.d1[0] * Math.max(0.5, d * f), p0[1] + A.d1[1] * Math.max(0.5, d * f)], [p3[0] - B.d0[0] * Math.max(0.5, d * g), p3[1] - B.d0[1] * Math.max(0.5, d * g)], p3, 12);
          let kf = 0.4, kf2 = 0.4;
          if (ASP && d > 2 && !A.seg.bike && !B.seg.bike && !A.seg.layer && !B.seg.layer) {
            const W = 0.95;
            const score = (f, g) => {
              const P = curve(f, g); let m = 9, mc = 9;
              for (let q = 1; q < P.length - 1; q++) {
                const tx = P[q + 1][0] - P[q - 1][0], tz = P[q + 1][1] - P[q - 1][1], tl = Math.hypot(tx, tz) || 1, nx = -tz / tl, nz = tx / tl;
                const c = ASP.depthFar(P[q][0], P[q][1], 4);
                mc = Math.min(mc, c);
                m = Math.min(m, c, ASP.depthFar(P[q][0] + nx * W, P[q][1] + nz * W, 4), ASP.depthFar(P[q][0] - nx * W, P[q][1] - nz * W, 4));
              }
              return [m, mc];
            };
            let [bs, bc] = score(0.4, 0.4);
            const F = [0.22, 0.3, 0.4, 0.5, 0.6, 0.75, 0.9];
            if (bs < 0.15) for (const f of F) for (const g of F) {
              if (f === 0.4 && g === 0.4) continue;
              const [sc, cc] = score(f, g);
              // (a igualtat, la més rodona: nanses semblants i a prop de 0,4)
              if (sc > bs + 0.04) { bs = sc; bc = cc; kf = f; kf2 = g; }
              if (bs >= 0.15) break;
            }
            // el gir passa amb el centre del cotxe per sobre d'una vorera o d'una illa (a la realitat no s'hi pot girar):
            // no hi ha connexió (llevat que sigui l'única sortida del carril: llavors la menys dolenta)
            if (bc < -0.6 && !force) { nNoTurn++; return; }
            if (bs < -0.25) nTight++;
          }
          const L = curve(kf, kf2);
          if (!nodeOf.has(k)) nodeOf.set(k, nodeId++);
          conns.push({ from: A, to: B, L, node: nodeOf.get(k), mv: c.mv, kf, kf2 });
          if (!B.seg.bike || A.seg.bike) got[i]++;
          if (force) nForced++;
        };
        const outIdx = (c, i) => {
          const m = c.outL.length;
          if (c.outL[0].seg.rb && !ref.seg.rb) return m - 1;
          return c.mv === 's' ? (n === 1 ? (m === 1 ? 0 : m - 1) : Math.round((i * (m - 1)) / Math.max(1, n - 1))) : c.mv === 'r' ? m - 1 : 0;
        };
        for (const c of use) {
          const m = c.outL.length;
          // carrils d'arribada que poden fer aquest moviment (si cap, el més proper al costat del gir)
          let idx = inL.map((_, i) => i).filter((i) => moves[i].has(c.mv) || (c.mv === 'u' && moves[i].has('l')));
          if (!idx.length) idx = [c.mv === 'r' ? n - 1 : c.mv === 'l' || c.mv === 'u' ? 0 : Math.floor((n - 1) / 2)];
          const pairs = [];
          if (c.mv === 's') idx.forEach((i) => pairs.push([i, n === 1 ? (m === 1 ? 0 : m - 1) : Math.round((i * (m - 1)) / Math.max(1, n - 1))]));
          else if (c.mv === 'r') idx.forEach((i, q) => pairs.push([i, Math.max(0, m - idx.length + q)]));
          else idx.forEach((i, q) => pairs.push([i, Math.min(m - 1, q)]));
          // a l'anell de la rotonda: s'hi entra pel carril exterior (dreta) i se'n surt des de qualsevol carril
          // (provat: deixar entrar i sortir també pel carril de dins fa més embussos, perquè cada entrada i sortida
          // creua el flux del carril de fora)
          if (c.outL[0].seg.rb && !ref.seg.rb) { pairs.length = 0; idx.forEach((i) => pairs.push([i, m - 1])); }
          for (const [i, o] of pairs) emit(c, i, o, false);
        }
        // carrils sense cap sortida: la sortida més natural per a la seva posició (els de l'esquerra, cap a l'esquerra o
        // recte; els de la dreta, cap a la dreta o recte), sense descartar-la per la vorera
        for (let i = 0; i < n; i++) {
          if (got[i]) continue;
          const opts = use.filter((c) => ref.seg.bike || !c.outL[0].seg.bike);
          if (!opts.length) continue;
          const side = n === 1 ? 0 : (i / (n - 1)) * 2 - 1; // −1 esquerra … +1 dreta
          let best = null, bv = Infinity;
          for (const c of opts) { const v = Math.abs(c.ang - side * 0.9) + (moves[i].has(c.mv) ? 0 : 0.3); if (v < bv) { bv = v; best = c; } }
          emit(best, i, outIdx(best, i), false);
          if (!got[i]) emit(best, i, outIdx(best, i), true);
        }
      }
    }
    // unió directa (sense connector) només si és l'única entrada del carril de sortida i l'única sortida del d'arribada;
    // si no (dos carrils que en fan un), un connector curt: així qui s'hi incorpora ha de reservar el pas
    const nIn = new Map(), nOut = new Map();
    for (const c of conns) { nIn.set(c.to, (nIn.get(c.to) || 0) + 1); nOut.set(c.from, (nOut.get(c.from) || 0) + 1); }
    for (const [A, B] of directCand) { nIn.set(B, (nIn.get(B) || 0) + 1); nOut.set(A, (nOut.get(A) || 0) + 1); }
    for (const [A, B, k, mv] of directCand) {
      if (nIn.get(B) === 1 && nOut.get(A) === 1) { direct.push([A, B]); continue; }
      const p0 = A.L[A.L.length - 1], p3 = B.L[0];
      if (!nodeOf.has(k)) nodeOf.set(k, nodeId++);
      conns.push({ from: A, to: B, L: bez(p0, p0, p3, p3, 12), node: nodeOf.get(k), mv, kf: 0.4, kf2: 0.4 });
    }
  };
  buildConns();
  // Línia d'aturada lliure: un cotxe aturat al final d'un carril (o esperant al començament del següent) no pot tocar
  // la corba d'un altre moviment de la cruïlla. Si hi queda a menys de 2,2 m, el carril s'escurça fins on ja no hi
  // toca i es tornen a fer els connectors.
  {
    const sd = (l) => l.seg.w + '/' + l.seg.a + '/' + l.dir;
    const G = 10, cell = new Map();
    for (const c of conns) for (const q of c.L) { const k = Math.floor(q[1] / G) * 4096 + Math.floor(q[0] / G); let a = cell.get(k); if (!a) cell.set(k, (a = [])); if (a[a.length - 1] !== c) a.push(c); }
    const near = (p) => { const out = new Set(); for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (const c of cell.get((Math.floor(p[1] / G) + dz) * 4096 + Math.floor(p[0] / G) + dx) || []) out.add(c); return out; };
    const dmin = (p, cs) => { let m = Infinity; for (const c of cs) for (let j = 0; j + 1 < c.L.length; j++) { const d = ptSeg(p, c.L[j], c.L[j + 1]); if (d < m) m = d; } return m; };
    let nClr = 0;
    for (const l of lanes) {
      const len = lenOf(l.L);
      let cut0 = 0, cut1 = 0;
      for (const atEnd of [true, false]) {
        const L0 = atEnd ? l.L.slice().reverse() : l.L;
        // densificat a 1 m (un carril recte només té dos punts)
        const L = [L0[0]];
        for (let i = 1; i < L0.length; i++) { const a = L0[i - 1], b = L0[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(d)); for (let j = 1; j <= k; j++) L.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]); }
        const cs = [...near(L[0])].filter((c) => c.from !== l && c.to !== l && c.from.seg.layer === l.seg.layer && (atEnd ? sd(c.from) !== sd(l) : sd(c.to) !== sd(l)));
        if (!cs.length) continue;
        // des del node cap endins: el primer punt a 2,2 m de totes aquestes corbes
        let s = 0, need = 0;
        for (let i = 0; i < L.length && s < len - 2; i++) {
          if (i) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]);
          if (dmin(L[i], cs) >= 2.2) { need = s; break; }
          need = s + 1;
        }
        if (need > 0.3) { if (atEnd) cut1 = need; else cut0 = need; }
      }
      if (cut0 + cut1 > 0) {
        const sc = cut0 + cut1 > len - 2 ? (len - 2) / (cut0 + cut1) : 1;
        // densificat a 1 m perquè el tall sigui fi
        l.L = cut(l.L, cut0 * sc, len - cut1 * sc);
        l.len = lenOf(l.L); l.d0 = dirAt(l.L, false); l.d1 = dirAt(l.L, true);
        nClr++;
      }
    }
    console.log(`  trànsit: ${nClr} carrils escurçats perquè la línia d'aturada no toqui cap altre moviment`);
    buildConns();
  }
  conns.forEach((c, i) => { c.id = -1 - i; }); // (identificador provisional, per no repetir parelles)
  // conflictes entre connectors propers (de la mateixa cruïlla o d'una de veïna, com les de doble calçada): es creuen,
  // comparteixen sortida o passen a menys de 2,7 m (dos cotxes, o un autobús, s'hi tocarien)
  {
    const G = 12, cell = new Map();
    for (const c of conns) {
      c.conf = [];
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (const q of c.L) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[1]); x1 = Math.max(x1, q[0]); z1 = Math.max(z1, q[1]); }
      c.bb = [x0 - 1.5, z0 - 1.5, x1 + 1.5, z1 + 1.5];
      for (let z = Math.floor(c.bb[1] / G); z <= Math.floor(c.bb[3] / G); z++) for (let x = Math.floor(c.bb[0] / G); x <= Math.floor(c.bb[2] / G); x++) { const k = z * 4096 + x; let a = cell.get(k); if (!a) cell.set(k, (a = [])); a.push(c); }
    }
    const seen = new Set();
    const sd = (l) => l.seg.w + '/' + l.seg.a + '/' + l.dir;
    for (const cs of cell.values()) for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j];
      const key = a.id < b.id ? a.id + ',' + b.id : b.id + ',' + a.id;
      if (seen.has(key)) continue; seen.add(key);
      if (a.from === b.from) continue; // mateix carril d'arribada: van un darrere l'altre
      if (a.to === b.from || b.to === a.from) continue; // un porta a l'altre: mateix camí
      if (a.bb[0] > b.bb[2] || b.bb[0] > a.bb[2] || a.bb[1] > b.bb[3] || b.bb[1] > a.bb[3]) continue;
      const cr = crosses(a.L, b.L);
      // carrils paral·lels del mateix tram cap al mateix tram (dos carrils que segueixen junts): només si es creuen
      const parallel = sd(a.from) === sd(b.from) && sd(a.to) === sd(b.to);
      // (en un gir la carrosseria escombra més que la línia: l'eix del darrere talla cap a dins)
      const both = a.mv === 's' && b.mv === 's';
      if (a.to === b.to || cr || minDist(a.L, b.L) < (parallel && both ? 2.4 : parallel ? 3.0 : 2.8)) { a.conf.push(b); b.conf.push(a); }
    }
  }
  // ---------- controls dels carrils d'arribada ----------
  // 0 cap, 1 cediu el pas, 2 stop, 3 semàfor
  for (const l of lanes) { l.ctl = 0; l.sig = -1; l.grp = 0; }
  const rankAt = new Map();
  for (const [k, ss] of nodeSegs) rankAt.set(k, ss.map((s) => [s.w, s.rank]));
  // nodes de cruïlla (dues vies o més) amb la seva posició
  const kxz = (k) => k.split(',').map(Number);
  const jNodes = [...nodeSegs.keys()].filter((k) => new Set(nodeSegs.get(k).map((s) => s.w)).size > 1);
  // cruïlles semaforitzades: un semàfor a menys de 16 m del node (al node mateix o a l'arribada)
  const sigNode = new Set();
  {
    const G = new Map(), gk = (x, z) => Math.floor(x / 16) + ',' + Math.floor(z / 16);
    for (const k of jNodes) { const [x, z] = kxz(k), q = gk(x, z); if (!G.has(q)) G.set(q, []); G.get(q).push([k, x, z]); }
    for (const [x, z] of sigPts) {
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [k, nx, nz] of G.get(cx + a + ',' + (cz + b)) || []) if (Math.hypot(nx - x, nz - z) < 16) sigNode.add(k);
    }
  }
  // stops i cediu el pas posats al node de la cruïlla: per a les vies de menys categoria que hi arriben
  const nodeKind = new Map();
  for (const [k, kind] of nodeCtrl) if (!nodeKind.has(k) || kind === 'stop') nodeKind.set(k, kind);
  const sigLanes = [];
  for (const l of lanes) {
    const s = l.seg;
    const outs = (outAt.get(l.b) || []).filter((o) => o.seg !== s);
    if (!outs.length) continue;
    const here = rankAt.get(l.b) || [];
    const others = here.filter(([w]) => w !== s.w);
    if (!others.length) continue; // continuació de la mateixa via
    // explícits a la mateixa via: el node de control més a prop del final del carril (en el sentit de la marxa)
    let best = null;
    for (const [cs, kind, dirTag] of s.ctrl) {
      const dEnd = l.dir === 1 ? s.len - cs : cs;
      if (dEnd > (kind === 'signals' ? 45 : 30)) continue;
      if (dirTag === 'forward' && l.dir !== 1) continue;
      if (dirTag === 'backward' && l.dir !== -1) continue;
      if (!best || dEnd < best[0]) best = [dEnd, kind];
    }
    if (!best && sigNode.has(l.b)) best = [0, 'signals'];
    if (!best && nodeKind.has(l.b)) {
      const minR = Math.min(...here.map(([, r]) => r)), maxR = Math.max(...here.map(([, r]) => r));
      if (minR === maxR || s.rank === minR) best = [0, nodeKind.get(l.b)];
    }
    if (best) {
      if (best[1] === 'signals') { l.ctl = 3; sigLanes.push(l); }
      else l.ctl = best[1] === 'stop' ? 2 : 1;
      continue;
    }
    // entrada de rotonda: cedeix el pas
    if (!s.rb && outs.some((o) => o.seg.rb)) { l.ctl = 1; continue; }
    // via de menys categoria que alguna de les altres: cedeix el pas
    const maxO = Math.max(...others.map(([, r]) => r));
    if (s.rank < maxO) l.ctl = 1;
  }
  // semàfors: cruïlles (finals de carril a menys de 35 m) i dues fases segons l'orientació de l'arribada
  const sigs = [];
  {
    const pts = sigLanes.map((l) => l.L[l.L.length - 1]);
    const par = sigLanes.map((_, i) => i);
    const find = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
    const G = new Map();
    pts.forEach((p, i) => { const q = Math.floor(p[0] / 35) + ',' + Math.floor(p[1] / 35); if (!G.has(q)) G.set(q, []); G.get(q).push(i); });
    pts.forEach((p, i) => {
      const cx = Math.floor(p[0] / 35), cz = Math.floor(p[1] / 35);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of G.get(cx + a + ',' + (cz + b)) || []) if (j !== i && Math.hypot(pts[j][0] - p[0], pts[j][1] - p[1]) < 35) par[find(i)] = find(j);
    });
    const cl = new Map();
    sigLanes.forEach((l, i) => { const r = find(i); if (!cl.has(r)) cl.set(r, []); cl.get(r).push(l); });
    for (const ls of cl.values()) {
      const id = sigs.length;
      const axis = (l) => Math.atan2(l.d1[1], l.d1[0]);
      const a0 = axis(ls[0]);
      let two = false;
      for (const l of ls) {
        let d = Math.abs(axis(l) - a0) % Math.PI; d = Math.min(d, Math.PI - d);
        l.grp = d > Math.PI / 4 ? 1 : 0; if (l.grp) two = true;
        l.sig = id;
      }
      sigs.push({ two });
    }
  }
  // ---------- túnels llargs: tram invisible d'una boca a l'altra ----------
  // A cada boca, els carrils que hi arriben sense cap sortida s'uneixen amb els que surten per una altra boca del mateix
  // túnel (sentit de la marxa cap a dins i cap a fora). El tram és recte i invisible (capa −16): el cotxe s'hi perd
  // retallat per la boca i en surt per l'altra.
  let nTunL = 0;
  {
    const outN = new Map(); for (const c of conns) outN.set(c.from, (outN.get(c.from) || 0) + 1); for (const [A] of direct) outN.set(A, (outN.get(A) || 0) + 1);
    const inN = new Map(); for (const c of conns) inN.set(c.to, (inN.get(c.to) || 0) + 1); for (const [, B] of direct) inN.set(B, (inN.get(B) || 0) + 1);
    const car = lanes.filter((l) => !l.seg.bike);
    const grp = (ls) => { const m = new Map(); for (const l of ls) { const q = l.seg.w + '/' + l.seg.a + '/' + l.dir; if (!m.has(q)) m.set(q, []); m.get(q).push(l); } for (const g of m.values()) g.sort((p, q) => p.j - q.j); return [...m.values()]; };
    const R = 14;
    for (const T of tunnels) {
      const ins = T.portals.map((p) => grp(car.filter((l) => { const e = l.L[l.L.length - 1]; return !outN.get(l) && Math.hypot(e[0] - p.x, e[1] - p.z) < R && l.d1[0] * p.d[0] + l.d1[1] * p.d[1] > 0.5; })));
      const outs = T.portals.map((p) => grp(car.filter((l) => { const e = l.L[0]; return !inN.get(l) && Math.hypot(e[0] - p.x, e[1] - p.z) < R && -(l.d0[0] * p.d[0] + l.d0[1] * p.d[1]) > 0.5; })));
      T.portals.forEach((p, a) => T.portals.forEach((q, b) => {
        if (a === b || Math.hypot(p.x - q.x, p.z - q.z) < 5) return;
        for (const gi of ins[a]) for (const go of outs[b]) {
          const n = gi.length, m = go.length;
          for (let i = 0; i < n; i++) {
            const A = gi[i], B = go[n === 1 ? (m - 1) >> 1 : Math.round((i * (m - 1)) / (n - 1))];
            const p0 = A.L[A.L.length - 1], p3 = B.L[0], d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
            if (d < 3) continue;
            const k = Math.max(1, Math.ceil(d / 50)), L = [];
            for (let u = 0; u <= k; u++) L.push([p0[0] + ((p3[0] - p0[0]) * u) / k, p0[1] + ((p3[1] - p0[1]) * u) / k]);
            const H = { L, seg: { ...A.seg, layer: -16, rb: 0, bike: 0 }, dir: A.dir, j: A.j, n: A.n, a: '', b: '', tl: '', ctl: 0, sig: -1, grp: 0, len: d, id: lanes.length };
            H.d0 = dirAt(L, false); H.d1 = H.d0;
            lanes.push(H);
            direct.push([A, H], [H, B]);
            outN.set(A, 1);
            nTunL++;
          }
        }
      }));
    }
  }
  console.log(`  trànsit: ${nTunL} carrils de túnel invisibles (de ${tunnels.length} túnels)`);
  // ---------- sortida binària ----------
  // Columnes, cadascuna alineada a 4 bytes:
  //  capçalera Int32 ×8: magic, versió, nLanes, nDelta, nConf, nSig, nSucc, 0
  //  per carril: Uint16 punts, Uint8 flags, classe, km/h, pes×20; Int16 semàfor; Uint8 grup; Int8 capa;
  //              Uint8 successors, conflictes
  //  Int32 ×2 primer punt (cm) de cada carril de tram; Int16 ×2 increments (cm) dels punts següents
  //  Uint32 successors; Int16 conflictes (relatius al connector: els d'una cruïlla són consecutius); Uint8 semàfor de 2 fases
  // Els connectors no porten punts: el visor refà la mateixa corba de Bézier entre els dos carrils.
  const all = [...lanes];
  for (const c of conns) { c.id = all.length; all.push(c); }
  const succ = new Map(all.map((l) => [l, []]));
  for (const c of conns) succ.get(c.from).push(c.id), succ.get(c).push(c.to.id);
  for (const [a, b] of direct) succ.get(a).push(b.id);
  const N = all.length;
  // trams de més de 300 m sense vèrtex: es parteixen perquè l'increment càpiga en 16 bits
  for (const l of lanes) {
    const o = [l.L[0]];
    for (let i = 1; i < l.L.length; i++) {
      const a = o[o.length - 1], b = l.L[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.ceil(d / 300);
      for (let j = 1; j < k; j++) o.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
      o.push(b);
    }
    l.L = o;
  }
  const ptCount = new Uint16Array(N), flags = new Uint8Array(N), cls = new Uint8Array(N), spd = new Uint8Array(N), wt = new Uint8Array(N);
  const sig = new Int16Array(N), grp = new Uint8Array(N), layer = new Int8Array(N), sCount = new Uint8Array(N), cCount = new Uint8Array(N), kq = new Uint8Array(N), kq2 = new Uint8Array(N);
  const first = new Int32Array(lanes.length * 2), D = [], S = [], C = [];
  const Q = 20; let fx = 0, fz = 0;
  all.forEach((l, i) => {
    const isC = !!l.from, base = isC ? l.to : l;
    if (!isC) {
      ptCount[i] = l.L.length;
      // unitats de 5 cm; el primer punt, relatiu al del carril anterior (són a prop: un tram rere l'altre)
      let px = Math.round(l.L[0][0] * Q), pz = Math.round(l.L[0][1] * Q);
      first[i * 2] = px - fx; first[i * 2 + 1] = pz - fz; fx = px; fz = pz;
      for (let k = 1; k < l.L.length; k++) { const x = Math.round(l.L[k][0] * Q), z = Math.round(l.L[k][1] * Q); D.push(x - px, z - pz); px = x; pz = z; }
    }
    const sc = succ.get(l);
    // flags: bit0 connector, bit1 rotonda, bits2-3 control, bit4 doble sentit, bit5 sense sortida,
    //        bit6 gir a l'esquerra (o en U): cedeix el pas als que venen de cara
    flags[i] = (isC ? 1 : 0) | (base.seg.rb ? 2 : 0) | ((isC ? 0 : l.ctl) << 2) | (base.seg.ow === 0 ? 16 : 0) | (sc.length ? 0 : 32) | (isC && (l.mv === 'l' || l.mv === 'u') ? 64 : 0) | ((isC ? l.from.seg.bike || l.to.seg.bike : l.seg.bike) ? 128 : 0);
    cls[i] = laneClass(base.seg); spd[i] = Math.min(255, Math.round(isC ? Math.min(base.seg.spd, l.mv === 's' ? 60 : 30) : base.seg.spd));
    wt[i] = Math.min(255, Math.round(base.seg.wt * 20));
    sig[i] = isC ? -1 : l.sig; grp[i] = isC ? 0 : l.grp; layer[i] = base.seg.layer;
    sCount[i] = Math.min(255, sc.length); S.push(...sc.slice(0, 255).map((x) => x - i)); // (relatius: es comprimeixen molt millor)
    if (isC) { kq[i] = Math.round(l.kf * 100); kq2[i] = Math.round(l.kf2 * 100); }
    if (isC) { const cf = l.conf.slice(0, 255); cCount[i] = cf.length; C.push(...cf.map((c) => c.id - i)); }
  });
  const head = new Int32Array([0x4c4e4153 /* SANL */, 6, N, D.length / 2, C.length, sigs.length, S.length, lanes.length]);
  const sigTwo = new Uint8Array(sigs.map((s) => (s.two ? 1 : 0)));
  // increments en plans de bytes (x baix, x alt, z baix, z alt): el gzip hi troba molta més repetició
  const nd = D.length / 2, planes = new Uint8Array(nd * 4);
  for (let k = 0; k < nd; k++) { const x = D[k * 2] & 0xffff, z = D[k * 2 + 1] & 0xffff; planes[k] = x & 255; planes[nd + k] = x >> 8; planes[2 * nd + k] = z & 255; planes[3 * nd + k] = z >> 8; }
  const parts = [head, ptCount, flags, cls, spd, wt, sig, grp, layer, sCount, cCount, kq, kq2, first, planes, new Int32Array(S), new Int32Array(C), sigTwo];
  const bufs = [];
  let size = 0;
  for (const a of parts) { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); bufs.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { bufs.push(Buffer.alloc(pad)); size += pad; } }
  const out = Buffer.concat(bufs);
  await fs.writeFile(OUT + 'lanes.bin', out);
  const gz = zlib.gzipSync(out, { level: 9 });
  // (el visor llegeix la versió comprimida: si no es refà aquí, en refer només el graf quedava la vella)
  await fs.writeFile(OUT + 'lanes.bin.gz', gz);
  const nCtl = [0, 0, 0, 0]; lanes.forEach((l) => { if ((outAt.get(l.b) || []).length) nCtl[l.ctl]++; });
  console.log(`  trànsit: ${nNoTurn} girs impossibles (per sobre de vorera) descartats, ${nTight} de justos (la carrosseria frega la vorera), ${nForced} de forçats (l'única sortida del carril)`);
  console.log(`  trànsit: ${lanes.length} carrils, ${conns.length} connectors, ${direct.length} unions directes, ${sigs.length} cruïlles amb semàfor`);
  console.log(`  trànsit: controls — cap ${nCtl[0]}, cediu ${nCtl[1]}, stop ${nCtl[2]}, semàfor ${nCtl[3]}`);
  console.log(`  trànsit: lanes.bin ${(out.length / 1e6).toFixed(2)} MB (${(gz.length / 1e3).toFixed(0)} KB gzip), ${D.length / 2 + lanes.length} punts`);
}

// ús directe: refà el graf a partir de data-raw/lanes_in.json
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { RAW, OUT } = await import('./config.mjs');
  if (!existsSync(RAW + 'lanes_in.json')) { console.error('Cal executar abans: LANES_ONLY=1 node scripts/build-map.mjs'); process.exit(1); }
  const { segs, nodeCtrl, sigPts, tunnels: tun0 } = JSON.parse(await fs.readFile(RAW + 'lanes_in.json', 'utf8'));
  // (un lanes_in.json d'abans dels túnels: es treuen d'OSM aquí mateix)
  let tunnels = tun0;
  if (!tunnels) {
    const { BBOX } = await import('./config.mjs');
    const proj4 = (await import('proj4')).default;
    proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
    const toUTM = proj4('EPSG:4326', 'EPSG:25831').forward;
    const P = (pt) => { const [e, n] = toUTM([pt.lon, pt.lat]); return [e - BBOX.minE, BBOX.maxN - n]; };
    const load = async (n) => (existsSync(RAW + n) ? JSON.parse(await fs.readFile(RAW + n, 'utf8')).elements : []);
    tunnels = tunnelsFromOSM([...(await load('osm_full.json')), ...(await load('osm.json'))], P);
  }
  const rings = existsSync(RAW + 'lanes_asph.bin') ? closeSeams(unpackRings(await fs.readFile(RAW + 'lanes_asph.bin'))) : null;
  await buildLanes(segs, OUT, nodeCtrl, sigPts, rings, tunnels);
}
