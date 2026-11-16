// Ciutat verda: Sant Cugat pastoral i vegetal, però sense inventar res. El verd és el de les dades: cada arbre real,
// els parcs, els prats, els camps i el bosc de Collserola, banyats en una llum de tarda d'estiu neta i amable,
// amb ombres de núvols que passen (les de l'escena) i aire lluminós. Les cobertes són cobertes i els carrers, carrers.
// La passada pròpia:
//  · capçades reals translúcides: el sol les travessa (verd groguenc lluminós), la cara d'ombra és un verd blau
//    profund mai negre; ramells de fulla ancorats al món que s'apaguen abans de fer menys de 2 px;
//  · el verd del sòl (parcs, prats, golf, bosc) viu i natural; sota els arbres, la llum de l'ombra és verda
//    (reflex del fullatge, a partir de la densitat real d'arbres tFx.r);
//  · resplendor suau de la massa vegetal assolellada i de les superfícies clares (bloom per mipmaps);
//  · ombra del relleu, teules i terrats amb peça de prop, gradat net: ombres fresques, llums càlides.
export default {
  id: 'ciutat-verda',
  name: 'Ciutat verda',
  sub: 'Els arbres de debò, plens de llum, i núvols que passen',
  ui: 'light',
  bg: '#e2e8dc',
  sun: [228, 40, '#fff2da', 1.75],
  amb: ['#8fb2dc', 0.62],
  shadow: 1,
  clouds: 0.32,
  cls: {
    base: '#b4b090',
    field: '#a9b36e',
    grass: '#5a8640',
    scrub: '#62803f',
    bare: '#c8bd9a',
    forest: '#2f5a2c',
    res: '#a8a68a',
    ind: '#b8b7ad',
    edu: '#b4b096',
    cem: '#7c9a5c',
    golf: '#558e3e',
    park: '#52863c',
    sport: '#b0ae98',
    track: '#c28e78',
    water: '#469aa4',
  },
  under: '#25481f',
  grain: 0.55,
  hill: 1.3,
  ao: 0.75,
  tree: { on: 1, a: '#18401e', b: '#3c7630', c: '#8fbc58', flat: 0, shadow: 1, scale: 1.05 },
  roles: {
    road: '#676a6c',
    sidewalk: '#d8d3c6',
    marking: '#eeece4',
    parking: '#7b7e7c',
    pool: '#45a5b1',
    poolrim: '#e3dccd',
    path: '#d8caa6',
    footway: '#ddd5c2',
    cycleway: '#b88a72',
    track: '#ccbb90',
    plaza: '#dcd4c2',
    rail: '#8c877c',
    railtrack: '#58544d',
    water: '#43929e',
    pitch: '#4f9640',
    pitchhard: '#7e9fb6',
    pitchclay: '#c69774',
  },
  roof: ['#bf9077', '#dcd6ca', '#e6e1d7', '#c9cdcf', '#e4e0d6'],
  roofVar: 0.08,
  wall: '#dccdb6',
  wallMix: 0.16,
  colors: [
    '#d4ee8a', // 0 llum que travessa la fulla
    '#1f4a3c', // 1 verd blau de la cara d'ombra
    '#7da4d4', // 2 cel a l'ombra
    '#fff2dc', // 3 llum de tarda
    '#c8e6a0', // 4 resplendor verda de la massa vegetal
  ],
  // 0 ombra del relleu · 1 translucidesa de les capçades · 2 reflex verd a l'ombra · 3 resplendor · 4 to fred de l'ombra
  // 5 vida del verd
  params: [0.6, 1.0, 1.0, 1.0, 0.22, 0.04],
  post: { exposure: 0.97, contrast: 0.3, vignette: 0.14 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// detall que s'apaga abans de fer aliàsing: s = mida del detall en metres (ple per sota de 0,5 s m/px, zero a 1 s)
float fadeAt(float s) { return 1. - smoothstep(.5, 1., uMpp / s); }
// posició real d'un punt elevat (terrat, capçada): la càmera és perpendicular, a alçada uView.w / tan(13°)
vec2 trueW(vec2 w, float h) { return uView.xy + (w - uView.xy) * (1. - h * .2309 / uView.w); }

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 c = colorUV(uv);
  vec2 wT = trueW(w, hObj);
  float hq = floor(inf.g * 255. + .5);

  // ---- ombra del relleu: Collserola i els turons sobre les valls ----
  float rs = 1.;
  if (inf.b > .02) rs = reliefShadow(w, elevAt(w) + hObj + 1.);
  vec3 cool = uC[2] / max(lumOf(uC[2]), .01);
  c *= mix(vec3(1.), cool * .7, (1. - rs) * uP[0]);
  float lod = clamp(log2(1.2 / uMpp), 0., 1.2);
  float lit = mix(inf.b, textureLod(tInfo, uv, lod).b, .3) * rs;
  float shade = 1. - lit;
  float dens = texture2D(tFx, texUV(w)).r;          // densitat real d'arbres

  // ---- capçades reals: translúcides al sol, profundes a l'ombra, amb ramells de fulla ----
  if (isTree(id)) {
    vec2 toSun = -normalize(uShadowW + 1e-6);
    float a = vnoise(wT / 2.2), a2 = vnoise(wT / 2.2 - toSun * .25);
    float b = vnoise(wT / .9 + 7.), b2 = vnoise(wT / .9 + 7. - toSun * .3);
    float leaf = 1. + ((a - a2) * 1.8 + (a - .5) * .3) * fadeAt(1.1) + ((b - b2) * 1.1) * fadeAt(.45);
    c *= clamp(leaf, .6, 1.5);
    vec3 thru = uC[0] / max(lumOf(uC[0]), .01);
    vec3 deep = uC[1] / max(lumOf(uC[1]), .01);
    c = mix(c, c * mix(vec3(1.), thru, .35) * 1.12, lit * .55 * uP[1]);
    c = mix(c, c * mix(vec3(1.), deep, .25), shade * .5);
  }
  // ---- verd del sòl real: viu i natural ----
  if (isGreenGround(id) || id == 2) {
    float m = vnoise(w / 30. + 4.) * .6 + vnoise(w / 6. + 9.) * .4 * fadeAt(3.);
    c *= 1. + (m - .5) * .12;
  }
  // ---- sota els arbres, l'ombra és verda (reflex del fullatge real) ----
  if (!isTree(id) && !isBuild(id)) c *= mix(vec3(1.), vec3(.93, 1.05, .94), smoothstep(.15, .7, dens) * shade * uP[2]);

  // ---- teules i terrats: peça de prop, al lloc real de la coberta ----
  if (id == 80 && uMpp < 2.5) {
    float age = vnoise(wT / 4. + 20.) * .6 + vnoise(wT * 1.1) * .4 * fadeAt(.9);
    float t = h12(floor(wT * vec2(3.6, 2.4)) + hq) - .5;
    c *= mix(vec3(.95, .96, .98), vec3(1.04, 1., .95), age) * (1. + t * .12 * fadeAt(.28));
    c = mix(c, c * vec3(.92, 1., .86), smoothstep(.62, .8, vnoise(wT / 3. + 71.)) * .3);   // molsa tènue
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    vec2 tq = abs(fract(wT / .4) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fadeAt(.4);
    float m = vnoise(wT * .35 + hq) * .6 + vnoise(wT * 1.9) * .4 * fadeAt(.5);
    c *= (1. - .05 * joint) * (1. + (m - .5) * .08);
  }

  // ---- resplendor: la massa vegetal assolellada i les superfícies clares irradien ----
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .5 + gA * .5;
  float densW = textureLod(tFx, texUV(w), 4.).r;     // densitat d'arbres en ~60 m (texels de 4 m)
  c += (uC[3] * .03 * hal * hal + uC[4] * .035 * densW * hal) * uP[3];

  // ---- gradat: ombres fresques i netes, llum de tarda càlida i continguda ----
  c = mix(c, c * mix(vec3(1.), cool, .3) * 1.05, shade * uP[4]);
  c = mix(c, c * uC[3] / max(lumOf(uC[3]), .01), lit * smoothstep(.15, .7, lumOf(c)) * .22);
  if (isGreen(id) || dens > .5) c = mix(vec3(lumOf(c)), c, 1. + uP[5]);
  // verds vius però nobles: res de verd fluorescent
  float gex = c.g - max(c.r, c.b);
  c = mix(c, vec3(lumOf(c)) * vec3(1.02, 1.05, .86), clamp(gex * 1.3, 0., .2));
  c = c / (1. + max(c - .86, 0.) * 1.3);
  return c;
}`,
  },
};
