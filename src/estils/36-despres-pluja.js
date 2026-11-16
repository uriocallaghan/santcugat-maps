// Després de la pluja: una tempesta d'estiu acaba de passar per sobre del Vallès.
// Sol baix de ponent que trenca entre els núvols: les ombres dels cúmuls (reals, del camp de núvols de l'escena)
// llisquen sobre la ciutat mentre el sol encén a trossos les teulades molles.
// La passada pròpia mulla les superfícies: asfalt fosc amb una pàtina de cel, teules més saturades,
// xapes que fan de mirall i bassals NOMÉS on és versemblant (terrats plans, calçades, aparcaments i places
// planers), dibuixats amb soroll ancorat al món. Els bassals reflecteixen el cel de veritat: blau rentat
// i la base dels núvols que passen, amb la paral·laxi d'un mirall. Verds rentats, vius però naturals.
// Res inventat: només les dades reals, mullades i reil·luminades.
export default {
  id: 'despres-pluja',
  name: 'Després de la pluja',
  sub: 'La tempesta s\'allunya i el sol baix encén els carrers molls',
  ui: 'light',
  animate: true,
  bg: '#d2d8dc',
  sun: [256, 17, '#ffd4a0', 2.45],
  amb: ['#7d91b8', 0.56],
  shadow: 1,
  clouds: 0.8,
  cls: {
    base: '#958d72',
    field: '#988b68',
    grass: '#517c42',
    scrub: '#56703a',
    bare: '#948770',
    forest: '#355e31',
    res: '#7a8762',
    ind: '#a7a49c',
    edu: '#aca286',
    cem: '#728660',
    golf: '#4f8043',
    park: '#4f7c41',
    sport: '#a39c86',
    track: '#a86a55',
    water: '#3f7a8c'
  },
  under: '#2a4424',
  grain: 0.6,
  hill: 1.15,
  ao: 0.78,
  tree: { on: 1, a: '#173320', b: '#35622e', c: '#6c9447', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#3e434a',
    sidewalk: '#a6a198',
    marking: '#e4e2dc',
    parking: '#4c5158',
    pool: '#3c9dab',
    poolrim: '#dedad2',
    path: '#a8936c',
    footway: '#b3a994',
    cycleway: '#94584a',
    track: '#9f8b66',
    plaza: '#ada393',
    rail: '#7a736a',
    railtrack: '#3f3c38',
    water: '#3d7486',
    pitch: '#4c7d3d',
    pitchhard: '#6d8aa3',
    pitchclay: '#a66c52',
    pitchline: '#e6e6de',
    parkingdirt: '#9a8566'
  },
  roof: ['#93604f', '#b3aea6', '#c3bfb7', '#a9aeb4', '#c2beb6'],
  roofVar: 0.12,
  wall: '#c8b8a3',
  wallMix: 0.2,
  colors: [
    '#5f88bf', // 0 cel rentat al zenit (el que es veu als bassals)
    '#d9d0cc', // 1 base dels núvols tocada pel sol baix
    '#8e95a6', // 2 núvol gruixut, gris de pluja
    '#ffe2bd', // 3 sol daurat sobre el mullat
    '#5a6f9a', // 4 blau fred de l'ombra dels núvols
    '#8aa4cf', // 5 ombra del relleu
  ],
  // 0 mullat · 1 bassals · 2 reflex del cel · 3 sol daurat · 4 ombra dels núvols · 5 ombra del relleu · 6 verds · 7 vapor del bosc
  params: [1.0, 1.0, 1.0, 1.0, 1.0, 0.7, 1.0, 1.0],
  post: { exposure: 1.2, contrast: 0.32, sat: 1.04, vignette: 0.22 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// altitud amb una sola lectura (texel més proper): per a mostres llunyanes, on la suavitat ja la dóna la distància
float elevNear(vec2 w) { return hgt(ivec2(texUV(w) * uHeightPx)); }
// ombra del relleu (Collserola) amb ~12 lectures en lloc de ~40: els dos primers passos bilineals, la resta d'un texel
float reliefLite(vec2 w, float e0) {
  float sh = 1., s = 10.;
  for (int i = 0; i < 6; i++) {
    vec2 p = w - uShadowW * s;
    float d = (i < 2 ? elevAt(p) : elevNear(p)) - (e0 + s);
    sh = min(sh, 1. - smoothstep(-3., 8., d));
    s *= 2.;
  }
  return sh;
}
// el cel que es veu en un mirall horitzontal: el raig de vista reflectit puja i talla la capa de núvols
// (~1400 m); per això el reflex llisca respecte al terra quan la càmera es mou, com en un bassal de veritat
vec3 skyMirror(vec2 w) {
  vec2 tanV = (w - uView.xy) * (.2309 / uView.w);   // FOV 26°: tangent del raig de vista
  vec2 q = w + tanV * 1400.;
  float cc = cloudCover(q);
  float v = vnoise(q / 180. + 4.) * .6 + vnoise(q / 45. + 9.) * .4;
  vec3 cloud = mix(uC[1], uC[2], smoothstep(.3, .95, cc * (.5 + .8 * v)));
  // el cel és més clar cap a l'horitzó (vores de la imatge) i més profund al zenit
  vec3 sky = uC[0] * (1. + .35 * clamp(length(tanV) * 2.2, 0., 1.));
  return mix(sky, cloud, smoothstep(.15, 1., cc) * .85);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  vec4 fx = texture2D(tFx, texUV(w));
  float hq = floor(inf.g * 255. + .5);

  // ---- llum: què veu el sol (edificis, núvols i relleu) ----
  float e0 = elevAt(w);
  float rs = reliefLite(w, e0 + hObj);
  float lod = clamp(log2(1.6 / uMpp), 0., 1.6);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .4);
  float lit = smoothstep(.06, .94, litRaw) * rs;
  float shade = 1. - lit;
  float cloudSh = uCloud * cloudCover(w);           // la mateixa ombra de núvol que ha fet l'escena

  // ombra del relleu: llum de cel freda i clara
  vec3 relT = uC[5] / max(lumOf(uC[5]), .01);
  c *= mix(vec3(1.), relT * .82, (1. - rs) * uP[5]);

  // ---- mullat ----
  // humitat que s'asseca a trossos: el sol ja ha començat a eixugar el que toca; l'ombra continua molla
  float dryN = vnoise(w / 21. + 1.7) * .65 + vnoise(w / 6.3 + 8.1) * .35 * (1. - smoothstep(.8, 2.5, uMpp));
  float wet = clamp(.95 - .45 * lit * (1. - cloudSh) - .35 * (dryN - .5) * 2., 0., 1.) * uP[0];
  bool asphalt = id == 40 || id == 44;
  bool slab = id == 37 || id == 50 || id == 35 || id == 36 || id == 33;
  bool flatRoof = id == 81 || id == 82 || id == 84;
  bool green = isGreen(id) || (fx.r > .5 && !bld && !isPaved(id));
  vec3 sky = skyMirror(w);
  float far = smoothstep(.6, 2.2, uMpp);           // de lluny els bassals es fonen en una pàtina mitjana

  // bassals: soroll ancorat al món, només on l'aigua s'hi pot quedar. A la calçada, arran de la vorada
  // (on la mitjana d'identificadors del voltant ja no és calçada pura): la cuneta on s'escola l'aigua.
  float pud = 0., edge = 0., gut = 0.;
  if (asphalt || id == 50 || flatRoof || id == 41) {
    float pla = 1. - smoothstep(.012, .05, abs(fx.g - .75));   // ombrejat del relleu: 0.75 = pla
    if (!flatRoof) {
      float mid = textureLod(tInfo, uv, clamp(log2(2.2 / uMpp), 0., 4.)).r * 255.;
      gut = smoothstep(.25, 1.6, abs(mid - float(id == 41 ? 40 : id))) * (1. - smoothstep(.8, 2.5, uMpp));
    }
    float o2 = 1. - smoothstep(.15, .35, uMpp), o3 = 1. - smoothstep(.05, .14, uMpp);
    float n = vnoise(w / 7.5 + hq * 1.7) * .5 + vnoise(w / 2.9 + 5.3) * .3 + (vnoise(w / 1.1 + 2.2) - .5) * .16 * o2 + (vnoise(w / .4 + 7.7) - .5) * .06 * o3;
    float zone = smoothstep(.3, .8, vnoise(w / 41. + 11.3));   // només alguns trams i alguns terrats
    float thr = (flatRoof ? .67 : .68) - .1 * zone - .04 * gut + .08 * (1. - pla);
    float fw = fwidth(n) * 1.2 + .004;
    float m = smoothstep(thr - fw, thr + fw, n);
    float deep = smoothstep(thr, thr + .08, n);      // al mig, més mirall; a la vora, s'hi veu el fons
    edge = smoothstep(thr - .06, thr, n) * (1. - m) * (1. - far);
    float mean = .05 * zone;                          // cobertura mitjana per al terme llunyà
    pud = mix(m * (.55 + .45 * deep), mean, far) * uP[1];
    if (id == 41) pud *= .55;                       // la pintura sobresurt una mica
  }

  float Lc = lumOf(c);
  if (asphalt) {
    // asfalt mullat: més fosc, una pàtina de cel i el gra del granulat que encara brilla
    // la pàtina no és uniforme: trams que encara brillen i trams que ja s'eixuguen (ancorat al món)
    // octaves fines filtrades per la mida del píxel (el detall de menys de 3 px s'esvaeix, no espurneja)
    float a = (vnoise(w * 3.) - .5) * .5 * (1. - smoothstep(.06, .15, uMpp)) + vnoise(w * .45) * .5 + .25;
    float st = smoothstep(.3, .75, vnoise(w / 9. + 3.3) * .7 + vnoise(w / 2.7) * .3 * (1. - far));
    c *= mix(1., .76 + .08 * a * (1. - far) - .1 * gut, wet);
    vec3 skyA = mix(vec3(lumOf(sky)), sky, .55);   // el granulat esmorteeix el color del reflex
    c = mix(c, skyA * .85, (.14 + .22 * mix(st, .5, far)) * wet * uP[2]);
  } else if (id == 41) {
    c *= mix(1., .9, wet);                          // la pintura vial es manté llegible
    c = mix(c, sky, .08 * wet * uP[2]);
  } else if (slab || id == 42 || id == 47) {
    c *= mix(1., .76, wet);
    c = mix(c, sky * .7, .07 * wet * uP[2]);
  } else if (id == 80) {
    // teula molla: més fosca i rica; de prop, peces i cavalló
    float fT = 1. - smoothstep(.05, .12, uMpp);
    vec2 tq = w * vec2(3.8, 2.6);
    float t = h12(floor(tq) + hq) - .5;
    float m = vnoise(w * .8 + hq) * .6 + (vnoise(w * 3.) - .5) * .4 * fT + .2;
    c *= (1. + (m - .5) * .14 + t * .08 * fT) * mix(1., .86, wet);
    c = mix(vec3(lumOf(c)), c, 1. + .06 * wet);
    c = mix(c, sky * .6, .07 * wet * uP[2]);
  } else if (flatRoof) {
    float fT = 1. - smoothstep(.04, .1, uMpp);
    vec2 tq = abs(fract(w / .5) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float m = vnoise(w * .35 + hq) * .6 + (vnoise(w * 1.9) - .5) * .4 * (1. - smoothstep(.1, .25, uMpp)) + .2;
    c *= (1. - .06 * joint) * (1. + (m - .5) * .12) * mix(1., .8, wet);
    c = mix(c, sky * .7, .1 * wet * uP[2]);
  } else if (id == 83) {
    // xapa metàl·lica: un mirall esmerilat del cel
    float r = sin(w.y * 25.13) * (1. - smoothstep(.03, .08, uMpp));
    c = mix(c, sky * (1. + r * .05), .42 * uP[2]) * (1. + r * .03);
  } else if (!bld && !isTree(id) && !isWater(id)) {
    // terra i conreus molls: més foscos i més rics
    if (!green) { c *= mix(1., .82, wet); c = mix(vec3(lumOf(c)), c, 1. + .15 * wet); }
  }

  // bassal: mirall del cel, amb una vora fosca d'aigua que s'escola
  if (pud > 0.) {
    vec3 mirror = mix(c * .4, sky, .74);
    c = mix(c * (1. - .28 * edge), mirror, pud);
  }

  // ---- verds rentats per la pluja: vius però naturals (maragda, no llima) ----
  if (green) {
    float Lg = lumOf(c);
    c = mix(vec3(Lg), c, 1. + .08 * uP[6]);
    c *= mix(vec3(.97, 1.02, 1.0), vec3(1.0, 1.03, .96), lit);
    // el sol rasant sobre la gespa molla: més brillantor, no més llima
    float Lh = lumOf(c);
    c = mix(c, vec3(Lh) * vec3(1.02, 1.04, .9), .25 * smoothstep(.35, .7, Lh));
  }

  // ---- sol baix que trenca entre núvols: daurat on toca, blau fred on els núvols el tapen ----
  vec3 gold = uC[3] / max(uC[3].r, 1e-3);
  float up = .45 + .55 * max(smoothstep(2., 18., hObj), fx.r * .5);
  float g = clamp(lit * uP[3] * up * (green ? .2 : (bld ? .55 : .8)), 0., 1.);
  c = mix(c, c * gold * 1.08, g * (1. - .2 * smoothstep(.65, .92, lumOf(c))));
  vec3 coolT = uC[4] / max(lumOf(uC[4]), .01);
  // l'ombra dels núvols és difusa i freda: menys contrast, més blau
  float cs = cloudSh * (1. - (1. - inf.b) * .5);
  vec3 cc = mix(vec3(lumOf(c)), c, .9) * coolT * .9;
  c = mix(c, cc * .82, cs * .7 * uP[4]);
  // ombra d'edifici a ple sol: plena de cel blau (el cel rentat és molt lluminós)
  float bshade = shade * (1. - cloudSh);
  c = mix(c, c * mix(vec3(1.), coolT, .12), bshade * .6);

  // ---- vapor que s'aixeca del bosc mullat: només a les valls de Collserola (relleu real), de lluny ----
  float fv = smoothstep(.8, 2.5, uMpp) * (1. - .65 * smoothstep(3.5, 8., uMpp)) * smoothstep(.25, .6, fx.r) * uP[7];
  if (fv > 0.) {
    float R = 160.;
    float em = .25 * (elevNear(w + vec2(R, 0.)) + elevNear(w - vec2(R, 0.)) + elevNear(w + vec2(0., R)) + elevNear(w - vec2(0., R)));
    float valley = smoothstep(4., 22., em - e0);     // més baix que el voltant: fons de vall
    vec2 dr = uTime * vec2(1.1, .4);                 // deriva molt lenta: no parpelleja
    float m = vnoise((w + dr) / 230.) * .55 + vnoise((w - dr * .7) / 90. + 3.) * .3 + vnoise(w / 37. + 9.) * .15;
    float mist = valley * smoothstep(.35, .8, m) * fv;
    vec3 mc = mix(vec3(.62, .68, .76), vec3(1., .93, .82), lit * (1. - cloudSh));
    c = mix(c, mc, mist * .32);
  }

  // ---- gradat de cinema: negres frescos, altes llums de mel comprimides ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, .99, 1.04), c * vec3(1.03, 1.0, .96), smoothstep(.2, .8, L0));
  // costat del sol una mica més càlid, la tempesta que marxa cap a llevant una mica més fosca
  vec2 sd = (uv - .5) * vec2(uRes.x / uRes.y, 1.);
  float side = dot(sd, uLight);
  c *= 1. + vec3(.04, .02, -.01) * side - vec3(.03, .025, .0) * max(-side, 0.);
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .8) c *= (.8 + .18 * (1. - exp(-(mx - .8) / .18))) / mx;
  return c;
}`,
  },
};
