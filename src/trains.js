// Trens de l'FGC (línia Barcelona-Vallès) per les vies reals (scripts/rails.mjs).
//
// Sincronització en temps real (S1 i S2 dins el terme municipal de Sant Cugat) a través de /api/trens
// (amb memòria cau compartida a la CDN de Netlify i silenci nocturn fora d'horari FGC).
// Si l'API no respon o no hi ha connexió, cau automàticament a la simulació local.
//
// Cada tren és una composició de 4 cotxes articulats (sèries 112/113/115) que segueixen la via
// (cada cotxe amb els dos bogis sobre la via: als revolts es dobleguen com de debò).
// Es dibuixen amb la mateixa crida instanciada que els cotxes (src/traffic.js): tipus 5 (cotxe), 6 i 7 (cabina).

const XO = globalThis.__trafficOpt || {};
const V_MAX = 25; // 90 km/h
const A_ACC = 0.75, B_DEC = 0.9; // m/s²
const GAP = 0.7; // entre cotxes
// colors de les línies (la franja de les cabines): S1 Terrassa, taronja; S2 Sabadell, verd FGC
const FGC_GREEN = [0.42, 0.7, 0.18];
const FGC_S1 = [0.93, 0.45, 0.12];
const CS = 9; // valors per cotxe

// Les 8 estacions FGC dins el terme municipal de Sant Cugat [x, z, estada típica en segons]
const STATIONS = {
  LP: [7610, 9919, 25], // Les Planes
  LF: [6088, 7928, 25], // La Floresta
  VD: [5692, 6489, 25], // Valldoreix
  SC: [6529, 5390, 38], // Sant Cugat Centre (enllaç S1/S2: parada una mica més llarga)
  MS: [5147, 5222, 25], // Mira-sol
  HG: [3894, 4435, 25], // Hospital General
  VO: [6109, 3932, 25], // Volpelleres
  SJ: [6402, 2918, 25], // Sant Joan
};

// Horari de servei S1/S2 al pas per Sant Cugat (Europe/Madrid):
//  - dl–dv matinada (nits de dg a dj): aturat de 01:00 a 04:55
//  - ds–dg matinada (nits de dv i ds): aturat de 03:00 a 04:55
const madridFmt = typeof Intl !== 'undefined'
  ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  : null;

function isFgcServiceOpen(now = new Date()) {
  if (!madridFmt) return true;
  const parts = Object.fromEntries(madridFmt.formatToParts(now).map((p) => [p.type, p.value]));
  const mins = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  const weekendMorning = parts.weekday === 'Sat' || parts.weekday === 'Sun';
  const closeMins = weekendMorning ? 180 : 60;
  return !(mins >= closeMins && mins < 295);
}

export function parseRails(buf) {
  const R = JSON.parse(new TextDecoder().decode(buf));
  const T = R.tracks.map((t) => {
    const n = t.p.length / 2, px = new Float32Array(n), pz = new Float32Array(n), cum = new Float32Array(n), vmax = new Float32Array(n);
    for (let i = 0; i < n; i++) { px[i] = t.p[i * 2] / 20; pz[i] = t.p[i * 2 + 1] / 20; if (i) cum[i] = cum[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]); }
    // velocitat de corba: radi amb punts a ~12 m a banda i banda
    let j0 = 0, j1 = 0;
    for (let i = 0; i < n; i++) {
      while (j0 < i && cum[i] - cum[j0 + 1] >= 12) j0++;
      while (j1 < n - 1 && cum[j1] - cum[i] < 12) j1++;
      let v = V_MAX;
      if (j0 < i && j1 > i) {
        const ax = px[i] - px[j0], az = pz[i] - pz[j0], bx = px[j1] - px[i], bz = pz[j1] - pz[i];
        const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
        const th = Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb || 1))));
        if (th > 1e-3) v = Math.min(V_MAX, Math.max(7, Math.sqrt(0.7 * ((la + lb) / 2 / th))));
      }
      vmax[i] = v;
    }
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, px[i]); x1 = Math.max(x1, px[i]); z0 = Math.min(z0, pz[i]); z1 = Math.max(z1, pz[i]); }
    // vector global del tram per identificar sentit ascendent (cap al Vallès) vs descendent (cap a Barcelona)
    const gdx = px[n - 1] - px[0], gdz = pz[n - 1] - pz[0], gl = Math.hypot(gdx, gdz) || 1;
    const ascDot = (gdx / gl) * -0.3 + (gdz / gl) * -0.95; // > 0 si la geometria avança cap al Vallès
    return { px, pz, cum, vmax, len: cum[n - 1], dir: t.d, layer: t.l, next: t.n, s1: !!t.s1, hidden: !!t.h, ascDot, bb: [x0, z0, x1, z1], stops: [] };
  });
  for (const [ti, s, L] of R.stops) {
    const t = T[ti];
    if (!t) continue;
    // etiquetar cada andana amb el codi d'estació FGC i la seva estada habitual
    let lo = 0, hi = t.cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.cum[m] <= s) lo = m; else hi = m; }
    const l = t.cum[lo + 1] - t.cum[lo] || 1e-6, f = (s - t.cum[lo]) / l;
    const sx = t.px[lo] + (t.px[lo + 1] - t.px[lo]) * f, sz = t.pz[lo] + (t.pz[lo + 1] - t.pz[lo]) * f;
    let code = null, dwell = 25, best = 140;
    for (const [k, [kx, kz, kd]] of Object.entries(STATIONS)) {
      const d = Math.hypot(sx - kx, sz - kz);
      if (d < best) { best = d; code = k; dwell = kd; }
    }
    t.stops.push([s, L, code, dwell]);
  }
  // nodes dels extrems (a 2 m): on es troben tres extrems o més hi ha un canvi d'agulles (bloqueig: un tren a la vegada)
  const nid = new Map(), cnt = [];
  const node = (x, z) => { const k = Math.round(x / 2) + ',' + Math.round(z / 2); let id = nid.get(k); if (id === undefined) { nid.set(k, (id = cnt.length)); cnt.push(0); } cnt[id]++; return id; };
  for (const t of T) { const n = t.px.length; t.na = node(t.px[0], t.pz[0]); t.nb = node(t.px[n - 1], t.pz[n - 1]); }
  T.sw = cnt.map((c) => c >= 3);
  for (const t of T) t.stops.sort((a, b) => a[0] - b[0]);
  T.decks = R.decks || [];
  T.occ = R.occ || []; // qui tapa qui (src/occlusion.js)
  return T;
}

export function createTrains() {
  let T = null;
  const trains = [];
  const P = new Float64Array(4);
  // punt i direcció a la distància s de la via (cerca binària)
  const at = (t, s) => {
    const c = t.cum, n = c.length;
    let lo = 0, hi = n - 1;
    if (s <= 0) hi = 1; else if (s >= t.len) lo = n - 2; else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    const i = Math.min(lo, n - 2), l = c[i + 1] - c[i] || 1e-6, dx = (t.px[i + 1] - t.px[i]) / l, dz = (t.pz[i + 1] - t.pz[i]) / l, f = s - c[i];
    P[0] = t.px[i] + dx * f; P[1] = t.pz[i] + dz * f; P[2] = dx; P[3] = dz;
    return P;
  };
  const vAt = (t, s) => {
    const c = t.cum; let lo = 0, hi = c.length - 1;
    if (s <= 0) return t.vmax[0]; if (s >= t.len) return t.vmax[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    return Math.min(t.vmax[lo], t.vmax[hi]);
  };
  const region = [0, 0, 0, 0], vis = [0, 0, 0, 0];
  let uid = 0;
  let filled = false;

  // ---------- estat de sincronització en temps real ----------
  const LIVE_ENABLED = !XO.simTrains && typeof fetch === 'function';
  const POLL_MS = 20000;
  let liveMode = LIVE_ENABLED; // false només si cau a simulació per errors repetits
  let liveClosed = false;
  let liveFails = 0;
  let liveTimer = null;
  let lastFetchTs = 0;
  let lastUpdateTs = 0;
  let polling = false;
  let started = false;

  // ---------- un tren ----------
  // hist: les vies per on ha passat [via, sentit, entrada, sortida]; la del cap és la darrera (sense sortida)
  function make(ti, sg, s, entered, opts = null) {
    // unitats de 4 cotxes (Mc-M-R-Mc), 79,5 m entre topalls i 2,75 m d'amplada (sèries 112, 113 i 115)
    const nc = 4, Lc = (79.5 - 3 * GAP) / 4;
    const t = T[ti];
    const lin = opts?.lin || (t.s1 ? 'S1' : null);
    return {
      id: ++uid,
      liveId: opts?.liveId || null,
      lin,
      dir: opts?.dir || null,
      liveTarget: opts?.liveTarget || null,
      lastSeen: opts?.lastSeen || 0,
      holds: [], app: -1, appD: 0, ti, sg, s,
      v: opts?.v ?? Math.min(vAt(t, s), 12 + Math.random() * 8),
      nc, Lc, len: nc * Lc + (nc - 1) * GAP,
      hist: [[ti, sg, entered, NaN]], nxt: -2, dwell: 0, done: -1e9,
      alpha: opts?.alpha ?? (filled ? 0 : 1), fade: 1,
      col: lin === 'S1' ? FGC_S1 : FGC_GREEN,
      // (pantògraf: al cotxe motor del mig)
      panto: 0b0010,
      // per cotxe: x, z, dirX, dirZ, visible, i el pla de la boca del túnel (x, z, normal cap a dins; normal 0: cap)
      cars: new Float32Array(nc * CS),
      prev: new Float32Array(nc * CS),
    };
  }

  // comprova si una branca porta cap a la S1 (Mira-sol / Hospital General), mirant fins a 2 salts
  const leadsToS1 = (code, depth = 2) => {
    const ti = code >> 1, u = T[ti];
    if (!u) return false;
    if (u.s1) return true;
    if (depth <= 0) return false;
    const outEnd = (code & 1) ? 0 : 1;
    return u.next[outEnd].some((nx) => leadsToS1(nx, depth - 1));
  };

  // evita branques curtes sense sortida (p. ex. un canvi d'agulles en contra-sentit) quan hi ha continuació
  const filterAlive = (list) => {
    if (list.length <= 1) return list;
    const alive = list.filter((code) => {
      const u = T[code >> 1], outE = (code & 1) ? 0 : 1;
      return !(u.len < 200 && u.next[outE].length === 0);
    });
    return alive.length ? alive : list;
  };

  // via següent (a l'extrem cap on va): -1 si s'acaba
  const pickNext = (tr) => {
    const t = T[tr.ti], raw = t.next[tr.sg > 0 ? 1 : 0];
    if (!raw.length) return -1;
    const list = filterAlive(raw);
    if (list.length === 1) return list[0];
    // als canvis d'agulles (Sant Cugat Centre): respecta la branca de la línia real
    if (tr.lin === 'S1') {
      const m = list.find((c) => leadsToS1(c));
      if (m !== undefined) return m;
    } else if (tr.lin === 'S2') {
      const m = list.find((c) => !leadsToS1(c));
      if (m !== undefined) return m;
    }
    return list[(Math.random() * list.length) | 0];
  };

  // omple l'historial enrere fins a 3 trams perquè els 4 cotxes es vegin sencers en aparèixer prop d'un canvi
  function backfillHist(tr) {
    let curTi = tr.ti, curSg = tr.sg;
    let avail = curSg > 0 ? tr.s : T[curTi].len - tr.s;
    let guard = 0;
    while (avail < tr.len + 5 && guard++ < 3) {
      const startEnd = curSg > 0 ? 0 : 1;
      const entryCode = curTi * 2 + startEnd;
      let prevTi = -1, prevSg = 1, bestRank = -1;
      for (let i = 0; i < T.length; i++) {
        if (T[i].len < 3) continue;
        let sg = 0;
        if (T[i].next[1].includes(entryCode) && (T[i].dir === 0 || T[i].dir === 1)) sg = 1;
        else if (T[i].next[0].includes(entryCode) && (T[i].dir === 0 || T[i].dir === -1)) sg = -1;
        if (!sg) continue;
        const matchLin = tr.lin === 'S1' ? (T[i].s1 ? 2 : 0) : tr.lin === 'S2' ? (!T[i].s1 ? 2 : 0) : 1;
        const rank = matchLin + (T[i].len > 50 ? 1 : 0);
        if (rank > bestRank) { bestRank = rank; prevTi = i; prevSg = sg; }
      }
      if (prevTi < 0) break;
      const pt = T[prevTi];
      tr.hist[0][2] = curSg > 0 ? 0 : T[curTi].len;
      tr.hist.unshift([prevTi, prevSg, prevSg > 0 ? 0 : pt.len, prevSg > 0 ? pt.len : 0]);
      avail += pt.len;
      curTi = prevTi; curSg = prevSg;
    }
  }

  // projecta una posició real (x, z, lin, dir, st) sobre el tram de rails.bin més adequat
  function snapLive(rec, trainLen = 79.5) {
    const wantAsc = rec.dir !== 'D';
    // 1) si l'API diu que està estacionat a una de les 8 estacions, encaixa directament a la seva andana
    if (rec.st && STATIONS[rec.st]) {
      let best = null, bestScore = 1e9;
      for (let ti = 0; ti < T.length; ti++) {
        const t = T[ti];
        const sg = t.dir || (wantAsc ? (t.ascDot >= 0 ? 1 : -1) : (t.ascDot >= 0 ? -1 : 1));
        if ((t.ascDot * sg > 0) !== wantAsc) continue;
        for (const [ss, L, code] of t.stops) {
          if (code !== rec.st) continue;
          const stopS = Math.max(1, Math.min(t.len - 1.5, ss + sg * Math.min(trainLen, L + 10) / 2));
          at(t, stopS);
          const dist = Math.hypot(P[0] - rec.x, P[1] - rec.z);
          const branchPen = rec.lin === 'S1' ? (t.s1 ? 0 : 10) : (t.s1 ? 10 : 0);
          if (dist + branchPen < bestScore) {
            bestScore = dist + branchPen;
            best = { ti, sg, s: stopS, stopCenter: ss, dist };
          }
        }
      }
      if (best) return best;
    }

    // 2) en circulació: cerca el punt més proper en una via compatible amb el sentit i la línia
    let best = null, bestScore = 1e9;
    for (let ti = 0; ti < T.length; ti++) {
      const t = T[ti];
      // descarta micro-trams (< 5 m) i vies fora de caixa
      if (t.len < 5) continue;
      if (rec.x < t.bb[0] - 180 || rec.x > t.bb[2] + 180 || rec.z < t.bb[1] - 180 || rec.z > t.bb[3] + 180) continue;
      const sg = t.dir || (wantAsc ? (t.ascDot >= 0 ? 1 : -1) : (t.ascDot >= 0 ? -1 : 1));
      if ((t.ascDot * sg > 0) !== wantAsc) continue;
      // mai no encaixis en un tram curt sense sortida (p. ex. canvi d'agulles en contra-sentit)
      if (t.len < 60 && t.next[sg > 0 ? 1 : 0].length === 0) continue;
      const n = t.px.length;
      let localBestD = 1e9, localS = 0;
      for (let i = 0; i < n - 1; i++) {
        const ax = t.px[i], az = t.pz[i], ex = t.px[i + 1] - ax, ez = t.pz[i + 1] - az;
        const l2 = ex * ex + ez * ez || 1e-9;
        const u = Math.max(0, Math.min(1, ((rec.x - ax) * ex + (rec.z - az) * ez) / l2));
        const d = Math.hypot(rec.x - ax - ex * u, rec.z - az - ez * u);
        if (d < localBestD) { localBestD = d; localS = t.cum[i] + u * (t.cum[i + 1] - t.cum[i]); }
      }
      if (localBestD > 160) continue;
      // preferència de branca (S1 vs S2)
      const branchPen = rec.lin === 'S1' ? (t.s1 ? 0 : 20) : (t.s1 ? 20 : 0);
      const score = localBestD + branchPen;
      if (score < bestScore) {
        bestScore = score;
        // geo_point_2d és el centre del tren; tr.s és el morro (+trainLen/2). Si passa del final del tram, avança a la via següent
        let curTi = ti, curSg = sg, sHead = localS + sg * (trainLen * 0.5);
        for (let hop = 0; hop < 3; hop++) {
          const ct = T[curTi];
          const over = curSg > 0 ? sHead - ct.len : -sHead;
          if (over <= 0) break;
          const raw = ct.next[curSg > 0 ? 1 : 0];
          if (!raw.length) { sHead = curSg > 0 ? ct.len - 1 : 1; break; }
          const list = filterAlive(raw);
          const code = list.length === 1 ? list[0] : rec.lin === 'S1' ? (list.find((c) => leadsToS1(c)) ?? list[0]) : rec.lin === 'S2' ? (list.find((c) => !leadsToS1(c)) ?? list[0]) : list[0];
          curTi = code >> 1; curSg = (code & 1) ? -1 : 1;
          sHead = curSg > 0 ? over : T[curTi].len - over;
        }
        const ft = T[curTi];
        best = { ti: curTi, sg: curSg, s: Math.max(1, Math.min(ft.len - 1, sHead)), stopCenter: null, dist: localBestD };
      }
    }
    return best;
  }

  // via següent seguint la línia (S1 cap a Mira-sol / Hospital General, S2 cap a Volpelleres / Sant Joan); -1 si s'acaba
  const nextFor = (ti, sg, lin) => {
    const raw = T[ti].next[sg > 0 ? 1 : 0];
    if (!raw.length) return -1;
    const list = filterAlive(raw);
    if (list.length === 1) return list[0];
    if (lin === 'S1') return list.find((c) => leadsToS1(c)) ?? list[0];
    if (lin === 'S2') return list.find((c) => !leadsToS1(c)) ?? list[0];
    return list[0];
  };

  // distància endavant per les vies des de (ti, sg, s) fins a (targetTi, targetS), o NaN si no s'hi arriba
  function fwdDist(ti, sg, s, lin, targetTi, targetS, maxFwd) {
    if (ti === targetTi) { const d = (targetS - s) * sg; return d >= 0 ? d : NaN; }
    let curTi = ti, curSg = sg;
    let dist = curSg > 0 ? T[curTi].len - s : s;
    let hops = 0;
    while (dist < maxFwd && hops++ < 80) {
      const code = nextFor(curTi, curSg, lin);
      if (code < 0) break;
      const j = code >> 1, nt = T[j], nsg = (code & 1) ? -1 : 1;
      if (j === targetTi) return dist + (nsg > 0 ? targetS : nt.len - targetS);
      dist += nt.len;
      curTi = j; curSg = nsg;
    }
    return NaN;
  }

  // avança d metres per les vies des de (ti, sg, s) seguint la línia (s'atura al final si la via s'acaba)
  function walk(ti, sg, s, lin, d) {
    let curTi = ti, curSg = sg, cs = s + sg * d;
    for (let hop = 0; hop < 80; hop++) {
      const ct = T[curTi];
      const over = curSg > 0 ? cs - ct.len : -cs;
      if (over <= 0) break;
      const code = nextFor(curTi, curSg, lin);
      if (code < 0) { cs = curSg > 0 ? ct.len - 1 : 1; break; }
      curTi = code >> 1; curSg = (code & 1) ? -1 : 1;
      cs = curSg > 0 ? over : T[curTi].len - over;
    }
    return { ti: curTi, sg: curSg, s: Math.max(0.5, Math.min(T[curTi].len - 0.5, cs)) };
  }

  // distància amb signe (+ endavant, − enrere) des del cap del tren fins a un objectiu (ti, s) seguint les vies
  // (amb les dades d'FGC cada ~2 minuts, l'objectiu pot ser uns quants quilòmetres endavant o enrere)
  function signedTrackDist(tr, targetTi, targetS, targetSg = tr.sg, maxFwd = 6000) {
    if (tr.ti === targetTi) return (targetS - tr.s) * tr.sg;
    const f = fwdDist(tr.ti, tr.sg, tr.s, tr.lin, targetTi, targetS, maxFwd);
    if (!Number.isNaN(f)) return f;
    // enrere: el tren ja ha passat l'objectiu (mirem endavant des de l'objectiu fins al tren)
    if (!T[targetTi]) return NaN;
    const b = fwdDist(targetTi, targetSg, targetS, tr.lin, tr.ti, tr.s, maxFwd);
    return Number.isNaN(b) ? NaN : -b;
  }

  // Les dades d'FGC es renoven cada ~2 minuts (no a cada consulta): cada posició es fa servir amb la seva hora real
  // (dts, de record_timestamp) i, a partir d'aquí, s'extrapola on és ara el tren a la velocitat comercial (amb les parades).
  const V_COM = 10; // m/s, velocitat comercial habitual per Sant Cugat amb les parades (mesurada amb les dades d'FGC)
  const MAX_EXTRAP = 180; // s: més enllà no extrapolem (dades massa antigues)
  let lastSig = '';
  let lastDataTs = 0;
  let liveEver = false;

  // on hauria de ser ara el cap del tren segons l'última dada d'FGC: [ti, sg, s] i si encara és aturat a l'andana
  function liveExpected(lt, lin, now) {
    const age = (now - lt.ts) / 1000; // (lt.ts ja inclou l'estada a l'andana si l'API deia «estacionat»)
    if (age <= 0) return { ti: lt.ti, sg: lt.sg, s: lt.s, held: !!lt.st, wait: -age };
    const w = walk(lt.ti, lt.sg, lt.s, lin, Math.min(age, MAX_EXTRAP) * lt.speed);
    w.held = false; w.wait = 0;
    return w;
  }

  // col·loca un tren directament en una posició (sense historial: el reconstrueix enrere)
  function placeAt(tr, pos) {
    tr.ti = pos.ti; tr.sg = pos.sg; tr.s = pos.s;
    tr.hist = [[pos.ti, pos.sg, pos.sg > 0 ? 0 : T[pos.ti].len, NaN]];
    backfillHist(tr);
    tr.nxt = pickNext(tr);
    tr.done = -1e9;
    tr.stopAt = null;
    tr.dwell = 0;
  }

  // aplica un snapshot rebut de /api/trens (snapshotTs ja descompta la capçalera HTTP Age de la CDN)
  function applyLiveSnapshot(payload, snapshotTs = Date.now()) {
    if (!T) return;
    const now = Date.now();
    liveClosed = !!payload.closed;
    if (!liveMode) {
      // tornem de simulació a directe: netegem els trens simulats
      trains.length = 0;
      liveMode = true;
    }
    liveEver = true;
    const list = (Array.isArray(payload.trains) ? payload.trains : []).filter((r) => r && r.id);
    // la mateixa captura d'FGC que l'última vegada: no hi ha informació nova (només confirma que els trens hi són)
    const sig = list.map((r) => r.id + ':' + r.x + ',' + r.z + ',' + (r.st || '')).sort().join('|');
    const dts = Number(payload.dts) || 0;
    if (sig === lastSig && (!dts || dts === lastDataTs)) {
      for (const tr of trains) if (tr.liveId && list.some((r) => r.id === tr.liveId)) tr.lastSeen = now;
      return;
    }
    lastSig = sig;
    // hora real de la dada: la d'FGC si la tenim (mai en el futur), si no, la de la consulta
    const dataTs = dts ? Math.min(dts, snapshotTs) : snapshotTs;
    lastDataTs = dts || 0;
    const seen = new Set();

    for (const rec of list) {
      const snap = snapLive(rec);
      if (!snap) continue;
      seen.add(rec.id);
      const lin = rec.lin || null;
      const existing = trains.find((t) => t.liveId === rec.id);

      // velocitat comercial mesurada entre dues dades d'FGC (inclou les parades pel camí)
      let speed = existing?.liveTarget?.speed ?? V_COM;
      const pt = existing?.liveTarget;
      if (pt && pt.dts < dataTs) {
        const dtS = (dataTs - pt.dts) / 1000;
        if (dtS >= 20 && dtS <= 420) {
          const moved = fwdDist(pt.ti, pt.sg, pt.s, lin, snap.ti, snap.s, 8000);
          if (!Number.isNaN(moved)) speed = Math.max(4, Math.min(20, speed * 0.4 + (moved / dtS) * 0.6));
        }
      }
      // estacionat: hi seguirà fins acabar l'estada habitual de l'estació (comptada des de l'hora de la dada)
      const dwell = rec.st ? (STATIONS[rec.st]?.[2] ?? 25) : 0;
      const liveTarget = { ti: snap.ti, sg: snap.sg, s: snap.s, stopCenter: snap.stopCenter, st: rec.st || null, dts: dataTs, ts: dataTs + dwell * 1000, speed };
      const exp = liveExpected(liveTarget, lin, now);

      if (existing) {
        existing.lastSeen = now;
        existing.lin = lin || existing.lin;
        existing.col = existing.lin === 'S1' ? FGC_S1 : FGC_GREEN;
        existing.liveTarget = liveTarget;
        existing.fadeOut = false;
        const d = signedTrackDist(existing, exp.ti, exp.s, exp.sg);
        if (Number.isNaN(d) || Math.abs(d) > 700) {
          // massa lluny per atrapar-lo amb suavitat (p. ex. la pestanya havia estat en segon pla): el reposicionem
          placeAt(existing, exp);
          existing.v = exp.held ? 0 : Math.min(vAt(T[exp.ti], exp.s), 14);
          if (exp.held) { existing.dwell = exp.wait; existing.stopAt = snap.stopCenter; }
          existing.alpha = 0;
          poseTrain(existing);
          existing.prev.set(existing.cars);
        } else if (existing.dwell > 0 && d > 40 && !exp.held) {
          // aturat per predicció local però el real ja és més endavant: arrenca
          existing.dwell = 0;
          if (existing.stopAt !== null && existing.stopAt !== undefined) existing.done = existing.stopAt;
          existing.stopAt = null;
        }
      } else {
        const tr = make(exp.ti, exp.sg, exp.s, exp.sg > 0 ? 0 : T[exp.ti].len, {
          liveId: rec.id,
          lin,
          dir: rec.dir,
          liveTarget,
          lastSeen: now,
          v: exp.held ? 0 : Math.min(vAt(T[exp.ti], exp.s), 14),
          alpha: 0,
        });
        backfillHist(tr);
        tr.nxt = pickNext(tr);
        if (exp.held) { tr.dwell = exp.wait; tr.stopAt = snap.stopCenter; }
        poseTrain(tr);
        tr.prev.set(tr.cars);
        trains.push(tr);
      }
    }

    // trens que ja no arriben a l'API: si són prop de la vora, els deixem sortir suaument; si desapareixen a l'interior
    // (p. ex. canvi d'ID d'FGC o fi de servei) o un altre tren ocupa el seu lloc, s'esvaeixen de seguida
    for (const tr of trains) {
      if (tr.liveId && !seen.has(tr.liveId)) {
        tr.liveTarget = null;
        at(T[tr.ti], Math.max(0, Math.min(T[tr.ti].len, tr.s)));
        const nearEdge = P[1] > 9400 || P[1] < 3200 || P[0] < 4200;
        const overlapped = trains.some((o) => o !== tr && o.liveId && seen.has(o.liveId) && o.ti === tr.ti && Math.abs(o.s - tr.s) < 110);
        if (!nearEdge || overlapped) tr.fadeOut = true;
      }
    }
  }

  function schedulePoll(delayMs) {
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    if (!LIVE_ENABLED) return;
    liveTimer = setTimeout(pollLive, delayMs);
  }

  async function pollLive() {
    if (!LIVE_ENABLED || !T || polling) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    // si el trànsit està desactivat o el zoom és llunyà (> 30 s sense dibuixar), atura el polling fins que tornin a ser visibles
    if (lastUpdateTs && Date.now() - lastUpdateTs > 30000) return;
    // silenci nocturn: cap crida a /api/trens fora de l'horari FGC; els últims trens s'esvaeixen suaument
    if (!isFgcServiceOpen()) {
      liveClosed = true;
      liveFails = 0;
      if (liveMode) for (const tr of trains) { tr.liveTarget = null; tr.fadeOut = true; }
      lastSig = '';
      schedulePoll(60000);
      return;
    }
    polling = true;
    lastFetchTs = Date.now();
    try {
      const r = await fetch('/api/trens', { headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const ageSec = Math.max(0, Math.min(60, Number(r.headers?.get?.('age')) || 0));
      const snapshotTs = Date.now() - ageSec * 1000;
      const data = await r.json();
      liveFails = 0;
      applyLiveSnapshot(data, snapshotTs);
      schedulePoll(data.closed ? 60000 : POLL_MS);
    } catch (err) {
      liveFails++;
      // si mai no hem rebut dades en directe, després de 2 errors seguits cau a la simulació; si ja en teníem, els trens
      // reals continuen extrapolant-se i només hi caiem després d'uns quants errors (un error puntual no els esborra)
      if (liveFails >= (liveEver ? 5 : 2) && liveMode) {
        console.warn('trens FGC en directe no disponibles, mode simulat:', err?.message || err);
        liveMode = false;
        trains.length = 0;
        filled = false;
        lastSig = '';
        liveEver = false;
      }
      const backoff = Math.min(120000, POLL_MS * Math.pow(1.5, Math.min(liveFails, 5)));
      schedulePoll(backoff);
    } finally {
      polling = false;
    }
  }

  function startLive() {
    if (started || !LIVE_ENABLED) return;
    started = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
        } else {
          const elapsed = Date.now() - lastFetchTs;
          schedulePoll(elapsed >= POLL_MS ? 200 : POLL_MS - elapsed);
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (typeof document === 'undefined' || !document.hidden) schedulePoll(300);
      });
    }
    pollLive();
  }

  // punt a la distància b per darrere del cap, pel camí fet: deixa el punt i la direcció de la via a P, i diu si és dins un
  // túnel (o més enllà del final d'una via sense sortida, o abans de l'entrada coneguda: el tren encara n'ha de sortir).
  // Torna també el sentit de marxa en aquell punt (+1 / −1 respecte de la direcció de la via) a lastSg.
  let lastSg = 1;
  const hiddenAt = (tr, b) => {
    let k = tr.hist.length - 1, pos = tr.s;
    const t0 = T[tr.ti];
    // el cap ha passat el final d'una via sense sortida
    const over = tr.sg > 0 ? tr.s - t0.len : -tr.s;
    if (over > 0 && b < over) { at(t0, tr.s - tr.sg * b); lastSg = tr.sg; return true; }
    for (;;) {
      const [ti, sg, ent] = tr.hist[k];
      const avail = (pos - ent) * sg;
      if (b <= avail || k === 0) {
        at(T[ti], pos - sg * b); lastSg = sg;
        return b > avail || T[ti].hidden;
      }
      b -= avail; k--;
      pos = tr.hist[k][3];
    }
  };
  // cotxes: bogis a 2,4 m de cada extrem, sobre la via; a les boques de túnel el cotxe es retalla al pla de la boca
  function poseTrain(tr) {
    tr.prev.set(tr.cars);
    for (let c = 0; c < tr.nc; c++) {
      const o = c * CS, bf = c * (tr.Lc + GAP), br = bf + tr.Lc, b0 = bf + 2.4, b1 = br - 2.4;
      const hf = hiddenAt(tr, bf), hr = hiddenAt(tr, br), hm = hiddenAt(tr, (bf + br) / 2);
      if (hf && hr && hm) { tr.cars[o + 4] = 0; continue; }
      hiddenAt(tr, b0); const fx = P[0], fz = P[1];
      hiddenAt(tr, b1); const rx = P[0], rz = P[1];
      const dx = fx - rx, dz = fz - rz, dl = Math.hypot(dx, dz) || 1;
      const was = tr.cars[o + 4];
      tr.cars[o] = (fx + rx) / 2; tr.cars[o + 1] = (fz + rz) / 2; tr.cars[o + 2] = dx / dl; tr.cars[o + 3] = dz / dl; tr.cars[o + 4] = 1;
      tr.cars[o + 7] = 0; tr.cars[o + 8] = 0;
      if (hf !== hr) {
        // la boca: on canvia (cerca per bisecció entre els dos extrems del cotxe)
        let a = bf, b = br;
        for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (hiddenAt(tr, m) === hf) a = m; else b = m; }
        hiddenAt(tr, (a + b) / 2);
        const tx = P[2] * lastSg, tz = P[3] * lastSg; // sentit de marxa a la boca
        tr.cars[o + 5] = P[0]; tr.cars[o + 6] = P[1];
        // normal cap a la part amagada: endavant si el davant és dins, enrere si ho és el darrere
        tr.cars[o + 7] = hf ? tx : -tx; tr.cars[o + 8] = hf ? tz : -tz;
      } else if (hm) { tr.cars[o + 4] = 0; continue; }
      if (!was) for (let q = 0; q < 4; q++) tr.prev[o + q] = tr.cars[o + q];
    }
  }
  // les vies que farà a continuació: [codi (via·2 + extrem d'entrada), distància fins a l'entrada]; la segona només si la
  // primera és curta i no té alternativa (els trams curts dels canvis d'agulles)
  const RT = [[-1, 0], [-1, 0]];
  function route(tr) {
    const t = T[tr.ti], toEnd = tr.sg > 0 ? t.len - tr.s : tr.s;
    RT[0][0] = tr.nxt; RT[0][1] = toEnd; RT[1][0] = -1;
    if (tr.nxt >= 0) {
      const u = T[tr.nxt >> 1], nx = u.next[(tr.nxt & 1) ? 0 : 1];
      if (u.len < 200 && nx.length === 1) { RT[1][0] = nx[0]; RT[1][1] = toEnd + u.len; }
    }
    return RT;
  }
  // distància fins al darrere del tren de davant (pel mateix camí: aquesta via i les següents que farà), o Infinity
  function gapAhead(tr, look) {
    let best = Infinity;
    const r = route(tr);
    const mine = [[r[0][0], r[0][1]], [r[1][0], r[1][1]]];
    // els nodes de canvi d'agulles per on passarà: el final de la via i, si la següent és curta, el final d'aquella
    const t0 = T[tr.ti], nodeAhead1 = tr.sg > 0 ? t0.nb : t0.na, dAhead1 = mine[0][1];
    let nodeAhead2 = -1, dAhead2 = 0;
    if (mine[0][0] >= 0) { const u = T[mine[0][0] >> 1]; nodeAhead2 = mine[0][0] & 1 ? u.na : u.nb; dAhead2 = dAhead1 + u.len; }
    for (const o of trains) {
      if (o === tr) continue;
      // de cap a cua: el tros de cada via que ocupa
      let rem = o.len, pos = o.s;
      for (let k = o.hist.length - 1; k >= 0 && rem > 0; k--) {
        const [ti, sg, ent] = o.hist[k];
        if (k < o.hist.length - 1) pos = o.hist[k][3];
        const cov = Math.min(rem, Math.max(0, (pos - ent) * sg));
        const rear = pos - sg * cov;
        rem -= cov;
        if (ti === tr.ti) {
          if (sg === tr.sg) { const d = (rear - tr.s) * tr.sg; if (d > -1 && d < best) best = Math.max(0, d); }
          else { const d = (pos - tr.s) * tr.sg; if (d > 0 && d < best) best = d; } // (de cara, a la via única)
        } else for (const [code, dist] of mine) {
          if (code < 0 || ti !== code >> 1) continue;
          const nsg = code & 1 ? -1 : 1, nent = code & 1 ? T[ti].len : 0;
          const d = dist + (sg === nsg ? (rear - nent) * nsg : (pos - nent) * nsg);
          if (d < best) best = d;
        }
      }
      // canvis d'agulles: el que ja el té ocupat (amb el cos) o hi arribarà abans el passa primer
      for (let q = 0; q < 2; q++) {
        const N = q ? nodeAhead2 : nodeAhead1, dN = q ? dAhead2 : dAhead1;
        if (N < 0 || !T.sw[N] || dN > 600) continue;
        if (o.holds.includes(N)) { best = Math.min(best, dN - 15); continue; }
        if (o.app === N) {
          const me = dN / Math.max(tr.v, 2), th = o.appD / Math.max(o.v, 2);
          if (th < me || (th === me && o.id < tr.id)) best = Math.min(best, dN - 15);
        }
      }
      // un altre que va a la mateixa via des d'una altra branca (unió de vies): passa qui hi arriba abans; l'altre
      // s'espera davant del canvi d'agulles
      const or = route(o);
      for (const [code, dist] of mine) {
        if (code < 0 || o.ti === code >> 1) continue;
        for (const [oc, od] of or) {
          if (oc !== code || od > 500) continue;
          if (o.hist.some((h) => h[0] === tr.ti)) continue; // (és el meu de davant, ja comptat)
          const me = dist / Math.max(tr.v, 2), th = od / Math.max(o.v, 2);
          if (th < me || (th === me && o.id < tr.id)) best = Math.min(best, mine[0][1] + 20);
        }
      }
      // a la via única que prendré, un que ve de cara: m'espero al final de la meva
      const nj = mine[0][0] >= 0 ? mine[0][0] >> 1 : -1;
      if (nj >= 0 && T[nj].dir === 0 && o.ti === nj && o.sg !== (mine[0][0] & 1 ? -1 : 1)) best = Math.min(best, mine[0][1] + 40);
    }
    return best > look ? Infinity : best;
  }
  // quant del tren o queda per darrere de l'inici del seu tram k (la part ja passada als trams anteriors no compta)
  function tailFrom(o, k) {
    let d = 0;
    for (let q = o.hist.length - 1; q > k; q--) { const [ti, sg, ent] = o.hist[q]; const pos = q === o.hist.length - 1 ? o.s : o.hist[q][3]; d += (pos - ent) * sg; void ti; }
    return d;
  }
  // velocitat a què ha d'anar per poder fer les corbes, les parades i el final de via
  function target(tr) {
    const t = T[tr.ti], H = (tr.v * tr.v) / (2 * B_DEC) + 40;
    let best = V_MAX;
    const s0 = tr.s;
    // corbes: tot el tren les ha de fer a la velocitat del punt més lent que toca (el cap mira endavant)
    for (let d = 0; d <= H; d += 10) {
      const s = s0 + tr.sg * d;
      let v;
      if (s > t.len || s < 0) {
        if (tr.nxt < 0) break;
        const u = T[tr.nxt >> 1], ex = (s > t.len ? s - t.len : -s);
        v = vAt(u, (tr.nxt & 1) ? u.len - ex : ex);
      } else v = vAt(t, s);
      best = Math.min(best, Math.sqrt(v * v + 2 * B_DEC * d));
    }
    // parada: el centre del tren al centre de l'andana (mira aquesta via i les següents fins a la distància de frenada H,
    // perquè andanes com Sant Cugat baixada, Volpelleres baixada o La Floresta pujada són a menys de 150 m de l'inici del tram)
    for (const [ss, L, _code, dwell] of t.stops) {
      if (Math.abs(ss - tr.done) < 1) continue;
      const stopS = Math.max(1, Math.min(t.len - 1.5, ss + tr.sg * Math.min(tr.len, L + 10) / 2));
      const d = (stopS - s0) * tr.sg;
      if (d < -2 || d > H) continue;
      tr.stopAt = ss;
      tr.stopDwell = dwell;
      best = Math.min(best, Math.sqrt(2 * B_DEC * 0.85 * Math.max(0, d)));
    }
    let lookTi = tr.ti, lookSg = tr.sg, lookCode = tr.nxt;
    let baseDist = lookSg > 0 ? t.len - s0 : s0;
    for (let hop = 0; hop < 3 && lookCode >= 0 && baseDist < H; hop++) {
      const u = T[lookCode >> 1], usg = (lookCode & 1) ? -1 : 1;
      for (const [ss, L] of u.stops) {
        const stopS = Math.max(1, Math.min(u.len - 1.5, ss + usg * Math.min(tr.len, L + 10) / 2));
        const d = baseDist + (usg > 0 ? stopS : u.len - stopS);
        if (d < 0 || d > H) continue;
        best = Math.min(best, Math.sqrt(2 * B_DEC * 0.85 * d));
      }
      baseDist += u.len;
      lookTi = lookCode >> 1; lookSg = usg;
      const raw = u.next[usg > 0 ? 1 : 0];
      if (!raw.length) break;
      const list = filterAlive(raw);
      lookCode = list.length === 1 ? list[0] : tr.lin === 'S1' ? (list.find((c) => leadsToS1(c)) ?? list[0]) : tr.lin === 'S2' ? (list.find((c) => !leadsToS1(c)) ?? list[0]) : list[0];
    }
    return best;
  }

  // nodes que ocupa cada tren (els que té sota el cos, amb 12 m de marge) i el pròxim on arribarà
  function holds() {
    for (const tr of trains) {
      tr.holds.length = 0;
      let d = 0, pos = tr.s;
      for (let k = tr.hist.length - 1; k >= 0; k--) {
        const [ti, sg, ent] = tr.hist[k];
        if (k < tr.hist.length - 1) pos = tr.hist[k][3];
        d += Math.max(0, (pos - ent) * sg);
        if (k > 0 || ent === 0 || ent === T[ti].len) {
          // l'entrada d'aquest tram és un node (si el tren hi ha entrat pel començament o el final de la via)
          if (d <= tr.len + 12 && (ent === 0 || Math.abs(ent - T[ti].len) < 1e-3)) tr.holds.push(ent === 0 ? T[ti].na : T[ti].nb);
        }
        if (d > tr.len + 12) break;
      }
      const t = T[tr.ti], toEnd = tr.sg > 0 ? t.len - tr.s : tr.s, N = tr.sg > 0 ? t.nb : t.na;
      if (toEnd < 12) tr.holds.push(N);
      tr.app = N; tr.appD = toEnd;
    }
  }
  function step(dt) {
    const now = Date.now();
    holds();
    for (const tr of trains) {
      const t = T[tr.ti];
      if (tr.nxt === -2) tr.nxt = pickNext(tr);
      if (tr.dwell > 0) {
        tr.dwell -= dt;
        if (tr.dwell <= 0) { tr.done = tr.stopAt; tr.stopAt = null; }
        tr.v = 0;
        continue;
      }
      tr.stopAt = null;
      tr.stopDwell = 25;
      let vt = target(tr);

      // convergència suau cap a on hauria de ser ara segons l'última dada d'FGC (sense salts ni saltar-se andanes)
      // (si la dada té més de 3 minuts, p. ex. FGC ha deixat d'actualitzar, el tren segueix pel seu compte)
      if (tr.liveTarget && now - tr.liveTarget.ts < MAX_EXTRAP * 1000) {
        const lt = tr.liveTarget;
        if (lt.st && now < lt.ts) {
          // l'API el donava estacionat i encara no ha acabat l'estada: frena fins a l'andana i s'hi espera
          const err = signedTrackDist(tr, lt.ti, lt.s, lt.sg);
          if (!Number.isNaN(err) && err > -20) {
            if (err <= 4) {
              if (tr.v < 0.25) {
                tr.v = 0;
                tr.dwell = (lt.ts - now) / 1000;
                tr.stopAt = lt.stopCenter ?? tr.stopAt;
                continue;
              }
              vt = 0;
            } else {
              vt = Math.min(vt, Math.sqrt(2 * B_DEC * 0.85 * err));
            }
          }
        } else {
          // en circulació: error respecte de la posició extrapolada (positiu: el real és més endavant)
          const age = Math.max(0, (now - lt.ts) / 1000);
          const err = signedTrackDist(tr, lt.ti, lt.s, lt.sg);
          if (!Number.isNaN(err)) {
            const expectedErr = err + age * lt.speed;
            if (expectedErr > 35 && tr.stopAt === null) {
              vt = Math.min(V_MAX * 1.25, vt * (1 + Math.min(0.3, (expectedErr - 35) / 300)));
            } else if (expectedErr < -35) {
              vt = Math.min(vt, Math.max(2, vt * Math.max(0.35, 1 + (expectedErr + 35) / 180)));
            }
          }
        }
      }

      // tren de davant: distància de seguretat d'uns 60 m més 3 s
      const g = gapAhead(tr, 600);
      if (g < Infinity) vt = Math.min(vt, Math.sqrt(2 * B_DEC * Math.max(0, g - 60 - tr.v * 3)));
      const a = vt > tr.v ? Math.min(A_ACC, (vt - tr.v) / dt) : Math.max(-B_DEC * 1.6, (vt - tr.v) / dt);
      tr.v = Math.max(0, tr.v + a * dt);
      // aturat a l'andana: comença la parada (amb estada específica de l'estació: ~38 s a SC, ~25 s a la resta)
      if (tr.stopAt !== null && tr.v < 0.05 && vt < 0.3) {
        tr.dwell = tr.liveId ? (tr.stopDwell || 25) : 20 + Math.random() * 12;
        // tren real que va endarrerit (o avançat) respecte de la seva posició extrapolada: escurça (o allarga) la parada
        const lt = tr.liveTarget;
        if (lt && now >= lt.ts && now - lt.ts < MAX_EXTRAP * 1000) {
          const err = signedTrackDist(tr, lt.ti, lt.s, lt.sg);
          if (!Number.isNaN(err)) {
            const e = err + ((now - lt.ts) / 1000) * lt.speed;
            if (e > 120) tr.dwell = Math.max(8, tr.dwell - (e - 120) / 15);
            else if (e < -120) tr.dwell = Math.min(60, tr.dwell + (-e - 120) / 15);
          }
        }
        tr.v = 0;
        continue;
      }
      tr.s += tr.sg * tr.v * dt;
      // canvi de via
      while (tr.s > t.len + 1e-3 || tr.s < -1e-3) {
        const over = tr.s > T[tr.ti].len ? tr.s - T[tr.ti].len : -tr.s;
        if (tr.nxt < 0) break; // via sense sortida: segueix «dins el túnel»
        const j = tr.nxt >> 1, e = tr.nxt & 1, nt = T[j];
        tr.hist[tr.hist.length - 1][3] = tr.sg > 0 ? T[tr.ti].len : 0;
        tr.ti = j; tr.sg = e ? -1 : 1; tr.s = e ? nt.len - over : over;
        tr.hist.push([j, tr.sg, e ? nt.len : 0, NaN]);
        // (el camí que ja no toca cap cotxe, fora)
        while (tr.hist.length > 2 && tailFrom(tr, 1) > tr.len + 5) tr.hist.shift();
        tr.nxt = pickNext(tr);
        tr.done = -1e9;
        break;
      }
    }
    // poses i desaparicions
    for (let k = trains.length - 1; k >= 0; k--) {
      const tr = trains[k], t = T[tr.ti];
      poseTrain(tr);
      const past = tr.nxt < 0 && (tr.sg > 0 ? tr.s - t.len : -tr.s) > tr.len + 5;
      if (tr.liveId) {
        // els trens reals no es descarten per càmera; surten pel final de via/túnel o s'esvaeixen si desapareixen
        const stale = tr.fadeOut || (!tr.liveTarget && now - tr.lastSeen > 45000);
        if (past) { trains.splice(k, 1); continue; }
        if (stale) {
          tr.alpha = Math.max(0, tr.alpha - dt * 0.8);
          if (tr.alpha <= 0.01) { trains.splice(k, 1); continue; }
        } else {
          tr.alpha = Math.min(1, tr.alpha + dt * 1.5);
        }
        tr.age = (tr.age || 0) + dt;
        continue;
      }
      // mode simulat: fora de la zona de vista (pel cap i per la cua)
      at(t, Math.max(0, Math.min(t.len, tr.s)));
      let inR = P[0] > region[0] - 300 && P[0] < region[2] + 300 && P[1] > region[1] - 300 && P[1] < region[3] + 300;
      if (!inR) { hiddenAt(tr, tr.len); const q = P; if (q[0] > region[0] - 300 && q[0] < region[2] + 300 && q[1] > region[1] - 300 && q[1] < region[3] + 300) inR = true; }
      if (past || !inR) { trains.splice(k, 1); continue; }
      tr.age = (tr.age || 0) + dt;
      tr.alpha = Math.min(1, tr.alpha + dt * 1.5);
    }
  }

  // via (dins la zona) amb pes per longitud (només mode simulat)
  let cand = null, candW = null, candTot = 0, target_ = 0, rkey = '';
  function setRegion(view, halfW, halfH) {
    const m = Math.max(400, Math.max(halfW, halfH) * 0.5);
    region[0] = view.x - halfW - m; region[1] = view.z - halfH - m; region[2] = view.x + halfW + m; region[3] = view.z + halfH + m;
    const k = Math.floor(region[0] / 400) + ',' + Math.floor(region[1] / 400) + ',' + Math.floor(region[2] / 400) + ',' + Math.floor(region[3] / 400);
    if (k === rkey) return;
    rkey = k;
    const c = [], w = [];
    let tot = 0;
    T.forEach((t, i) => {
      if (t.bb[2] < region[0] || t.bb[0] > region[2] || t.bb[3] < region[1] || t.bb[1] > region[3]) return;
      // longitud dins la zona (aproximada amb els punts)
      let L = 0;
      for (let q = 1; q < t.px.length; q++) if (t.px[q] > region[0] && t.px[q] < region[2] && t.pz[q] > region[1] && t.pz[q] < region[3]) L += t.cum[q] - t.cum[q - 1];
      if (L < 30) return;
      tot += L * (t.dir ? 1 : 2); c.push(i); w.push(tot);
    });
    cand = c; candW = w; candTot = tot;
    // un tren cada ~1,6 km de via i sentit (a l'hora punta, n'hi ha un cada pocs minuts a cada sentit)
    target_ = Math.round(tot / (XO.trainEvery ?? 1600));
  }
  function spawn() {
    if (!candTot) return false;
    const r = Math.random() * candTot;
    let q = 0; while (q < candW.length - 1 && candW[q] < r) q++;
    const ti = cand[q], t = T[ti];
    const sg = t.dir || (Math.random() < 0.5 ? 1 : -1);
    const startEnd = sg > 0 ? 0 : 1;
    let s = Math.random() * t.len;
    const noPrev = !T.some((u) => u.next[0].includes(ti * 2 + startEnd) || u.next[1].includes(ti * 2 + startEnd));
    if (noPrev && Math.random() < 0.5) s = sg > 0 ? 0.5 : t.len - 0.5;
    at(t, s);
    const x = P[0], z = P[1];
    if (!(x > region[0] && x < region[2] && z > region[1] && z < region[3])) return false;
    const inView = x > vis[0] - 100 && x < vis[2] + 100 && z > vis[1] - 100 && z < vis[3] + 100;
    if (filled && inView && !t.hidden && !(noPrev && (s < 1 || s > t.len - 1))) return false;
    // lloc lliure: cap altre tren a menys de 400 m per la mateixa via
    for (const o of trains) {
      for (const [hti] of o.hist) if (hti === ti) { const d = Math.abs(o.s - s); if (o.ti !== ti || d < 400) return false; }
    }
    const tr = make(ti, sg, s, noPrev && (s < 1 || s > t.len - 1) ? s : sg > 0 ? -1e6 : 1e6);
    if (tr.hist[0][2] === -1e6 || tr.hist[0][2] === 1e6) {
      const room = sg > 0 ? s : t.len - s;
      if (room < tr.len + 5) return false;
      tr.hist[0][2] = sg > 0 ? 0 : t.len;
    }
    tr.alpha = filled ? 0 : 1;
    poseTrain(tr); tr.prev.set(tr.cars);
    trains.push(tr);
    return true;
  }

  let accum = 0;
  const H = 0.1; // (10 passos per segon: n'hi ha prou per a un tren)
  let frac = 0;
  return {
    load(buf) {
      T = parseRails(buf);
      if (LIVE_ENABLED) startLive();
    },
    get ready() { return !!T; },
    get live() { return liveMode; },
    get closed() { return liveClosed; },
    get decks() { return T ? T.decks : null; },
    get occ() { return T ? T.occ : null; },
    reset() {
      trains.length = 0;
      filled = false;
      rkey = '';
      if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
      lastUpdateTs = 0;
      lastFetchTs = 0;
      lastSig = '';
    },
    update(dt, view, halfW, halfH) {
      if (!T) return;
      if (LIVE_ENABLED) {
        const now = Date.now();
        const wasIdle = !lastUpdateTs || now - lastUpdateTs > 30000;
        lastUpdateTs = now;
        if (wasIdle && !polling && !liveTimer && now - lastFetchTs >= POLL_MS) pollLive();
      }
      if (!liveMode) setRegion(view, halfW, halfH);
      vis[0] = view.x - halfW; vis[1] = view.z - halfH; vis[2] = view.x + halfW; vis[3] = view.z + halfH;
      if (dt > 0) {
        accum += Math.min(dt, 0.5);
        let k = 0;
        while (accum >= H && k < 5) { step(H); accum -= H; k++; }
        if (accum >= H) accum = 0;
        if (!liveMode && k) for (let i = 0; i < 4 && trains.length < target_; i++) spawn();
      } else if (!liveMode && !filled) {
        for (let i = 0; i < 20 && trains.length < target_; i++) spawn();
      }
      if (!liveMode && !filled && trains.length >= target_) filled = true;
      frac = accum / H;
    },
    // instàncies per al dibuix dels cotxes (mateix format que src/traffic.js); torna el nombre nou.
    // pass: -1 tots, 1 a nivell de terra, 2 damunt d'un pont ferroviari; clipFn: ocultació sota fins a 2 ponts superiors
    fill(Pa, Ba, Ca, m, MAXI, Cl, pass = -1, clipFn = null, onBridgeFn = null, Cl2 = null) {
      if (!T) return m;
      for (const tr of trains) for (let c = 0; c < tr.nc && m < MAXI; c++) {
        const o = c * CS;
        if (!tr.cars[o + 4]) continue;
        const wx = tr.prev[o] + (tr.cars[o] - tr.prev[o]) * frac;
        const wz = tr.prev[o + 1] + (tr.cars[o + 1] - tr.prev[o + 1]) * frac;
        const tLayer = onBridgeFn ? onBridgeFn(wx, wz) : 0;
        if (pass >= 0 && (tLayer > 0 ? 2 : 1) !== pass) continue;
        let ex = tr.prev[o + 2] + (tr.cars[o + 2] - tr.prev[o + 2]) * frac, ez = tr.prev[o + 3] + (tr.cars[o + 3] - tr.prev[o + 3]) * frac;
        const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
        Pa[m * 4] = wx; Pa[m * 4 + 1] = wz;
        Pa[m * 4 + 2] = ex; Pa[m * 4 + 3] = ez;
        // tipus: 6 cabina davant, 7 cabina darrere, 5 cotxe (5,5 amb pantògraf)
        Ba[m * 4] = tr.Lc; Ba[m * 4 + 1] = 2.75; Ba[m * 4 + 2] = c === 0 ? 6 : c === tr.nc - 1 ? 7 : (tr.panto >> c) & 1 ? 5.5 : 5; Ba[m * 4 + 3] = tr.alpha;
        Ca[m * 3] = tr.col[0]; Ca[m * 3 + 1] = tr.col[1]; Ca[m * 3 + 2] = tr.col[2];
        if (Cl) {
          const cx = tr.cars[o + 5], cz = tr.cars[o + 6], nx = tr.cars[o + 7], nz = tr.cars[o + 8];
          const hasTunnel = nx !== 0 || nz !== 0;
          if (hasTunnel) {
            Cl[m * 4] = cx; Cl[m * 4 + 1] = cz; Cl[m * 4 + 2] = nx; Cl[m * 4 + 3] = nz;
          } else {
            Cl[m * 4] = Cl[m * 4 + 1] = Cl[m * 4 + 2] = Cl[m * 4 + 3] = 0;
          }
          if (Cl2) { Cl2[m * 4] = Cl2[m * 4 + 1] = Cl2[m * 4 + 2] = Cl2[m * 4 + 3] = 0; }
          if (clipFn && Cl2) clipFn(wx, wz, ex, ez, tr.Lc, tLayer, Cl, Cl2, m * 4, false, hasTunnel, true);
        }
        m++;
      }
      return m;
    },
    get count() { return trains.length; },
    _state: () => ({ trains, T, liveMode, liveClosed, get target() { return target_; } }),
  };
}
