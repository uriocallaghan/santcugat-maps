// Llums de l'espai: Sant Cugat de nit fotografiat des de l'Estació Espacial, amb teleobjectiu.
// L'escena només emet llum on hi ha carrer (calçada, aparcament, places, voreres) i bassals de fanal;
// la passada final hi posa el color de cada tipus de làmpada (sodi taronja, LED blanc), els punts
// dels fanals reals (lampsAt), una floració òptica per anells i la lluna sobre el relleu.
export default {
  id: 'espai',
  name: 'Llums de l\'espai',
  sub: 'Sant Cugat de nit, des de l\'Estació Espacial',
  ui: 'dark',
  bg: '#010204',
  // la "lluna": només serveix per a la direcció de les ombres (info .b); a l'escena no il·lumina
  sun: [215, 38, '#000000', 0],
  amb: ['#000000', 0],
  shadow: 1,
  cls: {
    base: '#000000', field: '#000000', grass: '#000000', scrub: '#000000', bare: '#000000', forest: '#000000',
    res: '#000000', ind: '#000000', edu: '#000000', cem: '#000000', golf: '#000000', park: '#000000',
    sport: '#000000', track: '#000000', water: '#000000',
  },
  under: '#000000',
  grain: 0, hill: 0, ao: 0,
  tree: { on: 1, a: '#000000', b: '#000000', c: '#000000', flat: 1, shadow: 0, scale: 1 },
  // intensitat de llum de cada superfície (gris = només lluminància; el color es posa a la passada final)
  roles: {
    road: '#3c3c3c', marking: '#404040', parking: '#787878', plaza: '#4a4a4a', sidewalk: '#262626',
    footway: '#1c1c1c', cycleway: '#1c1c1c', path: '#080808', track: '#050505',
    rail: '#141414', railtrack: '#101010', parkingdirt: '#3a3a3a',
    pitch: '#060606', pitchhard: '#0a0a0a', pitchclay: '#080808', pitchline: '#0a0a0a',
    water: '#000000', pool: '#000000', poolrim: '#101010',
  },
  emit: {
    road: 1, marking: 1, parking: 1, plaza: 1, sidewalk: 1, footway: 1, cycleway: 1, path: 1, track: 1,
    rail: 1, railtrack: 1, parkingdirt: 1, pitch: 1, pitchhard: 1, pitchclay: 1, pitchline: 1, water: 1, pool: 1, poolrim: 1,
  },
  lamps: [1.15, '#ffffff'],
  roof: ['#000000', '#000000', '#000000', '#000000', '#000000'],
  roofVar: 0, wall: '#000000', wallMix: 0,
  windows: [0, '#000000'],
  post: { grain: 0.006, vignette: 0.18 },
  colors: [
    '#ff8f2e', // 0 sodi d'alta pressió
    '#dfe7f0', // 1 LED blanc neutre
    '#fff0d8', // 2 halogenurs (aparcaments)
    '#5d77a8', // 3 lluna
    '#020306', // 4 negre de fons
  ],
  params: [0.6, 0, 0, 0],
  mode: {
    color: true, info: true,
    glsl: /* glsl */ `
vec3 srgb2lin(vec3 c) { return pow(c, vec3(2.2)); }
float emitL(vec2 uv) { return dot(texture2D(tColor, uv).rgb, vec3(.333)); }

// barreja de làmpades per barri (ancorada al món): 0 sodi, 1 LED
float ledMask(vec2 w, float dens) {
  float n = vnoise(w / 480. + 3.1) * .7 + vnoise(w / 150. + 11.7) * .3;
  float centre = smoothstep(700., 2400., length(w - vec2(6700., 5300.)));
  return smoothstep(.66, .7, n * centre + centre * .12 - dens * .2);
}

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  vec2 px = 1. / uRes;

  // --- llum emesa pels carrers (escena: superfície + bassals de fanal) ---
  float E = emitL(uv);

  // floració óptica: anells fixos (sense soroll), el mitjà a ~11 m per detectar vies amples
  float rW = clamp(11. / uMpp, 4., 16.);
  float b1 = 0., b2 = 0., b3 = 0., wideN = 0.;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * .7854 + .3927;
    vec2 d = vec2(cos(a), sin(a));
    if (i < 6) b1 += emitL(uv + vec2(cos(float(i) * 1.0472), sin(float(i) * 1.0472)) * 1.8 * px);
    float e2 = emitL(uv + d * rW * px);
    b2 += e2;
    wideN += step(.03, e2);
    b3 += emitL(uv + d.yx * 21. * px);
  }
  b1 /= 6.; b2 /= 8.; b3 /= 8.;

  // densitat construïda: on hi ha ciutat, els carrers estan enllumenats
  float dens = textureLod(tInfo, uv, log2(70. / uMpp)).a;
  float densW = textureLod(tInfo, uv, log2(260. / uMpp)).a;
  float urban = smoothstep(.03, .15, densW * .6 + dens * .4);
  float zo = smoothstep(1.5, 6., uMpp);
  float wide = max(smoothstep(.6, .95, wideN / 8.) * smoothstep(1.2, 3.5, 11. / uMpp) * step(.03, E), smoothstep(.16, .32, E) * zo);
  float lit = max(urban, wide);
  float litB = max(urban, .35);

  // --- fanals reals (lampsAt): el punt de cada lluminària i el seu enlluernament. Els bassals ja són a l'escena.
  // Les gaussianes s'eixamplen amb el píxel i conserven l'energia: de lluny es fonen en lluïssor, mai parpellegen.
  float P = 0.;
  if (uLampPx >= 2.) P = lampsAt(w, .85, uMpp) * 2.6 + lampsAt(w, 2.6, uMpp) * .3;

  // --- color de les làmpades ---
  float led = ledMask(w, densW) * (1. - wide);
  vec3 hps = srgb2lin(uC[0]);
  vec3 ledc = srgb2lin(uC[1]);
  vec3 hue = mix(hps, ledc, led);
  if (id == 44) hue = mix(hue, srgb2lin(uC[2]), .55);

  float bloom = b1 * .45 + b2 * mix(.18, .4, zo) + b3 * mix(.1, .3, zo);
  float inten = .55 + 1.3 * smoothstep(.04, .45, densW);
  float roadL = mix(E, b1, wide * .7) * mix(.08, 1., lit) * inten * (.75 + 1.6 * wide) * mix(1., .45, 1. - smoothstep(4.5, 10., uMpp));
  vec3 L = hue * (roadL + bloom * .55 * litB * inten + P * lit) * (1. - .3 * led);
  L += hps * (.012 * dens + .05 * pow(densW, 1.5));

  // --- lluna sobre el relleu ---
  vec4 fx = texture2D(tFx, texUV(w));
  float alb = .5;
  if (isTree(id) || id == 6) alb = .24;
  else if (isBuild(id)) alb = .4;
  else if (isPaved(id)) alb = .3;
  if (isTree(id)) alb *= .6 + .8 * clamp(inf.g * 6., 0., 1.);
  float relief = clamp(1.6 * fx.g - .15, 0., 1.8);
  float shade = mix(.3, 1., inf.b);
  vec3 moon = srgb2lin(uC[3]) * mix(.016, .009, zo) * alb * relief * shade * (1. - .4 * fx.r);

  vec3 c = srgb2lin(uC[4]) + moon + L * uP[0];
  // pel·lícula: saturació per canal (els nuclis calents passen a groc-blanc)
  c = 1. - exp(-c * 1.7);
  return pow(c, vec3(1. / 2.2));
}`,
  },
};
