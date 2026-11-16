// Trens de l'FGC (línia Barcelona-Vallès) per les vies reals (scripts/rails.mjs).
//
// Pocs trens (una bombolla al voltant de la vista, com els cotxes), cadascun una composició de 4 o 5 cotxes articulats
// que segueixen la via (cada cotxe amb els dos bogis sobre la via: als revolts es dobleguen com de debò).
//  - via doble: per l'esquerra; via única: en tots dos sentits, però no s'hi entra si n'hi ve un de cara;
//  - parades a cada andana (uns 25 s), frenant i arrencant suaument;
//  - seguiment del tren del davant (distància de seguretat llarga, com un bloqueig de senyals);
//  - a les boques de túnel i a la vora del mapa la via s'acaba: el tren hi entra (els cotxes que hi passen ja no es
//    veuen) o en surt cotxe a cotxe.
// Es dibuixen amb la mateixa crida instanciada que els cotxes (src/traffic.js): tipus 5 (cotxe), 6 i 7 (cabina).

const XO = globalThis.__trafficOpt || {};
const V_MAX = 25; // 90 km/h
const A_ACC = 0.75, B_DEC = 0.9; // m/s²
const GAP = 0.7; // entre cotxes
// colors de les línies (la franja de les cabines): S1 Terrassa, taronja; S2 Sabadell, verd; la resta, el gris FGC
const LINE = [[0.95, 0.48, 0.13], [0.55, 0.74, 0.2], [0.42, 0.45, 0.49]];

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
    return { px, pz, cum, vmax, len: cum[n - 1], dir: t.d, layer: t.l, next: t.n, s1: t.s1, hidden: !!t.h, bb: [x0, z0, x1, z1], stops: [] };
  });
  for (const [t, s, L] of R.stops) if (T[t]) T[t].stops.push([s, L]);
  for (const t of T) t.stops.sort((a, b) => a[0] - b[0]);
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
  let lastT = null, uid = 0;
  let filled = false;

  // ---------- un tren ----------
  // hist: les vies per on ha passat [via, sentit, entrada, sortida]; la del cap és la darrera (sense sortida)
  function make(ti, sg, s, entered) {
    const five = Math.random() < 0.5, nc = five ? 5 : 4, Lc = five ? 15.4 : 19.4;
    const t = T[ti];
    const line = t.s1 ? 0 : Math.random() < 0.55 ? 1 : 2;
    return {
      id: ++uid, ti, sg, s, v: Math.min(vAt(t, s), 12 + Math.random() * 8), nc, Lc, len: nc * Lc + (nc - 1) * GAP,
      hist: [[ti, sg, entered, NaN]], nxt: -2, dwell: 0, done: -1e9, alpha: filled ? 0 : 1, fade: 1, col: LINE[line],
      // (pantògrafs: als cotxes 2 i 4 de 5, o 2 de 4)
      panto: five ? 0b01010 : 0b0010,
      cars: new Float32Array(nc * 6), // x, z, dirX, dirZ, visible, ‒
      prev: new Float32Array(nc * 6),
    };
  }
  // via següent (a l'extrem cap on va): -1 si s'acaba
  const pickNext = (tr) => {
    const t = T[tr.ti], list = t.next[tr.sg > 0 ? 1 : 0];
    if (!list.length) return -1;
    return list[(Math.random() * list.length) | 0];
  };
  // punt a la distància b per darrere del cap, pel camí fet (NaN si és més enllà de l'inici conegut: dins el túnel)
  const behind = (tr, b) => {
    let k = tr.hist.length - 1, pos = tr.s;
    for (;;) {
      const [ti, sg, ent] = tr.hist[k];
      const avail = (pos - ent) * sg;
      if (b <= avail) { lastT = T[ti]; return at(T[ti], pos - sg * b); }
      b -= avail;
      if (--k < 0) return null;
      pos = tr.hist[k][3];
    }
  };
  // cotxes: bogis a 2,4 m de cada extrem, sobre la via
  function poseTrain(tr) {
    tr.prev.set(tr.cars);
    const t = T[tr.ti];
    for (let c = 0; c < tr.nc; c++) {
      const b0 = c * (tr.Lc + GAP) + 2.4, b1 = b0 + tr.Lc - 4.8;
      // (més enllà del final d'una via sense sortida: dins el túnel)
      const pf = tr.s - tr.sg * b0;
      if (tr.sg > 0 ? pf > t.len + 0.3 : pf < -0.3) { tr.cars[c * 6 + 4] = 0; continue; }
      // (dins un túnel, o encara abans de l'entrada coneguda: no es veu)
      const f = behind(tr, b0); if (!f || lastT.hidden) { tr.cars[c * 6 + 4] = 0; continue; }
      const fx = f[0], fz = f[1];
      const r = behind(tr, b1); if (!r || lastT.hidden) { tr.cars[c * 6 + 4] = 0; continue; }
      const dx = fx - r[0], dz = fz - r[1], dl = Math.hypot(dx, dz) || 1;
      const o = c * 6;
      const was = tr.cars[o + 4];
      tr.cars[o] = (fx + r[0]) / 2; tr.cars[o + 1] = (fz + r[1]) / 2; tr.cars[o + 2] = dx / dl; tr.cars[o + 3] = dz / dl; tr.cars[o + 4] = 1;
      // (el sentit: del bogi de darrere al de davant, ja és el de marxa)
      if (!was) { tr.prev[o] = tr.cars[o]; tr.prev[o + 1] = tr.cars[o + 1]; tr.prev[o + 2] = tr.cars[o + 2]; tr.prev[o + 3] = tr.cars[o + 3]; }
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
    // vagons del darrere: no acceleren fins que la cua surt de la corba (aproximat: la velocitat del cap de fa un moment)
    // parada: el centre del tren al centre de l'andana
    for (const [ss, L] of t.stops) {
      if (Math.abs(ss - tr.done) < 1) continue;
      const stopS = ss + tr.sg * Math.min(tr.len, L + 10) / 2;
      const d = (stopS - s0) * tr.sg;
      if (d < -2 || d > H) continue;
      tr.stopAt = ss;
      best = Math.min(best, Math.sqrt(2 * B_DEC * 0.85 * Math.max(0, d)));
    }
    return best;
  }

  function step(dt) {
    for (const tr of trains) {
      const t = T[tr.ti];
      if (tr.nxt === -2) tr.nxt = pickNext(tr);
      if (tr.dwell > 0) { tr.dwell -= dt; tr.v = 0; if (tr.dwell <= 0) { tr.done = tr.stopAt; tr.stopAt = null; } continue; }
      tr.stopAt = null;
      let vt = target(tr);
      // tren de davant: distància de seguretat d'uns 60 m més 3 s
      const g = gapAhead(tr, 600);
      if (g < Infinity) vt = Math.min(vt, Math.sqrt(2 * B_DEC * Math.max(0, g - 60 - tr.v * 3)));
      const a = vt > tr.v ? Math.min(A_ACC, (vt - tr.v) / dt) : Math.max(-B_DEC * 1.6, (vt - tr.v) / dt);
      tr.v = Math.max(0, tr.v + a * dt);
      // aturat a l'andana: comença la parada
      if (tr.stopAt !== null && tr.v < 0.05 && vt < 0.3) { tr.dwell = 20 + Math.random() * 12; tr.v = 0; continue; }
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
      // tot el tren dins el túnel (o fora de la zona): fora
      // (fora de la zona pel cap i per la cua)
      at(t, Math.max(0, Math.min(t.len, tr.s)));
      let inR = P[0] > region[0] - 300 && P[0] < region[2] + 300 && P[1] > region[1] - 300 && P[1] < region[3] + 300;
      if (!inR) { const q = behind(tr, tr.len); if (q && q[0] > region[0] - 300 && q[0] < region[2] + 300 && q[1] > region[1] - 300 && q[1] < region[3] + 300) inR = true; }
      const past = tr.nxt < 0 && (tr.sg > 0 ? tr.s - t.len : -tr.s) > tr.len + 5;
      if (past || !inR) { trains.splice(k, 1); continue; }
      tr.age = (tr.age || 0) + dt;
      tr.alpha = Math.min(1, tr.alpha + dt * 1.5);
    }
  }

  // via (dins la zona) amb pes per longitud
  let cand = null, candW = null, candTot = 0, target_ = 0, rkey = '';
  function setRegion(view, halfW, halfH) {
    const m = Math.max(400, Math.max(halfW, halfH) * 0.5);
    region[0] = view.x - halfW - m; region[1] = view.z - halfH - m; region[2] = view.x + halfW + m; region[3] = view.z + halfH + m;
    const k = [400, 400].map(() => 0) && Math.floor(region[0] / 400) + ',' + Math.floor(region[1] / 400) + ',' + Math.floor(region[2] / 400) + ',' + Math.floor(region[3] / 400);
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
    // un punt de la via dins la zona; si la via comença dins la zona sense res abans (boca de túnel, vora), sovint just a
    // l'inici: el tren en surt
    const startEnd = sg > 0 ? 0 : 1, entry = !t.next[startEnd ^ 1].length && false;
    void entry;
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
    // (sense res abans: el tren encara és dins el túnel; si no, sencer per darrere del cap)
    const tr = make(ti, sg, s, noPrev && (s < 1 || s > t.len - 1) ? s : sg > 0 ? -1e6 : 1e6);
    if (tr.hist[0][2] === -1e6 || tr.hist[0][2] === 1e6) {
      // sencer: cal que hi càpiga per darrere en aquesta via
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
    load(buf) { T = parseRails(buf); },
    get ready() { return !!T; },
    reset() { trains.length = 0; filled = false; rkey = ''; },
    update(dt, view, halfW, halfH) {
      if (!T) return;
      setRegion(view, halfW, halfH);
      vis[0] = view.x - halfW; vis[1] = view.z - halfH; vis[2] = view.x + halfW; vis[3] = view.z + halfH;
      if (dt > 0) {
        accum += Math.min(dt, 0.5);
        let k = 0;
        while (accum >= H && k < 5) { step(H); accum -= H; k++; }
        if (accum >= H) accum = 0;
        if (k) for (let i = 0; i < 4 && trains.length < target_; i++) spawn();
      } else if (!filled) for (let i = 0; i < 20 && trains.length < target_; i++) spawn();
      if (!filled && trains.length >= target_) filled = true;
      frac = accum / H;
    },
    // instàncies per al dibuix dels cotxes (mateix format que src/traffic.js); torna el nombre nou
    fill(Pa, Ba, Ca, m, MAXI) {
      if (!T) return m;
      for (const tr of trains) for (let c = 0; c < tr.nc && m < MAXI; c++) {
        const o = c * 6;
        if (!tr.cars[o + 4]) continue;
        let ex = tr.prev[o + 2] + (tr.cars[o + 2] - tr.prev[o + 2]) * frac, ez = tr.prev[o + 3] + (tr.cars[o + 3] - tr.prev[o + 3]) * frac;
        const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
        Pa[m * 4] = tr.prev[o] + (tr.cars[o] - tr.prev[o]) * frac; Pa[m * 4 + 1] = tr.prev[o + 1] + (tr.cars[o + 1] - tr.prev[o + 1]) * frac;
        Pa[m * 4 + 2] = ex; Pa[m * 4 + 3] = ez;
        // tipus: 6 cabina davant, 7 cabina darrere, 5 cotxe (5,5 amb pantògraf)
        Ba[m * 4] = tr.Lc; Ba[m * 4 + 1] = 2.9; Ba[m * 4 + 2] = c === 0 ? 6 : c === tr.nc - 1 ? 7 : (tr.panto >> c) & 1 ? 5.5 : 5; Ba[m * 4 + 3] = tr.alpha;
        Ca[m * 3] = tr.col[0]; Ca[m * 3 + 1] = tr.col[1]; Ca[m * 3 + 2] = tr.col[2];
        m++;
      }
      return m;
    },
    get count() { return trains.length; },
    _state: () => ({ trains, T, get target() { return target_; } }),
  };
}
