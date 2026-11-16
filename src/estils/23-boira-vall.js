// Boira a la vall: un matí de tardor al Vallès, just després de la sortida del sol.
// Una boira de radiació real: l'aire fred s'ha escolat cap avall durant la nit i s'ha embassat a les parts baixes
// (rieres, el pla del centre), amb un sostre gairebé pla (la inversió) que ondula molt lentament.
// El gruix de boira de cada punt surt de l'altitud real (elevAt) i de l'alçada real de l'objecte: les carenes de
// Collserola i els edificis i arbres més alts en treuen el cap i reben el primer sol, càlid i rasant de llevant.
// La boira pren el color del sol on el sol la toca i un blau fred on el relleu li fa ombra (reliefShadow al sostre).
// Sota la boira la llum és difusa (sense sol directe) i els fanals reals encara encesos s'hi difonen en halos.
export default {
  id: 'boira-vall',
  name: 'Boira a la vall',
  sub: 'Les carenes surten d\'un mar de boira encès pel primer sol',
  ui: 'light',
  bg: '#e4e3e6',
  // sol de tardor que acaba de sortir per llevant-sud-est
  sun: [116, 6.5, '#ffc995', 2.35],
  amb: ['#93a6cf', 0.64],
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#bdb99d',
    field: '#c4c094',
    grass: '#86a265',
    scrub: '#7c905c',
    bare: '#cdc3a6',
    forest: '#4b7346',
    res: '#a4a887',
    ind: '#b9b8b2',
    edu: '#beb9a0',
    cem: '#93a67e',
    golf: '#7aa462',
    park: '#7aa060',
    sport: '#b8b7a3',
    track: '#c1937f',
    water: '#5b8f9e'
  },
  under: '#33482f',
  grain: 0.7,
  hill: 1.15,
  ao: 0.66,
  tree: { on: 1, a: '#24432f', b: '#467548', c: '#7fa86a', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#666b73',
    sidewalk: '#d3cec6',
    marking: '#ebe9e3',
    parking: '#71757d',
    pool: '#4799a8',
    poolrim: '#e2dfd8',
    path: '#d3c8aa',
    footway: '#dcd4c6',
    track: '#c9b895',
    plaza: '#d9d0c0',
    rail: '#968f87',
    railtrack: '#5d5955',
    water: '#5b95a6',
    pitch: '#6f9e5a',
    pitchhard: '#86a2bf',
    pitchclay: '#c39885'
  },
  lamps: [0, '#ffb060'],
  roof: ['#c69c86', '#dcd8d2', '#e8e5e0', '#d2d5da', '#eae7e2'],
  roofVar: 0.1,
  wall: '#d6c9bb',
  wallMix: 0.2,
  colors: [
    '#fff0e0', // 0 boira tocada pel sol (albercoc pàl·lid)
    '#b9c3de', // 1 boira a l'ombra del relleu (blau fred)
    '#fff7ee', // 2 llum del sostre de boira (la cresta més alta)
    '#ffb466', // 3 fanals dins la boira
    '#8fa2cc', // 4 ombra del relleu sobre el que en surt
    '#c7cfe0', // 5 llum difusa sota la boira
  ],
  // 0 sostre de la boira (m) · 1 gruix per a opacitat 63% (m) · 2 ondulació del sostre (m) · 3 relleu del sostre
  // 4 ombra del relleu · 5 fanals · 6 caiguda del sol sota la boira · 7 vel de la carena (m)
  params: [141, 10, 10, 1.0, 0.7, 1.0, 0.55, 6],
  post: { exposure: 1.3, contrast: 0.28, sat: 1.06, vignette: 0.22 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// una octava de soroll que s'esvaeix cap a la seva mitjana quan és massa petita per al píxel (no parpelleja)
float oct(vec2 p, float sc, float k) { return mix(vnoise(p / sc + k), .5, smoothstep(sc / 20., sc / 8., uMpp)); }
// ombra del relleu amb el sol rasant: com reliefShadow, però amb més passos i una penombra que s'eixampla amb
// la distància (con), perquè les carenes primes no deixin escapar ratlles de llum entre mostra i mostra
float reliefSoft(vec2 w, float e0) {
  float sh = 1., s = 4.;
  for (int i = 0; i < 12; i++) {
    float d = elevAt(w - uShadowW * s) - (e0 + s);
    float k = 2. + s * .07;
    sh = min(sh, 1. - smoothstep(-k, k * 1.5, d));
    s *= 1.45;
  }
  return sh;
}
// ondulació del sostre de la boira (m), lenta i ancorada al món
float fogUnd(vec2 w) {
  vec2 d = uTime * vec2(1.1, -.45);                       // deriva molt lenta (≈1 m/s)
  float n = oct(w + d, 420., 0.) * .5 + oct(w - d * .6, 170., 4.1) * .32 + oct(w + d, 60., 9.7) * .18;
  return (n - .5) * 2. * uP[2];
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
    c *= 1. + (m - .5) * .08;
  } else if (isRoad(id) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .09 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- geometria de la boira ----
  float e0 = elevAt(w);
  // terra per a la boira: les rases estretes (trinxeres, talussos de carretera) no fan bassal; només els fondals amplis
  // (tres mostres bilineals en triangle: sense esglaons de texel a la boira)
  const vec2 T1 = vec2(0., 1.), T2 = vec2(.866, -.5), T3 = vec2(-.866, -.5);
  float eS = (elevAt(w + T1 * 50.) + elevAt(w + T2 * 50.) + elevAt(w + T3 * 50.)) / 3.;
  float eF = max(e0, eS - 4.);
  // 1) el mar de boira del pla: sostre gairebé pla (la inversió), uns llocs una mica més plens que d'altres
  float und = fogUnd(w);
  float zA = uP[0] + und + (vnoise(w / 1700. + 2.3) - .5) * 12.;
  // 2) bassals d'aire fred a cada fondal (també a Collserola): fondària respecte a l'entorn (~400 m)
  float R = 400.;
  float ring = (elevAt(w - T1 * R) + elevAt(w - T2 * R) + elevAt(w - T3 * R)) / 3.;
  float tv = max(ring - eF - 16., 0.) * .45;
  float zT = max(zA, eF + tv + und * .5 * step(.5, tv));
  // el que veiem des de dalt: edificis amb la seva alçada; el bosc com un dosser continu (densitat d'arbres),
  // perquè la vora de la boira no s'esquitxi capçada a capçada
  vec4 fx = texture2D(tFx, texUV(w));
  float hB = bld ? mix(hObj, textureLod(tInfo, uv, 1.5).g * 100., smoothstep(1., 4., uMpp)) : 0.;
  // dosser: de lluny, la densitat mitjana del barri (els carrers no fan solcs a la boira); de prop, capçada a capçada
  float hC = mix(textureLod(tFx, texUV(w), 3.5).r, fx.r, 1. - smoothstep(.25, 1., uMpp)) * 11.;
  float top = eF + max(hB, hC);
  float thick = max(zT - top, 0.);                          // boira entre el sostre i la superfície
  float thickG = max(zT - eF, 0.);                          // boira fins al terra (per als fanals)
  // densitat: més espessa al fons de les valls (l'aire més fred), esfilagarsada a la vora
  float wisp = oct(w + uTime * vec2(.8, -.3), 55., 1.7) * .6 + oct(w, 19., 5.3) * .25 + .15;
  float dens = mix(.55, 1.2, smoothstep(0., 45., thickG)) * mix(.7, 1.15, wisp);
  float tau = pow(thick / uP[1], 2.5) * dens;              // sostre ben definit: la densitat creix de pressa sota la vora
  float T = exp(-tau);                                      // què es veu a través de la boira
  float fogA = 1. - T;

  // ---- el sol: ombra del relleu, al sostre de la boira o a la superfície que en surt ----
  float rs = reliefSoft(w, max(top, zT));

  // ---- sota la boira: llum difusa, sense sol directe ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float litS = smoothstep(.08, .92, mix(inf.b, textureLod(tInfo, uv, lod).b, .35));
  float under = 1. - exp(-thick / 7.);                      // a partir de pocs metres de boira ja no arriba sol directe
  vec3 diff = uC[5] / max(lumOf(uC[5]), .01);
  c = mix(c, c * diff * mix(.92, .55 + .1 * (1. - litS), litS), under * uP[6]);
  // el que en surt: sol càlid o ombra freda del relleu
  vec3 relT = uC[4] / max(lumOf(uC[4]), .01);
  c *= mix(vec3(1.), relT * .74, (1. - rs) * uP[4] * (1. - under));
  // primer sol: escalfa el que el rep (cobertes altes, capçades i carenes), més com més alt
  float up = smoothstep(2., 25., hObj) * .45 + (bld ? .4 : .32);
  bool green = isGreen(id) || fx.r > .4;
  c = mix(c, c * (green ? vec3(1.08, 1.08, .92) : vec3(1.12, 1.02, .86)), litS * rs * up * (1. - under));

  // ---- fanals reals encara encesos sota la boira (els sensors no han vist el sol) ----
  if (uP[5] > 0. && thickG > 2.) {
    float rr = 5. + min(thickG, 60.) * .22;                 // la boira escampa el bassal
    float lp = lampsAt(w, rr, uMpp);
    float kL = smoothstep(2., 18., thickG) * (1. - .7 * rs);
    c += uC[3] * uC[3] * lp * kL * .22 * uP[5] * (.4 + .6 * fogA);
  }

  // ---- la boira, vista des de dalt ----
  // relleu del sostre amb el sol rasant: les cares que miren el sol s'encenen, les altres queden en el blau
  // (Lambert relatiu a un sostre pla: 1 - pendent / tan(elevació))
  vec2 toSun = -normalize(uShadowW);
  float dS = 30.;
  float slope = (fogUnd(w + toSun * dS) - und) / dS;
  float Lb = clamp(1. - slope * length(uShadowW) * .8 * uP[3], .1, 2.);
  // ombra que projecten sobre el sostre els arbres i edificis que en surten (alçades reals del buffer d'informació)
  float occ = 0.;
  float tanE = 1. / length(uShadowW);
  float kD = max(1., uMpp / 1.2);
  float shOn = (1. - smoothstep(4., 9., uMpp)) * step(.02, fogA);
  if (shOn > 0.) {
    float dd = 5. * kD;
    for (int i = 0; i < 6; i++) {
      vec2 q = w + toSun * dd;
      float hq2 = textureLod(tInfo, uvOfW(q), clamp(log2(dd * .35 / uMpp), 0., 6.)).g * 100.;
      occ = max(occ, smoothstep(-.5, 2.5, e0 + hq2 - zT - dd * tanE));
      dd *= 1.62;
    }
    occ *= shOn;
  }
  float sunAmt = rs * Lb * (1. - .85 * occ);
  vec3 fL = uC[0], fS = uC[1];
  // el cor espès de la boira, més blanc (dispersió múltiple); la vora prima, més daurada
  fL = mix(fL * vec3(1.02, .97, .9), mix(fL, uC[2], .3), smoothstep(.6, 3., tau));
  vec3 fog = mix(fS, fL, smoothstep(.05, 1.5, sunAmt));
  fog = mix(fog, uC[2], clamp(sunAmt - 1., 0., .8) * .5);       // crestes que s'encaren al sol
  fog *= mix(.96, 1., smoothstep(.0, .8, Lb));                  // solcs una mica més baixos
  // la boira prima es veu més freda i transparent (poca dispersió múltiple)
  fog = mix(fog * vec3(.95, .97, 1.02), fog, smoothstep(.2, 1.4, tau));
  c = mix(c, fog, fogA);

  // vel lleuger just per sobre del sostre: les carenes neixen de la boira (sense tall dur)
  float veil = exp(-max(top - zT, 0.) / uP[7]) * (1. - fogA) * .14;
  c = mix(c, mix(fS, fL, rs * .8), veil);

  // ---- gradat de matinada: ombres fredes netes, altes llums de mel pàl·lida ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, .99, 1.04), c * vec3(1.03, 1., .96), smoothstep(.25, .85, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .9) c *= (.9 + .09 * (1. - exp(-(mx - .9) / .09))) / mx;
  return c;
}`,
  },
};
