// Ciutat bosc: Sant Cugat dins el seu bosc, amb els arbres que hi ha de debò i la llum tamisada.
// Res d'inventat: les capçades són les dels arbres reals (OSM) i el bosc és el de les dades. L'escena és el render
// real (sol net de tarda, ombres d'edificis, relleu); la passada pròpia hi afegeix:
//  · ramells de fulla amb relleu de sol als arbres reals i al bosc, i masses d'espècies (pineda blavosa, alzinar
//    fosc, roureda clara), tot ancorat al món i amb octaves que s'apaguen contínuament amb el zoom;
//  · l'ombra dels arbres reals a terra (tree.shadow 0: així no taca les cobertes), amb taques de sol;
//  · el reflex verd del fullatge a l'ombra on hi ha molts arbres (densitat real d'arbres, tFx.r);
//  · ombra del relleu (Collserola), ombres fresques i altes llums càlides contingudes.
export default {
  id: 'ciutat-bosc',
  name: 'Ciutat bosc',
  sub: 'Els arbres de debò, frondosos, i la llum tamisada',
  ui: 'light',
  bg: '#e1e6dc',
  sun: [232, 36, '#fff1da', 1.75],
  amb: ['#8bacd6', 0.6],
  shadow: 1,
  cls: {
    base: '#9fa77a',
    field: '#c4c28f',
    grass: '#6f9a4a',
    scrub: '#5f8441',
    bare: '#cbbf98',
    forest: '#365c2e',
    res: '#98a072',
    ind: '#b7b8ad',
    edu: '#aeb08a',
    cem: '#7f9c5e',
    golf: '#69a347',
    park: '#5f9644',
    sport: '#a5b38c',
    track: '#c49079',
    water: '#3f8f9a'
  },
  under: '#1f3a1d',
  grain: 0.55,
  hill: 1.55,
  ao: 0.75,
  tree: { on: 1, a: '#123018', b: '#33662b', c: '#4f7d36', flat: 0, shadow: 0, scale: 1.15 },
  roles: {
    road: '#646a6c',
    sidewalk: '#d6d0c2',
    marking: '#efede5',
    parking: '#71777a',
    pool: '#42a0ad',
    poolrim: '#e2dbcc',
    path: '#d6c8a2',
    footway: '#ddd5c3',
    cycleway: '#b38870',
    track: '#cbbb92',
    plaza: '#dbd3c1',
    rail: '#928c80',
    railtrack: '#5a564f',
    water: '#3f8f9a',
    pitch: '#4f9640',
    pitchhard: '#7e9fb6',
    pitchclay: '#c39578'
  },
  roof: ['#c0937a', '#ded7cb', '#e8e3da', '#cdd1d2', '#e8e4db'],
  roofVar: 0.06,
  wall: '#ddcfb9',
  wallMix: 0.18,
  colors: [
    '#000000', // 0..6 (lliures)
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#000000',
    '#7d9fc9', // 7 to de l'ombra
  ],
  // 0..2 (lliures) · 3 ombra del relleu · 4 to fred de l'ombra · 5 taques de sol
  params: [0, 0, 0, 0.5, 0.32, 0.55],
  post: { exposure: 1.1, contrast: 0.28, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 toLin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }
float fadeAt(float s) { return 1. - smoothstep(.35, 1.1, uMpp / s); }
// ramells de fulla: relleu a la llum del sol (s = direcció cap al sol, en m)
float leaves(vec2 w, vec2 s, float sc, float seed) {
  float f1 = fadeAt(.9 * sc), f2 = fadeAt(.35 * sc), f3 = fadeAt(.14 * sc);
  vec2 q = w / (2.1 * sc) + seed * 17.;
  float a = vnoise(q), a2 = vnoise(q - s * .22);
  vec2 q2 = w / (.85 * sc) + seed * 9.;
  float b = vnoise(q2), b2 = vnoise(q2 - s * .3);
  float d = vnoise(w / (.3 * sc) + seed * 5.);
  float relief = (a - a2) * 2.2 * f1 + (b - b2) * 1.2 * f2;
  float gaps = smoothstep(.34, .12, a * .65 + b * .35) * f1;
  return clamp(1. + relief - gaps * .5 + (a - .5) * .3 * f1 + (d - .5) * .3 * f3 + smoothstep(.7, .9, d) * max(relief, 0.) * 2.5 * f3, .3, 1.7);
}
// textura de dosser de lluny: octaves que s'apaguen contínuament (res de cel·les)
float canopyTex(vec2 w) {
  float t = 0., wsum = 0.;
  float s = 4.;
  for (int i = 0; i < 6; i++) {
    float k = smoothstep(.6, 2.2, s / uMpp) ;
    t += (vnoise(w / s + float(i) * 7.3) - .5) * k;
    wsum += k * .5;
    s *= 2.;
  }
  return t / max(wsum, .3);
}

vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  vec3 c = colorUV(uv);

  vec2 toSun = -normalize(uShadowW + 1e-6);
  float L = length(uShadowW);
  vec3 sun3 = normalize(vec3(toSun, 1. / max(L, .01)));     // cap al sol (x, z sud, amunt)

  // ---- ombra del relleu ----
  float rs = 1.;
  if (inf.b > .02) rs = reliefShadow(w, elevAt(w) + hObj + 1.);
  float lit = inf.b * rs;
  vec3 cool = uC[7] / max(lumOf(uC[7]), .01);
  c *= mix(vec3(1.), cool * .62, (1. - rs) * uP[3]);

  float near = 1. - smoothstep(1.4, 2.6, uMpp);
  float dens = texture2D(tFx, texUV(w)).r;          // densitat real d'arbres

  // ---- arbres reals i bosc: ramells i textura ----
  if (id == 64 || id == 6) {
    float lv = leaves(w, toSun, 1.2, 0.);
    c *= mix(1., lv, .8 * near);
    c *= 1. + canopyTex(w) * .22 * (1. - near * .6);
    // masses d'espècies: pinedes blavoses, alzinars foscos, rouredes més clares
    float m1 = vnoise(w / 140. + 3.), m2 = vnoise(w / 55. + 11.);
    c *= mix(vec3(.9, 1., 1.06), vec3(1.07, 1.03, .88), smoothstep(.3, .7, m1));
    c *= .9 + .2 * m2;
    // el sol travessa les vores de la capçada: un verd groguenc lluminós (no un punt: tota la cara al sol)
    c = mix(c, c * vec3(1.08, 1.12, .86), lit * .45);
  }

  // ---- ombra dels arbres reals a terra, amb taques de sol ----
  if (lit > .01 && hObj < 4. && id != 64) {
    vec4 ti = infoAt(w - uShadowW * 5.5);
    float sh = idOf(ti) == 64 ? smoothstep(.04, .07, ti.g) : 0.;
    float fl = vnoise(w / 1.4 + 3.) * .65 + vnoise(w / .6 + 8.) * .35 * fadeAt(.35);
    sh *= 1. - mix(.18, smoothstep(.58, .74, fl) * .85, fadeAt(.7)) * uP[5];
    c = mix(c, c * mix(vec3(1.), cool, .5) * .5, sh * lit);
  }
  // ---- sota els arbres, la llum de l'ombra és verda (reflex del fullatge real) ----
  if (id != 64 && !isBuild(id)) c *= mix(vec3(1.), vec3(.94, 1.05, .93), smoothstep(.15, .7, dens) * (1. - lit * .6));

  // ---- gradat: ombres fresques, llums càlides contingudes ----
  float L0 = lumOf(c);
  c = mix(c, c * mix(vec3(1.), cool, .3), (1. - lit) * uP[4]);
  c = mix(c * vec3(.97, 1., 1.03), c * vec3(1.04, 1.005, .94), smoothstep(.25, .85, L0));
  float gex = c.g - max(c.r, c.b);
  c = mix(c, vec3(lumOf(c)) * vec3(1., 1.05, .84), clamp(gex * 1.2, 0., .22));
  c = c / (1. + max(c - .86, 0.) * 1.3);
  return c;
}`,
  },
};
