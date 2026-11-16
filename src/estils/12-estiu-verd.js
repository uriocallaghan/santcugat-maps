// Estiu verd: un juliol idealitzat i ben regat. Verds profunds i sans on hi ha verd de debò (arbres, parcs,
// prats, bosc, golf), llum càlida de primera tarda (sol de l'oest-sud-oest) i piscines que espurnegen.
// Res d'inventat: el sòl residencial no es converteix en gespa i les cobertes són cobertes.
// L'escena és el render real (ombres de sol, AO, relleu). La passada pròpia hi afegeix:
//  · gespes reals: gra d'herba de prop i, només al golf i als camps d'esport, franges de segadora ancorades al món
//    (el valor mitjà de lluny, sense moiré);
//  · piscines i làmines d'aigua: càustiques i espurnes de sol ancorades al món, que es fonen en un turquesa net de lluny;
//  · ombra suau del relleu (Collserola), ombres d'un blau de cel net, resplendor lleu i un gradat càlid però no vermell.
export default {
  id: 'estiu-verd',
  name: 'Estiu verd',
  sub: 'Juliol ben regat: capçades plenes, parcs verds i piscines que espurnegen',
  ui: 'light',
  bg: '#e2e8dc',
  sun: [240, 34, '#ffedd2', 1.3],
  amb: ['#8aaed8', 0.7],
  shadow: 0.88,
  cls: {
    base: '#9a9a76',
    field: '#7c8d4a',
    grass: '#3f7032',
    scrub: '#506a36',
    bare: '#b8ad88',
    forest: '#2c5226',
    res: '#8f9469',
    ind: '#aaa99c',
    edu: '#a3a586',
    cem: '#5d7d47',
    golf: '#3d7631',
    park: '#3e7231',
    sport: '#9ca487',
    track: '#c48d76',
    water: '#3f9bab'
  },
  under: '#25461f',
  grain: 0.55,
  hill: 1.3,
  ao: 0.72,
  tree: { on: 1, a: '#14341a', b: '#2c5e27', c: '#5f8c3c', flat: 0, shadow: 1, scale: 1.1 },
  roles: {
    road: '#555b60',
    sidewalk: '#c4bfb3',
    marking: '#f2f0e8',
    parking: '#71777a',
    pool: '#3aa2aa',
    poolrim: '#e6e0d1',
    path: '#d6c9a4',
    footway: '#cbc4b4',
    cycleway: '#b98a6e',
    track: '#cdbb92',
    plaza: '#c9c2b3',
    rail: '#948d80',
    railtrack: '#5c5850',
    water: '#3a9eac',
    pitch: '#3d7c33',
    pitchhard: '#7fa3bd',
    pitchclay: '#c69878'
  },
  roof: ['#b88a74', '#cbc5ba', '#d8d4cb', '#c0c4c6', '#d9d5cc'],
  roofVar: 0.06,
  wall: '#dccdb6',
  wallMix: 0.2,
  colors: [
    '#fff6e0', // 0 espurna de sol / resplendor
    '#7fa3d2', // 1 to de l'ombra (cel)
    '#bff4f0', // 2 càustica clara
    '#0f7f99', // 3 aigua fonda
    '#c9e07a', // 4 franja clara de gespa
  ],
  // 0 franges de gespa · 1 espurnes · 2 ombra del relleu · 3 to fred de l'ombra · 4 resplendor · 5 vida del verd
  params: [0.075, 1.0, 0.55, 0.24, 0.06, 0.06],
  post: { exposure: 1.0, contrast: 0.36, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
bool isLawn(int id) { return id == 3 || id == 11 || id == 12 || id == 46; }
bool isMown(int id) { return id == 11 || id == 46; }

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 raw = texture2D(tColor, uv).rgb;
  float px = uMpp;

  // ---- gespa segada a franges ----
  if (isLawn(id)) {
    // franges de 7 m, girades 28° (com una segadora que segueix el carrer), amb una ondulació lleu
    vec2 d = vec2(.883, .469);
    float s = dot(w, d) + 2.5 * vnoise(w / 90.);
    float P = 11.;
    float t = fract(s / P);
    float aa = px / P * 1.2;
    float band = smoothstep(.5 - aa, .5 + aa, t) * (1. - smoothstep(1. - aa, 1., t));
    float vis = 1. - smoothstep(1.2, 2.6, px);          // de lluny: mitjana, sense moiré
    float st = (band - .5) * 2. * vis * (isMown(id) ? 1. : 0.);
    raw *= 1. + st * uP[0];
    raw = mix(raw, raw * vec3(1.06, 1.04, .9), max(st, 0.) * uP[0] * 1.5);
    // gra d'herba de prop
    float fine = 1. - smoothstep(.06, .15, px);       // cada octava s'apaga abans de fer menys de 2 px
    float g = vnoise(w * 4.3) * .5 + vnoise(w * 11.) * .5 * (1. - smoothstep(.03, .06, px));
    float bl = vnoise(w * vec2(26., 9.)) * .5 + vnoise(w * vec2(9., 27.) + 5.) * .5;
    raw *= 1. + (g - .5) * .14 * fine + (bl - .5) * .12 * (1. - smoothstep(.015, .03, px)) + (vnoise(w * .35) - .5) * .08;
  }

  // sòl residencial i d'equipaments: només una variació suau (no és gespa: pot ser pati, jardí o paviment)
  if (id == 7 || id == 9) raw *= 1. + (vnoise(w / 9.) - .5) * .1;

  // ---- piscines i aigua: càustiques i espurnes ----
  bool pool = id == 43;
  if (pool || id == 15 || id == 32) {
    float near = 1. - smoothstep(.1, .3, px);
    // càustiques: crestes de soroll a dues escales (~1.2 m)
    vec2 q = w * (pool ? .85 : .35);
    float n1 = vnoise(q + vnoise(q * .7 + 3.) * 1.4);
    float n2 = vnoise(q * 1.9 + 11.);
    float ridge = 1. - abs(n1 - n2) * 2.6;
    float caus = smoothstep(.55, .95, ridge) * near;
    vec3 L = raw;
    raw = mix(raw * vec3(.94, .99, 1.01), raw * 1.14 + vec3(.012, .016, .016), caus * (pool ? .32 : .2));
    // vora fonda: les piscines es fan més fosques al centre (de lluny ho deixa estar)
    // espurnes de sol (al sol i ben a prop), ancorades a cel·les de 0.6 m
    float lit = inf.b * smoothstep(.1, .22, lumOf(L));  // ni a l'ombra d'edificis ni sota les capçades
    vec2 cq = floor(w / .55);
    float hh = h12(cq + 7.);
    vec2 o = fract(w / .55) - .5 - (h22(cq) - .5) * .6;
    float r = length(o);
    // espurna amb energia constant: si fa menys de ~2 px s'eixampla i s'afebleix (mai un punt que parpelleja)
    float r0 = .09, rE = max(r0, px * 1.1);
    float spk = step(pool ? .93 : .9, hh) * smoothstep(.35, .8, ridge) * (1. - smoothstep(rE * .4, rE, r)) * (r0 * r0) / (rE * rE);
    spk *= (1. - smoothstep(.12, .3, px)) * lit;
    raw += spk * 1.1 * uP[1] * vec3(1., .97, .9);
    // de lluny: un brill mitjà suau
    raw *= 1. + lit * smoothstep(.3, 1., px) * .05 * uP[1];
  }

  // teules: cada coberta un to, filades de peces de molt a prop; terrats amb gra de grava
  if (id == 80 && px < 3.) {
    float hq = floor(inf.g * 255. + .5);
    vec2 wT = uView.xy + (w - uView.xy) * (1. - hObj * .2309 / uView.w);   // posició real de la coberta
    float rr = h12(vec2(hq, 3.3) + floor(wT / 60.) * .17);
    float fadeT = 1. - smoothstep(.14, .28, px);
    float m = vnoise(wT * .9 + rr * 20.) * .6 + vnoise(wT * 3.1) * .4 * (1. - smoothstep(.16, .32, px));
    float t = h12(floor(wT * vec2(3.6, 2.4)) + hq) - .5;
    raw *= mix(vec3(1.03, .98, .95), vec3(.96, .97, 1.0), rr) * (1. + ((m - .5) * .2 + t * .14 * fadeT) * (1. - smoothstep(1.5, 3., px)));
  } else if ((id == 81 || id == 82) && px < 1.) {
    vec2 wT = uView.xy + (w - uView.xy) * (1. - hObj * .2309 / uView.w);
    raw *= 1. + ((vnoise(wT * 7.) - .5) * .1 * (1. - smoothstep(.07, .14, px)) + (vnoise(wT * .5) - .5) * .08) * (1. - smoothstep(.5, 1., px));
  }

  vec3 c = tone(raw);

  // ---- ombra suau del relleu ----
  float rs = reliefShadow(w, elevAt(w) + hObj);
  c *= mix(vec3(1.), vec3(.74, .83, .95), (1. - rs) * uP[2]);

  // ---- ombres d'un blau de cel net ----
  float lod = clamp(log2(1. / uMpp), 0., 1.);
  float lit = mix(inf.b, textureLod(tInfo, uv, lod).b, .35) * rs;
  vec3 blue = uC[1] / max(lumOf(uC[1]), .01);
  c = mix(c, c * mix(vec3(1.), blue, .5), (1. - lit) * uP[3] * (isBuild(id) ? .5 : 1.));

  // ---- verd sa: més viu i profund ----
  if (isGreen(id)) {
    float l = lumOf(c);
    c = mix(vec3(l), c, 1. + uP[5]);
    if (isTree(id)) c = mix(c, c * vec3(1.05, 1.1, .88), lit * .35);   // el sol travessa les capçades reals
  } else if (!isBuild(id)) {
    float dens = texture2D(tFx, texUV(w)).r;
    c *= mix(vec3(1.), vec3(.95, 1.04, .95), smoothstep(.2, .7, dens) * (1. - lit));   // reflex verd sota els arbres
  }

  // ---- resplendor de llum de tarda ----
  float hal = textureLod(tInfo, uv, 5.).b * .5 + textureLod(tInfo, uv, 3.).b * .5;
  c += uC[0] * hal * hal * uP[4];

  // gradat: ombres fresques, altes llums lleument daurades i comprimides
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, 1., 1.03), c * vec3(1.04, 1.015, .95), smoothstep(.3, .85, L0));
  c = c / (1. + max(c - .88, 0.) * 1.4);
  return c;
}`,
  },
};
