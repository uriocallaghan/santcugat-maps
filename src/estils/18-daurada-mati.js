// Alba daurada: la variant de matí de l'Hora daurada.
// Sol que surt per l'est (80°, 12°), llum or pàl·lid i neta; ombres llargues cap a l'oest, fresques i
// blavoses de rosada. La passada pròpia hi afegeix l'ombra del relleu (els turons de llevant tapen el sol
// a les valls), el to fred i humit de l'ombra i corregeix les façanes i els verds perquè la llum sigui neta.
export default {
  id: 'daurada-mati',
  name: 'Alba daurada',
  sub: 'El sol surt per llevant i la rosada encara brilla a l\'ombra',
  ui: 'light',
  bg: '#e6e6df',
  sea: ['#c0c6b8', '#314046'], // arran de costa i mar endins
  sun: [80, 12, '#ffdfae', 2.2],
  amb: ['#8ca2c8', 0.64],
  cls: {
    base: '#c9b994',
    field: '#cec69c',
    grass: '#8ea263',
    scrub: '#859460',
    bare: '#d0c8aa',
    forest: '#56753f',
    res: '#b0ac88',
    ind: '#bdb8ac',
    edu: '#c5b99c',
    cem: '#a1a67f',
    golf: '#84a862',
    park: '#86a35f',
    sport: '#bdb69f',
    track: '#c99178',
    water: '#5a8f9e'
  },
  under: '#3f5233',
  grain: 0.7,
  hill: 1.05,
  ao: 0.72,
  tree: { on: 1, a: '#2c4429', b: '#56783c', c: '#8fab60', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#726f6b',
    sidewalk: '#d6cfbf',
    marking: '#efede6',
    parking: '#858079',
    pool: '#44a3b2',
    poolrim: '#e4ddcf',
    path: '#d8caa8',
    footway: '#e0d8c6',
    track: '#cbb994',
    plaza: '#e2d5bb',
    rail: '#9a9384',
    railtrack: '#5f5a53',
    water: '#5a9aa6',
    pitch: '#76a35c',
    pitchhard: '#8aa6bd',
    pitchclay: '#c9977c'
  },
  roof: ['#cba58c', '#e0d2c0', '#e9e2d4', '#d6d9da', '#ebe5da'],
  roofVar: 0.1,
  wall: '#dcc5aa',
  wallMix: 0.2,
  // uC[0] to de l'ombra (rosada) · uC[1] to del sol 
  colors: ['#b4c6de', '#fff2dc'],
  // uP[0] força de l'ombra del relleu · uP[1] llum que queda a l'ombra del relleu · uP[2] to fred de l'ombra
  params: [0.8, 0.5, 0.2],
  post: { exposure: 1.34, contrast: 0.32, sat: 1.06, vignette: 0.2 },
  mode: {
    color: true, info: true,
    glsl: /* glsl */ `
vec3 toLin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }
// ombra del relleu amb penombra suau (el sol té mida i la llum rasant s'escampa): vores netes, no esgraonades
float reliefSoft(vec2 w, float e0) {
  float sh = 1., s = 6.;
  for (int i = 0; i < 8; i++) {
    float d = elevAt(w - uShadowW * s) - (e0 + s);
    sh = min(sh, 1. - smoothstep(-4. - s * .02, 3. + s * .05, d));
    s *= 1.6;
  }
  return sh;
}
vec3 run(vec2 uv, vec2 w) {
  vec3 lin = texture2D(tColor, uv).rgb;
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float lit = inf.b;
  bool bld = isBuild(id);

  // ombra del relleu: el terreny de llevant tapa el sol rasant. Els edificis la miren des del terrat;
  // sòl i arbres des del terreny, perquè la vora sigui contínua i no segueixi cada capçada
  float rs = 1.;
  if (uP[0] > 0. && lit > .02) rs = mix(1., reliefSoft(w, elevAt(w) + (bld ? inf.g * 100. : 2.)), uP[0]);
  float sunAmt = lit * rs;

  // el que queda a l'ombra del relleu perd la llum directa (el que ja era a l'ombra no canvia)
  lin *= mix(1., uP[1], lit * (1. - rs));

  // ombra fresca i humida de rosada: freda cap al blau del cel, més als verds, menys a l'asfalt i les cobertes
  vec3 coolT = toLin(uC[0]) / max(lumOf(toLin(uC[0])), 1e-3);
  float shade = 1. - sunAmt;
  float coolK = uP[2] * (isPaved(id) || isWater(id) ? .3 : bld ? .4 : isGreen(id) ? 1. : .6) * (1. + .8 * (1. - rs));
  lin *= mix(vec3(1.), coolT, clamp(coolK * shade, 0., 1.));
  lin *= mix(vec3(1.), toLin(uC[1]) * 1.04, sunAmt);
  // façanes de llevant al sol: calç càlida, no llimona
  if (id == 90) lin = mix(lin, vec3(lumOf(lin)) * vec3(1.14, .99, .82), .75 * sunAmt);


  vec3 c = tone(lin);
  c = mix(vec3(lumOf(c)), c, uSat + .12 * shade);
  // ombra neta: més profunda, sense vel lletós
  c = mix(c, c * c * 1.25, .18 * shade);
  // verds de matí: frescos però no llima (el prat al sol es calma cap a l'oliva)
  float gex = c.g - max(c.r, c.b);
  c = mix(c, vec3(lumOf(c)) * vec3(1.02, 1., .84), clamp(gex * 1.6, 0., .3) * smoothstep(.35, .65, lumOf(c)));
  return c;
}`,
  },
};
