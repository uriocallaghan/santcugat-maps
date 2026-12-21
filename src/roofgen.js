// Cobertes de prop com a ordres: prismes (xemeneies, màquines, dipòsits, lluernes…), tanques i tanques vegetals,
// piscines i mobiliari de carrer (fanals, bancs, pilones…: tipus, posició i direcció).
//
// Les peces r_* porten aquestes formes com a ordres (forma de la planta, alçades, color) i el visor en fa els
// triangles amb aquest mateix codi (scripts/roofs.mjs, que les crea, també el fa servir per comptar-los). La resta
// (aiguavessos de teula, careners, finestres de teulada, antenes…) continua viatjant com a triangles a la mateixa peça.
// Coordenades: enters de 7,6 mm (QX); alçades: enters de 6 mm (QY). Vèrtex de sortida: el de b_* (12 bytes).
import { excludedPool } from './pools.js';
import earcut from 'earcut';
import { QX, W, R as Rd } from './flatgen.js';

export const QY = 65535 / 400;
const TAU = Math.PI * 2;
const qv = (x) => Math.max(0, Math.round(x * QX));
const qy = (y) => Math.min(65535, Math.max(0, Math.round(y * QY)));

// ---------- plantes ----------
// forma: { k: 0, pts: [[x, z] enters] } | { k: 1 cercle, c: [x, z] enters, r (mm), n, a (1/4096 de volta) }
//        | { k: 2 rectangle, c, a (1/65536 de volta), w, d (mm) }
export function ringOf(s) {
  if (s.k === 0) return s.pts.map((p) => [p[0] / QX, p[1] / QX]);
  const cx = s.c[0] / QX, cz = s.c[1] / QX;
  if (s.k === 1) {
    const r = s.r / 1000, a0 = (s.a / 4096) * TAU;
    return Array.from({ length: s.n }, (_, k) => [cx + Math.cos(a0 + (k / s.n) * TAU) * r, cz + Math.sin(a0 + (k / s.n) * TAU) * r]);
  }
  const a = (s.a / 65536) * TAU, ux = Math.cos(a), uz = Math.sin(a), w = s.w / 1000, d = s.d / 1000;
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([p, q]) => [cx + (p * ux - q * uz) / 2, cz + (p * uz + q * ux) / 2]);
}

// o = { p: [x, y, z enters], c: [4 bytes per vèrtex], i: [] }
function vtx(o, x, yq, z, col, a) { o.p.push(qv(x), yq, qv(z)); o.c.push(col[0], col[1], col[2], a); return o.p.length / 3 - 1; }

// prisma vertical: planta convexa, base per vèrtex (pot seguir el pendent) i tapa plana (sides = false: només la tapa)
// y0 (enter o llista d'enters), y1: alçades en enters de QY
export function prism(o, ring, y0, y1, col, aBot, top, topCol, sides) {
  const n = ring.length, b = o.p.length / 3;
  if (!sides) { for (const p of ring) vtx(o, p[0], y1, p[1], topCol, 255); for (let k = 1; k < n - 1; k++) o.i.push(b, b + k, b + k + 1); return; }
  ring.forEach((p, k) => { vtx(o, p[0], Array.isArray(y0) ? y0[k] : y0, p[1], col, aBot); vtx(o, p[0], y1, p[1], col, 255); });
  for (let k = 0; k < n; k++) { const a0 = b + k * 2, a1 = b + ((k + 1) % n) * 2; o.i.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1); }
  if (!top) return;
  const same = topCol[0] === col[0] && topCol[1] === col[1] && topCol[2] === col[2];
  if (!same) { const t = o.p.length / 3; for (const p of ring) vtx(o, p[0], y1, p[1], topCol, 255); for (let k = 1; k < n - 1; k++) o.i.push(t, t + k, t + k + 1); }
  else for (let k = 1; k < n - 1; k++) o.i.push(b + 1, b + 1 + k * 2, b + 1 + (k + 1) * 2);
}

// tanca (o tanca vegetal) al llarg d'una línia: line en enters de QX, H (enter o llista, QY), t gruix (m), kind, v,
// top = gruix de dalt respecte del de baix
export function fence(o, line, H, t, kind, v, top) {
  const n = line.length;
  if (n < 2) return;
  const L = line.map((p) => [p[0] / QX, p[1] / QX]);
  const col = [kind, v, 1], b0 = o.p.length / 3, aBot = kind === 6 ? 90 : 60;
  for (let i = 0; i < n; i++) {
    const a = L[Math.max(i - 1, 0)], b = L[i], c = L[Math.min(i + 1, n - 1)];
    let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
    d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
    if (i === 0) d1 = d2; if (i === n - 1) d2 = d1;
    let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const mi = 1 / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
    const h = Array.isArray(H) ? H[i] : H;
    for (const [w, y, al] of [[t / 2, 0, aBot], [(t * top) / 2, h, 255]]) {
      const Lq = [qv(b[0] + nx * w * mi), qv(b[1] + nz * w * mi)], Rq = [qv(b[0] - nx * w * mi), qv(b[1] - nz * w * mi)];
      // gruix quantitzat massa prim: s'obre un pas cap a fora en l'eix dominant de la normal
      const pw = ((Lq[0] - Rq[0]) * nx + (Lq[1] - Rq[1]) * nz) / QX;
      if (pw < Math.min(w * 2, 0.3) * 0.6) { const ax = Math.abs(nx) > Math.abs(nz) ? 0 : 1, sg = Math.sign(ax ? nz : nx) || 1; Lq[ax] += sg; Rq[ax] -= sg; }
      o.p.push(Lq[0], y, Lq[1], Rq[0], y, Rq[1]);
      o.c.push(...col, al, ...col, al);
    }
  }
  // vèrtexs per punt: 0 base esq., 1 base dreta, 2 dalt esq., 3 dalt dreta
  for (let i = 0; i + 1 < n; i++) {
    const A = b0 + i * 4, B = A + 4;
    o.i.push(A, B, A + 2, A + 2, B, B + 2, A + 1, A + 3, B + 1, B + 1, A + 3, B + 3, A + 2, B + 2, A + 3, A + 3, B + 2, B + 3);
  }
  const A = b0, Z = b0 + (n - 1) * 4;
  o.i.push(A, A + 2, A + 1, A + 1, A + 2, A + 3, Z, Z + 1, Z + 2, Z + 2, Z + 1, Z + 3);
}

// piscina: vora r i interior (coronament de 30 cm), enters de QX; g variació; deep: fondària (0–255) per punt interior
export const POOL_YW = 0.05, POOL_YC = 0.32;
export function pool(o, rq, iq, g, deep) {
  const r = rq.map((p) => [p[0] / QX, p[1] / QX]), inner = iq.map((p) => [p[0] / QX, p[1] / QX]);
  const YW = qy(POOL_YW), YC = qy(POOL_YC), cp = [8, g, 0];
  const wall = (ring, y0, y1, a0, a1) => {
    const b = o.p.length / 3, n = ring.length;
    for (const p of ring) { vtx(o, p[0], y0, p[1], cp, a0); vtx(o, p[0], y1, p[1], cp, a1); }
    for (let i = 0; i < n; i++) { const a = b + i * 2, b2 = b + ((i + 1) % n) * 2; o.i.push(a, b2, a + 1, a + 1, b2, b2 + 1); }
  };
  wall(r, 0, YC, 0, 255);          // cantell exterior, de terra a dalt
  wall(inner, YW, YC, 0, 255);     // paret interior, de l'aigua a dalt
  { const b = o.p.length / 3, fl = [];
    for (const p of [...r, ...inner]) { fl.push(p[0], p[1]); vtx(o, p[0], YC, p[1], cp, 255); }
    const t = earcut(fl, [r.length]);
    for (let k = 0; k < t.length; k += 3) o.i.push(b + t[k], b + t[k + 1], b + t[k + 2]); }
  const w = o.p.length / 3, fl = [];
  inner.forEach((p, k) => { fl.push(p[0], p[1]); vtx(o, p[0], YW, p[1], [7, g, deep[k]], 255); });
  const t = earcut(fl);
  for (let k = 0; k < t.length; k += 3) o.i.push(w + t[k], w + t[k + 1], w + t[k + 2]);
}


// ---------- mobiliari de carrer (tipus 9) com a peces: tipus, posició, direccions i mides ----------
// (mateixes formes que tenia scripts/roofs.mjs; el color surt d'una paleta fixa: PROP)
const PROP = { steel: 0, galva: 1, wood: 2, green: 3, yellow: 4, blue: 5, glass: 6, concrete: 7, lamp: 8, brown: 9 };
export const PROP_NAMES = Object.keys(PROP);
const pcol = (name, v = 128) => [9, v, PROP[name]];
const rectR = (cx, cz, ux, uz, w, d) => [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [cx + (a * ux - b * uz) / 2, cz + (a * uz + b * ux) / 2]);
const circR = (cx, cz, r, n) => Array.from({ length: n }, (_, k) => [cx + Math.cos((k / n) * TAU) * r, cz + Math.sin((k / n) * TAU) * r]);
const pr = (o, ring, y0, y1, col, aBot) => prism(o, ring, qy(y0), qy(y1), col, aBot, true, col, true);
const box = (o, cx, cz, ux, uz, len, wid, y0, y1, col, aBot = 150) => pr(o, rectR(cx, cz, ux, uz, len, wid), y0, y1, col, aBot);
// esquema dels arguments (després de la posició): a angle, m mida en mm, c color, b byte
export const PROPS = {
  // fanal de carretera: columna amb braç cap a la calçada (d) i lluminària
  lamp: ['ammb', (o, p, d, H, arm, v) => {
    box(o, p[0], p[1], d[0], d[1], 0.2, 0.2, 0, H, pcol('galva', v), 110);
    box(o, p[0] + d[0] * arm * 0.5, p[1] + d[1] * arm * 0.5, d[0], d[1], arm, 0.11, H - 0.12, H, pcol('galva', v), 255);
    box(o, p[0] + d[0] * (arm + 0.2), p[1] + d[1] * (arm + 0.2), d[0], d[1], 0.75, 0.32, H - 0.1, H + 0.08, pcol('lamp', v), 255);
  }],
  // fanal de vianants: columna amb el llum a dalt
  lantern: ['m', (o, p, H) => { pr(o, circR(p[0], p[1], 0.09, 6), 0, H, pcol('steel'), 110); pr(o, circR(p[0], p[1], 0.3, 8), H, H + 0.22, pcol('lamp'), 255); }],
  // pal de catenària: pilar i mènsula fins a sobre de la via
  mast: ['amm', (o, p, d, reach, H) => {
    box(o, p[0], p[1], d[0], d[1], 0.3, 0.3, 0, H, pcol('steel'), 100);
    box(o, p[0] + d[0] * reach * 0.5, p[1] + d[1] * reach * 0.5, d[0], d[1], reach, 0.12, H - 1.3, H - 1.15, pcol('steel'), 255);
    box(o, p[0] + d[0] * reach * 0.42, p[1] + d[1] * reach * 0.42, d[0], d[1], reach * 0.84, 0.07, H - 0.35, H - 0.28, pcol('steel'), 255);
  }],
  // banc: seient i respatller (u al llarg del banc; el respatller al costat contrari de f)
  bench: ['aam', (o, p, u, f, len) => {
    box(o, p[0], p[1], u[0], u[1], len, 0.48, 0.38, 0.46, pcol('wood'), 200);
    box(o, p[0] - f[0] * 0.26, p[1] - f[1] * 0.26, u[0], u[1], len, 0.07, 0.46, 0.86, pcol('wood', 100), 220);
  }],
  table: ['a', (o, p, u) => {
    const f = [-u[1], u[0]];
    box(o, p[0], p[1], u[0], u[1], 1.8, 0.75, 0.68, 0.76, pcol('wood'), 200);
    for (const s2 of [-1, 1]) box(o, p[0] + f[0] * 0.7 * s2, p[1] + f[1] * 0.7 * s2, u[0], u[1], 1.8, 0.3, 0.4, 0.46, pcol('wood', 100), 200);
  }],
  container: ['ac', (o, p, u, color) => {
    box(o, p[0], p[1], u[0], u[1], 1.75, 1.25, 0, 1.45, pcol(color, 110), 120);
    box(o, p[0], p[1], u[0], u[1], 1.45, 0.95, 1.45, 1.6, pcol(color, 150), 255);
  }],
  // marquesina: coberta, vidre del fons i dos muntants (f cap a la calçada)
  shelter: ['aa', (o, p, u, f) => {
    box(o, p[0], p[1], u[0], u[1], 4.2, 1.6, 2.45, 2.55, pcol('glass'), 255);
    box(o, p[0] - f[0] * 0.72, p[1] - f[1] * 0.72, u[0], u[1], 4.0, 0.06, 0, 2.45, pcol('glass', 90), 120);
    for (const s2 of [-1, 1]) box(o, p[0] + u[0] * 2 * s2 - f[0] * 0.72, p[1] + u[1] * 2 * s2 - f[1] * 0.72, u[0], u[1], 0.1, 0.1, 0, 2.5, pcol('steel'), 120);
  }],
  sign: ['', (o, p) => { pr(o, circR(p[0], p[1], 0.06, 5), 0, 2.8, pcol('steel'), 120); box(o, p[0], p[1], 1, 0, 0.5, 0.06, 2.3, 2.8, pcol('blue'), 255); }],
  // pal prim amb un cap opcional (senyals, semàfors, pals elèctrics de fusta)
  post: ['mcmc', (o, p, H, color, head, headColor) => {
    pr(o, circR(p[0], p[1], color === 'wood' ? 0.13 : 0.05, 5), 0, H, pcol(color), 120);
    if (head) pr(o, circR(p[0], p[1], head, 8), H - 0.6, H, pcol(headColor), 255);
  }],
  bollard: ['', (o, p) => pr(o, circR(p[0], p[1], 0.11, 6), 0, 0.9, pcol('steel'), 140)],
  bin: ['', (o, p) => pr(o, circR(p[0], p[1], 0.21, 8), 0, 0.95, pcol('galva', 90), 140)],
  fountain: ['', (o, p) => box(o, p[0], p[1], 1, 0, 0.32, 0.32, 0, 1.05, pcol('brown'), 140)],
  // topall de final de via
  buffer: ['a', (o, p, d) => { const n = [-d[1], d[0]]; box(o, p[0], p[1], n[0], n[1], 2.4, 0.5, 0, 1.1, pcol('concrete'), 140); }],
};
export const PROP_IDS = Object.keys(PROPS);
// arguments quantitzats (els que es desen) → arguments del dibuix
export const angU = (d) => ((Math.round((Math.atan2(d[1], d[0]) / TAU) * 65536) % 65536) + 65536) % 65536;
export function propArgs(sch, q) {
  return [...sch].map((k, j) => (k === 'a' ? [Math.cos((q[j] / 65536) * TAU), Math.sin((q[j] / 65536) * TAU)] : k === 'm' ? q[j] / 1000 : k === 'c' ? PROP_NAMES[q[j]] : q[j]));
}
export function quantArgs(sch, args) {
  return [...sch].map((k, j) => (k === 'a' ? angU(args[j]) : k === 'm' ? Math.round(args[j] * 1000) : k === 'c' ? PROP[args[j]] ?? 0 : args[j]));
}
export function drawProp(o, id, pq, q) { const [sch, fn] = PROPS[PROP_IDS[id]]; fn(o, [pq[0] / QX, pq[1] / QX], ...propArgs(sch, q)); }

// ---------- format ----------
// 'CRD2', mida de les ordres, mida de la malla; ordres; malla (meshoptimizer, com sempre)
//   H: nombre d'ordres; per ordre: tipus (0 prisma, 1 tanca, 2 piscina, 3 mobiliari) i bytes de color/opcions
//   N: mides i alçades (diferència amb l'alçada de dalt anterior)
//   C: coordenades (diferència amb el punt anterior, enters de 7,6 mm)
const P_TOP = 1, P_SIDES = 2, P_TOPCOL = 4, P_Y0ARR = 8;
export function encodeRd(cmds) {
  const H = new W(), N = new W(), C = new W();
  let px = 0, pz = 0, py = 0;
  const pt = (p) => { C.s(p[0] - px); C.s(p[1] - pz); px = p[0]; pz = p[1]; };
  const pts = (l) => { N.u(l.length); for (const p of l) pt(p); };
  H.u(cmds.length);
  for (const c of cmds) {
    H.u(c.t);
    if (c.t === 0) {
      const s = c.s, y0a = Array.isArray(c.y0);
      H.u((c.top ? P_TOP : 0) | (c.sides ? P_SIDES : 0) | (c.topCol && c.sides ? P_TOPCOL : 0) | (y0a ? P_Y0ARR : 0) | (s.k << 4));
      if (c.sides) { H.u(c.col[0]); H.u(c.col[1]); H.u(c.col[2]); H.u(c.aBot); }
      if (!c.sides || c.topCol) { H.u(c.topCol[0]); H.u(c.topCol[1]); H.u(c.topCol[2]); }
      N.s(c.y1 - py); py = c.y1;
      if (s.k === 0) pts(s.pts);
      else if (s.k === 1) { N.u(s.r); N.u(s.n); N.u(s.a); pt(s.c); }
      else { N.u(s.a); N.u(s.w); N.u(s.d); pt(s.c); }
      if (c.sides) { if (y0a) { if (c.y0.length !== (s.k === 0 ? s.pts.length : s.k === 1 ? s.n : 4)) throw new Error('y0'); for (const y of c.y0) N.s(c.y1 - y); } else N.s(c.y1 - c.y0); }
    } else if (c.t === 1) {
      const ha = Array.isArray(c.H);
      H.u(c.kind | (ha ? 128 : 0)); H.u(c.v); H.u(c.top);
      N.u(c.t1);
      if (ha) { if (c.H.length !== c.line.length) throw new Error('H'); N.u(c.line.length); for (const p of c.line) pt(p); for (const y of c.H) { N.s(y - py); py = y; } }
      else { N.s(c.H - py); py = c.H; pts(c.line); }
    } else if (c.t === 2) {
      H.u(c.g);
      pts(c.r); pts(c.inner);
      for (const d of c.deep) H.u(d);
    } else {
      H.u(c.id); pt(c.p);
      const sch = PROPS[PROP_IDS[c.id]][0];
      [...sch].forEach((k, j) => (k === 'c' || k === 'b' ? H.u(c.q[j]) : N.u(c.q[j])));
    }
  }
  const h = H.bytes(), n = N.bytes(), co = C.bytes();
  const out = new Uint8Array(12 + h.length + n.length + co.length);
  out.set(new Uint8Array(new Uint32Array([h.length, n.length, co.length]).buffer), 0);
  out.set(h, 12); out.set(n, 12 + h.length); out.set(co, 12 + h.length + n.length);
  return out;
}
export function decodeRd(u8, o, pools) {
  const [hl, nl, cl] = new Uint32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + 12));
  const H = new Rd(u8.subarray(12, 12 + hl)), N = new Rd(u8.subarray(12 + hl, 12 + hl + nl)), C = new Rd(u8.subarray(12 + hl + nl, 12 + hl + nl + cl));
  let px = 0, pz = 0, py = 0;
  const pt = () => { px += C.s(); pz += C.s(); return [px, pz]; };
  const pts = () => { const m = N.u(), l = []; for (let k = 0; k < m; k++) l.push(pt()); return l; };
  const n = H.u();
  for (let k = 0; k < n; k++) {
    const t = H.u();
    if (t === 0) {
      const f = H.u(), kk = f >> 4, sides = !!(f & P_SIDES);
      let col = null, aBot = 0, topCol;
      if (sides) { col = [H.u(), H.u(), H.u()]; aBot = H.u(); }
      topCol = !sides || f & P_TOPCOL ? [H.u(), H.u(), H.u()] : col;
      const y1 = (py += N.s());
      let s;
      if (kk === 0) s = { k: 0, pts: pts() };
      else if (kk === 1) { const r = N.u(), nn = N.u(), a = N.u(); s = { k: 1, r, n: nn, a, c: pt() }; }
      else { const a = N.u(), w = N.u(), d = N.u(); s = { k: 2, a, w, d, c: pt() }; }
      const ring = ringOf(s);
      let y0 = 0;
      if (sides) { if (f & P_Y0ARR) y0 = ring.map(() => y1 - N.s()); else y0 = y1 - N.s(); }
      prism(o, ring, y0, y1, col, aBot, !!(f & P_TOP), topCol, sides);
    } else if (t === 1) {
      const kf = H.u(), v = H.u(), top = H.u() / 100, t1 = N.u() / 1000;
      let line, Hh;
      if (kf & 128) { const m = N.u(); line = []; for (let q = 0; q < m; q++) line.push(pt()); Hh = line.map(() => (py += N.s())); }
      else { Hh = (py += N.s()); line = pts(); }
      fence(o, line, Hh, t1, kf & 127, v, top);
    } else if (t === 2) {
      const g = H.u(), r = pts(), inner = pts(), deep = inner.map(() => H.u());
      if (!excludedPool(pools?.id, r, QX)) pool(o, r, inner, g, deep);
    } else {
      const id = H.u(), p = pt(), sch = PROPS[PROP_IDS[id]][0];
      drawProp(o, id, p, [...sch].map((k) => (k === 'c' || k === 'b' ? H.u() : N.u())));
    }
  }
}
export const isRdTile = (buf) => buf.byteLength >= 12 && new Uint32Array(buf, 0, 1)[0] === 0x32445243; // 'CRD2'
export function packRdTile(cmdBytes, meshBytes) {
  const out = new Uint8Array(12 + cmdBytes.length + meshBytes.length);
  out.set(new Uint8Array(new Uint32Array([0x32445243, cmdBytes.length, meshBytes.length]).buffer), 0);
  out.set(cmdBytes, 12); out.set(meshBytes, 12 + cmdBytes.length);
  return out;
}
// malla ja descodificada (amb les direccions de pendent) + ordres → una sola malla (12 bytes per vèrtex)
export function rdTile(buf, mesh, pools) {
  const [, cl] = new Uint32Array(buf, 0, 3);
  const o = { p: [], c: [], i: [] };
  decodeRd(new Uint8Array(buf, 12, cl), o, pools);
  const n1 = mesh ? mesh.v.length / 12 : 0, n2 = o.p.length / 3;
  const v = new Uint8Array((n1 + n2) * 12), dv = new DataView(v.buffer);
  if (n1) v.set(mesh.v, 0);
  for (let i = 0; i < n2; i++) {
    const j = (n1 + i) * 12, x = o.p[i * 3], y = o.p[i * 3 + 1], z = o.p[i * 3 + 2];
    dv.setUint16(j, x & 0xffff, true); dv.setUint16(j + 2, y, true); dv.setUint16(j + 4, z & 0xffff, true);
    for (let q = 0; q < 4; q++) v[j + 6 + q] = o.c[i * 4 + q];
    v[j + 10] = x >> 16; v[j + 11] = z >> 16;
  }
  const idx = new Uint32Array((mesh ? mesh.idx.length : 0) + o.i.length);
  if (mesh) idx.set(mesh.idx);
  for (let k = 0; k < o.i.length; k++) idx[(mesh ? mesh.idx.length : 0) + k] = o.i[k] + n1;
  return { v, idx, n2 };
}
