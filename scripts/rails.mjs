// Vies per als trens animats de l'FGC (src/trains.js).
//
// build-map.mjs crida buildRails() amb les vies tal com s'han dibuixat (línies suavitzades), les andanes i les
// estacions; desa data-raw/rails_in.json i en construeix public/data/rails.bin(.gz).
// Per refer-ho sense tornar a fer tot el mapa: node scripts/rails.mjs
//
// Model:
//  - només les vies de l'FGC de servei (línia Barcelona-Vallès: usage=main/branch, sense apartadors ni escapes);
//  - les vies es tallen i s'uneixen als canvis d'agulles; una «via» és un tram entre dos canvis (o un extrem);
//  - sentit de circulació: a la via doble, per la dreta (com fa l'FGC al Vallès): cada via porta els trens en el sentit
//    que deixa l'altra via a l'esquerra; la via única, en tots dos sentits;
//  - parades: on una andana toca la via (el centre de l'andana projectat), amb la seva llargada.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lenOf = (L) => { let s = 0; for (let i = 1; i < L.length; i++) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); return s; };
const ptSeg = (p, a, b) => {
  const ex = b[0] - a[0], ez = b[1] - a[1], L2 = ex * ex + ez * ez || 1e-12, u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / L2));
  return [Math.hypot(p[0] - a[0] - ex * u, p[1] - a[1] - ez * u), u];
};

export async function buildRails(input, OUT) {
  const lines = input.lines.filter((l) => l.fgc && !l.service && l.pts.length > 1 && lenOf(l.pts) > 0.5);
  // 1) nodes: extrems i vèrtexs compartits (a 0,8 m) entre línies
  const keyOf = (p) => Math.round(p[0] / 0.8) + ',' + Math.round(p[1] / 0.8);
  const near = new Map(); // clau → id de node
  const nodes = []; // [x, z]
  const nodeAt = (p) => {
    const kx = Math.round(p[0] / 0.8), kz = Math.round(p[1] / 0.8);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const id = near.get(kx + a + ',' + (kz + b));
      if (id !== undefined && Math.hypot(nodes[id][0] - p[0], nodes[id][1] - p[1]) < 0.8) return id;
    }
    const id = nodes.length; nodes.push([p[0], p[1]]); near.set(keyOf(p), id); return id;
  };
  // vèrtexs on hi ha més d'una línia: tall
  const use = new Map();
  for (const l of lines) for (const p of l.pts) { const k = keyOf(p); use.set(k, (use.get(k) || 0) + 1); }
  const tracks = []; // { pts, a, b, layer }
  for (const l of lines) {
    let cur = [l.pts[0]];
    for (let i = 1; i < l.pts.length; i++) {
      cur.push(l.pts[i]);
      const cutHere = i === l.pts.length - 1 || (use.get(keyOf(l.pts[i])) || 0) > 1;
      if (cutHere && lenOf(cur) > 0.3) { tracks.push({ pts: cur, layer: l.layer, s1: /S1/.test(l.name) }); cur = [l.pts[i]]; }
      else if (cutHere) cur = [l.pts[i]];
    }
  }
  for (const t of tracks) { t.a = nodeAt(t.pts[0]); t.b = nodeAt(t.pts[t.pts.length - 1]); t.len = lenOf(t.pts); }
  // 2) unió de trams en cadena pels nodes de grau 2 (una via contínua entre canvis d'agulles)
  const deg = new Map();
  const inc = (n, t) => { let a = deg.get(n); if (!a) deg.set(n, (a = [])); a.push(t); };
  tracks.forEach((t) => { inc(t.a, t); inc(t.b, t); });
  const done = new Set(), chains = [];
  for (const t0 of tracks) {
    if (done.has(t0)) continue;
    done.add(t0);
    let pts = t0.pts.slice(), a = t0.a, b = t0.b, layer = t0.layer, s1 = t0.s1;
    // endavant pel final
    for (;;) {
      const at = deg.get(b); if (!at || at.length !== 2) break;
      const u = at[0] === (at[1]) ? null : at.find((x) => !done.has(x)); if (!u) break;
      done.add(u);
      const up = u.a === b ? u.pts : u.pts.slice().reverse();
      pts = pts.concat(up.slice(1)); b = u.a === b ? u.b : u.a; layer = Math.max(layer, u.layer); s1 = s1 || u.s1;
    }
    for (;;) {
      const at = deg.get(a); if (!at || at.length !== 2) break;
      const u = at.find((x) => !done.has(x)); if (!u) break;
      done.add(u);
      const up = u.b === a ? u.pts : u.pts.slice().reverse();
      pts = up.slice(0, -1).concat(pts); a = u.b === a ? u.a : u.b; layer = Math.max(layer, u.layer); s1 = s1 || u.s1;
    }
    chains.push({ pts, a, b, layer, s1, len: lenOf(pts) });
  }
  // 3) sentit de circulació: per la dreta a la via doble
  const G = 20, cell = new Map();
  chains.forEach((c, i) => { for (const p of c.pts) { const k = Math.floor(p[1] / G) * 4096 + Math.floor(p[0] / G); let a = cell.get(k); if (!a) cell.set(k, (a = [])); if (a[a.length - 1] !== i) a.push(i); } });
  let nDouble = 0;
  chains.forEach((c, i) => {
    let vote = 0, n = 0;
    for (let k = 0; k + 1 < c.pts.length; k++) {
      const p = c.pts[k], q = c.pts[k + 1], d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < 0.5) continue;
      const dx = (q[0] - p[0]) / d, dz = (q[1] - p[1]) / d, m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      // la via veïna més propera (entre 2,8 i 7 m, paral·lela)
      let best = 7, side = 0;
      const cx = Math.floor(m[0] / G), cz = Math.floor(m[1] / G);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of cell.get((cz + b) * 4096 + cx + a) || []) {
        if (j === i || chains[j].layer !== c.layer) continue;
        const o = chains[j].pts;
        for (let r = 0; r + 1 < o.length; r++) {
          const [dd] = ptSeg(m, o[r], o[r + 1]);
          if (dd < 2.8 || dd >= best) continue;
          const ox = o[r + 1][0] - o[r][0], oz = o[r + 1][1] - o[r][1], ol = Math.hypot(ox, oz) || 1;
          if (Math.abs((ox * dx + oz * dz) / ol) < 0.9) continue;
          // costat: + dreta (z cap al sud, x cap a l'est: la dreta de (dx, dz) és (−dz, dx))
          const vx = o[r][0] + ox * 0.5 - m[0], vz = o[r][1] + oz * 0.5 - m[1];
          best = dd; side = Math.sign(-dz * vx + dx * vz);
        }
      }
      if (side) { vote += side * d; n += d; }
    }
    // l'altra via a l'esquerra del sentit de la geometria: es circula en aquest sentit (+1); a la dreta, al revés
    c.dir = n > c.len * 0.4 ? (vote > 0 ? -1 : 1) : 0;
    if (c.dir) nDouble++;
  });
  // 4) connexions a cada node: de quina via es pot passar a quina (angle de menys de 35°, sentit permès)
  const at = new Map();
  chains.forEach((c, i) => { for (const [n, end] of [[c.a, 0], [c.b, 1]]) { let a = at.get(n); if (!a) at.set(n, (a = [])); a.push([i, end]); } });
  const dirAt = (c, end) => {
    // direcció de sortida del node cap a dins de la via (mirant 6 m)
    const P = end ? c.pts.slice().reverse() : c.pts;
    let s = 0, q = P[1];
    for (let i = 1; i < P.length; i++) { q = P[i]; s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if (s > 6) break; }
    const dx = q[0] - P[0][0], dz = q[1] - P[0][1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  // per a cada via i extrem: els successors [via, entra per l'extrem 0 o 1]
  for (const c of chains) c.next = [[], []];
  let nSw = 0;
  for (const [, list] of at) {
    for (const [i, end] of list) {
      const c = chains[i];
      // un tren que arriba a aquest extrem: surt de la via i continua per una altra
      const din = dirAt(c, end); const go = [-din[0], -din[1]]; // direcció de marxa en arribar
      for (const [j, e2] of list) {
        // (ni cap a ella mateixa ni cap a les engrunes de menys de 3 m que deixen les dades als canvis d'agulles: un tren
        // hi quedava fent voltes)
        if (j === i || chains[j].len < 3) continue;
        const o = chains[j], dout = dirAt(o, e2);
        if (go[0] * dout[0] + go[1] * dout[1] < Math.cos((35 * Math.PI) / 180)) continue;
        // sentit permès a la via d'entrada: entrar per l'extrem 0 vol dir anar cap a +, per l'1 cap a −
        const sg = e2 === 0 ? 1 : -1;
        if (o.dir && o.dir !== sg) continue;
        c.next[end].push(j * 2 + e2);
      }
      if (c.next[end].length > 1) nSw++;
    }
  }
  // 4b) túnels: la via s'acaba en una boca i continua més enllà (els túnels llargs no es dibuixen). Cada extrem sense
  // sortida s'uneix amb l'inici sense entrada més proper que hi quedi al davant i en la mateixa direcció, amb una via
  // invisible: el tren hi entra, s'hi perd i en surt per l'altra boca.
  const hasIn = new Set();
  chains.forEach((c) => c.next.forEach((l) => l.forEach((x) => hasIn.add(x))));
  let nTun = 0;
  const nChains = chains.length;
  for (let i = 0; i < nChains; i++) for (const end of [0, 1]) {
    const c = chains[i];
    if (c.next[end].length) continue;
    if (c.dir && c.dir !== (end ? 1 : -1)) continue; // no s'hi arriba en aquest sentit
    const P = end ? c.pts[c.pts.length - 1] : c.pts[0], din = dirAt(c, end), go = [-din[0], -din[1]];
    let best = null, bd = 1500;
    for (let j = 0; j < nChains; j++) for (const e2 of [0, 1]) {
      if (j === i || hasIn.has(j * 2 + e2)) continue;
      const o = chains[j];
      if (o.dir && o.dir !== (e2 ? -1 : 1)) continue;
      const Q = e2 ? o.pts[o.pts.length - 1] : o.pts[0], dx = Q[0] - P[0], dz = Q[1] - P[1], d = Math.hypot(dx, dz);
      if (d < 3 || d >= bd) continue;
      const dout = dirAt(o, e2);
      if ((go[0] * dx + go[1] * dz) / d < 0.85 || go[0] * dout[0] + go[1] * dout[1] < 0.7) continue;
      best = [j, e2, Q]; bd = d;
    }
    if (!best) continue;
    const [j, e2, Q] = best, n = Math.max(2, Math.ceil(bd / 40));
    const pts = []; for (let k = 0; k <= n; k++) pts.push([P[0] + ((Q[0] - P[0]) * k) / n, P[1] + ((Q[1] - P[1]) * k) / n]);
    const id = chains.length;
    chains.push({ pts, a: -1, b: -1, layer: -1, s1: c.s1 || chains[j].s1, len: bd, dir: 1, next: [[], [j * 2 + e2]], hidden: 1 });
    c.next[end].push(id * 2);
    hasIn.add(j * 2 + e2);
    nTun++;
  }
  // 4c) neteja de bifurcacions: descarta branques curtes sense sortida (p. ex. un canvi d'agulles en contra-sentit com
  // el de Sant Cugat Centre) quan hi ha una continuació real, i propaga s1 a trams exclusius de la S1 (com l'entrada de Mira-sol)
  const isDeadStub = (code) => {
    const u = chains[code >> 1], outE = (code & 1) ? 0 : 1;
    return u.len < 200 && u.next[outE].length === 0;
  };
  for (const c of chains) for (const end of [0, 1]) {
    if (c.next[end].length > 1) {
      const alive = c.next[end].filter((code) => !isDeadStub(code));
      if (alive.length) c.next[end] = alive;
    }
  }
  // propaga s1 a trams que només reben trens de la S1 (p. ex. el connector de baixada Mira-sol → Sant Cugat Centre)
  for (let pass = 0; pass < 2; pass++) {
    const preds = chains.map(() => []);
    chains.forEach((c, i) => { if (c.len < 3) return; for (const list of c.next) for (const code of list) preds[code >> 1].push(i); });
    chains.forEach((c, i) => {
      if (!c.s1 && c.len > 3 && preds[i].length > 0 && preds[i].every((p) => chains[p].s1)) c.s1 = true;
    });
  }
  // 5) parades: centre de cada andana projectat sobre les vies a menys de 5 m de la vora
  const stops = [];
  for (const pl of input.platforms) {
    const L = lenOf(pl);
    if (L < 20) continue;
    const cx = pl.reduce((a, p) => a + p[0], 0) / pl.length, cz = pl.reduce((a, p) => a + p[1], 0) / pl.length;
    // llargada: la de l'andana (el costat llarg del contorn, o la línia)
    let far = 0; for (const p of pl) for (const q of pl) far = Math.max(far, Math.hypot(p[0] - q[0], p[1] - q[1]));
    chains.forEach((c, i) => {
      if (c.hidden) return;
      let s = 0, best = Infinity, bs = 0;
      for (let k = 0; k + 1 < c.pts.length; k++) {
        const a = c.pts[k], b = c.pts[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [d, u] = ptSeg([cx, cz], a, b);
        if (d < best) { best = d; bs = s + u * l; }
        s += l;
      }
      // (el centre d'una andana d'illa és a ~3-4 m de cada via; el d'una lateral, a 3-6 m)
      if (best < 9) stops.push([i, Math.round(bs * 10) / 10, Math.round(Math.min(far, 160))]);
    });
  }
  // (una parada per via i estació: les andanes duplicades, la més llarga)
  const st = new Map();
  stops.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let last = null;
  for (const s of stops) {
    if (last && last[0] === s[0] && s[1] - last[1] < 60) { if (s[2] > last[2]) { last[2] = s[2]; } continue; }
    st.set(st.size, s); last = s;
  }
  // 6) taulers de pont (vies de tren elevades, passos inferiors sota via i passeres que creuen carrers o vies)
  // Fusionem només segments paral·lels costat a costat (mateix tram longitudinal, mai encadenats al llarg d'una corba)
  const decks = [];
  const mergeDecks = (segs, maxLat) => {
    segs.sort((a, b) => Math.hypot(b.bx - b.ax, b.bz - b.az) - Math.hypot(a.bx - a.ax, a.bz - a.az));
    const used = new Uint8Array(segs.length);
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const s0 = segs[i];
      const dx = s0.bx - s0.ax, dz = s0.bz - s0.az, L = Math.hypot(dx, dz);
      if (L < 1) continue;
      const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
      let uMin = 0, uMax = L, vMin = -s0.hw, vMax = s0.hw;
      // busca segments paral·lels superposats sobre el tram original [0, L] (via doble)
      for (let j = i + 1; j < segs.length; j++) {
        if (used[j]) continue;
        const s1 = segs[j];
        if (s1.layer !== s0.layer || s1.kind !== s0.kind) continue;
        const dx1 = s1.bx - s1.ax, dz1 = s1.bz - s1.az, L1 = Math.hypot(dx1, dz1);
        if (L1 < 1) continue;
        if (Math.abs((dx1 * ux + dz1 * uz) / L1) < 0.95) continue;
        const ua = (s1.ax - s0.ax) * ux + (s1.az - s0.az) * uz;
        const ub = (s1.bx - s0.ax) * ux + (s1.bz - s0.az) * uz;
        const va = (s1.ax - s0.ax) * nx + (s1.az - s0.az) * nz;
        const vb = (s1.bx - s0.ax) * nx + (s1.bz - s0.az) * nz;
        const loU = Math.min(ua, ub), hiU = Math.max(ua, ub);
        const ov = Math.min(hiU, L) - Math.max(loU, 0);
        if (ov < Math.min(L, L1) * 0.3) continue; // ha de ser costat a costat, no encadenat en corba
        const midV = (va + vb) / 2;
        if (Math.abs(midV - (vMin + vMax) / 2) > maxLat || Math.abs(va - vb) > 2.2) continue;
        if (ov >= L1 * 0.65) used[j] = 1; // si els vèrtexs de les dues vies van esglaonats, no deixem la meitat òrfena
        uMin = Math.min(uMin, Math.max(-2, loU)); uMax = Math.max(uMax, Math.min(L + 2, hiU));
        vMin = Math.min(vMin, Math.min(va, vb) - s1.hw);
        vMax = Math.max(vMax, Math.max(va, vb) + s1.hw);
      }
      const vMid = (vMin + vMax) / 2, hw = Math.min(8.5, (vMax - vMin) / 2);
      const x0 = s0.ax + ux * uMin + nx * vMid, z0 = s0.az + uz * uMin + nz * vMid;
      const x1 = s0.ax + ux * uMax + nx * vMid, z1 = s0.az + uz * uMax + nz * vMid;
      out.push([Math.round(x0 * 10) / 10, Math.round(z0 * 10) / 10, Math.round(x1 * 10) / 10, Math.round(z1 * 10) / 10, Math.round(hw * 10) / 10, s0.layer, s0.kind]);
    }
    return out;
  };
  const addChords = (out, pts, hw, layer, kind, minChord = 4) => {
    let k0 = 0;
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k0], [bx, bz] = pts[k];
      const d = Math.hypot(bx - ax, bz - az);
      if (d >= minChord || k === pts.length - 1) {
        if (d >= 0.5) out.push({ ax, az, bx, bz, hw, layer, kind });
        k0 = k;
      }
    }
  };
  const railBridgeSegs = [];
  for (const l of input.lines) {
    if (l.service || l.layer <= 0 || l.pts.length < 2) continue;
    addChords(railBridgeSegs, l.pts, 3.45, l.layer, 0, 5);
  }
  decks.push(...mergeDecks(railBridgeSegs, 10.0));

  // passos inferiors de carrer (layer < 0) sota vies de tren a nivell (layer = 0): ex. Valldoreix, Mira-sol.
  // Es marquen amb layer = 1 perquè la via és físicament per sobre del carrer (també als trams d'accés layer = 0)
  try {
    const { RAW } = await import('./config.mjs');
    const segInt = (ax, az, bx, bz, cx, cz, dx, dz) => {
      const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz, den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return false;
      const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    };
    const lin = existsSync(RAW + 'lanes_in.json') ? JSON.parse(await fs.readFile(RAW + 'lanes_in.json', 'utf8')) : null;
    if (lin) {
      const underSegs = lin.segs.filter((s) => s.layer < 0 && s.pts?.length > 1);
      const overUnderSegs = [];
      for (const l of input.lines) {
        if (l.service || l.layer !== 0 || l.pts.length < 2) continue;
        for (let i = 0; i + 1 < l.pts.length; i++) {
          const [ax, az] = l.pts[i], [bx, bz] = l.pts[i + 1];
          const x0 = Math.min(ax, bx) - 10, x1 = Math.max(ax, bx) + 10, z0 = Math.min(az, bz) - 10, z1 = Math.max(az, bz) + 10;
          let hit = false;
          for (const u of underSegs) {
            for (let k = 0; k + 1 < u.pts.length; k++) {
              const [cx, cz] = u.pts[k], [dx, dz] = u.pts[k + 1];
              if (Math.max(cx, dx) < x0 || Math.min(cx, dx) > x1 || Math.max(cz, dz) < z0 || Math.min(cz, dz) > z1) continue;
              if (segInt(ax, az, bx, bz, cx, cz, dx, dz)) { hit = true; break; }
            }
            if (hit) break;
          }
          if (hit) overUnderSegs.push({ ax, az, bx, bz, hw: 3.45, layer: 1, kind: 0 });
        }
      }
      decks.push(...mergeDecks(overUnderSegs, 10.0));
    }
    // passeres de vianants / bicis: NOMÉS les que creuen efectivament un carrer o una via de tren per sota
    // (evita falsos positius amb voreres elevades paral·leles o passeres de parc sobre rieres)
    if (existsSync(RAW + 'osm_paths.json') && existsSync(OUT + 'map.json')) {
      const proj4 = (await import('proj4')).default;
      proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
      const map = JSON.parse(await fs.readFile(OUT + 'map.json', 'utf8'));
      const { minE, maxN } = map.bbox;
      const toP = (g) => { const [e, n] = proj4('EPSG:4326', 'EPSG:25831', [g.lon, g.lat]); return [e - minE, maxN - n]; };
      const osm = [
        ...(existsSync(RAW + 'osm.json') ? JSON.parse(await fs.readFile(RAW + 'osm.json', 'utf8')).elements : []),
        ...JSON.parse(await fs.readFile(RAW + 'osm_paths.json', 'utf8')).elements,
      ];
      const FB_W = { footway: 2.4, path: 2.0, cycleway: 2.6, steps: 2.2, pedestrian: 4.5 };
      const seenFb = new Set();
      const fbSegs = [];
      const roadSegs = lin ? lin.segs.filter((s) => s.pts?.length > 1) : [];
      for (const e of osm) {
        if (e.type !== 'way' || seenFb.has(e.id) || !e.tags || !e.geometry || e.geometry.length < 2) continue;
        seenFb.add(e.id);
        const t = e.tags;
        if (!FB_W[t.highway]) continue;
        if (!((t.bridge && t.bridge !== 'no') || +t.layer > 0)) continue;
        const pts = e.geometry.filter(Boolean).map(toP);
        const ly = Math.max(1, +t.layer || 1);
        const hw = Math.min(3.2, Math.max(1.2, (parseFloat(t.width) || FB_W[t.highway]) / 2 + 0.3));
        const waySegs = [];
        let wayCrosses = false;
        for (let i = 0; i + 1 < pts.length; i++) {
          const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
          const L = Math.hypot(bx - ax, bz - az);
          if (L < 1) continue;
          waySegs.push({ ax, az, bx, bz, hw, layer: ly, kind: 1 });
          if (wayCrosses) continue;
          const ux = (bx - ax) / L, uz = (bz - az) / L;
          const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
          // comprova si aquesta passera creua (no paral·lel) una via de tren o un carrer inferior
          for (const rl of input.lines) {
            if (rl.layer >= ly) continue;
            for (let k = 0; k + 1 < rl.pts.length; k++) {
              const [cx, cz] = rl.pts[k], [dx, dz] = rl.pts[k + 1];
              if (Math.max(cx, dx) < x0 || Math.min(cx, dx) > x1 || Math.max(cz, dz) < z0 || Math.min(cz, dz) > z1) continue;
              const rlL = Math.hypot(dx - cx, dz - cz) || 1;
              if (Math.abs((ux * (dx - cx) + uz * (dz - cz)) / rlL) > 0.85) continue;
              if (segInt(ax, az, bx, bz, cx, cz, dx, dz)) { wayCrosses = true; break; }
            }
            if (wayCrosses) break;
          }
          if (!wayCrosses) for (const rs of roadSegs) {
            if (rs.layer >= ly) continue;
            for (let k = 0; k + 1 < rs.pts.length; k++) {
              const [cx, cz] = rs.pts[k], [dx, dz] = rs.pts[k + 1];
              if (Math.max(cx, dx) < x0 || Math.min(cx, dx) > x1 || Math.max(cz, dz) < z0 || Math.min(cz, dz) > z1) continue;
              const rL = Math.hypot(dx - cx, dz - cz) || 1;
              if (Math.abs((ux * (dx - cx) + uz * (dz - cz)) / rL) > 0.85) continue;
              if (segInt(ax, az, bx, bz, cx, cz, dx, dz)) { wayCrosses = true; break; }
            }
            if (wayCrosses) break;
          }
        }
        if (wayCrosses) fbSegs.push(...waySegs);
      }
      decks.push(...mergeDecks(fbSegs, 3.0));
    }
  } catch (e) { console.warn('  ponts opcionals a rails.mjs:', e?.message || e); }

  // 7) qui tapa qui (src/occlusion.js): cada tram de via tal com es dibuixa, amb la seva capa d'OSM (no la de la cadena
  // sencera), i cada calçada elevada (layer > 0) a prop de la via, amb l'amplada real. Al visor, cap vehicle es dibuixa
  // damunt d'una via que no sigui estrictament per sota seu (a Sant Cugat no hi ha passos a nivell), i cap tren damunt
  // d'una calçada que el creua per sobre.
  // Format: [tipus (0 via, 1 calçada), capa, mitja amplada (dm), x0, z0, x1, z1, …] (coordenades en dm)
  const occ = [];
  {
    const dp = (P, tol) => {
      if (P.length < 3) return P;
      const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
      const st = [[0, P.length - 1]];
      while (st.length) {
        const [a, b] = st.pop();
        let md = -1, mi = -1;
        for (let i = a + 1; i < b; i++) { const d = ptSeg(P[i], P[a], P[b])[0]; if (d > md) { md = d; mi = i; } }
        if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
      }
      return P.filter((_, i) => keep[i]);
    };
    const enc = (kind, layer, hw, P) => {
      // (simplificat a 25 cm i eixamplat el mateix: cap píxel de l'esplanada no en queda fora, i a les corbes un vehicle
      // no té mai més trams a prop dels que el shader pot rebre)
      const S = dp(P, 0.25);
      if (S.length < 2) return;
      occ.push([kind, layer, Math.round((hw + 0.25) * 10), ...S.flatMap((p) => [Math.round(p[0] * 10), Math.round(p[1] * 10)])]);
    };
    const { RAW } = await import('./config.mjs');
    const segs = existsSync(RAW + 'lanes_in.json') ? JSON.parse(await fs.readFile(RAW + 'lanes_in.json', 'utf8')).segs : [];
    // vies: l'esplanada es dibuixa de 6,2 m (build-map.mjs); se'n cobreix 6,6 perquè no en sobresurti cap píxel
    const RHW = 3.3;
    const railPts = [];
    // extrem solt d'una via (sense cap altra via a tocar): la boca d'un túnel. Si hi acaba a sota d'un carrer que passa
    // per damunt de la boca (la Floresta), la via s'escurça fins on surt de sota la calçada (i els girs de la cruïlla):
    // allà el carrer és a dalt
    const onRoad = (p, ly) => segs.some((s) => {
      if (s.layer < ly || !s.pts || s.pts.length < 2) return false;
      const lo = s.lo ?? -s.hw, hi = s.hi ?? s.hw, off = (lo + hi) / 2, half = (hi - lo) / 2 + 3; // (+3 m: els girs de la cruïlla)
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[i + 1];
        if (Math.abs(p[0] - a[0]) > 60 && Math.abs(p[0] - b[0]) > 60) continue;
        if (Math.abs(p[1] - a[1]) > 60 && Math.abs(p[1] - b[1]) > 60) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
        if (ptSeg(p, [a[0] + nx * off, a[1] + nz * off], [b[0] + nx * off, b[1] + nz * off])[0] < half) return true;
      }
      return false;
    });
    const loose = (l, end) => {
      const p = end ? l.pts[l.pts.length - 1] : l.pts[0];
      return !input.lines.some((o) => o !== l && o.pts.some((q, i) => i + 1 < o.pts.length && ptSeg(p, q, o.pts[i + 1])[0] < 1.0));
    };
    let nTrim = 0;
    for (const l of input.lines) {
      if (l.pts.length < 2) continue;
      let P = l.pts;
      for (const end of [0, 1]) {
        if (!loose(l, end)) continue;
        const Q = end ? P.slice().reverse() : P;
        // tot el tall transversal de l'esplanada fora de qualsevol calçada que no sigui per sota de la via
        const OFFS = []; for (let o = -RHW - 0.25; o <= RHW + 0.26; o += 0.5) OFFS.push(o);
        const covered = (p, d) => OFFS.some((o) => onRoad([p[0] - d[1] * o - d[0] * 0.5, p[1] + d[0] * o - d[1] * 0.5], l.layer));
        let s = 0, cut = null;
        outer: for (let i = 0; i + 1 < Q.length; i++) {
          const a = Q[i], b = Q[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 1e-6) continue;
          const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
          for (let t = 0; t <= L; t += 0.5) {
            const p = [a[0] + d[0] * t, a[1] + d[1] * t];
            if (!covered(p, d)) { if (s + t > 0) cut = { i, p }; break outer; }
          }
          s += L;
          if (s > 40) break;
        }
        if (cut) {
          const R = [cut.p, ...Q.slice(cut.i + 1)];
          // (0,5 m enrere: els rectangles del shader s'allarguen 40 cm pels extrems)
          const d0 = [R[1][0] - R[0][0], R[1][1] - R[0][1]], dl = Math.hypot(d0[0], d0[1]) || 1;
          R[0] = [R[0][0] + (d0[0] / dl) * 0.5, R[0][1] + (d0[1] / dl) * 0.5];
          P = end ? R.reverse() : R;
          nTrim++;
        }
      }
      if (P.length >= 2 && lenOf(P) > 0.5) enc(0, l.layer, RHW, P);
      for (const p of l.pts) railPts.push(p);
    }
    if (nTrim) console.log(`  ocultació: ${nTrim} boques de túnel sota un carrer`);
    // calçades elevades a menys de 40 m d'una via (data-raw/lanes_in.json: hw/lo/hi, eix i vores)
    try {
      if (segs.length) {
        const G = new Set();
        for (const p of railPts) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) G.add((Math.floor(p[0] / 40) + dx) + ',' + (Math.floor(p[1] / 40) + dz));
        let nR = 0;
        for (const s of segs) {
          if (!(s.layer > 0) || !s.pts || s.pts.length < 2) continue;
          if (!s.pts.some((p) => G.has(Math.floor(p[0] / 40) + ',' + Math.floor(p[1] / 40)))) continue;
          const lo = s.lo ?? -s.hw, hi = s.hi ?? s.hw, off = (lo + hi) / 2;
          // eix desplaçat (si la calçada no és simètrica respecte de la línia d'OSM)
          const P = Math.abs(off) < 0.05 ? s.pts : s.pts.map((b, i) => {
            const a = s.pts[Math.max(0, i - 1)], c = s.pts[Math.min(s.pts.length - 1, i + 1)];
            const dx = c[0] - a[0], dz = c[1] - a[1], L = Math.hypot(dx, dz) || 1;
            return [b[0] - (dz / L) * off, b[1] + (dx / L) * off];
          });
          enc(1, s.layer, (hi - lo) / 2 + 0.3, P);
          nR++;
        }
        console.log(`  ocultació: ${occ.length - nR} trams de via i ${nR} calçades elevades sobre la via`);
      }
    } catch (e) { console.warn('  ocultació (calçades):', e?.message || e); }
  }
  const out = {
    v: 2,
    occ,
    tracks: chains.map((c) => ({ p: c.pts.flatMap((q) => [Math.round(q[0] * 20), Math.round(q[1] * 20)]), d: c.dir, l: c.layer, n: c.next, s1: c.s1 ? 1 : 0, h: c.hidden ? 1 : 0 })),
    stops: [...st.values()],
    decks,
  };
  const json = Buffer.from(JSON.stringify(out));
  await fs.writeFile(OUT + 'rails.bin', json);
  const gz = zlib.gzipSync(json, { level: 9 });
  await fs.writeFile(OUT + 'rails.bin.gz', gz);
  const km = chains.reduce((a, c) => a + c.len, 0) / 1000;
  console.log(`  trens: ${chains.length} vies FGC (${km.toFixed(1)} km, ${nDouble} amb sentit de via doble), ${nSw} canvis d'agulles, ${nTun} túnels, ${st.size} parades, ${decks.length} taulers de pont; rails.bin ${(gz.length / 1e3).toFixed(0)} KB gzip`);
}

// ús directe: refà les vies a partir de data-raw/rails_in.json
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { RAW, OUT } = await import('./config.mjs');
  if (!existsSync(RAW + 'rails_in.json')) { console.error('Cal executar abans: RAILS_ONLY=1 node scripts/build-map.mjs'); process.exit(1); }
  await buildRails(JSON.parse(await fs.readFile(RAW + 'rails_in.json', 'utf8')), OUT);
}
