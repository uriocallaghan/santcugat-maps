// Superfícies de carrer fetes per unió de polígons (Clipper), no per franges superposades.
//
// Abans cada via era una franja pròpia i cada vorada un desplaçament de la línia central d'aquella via, tallat a trossos
// on entrava en una altra calçada; els arcs de les cantonades eren peces a part. Les peces no coincidien mai del tot:
// vorades que no s'uneixen, punxes, rectes que continuen cap a un altre lloc.
//
// Ara: la calçada és la unió de totes les franges (amb extrems arrodonits, que tapen la falca de les unions a mitja
// corba) i de les cantonades arrodonides. La vorada és, literalment, el contorn d'aquesta unió (18 cm cap a fora) allà
// on a fora hi ha vorera o una illa; la rigola, els 35 cm de calçada just a dins de la vorada. Tot surt d'un sol
// contorn, així que tot encaixa: cruïlles, illetes, rotondes i finals de carrer.
import { createRequire } from 'node:module';
const ClipperLib = createRequire(import.meta.url)('clipper-lib');
const { Clipper, ClipperOffset, ClipType, PolyType, PolyFillType, JoinType, EndType, Paths, PolyTree } = ClipperLib;

const S = 1000; // mil·límetres
const toP = (pts) => pts.map((p) => ({ X: Math.round(p[0] * S), Y: Math.round(p[1] * S) }));
const fromP = (path) => path.map((q) => [q.X / S, q.Y / S]);
const NZ = PolyFillType.pftNonZero;
// Anell amb orientació positiva. Els forats que torna Clipper van al revés que els contorns: afegits tal qual a una
// unió (NonZero) no sumen sinó que resten, i la zona de vorada quedava buida justament al voltant de les illetes
// (mitjanes, rotondes, illes petites): el 97 % de la vora d'illeta no tenia ni vorada ni rigola.
const posP = (r) => { const q = toP(r); if (!Clipper.Orientation(q)) q.reverse(); return q; };

function boolOp(type, a, b = []) {
  const c = new Clipper();
  c.AddPaths(a, PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, PolyType.ptClip, true);
  const out = new Paths();
  c.Execute(type, out, NZ, NZ);
  return out;
}
const union = (a) => (a.length ? boolOp(ClipType.ctUnion, a) : []);
const diff = (a, b) => (a.length && b.length ? boolOp(ClipType.ctDifference, a, b) : a);
const inter = (a, b) => (a.length && b.length ? boolOp(ClipType.ctIntersection, a, b) : []);
function grow(paths, d) {
  if (!paths.length) return [];
  const co = new ClipperOffset(2, 0.03 * S);
  co.AddPaths(paths, JoinType.jtRound, EndType.etClosedPolygon);
  const out = new Paths();
  co.Execute(out, d * S);
  return out;
}
// franja d'amplada w al voltant d'una línia oberta, amb els extrems arrodonits
function strip(line, w) {
  const co = new ClipperOffset(2, 0.03 * S);
  co.AddPath(toP(line), JoinType.jtRound, EndType.etOpenRound);
  const out = new Paths();
  co.Execute(out, (w / 2) * S);
  return out;
}
function exPolys(paths) {
  if (!paths.length) return [];
  const c = new Clipper();
  c.AddPaths(paths, PolyType.ptSubject, true);
  const tree = new PolyTree();
  c.Execute(ClipType.ctUnion, tree, NZ, NZ);
  return ClipperLib.JS.PolyTreeToExPolygons(tree).map((e) => ({ outer: fromP(e.outer), holes: e.holes.map(fromP) }));
}
function dp(pts, tol) {
  if (pts.length < 3) return pts;
  const n0 = pts.length - 1; // (tancada: per meitats, com a build-map simplify)
  if (n0 >= 3 && Math.hypot(pts[0][0] - pts[n0][0], pts[0][1] - pts[n0][1]) < 1e-9) {
    let far = 1, fd = -1;
    for (let i = 1; i < n0; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    return [...dp(pts.slice(0, far + 1), tol), ...dp(pts.slice(far), tol).slice(1)];
  }
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, az] = pts[a], [bx, bz] = pts[b], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// anell: es parteix pel vèrtex més llunyà del primer, i cada meitat es simplifica
function dpRing(r, tol) {
  if (r.length < 5) return r;
  let far = 0, fd = -1;
  for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > fd) { fd = d; far = i; } }
  const A = dp(r.slice(0, far + 1), tol), B = dp([...r.slice(far), r[0]], tol);
  return [...A, ...B.slice(1, -1)];
}
// simplifica tots els anells (en coordenades de Clipper) i torna a fer la unió (per si cap anell es toca)
const dpPaths = (paths, tol) => union(paths.map((p) => toP(dpRing(fromP(p), tol))).filter((p) => p.length > 2));
const bboxOf = (paths) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) for (const q of p) { x0 = Math.min(x0, q.X); y0 = Math.min(y0, q.Y); x1 = Math.max(x1, q.X); y1 = Math.max(y1, q.Y); }
  return [x0 / S, y0 / S, x1 / S, y1 / S];
};

// items: { line, width, cls (ordre de pintat), sidewalk, kerbless (guals: asfalt sense tallar la vorada) } — calçades a cel obert (sense ponts ni túnels)
// fillets: { poly, cls } cantonades arrodonides de calçada; swFillets: polígons de vorera a les cantonades
// cuts: polígons que es treuen de tot (boques de túnel)
// Retorna, per peces, polígons amb forats: sidewalk, road[cls], island, gutter, kerb
export function streetSurfaces({ items, fillets, swFillets, cuts, SIZE, tile = 400, margin = 30 }) {
  const road = [], sw = [];
  for (const it of items) {
    if (it.line.length < 2) continue;
    const p = strip(it.line, it.width);
    if (p.length) road.push({ p, cls: it.cls, bb: bboxOf(p), kerbless: !!it.kerbless, under: !!it.under });
    if (it.sidewalk && !it.under) { const q = strip(it.line, it.width + 5); if (q.length) sw.push({ p: q, bb: bboxOf(q) }); }
  }
  for (const f of fillets) { const p = [toP(f.poly)]; road.push({ p, cls: f.cls, bb: bboxOf(p) }); }
  for (const f of swFillets) { const p = [toP(f)]; sw.push({ p, bb: bboxOf(p) }); }
  const cutP = cuts.map((c) => ({ p: [toP(c)], bb: bboxOf([toP(c)]) }));

  // índex per peces
  const N = Math.ceil(SIZE / tile);
  const index = (arr) => {
    const g = new Map();
    for (const o of arr) {
      for (let j = Math.max(0, Math.floor((o.bb[1] - margin) / tile)); j <= Math.min(N - 1, Math.floor((o.bb[3] + margin) / tile)); j++)
        for (let i = Math.max(0, Math.floor((o.bb[0] - margin) / tile)); i <= Math.min(N - 1, Math.floor((o.bb[2] + margin) / tile)); i++) {
          const k = j * N + i; let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(o);
        }
    }
    return g;
  };
  const gR = index(road), gS = index(sw), gC = index(cutP);
  const out = { sidewalk: [], road: new Map(), under: new Map(), gore: [], island: [], gutter: [], kerb: [], islandRings: [], stats: { tiles: 0, holes: 0 } };
  // anells simplificats (Douglas-Peucker, 2 cm: invisible fins i tot al zoom màxim; les corbes en surten molt més lleugeres)
  // (minAr: els bocins més petits que això es descarten si no toquen la vora de la peça: són restes, no continuacions)
  const push = (arr, paths, minAr = 0, x0 = 0, y0 = 0) => {
    const onBorder = (r) => r.some((q) => Math.abs(q[0] - x0) < 0.01 || Math.abs(q[0] - x0 - tile) < 0.01 || Math.abs(q[1] - y0) < 0.01 || Math.abs(q[1] - y0 - tile) < 0.01);
    for (const e of exPolys(paths)) {
      if (minAr && Math.abs(Clipper.Area(toP(e.outer))) / (S * S) < minAr && !onBorder(e.outer)) { out.stats.drop = (out.stats.drop || 0) + 1; continue; }
      const o = dpRing(e.outer, 0.004);
      if (o.length > 2) arr.push({ outer: o, holes: e.holes.map((h) => dpRing(h, 0.004)).filter((h) => h.length > 2) });
    }
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, R = gR.get(k);
    if (!R && !gS.get(k)) continue;
    out.stats.tiles++;
    const x0 = i * tile, y0 = j * tile;
    const rect = (m) => [toP([[x0 - m, y0 - m], [x0 + tile + m, y0 - m], [x0 + tile + m, y0 + tile + m], [x0 - m, y0 + tile + m]])];
    const T = rect(0);
    const cut = union((gC.get(k) || []).flatMap((o) => o.p));
    // tot es calcula amb marge i després es retalla a la peça: les vores de peça no són contorns
    // (les vies per sota, layer < 0 —trinxeres, passos inferiors—, no són calçada del nivell del carrer: van a part)
    const RU = (R || []).filter((o) => o.under), RR = (R || []).filter((o) => !o.under);
    // contorn de la calçada simplificat UNA vegada (3 cm, menys d'un píxel al zoom màxim): tot el que ve després en surt
    // (calçada, vora interior de la vorera, vorada, rigola), així que totes les capes comparteixen els mateixos vèrtexs
    const car0 = diff(union(RR.filter((o) => !o.kerbless).flatMap((o) => o.p)), cut); // (els guals no tallen la vorada)
    const swU = dpPaths(diff(union((gS.get(k) || []).flatMap((o) => o.p)), cut), 0.03);
    // punxes de vorera de menys d'1 m d'amplada entre calçades (on dues vies s'ajunten en angle agut): són asfalt
    // (com un gore pintat), no una punxa amb vorada
    const sw0 = diff(swU, car0), gore = inter(diff(sw0, grow(grow(sw0, -0.5), 0.5)), grow(car0, 0.6));
    const carAll = dpPaths(union([...car0, ...gore]), 0.03);
    // guals i passadissos d'aparcament: asfalt, però mai per sobre de la vorera d'una altra via (la vorera hi continua,
    // com un gual de debò) i sense tallar la vorada
    const swArea = diff(swU, carAll);
    const carFill = dpPaths(union([...carAll, ...diff(diff(union(RR.filter((o) => o.kerbless).flatMap((o) => o.p)), cut), swArea)]), 0.03);
    // illes: forats de la calçada (illetes, centre de les rotondes, illes de cases petites)
    const islands = [], paved = [];
    for (const e of exPolys(carAll)) for (const h of e.holes) {
      const a = Math.abs(Clipper.Area(toP(h))) / (S * S);
      if (a < 5000) {
        islands.push(posP(h));
        // l'anell sencer, una sola vegada (a la peça on cau el seu centre)
        let cx = 0, cz = 0; for (const q of h) { cx += q[0] / h.length; cz += q[1] / h.length; }
        if (cx >= x0 && cx < x0 + tile && cz >= y0 && cz < y0 + tile) out.islandRings.push({ ring: h, area: a, c: [cx, cz] });
      }
      if (a < 150) paved.push(posP(h));
      out.stats.holes++;
    }
    push(out.gore, inter(gore, T), 0.05, x0, y0);
    // vies per sota: només on no hi ha res a sobre (calçades, voreres, illes)
    if (RU.length) {
      const top = union([...carFill, ...swU, ...islands]);
      for (const c of [...new Set(RU.map((o) => o.cls))]) {
        if (!out.under.has(c)) out.under.set(c, []);
        push(out.under.get(c), inter(diff(diff(union(RU.filter((o) => o.cls === c).flatMap((o) => o.p)), cut), top), T), 0.2, x0, y0);
      }
    }
    // vorera: on n'hi ha, fora de la calçada
    push(out.sidewalk, inter(diff(swU, carFill), T), 0.6, x0, y0);
    // calçada per classes (de menys a més: la més important queda per sobre a les cruïlles)
    const classes = [...new Set(RR.map((o) => o.cls))].sort((a, b) => a - b);
    for (const c of classes) {
      // la unió de la classe, una mica engruixida i retallada al contorn comú: la vora exterior és exactament la comuna
      const U = inter(grow(union(RR.filter((o) => o.cls === c).flatMap((o) => o.p)), 0.06), carFill);
      if (!out.road.has(c)) out.road.set(c, []);
      push(out.road.get(c), inter(U, T));
    }
    push(out.island, inter(union(paved), T));
    // vorada (18 cm cap a fora del contorn) on a fora hi ha vorera o una illa; rigola (35 cm cap a dins) al costat
    const zone = union([...swU, ...islands]);
    const kerb = diff(inter(diff(dpPaths(grow(carAll, 0.18), 0.02), carAll), zone), carFill); // (mai sobre l'asfalt)
    const gutter = inter(diff(carAll, dpPaths(grow(carAll, -0.35), 0.02)), grow(kerb, 0.4));
    if (process.env.DIAG) for (const e of exPolys(inter(inter(kerb, grow(carFill, -0.02)), T))) { const a = Math.abs(Clipper.Area(toP(e.outer))) / (S * S); if (a > 0.2) { let cx = 0, cz = 0; for (const q of e.outer) { cx += q[0] / e.outer.length; cz += q[1] / e.outer.length; } (out.diag ||= []).push([+cx.toFixed(1), +cz.toFixed(1), +a.toFixed(2)]); } }
    push(out.gutter, inter(gutter, T), 0.12, x0, y0);
    push(out.kerb, inter(kerb, T), 0.14, x0, y0);
  }
  return out;
}

// desplaçament exacte d'un anell (d > 0 cap a fora), cantonades en mitra (com un coronament de pedra) i arrodonides
// només si la punta passaria de 3 cops el gruix. Retorna polígons amb forats (normalment un sol anell).
export function offsetRing(ring, d, miter = true) {
  const co = new ClipperOffset(3, 0.005 * S);
  co.AddPath(toP(ring), miter ? JoinType.jtMiter : JoinType.jtRound, EndType.etClosedPolygon);
  const out = new Paths();
  co.Execute(out, d * S);
  return exPolys(out);
}
// neteja: punts repetits i vèrtexs gairebé alineats (els polígons del cadastre en porten molts)
export function cleanRing(r, tol = 0.02) {
  const c = Clipper.CleanPolygon(toP(r), tol * S);
  return c.length >= 3 ? fromP(c) : r;
}

// Retall de línies obertes (marques vials, carrils bici) a l'asfalt, exacte i ràpid (Clipper): pieces són polígons amb
// forats ({ outer, holes }), strips són franges extra que també compten com a calçada ({ line, width }: ponts).
// Torna clip(line) → trams dins l'asfalt.
export function asphaltClipper(pieces, strips = [], cell = 100) {
  // cada peça, ja com a àrea (exterior menys forats, sense dependre de l'orientació), repartida per cel·les de 100 m;
  // l'àrea de cada cel·la (unió retallada a la cel·la) es calcula una sola vegada, la primera que cal
  const raw = new Map(), cache = new Map();
  const add = (paths) => {
    const bb = bboxOf(paths);
    for (let j = Math.floor(bb[1] / cell); j <= Math.floor(bb[3] / cell); j++) for (let i = Math.floor(bb[0] / cell); i <= Math.floor(bb[2] / cell); i++) {
      const k = j * 100000 + i; let l = raw.get(k); if (!l) raw.set(k, (l = [])); l.push(...paths);
    }
  };
  for (const e of pieces) { const o = toP(e.outer); if (!Clipper.Orientation(o)) o.reverse(); add(e.holes.length ? diff([o], e.holes.map(toP)) : [o]); }
  for (const s of strips) { const p = strip(s.line, s.width); if (p.length) add(p); }
  const cellArea = (i, j) => {
    const k = j * 100000 + i;
    if (cache.has(k)) return cache.get(k);
    const r = raw.get(k), x0 = i * cell, y0 = j * cell;
    const a = r ? inter(union(r), [toP([[x0, y0], [x0 + cell, y0], [x0 + cell, y0 + cell], [x0, y0 + cell]])]) : [];
    cache.set(k, a);
    return a;
  };
  return (line) => {
    // En arrodonir a mil·límetres, dos punts poden coincidir. Una aresta inicial
    // de longitud zero pot deixar Clipper en un bucle en afegir un camí obert.
    const P = toP(line).filter((p, i, pts) => !i || p.X !== pts[i - 1].X || p.Y !== pts[i - 1].Y);
    if (P.length < 2) return [];
    const bb = bboxOf([P]), clip = [];
    for (let j = Math.floor(bb[1] / cell); j <= Math.floor(bb[3] / cell); j++) for (let i = Math.floor(bb[0] / cell); i <= Math.floor(bb[2] / cell); i++) clip.push(...cellArea(i, j));
    if (!clip.length) return [];
    const c = new Clipper();
    c.AddPath(P, PolyType.ptSubject, false);
    c.AddPaths(clip, PolyType.ptClip, true);
    const tree = new PolyTree();
    c.Execute(ClipType.ctIntersection, tree, NZ, NZ);
    // (les cel·les es toquen: un tram que creua una vora de cel·la surt partit en dos; es tornen a enganxar)
    const runs = Clipper.OpenPathsFromPolyTree(tree).map(fromP);
    const joined = [];
    for (const r of runs) {
      const hit = joined.find((q) => Math.hypot(q[q.length - 1][0] - r[0][0], q[q.length - 1][1] - r[0][1]) < 0.002);
      if (hit) hit.push(...r.slice(1)); else joined.push(r);
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (let a2 = 0; a2 < joined.length && !changed; a2++) for (let b2 = 0; b2 < joined.length && !changed; b2++) {
        if (a2 === b2) continue;
        const A = joined[a2], B = joined[b2];
        if (Math.hypot(A[A.length - 1][0] - B[0][0], A[A.length - 1][1] - B[0][1]) < 0.002) { A.push(...B.slice(1)); joined.splice(b2, 1); changed = true; }
        else if (Math.hypot(A[0][0] - B[B.length - 1][0], A[0][1] - B[B.length - 1][1]) < 0.002) { B.push(...A.slice(1)); joined.splice(a2, 1); changed = true; }
      }
    }
    return joined.filter((r) => r.length > 1 && Math.hypot(r[r.length - 1][0] - r[0][0], r[r.length - 1][1] - r[0][1]) > 0.6);
  };
}

// ---------- Carrers reals (base topogràfica municipal 1:500) ----------
// La base dona les voreres i les illes (de cases, de verd) com a polígons; la calçada és l'espai que queda entre elles.
// La calçada real = (calçada deduïda d'OSM ∪ un passadís més ample al voltant de cada via, només on hi ha illes o
// voreres a prop) − terra ferma (voreres, illes, via del tren). Així la vora de l'asfalt és exactament la vorada real,
// i on la base no té res (carreteres fora del nucli) es manté l'amplada deduïda.
// r: resultat de streetSurfaces (se'n substitueixen road, kerb, gutter, island, gore, islandRings; under es manté)
// land: [{ rings, urban, kerb }] (rings = [exterior, forats…]); asphalt: polígons que són calçada segur; rails: línies
export function realSurfaces(r, { items, cuts, land, asphalt = [], rails = [], SIZE, tile = 400, margin = 30 }) {
  const N = Math.ceil(SIZE / tile);
  const index = (arr) => {
    const g = new Map();
    for (const o of arr) for (let j = Math.max(0, Math.floor((o.bb[1] - margin) / tile)); j <= Math.min(N - 1, Math.floor((o.bb[3] + margin) / tile)); j++)
      for (let i = Math.max(0, Math.floor((o.bb[0] - margin) / tile)); i <= Math.min(N - 1, Math.floor((o.bb[2] + margin) / tile)); i++) { const k = j * N + i; let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(o); }
    return g;
  };
  // polígon amb forats → àrea de Clipper (exterior menys forats, sense dependre de l'orientació)
  const areaOf = (rings) => { const o = toP(rings[0]); if (!Clipper.Orientation(o)) o.reverse(); return rings.length > 1 ? diff([o], union(rings.slice(1).map((h) => { const q = toP(h); if (!Clipper.Orientation(q)) q.reverse(); return q; }))) : [o]; };
  const bbR = (ring) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of ring) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); } return [x0, y0, x1, y1]; };
  const road = [], under = [];
  for (const it of items) {
    if (it.line.length < 2) continue;
    const p = strip(it.line, it.width);
    if (it.under) { if (p.length) under.push({ p, cls: it.cls, bb: bboxOf(p) }); continue; }
    if (p.length) road.push({ p, wide: it.kerbless ? null : strip(it.line, it.width + (it.cls <= 1 ? 4 : 9)), big: strip(it.line, it.width + 12), cls: it.cls, bb: bboxOf(p), bridge: !!it.bridge, viaduct: !!it.viaduct });
  }
  const gR = index(road), gU = index(under);
  const gL = index(land.map((l) => ({ ...l, bb: bbR(l.rings[0]) })));
  const gA = index(asphalt.map((rings) => ({ rings, bb: bbR(rings[0]) })));
  const gT = index(rails.map((line) => { const p = strip(line, 5.6); return { p, bb: bboxOf(p) }; }).filter((o) => o.p.length));
  const gC = index(cuts.map((c) => ({ p: [toP(c)], bb: bboxOf([toP(c)]) })));
  const out = { road: new Map(), under: new Map(), kerb: [], gutter: [], islandRings: [], n: 0 };
  const push = (arr, paths) => { for (const e of exPolys(paths)) { const o = dpRing(e.outer, 0.004); if (o.length > 2) arr.push({ outer: o, holes: e.holes.map((h) => dpRing(h, 0.004)).filter((h) => h.length > 2) }); } };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, R = gR.get(k) || [], RU = gU.get(k) || [];
    if (!R.length && !RU.length) continue;
    out.n++;
    const x0 = i * tile, y0 = j * tile;
    const rect = (m) => [toP([[x0 - m, y0 - m], [x0 + tile + m, y0 - m], [x0 + tile + m, y0 + tile + m], [x0 - m, y0 + tile + m]])];
    const T = rect(0), TM = rect(margin);
    const L = gL.get(k) || [];
    const clipL = (f) => union(L.filter(f).flatMap((l) => inter(areaOf(l.rings), TM)));
    const landAll = clipL(() => true), urban = clipL((l) => l.urban), kerbLand = clipL((l) => l.kerb);
    const cut = union((gC.get(k) || []).flatMap((o) => o.p));
    const solid = union([...landAll, ...(gT.get(k) || []).flatMap((o) => o.p), ...cut]);
    // (els ponts van a part: no els talla ni la via del tren ni la boca de túnel que tenen a sota)
    const RG = R.filter((o) => !o.bridge), RB = R.filter((o) => o.bridge), urb9 = grow(urban, 9);
    const proc = union(RG.flatMap((o) => o.p));
    const wide = inter(union(RG.filter((o) => o.wide).flatMap((o) => o.wide)), urb9);
    // tauler: l'amplada deduïda menys les voreres reals (les illes de sota —el verd d'una rotonda sota un viaducte— no el
    // tallen), més el que la base hi afegeix fins a les voreres
    // (els viaductes d'autopista no tenen voreres: el que la base dibuixa a sota —voreres, illes— no els talla)
    const deck = RB.length ? union([...RB.filter((o) => o.viaduct).flatMap((o) => o.p), ...diff(union(RB.filter((o) => !o.viaduct).flatMap((o) => o.p)), kerbLand), ...diff(inter(union(RB.filter((o) => !o.viaduct).flatMap((o) => o.wide)), urb9), landAll)]) : [];
    const asph = union((gA.get(k) || []).flatMap((a) => inter(areaOf(a.rings), TM)));
    // (obertura de 0,5 m: fora llengües primes entre illes que no són calçada)
    let car = union([...diff(union([...proc, ...wide, ...asph]), solid), ...deck]);
    car = dpPaths(inter(grow(grow(car, -0.5), 0.5), union([...car])), 0.03);
    const small = [];
    for (const e of exPolys(car)) for (const h of e.holes) {
      const a = Math.abs(Clipper.Area(toP(h))) / (S * S);
      if (a >= 5000) continue;
      small.push(posP(h));
      let cx = 0, cz = 0; for (const q of h) { cx += q[0] / h.length; cz += q[1] / h.length; }
      if (cx >= x0 && cx < x0 + tile && cz >= y0 && cz < y0 + tile) out.islandRings.push({ ring: h, area: a, c: [cx, cz] });
    }
    // calçada per classes: cada classe agafa la calçada real de la vora de les seves vies; el que sobra, a la més baixa
    const classes = [...new Set(R.map((o) => o.cls))].sort((a, b) => a - b);
    let rest = car;
    for (const c of classes) {
      const U = inter(union(R.filter((o) => o.cls === c).flatMap((o) => o.big)), car);
      if (!out.road.has(c)) out.road.set(c, []);
      push(out.road.get(c), inter(U, T));
      rest = diff(rest, U);
    }
    if (rest.length && classes.length) push(out.road.get(classes[0]), inter(grow(rest, 0.05), inter(car, T)));
    // vies per sota (trinxeres, passos inferiors): es veuen on la base no hi té res a sobre (ni calçada ni terra ferma);
    // l'illa d'una rotonda sobre una trinxera no és terra ferma a la base, i la via s'hi veu
    if (RU.length) {
      const top = union([...car, ...landAll, ...cut]);
      for (const c of [...new Set(RU.map((o) => o.cls))]) {
        if (!out.under.has(c)) out.under.set(c, []);
        push(out.under.get(c), inter(diff(union(RU.filter((o) => o.cls === c).flatMap((o) => o.p)), top), T));
      }
    }
    const zone = union([...kerbLand, ...small]);
    const kerb = diff(inter(diff(dpPaths(grow(car, 0.18), 0.02), car), zone), car);
    const gutter = inter(diff(car, dpPaths(grow(car, -0.35), 0.02)), grow(kerb, 0.4));
    push(out.gutter, inter(gutter, T));
    push(out.kerb, inter(kerb, T));
  }
  r.road = out.road; r.under = out.under; r.kerb = out.kerb; r.gutter = out.gutter; r.islandRings = out.islandRings; r.island = []; r.gore = []; r.sidewalk = [];
  r.stats.real = out.n;
  return r;
}

// Polígon net per triangular: obertura de 3 mm (treu estelles i punts de contacte) i anells estrictament simples.
// earcut, amb estelles d'un mil·límetre que s'autocreuen o forats d'un centímetre quadrat, torna triangles escombraria
// que es pinten per sobre de la calçada (pushPoly, a build-map.mjs, hi recorre quan l'àrea triangulada no quadra).
export function cleanPoly(outer, holes = []) {
  const src = holes.length ? boolOp(ClipType.ctDifference, [posP(outer)], holes.map(posP)) : [posP(outer)];
  const off = (p, d) => { const o = new ClipperOffset(2, 0.03 * S); o.AddPaths(p, JoinType.jtMiter, EndType.etClosedPolygon); const r = new Paths(); o.Execute(r, d * S); return r; };
  const c = new Clipper();
  c.StrictlySimple = true;
  c.AddPaths(off(off(src, -0.003), 0.003), PolyType.ptSubject, true);
  const t = new PolyTree();
  c.Execute(ClipType.ctUnion, t, NZ, NZ);
  return ClipperLib.JS.PolyTreeToExPolygons(t).map((e) => ({ outer: fromP(e.outer), holes: e.holes.map(fromP) })).filter((e) => e.outer.length > 2);
}
