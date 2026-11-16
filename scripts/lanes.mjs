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

const CLS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
// pes de ruta (quants cotxes hi van) i velocitat per defecte (km/h)
const WT = { motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, unclassified: 1.4, residential: 1.1, living_street: 0.35, service: 0.12,
  motorway_link: 2.5, trunk_link: 2.5, primary_link: 2.5, secondary_link: 2, tertiary_link: 1.8 };
const SPD = { motorway: 120, trunk: 100, primary: 50, secondary: 50, tertiary: 40, unclassified: 40, residential: 30, living_street: 20, service: 15,
  motorway_link: 60, trunk_link: 60, primary_link: 40, secondary_link: 40, tertiary_link: 30 };

const r2 = (v) => Math.round(v * 100) / 100;

// ---------- 1) des de build-map: trams entre cruïlles ----------
export async function exportLaneInput(c) {
  const { roads, isCar, geo, subLine, bandOf, carWidth, carVert, rankOf, key, elements, P, RAW, OUT, SIZE } = c;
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
  for (const w of roads) {
    if (!isCar(w)) continue;
    const t = w.tags;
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
        const ws = carVert.get(key(g.S[i]));
        if (ws && ws.length > 1) cuts.push(i);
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
  console.log(`  trànsit: ${segs.length} trams de via (${nOut} vies privades o prohibides fora)`);
  await fs.writeFile(RAW + 'lanes_in.json', JSON.stringify({ SIZE, segs, nodeCtrl, sigPts }));
  await buildLanes(segs, OUT, nodeCtrl, sigPts);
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

export async function buildLanes(segs, OUT, nodeCtrl = [], sigPts = []) {
  // carrils de tram: [{ pts, seg, dir, j, n, a(node inici), b(node final) }]
  const nodeSegs = new Map(); // node → [{ seg, hw, w }]
  const addN = (k, s) => { let a = nodeSegs.get(k); if (!a) nodeSegs.set(k, (a = [])); a.push(s); };
  for (const s of segs) { addN(s.a, s); addN(s.b, s); }
  const lanes = [];
  for (const s of segs) {
    const lw = (s.hi - s.lo) / s.L;
    const groups = [];
    if (s.ow === 1) groups.push([1, s.L, s.lo, false]);
    else if (s.ow === -1) groups.push([-1, s.L, s.hi, true]);
    else { if (s.F) groups.push([1, s.F, s.lo + s.B * lw, false]); if (s.B) groups.push([-1, s.B, s.lo + s.B * lw, true]); }
    for (const [dir, n, edge, rev] of groups) {
      for (let j = 0; j < n; j++) {
        // j: de l'esquerra a la dreta del conductor
        const o = rev ? edge - (j + 0.5) * lw : edge + (j + 0.5) * lw;
        let L = offsetLine(s.pts, o);
        if (rev) L.reverse();
        lanes.push({ L, seg: s, dir, j, n, a: rev ? s.b : s.a, b: rev ? s.a : s.b, tl: (dir === 1 ? s.tl : s.tlb || (s.ow === -1 ? s.tl : '')) });
      }
    }
  }
  // retall a cada cruïlla: fins a la vora de la calçada més ampla de les altres vies que hi arriben
  const trimAt = (k, s) => { let r = 0; for (const o of nodeSegs.get(k) || []) if (o.w !== s.w) r = Math.max(r, o.hw + 0.6); return r; };
  for (const l of lanes) {
    const len = lenOf(l.L);
    let t0 = trimAt(l.a, l.seg), t1 = trimAt(l.b, l.seg);
    const maxT = len * 0.42;
    t0 = Math.min(t0, maxT); t1 = Math.min(t1, maxT);
    if (t0 > 0.01 || t1 > 0.01) l.L = cut(l.L, t0, len - t1);
    l.L = simplify(l.L, 0.08);
    l.len = lenOf(l.L);
    l.d0 = dirAt(l.L, false); l.d1 = dirAt(l.L, true);
  }
  // ---------- connexions a cada node ----------
  const inAt = new Map(), outAt = new Map();
  lanes.forEach((l, i) => {
    l.id = i;
    if (!inAt.has(l.b)) inAt.set(l.b, []); inAt.get(l.b).push(l);
    if (!outAt.has(l.a)) outAt.set(l.a, []); outAt.get(l.a).push(l);
  });
  const conns = []; // { from, to, L, node }
  const direct = []; // [from, to] sense connector (continuació exacta)
  let nodeId = 0;
  const nodeOf = new Map();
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
      const real = cands.filter((c) => !c.uturn);
      const use = real.length ? real : cands; // gir en U només als carrers sense sortida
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
        if (c.outL[0].seg.rb && !ref.seg.rb) { pairs.length = 0; idx.forEach((i) => pairs.push([i, m - 1])); }
        for (const [i, o] of pairs) {
          const A = inL[i], B = c.outL[Math.min(o, m - 1)];
          const p0 = A.L[A.L.length - 1], p3 = B.L[0], d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
          if (d < 0.35 && nWays === 1) { direct.push([A, B]); continue; }
          const k3 = Math.max(0.5, d * 0.4);
          const L = bez(p0, [p0[0] + A.d1[0] * k3, p0[1] + A.d1[1] * k3], [p3[0] - B.d0[0] * k3, p3[1] - B.d0[1] * k3], p3, d < 4 ? 3 : 8);
          if (!nodeOf.has(k)) nodeOf.set(k, nodeId++);
          conns.push({ from: A, to: B, L, node: nodeOf.get(k), mv: c.mv, ctrl: [p0, [p0[0] + A.d1[0] * k3, p0[1] + A.d1[1] * k3], [p3[0] - B.d0[0] * k3, p3[1] - B.d0[1] * k3], p3] });
        }
      }
    }
  }
  // conflictes entre connectors de la mateixa cruïlla
  const byNode = new Map();
  for (const c of conns) { if (!byNode.has(c.node)) byNode.set(c.node, []); byNode.get(c.node).push(c); }
  for (const cs of byNode.values()) {
    for (const c of cs) c.conf = [];
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j];
      if (a.from === b.from) continue; // mateix carril d'arribada: van un darrere l'altre
      const sameIn = a.from.seg === b.from.seg && a.from.dir === b.from.dir;
      if (a.to === b.to || (!sameIn && crosses(a.L, b.L)) || (sameIn && crosses(a.L, b.L))) { a.conf.push(b); b.conf.push(a); }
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
  const sig = new Int16Array(N), grp = new Uint8Array(N), layer = new Int8Array(N), sCount = new Uint8Array(N), cCount = new Uint8Array(N);
  const first = new Int32Array(lanes.length * 2), D = [], S = [], C = [];
  all.forEach((l, i) => {
    const isC = !!l.from, base = isC ? l.to : l;
    if (!isC) {
      ptCount[i] = l.L.length;
      let px = Math.round(l.L[0][0] * 100), pz = Math.round(l.L[0][1] * 100);
      first[i * 2] = px; first[i * 2 + 1] = pz;
      for (let k = 1; k < l.L.length; k++) { const x = Math.round(l.L[k][0] * 100), z = Math.round(l.L[k][1] * 100); D.push(x - px, z - pz); px = x; pz = z; }
    }
    const sc = succ.get(l);
    // flags: bit0 connector, bit1 rotonda, bits2-3 control, bit4 doble sentit, bit5 sense sortida,
    //        bit6 gir a l'esquerra (o en U): cedeix el pas als que venen de cara
    flags[i] = (isC ? 1 : 0) | (base.seg.rb ? 2 : 0) | ((isC ? 0 : l.ctl) << 2) | (base.seg.ow === 0 ? 16 : 0) | (sc.length ? 0 : 32) | (isC && (l.mv === 'l' || l.mv === 'u') ? 64 : 0);
    cls[i] = base.seg.cls; spd[i] = Math.min(255, Math.round(isC ? Math.min(base.seg.spd, l.mv === 's' ? 60 : 30) : base.seg.spd));
    wt[i] = Math.min(255, Math.round(base.seg.wt * 20));
    sig[i] = isC ? -1 : l.sig; grp[i] = isC ? 0 : l.grp; layer[i] = base.seg.layer;
    sCount[i] = Math.min(255, sc.length); S.push(...sc.slice(0, 255));
    if (isC) { const cf = l.conf.filter((c) => Math.abs(c.id - l.id) < 32767).slice(0, 255); cCount[i] = cf.length; C.push(...cf.map((c) => c.id - l.id)); }
  });
  const head = new Int32Array([0x4c4e4153 /* SANL */, 2, N, D.length / 2, C.length, sigs.length, S.length, lanes.length]);
  const sigTwo = new Uint8Array(sigs.map((s) => (s.two ? 1 : 0)));
  const parts = [head, ptCount, flags, cls, spd, wt, sig, grp, layer, sCount, cCount, first, new Int16Array(D), new Uint32Array(S), new Int16Array(C), sigTwo];
  const bufs = [];
  let size = 0;
  for (const a of parts) { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); bufs.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { bufs.push(Buffer.alloc(pad)); size += pad; } }
  const out = Buffer.concat(bufs);
  await fs.writeFile(OUT + 'lanes.bin', out);
  const gz = zlib.gzipSync(out, { level: 9 });
  const nCtl = [0, 0, 0, 0]; lanes.forEach((l) => { if ((outAt.get(l.b) || []).length) nCtl[l.ctl]++; });
  console.log(`  trànsit: ${lanes.length} carrils, ${conns.length} connectors, ${direct.length} unions directes, ${sigs.length} cruïlles amb semàfor`);
  console.log(`  trànsit: controls — cap ${nCtl[0]}, cediu ${nCtl[1]}, stop ${nCtl[2]}, semàfor ${nCtl[3]}`);
  console.log(`  trànsit: lanes.bin ${(out.length / 1e6).toFixed(2)} MB (${(gz.length / 1e3).toFixed(0)} KB gzip), ${D.length / 2 + lanes.length} punts`);
}

// ús directe: refà el graf a partir de data-raw/lanes_in.json
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { RAW, OUT } = await import('./config.mjs');
  if (!existsSync(RAW + 'lanes_in.json')) { console.error('Cal executar abans: LANES_ONLY=1 node scripts/build-map.mjs'); process.exit(1); }
  const { segs, nodeCtrl, sigPts } = JSON.parse(await fs.readFile(RAW + 'lanes_in.json', 'utf8'));
  await buildLanes(segs, OUT, nodeCtrl, sigPts);
}
