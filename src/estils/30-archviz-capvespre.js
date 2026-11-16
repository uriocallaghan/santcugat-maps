// Capvespre d'arquitecte: el pla final d'un render d'arquitectura.
// Sol rasant de posta per ponent, de coral rosat (elegant, no vermell), cel rosa-violeta que omple les ombres
// de llum lluminosa, i la ciutat que s'encén: interiors càlids que vessen a les voreres, fanals reals als carrers
// (lampsAt), piscines il·luminades. La passada pròpia afegeix l'ombra del relleu, el contrast càlid/fred i tota
// la llum artificial, ancorada al món real. Les llums petites es fonen en la seva mitjana sota els ~2 px.
export default {
  id: 'archviz-capvespre',
  name: 'Capvespre d\'arquitecte',
  sub: 'L\'últim sol rosat i la ciutat que s\'encén per dins',
  ui: 'light',
  bg: '#e3dde4',
  sun: [262, 6, '#ffcab6', 2.45],
  amb: ['#8d86bd', 0.62],
  shadow: 1,
  cls: {
    base: '#bdb69c',
    field: '#c8bf9c',
    grass: '#7e9a5e',
    scrub: '#7f8f59',
    bare: '#cbc2aa',
    forest: '#4c6b40',
    res: '#a5a783',
    ind: '#bbb7ae',
    edu: '#c4b8a0',
    cem: '#9ea47e',
    golf: '#7a9c5c',
    park: '#78995a',
    sport: '#bdb6a2',
    track: '#c3978a',
    water: '#4f8f9f'
  },
  under: '#33472f',
  grain: 0.75,
  hill: 1.2,
  ao: 0.7,
  tree: { on: 1, a: '#26402f', b: '#4b6d40', c: '#7a9a5c', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5d636d',
    sidewalk: '#d4cdc2',
    marking: '#ece8e0',
    parking: '#686d76',
    pool: '#3f97a6',
    poolrim: '#e2dcd2',
    path: '#d6c8a8',
    footway: '#dcd2c2',
    track: '#cbb994',
    plaza: '#dcd1bf',
    rail: '#958e86',
    railtrack: '#5c5853',
    water: '#5797a8',
    pitch: '#6b9a58',
    pitchhard: '#86a3c0',
    pitchclay: '#c4998a'
  },
  roof: ['#c99d85', '#dbd8d2', '#e9e7e2', '#d3d6db', '#ebe9e4'],
  roofVar: 0.1,
  wall: '#d6c8b8',
  wallMix: 0.2,
  colors: [
    '#ffdccd', // 0 coral rosat: el que encara veu el sol
    '#7d76b2', // 1 rosa-violeta de capvespre a les ombres
    '#ffbe78', // 2 llum d'interior (finestres, aparadors)
    '#ffbb70', // 3 fanal (bassal)
    '#fff3dc', // 4 nucli del fanal
    '#74c6c8', // 5 focus de piscina (tènue, només unes poques)
    '#ffd9a6', // 6 resplendor de la ciutat
    '#9a8ec8', // 7 ombra del relleu
  ],
  // 0 coral rosat · 1 violeta d'ombra · 2 ombra del relleu · 3 interiors · 4 fanals · 5 piscines · 6 resplendor · 7 exposició d'ombra
  params: [0.62, 1.0, 0.65, 1.0, 1.0, 1.0, 1.0, 1.0],
  post: { exposure: 1.26, contrast: 0.26, sat: 1.04, vignette: 0.24 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// posició real d'un punt elevat (terrat, façana): la càmera és perpendicular, a alçada uView.w / tan(13°)
vec2 trueW(vec2 w, float h) { return uView.xy + (w - uView.xy) * (1. - h * .2309 / uView.w); }
// finestres enceses: plantes de 3,1 m i obertures d'1,9 m, a la façana real; sota ~2 px, la mitjana
float facadeWin(vec2 wT, float hM, float frac) {
  float fwH = max(fwidth(hM), 1e-3);
  float fl = floor(hM / 3.1), fy = fract(hM / 3.1);
  float avgV = smoothstep(.6, 1.5, fwH);
  float band = mix(smoothstep(.22, .36, fy) * smoothstep(.86, .7, fy), .48, avgV);
  vec2 cw = floor(wT / 1.9);
  float on = step(h12(cw + fl * 7.13 + 4.4), frac) * (.7 + .5 * h12(cw + fl));
  on = mix(on, frac * .95, max(smoothstep(.45, .95, uMpp), avgV));
  return on * band * step(.6, hM);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  bool paved = isPaved(id) && id != 38 && id != 39;

  // ---- detall de material (ancorat al terrat real; cada patró s'esvaeix abans de fer menys de ~2 px) ----
  float hq = floor(inf.g * 255. + .5);
  vec2 wT = bld ? trueW(w, hObj) : w;
  if (id == 80 && uMpp < 2.5) {
    float fT = 1. - smoothstep(.13, .26, uMpp);
    vec2 tq = wT * vec2(3.8, 2.6);
    float t = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(.0, .5, abs(fract(tq.x) - .5));
    float m = vnoise(wT * .8 + hq) * .6 + vnoise(wT * 3.) * .4 * (1. - smoothstep(.17, .34, uMpp));
    c *= 1. + ((m - .5) * .16 + (t * .1 - ridge * .05) * fT) * (1. - smoothstep(1.2, 2.5, uMpp));
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    float fT = 1. - smoothstep(.12, .25, uMpp);
    vec2 tq = abs(fract(wT / .5) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float m = vnoise(wT * .35 + hq) * .6 + vnoise(wT * 1.9) * .4 * (1. - smoothstep(.26, .52, uMpp));
    c *= (1. - .05 * joint) * (1. + (m - .5) * .09 * (1. - smoothstep(1.2, 2.5, uMpp)));
  } else if (id == 83 && uMpp < 2.) {
    c *= 1. + sin(wT.y * 25.13) * .035 * (1. - smoothstep(.06, .12, uMpp));
  } else if (isRoad(id) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .1 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- llum del sol: què encara el veu ----
  float e0 = elevAt(w);
  float rs = reliefShadow(w, e0 + hObj);
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35);
  float lit = smoothstep(.08, .92, litRaw) * rs;
  float shade = 1. - lit;

  // ombra del relleu: blau clar de cel, mai negre
  vec3 relT = uC[7] / max(lumOf(uC[7]), .01);
  c *= mix(vec3(1.), relT * .8, (1. - rs) * uP[2]);

  // ombres: hora blava, més baixes de valor i fredes però lluminoses (slate, mai saturat ni fang)
  float Lc = lumOf(c);
  bool green0 = isGreenGround(id) || texture2D(tFx, texUV(w)).r > .5;
  vec3 sh = mix(c, vec3(Lc), bld ? .45 : (isTree(id) || green0 ? .05 : .2)) * mix(vec3(1.), uC[1] / max(lumOf(uC[1]), .01), bld ? .04 : .14);
  sh *= (bld ? .86 : (isTree(id) || green0 ? .8 : .83)) * uP[7];
  if (!bld && !isTree(id) && !paved) sh += uC[1] * .03;   // el cel omple el sòl obert
  c = mix(c, sh, shade * uP[1]);

  // xampany: el que veu el sol, més com més alt (l'últim sol toca les cobertes)
  float dens = texture2D(tFx, texUV(w)).r;
  bool green = isGreen(id) || dens > .5;
  float up = max(smoothstep(2., 20., hObj), dens * .5) * .6 + (bld ? .4 : .1);
  float g = clamp(lit * uP[0] * up * (green ? .22 : 1.), 0., 1.);
  vec3 gain = uC[0] / max(uC[0].r, 1e-3) * 1.07;
  c = mix(c, c * gain * (1.06 - .14 * smoothstep(.6, .92, lumOf(c))), g);

  // capvespre global: el que no rep sol, violeta i una mica més baix; el que el rep, rosat; el verd perd saturació
  c *= mix(vec3(.93, .91, 1.02), vec3(1.045, .985, .96), lit);
  if (green) {
    float Lg = lumOf(c);
    c = mix(vec3(Lg), c, mix(.8, .86, lit)) * mix(vec3(.95, 1., 1.03), vec3(1.04, 1.01, .93), lit);
  }

  // ---- la ciutat s'encén ----
  // densitat construïda (mipmaps): on hi ha trama urbana
  float d0 = textureLod(tInfo, uv, clamp(log2(7. / uMpp), 0., 12.)).a;    // ~7 m: just al peu d'un edifici
  float d1 = textureLod(tInfo, uv, clamp(log2(110. / uMpp), 0., 12.)).a;
  float d2 = textureLod(tInfo, uv, clamp(log2(450. / uMpp), 0., 12.)).a;
  float urb = smoothstep(.03, .18, max(d1, d2 * .9));
  float near = 1. - smoothstep(1.5, 5., uMpp);     // detall resolt (fanals, finestres)
  float alb = .55 + .9 * clamp(lumOf(c), 0., .75);
  vec3 add = vec3(0.);
  float dark = .35 + .65 * shade;                    // la llum artificial es llegeix a l'ombra

  // 1) llum d'interior que vessa a voreres i places al peu dels edificis (aparadors, portals)
  if (!bld && !isTree(id)) {
    float spill = smoothstep(.03, .3, d0) * (1. - smoothstep(.6, .95, d0));
    float rec = (id == 37 || id == 50 || id == 35) ? 1. : (isRoad(id) ? .35 : (isGreenGround(id) ? .2 : .4));
    float flick = .7 + .6 * vnoise(w * .09 + 7.);    // no tots els baixos tenen el mateix llum
    add += uC[2] * spill * rec * flick * .16 * uP[3] * urb * near;
  }
  // 2) finestres a les façanes, per plantes (a la façana real, fosas a la mitjana quan són sota els 2 px)
  if (id == 90) add += uC[2] * facadeWin(wT, hObj, .3) * .26 * near * uP[3];
  // 3) fanals reals (lampsAt): bassal, capçal i una cua suau; ja s'eixamplen i es fonen amb la mida del píxel
  if (uLampPx >= 2.) {
    float recv = paved ? 1. : isTree(id) ? .12 : bld ? (id == 90 ? .5 : .08) : .3;
    float pool = (bld && id != 90 && hObj > 8.) ? 0. : lampsAt(w, 4.5, uMpp);
    float core = lampsAt(w, .4, uMpp) * (bld && hObj > 8. ? .25 : 1.);
    float tail = textureLod(uLampTex, texUV(w), 1.6).b;
    add += (uC[3] * (pool * 1.5 + tail * .3) * recv * alb * .4 + mix(uC[3], uC[4], .5) * core * .55 * (1. - smoothstep(1.5, 5., uMpp))) * uP[4];
  } else if (paved) {
    float far = urb * uP[4];                        // sense dades de fanals: un fil càlid continu sobre el viari
    c = mix(c, c * vec3(1.1, 1.0, .88) + uC[3] * .06, far * .6);
  }
  // 4) piscines: aigua fosca al capvespre com la resta; unes poques amb el focus de sota encès, tènue,
  //    decidit per zones de ~30 m ancorades al món (mai per píxel); de prop, una ondulació suau
  if (id == 43) {
    float on = smoothstep(.72, .8, vnoise(w * .033 + 5.7));
    float rip = near > 0. ? vnoise(w * 1.3) * .5 + vnoise(w * 3.7) * .5 : .5;
    add += uC[5] * (.05 + .03 * rip) * on * uP[5];
  }
  c += add * dark;

  // 5) resplendor càlida de la ciutat (bloom ampli dels mips), més visible on hi ha ombra
  float haze = d1 * .5 + d2 * .5;
  float sB = textureLod(tInfo, uv, clamp(log2(200. / uMpp), 0., 12.)).b;
  c += uC[6] * smoothstep(.04, .5, haze) * (.05 + .07 * (1. - sB)) * uP[6];

  // ---- gradat d'arquitecte: negres aixecats freds, altes llums càlides comprimides ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.985, .975, 1.04), c * vec3(1.04, .985, .975), smoothstep(.2, .8, L0));
  c += vec3(.012, .008, .02) * (1. - smoothstep(.02, .35, L0));
  // espatlla que conserva el to (no torna groc-verd el blanc)
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .78) c *= (.78 + .2 * (1. - exp(-(mx - .78) / .2))) / mx;
  return c;
}`,
  },
};
