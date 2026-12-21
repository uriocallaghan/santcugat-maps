// Capa plana (carrers, voreres, marques, piscines…) com a ordres de dibuix en lloc de triangles.
//
// El mapa (scripts/build-map.mjs) ja no desa els triangles de la capa plana: desa les ordres que els fan —polígon amb
// forats, línia amb amplada i traç, cercle— i el visor les torna a executar amb aquest mateix codi. Com que el codi i
// les dades d'entrada són els mateixos, els triangles també: el resultat és idèntic al d'abans, i les peces pesen
// molt menys (una línia discontínua de 100 m eren ~80 vèrtexs i ara són dos punts).
//
// Coordenades: enters en passos de 500 m / 65536 (7,6 mm), com sempre. Cada vèrtex de sortida fa 8 bytes: x i z dins
// la peça de 500 m (16 bits), color (paleta), peça de 500 m en x i z, nivell de pintat (0–63).
import { excludedPool } from './pools.js';
import { riverPath, makeFlow } from './river-path.js';
import earcut from 'earcut';

export const QTILE = 500, QX = 65536 / QTILE;
// pas de les coordenades de les ordres: 2 unitats (1,5 cm). Molt per sota d'un píxel de pantalla amb el zoom màxim,
// i un 11 % menys de bytes que amb 7,6 mm
export const STEP = 2;
const LEVELS = 64;

// ---------- generació (la mateixa al mapa i al visor) ----------
// out: { pos: [x, z, …] enters, col: [paleta], idx: [] }; qmax: coordenada màxima
export function createGen(out, qmax) {
  const qv = (v) => Math.min(qmax, Math.max(0, Math.round(v * QX)));
  const turn = (a, b, c) => {
    const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
    return Math.acos(Math.max(-1, Math.min(1, (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2))));
  };
  function dashed(pts, [on, offLen]) {
    const res = []; let cur = [], acc = 0, drawing = true;
    for (let i = 0; i < pts.length - 1; i++) {
      let a = pts[i]; const b = pts[i + 1];
      let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (segLen > 0) {
        const lim = drawing ? on : offLen, step = Math.min(lim - acc, segLen), t = step / segLen;
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (drawing) { if (!cur.length) cur.push(a); cur.push(p); }
        acc += step; segLen -= step; a = p;
        if (acc >= lim - 1e-6) { if (drawing && cur.length) res.push(cur); cur = []; drawing = !drawing; acc = 0; }
      }
    }
    if (cur.length > 1) res.push(cur);
    return res;
  }
  // polígon: anells en metres (el primer, l'exterior), sense repetir el primer punt al final
  function poly(rings, ci) {
    const flatPts = [], holes = [];
    for (let k = 0; k < rings.length; k++) {
      if (k) holes.push(flatPts.length / 2);
      for (const p of rings[k]) flatPts.push(p[0], p[1]);
    }
    const tri = earcut(flatPts, holes.length ? holes : null);
    const off = out.pos.length / 2;
    for (let k = 0; k < flatPts.length; k += 2) { out.pos.push(qv(flatPts[k]), qv(flatPts[k + 1])); out.col.push(ci); }
    for (const t of tri) out.idx.push(off + t);
    return tri;
  }
  function disc(p, r, ci, seg = 8) {
    const off = out.pos.length / 2;
    out.pos.push(qv(p[0]), qv(p[1])); out.col.push(ci);
    for (let k = 0; k < seg; k++) { const a = (k / seg) * Math.PI * 2; out.pos.push(qv(p[0] + Math.cos(a) * r), qv(p[1] + Math.sin(a) * r)); out.col.push(ci); }
    for (let k = 0; k < seg; k++) out.idx.push(off, off + 1 + k, off + 1 + ((k + 1) % seg));
  }
  // línia ja simplificada: franja amb unions en mitra suaus; als girs tancats (> 40°) es talla i s'hi posa una unió
  // rodona; tans: direccions forçades als extrems (o null)
  function line(pts, width, ci, dash, cap0, cap1, tans, writeFlow) {
    if (pts.length < 2) return;
    const hw = width / 2, thin = width < 0.5;
    const jseg = Math.max(6, Math.min(14, Math.ceil(hw * 1.4)));
    const segs = dash ? dashed(pts, dash) : [pts];
    for (const L0 of segs) {
      if (L0.length < 2) continue;
      const parts = []; let cur = [L0[0]];
      for (let i = 1; i < L0.length; i++) {
        cur.push(L0[i]);
        if (i < L0.length - 1 && turn(L0[i - 1], L0[i], L0[i + 1]) > 0.7) { parts.push(cur); cur = [L0[i]]; if (hw > 0.3) disc(L0[i], hw, ci, jseg); }
      }
      parts.push(cur);
      for (let pi = 0; pi < parts.length; pi++) {
        const L = parts[pi];
        const off = out.pos.length / 2;
        for (let i = 0; i < L.length; i++) {
          const a = L[Math.max(i - 1, 0)], b = L[i], c = L[Math.min(i + 1, L.length - 1)];
          let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
          const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
          d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
          if (i === 0) d1 = d2; if (i === L.length - 1) d2 = d1;
          if (tans && i === 0 && pi === 0 && tans[0]) d1 = d2 = tans[0];
          if (tans && i === L.length - 1 && pi === parts.length - 1 && tans[1]) d1 = d2 = tans[1];
          let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
          const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
          const cos = nx * -d1[1] + nz * d1[0];
          const m = hw / Math.max(cos, 0.5);
          const qa = [qv(b[0] + nx * m), qv(b[1] + nz * m)], qb = [qv(b[0] - nx * m), qv(b[1] - nz * m)];
          if (thin) {
            // línies primes: la quantització no les pot deixar sense gruix
            const pw = ((qa[0] - qb[0]) * nx + (qa[1] - qb[1]) * nz) / QX;
            if (pw < width * 0.6) { const ax = Math.abs(nx) > Math.abs(nz) ? 0 : 1, sg = Math.sign(ax ? nz : nx) || 1; qa[ax] = Math.min(qmax, Math.max(0, qa[ax] + sg)); }
          }
          if (writeFlow) {
            // Relació entre amplada i radi del revolt. No depèn del nombre de subdivisions.
            const turn = Math.abs(d1[0] * d2[1] - d1[1] * d2[0]);
            const bend = Math.min(1, width * 2 * turn / Math.max(1, l1 + l2));
            writeFlow(qa, qb, b, i === 0, i === L.length - 1 && pi === parts.length - 1, bend);
          }
          out.pos.push(qa[0], qa[1], qb[0], qb[1]);
          out.col.push(ci, ci);
        }
        for (let i = 0; i < L.length - 1; i++) { const a = off + i * 2; out.idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
      }
      // tap rodó a cada extrem perquè els encreuaments quedin nets
      if (cap0) disc(L0[0], hw, ci, jseg);
      if (cap1) disc(L0[L0.length - 1], hw, ci, jseg);
    }
  }
  return { poly, line, disc, qv };
}

// ---------- format de les peces: ordres codificades ----------
// Tres fluxos (cada un es comprimeix millor sol): capçaleres de les ordres, nombres (mides, comptes) i coordenades
// (diferència amb el punt anterior, en zig-zag). Tot en enters de longitud variable (LEB128). Després, gzip.
//   ordre: tipus (0 polígon, 1 línia, 2 cercle) | 4·tap inicial | 8·tap final | 16·té direccions | 32·té traç
//   seguit de: color, nivell (diferència amb l'anterior)
//   polígon: anells, i per anell punts + coordenades
//   línia: amplada (mm), [traç: ple i buit (mm)], [direccions: dos angles en 1/4096 de volta, +1; 0 = cap], punts + coord.
//   cercle: radi (mm), costats, centre
const T_POLY = 0, T_LINE = 1, T_DISC = 2;
export class W {
  constructor() { this.b = new Uint8Array(1024); this.n = 0; }
  u(v) { // enter sense signe
    if (this.n + 10 > this.b.length) { const nb = new Uint8Array(this.b.length * 2); nb.set(this.b); this.b = nb; }
    while (v >= 128) { this.b[this.n++] = (v % 128) | 128; v = Math.floor(v / 128); }
    this.b[this.n++] = v;
  }
  s(v) { this.u(v < 0 ? -2 * v - 1 : 2 * v); }
  bytes() { return this.b.subarray(0, this.n); }
}
export class R {
  constructor(b) { this.b = b; this.p = 0; }
  u() { let v = 0, m = 1, c; do { c = this.b[this.p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; }
  s() { const v = this.u(); return v % 2 ? -(v + 1) / 2 : v / 2; }
}
// cmds: [{ t, ci, lvl, rings | pts, w, dash, caps, tans, r, seg, p }] amb coordenades enteres (passos de 7,6 mm)
export function encodeCmds(cmds) {
  const H = new W(), N = new W(), C = new W();
  let px = 0, pz = 0, pl = 0;
  const pt = (p) => { const x = p[0] / STEP, z = p[1] / STEP; C.s(x - px); C.s(z - pz); px = x; pz = z; };
  H.u(cmds.length);
  for (const c of cmds) {
    const flags = c.t | (c.caps?.[0] ? 4 : 0) | (c.caps?.[1] ? 8 : 0) | (c.tans ? 16 : 0) | (c.dash ? 32 : 0);
    H.u(flags); H.u(c.ci); H.s(c.lvl - pl); pl = c.lvl;
    if (c.t === T_POLY) { N.u(c.rings.length); for (const r of c.rings) { N.u(r.length); for (const p of r) pt(p); } }
    else if (c.t === T_LINE) {
      N.u(Math.round(c.w * 1000));
      if (c.dash) { N.u(Math.round(c.dash[0] * 1000)); N.u(Math.round(c.dash[1] * 1000)); }
      if (c.tans) for (const a of c.tans) N.u(a == null ? 0 : a + 1);
      N.u(c.pts.length); for (const p of c.pts) pt(p);
    } else { N.u(Math.round(c.r * 1000)); N.u(c.seg); pt(c.p); }
  }
  const h = H.bytes(), n = N.bytes(), co = C.bytes();
  const head = new Uint32Array([0x31464343, h.length, n.length, co.length]); // 'CCF1'
  const outB = new Uint8Array(16 + h.length + n.length + co.length);
  outB.set(new Uint8Array(head.buffer), 0); outB.set(h, 16); outB.set(n, 16 + h.length); outB.set(co, 16 + h.length + n.length);
  return outB;
}
export const isCmdTile = (buf) => buf.byteLength >= 16 && new Uint32Array(buf, 0, 1)[0] === 0x31464343;
// angle quantitzat (1/4096 de volta) ↔ direcció unitària
export const angQ = (d) => ((Math.round((Math.atan2(d[1], d[0]) / (2 * Math.PI)) * 4096) % 4096) + 4096) % 4096;
const angD = (a) => { const t = (a / 4096) * 2 * Math.PI; return [Math.cos(t), Math.sin(t)]; };
// executa les ordres d'una peça: tornen els vèrtexs de 8 bytes i els índexs, com les peces d'abans
export function decodeCmds(buf, qmax, visit, water, pools) {
  let flow;
  const [, hl, nl, cl] = new Uint32Array(buf, 0, 4);
  const H = new R(new Uint8Array(buf, 16, hl)), N = new R(new Uint8Array(buf, 16 + hl, nl)), C = new R(new Uint8Array(buf, 16 + hl + nl, cl));
  const out = { pos: [], col: [], idx: [] }, lv = [];
  const g = createGen(out, qmax);
  let px = 0, pz = 0, pl = 0;
  const pt = () => { px += C.s(); pz += C.s(); return [(px * STEP) / QX, (pz * STEP) / QX]; };
  const quantized = p => [Math.round(p[0] * QX), Math.round(p[1] * QX)];
  // El paquet desa coordenades en passos de STEP i satura els punts
  // exteriors a 0 o QMAX-1. Comparem els enters abans de passar a metres.
  const edge = Math.floor(qmax / STEP);
  // El catàleg deixa almenys 200 m fora del terme a cada costat.
  // Una entrada obliqua a un punt saturat també està deformada. Si tot
  // el tram queda als 100 m exteriors, el veí en té la geometria original.
  const margin = Math.min(100 * QX / STEP, edge / 4);
  const inMargin = (sides, x, z) =>
    ((sides & 1) && x < margin) || ((sides & 2) && x > edge - margin) ||
    ((sides & 4) && z < margin) || ((sides & 8) && z > edge - margin);
  const n = H.u();
  for (let k = 0; k < n; k++) {
    const flags = H.u(), ci = H.u(), lvl = (pl += H.s()), t = flags & 3;
    const v0 = out.pos.length / 2;
    if (t === T_POLY) {
      const rings = []; const nr = N.u();
      for (let r = 0; r < nr; r++) { const m = N.u(), ring = []; for (let q = 0; q < m; q++) ring.push(pt()); rings.push(ring); }
      const layer = pools?.colors[ci];
      if (layer && excludedPool(pools.id, layer === 'rim' ? rings.at(-1) : rings[0], 1, layer === 'inset')) continue;
      g.poly(rings, ci);
      if (visit) visit({ t, ci, lvl, rings: rings.map(r => r.map(quantized)) }, out.pos, v0);
    } else if (t === T_LINE) {
      const w = N.u() / 1000;
      const dash = flags & 32 ? [N.u() / 1000, N.u() / 1000] : 0;
      let tans = null;
      if (flags & 16) { const a = N.u(), b = N.u(); tans = [a ? angD(a - 1) : null, b ? angD(b - 1) : null]; }
      const m = N.u(), river = !dash && water?.includes(ci);
      const pts = [];
      let prev = 0, first = true;
      function drawPart(last) {
        if (pts.length < 2) return;
        const cap0 = first && (flags & 4), cap1 = last && (flags & 8);
        const dirs = !tans || (first && last) ? tans : [first ? tans[0] : null, last ? tans[1] : null];
        const start = out.pos.length / 2;
        g.line(river ? riverPath(pts, w) : pts, w, ci, dash, !!cap0, !!cap1, dirs,
          river ? (flow ??= makeFlow()).line(w, lvl) : null);
        if (visit) visit({ t, ci, lvl, pts: pts.map(quantized), w, dash,
          caps: [cap0, cap1], tans: dirs?.map(d => d && angQ(d)) }, out.pos, start);
      }
      for (let q = 0; q < m; q++) {
        const x = px, z = pz, p = pt();
        const sides = (px === 0 ? 1 : px === edge ? 2 : 0) | (pz === 0 ? 4 : pz === edge ? 8 : 0);
        // Dos punts saturats al mateix costat formen una aresta artificial.
        // Tallem abans de suavitzar i eixamplar perquè ni la malla ni el
        // corrent uneixin dos trams separats. Conservem els trams que
        // travessen l’interior i els canals rectes fora del marc.
        if ((prev && inMargin(prev, px, pz)) || (q && sides && inMargin(sides, x, z))) {
          drawPart(false);
          first = false;
          pts.length = 0;
        }
        pts.push(p);
        prev = sides;
      }
      drawPart(true);
    } else {
      const r = N.u() / 1000, seg = N.u(), p = pt();
      g.disc(p, r, ci, seg);
      if (visit) visit({ t, ci, lvl, p: quantized(p), r, seg }, out.pos, v0);
    }
    for (let q = v0; q < out.pos.length / 2; q++) lv.push(lvl);
  }
  const nv = out.pos.length / 2, v = new Uint8Array(nv * 8), dv = new DataView(v.buffer);
  for (let i = 0; i < nv; i++) {
    const x = out.pos[i * 2], z = out.pos[i * 2 + 1];
    dv.setUint16(i * 8, x & 0xffff, true); dv.setUint16(i * 8 + 2, z & 0xffff, true);
    v[i * 8 + 4] = out.col[i]; v[i * 8 + 5] = x >> 16; v[i * 8 + 6] = z >> 16; v[i * 8 + 7] = lv[i];
  }
  const result = { v, idx: Uint32Array.from(out.idx) };
  flow?.finish(result);
  return result;
}
export { LEVELS };
