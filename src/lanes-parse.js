// Lectura de lanes.bin (scripts/lanes.mjs): punts dels carrils, corbes dels connectors, velocitat de corba i graella.
// Sense dependències: es fa servir des de src/traffic.js i des d'un treballador (src/lanes-worker.js), perquè els ~70 ms
// de càlcul no aturin la pantalla en acostar-s'hi per primer cop.
const A_LAT = 2.0;
export function parseLanes(buf) {
  const head = new Int32Array(buf, 0, 8);
  if (head[0] !== 0x4c4e4153 || head[1] !== 6) throw new Error('lanes.bin no vàlid');
  const N = head[2], nDelta = head[3], nConf = head[4], nSig = head[5], nSucc = head[6], nSeg = head[7];
  let off = 32;
  const col = (T, n) => { const a = new T(buf, off, n); off += a.byteLength; off += (4 - (off % 4)) % 4; return a; };
  const D = { N, nSig, nSeg };
  D.ptCount = col(Uint16Array, N); D.flags = col(Uint8Array, N); D.cls = col(Uint8Array, N); D.spd = col(Uint8Array, N); D.wt = col(Uint8Array, N);
  D.sig = col(Int16Array, N); D.grp = col(Uint8Array, N); D.layer = col(Int8Array, N); D.sCount = col(Uint8Array, N); D.cCount = col(Uint8Array, N);
  const kq = col(Uint8Array, N), kq2 = col(Uint8Array, N);
  const first = col(Int32Array, nSeg * 2), planes = col(Uint8Array, nDelta * 4);
  const succRel = col(Int32Array, nSucc), confRel = col(Int32Array, nConf);
  D.sigTwo = col(Uint8Array, nSig);
  D.sStart = new Uint32Array(N); D.cStart = new Uint32Array(N);
  for (let l = 1; l < N; l++) { D.sStart[l] = D.sStart[l - 1] + D.sCount[l - 1]; D.cStart[l] = D.cStart[l - 1] + D.cCount[l - 1]; }
  // índexs relatius al carril que els porta
  D.succ = new Uint32Array(nSucc); D.conf = new Uint32Array(nConf);
  for (let l = 0; l < N; l++) {
    for (let k = 0; k < D.sCount[l]; k++) D.succ[D.sStart[l] + k] = l + succRel[D.sStart[l] + k];
    for (let k = 0; k < D.cCount[l]; k++) D.conf[D.cStart[l] + k] = l + confRel[D.cStart[l] + k];
  }
  // predecessor de cada connector (el carril d'on ve)
  D.pred = new Int32Array(N).fill(-1);
  for (let l = 0; l < N; l++) for (let k = 0; k < D.sCount[l]; k++) { const t = D.succ[D.sStart[l] + k]; if (D.flags[t] & 1) D.pred[t] = l; }
  // El graf de la versió 6 conté conflictes buscats en planta. Dos moviments
  // a nivells disjunts no es tallen. A les rampes compta tot l'interval de capes.
  let written = 0;
  for (let l = nSeg; l < N; l++) {
    const from = D.layer[D.pred[l]], to = D.layer[l];
    const low = Math.min(from, to), high = Math.max(from, to), start = D.cStart[l];
    D.cStart[l] = written;
    for (let k = 0; k < D.cCount[l]; k++) {
      const other = D.conf[start + k], a = D.layer[D.pred[other]], b = D.layer[other];
      if (Math.max(a, b) >= low && Math.min(a, b) <= high) D.conf[written++] = other;
    }
    D.cCount[l] = written - D.cStart[l];
  }
  D.conf = D.conf.subarray(0, written);
  // punts: els carrils de tram del fitxer; els connectors, la mateixa corba de Bézier que scripts/lanes.mjs
  let tot = 0;
  for (let l = 0; l < nSeg; l++) tot += D.ptCount[l];
  D.ptStart = new Uint32Array(N);
  let q = 0;
  for (let l = 0; l < nSeg; l++) { D.ptStart[l] = q; q += D.ptCount[l]; }
  const CP = 13; // punts per connector (12 trams, com al build)
  D.px = new Float32Array(tot + (N - nSeg) * CP); D.pz = new Float32Array(D.px.length); D.cum = new Float32Array(D.px.length);
  {
    // punts en unitats de 5 cm; increments en plans de bytes; el primer punt de cada carril, relatiu a l'anterior
    let di = 0, fx = 0, fz = 0;
    const dx16 = (k) => { const v = planes[k] | (planes[nDelta + k] << 8); return v > 32767 ? v - 65536 : v; };
    const dz16 = (k) => { const v = planes[2 * nDelta + k] | (planes[3 * nDelta + k] << 8); return v > 32767 ? v - 65536 : v; };
    for (let l = 0; l < nSeg; l++) {
      fx += first[l * 2]; fz += first[l * 2 + 1];
      let x = fx, z = fz;
      const a = D.ptStart[l];
      D.px[a] = x / 20; D.pz[a] = z / 20;
      for (let k = 1; k < D.ptCount[l]; k++) { x += dx16(di); z += dz16(di); di++; D.px[a + k] = x / 20; D.pz[a + k] = z / 20; }
    }
  }
  const segEnd = (l, end) => {
    // punt final (end) o inicial i direcció mirant 3 m enrere / endavant (com dirAt del build)
    const a = D.ptStart[l], m = D.ptCount[l];
    let i0, i1;
    if (end) { i1 = a + m - 1; i0 = i1 - 1; let s = 0; for (let i = a + m - 2; i >= a && s < 3; i--) { i0 = i; s += Math.hypot(D.px[i + 1] - D.px[i], D.pz[i + 1] - D.pz[i]); } }
    else { i0 = a; i1 = a + 1; let s = 0; for (let i = a + 1; i < a + m && s < 3; i++) { i1 = i; s += Math.hypot(D.px[i] - D.px[i - 1], D.pz[i] - D.pz[i - 1]); } }
    const dx = D.px[i1] - D.px[i0], dz = D.pz[i1] - D.pz[i0], dl = Math.hypot(dx, dz) || 1;
    const p = end ? i1 : i0;
    return [D.px[p], D.pz[p], dx / dl, dz / dl];
  };
  for (let l = nSeg; l < N; l++) {
    D.ptStart[l] = q;
    const A = D.pred[l], B = D.succ[D.sStart[l]];
    const [x0, z0, ax, az] = segEnd(A, true), [x3, z3, bx, bz] = segEnd(B, false);
    const d = Math.hypot(x3 - x0, z3 - z0), k1 = Math.max(0.5, d * (kq[l] / 100 || 0.4)), k2 = Math.max(0.5, d * (kq2[l] / 100 || 0.4)), m = CP - 1;
    const x1 = x0 + ax * k1, z1 = z0 + az * k1, x2 = x3 - bx * k2, z2 = z3 - bz * k2;
    for (let i = 0; i <= m; i++) {
      const t = i / m, u = 1 - t;
      D.px[q + i] = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
      D.pz[q + i] = u * u * u * z0 + 3 * u * u * t * z1 + 3 * u * t * t * z2 + t * t * t * z3;
    }
    D.ptCount[l] = m + 1;
    q += m + 1;
  }
  D.len = new Float32Array(N);
  for (let l = 0; l < N; l++) {
    const a = D.ptStart[l], n = D.ptCount[l];
    let s = 0;
    D.cum[a] = 0;
    for (let k = 1; k < n; k++) { const i = a + k; s += Math.hypot(D.px[i] - D.px[i - 1], D.pz[i] - D.pz[i - 1]); D.cum[i] = s; }
    D.len[l] = Math.max(s, 0.01);
  }
  // velocitat de corba a cada punt: radi local (gir entre trams veïns sobre la longitud) → √(a_lat · R)
  D.vpt = new Float32Array(D.px.length).fill(99);
  for (let l = 0; l < N; l++) {
    const a = D.ptStart[l], n = D.ptCount[l];
    for (let k = 1; k < n - 1; k++) {
      const i = a + k;
      const x0 = D.px[i - 1], z0 = D.pz[i - 1], x1 = D.px[i], z1 = D.pz[i], x2 = D.px[i + 1], z2 = D.pz[i + 1];
      const l1 = Math.hypot(x1 - x0, z1 - z0), l2 = Math.hypot(x2 - x1, z2 - z1);
      if (l1 < 1e-3 || l2 < 1e-3) continue;
      const c = ((x1 - x0) * (x2 - x1) + (z1 - z0) * (z2 - z1)) / (l1 * l2);
      const th = Math.acos(Math.max(-1, Math.min(1, c)));
      if (th < 0.02) continue;
      const R = Math.max(2.5, (l1 + l2) / 2 / th);
      D.vpt[i] = Math.sqrt(A_LAT * R);
    }
    // els extrems d'un connector: com el seu interior (la corba comença just a la línia)
    if (D.flags[l] & 1 && n > 2) { D.vpt[a] = D.vpt[a + 1]; D.vpt[a + n - 1] = D.vpt[a + n - 2]; }
  }
  // graella de 100 m: carrils de tram (no connectors) per a la bombolla
  const G = 100, gn = Math.ceil(12000 / G);
  const cells = new Map();
  for (let l = 0; l < N; l++) {
    if (D.flags[l] & 1) continue;
    const a = D.ptStart[l], n = D.ptCount[l];
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let k = 0; k < n; k++) { const x = D.px[a + k], z = D.pz[a + k]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    for (let cz = Math.max(0, Math.floor(z0 / G)); cz <= Math.min(gn - 1, Math.floor(z1 / G)); cz++)
      for (let cx = Math.max(0, Math.floor(x0 / G)); cx <= Math.min(gn - 1, Math.floor(x1 / G)); cx++) {
        const k = cz * gn + cx; let c = cells.get(k); if (!c) cells.set(k, (c = [])); c.push(l);
      }
  }
  D.cells = cells; D.G = G; D.gn = gn;
  return D;
}

