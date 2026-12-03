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

// Horari de servei S1/S2 al pas per Sant Cugat (hora local Europe/Madrid), segons el GTFS d'FGC (desembre 2026):
//  - feiners: darrer tren ~00:35 (01:04 la nit de dg a dl) i primer a les 04:32
//  - dissabtes, diumenges i festius: darrer a les 02:46 i primer a les 05:19
// Com que els festius cauen qualsevol dia, el silenci és només la franja en què no hi passa cap tren cap nit: de 03:10
// a 04:20 (abans, de 01:00 a 04:55 els feiners: s'amagaven els primers trens del matí i els de les nits de festiu).
const madridFmt = typeof Intl !== 'undefined'
  ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  : null;

function isFgcServiceOpen(now = new Date()) {
  if (!madridFmt) return true;
  const parts = Object.fromEntries(madridFmt.formatToParts(now).map((p) => [p.type, p.value]));
  const mins = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  return !(mins >= 190 && mins < 260);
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
  const MAX_PREDICT_S = 360; // més enllà (FGC s'ha saltat més d'una captura), la posició és massa vella per avançar-la
  let lastAge = 0;
  let liveMode = LIVE_ENABLED; // false només si cau a simulació per errors repetits
  let liveClosed = false;
  let liveFails = 0;
  let liveTimer = null;
  let lastUpdateTs = 0;
  let polling = false;
  let gen = 0; // s'incrementa a reset(): una resposta d'abans del reset no fa res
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
      ghost: null,
      lastSeen: opts?.lastSeen || 0,
      liveHeld: false,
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

  // distància amb signe (+ endavant, − enrere) des del cap del tren fins a un objectiu (ti, s) seguint les vies
  function signedTrackDist(tr, targetTi, targetS, maxFwd = 950) {
    // mateixa via
    if (tr.ti === targetTi) return (targetS - tr.s) * tr.sg;
    // endavant per la ruta del tren
    let curTi = tr.ti, curSg = tr.sg;
    let dist = curSg > 0 ? T[curTi].len - tr.s : tr.s;
    let hops = 0;
    while (dist < maxFwd && hops++ < 5) {
      const raw = T[curTi].next[curSg > 0 ? 1 : 0];
      if (!raw.length) break;
      const list = filterAlive(raw);
      let code = list[0];
      if (list.length > 1) {
        if (tr.lin === 'S1') code = list.find((c) => leadsToS1(c)) ?? list[0];
        else if (tr.lin === 'S2') code = list.find((c) => !leadsToS1(c)) ?? list[0];
      }
      const j = code >> 1, e = code & 1, nt = T[j];
      const nsg = e ? -1 : 1;
      if (j === targetTi) {
        const into = nsg > 0 ? targetS : nt.len - targetS;
        return dist + into;
      }
      dist += nt.len;
      curTi = j; curSg = nsg;
    }
    // enrere per l'historial recent (si la predicció s'ha avançat lleugerament al tren real)
    let back = tr.sg > 0 ? tr.s : T[tr.ti].len - tr.s;
    for (let k = tr.hist.length - 2; k >= 0 && back < 350; k--) {
      const [hti, hsg, hent, hexit] = tr.hist[k];
      if (hti === targetTi) {
        const fromExit = (hexit - targetS) * hsg;
        return -(back + fromExit);
      }
      back += Math.abs(hexit - hent);
    }
    return NaN;
  }

  // el tren previst: on és ara el tren que FGC va situar a rec fa ageS segons (física local: corbes, parades i estades)
  function makeGhost(rec, snap, ageS, speed) {
    const g = make(snap.ti, snap.sg, snap.s, snap.sg > 0 ? 0 : T[snap.ti].len, { lin: rec.lin, dir: rec.dir, v: rec.st ? 0 : Math.min(vAt(T[snap.ti], snap.s), speed) });
    if (rec.st && snap.stopCenter !== null) {
      // estacionat: no sabem quan hi va arribar; suposem que a mitja estada
      const dw = (STATIONS[rec.st]?.[2] ?? 25) * 0.5;
      g.dwell = dw; g.stopAt = snap.stopCenter; g.stopDwell = dw;
    }
    const now = Date.now();
    g.dataTs = now - ageS * 1000; // hora de la captura d'FGC
    g.t = g.dataTs; // hora que representa el previst (avança amb el rellotge real: catchUp)
    catchUp(g, now);
    return g;
  }

  // avança el previst fins a l'hora real now (també després d'estar en segon pla o allunyats, sense fotogrames)
  function catchUp(g, now) {
    let left = Math.min((now - g.t) / 1000, MAX_PREDICT_S);
    // (pas de 0,5 s en els avançaments llargs: la mateixa precisió i la meitat de càlcul)
    const H0 = left > 5 ? 0.5 : 0.25;
    while (left > 1e-3) { const h = Math.min(H0, left); advance(g, h, true); left -= h; }
    g.t = now;
  }

  // aplica una captura de /api/trens. ageS: antiguitat de les posicions (rellotge de l'FGC + memòria cau de la CDN)
  function applyLiveSnapshot(payload, ageS = 0) {
    if (!T) return;
    const now = Date.now();
    liveClosed = !!payload.closed;
    if (!liveMode) {
      // tornem de simulació a directe: netegem els trens simulats
      trains.length = 0;
      liveMode = true;
    }
    // dades massa velles (FGC encallat): millor cap tren que no pas trens inventats
    const list = Array.isArray(payload.trains) && ageS <= MAX_PREDICT_S ? payload.trains : [];
    const seen = new Set();
    const dataTs = now - ageS * 1000;

    for (const rec of list) {
      if (!rec || !rec.id) continue;
      const existing = trains.find((t) => t.liveId === rec.id);
      // la mateixa captura que ja tenim (l'FGC publica cada ~2 min i en preguntem més sovint): res a fer
      if (existing && payload.ts && existing.snapTs === payload.ts && existing.ghost) { existing.lastSeen = now; seen.add(rec.id); continue; }
      const snap = snapLive(rec);
      if (!snap) continue;
      seen.add(rec.id);

      // velocitat mitjana real entre captures (per al previst)
      let speed = existing?.speed ?? 14;
      if (existing?.lastSnap && !rec.st && !existing.lastSnap.st) {
        const dtS = (dataTs - existing.lastSnap.ts) / 1000;
        if (dtS >= 20 && dtS <= 300) {
          const moved = signedTrackDist({ ti: existing.lastSnap.ti, sg: existing.lastSnap.sg, s: existing.lastSnap.s, lin: existing.lin, hist: existing.hist }, snap.ti, snap.s, 4000);
          if (!Number.isNaN(moved) && moved >= 0) speed = Math.max(6, Math.min(V_MAX, speed * 0.4 + (moved / dtS) * 0.6));
        }
      }
      const ghost = makeGhost(rec, snap, ageS, speed);

      if (existing) {
        existing.lastSeen = now;
        existing.fadeOut = false; // (havia desaparegut un moment de l'API i hi torna)
        existing.snapTs = payload.ts;
        existing.lastSnap = { ti: snap.ti, sg: snap.sg, s: snap.s, st: rec.st || null, ts: dataTs };
        existing.speed = speed;
        existing.lin = rec.lin || existing.lin;
        existing.col = existing.lin === 'S1' ? FGC_S1 : FGC_GREEN;
        existing.ghost = ghost;
        // si el salt és enorme (p. ex. la pestanya havia estat en segon pla), el reposicionem al previst
        const d = signedTrackDist(existing, ghost.ti, ghost.s);
        if (Number.isNaN(d) || Math.abs(d) > 650) placeAtGhost(existing, ghost);
      } else {
        const tr = make(ghost.ti, ghost.sg, ghost.s, ghost.sg > 0 ? 0 : T[ghost.ti].len, { liveId: rec.id, lin: rec.lin, dir: rec.dir, lastSeen: now, alpha: 0 });
        tr.snapTs = payload.ts;
        tr.lastSnap = { ti: snap.ti, sg: snap.sg, s: snap.s, st: rec.st || null, ts: dataTs };
        tr.speed = speed;
        tr.ghost = ghost;
        placeAtGhost(tr, ghost);
        trains.push(tr);
      }
    }

    // trens que ja no arriben a l'API: si són prop de la vora, els deixem sortir suaument; si desapareixen a l'interior
    // (p. ex. canvi d'ID d'FGC o fi de servei) o un altre tren ocupa el seu lloc, s'esvaeixen de seguida
    for (const tr of trains) {
      if (tr.liveId && !seen.has(tr.liveId)) {
        if (tr.liveHeld) { tr.liveHeld = false; tr.dwell = 0; }
        tr.ghost = null;
        at(T[tr.ti], Math.max(0, Math.min(T[tr.ti].len, tr.s)));
        const nearEdge = P[1] > 9400 || P[1] < 3200 || P[0] < 4200;
        const overlapped = trains.some((o) => o !== tr && o.liveId && seen.has(o.liveId) && o.ti === tr.ti && Math.abs(o.s - tr.s) < 110);
        if (!nearEdge || overlapped) tr.fadeOut = true;
      }
    }
  }

  // col·loca un tren visible exactament on és el previst (aparició o salt gran)
  function placeAtGhost(tr, g) {
    tr.ti = g.ti; tr.sg = g.sg; tr.s = g.s; tr.v = g.v;
    tr.hist = [[g.ti, g.sg, g.sg > 0 ? 0 : T[g.ti].len, NaN]];
    backfillHist(tr);
    tr.nxt = pickNext(tr);
    tr.done = g.done;
    tr.stopAt = g.dwell > 0 ? g.stopAt : null;
    tr.dwell = g.dwell > 0 ? 999 : 0;
    tr.liveHeld = g.dwell > 0;
    tr.alpha = 0;
    poseTrain(tr);
    tr.prev.set(tr.cars);
  }
  function schedulePoll(delayMs) {
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    if (!LIVE_ENABLED) return;
    liveTimer = setTimeout(() => { liveTimer = null; pollLive(); }, delayMs);
  }

  async function pollLive() {
    if (!LIVE_ENABLED || !T || polling) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    // ningú no mira els trens (trànsit desactivat, zoom llunyà o encara no dibuixats): no preguntem; update() ho reprèn
    if (!lastUpdateTs || Date.now() - lastUpdateTs > 30000) return;
    // silenci nocturn: cap crida a /api/trens fora de l'horari FGC; els últims trens s'esvaeixen suaument
    if (!isFgcServiceOpen()) {
      if (!liveMode) {
        trains.length = 0;
        liveMode = true;
      }
      liveClosed = true;
      liveFails = 0;
      if (liveMode) for (const tr of trains) { tr.ghost = null; tr.liveHeld = false; tr.fadeOut = true; }
      schedulePoll(60000);
      return;
    }
    polling = true;
    const myGen = gen;
    try {
      const r = await fetch('/api/trens', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
      if (myGen !== gen) return; // (reset() mentre esperàvem: ni s'aplica ni es reprograma)
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      // antiguitat de la resposta a la CDN (capçalera Age) + antiguitat de les posicions quan les vam rebre d'FGC
      const cdnAge = Math.max(0, Math.min(300, Number(r.headers?.get?.('age')) || 0));
      const data = await r.json();
      if (myGen !== gen) return;
      const srcAge = Number.isFinite(data.now) && Number.isFinite(data.ts) ? Math.max(0, (data.now - data.ts) / 1000) : 0;
      liveFails = 0;
      lastAge = srcAge + cdnAge;
      applyLiveSnapshot(data, lastAge);
      // FGC publica una captura nova cada ~2 min: tornem a preguntar just quan n'hi hauria d'haver una de nova
      let wait = POLL_MS;
      if (data.closed) wait = 60000;
      else if (Number.isFinite(data.next) && Number.isFinite(data.now)) wait = Math.max(8000, Math.min(60000, data.next - data.now - cdnAge * 1000 + 2000));
      schedulePoll(wait);
    } catch (err) {
      if (myGen !== gen) return;
      liveFails++;
      // després de 2 errors seguits, cau silenciosament a la simulació fins que torni la xarxa
      if (liveFails >= 2 && liveMode) {
        console.warn('trens FGC en directe no disponibles, mode simulat:', err?.message || err);
        liveMode = false;
        trains.length = 0;
        filled = false;
      }
      const backoff = Math.min(120000, POLL_MS * Math.pow(1.5, Math.min(liveFails, 5)));
      schedulePoll(backoff);
    } finally {
      if (myGen === gen) polling = false;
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
          // en tornar (p. ex. desbloquejar el mòbil a l'andana): pregunta de seguida (la CDN ho fa barat)
          schedulePoll(200);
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
  // un pas de la física d'un tren. ghost: el tren «previst» (posició real d'FGC avançada fins ara): no mira els altres
  // trens ni cap objectiu, només corbes, parades i estada a les andanes
  function advance(tr, dt, ghost = false) {
    const t = T[tr.ti];
    if (tr.nxt === -2) tr.nxt = pickNext(tr);
    const g = ghost ? null : tr.ghost;
    if (tr.dwell > 0) {
      if (tr.liveHeld) {
        // retingut a l'andana fins que el previst n'arrenca (o desapareix)
        if (!g || g.dwell <= 0) { tr.liveHeld = false; tr.dwell = 0; tr.done = tr.stopAt; tr.stopAt = null; }
      } else {
        tr.dwell -= dt;
        // parada local però el previst ja és més endavant: arrenca
        if (g && g.dwell <= 0 && tr.dwell > 0) { const e = signedTrackDist(tr, g.ti, g.s); if (e > 25) tr.dwell = 0; }
        if (tr.dwell <= 0) { tr.dwell = 0; tr.done = tr.stopAt; tr.stopAt = null; }
      }
      tr.v = 0;
      if (tr.dwell > 0) return;
    }
    tr.stopAt = null;
    tr.stopDwell = 25;
    let vt = target(tr);

    // convergència suau cap a la posició prevista (sense salts ni saltar-se andanes ni corbes)
    if (g) {
      const err = signedTrackDist(tr, g.ti, g.s);
      if (!Number.isNaN(err)) {
        if (g.dwell > 0 && err < 160 && err > -15) {
          // el previst és aturat a l'andana: frena suaument fins al seu punt i s'hi queda retingut
          if (err <= 4) {
            if (tr.v < 0.25) {
              tr.v = 0;
              tr.dwell = 999;
              tr.liveHeld = true;
              tr.stopAt = g.stopAt ?? tr.stopAt;
              return;
            }
            vt = 0;
          } else {
            vt = Math.min(vt, Math.sqrt(2 * B_DEC * 0.85 * err));
          }
        } else if (err > 25 && tr.stopAt === null) {
          vt = Math.min(V_MAX * 1.2, Math.max(vt, 4) * (1 + Math.min(0.25, (err - 25) / 250)));
        } else if (err < -25) {
          vt = Math.min(vt, Math.max(2, vt * Math.max(0.35, 1 + (err + 25) / 150)));
        }
      }
    }

    // tren de davant: distància de seguretat d'uns 60 m més 3 s
    if (!ghost) {
      const gp = gapAhead(tr, 600);
      if (gp < Infinity) vt = Math.min(vt, Math.sqrt(2 * B_DEC * Math.max(0, gp - 60 - tr.v * 3)));
    }
    const a = vt > tr.v ? Math.min(A_ACC, (vt - tr.v) / dt) : Math.max(-B_DEC * 1.6, (vt - tr.v) / dt);
    tr.v = Math.max(0, tr.v + a * dt);
    // aturat a l'andana: comença la parada (amb estada específica de l'estació: ~38 s a SC, ~25 s a la resta)
    if (tr.stopAt !== null && tr.v < 0.05 && vt < 0.3) {
      tr.dwell = tr.liveId || ghost ? (tr.stopDwell || 25) : 20 + Math.random() * 12;
      tr.v = 0;
      return;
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

  function step(dt) {
    const now = Date.now();
    holds();
    for (const tr of trains) advance(tr, dt);
    // poses i desaparicions
    for (let k = trains.length - 1; k >= 0; k--) {
      const tr = trains[k], t = T[tr.ti];
      poseTrain(tr);
      const past = tr.nxt < 0 && (tr.sg > 0 ? tr.s - t.len : -tr.s) > tr.len + 5;
      if (tr.liveId) {
        // els trens reals no es descarten per càmera; surten pel final de via/túnel o s'esvaeixen si desapareixen
        const stale = tr.fadeOut || (!tr.ghost && now - tr.lastSeen > 45000);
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
    get age() { return lastAge; },
    get decks() { return T ? T.decks : null; },
    get occ() { return T ? T.occ : null; },
    reset() {
      trains.length = 0;
      filled = false;
      rkey = '';
      if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
      lastUpdateTs = 0;
      gen++;
      polling = false;
    },
    update(dt, view, halfW, halfH) {
      if (!T) return;
      if (LIVE_ENABLED) {
        const now = Date.now();
        lastUpdateTs = now;
        // mentre es dibuixen trens hi ha d'haver sempre una petició en curs o programada; si no n'hi ha cap (s'havia
        // aturat perquè ningú no mirava, o és el primer fotograma), es reprèn ara mateix
        if (!polling && !liveTimer) pollLive();
        for (const tr of trains) {
          const g = tr.ghost;
          if (!g) continue;
          if (now - g.dataTs > MAX_PREDICT_S * 1000) { tr.ghost = null; tr.liveHeld = false; tr.fadeOut = true; continue; }
          const lag = now - g.t;
          catchUp(g, now);
          // tornem d'un buit llarg (segon pla, zoom llunyà): si el visible ha quedat lluny del previst, el col·loquem
          if (lag > 2000) {
            const d = signedTrackDist(tr, g.ti, g.s);
            if (Number.isNaN(d) || Math.abs(d) > 650) placeAtGhost(tr, g);
          }
        }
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
    _apply: (payload, ageS) => applyLiveSnapshot(payload, ageS), // (proves)
  };
}
