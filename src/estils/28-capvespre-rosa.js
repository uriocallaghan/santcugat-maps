// Capvespre rosa: just abans de la posta, aire net.
// Sol baix per ponent amb llum de préssec rosat; les ombres no són blaves sinó lavanda clara (cel del capvespre).
// La passada pròpia hi afegeix l'ombra llarga del relleu (Collserola), tinta les ombres de lavanda conservant
// el valor (mai gris ni fang), dóna un rosat de préssec discret al que encara veu el sol (més com més alt)
// i un halo suau sobre les cobertes que brillen. Tot molt lluminós i net.
export default {
  id: 'capvespre-rosa',
  name: 'Capvespre rosa',
  sub: 'Llum de préssec sobre les teulades i ombres de lavanda',
  ui: 'light',
  bg: '#ebe3e6',
  sun: [250, 12, '#ffdccb', 2.25],
  amb: ['#a2a8c8', 0.68],
  cls: {
    base: '#c6b99a',
    field: '#d4c59a',
    grass: '#8fa466',
    scrub: '#86935f',
    bare: '#d6c7a8',
    forest: '#526e43',
    res: '#a9a988',
    ind: '#beb9b2',
    edu: '#c6baa2',
    cem: '#a2a683',
    golf: '#86a564',
    park: '#82a262',
    sport: '#bfb7a4',
    track: '#c79a86',
    water: '#5b93a2'
  },
  under: '#38492f',
  grain: 0.7,
  hill: 1.1,
  ao: 0.64,
  tree: { on: 1, a: '#2b4232', b: '#557843', c: '#93ac6c', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#6b6d74',
    sidewalk: '#d6cfc8',
    marking: '#efece8',
    parking: '#76777d',
    pool: '#4597a6',
    poolrim: '#e0d9d2',
    path: '#d8cbac',
    footway: '#e0d7ca',
    track: '#cdbb98',
    plaza: '#ded3c3',
    rail: '#9b9389',
    railtrack: '#5f5a56',
    water: '#5e9cab',
    pitch: '#77a45e',
    pitchhard: '#8ea6c2',
    pitchclay: '#c99c86'
  },
  roof: ['#c9a08f', '#e0dad6', '#ebe7e4', '#d6d8dd', '#eeebe8'],
  roofVar: 0.1,
  wall: '#d8c9bc',
  wallMix: 0.2,
  colors: [
    '#ffd6c4', // 0 préssec rosat (el que toca el sol)
    '#a3a6e0', // 1 lavanda de l'ombra
    '#ffe2d6', // 2 halo
    '#b8aee0', // 3 lavanda de l'ombra del relleu
  ],
  // 0 força del préssec · 1 to lavanda de l'ombra · 2 ombra del relleu · 3 halo · 4 premi d'alçada · 5 llum de cel al sòl a l'ombra
  params: [0.6, 0.42, 0.7, 0.06, 0.55, 0.8],
  post: { exposure: 1.24, contrast: 0.3, sat: 1.1, vignette: 0.2 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;

  // ---- detall de material, ancorat al món (s'esvaeix de lluny, mai cel·les) ----
  float hq = floor(inf.g * 255. + .5);
  // posició real de la coberta (càmera perpendicular a alçada uView.w / tan 13°): el detall no hi llisca
  vec2 wT = isBuild(id) ? uView.xy + (w - uView.xy) * (1. - hObj * .2309 / uView.w) : w;
  if (id == 80 && uMpp < 3.) {
    // teula àrab: cada coberta un to, peces, cavalló i liquen (cada escala s'apaga abans de fer menys de 2 px)
    float rr = h12(vec2(hq, 3.3) + floor(wT / 60.) * .17);
    float fT = 1. - smoothstep(.13, .26, uMpp);
    float m = vnoise(wT * .9 + rr * 20.) * .6 + vnoise(wT * 3.1) * .4 * (1. - smoothstep(.16, .32, uMpp));
    vec2 tq = wT * vec2(3.8, 2.6);
    float t = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(.0, .5, abs(fract(tq.x) - .5)) ;
    vec3 tint = mix(vec3(1.03, .97, .95), vec3(.97, .97, 1.0), rr);
    c *= tint * (1. + (m - .5) * .2 + (t * .1 - ridge * .05) * fT);
    float lich = smoothstep(.7, .9, vnoise(wT * .6 + 33. + hq)) * .25;
    c = mix(c, c * vec3(.9, .94, .84), lich);
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 3.) {
    // terrat: rajola de 40 cm, taques de grava i envelliment suau
    float fT = 1. - smoothstep(.2, .4, uMpp);
    vec2 tq = abs(fract(wT / .4) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float pv = h12(floor(wT / .4) + hq) - .5;
    float m = vnoise(wT * .35 + hq) * .6 + vnoise(wT * 1.9) * .4 * (1. - smoothstep(.26, .52, uMpp));
    c *= (1. - .05 * joint) * (1. + pv * .05 * fT + (m - .5) * .1);
  } else if (id == 83 && uMpp < 2.) {
    // nau: xapa grecada est-oest
    float fT = 1. - smoothstep(.06, .12, uMpp);
    float r = sin(wT.y * 6.2832 / .25);
    c *= 1. + r * .035 * fT;
  } else if (isRoad(id) && uMpp < 2.) {
    // asfalt: granulat fi i petites reparacions
    float fT = 1. - smoothstep(.1, 1.2, uMpp);
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .12 * fT;
  }

  // ombra llarga del relleu
  float e0 = elevAt(w);
  float rs = reliefShadow(w, e0 + hObj);

  // què encara veu el sol (suavitzat al sòl per evitar esglaons amb el sol rasant)
  float lod = clamp(log2(2.5 / uMpp), 0., 2.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = isBuild(id) ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .8);
  float lit = smoothstep(.08, .92, litRaw) * rs;
  float shade = 1. - lit;

  // l'ombra del relleu: lavanda clara, mai negra
  vec3 lavR = uC[3] / max(lumOf(uC[3]), .01);
  c *= mix(vec3(1.), lavR * .84, (1. - rs) * uP[2]);

  // ombra: lavanda, conservant el valor
  vec3 lav = uC[1] / max(lumOf(uC[1]), .01);
  float k = isBuild(id) ? .12 : (isRoad(id) ? .06 : (isPaved(id) ? .16 : .26));
  c = mix(c, c * mix(vec3(1.), lav, k), shade * uP[1]);
  // cobertes a l'ombra: el cel del capvespre les aixeca
  if (isBuild(id)) c = mix(c, c * vec3(1.08, 1.05, 1.06) + .01, shade);
  // sòl a l'ombra: el cel del capvespre l'omple de llum lavanda (clar i net, res de fang)
  else if (!isTree(id) && !isPaved(id)) c = mix(c, c * mix(vec3(1.), lav, .25) * 1.12 + uC[1] * .025, shade * uP[5]);

  // préssec: reil·luminem el que veu el sol, més com més alt. Guany normalitzat al canal més fort.
  vec3 gain = uC[0] / max(uC[0].r, 1e-3) * 1.08;
  float dens = texture2D(tFx, texUV(w)).r;
  float up = max(smoothstep(2., 18., hObj), dens * .6) * uP[4] + (isBuild(id) ? .35 : 0.) + (isTree(id) ? .15 : 0.);
  float g = clamp(lit * uP[0] * (.35 + up), 0., 1.);
  bool green = isGreen(id) || dens > .5;
  if (green) g *= .45;
  vec3 cg = c * gain * (1.08 - .16 * smoothstep(.6, .92, lumOf(c)));
  c = mix(c, cg, g);
  if (green) c = mix(vec3(lumOf(c)), c, 1.12) * (1. + .05 * lit);

  // halo
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .55 + gA * .45;
  c += uC[2] * hal * hal * uP[3] * rs;

  // gradat: ombres amb una punta lavanda, altes llums de préssec, comprimides
  float L0 = lumOf(c);
  c = mix(c * vec3(.99, .99, 1.02), c * vec3(1.03, .995, .975), smoothstep(.25, .85, L0));
  c = c / (1. + max(c - .84, 0.) * 1.3);
  return c;
}`,
  },
};
