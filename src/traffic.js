// Trànsit: cotxes que circulen pels carrils reals (graf de scripts/lanes.mjs).
//
// Cost: res fins que la càmera baixa prou perquè un cotxe faci uns quants píxels. Llavors es baixa lanes.bin (una
// vegada) i només es simulen els cotxes d'una «bombolla» al voltant de la vista (un nombre fitat, sigui on sigui).
// El render és una sola crida instanciada; main.js el posa damunt la darrera imatge acabada sense refer l'escena.
//
// Model de conducció:
//  - seguiment del cotxe del davant (IDM) pel mateix carril i els següents;
//  - velocitat de corba: a cada punt del carril, √(a_lat · R); el cotxe frena abans d'arribar-hi (mira endavant);
//  - postura de bicicleta: l'eix del darrere segueix el camí que ha fet el del davant (girs com els d'un cotxe);
//  - a cada cruïlla, un connector cap a un carril de sortida; no s'hi entra si un connector que el creua (o que hi
//    passa a menys de 2,2 m) és ocupat — també per la cua d'un cotxe que encara no n'ha sortit del tot;
//  - cediu el pas / entrada de rotonda / gir a l'esquerra: s'espera que no arribi ningú amb prioritat;
//  - stop: aturada completa i després com un cediu el pas;
//  - semàfor: cicle de dues fases per cruïlla (verd, groc, tot vermell);
//  - no s'entra a la cruïlla si a la sortida no hi ha lloc (no es bloqueja la cruïlla);
//  - fre d'emergència: si davant del morro hi ha la carrosseria d'un altre cotxe, s'atura (mai no es travessen).
import * as THREE from 'three';
import { createTrains } from './trains.js';

const MAX = 2400;
// (proves sense navegador: globalThis.__trafficOpt pot canviar paràmetres)
const XO = globalThis.__trafficOpt || {};
const DENSITY = XO.density ?? 0.0036; // (un cotxe cada ~55 m de carril d'una primària; més, i la ciutat s'embussa) // cotxes per metre de carril i per unitat de pes (primària, pes 5: un cada 40 m)
const A_MAX = 1.6, B_COMF = 2.4, S0 = 2.2, T_HW = 1.2;
// torn: qui fa aquests segons que espera a la línia d'una cruïlla reclama el pas, i els que l'haurien de creuar l'hi
// deixen (sense això, un carrer que desemboca en una via amb un flux continu no sortia mai i la cua creixia sense fi)
const CLAIM = XO.claim ?? 6;

import { parseLanes } from './lanes-parse.js';
import { createOcclusion, K as OCC_K, STRIDE as OCC_STRIDE } from './occlusion.js';

// colors reals del parc mòbil: molts blancs, grisos i negres
const PAINT = [
  ['#f2f2ef', 24], ['#e8e9e6', 6], ['#1d1f22', 14], ['#2b2e33', 6], ['#8d9298', 10], ['#b9bdc1', 10], ['#55606b', 5],
  ['#1f3f78', 5], ['#2f6db5', 3], ['#a51d24', 5], ['#c8352e', 2], ['#20442f', 2], ['#cbbf9f', 2], ['#6b4a33', 1.5], ['#e2b320', 1], ['#d8692a', 1], ['#7a1e33', 1.5],
];
const PAINT_SUM = PAINT.reduce((a, p) => a + p[1], 0);
// motos: carenats més vius; bicicletes: el color és el de la samarreta del ciclista
const MOTO = ['#1d1f22', '#b3202a', '#e8e8e4', '#1f4f9a', '#2b2e33', '#d8a019', '#3d7a3a', '#8d9298'];
const SHIRT = ['#e04b3a', '#2f6db5', '#f2c230', '#2e9e6b', '#f2f2ef', '#1d1f22', '#e2731f', '#7b4bb3', '#24b0c4'];
const setHex = (out, o, h) => { const c = new THREE.Color(h); out[o] = c.r; out[o + 1] = c.g; out[o + 2] = c.b; };
const pickMoto = (out, o) => setHex(out, o, MOTO[(Math.random() * MOTO.length) | 0]);
const pickShirt = (out, o) => setHex(out, o, SHIRT[(Math.random() * SHIRT.length) | 0]);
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
attribute vec4 iClip;  // pla de la boca d'un túnel (|zw| ≈ 1) o 1r pont superior (|zw| = semiamplada + 10)
attribute vec4 iClip2; // 2n pont superior simultani (p. ex. viaducte de dues calçades o túnel + pont)
// qui el tapa (src/occlusion.js): fins a 6 trams de via (o de calçada elevada, per als trens) [a.x, a.z, b.x, b.z] i les
// seves mitges amplades. Al vèrtex es passen a coordenades del tram (fora de l'eix / mitja amplada, al llarg / mitja
// llargada): són afins, i interpolades donen al píxel la posició exacta dins el rectangle del tram
attribute vec4 iOc0, iOc1, iOc2, iOc3, iOc4, iOc5;
attribute vec4 iOcW0, iOcW1;
varying vec4 vOcA, vOcB, vOcC;
// (el mateix, per al punt del vehicle que fa l'ombra que cau aquí, w − ombra: sota la via no li toca el sol)
varying vec4 vOcSA, vOcSB, vOcSC;
vec2 ocLocal(vec4 c, float hw, vec2 w) {
  if (hw <= 0.) return vec2(1e4);
  vec2 ab = c.zw - c.xy;
  float L = max(length(ab), 1e-3);
  vec2 t = ab / L;
  vec2 r = w - c.xy;
  // (un pam més enllà dels extrems: els trams consecutius d'una corba no hi deixen cap escletxa)
  return vec2(dot(r, vec2(-t.y, t.x)) / hw, (dot(r, t) - L * .5) / (L * .5 + .4));
}
uniform vec2 uShadowW; // desplaçament de l'ombra per metre d'alçada (sentit contrari al sol)
uniform float uPx;
varying vec2 vL;       // coordenades locals (m): x endavant, y a l'esquerra
varying vec4 vBody;
varying vec3 vCol;
varying vec2 vSh;      // on cau l'ombra del sostre, en coordenades locals
varying vec2 vW;       // posició a terra (m)
varying vec4 vClip;
varying vec4 vClip2;
void main() {
  vClip = iClip;
  vClip2 = iClip2;
  vec2 d = iPos.zw, n = vec2(-d.y, d.x);
  float t = iBody.z;
  // alçada de qui fa l'ombra: autobús 3,1 m, furgoneta 2,1, cotxe 1,45, moto i bicicleta (amb el conductor) 1,5
  float h = t > 4.5 ? 3.9 : t > 3.5 ? 1.5 : t > 2.5 ? 1.5 : t > 1.5 ? 3.1 : t > .5 ? 2.1 : 1.45;
  vec2 sh = uShadowW * h;
  vSh = vec2(dot(sh, d), dot(sh, n));
  // el quadre cobreix el vehicle i l'ombra (cap al costat on cau, no pas a tots dos) i un píxel de vora
  vec2 hb = iBody.xy * .5 + uPx * 1.5 + .15 + vec2(t > 4.5 ? .45 : 0., 0.);
  vec2 c = vSh * .5, e = hb + abs(vSh) * .5;
  vec2 q = c + position.xy * e;
  vL = q;
  vec2 w = iPos.xy + d * q.x + n * q.y;
  vW = w;
  vOcA = vec4(ocLocal(iOc0, iOcW0.x, w), ocLocal(iOc1, iOcW0.y, w));
  vOcB = vec4(ocLocal(iOc2, iOcW0.z, w), ocLocal(iOc3, iOcW0.w, w));
  vOcC = vec4(ocLocal(iOc4, iOcW1.x, w), ocLocal(iOc5, iOcW1.y, w));
  vec2 ws = w - sh;
  vOcSA = vec4(ocLocal(iOc0, iOcW0.x, ws), ocLocal(iOc1, iOcW0.y, ws));
  vOcSB = vec4(ocLocal(iOc2, iOcW0.z, ws), ocLocal(iOc3, iOcW0.w, ws));
  vOcSC = vec4(ocLocal(iOc4, iOcW1.x, ws), ocLocal(iOc5, iOcW1.y, ws));
  vBody = iBody; vCol = iCol;
  gl_Position = projectionMatrix * viewMatrix * vec4(w.x, 0., w.y, 1.);
  gl_Position.z = gl_Position.w * .99994; // per sobre de tot el pla, per sota de qualsevol volum
}`;
const frag = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uRes, uShadowW;
uniform float uPx, uNight, uDepthOn, uShade, uSat, uAlpha;
uniform vec3 uTint;
// alçada de les capçades (la mateixa textura que amaga tanques i mobiliari sota els arbres)
uniform sampler2D uTreeH;
uniform vec4 uTHRect;
uniform vec2 uTHUV;
uniform float uTreeScale;
// màscara del terme municipal (igual que post.js): cap vehicle ni ombra fora dels límits
uniform sampler2D tMask;
uniform float uSize, uMaskOn;
varying vec2 vL;
varying vec4 vBody;
varying vec3 vCol;
varying vec2 vSh;
varying vec2 vW;
varying vec4 vClip;
varying vec4 vClip2;
varying vec4 vOcA, vOcB, vOcC;
varying vec4 vOcSA, vOcSB, vOcSC;
bool inOc(vec2 o) { return abs(o.x) < 1. && abs(o.y) < 1.; }
// el punt del vehicle a una fracció g de l'escombrat de l'ombra (vL − vSh·g) és sota una via? (afí: es pot barrejar)
bool ocAt(float g) {
  vec4 a = mix(vOcA, vOcSA, g), b = mix(vOcB, vOcSB, g), c = mix(vOcC, vOcSC, g);
  return inOc(a.xy) || inOc(a.zw) || inOc(b.xy) || inOc(b.zw) || inOc(c.xy) || inOc(c.zw);
}
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float ell(vec2 p, vec2 r) { return (length(p / r) - 1.) * min(r.x, r.y); }
// silueta de cada tipus (distància amb signe, metres): la màquina i el conductor per separat (fan ombres diferents)
float machine(vec2 p, float L, float W, float t) {
  if (t > 4.5) {
    // cotxe de tren: caixa llarga; la cabina, amb el morro estret i arrodonit
    float cab = t > 6.5 ? -1. : t > 5.75 ? 1. : 0.;
    float xn = p.x * cab, nose = cab != 0. ? smoothstep(L - 2.2, L, xn) : 0.;
    return box(vec2(p.x, p.y / (1. - .16 * nose)), vec2(L, W), cab != 0. && xn > 0. ? .9 : .15);
  }
  if (t < 2.5) return box(p, vec2(L, W), min(W * .5, .5));
  if (t < 3.5) return box(p, vec2(L, W * .38), W * .35); // moto
  return box(p, vec2(L, .05), .05);                       // bicicleta: quadre i rodes
}
float rider(vec2 p, float L, float W, float t) {
  if (t < 2.5 || t > 4.5) return 1e3;
  return ell(p - vec2(-L * .12, 0.), t < 3.5 ? vec2(.36, W * .5) : vec2(.22, W * .5));
}
float shape(vec2 p, float L, float W, float t) { return min(machine(p, L, W, t), rider(p, L, W, t)); }
bool clippedBy(vec4 c, vec2 w) {
  float cl = length(c.zw);
  if (cl > 1.5) return abs(dot(w - c.xy, c.zw / cl)) < cl - 10.;
  return cl > .5 && dot(w - c.xy, c.zw) > 0.;
}
void main() {
  // tapat per un volum (edifici, arbre, pont): la profunditat de l'escena és més a prop
  if (uDepthOn > .5 && texture2D(tDepth, gl_FragCoord.xy / uRes).r < gl_FragCoord.z - 1e-6) discard;
  // dins el túnel (pla de la boca) o sota fins a dos ponts superiors simultanis
  if (clippedBy(vClip, vW) || clippedBy(vClip2, vW)) discard;
  // sota una via del tren (o, un tren, sota una calçada): mai no es dibuixa al damunt (src/occlusion.js)
  if (inOc(vOcA.xy) || inOc(vOcA.zw) || inOc(vOcB.xy) || inOc(vOcB.zw) || inOc(vOcC.xy) || inOc(vOcC.zw)) discard;
  float L = vBody.x * .5, W = vBody.y * .5, type = vBody.z, alpha = vBody.w;
  // fora dels límits municipals: no es dibuixa res (ni carrosseria, ni ombra, ni llums)
  if (uMaskOn > .5) {
    vec2 mu = vec2(vW.x / uSize, 1. - vW.y / uSize);
    float mk = (min(mu.x, mu.y) < 0. || max(mu.x, mu.y) > 1.) ? 0. : smoothstep(.42, .58, texture2D(tMask, mu).r);
    alpha *= mk;
    if (alpha <= .003) discard;
  }
  // sota la copa d'un arbre no es veu (ni el vehicle ni la seva ombra): de dalt estant, la capçada el tapa
  if (uTHRect.z > 0.) {
    vec2 tu = (vW - uTHRect.xy) / uTHRect.zw;
    if (min(tu.x, tu.y) > 0. && max(tu.x, tu.y) < 1.) {
      float ch = texture2D(uTreeH, tu * uTHUV).r * 9. * uTreeScale;
      alpha *= 1. - smoothstep(.6, 1.6, ch);
      if (alpha <= .003) discard;
    }
  }
  float aa = uPx * .75;
  float dB = shape(vL, L, W, type);
  float body = 1. - smoothstep(-aa, aa, dB);
  // ombra: la silueta projectada des de terra fins al sostre (escombrada en el sentit contrari al sol). Només pot caure
  // on la tira el sol: al costat del sol no n'hi ha. Vora nítida, amb una penombra curta.
  // Cotxes, furgonetes i autobusos: la caixa sencera, de terra al sostre. Moto i bicicleta: la màquina fa una ombra curta
  // (fins a mig metre i escaig) i el conductor una de llarga que no toca a terra (el cos és a partir de 0,7 m), com de
  // debò; no pas un paral·lelogram massís. (16 mostres: prou juntes perquè l'ombra d'una peça prima sigui contínua.)
  // (sota la carrosseria no cal: no es veu. Cotxes, furgonetes i autobusos: una mostra cada 35 cm de l'escombrat, que
  // amb una caixa de vores arrodonides ja fa una ombra contínua; de 3 a 16 segons el sol. Abans, sempre 16.)
  float sd = 1e3;
  if (body < .999) {
    bool boxy = type < 2.5 || type > 4.5;
    float m0 = 0., m1 = boxy ? 1. : type < 3.5 ? .5 : .42, r0 = type < 3.5 ? .3 : .45;
    int N = boxy ? int(clamp(ceil(length(vSh) / .35) + 1., 3., 16.)) : 16;
    float iN = 1. / float(N - 1);
    bool anyOc = abs(vOcA.x) < 1e3; // (algun tram de via a prop: si no, ni es mira)
    for (int k = 0; k < 16; k++) {
      if (k >= N) break;
      float f = float(k) * iN;
      // la part del vehicle que és sota la via no fa ombra (el sol no hi arriba)
      if (anyOc && ocAt(mix(m0, m1, f))) continue;
      vec2 ps = vL - vSh * mix(m0, m1, f);
      sd = min(sd, machine(ps, L * .97, W * .94, type));
      // tren: l'ombra passa per sobre del passadís entre cotxes (una sola ombra per tota la composició)
      if (type > 4.5) {
        if (!(type > 5.75 && type < 6.5)) sd = min(sd, box(ps - vec2(L + .2, 0.), vec2(.5, W * .9), .05));
        if (!(type > 6.5)) sd = min(sd, box(ps + vec2(L + .2, 0.), vec2(.5, W * .9), .05));
      }
      if (type > 2.5 && type < 4.5) sd = min(sd, rider(vL - vSh * mix(r0, 1., f), L, W * .94, type));
    }
  }
  float shad = (1. - smoothstep(-aa, aa + .1, sd)) * .36 * uShade;
  vec3 c = vCol;
  float x = vL.x / L, y = abs(vL.y) / W;
  vec3 glass = vec3(.13, .16, .2);
  if (type < .5) {
    float wind = step(.18, x) * step(x, .46) * step(y, .82);   // parabrisa
    float rear = step(-.78, x) * step(x, -.6) * step(y, .8);    // lluneta
    float roof = step(-.6, x) * step(x, .18) * step(y, .78);
    c = mix(c, glass, max(wind, rear) * .9);
    c = mix(c, c * 1.08 + .03, roof);
  } else if (type < 1.5) {
    float wind = step(.55, x) * step(x, .72) * step(y, .85);
    c = mix(c, glass, wind * .9);
  } else if (type < 2.5) {
    // autobús: sostre clar amb climatització
    float ac = step(-.2, x) * step(x, .2) * step(y, .5);
    c = mix(c, c * .82, ac);
    c = mix(c, glass, step(.9, x) * step(y, .9));
  } else if (type < 3.5) {
    // moto: rodes fosques als extrems, conductor amb jaqueta fosca i casc
    vec2 r = vL - vec2(-L * .12, 0.);
    float rider = step(length(r / vec2(.36, W * .5)), 1.);
    float helmet = step(length(vL - vec2(L * .02, 0.)), .15);
    c = mix(c, vec3(.06), step(.78, abs(x)));
    c = mix(c, vec3(.12, .12, .14), rider);
    c = mix(c, mix(vCol, vec3(.95), .35), helmet);
  } else if (type > 4.5) {
    // Unitat de l'FGC (sèries 112, 113 i 115) vista de dalt: sostre gris perla d'alumini amb els equips en caixes més
    // fosques (climatització a cada extrem del cotxe, el pantògraf al cotxe motor del mig), els costats blancs que
    // treuen el cap per la vora, el passadís fosc entre cotxes i, a les cabines, el morro blanc de polièster amb el gran
    // parabrisa negre que l'envolta i el filet verd de l'FGC.
    float cab = type > 6.5 ? -1. : type > 5.75 ? 1. : 0.;
    float xc = x * cab, xl = vL.x;
    c = vec3(.79, .80, .80);
    c *= 1. - .035 * step(.5, fract(xl * 1.6)) * step(y, .7);                                 // nervis del sostre
    c = mix(c, vec3(.95, .95, .94), smoothstep(.76, .84, y));                                 // costats blancs
    // climatització: una caixa a cada quart del cotxe (a les cabines, només la de darrere)
    for (int k = 0; k < 2; k++) {
      float cx0 = (k == 0 ? -.55 : .55) * L;
      if (cab != 0. && cx0 * cab > 0.) continue;
      vec2 q = vec2(xl - cx0, vL.y);
      float acb = step(abs(q.x), 1.6) * step(abs(q.y), W * .58);
      c = mix(c, vec3(.6, .62, .63), acb);
      c = mix(c, vec3(.36, .38, .4), acb * step(length(vec2(fract(q.x * .62 + .5) - .5, q.y * .62)), .27));
    }
    if (type > 5.25 && type < 5.75) {                                                          // pantògraf
      vec2 q = vec2(xl - .1 * L, vL.y);
      float frame = step(abs(q.x), 1.3) * step(abs(q.y), W * .7);
      float bars = step(abs(abs(q.x) - 1.1), .08) + step(abs(abs(q.y) - W * .55), .07) * step(abs(q.x), 1.2) + step(abs(q.x + q.y * .9), .09) * step(abs(q.y), W * .55);
      c = mix(c, vec3(.5), frame * .35);
      c = mix(c, vec3(.13), min(1., bars) * frame);
    }
    c = mix(c, vec3(.1), step(.985, abs(x)) * (1. - step(.5, abs(cab)) + step(xc, 0.)));  // manxa entre cotxes
    if (cab != 0.) {
      c = mix(c, vec3(.96, .96, .95), step(.84, xc));                                         // morro blanc
      c = mix(c, vec3(.05, .06, .07), step(.885, xc) * step(xc, .975) * step(y, .93));         // parabrisa envoltant
      c = mix(c, vCol, step(.80, xc) * step(xc, .84) * step(.78, y));                         // filet verd
    }
  } else {
    // bicicleta: quadre i rodes foscos, ciclista amb la samarreta de color i casc
    vec2 r = vL - vec2(-L * .12, 0.);
    float rider = step(length(r / vec2(.22, W * .5)), 1.);
    float head = step(length(vL - vec2(-L * .02, 0.)), .12);
    c = mix(vec3(.12), vCol, rider);
    c = mix(c, vec3(.9, .9, .88), head);
  }
  // vora fosca suau perquè es llegeixi sobre l'asfalt (cotxes, furgonetes i autobusos)
  if (type < 2.5 || type > 4.5) c *= mix(1., .72, smoothstep(-.25, 0., dB) * body);
  // nit: llums de davant i de darrere
  vec3 glow = vec3(0.);
  if (uNight > 0.) {
    float hw0 = type < 2.5 ? .55 : type > 4.5 ? .45 : 0.;
    float head = smoothstep(.9, 1., x) * step(hw0, y) * step(y, .95) * (type > 4.5 ? step(5.75, type) * step(type, 6.5) : 1.);
    float tail = smoothstep(-.9, -1., x) * step(hw0, y) * step(y, .95) * (type > 4.5 ? step(6.5, type) : 1.);
    c = mix(c * (1. - uNight * .55), vec3(1., .95, .8), head * uNight);
    c = mix(c, vec3(.95, .12, .1), tail * uNight);
    // con de llum davant del vehicle
    vec2 p = vL - vec2(L, 0.);
    float cone = p.x > 0. ? exp(-p.x * .35) * smoothstep(W + p.x * .45, W * .2, abs(p.y)) : 0.;
    glow = vec3(1., .9, .7) * cone * (type < 2.5 ? .35 : type > 4.5 ? .3 * step(5.75, type) * step(type, 6.5) : .2) * uNight;
  }
  c = mix(vec3(dot(c, vec3(.299, .587, .114))), c, uSat) * uTint;
  vec3 outC = body > 0. ? c : vec3(0.);
  gl_FragColor = vec4(outC + glow * (1. - body), (body + shad * (1. - body) + length(glow) * .6 * (1. - body)) * alpha * uAlpha);
}`;

export function createTraffic({ renderer, fetchBin }) {
  let D = null, loading = false, retryLanesAt = 0;
  // estat dels cotxes (estructura de vectors). s = posició de l'eix del davant sobre el carril
  const lane = new Int32Array(MAX), prv = new Int32Array(MAX), nxt = new Int32Array(MAX), seg = new Uint16Array(MAX);
  // Carrils anteriors que encara pot trepitjar la cua, del més antic al més recent.
  const trail = Array.from({ length: MAX }, () => []);
  const s = new Float32Array(MAX), v = new Float32Array(MAX), vmul = new Float32Array(MAX), wait = new Float32Array(MAX), stuck = new Float32Array(MAX);
  const alpha = new Float32Array(MAX), fade = new Int8Array(MAX), commit = new Int32Array(MAX).fill(-1);
  const clen = new Float32Array(MAX), cwid = new Float32Array(MAX), cwb = new Float32Array(MAX), cfo = new Float32Array(MAX), ctype = new Uint8Array(MAX);
  const hx = new Float32Array(MAX), hz = new Float32Array(MAX), cx = new Float32Array(MAX), cz = new Float32Array(MAX);
  // postura del pas anterior: la simulació va a passos fixos de 50 ms i el dibuix interpola entre els dos darrers
  // (abans es feia un pas a cada fotograma de la pantalla: a 120 Hz, el doble de feina per res)
  const pcx = new Float32Array(MAX), pcz = new Float32Array(MAX), phx = new Float32Array(MAX), phz = new Float32Array(MAX);
  // desplaçament lateral (m, + dreta) per creuar-se amb un que ve de cara en un carrer estret
  const lat = new Float32Array(MAX), nextLat = new Float32Array(MAX), slow = new Uint8Array(MAX);
  // a la cua d'un semàfor vermell (ell mateix o el de davant): s'espera el temps que calgui
  const atRed = new Uint8Array(MAX);
  const paint = new Float32Array(MAX * 3);
  // per vehicle: acceleració màxima i velocitat màxima pròpies (moto àgil, bicicleta lenta)
  const amax = new Float32Array(MAX), vcap = new Float32Array(MAX);
  // memòria del límit de corba i del fre d'emergència: es refan cada 3 passos (a 20 Hz), esglaonats entre vehicles
  const vlim = new Float32Array(MAX), blk = new Uint8Array(MAX);
  // Cruïlles seguides amb trams massa curts entremig (pas de bicis, mitjana d'una doble calçada, nusos d'OSM): fins a
  // XK cruïlles més d'una tirada. xn: la sortida triada a cada tram curt; xc: les cruïlles reservades a més de la primera.
  const XK = 4, xn = new Int32Array(MAX * XK).fill(-1), xc = new Int32Array(MAX * XK).fill(-1);
  const popX = (A, i) => { const b = i * XK; for (let k = 0; k < XK - 1; k++) A[b + k] = A[b + k + 1]; A[b + XK - 1] = -1; };
  // portes (cruïlles) del camí d'una tirada que s'està decidint
  const GT = new Int32Array(XK + 1), GDd = new Float64Array(XK + 1), GLn = new Int32Array(XK + 1);
  let stepN = 0, accum = 0, frac = 1;
  const H = XO.H ?? 0.05;
  const wf = new Int32Array(MAX).fill(-1), lead = new Int32Array(MAX).fill(-1); let wfv = -1; // (diagnosi: a qui espera i cotxe del davant)
  const advanceLimit = new Float32Array(MAX);
  const acc = new Float32Array(MAX), why = new Uint8Array(MAX), gone = new Uint8Array(MAX); // gone: per què s'esvaeix (diagnosi) // why: per què s'espera (diagnosi)
  let n = 0;
  // ordre per carril
  const order = new Int32Array(MAX);
  let slowN = null, laneFirst = null, laneLast = null, reserved = null, tailStamp = null, tailMin = null, stamp = 1;
  // reserves amb hora d'arribada: un connector reservat només bloqueja qui no tindria temps de passar abans que hi arribi
  let resETA = null, resStamp = null, resBy = null, tailBy = null;
  // torn: qui fa estona que espera a la línia reclama el seu connector; ningú nou no hi pot entrar en conflicte
  let claimBy = null, claimStamp = null;
  const lineWait = new Float32Array(MAX);
  // pas per desfer un bloqueig mutu (fins a aquesta hora): vegeu unlock()
  const pass = new Float64Array(MAX), hard = new Uint8Array(MAX), mark = new Uint8Array(MAX), qpos = new Int32Array(MAX), cyc = [];
  // en un bloqueig mutu (o a la cua d'un): fins a aquest pas. Només aquests s'esvaeixen aviat davant de qui mira
  const dlk = new Int32Array(MAX).fill(-1e9), inDL = new Uint8Array(MAX);
  const touched = [];
  // bombolla
  const region = [0, 0, 0, 0];
  let cand = null, candW = null, candTot = 0, target = 0, regionKey = '';
  let bcand = null, bcandW = null, bcandTot = 0, btarget = 0, nBike = 0;
  const vis = [0, 0, 0, 0], RK = new Int32Array(4);
  let filled = false;
  let time = 0;
  const sigOff = [];
  // graella espacial dels cotxes (8 m): fre d'emergència i lloc lliure per aparèixer
  const GH = 4096, gHead = new Int32Array(GH), gNext = new Int32Array(MAX);
  const gKey = (x, z) => (((Math.floor(x / 8) * 73856093) ^ (Math.floor(z / 8) * 19349663)) >>> 0) % GH;

  // ---------- render ----------
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aBody = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const aClip = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aClip2 = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', aPos); geo.setAttribute('iBody', aBody); geo.setAttribute('iCol', aCol); geo.setAttribute('iClip', aClip); geo.setAttribute('iClip2', aClip2);
  geo.instanceCount = 0;
  const ATTRS = [aPos, aBody, aCol, aClip, aClip2];
  // qui tapa cada vehicle (src/occlusion.js): K trams [a, b] i les seves mitges amplades, en un sol bloc per instància
  const occBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * OCC_STRIDE), OCC_STRIDE).setUsage(THREE.DynamicDrawUsage);
  for (let k = 0; k < OCC_K; k++) geo.setAttribute('iOc' + k, new THREE.InterleavedBufferAttribute(occBuf, 4, k * 4));
  geo.setAttribute('iOcW0', new THREE.InterleavedBufferAttribute(occBuf, 4, OCC_K * 4));
  geo.setAttribute('iOcW1', new THREE.InterleavedBufferAttribute(occBuf, 4, OCC_K * 4 + 4));
  const occ = createOcclusion();
  const uniforms = {
    tDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uShadowW: { value: new THREE.Vector2() }, uPx: { value: 1 },
    uNight: { value: 0 }, uDepthOn: { value: 0 }, uShade: { value: 1 }, uSat: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uAlpha: { value: 1 },
    uTreeH: { value: null }, uTHRect: { value: new THREE.Vector4() }, uTHUV: { value: new THREE.Vector2(1, 1) }, uTreeScale: { value: 1 },
    tMask: { value: null }, uSize: { value: 12000 }, uMaskOn: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const carScene = new THREE.Scene();
  carScene.add(mesh);

  // (al navegador, en un treballador: la lectura són ~70 ms de càlcul que, al fil principal, feien una batzegada)
  const parseOff = (buf) => {
    if (typeof Worker === 'undefined' || XO.noWorker) return parseLanes(buf);
    return new Promise((res, rej) => {
      const w = new Worker(new URL('./lanes-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => { w.terminate(); if (e.data.err) rej(new Error(e.data.err)); else res(e.data.D); };
      w.onerror = (e) => { w.terminate(); try { res(parseLanes(buf)); } catch (er) { rej(er); } void e; };
      w.postMessage(buf); // (còpia: si el treballador falla, encara es pot llegir aquí)
    }).catch(() => parseLanes(buf));
  };
  // ---------- ponts i passos elevats (ocultació de vehicles i trens que hi passen per sota) ----------
  // Cada tauler: { x0, z0, ux, uz, nx, nz, len, hw, layer, kind } (kind: 0 tren, 1 passera, 2 carretera)
  const OVG = 64;
  let ovGrid = null;
  function rebuildOverpasses() {
    const decks = [];
    const addDeck = (x0, z0, x1, z1, hw, layer, kind) => {
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 1) return;
      const ux = dx / len, uz = dz / len;
      decks.push({ x0, z0, ux, uz, nx: -uz, nz: ux, len, hw, layer, kind });
    };
    // 1) ponts del tren, passos inferiors sota via i passeres (rails.bin)
    if (trains.decks) {
      for (const [x0, z0, x1, z1, hw, layer, kind] of trains.decks) addDeck(x0, z0, x1, z1, hw, layer, kind);
    }
    // 2) ponts i viaductes de carretera (lanes.bin: carrils amb layer > 0 agrupats en cordes de ≥ 4 m per no perdre
    // cap pont corb mostrejat cada < 1 m, i fusionats costat a costat en un sol tauler)
    if (D) {
      const raw = [];
      for (let l = 0; l < D.N; l++) {
        const ly = D.layer[l];
        if (ly <= 0) continue;
        const a = D.ptStart[l], m = D.ptCount[l];
        const hw = (D.flags[l] & 128) ? 1.8 : 2.6;
        let k0 = 0;
        for (let k = 1; k < m; k++) {
          const ax = D.px[a + k0], az = D.pz[a + k0], bx = D.px[a + k], bz = D.pz[a + k];
          const d = Math.hypot(bx - ax, bz - az);
          if (d >= 4 || k === m - 1) {
            if (d >= 0.5) raw.push({ ax, az, bx, bz, hw, layer: ly });
            k0 = k;
          }
        }
      }
      // ordenem de més llarg a més curt perquè un tram curt no es mengi un pont llarg paral·lel
      raw.sort((a, b) => Math.hypot(b.bx - b.ax, b.bz - b.az) - Math.hypot(a.bx - a.ax, a.bz - a.az));
      const used = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        if (used[i]) continue;
        used[i] = 1;
        const s0 = raw[i], dx = s0.bx - s0.ax, dz = s0.bz - s0.az, L = Math.hypot(dx, dz);
        const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
        let uMin = 0, uMax = L, vMin = -s0.hw, vMax = s0.hw;
        // fusiona només carrils paral·lels costat a costat sobre el tram original [0, L] (mai en corba ni rampes separades)
        for (let j = i + 1; j < raw.length; j++) {
          if (used[j] || raw[j].layer !== s0.layer) continue;
          const s1 = raw[j], dx1 = s1.bx - s1.ax, dz1 = s1.bz - s1.az, L1 = Math.hypot(dx1, dz1);
          if (Math.abs((dx1 * ux + dz1 * uz) / L1) < 0.94) continue;
          const ua = (s1.ax - s0.ax) * ux + (s1.az - s0.az) * uz;
          const ub = (s1.bx - s0.ax) * ux + (s1.bz - s0.az) * uz;
          const va = (s1.ax - s0.ax) * nx + (s1.az - s0.az) * nz;
          const vb = (s1.bx - s0.ax) * nx + (s1.bz - s0.az) * nz;
          const loU = Math.min(ua, ub), hiU = Math.max(ua, ub);
          const ov = Math.min(hiU, L) - Math.max(loU, 0);
          if (ov < Math.min(L, L1) * 0.35) continue;
          const midV = (va + vb) / 2;
          if (Math.abs(midV - (vMin + vMax) / 2) > 9.5 || Math.abs(va - vb) > 2.2) continue;
          if (ov >= L1 * 0.85) used[j] = 1; // mai no descartis un tram paral·lel que sobresurt més enllà de s0
          uMin = Math.min(uMin, Math.max(-2, loU)); uMax = Math.max(uMax, Math.min(L + 2, hiU));
          vMin = Math.min(vMin, Math.min(va, vb) - s1.hw);
          vMax = Math.max(vMax, Math.max(va, vb) + s1.hw);
        }
        const vMid = (vMin + vMax) / 2, hw = Math.min(16, (vMax - vMin) / 2);
        addDeck(s0.ax + ux * uMin + nx * vMid, s0.az + uz * uMin + nz * vMid, s0.ax + ux * uMax + nx * vMid, s0.az + uz * uMax + nz * vMid, hw, s0.layer, 2);
      }
    }
    const grid = new Map();
    for (const d of decks) {
      const x1 = d.x0 + d.ux * d.len, z1 = d.z0 + d.uz * d.len, pad = d.hw + 14;
      const i0 = Math.floor((Math.min(d.x0, x1) - pad) / OVG), i1 = Math.floor((Math.max(d.x0, x1) + pad) / OVG);
      const j0 = Math.floor((Math.min(d.z0, z1) - pad) / OVG), j1 = Math.floor((Math.max(d.z0, z1) + pad) / OVG);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * 4096 + i;
        let a = grid.get(k); if (!a) grid.set(k, (a = []));
        a.push(d);
      }
    }
    ovGrid = grid;
  }
  const onRailBridge = (wx, wz) => {
    if (!ovGrid) return 0;
    const list = ovGrid.get(Math.floor(wz / OVG) * 4096 + Math.floor(wx / OVG));
    if (!list) return 0;
    let best = 0;
    for (const d of list) {
      if (d.kind !== 0 || d.layer <= 0) continue;
      const rx = wx - d.x0, rz = wz - d.z0, u = rx * d.ux + rz * d.uz;
      if (u < -2 || u > d.len + 2) continue;
      if (Math.abs(rx * d.nx + rz * d.nz) <= d.hw + 1.5 && d.layer > best) best = d.layer;
    }
    return best;
  };
  const clipUnderBridge = (wx, wz, ex, ez, vehLen, vehLayer, Cl, Cl2, off, nearBridgeEnd, slot1Used, isTrain = false) => {
    if (!ovGrid) return;
    const list = ovGrid.get(Math.floor(wz / OVG) * 4096 + Math.floor(wx / OVG));
    if (!list) return;
    let b1 = null, p1 = 1e9, b2 = null, p2 = 1e9;
    const reach = vehLen * 0.55 + 6.0;
    for (const d of list) {
      if (d.layer <= vehLayer) continue;
      // a l'estrep d'un pont de carretera (a < 10 m de pujar-hi/baixar-ne), no retallis el carril d'accés
      if (nearBridgeEnd && d.kind === 2 && Math.abs(ex * d.ux + ez * d.uz) > 0.75) continue;
      const rx = wx - d.x0, rz = wz - d.z0;
      const u = rx * d.ux + rz * d.uz;
      const padU = d.kind === 2 ? 0.6 : 1.0;
      if (u < -padU || u > d.len + padU) continue;
      const av = Math.abs(rx * d.nx + rz * d.nz);
      const pen = av - d.hw;
      if (pen >= reach) continue;
      // per a cotxes sota ponts de carretera (kind === 2), un vehicle a nivell de terra que circula paral·lel (carrer
      // lateral o accés a l'estrep) no hi passa per sota; als ponts ferroviaris (kind === 0), passeres (kind === 1) i
      // trens sota ponts de carretera (isTrain) no hi ha mai accessos compartits, així que es retalla a qualsevol angle
      if (!isTrain && d.kind === 2 && vehLayer >= 0) {
        const par = Math.abs(ex * d.ux + ez * d.uz);
        if (par > 0.93) continue;
        if (par > 0.85 && (u < 5 || u > d.len - 5 || av > d.hw - 1.5)) continue;
      }
      if (pen < p1) {
        if (b1 && (b1.kind !== d.kind || Math.hypot(b1.x0 - d.x0, b1.z0 - d.z0) > 4)) { b2 = b1; p2 = p1; }
        b1 = d; p1 = pen;
      } else if (pen < p2 && b1 && (b1.kind !== d.kind || Math.hypot(b1.x0 - d.x0, b1.z0 - d.z0) > 4)) {
        b2 = d; p2 = pen;
      }
    }
    if (b1) {
      const dst = slot1Used ? Cl2 : Cl;
      const sc = b1.hw + 10;
      dst[off] = b1.x0; dst[off + 1] = b1.z0; dst[off + 2] = b1.nx * sc; dst[off + 3] = b1.nz * sc;
      if (!slot1Used && b2) {
        const sc2 = b2.hw + 10;
        Cl2[off] = b2.x0; Cl2[off + 1] = b2.z0; Cl2[off + 2] = b2.nx * sc2; Cl2[off + 3] = b2.nz * sc2;
      }
    }
  };

  const trains = createTrains();
  let tLoading = false, retryRailsAt = 0;
  const retryDelay = 5000;
  const ensure = () => {
    if (!trains.ready && !tLoading && !XO.noTrains && performance.now() >= retryRailsAt) {
      tLoading = true;
      fetchBin('rails.bin')
        .then((b) => { trains.load(b); occ.load(trains.occ); rebuildOverpasses(); })
        .catch((e) => { retryRailsAt = performance.now() + retryDelay; console.warn('trens:', e); })
        .finally(() => { tLoading = false; });
    }
    if (D || loading || performance.now() < retryLanesAt) return;
    loading = true;
    fetchBin('lanes.bin')
      .then((buf) => parseOff(buf))
      .then((d) => {
        D = d;
        rebuildOverpasses();
        laneFirst = new Int32Array(D.N).fill(-1); slowN = new Uint16Array(D.N); laneLast = new Int32Array(D.N).fill(-1); reserved = new Uint8Array(D.N); tailStamp = new Uint32Array(D.N); tailMin = new Float32Array(D.N);
        resETA = new Float64Array(D.N); resStamp = new Uint32Array(D.N); resBy = new Int32Array(D.N); tailBy = new Int32Array(D.N);
        confAt = new Float32Array(D.conf.length).fill(NaN);
        claimBy = new Int32Array(D.N).fill(-1); claimStamp = new Uint32Array(D.N);
        trap = trapLanes(D);
        for (let i = 0; i < D.nSig; i++) sigOff.push(Math.random() * 50);
        sigPh = new Uint8Array(D.nSig); sigMd = new Uint8Array(D.nSig); sigT = new Float32Array(D.nSig); sigDem = new Uint16Array(D.nSig * 2);
        for (let i = 0; i < D.nSig; i++) { sigPh[i] = Math.random() < 0.5 ? 1 : 0; sigT[i] = Math.random() * 20; }
      })
      .catch((e) => { D = null; retryLanesAt = performance.now() + retryDelay; console.warn('trànsit:', e); })
      .finally(() => { loading = false; });
  };

  // carrils sense sortida per a un cotxe: tots els camins que en surten acaben en un carrer sense sortida (o al límit del
  // mapa). Hi va qui hi viu, no el trànsit de pas: chooseNext els evita i s'hi apareix poc (abans, a cada cruïlla s'hi
  // ficava un cotxe de cada tants, que arribava al final del carrer i s'esvaïa davant de tothom).
  let trap = null;
  function trapLanes(D) {
    const T = new Uint8Array(D.N), left = new Uint16Array(D.N), preds = new Array(D.N);
    const q = [];
    for (let l = 0; l < D.N; l++) {
      let c = 0;
      for (let k = 0; k < D.sCount[l]; k++) {
        const t = D.succ[D.sStart[l] + k];
        if (D.flags[t] & 128 && !(D.flags[l] & 128)) continue; // (un carril bici no és sortida per a un cotxe)
        c++;
        (preds[t] || (preds[t] = [])).push(l);
      }
      left[l] = c;
      if (!c) { T[l] = 1; q.push(l); }
    }
    while (q.length) {
      const l = q.pop();
      for (const p of preds[l] || []) if (!T[p] && --left[p] === 0) { T[p] = 1; q.push(p); }
    }
    return T;
  }
  const hidden = (l) => D.layer[l] <= -10; // tram de túnel (no es dibuixa)

  // ---------- utilitats ----------
  const PT = new Float64Array(5);
  const ptAt = (l, sv, k0) => {
    // punt i direcció a la distància sv del carril l, a partir del tram k0 (cursor); sense memòria nova
    const a = D.ptStart[l], m = D.ptCount[l];
    let k = Math.min(Math.max(k0, 0), m - 2);
    while (k < m - 2 && D.cum[a + k + 1] < sv) k++;
    while (k > 0 && D.cum[a + k] > sv) k--;
    const i = a + k, l0 = D.cum[i + 1] - D.cum[i] || 1e-6;
    const dx = (D.px[i + 1] - D.px[i]) / l0, dz = (D.pz[i + 1] - D.pz[i]) / l0;
    const f = sv - D.cum[i]; // (fora del carril s'allarga en línia recta)
    PT[0] = D.px[i] + dx * f; PT[1] = D.pz[i] + dz * f; PT[2] = dx; PT[3] = dz; PT[4] = k;
    return PT;
  };
  // punt a sr metres del començament del carril actual (negatiu: enrere, pel carril d'on ve)
  const backAt = (i, sr) => {
    let l = lane[i];
    const path = trail[i];
    for (let k = path.length - 1; sr < 0 && k >= 0; k--) {
      l = path[k];
      sr += D.len[l];
    }
    return ptAt(l, sr, l === lane[i] ? seg[i] : D.ptCount[l] - 2);
  };
  // Semàfors de dues fases accionats pel trànsit (com els de les cruïlles de veritat amb espires): el verd és per a la
  // fase que té cotxes esperant, s'allarga mentre la cua passa (fins a un màxim si l'altra espera) i, si ningú no
  // espera a l'altra fase, no canvia. Abans era un cicle fix de 20 s per fase: verd per a un carrer buit mentre a l'altre
  // la cua creixia centenars de metres. Groc 3 s i tot vermell 2 s, com abans.
  let sigPh = null, sigMd = null, sigT = null, sigDem = null;
  function signals(dt) {
    sigDem.fill(0);
    for (let i = 0; i < n; i++) {
      const l = lane[i];
      if (((D.flags[l] >> 2) & 3) !== 3 || D.flags[l] & 1) continue;
      const id = D.sig[l];
      if (id < 0 || D.len[l] - frontB(i) > 45) continue;
      sigDem[id * 2 + D.grp[l]]++;
    }
    const minG = XO.minGreen ?? 7, maxG = XO.maxGreen ?? 35;
    for (let id = 0; id < D.nSig; id++) {
      if (!D.sigTwo[id]) continue;
      sigT[id] += dt;
      const ph = sigPh[id], oth = 1 - ph, md = sigMd[id], t = sigT[id];
      if (md === 0) { if (t >= minG && sigDem[id * 2 + oth] > 0 && (sigDem[id * 2 + ph] === 0 || t >= maxG)) { sigMd[id] = 1; sigT[id] = 0; } }
      else if (md === 1) { if (t >= 3) { sigMd[id] = 2; sigT[id] = 0; } }
      else if (t >= 2) { sigPh[id] = oth; sigMd[id] = 0; sigT[id] = 0; }
    }
  }
  const sigState = (id, grp) => {
    // 0 verd, 1 groc, 2 vermell
    if (id < 0) return 0;
    if (D.sigTwo[id] && !XO.fixedSig) return grp === sigPh[id] ? sigMd[id] : 2;
    if (D.sigTwo[id]) {
      // cicle de dues fases: verd G, groc 3 s, tot vermell 2 s, i el mateix per a l'altra fase
      const G = XO.green ?? 20, C = 2 * (G + 5);
      const t = (time + sigOff[id]) % C, u = grp ? (t + C / 2) % C : t;
      return u < G ? 0 : u < G + 3 ? 1 : 2;
    }
    const t = (time + sigOff[id]) % 45;
    return t < 30 ? 0 : t < 33 ? 1 : 2;
  };
  // ocupat per a qui hauria acabat de passar a l'hora «until»: hi ha algú dins (o la cua d'algú), o algú que l'ha
  // reservat hi arribarà abans
  const occupied = (c, until) => laneFirst[c] >= 0 || tailStamp[c] === stamp || (resStamp[c] === stamp && resETA[c] < until);
  // On es creuen dos connectors en conflicte: la distància, al llarg de cc, del punt més proper a c (es calcula el primer
  // cop que cal i es desa). Un cotxe que ja ha deixat enrere aquest punt (amb tot el cos i 2 m més) ja no molesta.
  let confAt = null, mIn = 0, mOut = 0;
  const crossAt = (c, idx) => {
    let v0 = confAt[idx];
    if (v0 === v0) return v0; // (no és NaN: ja calculat)
    const cc = D.conf[idx], a = D.ptStart[c], m = D.ptCount[c], b = D.ptStart[cc], mm = D.ptCount[cc];
    // (el darrer punt de cc que passa a menys de 3 m de c, no pas només el més proper: dos girs gairebé paral·lels
    // van junts un bon tros, i el segon entrava quan el primer havia passat el punt més proper però encara el tocava)
    let best = Infinity, at = D.len[cc], last = -1;
    for (let k = 0; k < mm; k++) for (let j = 0; j < m; j++) {
      const d = (D.px[b + k] - D.px[a + j]) ** 2 + (D.pz[b + k] - D.pz[a + j]) ** 2;
      if (d < best) { best = d; at = D.cum[b + k]; }
      if (d < 9 && D.cum[b + k] > last) last = D.cum[b + k];
    }
    if (last > at) at = last;
    confAt[idx] = at;
    return at;
  };
  // el connector cc (conflicte número idx del meu) bloqueja encara el pas?
  // el cotxe j ve darrere meu pel mateix camí (ha de passar per on sóc jo): no pot arribar abans que jo
  const behind = (j, i) => {
    const li = lane[i], lj = lane[j];
    if (lj === li) return s[j] < s[i];
    if (nxt[j] === li) return true;
    if (D.flags[lj] & 1 && D.succ[D.sStart[lj]] === li) return true;
    const c = commit[j];
    return c >= 0 && (c === li || D.succ[D.sStart[c]] === li);
  };
  const blocking = (c, idx, until, i) => {
    const cc = D.conf[idx];
    // (una reserva de qui ve darrere meu no em bloqueja: abans, a les rotondes de trams de 2 m, el de la línia reservava
    // l'entrada, el de davant esperava aquella reserva per sortir i cap dels dos no es movia mai més)
    // incorporació: els dos moviments acaben al mateix carril (no es creuen: un va darrere l'altre)
    const longMerge = D.succ[D.sStart[cc]] === D.succ[D.sStart[c]];
    const forced = pass[i] > time; // (desfent un bloqueig mutu: només compta qui hi és de debò)
    hard[i] = 0;
    if (!forced && !longMerge && resStamp[cc] === stamp && resETA[cc] < until && !behind(resBy[cc], i)) { wfv = resBy[cc]; return true; }
    hard[i] = 1;
    if (D.succ[D.sStart[cc]] === lane[i]) return false; // (porta al carril on sóc: qui hi és ve darrere meu)
    const f = laneFirst[cc];
    // Incorporació (entrada a una rotonda, rampa d'autopista, dos carrils que en fan un): els dos connectors només es
    // toquen al final. N'hi ha prou que al punt d'incorporació no hi coincideixin: posar-se darrere d'un altre és
    // seguir-lo, no pas xocar-hi. Abans tot el connector era exclusiu, i a les rotondes amb trànsit qui volia entrar
    // esperava que no hi hagués ningú a l'anell; la cua arribava a 150 m enrere i tapava els passos de bicis.
    if (longMerge) {
      if (f >= 0) for (let q = f; q <= laneLast[cc]; q++) {
        const j = order[q], vj = Math.max(v[j], 0.5);
        const tArr = time + Math.max(0, D.len[cc] - frontB(j)) / vj, tClr = time + Math.max(0, D.len[cc] + 2 - rearB(j)) / vj;
        if (tArr < mOut + 0.8 && tClr > mIn - 0.8) { wfv = j; return true; }
      }
      if (resStamp[cc] === stamp && !forced) {
        const j = resBy[cc], vj = Math.max(v[j], 3);
        const tArr = resETA[cc] + D.len[cc] / vj;
        if (!behind(j, i) && tArr < mOut + 0.8 && tArr + (clen[j] + 2) / vj > mIn - 0.8) { wfv = j; hard[i] = 0; return true; }
      }
      if (tailStamp[cc] === stamp && D.len[cc] + tailMin[cc] < 2 && mIn - time < 1.5) { wfv = tailBy[cc]; return true; }
      return false;
    }
    if (f < 0 && tailStamp[cc] !== stamp) return false;
    const lim = crossAt(c, idx) + 2;
    if (f >= 0) for (let q = f; q <= laneLast[cc]; q++) if (rearB(order[q]) < lim) { wfv = order[q]; return true; }
    // la cua d'un que ja n'ha sortit: si encara hi és, el punt de creuament ha de quedar enrere (la cua més endarrerida
    // es desa en ordenar; abans es recorrien tots els vehicles per cada conflicte: O(n²) a cada pas)
    if (tailStamp[cc] === stamp && D.len[cc] + tailMin[cc] < lim) { wfv = tailBy ? tailBy[cc] : -1; return true; }
    return false;
  };
  // dos carrils que arriben a la cruïlla de cara (sentits contraris)
  const opposite = (a, b) => {
    const ia = D.ptStart[a] + D.ptCount[a] - 1, ib = D.ptStart[b] + D.ptCount[b] - 1;
    const ax = D.px[ia] - D.px[ia - 1], az = D.pz[ia] - D.pz[ia - 1], bx = D.px[ib] - D.px[ib - 1], bz = D.pz[ib] - D.pz[ib - 1];
    return ax * bx + az * bz < -0.6 * Math.hypot(ax, az) * Math.hypot(bx, bz);
  };
  const priorityLane = (p) => {
    const ctl = (D.flags[p] >> 2) & 3;
    return ctl === 0 || (ctl === 3 && sigState(D.sig[p], D.grp[p]) === 0);
  };
  const chW = new Float32Array(256);
  // següent carril: els cotxes i les motos mai no entren a un carril bici; les bicicletes s'hi queden tant com poden
  const chooseNext = (l, bike, bus = false) => {
    const c = D.sCount[l];
    if (!c) return -1;
    let tot = 0;
    for (let k = 0; k < c; k++) {
      const t = D.succ[D.sStart[l] + k];
      // el pes de la via on porta (a través del connector) i preferència per seguir recte
      const to = D.flags[t] & 1 ? D.succ[D.sStart[t]] : t;
      if (!bike && D.flags[t] & 128) { chW[k] = 0; continue; }
      let q = D.wt[to] / 20 + 0.05;
      if (bike) q = D.flags[to] & 128 ? 8 : D.cls[to] >= 5 && D.cls[to] <= 8 ? 0.3 : 0.02;
      if (D.flags[t] & 64) q *= 0.6;
      if (D.flags[to] & 32) q *= 0.3;
      if (trap[t]) q *= 0.03;
      if (D.cls[to] === D.cls[l]) q *= 1.6;
      // (com qualsevol conductor, evita el carrer on veu la cua aturada: si no, tothom s'hi ficava igualment i la cua
      // creixia sense parar)
      if (!XO.noAvoid && laneFirst[to] >= 0) q /= 1 + (XO.avoid ?? 0.8) * slowN[to];
      // (un autobús no es fica pels carrers residencials, de serveis o de zona 20: no hi cap)
      if (bus && D.cls[to] >= 5 && D.cls[to] <= 8) q *= 0.01;
      chW[k] = q; tot += q;
    }
    if (tot <= 0) return -1;
    let r = Math.random() * tot;
    for (let k = 0; k < c; k++) { if (!chW[k]) continue; r -= chW[k]; if (r <= 0) return D.succ[D.sStart[l] + k]; }
    for (let k = c - 1; k >= 0; k--) if (chW[k]) return D.succ[D.sStart[l] + k];
    return -1;
  };
  const isBike = (i) => ctype[i] === 4;
  const kmh = (l) => D.spd[l] / 3.6;
  const idm = (vi, v0, gap, dv, am = A_MAX) => {
    const ss = S0 + Math.max(0, vi * T_HW + (vi * dv) / (2 * Math.sqrt(am * B_COMF)));
    return am * (1 - Math.pow(vi / Math.max(v0, 0.1), 4) - (ss / Math.max(gap, 0.1)) ** 2);
  };
  const frontB = (i) => s[i] + cfo[i]; // para-xocs del davant
  const rearB = (i) => s[i] - cwb[i] - cfo[i]; // para-xocs del darrere

  // velocitat a què ha d'anar ara per poder fer les corbes i els canvis de límit que té al davant
  function aheadLimit(i) {
    const vi = v[i], H = (vi * vi) / (2 * B_COMF) + 10;
    let best = 99, l = lane[i], k = seg[i], base = -s[i], hop = 0;
    for (;;) {
      const a = D.ptStart[l], m = D.ptCount[l];
      for (let q = k; q < m; q++) {
        const d = base + D.cum[a + q];
        if (d > H) return best;
        // (les dues rodes inclinen: tolera més velocitat de corba)
        const lim = Math.min(D.vpt[a + q] * (ctype[i] >= 3 ? 1.25 : 1), kmh(l) * vmul[i], vcap[i]);
        const vv = Math.sqrt(lim * lim + 2 * B_COMF * Math.max(0, d));
        if (vv < best) best = vv;
      }
      base += D.len[l];
      l = hop === 0 ? nxt[i] : D.sCount[l] ? D.succ[D.sStart[l]] : -1;
      if (l < 0 || ++hop > 3) return best;
      k = 0;
    }
  }

  // ---------- bombolla ----------
  function setRegion(view, halfW, halfH) {
    const m = Math.max(120, Math.max(halfW, halfH) * 0.25);
    region[0] = view.x - halfW - m; region[1] = view.z - halfH - m; region[2] = view.x + halfW + m; region[3] = view.z + halfH + m;
    const G = D.G, k0 = Math.floor(region[0] / G), k1 = Math.floor(region[1] / G), k2 = Math.floor(region[2] / G), k3 = Math.floor(region[3] / G);
    if (regionKey && k0 === RK[0] && k1 === RK[1] && k2 === RK[2] && k3 === RK[3]) return; // (sense cadenes noves a cada fotograma)
    RK[0] = k0; RK[1] = k1; RK[2] = k2; RK[3] = k3; regionKey = 'ok';
    const seen = new Set(), ls = [];
    for (let z = Math.max(0, Math.floor(region[1] / G)); z <= Math.min(D.gn - 1, Math.floor(region[3] / G)); z++)
      for (let x = Math.max(0, Math.floor(region[0] / G)); x <= Math.min(D.gn - 1, Math.floor(region[2] / G)); x++)
        for (const l of D.cells.get(z * D.gn + x) || []) if (!seen.has(l)) { seen.add(l); ls.push(l); }
    const cl = ls.filter((l) => !(D.flags[l] & 128) && !hidden(l)), bl = ls.filter((l) => D.flags[l] & 128 && !hidden(l));
    cand = Int32Array.from(cl); candW = new Float32Array(cl.length);
    let tot = 0;
    for (let k = 0; k < cl.length; k++) { tot += D.len[cl[k]] * (D.wt[cl[k]] / 20) * (trap[cl[k]] ? 0.25 : 1); candW[k] = tot; }
    candTot = tot;
    bcand = Int32Array.from(bl); bcandW = new Float32Array(bl.length);
    let bt = 0;
    for (let k = 0; k < bl.length; k++) { bt += D.len[bl[k]]; bcandW[k] = bt; }
    bcandTot = bt;
    target = Math.min(MAX, Math.round(tot * DENSITY));
    btarget = Math.min(MAX >> 3, Math.round(bt / 140)); // una bicicleta cada ~140 m de carril bici
  }
  const inRegion = (x, z, pad = 0) => x > region[0] - pad && x < region[2] + pad && z > region[1] - pad && z < region[3] + pad;

  function buildGrid() {
    gHead.fill(-1);
    for (let i = 0; i < n; i++) { const k = gKey(cx[i], cz[i]); gNext[i] = gHead[k]; gHead[k] = i; }
  }
  // algun cotxe a menys de r metres (centres) de (x, z)?
  // (totes les cel·les del radi: abans només les 3 × 3 veïnes, uns 8 m, encara que es demanessin 50: a les vies ràpides
  // apareixien cotxes just davant d'un altre que hi arribava a 100 km/h)
  function anyNear(x, z, r) {
    const R = Math.ceil(r / 8), r2 = r * r;
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      for (let j = gHead[gKey(x + a * 8, z + b * 8)]; j >= 0; j = gNext[j]) { if (j >= n) continue; const ex = cx[j] - x, ez = cz[j] - z; if (ex * ex + ez * ez < r2) return true; }
    }
    return false;
  }

  function spawn(fill, bike) {
    const C = bike ? bcand : cand, W = bike ? bcandW : candW, tot = bike ? bcandTot : candTot;
    if (!tot || n >= MAX || (bike && XO.noBikes)) return false;
    const r = Math.random() * tot;
    let lo = 0, hi = C.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (W[mid] < r) lo = mid + 1; else hi = mid; }
    const l = C[lo];
    const L = D.len[l];
    if (L < (bike ? 14 : 16)) return false; // (mai sobre el tram curt d'un pas que creua el carrer)
    const sv = (bike ? 3 : 8) + Math.random() * (L - (bike ? 6 : 14));
    ptAt(l, sv, 0);
    const x = PT[0], z = PT[1], dx = PT[2], dz = PT[3], k = PT[4];
    if (!inRegion(x, z)) return false;
    const inView = x > vis[0] && x < vis[2] && z > vis[1] && z < vis[3];
    if (!fill && inView && Math.random() < 0.85) return false; // un cop ple, millor que apareguin fora de la vista
    // lloc lliure de veritat (qualsevol carril, connectors inclosos): prou perquè el de darrere pugui frenar
    if (anyNear(x, z, bike ? 8 : Math.min(40, Math.max(18, kmh(l) * 1.8)))) return false;
    const i = n++;
    // tipus: 0 cotxe, 1 furgoneta, 2 autobús (vies principals), 3 moto, 4 bicicleta
    const c = D.cls[l], main = c <= 3 || (c >= 9 && c <= 12);
    const rr = Math.random();
    ctype[i] = bike ? 4 : main && rr < 0.035 ? 2 : rr < 0.1 ? 3 : rr < 0.18 ? 1 : 0;
    // de tant en tant, una bicicleta pel carrer (zones residencials)
    if (!bike && !XO.noBikes && (c === 6 || c === 7) && Math.random() < 0.03) ctype[i] = 4;
    amax[i] = A_MAX; vcap[i] = 99;
    if (ctype[i] === 2) { clen[i] = c <= 1 && Math.random() < 0.5 ? 13.5 : 12; cwid[i] = 2.5; cwb[i] = clen[i] * 0.55; amax[i] = 1.0; if (Math.random() < 0.6) { paint[i * 3] = 0.85; paint[i * 3 + 1] = 0.18; paint[i * 3 + 2] = 0.16; } else pickPaint(paint, i * 3); }
    else if (ctype[i] === 1) { clen[i] = 5 + Math.random() * 1.2; cwid[i] = 2; cwb[i] = clen[i] * 0.62; amax[i] = 1.3; if (Math.random() < 0.65) { paint[i * 3] = paint[i * 3 + 1] = paint[i * 3 + 2] = 0.92; } else pickPaint(paint, i * 3); }
    else if (ctype[i] === 3) { clen[i] = 2.1; cwid[i] = 0.8; cwb[i] = 1.42; amax[i] = 2.6; pickMoto(paint, i * 3); }
    else if (ctype[i] === 4) { clen[i] = 1.75; cwid[i] = 0.62; cwb[i] = 1.08; amax[i] = 0.9; vcap[i] = 4.2 + Math.random() * 2; pickShirt(paint, i * 3); }
    else { clen[i] = 3.9 + Math.random() * 0.9; cwid[i] = 1.75 + Math.random() * 0.12; cwb[i] = clen[i] * 0.6; pickPaint(paint, i * 3); }
    cfo[i] = (clen[i] - cwb[i]) / 2;
    trail[i].length = 0;
    lane[i] = l; prv[i] = -1; s[i] = Math.max(sv, cwb[i] + cfo[i] + 0.5); seg[i] = k; vmul[i] = (ctype[i] === 3 ? 1.02 : 0.9) + Math.random() * 0.18;
    v[i] = Math.min(kmh(l) * vmul[i], vcap[i]) * (0.4 + Math.random() * 0.3);
    wait[i] = 0; stuck[i] = 0; commit[i] = -1; atRed[i] = 0;
    alpha[i] = fill && !filled ? 1 : 0; fade[i] = 1; gone[i] = 0;
    nxt[i] = chooseNext(l, ctype[i] === 4, ctype[i] === 2);
    lat[i] = 0; slow[i] = 0;
    // (abans la postura era la de l'eix del davant i al pas següent saltava mitja batalla enrere)
    poseOne(i); pcx[i] = cx[i]; pcz[i] = cz[i]; phx[i] = hx[i]; phz[i] = hz[i];
    void dx; void dz;
    vlim[i] = 0.1; blk[i] = 0; lineWait[i] = 0; xn.fill(-1, i * XK, i * XK + XK); xc.fill(-1, i * XK, i * XK + XK); pass[i] = 0; dlk[i] = -1e9; wf[i] = -1; lead[i] = -1; hard[i] = 0; why[i] = 0; // (es calculen al primer pas)
    if (bodyBlocker(i, D.layer[l]) >= 0) { n--; return false; }
    if (ctype[i] === 4) nBike++;
    // el registre a la graella perquè el pròxim no aparegui a sobre
    const kg = gKey(cx[i], cz[i]); gNext[i] = gHead[kg]; gHead[kg] = i;
    return true;
  }
  function releaseReservations(i) {
    if (commit[i] >= 0 && reserved[commit[i]] > 0) reserved[commit[i]]--;
    for (let k = 0; k < XK; k++) { const x = xc[i * XK + k]; if (x >= 0 && reserved[x] > 0) reserved[x]--; }
    commit[i] = -1;
    xc.fill(-1, i * XK, (i + 1) * XK);
  }
  function kill(i) {
    releaseReservations(i);
    if (ctype[i] === 4) nBike--;
    const j = --n;
    if (i === j) return;
    const path = trail[i]; trail[i] = trail[j]; trail[j] = path;
    lane[i] = lane[j]; prv[i] = prv[j]; nxt[i] = nxt[j]; seg[i] = seg[j]; s[i] = s[j]; v[i] = v[j]; vmul[i] = vmul[j]; wait[i] = wait[j]; stuck[i] = stuck[j];
    alpha[i] = alpha[j]; fade[i] = fade[j]; commit[i] = commit[j]; clen[i] = clen[j]; cwid[i] = cwid[j]; cwb[i] = cwb[j]; cfo[i] = cfo[j]; ctype[i] = ctype[j]; amax[i] = amax[j]; vcap[i] = vcap[j]; vlim[i] = vlim[j]; blk[i] = blk[j]; lineWait[i] = lineWait[j]; xn.copyWithin(i * XK, j * XK, j * XK + XK); xc.copyWithin(i * XK, j * XK, j * XK + XK); pass[i] = pass[j]; dlk[i] = dlk[j]; gone[i] = gone[j]; why[i] = why[j]; wf[i] = wf[j]; lead[i] = lead[j]; hard[i] = hard[j];
    hx[i] = hx[j]; hz[i] = hz[j]; cx[i] = cx[j]; cz[i] = cz[j];
    pcx[i] = pcx[j]; pcz[i] = pcz[j]; phx[i] = phx[j]; phz[i] = phz[j]; lat[i] = lat[j]; slow[i] = slow[j]; atRed[i] = atRed[j];
    paint[i * 3] = paint[j * 3]; paint[i * 3 + 1] = paint[j * 3 + 1]; paint[i * 3 + 2] = paint[j * 3 + 2];
  }

  // ---------- simulació ----------
  // ordre per (carril, posició): clau numèrica única (carril · 2²⁰ + s en cm) · 4096 + índex, ordenada amb l'ordenació
  // numèrica nativa (sense funció de comparació ni memòria nova a cada pas)
  const sortKey = new Float64Array(MAX);
  function sortLanes() {
    for (let k = 0; k < touched.length; k++) { const l = touched[k]; laneFirst[l] = -1; laneLast[l] = -1; }
    touched.length = 0;
    for (let i = 0; i < n; i++) sortKey[i] = (lane[i] * 1048576 + Math.min(1048575, Math.max(0, Math.floor(s[i] * 100)))) * 4096 + i;
    const ks = sortKey.subarray(0, n);
    ks.sort();
    for (let q = 0; q < n; q++) { order[q] = ks[q] % 4096; qpos[order[q]] = q; }
    for (let q = 0; q < n; q++) {
      const l = lane[order[q]];
      if (laneFirst[l] < 0) { laneFirst[l] = q; touched.push(l); slowN[l] = 0; }
      laneLast[l] = q;
      if (v[order[q]] < 2) slowN[l]++;
    }
    // la cua d'un cotxe que acaba de sortir d'un connector encara l'ocupa
    stamp++;
    for (let i = 0; i < n; i++) {
      let rear = rearB(i);
      const path = trail[i];
      for (let k = path.length - 1; k >= 0 && rear < 0; k--) {
        const p = path[k];
        if (tailStamp[p] !== stamp || rear < tailMin[p]) { tailMin[p] = rear; tailBy[p] = i; }
        tailStamp[p] = stamp;
        rear += D.len[p];
      }
    }
  }
  // distància lliure fins al cotxe de davant (para-xocs a para-xocs) i la seva velocitat
  const LD = new Float64Array(2);
  let leadJ = -1;
  function leader(i, q) {
    const l = lane[i];
    if (q + 1 < n && lane[order[q + 1]] === l) { const j = order[q + 1]; LD[0] = rearB(j) - frontB(i); LD[1] = v[j]; leadJ = j; return; }
    // endavant pel camí: el primer cotxe del carril següent i també els que acaben d'entrar a qualsevol de les sortides
    // d'un carril del camí (encara que girin cap a un altre costat, la seva cua és davant meu; a les rotondes, amb
    // trams d'anell de pocs metres, és el cas normal)
    let ln = l, dist = D.len[l] - frontB(i), planned = 0;
    LD[0] = 1e4; LD[1] = 0; leadJ = -1;
    const far = Math.max(90, (v[i] * v[i]) / (2 * B_COMF) + 30);
    for (let hop = 0; hop < 6 && dist < far; hop++) {
      // Una altra sortida només ens afecta mentre la cua encara envaeix el carril comú.
      if (tailStamp[ln] === stamp && tailBy[ln] !== i) {
        const j = tailBy[ln], gap = dist + tailMin[ln];
        if (gap < LD[0]) { LD[0] = gap; LD[1] = v[j]; leadJ = j; }
      }
      if (!hop) ln = nxt[i];
      else if (!(D.flags[ln] & 1) && planned < XK && xn[i * XK + planned] >= 0) ln = xn[i * XK + planned++];
      else ln = D.sCount[ln] === 1 ? D.succ[D.sStart[ln]] : -1;
      if (ln < 0 || ln === l) break;
      const f = laneFirst[ln];
      if (f >= 0) {
        const j = order[f], gap = dist + rearB(j);
        if (gap < LD[0]) { LD[0] = gap; LD[1] = v[j]; leadJ = j; }
        break;
      }
      dist += D.len[ln];
    }
  }
  // Incorporació (cremallera): dos connectors que acaben al mateix carril. El que va per l'altre connector i és més a
  // prop del punt d'incorporació és, de fet, el cotxe del davant: el segueixo com a qualsevol altre. Abans no es veien
  // fins que tots dos eren al carril de sortida, i a les incorporacions llargues (dos carrils que convergeixen durant
  // 50 m) s'encavalcaven abans d'arribar-hi.
  function mergeLead(i) {
    const l = lane[i];
    let c, dE;
    if (D.flags[l] & 1) { c = l; dE = D.len[l] - frontB(i); }
    else { c = nxt[i]; if (c < 0 || !(D.flags[c] & 1) || commit[i] !== c) return; dE = D.len[l] - frontB(i) + D.len[c]; }
    if (dE > 60) return;
    const out = D.succ[D.sStart[c]], a = D.cStart[c], m = D.cCount[c];
    for (let k = 0; k < m; k++) {
      const cc = D.conf[a + k];
      if (D.succ[D.sStart[cc]] !== out || laneFirst[cc] < 0) continue;
      for (let q = laneFirst[cc]; q <= laneLast[cc]; q++) {
        const j = order[q], dj = D.len[cc] - frontB(j);
        // (davant meu: més a prop del final; empat, el de número més baix)
        if (dj > dE || (dj === dE && j > i)) continue;
        const g = dE - dj - clen[j];
        if (g < LD[0]) { LD[0] = g; LD[1] = v[j]; leadJ = j; }
      }
    }
  }
  const conflicts = (c, cc) => { const a = D.cStart[c], m = D.cCount[c]; for (let k = 0; k < m; k++) if (D.conf[a + k] === cc) return true; return false; };
  // pot entrar al connector c (la cruïlla)? (el cotxe i és a d metres de la línia)
  function canEnter(i, c, d, cl = lane[i], runIndex = 0) {
    const l = cl, ctl = (D.flags[l] >> 2) & 3;
    // (el semàfor de la mitjana d'una doble calçada, dins d'una tirada: el moviment és un de sol i mana el primer
    // semàfor. Els dos tenien grups diferents i mai no eren verds alhora: el cotxe esperava fins a esvair-se)
    if (ctl === 3 && !runIndex) {
      const st = sigState(D.sig[l], D.grp[l]);
      if (st === 2) { why[i] = 1; return false; }
      if (st === 1 && d > (v[i] * v[i]) / (2 * 3.5)) { why[i] = 1; return false; }
    }
    if (ctl === 2 && wait[i] < 1.2) { why[i] = 2; return false; }
    const a = D.cStart[c], m = D.cCount[c];
    // quan hauré deixat lliure la cruïlla: d'aquí a la línia, el connector i la meva llargada, a la velocitat que hi
    // portaré (des d'aturat, accelerant), amb un segon de marge
    // temps per recórrer-ho accelerant (des de la velocitat d'ara, amb la seva acceleració, fins al límit del gir)
    const dist = Math.max(0, d) + D.len[c] + clen[i] + 1, am = amax[i], vm = Math.max(3, Math.min(kmh(c), 8));
    const tAcc = (vm - Math.min(v[i], vm)) / am, dAcc = (vm * vm - Math.min(v[i], vm) ** 2) / (2 * am);
    const tCross = dAcc >= dist ? (-v[i] + Math.sqrt(v[i] * v[i] + 2 * am * dist)) / am : tAcc + (dist - dAcc) / vm;
    const until = time + tCross + (XO.margin ?? 0.6);
    // quan hi arribaré, al final del connector (per a les incorporacions: només compta el punt on s'ajunten)
    const dIn = Math.max(0, d) + D.len[c], vIn = Math.max(3, Math.min(kmh(c), 30));
    const tA2 = (vIn - Math.min(v[i], vIn)) / am, dA2 = (vIn * vIn - Math.min(v[i], vIn) ** 2) / (2 * am);
    mIn = time + (dA2 >= dIn ? (-v[i] + Math.sqrt(v[i] * v[i] + 2 * am * dIn)) / am : tA2 + (dIn - dA2) / vIn);
    mOut = mIn + (clen[i] + 2) / vIn + (XO.margin ?? 0.6);
    for (let k = 0; k < m; k++) if (blocking(c, a + k, until, i)) { why[i] = 3; wf[i] = wfv; return false; }
    // un altre fa més estona que espera per un moviment que creua el meu: li toca a ell (llevat que m'esperi a mi: tinc
    // la cua al seu camí, i si no passo jo no passarà ningú)
    const forced = pass[i] > time;
    hard[i] = 0;
    // (qui va per l'anell d'una rotonda té preferència i no cedeix el torn: si s'hi aturava, l'anell s'embussava i
    // les altres entrades encara esperaven més)
    for (let k = 0; k < m && !forced && !(D.flags[l] & 2 && !XO.ringClaim); k++) {
      const cc = D.conf[a + k];
      if (claimStamp[cc] === stamp && claimBy[cc] !== i && lineWait[claimBy[cc]] > lineWait[i] && wf[claimBy[cc]] !== i) { why[i] = 4; wf[i] = claimBy[cc]; return false; }
    }
    // cediu el pas, stop, gir a l'esquerra o entrada de rotonda: ningú amb prioritat no ha d'estar a punt d'arribar
    const yieldAll = ctl === 1 || ctl === 2, left = D.flags[c] & 64;
    if ((yieldAll || left) && !forced) {
      for (let k = 0; k < m; k++) {
        const cc = D.conf[a + k], p = D.pred[cc];
        if (p < 0 || p === l) continue;
        if (!yieldAll && (D.flags[cc] & 64)) continue; // dos girs a l'esquerra: ningú no cedeix
        // (un gir a l'esquerra en una cruïlla sense senyals només cedeix als que venen de cara, no pas als dels carrers
        // que la creuen: entre aquests mana l'ordre d'arribada. Abans s'hi cedia tothom i, a les cruïlles de carrers
        // iguals, dos o tres cotxes es quedaven cedint-se el pas l'un a l'altre per sempre)
        if (!yieldAll && !opposite(l, p)) continue;
        if (!priorityLane(p)) continue;
        const q = laneLast[p];
        if (q < 0) continue;
        const j = order[q], rem = D.len[p] - frontB(j);
        if (!yieldAll && nxt[j] >= 0 && D.flags[nxt[j]] & 64) continue; // (el de cara també gira a l'esquerra)
        // (el que té prioritat està aturat esperant que m'aparti: si li cedeixo, cap dels dos no es mou. Passa sovint amb un
        // ciclista que ja té la cua dins del pas i un cotxe que l'espera)
        if (v[j] < 0.5 && wf[j] === i && (why[j] === 3 || why[j] === 6 || why[j] === 7)) continue;
        // acceptació de buit: passo si el que té prioritat arriba quan jo ja hauré sortit (amb mig segon de marge);
        // abans es demanaven 5 s sempre, i a les vies amb molt de trànsit la cua de la secundària no s'acabava mai
        let gap = XO.gap5 ? rem / Math.max(v[j], 0.5) < 5 : time + rem / Math.max(v[j], 0.5) < until + 0.5;
        // (si el seu moviment s'incorpora al meu carril de sortida, només compta que no coincidim al punt d'incorporació:
        // si hi arriba quan ja hi he passat, em segueix; si hi passa abans, el segueixo jo)
        const nj = nxt[j];
        if (nj >= 0 && D.flags[nj] & 1 && D.succ[D.sStart[nj]] === D.succ[D.sStart[c]]) {
          const vj = Math.max(v[j], 0.5), tA = time + (rem + D.len[nj]) / vj, tC = tA + (clen[j] + 2) / vj;
          gap = tA < mOut + 1 && tC > mIn - 0.8;
        }
        if (rem < Math.max(50, v[j] * 7) && gap && (v[j] > 0.8 || (rem < 9 && commit[j] === nxt[j])) && nxt[j] >= 0 && (nxt[j] === cc || conflicts(c, nxt[j]))) { why[i] = 4; wf[i] = j; return false; }
      }
    }
    // lloc a la sortida (no es bloqueja la cruïlla; un connector sense conflictes no bloqueja ningú)
    if (m === 0) { why[i] = 0; return true; }
    const out = D.succ[D.sStart[c]];
    // (cal lloc per a tot el cos encara que el de davant arrenqui: si després s'atura a la seva cua, em quedaria a mitja
    // cruïlla bloquejant els altres; com a la vida real, no s'entra a la cruïlla si no es pot sortir. El lloc es mira
    // fins al primer para-xocs que encara ocupa el carril de sortida.)
    // (menys el que ocupen els que ja són dins del mateix connector, davant meu: també han de cabre a la sortida; abans
    // no es comptaven i el segon es quedava aturat a mitja cruïlla, sovint damunt d'un pas de bicis)
    let need = clen[i] + 3;
    if (laneFirst[c] >= 0) for (let q = laneFirst[c]; q <= laneLast[c]; q++) need += clen[order[q]] + S0;
    let room = 0, ln = out, plan = runIndex, rj = -1;
    while (room < need && ln >= 0) {
      const first = laneFirst[ln];
      let free = D.len[ln];
      if (first >= 0) { rj = order[first]; free = rearB(rj); }
      // Si un vehicle ja surt del carril, només en resta ocupat l'extrem.
      if (tailStamp[ln] === stamp && D.len[ln] + tailMin[ln] < free) {
        free = D.len[ln] + tailMin[ln]; rj = tailBy[ln];
      }
      room += free;
      if (rj >= 0 || room >= need) break;
      // Als trams curts seguim la sortida que aquest vehicle té prevista.
      if (!(D.flags[ln] & 1) && plan < XK && xn[i * XK + plan] >= 0) ln = xn[i * XK + plan++];
      else ln = D.sCount[ln] === 1 ? D.succ[D.sStart[ln]] : -1;
    }
    const rv = rj < 0 ? 0 : v[rj];
    // (dins d'una rotonda, qui segueix per l'anell té preferència i només segueix el del davant: no espera tenir tot el
    // cos de lloc al tram següent, que a l'anell sovint fa 6 m; abans l'anell anava a mitja capacitat i s'embussava)
    const ring = D.flags[out] & 2 && D.flags[l] & 2;
    if (rj >= 0 && room < need && !(D.flags[out] & 2 && rv > 2) && !forced && !ring) { why[i] = 6; wf[i] = rj; return false; }
    why[i] = 0;
    return true;
  }

  // fre d'emergència: la carrosseria d'un altre cotxe davant del morro, fins a la distància d'aturada (mai no s'han de
  // travessar)
  function hitAt(i, px, pz, dx, dz) {
    const W2 = cwid[i] / 2 - 0.1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (let j = gHead[gKey(px + a * 8, pz + b * 8)]; j >= 0; j = gNext[j]) {
        if (j === i || j >= n) continue;
        // descart ràpid: massa lluny perquè la sonda toqui la carrosseria (la majoria de veïns)
        const jx = cx[j] - hz[j] * lat[j], jz = cz[j] + hx[j] * lat[j];
        const ex = px - jx, ez = pz - jz, R = clen[j] * 0.5 + 1.6;
        if (ex * ex + ez * ez > R * R || alpha[j] <= 0.05) continue;
        if (D.layer[lane[j]] !== D.layer[lane[i]]) continue; // un pont per sobre (o un pas per sota): no es veuen
        // el que tinc al davant pel meu mateix carril i es mou: n'hi ha prou amb l'IDM
        if ((lane[j] === lane[i] || lane[j] === nxt[i]) && v[j] > 0.5) continue;
        const Lj = clen[j] / 2 + 0.25, Wj = cwid[j] / 2 + 0.2;
        for (let sd = -1; sd <= 1; sd++) {
          const qx = px - dz * W2 * sd - jx, qz = pz + dx * W2 * sd - jz;
          const lx = qx * hx[j] + qz * hz[j], ly = -qx * hz[j] + qz * hx[j];
          if (Math.abs(lx) < Lj && Math.abs(ly) < Wj) {
            // un que va en el meu sentit i es mou: el segueixo (no és un xoc)
            if (hx[i] * hx[j] + hz[i] * hz[j] > 0.9 && v[j] > 0.5) break;
            // dos que s'aturen l'un per l'altre (camins que es creuen fora de cap cruïlla del graf: aparcaments, vials de
            // servei superposats): passa el de número més baix; abans es quedaven tots dos aturats per sempre
            if (j > i && v[j] < 0.5 && wf[j] === i && stuck[j] > 1.5) continue;
            // un que ve de cara pel seu carril en un carrer estret: ens creuem a poc a poc (squeeze ja ens aparta) en
            // lloc d'aturar-nos tots dos per sempre; només un que ve de cara pel mig del meu camí és un xoc
            if (hx[i] * hx[j] + hz[i] * hz[j] < -0.5 && Math.abs(-(px - jx) * hz[i] + (pz - jz) * hx[i]) > 0.9) continue;
            wf[i] = j; hard[i] = 1;
            return true;
          }
        }
      }
    }
    return false;
  }
  function blockedAhead(i) {
    // dos punts del camí que farà el morro (meitat i final de la distància d'aturada), seguint el carril i el següent:
    // una sonda recta, als girs, sortia del camí i frenava en sec per cotxes que esperaven a la línia del costat
    const r = 0.6 + Math.min(14, (v[i] * v[i]) / 12 + v[i] * 0.25), s0 = s[i] + cfo[i] + 0.3;
    for (let f = 0.5; f <= 1; f += 0.5) {
      let x = s0 + r * f, ln = lane[i];
      if (x > D.len[ln]) { x -= D.len[ln]; ln = nxt[i]; if (ln < 0) return false; if (x > D.len[ln]) { x -= D.len[ln]; ln = D.sCount[ln] ? D.succ[D.sStart[ln]] : -1; if (ln < 0) return false; } }
      ptAt(ln, x, ln === lane[i] ? seg[i] : 0);
      if (hitAt(i, PT[0] - PT[3] * lat[i], PT[1] + PT[2] * lat[i], PT[2], PT[3])) return true;
    }
    return false;
  }

  // Carrers estrets de doble sentit: els dos carrils són dins l'asfalt, però no hi caben dos cotxes de costat. Quan en ve
  // un de cara, tots dos afluixen i s'arramben a la dreta el just per no tocar-se (com a la vida real), i després tornen
  // al seu carril.
  function squeeze() {
    if (XO.nosq) { nextLat.set(lat.subarray(0, n)); return; }
    for (let i = 0; i < n; i++) {
      const l = lane[i];
      let tgt = 0;
      slow[i] = 0;
      if (!(D.flags[l] & 1) && D.flags[l] & 16) {
        // (les cel·les de davant, fins a ~30 m: n'hi ha prou amb el temps d'apartar-se a la velocitat de creuament)
        const ox = cx[i] + hx[i] * 12, oz = cz[i] + hz[i] * 12;
        for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
          for (let j = gHead[gKey(ox + a * 8, oz + b * 8)]; j >= 0; j = gNext[j]) {
            if (j === i || j >= n || hx[i] * hx[j] + hz[i] * hz[j] > -0.5 || D.layer[lane[j]] !== D.layer[l]) continue;
            const ex = cx[j] - cx[i], ez = cz[j] - cz[i], lx = ex * hx[i] + ez * hz[i];
            if (lx < -(clen[i] + clen[j]) / 2 || lx > 30) continue;
            const ly = -ex * hz[i] + ez * hx[i], sep = Math.abs(ly), need = (cwid[i] + cwid[j]) / 2 + 0.35;
            if (sep >= need || sep < 0.3) continue;
            const sh = Math.min(0.9, (need - sep) / 2 + 0.05);
            if (sh > Math.abs(tgt)) tgt = ly < 0 ? sh : -sh;
            if (need - sep > 0.25) slow[i] = 1;
          }
        }
      }
      nextLat[i] = lat[i] + Math.max(-0.055, Math.min(0.055, tgt - lat[i])); // (1,1 m/s de lateral)
    }
  }
  // Bloquejos mutus: cotxes aturats que s'esperen en cercle (A espera B, B espera C... i algú espera A). Passa a les
  // rotondes petites plenes, als nusos de carrers curts i quan les regles de prioritat es contradiuen. Es busquen els
  // cercles seguint «a qui espera cadascú» (o el cotxe del davant, a la cua) i a un sol cotxe del cercle se li dona pas:
  // per uns segons no cedeix ni espera lloc a la sortida, i només s'atura per un cotxe que hi sigui de debò. Ell es
  // mou, el cercle es trenca i els altres el segueixen. (Abans aquests cotxes s'esvaïen al cap de 45 s.)
  const waitOn = (k) => {
    if (v[k] > 0.3) return -1;
    const q = qpos[k];
    if (q + 1 < n && lane[order[q + 1]] === lane[k] && rearB(order[q + 1]) - frontB(k) < 8) return order[q + 1];
    const w = why[k];
    if (w === 3 || w === 4 || w === 6 || w === 7) {
      const j = wf[k];
      if (j >= 0 && j < n && j !== k) return j;
    }
    const lj = lead[k];
    return lj >= 0 && lj < n && lj !== k && v[lj] <= 0.3 ? lj : -1;
  };
  function unlock() {
    mark.fill(0, 0, n); inDL.fill(0, 0, n);
    for (let i0 = 0; i0 < n; i0++) {
      if (mark[i0]) continue;
      cyc.length = 0;
      let k = i0;
      while (k >= 0 && !mark[k]) { mark[k] = 1; cyc.push(k); k = waitOn(k); }
      if (k >= 0 && mark[k] === 1) {
        // cercle: de k fins al final del camí. Té pas el que fa més estona que espera a la línia (sense ningú dins la
        // cruïlla que li barri el pas de debò)
        let best = -1, settled = true, minSt = 1e9;
        for (let t = cyc.indexOf(k); t < cyc.length; t++) {
          const j = cyc[t];
          if (stuck[j] < minSt) minSt = stuck[j];
          if (stuck[j] < 2) { best = -1; settled = false; break; } // (encara s'està aturant: no és un bloqueig)
          const q = qpos[j], atLine = !(q + 1 < n && lane[order[q + 1]] === lane[j] && rearB(order[q + 1]) - frontB(j) < 8);
          const w = why[j];
          if (!atLine || hard[j] || (w !== 3 && w !== 4 && w !== 6) || D.flags[lane[j]] & 1) continue;
          if (best < 0 || lineWait[j] > lineWait[best]) best = j;
        }
        if (best >= 0 && pass[best] <= time) pass[best] = time + 3;
        // (si no hi ha ningú que pugui passar, és un bloqueig de debò: el cercle i la cua que hi porta)
        if (settled && (best < 0 || minSt > 20)) for (const j of cyc) inDL[j] = 1;
      } else if (k >= 0 && inDL[k]) for (const j of cyc) inDL[j] = 1;
      for (const j of cyc) { mark[j] = 2; if (inDL[j]) dlk[j] = stepN; }
    }
  }
  function reroute(i, l, toEnd) {
    const c0 = nxt[i], bike = ctype[i] === 4;
    for (let k = 0; k < D.sCount[l]; k++) {
      const c = D.succ[D.sStart[l] + k];
      if (c === c0 || (!bike && D.flags[c] & 128) || !(D.flags[c] & 1)) continue;
      const to = D.succ[D.sStart[c]];
      if (trap[c] && !trap[c0]) continue;
      if (ctype[i] === 2 && D.cls[to] >= 5 && D.cls[to] <= 8) continue;
      const w = why[i], wv = wf[i];
      if (canEnter(i, c, toEnd, l)) { nxt[i] = c; xn.fill(-1, i * XK, i * XK + XK); lineWait[i] = 0; why[i] = 0; return true; }
      why[i] = w; wf[i] = wv;
    }
    return false;
  }
  const signalGrants = [];
  function step(dt) {
    time += dt;
    stepN++;
    sortLanes();
    if (!XO.noUnlock && stepN % 5 === 0) unlock();
    signals(dt);
    // torns: qui espera a la línia fa més de CLAIM s reclama el seu connector (i els de la tirada següents)
    const claimConn = (c, j) => {
      if (c < 0 || !(D.flags[c] & 1)) return;
      if (claimStamp[c] !== stamp || lineWait[j] > lineWait[claimBy[c]]) { claimStamp[c] = stamp; claimBy[c] = j; }
    };
    for (let j = 0; j < n; j++) {
      const c = nxt[j];
      if (XO.noClaims || lineWait[j] < CLAIM || c < 0 || !(D.flags[c] & 1) || commit[j] === c) continue;
      claimConn(c, j);
      for (let k = 0; k < XK; k++) { const x = xn[j * XK + k]; if (x < 0) break; claimConn(x, j); }
    }
    // hora d'arribada de cada reserva (els que encara són al carril d'arribada)
    for (let j = 0; j < n; j++) {
      const c = commit[j];
      if (c < 0 || lane[j] === c) continue;
      const eta = time + Math.max(0, D.len[lane[j]] - frontB(j)) / Math.max(v[j], 1.5);
      if (resStamp[c] !== stamp || eta < resETA[c]) { resStamp[c] = stamp; resETA[c] = eta; resBy[c] = j; }
    }
    // (i les altres reserves de qui fa unes quantes cruïlles d'una tirada: hi arribarà després de les anteriors i dels
    // trams curts)
    for (let j = 0; j < n; j++) {
      if (xc[j * XK] < 0) continue;
      let d = Math.max(0, D.len[lane[j]] - frontB(j));
      let c = D.flags[lane[j]] & 1 ? lane[j] : commit[j];
      if (c < 0) continue;
      if (c !== lane[j]) d += D.len[c];
      for (let k = 0; k < XK; k++) {
        const x = xc[j * XK + k];
        if (x < 0) break;
        d += D.len[D.succ[D.sStart[c]]];
        const eta = time + d / Math.max(v[j], 1.5);
        if (resStamp[x] !== stamp || eta < resETA[x]) { resStamp[x] = stamp; resETA[x] = eta; resBy[x] = j; }
        d += D.len[x]; c = x;
      }
    }
    squeeze();
    for (let q = 0; q < n; q++) {
      const i = order[q], l = lane[i];
      const fresh = (i + stepN) % (XO.fr ?? 1) === 0; // (a cada pas: a 20 Hz, cada 3 passos era massa tard)
      if (fresh) vlim[i] = aheadLimit(i);
      // (creuant-se amb un altre en un carrer estret: a poc a poc)
      const v0 = Math.min(kmh(l) * vmul[i], vcap[i], vlim[i], slow[i] ? 4.5 : 99), am = amax[i];
      leader(i, q);
      advanceLimit[i] = Math.max(0, LD[0] - 0.05);
      if (!XO.noZip) mergeLead(i);
      lead[i] = LD[0] < 8 ? leadJ : -1;
      wf[i] = -1;
      let a = idm(v[i], v0, LD[0], v[i] - LD[1], am);
      const nc = nxt[i];
      const toEnd = D.len[l] - frontB(i);
      // Dues cruïlles seguides amb un tram entremig massa curt per esperar-hi (el mig d'un carrer de doble calçada, el
      // pas de bicis que OSM talla a cada sentit): o es poden fer totes dues d'una tirada, o no s'entra a la primera.
      // Així ningú no queda aturat a mig pas de vianants ni a mitja calçada.
      // (abans només dues: als nusos de passos de bicis n'hi ha tres o quatre amb trams de 2 m, i el ciclista o el cotxe
      // es quedava aturat en un d'aquests trams amb la cua dins la cruïlla d'abans, esperant els que l'esperaven a ell)
      let ng = 1, stopAny = false;
      GT[0] = nc; GDd[0] = toEnd; GLn[0] = l;
      if (!XO.noKerb && nc >= 0 && D.flags[nc] & 1 && commit[i] !== nc) {
        const short = ctype[i] === 4 ? 14 : clen[i] + 3;
        let c = nc, d = toEnd;
        for (let k = 0; k < XK; k++) {
          const n2 = D.sCount[c] ? D.succ[D.sStart[c]] : -1;
          if (n2 < 0 || D.flags[n2] & 1 || D.len[n2] >= short || !D.sCount[n2]) break;
          if (xn[i * XK + k] < 0) xn[i * XK + k] = chooseNext(n2, ctype[i] === 4, ctype[i] === 2);
          const g = xn[i * XK + k];
          if (g < 0 || !(D.flags[g] & 1) || !D.cCount[g]) break;
          d += D.len[c] + D.len[n2];
          GT[ng] = g; GDd[ng] = d; GLn[ng] = n2; ng++;
          if (((D.flags[n2] >> 2) & 3) === 2) stopAny = true;
          c = g;
        }
      }
      const gate = nc, gateD = toEnd, gateL = l;
      // cruïlla al davant: decidir si s'hi entra
      if (gate >= 0 && D.flags[gate] & 1 && commit[i] !== gate) {
        const ctl = (D.flags[gateL] >> 2) & 3;
        // es decideix amb prou antelació per poder frenar suaument si no es pot passar (el de darrere no s'hi encasta)
        const dDec = Math.max(5, (v[i] * v[i]) / (2 * 1.8) + 5);
        let stop = false;
        // (també quan l'stop és a la segona cruïlla d'una tirada: abans el temps d'espera només comptava per a la primera
        // i el cotxe es quedava per sempre davant d'un stop que no podia complir, amb tota la cua al darrere)
        if ((ctl === 2 || stopAny) && toEnd < 1.5 && v[i] < 0.15 && wait[i] < 1.2) {
          advanceLimit[i] = 0;
          wait[i] += dt;
        }
        // només reserva el primer de la cua: un de darrere encara no sap quan hi arribarà (reservar-ho tot aquest temps
        // bloquejava els altres moviments i acabava en embussos encreuats)
        const first = !(q + 1 < n && lane[order[q + 1]] === l);
        if (toEnd < dDec && first) {
          let ok = true;
          for (let k = 0; k < ng && ok; k++) ok = canEnter(i, GT[k], GDd[k], GLn[k], k);
          // Abans de la línia encara pot canviar el llum. Només reservem quan el morro
          // hi arriba en aquest pas. Si el bloqueja una carrosseria, alliberem la reserva.
          const nearLine = toEnd <= (v[i] + am * dt) * dt;
          if (ok && (ctl !== 3 || nearLine)) {
            if (ctl === 3) signalGrants.push(i);
            commit[i] = gate; reserved[gate]++; lineWait[i] = 0; pass[i] = 0;
            xc.fill(-1, i * XK, i * XK + XK);
            for (let k = 1; k < ng; k++) { xc[i * XK + k - 1] = GT[k]; reserved[GT[k]]++; }
            // (la reserva compta ja en aquest mateix pas: abans es calculaven totes al començament del pas, i dos cotxes
            // que es decidien alhora per dos moviments que es creuen no veien la reserva de l'altre i entraven tots dos)
            const eta = time + Math.max(0, toEnd) / Math.max(v[i], 1.5);
            if (resStamp[gate] !== stamp || eta < resETA[gate]) { resStamp[gate] = stamp; resETA[gate] = eta; resBy[gate] = i; }
            for (let k = 1; k < ng; k++) { const g = GT[k], e2 = time + GDd[k] / Math.max(v[i], 1.5); if (resStamp[g] !== stamp || e2 < resETA[g]) { resStamp[g] = stamp; resETA[g] = e2; resBy[g] = i; } }
          }
          else if (!ok) {
            stop = true; if (v[i] < 0.5 && toEnd < 6 && why[i] !== 1) lineWait[i] += dt;
            // la sortida és plena o bloquejada fa estona: com faria qualsevol, agafa una altra sortida lliure
            if ((why[i] === 6 && lineWait[i] > (XO.reroute ?? 3) || (why[i] === 3 || why[i] === 4) && lineWait[i] > 8) && v[i] < 0.5) reroute(i, l, toEnd);
          }
        } else if (toEnd < dDec) { why[i] = 0; } else if (ctl === 2 || (ctl === 3 && sigState(D.sig[gateL], D.grp[gateL]) !== 0)) stop = true;
        if (commit[i] !== gate && (D.cCount[gate] || ctl !== 0)) {
          advanceLimit[i] = Math.min(advanceLimit[i], Math.max(0, toEnd));
        }
        if (stop) a = Math.min(a, idm(v[i], v0, toEnd + S0 - 0.8, v[i], am));
      }
      // sense sortida (vora del mapa o carrer tancat): s'atura al final i desapareix
      // sense sortida (vora del mapa o carrer tancat): sense frenada en sec (el de darrere s'hi encastaria); el cotxe
      // afluixa i s'esvaeix abans d'arribar al final
      if (nc < 0 && toEnd < Math.max(8, v[i] * 1.5) && fade[i] > 0) { fade[i] = -1; gone[i] = 1; }
      blk[i] = (v[i] > 0.05 || blk[i]) && blockedAhead(i) ? 1 : 0;
      if (blk[i]) { a = Math.min(a, -7); why[i] = 7; }
      acc[i] = Math.max(-8, Math.min(am, a));
      {
        const lq = q + 1 < n && lane[order[q + 1]] === l ? order[q + 1] : -1;
        atRed[i] = (lq < 0 ? why[i] === 1 && toEnd < 25 : atRed[lq] && LD[0] < 15) ? 1 : 0;
      }
    }
    for (let i = 0; i < n; i++) {
      v[i] = Math.min(Math.max(0, v[i] + acc[i] * dt), advanceLimit[i] / dt);
      const l = lane[i], nl = nxt[i];
      // Una frontera per pas: el següent moviment sempre passa pels seus controls.
      const end = D.len[l];
      const sv = Math.min(s[i] + v[i] * dt, end + (nl >= 0 ? D.len[nl] : 0));
      if (nl < 0 && sv === end) {
        v[i] = 0;
        if (fade[i] > 0) gone[i] = 1;
        fade[i] = -1; alpha[i] = Math.min(alpha[i], 0.3);
      }
      const crosses = sv > end;
      const prevSeg = seg[i], prevLat = lat[i];
      const nextLane = crosses ? nl : l;
      poseOne(i, sv, nextLane);
      lat[i] = nextLat[i];
      // Dos girs simultanis o la cua d'un autobús poden envair el lateral sense
      // tocar la sonda del morro. Comprovem la carrosseria abans de consumir cap reserva.
      const j = bodyBlocker(i, D.layer[nextLane]);
      if (j >= 0) {
        cx[i] = pcx[i]; cz[i] = pcz[i]; hx[i] = phx[i]; hz[i] = phz[i];
        seg[i] = prevSeg; lat[i] = prevLat;
        v[i] = 0; wf[i] = j; hard[i] = 1; why[i] = 7;
        stuck[i] += dt;
        continue;
      }
      if (v[i] < 0.1) stuck[i] += dt; else stuck[i] = 0;
      s[i] = crosses ? sv - end : sv;
      if (crosses) {
        if (commit[i] === nl) { if (reserved[nl] > 0) reserved[nl]--; commit[i] = -1; }
        // (en sortir d'un connector, la reserva següent de la tirada passa a ser la del pròxim: no s'hi torna a decidir)
        if (commit[i] < 0 && xc[i * XK] >= 0 && !(D.flags[nl] & 1)) { commit[i] = xc[i * XK]; popX(xc, i); }
        else if (xc[i * XK] === nl) { if (reserved[nl] > 0) reserved[nl]--; popX(xc, i); }
        const path = trail[i];
        path.push(lane[i]);
        let back = cwb[i] + cfo[i], k = path.length;
        while (k > 0 && back > 0) back -= D.len[path[--k]];
        if (k > 0) path.splice(0, k);
        prv[i] = lane[i]; lane[i] = nl; wait[i] = 0; lineWait[i] = 0;
        // (al tram curt, la sortida ja triada abans de la primera cruïlla)
        if (xn[i * XK] >= 0 && !(D.flags[nl] & 1)) { nxt[i] = xn[i * XK]; popX(xn, i); }
        else nxt[i] = chooseNext(nl, ctype[i] === 4, ctype[i] === 2);
      }
    }
    for (const i of signalGrants) {
      if (commit[i] >= 0 && frontB(i) <= D.len[lane[i]]) releaseReservations(i);
    }
    signalGrants.length = 0;
    buildGrid();
  }
  // posició i rumb: eix del davant a s, eix del darrere a s − batalla pel camí que ha fet (girs de cotxe de debò)
  function poseOne(i, sv = s[i], nextLane = lane[i]) {
    const crossing = nextLane !== lane[i], end = D.len[lane[i]];
    ptAt(nextLane, crossing ? sv - end : sv, crossing ? 0 : seg[i]);
    seg[i] = PT[4];
    const fx = PT[0], fz = PT[1], fdx = PT[2], fdz = PT[3];
    const rear = sv - cwb[i];
    if (crossing && rear >= end) ptAt(nextLane, rear - end, 0);
    else backAt(i, rear);
    const rx = PT[0], rz = PT[1];
    const dx = fx - rx, dz = fz - rz, dl = Math.hypot(dx, dz);
    if (dl > 1e-3) { hx[i] = dx / dl; hz[i] = dz / dl; } else { hx[i] = fdx; hz[i] = fdz; }
    cx[i] = (fx + rx) / 2; cz[i] = (fz + rz) / 2;
  }
  function bodyBlocker(i, layer) {
    // La graella és la de l'inici del pas. El marge inclou el desplaçament del veí
    // en 50 ms, el seu mig autobús i els desplaçaments laterals dels dos vehicles.
    const reach = clen[i] / 2 + 11;
    const x0 = Math.floor((cx[i] - reach) / 8), x1 = Math.floor((cx[i] + reach) / 8);
    const z0 = Math.floor((cz[i] - reach) / 8), z1 = Math.floor((cz[i] + reach) / 8);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      for (let j = gHead[gKey(x * 8, z * 8)]; j >= 0; j = gNext[j]) {
        if (i !== j && layer === D.layer[lane[j]] && obbOverlap(i, j, 0)) return j;
      }
    }
    return -1;
  }

  function update(dt, view, halfW, halfH) {
    ensure();
    trains.update(dt, view, halfW, halfH);
    if (!D) return;
    setRegion(view, halfW, halfH);
    vis[0] = view.x - halfW; vis[1] = view.z - halfH; vis[2] = view.x + halfW; vis[3] = view.z + halfH;
    let stepped = 0;
    if (dt > 0) {
      // passos fixos de 50 ms (20 per segon, sigui quina sigui la freqüència de la pantalla); el dibuix interpola
      accum += Math.min(dt, 0.25);
      while (accum >= H && stepped < 5) {
        for (let i = 0; i < n; i++) { pcx[i] = cx[i]; pcz[i] = cz[i]; phx[i] = hx[i]; phz[i] = hz[i]; }
        step(H); accum -= H; stepped++;
      }
      if (accum >= H) accum = 0;
    }
    frac = accum / H;
    // (aparicions i desaparicions només quan hi ha hagut un pas: entre passos no canvia res; abans, 120 intents
    // d'aparició a cada fotograma de la pantalla quan la zona no s'acabava d'omplir)
    if (!stepped && filled) return;
    // aparicions i desaparicions
    const fd = Math.min(Math.max(stepped * H, 0.016), 0.25) * 2.2;
    const n0 = n;
    for (let i = n - 1; i >= 0; i--) {
      if (!inRegion(cx[i], cz[i], 60)) { kill(i); continue; }
      // embussos sense sortida: el cotxe encallat «aparca» i desapareix; dins una cruïlla, de seguida (bloqueja els
      // altres), a la resta al cap d'una estona; a la cua d'un semàfor vermell, mai (abans s'esvaïen al cap de 12 s
      // d'esperar el verd, que en triga 25)
      // Dins la vista, només com a darrer recurs (un cotxe que s'esvaeix a la cua d'una cruïlla on l'espera és normal es
      // veu molt); fora de la vista, aviat, que així es desfan els nusos sense que ningú ho vegi. Abans eren 12 s a tot
      // arreu, i a la vista s'esvaïen uns 20 cotxes per minut que haurien arrencat tot sol.
      const seen = cx[i] > vis[0] - 20 && cx[i] < vis[2] + 20 && cz[i] > vis[1] - 20 && cz[i] < vis[3] + 20;
      // (davant de qui mira, una cua normal espera: un cotxe que desapareix d'una cua es veu molt més que la cua. Aviat
      // només si és en un bloqueig mutu que ningú no pot desfer)
      const dead = stepN - dlk[i] < 20;
      const lim = atRed[i] ? 90 : (D.flags[lane[i]] & 1) ? (seen ? (dead ? 12 : 45) : 8) : seen ? (dead ? 20 : XO.stuckFade ?? 80) : 12;
      if (stuck[i] > lim && fade[i] > 0) { fade[i] = -1; gone[i] = 2 + why[i]; }
      alpha[i] = Math.max(0, Math.min(1, alpha[i] + fade[i] * fd));
      if (fade[i] < 0 && alpha[i] <= 0) { if (XO.log) XO.log(gone[i], lane[i], cx[i], cz[i], cx[i] > vis[0] && cx[i] < vis[2] && cz[i] > vis[1] && cz[i] < vis[3]); kill(i); }
    }
    // com a molt 120 intents d'aparició per fotograma: res de pics en arribar a una zona nova
    buildGrid(); // (sempre abans d'aparèixer-ne: els índexs canvien amb les desaparicions, i una llista vella feia un bucle infinit)
    if (n !== n0) {
      // kill() compacta els índexs. El pas següent torna a identificar el vehicle
      // que cadascú espera abans que una referència antiga pugui donar-li prioritat.
      wf.fill(-1, 0, n);
      lead.fill(-1, 0, n);
    }
    const nCar = n - nBike;
    const tries = Math.min(filled ? 40 : 120, Math.max(0, (target - nCar) * 3));
    for (let k = 0, m = nCar; k < tries && m < target; k++) if (spawn(!filled, false)) m++;
    const btries = Math.min(30, Math.max(0, (btarget - nBike) * 3));
    for (let k = 0; k < btries && nBike < btarget; k++) spawn(!filled, true);
    if (!filled && (n >= target * 0.9 || target === 0)) filled = true;
  }

  function draw(cam, opts) {
    if (!n && !trains.count) return;
    const P = aPos.array, B = aBody.array, C = aCol.array;
    const Cl = aClip.array, Cl2 = aClip2.array, OA = occBuf.array;
    let m = 0;
    // ordre vertical real:
    //  pass 0: cotxes en pas inferior (layer < 0)
    //  pass 1: trens a nivell de terra + cotxes a nivell de carrer (layer = 0)
    //  pass 2: trens damunt pont ferroviari (layer > 0) + cotxes en ponts de carretera (layer > 0)
    for (let pass = 0; pass < 3; pass++) {
      if (pass >= 1) {
        const m0 = m;
        m = trains.fill(P, B, C, m, MAX, Cl, pass, clipUnderBridge, onRailBridge, Cl2);
        // cada cotxe del tren: amagat sota les calçades (i altres vies) que passen per damunt de la seva via
        for (let j = m0; j < m; j++) {
          const x = P[j * 4], z = P[j * 4 + 1], ex = P[j * 4 + 2], ez = P[j * 4 + 3];
          occ.fill(OA, j, x, z, ex, ez, B[j * 4] * 0.5 + 5, occ.railLayer(x, z, ex, ez), true);
        }
      }
      for (let i = 0; i < n; i++) {
        if (alpha[i] <= 0 || m >= MAX) continue;
        const l = lane[i], ly = D.layer[l], ps = ly < 0 ? 0 : ly > 0 ? 2 : 1;
        if (ps !== pass) continue;
        // entre la postura del pas anterior i la de l'actual; i el desplaçament lateral (a la dreta del rumb)
        let ex = phx[i] + (hx[i] - phx[i]) * frac, ez = phz[i] + (hz[i] - phz[i]) * frac;
        const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
        const wx = pcx[i] + (cx[i] - pcx[i]) * frac - ez * lat[i], wz = pcz[i] + (cz[i] - pcz[i]) * frac + ex * lat[i];
        P[m * 4] = wx; P[m * 4 + 1] = wz; P[m * 4 + 2] = ex; P[m * 4 + 3] = ez;
        B[m * 4] = clen[i]; B[m * 4 + 1] = cwid[i]; B[m * 4 + 2] = ctype[i]; B[m * 4 + 3] = alpha[i];
        C[m * 3] = paint[i * 3]; C[m * 3 + 1] = paint[i * 3 + 1]; C[m * 3 + 2] = paint[i * 3 + 2];
        // túnel: retallat pel pla de la boca (Cl); ponts superiors: fins a dos taulers simultanis (Cl / Cl2)
        Cl[m * 4] = Cl[m * 4 + 1] = Cl[m * 4 + 2] = Cl[m * 4 + 3] = 0;
        Cl2[m * 4] = Cl2[m * 4 + 1] = Cl2[m * 4 + 2] = Cl2[m * 4 + 3] = 0;
        let hasTunnel = false;
        if (hidden(l) || (nxt[i] >= 0 && hidden(nxt[i])) || (prv[i] >= 0 && hidden(prv[i]))) {
          // profundament dins d'un túnel llarg: no cal dibuixar-lo (estalvia instàncies i evita retalls erronis en túnels corbs)
          if (hidden(l) && s[i] > clen[i] + 10 && s[i] < D.len[l] - clen[i] - 10) continue;
          let pl = -1, back = false;
          if (hidden(l)) { if (s[i] < D.len[l] * 0.5) pl = l; else { pl = nxt[i]; back = true; } }
          else if (nxt[i] >= 0 && hidden(nxt[i]) && s[i] > D.len[l] - clen[i] - 2) pl = nxt[i];
          else if (prv[i] >= 0 && hidden(prv[i]) && s[i] < clen[i] + 10) { pl = l; back = true; }
          if (pl >= 0) {
            const a = D.ptStart[pl];
            const dx = D.px[a + 1] - D.px[a], dz = D.pz[a + 1] - D.pz[a], dl = Math.hypot(dx, dz) || 1;
            Cl[m * 4] = D.px[a]; Cl[m * 4 + 1] = D.pz[a]; Cl[m * 4 + 2] = (back ? -dx : dx) / dl; Cl[m * 4 + 3] = (back ? -dz : dz) / dl;
            hasTunnel = true;
          } else if (hidden(l)) continue; // (al mig del túnel, sense res a fora)
        }
        const nearBridgeEnd =
          (nxt[i] >= 0 && D.layer[nxt[i]] > ly && D.len[l] - s[i] < 10) ||
          (prv[i] >= 0 && D.layer[prv[i]] > ly && s[i] < 10);
        clipUnderBridge(wx, wz, ex, ez, clen[i], ly, Cl, Cl2, m * 4, nearBridgeEnd, hasTunnel);
        // via del tren: mai per sobre d'un cotxe que no hi passi estrictament per damunt. La capa del vehicle és la del
        // seu carril o, a menys d'un cotxe i escaig de l'extrem, la més alta amb el carril veí (la rampa d'un pont: el
        // cotxe que hi puja ja és a dalt quan la via li queda a sota)
        let oly = ly;
        const near = clen[i] * 0.5 + 6;
        if (nxt[i] >= 0 && D.len[l] - s[i] < near) oly = Math.max(oly, D.layer[nxt[i]]);
        if (prv[i] >= 0 && s[i] < near) oly = Math.max(oly, D.layer[prv[i]]);
        occ.fill(OA, m, wx, wz, ex, ez, clen[i] * 0.5 + 5, oly, false);
        m++;
      }
    }
    geo.instanceCount = m;
    for (let k = 0; k < ATTRS.length; k++) { const a = ATTRS[k]; a.clearUpdateRanges(); a.addUpdateRange(0, m * a.itemSize); a.needsUpdate = true; }
    occBuf.clearUpdateRanges(); occBuf.addUpdateRange(0, m * OCC_STRIDE); occBuf.needsUpdate = true;
    uniforms.tDepth.value = opts.depth;
    uniforms.uDepthOn.value = opts.depth ? 1 : 0;
    uniforms.uRes.value.copy(opts.res);
    uniforms.uPx.value = opts.px;
    uniforms.uShadowW.value.copy(opts.shadow);
    uniforms.uNight.value = opts.night;
    uniforms.uShade.value = opts.shade;
    uniforms.uTint.value.copy(opts.tint);
    uniforms.uSat.value = opts.sat ?? 1;
    uniforms.uAlpha.value = opts.alpha ?? 1;
    if (opts.trees) { uniforms.uTreeH.value = opts.trees.tex; uniforms.uTHRect.value.copy(opts.trees.rect); uniforms.uTHUV.value.copy(opts.trees.uv); uniforms.uTreeScale.value = opts.trees.scale; }
    else uniforms.uTHRect.value.set(0, 0, 0, 0);
    if (opts.mask) { uniforms.tMask.value = opts.mask; uniforms.uSize.value = opts.size || 12000; uniforms.uMaskOn.value = 1; }
    else uniforms.uMaskOn.value = 0;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(carScene, cam);
    renderer.autoClear = ac;
  }

  return {
    update, draw, ensure,
    get ready() { return !!D || trains.ready; },
    get count() { return n; },
    trains,
    // compila el programa dels vehicles abans que calgui (si no, el primer cop que n'apareixen s'atura un moment)
    precompile(cam) { try { geo.instanceCount = 0; renderer.compile(carScene, cam); } catch {} },
    reset() { trains.reset(); n = 0; nBike = 0; filled = false; regionKey = ''; accum = 0; if (reserved) reserved.fill(0); },
    // diagnosi (proves sense navegador): cotxes aturats, encallats, encavalcats (rectangles que es toquen)
    debug() {
      let stopped = 0, st = 0, mv = 0, ov = 0, res = 0;
      for (let i = 0; i < n; i++) { if (v[i] < 0.1) stopped++; if (stuck[i] > 20) st++; mv += v[i]; }
      for (let i = 0; i < n; i++) {
        if (alpha[i] < 0.5) continue;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let j = gHead[gKey(cx[i] + a * 8, cz[i] + b * 8)]; j >= 0; j = gNext[j]) {
          if (j <= i || j >= n || alpha[j] < 0.5 || D.layer[lane[j]] !== D.layer[lane[i]]) continue;
          if (obbOverlap(i, j)) ov++;
        }
      }
      if (reserved) for (let l = 0; l < reserved.length; l++) res += reserved[l];
      return { target, stopped, stuck: st, overlaps: ov, reserved: res, meanV: n ? mv / n : 0 };
    },
    _state: () => ({ wf, atRed, lineWait, lat, lane, s, v, cx, cz, hx, hz, clen, cwid, stuck, n, D, why, commit, nxt, reserved, order, alpha, geo, uniforms, resETA, resStamp, tailStamp, prv, get time() { return time; }, get stamp() { return stamp; } }),
  };
  // dos rectangles orientats es toquen (eixos separadors), amb 5 cm de marge
  function obbOverlap(i, j, margin = 0.05) {
    const dx = cx[j] - hz[j] * lat[j] - cx[i] + hz[i] * lat[i];
    const dz = cz[j] + hx[j] * lat[j] - cz[i] - hx[i] * lat[i];
    const reach = (clen[i] + clen[j] + cwid[i] + cwid[j]) / 2;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) return false;
    const cos = Math.abs(hx[i] * hx[j] + hz[i] * hz[j]);
    const sin = Math.abs(hx[i] * hz[j] - hz[i] * hx[j]);
    return Math.abs(dx * hx[i] + dz * hz[i]) <= (clen[i] + clen[j] * cos + cwid[j] * sin) / 2 - margin
      && Math.abs(dz * hx[i] - dx * hz[i]) <= (cwid[i] + clen[j] * sin + cwid[j] * cos) / 2 - margin
      && Math.abs(dx * hx[j] + dz * hz[j]) <= (clen[j] + clen[i] * cos + cwid[i] * sin) / 2 - margin
      && Math.abs(dz * hx[j] - dx * hz[j]) <= (cwid[j] + clen[i] * sin + cwid[i] * cos) / 2 - margin;
  }
}
