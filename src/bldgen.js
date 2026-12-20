// Edificis com a ordres: parets, terrat pla, llosa sota la teulada i ampit es generen a partir de la planta.
//
// Les peces b_* porten, per a cada volum, la planta (anells en enters de 7,6 mm, en passos de 1,5 cm), les alçades i
// el color; el visor en fa les parets i els terrats amb aquest mateix codi (el mapa, scripts/build-map.mjs, també).
// El que no surt d'una planta —teulades inclinades (esquelet recte de CGAL), teulades a quatre aigües amb ràfec,
// caixes d'escala— continua viatjant com a triangles (meshoptimizer) a la mateixa peça.
// Vèrtex de sortida (12 bytes): x, y, z (16 bits; x i z dins la peça de 500 m), color (4 bytes: tipus de coberta,
// variació, ús, oclusió), peça de 500 m en x i z.
import earcut from 'earcut';
import { QX, STEP, W, R as Rd } from './flatgen.js';

export const QY = 65535 / 400;
const qy = (y) => Math.max(0, Math.min(65535, Math.round(y * QY)));
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const tri = (F) => {
  const fp = [], hl = [];
  for (let k = 0; k < F.length; k++) { if (k) hl.push(fp.length / 2); for (const p of F[k]) fp.push(p[0], p[1]); }
  return earcut(fp, hl.length ? hl : null);
};
// modes de coberta: 0 cap (ruïna, o la coberta va amb els triangles), 1 terrat pla a dalt de les parets,
// 2 llosa 30 cm per sota de la teulada (yCap), 3 terrat amb ampit (yCap = alçada del terrat; les parets pugen a yTop)
// o = { p: [x, y, z enters], c: [4 bytes per vèrtex], i: [] }
export function building(o, R, yTop, col, mode, yCap) {
  // La variació és un byte. Els bits superiors ometen parets interiors.
  const hidden = col[1] >>> 8;
  const downhill = col[2] >>> 8;
  if (hidden || downhill) col = [col[0], col[1] & 255, col[2] & 255];
  const F = R.map((r) => r.map((q) => [q[0] / QX, q[1] / QX]));
  const off = o.p.length / 3;
  // parets: (base, dalt) per punt; el canal alfa és l'oclusió (0 = fosc arran de terra)
  let baseMask = downhill;
  for (const r of R) for (const q of r) {
    o.p.push(q[0], 0, q[1], q[0], yTop, q[1]);
    o.c.push(col[0], col[1], col[2], (baseMask & 1) * 55, col[0], col[1], col[2], 255);
    baseMask >>>= 1;
  }
  let start = 0;
  for (const r of R) {
    const m = r.length;
    for (let k = 0; k < m; k++) { if (!start && k < 24 && (hidden & (1 << k))) continue; const a0 = off + (start + k) * 2, a1 = off + (start + ((k + 1) % m)) * 2; o.i.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1); }
    start += m;
  }
  if (mode === 0) return;
  const t = tri(F);
  if (mode === 1) { for (let k = 0; k < t.length; k += 3) o.i.push(off + t[k] * 2 + 1, off + t[k + 1] * 2 + 1, off + t[k + 2] * 2 + 1); return; }
  if (mode === 2) {
    const o4 = o.p.length / 3;
    for (const r of R) for (const q of r) { o.p.push(q[0], yCap, q[1]); o.c.push(col[0], col[1], col[2], 255); }
    for (let k = 0; k < t.length; k += 3) o.i.push(o4 + t[k], o4 + t[k + 1], o4 + t[k + 2]);
    return;
  }
  // ampit: per cada vèrtex, cara interior (dalt, a yTop) i peu (a yCap), desplaçats PT cap a dins del terrat
  const PT = 0.25, o3 = o.p.length / 3;
  for (let ri = 0; ri < F.length; ri++) {
    const r = F[ri], m = r.length;
    // costat del terrat: cap a dins de l'anell exterior, cap a fora dels patis
    let e0 = 0, el0 = 0;
    for (let k = 0; k < m; k++) { const q = r[(k + 1) % m], l = Math.hypot(q[0] - r[k][0], q[1] - r[k][1]); if (l > el0) { el0 = l; e0 = k; } }
    const A = r[e0], Bq = r[(e0 + 1) % m], ex = (Bq[0] - A[0]) / (el0 || 1), ez = (Bq[1] - A[1]) / (el0 || 1);
    const probe = [(A[0] + Bq[0]) / 2 - ez * 0.05, (A[1] + Bq[1]) / 2 + ex * 0.05];
    const sg = (ri === 0 ? inside(probe, r) : !inside(probe, r)) ? 1 : -1;
    for (let k = 0; k < m; k++) {
      const p0 = r[(k - 1 + m) % m], p1 = r[k], p2 = r[(k + 1) % m];
      let d1 = [p1[0] - p0[0], p1[1] - p0[1]], d2 = [p2[0] - p1[0], p2[1] - p1[1]];
      const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
      d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
      let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      const mm = sg * Math.min(PT / Math.max(nx * -d1[1] + nz * d1[0], 0.5), Math.min(l1, l2) * 0.45);
      const qx = Math.max(0, Math.round((p1[0] + nx * mm) * QX)), qz = Math.max(0, Math.round((p1[1] + nz * mm) * QX));
      o.p.push(qx, yTop, qz, qx, yCap, qz);
      o.c.push(col[0], col[1], col[2], 255, col[0], col[1], col[2], 175);
    }
  }
  let st = 0;
  for (const r of R) {
    const m = r.length;
    for (let k = 0; k < m; k++) {
      const k1 = (k + 1) % m;
      const oT = off + (st + k) * 2 + 1, oT1 = off + (st + k1) * 2 + 1, iT = o3 + (st + k) * 2, iT1 = o3 + (st + k1) * 2;
      o.i.push(oT, oT1, iT, iT, oT1, iT1); // coronament
      o.i.push(iT, iT1, iT + 1, iT + 1, iT1, iT1 + 1); // cara interior
    }
    st += m;
  }
  for (let k = 0; k < t.length; k += 3) o.i.push(o3 + t[k] * 2 + 1, o3 + t[k + 1] * 2 + 1, o3 + t[k + 2] * 2 + 1);
}
export { qy };

// ---------- format: ordres d'edifici ----------
// capçalera 'CBL1', mida de les ordres i de la malla de triangles (format de sempre, meshoptimizer)
//   H: nombre d'edificis; per edifici: mode, tipus de coberta, variació, ús
//   N: alçada de les parets (diferència amb l'anterior), [yCap (diferència amb yTop)], anells, punts per anell
//   C: coordenades (diferència amb el punt anterior, en passos de 1,5 cm)
export function encodeBld(list) {
  const H = new W(), N = new W(), C = new W();
  let px = 0, pz = 0, py = 0;
  H.u(list.length);
  for (const b of list) {
    H.u(b.mode); H.u(b.col[0]); H.u(b.col[1]); H.u(b.col[2]);
    N.s(b.yTop - py); py = b.yTop;
    if (b.mode >= 2) N.s(b.yCap - b.yTop);
    N.u(b.R.length);
    for (const r of b.R) { N.u(r.length); for (const q of r) { const x = q[0] / STEP, z = q[1] / STEP; C.s(x - px); C.s(z - pz); px = x; pz = z; } }
  }
  const h = H.bytes(), n = N.bytes(), c = C.bytes();
  const out = new Uint8Array(12 + h.length + n.length + c.length);
  out.set(new Uint8Array(new Uint32Array([h.length, n.length, c.length]).buffer), 0);
  out.set(h, 12); out.set(n, 12 + h.length); out.set(c, 12 + h.length + n.length);
  return out;
}
export function decodeBld(u8, o, emit = building) {
  const [hl, nl, cl] = new Uint32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + 12));
  const H = new Rd(u8.subarray(12, 12 + hl)), N = new Rd(u8.subarray(12 + hl, 12 + hl + nl)), C = new Rd(u8.subarray(12 + hl + nl, 12 + hl + nl + cl));
  let px = 0, pz = 0, py = 0;
  const n = H.u();
  for (let k = 0; k < n; k++) {
    const mode = H.u(), col = [H.u(), H.u(), H.u()];
    const yTop = (py += N.s()), yCap = mode >= 2 ? yTop + N.s() : 0;
    const nr = N.u(), R = [];
    for (let r = 0; r < nr; r++) { const m = N.u(), ring = []; for (let q = 0; q < m; q++) { px += C.s(); pz += C.s(); ring.push([px * STEP, pz * STEP]); } R.push(ring); }
    emit(o, R, yTop, col, mode, yCap);
  }
}
export const isBldTile = (buf) => buf.byteLength >= 16 && new Uint32Array(buf, 0, 1)[0] === 0x314c4243; // 'CBL1'
// peça: 'CBL1', mida de les ordres, mida de la malla; ordres; malla (o res)
export function packBldTile(cmdBytes, meshBytes) {
  const out = new Uint8Array(12 + cmdBytes.length + meshBytes.length);
  out.set(new Uint8Array(new Uint32Array([0x314c4243, cmdBytes.length, meshBytes.length]).buffer), 0);
  out.set(cmdBytes, 12); out.set(meshBytes, 12 + cmdBytes.length);
  return out;
}
// ordres + malla ja descodificada (v: 12 bytes per vèrtex, idx) → una sola malla
export function buildTile(buf, mesh, emit = building) {
  const [, cl] = new Uint32Array(buf, 0, 3);
  const o = { p: [], c: [], i: [] };
  decodeBld(new Uint8Array(buf, 12, cl), o, emit);
  const n1 = o.p.length / 3, n2 = mesh ? mesh.v.length / 12 : 0;
  const v = new Uint8Array((n1 + n2) * 12), dv = new DataView(v.buffer);
  for (let i = 0; i < n1; i++) {
    const x = o.p[i * 3], y = o.p[i * 3 + 1], z = o.p[i * 3 + 2];
    dv.setUint16(i * 12, x & 0xffff, true); dv.setUint16(i * 12 + 2, y, true); dv.setUint16(i * 12 + 4, z & 0xffff, true);
    for (let j = 0; j < 4; j++) v[i * 12 + 6 + j] = o.c[i * 4 + j];
    v[i * 12 + 10] = x >> 16; v[i * 12 + 11] = z >> 16;
  }
  if (n2) v.set(mesh.v, n1 * 12);
  const idx = new Uint32Array(o.i.length + (mesh ? mesh.idx.length : 0));
  idx.set(o.i);
  if (mesh) for (let k = 0; k < mesh.idx.length; k++) idx[o.i.length + k] = mesh.idx[k] + n1;
  return { v, idx };
}
