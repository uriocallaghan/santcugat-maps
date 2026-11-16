// Daurada suau: hora daurada tova, sol a 22°, llums cremoses i verds de sàlvia
export default {
  id: 'daurada-suau',
  name: 'Daurada suau',
  sub: 'L\'última hora tèbia, llum de mel sobre jardins de sàlvia',
  ui: 'light',
  bg: '#efe8dc',
  sun: [250, 22, '#ffdcae', 1.9],
  amb: ['#8796bd', 0.74],
  shadow: 0.92,
  cls: {
    base: '#c3b591',
    field: '#b4ad8d',
    grass: '#869a70',
    scrub: '#929a70',
    bare: '#c2b59a',
    forest: '#4f6944',
    res: '#a7a683',
    ind: '#c4bcae',
    edu: '#cbbda2',
    cem: '#a9ab8b',
    golf: '#86a26e',
    park: '#84a06c',
    sport: '#c3baa2',
    track: '#c99a84',
    water: '#6c9ba0',
  },
  under: '#46553a',
  grain: 0.7,
  hill: 1.2,
  ao: 0.68,
  tree: { on: 1, a: '#33482f', b: '#5a7349', c: '#8e9d68', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#69696a',
    sidewalk: '#d6cfc1',
    marking: '#efe9dc',
    parking: '#7d7d7c',
    plaza: '#ddd1b9',
    path: '#dccfb2',
    footway: '#e2d8c4',
    track: '#d2c19f',
    cycleway: '#c4917c',
    pool: '#4aa6b0',
    poolrim: '#e2d9c8',
    water: '#6c9ba0',
    pitch: '#8eaa72',
    pitchhard: '#90a8b8',
    pitchclay: '#cc9e86',
  },
  roof: ['#cfa48a', '#dccab4', '#e5dbcc', '#d6d5d0', '#e9e0d2'],
  roofVar: 0.1,
  wall: '#d8c8b2',
  wallMix: 0.22,
  colors: [
    '#fff1d8', // 0 llum cremosa (vel de les altes llums)
    '#5f6f94', // 1 ombra de cel (lavanda freda)
    '#ffe2b8', // 2 resplendor solar sobre teulades
    '#7b8a5a', // 3 (reservat)
  ],
  // 0 espatlla de les altes llums, 1 alçament d'ombres, 2 bloom de sol, 3 ombra del relleu, 4 sàlvia (dessaturació dels verds)
  params: [0.25, 0.03, 0.06, 0.5, 0.18],
  post: { exposure: 1.1, contrast: 0.27, sat: 1.05, tint: '#fff8ee', vignette: 0.2 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  // ombra del relleu (Collserola sobre les valls), tova
  // (les cobertes queden per sobre del relleu proper: s'estalvia el càlcul)
  float rs = isBuild(id) ? 1. : reliefShadow(w, elevAt(w) + inf.g * 100.);
  c = mix(c, c * mix(vec3(1.), uC[1] * 1.6, .55), (1. - rs) * uP[3]);
  // verds de sàlvia: els verds perden una mica de saturació i es tornen grisencs-càlids
  float g = max(c.g - max(c.r, c.b), 0.);
  float l = lumOf(c);
  c = mix(c, mix(vec3(l), c, .72) * vec3(1.0, 1.0, .96), smoothstep(.0, .12, g) * uP[4] * 2.);
  // espatlla cremosa: les altes llums es fonen cap a crema, sense cremar-se
  l = lumOf(c);
  float hi = smoothstep(.55, 1., l);
  c = mix(c, uC[0] * (.82 + .18 * l), hi * uP[0] * .6);
  // alçament d'ombres: les ombres no es tanquen, cel lavanda
  float sh = 1. - smoothstep(.0, .45, l);
  c = mix(c, c + uC[1] * .35, sh * uP[1]);
  // modelat del relleu: solanes daurades, obagues de sàlvia freda (més fort lluny, on el relleu llegeix)
  vec4 fx = texture2D(tFx, texUV(w));
  float hs = fx.g - .5;
  float far = .4 + .6 * smoothstep(.8, 6., uMpp);
  float gr = isBuild(id) ? .3 : 1.;
  c *= 1. + hs * .55 * far * gr;
  c += uC[2] * max(hs, 0.) * .12 * far * gr;
  c = mix(c, c * vec3(.9, 1., 1.08), smoothstep(0., -.3, hs) * .5 * far * gr);
  // ombres projectades netes: el cel les refreda una mica (sense enfosquir-les)
  float lit = inf.b;
  float shd = (1. - lit) * (isBuild(id) ? .5 : 1.);
  c = mix(c, c * vec3(.9, .97, 1.12) + vec3(.0, .006, .02), shd * .45);
  // pàtina de les cobertes, ancorada al món: només de prop
  float near = 1. - smoothstep(.25, 1.2, uMpp);
  if (isBuild(id) && id != 90) {
    float n = vnoise(w * 1.7) * .6 + vnoise(w * 5.3) * .4;
    c *= 1. + (n - .5) * .07 * near;
  }
  // bloom de sol, a partir de la llum directa difuminada (mip del buffer d'informació)
  float lod = max(log2(18. / uMpp), 1.);
  float sun = textureLod(tInfo, uv, lod).b;
  float sun2 = textureLod(tInfo, uv, lod + 2.).b;
  c += uC[2] * (sun * .6 + sun2 * .4) * uP[2] * (1. - l * .5);
  return c;
}`,
  },
};
