// Ombra de Collserola: una tarda d'hivern, mitja hora abans de la posta.
// El sol ja és molt baix pel sud-oest (7°) i Collserola projecta sobre la vall una ombra real de quilòmetres
// (calculada a partir del relleu), mentre la resta de la ciutat encara crema daurada amb ombres d'edifici llarguíssimes.
// La passada pròpia:
//  · ombra del relleu amb penombra que s'eixampla amb la distància, calculada a l'alçada real de cada objecte:
//    dins l'ombra, les cobertes i capçades més altes encara atrapen l'últim sol;
//  · l'aire: la columna d'aire sobre cada punt és més o menys il·luminada segons la fondària de l'ombra,
//    de manera que la vora de l'ombra es fon en una llum daurada (com raigs de sol) i el fons queda d'un blau net;
//  · gradat de cinema: llums de mel, ombres de blau verdós, verds vius, mai fang ni gris.
export default {
  id: 'ombra-collserola',
  name: 'Ombra de Collserola',
  sub: 'La muntanya estén la seva ombra sobre la vall mentre la ciutat encara crema',
  ui: 'light',
  bg: '#e6e0da',
  sun: [228, 5, '#ffd6aa', 2.8],
  amb: ['#8e98b6', 0.66],
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#bfb89c',
    field: '#c2bfa0',
    grass: '#8aa463',
    scrub: '#7f915b',
    bare: '#cbc2a8',
    forest: '#4d7043',
    res: '#a6a984',
    ind: '#bcb8af',
    edu: '#c3b89d',
    cem: '#95a77c',
    golf: '#7ea762',
    park: '#7da361',
    sport: '#bbb7a2',
    track: '#c5927c',
    water: '#5a909f'
  },
  under: '#344a2f',
  grain: 0.7,
  hill: 1.15,
  ao: 0.68,
  tree: { on: 1, a: '#26412f', b: '#4b7243', c: '#88aa62', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#6e6c69',
    sidewalk: '#d5cec4',
    marking: '#eeebe4',
    parking: '#727272',
    pool: '#46a5b3',
    poolrim: '#e3ddd2',
    path: '#d6c9a8',
    footway: '#ded5c5',
    track: '#ccb993',
    plaza: '#dcd2c0',
    rail: '#988f86',
    railtrack: '#5d5955',
    water: '#5996a7',
    pitch: '#6c9e58',
    pitchhard: '#85a3c1',
    pitchclay: '#c69a85'
  },
  roof: ['#c99c84', '#dcd7d0', '#e9e5df', '#d3d6db', '#ebe8e3'],
  roofVar: 0.1,
  wall: '#d7c8b6',
  wallMix: 0.2,
  colors: [
    '#ffd29a', // 0 últim sol (guany sobre el que encara el veu)
    '#6f8fb8', // 1 blau de l'ombra de la muntanya (només cel)
    '#ffcf96', // 2 aire il·luminat (raigs daurats)
    '#7c9cc4', // 3 aire a l'ombra
    '#2f5a5a', // 4 fons de les ombres (verd blavós profund)
  ],
  // 0 or · 1 ombra de la muntanya · 2 aire daurat · 3 columna d'aire (m) · 4 premi d'alçada · 5 gradat
  params: [0.75, 1.0, 0.11, 120, 0.6, 1.0],
  post: { exposure: 1.42, contrast: 0.3, sat: 1.02, vignette: 0.24 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// ombra del relleu amb el sol rasant. Prop, passos geomètrics amb altitud bilineal; lluny, passos regulars
// de 190 m (llegint el texel més proper, n'hi ha prou) fins a 4 km, perquè cap carena estreta se'ns escapi.
// La penombra s'eixampla amb la distància, com la del disc solar.
// Retorna x = 1 al sol, 0 a l'ombra; y = quants metres per sobre del punt comença el sol (fondària de l'ombra).
vec2 reliefCone(vec2 w, float e0) {
  float tanE = 1. / length(uShadowW);
  vec2 dir = -uShadowW * tanE;
  float sh = 1., dm = -1e3, D = 30.;
  for (int i = 0; i < 6; i++) {
    float d = elevAt(w + dir * D) - (e0 + D * tanE);
    sh = min(sh, 1. - smoothstep(-1. - D * .0055, 1. + D * .0055, d));
    dm = max(dm, d);
    D *= 1.5;
  }
  for (int i = 0; i < 20; i++) {
    float d = hgt(ivec2(texUV(w + dir * D) * uHeightPx)) - (e0 + D * tanE);
    float k = 2. + D * .0055;
    sh = min(sh, 1. - smoothstep(-k, k, d));
    dm = max(dm, d);
    D += 190.;
  }
  return vec2(sh, dm);
}
// to com tone(), però amb una espatlla que conserva el to abans del contrast: les façanes encarades al sol
// rasant passen d'1 i el polinomi del contrast giraria el vermell cap al cian
vec3 toneSafe(vec3 x) {
  x *= uExposure;
  x = x * (1. + x * .15) / (1. + x * .52) * 1.17;
  float m = max(x.r, max(x.g, x.b));
  if (m > .9) x *= (.9 + .1 * (1. - exp(-(m - .9) / .1))) / m;
  x = mix(x, x * x * (3. - 2. * x), uContrast);
  return pow(max(x, 0.), vec3(1. / 2.2));
}
vec3 run(vec2 uv, vec2 w) {
  vec3 c = toneSafe(texture2D(tColor, uv).rgb);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  vec4 fx = texture2D(tFx, texUV(w));

  // ---- detall de material de prop (ancorat al món, s'esvaeix de lluny) ----
  float hq = floor(inf.g * 255. + .5);
  if (id == 80 && uMpp < 2.5) {
    float fT = 1. - smoothstep(.12, .6, uMpp);
    vec2 tq = w * vec2(3.8, 2.6);
    float t = h12(floor(tq) + hq) - .5;
    float m = vnoise(w * .8 + hq) * .6 + vnoise(w * 3.) * .4;
    c *= 1. + (m - .5) * .14 + t * .08 * fT;
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    float m = vnoise(w * .35 + hq) * .6 + vnoise(w * 1.9) * .4;
    c *= 1. + (m - .5) * .07 * (1. - smoothstep(.3, 2.5, uMpp));
  } else if (isRoad(id) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .09 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- alçada de l'objecte per a l'ombra del relleu, filtrada de lluny (sense espurnes capçada a capçada) ----
  float hB = bld ? mix(hObj, textureLod(tInfo, uv, 1.5).g * 100., smoothstep(1., 4., uMpp)) : 0.;
  float hC = mix(textureLod(tFx, texUV(w), 3.5).r, fx.r, 1. - smoothstep(.25, 1., uMpp)) * 11.;
  float hT = max(hB, isTree(id) || !bld ? hC : 0.);
  if (isTree(id) && uMpp < .6) hT = max(hT, hObj);
  float e0 = elevAt(w);
  vec2 rc = reliefCone(w, e0 + hT);
  float rs = rc.x;

  // ---- llum directa: què encara veu el sol ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litS = smoothstep(.08, .92, bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35));
  float dens = fx.r;
  bool green = isGreen(id) || (dens > .45 && !bld && !isPaved(id));

  // ---- dos mons: la part que encara veu el sol (càlida, fins i tot a les ombres dels edificis, plenes del rebot
  //      daurat de les façanes) i la que ja és a l'ombra de la muntanya (només cel: freda i apagada) ----
  float zC = 1. - rs;
  float up = max(smoothstep(2., 22., hObj), dens * .5) * uP[4] + (bld ? .4 : .15);
  // món assolellat: base càlida i aixecada; el que rep el sol directe, or
  vec3 gA = uC[0] / max(uC[0].r, 1e-3);
  vec3 warmB = green ? vec3(1.08, 1.08, .92) : vec3(1.06, 1.02, .96);
  // a les ombres d'edifici: rebot càlid prop de façanes assolellades, una punta de cel blau on no n'hi ha
  float near = textureLod(tInfo, uv, clamp(log2(14. / uMpp), 0., 8.)).b;
  if (!green) warmB *= mix(vec3(.96, .99, 1.05), vec3(1.02, 1.0, .97), near * near);
  vec3 cW = c * warmB * 1.06;
  vec3 gold = green ? vec3(1.14, 1.12, .88) : mix(vec3(1.), gA, .48) * 1.2;
  cW = mix(cW, c * gold * (1. + .12 * up), litS * uP[0]);
  cW *= 1.04 - .1 * smoothstep(.62, .92, lumOf(cW));
  cW = mix(vec3(lumOf(cW)), cW, .92);
  // món a l'ombra de Collserola: es perd la llum directa, tot es refreda
  vec3 blu = uC[1] / max(lumOf(uC[1]), .01);
  vec3 cC = mix(c, c * .55, litS);
  cC = mix(cC, vec3(lumOf(cC)), .22) * mix(vec3(1.), blu, green ? .75 : .7) * (green ? .88 : .78) + uC[1] * (green ? .06 : .035);
  c = mix(cW, mix(c, cC, uP[1]), zC);

  // ---- fondària de l'ombra: com més endins, més cel tapa la muntanya (més fosc i més blau);
  //      a la vora, l'ombra és prima i lluminosa ----
  float fr = 1. - clamp(rc.y / uP[3], 0., 1.);
  fr = fr * fr * (3. - 2. * fr);
  c = mix(c, c * mix(vec3(.8, .86, .98), vec3(1.04, 1.03, 1.0), fr), zC);
  // l'aire daurat sobre la part assolellada (molt lleu, només escalfa)
  c = mix(c, uC[2], uP[2] * .3 * rs);

  // ---- gradat de cinema: llums de mel, ombres de blau verdós ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.96, 1.0, 1.04), c * vec3(1.04, 1., .95), smoothstep(.2, .8, L0) * uP[5]);
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .84) c *= (.84 + .15 * (1. - exp(-(mx - .84) / .15))) / mx;
  return c;
}`,
  },
};
