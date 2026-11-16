// Nit càlida: una ciutat ideal de nit. La lluna dóna el relleu blau-plata (Collserola amb ombres projectades),
// i a sota, l'enllumenat públic real (posicions dels fanals de les dades, lampsAt): bassals càlids que tenyeixen
// el color real de cada superfície, capçals visibles, finestres enceses a les façanes i piscines que brillen.
// Tot el que és petit i brillant es fon en la seva mitjana quan fa menys de ~2 px: res no parpelleja en moure el mapa.
export default {
  id: 'nit-calida',
  name: 'Nit càlida',
  sub: 'Lluna sobre Collserola i carrers daurats de llum amable',
  ui: 'dark',
  bg: '#0a1220',
  // la lluna: plata freda i prou baixa perquè Collserola projecti ombra
  sun: [212, 24, '#cfdcff', 1.6],
  amb: ['#405a8c', 0.55],
  shadow: 0.9,
  cls: {
    base: '#8a8c7a',
    field: '#8f9472',
    grass: '#7e956a',
    scrub: '#73835e',
    bare: '#8e8c7c',
    forest: '#4f6a4c',
    res: '#8f957c',
    ind: '#a19f98',
    edu: '#a39c8a',
    cem: '#848c74',
    golf: '#7c9a68',
    park: '#7a9866',
    sport: '#a19e8e',
    track: '#b38a78',
    water: '#3d6a80',
  },
  under: '#2e4030',
  grain: 0.35,
  hill: 1.3,
  ao: 0.8,
  tree: { on: 1, a: '#243a2c', b: '#3f5a40', c: '#62805a', flat: 0, shadow: 1, scale: 0.95 },
  roles: {
    road: '#4c525a',
    sidewalk: '#a8a196',
    marking: '#c9c4b8',
    parking: '#5a5f66',
    plaza: '#c0b29a',
    path: '#b7a98c',
    footway: '#c2b59c',
    track: '#ab9c80',
    cycleway: '#a0786a',
    rail: '#5d5a56',
    railtrack: '#3a3836',
    water: '#2e5a72',
    pool: '#3b93a2',
    poolrim: '#cfc8bb',
    pitch: '#6f9a62',
    pitchhard: '#6c88a0',
    pitchclay: '#b48a74',
    pitchline: '#e8e6dc',
    parkingdirt: '#a89c84',
  },
  roof: ['#c08a68', '#c2b9a8', '#cfc8b8', '#b4b6b4', '#cdc5b6'],
  roofVar: 0.14,
  wall: '#9a8c7c',
  wallMix: 0.25,
  colors: [
    '#ffb468', // 0 fanal 2700 K
    '#ffcf8e', // 1 fanal 3000 K (places i passeigs)
    '#fff0d8', // 2 capçal del fanal
    '#ffc77e', // 3 finestres
    '#0b1a30', // 4 blau nit de les ombres
    '#9fb8e8', // 5 lluna sobre el relleu
    '#ffd9a0', // 6 halo de la ciutat
  ],
  // 0 força dels fanals, 1 halo, 2 finestres, 3 relleu i lluna, 4 resplendor de lluny, 5 (lliure), 6 lluna
  params: [1.0, 1.0, 1.0, 1.0, 1.0, 0, 0.24],
  post: { exposure: 1.0, contrast: 0.3, vignette: 0.26 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// posició real d'un punt elevat (terrat, façana): la càmera és perpendicular, a alçada uView.w / tan(13°).
// Ancorar-hi els detalls dels edificis evita que llisquin (i parpellegin) quan la càmera es mou.
vec2 trueW(vec2 w, float h) { return uView.xy + (w - uView.xy) * (1. - h * .2309 / uView.w); }
// finestres enceses a les façanes: plantes de 3,1 m i obertures d'1,9 m al llarg del mur, al món real.
// Quan una planta o una obertura fa menys de ~2 px, es fon en la seva mitjana (mai punts que s'encenen i s'apaguen).
float facadeWin(vec2 wT, float hM, float frac) {
  float fwH = max(fwidth(hM), 1e-3);
  float fl = floor(hM / 3.1), fy = fract(hM / 3.1);
  float band = smoothstep(.2, .35, fy) * smoothstep(.85, .7, fy);
  float avgV = smoothstep(.6, 1.5, fwH);
  band = mix(band, .5, avgV);
  vec2 cw = floor(wT / 1.9);
  float on = step(h12(cw + fl * 7.13 + 4.4), frac) * (.7 + .3 * h12(cw + fl));
  on = mix(on, frac * .85, max(smoothstep(.45, .95, uMpp), avgV));
  return on * band * step(1., hM);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;                   // escena il·luminada per la lluna (lineal)
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool b = isBuild(id);
  float hM = inf.g * 100.;
  vec2 wT = b ? trueW(w, hM) : w;
  vec4 fx = texture2D(tFx, texUV(w));

  // teixit urbà (densitat construïda) a dues escales
  float bd = textureLod(tInfo, uv, max(log2(150. / uMpp), 0.)).a;
  float bd2 = textureLod(tInfo, uv, max(log2(500. / uMpp), 0.)).a;
  float urban = smoothstep(.005, .045, max(bd, bd2 * .8));

  // --- llum de lluna: plata blavosa, colors apagats però vius (no gris)
  float lm = lumOf(L);
  vec3 moon = mix(vec3(lm), L, .85) * vec3(.8, .92, 1.1) * uP[6];
  // relleu i ombra projectada de Collserola fora de la ciutat
  float hs = fx.g - .5;
  moon *= 1. + hs * 1.4 * uP[3];
  if (urban < .95) {
    float rs = reliefShadow(w, elevAt(w) + hM);
    moon *= mix(1., mix(.38, 1., rs), (1. - urban) * uP[3]);
  }
  if (isGreen(id)) moon *= vec3(.85, 1.04, 1.02);
  vec3 C = moon;
  // terrats: grava i lloses sota la lluna, molt subtil i ancorat al terrat real
  if (b && id != 90) C *= .93 + .14 * vnoise(wT * 1.7) * (1. - smoothstep(.15, .5, uMpp)) + .07 * smoothstep(.15, .5, uMpp);

  // albedo aproximat: el color de la superfície tal com el veuria el fanal
  vec3 alb = clamp(L * 4.2, 0., 1.);
  alb = mix(vec3(lumOf(alb)), alb, 1.25);
  if (id == 40 || id == 44) alb = max(alb, vec3(.15, .15, .16));
  if (isWater(id)) alb *= .35;

  // qui rep la llum dels fanals
  float recv = b ? (id == 90 ? .8 : (1. - smoothstep(1.5, 6., hM)) * .6) : isTree(id) ? .55 : 1.;

  // --- els fanals reals (posicions de les dades): bassal gaussià que ja s'eixampla i es fon amb la mida del píxel
  vec3 warm = mix(uC[0], uC[1], smoothstep(.3, .7, vnoise(w / 300. + 2.1)));
  vec3 lt = pow(warm, vec3(3.2)); lt *= .6 / lumOf(lt);
  vec3 ltP = pow(uC[1], vec3(2.8)); ltP *= .6 / lumOf(ltP);
  vec3 ltF = mix(lt, ltP, .55);
  float has = step(2., uLampPx);                        // fins que no hi hagi dades, un fil continu sobre el viari
  bool skip = b && id != 90 && hM > 12.;               // terrats alts: no reben cap bassal
  float pool = (has > 0. && !skip) ? lampsAt(w, 5.5, uMpp) : 0.;
  float cap = has > 0. ? lampsAt(w, .45, uMpp) : 0.;
  // la cua llarga de la llum: densitat de fanals del voltant (mitjana a ~25 m, una lectura)
  float tail = has > 0. ? textureLod(uLampTex, texUV(w), 1.6).b : 0.;
  vec3 E = lt * (pool * .85 + tail * .22);
  vec3 halo = lt * (pool + tail * .4);
  vec3 head = (cap * 2.4 * uC[2] * uC[2] + lt * pow(pool, 6.) * .35) * (1. - smoothstep(1.5, 5., uMpp));
  float paved = (id == 40 || id == 37 || id == 50 || id == 44 || id == 35 || id == 36) ? 1. : (id == 33 || id == 41) ? .5 : 0.;
  E = mix(ltF * mix(1., 1.9, smoothstep(4., 14., uMpp)) * (.32 * paved + .012 * (b ? 0. : 1.)), E, has);

  float k = uP[0] * mix(1., urban, .5) * mix(1.7, 1., smoothstep(.35, 1.4, uMpp));
  C += E * recv * k * 2.4 * alb;
  C += halo * k * uP[1] * .03 * (b && hM > 9. ? .35 : 1.);
  C += head * k * uP[1] * .9 * (b && hM > 9. ? .2 : 1.);

  // piscines: fosques com la resta de l'aigua a aquesta hora (l'escena ja les il·lumina com tot); només unes
  // poques tenen el focus de sota encès, tènue, decidit per zones de ~30 m ancorades al món (mai per píxel)
  if (id == 43) C += vec3(.008, .04, .045) * smoothstep(.72, .8, vnoise(w * .033 + 5.7));
  // --- finestres: per plantes, a les façanes; i vessament càlid als patis i voreres del costat
  vec3 wc = uC[3] * uC[3];
  if (id == 90) C += wc * facadeWin(wT, hM, .2 * uP[2]) * .6 * (1. - smoothstep(1.2, 3., uMpp));
  float dens = textureLod(tInfo, uv, max(log2(4. / uMpp), 0.)).a;
  float spill = b ? 0. : smoothstep(.05, .6, dens);
  C += wc * alb * spill * uP[2] * .1 * urban;

  // --- de lluny: la ciutat respira llum càlida (bloom ample des dels mipmaps)
  float farG = smoothstep(1.2, 8., uMpp);
  float g1 = textureLod(tInfo, uv, max(log2(50. / uMpp), 0.)).a;
  C += uC[6] * uC[6] * (g1 * .05 + bd2 * bd2 * .14) * uP[4] * farG;
  C += uC[6] * uC[6] * bd2 * .008 * uP[4];

  C *= min(1., 1.7 / max(max(C.r, C.g), max(C.b, 1e-4)));
  vec3 c = tone(C);
  // ombres cap al blau nit, mai negre
  float lc = lumOf(c);
  c = mix(c, uC[4] + c * .85, .3 * (1. - smoothstep(0., .35, lc)));
  // la lluna ressegueix el relleu de Collserola
  c += uC[5] * max(hs, 0.) * .12 * (1. - urban) * uP[3];
  return c;
}`,
  },
};
