// Qui tapa qui entre vehicles i vies (dades: rails.bin → occ, scripts/rails.mjs).
//
// Regla absoluta, sense excepcions: a Sant Cugat no hi ha cap pas a nivell, i a cada encreuament d'OSM una de les dues
// vies és estrictament per sobre de l'altra. Per tant:
//  - un cotxe, moto o bici NO es dibuixa mai damunt de l'esplanada de la via del tren, tret que la seva calçada sigui
//    d'una capa estrictament més alta que aquell tram de via (un pont de carretera que passa per sobre de la via);
//  - un tren NO es dibuixa mai sota una calçada (o una altra via) d'una capa més alta que la seva: hi passa per sota.
// Cada vehicle rep fins a K càpsules (segment + mitja amplada) de les que el poden tapar; el shader de src/traffic.js
// descarta qualsevol píxel (carrosseria, llums i ombra) que hi caigui a dins.
export const K = 6;
export const STRIDE = 4 * K + 8;
const CELL = 32, PAD = 22; // (PAD: mig vehicle llarg + ombra + mitja amplada de la càpsula)

export function createOcclusion() {
  let caps = null; // Float32Array: ax, az, bx, bz, hw, kind, layer, ux (8 per càpsula)
  let grid = null;
  const NC = 8;
  function load(occ) {
    const list = [];
    for (const o of occ || []) {
      const kind = o[0], layer = o[1], hw = o[2] / 10;
      for (let i = 3; i + 3 < o.length; i += 2) list.push([o[i] / 10, o[i + 1] / 10, o[i + 2] / 10, o[i + 3] / 10, hw, kind, layer]);
    }
    caps = new Float32Array(list.length * NC);
    grid = new Map();
    list.forEach((c, k) => {
      caps.set(c, k * NC);
      const r = c[4] + PAD;
      const i0 = Math.floor((Math.min(c[0], c[2]) - r) / CELL), i1 = Math.floor((Math.max(c[0], c[2]) + r) / CELL);
      const j0 = Math.floor((Math.min(c[1], c[3]) - r) / CELL), j1 = Math.floor((Math.max(c[1], c[3]) + r) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const key = j * 8192 + i;
        let a = grid.get(key); if (!a) grid.set(key, (a = []));
        a.push(k);
      }
    });
  }
  // distància del punt (x, z) a l'eix de la càpsula k; i |cos| entre la càpsula i la direcció (ex, ez)
  const dist = (k, x, z) => {
    const o = k * NC, ax = caps[o], az = caps[o + 1], dx = caps[o + 2] - ax, dz = caps[o + 3] - az;
    const L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    return Math.hypot(x - ax - dx * u, z - az - dz * u);
  };
  const par = (k, ex, ez) => {
    const o = k * NC, dx = caps[o + 2] - caps[o], dz = caps[o + 3] - caps[o + 1];
    return Math.abs(dx * ex + dz * ez) / (Math.hypot(dx, dz) || 1);
  };
  // capa de la via per on va un tren (el tram de via alineat amb el cotxe del tren i més a prop del seu centre)
  function railLayer(x, z, ex, ez) {
    if (!grid) return 0;
    const list = grid.get(Math.floor(z / CELL) * 8192 + Math.floor(x / CELL));
    let best = 2.5, ly = 0;
    if (list) for (const k of list) {
      if (caps[k * NC + 5] !== 0 || par(k, ex, ez) < 0.85) continue;
      const d = dist(k, x, z);
      if (d < best) { best = d; ly = caps[k * NC + 6]; }
    }
    return ly;
  }
  const cand = [], candD = [];
  // omple les K càpsules de la instància m a A (STRIDE floats per instància: K vec4 [a, b] i 2 vec4 de mitges amplades)
  // ly: capa del carril del cotxe o de la via del tren; reach: radi del quad del vehicle (amb l'ombra)
  function fill(A, m, x, z, ex, ez, reach, ly, isTrain) {
    const baseA = m * STRIDE, baseW = baseA + 4 * K;
    for (let q = 0; q < STRIDE; q++) A[baseA + q] = 0;
    if (!grid) return 0;
    const list = grid.get(Math.floor(z / CELL) * 8192 + Math.floor(x / CELL));
    if (!list) return 0;
    cand.length = 0; candD.length = 0;
    for (const k of list) {
      const o = k * NC, kind = caps[o + 5], cl = caps[o + 6];
      if (isTrain) {
        // un tren: el tapen les calçades i les altres vies (que el creuen) d'una capa més alta que la seva
        if (cl <= ly) continue;
        if (kind === 0 && par(k, ex, ez) > 0.8) continue; // (la continuació de la seva pròpia via en un pont)
      } else {
        // un cotxe: el tapa tota via que no sigui estrictament per sota seu
        if (kind !== 0 || cl < ly) continue;
      }
      const d = dist(k, x, z) - caps[o + 4];
      if (d > reach) continue;
      // de més a prop a més lluny (inserció: n'hi ha molt poques)
      let i = cand.length;
      cand.push(k); candD.push(d);
      while (i > 0 && candD[i - 1] > d) { cand[i] = cand[i - 1]; candD[i] = candD[i - 1]; i--; }
      cand[i] = k; candD[i] = d;
    }
    const n = Math.min(K, cand.length);
    for (let s = 0; s < n; s++) {
      const o = cand[s] * NC, b = baseA + s * 4;
      A[b] = caps[o]; A[b + 1] = caps[o + 1]; A[b + 2] = caps[o + 2]; A[b + 3] = caps[o + 3];
      A[baseW + s] = caps[o + 4];
    }
    if (cand.length > K) stats.overflow++;
    return n;
  }
  const stats = { overflow: 0 };
  return { load, fill, railLayer, stats, get ready() { return !!grid; } };
}
