// Mediterrani: migdia net de llevant. Sol alt del sud-est, aire transparent de marinada,
// ombres tenyides de blau cobalt del cel i colors naturals emblanquinats pel sol.
// La passada pròpia: teules peça a peça i terrats de rajola (de prop), ombra suau del relleu,
// ombres cobalt que conserven el valor, verds vius però secs, i un gradat net i lluminós.
export default {
  id: 'mediterrani',
  name: 'Mediterrani',
  sub: 'Migdia de marinada: aire net, cals blanques i ombres de cobalt',
  ui: 'light',
  bg: '#e6ebee',
  sun: [142, 36, '#fff3df', 1.38],
  amb: ['#95acd2', 0.68],
  shadow: 1,
  cls: {
    base: '#c2b595',
    field: '#d4c69e',
    grass: '#7a8256',
    scrub: '#767c58',
    bare: '#d4c6a2',
    forest: '#55703f',
    res: '#a9a985',
    ind: '#c6c3b7',
    edu: '#c9c0a2',
    cem: '#a0a47c',
    golf: '#6f8f50',
    park: '#6e8a4f',
    sport: '#c4bea4',
    track: '#c99577',
    water: '#3f9aaa'
  },
  under: '#4a5f3a',
  grain: 0.55,
  hill: 1.75,
  ao: 0.7,
  tree: { on: 1, a: '#2a4428', b: '#4f6e3a', c: '#9aae6a', flat: 0, shadow: 1, scale: 1.04 },
  roles: {
    road: '#6f6c68',
    sidewalk: '#e2dccd',
    marking: '#f6f4ee',
    parking: '#75726d',
    pool: '#3fa3b2',
    poolrim: '#ebe6da',
    path: '#e0d3b0',
    footway: '#e4dccb',
    cycleway: '#c08f74',
    track: '#d8c79f',
    plaza: '#e2dccd',
    rail: '#9c9586',
    railtrack: '#605b52',
    water: '#3f9aaa',
    pitch: '#5c8650',
    pitchhard: '#6f9cc0',
    pitchclay: '#cc9a7a'
  },
  roof: ['#c98f70', '#ddd5c7', '#e6e0d5', '#c9cdcf', '#e3ddd1'],
  roofVar: 0.06,
  wall: '#efe7d8',
  wallMix: 0.22,
  colors: [
    '#c98f70', // 0 teula (= roof[0])
    '#ddd5c7', // 1 terrat (= roof[1])
    '#e6e0d5', // 2 terrat clar (= roof[2])
    '#4f72b8', // 3 cobalt de l'ombra
    '#fff3dd', // 4 resplendor de cal
    '#3fa3b2', // 5 piscina (= roles.pool)
  ],
  // 0 ombra del relleu · 1 cobalt a l'ombra · 2 resplendor · 3 vida del verd
  params: [0.75, 0.32, 0.04, 0.0],
  post: { exposure: 0.9, contrast: 0.36, sat: 1.0, vignette: 0.12 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 toLin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 raw = texture2D(tColor, uv).rgb;
  float hq = floor(inf.g * 255. + .5);
  // posició real de la coberta (la càmera és perpendicular a alçada uView.w / tan 13°): el detall no hi llisca
  vec2 wT = isBuild(id) ? uView.xy + (w - uView.xy) * (1. - hObj * .2309 / uView.w) : w;

  // ---- teules: cada coberta un to (més rosat o més torrat), rengleres i peces de molt a prop ----
  if (id == 80 && uMpp < 3.) {
    float rr = h12(vec2(hq, 5.1) + floor(wT / 55.) * .23);
    float fade = 1. - smoothstep(.12, .24, uMpp);                      // peces de ~24 cm: només si fan més de 2 px
    float m = vnoise(wT * .8 + rr * 17.) * .6 + vnoise(wT * 2.9) * .4 * (1. - smoothstep(.17, .34, uMpp));
    vec2 tq = wT * vec2(4.2, 2.6);
    float t = h12(floor(tq + vec2(0., floor(tq.x) * .5)) + hq) - .5;
    float row = smoothstep(.0, .35, fract(tq.y)) * .12 + .88;          // canal de la teula
    vec3 tint = mix(vec3(1.05, .97, .92), vec3(.97, .97, .99), rr);
    raw *= tint * (1. + (m - .5) * .2) * mix(1., row * (1. + t * .16), fade);
    raw = mix(raw, raw * vec3(1.06, 1.04, 1.), smoothstep(.65, .9, vnoise(wT * .5 + hq)) * .4);  // teula rentada pel sol
  }

  // ---- terrats: rajola de cel·lular clar, juntes fines, encalats ----
  if ((id == 81 || id == 82) && uMpp < .5) {
    float fade = 1. - smoothstep(.2, .4, uMpp);
    vec2 g = abs(fract(wT / .4) - .5);
    float joint = smoothstep(.44, .5, max(g.x, g.y)) * (1. - smoothstep(.04, .12, uMpp));
    float v = h12(floor(wT / .4) + hq) - .5;
    raw *= 1. + (v * .06 - joint * .1) * fade;
  }

  // ---- piscines: caustiques suaus ancorades al món, de prop ----
  if (id == 43 && uMpp < .6) {
    float fade = 1. - smoothstep(.15, .6, uMpp);
    float c1 = vnoise(w * 1.6) + vnoise(w * 1.6 * vec2(1.3, .8) + 7.);
    float ca = 1. - abs(c1 - 1.);
    raw *= 1. + pow(ca, 6.) * .28 * fade;
  }

  vec3 c = tone(raw);

  // ---- ombra suau del relleu (Collserola) ----
  float rs = 1.;
  if (uP[0] > 0.) {
    float e0 = elevAt(w);
    rs = mix(1., reliefShadow(w, e0 + hObj), uP[0]);
  }

  // ---- ombres de cobalt: el blau del cel omple l'ombra, sense enfosquir-la ----
  float lod = clamp(log2(1. / uMpp), 0., 1.);
  float lit = mix(inf.b, textureLod(tInfo, uv, lod).b, .3) * rs;
  vec3 cob = uC[3] / max(lumOf(uC[3]), .01);
  float sh = (1. - lit) * uP[1] * (isBuild(id) ? .55 : 1.);
  c *= mix(1., .82, 1. - rs);
  c = mix(c, c * mix(vec3(1.), cob, .3) * 1.05 + .012, sh);

  // ---- verds: vius però secs d'estiu, nets a la llum ----
  float dens = texture2D(tFx, texUV(w)).r;
  if (isGreen(id) || dens > .4) {
    float l = lumOf(c);
    c = mix(vec3(l), c, 1. + uP[3]);
  }

  // ---- resplendor de la cal: les superfícies clares assolellades irradien una mica ----
  float gB = textureLod(tInfo, uv, 5.).b, gA = textureLod(tInfo, uv, 3.).b;
  float hal = gB * .5 + gA * .5;
  c += uC[4] * hal * hal * uP[2];

  // gradat: ombres fresques i netes, altes llums blanques (no daurades), compressió suau
  float L0 = lumOf(c);
  c = mix(c * vec3(.96, .99, 1.04), c * vec3(1.02, 1.01, .98), smoothstep(.2, .85, L0));
  c = c / (1. + max(c - .88, 0.) * 1.5);
  return c;
}`,
  },
};
