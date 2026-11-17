import { QX, qvx } from './config.mjs';
import { offsetRing } from './streets.mjs';
import { roofDirections } from './roofdir.mjs';
// Detall de cobertes per a la capa de prop (public/data/r_<i>_<j>.bin): només es dibuixa amb la càmera baixa.
//   - teulades de teula: aiguavessos per a qualsevol planta (no només els quadrilàters), amb frontons a les parets
//     mitgeres, ràfec de 35 cm amb cantell, carener i aiguafons rematats, xemeneies i alguna finestra de teulada;
//   - als quadrilàters a quatre aigües (que ja són a b_*): carener, aiguafons, xemeneies i finestres;
//   - terrats: aparells d'aire condicionat arran de l'ampit, dipòsits d'aigua, xemeneies de ventilació, lluernes i
//     alguna antena parabòlica; a les naus, carener, franges de lluernes cada ~6 m i màquines de clima.
// Tot és determinista a partir de l'identificador de l'edifici. Mateix format de vèrtex que b_*:
// posició uint16×3 + color uint8×4 (r tipus de coberta, g variació, b ús, a oclusió 0 base → 1 dalt).
import earcut from 'earcut';
import { createRequire } from 'node:module';

// Esquelet recte de CGAL (paquet straight-skeleton, compilat a Wasm per al navegador): a Node cal fer veure que
// som en un worker mentre es carrega i s'inicialitza.
const SkeletonBuilder = await (async () => {
  const g = globalThis, had = { self: 'self' in g, importScripts: 'importScripts' in g };
  g.self ??= g; g.importScripts ??= () => {};
  try {
    const { SkeletonBuilder: SB } = createRequire(import.meta.url)('straight-skeleton');
    await SB.init();
    return SB;
  } finally {
    if (!had.importScripts) delete g.importScripts;
    if (!had.self) delete g.self;
  }
})();

// ---------- geometria 2D ----------
export function signedArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}
export function insideRing(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
// Desplaça un anell cap a dins (d > 0) o cap a fora (d < 0), amb unions en mitra; d pot ser un valor per costat
// (el costat i va del vèrtex i al i+1). Retorna null si algun costat s'inverteix.
export function insetRing(ring, d) {
  const n = ring.length, sg = Math.sign(signedArea(ring));
  if (!sg || n < 3) return null;
  const dd = (i) => (Array.isArray(d) ? d[(i + n) % n] : d);
  const ed = [];
  for (let i = 0; i < n; i++) {
    const A = ring[i], B = ring[(i + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (L < 1e-4) return null;
    const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L;
    ed.push({ ux, uz, nx: -uz * sg, nz: ux * sg, c: A[0] * -uz * sg + A[1] * ux * sg });
  }
  let mx = 0;
  for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(dd(i)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const e0 = ed[(i - 1 + n) % n], e1 = ed[i], d0 = dd(i - 1), d1 = dd(i);
    const det = e0.nx * e1.nz - e0.nz * e1.nx;
    let p;
    if (Math.abs(det) < 1e-6) {
      if (e0.nx * e1.nx + e0.nz * e1.nz < 0 || Math.abs(d0 - d1) > 1e-6) return null;
      p = [ring[i][0] + e1.nx * d1, ring[i][1] + e1.nz * d1];
    } else {
      const r0 = e0.c + d0, r1 = e1.c + d1;
      p = [(r0 * e1.nz - e0.nz * r1) / det, (e0.nx * r1 - r0 * e1.nx) / det];
    }
    // mitra massa llarga (punxa): no val la pena
    if (Math.hypot(p[0] - ring[i][0], p[1] - ring[i][1]) > 4 * mx + 1e-6) return null;
    out.push(p);
  }
  for (let i = 0; i < n; i++) {
    const A = out[i], B = out[(i + 1) % n];
    if ((B[0] - A[0]) * ed[i].ux + (B[1] - A[1]) * ed[i].uz <= 0.02) return null;
  }
  if (Math.sign(signedArea(out)) !== sg) return null;
  return out;
}
// semiplans [a, b, c]: a·x + b·z + c ≥ 0
function clipHP(poly, h) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const fp = h[0] * p[0] + h[1] * p[1] + h[2], fq = h[0] * q[0] + h[1] * q[1] + h[2];
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-5 ? out : null;
}
// resta d'una regió convexa (intersecció de semiplans) a una llista de polígons convexos
function subtract(polys, hps) {
  const out = [];
  for (let poly of polys) {
    for (const h of hps) {
      const o = clipHP(poly, [-h[0], -h[1], -h[2]]);
      if (o) out.push(o);
      poly = clipHP(poly, h);
      if (!poly) break;
    }
  }
  return out;
}
const norm3 = (h) => { const l = Math.hypot(h[0], h[1]) || 1; return [h[0] / l, h[1] / l, h[2] / l]; };
function convexHit(A, B) {
  for (const P of [A, B]) for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length], ax = -(q[1] - p[1]), az = q[0] - p[0];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of A) { const t = v[0] * ax + v[1] * az; a0 = Math.min(a0, t); a1 = Math.max(a1, t); }
    for (const v of B) { const t = v[0] * ax + v[1] * az; b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}
// rectangle centrat a (cx, cz): w al llarg de (ux, uz), d en perpendicular
const rect = (cx, cz, ux, uz, w, d) => [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [cx + (a * ux - b * uz) / 2, cz + (a * uz + b * ux) / 2]);
function segDist2(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  const x = a[0] + dx * t - p[0], z = a[1] + dz * t - p[1];
  return x * x + z * z;
}
// rectangle orientat mínim: { ux, uz (eix llarg), cx, cz, L, W }
function obbOf(ring) {
  let best = null;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-3) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const p of ring) { const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const ar = (u1 - u0) * (v1 - v0);
    if (!best || ar < best.ar) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { ar, ux, uz, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, L: u1 - u0, W: v1 - v0 };
    }
  }
  if (best && best.W > best.L) best = { ...best, ux: -best.uz, uz: best.ux, L: best.W, W: best.L };
  return best;
}
// nombres pseudoaleatoris deterministes per edifici
function seedOf(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(key) {
  let a = seedOf(key);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Fon polígons convexos veïns (coordenades enteres, ja quantitzades) en polígons amb forats: s'afegeixen als costats
// els vèrtexs d'altres peces que hi cauen a sobre (unions en T), s'anul·len els costats compartits i s'encadena la
// vora que queda. Si alguna cosa no quadra, es tornen les peces tal qual.
function mergeConvex(polys, tolT = 4, tolC = 40, keepOrient = false) {
  const P = [];
  for (let q of polys) {
    q = q.filter((p, k) => { const r = q[(k + 1) % q.length]; return p[0] !== r[0] || p[1] !== r[1]; });
    if (q.length < 3 || Math.abs(signedArea(q)) < 0.5) continue;
    if (!keepOrient && signedArea(q) < 0) q = q.slice().reverse();
    P.push(q);
  }
  const raw = P.map((q) => ({ outer: q, holes: [] }));
  if (P.length < 2) return raw;
  raw.failed = true; // (la fusió no ha quadrat: peces soltes)
  const id = (p) => p[0] + ':' + p[1];
  const verts = new Map();
  for (const q of P) for (const p of q) verts.set(id(p), p);
  const V = [...verts.values()];
  const cnt = new Map();
  const K = (a, b) => id(a) + ',' + id(b);
  for (const q of P) for (let k = 0; k < q.length; k++) {
    const a = q[k], b = q[(k + 1) % q.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    const mid = [];
    for (const v of V) {
      if ((v[0] === a[0] && v[1] === a[1]) || (v[0] === b[0] && v[1] === b[1])) continue;
      const t = ((v[0] - a[0]) * dx + (v[1] - a[1]) * dz) / l2;
      if (t <= 0 || t >= 1) continue;
      const cr = (v[0] - a[0]) * dz - (v[1] - a[1]) * dx;
      if ((cr * cr) / l2 <= tolT) mid.push([t, v]);
    }
    const chain = [a, ...mid.sort((x, y) => x[0] - y[0]).map((x) => x[1]), b];
    for (let i = 0; i < chain.length - 1; i++) {
      const fk = K(chain[i], chain[i + 1]), bk = K(chain[i + 1], chain[i]);
      if (cnt.get(bk)) cnt.set(bk, cnt.get(bk) - 1);
      else cnt.set(fk, (cnt.get(fk) || 0) + 1);
    }
  }
  const out = new Map();
  let nE = 0;
  for (const [k, c] of cnt) {
    if (c < 0 || c > 1) return raw;
    if (!c) continue;
    const [a, b] = k.split(',');
    if (!out.has(a)) out.set(a, []);
    out.get(a).push(b);
    nE++;
  }
  const pt = (k) => verts.get(k);
  const loops = [];
  while (out.size) {
    const start = out.keys().next().value;
    const loop = [];
    let cur = start;
    for (let g = 0; g <= nE; g++) {
      const nx = out.get(cur);
      if (!nx) return raw;
      const nxt = nx.pop();
      if (!nx.length) out.delete(cur);
      loop.push(pt(cur));
      cur = nxt;
      if (cur === start) break;
    }
    if (cur !== start) return raw;
    // treu vèrtexs alineats
    const L = loop.filter((p, k) => {
      const a = loop[(k - 1 + loop.length) % loop.length], b = loop[(k + 1) % loop.length];
      const cr = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return Math.abs(cr) / l > tolC;
    });
    if (L.length >= 3) loops.push(L);
  }
  const outs = loops.filter((l) => signedArea(l) > 0).map((l) => ({ outer: l, holes: [] }));
  for (const l of loops.filter((l) => signedArea(l) <= 0)) {
    const o = outs.find((x) => insideRing([(l[0][0] + l[1][0]) / 2 + 0.01, (l[0][1] + l[1][1]) / 2 + 0.01], x.outer));
    if (o) o.holes.push(l); else return raw;
  }
  let a0 = 0, a1 = 0;
  for (const q of P) a0 += signedArea(q);
  for (const o of outs) { a1 += signedArea(o.outer); for (const hh of o.holes) a1 += signedArea(hh); }
  if (Math.abs(a0 - a1) > a0 * 0.01 + 2) return raw;
  return outs;
}

// Unió de plantes que es toquen (volums d'una mateixa casa): en centímetres, amb les unions en T del cadastre.
// Retorna l'anell exterior (en metres) si en surt un de sol i sense forats; si no, null.
export function unionRings(rings) {
  const outs = mergeConvex(rings.map((r) => r.map((p) => [Math.round(p[0] * 100), Math.round(p[1] * 100)])), 4, 0.5);
  if (outs.failed || outs.length !== 1 || outs[0].holes.length) return null;
  const a0 = rings.reduce((s2, r) => s2 + Math.abs(signedArea(r)), 0), o = outs[0].outer.map((p) => [p[0] / 100, p[1] / 100]);
  return Math.abs(Math.abs(signedArea(o)) - a0) < a0 * 0.02 + 0.5 ? o : null;
}
// Unió de plantes amb forats ({ outer, holes }, en metres): els forats d'una planta que una altra omple desapareixen
// (no són patis). Retorna [{ outer, holes }] (una peça per grup de plantes que es toquen) o null.
export function unionPolys(polys) {
  const cm = (r, ccw) => { const q = r.map((p) => [Math.round(p[0] * 100), Math.round(p[1] * 100)]); return (signedArea(q) > 0) === ccw ? q : q.slice().reverse(); };
  const rings = [];
  let a0 = 0;
  for (const pl of polys) {
    rings.push(cm(pl.outer, true)); a0 += Math.abs(signedArea(pl.outer));
    for (const hh of pl.holes || []) { rings.push(cm(hh, false)); a0 -= Math.abs(signedArea(hh)); }
  }
  const outs = mergeConvex(rings, 4, 0.5, true);
  if (outs.failed || !outs.length) return null;
  const res = outs.map((o) => ({ outer: o.outer.map((p) => [p[0] / 100, p[1] / 100]), holes: o.holes.map((r) => r.map((p) => [p[0] / 100, p[1] / 100])) }));
  const a1 = res.reduce((t, o) => t + Math.abs(signedArea(o.outer)) - o.holes.reduce((u, hh) => u + Math.abs(signedArea(hh)), 0), 0);
  return Math.abs(a1 - a0) < Math.abs(a0) * 0.02 + 0.5 ? res : null;
}
const simpleRing = (r) => {
  const m = r.length, cross = (p, q, s2) => (q[0] - p[0]) * (s2[1] - p[1]) - (q[1] - p[1]) * (s2[0] - p[0]);
  for (let i = 0; i < m; i++) for (let j = i + 2; j < m; j++) {
    if (i === 0 && j === m - 1) continue;
    const a = r[i], b = r[(i + 1) % m], c = r[j], d = r[(j + 1) % m];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return false;
  }
  return true;
};
// Treu esglaons, entrants i costats curts (< minE): el costat més curt desapareix allargant els veïns fins que es
// troben (cantonada) o, si són paral·lels (esglaó), projectant-lo sobre la recta de l'anterior. Després treu els
// vèrtexs gairebé alineats. Es para si l'àrea canviaria més d'un 12 % o l'anell es creuaria.
function dejog(r0, minE = 1.0) {
  let ring = r0.slice();
  const a0 = Math.abs(signedArea(r0));
  const clean = (r) => r.filter((p, k) => {
    const a = r[(k - 1 + r.length) % r.length], b = r[(k + 1) % r.length];
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (lu < 0.05 || lv < 0.05) return false;
    return Math.abs(u[0] * v[1] - u[1] * v[0]) / (lu * lv) > Math.sin((8 * Math.PI) / 180) || u[0] * v[0] + u[1] * v[1] < 0;
  });
  ring = clean(ring);
  for (let it = 0; it < 60 && ring.length > 4; it++) {
    const n = ring.length;
    let k = -1, best = minE;
    for (let i = 0; i < n; i++) { const A = ring[i], B = ring[(i + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < best) { best = L; k = i; } }
    if (k < 0) break;
    const P0 = ring[(k - 1 + n) % n], A = ring[k], B = ring[(k + 1) % n], P3 = ring[(k + 2) % n];
    const d1 = [A[0] - P0[0], A[1] - P0[1]], d2 = [P3[0] - B[0], P3[1] - B[1]], l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
    const det = d1[0] * d2[1] - d1[1] * d2[0];
    let X = null;
    if (Math.abs(det) / (l1 * l2 || 1) > 0.2) {
      const t = ((B[0] - P0[0]) * d2[1] - (B[1] - P0[1]) * d2[0]) / det;
      X = [P0[0] + d1[0] * t, P0[1] + d1[1] * t];
      if (Math.hypot(X[0] - (A[0] + B[0]) / 2, X[1] - (A[1] + B[1]) / 2) > 2 * minE) X = null;
    }
    if (!X) { const t = ((B[0] - P0[0]) * d1[0] + (B[1] - P0[1]) * d1[1]) / (l1 * l1 || 1); X = [P0[0] + d1[0] * t, P0[1] + d1[1] * t]; }
    let next = ring.slice();
    if (k === n - 1) { next[n - 1] = X; next.splice(0, 1); } else next.splice(k, 2, X);
    next = clean(next);
    if (next.length < 3 || Math.abs(Math.abs(signedArea(next)) - a0) > a0 * 0.12 || !simpleRing(next)) break;
    ring = next;
  }
  return ring.length >= 3 && simpleRing(ring) ? ring : r0;
}

// Simplifica un anell tancat (Douglas-Peucker des dels dos vèrtexs més allunyats). Si el resultat es creua o
// canvia massa d'àrea, torna l'original.
function simplifyRing(r, tol) {
  const n = r.length;
  if (n <= 4) return r;
  let i0 = 0, i1 = 0, best = -1;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = (r[i][0] - r[j][0]) ** 2 + (r[i][1] - r[j][1]) ** 2; if (d > best) { best = d; i0 = i; i1 = j; } }
  const keep = new Uint8Array(n); keep[i0] = keep[i1] = 1;
  const dp = (a, b) => {
    // cadena de a fins a b (en sentit creixent, donant la volta)
    const idx = [];
    for (let k = a; k !== b; k = (k + 1) % n) idx.push(k);
    idx.push(b);
    const st = [[0, idx.length - 1]];
    while (st.length) {
      const [s0, s1] = st.pop();
      const A = r[idx[s0]], B = r[idx[s1]], dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz) || 1;
      let md = 0, mi = -1;
      for (let k = s0 + 1; k < s1; k++) { const P = r[idx[k]], d = Math.abs((P[0] - A[0]) * dz - (P[1] - A[1]) * dx) / L; if (d > md) { md = d; mi = k; } }
      if (md > tol) { keep[idx[mi]] = 1; st.push([s0, mi], [mi, s1]); }
    }
  };
  dp(i0, i1); dp(i1, i0);
  const out = r.filter((_, k) => keep[k]);
  if (out.length < 3) return r;
  const a0 = Math.abs(signedArea(r)), a1 = Math.abs(signedArea(out));
  if (Math.abs(a1 - a0) > a0 * 0.12) return r;
  // sense autointerseccions
  const m = out.length;
  const cross = (p, q, s) => (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
  for (let i = 0; i < m; i++) for (let j = i + 2; j < m; j++) {
    if (i === 0 && j === m - 1) continue;
    const a = out[i], b = out[(i + 1) % m], c = out[j], d = out[(j + 1) % m];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return r;
  }
  return out;
}

// ---------- coberta a quatre aigües per a qualsevol planta ----------
// Cada aiguavés és el pla que puja des del seu costat amb pendent s. L'alçada en un punt és el mínim dels plans dels
// costats que l'"arriben": la franja entre les bisectrius (velocitats) dels extrems del costat, com un front d'ona
// sense esdeveniments. Els costats mitgers (paret amb un veí igual d'alt) no tenen aiguavés: el vèrtex hi llisca al
// llarg i queda un frontó. Les plantes on aquesta aproximació no és contínua es descarten (es queden planes).
function hipRoof(ring, party, gTop) {
  const N = ring.length, sg = Math.sign(signedArea(ring));
  if (!sg) return null;
  const ed = [];
  for (let i = 0; i < N; i++) {
    const A = ring[i], B = ring[(i + 1) % N], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (L < 1e-3) return null;
    const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L, nx = -uz * sg, nz = ux * sg;
    ed.push({ A, B, ux, uz, nx, nz, c: A[0] * nx + A[1] * nz, w: party[i] ? 0 : 1 });
  }
  const vel = [];
  for (let i = 0; i < N; i++) {
    const e0 = ed[(i - 1 + N) % N], e1 = ed[i];
    const det = e0.nx * e1.nz - e0.nz * e1.nx;
    if (Math.abs(det) < 1e-4) {
      if (e0.nx * e1.nx + e0.nz * e1.nz < 0 || e0.w !== e1.w) return null;
      vel.push([e1.nx * e1.w, e1.nz * e1.w]);
    } else vel.push([(e0.w * e1.nz - e0.nz * e1.w) / det, (e0.nx * e1.w - e0.w * e1.nx) / det]);
  }
  // plans: un per costat lliure + el pla de dalt (alçada màxima)
  const PL = [];
  for (let i = 0; i < N; i++) {
    const e = ed[i];
    if (!e.w) continue;
    const hp = [[e.nx, e.nz, -e.c]];
    // a l'extrem que toca una paret mitgera l'aiguavés no s'acaba: arriba fins on arribi la planta
    for (const [P, V, Q, nb] of [[e.A, vel[i], e.B, ed[(i - 1 + N) % N]], [e.B, vel[(i + 1) % N], e.A, ed[(i + 1) % N]]]) {
      if (!nb.w) continue;
      const cr = V[0] * (Q[1] - P[1]) - V[1] * (Q[0] - P[0]);
      if (Math.hypot(V[0], V[1]) < 1e-6 || Math.abs(cr) < 1e-9) return null;
      const s = Math.sign(cr);
      hp.push(norm3([-s * V[1], s * V[0], s * (V[1] * P[0] - V[0] * P[1])]));
    }
    PL.push({ edge: i, g: [e.nx, e.nz, -e.c], hp });
  }
  if (!PL.length) return null;
  const inSlab = (pl, p, eps = 1e-7) => pl.hp.every((h) => h[0] * p[0] + h[1] * p[1] + h[2] >= -eps);
  const gv = (g, p) => g[0] * p[0] + g[1] * p[1] + g[2];
  // (un vèrtex del ràfec arrodonit a la graella de 7,6 mm pot caure un mil·límetre fora de totes les franges: abans
  // agafava l'alçada del replà i la cantonada es disparava 4,5 m amunt; ara, el pla més baix)
  const G = (p) => { let m = gTop, hit = false; for (const pl of PL) if (inSlab(pl, p, 0.02)) { hit = true; m = Math.min(m, gv(pl.g, p)); } if (!hit) for (const pl of PL) m = Math.min(m, gv(pl.g, p)); return Math.max(0, m); };
  const owner = (p) => { let m = gTop, o = -1; for (let k = 0; k < PL.length; k++) { const pl = PL[k]; if (inSlab(pl, p, 1e-9)) { const v = gv(pl.g, p); if (v < m - 1e-9) { m = v; o = k; } } } return o; };
  const fl = [];
  for (const p of ring) fl.push(p[0], p[1]);
  const tri = earcut(fl);
  const frags = [];
  for (let t = 0; t < tri.length; t += 3) {
    const T = [ring[tri[t]], ring[tri[t + 1]], ring[tri[t + 2]]];
    for (let i = 0; i <= PL.length; i++) {
      const top = i === PL.length, pi = PL[i];
      let polys = [T];
      if (!top) {
        for (const h of [...pi.hp, [-pi.g[0], -pi.g[1], gTop - pi.g[2]]]) { polys = polys.map((q) => clipHP(q, h)).filter(Boolean); if (!polys.length) break; }
        if (!polys.length) continue;
      }
      for (let j = 0; j < PL.length && polys.length; j++) {
        if (j === i) continue;
        const pj = PL[j];
        let C;
        if (top) C = [...pj.hp, [-pj.g[0], -pj.g[1], gTop - pj.g[2]]];
        else {
          const a = pi.g[0] - pj.g[0], b = pi.g[1] - pj.g[1], c = pi.g[2] - pj.g[2];
          if (Math.hypot(a, b) < 1e-6) {
            // plans paral·lels: només resta si el j és més baix (o idèntic i d'índex menor)
            if (c > 1e-6 || (c > -1e-6 && j < i)) C = pj.hp; else continue;
          } else C = [...pj.hp, norm3([a, b, c])];
        }
        polys = subtract(polys, C);
      }
      for (const q of polys) frags.push({ pl: top ? -1 : i, poly: q });
    }
  }
  // comprovacions: tota la planta coberta una sola vegada i sense salts entre peces
  let fa = 0;
  for (const f of frags) fa += Math.abs(signedArea(f.poly));
  const ra = Math.abs(signedArea(ring));
  if (Math.abs(fa - ra) > ra * 0.003 + 0.02) return null;
  const creases = new Map();
  for (const f of frags) {
    const P = f.poly, n = P.length, fs = Math.sign(signedArea(P)), gi = f.pl < 0 ? null : PL[f.pl].g;
    for (let k = 0; k < n; k++) {
      const a = P[k], b = P[(k + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      if (L < 0.02) continue;
      const ox = (fs * dz) / L, oz = (-fs * dx) / L, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const q = [m[0] + ox * 0.03, m[1] + oz * 0.03];
      if (!insideRing(q, ring)) continue;
      const own = gi ? gv(gi, m) : gTop;
      if (Math.abs(G(q) - own) > 0.06) return null;
      // carener o aiguafons: la peça del costat és d'un altre pla i el nostre, allargat, hi queda per sobre
      if (!gi) continue;
      const j = owner(q);
      if (j < 0 || j === f.pl || f.pl > j) continue;
      if (gv(gi, q) <= gv(PL[j].g, q) + 1e-4) continue;
      const key = f.pl + ',' + j;
      if (!creases.has(key)) creases.set(key, { i: f.pl, j, segs: [] });
      creases.get(key).segs.push([a, b]);
    }
  }
  // ajunta els trossos de cada carener en segments
  const ridges = [];
  for (const { segs, i: ci, j: cj } of creases.values()) {
    let ux = 0, uz = 0;
    for (const [a, b] of segs) { const dx = b[0] - a[0], dz = b[1] - a[1], s = ux * dx + uz * dz >= 0 ? 1 : -1; ux += dx * s; uz += dz * s; }
    const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
    const o = segs[0][0];
    const iv = segs.map(([a, b]) => { const ta = (a[0] - o[0]) * ux + (a[1] - o[1]) * uz, tb = (b[0] - o[0]) * ux + (b[1] - o[1]) * uz; return [Math.min(ta, tb), Math.max(ta, tb)]; }).sort((p, q) => p[0] - q[0]);
    let cur = iv[0].slice();
    const flush = () => { if (cur[1] - cur[0] > 0.3) ridges.push({ a: [o[0] + ux * cur[0], o[1] + uz * cur[0]], b: [o[0] + ux * cur[1], o[1] + uz * cur[1]], fi: ci, fj: cj }); };
    for (const s of iv.slice(1)) { if (s[0] <= cur[1] + 0.05) cur[1] = Math.max(cur[1], s[1]); else { flush(); cur = s.slice(); } }
    flush();
  }
  return { frags, G, owner, ridges, PL, ed };
}

// Coberta a partir de l'esquelet recte de CGAL. Cada cara de l'esquelet baixa fins al seu costat; l'alçada és el
// temps de l'esquelet (distància al costat). Costats mitgers: els vèrtexs interiors de la seva cara es porten
// sobre la paret (frontó) i la cara no es dibuixa. Per sobre de gTop, cim pla. Retorna el mateix que hipRoof
// (peces convexes, G, owner, careners, plans) o null si CGAL no pot.
function cgalRoof(ring, party, gTop, holes = []) {
  const rings = [ring, ...holes];
  if (!Math.sign(signedArea(ring))) return null;
  // costats de tots els anells (exterior i patis), amb la normal cap a la coberta
  const ed = [], base = [];
  for (const [r, rg] of rings.entries()) {
    const sg = Math.sign(signedArea(rg)) * (r ? -1 : 1);
    base.push(ed.length);
    for (let i = 0; i < rg.length; i++) {
      const A = rg[i], B = rg[(i + 1) % rg.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (L < 1e-3) return null;
      const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L, nx = -uz * sg, nz = ux * sg;
      ed.push({ A, B, ux, uz, nx, nz, c: A[0] * nx + A[1] * nz });
    }
  }
  const pty = (i) => (i < ring.length ? party[i] : false);
  // CGAL vol l'exterior en sentit antihorari, els patis en horari, i cada anell tancat. Per a cada vèrtex de
  // l'entrada: anell, posició dins l'ordre de CGAL i vèrtex original
  const order = rings.map((rg, r) => { const n = rg.length, fwd = (signedArea(rg) > 0) === !r; return rg.map((_, i) => (fwd ? i : (n - i) % n)); });
  const KV = [];
  order.forEach((o, r) => o.forEach((i, pos) => KV.push({ r, pos, i })));
  const NC = KV.length;
  let res = null;
  try { res = SkeletonBuilder.buildFromPolygon(order.map((o, r) => [...o.map((i) => rings[r][i]), rings[r][o[0]]])); } catch { res = null; }
  if (!res || !res.polygons.length) return null;
  const V = res.vertices.map((v) => [v[0], v[1], v[2]]);
  // cara → costat original (els dos vèrtexs del contorn de la cara, consecutius al mateix anell)
  const faces = [];
  for (const poly of res.polygons) {
    const cont = poly.filter((k) => k < NC);
    let e = -1;
    for (const a of cont) for (const b of cont) {
      const A = KV[a], B = KV[b], n = rings[A.r].length;
      if (A.r !== B.r || (A.pos + 1) % n !== B.pos) continue;
      const lo = (B.i + 1) % n === A.i ? B.i : (A.i + 1) % n === B.i ? A.i : -1;
      if (lo >= 0) e = base[A.r] + lo;
    }
    if (e < 0) return null;
    faces.push({ poly, e });
  }
  const N = NC;
  // frontons: els nodes de la cara d'un costat mitger es projecten sobre la paret
  const moved = new Set();
  for (const f of faces) {
    if (!pty(f.e)) continue;
    const E = ed[f.e];
    for (const k of f.poly) {
      if (k < N || moved.has(k)) continue;
      const t = (V[k][0] - E.A[0]) * E.ux + (V[k][1] - E.A[1]) * E.uz;
      V[k] = [E.A[0] + E.ux * t, E.A[1] + E.uz * t, V[k][2]];
      moved.add(k);
    }
  }
  const PL = [], tris = [], frags = [];
  for (const f of faces) {
    if (pty(f.e)) continue;
    const E = ed[f.e], pl = PL.length;
    PL.push({ edge: f.e, g: [E.nx, E.nz, -E.c], poly: f.poly });
    const fl = [];
    for (const k of f.poly) fl.push(V[k][0], V[k][1]);
    const t = earcut(fl);
    for (let j = 0; j < t.length; j += 3) {
      const T = [V[f.poly[t[j]]], V[f.poly[t[j + 1]]], V[f.poly[t[j + 2]]]];
      if (Math.abs(signedArea(T)) < 1e-6) continue;
      tris.push({ T, pl });
      const T2 = T.map((v) => [v[0], v[1]]), g = PL[pl].g;
      const lo = clipHP(T2, [-g[0], -g[1], gTop - g[2]]), hi = clipHP(T2, [g[0], g[1], g[2] - gTop]);
      if (lo) frags.push({ pl, poly: lo });
      if (hi) frags.push({ pl: -1, poly: hi });
    }
  }
  if (!PL.length) return null;
  // la teulada ha de cobrir tota la planta: amb dues mitgeres o més, les cares lliures es reduïen a un parell de
  // tascons i la resta quedava com una llosa plana (1.300 cases); llavors es passa al mètode següent
  { let fa = 0; for (const f of frags) fa += Math.abs(signedArea(f.poly));
    const ra = Math.abs(signedArea(ring)) - holes.reduce((t, r) => t + Math.abs(signedArea(r)), 0);
    if (Math.abs(fa - ra) > ra * 0.01 + 0.05) return null; }
  const inT = (p, [a, b, c]) => {
    const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
    const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
    const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
    return !((d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9) && (d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9));
  };
  const lerp = ([a, b, c], p) => {
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(det) < 1e-12) return Math.max(a[2], b[2], c[2]);
    const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / det, l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / det;
    return l1 * a[2] + l2 * b[2] + (1 - l1 - l2) * c[2];
  };
  const find = (p) => { for (const t of tris) if (inT(p, t.T)) return t; return null; };
  const G = (p) => {
    let t = find(p);
    if (!t) { let bd = 1e9; for (const u of tris) for (let k = 0; k < 3; k++) { const d = segDist2(p, u.T[k], u.T[(k + 1) % 3]); if (d < bd) { bd = d; t = u; } } }
    return Math.min(gTop, Math.max(0, lerp(t.T, p)));
  };
  const owner = (p) => { const t = find(p); return t && lerp(t.T, p) < gTop ? t.pl : -1; };
  // careners i aiguafons: arestes de l'esquelet compartides per dues cares; convexes (el pla de l'una, allargat,
  // queda per sobre de l'altra); retallades a gTop
  const ridges = [];
  const gv = (g, p) => g[0] * p[0] + g[1] * p[1] + g[2];
  for (let i = 0; i < PL.length; i++) for (let j = i + 1; j < PL.length; j++) {
    const a = PL[i].poly, b = PL[j].poly;
    for (let k = 0; k < a.length; k++) {
      const u = a[k], w = a[(k + 1) % a.length];
      const kb = b.indexOf(w);
      if (kb < 0 || b[(kb + 1) % b.length] !== u || (u < N && w < N)) continue;
      let P = V[u], Q = V[w];
      const mid = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2], dx = Q[0] - P[0], dz = Q[1] - P[1], L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      // un punt a tocar, cap a la cara j
      let q = [mid[0] - (dz / L) * 0.05, mid[1] + (dx / L) * 0.05];
      if (!PL[j].poly.some(() => true) || !inFace(j, q)) q = [mid[0] + (dz / L) * 0.05, mid[1] - (dx / L) * 0.05];
      if (gv(PL[i].g, q) <= gv(PL[j].g, q) + 1e-4) continue; // aiguafons còncau (canal)
      if (P[2] > gTop && Q[2] > gTop) continue;
      if (P[2] > gTop || Q[2] > gTop) { if (P[2] > Q[2]) [P, Q] = [Q, P]; const s2 = (gTop - P[2]) / (Q[2] - P[2]); Q = [P[0] + (Q[0] - P[0]) * s2, P[1] + (Q[1] - P[1]) * s2, gTop]; }
      ridges.push({ a: [P[0], P[1]], b: [Q[0], Q[1]], fi: i, fj: j });
    }
  }
  function inFace(j, q) { return tris.some((t) => t.pl === j && inT(q, t.T)); }
  const faceList = PL.map((pl, k) => ({ pl: k, outer: pl.poly.map((i) => [V[i][0], V[i][1]]), holes: [] }));
  return { frags, G, owner, ridges, PL, ed, faces: faceList };
}

// ---------- capa de detall ----------
export function createRoofDetail({ SIZE, QY, BLD, centroid, PARCELS = [] }) {
  const Q = QX;
  const qv = qvx;
  const sq = (v) => qv(v) / Q; // coordenada tal com quedarà guardada
  const qy = (y) => Math.min(65535, Math.max(0, Math.round(y * QY)));
  const TB = 12, TS = SIZE / TB;
  const chunks = new Map();
  const stats = { hip: 0, hipFail: 0, quad: 0, ridge: 0, chimney: 0, window: 0, ac: 0, tank: 0, vent: 0, sky: 0, dish: 0, hvac: 0, fan: 0, strip: 0, nave: 0, tHip: 0, tCap: 0, tTileF: 0, tFlat: 0 };

  // índex de plantes per saber quins costats toquen un veí (paret mitgera)
  const GC = 25, grid = new Map();
  BLD.forEach((b, k) => {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of b.outer) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    b._bb = [x0, z0, x1, z1];
    for (let i = Math.floor(x0 / GC); i <= Math.floor(x1 / GC); i++) for (let j = Math.floor(z0 / GC); j <= Math.floor(z1 / GC); j++) {
      const kk = i * 100000 + j;
      if (!grid.has(kk)) grid.set(kk, []);
      grid.get(kk).push(k);
    }
  });
  // alçada del veí més alt que conté p (o -1)
  const neighbourH = (p, self) => {
    let best = -1;
    for (const k of grid.get(Math.floor(p[0] / GC) * 100000 + Math.floor(p[1] / GC)) || []) {
      const b = BLD[k];
      if (b === self || (self && self.grp && b.grp === self.grp) || p[0] < b._bb[0] || p[0] > b._bb[2] || p[1] < b._bb[1] || p[1] > b._bb[3]) continue;
      if (insideRing(p, b.outer) && !b.holes.some((h) => insideRing(p, h))) best = Math.max(best, b.h);
    }
    return best;
  };

  // alçada màxima dels volums que contenen p (sense excloure'n cap, tret de self)
  const hAt = (p, self) => {
    let best = -1;
    for (const k of grid.get(Math.floor(p[0] / GC) * 100000 + Math.floor(p[1] / GC)) || []) {
      const o = BLD[k];
      if (o === self || p[0] < o._bb[0] || p[0] > o._bb[2] || p[1] < o._bb[1] || p[1] > o._bb[3]) continue;
      if (insideRing(p, o.outer) && !o.holes.some((hh) => insideRing(p, hh))) best = Math.max(best, o.h);
    }
    return best;
  };
  // ---------- revisió sistemàtica de les teulades de teula generades ----------
  // Per teulada: pati amb un volum a dins; teulada més baixa que puja per sobre del ràfec d'un volum més alt; llosa
  // de b_* per sobre de la teulada; cares amb el pendent cap a dins (en avall s'allunyen de les vores); aiguavessos
  // diminuts (< 2 m²). Es compten teulades afectades (i aiguavessos diminuts en total).
  const chk = { teulades: 0, patiAmbVolum: 0, perSobreRafecVei: 0, llosaPerSobre: 0, pendentInvertit: 0, ambAiguavesDiminut: 0, aiguavessosDiminuts: 0 };
  function checkRoof(b, m, ranges, foot, holes, h, slabY) {
    const d = { patiAmbVolum: false, perSobreRafecVei: false, llosaPerSobre: false, pendentInvertit: false, tiny: 0 };
    const P = (i) => [m.p[i * 3] / Q, m.p[i * 3 + 1] / QY, m.p[i * 3 + 2] / Q];
    const T = [];
    for (const [r0, r1] of ranges) for (let k = r0; k < r1; k += 3) {
      const a = P(m.i[k]), b2 = P(m.i[k + 1]), c = P(m.i[k + 2]);
      const u = [b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      if (l < 1e-9 || Math.abs(n[1]) / l < 0.3) continue; // parets i cantells
      T.push({ a, b: b2, c, n: n.map((x) => (x / l) * Math.sign(n[1])), A: Math.abs(n[1]) / 2 });
    }
    if (!T.length) return d;
    const rings = [foot, ...holes];
    const dB = (p) => { let d = 1e9; for (const r of rings) for (let i = 0; i < r.length; i++) d = Math.min(d, segDist2(p, r[i], r[(i + 1) % r.length])); return Math.sqrt(d); };
    const yAt = (p) => {
      for (const t of T) {
        const { a, b: b2, c } = t, det = (b2[2] - c[2]) * (a[0] - c[0]) + (c[0] - b2[0]) * (a[2] - c[2]);
        if (Math.abs(det) < 1e-12) continue;
        const l1 = ((b2[2] - c[2]) * (p[0] - c[0]) + (c[0] - b2[0]) * (p[1] - c[2])) / det, l2 = ((c[2] - a[2]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[2])) / det;
        if (l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6) return l1 * a[1] + l2 * b2[1] + (1 - l1 - l2) * c[1];
      }
      return null;
    };
    // 1
    for (const hh of holes) { const c = centroid(hh); if (insideRing(c, hh) && hAt(c, b) >= 0) { d.patiAmbVolum = true; break; } }
    // 2
    let bad = false;
    for (const t of T) for (const q of [t.a, t.b, t.c]) { const hn = hAt([q[0], q[2]], b); if (hn > h + 0.1 && hn < q[1] - 0.05) { bad = true; break; } }
    if (bad) d.perSobreRafecVei = true;
    // 3
    const inner = insetRing(foot, 0.25) || [];
    for (const p of [...inner, centroid(foot)]) { if (!insideRing(p, foot) || holes.some((hh) => insideRing(p, hh))) continue; const y = yAt(p); if (y !== null && y < slabY + 0.01) { d.llosaPerSobre = true; break; } }
    // 4: des del centre de les cares, baixant pel pendent cal arribar a una vora (si no, és un clot)
    let nT = 0;
    for (const t of T) {
      if (t.A < 0.5 || nT++ > 40) continue;
      let p = [(t.a[0] + t.b[0] + t.c[0]) / 3, (t.a[2] + t.b[2] + t.c[2]) / 3];
      if (!insideRing(p, foot) || holes.some((hh) => insideRing(p, hh))) continue;
      let y = yAt(p), stuck = false;
      for (let it = 0; it < 120 && y !== null && dB(p) > 0.5; it++) {
        // pas de 0,3 m cap a la direcció (de 8) que més baixa; si cap no baixa, és un clot
        let best = null;
        for (let k = 0; k < 8; k++) {
          const q = [p[0] + Math.cos((k * Math.PI) / 4) * 0.3, p[1] + Math.sin((k * Math.PI) / 4) * 0.3], yq = yAt(q);
          if (yq === null) { best = null; y = null; break; }
          if (!best || yq < best[1]) best = [q, yq];
        }
        if (!best) break;
        if (best[1] > y - 0.01) { if (best[1] > y + 0.01) stuck = true; break; } // (si tot és pla al voltant, cim pla: d'acord)
        [p, y] = best;
      }
      if (stuck) { d.pendentInvertit = true; break; }
    }
    // 5: aiguavessos diminuts (comptats a emitFaces, abans de quantitzar); en cases petites són inevitables
    if (Math.abs(signedArea(foot)) >= 40) d.tiny = tinyN;
    return d;
  }
  const badRoof = (d) => d.patiAmbVolum || d.perSobreRafecVei || d.llosaPerSobre || d.pendentInvertit || d.tiny > 0;
  function countChk(d) {
    chk.teulades++;
    for (const k of ['patiAmbVolum', 'perSobreRafecVei', 'llosaPerSobre', 'pendentInvertit']) if (d[k]) chk[k]++;
    if (d.tiny) { chk.ambAiguavesDiminut++; chk.aiguavessosDiminuts += d.tiny; }
  }

  const meshOf = (c) => {
    const k = Math.min(TB - 1, Math.max(0, Math.floor(c[1] / TS))) * TB + Math.min(TB - 1, Math.max(0, Math.floor(c[0] / TS)));
    if (!chunks.has(k)) chunks.set(k, { p: [], c: [], i: [], maxY: 0 });
    return chunks.get(k);
  };
  const vtx = (m, x, y, z, col, a) => {
    m.p.push(qv(x), qy(y), qv(z));
    m.c.push(col[0], col[1], col[2], a);
    m.maxY = Math.max(m.maxY, y);
    return m.p.length / 3 - 1;
  };
  // prisma vertical: planta convexa, base per vèrtex (pot seguir el pendent) i tapa plana
  // (sides = false: només la tapa, per als barrets de les xemeneies)
  function prism(m, ring, y0, y1, col, aBot = 70, top = true, topCol = col, sides = true) {
    const n = ring.length, o = m.p.length / 3;
    if (!sides) { for (const p of ring) vtx(m, p[0], y1, p[1], topCol, 255); for (let k = 1; k < n - 1; k++) m.i.push(o, o + k, o + k + 1); return; }
    ring.forEach((p, k) => { vtx(m, p[0], Array.isArray(y0) ? y0[k] : y0, p[1], col, aBot); vtx(m, p[0], y1, p[1], col, 255); });
    for (let k = 0; k < n; k++) { const a0 = o + k * 2, a1 = o + ((k + 1) % n) * 2; m.i.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1); }
    if (top) {
      let t = o + 1;
      if (topCol !== col) { t = m.p.length / 3; for (const p of ring) vtx(m, p[0], y1, p[1], topCol, 255); for (let k = 1; k < n - 1; k++) m.i.push(t, t + k, t + k + 1); }
      else for (let k = 1; k < n - 1; k++) m.i.push(t, t + k * 2, t + (k + 1) * 2);
    }
  }
  const circle = (cx, cz, r, n = 8, a0 = 0) => Array.from({ length: n }, (_, k) => [cx + Math.cos(a0 + (k / n) * Math.PI * 2) * r, cz + Math.sin(a0 + (k / n) * Math.PI * 2) * r]);

  // --- carener i aiguafons: llom de peces de teula (secció en V invertida, 36 cm d'ample i 10 cm d'alt)
  function ridgeCap(m, a, b, H, col) {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
    if (L < 1.2) return;
    const ux = dx / L, uz = dz / L, px = -uz, pz = ux, hw = 0.19;
    const o = m.p.length / 3;
    for (const e of [a, b]) {
      const c = [sq(e[0]), sq(e[1])];
      const l = [sq(e[0] + px * hw), sq(e[1] + pz * hw)], r = [sq(e[0] - px * hw), sq(e[1] - pz * hw)];
      vtx(m, l[0], H(l) + 0.025, l[1], col, 255);
      vtx(m, c[0], Math.max(H(c), H(l), H(r)) + 0.11, c[1], col, 255);
      vtx(m, r[0], H(r) + 0.025, r[1], col, 255);
    }
    m.i.push(o, o + 3, o + 1, o + 1, o + 3, o + 4, o + 1, o + 4, o + 2, o + 2, o + 4, o + 5);
    stats.ridge++; stats.tCap += 4;
  }

  // --- xarxa de careners i aiguafons d'una teulada: on es troben, comparteixen el vèrtex de dalt i, per cada
  // aiguavés, el vèrtex lateral (intersecció de les dues vores desplaçades). creases: { a, b, fi, fj, hi(p), hj(p) }
  // amb hi/hj l'alçada (o qualsevol funció creixent) de cada pla; al costat de l'aiguavés i, hi < hj.
  function capNet(m, creases, H, col) {
    const HW = 0.19, nodes = [];
    const nodeOf = (p) => { for (const n of nodes) if (Math.hypot(n.p[0] - p[0], n.p[1] - p[1]) < 0.06) return n; const n = { p, inc: [] }; nodes.push(n); return n; };
    const C = [];
    for (const cr of creases) {
      const dx = cr.b[0] - cr.a[0], dz = cr.b[1] - cr.a[1], L = Math.hypot(dx, dz);
      if (L < 1.2) continue;
      const u = [dx / L, dz / L], pp = [-u[1], u[0]];
      const q = [(cr.a[0] + cr.b[0]) / 2 + pp[0] * 0.2, (cr.a[1] + cr.b[1]) / 2 + pp[1] * 0.2];
      const sI = cr.hi(q) < cr.hj(q) ? 1 : -1;
      const c = { u, side: new Map([[cr.fi, [pp[0] * sI, pp[1] * sI]], [cr.fj, [-pp[0] * sI, -pp[1] * sI]]]), fi: cr.fi, fj: cr.fj, na: nodeOf(cr.a), nb: nodeOf(cr.b) };
      if (c.na === c.nb) continue;
      c.na.inc.push(c); c.nb.inc.push(c);
      C.push(c);
    }
    const top = new Map(), side = new Map();
    const topV = (n) => { if (!top.has(n)) { const q = [sq(n.p[0]), sq(n.p[1])]; top.set(n, vtx(m, q[0], H(q) + 0.11, q[1], col, 255)); } return top.get(n); };
    const sideV = (n, f, c) => {
      const ls = n.inc.filter((x) => x.side.has(f));
      let p = null, key = n.p + '|' + f;
      if (ls.length === 2) {
        const [c1, c2] = ls, s1 = c1.side.get(f), s2 = c2.side.get(f);
        const o1 = [n.p[0] + s1[0] * HW, n.p[1] + s1[1] * HW], o2 = [n.p[0] + s2[0] * HW, n.p[1] + s2[1] * HW];
        const det = c1.u[0] * c2.u[1] - c1.u[1] * c2.u[0];
        if (Math.abs(det) > 0.15) {
          const t = ((o2[0] - o1[0]) * c2.u[1] - (o2[1] - o1[1]) * c2.u[0]) / det;
          p = [o1[0] + c1.u[0] * t, o1[1] + c1.u[1] * t];
          if (Math.hypot(p[0] - n.p[0], p[1] - n.p[1]) > 0.6) p = null;
        }
      }
      if (!p) { const s = c.side.get(f); p = [n.p[0] + s[0] * HW, n.p[1] + s[1] * HW]; key += '|' + C.indexOf(c); }
      if (!side.has(key)) { const q = [sq(p[0]), sq(p[1])]; side.set(key, vtx(m, q[0], H(q) + 0.025, q[1], col, 255)); }
      return side.get(key);
    };
    for (const c of C) {
      const tA = topV(c.na), tB = topV(c.nb), lA = sideV(c.na, c.fi, c), lB = sideV(c.nb, c.fi, c), rA = sideV(c.na, c.fj, c), rB = sideV(c.nb, c.fj, c);
      m.i.push(lA, lB, tA, tA, lB, tB, tA, tB, rA, rA, tB, rB);
      stats.ridge++; stats.tCap += 4;
    }
  }

  // --- xemeneies i finestres de teulada sobre una coberta inclinada
  // roof: { H(p) alçada, face(p) aiguavés, foot (planta per comprovar), u: eix de l'edifici, up(f): direcció de pujada }
  function tileFurniture(m, b, key, roof, area, col) {
    const R = rng(key + 'x'), i0 = m.i.length;
    try { return tileF(); } finally { stats.tTileF += (m.i.length - i0) / 3; }
    function tileF() {
    const placed = [];
    const [x0, z0, x1, z1] = roof.bb;
    const clear = (r, mg) => {
      const ex = r.map((p, k) => { const c = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2], dx = p[0] - c[0], dz = p[1] - c[1], l = Math.hypot(dx, dz) || 1; return [p[0] + (dx / l) * mg, p[1] + (dz / l) * mg]; });
      if (!ex.every((p) => insideRing(p, roof.foot))) return false;
      if (roof.foot.some((p) => insideRing(p, ex))) return false;
      return !placed.some((q) => convexHit(q, ex));
    };
    const small = area < 260;
    let nCh = small ? (R() < 0.3 ? 0 : R() < 0.75 ? 1 : 2) : Math.min(6, Math.max(1, Math.round(area / 130)));
    if (area < 35) nCh = R() < 0.5 ? 0 : 1;
    const { ux, uz } = roof;
    for (let c = 0; c < nCh; c++) {
      let best = null;
      for (let t = 0; t < 14 && (!best || t < 6); t++) {
        const p = [x0 + R() * (x1 - x0), z0 + R() * (z1 - z0)];
        const w = 0.55, d = R() < 0.6 ? 0.55 : 0.73;
        const r = rect(p[0], p[1], ux, uz, w, d);
        if (!clear(r, 0.7)) continue;
        const hs = r.map((q) => roof.H([sq(q[0]), sq(q[1])]));
        const sc = Math.min(...hs) + R() * 0.6; // a prop del carener, com la majoria
        if (!best || sc > best.sc) best = { r, hs, sc };
      }
      if (!best) continue;
      const { r, hs } = best;
      const top = Math.max(...hs) + 0.75 + R() * 0.45;
      const body = [4, Math.floor(60 + R() * 140), b.use];
      prism(m, r, hs.map((v) => v - 0.12), top, body, 140, false);
      // barret de teula, una mica més ample
      const cx = (r[0][0] + r[2][0]) / 2, cz = (r[0][1] + r[2][1]) / 2;
      const w2 = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]) + 0.2, d2 = Math.hypot(r[3][0] - r[0][0], r[3][1] - r[0][1]) + 0.2;
      prism(m, rect(cx, cz, ux, uz, w2, d2), top, top + 0.06, null, 0, true, [0, col[1], b.use], false);
      placed.push(r);
      stats.chimney++;
    }
    // finestres de teulada (tipus Velux): vidre arran del pendent
    const nW = R() < (small ? 0.16 : 0.3) ? (area > 150 && R() < 0.4 ? 2 : 1) : 0;
    for (let k = 0; k < nW; k++) {
      for (let t = 0; t < 10; t++) {
        const p = [x0 + R() * (x1 - x0), z0 + R() * (z1 - z0)];
        const f = roof.face(p);
        if (f == null || f < 0) continue;
        const up = roof.up(f);
        const r = rect(p[0], p[1], -up[1], up[0], 0.78, 1.1);
        if (!clear(r, 0.6) || r.some((q) => roof.face(q) !== f)) continue;
        const o = m.p.length / 3, g = [3, Math.floor(R() * 60), b.use];
        for (const q of r) { const qq = [sq(q[0]), sq(q[1])]; vtx(m, qq[0], roof.H(qq) + 0.07, qq[1], g, 255); }
        m.i.push(o, o + 1, o + 2, o, o + 2, o + 3);
        placed.push(r);
        stats.window++;
        break;
      }
    }
  }
  }

  // ---------- ràfecs: mai cap a un veí ----------
  // parcel·les del cadastre (si n'hi ha) per saber de qui és el terreny just a fora d'una paret
  const PG = 50, pgrid = new Map();
  (PARCELS || []).forEach((q, k) => {
    for (let i = Math.floor(q.bb[0] / PG); i <= Math.floor(q.bb[2] / PG); i++) for (let j = Math.floor(q.bb[1] / PG); j <= Math.floor(q.bb[3] / PG); j++) {
      const kk = i * 100000 + j;
      if (!pgrid.has(kk)) pgrid.set(kk, []);
      pgrid.get(kk).push(k);
    }
  });
  const parcelsAt = (p) => (pgrid.get(Math.floor(p[0] / PG) * 100000 + Math.floor(p[1] / PG)) || []).filter((k) => {
    const q = PARCELS[k];
    return p[0] >= q.bb[0] && p[0] <= q.bb[2] && p[1] >= q.bb[1] && p[1] <= q.bb[3] && q.polys.some((pl) => insideRing(p, pl[0]) && !pl.slice(1).some((hh) => insideRing(p, hh)));
  });
  const ownParcel = (b) => { if (b._parcel === undefined) b._parcel = parcelsAt(centroid(b.outer))[0] ?? -1; return b._parcel; };
  // el punt p (just a fora de l'edifici b) és carrer o terreny propi, sense cap altre edifici?
  const freeOutside = (p, b) => {
    if (neighbourH(p, b) >= 0) return false;
    const own = ownParcel(b);
    return parcelsAt(p).every((k) => k === own);
  };
  // ràfec per costat (d o 0): només si a fora, en tot el costat, no hi ha ni un altre edifici ni una altra parcel·la
  function eaveOffsets(b, ring, d) {
    const n = ring.length, sgn = Math.sign(signedArea(ring));
    return ring.map((A, i) => {
      const B = ring[(i + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
      const ox = ((B[1] - A[1]) / L) * sgn, oz = (-(B[0] - A[0]) / L) * sgn; // cap a fora
      for (const t of [0.05, 0.5, 0.95]) if (!freeOutside([A[0] + (B[0] - A[0]) * t + ox * (d + 0.05), A[1] + (B[1] - A[1]) * t + oz * (d + 0.05)], b)) return 0;
      return d;
    });
  }

  // ---------- teulades de teula de qualsevol planta (sense patis) ----------
  // Ordre: (1) aiguavessos per a la planta sencera (hipRoof), validats; si no passen, (2) la planta descomposta en
  // rectangles a quatre aigües, (3) quatre aigües sobre el rectangle orientat retallat a la planta, (4) llosa baixa
  // de teula amb una franja inclinada al llarg del ràfec. Retorna true si s'ha fet (tapa la coberta plana de b_*).
  const S = Math.tan((28 * Math.PI) / 180), OV = 0.35, RISE = 4.5; // pendent 28°, ràfec, alçada màxima (més amunt, cim pla)
  Object.assign(stats, { roofObb85: 0, roofSkel: 0, roofRect: 0, roofObb: 0, roofSlab: 0, skelBad: {} });
  // treu de les peces la franja de ràfec dels costats sense ràfec (anell amb ràfec → paret)
  function cutStrips(frags, outer, ringOV, offs) {
    const n = outer.length;
    for (let i = 0; i < n; i++) {
      if (offs[i]) continue;
      const q = [outer[i], outer[(i + 1) % n], ringOV[(i + 1) % n], ringOV[i]];
      if (Math.abs(signedArea(q)) < 1e-4) continue;
      const sg = Math.sign(signedArea(q)), hps = [];
      let convex = true;
      for (let k = 0; k < 4; k++) {
        const a = q[k], c = q[(k + 1) % 4], d = q[(k + 2) % 4];
        const cr = (c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0]);
        if (cr * sg < -1e-9) convex = false;
        // semiplà a l'esquerra (sg > 0) del costat a → c
        hps.push(norm3([-(c[1] - a[1]) * sg, (c[0] - a[0]) * sg, ((c[1] - a[1]) * a[0] - (c[0] - a[0]) * a[1]) * sg]));
      }
      if (!convex) continue;
      const out = [];
      for (const f of frags) for (const p of subtract([f.poly], hps)) out.push({ ...f, poly: p });
      frags = out;
    }
    return frags;
  }
  // peces convexes → cares fusionades per pla (coordenades en metres); failed si alguna fusió no ha quadrat
  function facesOf(frags) {
    const byPl = new Map();
    for (const f of frags) { if (!byPl.has(f.pl)) byPl.set(f.pl, []); byPl.get(f.pl).push(f.poly.map((p) => [Math.round(p[0] * 1e4), Math.round(p[1] * 1e4)])); }
    const faces = [];
    let failed = false;
    for (const [pl, polys] of byPl) {
      const outs = mergeConvex(polys);
      if (outs.failed) failed = true;
      for (const o of outs) faces.push({ pl, outer: o.outer.map((p) => [p[0] / 1e4, p[1] / 1e4]), holes: o.holes.map((r) => r.map((p) => [p[0] / 1e4, p[1] / 1e4])) });
    }
    return { faces, failed };
  }
  // validació d'una coberta de hipRoof: cap tira prima, cada aiguavés baixa cap al seu ràfec, careners dins la
  // planta i alçada d'acord amb un pendent raonable per a l'amplada de l'edifici
  function validate(roof, faces, failed, ringOV, party) {
    if (failed) return 'fusió';
    const N = ringOV.length, anyParty = party.some(Boolean);
    const near = (p) => insideRing(p, ringOV) || ringOV.some((q, i) => segDist2(p, q, ringOV[(i + 1) % ringOV.length]) < 0.0025);
    for (const f of faces) {
      const r = f.outer, n = r.length, A = Math.abs(signedArea(r)) - f.holes.reduce((s2, hh) => s2 + Math.abs(signedArea(hh)), 0);
      let P = 0;
      for (let k = 0; k < n; k++) P += Math.hypot(r[(k + 1) % n][0] - r[k][0], r[(k + 1) % n][1] - r[k][1]);
      if (A > 0.5 && (2 * A) / P < 0.22) return 'tira prima';
      if (n === 3 && A > 0.5) {
        for (let k = 0; k < 3; k++) {
          const a = r[k], b2 = r[(k + 1) % 3], c = r[(k + 2) % 3];
          const u = [b2[0] - a[0], b2[1] - a[1]], v = [c[0] - a[0], c[1] - a[1]];
          const ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1))));
          if (ang < (12 * Math.PI) / 180) return 'triangle agut';
        }
      }
      if (f.pl < 0) continue;
      // el pendent ha de baixar cap al seu costat: des del centre de la cara, la línia de màxim pendent arriba al
      // costat (dins del seu tram) sense sortir de la planta
      const e = roof.ed[roof.PL[f.pl].edge];
      let cx = 0, cz = 0;
      for (const p of r) { cx += p[0] / n; cz += p[1] / n; }
      const ei = roof.PL[f.pl].edge;
      const g = e.nx * cx + e.nz * cz - e.c, L = Math.hypot(e.B[0] - e.A[0], e.B[1] - e.A[1]);
      const t = (cx - e.A[0]) * e.ux + (cz - e.A[1]) * e.uz;
      // (al costat d'una paret mitgera l'aiguavés hi pot arribar encara que el seu ràfec s'acabi abans)
      const sl = Math.max(0.75, 0.5 * L), t0 = party[(ei - 1 + N) % N] ? -1e9 : -sl, t1 = party[(ei + 1) % N] ? 1e9 : L + sl;
      // (CGAL: cada cara és monòtona respecte del seu costat; només cal que quedi tota per sobre de la seva recta)
      if (roof.faces) { if (r.some((p) => e.nx * p[0] + e.nz * p[1] - e.c < -0.05)) return 'pendent'; }
      else if (g < -0.05 || t < t0 || t > t1) return 'pendent';
      // alçada: l'aiguavés no pot pujar més enllà de mitja fondària de la planta en la seva direcció (o de tota,
      // si hi ha parets mitgeres: teulada a una aigua)
      let ext = 0;
      for (const q of ringOV) ext = Math.max(ext, e.nx * q[0] + e.nz * q[1] - e.c);
      let gm = 0;
      for (const p of r) gm = Math.max(gm, e.nx * p[0] + e.nz * p[1] - e.c);
      if (gm > (anyParty ? ext : ext / 2) + 0.3) return 'massa alta';
      if (!roof.faces) for (const s2 of [0.25, 0.5, 0.75, 0.95]) if (!near([cx - e.nx * g * s2, cz - e.nz * g * s2])) return 'pendent';
    }
    for (const r of roof.ridges) for (const p of [r.a, r.b, [(r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2]]) if (!near(p)) return 'carener fora';
    return null;
  }
  // dibuixa cares (polígons amb forats, en metres) amb l'alçada H als vèrtexs (compartits per posició guardada)
  let surf = null, tinyN = 0; // trams d'índexs de superfície de teulada i aiguavessos diminuts (per a la revisió)
  function emitFaces(m, faces, H, col, vmap = new Map()) {
    const s0 = m.i.length;
    try { return emitF(); } finally { if (surf) surf.push([s0, m.i.length]); }
    function emitF() {
    const vk = (p) => { const x = qv(p[0]), z = qv(p[1]), k = x * 4e6 + z; let i = vmap.get(k); if (i === undefined) { i = vtx(m, x / Q, H([x / Q, z / Q]), z / Q, col, 255); vmap.set(k, i); } return i; };
    const aPl = new Map();
    for (const f of faces) if (f.pl >= 0) aPl.set(f.pl, (aPl.get(f.pl) || 0) + Math.abs(signedArea(f.outer)));
    if (surf) for (const A of aPl.values()) if (A < 2) tinyN++;
    for (const f of faces) {
      const fl = [], hi = [], ids = [];
      for (const r of [f.outer, ...f.holes]) { if (r !== f.outer) hi.push(ids.length); for (const p of r) { fl.push(p[0], p[1]); ids.push(vk(p)); } }
      const t = earcut(fl, hi.length ? hi : null);
      for (let k = 0; k < t.length; k += 3) { const a = ids[t[k]], b2 = ids[t[k + 1]], c = ids[t[k + 2]]; if (a !== b2 && b2 !== c && a !== c) m.i.push(a, b2, c); }
    }
    return vk;
    }
  }
  // cantell vertical (16 cm) sota els costats amb ràfec; el peu es comparteix entre costats
  function fascia(m, vk, ring, offs, col) {
    const fmap = new Map();
    const fasc = (i) => { if (!fmap.has(i)) fmap.set(i, vtx(m, m.p[i * 3] / Q, m.p[i * 3 + 1] / QY - 0.16, m.p[i * 3 + 2] / Q, col, 200)); return fmap.get(i); };
    for (let i = 0; i < ring.length; i++) {
      const A = ring[i], B = ring[(i + 1) % ring.length];
      if (!offs[i] || Math.hypot(B[0] - A[0], B[1] - A[1]) < 2) continue;
      const ia = vk(A), ib = vk(B), fa = fasc(ia), fb = fasc(ib);
      m.i.push(ia, ib, fa, fa, ib, fb);
    }
  }
  // paret vertical des de y0 fins a la coberta al llarg de A → B (frontons, talls de la coberta)
  function profileWall(m, vk, A, B, pts, y0, col) {
    const L2 = (B[0] - A[0]) ** 2 + (B[1] - A[1]) ** 2;
    if (L2 < 0.01) return;
    const ts = [0, 1];
    for (const p of pts) if (segDist2(p, A, B) < 1e-4) ts.push(((p[0] - A[0]) * (B[0] - A[0]) + (p[1] - A[1]) * (B[1] - A[1])) / L2);
    const tt = [...new Set(ts.map((t) => Math.round(Math.min(1, Math.max(0, t)) * 1000) / 1000))].sort((p, q) => p - q);
    let prev = null;
    for (const t of tt) {
      const p = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t], it = vk(p), o = m.p.length / 3;
      vtx(m, sq(p[0]), Math.min(y0, m.p[it * 3 + 1] / QY), sq(p[1]), col, 255);
      if (prev) m.i.push(prev[0], it, prev[1], prev[1], it, o);
      prev = [it, o];
    }
  }
  // descomposició en rectangles (plantes gairebé ortogonals): cel·les d'una graella feta amb les coordenades dels
  // vèrtexs en el marc del rectangle orientat, repartides en rectangles sense encavalcar (els més grans primer).
  // Cada rectangle porta la seva teulada; on toca un altre rectangle hi ha un frontó, com les cases en filera.
  function rectCover(outer) {
    const ob = obbOf(outer);
    if (!ob) return null;
    const { ux, uz } = ob;
    const P = outer.map((p) => [p[0] * ux + p[1] * uz, -p[0] * uz + p[1] * ux]);
    for (let k = 0; k < P.length; k++) {
      const a = P[k], b2 = P[(k + 1) % P.length], L = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
      if (L > 0.4 && Math.max(Math.abs(b2[0] - a[0]), Math.abs(b2[1] - a[1])) / L < Math.cos((12 * Math.PI) / 180)) return null;
    }
    const clus = (vals) => { const s2 = [...vals].sort((p, q) => p - q), out = [[s2[0]]]; for (const v of s2.slice(1)) { if (v - out[out.length - 1][0] < 0.45) out[out.length - 1].push(v); else out.push([v]); } return out.map((g) => g.reduce((x, y) => x + y, 0) / g.length); };
    const U = clus(P.map((p) => p[0])), V = clus(P.map((p) => p[1]));
    if (U.length < 2 || V.length < 2 || U.length > 14 || V.length > 14) return null;
    const NI = U.length - 1, NJ = V.length - 1, occ = [];
    let ca = 0;
    for (let i = 0; i < NI; i++) { occ.push([]); for (let j = 0; j < NJ; j++) { const o = insideRing([(U[i] + U[i + 1]) / 2, (V[j] + V[j + 1]) / 2], P); occ[i].push(o); if (o) ca += (U[i + 1] - U[i]) * (V[j + 1] - V[j]); } }
    const pa = Math.abs(signedArea(P));
    if (Math.abs(ca - pa) > pa * 0.1) return null;
    const left = new Set();
    for (let i = 0; i < NI; i++) for (let j = 0; j < NJ; j++) if (occ[i][j]) left.add(i * 100 + j);
    const full = (i0, i1, j0, j1) => { for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (!left.has(i * 100 + j)) return false; return true; };
    const pick = [];
    while (left.size) {
    const cand = new Map();
    for (let i = 0; i < NI; i++) for (let j = 0; j < NJ; j++) {
      if (!left.has(i * 100 + j)) continue;
      for (const order of [0, 1]) {
        let [i0, i1, j0, j1] = [i, i, j, j];
        const growU = () => { while (i0 > 0 && full(i0 - 1, i0 - 1, j0, j1)) i0--; while (i1 < NI - 1 && full(i1 + 1, i1 + 1, j0, j1)) i1++; };
        const growV = () => { while (j0 > 0 && full(i0, i1, j0 - 1, j0 - 1)) j0--; while (j1 < NJ - 1 && full(i0, i1, j1 + 1, j1 + 1)) j1++; };
        if (order) { growV(); growU(); } else { growU(); growV(); }
        cand.set([i0, i1, j0, j1].join(), [i0, i1, j0, j1]);
      }
    }
      // el rectangle lliure més gran i més "quadrat" (àrea × costat curt / costat llarg): les cases d'una filera
      // esglaonada surten una per una, no en franges llargues i primes
      let best = null;
      for (const r of cand.values()) {
        const du = U[r[1] + 1] - U[r[0]], dv = V[r[3] + 1] - V[r[2]];
        const ar = du * dv * (Math.min(du, dv) / Math.max(du, dv));
        if (!best || ar > best.ar) best = { r, ar };
      }
      if (!best || pick.length >= 8) return null;
      const r = best.r;
      for (let i = r[0]; i <= r[1]; i++) for (let j = r[2]; j <= r[3]; j++) left.delete(i * 100 + j);
      pick.push(r);
    }
    const W = (u, v) => [u * ux - v * uz, u * uz + v * ux];
    // (de més gran a més petit: el cos principal primer)
    return pick.map((r) => [U[r[0]], U[r[1] + 1], V[r[2]], V[r[3] + 1]]).sort((a, b2) => (b2[1] - b2[0]) * (b2[3] - b2[2]) - (a[1] - a[0]) * (a[3] - a[2]))
      .map(([u0, u1, v0, v1]) => [W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)]);
  }
  // quatre aigües sobre un rectangle (planta convexa: sempre correcte); party: costats amb frontó (sense ràfec)
  function hipRect(b, rc, gTop, party = [false, false, false, false]) {
    const offs = eaveOffsets(b, rc, OV).map((d, i) => (party[i] ? 0 : d));
    const ringOV = insetRing(rc, party.map((p) => (p ? 0 : -OV)));
    if (!ringOV) return null;
    const roof = hipRoof(ringOV, party, gTop);
    if (!roof) return null;
    return { roof, frags: cutStrips(roof.frags, rc, ringOV, party.map((p, i) => (p ? 1 : offs[i]))), ringOV, offs, party };
  }

  function tileRoof(b, outer0, h, col, key, holes0 = [], target = null, capY = Infinity, skip = new Set()) {
    if (outer0.length > 400 || outer0.length < 3) return false;
    const a = Math.abs(signedArea(outer0));
    if (a < 12) return false;
    // la teulada no segueix els entrants petits de la planta (balcons, brancals): el ràfec els tapa
    // (i treu esglaons i entrants de menys d'1 m)
    const outer = dejog(simplifyRing(outer0, 0.3), 1.0);
    if (outer.length > 120) return false;
    surf = []; tinyN = 0;
    const n = outer.length, ob = obbOf(outer);
    if (!ob) return false;
    // costats mitgers: el que hi ha just a fora és un veí igual d'alt o més
    const partyOf = (rg) => {
      const nb = [], sgn = Math.sign(signedArea(rg));
      const pt = rg.map((A, i) => {
        const B = rg[(i + 1) % rg.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const nx = (-(B[1] - A[1]) / L) * sgn, nz = ((B[0] - A[0]) / L) * sgn; // cap a dins
        let k = 0, lo = 1e9;
        for (const t of [0.2, 0.5, 0.8]) { const nh = neighbourH([A[0] + (B[0] - A[0]) * t - nx * 0.8, A[1] + (B[1] - A[1]) * t - nz * 0.8], b); if (nh >= h - 0.6) k++; lo = Math.min(lo, nh); }
        nb.push(lo);
        return k >= 2;
      });
      return { party: pt, nbH: nb };
    };
    const { party, nbH } = partyOf(outer);
    const holes = holes0.map((r) => simplifyRing(r, 0.3)).filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 1);
    // un forat amb un altre edifici a dins no és un pati: aquesta teulada no es fa (es queda la coberta plana)
    if (holes0.some((hh) => { const c = centroid(hh); return insideRing(c, hh) && hAt(c, b) >= 0; })) { stats.roofHoleBld = (stats.roofHoleBld || 0) + 1; return false; }
    if (party.every(Boolean)) return false;
    const offs = eaveOffsets(b, outer, OV).map((d, i) => (party[i] ? 0 : d));
    // cap teulada no pot pujar per sobre del ràfec d'un volum més alt que la toca (ni d'un cos més alt de la casa)
    let hiNb = capY;
    outer.forEach((A, i) => {
      const B = outer[(i + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, sg2 = Math.sign(signedArea(outer));
      const ox = ((B[1] - A[1]) / L) * sg2, oz = (-(B[0] - A[0]) / L) * sg2;
      for (const t of [0.2, 0.5, 0.8]) { const hn = hAt([A[0] + (B[0] - A[0]) * t + ox * 0.5, A[1] + (B[1] - A[1]) * t + oz * 0.5], b); if (hn > h + 1) hiNb = Math.min(hiNb, hn); }
    });
    const base = h - OV * S, gTop = Math.max(OV + 0.6, Math.min(RISE / S + OV, (hiNb - 0.15 - base) / S));
    // la superfície de la teulada va a b_* (target: es veu també de lluny); careners, xemeneies i finestres a r_*
    const m = target || meshOf(centroid(outer)), mr = meshOf(centroid(outer));
    const i0 = m.i.length;
    // (per desfer una teulada que no passa la revisió i provar la següent manera de fer-la)
    const snap = [m.p.length, m.c.length, m.i.length, mr.p.length, mr.c.length, mr.i.length];
    const undo = () => { m.p.length = snap[0]; m.c.length = snap[1]; m.i.length = snap[2]; mr.p.length = snap[3]; mr.c.length = snap[4]; mr.i.length = snap[5]; };
    let used = null;
    const cc = [0, Math.max(0, col[1] - 50), col[2]];
    const gOf = (roof, k, dy = 0) => { const g = roof.PL[k].g; return (p) => g[0] * p[0] + g[1] * p[1] + g[2] + dy; };
    let furn = null;

    // una coberta feta sobre una planta aproximada (rectangle orientat, planta sense esglaons) es retalla a la planta
    // real amb el ràfec; on la teulada queda tallada per sobre de la paret, la paret puja fins a la teulada
    const clipEmit = (rf) => {
      const clip = insetRing(outer, offs.map((d) => -d)) || outer;
      const fl = [];
      for (const p of clip) fl.push(p[0], p[1]);
      const tri = earcut(fl), frags = [];
      for (const f of rf.frags) for (let t = 0; t < tri.length; t += 3) {
        const T = [clip[tri[t]], clip[tri[t + 1]], clip[tri[t + 2]]], st = Math.sign(signedArea(T));
        let q = f.poly;
        for (let k = 0; k < 3 && q; k++) { const A = T[k], B = T[(k + 1) % 3]; q = clipHP(q, norm3([-(B[1] - A[1]) * st, (B[0] - A[0]) * st, ((B[1] - A[1]) * A[0] - (B[0] - A[0]) * A[1]) * st])); }
        if (q) frags.push({ pl: f.pl, poly: q });
      }
      if (!frags.length) return null;
      const H = (p) => base + S * rf.G(p);
      // si la planta no omple el rectangle (entrants, plantes en L), la teulada retallada queda penjada i caldria una
      // paret que pugés fins a la teulada: es veu com una paret trencada al mig de la coberta. No es fa: es passa
      // a l'esquelet sobre la planta real, que hi posa aiguavessos i llimes de debò.
      let wallMax = 0;
      for (let i = 0; i < clip.length; i++) {
        const A = clip[i], B = clip[(i + 1) % clip.length];
        if (party[i]) continue; // una mitgera amb hastial no és una paret trencada
        for (const t of [0, 0.25, 0.5, 0.75]) wallMax = Math.max(wallMax, H([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]) - h);
      }
      if (wallMax > 0.6) { stats.clipWall = (stats.clipWall || 0) + 1; return null; }
      const f2 = facesOf(frags);
      const vk = emitFaces(m, f2.faces, H, col);
      const pts = f2.faces.flatMap((f) => f.outer);
      for (let i = 0; i < clip.length; i++) profileWall(m, vk, clip[i], clip[(i + 1) % clip.length], pts, h - 0.2, col);
      capNet(mr, rf.ridges.filter((r) => [r.a, r.b].every((p) => insideRing(p, clip))).map((r) => ({ ...r, hi: gOf(rf, r.fi), hj: gOf(rf, r.fj) })), H, cc);
      return { H, face: () => -1 };
    };
    // quatre aigües sobre el rectangle orientat, retallat a la planta (amb ràfec on toca i frontó on hi ha un veí
    // igual d'alt); on la planta no omple el rectangle, la paret puja fins a la teulada
    const obbHip = () => {
      const { ux, uz, cx, cz, L, W } = ob;
      const rc = rect(cx, cz, ux, uz, L, W), sg = Math.sign(signedArea(rc));
      const pty = rc.map((A, i) => {
        const B = rc[(i + 1) % 4], l = Math.hypot(B[0] - A[0], B[1] - A[1]), ox = ((B[1] - A[1]) / l) * sg, oz = (-(B[0] - A[0]) / l) * sg;
        let k = 0;
        for (const t of [0.2, 0.5, 0.8]) if (neighbourH([A[0] + (B[0] - A[0]) * t + ox * 0.5, A[1] + (B[1] - A[1]) * t + oz * 0.5], b) >= h - 0.6) k++;
        return k >= 2;
      });
      if (pty.every(Boolean)) return null;
      const pt = hipRect(b, rc, gTop, pty);
      return pt && clipEmit(pt.roof);
    };
    // amb patis: només l'esquelet de CGAL (sense ràfec als patis); si no surt, es queda la coberta plana
    if (holes.length) {
      const ringOV = insetRing(outer, party.map((p) => (p ? 0 : -OV)));
      const roof = ringOV && cgalRoof(ringOV, party, gTop, holes);
      if (!roof) return false;
      const F = facesOf(cutStrips(roof.frags, outer, ringOV, party.map((p, i) => (p ? 1 : offs[i]))));
      if (validate(roof, F.failed ? roof.faces : F.faces, false, ringOV, party)) return false;
      const Hq = (p) => base + S * roof.G(p);
      const vk = emitFaces(m, F.faces, Hq, col);
      fascia(m, vk, ringOV, party.map((p, i) => (p ? 0 : offs[i])), col);
      capNet(mr, roof.ridges.map((r) => ({ ...r, hi: gOf(roof, r.fi), hj: gOf(roof, r.fj) })), Hq, cc);
      const dH = checkRoof(b, m, surf, outer0, holes0, h, target ? h - 0.3 : h);
      if (badRoof(dH)) { undo(); stats.roofHoleBad = (stats.roofHoleBad || 0) + 1; return false; }
      countChk(dH);
      stats.roofSkelHoles = (stats.roofSkelHoles || 0) + 1;
      stats.tHip += (m.i.length - i0) / 3;
      stats.hip++;
      return true;
    }
    // (0) planta que omple gairebé tot el seu rectangle orientat: una sola teulada a quatre aigües sobre el rectangle
    const fill = Math.abs(signedArea(outer)) / (ob.L * ob.W);
    if (fill >= 0.85 && !skip.has('roofObb85') && (furn = obbHip())) used = 'roofObb85';
    // (0b) planta amb esglaons de més d'1 m (fileres de cases esglaonades): l'esquelet es fa sobre la planta sense
    // esglaons de menys d'1,8 m i es retalla a la planta real; així no surt un piramidó a cada esglaó
    if (!furn && !skip.has('roofSkelCoarse')) {
      const coarse = dejog(outer, 1.8);
      if (coarse.length < outer.length) {
        const pc = partyOf(coarse);
        const rc = !pc.party.every(Boolean) && insetRing(coarse, pc.party.map((p) => (p ? 0 : -OV)));
        const rf = rc && cgalRoof(rc, pc.party, gTop);
        if (rf && !validate(rf, rf.faces, false, rc, pc.party) && (furn = clipEmit(rf))) used = 'roofSkelCoarse';
      }
    }
    // (1) aiguavessos per a tota la planta (amb frontons als costats mitgers)
    const ringOV = insetRing(outer, party.map((p) => (p ? 0 : -OV)));
    const roof = !furn && !skip.has('roofSkel') && ringOV && cgalRoof(ringOV, party, gTop);
    let why = skip.has('roofSkel') ? 'revisió' : ringOV ? (roof ? null : 'CGAL') : 'ràfec';
    let F = null;
    if (roof) {
      F = facesOf(cutStrips(roof.frags, outer, ringOV, party.map((p, i) => (p ? 1 : offs[i]))));
      // (si les peces no es deixen fusionar, es validen les cares de CGAL tal com surten i es dibuixen les peces)
      why = validate(roof, F.failed && roof.faces ? roof.faces : F.faces, F.failed && !roof.faces, ringOV, party);
    }
    if (furn) { /* ja comptada */ }
    else if (!why) {
      const Hq = (p) => base + S * roof.G(p);
      const vk = emitFaces(m, F.faces, Hq, col);
      fascia(m, vk, ringOV, party.map((p, i) => (p ? 0 : offs[i])), col);
      const pts = F.faces.flatMap((f) => f.outer);
      for (let i = 0; i < ringOV.length; i++) if (party[i] && nbH[i] < h + RISE + 0.2) profileWall(m, vk, ringOV[i], ringOV[(i + 1) % ringOV.length], pts, h - 0.3, col);
      capNet(mr, roof.ridges.map((r) => ({ ...r, hi: gOf(roof, r.fi), hj: gOf(roof, r.fj) })), Hq, cc);
      furn = { H: Hq, face: (p) => roof.owner(p), up: (f) => [roof.PL[f].g[0], roof.PL[f].g[1]] };
      used = 'roofSkel';
    } else {
      if (!skip.size) stats.skelBad[why] = (stats.skelBad[why] || 0) + 1;
      // (2) quatre aigües sobre el rectangle orientat, si la planta l'omple prou; (3) si no, rectangles
      if (fill >= 0.55 && !skip.has('roofObb') && (furn = obbHip())) used = 'roofObb';
      const rects = furn || skip.has('roofRect') ? null : rectCover(outer);
      let parts = null;
      if (rects && rects.length && rects.every((rc) => Math.min(Math.hypot(rc[1][0] - rc[0][0], rc[1][1] - rc[0][1]), Math.hypot(rc[2][0] - rc[1][0], rc[2][1] - rc[1][1])) >= 0.9)) {
        // carener comú a l'alçada del cos principal (el primer, el més gran): els cossos iguals o més amples hi
        // arriben i s'hi ajunten; els més estrets queden per sota amb el seu
        const rw = (rc) => Math.min(Math.hypot(rc[1][0] - rc[0][0], rc[1][1] - rc[0][1]), Math.hypot(rc[2][0] - rc[1][0], rc[2][1] - rc[1][1]));
        const gT = Math.min(gTop, rw(rects[0]) / 2 + OV);
        parts = rects.map((rc) => {
          // costat amb frontó: a fora hi ha la resta de la planta, o un veí igual d'alt
          const pty = rc.map((A, i) => {
            const B = rc[(i + 1) % 4], L = Math.hypot(B[0] - A[0], B[1] - A[1]), sg = Math.sign(signedArea(rc));
            const ox = ((B[1] - A[1]) / L) * sg, oz = (-(B[0] - A[0]) / L) * sg;
            let k = 0;
            for (const t of [0.2, 0.5, 0.8]) { const p = [A[0] + (B[0] - A[0]) * t + ox * 0.3, A[1] + (B[1] - A[1]) * t + oz * 0.3]; if (insideRing(p, outer) || neighbourH(p, b) >= h - 0.6) k++; }
            return k >= 2;
          });
          return pty.every(Boolean) ? null : hipRect(b, rc, gT, pty);
        });
      }
      if (parts && parts.every(Boolean)) {
        const Hs = [];
        parts.forEach((pt) => {
          const H = (p) => base + S * pt.roof.G(p);
          const f2 = facesOf(pt.frags);
          const vk = emitFaces(m, f2.faces, H, col);
          fascia(m, vk, pt.ringOV, pt.offs, col);
          const pts = f2.faces.flatMap((f) => f.outer);
          for (let i = 0; i < 4; i++) if (pt.party[i]) profileWall(m, vk, pt.ringOV[i], pt.ringOV[(i + 1) % 4], pts, h - 0.3, col);
          capNet(mr, pt.roof.ridges.map((r) => ({ ...r, hi: gOf(pt.roof, r.fi), hj: gOf(pt.roof, r.fj) })), H, cc);
          Hs.push([pt.ringOV, H]);
        });
        furn = { H: (p) => Hs.reduce((y, [r, H]) => (insideRing(p, r) ? Math.max(y, H(p)) : y), h), face: () => -1 };
        used = 'roofRect';
      }
      if (!furn && fill >= 0.4 && !skip.has('roofObbLow') && (furn = obbHip())) used = 'roofObbLow';
      if (!furn) {
        // (4) llosa baixa de teula amb una franja inclinada de ~1 m al llarg del ràfec
        const ringE = insetRing(outer, offs.map((d) => -d)) || outer;
        let d = 1.0, inner = null;
        for (; d >= 0.45 && !inner; d /= 2) inner = insetRing(outer, d);
        d *= 2;
        const yE = (i) => h - S * Math.min(offs[i], offs[(i - 1 + n) % n]);
        if (inner && ringE.length === n) {
          const yT = h + S * d;
          const o = m.p.length / 3;
          for (let i = 0; i < n; i++) { vtx(m, ringE[i][0], yE(i), ringE[i][1], col, 255); vtx(m, inner[i][0], yT, inner[i][1], col, 255); }
          for (let i = 0; i < n; i++) { const a0 = o + i * 2, a1 = o + ((i + 1) % n) * 2; m.i.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1); }
          const fl = [];
          for (const p of inner) fl.push(p[0], p[1]);
          const t = earcut(fl);
          for (let k = 0; k < t.length; k += 3) m.i.push(o + t[k] * 2 + 1, o + t[k + 1] * 2 + 1, o + t[k + 2] * 2 + 1);
          furn = { H: (p) => (insideRing(p, inner) ? yT : h), face: () => -1 };
        } else {
          const fl = [], o = m.p.length / 3;
          for (const p of ringE) { fl.push(p[0], p[1]); vtx(m, p[0], h + 0.05, p[1], col, 255); }
          const t = earcut(fl);
          for (let k = 0; k < t.length; k += 3) m.i.push(o + t[k], o + t[k + 1], o + t[k + 2]);
          furn = { H: () => h + 0.05, face: () => -1 };
        }
        used = 'roofSlab';
      }
    }
    stats.tHip += (m.i.length - i0) / 3;
    // per als detalls: planta original reduïda (no tocar el ràfec)
    const foot = insetRing(outer0, 0.15) || outer0;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of outer0) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    tileFurniture(mr, b, key, { ...furn, up: furn.up || (() => [0, 0]), foot, bb: [x0, z0, x1, z1], ux: ob.ux, uz: ob.uz }, a, col);
    const d = checkRoof(b, m, surf, outer0, holes0, h, target ? h - 0.3 : h);
    if (badRoof(d) && used !== 'roofSlab') { undo(); return tileRoof(b, outer0, h, col, key, holes0, target, capY, new Set([...skip, used])); }
    countChk(d);
    stats[used] = (stats[used] || 0) + 1;
    if (skip.size) stats.reintents = (stats.reintents || 0) + 1;
    stats.hip++;
    return true;
  }

  // ---------- piscines en 3D (sobre la piscina plana de flat.bin, que queda per a la vista de lluny) ----------
  // tipus 7 = aigua (a 5 cm; b = 0 poc fondo → 255 fondo al llarg de l'eix llarg), tipus 8 = coronament de pedra
  // de 30 cm (a 32 cm) amb la paret interior fins a l'aigua i el cantell exterior fins a terra. Tot dins del polígon.
  function pool(r0) {
    const r = r0;
    if (r.length < 3 || Math.abs(signedArea(r)) < 3) return;
    if (r.some((p) => neighbourH(p, null) >= 0)) return; // (dins d'un edifici: coberta)
    // coronament de 30 cm exactes cap a dins (desplaçament de Clipper, cantonades en mitra): qualsevol forma
    const ins = offsetRing(r, -0.3);
    if (ins.length !== 1 || ins[0].holes.length) return;
    const inner = ins[0].outer;
    const c = centroid(r), R = rng('pool' + c[0].toFixed(1) + '_' + c[1].toFixed(1));
    const m = meshOf(c), g = Math.floor(R() * 255);
    const ob = obbOf(r), sd = R() < 0.5 ? 1 : -1;
    const deep = (p) => { const t = ((p[0] - ob.cx) * ob.ux + (p[1] - ob.cz) * ob.uz) / Math.max(ob.L, 0.1); return Math.round(Math.min(1, Math.max(0, 0.5 + sd * t)) * 255); };
    const YW = 0.05, YC = 0.32, cp = [8, g, 0];
    // paret vertical al llarg d'un anell (y0 → y1)
    const wall = (ring, y0, y1, a0, a1) => {
      const o = m.p.length / 3, n = ring.length;
      for (const p of ring) { vtx(m, p[0], y0, p[1], cp, a0); vtx(m, p[0], y1, p[1], cp, a1); }
      for (let i = 0; i < n; i++) { const a = o + i * 2, b2 = o + ((i + 1) % n) * 2; m.i.push(a, b2, a + 1, a + 1, b2, b2 + 1); }
    };
    wall(r, 0, YC, 0, 255);          // cantell exterior, de terra a dalt
    wall(inner, YW, YC, 0, 255);     // paret interior, de l'aigua a dalt
    // dalt del coronament: l'anell entre la vora i l'interior
    { const o = m.p.length / 3, fl = [];
      for (const p of [...r, ...inner]) { fl.push(p[0], p[1]); vtx(m, p[0], YC, p[1], cp, 255); }
      const t = earcut(fl, [r.length]);
      for (let k = 0; k < t.length; k += 3) m.i.push(o + t[k], o + t[k + 1], o + t[k + 2]); }
    const w = m.p.length / 3, fl = [];
    for (const p of inner) { fl.push(p[0], p[1]); vtx(m, p[0], YW, p[1], [7, g, deep(p)], 255); }
    const t = earcut(fl);
    for (let k = 0; k < t.length; k += 3) m.i.push(w + t[k], w + t[k + 1], w + t[k + 2]);
    stats.pool = (stats.pool || 0) + 1;
    stats.tPool = (stats.tPool || 0) + r.length * 2 + inner.length * 2 + t.length / 3;
  }

  // ---------- quadrilàters a quatre aigües (la teulada és a b_*) ----------
  // T: 4 cantonades de dalt de paret (tal com s'han guardat), R0, R1: extrems del carener; tris: triangles de la teulada
  function quadRoof(b, T, R0, R1, tris, col, key, area) {
    const m = meshOf(centroid(T.map((p) => [p[0], p[2]])));
    const tr = tris.map((t) => t.map((p) => p));
    // alçada sobre la teulada: interpolació al triangle que conté el punt (o el pla més baix si cau fora)
    const planes = tr.map(([a, b2, c]) => {
      const ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      return Math.abs(ny) < 1e-9 ? null : { a, nx, ny, nz };
    });
    const inTri = (p, [a, b2, c]) => {
      const d1 = (p[0] - b2[0]) * (a[2] - b2[2]) - (a[0] - b2[0]) * (p[1] - b2[2]);
      const d2 = (p[0] - c[0]) * (b2[2] - c[2]) - (b2[0] - c[0]) * (p[1] - c[2]);
      const d3 = (p[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (p[1] - a[2]);
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    };
    const yOn = (pl, p) => pl.a[1] - (pl.nx * (p[0] - pl.a[0]) + pl.nz * (p[1] - pl.a[2])) / pl.ny;
    const face = (p) => { for (let k = 0; k < tr.length; k++) if (planes[k] && inTri(p, tr[k])) return k; return -1; };
    const H = (p) => { const f = face(p); if (f >= 0) return yOn(planes[f], p); let y = 1e9; for (const pl of planes) if (pl) y = Math.min(y, yOn(pl, p)); return y; };
    const cc = [0, Math.max(0, col[1] - 50), col[2]];
    const r0 = [R0[0], R0[2]], r1 = [R1[0], R1[2]];
    // carener (cares 0 i 2) i aiguafons de cada cantonada fins a l'extrem del carener (T0, T3 → R0; T1, T2 → R1)
    // cares: 0 vessant T0T1, 1 cap T1T2, 2 vessant T2T3, 3 cap T3T0 (amb el seu triangle representatiu)
    const fh = (f) => { const pl = planes[[0, 2, 3, 5][f]]; return (p) => (pl ? yOn(pl, p) : 0); };
    const xz = (p) => [p[0], p[2]];
    const cr = [[r0, r1, 0, 2], [xz(T[0]), r0, 0, 3], [xz(T[1]), r1, 0, 1], [xz(T[2]), r1, 1, 2], [xz(T[3]), r0, 2, 3]];
    capNet(m, cr.map(([a, b2, fi, fj]) => ({ a, b: b2, fi, fj, hi: fh(fi), hj: fh(fj) })), H, cc);
    const foot = T.map((p) => [p[0], p[2]]);
    const f2 = insetRing(foot, 0.1) || foot;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of foot) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    const ax = r1[0] - r0[0], az = r1[1] - r0[1], al = Math.hypot(ax, az);
    const ob = obbOf(foot);
    const ux = al > 0.3 ? ax / al : ob.ux, uz = al > 0.3 ? az / al : ob.uz;
    // direcció de pujada de cada triangle: gradient del pla
    const up = (f) => { const pl = planes[f]; const gx = -pl.nx / pl.ny, gz = -pl.nz / pl.ny, l = Math.hypot(gx, gz) || 1; return [gx / l, gz / l]; };
    // els dos triangles de cada vessant llarg compten com una sola cara
    const faceId = (p) => { const f = face(p); return f < 0 ? -1 : [0, 0, 1, 2, 2, 3][f]; };
    tileFurniture(m, b, key, { H, foot: f2, bb: [x0, z0, x1, z1], ux, uz, face: faceId, up: (f) => up([0, 2, 3, 5][f]) }, area, col);
    stats.quad++;
  }

  // ---------- terrats i naus ----------
  // outer, holes: planta; h: cota del terrat; PT: gruix de l'ampit (0 si no n'hi ha); boxes: volums de coberta de b_*
  function flatRoof(b, outer, holes, h, PT, boxes, kind, area, key) {
    if (area < 30) return;
    const m = meshOf(centroid(outer));
    const R = rng(key + 'f'), i0 = m.i.length;
    try { return flatF(); } finally { stats.tFlat += (m.i.length - i0) / 3; }
    function flatF() {
    const placed = boxes.map((r) => r);
    const n = outer.length, sgn = Math.sign(signedArea(outer));
    const rings = [outer, ...holes];
    const allPts = rings.flat();
    const clear = (r, mg, mgItems = 0.35) => {
      const c = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
      const grow = (d) => r.map((p) => { const dx = p[0] - c[0], dz = p[1] - c[1], l = Math.hypot(dx, dz) || 1; return [p[0] + (dx / l) * d * 1.41, p[1] + (dz / l) * d * 1.41]; });
      const ex = grow(mg);
      const probe = [...ex, ...ex.map((p, k) => { const q = ex[(k + 1) % 4]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; })];
      if (!probe.every((p) => insideRing(p, outer) && !holes.some((hh) => insideRing(p, hh)))) return false;
      if (allPts.some((p) => insideRing(p, ex))) return false;
      const ei = grow(mgItems);
      return !placed.some((q) => convexHit(q, ei));
    };
    const ob = obbOf(outer);
    if (!ob) return;
    const { ux, uz } = ob;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of outer) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
    const randIn = () => [x0 + R() * (x1 - x0), z0 + R() * (z1 - z0)];
    const edges = [];
    let perim = 0;
    for (const r of rings) {
      const inner = r !== outer, s2 = Math.sign(signedArea(r));
      for (let i = 0; i < r.length; i++) {
        const A = r[i], B = r[(i + 1) % r.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (L < 2.5) continue;
        const eu = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
        // normal cap al terrat: cap a dins de l'anell exterior, cap a fora dels patis
        const s = inner ? -s2 : s2;
        edges.push({ A, L, eu, en: [-eu[1] * s, eu[0] * s], c0: perim });
        perim += L;
      }
    }
    const pickEdge = () => { const t = R() * perim; return edges.find((e) => t >= e.c0 && t < e.c0 + e.L) || edges[edges.length - 1]; };
    const mgEdge = PT + 0.3;
    const res = b.use === 1 || b.use === 0;
    const big = kind === 'metal' || (!res && area > 400);
    const vary = (k) => [k, Math.floor(R() * 255), b.use];

    // aparells al llarg d'un costat (darrere tocant a l'ampit): retorna quants n'ha posat
    const alongEdge = (k, w, d, gap, make) => {
      if (!edges.length) return 0;
      const e = pickEdge();
      const span = (k - 1) * (w + gap);
      if (e.L < span + w + 1) k = Math.max(1, Math.floor((e.L - 1) / (w + gap)));
      const t0 = (e.L - (k - 1) * (w + gap)) * (0.1 + R() * 0.8);
      const off = mgEdge + 0.15 + d / 2;
      let got = 0;
      for (let i = 0; i < k; i++) {
        const t = t0 + i * (w + gap);
        if (t < w / 2 + 0.5 || t > e.L - w / 2 - 0.5) continue;
        const c = [e.A[0] + e.eu[0] * t + e.en[0] * off, e.A[1] + e.eu[1] * t + e.en[1] * off];
        const r = rect(c[0], c[1], e.eu[0], e.eu[1], w, d);
        if (!clear(r, 0.15, 0.12)) continue;
        make(r, c, e);
        placed.push(r);
        got++;
      }
      return got;
    };
    const anywhere = (w, d, mg, make, tries = 10) => {
      for (let t = 0; t < tries; t++) {
        const c = randIn(), r = rect(c[0], c[1], ux, uz, w, d);
        if (!clear(r, mg)) continue;
        make(r, c);
        placed.push(r);
        return true;
      }
      return false;
    };

    if (kind === 'metal') {
      // nau: carener al llarg de l'eix llarg i franges de lluernes (plaques translúcides) cada ~6 m
      const { cx, cz, L, W } = ob;
      const px = -uz, pz = ux;
      const inSafe = (p, mg) => insideRing(p, outer) && !holes.some((hh) => insideRing(p, hh)) && rings.every((r) => r.every((q, i) => segDist2(p, q, r[(i + 1) % r.length]) > mg * mg));
      const runs = (o, du, a0, a1, mg, step = 0.5) => {
        const out = []; let s = null;
        for (let t = a0; t <= a1 + 1e-6; t += step) {
          const p = [o[0] + du[0] * t, o[1] + du[1] * t];
          if (inSafe(p, mg)) { if (s === null) s = t; } else if (s !== null) { if (t - step - s > 1) out.push([s, t - step]); s = null; }
        }
        if (s !== null && a1 - s > 1) out.push([s, a1]);
        return out;
      };
      if (W >= 8 && L >= 10) {
        stats.nave++;
        const mc = [3, 235, b.use];
        for (const [t0, t1] of runs([cx, cz], [ux, uz], -L / 2, L / 2, 1.0)) {
          const a = [cx + ux * t0, cz + uz * t0], c = [cx + ux * t1, cz + uz * t1];
          ridgeCap(m, a, c, () => h, mc);
          placed.push(rect((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, ux, uz, t1 - t0, 0.6));
        }
        if (R() < 0.8) {
          const sp = 5 + Math.floor(R() * 3) * 0.5, sw = 1.1;
          const nS = Math.floor((L - 4) / sp);
          for (let k = 0; k < nS; k++) {
            const t = -((nS - 1) * sp) / 2 + k * sp;
            const o = [cx + ux * t, cz + uz * t];
            for (const sd of [-1, 1]) for (const [v0, v1] of runs(o, [px * sd, pz * sd], 0.8, W / 2, 1.2)) {
              const a = [o[0] + px * sd * v0, o[1] + pz * sd * v0], c = [o[0] + px * sd * v1, o[1] + pz * sd * v1];
              const r = rect((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, px, pz, v1 - v0, sw);
              if (r.some((q) => !insideRing(q, outer))) continue;
              const o2 = m.p.length / 3, g = [2, 200 + Math.floor(R() * 55), b.use];
              for (const q of r) vtx(m, q[0], h + 0.035, q[1], g, 255);
              m.i.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3);
              placed.push(r);
              stats.strip++;
            }
          }
        }
      }
    }

    // nombre d'elements segons la superfície: més als blocs de pisos
    const per = res ? 60 : big ? 110 : 90;
    let budget = Math.max(1, Math.round(area / per));
    if (big) {
      // màquines de clima (equips compactes) i extractors
      const nH = Math.max(1, Math.round(area / 260));
      for (let k = 0; k < nH && budget > 0; k++) {
        const w = 1.3 + R() * 1.3, d = 1.1 + R() * 0.5, hh = 0.9 + R() * 0.5;
        if (anywhere(w, d, 1.0, (r) => prism(m, r, h, h + hh, vary(3), 50))) { budget--; stats.hvac++; }
      }
      const nF = Math.round(area / 320);
      for (let k = 0; k < nF && budget > 0; k++) {
        if (anywhere(0.75, 0.75, 0.8, (r, c) => prism(m, circle(c[0], c[1], 0.37, 6), h, h + 0.45 + R() * 0.3, vary(3), 60))) { budget--; stats.fan++; }
      }
    }
    // lluerna sobre l'escala
    if (area > 70 && R() < (res ? 0.45 : 0.3)) {
      const s = 0.92 + Math.floor(R() * 3) * 0.18;
      if (anywhere(s, s, 0.6, (r) => prism(m, r, h, h + 0.3 + R() * 0.15, [4, 120, b.use], 90, true, [3, Math.floor(R() * 50), b.use]))) { budget--; stats.sky++; }
    }
    // dipòsits d'aigua (blocs de pisos)
    if (res && b.floors >= 3 && R() < 0.55) {
      const k = R() < 0.6 ? 1 : 2;
      for (let i = 0; i < k; i++) {
        const rr = 0.46 + R() * 0.12, hh = 1.0 + R() * 0.35;
        if (anywhere(rr * 2, rr * 2, 0.5, (r, c) => prism(m, circle(c[0], c[1], rr, 8, R()), h, h + hh, vary(4), 60))) { budget--; stats.tank++; }
      }
    }
    // antena parabòlica, mirant al sud i enlairada
    if (res && b.floors >= 3 && R() < 0.3) {
      alongEdge(1, 0.9, 0.9, 0.3, (r, c) => {
        prism(m, rect(c[0], c[1], ux, uz, 0.37, 0.37), h, h + 0.75, [4, 90, b.use], 80);
        const cy = h + 1.0, o = m.p.length / 3, g = [4, 230, b.use];
        vtx(m, c[0], cy, c[1], g, 255);
        for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2, ca = Math.cos(a) * 0.42, sa = Math.sin(a) * 0.42; vtx(m, c[0] + ca, cy + sa * 0.64, c[1] - sa * 0.77, g, 255); }
        for (let k = 0; k < 8; k++) m.i.push(o, o + 1 + k, o + 1 + ((k + 1) % 8));
        stats.dish++;
      });
      budget--;
    }
    // aparells d'aire condicionat en grups arran de l'ampit (el que més es veu als terrats)
    let nAC = Math.round(budget * (res ? 0.6 : 0.45));
    while (nAC > 0) {
      const k = Math.min(nAC, res ? 2 + Math.floor(R() * 4) : 1 + Math.floor(R() * 3));
      const hh = 0.6 + R() * 0.12, w = R() < 0.7 ? 0.92 : 1.1, g = vary(3);
      const got = alongEdge(k, w, 0.46, 0.2, (r) => prism(m, r, h + 0.06, h + hh, g, 40));
      stats.ac += got;
      nAC -= k;
      budget -= got;
      if (!got && R() < 0.4) break;
    }
    // xemeneies de ventilació (shunts), sovint en parelles
    let nV = Math.max(0, budget);
    for (let t = 0; t < 30 && nV > 0; t++) {
      const hh = 0.9 + R() * 0.6, w = 0.46, d = R() < 0.5 ? 0.55 : 0.73, g = vary(4);
      const make = (r) => {
        prism(m, r, h, h + hh, g, 70, false);
        const c = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
        prism(m, rect(c[0], c[1], ux, uz, w + 0.2, d + 0.2), h + hh, h + hh + 0.08, null, 0, true, g, false);
        stats.vent++;
      };
      if (anywhere(w, d, 0.5, (r, c) => {
        make(r);
        if (R() < 0.5) { const r2 = rect(c[0] + ux * 0.75, c[1] + uz * 0.75, ux, uz, w, d); if (clear(r2, 0.5, 0.1)) { make(r2); placed.push(r2); nV--; } }
      }, 3)) nV--;
    }
  }
  }

  // ---------- tanques de parcel·la (scripts/parcels.mjs) ----------
  // Mur (kind 5, color de façana) o bardissa (kind 6, fullatge) al llarg d'una polilínia: prisma de secció trapezial
  // (base t, dalt t·top), alçada H per punt. Després de quantitzar (pas de 18 cm) el gruix mai queda a zero.
  function fence(line, H, t, kind, v, top = 1) {
    const n = line.length;
    if (n < 2) return;
    const m = meshOf(line[n >> 1]), col = [kind, v, 1], o = m.p.length / 3, i0 = m.i.length;
    const aBot = kind === 6 ? 90 : 60;
    for (let i = 0; i < n; i++) {
      const a = line[Math.max(i - 1, 0)], b = line[i], c = line[Math.min(i + 1, n - 1)];
      let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
      const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
      d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
      if (i === 0) d1 = d2; if (i === n - 1) d2 = d1;
      let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      const mi = 1 / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
      const h = Array.isArray(H) ? H[i] : H;
      for (const [w, y, al] of [[t / 2, 0, aBot], [(t * top) / 2, h, 255]]) {
        const L = [qv(b[0] + nx * w * mi), qv(b[1] + nz * w * mi)], R = [qv(b[0] - nx * w * mi), qv(b[1] - nz * w * mi)];
        // gruix quantitzat massa prim: s'obre un pas cap a fora en l'eix dominant de la normal
        const pw = ((L[0] - R[0]) * nx + (L[1] - R[1]) * nz) / Q;
        if (pw < Math.min(w * 2, 0.3) * 0.6) { const ax = Math.abs(nx) > Math.abs(nz) ? 0 : 1, sg = Math.sign(ax ? nz : nx) || 1; L[ax] += sg; R[ax] -= sg; }
        m.p.push(L[0], qy(y), L[1], R[0], qy(y), R[1]);
        m.c.push(...col, al, ...col, al);
        m.maxY = Math.max(m.maxY, y);
      }
    }
    // vèrtexs per punt: 0 base esq., 1 base dreta, 2 dalt esq., 3 dalt dreta
    for (let i = 0; i + 1 < n; i++) {
      const A = o + i * 4, B = A + 4;
      m.i.push(A, B, A + 2, A + 2, B, B + 2); // cara esquerra
      m.i.push(A + 1, A + 3, B + 1, B + 1, A + 3, B + 3); // cara dreta
      m.i.push(A + 2, B + 2, A + 3, A + 3, B + 2, B + 3); // dalt
    }
    for (const [A, s] of [[o, 1], [o + (n - 1) * 4, -1]]) { if (s > 0) m.i.push(A, A + 2, A + 1, A + 1, A + 2, A + 3); else m.i.push(A, A + 1, A + 2, A + 2, A + 1, A + 3); }
    stats.tFence = (stats.tFence || 0) + (m.i.length - i0) / 3;
    stats[kind === 6 ? 'hedge' : 'wall'] = (stats[kind === 6 ? 'hedge' : 'wall'] || 0) + 1;
  }

  // ---------- escriptura ----------
  async function write(fs, OUT, MeshoptEncoder) {
    // com packMesh de build-map, però amb el còdec de vèrtexs v1 al nivell màxim (fitxers més petits)
    const packMesh = (vbytes, stride, idx) => {
      let nv = vbytes.length / stride;
      const indices = Uint32Array.from(idx);
      const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, true);
      const out = new Uint8Array(unique * stride);
      for (let i = 0; i < nv; i++) if (remap[i] !== 0xffffffff) out.set(vbytes.subarray(i * stride, (i + 1) * stride), remap[i] * stride);
      nv = unique;
      const ve = MeshoptEncoder.encodeVertexBufferLevel(out, nv, stride, 3, 1);
      const ie = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(indices.buffer), indices.length, 4);
      const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc((4 - (b.length % 4)) % 4)]);
      return Buffer.concat([Buffer.from(new Uint32Array([nv, indices.length, stride, ve.length, ie.length]).buffer), pad(ve), pad(ie)]);
    };
    const meta = [];
    let bytes = 0, tris = 0;
    for (const f of (await fs.readdir(OUT)).filter((f) => /^r_\d+_\d+\.bin$/.test(f))) await fs.unlink(OUT + f);
    for (const [k, ch] of [...chunks.entries()].sort((a, b) => a[0] - b[0])) {
      const nv = ch.p.length / 3;
      if (!nv || !ch.i.length) continue;
      const v = new Uint8Array(nv * 12), dv = new DataView(v.buffer);
      for (let i = 0; i < nv; i++) {
        dv.setUint16(i * 12, ch.p[i * 3] & 0xffff, true); dv.setUint16(i * 12 + 2, ch.p[i * 3 + 1], true); dv.setUint16(i * 12 + 4, ch.p[i * 3 + 2] & 0xffff, true);
        for (let j = 0; j < 4; j++) v[i * 12 + 6 + j] = ch.c[i * 4 + j];
        v[i * 12 + 10] = ch.p[i * 3] >> 16; v[i * 12 + 11] = ch.p[i * 3 + 2] >> 16;
      }
      // (la direcció del pendent de cada cara, src/roofdir.js, la calcula el visor en carregar la peça: sense els
      // vèrtexs duplicats per direcció, la peça fa la meitat)
      const mesh = packMesh(v, 12, ch.i, true);
      const buf = Buffer.concat([Buffer.from(new Uint32Array([0x31445243]).buffer), mesh]); // 'CRD1'
      const tx = k % TB, tz = Math.floor(k / TB);
      await fs.writeFile(OUT + `r_${tx}_${tz}.bin`, buf);
      bytes += buf.length; tris += ch.i.length / 3;
      meta.push({ f: `r_${tx}_${tz}.bin`, x: (tx + 0.5) * TS, z: (tz + 0.5) * TS, r: TS * 0.75 + 40, h: Math.ceil(ch.maxY), n: ch.i.length });
    }
    return { meta, bytes, tris };
  }
  // ---------- boca de túnel ----------
  // P: punt de la boca, d: direcció cap a dins del túnel, hw: mitja amplada de la calçada (o de les vies).
  // Mur de testa de formigó travesser just a la boca (amb la seva albardilla), que és on el terreny de sobre comença: més
  // enllà ja no es veu la via ni la calçada (abans hi havia una llosa de 6 m surant a 7 m d'alçada, que es llegia com una
  // capsa damunt de la via i amagava malament els trens). Murs d'ala que contenen el talús de la trinxera, de l'alçada
  // del mur a la boca fins a mig metre.
  function portal(P, d, hw) {
    const n = [-d[1], d[0]], v = 150, col = [5, v, 1], m = meshOf(P);
    const at = (s2, l) => [P[0] + d[0] * s2 + n[0] * l, P[1] + d[1] * s2 + n[1] * l];
    const HT = 6.5, W = hw + 0.9;
    // mur de testa (0,9 m de gruix) i albardilla una mica més ampla i més clara
    prism(m, [at(-0.9, -W - 0.5), at(0, -W - 0.5), at(0, W + 0.5), at(-0.9, W + 0.5)], 0, HT, col, 110);
    prism(m, [at(-1.05, -W - 0.65), at(0.1, -W - 0.65), at(0.1, W + 0.65), at(-1.05, W + 0.65)], HT, HT + 0.25, [5, 175, 1], 255);
    for (const sg of [-1, 1]) {
      const wing = [0, 3, 6, 9, 12].map((b2) => at(-0.9 - b2, sg * (W + 0.25 + b2 * 0.08)));
      fence(wing, [HT, HT * 0.72, HT * 0.45, HT * 0.22, 0.5], 0.5, 5, v);
    }
    stats.portal = (stats.portal || 0) + 1;
  }
  // ---------- mobiliari i elements de carrer (tipus 9; el color surt d'una paleta fixa: PROP) ----------
  // Són volums petits de debò (fan ombra): fanals, pals de catenària, bancs, contenidors, marquesines, pilones…
  const PROP = { steel: 0, galva: 1, wood: 2, green: 3, yellow: 4, blue: 5, glass: 6, concrete: 7, lamp: 8, brown: 9 };
  const pcol = (name, v = 128) => [9, v, PROP[name]];
  const box = (m, cx, cz, ux, uz, len, wid, y0, y1, col, aBot = 150) => prism(m, rect(cx, cz, ux, uz, len, wid), y0, y1, col, aBot);
  const count = (k) => { stats[k] = (stats[k] || 0) + 1; };
  // fanal de carretera: columna de 8–9 m amb braç cap a la calçada (d = direcció cap a la calçada) i lluminària
  function lamp(p, d, H = 8.5, arm = 1.6) {
    const m = meshOf(p), v = 100 + Math.floor(rng('l' + p[0].toFixed(1) + p[1].toFixed(1))() * 60);
    box(m, p[0], p[1], d[0], d[1], 0.2, 0.2, 0, H, pcol('galva', v), 110);
    box(m, p[0] + d[0] * arm * 0.5, p[1] + d[1] * arm * 0.5, d[0], d[1], arm, 0.11, H - 0.12, H, pcol('galva', v), 255);
    box(m, p[0] + d[0] * (arm + 0.2), p[1] + d[1] * (arm + 0.2), d[0], d[1], 0.75, 0.32, H - 0.1, H + 0.08, pcol('lamp', v), 255);
    count('lamp');
  }
  // fanal de vianants (places, parcs, passeigs): columna de 4,5 m amb el llum a dalt
  function lantern(p, H = 4.5) {
    const m = meshOf(p);
    prism(m, circle(p[0], p[1], 0.09, 6), 0, H, pcol('steel'), 110);
    prism(m, circle(p[0], p[1], 0.3, 8), H, H + 0.22, pcol('lamp'), 255);
    count('lantern');
  }
  // pal de catenària: pilar d'acer i mènsula que arriba fins a sobre de la via (d = direcció cap a la via, reach en m)
  function mast(p, d, reach = 3.2, H = 7.6) {
    const m = meshOf(p);
    box(m, p[0], p[1], d[0], d[1], 0.3, 0.3, 0, H, pcol('steel'), 100);
    box(m, p[0] + d[0] * reach * 0.5, p[1] + d[1] * reach * 0.5, d[0], d[1], reach, 0.12, H - 1.3, H - 1.15, pcol('steel'), 255);
    box(m, p[0] + d[0] * reach * 0.42, p[1] + d[1] * reach * 0.42, d[0], d[1], reach * 0.84, 0.07, H - 0.35, H - 0.28, pcol('steel'), 255);
    count('mast');
  }
  // pòrtic de catenària sobre diverses vies: dos pilars i una biga
  function gantry(a, b, H = 7.8) {
    const m = meshOf(a), L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    for (const q of [a, b]) box(m, q[0], q[1], d[0], d[1], 0.32, 0.32, 0, H, pcol('steel'), 100);
    box(m, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d[0], d[1], L, 0.3, H - 0.5, H, pcol('steel'), 255);
    count('gantry');
  }
  // banc: seient de fusta i respatller (u = al llarg del banc; el respatller queda al costat contrari de f)
  function bench(p, u, f, len = 1.8) {
    const m = meshOf(p);
    box(m, p[0], p[1], u[0], u[1], len, 0.48, 0.38, 0.46, pcol('wood'), 200);
    box(m, p[0] - f[0] * 0.26, p[1] - f[1] * 0.26, u[0], u[1], len, 0.07, 0.46, 0.86, pcol('wood', 100), 220);
    count('bench');
  }
  function table(p, u) {
    const m = meshOf(p), f = [-u[1], u[0]];
    box(m, p[0], p[1], u[0], u[1], 1.8, 0.75, 0.68, 0.76, pcol('wood'), 200);
    for (const s2 of [-1, 1]) box(m, p[0] + f[0] * 0.7 * s2, p[1] + f[1] * 0.7 * s2, u[0], u[1], 1.8, 0.3, 0.4, 0.46, pcol('wood', 100), 200);
    count('table');
  }
  // contenidor de carrer (u = al llarg de la vorada)
  function container(p, u, color = 'green') {
    const m = meshOf(p);
    box(m, p[0], p[1], u[0], u[1], 1.75, 1.25, 0, 1.45, pcol(color, 110), 120);
    box(m, p[0], p[1], u[0], u[1], 1.45, 0.95, 1.45, 1.6, pcol(color, 150), 255);
    count('container');
  }
  // marquesina de parada de bus: coberta, vidre del fons i dos muntants (f = cap a la calçada)
  function shelter(p, u, f) {
    const m = meshOf(p);
    box(m, p[0], p[1], u[0], u[1], 4.2, 1.6, 2.45, 2.55, pcol('glass'), 255);
    box(m, p[0] - f[0] * 0.72, p[1] - f[1] * 0.72, u[0], u[1], 4.0, 0.06, 0, 2.45, pcol('glass', 90), 120);
    for (const s2 of [-1, 1]) box(m, p[0] + u[0] * 2 * s2 - f[0] * 0.72, p[1] + u[1] * 2 * s2 - f[1] * 0.72, u[0], u[1], 0.1, 0.1, 0, 2.5, pcol('steel'), 120);
    count('shelter');
  }
  // pal de parada de bus (sense marquesina)
  function sign(p) { const m = meshOf(p); prism(m, circle(p[0], p[1], 0.06, 5), 0, 2.8, pcol('steel'), 120); box(m, p[0], p[1], 1, 0, 0.5, 0.06, 2.3, 2.8, pcol('blue'), 255); count('sign'); }
  // pal prim amb un cap opcional (senyals de trànsit, semàfors, pals elèctrics de fusta)
  function post(p, H, color = 'galva', head = 0.3, headColor = 'blue') {
    const m = meshOf(p);
    prism(m, circle(p[0], p[1], color === 'wood' ? 0.13 : 0.05, 5), 0, H, pcol(color), 120);
    if (head) prism(m, circle(p[0], p[1], head, 8), H - 0.6, H, pcol(headColor), 255);
    count('post');
  }
  function bollard(p) { prism(meshOf(p), circle(p[0], p[1], 0.11, 6), 0, 0.9, pcol('steel'), 140); count('bollard'); }
  function bin(p) { prism(meshOf(p), circle(p[0], p[1], 0.21, 8), 0, 0.95, pcol('galva', 90), 140); count('bin'); }
  function fountain(p) { const m = meshOf(p); box(m, p[0], p[1], 1, 0, 0.32, 0.32, 0, 1.05, pcol('brown'), 140); count('fountain'); }
  // topall de final de via
  function buffer(p, d) { const m = meshOf(p), n = [-d[1], d[0]]; box(m, p[0], p[1], n[0], n[1], 2.4, 0.5, 0, 1.1, pcol('concrete'), 140); count('buffer'); }
  // coberta d'andana: llosa lleugera sobre pilars (anell convex o rectangle)
  function canopy(ring, H = 4.6) { const m = meshOf(ring[0]); prism(m, ring, H - 0.25, H, pcol('glass', 150), 200); count('canopy'); }
  const props = { post, lamp, lantern, mast, gantry, bench, table, container, shelter, sign, bollard, bin, fountain, buffer, canopy };
  // res de mobiliari dins d'un edifici (inventari més antic que l'edifici, o al revés): uns 300 fanals, pilones i
  // senyals quedaven dins de volums, i els fanals travessaven les teulades de les cases baixes
  for (const k of ['post', 'lamp', 'lantern', 'bench', 'table', 'container', 'sign', 'bollard', 'bin', 'fountain']) {
    const f = props[k];
    props[k] = (p, ...rest) => { if (neighbourH(p, null) >= 0) { count('dinsEdifici'); return; } return f(p, ...rest); };
  }
  return { tileRoof, quadRoof, flatRoof, fence, pool, portal, props, write, stats, eaveOffsets, chk };
}
