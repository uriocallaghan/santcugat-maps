// Calor: illa de calor urbana. Temperatura de superfície un 17 de juliol a les 16 h, com un vol
// termogràfic: cada superfície té la seva temperatura plausible (asfalt i naus metàl·liques
// al roig, ombres i arbrat frescos, aigua freda) i, en allunyar-se, els barris es fonen en la
// taca de l'illa de calor amb isotermes fines. L'escena il·luminada es pinta en gris neutre
// perquè només aporti la llum (relleu, volum de les cobertes, AO), no el color.
const G = '#9c9c9c';
const grey = (keys) => Object.fromEntries(keys.map((k) => [k, G]));
export default {
  id: 'calor',
  name: 'Illa de calor',
  sub: 'Temperatura de superfície, juliol a les 16 h',
  ui: 'dark',
  bg: '#0b0a16',
  sun: [240, 36, '#ffffff', 1.6],
  amb: ['#ffffff', 0.55],
  shadow: 1,
  cls: grey(['base', 'field', 'grass', 'scrub', 'bare', 'forest', 'res', 'ind', 'edu', 'cem', 'golf', 'park', 'sport', 'track', 'water']),
  under: G,
  grain: 0,
  hill: 0.8,
  ao: 0.7,
  tree: { on: 1, a: '#8a8a8a', b: '#9c9c9c', c: '#b0b0b0', flat: 0, shadow: 1, scale: 1 },
  roles: grey(['water', 'path', 'track', 'footway', 'cycleway', 'sidewalk', 'rail', 'railtrack', 'road', 'marking', 'poolrim', 'pool', 'parking', 'parkingdirt', 'pitch', 'pitchhard', 'pitchclay', 'pitchline', 'plaza']),
  roof: [G, G, G, G, G],
  roofVar: 0,
  wall: G,
  wallMix: 0,
  post: { exposure: 1, contrast: 0, sat: 1, grain: 0.012, vignette: 0.18 },
  // rampa tèrmica: índigo profund → blau → verd-blau → groc pàl·lid → taronja → vermell → blanc calent
  colors: ['#070718', '#151a4c', '#1c3c78', '#1a6585', '#2b8f8c', '#b9cf9f', '#f3d88e', '#f39a4a', '#d9412e', '#ffe9d6'],
  params: [],
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 thermal(float t) {
  t = clamp(t, 0., 1.) * 9.;
  int i = int(min(floor(t), 8.));
  float f = t - float(i);
  f = f * f * (3. - 2. * f);
  return mix(uC[i], uC[i + 1], f);
}
// temperatura relativa (0 = aigua freda, 1 = coberta metàl·lica al sol) per superfície
float tempOf(int id) {
  if (id >= 80) {
    if (id == 83) return .97;   // nau metàl·lica
    if (id == 81) return .88;   // terrat fosc
    if (id == 80) return .84;   // teula
    if (id == 82) return .70;   // terrat clar / reflectant
    if (id == 84) return .86;   // instal·lacions
    return .74;                 // façana
  }
  if (id == 64) return .30;     // capçada
  if (id >= 32) {
    if (id == 44) return .90;   // aparcament
    if (id == 40) return .85;   // calçada
    if (id == 41) return .88;
    if (id == 39) return .90;   // via
    if (id == 38) return .86;
    if (id == 47) return .87;   // pista dura
    if (id == 48) return .80;   // terra batuda
    if (id == 45) return .82;   // aparcament de terra
    if (id == 50) return .78;   // plaça
    if (id == 36) return .82;
    if (id == 37) return .72;   // vorera
    if (id == 34) return .74;
    if (id == 33 || id == 35) return .72;
    if (id == 49) return .60;
    if (id == 46) return .46;   // gespa esportiva (regada)
    if (id == 42) return .66;
    if (id == 43) return .14;   // piscina
    if (id == 32) return .06;   // aigua
    return .75;
  }
  if (id == 15) return .06;     // aigua
  if (id == 14) return .90;     // pista d'atletisme
  if (id == 5) return .80;      // sòl nu
  if (id == 2) return .74;      // camp sec
  if (id == 8) return .77;      // industrial
  if (id == 7) return .66;
  if (id == 13) return .66;
  if (id == 9) return .64;
  if (id == 1) return .64;
  if (id == 4) return .56;      // matoll
  if (id == 10) return .56;
  if (id == 3) return .48;      // herba
  if (id == 12) return .42;     // parc
  if (id == 11) return .38;     // golf regat
  if (id == 6) return .32;      // bosc
  return .6;
}
// estimació de la temperatura mitjana del veïnat a partir dels mipmaps (radi r en metres)
float neigh(vec2 uv, vec2 w, float r) {
  vec4 m = textureLod(tInfo, uv, max(log2(r / uMpp), 0.));
  float tr = textureLod(tFx, texUV(w), max(log2(r / 4.), 0.)).r;
  return .30 + .40 * m.a + .34 * m.b - .40 * tr;
}
// temperatura d'un píxel (amb ombra) a partir del buffer d'informació
float tAt(vec2 uv, float tr, float hs) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float t = tempOf(id);
  // l'ombra refreda: molt a l'asfalt i al sòl, poc a l'arbrat i a l'aigua
  float cool = id == 64 ? .10 : (isWater(id) ? .02 : (id >= 80 ? .22 : .34));
  t -= cool * (1. - inf.b);
  if (id == 64) t -= .07 * clamp(inf.g * 6., 0., 1.);
  if (id < 32 && id != 15) t -= .14 * tr;
  // vessants orientats al sol de la tarda, més calents
  if (id < 80 && !isWater(id)) t += (hs - .5) * (.22 + .2 * tr);
  return t;
}
vec3 run(vec2 uv, vec2 w) {
  vec4 fx = texture2D(tFx, texUV(w));
  vec4 inf = infoUV(uv);
  float t = tAt(uv, fx.r, fx.g);
  // veïnat: illa de calor a diverses escales
  float n1 = neigh(uv, w, 40.), n2 = neigh(uv, w, 160.), n3 = neigh(uv, w, 520.);
  float nb = n1 * .35 + n2 * .4 + n3 * .25;
  float far = smoothstep(-1., 3., log2(uMpp));     // 0 = carrer, 1 = tot el terme
  float wc = mix(.78, .36, far);
  float T = mix(nb, t, wc) + (n3 - .5) * mix(.16, .3, far);
  // gradient tèrmic amb l'altitud: la serra és més fresca que la plana
  T -= clamp((elevAt(w) - 160.) / 260., 0., 1.) * .07;
  T += (vnoise(w * .3) - .5) * .02 + (vnoise(w * .05) - .5) * .03;
  // la gamma càlida s'estira: només les naus i els aparcaments arriben al blanc
  T = pow(clamp(T, 0., 1.), 1.3);
  vec3 c = thermal(T);
  // la llum de l'escena (gris neutre): volum de les cobertes, AO i relleu
  float L = lumOf(colorUV(uv));
  float s = clamp(L / .62, .3, 1.12);
  float sk = inf.a > .5 ? .7 : .25;
  c *= mix(1., s, sk);
  // isotermes fines sobre el camp suavitzat (vista llunyana)
  float iso = (n2 * .3 + n3 * .7) * 10.;
  float fw = fwidth(iso);
  float ln = aaLine(fract(iso + .5) - .5, fw, .7) * smoothstep(.3, .08, fw) * .35 * smoothstep(.3, .8, far);
  c = mix(c, vec3(.03, .02, .09), ln);
  return c;
}`,
  },
};
