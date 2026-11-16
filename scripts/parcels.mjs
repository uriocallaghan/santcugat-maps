// Parcel·les del cadastre (scripts/catastro.mjs → parseParcels): jardins privats i tanques de parcel·la.
//   - jardins: a les parcel·les residencials urbanes, la part no edificada és jardí… si l'ortofoto de l'ICGC ho confirma.
//     L'ortofoto (data-raw/ortho_*.jpg, ~1,5 m/px) NO es mostra mai: només es fa servir per classificar cada parcel·la
//     (fracció de vegetació de la part sense edificis ni piscines), perquè un pati pavimentat no es pinti com a gespa.
//     El to de cada jardí (més verd o més sec) i la densitat d'arbres també surten d'aquesta fracció.
//   - tanques: murs (kind 5) i bardisses (kind 6) a la capa de prop (r_*.bin), als límits entre parcel·les residencials
//     i cap al carrer. Primer les barreres reals d'OSM (barrier=hedge|wall|fence); on no n'hi ha, una tria determinista
//     per parcel·la (façana de carrer: sobretot murs; costats: sobretot bardisses). Mai on hi ha un edifici, una calçada,
//     la vorera dibuixada o una piscina.
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const sharp = req('sharp');

function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const inPoly = (p, poly) => inside(p, poly[0]) && !poly.slice(1).some((h) => inside(p, h));
function area(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}
function segD(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}
function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = segD(pts[i], pts[a], pts[b]); if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const openR = (r) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
const bboxOf = (r) => { let a = [1e9, 1e9, -1e9, -1e9]; for (const p of r) a = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])]; return a; };

// índex d'anells per cel·les de G m: llista de { r (anells), bb, o (objecte) }
function ringIndex(items, G = 40) {
  const g = new Map();
  for (const it of items) {
    const bb = it.bb;
    for (let j = Math.floor(bb[1] / G); j <= Math.floor(bb[3] / G); j++) for (let i = Math.floor(bb[0] / G); i <= Math.floor(bb[2] / G); i++) {
      const k = j * 4096 + i; let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(it);
    }
  }
  return (p) => (g.get(Math.floor(p[1] / G) * 4096 + Math.floor(p[0] / G)) || []).filter((it) => p[0] >= it.bb[0] && p[0] <= it.bb[2] && p[1] >= it.bb[1] && p[1] <= it.bb[3]);
}

// ---------- 1) parcel·les i classificació amb l'ortofoto ----------
export async function analyseParcels({ parcels, BLD, POOLS, inMuni, RAW, SIZE }) {
  const urban = (ref) => !/^\d{5}[A-Z]/.test(ref); // les rústiques porten la lletra del polígon (08204A…)
  const list = [];
  for (const [ref, use, dw, polys] of parcels) {
    const ps = polys.map((pl) => pl.map(openR)).filter((pl) => pl[0].length > 2);
    if (!ps.length) continue;
    const bb = bboxOf(ps.flatMap((pl) => pl[0]));
    const c = [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2];
    list.push({ ref, use, dw, polys: ps, bb, c, urban: urban(ref), muni: inMuni(c[0], c[1]), res: use === 1 && urban(ref) });
  }
  // ortofoto: 2×2 peces de 6 km a 4096 px (x = est, z = sud), la mateixa àrea que el mapa
  const T = 4096, EXT = SIZE / 2, ppm = T / EXT, OP = T * 2;
  const tiles = {};
  for (const n of ['0_0', '0_1', '1_0', '1_1']) tiles[n] = await sharp(RAW + `ortho_${n}.jpg`).removeAlpha().raw().toBuffer();
  // màscara d'edificis i piscines a la resolució de l'ortofoto (no compten com a espai lliure)
  const s = OP / SIZE, rp = (r) => 'M' + r.map((p) => (p[0] * s).toFixed(1) + ' ' + (p[1] * s).toFixed(1)).join('L') + 'Z';
  let d = '';
  for (const b of BLD) d += rp(b.outer);
  for (const r of POOLS) d += rp(r);
  const mask = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${OP}" height="${OP}"><rect width="100%" height="100%" fill="#000"/><path fill="#fff" stroke="#fff" stroke-width="${(0.6 * s).toFixed(2)}" d="${d}"/></svg>`), { unlimited: true, limitInputPixels: false })
    .removeAlpha().extractChannel(0).raw().toBuffer();
  let nRes = 0, nGarden = 0, nPaved = 0;
  const hist = new Array(10).fill(0);
  for (const q of list) {
    if (!q.res || !q.muni) continue;
    nRes++;
    let veg = 0, bare = 0, green = 0;
    const i0 = Math.max(0, Math.floor(q.bb[0] * s)), i1 = Math.min(OP - 1, Math.ceil(q.bb[2] * s)), j0 = Math.max(0, Math.floor(q.bb[1] * s)), j1 = Math.min(OP - 1, Math.ceil(q.bb[3] * s));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (mask[j * OP + i] > 100) continue;
      const p = [(i + 0.5) / s, (j + 0.5) / s];
      if (!q.polys.some((pl) => inPoly(p, pl))) continue;
      const tb = tiles[(i >= T ? 1 : 0) + '_' + (j >= T ? 1 : 0)], k = ((j % T) * T + (i % T)) * 3;
      const r = tb[k], g = tb[k + 1], b = tb[k + 2], lum = 0.3 * r + 0.59 * g + 0.11 * b;
      // vegetació en aquesta ortofoto (tons oliva, una mica velada): verd ≥ vermell i clarament per sobre del blau.
      // Les copes fosques (oliva fosc, verd > blau encara que el vermell sigui una mica més alt) també; una ombra sobre paviment és blavosa i no se sap què hi ha a sota.
      if ((g >= r - 3 && g > b + 12) || (lum < 100 && g > b + 12 && r - g < 12) || (lum < 55 && g > b + 6 && g >= r - 3)) { veg++; green += (g - b) / Math.max(lum, 1); }
      else if (lum >= 55) bare++;
    }
    const n = veg + bare, f = n ? veg / n : 0;
    q.veg = f; q.nOpen = n;
    hist[Math.min(9, Math.floor(f * 10))]++;
    // prou espai lliure observat i una mica de verd: jardí. Si l'ortofoto només hi veu paviment o terra: no.
    q.garden = n >= 6 && f >= 0.15;
    if (q.garden) {
      nGarden++;
      // to: més verd o més sec segons el verd mitjà de la vegetació (en passos de 0,04: poques entrades de paleta)
      const gm = green / Math.max(veg, 1);
      q.mod = Math.min(1.12, Math.max(0.88, 0.88 + Math.round(((gm - 0.15) / 0.3) * 6) * 0.04));
      q.dens = Math.round(Math.min(175, 45 + 170 * f));
    } else if (n >= 6) nPaved++;
  }
  console.log(`  ${list.length} parcel·les; ${nRes} residencials al terme: ${nGarden} amb jardí, ${nPaved} pavimentades (ortofoto)`);
  console.log('  fracció de vegetació (per desenes):', hist.join(' '));
  return list;
}

// ---------- 2) tanques de parcel·la ----------
export function parcelFences({ list, BLD, POOLS, barriers, inMuni, onCarriage, nearSidewalk, outOfSidewalk, RD }) {
  const bldAt = ringIndex(BLD.map((b) => ({ r: b.outer, bb: bboxOf(b.outer) })), 30);
  const poolAt = ringIndex(POOLS.map((r) => ({ r, bb: bboxOf(r) })), 30);
  const inBld = (p) => bldAt(p).some((it) => inside(p, it.r));
  const inPool = (p) => poolAt(p).some((it) => inside(p, it.r));
  const parcelAt = ringIndex(list.map((q) => ({ r: q.polys, bb: q.bb, q })), 40);
  const which = (p, self) => { for (const it of parcelAt(p)) if (it.q !== self && it.q.polys.some((pl) => inPoly(p, pl))) return it.q; return null; };
  // barreres d'OSM: índex de segments per no duplicar-les amb les tanques deduïdes
  const BG = 16, bg = new Map();
  for (const b of barriers) for (let i = 0; i + 1 < b.line.length; i++) {
    const a = b.line[i], c = b.line[i + 1];
    for (let j = Math.floor(Math.min(a[1], c[1]) / BG) - 1; j <= Math.floor(Math.max(a[1], c[1]) / BG) + 1; j++) for (let k = Math.floor(Math.min(a[0], c[0]) / BG) - 1; k <= Math.floor(Math.max(a[0], c[0]) / BG) + 1; k++) {
      const kk = j * 4096 + k; let l = bg.get(kk); if (!l) bg.set(kk, (l = [])); l.push([a, c]);
    }
  }
  const nearBarrier = (p, d) => (bg.get(Math.floor(p[1] / BG) * 4096 + Math.floor(p[0] / BG)) || []).some(([a, c]) => segD(p, a, c) < d);
  const st = { osm: 0, osmLen: 0, street: 0, side: 0, len: 0, skipped: 0 };
  // punts lliures d'una línia (mostres cada ~0,6 m) → trams continus
  const runs = (line, ok, minLen = 1.2) => {
    const out = []; let cur = [];
    const flush = () => { if (cur.length > 1) { let L = 0; for (let i = 1; i < cur.length; i++) L += Math.hypot(cur[i][0] - cur[i - 1][0], cur[i][1] - cur[i - 1][1]); if (L >= minLen) out.push(simplify(cur, 0.05)); } cur = []; };
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 0.6));
      for (let k = i ? 1 : 0; k <= n; k++) {
        const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        if (ok(p, (b[0] - a[0]) / L, (b[1] - a[1]) / L)) cur.push(p); else flush();
      }
    }
    flush();
    return out;
  };
  // bardissa: punts cada ~2,5 m amb una mica de variació d'alçada (no és un mur retallat amb escaire)
  const hedgeLine = (l, h0, key) => {
    const pts = [l[0]];
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i], b = l[i + 1], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
      for (let k = 1; k <= n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    return [pts, pts.map((p, i) => h0 + (hash(key + '_' + i) - 0.5) * 0.25)];
  };
  const shift = (l, o) => l.map((b, i) => {
    const a = l[Math.max(i - 1, 0)], c = l[Math.min(i + 1, l.length - 1)];
    let d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
    d1 = [d1[0] / l1, d1[1] / l1]; d2 = [d2[0] / l2, d2[1] / l2];
    if (i === 0) d1 = d2; if (i === l.length - 1) d2 = d1;
    let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0];
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const m = o / Math.max(nx * -d1[1] + nz * d1[0], 0.5);
    return [b[0] + nx * m, b[1] + nz * m];
  });
  const lenOf = (l) => { let L = 0; for (let i = 1; i < l.length; i++) L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return L; };
  const emit = (l, type, key, side) => {
    // type: 'wall' | 'hedge' | 'fence'; side: desplaçament cap a dins de la parcel·la (façana de carrer)
    const r = hash(key + 'h');
    if (type === 'hedge') {
      const t = 0.6 + hash(key + 't') * 0.3, ll = side ? shift(l, side * (t / 2 + 0.05)) : l;
      const [pts, H] = hedgeLine(ll, 1.5 + r * 0.5, key);
      RD.fence(pts, H, t, 6, Math.floor(hash(key + 'v') * 255), 0.72);
    } else if (type === 'fence') {
      const ll = side ? shift(l, side * 0.1) : l;
      RD.fence(ll, 1.3 + r * 0.5, 0.14, 5, Math.floor(hash(key + 'v') * 255));
    } else {
      const t = 0.25 + hash(key + 't') * 0.05, ll = side ? shift(l, side * (t / 2)) : l;
      RD.fence(ll, 1.2 + r * 0.6, t, 5, Math.floor(hash(key + 'v') * 255));
    }
    st.len += lenOf(l);
  };

  // a) barreres reals d'OSM, dins del terme i fora d'edificis i calçades
  for (const b of barriers) {
    if (!inMuni(b.line[0][0], b.line[0][1])) continue;
    const ok = (p) => !inBld(p) && !onCarriage(p, 0.1) && !inPool(p);
    for (const l of runs(b.line, ok, 1)) {
      const t = b.type, key = 'osm' + b.id + '_' + l[0][0].toFixed(1);
      if (t === 'hedge') {
        const H = b.height || 1.5 + hash(key + 'h') * 0.5, w = b.width || 0.6 + hash(key + 't') * 0.3;
        const [pts, HH] = hedgeLine(l, H, key);
        RD.fence(pts, HH, w, 6, Math.floor(hash(key + 'v') * 255), 0.72);
      } else if (t === 'fence') RD.fence(l, b.height || 1.5, 0.14, 5, Math.floor(hash(key + 'v') * 255));
      else RD.fence(l, b.height || 1.2 + hash(key + 'h') * 0.6, 0.3, 5, Math.floor(hash(key + 'v') * 255));
      st.osm++; st.osmLen += lenOf(l);
    }
  }
  // b) límits de parcel·les residencials
  for (const q of list) {
    if (!q.res || !q.muni) continue;
    for (const pl of q.polys) {
      let ring = simplify([...pl[0], pl[0][0]], 0.2).slice(0, -1);
      if (ring.length < 3) continue;
      const sg = Math.sign(area(ring)) || 1; // normal cap a fora: (dz, -dx)·sg en aquest sistema
      const n = ring.length;
      // tipus de cada costat: null (res), 'street' o 'side'
      const edges = [];
      for (let k = 0; k < n; k++) {
        const a = ring[k], b = ring[(k + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.8) { edges.push(null); continue; }
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, ox = uz * sg, oz = -ux * sg;
        // costat del veí: es mira en tres punts del costat
        let nb = null, none = 0;
        for (const f of [0.25, 0.5, 0.75]) {
          const p = [a[0] + (b[0] - a[0]) * f + ox * 0.8, a[1] + (b[1] - a[1]) * f + oz * 0.8];
          const w = which(p, q);
          if (w) nb = nb || w; else none++;
        }
        if (none >= 2) edges.push({ type: 'street', ox, oz });
        else if (nb && nb.res && nb.muni) edges.push(q.ref < nb.ref ? { type: 'side', nb, ox, oz } : null);
        else if (nb) edges.push({ type: 'side', nb, ox, oz });
        else edges.push(null);
      }
      // trams: costats consecutius del mateix tipus formen una sola línia (cantonades netes)
      let k0 = edges.findIndex((e, k) => e && !(edges[(k - 1 + n) % n] && edges[(k - 1 + n) % n].type === e.type && edges[(k - 1 + n) % n].nb === e.nb));
      if (k0 < 0) k0 = edges.findIndex((e) => e);
      if (k0 < 0) continue;
      const chains = [];
      for (let c = 0, k = k0; c < n; c++, k = (k + 1) % n) {
        const e = edges[k];
        if (!e) continue;
        const last = chains[chains.length - 1];
        if (last && last.end === k && last.type === e.type && last.nb === e.nb) { last.pts.push(ring[(k + 1) % n]); last.end = (k + 1) % n; }
        else chains.push({ type: e.type, nb: e.nb, pts: [ring[k], ring[(k + 1) % n]], end: (k + 1) % n, ox: e.ox, oz: e.oz });
      }
      for (const ch of chains) {
        const street = ch.type === 'street';
        // lliure: ni edifici (a 0,35 m), ni calçada, ni vorera dibuixada, ni piscina, ni una barrera d'OSM a prop
        const ok = (p, ux, uz) => {
          const nx = uz, nz = -ux;
          if (inBld(p) || inBld([p[0] + nx * 0.35, p[1] + nz * 0.35]) || inBld([p[0] - nx * 0.35, p[1] - nz * 0.35])) return false;
          if (onCarriage(p, 0.3) || inPool(p) || nearBarrier(p, 1.5)) return false;
          if (nearSidewalk(p, 0.1)) return false;
          return true;
        };
        let rs;
        if (street) {
          // la vorera dibuixada (amplada aproximada d'OSM) pot envair el límit real: el mur es posa just a fora de la
          // vorera, si el desplaçament és petit (≤ 2,5 m); si no, no hi va
          const dens = [ch.pts[0]];
          for (let i = 0; i + 1 < ch.pts.length; i++) {
            const a = ch.pts[i], b = ch.pts[i + 1], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.6));
            for (let k = 1; k <= m; k++) dens.push([a[0] + ((b[0] - a[0]) * k) / m, a[1] + ((b[1] - a[1]) * k) / m]);
          }
          rs = []; let cur = [];
          for (const p of dens) { const q = outOfSidewalk(p); if (q) cur.push(q); else { if (cur.length > 1) rs.push(...runs(simplify(cur, 0.15), ok)); cur = []; } }
          if (cur.length > 1) rs.push(...runs(simplify(cur, 0.15), ok));
        } else rs = runs(ch.pts, ok);
        if (!rs.length) { st.skipped++; continue; }
        const key = street ? q.ref + 'f' : [q.ref, ch.nb?.ref || 'x'].sort().join('|');
        const pick = hash(key + 'k');
        // façana: mur baix (sovint amb reixa) en ~3 de cada 4 parcel·les, bardissa a la resta; costats: més bardisses que murs
        const type = street ? (pick < 0.74 ? 'wall' : 'hedge') : pick < 0.56 ? 'hedge' : 'wall';
        // les línies van en el sentit de l'anell: "cap a dins" és l'esquerra si l'anell és antihorari (sg > 0)
        const inward = street ? sg : 0;
        for (const l of rs) emit(l, type, key + l[0][0].toFixed(1), inward);
        st[street ? 'street' : 'side']++;
      }
    }
  }
  return st;
}
