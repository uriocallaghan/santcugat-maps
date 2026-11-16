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
  const out = {
    v: 1,
    tracks: chains.map((c) => ({ p: c.pts.flatMap((q) => [Math.round(q[0] * 20), Math.round(q[1] * 20)]), d: c.dir, l: c.layer, n: c.next, s1: c.s1 ? 1 : 0, h: c.hidden ? 1 : 0 })),
    stops: [...st.values()],
  };
  const json = Buffer.from(JSON.stringify(out));
  await fs.writeFile(OUT + 'rails.bin', json);
  const gz = zlib.gzipSync(json, { level: 9 });
  await fs.writeFile(OUT + 'rails.bin.gz', gz);
  const km = chains.reduce((a, c) => a + c.len, 0) / 1000;
  console.log(`  trens: ${chains.length} vies FGC (${km.toFixed(1)} km, ${nDouble} amb sentit de via doble), ${nSw} canvis d'agulles, ${nTun} túnels, ${st.size} parades; rails.bin ${(gz.length / 1e3).toFixed(0)} KB gzip`);
}

// ús directe: refà les vies a partir de data-raw/rails_in.json
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { RAW, OUT } = await import('./config.mjs');
  if (!existsSync(RAW + 'rails_in.json')) { console.error('Cal executar abans: RAILS_ONLY=1 node scripts/build-map.mjs'); process.exit(1); }
  await buildRails(JSON.parse(await fs.readFile(RAW + 'rails_in.json', 'utf8')), OUT);
}
