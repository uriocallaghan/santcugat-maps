// Capvespre rosat: els deu minuts just després de la posta. El sol ja s'ha amagat darrere el Montserrat;
// el cel fa de llum: rosa i lila per ponent, blau lavanda per llevant. Res no fa ombra dura, només un últim
// resplendor rosat que toca els vessants i els terrats que miren a ponent. Als carrers s'acaben d'encendre
// els fanals (posicions reals, lampsAt) i les finestres comencen a vessar llum càlida.
//
// Passada pròpia:
//  - llum del cel: degradat rosa (ponent) → lavanda (llevant) ancorat al món, conservant el valor de cada superfície.
//  - resplendor (afterglow): rosa suau sobre el que mira a ponent i el que és alt; aigua que reflecteix el cel.
//  - fanals reals: bassal càlid, capçal i una cua suau; de lluny es fonen en la seva mitjana (mai punts que parpellegen).
//  - finestres a les façanes, ancorades a la posició real de la façana i fosas a la mitjana quan són sota els 2 px.
export default {
  id: 'capvespre-rosat',
  name: 'Capvespre rosat',
  sub: 'Cel rosa i lila, i els fanals que s\'acaben d\'encendre',
  ui: 'dark',
  bg: '#2a2840',
  // l'últim resplendor de ponent: molt baix, rosat i feble, ombres toves
  sun: [292, 7, '#ffa8b4', 0.75],
  amb: ['#93a0d6', 0.95],
  shadow: 0.45,
  cls: {
    base: '#b4ad9c',
    field: '#bdb491',
    grass: '#7f9a72',
    scrub: '#788d70',
    bare: '#bfb4a0',
    forest: '#557760',
    res: '#a5a48e',
    ind: '#b0b0b0',
    edu: '#b4ae9f',
    cem: '#92a08a',
    golf: '#78a06e',
    park: '#749c6c',
    sport: '#aeae9f',
    track: '#bf8f88',
    water: '#5a8aa8',
  },
  under: '#3a5546',
  grain: 0.5,
  hill: 1.2,
  ao: 0.75,
  tree: { on: 1, a: '#2a4639', b: '#4a7058', c: '#86ab82', flat: 0, shadow: 0.6, scale: 1 },
  roles: {
    road: '#5a5c6c',
    sidewalk: '#b8b4bc',
    marking: '#dcdae0',
    parking: '#666878',
    plaza: '#c8c0c0',
    path: '#c8bcac',
    footway: '#cfc6bc',
    track: '#bfb29c',
    cycleway: '#b4827c',
    rail: '#86828a',
    railtrack: '#525058',
    water: '#5a90b0',
    pool: '#3e93a3',
    poolrim: '#d8d3d8',
    pitch: '#6a9a68',
    pitchhard: '#7c98bc',
    pitchclay: '#bc9088',
  },
  roof: ['#ab8a84', '#b4b0b4', '#c0bdc0', '#adb2bc', '#c2c0c2'],
  roofVar: 0.1,
  wall: '#c0b2b4',
  wallMix: 0.2,
  colors: [
    '#ff9fb4', // 0 rosa del cel de ponent
    '#a9a4e6', // 1 lavanda del cel de llevant
    '#ffb466', // 2 fanal 2700 K
    '#ffc884', // 3 fanal 3000 K
    '#fff0dc', // 4 capçal del fanal
    '#ffc485', // 5 finestres
    '#ffb8b0', // 6 resplendor (afterglow)
    '#2c2a52', // 7 ombra profunda (indi)
    '#ffd2a8', // 8 respiració càlida de la ciutat
  ],
  // 0 fanals · 1 halo i capçals · 2 finestres · 3 resplendor rosat · 4 degradat rosa–lila del cel
  // 5 claror general (exposició del capvespre) · 6 respiració càlida de lluny · 7 aigua que reflecteix el cel
  params: [1.0, 1.0, 1.0, 1.0, 1.0, 0.7, 1.0, 1.0],
  post: { exposure: 1.0, contrast: 0.38, vignette: 0.24 },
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
  float band = mix(smoothstep(.2, .35, fy) * smoothstep(.85, .7, fy), .5, avgV);
  vec2 cw = floor(wT / 1.9);
  float on = step(h12(cw + fl * 7.13 + 4.4), frac) * (.7 + .3 * h12(cw + fl));
  on = mix(on, frac * .85, max(smoothstep(.45, .95, uMpp), avgV));
  return on * band * step(1., hM);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;               // lineal HDR
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool b = isBuild(id);
  float hM = inf.g * 100.;
  vec2 wT = b ? trueW(w, hM) : w;
  vec4 fx = texture2D(tFx, texUV(w));
  float bd = textureLod(tInfo, uv, max(log2(160. / uMpp), 0.)).a;
  float bd2 = textureLod(tInfo, uv, max(log2(500. / uMpp), 0.)).a;
  float urban = smoothstep(.006, .05, max(bd, bd2 * .8));

  // ---- detall de material a prop, al món real (s'esvaeix abans de fer-se més petit que el píxel) ----
  if (id == 80) {
    float m = vnoise(wT * .9) * .6 + vnoise(wT * 3.1) * .4 * (1. - smoothstep(.2, .5, uMpp));
    L *= 1. + (m - .5) * .18 * (1. - smoothstep(.5, 2., uMpp));
  } else if (b && id != 90) {
    float m = vnoise(wT * .35) * .6 + vnoise(wT * 1.9) * .4 * (1. - smoothstep(.3, .8, uMpp));
    L *= 1. + (m - .5) * .1 * (1. - smoothstep(.6, 2.5, uMpp));
  } else if (isRoad(id)) {
    float a = vnoise(w * .5) * .6 + vnoise(w * 4.) * .4 * (1. - smoothstep(.1, .3, uMpp));
    L *= 1. + (a - .5) * .12 * (1. - smoothstep(.4, 2., uMpp));
  }

  // ---- llum del cel: rosa per ponent, lavanda per llevant (degradat ancorat al món, amb ondulació suau)
  vec3 pk = uC[0] * uC[0]; pk /= lumOf(pk);
  vec3 lv = uC[1] * uC[1]; lv /= lumOf(lv);
  float west = smoothstep(11000., 1000., w.x + 900. * (vnoise(w / 2600.) - .5));
  vec3 sky = mix(vec3(1.), mix(lv, pk, mix(.15, .55, west) * uP[4]), .4);
  float lit = smoothstep(.1, .9, mix(inf.b, textureLod(tInfo, uv, clamp(log2(1.2 / uMpp), 0., 1.2)).b, .6));
  // el cel fa de llum: tinta el que és a l'ombra més que el que encara rep el resplendor
  L *= mix(sky, mix(vec3(1.), sky, .5), lit);
  if (isGreen(id)) L *= vec3(.92, 1.04, 1.02);      // la vegetació, fresca, mai grisa
  float hs = fx.g - .5;
  L *= 1. + hs * mix(.9, .5, urban);
  // resplendor (afterglow): el que mira a ponent i el que és alt guarda un rosa tènue
  vec3 ag = uC[6] * uC[6]; ag /= max(ag.r, 1e-3);
  float up = smoothstep(3., 30., hM) * .7 + (b ? .3 : 0.) + (isTree(id) ? .2 : 0.) + clamp(hs * 1.6, 0., .6);
  L = mix(L, L * mix(vec3(1.), ag, .6) * 1.1, clamp(lit * up * .5 * uP[3], 0., 1.));
  // l'aigua reflecteix el cel
  if (isWater(id)) L = mix(L, sky * (.05 + lumOf(L) * .6), .55 * uP[7]);
  L *= uP[5];

  // ---- receptors de la llum dels fanals
  vec3 alb = clamp(L * 3.6, 0., 1.);
  alb = mix(vec3(lumOf(alb)), alb, .45);              // el fanal mana sobre el color del cel
  if (id == 40 || id == 44) alb = max(alb, vec3(.14, .14, .16));
  if (isWater(id)) alb *= .35;
  float recv = b ? (id == 90 ? .75 : (1. - smoothstep(2., 8., hM)) * .6) : isTree(id) ? .5 : 1.;

  // ---- fanals reals: acabats d'encendre
  vec3 warm = mix(uC[2], uC[3], smoothstep(.3, .7, vnoise(w / 280. + 4.2)));
  vec3 lt = pow(warm, vec3(2.7)); lt *= .62 / lumOf(lt);
  float has = step(2., uLampPx);
  bool skip = b && id != 90 && hM > 12.;
  float pool = (has > 0. && !skip) ? lampsAt(w, 5., uMpp) : 0.;
  float cap = has > 0. ? lampsAt(w, .42, uMpp) : 0.;
  float tail = has > 0. ? textureLod(uLampTex, texUV(w), 1.6).b : 0.;
  float paved = (id == 40 || id == 37 || id == 50 || id == 44 || id == 35 || id == 36) ? 1. : 0.;
  vec3 E = mix(lt * paved * .3, lt * (pool * .8 + tail * .2), has);
  float near = 1. - smoothstep(1.5, 5., uMpp);
  vec3 head = (cap * 2.2 * uC[4] * uC[4] + lt * pow(pool, 6.) * .3) * near;
  float kL = uP[0] * mix(1., urban, .5) * mix(1.5, 1., smoothstep(.35, 1.4, uMpp)) * mix(1., .75, lit);
  L += E * alb * recv * kL * 2.2;
  L += lt * (pool + tail * .4) * kL * uP[1] * .012 * (b && hM > 8. ? .4 : 1.);
  L += head * kL * uP[1] * .9 * (b && hM > 8. ? .25 : 1.);

  // piscines: fosques com la resta de l'aigua a aquesta hora (l'escena ja les il·lumina com tot); només unes
  // poques tenen el focus de sota encès, tènue, decidit per zones de ~30 m ancorades al món (mai per píxel)
  if (id == 43) L += vec3(.008, .04, .045) * smoothstep(.72, .8, vnoise(w * .033 + 5.7));
  // ---- finestres a les façanes i vessament al peu dels edificis
  vec3 wc = uC[5] * uC[5];
  if (id == 90) L += wc * facadeWin(wT, hM, .24 * uP[2]) * .5 * (1. - smoothstep(1.2, 3., uMpp));
  float dens = textureLod(tInfo, uv, max(log2(3. / uMpp), 0.)).a;
  L += wc * alb * (b ? 0. : smoothstep(.05, .6, dens)) * uP[2] * .08 * urban;

  // ---- de lluny, la ciutat respira llum càlida
  float farG = smoothstep(1.2, 8., uMpp);
  float g1 = textureLod(tInfo, uv, max(log2(45. / uMpp), 0.)).a;
  L += uC[8] * uC[8] * (g1 * .035 + bd2 * bd2 * .1) * uP[6] * farG;

  L *= min(1., 1.6 / max(max(L.r, L.g), max(L.b, 1e-4)));
  vec3 c = tone(L);
  // gradat: ombres cap a l'indi profund, llums altes rosades i comprimides
  float L0 = lumOf(c);
  c = mix(c, uC[7] + c * .85, .32 * (1. - smoothstep(0., .4, L0)));
  c = mix(c * vec3(.98, .98, 1.03), c * vec3(1.03, .99, .98), smoothstep(.35, .85, L0));
  c = c / (1. + max(c - .86, 0.) * 1.3);
  return mix(vec3(lumOf(c)), c, .86);
}`,
  },
};
