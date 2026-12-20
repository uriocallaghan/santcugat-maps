// Campanya: el mapa de campanya d'un joc d'estratègia històrica de gran format.
// L'escena és un render real amb sol de ponent i relleu exagerat; la passada final hi pinta
// capçades de bosc variades, camps daurats amb solcs ancorats al món, ombres fredes,
// una caiguda atmosfèrica a les vores i, només de lluny, una retícula hexagonal d'or fi.
export default {
  id: 'campanya',
  name: 'Campanya',
  sub: 'Mapa de campanya: blat daurat, boscos densos i la boira de guerra més enllà del terme',
  ui: 'dark',
  bg: '#262521',
  sea: ['#a3aa9b', '#263233'], // arran de costa i mar endins
  sun: [248, 15, '#ffc27e', 2.25],
  amb: ['#5a6fa6', 0.62],
  shadow: 0.95,
  cls: {
    base: '#ab9a74',
    field: '#c4a96e',
    grass: '#7b8a4e',
    scrub: '#767848',
    bare: '#bc9d72',
    forest: '#3c5031',
    res: '#9a9479',
    ind: '#ab9f88',
    edu: '#b0a081',
    cem: '#858160',
    golf: '#6f8c4a',
    park: '#6a8047',
    sport: '#ab9c7b',
    track: '#a7704f',
    water: '#3d6a73',
  },
  under: '#25301d',
  grain: 0.9,
  hill: 1.6,
  ao: 0.8,
  tree: { on: 1, a: '#18261a', b: '#34502c', c: '#4e6236', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#6c675f',
    sidewalk: '#bcab8e',
    marking: '#cfc2a6',
    parking: '#7c766b',
    parkingdirt: '#b39466',
    path: '#b8946a',
    footway: '#c2a57e',
    track: '#a98760',
    cycleway: '#a7725a',
    plaza: '#c9b796',
    rail: '#7f7465',
    railtrack: '#4f483f',
    water: '#3f6d76',
    pool: '#4f8f96',
    poolrim: '#d8cbb0',
    pitch: '#7a9447',
    pitchhard: '#8f8c7c',
    pitchclay: '#b5704e',
    pitchline: '#e3dac4',
  },
  roof: ['#a8664f', '#c2ab8e', '#cfc0a5', '#9f9a90', '#c6b59a'],
  roofVar: 0.12,
  wall: '#c7b08d',
  wallMix: 0.3,
  post: { exposure: 1.18, contrast: 0.3, sat: 1.04, tint: '#fff3e2', vignette: 0.22 },
  colors: ['#d6bb6e', '#c4a35a', '#a6a464', '#e0c98a', '#bc9c58'],
  params: [1, 0, 0, 0],
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// retícula hexagonal: (vector al centre de la cel·la, centre)
vec4 hexCell(vec2 p) {
  vec2 r = vec2(1., 1.7320508), h = r * .5;
  vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  return vec4(g, p - g);
}
float hexDist(vec2 p) { p = abs(p); return max(dot(p, vec2(.5, .8660254)), p.x); }

vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float lit = inf.b;
  float big = vnoise(w / 520.), mid = vnoise(w / 140. + 11.), fine = vnoise(w / 38. + 3.);

  // camps: parcel·les daurades amb solcs ancorats al món
  if (id == 2) {
    vec2 q = w / 170. + (vec2(vnoise(w / 260.), vnoise(w / 260. + 5.)) - .5) * 1.4;
    vec2 cell = floor(q);
    float hs = h12(cell), hs2 = h12(cell + 17.);
    float ang = floor(hs * 4.) * .7854 + (hs2 - .5) * .3;
    vec2 dir = vec2(cos(ang), sin(ang));
    float sp = 5.;
    float t = dot(w, dir) / sp;
    float fw = uMpp / sp;
    float row = .5 + .5 * cos(t * 6.2831853);
    float vis = 1. - smoothstep(.18, .4, fw);
    vec3 tint = hs2 < .3 ? uC[0] : hs2 < .55 ? uC[1] : hs2 < .75 ? uC[3] : hs2 < .9 ? uC[4] : uC[2];
    vec3 base = vec3(.77, .66, .43);
    c = mix(vec3(lumOf(c)), c, .8);
    c *= mix(vec3(1.), tint / base, .7);
    c *= 1. - vis * .1 * row;
    c *= vec3(.96, 1., .84);
    c *= .94 + .12 * fine;
  }
  // bosc: capçades de verds profunds i variats
  else if (id == 64 || id == 6) {
    // rodals: alzinar fosc blau-verd, pinedes oliva i clapes torrades
    vec3 a = vec3(.78, .97, 1.08), b = vec3(1.2, 1.12, .8), d = vec3(1.18, .98, .78);
    float st = vnoise(w / 210. + 31.);
    vec3 m = mix(a, b, smoothstep(.35, .8, big * .6 + st * .4));
    m = mix(m, d, smoothstep(.62, .92, mid) * .55);
    c *= m * (.9 + .2 * fine) * 1.12;
    float hgt = inf.g * 100.;
    c *= 1. + clamp(hgt - 8., 0., 15.) * .008 * lit;
  }
  // herba, matoll i parcs: verds oliva amb variació
  else if (id == 3 || id == 4 || id == 11 || id == 12 || id == 10) {
    c = mix(vec3(lumOf(c)), c, .74);
    c *= mix(vec3(1.04, 1.01, .88), vec3(.9, 1., .97), big) * (.94 + .12 * fine);
  }
  // camins de terra
  else if (id == 33 || id == 34 || id == 35 || id == 45 || id == 5) {
    c *= .93 + .14 * vnoise(w / 6.);
  }

  // ombres fredes, llums càlides
  vec3 shadowTint = vec3(.84, .9, 1.04);
  c = mix(c * shadowTint, c * vec3(1.03, 1., .95), lit);

  // relleu: les zones altes una mica més fredes i fosques, les valls més càlides
  float el = elevAt(w);
  // relleu exagerat amb la llum lateral del sol
  float st = max(uMpp * 3., 22.);
  vec2 gr = vec2(elevAt(w + vec2(st, 0.)) - el, elevAt(w + vec2(0., st)) - el) / st;
  vec2 sunW = normalize(vec2(uLight.x, -uLight.y) + 1e-5);
  float face = clamp(-dot(gr, sunW) * 1.3, -.42, .42);
  float nat = (id == 6 || id == 64 || id == 2 || id == 3 || id == 4 || id == 5 || id == 1) ? 1. : .45;
  c *= 1. + face * nat * vec3(.82, .8, .74) - max(-face, 0.) * nat * vec3(.05, .0, -.08);
  float hi = smoothstep(130., 420., el);
  c *= mix(vec3(1.04, 1.01, .95), vec3(.9, .94, 1.0), hi);

  // vora del terme: línia de frontera i una franja interior lleugerament enfosquida
  float m = maskAt(w);
  float fwm = fwidth(m);
  float far = smoothstep(2.5, 6., uMpp);
  vec3 gold = vec3(.86, .7, .4);

  // retícula hexagonal d'or, només de lluny
  if (far > 0.) {
    float S = 1100.;
    vec4 hx = hexCell(w / S);
    float d = (.5 - hexDist(hx.xy)) * S;
    float ln = aaLine(d, uMpp, 1.1);
    float k = far * smoothstep(.6, .9, m) * .3;
    c = mix(c, c * .55, ln * k * .6);
    c = mix(c, gold, ln * k);
  }
  float border = aaLine(m - .5, max(fwm, 1e-4), 2.2);
  c = mix(c, mix(vec3(.12, .1, .08), gold, .35 + .5 * far), border * .85);

  // caiguda atmosfèrica freda a les vores de la pantalla
  vec2 sq = (uv - .5) * vec2(uRes.x / uRes.y, 1.);
  float e = smoothstep(.42, 1.05, length(sq));
  vec3 cool = mix(vec3(lumOf(c)), c, .55) * vec3(.78, .86, .98) + vec3(.02, .035, .06);
  c = mix(c, cool, e * .6);
  return c;
}`,
  },
};
