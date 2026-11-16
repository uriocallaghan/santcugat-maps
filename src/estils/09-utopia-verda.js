// Utopia verda: el render guanyador d'un concurs de masterplan solarpunk, però de la ciutat tal com és.
// Escena real (sol alt i net de mig matí de primavera, ombres d'edificis i arbres, relleu) en clau alta,
// com un render d'arquitectura: tot lluminós, verd exuberant on hi ha verd de debò, aire net i llum global suau.
// La passada pròpia només hi afegeix llum i material, sempre multiplicant la llum que el render ja hi posava
// (res d'inventat: les cobertes són cobertes, els carrers són carrers):
//  · terrats amb rajola i grava, teules amb peça i to de prop, ancorats a la posició real de la coberta;
//  · il·luminació global suau: penombra a les vores d'ombra, rebot càlid del sòl assolellat dins les ombres,
//    cel que aixeca les ombres (blaves, mai negres) i ombra suau del relleu de Collserola;
//  · el verd real (arbres, parcs, bosc) viu i lluminós, amb el reflex verd del fullatge a l'ombra;
//  · resplendor (bloom) a partir de les mitjanes de llum del buffer d'informació, i un gradat de render net.
export default {
  id: 'utopia-verda',
  name: 'Utopia verda',
  sub: 'El render guanyador: la ciutat real, verda i banyada en llum neta',
  ui: 'light',
  bg: '#e6ebe4',
  sun: [212, 37, '#fff5ea', 1.65],
  amb: ['#93b2de', 0.6],
  shadow: 1,
  cls: {
    base: '#c3c1b8',
    field: '#a4a576',
    grass: '#4b713a',
    scrub: '#566f3e',
    bare: '#c6c1ab',
    forest: '#33552e',
    res: '#a0a682',
    ind: '#c3c3b6',
    edu: '#a7b285',
    cem: '#7f9966',
    golf: '#4f7f3e',
    park: '#4b743a',
    sport: '#bcc09e',
    track: '#c99880',
    water: '#4ba3ae'
  },
  under: '#294724',
  grain: 0.8,
  hill: 1.15,
  ao: 0.55,
  tree: { on: 1, a: '#15301b', b: '#355f2c', c: '#628a45', flat: 0, shadow: 1, scale: 1.12 },
  roles: {
    road: '#7c8186',
    sidewalk: '#dddad3',
    marking: '#f6f4ee',
    parking: '#8a8e90',
    pool: '#45aab6',
    poolrim: '#e8e3d7',
    path: '#ddd2b2',
    footway: '#e0dbd0',
    cycleway: '#c39a7c',
    track: '#d6c69e',
    plaza: '#dcd7cd',
    rail: '#a39d90',
    railtrack: '#6b675f',
    water: '#4aa2ad',
    pitch: '#5e9a48',
    pitchhard: '#86aecb',
    pitchclay: '#cf9f7e'
  },
  roof: ['#c39b86', '#e6e1d8', '#efece6', '#dadee0', '#f0ede7'],
  roofVar: 0.06,
  wall: '#d9d0c1',
  wallMix: 0.28,
  colors: [
    '#000000', // 0..8 (lliures)
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#fff3dc', // 9 resplendor
    '#86aee0', // 10 cel a l'ombra
    '#ffe2bd', // 11 rebot càlid
  ],
  // 0, 1 (lliures) · 2 ombra relleu · 3 bloom · 4 cel a l'ombra · 5 rebot · 6 penombra
  params: [0.3, 0.45, 0.6, 0.045, 0.32, 0.08, 0.5],
  post: { exposure: 0.98, contrast: 0.32, sat: 0.92, vignette: 0.14 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 toLin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }

// posició real d'un punt elevat (terrat, façana): la càmera és perpendicular, a alçada uView.w / tan(13°)
vec2 trueW(vec2 w, float h) { return uView.xy + (w - uView.xy) * (1. - h * .2309 / uView.w); }

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 raw = texture2D(tColor, uv).rgb;

  float hq = floor(inf.g * 255. + .5);
  vec2 wT = isBuild(id) ? trueW(w, hObj) : w;
  // ---- terrats: rajola de 40 cm i grava, al terrat real (cada patró s'apaga abans de fer menys de 2 px) ----
  if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    float fT = 1. - smoothstep(.2, .4, uMpp);
    vec2 tq = abs(fract(wT / .4) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float pv = h12(floor(wT / .4) + hq) - .5;
    float m = vnoise(wT * .35 + hq) * .6 + vnoise(wT * 1.9) * .4 * (1. - smoothstep(.26, .52, uMpp));
    raw *= (1. - .05 * joint) * (1. + pv * .05 * fT + (m - .5) * .09 * (1. - smoothstep(1.2, 2.5, uMpp)));
  } else if (id == 83 && uMpp < 1.) {
    raw *= 1. + sin(wT.y * 25.13) * .035 * (1. - smoothstep(.06, .12, uMpp));   // xapa grecada de les naus
  }

  // ---- teules: peça i to ----
  if (id == 80 && uMpp < 2.5) {
    float rr = h12(vec2(hq, 3.3) + floor(wT / 60.) * .17);
    float fT = 1. - smoothstep(.14, .28, uMpp);
    float t = h12(floor(wT * vec2(3.6, 2.4)) + hq) - .5;
    float m = vnoise(wT * .8 + rr * 20.);
    raw *= mix(vec3(1.03, .98, .94), vec3(.97, .97, .98), rr) * (1. + ((m - .5) * .18 + t * .14 * fT) * (1. - smoothstep(1.2, 2.5, uMpp)));
  }

  // ---- sòl urbà i places: pedra clara neutra, lloses de molt a prop ----
  if (id == 40 || id == 44) raw *= .94 + .1 * vnoise(w * 1.3) * (1. - smoothstep(.3, 1., uMpp)) + .03 * vnoise(w * .08);
  if (id == 1 || id == 50 || id == 37 || id == 36) {
    float L = lumOf(raw);
    raw = mix(vec3(L), raw, .4) * vec3(1.0, .99, .97);
    float fS = 1. - smoothstep(.15, .3, uMpp);
    if (fS > 0.) {
      vec2 sz = id == 37 ? vec2(.6, .6) : vec2(1.2, .8);
      vec2 q = w / sz;
      q.x += step(1., mod(floor(q.y), 2.)) * .5;
      vec2 f = abs(fract(q) - .5) * sz;
      float j = 1. - smoothstep(.0, .02 + uMpp * .7, min(sz.x * .5 - f.x, sz.y * .5 - f.y));
      float v = h12(floor(q) + float(id)) - .5;
      raw *= 1. + fS * (v * .08 - j * .14);
    }
    raw *= .93 + .1 * vnoise(w * .05);
  }

  // ---- llum global suau ----
  float e0 = elevAt(w);
  float rs = reliefShadow(w, e0 + hObj);
  float lod = clamp(log2(1.2 / uMpp), 0., 1.2);
  float bS = textureLod(tInfo, uv, lod).b;
  float lit = mix(inf.b, bS, uP[6] * (isBuild(id) ? .3 : 1.)) * mix(1., rs, uP[2]);
  float shade = 1. - lit;
  vec3 c = tone(raw);
  c *= mix(vec3(1.), vec3(.8, .87, .97), (1. - rs) * uP[2]);
  // cel: ombres blaves i aixecades, mai fang
  vec3 sky = uC[10] / max(lumOf(uC[10]), .01);
  c = mix(c, c * mix(vec3(1.), sky, .45) * 1.06 + .008, shade * uP[4]);
  // rebot: el sòl assolellat del voltant escalfa i aixeca les ombres
  float near = textureLod(tInfo, uv, 3.5).b;
  c += uC[11] * c * near * shade * uP[5];

  // verd viu i net
  float dens = texture2D(tFx, texUV(w)).r;
  if (isGreen(id) || dens > .5) {
    float l = lumOf(c);
    c = mix(vec3(l), c, 1.04);
    c *= 1. + .07 * lit;
    if (isTree(id)) c = mix(c, c * vec3(1.05, 1.1, .9), lit * .35);   // el sol travessa les capçades reals
  } else if (!isBuild(id)) {
    c *= mix(vec3(1.), vec3(.95, 1.04, .95), smoothstep(.2, .7, dens) * shade);   // reflex verd sota els arbres
  }

  // resplendor
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .5 + gA * .5;
  c += uC[9] * hal * hal * uP[3];

  // gradat de render: llums càlides i comprimides, ombres fresques
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, 1., 1.03), c * vec3(1.03, 1.01, .96), smoothstep(.3, .9, L0));
  c = mix(vec3(lumOf(c)), c, uSat);
  c = c / (1. + max(c - .88, 0.) * 1.5);
  return c;
}`,
  },
};
