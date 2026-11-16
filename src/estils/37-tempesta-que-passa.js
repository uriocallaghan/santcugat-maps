// Tempesta que passa: una tempesta d'estiu travessa el Vallès.
// Grans masses de núvol fosc avancen amb el vent i deixen el poble en una ombra de pissarra verdosa; pels forats,
// el sol de tarda hi cau de ple i la ciutat brilla càlida, xopa i saturada. Com el pla d'obertura d'una pel·lícula.
//
// L'escena es renderitza sense núvols, amb el sol i el cel coneguts (sun/amb), i la passada pròpia la reil·lumina:
//  - recupera l'albedo dividint pel sol i el cel de l'escena (amb l'ombra real .b) i hi torna a posar la llum:
//    sol daurat només on no hi ha núvol; cel de tempesta, fosc i verdós, a tot arreu.
//  - núvols propis: soroll ancorat al món amb deformació, que es desplaça amb el vent i canvia lentament de forma;
//    un camp gran (el sistema de tempesta) els fa més grans i atapeïts; vores nítides però filtrades per píxel.
//  - on ha plogut fa poc (el núvol hi era fa uns minuts): terra mullada, més fosca i saturada, i el paviment
//    reflecteix el cel que té just a sobre (el núvol o el forat), no l'ombra.
//  - aire de pluja: als nuclis, un vel fosc; a la llum, els raigs que travessen el forat escampen una boirina daurada.
export default {
  id: 'tempesta-que-passa',
  name: 'Tempesta que passa',
  sub: 'Núvols de pissarra sobre el Vallès i el sol que esclata pels forats',
  ui: 'dark',
  animate: true,
  bg: '#1c272d',
  sun: [252, 24, '#ffe6c4', 2.2],
  amb: ['#9aaecb', 0.55],
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#bbb193',
    field: '#cdbd86',
    grass: '#7fa055',
    scrub: '#768c52',
    bare: '#cbbb98',
    forest: '#4b6f3c',
    res: '#a2a780',
    ind: '#b6b3aa',
    edu: '#bfb59b',
    cem: '#8fa178',
    golf: '#78a256',
    park: '#749e53',
    sport: '#b9b39d',
    track: '#c48a74',
    water: '#4e8c96',
  },
  under: '#2e4a2c',
  grain: 0.8,
  hill: 1.1,
  ao: 0.75,
  tree: { on: 1, a: '#22402a', b: '#44703a', c: '#678f4c', flat: 0, shadow: 0.6, scale: 1 },
  roles: {
    road: '#555b63',
    sidewalk: '#c2bcb1',
    marking: '#ebe8e0',
    parking: '#60666e',
    plaza: '#cfc4b1',
    path: '#cbbb98',
    footway: '#d3c8b4',
    track: '#c2b08c',
    cycleway: '#b07a6c',
    rail: '#8f887f',
    railtrack: '#56524d',
    water: '#4a8a9a',
    pool: '#3f9fad',
    poolrim: '#ded8cd',
    pitch: '#679a50',
    pitchhard: '#7c9cbc',
    pitchclay: '#c48f7c',
  },
  roof: ['#c98f72', '#d6cfc3', '#e0dbd1', '#c7cbcf', '#e0dcd4'],
  roofVar: 0.12,
  wall: '#cdbfae',
  wallMix: 0.2,
  colors: [
    '#ffe6c4', // 0 sol de l'escena (per recuperar l'albedo; igual que sun)
    '#9aaecb', // 1 cel de l'escena (igual que amb)
    '#ffc985', // 2 sol que surt pels forats
    '#4d6b78', // 3 cel de tempesta (pissarra verdosa)
    '#22343b', // 4 nucli de la tempesta
    '#cfe0ea', // 5 cel clar reflectit (forat)
    '#3b4f57', // 6 base del núvol reflectida
    '#ffc788', // 7 boirina daurada dels raigs
  ],
  // 0 intensitat del sol (escena) · 1 intensitat del cel (escena) · 2 força del sol nou · 3 llum de tempesta
  // 4 mida dels núvols · 5 velocitat del vent (m/s) · 6 mullat · 7 raigs
  params: [2.2, 0.55, 1.0, 1.0, 1.0, 24, 1.0, 1.0],
  post: { exposure: 1.05, contrast: 0.32, sat: 1.0, vignette: 0.34 },
  mode: {
    color: true,
    info: true,
    // Camp precalculat (512², vista + 9 km): la densitat del núvol als llocs desplaçats (ombra del núvol de sobre, terra
    // mullada vent amunt, raigs) es llegeix aquí en lloc de recalcular 18 octaves de soroll sis cops per píxel. Es desa
    // en 16 bits (R alt, G baix): la interpolació bilineal continua sent lineal en el valor.
    fieldPx: 512,
    fieldMargin: 9000,
    field: /* glsl */ `
float cloudFbm(vec2 p) {
  float s = 0., a = .5;
  for (int i = 0; i < 6; i++) { s += a * cn(p); p = mat2(1.6, -1.2, 1.2, 1.6) * p + 11.7; a *= .5; }
  return s / .984;
}
float cloudShape(vec2 c, float t) {
  vec2 w = vec2(cloudFbm(c / 2100. + vec2(0., t * .011)), cloudFbm(c / 2100. + vec2(5.2, -t * .009))) - .5;
  float b = cloudFbm(c / 1000. + w * 1.9 + t * vec2(.0045, -.0035));
  float d = cloudFbm(c / 240. + w * 3.1 - t * .018) - .5;
  return b + d * .24;
}
vec2 windV() { return vec2(.93, .37) * uP[5]; }
float stormAt(vec2 p) { vec2 q = p - uTime * windV(); return smoothstep(.28, .72, vnoise(q / 5200. + vec2(3.3, 1.7))); }
vec4 field(vec2 p) {
  vec2 q = (p - uTime * windV()) / uP[4];
  float n = cloudShape(q * .9, uTime * 1.6) * 1.05 + (stormAt(p) - .5) * .3;
  float v = clamp((n + .3) / 1.9, 0., 1.) * 255.;
  return vec4(floor(v) / 255., fract(v), 0., 1.);
}`,
    glsl: /* glsl */ `
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
vec2 windV() { return vec2(.93, .37) * uP[5]; }
// sistema de tempesta (escala de quilòmetres)
float stormAt(vec2 p) {
  vec2 q = p - uTime * windV();
  return smoothstep(.28, .72, vnoise(q / 5200. + vec2(3.3, 1.7)));
}
// densitat del núvol (0..1+), deformada i amb una evolució lenta
float cloudN(vec2 p, float m) {
  // mateixa forma de cúmul que evoluciona que la de l'escena (cloudShape), a l'escala de la tempesta
  vec2 q = (p - uTime * windV()) / uP[4];
  return cloudShape(q * .9, uTime * 1.6) * 1.05 + (m - .5) * .3;
}
float coverOf(float n, float fw) { return smoothstep(.6 - fw, .63 + fw, n); }
// densitat del núvol (amb la tempesta) llegida del camp precalculat
float nAt(vec2 p) { vec4 f = fieldAt(p); return (f.r + f.g / 255.) * 1.9 - .3; }
vec3 run(vec2 uv, vec2 w) {
  vec3 C = texture2D(tColor, uv).rgb;
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool bld = isBuild(id), tree = isTree(id);
  bool green = tree || isGreenGround(id);
  bool paved = isPaved(id) || id == 44;
  vec4 fx = texture2D(tFx, texUV(w));

  // ---- recuperar l'albedo ----
  float far = smoothstep(1.2, 4., uMpp);
  float lod = clamp(log2(uMpp / .6), 0., 2.);
  float vis = mix(inf.b, textureLod(tInfo, uv, lod).b, mix(.3, 1., far));
  float sinE = 1. / sqrt(1. + dot(uShadowW, uShadowW));
  float hs = bld ? 1. : mix(1., .15 + 1.3 * fx.g, 1.1);   // com a l'escena (hill)
  float ndl = sinE * hs * (tree ? 1.15 : 1.);
  if (id == 90) ndl = .35;
  vec3 sun0 = lin(uC[0]) * uP[0], amb0 = lin(uC[1]) * uP[1];
  // per dividir, la visibilitat més alta (així una vora mal resolta enfosqueix un pèl en lloc de fer punts clars)
  float vDiv = max(inf.b, min(1., textureLod(tInfo, uv, 1.).b * 2.));
  vec3 A = C / (amb0 + sun0 * ndl * max(vis, vDiv));
  // relleu modelat amb el sol real (l'ombrejat de l'escena és d'una direcció fixa)
  float ndlN = ndl;
  if (!bld) {
    float d = max(12., uMpp * 2.);
    vec2 gE = vec2(elevAt(w + vec2(d, 0.)) - elevAt(w - vec2(d, 0.)), elevAt(w + vec2(0., d)) - elevAt(w - vec2(0., d))) / (2. * d);
    vec3 nT = normalize(vec3(-gE, 1.));
    vec2 toS = -normalize(uShadowW);
    vec3 S = vec3(toS * sqrt(1. - sinE * sinE), sinE);
    float hsS = clamp(dot(nT, S) / sinE, 0., 2.4);
    ndlN = sinE * mix(1., hsS, .9) * (tree ? 1.15 : 1.);
  }

  // ---- núvols ----
  float m = stormAt(w);
  float n = cloudN(w, m);
  float fw = fwidth(n) * 1.2 + .004;
  float K = coverOf(n, fw);
  // el núvol que hi ha just a sobre: la seva ombra cau desplaçada cap a l'est-nord-est (base a ~1600 m)
  float Hc = 1600.;
  vec2 over = w + uShadowW * Hc;
  float Ko = coverOf(nAt(over), .03);

  // ---- terra mullada: on el núvol ha passat fa poc ----
  vec2 v = windV();
  float wet = 0.;
  for (int i = 1; i <= 2; i++) {
    float dt = float(i * i) * 90.;
    vec2 pp = w + v * dt;
    float nn = nAt(pp);
    wet = max(wet, smoothstep(.6, .72, nn) * (1. - float(i) * .18));
  }
  wet = max(max(wet, smoothstep(.62, .75, n)), smoothstep(.25, .65, m) * .75) * uP[6];   // dins la tempesta, tot ha plogut
  // la terra mullada és més fosca i més saturada
  float dk = paved ? .62 : (green ? .82 : .72);
  A *= mix(1., dk, wet);
  if (green) A = mix(vec3(lumOf(A)), A, .92 + .18 * wet);

  // ---- llum nova ----
  float core = K * m;
  vec3 tealN = lin(uC[3]) / max(lumOf(lin(uC[3])), 1e-3);
  vec3 coreN = lin(uC[4]) / max(lumOf(lin(uC[4])), 1e-3);
  // gruix del núvol: a la vora és prim i deixa passar llum difusa; al cor és espès i fosc
  float thick = smoothstep(.61, .8, n);
  vec3 skyT = mix(mix(vec3(1.), tealN, .55), mix(vec3(1.), coreN, .7) * .5, max(core, thick * .8)) * .31 * uP[3];
  skyT *= 1. + .35 * K * (1. - thick);
  skyT *= mix(.78, 1., K);                            // als forats, el cel del voltant encara és fosc
  vec3 sunN = lin(uC[2]) * uP[0] * uP[2];
  float occ = bld ? 1. : (.82 + .36 * fx.g);
  // sota el núvol el color s'apaga cap a la pissarra (el verd es torna verd fosc blavós)
  A = mix(A, vec3(lumOf(A)) * mix(vec3(1.), tealN, .25), K * (.32 + .2 * thick));
  vec3 col = A * (skyT * occ + sunN * ndlN * vis * (1. - K));

  // ---- reflex del cel al paviment mullat (el cel que hi ha just a sobre) ----
  if (paved || isWater(id)) {
    float pud = vnoise(w * .13) * .65 + vnoise(w * .041 + 4.) * .35;
    float pf = mix(smoothstep(.5, .75, pud), .3, smoothstep(.4, 2.5, uMpp));
    float fr = (isWater(id) ? .3 : (.04 + .12 * pf)) * wet;
    vec3 skyR = mix(lin(uC[5]) * .55, lin(uC[6]) * .25, Ko);
    col = mix(col, skyR, fr);
  }

  // ---- aire de pluja: raigs daurats que travessen els forats i vel als nuclis ----
  float beam = 0.;
  for (int i = 0; i < 3; i++) {
    float z = 200. + float(i * i) * 220.;
    vec2 pz = w + uShadowW * z;
    beam += 1. - coverOf(nAt(pz), .04);
  }
  beam /= 3.;
  col += lin(uC[7]) * beam * (.3 + .7 * m) * .025 * uP[7];
  col = mix(col, lin(uC[4]) * .35, core * .22);

  vec3 c = tone(col);
  // gradat: ombres de pissarra verdosa, altes llums càlides i comprimides
  float L0 = lumOf(c);
  c = mix(c * vec3(.94, 1.0, 1.04), c * vec3(1.04, 1.0, .94), smoothstep(.2, .7, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .76) c *= (.76 + .22 * (1. - exp(-(mx - .76) / .22))) / mx;
  return c;
}`,
  },
};
