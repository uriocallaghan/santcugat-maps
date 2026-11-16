// Hora blava: vint minuts després de la posta, cel de cobalt i la xarxa de fanals que s'encén
// L'enllumenat es calcula a la passada final amb els fanals reals (lampsAt, posicions de les dades): cada fanal fa
// un bassal que il·lumina el sòl segons la seva claredat, toca les façanes baixes i no puja als terrats.
// Els bassals i els capçals s'eixamplen i es fonen en la seva mitjana quan fan menys de ~2 px: no parpellegen.
export default {
  id: 'blava',
  name: 'Hora blava',
  sub: 'Vint minuts després de la posta, els carrers s\'omplen de llum càlida',
  ui: 'dark',
  bg: '#0e1730',
  sun: [284, 5, '#ffb59a', 0.35],
  amb: ['#5c88d0', 0.8],
  shadow: 0.18,
  cls: {
    base: '#7a808b',
    field: '#848a8f',
    grass: '#6a7a73',
    scrub: '#6a7a74',
    bare: '#858990',
    forest: '#53706a',
    res: '#757b86',
    ind: '#7b808a',
    edu: '#7a7f89',
    cem: '#6f7880',
    golf: '#6c7d74',
    park: '#667a74',
    sport: '#7b818c',
    track: '#8c7b80',
    water: '#33507c',
  },
  under: '#3e5856',
  grain: 0.5,
  hill: 1.25,
  ao: 0.75,
  tree: { on: 1, a: '#29423f', b: '#43625c', c: '#6a8781', flat: 0, shadow: 0.5, scale: 0.95 },
  roles: {
    road: '#363c48',
    sidewalk: '#737985',
    marking: '#8e939d',
    parking: '#474d59',
    plaza: '#80848c',
    path: '#9c9fa6',
    footway: '#a2a5ac',
    track: '#959aa0',
    rail: '#50545d',
    railtrack: '#33363e',
    water: '#33527f',
    pool: '#3a93a3',
    poolrim: '#ced3da',
    pitch: '#6f8a84',
    pitchhard: '#71839b',
    pitchclay: '#937f80',
  },
  lamps: [0, '#ffa860'],
  roof: ['#b89d97', '#b9c0ca', '#c9cfd8', '#adb6c2', '#cdd2d9'],
  roofVar: 0.1,
  wall: '#76767f',
  wallMix: 0.2,
  windows: [0, '#ffb060'],
  colors: [
    '#0a1838', // 0 ombra profunda (cobalt)
    '#ffad5e', // 1 fanal 2700 K (vapor de sodi blanc / LED càlid)
    '#ffc07c', // 2 fanal 3000 K
    '#ffe9cc', // 3 LED 4000 K de les avingudes
    '#ffc98a', // 4 llum de finestres
    '#ff8f8a', // 5 resplendor rosat de l'oest
  ],
  // 0 força dels bassals, 1 halo (bloom), 2 vessament de finestres, 3 resplendor oest, 4 relleu, 5 rosa a les solanes,
  // 6 resplendor urbà de lluny, 7 (lliure)
  params: [1.0, 1.0, 1.0, 0.02, 1.1, 0.08, 1.0, 22],
  post: { exposure: 0.98, contrast: 0.4, vignette: 0.24 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;              // lineal HDR
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool b = isBuild(id);
  float hM = inf.g * 100.;                          // alçada sobre el terreny (m)
  vec4 fx = texture2D(tFx, texUV(w));
  // on hi ha ciutat (densitat construïda en ~160 m) hi ha enllumenat; als boscos i camps, no
  float bd = textureLod(tInfo, uv, max(log2(160. / uMpp), 0.)).a;
  float urban = smoothstep(.006, .05, bd);
  float core = smoothstep(.04, .1, bd);            // camins i carrils bici només s'enllumenen dins la trama urbana

  // --- gradació de l'hora blava, sobre la llum ambient (abans d'afegir-hi els fanals)
  L *= vec3(.80, .97, 1.);
  float hs = fx.g - .5;
  L *= 1. + hs * uP[4];
  L *= 1. + .45 * (1. - urban);
  if (isGreen(id)) L *= vec3(.86, 1.06, 1.);          // vegetació: blau verdós, no gris                     // bosc i camps sota el cel encara clar

  // --- receptors: el sòl rep tota la llum, les façanes baixes una part, els arbres la vora, els terrats gens
  float recv = b ? (id == 90 ? .75 : 1. - smoothstep(3.5, 8., hM)) : isTree(id) ? .45 : 1.;
  float alb = clamp(lumOf(L) * 2.4, .07, .7);       // claredat aproximada de la superfície
  if (id == 40) alb = max(alb, .16);                // l'asfalt fa un bassal visible
  if (isWater(id)) alb *= .3;

  // --- els fanals reals (posicions de les dades, lampsAt): bassal gaussià que s'eixampla i es fon amb el píxel
  float led = smoothstep(.76, .82, vnoise(w / 450. + 7.3));      // alguns eixos amb LED neutre
  vec3 warm = mix(uC[1], uC[2], vnoise(w / 260.));               // barris de 2700 K i 3000 K
  vec3 ltW = warm * warm; ltW *= .62 / lumOf(ltW);                 // mateixa potència per a càlids i LED
  vec3 ltL = uC[3] * uC[3]; ltL *= .62 / lumOf(ltL);
  vec3 lt = mix(ltW, ltL, led);
  float has = step(2., uLampPx);
  bool skip = b && id != 90 && hM > 12.;
  float pool = (has > 0. && !skip) ? lampsAt(w, 5.5, uMpp) : 0.;
  float cap = has > 0. ? lampsAt(w, .42, uMpp) : 0.;
  float tail = has > 0. ? textureLod(uLampTex, texUV(w), 1.6).b : 0.;
  // sense dades de fanals: un fil continu sobre el viari (la mitjana del que es veuria)
  float paved = (id == 40 || id == 37 || id == 50 || id == 44 || id == 35 || id == 36) ? 1. : 0.;
  vec3 E = mix(lt * (.34 * paved + .07 * (b ? 0. : 1.)), lt * (pool * .9 + tail * .22), has);
  vec3 halo = lt * (pool + tail * .4);
  vec3 head = (mix(lt, vec3(.8), .5) * cap * 2.2 + lt * pow(pool, 6.) * .3) * (1. - smoothstep(1.5, 5., uMpp));

  float k = uP[0] * urban * mix(1.35, 1., smoothstep(.4, 1.6, uMpp));   // de prop, bassals més definits
  L += E * alb * recv * k * 5.2;
  L += halo * k * uP[1] * .022 * (b && hM > 8. ? .4 : 1.);             // dispersió a l'aire: també toca els terrats
  L += head * k * uP[1] * .9 * (b && hM > 8. ? .25 : 1.);

  // piscines: fosques com la resta de l'aigua a aquesta hora (l'escena ja les il·lumina com tot); només unes
  // poques tenen el focus de sota encès, tènue, decidit per zones de ~30 m ancorades al món (mai per píxel)
  if (id == 43) L += vec3(.008, .04, .045) * smoothstep(.72, .8, vnoise(w * .033 + 5.7));
  // finestres: la llum interior vessa a voreres i patis, al peu de les façanes
  float nearW = 1. - smoothstep(.6, 3.5, uMpp);
  float dens = textureLod(tInfo, uv, max(log2(2.5 / uMpp), 0.)).a;
  float spill = b ? 0. : smoothstep(.05, .6, dens);
  L += uC[4] * spill * uP[2] * .05 * nearW * urban;

  // de lluny, la ciutat respira llum càlida (bloom ample a partir dels mipmaps de densitat construïda)
  float farG = smoothstep(1.5, 8., uMpp);
  float g1 = textureLod(tInfo, uv, max(log2(40. / uMpp), 0.)).a;
  float g2 = textureLod(tInfo, uv, max(log2(140. / uMpp), 0.)).a;
  L += warm * warm * (g1 * .05 + g2 * g2 * .12) * uP[6] * farG;

  L *= min(1., 1.6 / max(max(L.r, L.g), max(L.b, 1e-4)));   // sostre suau: el to no ha de passar de mare
  vec3 c = tone(L);
  // ombres cap al cobalt profund, sense morat; solanes amb l'últim rosa
  c = mix(c, uC[0] + c * .9, .25 * (1. - smoothstep(0., .4, lumOf(c))));
  c += uC[5] * max(hs, 0.) * uP[5] * (1. - urban * .7);
  float west = smoothstep(9000., -1500., w.x);
  c += uC[5] * west * uP[3];
  return c;
}`,
  },
};
