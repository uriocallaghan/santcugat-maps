// Alba rosada: el primer sol per llevant, aire net i fresc.
// Sol molt baix a l'est (98°, 10°) amb llum d'or rosat; ombres llargues cap a ponent, plenes de cel blau lavanda.
// La passada pròpia hi afegeix: ombra suau del relleu (les valls encara a l'ombra dels turons de llevant),
// la rosada (gespes i cobertes a l'ombra argentades; al sol, espurnes d'aigua ancorades al món que de lluny
// es fonen en una brillantor setinada), teules peça a peça de prop, un halo daurat net i un gradat de matinada
// (ombres fresques, altes llums d'or pàl·lid, mai vermelles).
export default {
  id: 'alba-rosada',
  name: 'Alba rosada',
  sub: 'El primer sol daura les teulades i la rosada brilla a les gespes',
  ui: 'light',
  bg: '#e6e4ea',
  sun: [100, 15, '#ffe1cc', 2.05],
  amb: ['#a9b2d2', 0.76],
  shadow: 1,
  cls: {
    base: '#c3bb9f',
    field: '#c9c296',
    grass: '#86a068',
    scrub: '#7e8f60',
    bare: '#d1c6a9',
    forest: '#557649',
    res: '#a8a98c',
    ind: '#bdbbb4',
    edu: '#c0bca2',
    cem: '#97a982',
    golf: '#7ea566',
    park: '#7fa163',
    sport: '#bdbaa6',
    track: '#c4927f',
    water: '#5293a6'
  },
  under: '#33502f',
  grain: 0.65,
  hill: 1.25,
  ao: 0.7,
  tree: { on: 1, a: '#3a5a3c', b: '#668d50', c: '#98b874', flat: 0, shadow: 1, scale: 1.04 },
  roles: {
    road: '#6f7178',
    sidewalk: '#dcd3c6',
    marking: '#f1efea',
    parking: '#7b7c82',
    pool: '#4aa2b0',
    poolrim: '#e3dcd4',
    path: '#d8ccae',
    footway: '#e0d8cb',
    cycleway: '#bb8f7c',
    track: '#cdbd9a',
    plaza: '#e0d4c0',
    rail: '#9a9389',
    railtrack: '#5e5a56',
    water: '#5a9db0',
    pitch: '#6f9c5c',
    pitchhard: '#8aa8c4',
    pitchclay: '#c69c85'
  },
  roof: ['#bf9a8a', '#bdb7b1', '#cac5bf', '#bcc1c8', '#ccc8c2'],
  roofVar: 0.09,
  wall: '#dccfc4',
  wallMix: 0.2,
  colors: [
    '#ffe3cf', // 0 or rosat del primer sol
    '#a9b8de', // 1 cel de l'alba a l'ombra
    '#d8e6f2', // 2 rosada argentada
    '#fff2e0', // 3 espurna / halo
    '#b4b4e4', // 4 ombra del relleu (lavanda)
  ],
  // 0 or del sol · 1 to fred de l'ombra · 2 ombra del relleu · 3 rosada a l'ombra · 4 espurnes · 5 halo · 6 premi d'alçada
  params: [0.55, 0.44, 0.75, 0.32, 1.0, 0.055, 0.5],
  post: { exposure: 1.12, contrast: 0.38, sat: 1.1, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// ombra del relleu amb penombra suau (8 lectures)
float reliefSoft(vec2 w, float e0) {
  float sh = 1., s = 6.;
  for (int i = 0; i < 8; i++) {
    float d = elevAt(w - uShadowW * s) - (e0 + s);
    sh = min(sh, 1. - smoothstep(-4. - s * .02, 3. + s * .05, d));
    s *= 1.6;
  }
  return sh;
}
// espurnes de rosada: gotes ancorades al món a dues escales; de lluny es fonen en el seu valor mitjà
float dewSpark(vec2 w, float seed) {
  float acc = 0.;
  float sz = .22;
  for (int k = 0; k < 2; k++) {
    vec2 q = w / sz + seed * 17.;
    vec2 cq = floor(q);
    float hb = h12(cq + seed);
    vec2 o = (h22(cq + 3.1) - .5) * .6;
    float r = length(fract(q) - .5 - o);
    float rad = .09 + .05 * h12(cq + 7.7);
    float px = uMpp / sz;                              // mida del píxel en unitats de cel·la
    float dd = 1. - smoothstep(rad - px * .5, rad + px * .7, r);
    float fadeK = 1. - smoothstep(.25, .9, px);         // massa petita per veure-la: passa al mitjà
    float mean = 3.1416 * rad * rad * .14;
    acc += mix(mean, dd * step(.86, hb), fadeK) * (k == 0 ? 1. : .7);
    sz *= 2.7;
  }
  return acc;
}
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  float hq = floor(inf.g * 255. + .5);

  // ---- detall de material, ancorat al món (s'esvaeix de lluny) ----
  if (id == 80 && uMpp < 3.) {
    float rr = h12(vec2(hq, 3.3) + floor(w / 60.) * .17);
    float fT = 1. - smoothstep(.12, .6, uMpp);
    float m = vnoise(w * .9 + rr * 20.) * .6 + vnoise(w * 3.1) * .4;
    vec2 tq = w * vec2(3.8, 2.6);
    float t = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(.0, .5, abs(fract(tq.x) - .5));
    vec3 tint = mix(vec3(1.03, .98, .96), vec3(.97, .98, 1.01), rr);
    c *= tint * (1. + (m - .5) * .2 + (t * .1 - ridge * .05) * fT);
    float lich = smoothstep(.7, .9, vnoise(w * .6 + 33. + hq)) * .25;
    c = mix(c, c * vec3(.9, .94, .84), lich);
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 3.) {
    float fT = 1. - smoothstep(.06, .3, uMpp);
    vec2 tq = abs(fract(w / .4) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float pv = h12(floor(w / .4) + hq) - .5;
    float m = vnoise(w * .35 + hq) * .6 + vnoise(w * 1.9) * .4;
    c *= (1. - .05 * joint) * (1. + pv * .05 * fT + (m - .5) * .1);
  } else if (id == 83 && uMpp < 2.) {
    float fT = 1. - smoothstep(.08, .4, uMpp);
    c *= 1. + sin(w.y * 25.13) * .035 * fT;
  } else if (isRoad(id) && uMpp < 2.) {
    float fT = 1. - smoothstep(.1, 1.2, uMpp);
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .12 * fT;
  }

  // ---- ombra del relleu ----
  float e0 = elevAt(w);
  float rs = reliefSoft(w, e0 + max(hObj, 1.5));

  // què veu el sol (suavitzat al sòl: el sol rasant fa esglaons)
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = mix(inf.b, bS, bld ? .5 : .6);
  float lit = smoothstep(.08, .92, litRaw) * rs;
  float shade = 1. - lit;

  // ombra del relleu: lavanda clara, mai negra
  vec3 lavR = uC[4] / max(lumOf(uC[4]), .01);
  c *= mix(vec3(1.), lavR * .82, (1. - rs) * uP[2]);

  // ombra: cel de l'alba, conservant el valor
  vec3 sky = uC[1] / max(lumOf(uC[1]), .01);
  bool green = isGreen(id);
  float k = bld ? .16 : isRoad(id) ? .08 : green ? .45 : .3;
  c = mix(c, c * mix(vec3(1.), sky, k), shade * uP[1]);
  if (bld) c = mix(c, c * vec3(1.02, 1.02, 1.05) + .006, shade);
  else if (!isTree(id)) c = mix(c, c * 1.06 + uC[1] * .02, shade * .6);
  else c = mix(c, c * mix(vec3(1.), sky, .3) * 1.25 + vec3(.012, .018, .02), shade * .6);

  // ---- or rosat: el que veu el sol, més com més alt ----
  vec3 gain = uC[0] / max(uC[0].r, 1e-3) * 1.07;
  float dens = texture2D(tFx, texUV(w)).r;
  float up = max(smoothstep(2., 18., hObj), dens * .6) * uP[6] + (bld ? .25 : 0.) + (isTree(id) ? .2 : 0.);
  float g = clamp(lit * uP[0] * (.4 + up), 0., 1.);
  if (green) g *= .5;
  c = mix(c, c * gain * (1.07 - .15 * smoothstep(.6, .92, lumOf(c))), g);

  // ---- rosada ----
  bool lawn = id == 3 || id == 11 || id == 12 || id == 46 || id == 2;
  bool flatRoof = id == 81 || id == 82 || id == 84 || id == 83;
  if (lawn || flatRoof || id == 4) {
    float wet = lawn ? 1. : id == 4 ? .55 : .45;
    // a l'ombra: argentat, fresc
    float l = lumOf(c);
    vec3 dewC = mix(c, vec3(l) * uC[2] / max(lumOf(uC[2]), .01), .4);
    c = mix(c, dewC * 1.07 + .012, uP[3] * shade * wet);
    // brillantor setinada general a tots els zooms
    c += uC[2] * .025 * wet * (1. - .4 * lit);
    // al sol: espurnes
    float sp = dewSpark(w, lawn ? 1. : 2.3);
    float tw = .75 + .25 * h12(floor(w / .22) + 9.);
    c += uC[3] * sp * tw * lit * uP[4] * wet * 1.4;
  }
  // gotes a les fulles dels arbres al sol, molt discretes
  if (isTree(id)) {
    float sp = dewSpark(w, 5.1);
    c += uC[3] * sp * lit * uP[4] * .35;
  }
  // aigua: reflex del cel de l'alba
  if (isWater(id)) c = mix(c, c * vec3(1.05, 1.0, 1.04) + vec3(.04, .03, .05), .6);

  // ---- halo daurat net ----
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .55 + gA * .45;
  c += uC[3] * hal * hal * uP[5] * rs;

  // ---- gradat de matinada: ombres fresques, altes llums d'or pàl·lid ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.985, .995, 1.025), c * vec3(1.025, 1.0, .975), smoothstep(.25, .85, L0));
  c = mix(vec3(lumOf(c)), c, uSat);
  c = c / (1. + max(c - .86, 0.) * 1.4);
  return c;
}`,
  },
};
