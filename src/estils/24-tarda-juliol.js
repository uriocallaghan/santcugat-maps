// Tarda de juliol: les cinc de la tarda d'un juliol idealitzat. Sol de l'oest a ~35°, llum càlida però neta
// (sense calitja), verds plens i regats, ombres d'un blau de cel que s'allarguen cap a l'est.
// L'escena és el render real (ombres de sol, AO, relleu). La passada pròpia hi afegeix:
//  · ombra projectada pel relleu (Collserola) i per l'alçada dels objectes, amb to de cel;
//  · gespes i jardins amb gra d'herba de prop, capçades amb vora de llum càlida al costat del sol;
//  · teulades amb fileres de teula ancorades al món (de prop) i terrats amb textura de grava fina;
//  · piscines amb càustiques i espurnes; resplendor suau de tarda i un gradat càlid sense anar al vermell.
export default {
  id: 'tarda-juliol',
  name: 'Tarda de juliol',
  sub: 'Les cinc de la tarda: sol tebi de ponent, verds plens i ombres que s\'allarguen',
  ui: 'light',
  bg: '#e6e8dc',
  sun: [262, 35, '#ffeacc', 1.55],
  amb: ['#86a8d6', 0.72],
  shadow: 0.9,
  cls: {
    base: '#7f8f5c',
    field: '#aea173',
    grass: '#4b6e36',
    scrub: '#5b7238',
    bare: '#c4b593',
    forest: '#35592b',
    res: '#74904f',
    ind: '#b1aea0',
    edu: '#8ea36a',
    cem: '#67834a',
    golf: '#477538',
    park: '#467035',
    sport: '#a7a98c',
    track: '#c99a7e',
    water: '#3f98a6'
  },
  under: '#29481f',
  grain: 0.55,
  hill: 1.6,
  ao: 0.75,
  tree: { on: 1, a: '#183a1e', b: '#35632d', c: '#76964a', flat: 0, shadow: 1, scale: 1.1 },
  roles: {
    road: '#5a5f63',
    sidewalk: '#c9c5bb',
    marking: '#f3efe4',
    parking: '#767a7b',
    pool: '#3c9fae',
    poolrim: '#e6dfcf',
    path: '#d6caa8',
    footway: '#d0cbc0',
    cycleway: '#bf9474',
    track: '#d1bd92',
    plaza: '#d3cec3',
    rail: '#988f80',
    railtrack: '#5f5a51',
    water: '#3b9fae',
    pitch: '#468636',
    pitchhard: '#86a8bf',
    pitchclay: '#c99e7c'
  },
  roof: ['#b98f7a', '#d5d0c7', '#e0ddd5', '#c4c7c8', '#dbd7cf'],
  roofVar: 0.07,
  wall: '#e2d2b8',
  wallMix: 0.22,
  colors: [
    '#ffe9c4', // 0 resplendor de sol de tarda
    '#7da2d6', // 1 to de l'ombra (cel)
    '#c6f6f0', // 2 càustica
    '#e9f07a', // 3 llum que travessa la fulla (vora de capçada)
  ],
  // 0 ombra del relleu · 1 to fred de l'ombra · 2 resplendor · 3 vida del verd · 4 vora de capçada · 5 teula
  params: [0.6, 0.26, 0.07, 0.03, 0.22, 0.16],
  post: { exposure: 1.02, contrast: 0.3, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 raw = texture2D(tColor, uv).rgb;
  float px = uMpp;
  float fine = 1. - smoothstep(.08, .35, px);

  // ---- herba: gespes, parcs, jardins privats ----
  if (id == 3 || id == 7 || id == 9 || id == 11 || id == 12 || id == 46) {
    float g = vnoise(w * 4.3) * .5 + vnoise(w * 11.) * .5;
    float m = vnoise(w / 9.) * .6 + vnoise(w / 2.3) * .4;
    float bl = vnoise(w * vec2(26., 9.)) * .5 + vnoise(w * vec2(9., 27.) + 5.) * .5;
    raw *= 1. + (g - .5) * .16 * fine + (bl - .5) * .12 * (1. - smoothstep(.04, .15, px)) + (m - .5) * .14;
  }

  // ---- camps segats: rostoll en fileres (de prop) i clapes de color a totes les escales ----
  if (id == 2 || id == 5) {
    float a = h12(floor(w / 220.)) * 3.1416;
    vec2 d = vec2(cos(a), sin(a));
    float row = abs(fract(dot(w, d) / 2.2) - .5) * 2.;
    raw *= 1. + (smoothstep(.2, .8, row) - .5) * .12 * (1. - smoothstep(.15, .5, px));
    float m = vnoise(w / 60.) * .5 + vnoise(w / 17.) * .3 + vnoise(w / 5.) * .2;
    raw *= 1. + (m - .5) * .34;
  }

  // ---- paviment: lloses i desgast de prop, clapes suaus de lluny ----
  if (isPaved(id)) {
    float m = vnoise(w / 7.) * .6 + vnoise(w * 1.3) * .4;
    raw *= 1. + (m - .5) * .1 + (vnoise(w * 6.) - .5) * .1 * fine;
  }

  // ---- teulades: fileres de teula àrab (de prop), terrats amb grava ----
  if (id == 80) {
    float near = 1. - smoothstep(.05, .22, px);
    // direcció de les fileres: una per edifici, aproximada amb el soroll lent (estable al món)
    float a = floor(vnoise(w / 40.) * 2. + .5) * 1.5708;
    vec2 d = vec2(cos(a), sin(a));
    float s = dot(w, d) / .26;
    float ridge = abs(fract(s) - .5) * 2.;
    float cour = fract(dot(w, vec2(-d.y, d.x)) / .4);
    float t = smoothstep(.0, .5, ridge) * (.75 + .25 * smoothstep(.0, .15, cour));
    raw *= 1. + (t - .6) * uP[5] * near;
    raw *= 1. + (vnoise(w * 1.7) - .5) * .12 * fine;   // teules velles i noves
  } else if (id == 81 || id == 82) {
    raw *= 1. + (vnoise(w * 9.) * .6 + vnoise(w * 23.) * .4 - .5) * .1 * fine + (vnoise(w * .6) - .5) * .06;
  }

  // ---- piscines i aigua ----
  bool pool = id == 43;
  if (pool || id == 15 || id == 32) {
    float near = 1. - smoothstep(.12, .6, px);
    vec2 q = w * (pool ? .85 : .35);
    float n1 = vnoise(q + vnoise(q * .7 + 3.) * 1.4);
    float n2 = vnoise(q * 1.9 + 11.);
    float ridge = 1. - abs(n1 - n2) * 2.6;
    float caus = smoothstep(.55, .95, ridge) * near;
    vec3 L = raw;
    raw = mix(raw * vec3(.94, .99, 1.01), raw * 1.14 + uC[2] * .015, caus * (pool ? .32 : .2));
    float lit = inf.b * smoothstep(.1, .22, lumOf(L));
    vec2 cq = floor(w / .55);
    vec2 o = fract(w / .55) - .5 - (h22(cq) - .5) * .6;
    // destells: gaussianes que s'eixamplen amb el píxel i conserven l'energia (no parpellegen)
    float sg = max(.08, px * .7), en = (.08 * .08) / (sg * sg);
    float spk = step(pool ? .93 : .9, h12(cq + 7.)) * smoothstep(.35, .8, ridge) * exp(-dot(o, o) * .3 / (sg * sg)) * en;
    raw += spk * (1. - smoothstep(.2, .6, px)) * lit * 1.1 * vec3(1., .97, .9);
    raw *= 1. + lit * smoothstep(.3, 1., px) * .05;
  }

  vec3 c = tone(raw);

  // ---- capçades: vora de llum càlida cap al sol (llum que travessa la fulla) ----
  if (isTree(id)) {
    vec2 toSun = normalize(uLight) * vec2(1., -1.);   // pantalla -> món (z cap avall)
    float hereH = hObj;
    float sunH = infoLod(w + toSun * max(1.2, px * 1.5), 0.).g * 100.;
    float rim = smoothstep(.5, 3., hereH - sunH) * inf.b * (1. - smoothstep(.25, .9, px));
    c = mix(c, c * .6 + uC[3] * .42, rim * uP[4]);
  }

  // ---- ombra del relleu (Collserola): to de cel ----
  float rs = reliefShadow(w, elevAt(w) + hObj);
  c *= mix(vec3(1.), vec3(.72, .82, .96), (1. - rs) * uP[0]);

  // ---- ombres d'un blau de cel net ----
  float lod = clamp(log2(1. / uMpp), 0., 1.);
  float lit = mix(inf.b, textureLod(tInfo, uv, lod).b, .35) * rs;
  vec3 blue = uC[1] / max(lumOf(uC[1]), .01);
  c = mix(c, c * mix(vec3(1.), blue, .5), (1. - lit) * uP[1] * (isBuild(id) ? .5 : 1.));

  // ---- verd sa (a l'ombra, verd fresc i no oliva) ----
  if (isGreen(id) || id == 1 || id == 7 || id == 9) {
    float l = lumOf(c);
    c = mix(vec3(l), c, 1. + uP[3] + (1. - lit) * .45);
    c *= mix(vec3(1.), vec3(.95, 1.14, 1.06), (1. - lit) * (isTree(id) ? .5 : 1.));
  }

  // ---- resplendor de tarda ----
  float hal = textureLod(tInfo, uv, 5.).b * .5 + textureLod(tInfo, uv, 3.).b * .5;
  c += uC[0] * hal * hal * uP[2] * smoothstep(.4, 2.5, px);

  // gradat: ombres fresques, altes llums mel·lades sense vermell, compressió suau
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, 1., 1.035), c * vec3(1.03, 1.015, .965), smoothstep(.3, .85, L0));
  c = c / (1. + max(c - .88, 0.) * 1.4);
  return c;
}`,
  },
};
