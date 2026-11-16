// Trànsit: cotxes que circulen pels carrils reals (graf de scripts/lanes.mjs).
//
// Cost: res fins que la càmera baixa prou perquè un cotxe faci uns quants píxels. Llavors es baixa lanes.bin (una
// vegada) i només es simulen els cotxes d'una «bombolla» al voltant de la vista (un nombre fitat, sigui on sigui).
// El render és una sola crida instanciada; main.js el posa damunt la darrera imatge acabada sense refer l'escena.
//
// Model de conducció:
//  - seguiment del cotxe del davant (IDM) pel mateix carril i els següents;
//  - a cada cruïlla, un connector cap a un carril de sortida; no s'hi entra si un connector que el creua és ocupat;
//  - cediu el pas / entrada de rotonda / gir a l'esquerra: s'espera que no arribi ningú amb prioritat;
//  - stop: aturada completa i després com un cediu el pas;
//  - semàfor: cicle de dues fases per cruïlla (verd, groc, tot vermell);
//  - no s'entra a la cruïlla si a la sortida no hi ha lloc (no es bloqueja la cruïlla).
import * as THREE from 'three';

const MAX = 2400;
const DENSITY = 1 / 200; // cotxes per metre de carril i per unitat de pes (primària, pes 5: un cada 40 m)
const A_MAX = 1.6, B_COMF = 2.4, S0 = 2.2, T_HW = 1.2;

// ---------- dades ----------
async function loadLanes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status + ' ' + url);
  let buf;
  if (url.includes('.gz') && typeof DecompressionStream !== 'undefined') buf = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  else buf = await r.arrayBuffer();
  const head = new Int32Array(buf, 0, 8);
  if (head[0] !== 0x4c4e4153 || head[1] !== 2) throw new Error('lanes.bin no vàlid');
  const N = head[2], nDelta = head[3], nConf = head[4], nSig = head[5], nSucc = head[6], nSeg = head[7];
  let off = 32;
  const col = (T, n) => { const a = new T(buf, off, n); off += a.byteLength; off += (4 - (off % 4)) % 4; return a; };
  const D = { N, nSig, nSeg };
  D.ptCount = col(Uint16Array, N); D.flags = col(Uint8Array, N); D.cls = col(Uint8Array, N); D.spd = col(Uint8Array, N); D.wt = col(Uint8Array, N);
  D.sig = col(Int16Array, N); D.grp = col(Uint8Array, N); D.layer = col(Int8Array, N); D.sCount = col(Uint8Array, N); D.cCount = col(Uint8Array, N);
  const first = col(Int32Array, nSeg * 2), delta = col(Int16Array, nDelta * 2);
  D.succ = col(Uint32Array, nSucc);
  const confRel = col(Int16Array, nConf);
  D.sigTwo = col(Uint8Array, nSig);
  D.sStart = new Uint32Array(N); D.cStart = new Uint32Array(N);
  for (let l = 1; l < N; l++) { D.sStart[l] = D.sStart[l - 1] + D.sCount[l - 1]; D.cStart[l] = D.cStart[l - 1] + D.cCount[l - 1]; }
  D.conf = new Uint32Array(nConf);
  for (let l = nSeg; l < N; l++) for (let k = 0; k < D.cCount[l]; k++) D.conf[D.cStart[l] + k] = l + confRel[D.cStart[l] + k];
  // predecessor de cada connector (el carril d'on ve)
  D.pred = new Int32Array(N).fill(-1);
  for (let l = 0; l < N; l++) for (let k = 0; k < D.sCount[l]; k++) { const t = D.succ[D.sStart[l] + k]; if (D.flags[t] & 1) D.pred[t] = l; }
  // punts: els carrils de tram del fitxer; els connectors, la mateixa corba de Bézier que scripts/lanes.mjs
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
  let tot = 0;
  for (let l = 0; l < nSeg; l++) tot += D.ptCount[l];
  // primer els trams (per poder llegir-ne els extrems), després els connectors
  D.ptStart = new Uint32Array(N);
  let q = 0;
  for (let l = 0; l < nSeg; l++) { D.ptStart[l] = q; q += D.ptCount[l]; }
  const conPts = 9;
  D.px = new Float32Array(tot + (N - nSeg) * conPts); D.pz = new Float32Array(D.px.length); D.cum = new Float32Array(D.px.length);
  {
    let di = 0;
    for (let l = 0; l < nSeg; l++) {
      let x = first[l * 2], z = first[l * 2 + 1];
      const a = D.ptStart[l];
      D.px[a] = x / 100; D.pz[a] = z / 100;
      for (let k = 1; k < D.ptCount[l]; k++) { x += delta[di * 2]; z += delta[di * 2 + 1]; di++; D.px[a + k] = x / 100; D.pz[a + k] = z / 100; }
    }
  }
  for (let l = nSeg; l < N; l++) {
    D.ptStart[l] = q;
    const A = D.pred[l], B = D.succ[D.sStart[l]];
    const [x0, z0, ax, az] = segEnd(A, true), [x3, z3, bx, bz] = segEnd(B, false);
    const d = Math.hypot(x3 - x0, z3 - z0), k3 = Math.max(0.5, d * 0.4), m = d < 4 ? 3 : 8;
    const x1 = x0 + ax * k3, z1 = z0 + az * k3, x2 = x3 - bx * k3, z2 = z3 - bz * k3;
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

// colors reals del parc mòbil: molts blancs, grisos i negres
const PAINT = [
  ['#f2f2ef', 24], ['#e8e9e6', 6], ['#1d1f22', 14], ['#2b2e33', 6], ['#8d9298', 10], ['#b9bdc1', 10], ['#55606b', 5],
  ['#1f3f78', 5], ['#2f6db5', 3], ['#a51d24', 5], ['#c8352e', 2], ['#20442f', 2], ['#cbbf9f', 2], ['#6b4a33', 1.5], ['#e2b320', 1], ['#d8692a', 1], ['#7a1e33', 1.5],
];
const PAINT_SUM = PAINT.reduce((a, p) => a + p[1], 0);
const pickPaint = (out, o) => {
  let r = Math.random() * PAINT_SUM, i = 0;
  while (r > PAINT[i][1] && i < PAINT.length - 1) r -= PAINT[i++][1];
  const c = new THREE.Color(PAINT[i][0]);
  out[o] = c.r; out[o + 1] = c.g; out[o + 2] = c.b;
};

// ---------- render ----------
const vert = /* glsl */ `
attribute vec4 iPos;   // x, z, dirX, dirZ
attribute vec4 iBody;  // llargada, amplada, tipus, alfa
attribute vec3 iCol;
uniform vec2 uShadowW; // desplaçament de l'ombra per metre d'alçada
uniform float uPx;
varying vec2 vL;       // coordenades locals (m): x endavant, y a l'esquerra
varying vec4 vBody;
varying vec3 vCol;
varying vec2 vSh;      // desplaçament de l'ombra en coordenades locals
void main() {
  vec2 d = iPos.zw, n = vec2(-d.y, d.x);
  float h = iBody.z > 1.5 ? 3.2 : iBody.z > .5 ? 2.2 : 1.5;
  // el quadre cobreix el cotxe, la seva ombra i un píxel de vora
  vec2 sh = uShadowW * h;
  float m = max(abs(sh.x), abs(sh.y)) + uPx * 1.5 + .3;
  vec2 q = position.xy * (iBody.xy * .5 + m);
  // l'ombra en coordenades locals
  vL = q;
  vSh = vec2(dot(sh, d), dot(sh, n));
  vec2 w = iPos.xy + d * q.x + n * q.y;
  vBody = iBody; vCol = iCol;
  gl_Position = projectionMatrix * viewMatrix * vec4(w.x, 0., w.y, 1.);
  gl_Position.z = gl_Position.w * .99994; // per sobre de tot el pla, per sota de qualsevol volum
}`;
const frag = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uRes, uShadowW;
uniform float uPx, uNight, uDepthOn, uShade, uSat;
uniform vec3 uTint;
varying vec2 vL;
varying vec4 vBody;
varying vec3 vCol;
varying vec2 vSh;
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main() {
  // tapat per un volum (edifici, arbre, pont): la profunditat de l'escena és més a prop
  if (uDepthOn > .5 && texture2D(tDepth, gl_FragCoord.xy / uRes).r < gl_FragCoord.z - 1e-6) discard;
  float L = vBody.x * .5, W = vBody.y * .5, type = vBody.z, alpha = vBody.w;
  float aa = uPx * .75;
  float h = type > 1.5 ? 3.2 : type > .5 ? 2.2 : 1.5;
  float dB = box(vL, vec2(L, W), min(W * .55, .55));
  float body = 1. - smoothstep(-aa, aa, dB);
  float shad = (1. - smoothstep(-aa * 2. - .35, aa * 2. + .35, box(vL - vSh * .5, vec2(L + .1 + abs(vSh.x) * .5, W + .1 + abs(vSh.y) * .5), .6))) * .38 * uShade;
  vec3 c = vCol;
  // vidres i sostre
  float x = vL.x / L, y = abs(vL.y) / W;
  if (type < .5) {
    float wind = step(.18, x) * step(x, .46) * step(y, .82);   // parabrisa
    float rear = step(-.78, x) * step(x, -.6) * step(y, .8);    // lluneta
    float roof = step(-.6, x) * step(x, .18) * step(y, .78);
    vec3 glass = vec3(.13, .16, .2);
    c = mix(c, glass, max(wind, rear) * .9);
    c = mix(c, c * 1.08 + .03, roof);
  } else if (type < 1.5) {
    float wind = step(.55, x) * step(x, .72) * step(y, .85);
    c = mix(c, vec3(.13, .16, .2), wind * .9);
  } else {
    // autobús: sostre clar amb climatització
    float ac = step(-.2, x) * step(x, .2) * step(y, .5);
    c = mix(c, c * .82, ac);
    float wind = step(.9, x) * step(y, .9);
    c = mix(c, vec3(.13, .16, .2), wind);
  }
  // vora fosca suau perquè es llegeixi sobre l'asfalt
  c *= mix(1., .72, smoothstep(-.25, 0., dB) * body);
  // nit: llums de davant i de darrere
  vec3 glow = vec3(0.);
  if (uNight > 0.) {
    float head = smoothstep(.9, 1., x) * step(.55, y) * step(y, .95);
    float tail = smoothstep(-.9, -1., x) * step(.55, y) * step(y, .95);
    c = mix(c * (1. - uNight * .55), vec3(1., .95, .8), head * uNight);
    c = mix(c, vec3(.95, .12, .1), tail * uNight);
    // con de llum davant del cotxe
    vec2 p = vL - vec2(L, 0.);
    float cone = p.x > 0. ? exp(-p.x * .35) * smoothstep(W + p.x * .45, W * .2, abs(p.y)) : 0.;
    glow = vec3(1., .9, .7) * cone * .35 * uNight;
  }
  c = mix(vec3(dot(c, vec3(.299, .587, .114))), c, uSat) * uTint;
  float a = max(body, shad);
  vec3 outC = body > 0. ? c : vec3(0.);
  gl_FragColor = vec4(outC + glow * (1. - body), (body + shad * (1. - body) + length(glow) * .6 * (1. - body)) * alpha);
}`;

export function createTraffic({ renderer, dataUrl, isMobile }) {
  let D = null, loading = false, failed = false;
  // estat dels cotxes (estructura de vectors)
  const lane = new Int32Array(MAX), nxt = new Int32Array(MAX), seg = new Uint16Array(MAX);
  const s = new Float32Array(MAX), v = new Float32Array(MAX), vmul = new Float32Array(MAX), wait = new Float32Array(MAX), stuck = new Float32Array(MAX);
  const alpha = new Float32Array(MAX), fade = new Int8Array(MAX), commit = new Int32Array(MAX).fill(-1);
  const clen = new Float32Array(MAX), cwid = new Float32Array(MAX), ctype = new Uint8Array(MAX);
  const hx = new Float32Array(MAX), hz = new Float32Array(MAX), cx = new Float32Array(MAX), cz = new Float32Array(MAX);
  const paint = new Float32Array(MAX * 3);
  let n = 0;
  // ordre per carril
  let order = new Int32Array(MAX);
  let laneFirst = null, laneLast = null, reserved = null;
  const touched = [];
  // bombolla
  let region = [0, 0, 0, 0], cand = null, candW = null, candTot = 0, target = 0, regionKey = '';
  let filled = false;
  let time = 0;
  const sigOff = [];

  // ---------- render ----------
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aBody = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', aPos); geo.setAttribute('iBody', aBody); geo.setAttribute('iCol', aCol);
  geo.instanceCount = 0;
  const uniforms = {
    tDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uShadowW: { value: new THREE.Vector2() }, uPx: { value: 1 },
    uNight: { value: 0 }, uDepthOn: { value: 0 }, uShade: { value: 1 }, uSat: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const carScene = new THREE.Scene();
  carScene.add(mesh);

  const ensure = () => {
    if (D || loading || failed) return;
    loading = true;
    loadLanes(dataUrl('lanes.bin' + (import.meta.env?.DEV ? '' : '.gz')))
      .then((d) => {
        D = d;
        laneFirst = new Int32Array(D.N).fill(-1); laneLast = new Int32Array(D.N).fill(-1); reserved = new Uint8Array(D.N);
        for (let i = 0; i < D.nSig; i++) sigOff.push(Math.random() * 50);
      })
      .catch((e) => { failed = true; console.warn('trànsit:', e); })
      .finally(() => { loading = false; });
  };

  // ---------- utilitats ----------
  const ptAt = (l, sv, k0) => {
    // punt i direcció a la distància sv del carril l, a partir del tram k0 (cursor)
    const a = D.ptStart[l], m = D.ptCount[l];
    let k = Math.min(k0, m - 2);
    while (k < m - 2 && D.cum[a + k + 1] < sv) k++;
    while (k > 0 && D.cum[a + k] > sv) k--;
    const i = a + k, l0 = D.cum[i + 1] - D.cum[i] || 1e-6, f = Math.max(0, Math.min(1, (sv - D.cum[i]) / l0));
    PT[0] = D.px[i] + (D.px[i + 1] - D.px[i]) * f; PT[1] = D.pz[i] + (D.pz[i + 1] - D.pz[i]) * f;
    PT[2] = (D.px[i + 1] - D.px[i]) / l0; PT[3] = (D.pz[i + 1] - D.pz[i]) / l0; PT[4] = k;
    return PT; // (sense memòria nova a cada crida)
  };
  const PT = new Float64Array(5);
  const sigState = (id, grp) => {
    // 0 verd, 1 groc, 2 vermell
    if (id < 0) return 0;
    if (D.sigTwo[id]) {
      const t = (time + sigOff[id]) % 50, u = grp ? (t + 25) % 50 : t;
      return u < 20 ? 0 : u < 23 ? 1 : 2;
    }
    const t = (time + sigOff[id]) % 45;
    return t < 30 ? 0 : t < 33 ? 1 : 2;
  };
  const occupied = (c) => laneFirst[c] >= 0 || reserved[c] > 0;
  const priorityLane = (p) => {
    const ctl = (D.flags[p] >> 2) & 3;
    return ctl === 0 || (ctl === 3 && sigState(D.sig[p], D.grp[p]) === 0);
  };
  const chooseNext = (l) => {
    const c = D.sCount[l];
    if (!c) return -1;
    if (c === 1) return D.succ[D.sStart[l]];
    let tot = 0;
    const w = chooseNext.w || (chooseNext.w = new Float32Array(256));
    for (let k = 0; k < c; k++) {
      const t = D.succ[D.sStart[l] + k];
      // el pes de la via on porta (a través del connector) i preferència per seguir recte
      const to = D.flags[t] & 1 ? D.succ[D.sStart[t]] : t;
      let q = D.wt[to] / 20 + 0.05;
      if (D.flags[t] & 64) q *= 0.6;
      if (D.flags[to] & 32) q *= 0.3;
      if (D.cls[to] === D.cls[l]) q *= 1.6;
      w[k] = q; tot += q;
    }
    let r = Math.random() * tot;
    for (let k = 0; k < c; k++) { r -= w[k]; if (r <= 0) return D.succ[D.sStart[l] + k]; }
    return D.succ[D.sStart[l] + c - 1];
  };
  const kmh = (l) => D.spd[l] / 3.6;
  const idm = (vi, v0, gap, dv) => {
    const ss = S0 + Math.max(0, vi * T_HW + (vi * dv) / (2 * Math.sqrt(A_MAX * B_COMF)));
    return A_MAX * (1 - Math.pow(vi / Math.max(v0, 0.1), 4) - (ss / Math.max(gap, 0.1)) ** 2);
  };

  // ---------- bombolla ----------
  function setRegion(view, halfW, halfH) {
    const m = Math.max(120, Math.max(halfW, halfH) * 0.25);
    region = [view.x - halfW - m, view.z - halfH - m, view.x + halfW + m, view.z + halfH + m];
    const G = D.G, key = [Math.floor(region[0] / G), Math.floor(region[1] / G), Math.floor(region[2] / G), Math.floor(region[3] / G)].join(',');
    if (key === regionKey) return;
    regionKey = key;
    const seen = new Set(), ls = [];
    for (let z = Math.max(0, Math.floor(region[1] / G)); z <= Math.min(D.gn - 1, Math.floor(region[3] / G)); z++)
      for (let x = Math.max(0, Math.floor(region[0] / G)); x <= Math.min(D.gn - 1, Math.floor(region[2] / G)); x++)
        for (const l of D.cells.get(z * D.gn + x) || []) if (!seen.has(l)) { seen.add(l); ls.push(l); }
    cand = Int32Array.from(ls); candW = new Float32Array(ls.length);
    let tot = 0;
    for (let k = 0; k < ls.length; k++) { tot += D.len[ls[k]] * (D.wt[ls[k]] / 20); candW[k] = tot; }
    candTot = tot;
    target = Math.min(MAX, Math.round(tot * DENSITY));
  }
  const inRegion = (x, z, pad = 0) => x > region[0] - pad && x < region[2] + pad && z > region[1] - pad && z < region[3] + pad;
  let vis = [0, 0, 0, 0];

  function spawn(fill) {
    if (!candTot || n >= MAX) return false;
    const r = Math.random() * candTot;
    let lo = 0, hi = cand.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (candW[mid] < r) lo = mid + 1; else hi = mid; }
    const l = cand[lo];
    const L = D.len[l];
    if (L < 6) return false;
    const sv = 3 + Math.random() * (L - 6);
    ptAt(l, sv, 0);
    const x = PT[0], z = PT[1], dx = PT[2], dz = PT[3], k = PT[4];
    if (!inRegion(x, z)) return false;
    const inView = x > vis[0] && x < vis[2] && z > vis[1] && z < vis[3];
    if (!fill && inView && Math.random() < 0.85) return false; // un cop ple, millor que apareguin fora de la vista
    // lloc lliure al carril
    const f = laneFirst[l];
    if (f >= 0) for (let q = f; q < n && lane[order[q]] === l; q++) if (Math.abs(s[order[q]] - sv) < 14) return false;
    const i = n++;
    lane[i] = l; s[i] = sv; seg[i] = k; vmul[i] = 0.88 + Math.random() * 0.22;
    v[i] = kmh(l) * vmul[i] * (0.5 + Math.random() * 0.4);
    wait[i] = 0; stuck[i] = 0; commit[i] = -1;
    alpha[i] = fill && !filled ? 1 : 0; fade[i] = 1;
    // tipus: autobusos a les vies principals, furgonetes i camions de tant en tant
    const c = D.cls[l], main = c <= 3 || (c >= 9 && c <= 12);
    const rr = Math.random();
    ctype[i] = main && rr < 0.035 ? 2 : rr < 0.12 ? 1 : 0;
    if (ctype[i] === 2) { clen[i] = c <= 1 && Math.random() < 0.5 ? 13.5 : 12; cwid[i] = 2.5; if (Math.random() < 0.6) { paint[i * 3] = 0.85; paint[i * 3 + 1] = 0.18; paint[i * 3 + 2] = 0.16; } else pickPaint(paint, i * 3); }
    else if (ctype[i] === 1) { clen[i] = 5 + Math.random() * 1.2; cwid[i] = 2; if (Math.random() < 0.65) { paint[i * 3] = paint[i * 3 + 1] = paint[i * 3 + 2] = 0.92; } else pickPaint(paint, i * 3); }
    else { clen[i] = 3.9 + Math.random() * 0.9; cwid[i] = 1.75 + Math.random() * 0.12; pickPaint(paint, i * 3); }
    hx[i] = dx; hz[i] = dz; cx[i] = x; cz[i] = z;
    nxt[i] = chooseNext(l);
    // manté l'ordre per carril vàlid per a les properes comprovacions d'aquest pas
    order[n - 1] = i;
    return true;
  }
  function kill(i) {
    if (commit[i] >= 0 && reserved[commit[i]] > 0) reserved[commit[i]]--;
    const j = --n;
    if (i === j) return;
    lane[i] = lane[j]; nxt[i] = nxt[j]; seg[i] = seg[j]; s[i] = s[j]; v[i] = v[j]; vmul[i] = vmul[j]; wait[i] = wait[j]; stuck[i] = stuck[j];
    alpha[i] = alpha[j]; fade[i] = fade[j]; commit[i] = commit[j]; clen[i] = clen[j]; cwid[i] = cwid[j]; ctype[i] = ctype[j];
    hx[i] = hx[j]; hz[i] = hz[j]; cx[i] = cx[j]; cz[i] = cz[j];
    paint[i * 3] = paint[j * 3]; paint[i * 3 + 1] = paint[j * 3 + 1]; paint[i * 3 + 2] = paint[j * 3 + 2];
  }

  // ---------- simulació ----------
  const acc = new Float32Array(MAX), why = new Uint8Array(MAX); // why: per què s'espera (diagnosi)
  function sortLanes() {
    for (const l of touched) { laneFirst[l] = -1; laneLast[l] = -1; }
    touched.length = 0;
    for (let i = 0; i < n; i++) order[i] = i;
    const o = order.subarray(0, n);
    o.sort((a, b) => lane[a] - lane[b] || s[a] - s[b]);
    for (let q = 0; q < n; q++) {
      const l = lane[o[q]];
      if (laneFirst[l] < 0) { laneFirst[l] = q; touched.push(l); }
      laneLast[l] = q;
    }
  }
  // distància fins al cotxe de davant (des del morro del cotxe i), i la seva velocitat
  function leader(i, q) {
    const l = lane[i];
    if (q + 1 < n && lane[order[q + 1]] === l) { const j = order[q + 1]; LD[0] = s[j] - s[i] - (clen[j] + clen[i]) / 2; LD[1] = v[j]; return; }
    let dist = D.len[l] - s[i] - clen[i] / 2, nl = nxt[i];
    for (let hop = 0; hop < 3 && nl >= 0 && dist < 90; hop++) {
      const f = laneFirst[nl];
      if (f >= 0) { const j = order[f]; LD[0] = dist + s[j] - clen[j] / 2; LD[1] = v[j]; return; }
      dist += D.len[nl];
      nl = D.sCount[nl] ? D.succ[D.sStart[nl]] : -1;
    }
    LD[0] = 1e4; LD[1] = 0;
  }
  const LD = new Float64Array(2);
  // pot entrar al connector c (la cruïlla)? (el cotxe i és a d metres de la línia)
  function canEnter(i, c, d) {
    const l = lane[i], ctl = (D.flags[l] >> 2) & 3;
    if (ctl === 3) {
      const st = sigState(D.sig[l], D.grp[l]);
      if (st === 2) { why[i] = 1; return false; }
      if (st === 1 && d > (v[i] * v[i]) / (2 * 3.5)) { why[i] = 1; return false; }
    }
    if (ctl === 2 && wait[i] < 1.2) { why[i] = 2; return false; }
    const a = D.cStart[c], m = D.cCount[c];
    for (let k = 0; k < m; k++) if (occupied(D.conf[a + k])) { why[i] = 3; return false; }
    // cediu el pas, stop, gir a l'esquerra o entrada de rotonda: ningú amb prioritat no ha d'estar a punt d'arribar
    const yieldAll = ctl === 1 || ctl === 2, left = D.flags[c] & 64;
    if (yieldAll || left) {
      for (let k = 0; k < m; k++) {
        const cc = D.conf[a + k], p = D.pred[cc];
        if (p < 0 || p === l) continue;
        if (!yieldAll && (D.flags[cc] & 64)) continue; // dos girs a l'esquerra: ningú no cedeix
        if (!priorityLane(p) && !(yieldAll && ((D.flags[p] >> 2) & 3) === 0)) continue;
        const q = laneLast[p];
        if (q < 0) continue;
        const j = order[q], rem = D.len[p] - s[j];
        if (rem < 45 && (rem / Math.max(v[j], 0.5) < 4.5) && (v[j] > 0.8 || rem < 9) && commitTarget(j) === cc) { why[i] = 4; return false; }
        if (rem < 45 && rem / Math.max(v[j], 0.5) < 4.5 && v[j] > 0.8 && nxt[j] >= 0 && conflicts(c, nxt[j])) { why[i] = 5; return false; }
      }
    }
    // lloc a la sortida
    const out = D.succ[D.sStart[c]], f = laneFirst[out];
    if (f >= 0) { const j = order[f]; if (s[j] - clen[j] / 2 < clen[i] + 2.5 && !(D.flags[out] & 2 && v[j] > 2)) { why[i] = 6; return false; } }
    why[i] = 0;
    return true;
  }
  const commitTarget = (j) => nxt[j];
  const conflicts = (c, cc) => { const a = D.cStart[c], m = D.cCount[c]; for (let k = 0; k < m; k++) if (D.conf[a + k] === cc) return true; return false; };

  function step(dt) {
    time += dt;
    sortLanes();
    for (let q = 0; q < n; q++) {
      const i = order[q], l = lane[i], v0 = kmh(l) * vmul[i];
      leader(i, q);
    const gap = LD[0], vl = LD[1];
      let a = idm(v[i], v0, gap, v[i] - vl);
      const nc = nxt[i];
      const toEnd = D.len[l] - s[i] - clen[i] / 2;
      // cruïlla al davant: decidir si s'hi entra
      if (nc >= 0 && D.flags[nc] & 1 && commit[i] !== nc) {
        const ctl = (D.flags[l] >> 2) & 3;
        const dDec = Math.max(4, (v[i] * v[i]) / (2 * B_COMF) + 2.5);
        let stop = false;
        if (ctl === 2 && toEnd < 3 && v[i] < 0.6) wait[i] += dt;
        if (toEnd < dDec) {
          if (canEnter(i, nc, toEnd)) { commit[i] = nc; reserved[nc]++; }
          else stop = true;
        } else if (ctl === 2 || (ctl === 3 && sigState(D.sig[l], D.grp[l]) !== 0)) stop = true;
        if (stop) a = Math.min(a, idm(v[i], v0, toEnd + S0 - 1, v[i]));
      }
      // sense sortida (vora del mapa o carrer tancat): s'atura al final i desapareix
      if (nc < 0) { a = Math.min(a, idm(v[i], v0, toEnd + 1, v[i])); if (toEnd < 3 && fade[i] > 0) fade[i] = -1; }
      acc[i] = Math.max(-8, a);
    }
    for (let k = 0; k < n; k++) {
      const i = k;
      v[i] = Math.max(0, v[i] + acc[i] * dt);
      s[i] += v[i] * dt;
      if (v[i] < 0.1) stuck[i] += dt; else stuck[i] = 0;
      // canvi de carril (seguint el graf)
      while (s[i] > D.len[lane[i]]) {
        const nl = nxt[i];
        if (nl < 0) { s[i] = D.len[lane[i]]; v[i] = 0; fade[i] = -1; break; }
        s[i] -= D.len[lane[i]];
        if (commit[i] === nl) { if (reserved[nl] > 0) reserved[nl]--; commit[i] = -1; }
        lane[i] = nl; seg[i] = 0; wait[i] = 0;
        nxt[i] = chooseNext(nl);
        // un connector porta a un sol carril: queda «compromès» fins a sortir-ne
      }
    }
  }

  function update(dt, view, halfW, halfH, px, moving) {
    ensure();
    if (!D) return;
    setRegion(view, halfW, halfH);
    vis = [view.x - halfW, view.z - halfH, view.x + halfW, view.z + halfH];
    if (!moving && dt > 0) {
      // passos de 0,1 s com a màxim
      let rest = Math.min(dt, 0.5);
      while (rest > 1e-4) { const h = Math.min(0.1, rest); step(h); rest -= h; }
    } else sortLanes();
    // aparicions i desaparicions
    for (let i = n - 1; i >= 0; i--) {
      const out = !inRegion(cx[i], cz[i], 60);
      // embussos sense sortida (dues cues que es bloquegen): el cotxe encallat «aparca» i desapareix; dins una cruïlla,
      // de seguida (bloqueja els altres), a la resta al cap d'una estona
      if (out) { kill(i); continue; }
      if (stuck[i] > ((D.flags[lane[i]] & 1) ? 8 : 25)) fade[i] = -1;
      alpha[i] = Math.max(0, Math.min(1, alpha[i] + fade[i] * Math.min(dt, 0.1) * 2.2));
      if (fade[i] < 0 && alpha[i] <= 0) kill(i);
    }
    if (!moving) {
      sortLanes();
      const tries = filled ? Math.min(40, (target - n) * 3) : (target - n) * 4;
      for (let k = 0; k < tries && n < target; k++) spawn(!filled);
      if (!filled && n >= target * 0.9) filled = true;
      if (!filled && target === 0) filled = true;
    }
    // posicions per al render
    for (let i = 0; i < n; i++) {
      ptAt(lane[i], s[i], seg[i]);
      const x = PT[0], z = PT[1], dx = PT[2], dz = PT[3];
      seg[i] = PT[4];
      cx[i] = x; cz[i] = z;
      // la direcció gira suaument (com la carrosseria, no de cop a cada vèrtex)
      const f = Math.min(1, (v[i] * Math.max(dt, 0.016)) / 2.2 + (moving ? 0 : 0.02));
      let ux = hx[i] + (dx - hx[i]) * f, uz = hz[i] + (dz - hz[i]) * f;
      const ul = Math.hypot(ux, uz) || 1;
      hx[i] = ux / ul; hz[i] = uz / ul;
    }
  }

  function draw(cam, opts) {
    if (!D || !n) return;
    const P = aPos.array, B = aBody.array, C = aCol.array;
    let m = 0;
    for (let i = 0; i < n; i++) {
      if (alpha[i] <= 0) continue;
      // el cotxe es dibuixa amb el centre mig cotxe enrere del punt del carril (el punt és el centre)
      P[m * 4] = cx[i]; P[m * 4 + 1] = cz[i]; P[m * 4 + 2] = hx[i]; P[m * 4 + 3] = hz[i];
      B[m * 4] = clen[i]; B[m * 4 + 1] = cwid[i]; B[m * 4 + 2] = ctype[i]; B[m * 4 + 3] = alpha[i];
      C[m * 3] = paint[i * 3]; C[m * 3 + 1] = paint[i * 3 + 1]; C[m * 3 + 2] = paint[i * 3 + 2];
      m++;
    }
    geo.instanceCount = m;
    for (const a of [aPos, aBody, aCol]) { a.clearUpdateRanges(); a.addUpdateRange(0, m * a.itemSize); a.needsUpdate = true; }
    uniforms.tDepth.value = opts.depth;
    uniforms.uDepthOn.value = opts.depth ? 1 : 0;
    uniforms.uRes.value.copy(opts.res);
    uniforms.uPx.value = opts.px;
    uniforms.uShadowW.value.copy(opts.shadow);
    uniforms.uNight.value = opts.night;
    uniforms.uShade.value = opts.shade;
    uniforms.uTint.value.copy(opts.tint);
    uniforms.uSat.value = opts.sat ?? 1;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(carScene, cam);
    renderer.autoClear = ac;
  }

  return {
    update, draw, ensure,
    get ready() { return !!D; },
    get count() { return n; },
    // diagnosi (proves sense navegador): cotxes aturats, encallats, encavalcats (centres a menys de 2 m)
    debug() {
      let stopped = 0, st = 0, mv = 0, ov = 0, res = 0;
      const g = new Map();
      for (let i = 0; i < n; i++) {
        if (v[i] < 0.1) stopped++; if (stuck[i] > 20) st++; mv += v[i];
        const k = Math.floor(cx[i] / 4) + ',' + Math.floor(cz[i] / 4);
        if (!g.has(k)) g.set(k, []); g.get(k).push(i);
      }
      for (let i = 0; i < n; i++) {
        const gx = Math.floor(cx[i] / 4), gz = Math.floor(cz[i] / 4);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of g.get(gx + a + ',' + (gz + b)) || []) if (j > i && Math.hypot(cx[j] - cx[i], cz[j] - cz[i]) < 2) ov++;
      }
      if (reserved) for (let l = 0; l < reserved.length; l++) res += reserved[l];
      return { target, stopped, stuck: st, overlaps: ov, reserved: res, meanV: n ? mv / n : 0 };
    },
    _state: () => ({ lane, s, v, cx, cz, stuck, n, D, why, commit, nxt, reserved, order, alpha, geo, uniforms }),
    reset() { n = 0; filled = false; regionKey = ''; if (reserved) reserved.fill(0); },
  };
}
