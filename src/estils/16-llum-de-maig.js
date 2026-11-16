// Llum de maig: una tarda de maig a Sant Cugat. Sol alt de ponent, aire net, verds frescos i plens.
// L'escena il·luminada fa la feina principal (sol de tarda, cel blau a les ombres, verds nous).
// La passada pròpia hi afegeix, només on les dades diuen que hi ha vegetació (res d'inventat): flor als
// herbassars, matollars i vores dels camps (roselles, margarides, ginesta i veça), construïda en tres escales
// ancorades al món (taques de ~60 m, mates de ~3 m i rams de ~30 cm) que, quan una escala es fa més petita
// que ~2 píxels, es fonen en el seu color mitjà: mai no apareixen cel·les ni punts que parpellegen.
// També: textura d'herba a parcs i gespes, el blat verd que ondula, ombra suau del relleu, ombres d'un blau
// de cel net, el sol que travessa les capçades reals, teules envellides i un gradat net i lluminós.
export default {
  id: 'llum-de-maig',
  name: 'Llum de maig',
  sub: 'Tarda de maig: herbassars en flor, verds nous i aire net',
  ui: 'light',
  bg: '#e3e9e1',
  sun: [240, 37, '#fff1d8', 1.32],
  amb: ['#8fb4e6', 0.62],
  shadow: 1,
  cls: {
    base: '#a9ab8c',
    field: '#83a24f',
    grass: '#68904a',
    scrub: '#7e9550',
    bare: '#cfc5a3',
    forest: '#4b7536',
    res: '#a6aa8e',
    ind: '#bcbcab',
    edu: '#b6bc98',
    cem: '#8ba872',
    golf: '#679c4b',
    park: '#628d47',
    sport: '#b7bba2',
    track: '#c9937c',
    water: '#4b97a3'
  },
  under: '#46693a',
  grain: 0.65,
  hill: 1.25,
  ao: 0.72,
  tree: { on: 1, a: '#264a2b', b: '#548a3a', c: '#97bb5c', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5f666c',
    sidewalk: '#d5d0c4',
    marking: '#f3f1ea',
    parking: '#777c7e',
    parkingdirt: '#cfc19f',
    pool: '#47a8b5',
    poolrim: '#e4ddcf',
    path: '#dbcfaa',
    footway: '#ded8c9',
    cycleway: '#bd8f75',
    track: '#d0bf98',
    plaza: '#d9d2c3',
    rail: '#988f82',
    railtrack: '#5e5a52',
    water: '#4b9aa6',
    pitch: '#5f9a47',
    pitchhard: '#7fa6c2',
    pitchclay: '#ca9a7a'
  },
  roof: ['#c79f86', '#d6cec1', '#e0dbd0', '#c9cccc', '#e2ddd3'],
  roofVar: 0.08,
  wall: '#e0d1b9',
  wallMix: 0.2,
  colors: [
    '#d8352f', // 0 rosella
    '#f4f1e4', // 1 margarida
    '#e8c535', // 2 ginesta / ranuncle
    '#9a78c4', // 3 veça / borratja
    '#8fb4e6', // 4 to del cel a l'ombra
    '#fff3df', // 5 resplendor
    '#b8cf6c', // 6 herba seca/espigada (vores de taca)
    '#000000', // 7, 8 (lliures)
    '#000000',
  ],
  // 0 quantitat de flor · 1 ombra del relleu · 2 to de cel a l'ombra · 3 resplendor · 4 ondulació del blat
  // 5 llum que es recupera a l'ombra
  params: [1.0, 0.5, 0.22, 0.05, 1.0, 0.7],
  post: { exposure: 0.97, contrast: 0.3, sat: 1.0, vignette: 0.12 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 sLin(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }

// una escala de detall que es fon cap a la seva mitjana quan la seva mida (m) baixa de ~2 píxels
float fadeScale(float sizeM) { return 1. - smoothstep(1.2, 3., uMpp * 2. / sizeM); }

// quant hi pot florir, segons la classe real del sòl (només vegetació espontània: res de jardins inventats)
float meadowOf(int id) {
  if (id == 2) return .55;   // camp: blat verd amb roselles a les vores
  if (id == 3) return 1.;    // herbassar
  if (id == 4) return .7;    // matollar
  return 0.;
}
// on hi ha herba real (textura de mates i brins)
bool grassy(int id) { return id == 2 || id == 3 || id == 4 || id == 10 || id == 11 || id == 12 || id == 46; }

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 raw = texture2D(tColor, uv).rgb;
  float mw = meadowOf(id);

  // ---------------- textura d'herba (mates, tiges), sota les flors ----------------
  if (grassy(id)) {
    // variació gran del prat: zones més ufanoses i més clares (~35 m)
    raw *= 1. + (vnoise(w / 35. + 6.) - .5) * .2;
    float t = vnoise(w / 4.5 + 2.) * .45 + vnoise(w / 1.3 + 7.) * .35 * fadeScale(1.3) + vnoise(w * 3.3) * .2 * fadeScale(.3);
    raw *= 1. + (t - .5) * .32 * fadeScale(4.);
    // brins d'herba molt de prop: ratlles curtes en direccions aleatòries
    float fb = fadeScale(.08);
    if (fb > 0.) {
      vec2 c = floor(w / .5);
      float an = h12(c + 2.) * 6.283;
      vec2 q = mat2(cos(an), -sin(an), sin(an), cos(an)) * w;
      float bl = vnoise(q * vec2(40., 5.));
      raw *= 1. + (bl - .5) * .22 * fb;
    }
  }

  // ---------------- prats en flor ----------------
  if (mw > 0. && uP[0] > 0.) {
    // llum que rep el terra (albedo mitjà del prat ~ .22 de luminància)
    float gl = lumOf(raw) / .22;

    // 1) taques grans (on hi ha flor i quina espècie domina), ~60 m i ~25 m
    float drift = vnoise(w / 64. + 2.3) * .62 + vnoise(w / 23. + 7.9) * .38;
    float fpatch = smoothstep(.36, .7, drift) * mw * uP[0];
    float spv = vnoise(w / 110. + 31.) + (vnoise(w / 37. + 5.) - .5) * .5;
    vec4 mixw = vec4(
      smoothstep(.25, .5, spv) * (1. - smoothstep(.5, .7, spv)) * .8, // rosella
      .45 + .3 * vnoise(w / 51. + 9.),                                  // margarida
      smoothstep(.45, .8, spv) * (id == 4 ? 1.6 : 1.),                   // ginesta/ranuncle
      smoothstep(.55, .2, spv) * .7                                      // veça
    );
    if (id == 2) mixw = vec4(1., .15, .12, .08);    // al blat, sobretot roselles
    mixw = pow(mixw, vec4(2.));                    // cada taca té una espècie dominant
    mixw /= dot(mixw, vec4(1.));
    vec3 cR = sLin(uC[0]), cW = sLin(uC[1]), cY = sLin(uC[2]), cV = sLin(uC[3]);
    vec3 avg = cR * mixw.x + cW * mixw.y + cY * mixw.z + cV * mixw.w;

    // 2) mates de ~3 m dins la taca
    float fM = fadeScale(3.);
    float clump = vnoise(w / 2.6 + 13.) * .6 + vnoise(w / 1.1 + 4.) * .4 * fadeScale(1.1);
    float cl = mix(.4, smoothstep(.42, .78, clump), fM);

    // 3) rams de flors (~25-45 cm) en una graella de 0,55 m ancorada al món
    float G = .55;
    float fF = fadeScale(.15);                // el ram (~30 cm) ha de fer més de 2 px
    vec3 fcol = avg;
    float a = fpatch * cl * .85;              // vel mitjà (lluny)
    vec3 lit = mix(raw * 1.4, avg * gl * 1.1, .4);
    if (fF > 0.) {
      vec2 g = w / G;
      vec2 c = floor(g);
      vec2 hh = h22(c + 17.);
      vec2 d = (fract(g) - (.3 + .4 * hh)) * G;
      float r = .12 + .1 * h12(c + 3.);
      // vora irregular, com un ram de pètals
      float ang = atan(d.y, d.x);
      float rr = r * (.8 + .25 * sin(ang * 5. + h12(c) * 6.) * fadeScale(.06));
      float bunch = 1. - smoothstep(rr * .75, rr, length(d));
      float pick = h12(c + 71.);
      vec3 sc = pick < mixw.x ? cR : pick < mixw.x + mixw.y ? cW : pick < mixw.x + mixw.y + mixw.z ? cY : cV;
      // dins el ram: flors i fulles, i un centre groc a les margarides
      float inner = vnoise(d * 38. + c * 7.);
      sc *= mix(1., .75 + .45 * inner, fadeScale(.05));
      if (pick >= mixw.x && pick < mixw.x + mixw.y) sc = mix(sc, cY, smoothstep(.72, .85, inner) * fadeScale(.05));
      float on = step(h12(c + 5.5), fpatch * cl * 1.5);
      float aN = bunch * on;
      a = mix(a, aN, fF);
      lit = mix(lit, sc * gl * .9, fF);
      // ombra de contacte del ram cap a l'est-nord-est (sol de ponent)
      float sh = 1. - smoothstep(rr * .7, rr * 1.15, length(d - vec2(.05, .03))) ;
      raw *= 1. - sh * on * .25 * fF * (1. - bunch);
    }
    raw = mix(raw, lit, clamp(a, 0., .95));

    // herba espigada, més clara a les vores de les taques
    float seed = smoothstep(.3, .5, drift) * (1. - smoothstep(.6, .85, drift)) * mw;
    raw = mix(raw, sLin(uC[6]) * gl * .7, seed * .1);
  }

  // ---------------- blat verd que ondula amb el vent (onades allargades, ~8 m i ~30 m) ----------------
  if (id == 2 && uP[4] > 0.) {
    vec2 q = vec2(w.x * .8 + w.y * .6, -w.x * .6 + w.y * .8);
    float wv = vnoise(q / vec2(30., 9.) + 3.) * .6 + vnoise(q / vec2(9., 3.) + 8.) * .4 * fadeScale(3.);
    raw *= 1. + (wv - .5) * .13 * uP[4];
  }

  // ---------------- teules envellides ----------------
  if (id == 80 && uMpp < 3.) {
    float hq = floor(inf.g * 255. + .5);
    vec2 wT = uView.xy + (w - uView.xy) * (1. - hObj * .2309 / uView.w);   // posició real de la coberta
    float rr = h12(vec2(hq, 3.3) + floor(wT / 60.) * .17);
    float m = vnoise(wT * .9 + rr * 20.) * .6 + vnoise(wT * 3.1) * .4 * fadeScale(.32);
    vec3 tint = mix(vec3(1.03, .97, .94), vec3(.96, .97, 1.0), rr);
    raw *= tint * (1. + (m - .5) * .2 * fadeScale(1.1));
  }

  vec3 c = tone(raw);

  // ---------------- ombra suau del relleu ----------------
  float rs = 1.;
  if (uP[1] > 0.) {
    rs = reliefShadow(w, elevAt(w) + hObj);
    c *= mix(vec3(1.), vec3(.74, .83, .96), (1. - rs) * uP[1]);
  }

  // ---------------- ombres d'un blau de cel net ----------------
  float lod = clamp(log2(1. / uMpp), 0., 1.);
  float lit = mix(inf.b, textureLod(tInfo, uv, lod).b, .35) * rs;
  vec3 blue = uC[4] / max(lumOf(uC[4]), .01);
  c = mix(c, c * mix(vec3(1.), blue, .5), (1. - lit) * uP[2] * (isBuild(id) ? .5 : 1.));
  // l'ombra d'una tarda clara és lluminosa: s'aixeca una mica, mai no s'enfanga
  c = mix(c, c * 1.12 + vec3(.012, .016, .022), (1. - lit) * uP[5]);
  // capçades reals translúcides al sol, i reflex verd del fullatge a l'ombra on hi ha arbres
  if (isTree(id)) c = mix(c, c * vec3(1.05, 1.1, .88), lit * .35);
  else if (!isBuild(id)) c *= mix(vec3(1.), vec3(.95, 1.04, .95), smoothstep(.2, .7, texture2D(tFx, texUV(w)).r) * (1. - lit));

  // ---------------- resplendor de llum neta ----------------
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .5 + gA * .5;
  c += uC[5] * hal * hal * uP[3];

  // gradat: ombres fresques, altes llums lleument càlides i suaument comprimides
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, 1., 1.03), c * vec3(1.02, 1.0, .975), smoothstep(.3, .85, L0));
  c = c / (1. + max(c - .87, 0.) * 1.4);
  return c;
}`,
  },
};
