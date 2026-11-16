// Arbres en flor: un matí de principis d'abril, cap a les nou. Sol net i suau de llevant (≈106°, 28°), cel de primavera
// clar que omple les ombres d'una llum fresca. Les capçades reals de l'escena es reconstrueixen a la passada pròpia
// (la mateixa funció que les dibuixa) i a cada una se li tria un estat plausible segons el context real:
// - als carrers i jardins, una fracció d'arbres en flor (pruneres i cirerers blancs, rosa pàl·lid, algun arbre de Judes),
//   agrupats per trams de carrer; els plàtans tot just treuen fulla (gris verdós) i els caducs, fulla nova groguenca;
// - al bosc, mai flors: pins i alzines foscos, alzines amb la borra daurada dels aments i roures amb el primer verd.
// Sota els arbres en flor, una pols de pètals a la gespa i a les voreres. De lluny, la floració es fon en clapes suaus
// ancorades al món (res de punts brillants que parpellegin).
export default {
  id: 'arbres-en-flor',
  name: 'Arbres en flor',
  sub: 'Matí d\'abril: pruneres blanques, fulla nova i llum neta de llevant',
  ui: 'light',
  bg: '#e8ebe8',
  sun: [106, 28, '#fff3e2', 1.75],
  amb: ['#a3b8dc', 0.72],
  shadow: 0.92,
  clouds: 0.18,
  cls: {
    base: '#bdb79a',
    field: '#a3ad6c',
    grass: '#7b9e57',
    scrub: '#83955a',
    bare: '#c4bea0',
    forest: '#4d6a3e',
    res: '#9aab7c',
    ind: '#bcbab3',
    edu: '#c3bca6',
    cem: '#9daa80',
    golf: '#7caa52',
    park: '#7a9c55',
    sport: '#bbb8a6',
    track: '#c99a88',
    water: '#5f98a4'
  },
  under: '#465a36',
  grain: 0.75,
  hill: 1.05,
  ao: 0.68,
  // un sol to (només canvia el valor): la passada pròpia hi posa l'estat de cada arbre
  tree: { on: 1, a: '#3c4a31', b: '#566a42', c: '#677a4f', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#6a7078',
    sidewalk: '#d6d1c8',
    marking: '#f2f1ec',
    parking: '#6e737a',
    pool: '#47a7b4',
    poolrim: '#e3ddd2',
    path: '#d5c7a6',
    footway: '#ddd4c3',
    track: '#cbba98',
    plaza: '#dcd3c2',
    rail: '#9a9289',
    railtrack: '#5f5b55',
    water: '#5893a3',
    pitch: '#74a356',
    pitchhard: '#86a2bd',
    pitchclay: '#c69a86',
    parkingdirt: '#c9b998'
  },
  roof: ['#c2a08e', '#d6d2ca', '#e2ded7', '#d0d4d8', '#e4e1da'],
  roofVar: 0.1,
  wall: '#d4c9bb',
  wallMix: 0.2,
  colors: [
    '#3a5634', // 0 pi i alzina
    '#6e7440', // 1 alzina amb aments (borra daurada) i perennes clars
    '#7d9650', // 2 fulla nova (caducs, roures)
    '#86995e', // 3 plàtan que tot just brota (branca i borró)
    '#e6e2dc', // 4 flor blanca (cirerer, perera, prunera)
    '#e2bec3', // 5 flor rosa pàl·lid
    '#c58fab', // 6 arbre de Judes (rosa lila, rar)
    '#5f5246', // 7 branca entre les flors
    '#566a42', // 8 to de referència de les capçades de l'escena (= tree.b)
    '#f4ecec', // 9 pètals caiguts
  ],
  // 0 força de la primavera · 1 pètals a terra · 2 ombra del relleu · 3 aire del matí · 4 mida de cel·la dels arbres (3.3 × tree.scale)
  params: [1.0, 1.0, 0.8, 1.0, 3.3],
  post: { exposure: 1.1, contrast: 0.31, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 lin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }
// soroll de valor amb el filtre de la petjada del píxel: s'apaga cap a .5 quan la freqüència supera el píxel
float nf(vec2 p, float f) { return mix(.5, vnoise(p * f), 1. - smoothstep(.2, .55, uMpp * f)); }

// estats, en dos vec3: A = (perenne fosc, alzina amb aments, fulla nova), B = (plàtan que brota, flor blanca, flor rosa)
// context ancorat al món (mipmap de tFx de ~130 m): densitat d'arbres (bosc) i oclusió d'edificis (ciutat)
void stateW(vec2 p, out vec3 wA, out vec3 wB) {
  vec4 k = textureLod(tFx, texUV(p), 5.);
  float urb = clamp(k.b * 3., 0., 1.);
  // fora de la trama urbana (cap edifici a prop) és bosc o arbrat de camp, sigui dens o clar
  float F = 1. - smoothstep(.04, .2, urb);
  float town = smoothstep(.25, .7, urb);
  float g1 = vnoise(p / 52. + 5.3), g2 = vnoise(p / 140. + 2.2), g3 = vnoise(p / 37. + 8.4);
  // trams de carrer: plàtans (encara nus) o arbres de flor; mai tot florit
  float bloomRow = smoothstep(.55, .8, g1);
  vec3 uA = vec3(.24, .05, .34), uB = mix(vec3(.30, .03, .02), vec3(.12, .12, .10), bloomRow);
  // jardins de cases: pins i alzines, caducs amb fulla nova, alguns fruiters i pruneres en flor
  vec3 rA = vec3(.42, .10, .26), rB = vec3(.06, .04 + .06 * g3, .03 + .05 * (1. - g3));
  vec3 tA = mix(rA, uA, town), tB = mix(rB, uB, town);
  // bosc: cap flor. Alzines amb aments a clapes, roures amb el primer verd a d'altres
  float cat = smoothstep(.45, .75, g2), oak = smoothstep(.55, .8, g3);
  vec3 fA = vec3(.74, .04 + .14 * cat, .03 + .16 * oak), fB = vec3(0.);
  vec3 A = mix(tA, fA, F), B = mix(tB, fB, F);
  B.yz *= (1. - F) * (1. - F);                     // cap a dins del bosc, cap flor
  float s = A.x + A.y + A.z + B.x + B.y + B.z;
  wA = A / s; wB = B / s;
}
float band(float u, float a, float b, float s) { return s <= 0. ? step(a, u) * step(u, b) : smoothstep(a - s, a + s, u) - smoothstep(b - s, b + s, u); }
// albedo de cada estat (flor = barreja mitjana de pètals i branca, que de prop es resol)
vec3 bloomW() { return mix(lin(uC[7]), lin(uC[4]), .8); }
vec3 bloomP() { return mix(lin(uC[7]), lin(uC[5]), .8); }
// retorna l'albedo; fl = quant és flor (0..1); pk = quant és rosa
vec3 pickCol(float u, vec3 wA, vec3 wB, float s, out float fl, out float pk) {
  float a1 = wA.x, a2 = a1 + wA.y, a3 = a2 + wA.z, a4 = a3 + wB.x, a5 = a4 + wB.y;
  float bw = band(u, a4, a5, s), bp = band(u, a5, 2., s);
  fl = bw + bp; pk = bp;
  return band(u, -1., a1, s) * lin(uC[0]) + band(u, a1, a2, s) * lin(uC[1]) + band(u, a2, a3, s) * lin(uC[2])
       + band(u, a3, a4, s) * lin(uC[3]) + bw * bloomW() + bp * bloomP();
}
float patchU(vec2 p) { return smoothstep(.18, .82, vnoise(p / 12. + 4.2) * .7 + vnoise(p / 29. + 9.1) * .3); }

// la mateixa capçada que dibuixa l'escena (shaders.js, crown) i, de passada, la pols de pètals que deixen les capçades
// en flor del voltant (gaussiana ampla, d'energia fixa)
float crownScan(vec2 p, float CELL, vec3 wA, vec3 wB, out vec2 cell, out vec2 ctr, out float seed, out float rim, out float petals) {
  p += treeWarp(p); // la mateixa deformació que l'escena
  vec2 b = floor(p / CELL - .5);
  float best = 0.; cell = vec2(0.); ctr = p; seed = 0.; rim = 1.; petals = 0.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 hh = h22(c);
    vec2 cc = (c + .25 + .5 * hh) * CELL;
    float sd = h12(c + 1.1);
    if (sd * .98 + .01 > texture2D(tFx, texUV(cc)).r) continue;
    float r = CELL * (.34 + .42 * hh.x);
    vec2 rel = p - cc;
    float q0 = dot(rel, rel) / (r * r);
    float fl, pk;
    pickCol(mix(h12(c + 7.7), patchU(cc), .72), wA, wB, 0., fl, pk);
    petals += fl * exp(-q0 / 2.6);
    float q = q0 * (.78 + .5 * vnoise(rel * 1.6 + sd * 31.));
    if (q < 1.) {
      float h = r * 2. + r * 1.3 * sqrt(1. - q);
      if (h > best) { best = h; cell = c; ctr = cc; seed = sd; rim = q; }
    }
  }
  return best;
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
  vec3 ref = lin(uC[8]);

  vec3 wA, wB;
  stateW(w, wA, wB);
  float farT = uMpp > 2. * uP[4] / 3.3 ? 1. : 0.;  // l'escena ja no dibuixa capçades soltes
  float cov = isTree(id) ? 1. : farT * smoothstep(.05, .7, fx.r) * .95;
  float near = 1. - smoothstep(.45, .9, uMpp);       // capçada a capçada i pètals: només de prop
  float petals = 0.;

  // ---- les capçades: clapes de grups (de lluny) i capçada a capçada (de prop) ----
  float flP, pkP;
  // a mitja distància la flor es llegeix en clapes: més discreta que capçada a capçada (és més clara que tot)
  vec3 wB2 = wB * vec3(1., .6, .6);
  vec3 alb = pickCol(patchU(w), wA / (dot(wA, vec3(1.)) + dot(wB2, vec3(1.))), wB2 / (dot(wA, vec3(1.)) + dot(wB2, vec3(1.))), .07, flP, pkP);
  // de molt lluny les clapes es fonen en la mitjana del context
  vec3 meanA = wA.x * lin(uC[0]) + wA.y * lin(uC[1]) + wA.z * lin(uC[2]) + wB.x * lin(uC[3]) + wB.y * bloomW() + wB.z * bloomP();
  alb = mix(alb, meanA, smoothstep(.12, .4, uMpp / 12.));
  bool scan = near > 0. && (isTree(id) || (fx.r > .03 && !bld));
  if (scan) {
    vec2 cell, ctr; float seed, rim;
    float hc = crownScan(w, uP[4], wA, wB, cell, ctr, seed, rim, petals);
    if (isTree(id) && hc > 0.) {
      vec3 cA, cB;
      stateW(ctr, cA, cB);                           // context al centre: tota la capçada tria igual
      float fl, pk;
      vec3 cc = pickCol(mix(h12(cell + 7.7), patchU(ctr), .72), cA, cB, 0., fl, pk);
      // flor: pètals sobre branca, resolts de prop (soroll filtrat per la petjada); algun arbre de Judes
      if (fl > 0.) {
        vec3 pet = mix(lin(uC[4]), lin(uC[5]), pk);
        if (pk > 0. && h12(cell + 3.3) < .22) pet = lin(uC[6]);
        float m = nf(w + seed * 13., 3.2) * .55 + nf(w + seed * 7., 1.1) * .45;
        float cover = clamp(.8 + (m - .5) * 1.1 - smoothstep(.75, 1., rim) * .25, 0., 1.);
        cc = mix(lin(uC[7]), pet, cover);
        // les flors encara tenen una mica de fulla tendra a dins
        cc = mix(cc, lin(uC[2]), .12 * smoothstep(.5, .8, nf(w + seed * 5., 1.7)));
      } else {
        // fulla nova i borrons: textura de brots, més clara a la punta de les branques
        float m = nf(w + seed * 11., 2.4);
        cc *= .92 + .16 * m;
      }
      cc *= .92 + .16 * h12(cell + 2.9);
      alb = mix(alb, cc, near);
    }
  }
  if (cov > 0.) {
    alb = mix(vec3(dot(alb, vec3(.2126, .7152, .0722))), alb, .85);
    vec3 ratio = mix(vec3(1.), alb / ref, uP[0]);
    L *= mix(vec3(1.), ratio, cov);
  }

  // ---- pètals caiguts: pols blanca i rosada a la gespa i les voreres sota els arbres en flor ----
  bool ground = !bld && !isTree(id) && !isWater(id) && id != 41 && id != 49 && id != 38 && id != 39 && id != 40;
  if (ground) {
    // de lluny no hi ha capçades per escanejar: la densitat mitjana de flor del context
    float pf = mix(smoothstep(.04, .55, fx.r) * (wB.y + wB.z) * .3, petals, near);
    float rec = (id == 3 || id == 11 || id == 12 || id == 7 || id == 10) ? 1. :
                (id == 37 || id == 35 || id == 50 || id == 33 || id == 36) ? .8 : .45;
    float m = nf(w, 2.8) * .5 + nf(w + 5., .9) * .3 + nf(w, 7.5) * .2;
    float a = clamp(pf * rec * smoothstep(.45, .8, m + pf * .12) * .6 * uP[1], 0., .5);
    vec3 pc = mix(lin(uC[9]), lin(uC[5]), .35 * nf(w + 2., .5));
    L = mix(L, pc * (lumOf(L) / max(lumOf(pc), 1e-3)) * 1.35, a);
  }

  // ---- llum: el sol del matí i l'ombra del relleu ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35);
  float lit = smoothstep(.08, .92, litRaw);
  float rs = 1.;
  if (lit > .01) rs = reliefSh(w, e0 + hObj);
  L *= mix(vec3(1.), vec3(.42, .5, .68), (1. - rs) * lit * uP[2]);
  lit *= rs;

  vec3 c = tone(L);

  // ---- gradat: matí net. Ombres fresques i obertes, llums blanques (no daurades), verds tendres sense caramel ----
  float L0 = lumOf(c);
  bool green = isGreenGround(id) || isTree(id);
  // ombra: el cel de primavera l'obre; mai gris ni blau marí
  float Ls = lumOf(c);
  c = mix(c, mix(vec3(Ls), c, .88) * 1.05 + vec3(.006, .009, .014), (1. - lit) * (green ? .4 : 1.) * uP[3]);
  // aire del matí: una mica de llum de cel a les parts baixes (no boira: només alça els negres)
  c += vec3(.012, .016, .022) * (1. - smoothstep(.05, .45, L0)) * uP[3];
  // verds tendres: un pèl més de groc a la llum, sense pujar la saturació
  if (green) c = mix(c, c * vec3(1.02, 1.02, .95), lit * .6);
  c = mix(c * vec3(.985, .995, 1.02), c * vec3(1.02, 1.005, .985), smoothstep(.25, .85, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .82) c *= (.82 + .17 * (1. - exp(-(mx - .82) / .17))) / mx;
  return c;
}`,
  },
};
