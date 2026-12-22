// Posta de foc: els últims minuts d'una posta de juny. El sol, a 5° sobre l'horitzó de ponent-nord-oest (azimut 298°),
// estira les ombres desenes de metres cap a llevant; només el que és alt o obert encara el veu.
// L'escena real (edificis, arbres, relleu) es reil·lumina així:
//  · el que veu el sol crema: el to depèn de l'energia que rep (vermell de brasa on toca poc, taronja daurat on toca de ple),
//    com la resposta d'una pel·lícula; les vores de les cobertes de cara a ponent s'encenen amb un fil de llum;
//  · tota la resta s'enfonsa en una ombra blau-violeta lluminosa (el cel del vespre), on el verd continua viu (blau-verd);
//  · Collserola projecta la seva ombra llarga sobre les valls; els primers fanals reals s'encenen a l'ombra dels carrers.
// Res d'inventat: només les dades, reil·luminades i gradades.
const lin = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.substr(i, 2), 16) / 255, 2.2));
const v3 = (a, k = 1) => `vec3(${a.map((x) => (x * k).toFixed(4)).join(', ')})`;
const SUN = [298, 5, '#ffb46e', 5.4];
const AMB = ['#7a8cc8', 0.66];

export default {
  id: 'posta-de-foc',
  name: 'Posta de foc',
  sub: 'L\'últim sol de juny encén les teulades i la resta s\'enfonsa en violeta',
  ui: 'dark',
  bg: '#2a2436',
  sea: ['#aaa7a4', '#30343f'], // arran de costa i mar endins
  sun: SUN,
  amb: AMB,
  shadow: 1,
  clouds: 0.18,
  cls: {
    base: '#bfae8e',
    field: '#c4b080',
    grass: '#86a25c',
    scrub: '#7d8d55',
    bare: '#c4b090',
    forest: '#4b6a3c',
    res: '#a8a382',
    ind: '#b9b2a6',
    edu: '#c2b297',
    cem: '#9ca27a',
    golf: '#80a35a',
    park: '#7da05a',
    sport: '#bdb19a',
    track: '#c88d74',
    water: '#4d8496'
  },
  under: '#2f452c',
  grain: 0.6,
  hill: 1.25,
  ao: 0.72,
  tree: { on: 1, a: '#223a2a', b: '#4a6c3c', c: '#86a05c', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5a5d68',
    sidewalk: '#cdc3b6',
    marking: '#ece6dc',
    parking: '#636672',
    pool: '#3a8f9e',
    poolrim: '#e2d9cb',
    path: '#ecdfc4',
    footway: '#ece2d0',
    track: '#f2e5ca',
    plaza: '#d8cab4',
    rail: '#8e867c',
    railtrack: '#57524c',
    water: '#4f8fa2',
    pitch: '#6c9a52',
    pitchhard: '#7f9cbc',
    pitchclay: '#c69276'
  },
  roof: ['#c69a80', '#d8d2ca', '#e6e1da', '#cdd0d6', '#e8e4de'],
  roofVar: 0.1,
  wall: '#d4c2b0',
  wallMix: 0.2,
  colors: [
    '#ff823e', // 0 brasa: on el sol toca poc
    '#ffc462', // 1 taronja daurat: on el sol toca de ple
    '#fff0c8', // 2 nucli incandescent de les vores
    '#7c80c8', // 3 blau-violeta de l'ombra
    '#5f9c9a', // 4 blau-verd de la vegetació a l'ombra
    '#ff9a6a', // 5 resplendor de l'aire
    '#ffa955', // 6 fanal de sodi
    '#6a5aa8', // 7 ombra del relleu
  ],
  // 0 foc · 1 profunditat de l'ombra · 2 ombra del relleu · 3 vores · 4 resplendor · 5 fanals · 6 premi d'alçada · 7 vel de l'aire
  params: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
  post: { exposure: 1.35, contrast: 0.35, sat: 1.0, vignette: 0.3 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
const vec3 SUNL = ${v3(lin(SUN[2]), SUN[3])};
const vec3 AMBL = ${v3(lin(AMB[0]), AMB[1])};
// to fílmic que conserva el to: comprimeix pel canal més fort (un vermell intens no es torna rosa ni verd),
// i només el que crema de debò s'acosta al blanc incandescent
vec3 toneFire(vec3 c) {
  c *= uExposure;
  float m = max(max(c.r, c.g), max(c.b, 1e-5));
  float mT = 1. - exp(-m * 1.25);
  vec3 o = c * (mT / m);
  o = mix(o, vec3(mT), smoothstep(1.5, 6., m) * .35);
  o = mix(o, o * o * (3. - 2. * o), uContrast);
  return pow(max(o, 0.), vec3(1. / 2.2));
}
// llum rasant: amb el sol a 5°, qualsevol ondulació de pocs centímetres (grava, membrana, gespa, solcs) fa
// llum i ombra. Pendent del relleu fi en la direcció del sol, sumant octaves de soroll ancorades al món;
// cada octava s'apaga abans de ser més petita que ~2 píxels (no parpelleja). Torna el factor d'irradiància.
vec2 sunD0(vec2 s) { return -normalize(s); }
float raking(vec2 w, vec2 sd, float tanE, float f0, float slope, int kind) {
  float g = 0., f = f0, a = slope;
  for (int o = 0; o < 3; o++) {
    float fade = 1. - smoothstep(.12, .3, f * uMpp);
    if (fade > 0.) {
      float e = .25 / f;
      vec2 q = w * f + float(o) * 13.7 + float(kind) * 5.1;
      float d = (vnoise(q + sd * e * f) - vnoise(q - sd * e * f)) / (2. * e);
      g += d * a / f * fade;               // d·a/f: pendent ~ amplitud relativa
    }
    f *= 2.9; a *= .7;
  }
  return clamp(1. - g / tanE, .35, 1.9);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;       // escena lineal HDR
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  bool roofP = bld && id != 90;
  vec4 fx = texture2D(tFx, texUV(w));
  float gw = bld ? 0. : (isGreen(id) ? 1. : smoothstep(.3, .7, fx.r));   // pes de vegetació
  float open = (id == 2 || id == 5 || id == 1) ? 1. : 0.;               // conreus i terra: grans superfícies, foc més daurat

  // ---- detall de material, ancorat al món (s'esvaeix de lluny) ----
  float hq = floor(inf.g * 255. + .5);
  // cada edifici, el seu to (materials i edat diferents): ancorat a l'alçada i a la illa
  if (bld && uMpp < 4.) L *= mix(1., .88 + .24 * h12(vec2(hq * 1.37, 3.1)), 1. - smoothstep(1.5, 4., uMpp));
  if (id == 80 && uMpp < 2.5) {
    // teula àrab: peces, cavalló i cada coberta un to
    float fT = 1. - smoothstep(.12, .6, uMpp);
    vec2 tq = w * vec2(3.8, 2.6);
    float tp = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(.0, .5, abs(fract(tq.x) - .5));
    float m = vnoise(w * .8 + hq) * .6 + vnoise(w * 3.) * .4;
    L *= 1. + (m - .5) * .2 + (tp * .12 - ridge * .06) * fT;
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    // terrat: rajola, grava i taques d'envelliment
    float fT = 1. - smoothstep(.06, .3, uMpp);
    vec2 tq = abs(fract(w / .5) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float m = vnoise(w * .35 + hq) * .6 + vnoise(w * 1.9) * .4;
    L *= (1. - .06 * joint) * (1. + (m - .5) * .14);
  } else if (id == 83 && uMpp < 2.) {
    L *= 1. + sin(w.y * 25.13) * .05 * (1. - smoothstep(.08, .4, uMpp));
  } else if (isRoad(id) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    L *= 1. + (a - .5) * .14 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- què encara veu el sol ----
  float lod = clamp(log2(1.6 / uMpp), 0., 1.6);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.25, .75, bS)) : mix(inf.b, bS, .5);
  float lit = smoothstep(.06, .94, litRaw);
  // l'ombra del relleu només cal on encara toca el sol
  float rs = lit > .01 ? reliefShadow(w, elevAt(w) + hObj) : 1.;
  float litR = lit * rs;
  // ombra del relleu: traiem el sol que l'escena hi havia posat (queda només el cel: L·amb/(amb+sol·ndl))
  float sinE = 1. / sqrt(1. + dot(uShadowW, uShadowW));
  float ndl = isTree(id) ? .3 : (bld ? .25 : sinE * (.15 + 1.3 * fx.g));
  vec3 skyOnly = AMBL / (AMBL + SUNL * ndl);
  L *= mix(vec3(1.), skyOnly, lit * (1. - rs) * uP[2]);

  // ---- foc: el to depèn de l'energia rebuda (brasa -> taronja -> daurat) ----
  // els colors es fan servir com a filtres normalitzats a la mitjana: canvien el to, no l'energia
  float Y = lumOf(L);
  float t = smoothstep(.05, 1.2, Y);
  vec3 ramp = mix(uC[0], uC[1], t);
  ramp /= dot(ramp, vec3(1. / 3.));
  vec3 gold = mix(vec3(1.22, .97, .72), vec3(1.12, .98, .9), isTree(id) ? 1. : 0.);                       // la vegetació: daurat que conserva el verd
  vec3 fireT = mix(mix(vec3(1.), ramp, .8), gold, isTree(id) ? .45 : max(gw, open * .7));
  // el foc és per al que s'aixeca (cobertes, capçades); el sòl pla rep el sol de biaix, un daurat més tou
  bool raised = bld || isTree(id);
  vec3 Lf = mix(L, L * fireT * (1.15 + .35 * t), litR * uP[0] * (raised ? 1. : .6));
  if (!raised) {
    Lf *= 1. - .18 * litR * (1. - gw * .5);
    // grans superfícies obertes: una mica menys de croma (el foc es reserva per a les cobertes)
    Lf = mix(Lf, vec3(lumOf(Lf)) * vec3(1.25, .95, .7), litR * open * .3);
  }
  // l'últim sol és per als terrats i les capçades altes
  Lf *= 1. + litR * smoothstep(4., 30., hObj) * .3 * uP[6];

  // ---- llum rasant sobre la textura real de cada material ----
  float tanE = 1. / length(uShadowW);
  float rk = 1.;
  if (id >= 81 && id <= 84) rk = raking(w, sunD0(uShadowW), tanE, 1.3, .02, 1);
  else if (id == 80) rk = raking(w, sunD0(uShadowW), tanE, 1.6, .018, 2);
  else if (isGreenGround(id) || id == 2 || id == 5 || id == 1) rk = raking(w, sunD0(uShadowW), tanE, .16, .035, 3);
  else if (isPaved(id)) rk = raking(w, sunD0(uShadowW), tanE, .5, .012, 4);
  Lf = mix(Lf, Lf * rk, litR);

  // ---- vores de les cobertes de cara al sol: un fil incandescent ----
  vec2 sunD = -normalize(uShadowW);
  float nearR = 1. - smoothstep(2.5, 6., uMpp);
  if (roofP && nearR > 0.) {
    float r = max(.7, uMpp * 1.3);
    float a = textureLod(tInfo, uvOfW(w + sunD * r), clamp(log2(r / uMpp), 0., 4.)).a;
    float edge = 1. - smoothstep(.35, .95, a);
    float energy = min(1., .9 / r);              // de lluny la vora s'aprima en energia, no parpelleja
    Lf += pow(uC[2], vec3(2.2)) * edge * energy * litR * .9 * uP[3] * nearR;
  }

  // ---- ombra: blau-violeta lluminós del cel del vespre; el verd es torna blau-verd ----
  float shade = 1. - litR;
  vec3 vio = uC[3] / dot(uC[3], vec3(1. / 3.));
  vec3 teal = uC[4] / dot(uC[4], vec3(1. / 3.));
  vec3 tnt = mix(vio, teal, gw * .75);
  float Ys = lumOf(Lf);
  bool pav = isPaved(id) || id == 38 || id == 39;
  vec3 sh = mix(Lf, vec3(Ys), bld ? .45 : (pav ? .4 : (isWater(id) ? .5 : .08))) * mix(vec3(1.), tnt, pav ? .16 : (bld ? .12 : mix(.3, .6, gw)));
  sh = sh * mix(.9, 1.05, gw) * uP[1] + tnt * .003;                   // el cel omple l'ombra: mai negre
  Lf = mix(Lf, sh, shade);
  // rebot: el que és a l'ombra al costat de parets i sòl que cremen rep una mica de llum càlida reflectida
  float bnc = textureLod(tInfo, uv, clamp(log2(9. / uMpp), 0., 12.)).b;
  Lf += Lf * pow(uC[1], vec3(2.2)) * bnc * shade * .55 * (bld && hObj > 3. ? .3 : 1.);
  // l'aigua a l'ombra reflecteix el zenit del vespre
  if (isWater(id)) Lf = mix(Lf, pow(uC[3], vec3(2.2)) * .32, .55 * shade);

  // ---- primers fanals reals, només a l'ombra i de prop ----
  float nearL = 1. - smoothstep(.4, 1.1, uMpp);   // de lluny serien collarets de punts: només a escala de carrer
  if (nearL > 0.) {
    float lmp = lampsAt(w, 4.5, uMpp);
    vec3 sod = pow(uC[6], vec3(2.2));
    float recv = isPaved(id) ? 1. : (bld ? (1. - smoothstep(2., 8., hObj)) * .4 : .6);
    Lf += sod * lmp * recv * shade * nearL * .15 * uP[5];
  }

  vec3 c = toneFire(Lf);

  // ---- resplendor ampla del que crema (mips de la llum) ----
  float g1 = textureLod(tInfo, uv, clamp(log2(40. / uMpp), 0., 12.)).b;
  float g2 = textureLod(tInfo, uv, clamp(log2(220. / uMpp), 0., 12.)).b;
  float glow = g1 * .45 + g2 * .55;
  c += uC[5] * glow * glow * .06 * uP[4];

  // ---- vel de l'aire calent, més gruixut com més amunt és la càmera ----
  float air = smoothstep(800., 9000., uMpp * uRes.y) * .08 * uP[7];
  c = mix(c, uC[5] * .5 + c * .6, air);

  // ---- gradat: negres violetes aixecats, altes llums de foc comprimides ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.95, .97, 1.07), c * vec3(1.05, .99, .92), smoothstep(.2, .7, L0));
  c += vec3(.025, .02, .05) * (1. - smoothstep(.0, .3, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .82) c *= (.82 + .17 * (1. - exp(-(mx - .82) / .17))) / mx;
  return c;
}`,
  },
};
