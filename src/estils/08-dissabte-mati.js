// Dissabte al matí: les deu d'un dissabte de maig. Sol net de llevant-sud-est (~120°, 42°), cel blau que omple
// les ombres de llum fresca, i petits cúmuls de bon temps que passen i deixen clapes d'ombra que llisquen.
// L'escena és el render real (ombres de sol i de núvol, AO, relleu). La passada pròpia hi afegeix vida, però
// només on les dades la permeten:
//  · cotxes aparcats als aparcaments reals (rol parking): fileres que segueixen la vora de cada franja
//    (es mesura la vora amb mostres ancorades al món i bisecció), places de 2,5 m, ocupació variable,
//    colors de cotxe reals (blanc, plata, gris, negre, blaus i algun vermell), vidres, sostre i la seva ombra.
//    La fase de les places s'ancora a llavors del món (cel·les de Voronoi): on dues cel·les es toquen, hi queda
//    una plaça buida, com en un aparcament de debò. De lluny, els cotxes es fonen en una textura mitjana.
//  · piscines reals amb càustiques que es mouen a poc a poc i espurnes de sol, filtrades per la mida del píxel;
//  · el verd del matí: al sol, verd tendre i lluminós; a l'ombra dels núvols, fresc i blavós (mai gris);
//  · teula, rajola i asfalt ancorats al món que s'esvaeixen abans de ser més petits que el píxel.
// Res inventat fora dels aparcaments i les piscines.
export default {
  id: 'dissabte-mati',
  name: 'Dissabte al matí',
  sub: 'Les deu, sol net, cotxes aparcats i piscines que espurnegen',
  ui: 'light',
  bg: '#e3e8ea',
  sun: [122, 42, '#fff2de', 1.35],
  amb: ['#a3b8da', 0.56],
  shadow: 1,
  clouds: 0.8,
  animate: true,
  cls: {
    base: '#9a9476',
    field: '#ada276',
    grass: '#506b3c',
    scrub: '#53663e',
    bare: '#d3c6a2',
    forest: '#30512e',
    res: '#7d8865',
    ind: '#bdbab1',
    edu: '#aaa68a',
    cem: '#6c7b53',
    golf: '#527a3f',
    park: '#4f6d3c',
    sport: '#bdb9a4',
    track: '#cf9a82',
    water: '#5da2ad'
  },
  under: '#2c4527',
  grain: 0.6,
  hill: 1.15,
  ao: 0.66,
  tree: { on: 1, a: '#1a3424', b: '#3b6532', c: '#7c9c52', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#676c73',
    sidewalk: '#d5d1c8',
    marking: '#f4f3ee',
    parking: '#6f747b',
    parkingdirt: '#bdb093',
    pool: '#3a9fb0',
    poolrim: '#e6e0d3',
    path: '#d9cca8',
    footway: '#dcd5c6',
    cycleway: '#c08f78',
    track: '#cfbf98',
    plaza: '#ddd5c4',
    rail: '#9c958a',
    railtrack: '#625d56',
    water: '#55a6b6',
    pitch: '#5f9a48',
    pitchhard: '#86a7c2',
    pitchclay: '#cc9c80',
    pitchline: '#f2f3ee',
  },
  lamps: [0, '#ffb060'],
  roof: ['#a96f58', '#cbc6bc', '#d6d2c9', '#bfc3c7', '#d3cfc6'],
  roofVar: 0.11,
  wall: '#e2d5c2',
  wallMix: 0.22,
  colors: [
    '#6f747b', // 0 asfalt de l'aparcament (ha de ser el mateix que roles.parking): per il·luminar els cotxes
    '#bdb093', // 1 aparcament de terra (roles.parkingdirt)
    '#9cc0f0', // 2 cel que omple les ombres
    '#fff1dc', // 3 sol del matí
    '#e6f2ee', // 4 càustiques i espurnes
    '#2c7f95', // 5 fons de la piscina a l'ombra
    '#c8e79a', // 6 verd tendre al sol
    '#3d8c78', // 7 verd fresc sota el núvol
  ],
  // 0 ocupació · 1 càustiques · 2 espurnes · 3 cel a l'ombra · 4 verd viu · 5 ombra de núvol · 6 lluïssor
  params: [1.0, 1.0, 1.0, 0.35, 0.5, 1.0, 0.06],
  post: { exposure: 0.88, contrast: 0.36, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// ---------------- cotxes aparcats ----------------
bool pkId(int i) { return i == 44 || i == 45; }
bool pk(vec2 p) { return pkId(idOf(infoAt(p))); }
// distància fins a la primera vora de l'aparcament seguint d: marxa de 1,25 m (els passadissos són estrets
// i a l'altra banda hi torna a haver aparcament) i bisecció de 4 passos dins l'últim tram; R si no n'hi ha
float pkEdge(vec2 p, vec2 d, float R) {
  float lo = 0., hi = R; bool found = false;
  for (int i = 1; i <= 8; i++) {
    float x = min(float(i) * 1.25, R);
    if (!pk(p + d * x)) { hi = x; found = true; break; }
    lo = x;
    if (x >= R) break;
  }
  if (!found) return R;
  for (int i = 0; i < 4; i++) { float m = (lo + hi) * .5; if (pk(p + d * m)) lo = m; else hi = m; }
  return (lo + hi) * .5;
}
// llavors del món gairebé regulars (22 m): xy = llavor més propera, z = marge fins a la frontera de la cel·la
const float G = 22.;
vec3 seedOf(vec2 p) {
  vec2 b = floor(p / G);
  float d1 = 1e9, d2 = 1e9; vec2 s1 = vec2(0.), s2 = vec2(0.);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 s = (c + .5 + (h22(c * 1.31 + .7) - .5) * .55) * G;
    float d = dot(p - s, p - s);
    if (d < d1) { d2 = d1; s2 = s1; d1 = d; s1 = s; } else if (d < d2) { d2 = d; s2 = s; }
  }
  return vec3(s1, dot(p - (s1 + s2) * .5, normalize(s1 - s2)));
}
float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

// colors de cotxe reals (albedo sRGB): blanc, plata, gris, negre, blau fosc, vermell, blau, beix, verd fosc, granat
vec3 carColor(float h) {
  if (h < .24) return vec3(.86, .87, .86);
  if (h < .41) return vec3(.66, .68, .70);
  if (h < .54) return vec3(.42, .44, .46);
  if (h < .72) return vec3(.075, .08, .09);
  if (h < .80) return vec3(.13, .19, .32);
  if (h < .86) return vec3(.56, .12, .11);
  if (h < .91) return vec3(.30, .42, .58);
  if (h < .95) return vec3(.55, .50, .42);
  if (h < .98) return vec3(.17, .25, .21);
  return vec3(.36, .12, .14);
}

// geometria d'una filera: tot el que cal per avaluar un cotxe a qualsevol punt proper
struct Row { vec2 t, n, S; float u, W, mode; bool ok; };
// mode 0: franja estreta (en línia), 1: una filera centrada, 2: filera des de la vora propera
Row rowAt(vec2 w) {
  Row R; R.ok = false; R.t = vec2(1., 0.); R.n = vec2(0., 1.); R.S = vec2(0.); R.u = 0.; R.W = 0.; R.mode = 2.;
  // 1) eix aproximat: anell de 8 mostres (la vora queda cap on les mostres surten de l'aparcament)
  vec2 Sx = vec2(0.), M = vec2(0.); float nOut = 0., r = 3.4;
  for (int k = 0; k < 2; k++) {
    for (int i = 0; i < 8; i++) {
      float a = (float(i) + .5) * .785398;
      vec2 d = vec2(cos(a), sin(a));
      if (!pk(w + d * r)) { Sx += vec2(cos(2. * a), sin(2. * a)); M += d; nOut += 1.; }
    }
    if (nOut > 0.) break;
    r = 6.4;
  }
  if (nOut < .5 || nOut > 7.5) return R;
  // vora a un sol costat: el primer moment apunta cap a fora; franja estreta (vores a banda i banda): l'eix doblat
  vec2 n0;
  if (dot(M, M) > .6) n0 = normalize(M);
  else {
    if (dot(Sx, Sx) < .02) return R;
    float ph = .5 * atan(Sx.y, Sx.x);
    n0 = vec2(cos(ph), sin(ph));
    if (dot(M, n0) < 0.) n0 = -n0;
  }
  vec2 t0 = vec2(-n0.y, n0.x);
  // 2) distància a la vora propera i a l'oposada
  float Rr = r * 1.3 + .6;
  float d0 = pkEdge(w, n0, Rr);
  if (d0 > Rr - .05) return R;
  float d1 = pkEdge(w, -n0, 9.);
  // 3) direcció fina de la vora: vista des de dos punts a ±5.5 m al llarg de la franja
  float L = 5.5, RA = Rr + 3.;
  vec2 pA = w + t0 * L, pB = w - t0 * L;
  bool okA = pk(pA), okB = pk(pB);
  float dA = okA ? pkEdge(pA, n0, RA) : RA;
  float dB = okB ? pkEdge(pB, n0, RA) : RA;
  // només on la vora és recta i continua a banda i banda (fora de cantonades i puntes de franja):
  // si no, la plaça es queda buida abans que dibuixar un cotxe mal orientat
  if (!okA || !okB || dA > RA - .1 || dB > RA - .1) return R;
  if (abs(d0 - (dA + dB) * .5) > .35 + uMpp) return R;
  vec2 t = normalize((pA + n0 * dA) - (pB + n0 * dB));
  if (t.x < 0. || (t.x == 0. && t.y < 0.)) t = -t;          // sentit canònic
  vec2 n = vec2(-t.y, t.x); if (dot(n, n0) < 0.) n = -n;     // cap a la vora propera
  R.t = t; R.n = n;
  R.u = d0 * dot(n0, n);
  R.W = d1 < 8.9 ? d0 + d1 : 99.;
  R.mode = R.W < 3.9 ? 0. : (R.W < 8.6 ? 1. : 2.);
  R.S = seedOf(w).xy;
  R.ok = true;
  return R;
}
// cotxe a la posició (u, s): u = distància a la vora, s = coordenada al llarg relativa a la llavor
// retorna sdf del cos; omple color, habitacle i orientació
// cen = desplaçament fins al centre del cotxe (al llarg de t, cap a la vora n), per comprovar-ne la cel·la
float carAt(Row R, float u, float s, out vec3 col, out float sdCab, out float yl, out float glass, out vec2 cen, out float hl) {
  col = vec3(0.); sdCab = 9.; yl = 0.; glass = 0.; cen = vec2(0.); hl = 0.;
  float P = R.mode < .5 ? 5.9 : 2.5;
  float idx = floor(s / P);
  float x = (fract(s / P) - .5) * P;
  vec2 nc = vec2(-R.t.y, R.t.x);
  float side = R.mode > 1.5 ? (dot(R.n, nc) > 0. ? 1. : 2.) : 0.;
  vec2 key = vec2(idx, side) + R.S * .0173;
  float h0 = h12(key), h1 = h12(key + 7.1), h2 = h12(key + 13.7), h3 = h12(key + 21.3);
  // ocupació: un dissabte al matí, zones plenes i zones mig buides
  float occ = mix(.62, .97, vnoise(R.S / 90. + 3.)) * uP[0];
  if (h0 > occ) return 9.;
  float len = 4.05 + .75 * h1;                   // llargada del cotxe
  float wid = 1.72 + .2 * h2;
  // centre del cotxe dins la plaça i a través de la franja
  float uc;
  if (R.mode < .5) { uc = R.W * .5; }
  else if (R.mode < 1.5) { uc = R.W * .5 + (h3 - .5) * max(R.W - len - .7, 0.); }
  else uc = .45 + len * .5 + (h3 - .3) * .25;
  float xo = (h3 - .5) * .22;                    // no tots aparquen al mig de la plaça
  float yo = u - uc;
  // en línia (franja estreta): el cotxe va al llarg; si no, perpendicular a la vora
  vec2 p = R.mode < .5 ? vec2(yo, x - xo) : vec2(x - xo, yo);
  // un pèl de gir
  float a = (h2 - .5) * .05;
  p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
  float sd = sdBox(p, vec2(wid, len) * .5, .42);
  cen = vec2(xo - x, yo);
  hl = len * .5;
  float fl = h1 > .5 ? 1. : -1.;                 // de cara o de cul
  yl = p.y / (len * .5) * fl;
  col = carColor(h12(key + 31.9));
  // habitacle: més curt, desplaçat enrere
  sdCab = sdBox(p - vec2(0., -fl * len * .08), vec2(wid - .26, len * .5) * .5, .3);
  // vidres: parabrisa (davant de l'habitacle) i lluna del darrere
  float yc = (p.y * fl + len * .08) / (len * .25);   // -1..1 dins l'habitacle
  glass = smoothstep(.45, .62, yc) + (1. - smoothstep(-.82, -.66, yc)) * .8;
  glass = clamp(glass, 0., 1.);
  return sd;
}

// ---------------- piscines ----------------
// càustiques: xarxa de Voronoi (F2 - F1) amb llavors que es mouen lentament
float causticNet(vec2 p, float t) {
  vec2 b = floor(p), f = fract(p);
  float d1 = 8., d2 = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(i, j);
    vec2 h = h22(b + o);
    vec2 s = o + .5 + .36 * sin(t * (.5 + .35 * h) + 6.2832 * h);
    float d = length(s - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return d2 - d1;
}
float caustics(vec2 w, float t) {
  vec2 q = w + .45 * vec2(vnoise(w * .6 + t * .05), vnoise(w * .6 - t * .04 + 9.)) ;
  float acc = 0.;
  // dues capes, cel·les d'1,3 m i 0,8 m; línia d'amplada fixa al món, eixamplada i normalitzada sota ~1,5 px
  for (int k = 0; k < 2; k++) {
    float cs = k == 0 ? 1.3 : .8;
    float lw = .085 / cs;                         // amplada de línia (unitats de cel·la)
    float lp = 1.5 * uMpp / cs;                   // ~1,5 píxels
    float le = max(lw, lp);
    float e = causticNet(q / cs + float(k) * 17.3, t * (k == 0 ? 1. : 1.4));
    float line = exp(-e * e / (le * le)) * (lw / le);
    // de lluny, la xarxa es fon en el seu valor mitjà
    float mean = lw * 2.2;
    acc += mix(line, mean, smoothstep(.18, .45, lp)) * (k == 0 ? .65 : .45);
  }
  return acc;
}
// espurnes de sol: taques gaussianes d'uns 20 cm en una graella del món, que s'encenen i s'apaguen lentament.
// Radi eixamplat amb el píxel i energia conservada; quan una espurna faria menys de ~2 píxels es fon en la seva
// lluïssor mitjana (de lluny, un llustre uniforme: mai parpelleig)
float glints(vec2 w, float t) {
  float cs = .7;
  float r0 = .1;
  float mean = 6.2832 * r0 * r0 / (cs * cs) * .25;
  float kf = smoothstep(.05, .1, uMpp);           // 2 r0 = 2 px a uMpp = 0,1
  if (kf >= 1.) return mean;
  vec2 b = floor(w / cs - .5);
  float r = max(r0, uMpp * 1.2), en = r0 * r0 / (r * r);
  float g = 0.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 h = h22(c + 3.7);
    vec2 ctr = (c + .2 + .6 * h) * cs;
    float life = pow(max(0., sin(t * (.45 + .4 * h.x) + h.y * 6.2832)), 6.);
    vec2 d = w - ctr;
    g += exp(-dot(d, d) / (2. * r * r)) * life;
  }
  return mix(g * en, mean, kf);
}

vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  float hq = floor(inf.g * 255. + .5);

  // ---- detall de material (ancorat al món, s'esvaeix abans de ser més petit que el píxel) ----
  // a les cobertes, w és el terra sota el píxel i llisca amb la càmera: la posició real és més a prop del centre
  float camH = uView.w / tan(radians(13.));
  vec2 wr = bld ? uView.xy + (w - uView.xy) * (1. - hObj / camH) : w;
  if (id == 80 && uMpp < 2.5) {
    float fT = 1. - smoothstep(.1, .5, uMpp);
    vec2 tq = wr * vec2(3.8, 2.6);
    float tt = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(0., .5, abs(fract(tq.x) - .5));
    float m = vnoise(wr * .8 + hq) * .6 + vnoise(wr * 3.) * .4;
    c *= 1. + (m - .5) * .14 + (tt * .1 - ridge * .05) * fT;
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    float fT = 1. - smoothstep(.05, .28, uMpp);
    vec2 tq = abs(fract(wr / .5) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float m = vnoise(wr * .35 + hq) * .6 + vnoise(wr * 1.9) * .4;
    c *= (1. - .05 * joint) * (1. + (m - .5) * .08);
  } else if (id == 83 && uMpp < 2.) {
    c *= 1. + sin(wr.y * 25.13) * .035 * (1. - smoothstep(.07, .35, uMpp));
  } else if ((isRoad(id) || id == 45) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .09 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- llum: sol, ombra i núvols ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float lit = smoothstep(.08, .92, bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35));
  float cl = cloudCover(w) * uCloud;              // on passa un núvol (ja hi ha tret el sol directe)
  float shade = 1. - lit;
  float dens = texture2D(tFx, texUV(w)).r;
  bool green = isGreen(id) || dens > .5;

  // ombres plenes de cel: blau clar, conservant el valor (mai gris)
  vec3 sky = uC[2] / max(lumOf(uC[2]), .01);
  float kS = bld ? .1 : (isTree(id) || green ? .14 : .2);
  c = mix(c, c * mix(vec3(1.), sky, kS) * 1.04, shade * uP[3] * 1.4);

  // el verd del matí: tendre i lluminós al sol, fresc i blavós a l'ombra dels núvols
  if (green) {
    float L = lumOf(c);
    vec3 sat = mix(vec3(L), c, 1.07);
    vec3 young = uC[6] / max(lumOf(uC[6]), .01);
    vec3 cool = uC[7] / max(lumOf(uC[7]), .01);
    float sunK = lit * (1. - cl);
    c = mix(c, sat * mix(vec3(1.), young, .08), sunK * uP[4]);
    c = mix(c, mix(vec3(L), c, 1.1) * mix(vec3(1.), cool, .18), max(cl, shade * .6) * uP[4] * .7);
  }
  // ombra del núvol: més definida i més freda (la llum del cel hi mana)
  float clS = smoothstep(.2, .62, cl);
  c *= mix(vec3(1.), vec3(.8, .86, .97), clS * uP[5]);
  // i al sol, entre núvols, la llum és més rica: una mica més de color
  c = mix(c, mix(vec3(lumOf(c)), c, 1.06) * vec3(1.02, 1.01, .985), lit * (1. - clS) * .8);

  // ---- cotxes ----
  if (pkId(id)) {
    vec3 pkA = id == 44 ? uC[0] : uC[1];
    vec3 illum = c / max(pkA, vec3(.04));          // la llum que rep l'asfalt aquí (el cotxe la comparteix)
    float near = 1. - smoothstep(.95, 1.7, uMpp);
    vec3 avgCar = vec3(.5, .51, .52);
    // de lluny: textura mitjana de cotxes, estable (soroll de baixa freqüència filtrat)
    float vf = mix(vnoise(w / 7.) , .5, smoothstep(1.5, 5., uMpp));
    vec3 farC = mix(c, avgCar * illum, .32 * uP[0] * (.6 + .8 * vf));
    if (near > 0.) {
      Row R = rowAt(w);
      vec3 nearC = c;
      if (R.ok) {
        float aa = max(uMpp * .75, .025);
        float s = dot(w - R.S, R.t);               // coordenada al llarg de la franja, des de la llavor
        vec3 col; float sdCab, yl, gl, hl; vec2 cen;
        float sd = carAt(R, R.u, s, col, sdCab, yl, gl, cen, hl);
        float cover = 0.;
        if (sd < .5) {
          // el cotxe ha de quedar sencer dins la cel·la de la seva llavor (si no, plaça buida)
          vec2 Cw = w + R.t * cen.x + R.n * cen.y;
          vec3 sc = seedOf(Cw);
          // i el cotxe sencer ha de caure sobre l'aparcament (morro i cua): si l'estimació de la franja falla, no hi és
          vec2 ax = R.mode < .5 ? R.t : R.n;
          vec2 ay = vec2(-ax.y, ax.x) * .8;
          bool inside = pk(Cw) && pk(Cw + ax * (hl - .25) + ay) && pk(Cw + ax * (hl - .25) - ay)
                     && pk(Cw - ax * (hl - .25) + ay) && pk(Cw - ax * (hl - .25) - ay);
          if (inside && length(sc.xy - R.S) < .5 && sc.z > 2.7) cover = 1. - smoothstep(-aa, aa, sd);
          else sd = 9.;
        }
        // ombra del cotxe: el mateix cotxe avaluat al punt d'on ve la llum (1,1 m d'alçada mitjana)
        vec2 off = -uShadowW * 1.15;
        float uS = R.u - dot(off, R.n), sS = s + dot(off, R.t);
        vec3 cS; float a1, a2, a3, a4; vec2 cenS;
        float sdS = carAt(R, uS, sS, cS, a1, a2, a3, cenS, a4);
        float shc = 0.;
        if (sdS < .6) {
          vec3 scS = seedOf(w + off + R.t * cenS.x + R.n * cenS.y);
          if (length(scS.xy - R.S) < .5 && scS.z > 2.7) shc = 1. - smoothstep(-.25 - aa, .3 + aa, sdS);
        }
        // contacte: una mica d'oclusió al voltant del cotxe
        float ao = (1. - smoothstep(0., .55, sd)) * .35 * (1. - cover);
        vec3 ambSh = mix(vec3(.5, .55, .66), vec3(1.), shade);
        nearC = c * mix(vec3(1.), ambSh, shc * lit * .85) * (1. - ao * (cover > 0. ? 1. : (1. - smoothstep(1., 1.7, uMpp))));
        if (cover > 0.) {
          // carrosseria al sol: sostre i capó una mica més clars, vores més fosques (forma arrodonida)
          float edge = smoothstep(-.35, 0., sd);
          float cab = 1. - smoothstep(-aa, aa, sdCab);
          float det = 1. - smoothstep(.12, .45, uMpp);
          vec3 body = col * (1. - .28 * edge);
          body *= 1. + .1 * cab * det;
          // vidre: fosc, amb el reflex del cel
          vec3 glassC = mix(vec3(.08, .1, .13), vec3(.28, .36, .5), .35 + .3 * smoothstep(-.3, .3, yl));
          body = mix(body, glassC, gl * cab * det * .95);
          vec3 carLit = body * illum;
          // reflex del sol sobre el sostre (suau, gran: no espurneja)
          carLit += uC[3] * .1 * lit * cab * (1. - gl) * (.4 + .6 * col.g) * det;
          nearC = mix(nearC, carLit, cover);
        }
      }
      c = mix(farC, nearC, near);
    } else c = farC;
  }

  // ---- piscines ----
  if (id == 43) {
    float t = uTime;
    vec3 deep = uC[5];
    c = mix(c, c * mix(vec3(1.), deep / max(lumOf(deep), .01) * .9, .18), shade);
    float sunK = (.25 + .75 * lit) * (1. - .6 * cl);
    float k = caustics(w, t) * uP[1];
    c += uC[4] * k * .45 * sunK;
    c += uC[4] * glints(w, t) * 1.2 * uP[2] * lit * (1. - cl);
  }

  // ---- lluïssor suau del que brilla al sol (mipmaps: ampla, no parpelleja) ----
  float g1 = textureLod(tInfo, uv, clamp(log2(30. / uMpp), 0., 10.)).b;
  c += uC[3] * g1 * g1 * uP[6] * (1. - cl * .7);

  // ---- gradat del matí: ombres netes una mica fredes, altes llums blanques càlides i comprimides ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.975, .995, 1.035), c * vec3(1.025, 1.005, .975), smoothstep(.2, .8, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .8) c *= (.8 + .19 * (1. - exp(-(mx - .8) / .19))) / mx;
  return c;
}`,
  },
};
