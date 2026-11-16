// Tardor: una tarda de mitjan novembre. Sol baix i ambre pel sud-oest (≈15:45), ombres llargues i nítides, aire net.
// Les capçades reals (les mateixes que dibuixa l'escena) es reconstrueixen a la passada pròpia per saber de quin
// arbre és cada píxel: a cada capçada se li tria una espècie plausible segons el context real
// (densitat d'arbres i de construcció, altitud): carrers de plàtans ocres, til·lers i lledoners grocs, algun liquidàmbar,
// roures rovellats en clapes del bosc, i pins i alzines que es queden verd fosc. Sota els arbres caducs, fulla caiguda
// a la gespa i a les voreres. De lluny, la barreja es fon en un tapís de tardor ancorat al món (mai cel·les ni parpelleig).
// Les capçades de l'escena són verd oliva d'un sol to: el render dóna "llum × to"; aquí es canvia el to per l'espècie.
export default {
  id: 'tardor',
  name: 'Tardor',
  sub: 'Tarda de novembre: plàtans d\'ocre, fulla al terra i sol d\'ambre',
  ui: 'light',
  bg: '#e6e0d6',
  sun: [226, 15, '#ffd4a6', 2.2],
  amb: ['#8e9bbd', 0.62],
  shadow: 1,
  clouds: 0.22,
  cls: {
    base: '#b9ab88',
    field: '#b49a72',
    grass: '#86a056',
    scrub: '#7b8251',
    bare: '#c3ad8c',
    forest: '#46583a',
    res: '#98a074',
    ind: '#b9b4aa',
    edu: '#c0b197',
    cem: '#999b78',
    golf: '#7ea353',
    park: '#7f9c55',
    sport: '#b9b09c',
    track: '#c08c75',
    water: '#55838e'
  },
  under: '#4a4b35',
  grain: 0.8,
  hill: 1.15,
  ao: 0.7,
  // un sol to oliva (només canvia el valor): la passada pròpia hi posa el color de cada espècie
  tree: { on: 1, a: '#3c4630', b: '#56633f', c: '#66744b', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5f646b',
    sidewalk: '#d2c9bb',
    marking: '#eeebe4',
    parking: '#6a6e74',
    pool: '#3f96a2',
    poolrim: '#e2dacc',
    path: '#cdb994',
    footway: '#d9cdb8',
    track: '#c4ae88',
    plaza: '#d7cab4',
    rail: '#948b80',
    railtrack: '#5b5650',
    water: '#4f8796',
    pitch: '#6f9a4f',
    pitchhard: '#8399b0',
    pitchclay: '#be8f78',
    parkingdirt: '#c2ae8c'
  },
  roof: ['#bb9481', '#d9d2c8', '#e5e0d7', '#cfd2d4', '#e6e2da'],
  roofVar: 0.11,
  wall: '#d2c3b0',
  wallMix: 0.2,
  colors: [
    '#3a5434', // 0 pi i alzina (perennes foscos)
    '#55643d', // 1 perennes clars (olivera, xiprer, llorer)
    '#a48d55', // 2 plàtan: ocre torrat
    '#ad9a52', // 3 til·ler, lledoner, ginkgo: groc
    '#7a5c42', // 4 roure: rovell apagat
    '#864a38', // 5 liquidàmbar: vermell profund (rar)
    '#7f9046', // 6 fulla que encara no ha girat
    '#9c7445', // 7 fullaraca
    '#56633f', // 8 to de referència de les capçades de l'escena (= tree.b)
    '#6f8bc9', // 9 blau del cel a l'ombra del relleu
  ],
  // 0 força de la tardor · 1 fullaraca · 2 ombra del relleu · 3 calidesa del sol · 4 mida de cel·la dels arbres (3.3 × tree.scale)
  params: [1.0, 1.0, 0.85, 1.0, 3.3],
  post: { exposure: 1.22, contrast: 0.3, sat: 1.0, vignette: 0.22 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 lin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }
// soroll de valor amb el filtre de la petjada del píxel: s'apaga cap a .5 quan la freqüència supera el píxel
float nf(vec2 p, float f) { return mix(.5, vnoise(p * f), 1. - smoothstep(.2, .55, uMpp * f)); }

// la mateixa capçada que dibuixa l'escena (shaders.js, crown): quina cel·la guanya en aquest punt
float crownOf(vec2 p, float CELL, out vec2 cell, out vec2 ctr, out float seed, out float rim) {
  p += treeWarp(p); // la mateixa deformació que l'escena
  vec2 b = floor(p / CELL - .5);
  float best = 0.; cell = vec2(0.); ctr = p; seed = 0.; rim = 1.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 hh = h22(c);
    vec2 cc = (c + .25 + .5 * hh) * CELL;
    float sd = h12(c + 1.1);
    if (sd * .98 + .01 > texture2D(tFx, texUV(cc)).r) continue;
    float r = CELL * (.34 + .42 * hh.x);
    vec2 rel = p - cc;
    float q = dot(rel, rel) / (r * r);
    q *= .78 + .5 * vnoise(rel * 1.6 + sd * 31.);
    if (q < 1.) {
      float h = r * 2. + r * 1.3 * sqrt(1. - q);
      if (h > best) { best = h; cell = c; ctr = cc; seed = sd; rim = q; }
    }
  }
  return best;
}

// pesos de les espècies segons el context real, tot ancorat al món (mai mipmaps de pantalla: una capçada no canvia
// d'espècie quan la càmera es mou). A = (pi/alzina, perenne clar, plàtan), B = (groc, roure, liquidàmbar).
// Context: mitjana de ~130 m de la densitat d'arbres (bosc) i de l'oclusió dels edificis (ciutat).
void speciesW(vec2 p, out vec3 wA, out vec3 wB) {
  vec4 k = textureLod(tFx, texUV(p), 5.);
  float urb = clamp(k.b * 3., 0., 1.);
  // fora de la trama urbana (cap edifici a prop) és bosc o arbrat de camp, sigui dens o clar
  float F = 1. - smoothstep(.04, .2, urb);
  float town = smoothstep(.25, .7, urb);
  float g1 = vnoise(p / 46. + 3.1), g2 = vnoise(p / 130. + 8.7), g3 = vnoise(p / 75. + 1.9);
  float plane = smoothstep(.28, .72, g1);
  // nucli: sobretot plàtans; alguns trams de til·lers o lledoners; pocs perennes
  vec3 uA = mix(vec3(.30, .16, .14), vec3(.12, .08, .56), plane);
  vec3 uB = mix(vec3(.28, .06, .04), vec3(.17, .03, .05), plane);
  // urbanitzacions de cases: pins, alzines i xiprers dominen, amb caducs barrejats
  vec3 rA = vec3(.40, .20, .14), rB = vec3(.15, .06, .05);
  vec3 tA = mix(rA, uA, town), tB = mix(rB, uB, town);
  // bosc de Collserola: pi i alzina; roures rovellats a clapes; algun pollancre groc
  float oak = smoothstep(.55, .78, g2);
  vec3 fA = vec3(.74, .12, 0.), fB = vec3(.01 + .03 * g3, .015 + .26 * oak, .0);
  vec3 A = mix(tA, fA, F), B = mix(tB, fB, F);
  float s = A.x + A.y + A.z + B.x + B.y + B.z;
  wA = A / s; wB = B / s;
}
vec3 meanCol(vec3 wA, vec3 wB) {
  return wA.x * lin(uC[0]) + wA.y * lin(uC[1]) + wA.z * lin(uC[2]) + wB.x * lin(uC[3]) + wB.y * lin(uC[4]) + wB.z * lin(uC[5]);
}
// tria suau: cada classe ocupa un tram [a, b) de u; s = amplada de la transició (0 = tria dura, per capçada)
float band(float u, float a, float b, float s) { return s <= 0. ? step(a, u) * step(u, b) : smoothstep(a - s, a + s, u) - smoothstep(b - s, b + s, u); }
vec3 pickCol(float u, vec3 wA, vec3 wB, float s, out float dec) {
  float a0 = 0., a1 = wA.x, a2 = a1 + wA.y, a3 = a2 + wA.z, a4 = a3 + wB.x, a5 = a4 + wB.y;
  float e = band(u, -1., a1, s), o = band(u, a1, a2, s);
  dec = 1. - e - o;
  return e * lin(uC[0]) + o * lin(uC[1]) + band(u, a2, a3, s) * lin(uC[2]) + band(u, a3, a4, s) * lin(uC[3])
       + band(u, a4, a5, s) * lin(uC[4]) + band(u, a5, 2., s) * lin(uC[5]);
}

// ombra del relleu, més barata que reliefShadow: els passos curts amb l'alçada interpolada (vora neta),
// els llargs amb un sol texel (l'error queda dins la transició suau); primer dues mirades llargues: si el terreny
// cap al sol queda molt per sota, no cal el raig (el pla de la ciutat)
float elevN(vec2 w) { return hgt(ivec2(texUV(w) * uHeightPx)); }
float reliefSh(vec2 w, float e0) {
  float a = elevN(w - uShadowW * 70.) - (e0 + 70.);
  float b = elevN(w - uShadowW * 190.) - (e0 + 190.);
  if (max(a, b) < -45.) return 1.;
  float d = max(a, b);
  float s = 4.;
  for (int i = 0; i < 3; i++) { d = max(d, elevAt(w - uShadowW * s) - (e0 + s)); s *= 2.2; }
  for (int i = 0; i < 4; i++) { d = max(d, elevN(w - uShadowW * s) - (e0 + s)); s *= 1.8; }
  return 1. - smoothstep(-2., 6., d);
}

vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;                 // escena il·luminada, lineal
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  vec4 fx = texture2D(tFx, texUV(w));

  float e0 = elevAt(w);

  // ---- les capçades canvien de color ----
  vec3 ref = lin(uC[8]);
  float farT = uMpp > 2. * uP[4] / 3.3 ? 1. : 0.;  // l'escena ja no dibuixa capçades soltes
  float cov = isTree(id) ? 1. : farT * smoothstep(.05, .7, fx.r) * .95;
  vec3 wA, wB;
  speciesW(w, wA, wB);
  if (cov > 0.) {
    // clapes de grups d'arbres (≈11 m) ancorades al món, amb vores suaus: és el que es veu de lluny
    float n = vnoise(w / 11. + 4.2) * .7 + vnoise(w / 27. + 9.1) * .3;
    float dP;
    vec3 alb = pickCol(smoothstep(.18, .82, n), wA, wB, .06, dP);
    alb = mix(alb, meanCol(wA, wB), smoothstep(.12, .4, uMpp / 11.));   // clapes de menys de ~3 px: la mitjana
    float kC = smoothstep(1.1, 1.9, uMpp);          // capçada a capçada fins que fan ~2 px
    if (isTree(id) && kC < 1.) {
      vec2 cell, ctr; float seed, rim;
      float hc = crownOf(w, uP[4], cell, ctr, seed, rim);
      if (hc > 0.) {
        vec3 cA, cB;
        speciesW(ctr, cA, cB);                       // context al centre: tota la capçada tria igual
        float dec;
        float uc = mix(h12(cell + 7.7), smoothstep(.18, .82, vnoise(ctr / 11. + 4.2) * .7 + vnoise(ctr / 27. + 9.1) * .3), .68);
        vec3 cc = pickCol(uc, cA, cB, 0., dec);
        // cada arbre va al seu ritme: n'hi ha que encara guarden verd, a clapes dins la capçada
        float late = h12(cell + 5.3);
        late = (.2 + .8 * late * late) * .8 * dec;
        float blot = nf(w - ctr + seed * 17., .7) * .6 + nf(w + seed * 9., 2.1) * .4;
        cc = mix(cc, lin(uC[6]), late * smoothstep(.35, .7, blot));
        // i una mica de variació de to i valor d'arbre a arbre
        cc *= .9 + .2 * h12(cell + 2.9);
        cc = mix(cc, cc * vec3(1.06, .98, .9), dec * (h12(cell + 4.1) - .5) * .8);
        alb = mix(cc, alb, kC);
      }
    }
    alb = mix(vec3(dot(alb, vec3(.2126, .7152, .0722))), alb, .88);   // el sol d'ambre ja hi posa color: albedos sobris
    vec3 ratio = mix(vec3(1.), alb / ref, uP[0]);
    L *= mix(vec3(1.), ratio, cov);
  }

  // ---- fullaraca: sota els caducs, a la gespa, als parcs i a les voreres ----
  bool ground = !bld && !isTree(id) && !isWater(id) && id != 41 && id != 49 && id != 38 && id != 39;
  if (ground && fx.r > .02) {
    float decShare = wA.z + wB.x + wB.y + wB.z;
    float rec = (id == 3 || id == 11 || id == 12 || id == 7 || id == 10) ? .9 :
                (id == 37 || id == 35 || id == 50 || id == 33 || id == 36) ? .7 :
                (id == 44 || id == 34 || id == 45) ? .45 : (id == 40 ? .18 : .5);
    float under = smoothstep(.04, .55, fx.r);
    float m = nf(w, .45) * .45 + nf(w, 1.7) * .35 + nf(w, 5.) * .2;
    float a = under * mix(.25, 1., decShare) * rec * smoothstep(.4, .72, m + under * .2) * uP[1];
    vec3 lc = mix(lin(uC[7]), lin(uC[4]), nf(w + 31., .9)) * (.85 + .3 * nf(w, 3.3));
    lc = mix(lc, lin(uC[3]), .2 + .35 * nf(w + 7., .6));
    float Lg = lumOf(L);
    vec3 leaf = lc * (Lg / max(lumOf(lc), 1e-3)) * (isPaved(id) ? .86 : 1.02);
    L = mix(L, leaf, clamp(a, 0., .85));
  }

  // ---- llum: el sol baix, l'ombra llarga del relleu ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35);
  float lit = smoothstep(.08, .92, litRaw);
  float rs = 1.;
  if (lit > .01) rs = reliefSh(w, e0 + hObj);
  // el relleu treu el sol directe: queda la llum blava del cel (mateixa proporció que les ombres de l'escena)
  vec3 skyK = mix(vec3(.24, .34, .62), lin(uC[9]) * .9, .25);
  L *= mix(vec3(1.), skyK, (1. - rs) * lit * uP[2]);
  lit *= rs;

  vec3 c = tone(L);

  // ---- gradat: ambre al sol, blau net a l'ombra, aire transparent ----
  float L0 = lumOf(c);
  bool green = isGreenGround(id);
  // sol: una mica més d'ambre a les superfícies altes i les capçades (la llum rasant hi toca primer)
  float up = (bld ? .5 : 0.) + (isTree(id) ? .45 : 0.) + smoothstep(2., 20., hObj) * .3;
  c = mix(c, c * vec3(1.04, 1.0, .94), lit * (.15 + up * .6) * uP[3]);
  // ombra: transparent, mai fang ni blau marí; el blau del cel ja hi és: aquí se'n treu una mica de saturació
  float Ls = lumOf(c);
  c = mix(c, mix(vec3(Ls), c, .86) * vec3(.985, 1., 1.035) * 1.05 + vec3(.004, .005, .01), (1. - lit) * (green ? .4 : 1.));
  // corba: negres nets, llums càlides comprimides
  c = mix(c * vec3(.98, .99, 1.02), c * vec3(1.03, 1., .96), smoothstep(.25, .85, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .8) c *= (.8 + .18 * (1. - exp(-(mx - .8) / .18))) / mx;
  return c;
}`,
  },
};
