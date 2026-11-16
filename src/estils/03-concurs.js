// Concurs: la làmina guanyadora d'un concurs internacional d'arquitectura.
// Ciutat existent en massa gris clar amb ombres llargues i suaus, capçades verdes translúcides,
// paviments blancs i gris càlid amb vorada nítida, aigua aqua pàl·lida, paper de fons
// i un sol color d'accent per a l'espai públic.
export default {
  id: 'concurs',
  name: 'Concurs',
  sub: 'La làmina guanyadora: ciutat en gris, espai públic en relleu',
  ui: 'light',
  bg: '#e9e7e2',
  sun: [228, 26, '#fffaf2', 1.15],
  amb: ['#c3cbd8', 1.05],
  shadow: 0.85,
  cls: {
    base: '#ece9e3',
    field: '#e9e7dc',
    grass: '#dfe4d3',
    scrub: '#d9dfcd',
    bare: '#ece8e0',
    forest: '#cfd8c4',
    res: '#eceae5',
    ind: '#e8e7e3',
    edu: '#ebe9e3',
    cem: '#e3e5dc',
    golf: '#dce5cf',
    park: '#dfe6d2',
    sport: '#e8e7e1',
    track: '#ddd3cb',
    water: '#bcdcdc',
  },
  under: '#c4d1b6',
  grain: 0.2,
  hill: 0.75,
  ao: 0.35,
  tree: { on: 1, a: '#86a77a', b: '#a3c08f', c: '#c2d8a8', flat: 0.3, shadow: 0.45, scale: 1.1 },
  roles: {
    road: '#d2d0cb',
    sidewalk: '#f6f5f2',
    marking: '#f6f5f2',
    parking: '#d9d7d2',
    parkingdirt: '#e4dfd6',
    pool: '#bfe3e4',
    poolrim: '#fbfaf8',
    path: '#efebe3',
    footway: '#f6f4f0',
    cycleway: '#efebe3',
    track: '#ece7de',
    plaza: '#f8f7f4',
    rail: '#d6d3cd',
    railtrack: '#bdbab4',
    water: '#b6dcdc',
    pitch: '#d8e3c9',
    pitchhard: '#e3e4e0',
    pitchclay: '#e2d6cc',
    pitchline: '#ffffff',
  },
  roofReal: 0, // el blanc o el monocrom és el concepte
  roof: ['#f1f0ed', '#efeeeb', '#f3f2f0', '#ecebe8', '#f5f4f2'],
  roofVar: 0.02,
  wall: '#c9c8c4',
  wallMix: 0.1,
  post: { contrast: 0.18, sat: 1, vignette: 0.05 },
  // 0 hairline, 1 accent, 2 aigua profunda, 3 aigua vora, 4 paper, 5 capçada fosca, 6 capçada clara, 7 ombra freda, 8 gespa
  colors: ['#55585e', '#e0663f', '#8cc6cb', '#dcf0ee', '#f4f2ed', '#405f48', '#90ae82', '#8a9099', '#d6e2c8'],
  params: [0.6, 0.07, 0.62, 0.0],
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
bool isPublic(int id) { return id == 50; }
bool isLawn(int id) { return id == 12 || id == 11 || id == 3 || id == 46; }
float canopy(vec2 w, float dens) {
  float n = vnoise(w * .045) * .55 + vnoise(w * .13) * .3 + vnoise(w * .41) * .15;
  return smoothstep(.5, .56, dens * .95 + (n - .5) * .55 + .12);
}
vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  vec3 c = colorUV(uv);
  vec2 px = 1. / uRes;
  int iL = idOf(infoUV(uv - vec2(px.x, 0.)));
  int iR = idOf(infoUV(uv + vec2(px.x, 0.)));
  int iU = idOf(infoUV(uv + vec2(0., px.y)));
  int iD = idOf(infoUV(uv - vec2(0., px.y)));
  bool b = isBuild(id);
  bool tr = isTree(id);

  // gespes: verd sàlvia pàl·lid
  if (isLawn(id)) c = mix(c, c * uC[8] / .86, .55);

  // aigua: degradat aqua pàl·lid de la vora al centre
  if (isWater(id)) {
    float deep = textureLod(tInfo, uv, 4.).r;
    float wat = 1. - smoothstep(0., .02, abs(deep - inf.r));
    vec3 wc = mix(uC[3], uC[2], smoothstep(.3, 1., wat));
    c = mix(c, wc * (.9 + .1 * inf.b), .9);
  }

  // edificis: massa gris clar neutra
  if (b) { float L = lumOf(c); c = mix(c, vec3(L * .985, L * .99, L), .85); }

  // façanes: pla gris net, sense pinta
  if (id == 90) c = vec3(.74, .745, .76) * (.9 + .1 * inf.b);
  // ombres d'arbres escampats: més lleugeres a escala mitjana
  float bd = textureLod(tInfo, uv, 3.).a;
  float far0 = smoothstep(.3, .9, uMpp);
  if (!b && !tr) c = mix(c, c * 1.22, (1. - smoothstep(.2, .8, inf.b)) * (1. - smoothstep(.0, .06, bd)) * far0 * .8);
  // ombres: transparents, lleugerament fredes
  float sh = 1. - smoothstep(.15, 1., inf.b);
  c = mix(c, c * uC[7] / .55, sh * .12);

  // vegetació: capçades translúcides amb ombra projectada suau
  vec2 tw = texUV(w);
  float dens = texture2D(tFx, tw).r;
  vec2 so = uShadowW * 10.;
  float densS = textureLod(tFx, texUV(w - so), 2.).r;
  float nz = vnoise(w * .045) * .55 + vnoise(w * .13) * .3 + vnoise(w * .41) * .15;
  float nS = vnoise((w - so) * .045) * .55 + vnoise((w - so) * .13) * .45;
  float fw = max(uMpp * .02, .015);
  float cM = smoothstep(.53 - fw, .53 + fw, dens * .95 + (nz - .5) * .55 + .2);
  float cS = smoothstep(.4, .6, densS * .95 + (nS - .5) * .55 + .2);
  float near = smoothstep(.4, .15, uMpp);
  float grp = cM * (1. - near);
  if (!b) {
    c = mix(c, c * uC[7] / .62, cS * (1. - cM) * .28 * (1. - near));
    float hs = .2 + 1.25 * texture2D(tFx, tw).g;
    // capçades en coixí: soroll de copes il·luminat des del sol, dues octaves que s'esvaeixen amb el zoom
    vec2 L2 = normalize(uLight * vec2(1., -1.));
    float sl = 0.;
    for (int k = 0; k < 2; k++) {
      float S = k == 0 ? 22. : 7.;
      float amp = smoothstep(3., 9., S / uMpp);
      vec2 q = w / S;
      float e = .35;
      q = mat2(.8, -.6, .6, .8) * q + float(k) * 7.3;
      float h0 = vnoise(q), hx = vnoise(q + vec2(e, 0.)), hy = vnoise(q + vec2(0., e));
      vec2 gr = vec2(hx - h0, hy - h0) / e;
      sl += dot(gr, L2) * amp * (k == 0 ? .5 : .5);
    }
    float shade = clamp(hs * (1. + sl * .3), .35, 1.4);
    vec3 g = mix(uC[5], uC[6], clamp((shade - .55) * 1.3, 0., 1.));
    g *= .82 + .2 * shade;
    g = mix(g, uC[6] * vec3(1.07, 1.07, 1.0), smoothstep(.9, 1.3, shade) * .35);
    // vora interior més fosca: la capçada té gruix
    float rim = smoothstep(.53 + fw * 6., .53, dens * .95 + (nz - .5) * .55 + .2);
    g *= 1. - rim * .12;
    c = mix(c, g, grp * .92);
    if (tr) {
      float L = lumOf(c);
      vec3 tc = mix(uC[5], uC[6], smoothstep(.3, .85, L));
      c = mix(c, tc, mix(.35, .75, near) * (1. - grp));
      c = mix(c, uC[8] * .97, (1. - near) * (1. - grp) * .55);
    }
  }

  // paper: fibra fina ancorada al món
  float fib = vnoise(w * vec2(.9, 2.7)) * .6 + vnoise(w * 7.) * .4;
  c *= 1. + (fib - .5) * .02;

  // espai públic: un sol accent contingut
  bool pub = isPublic(id);
  if (pub) c = mix(c, mix(c, uC[1] * 1.1, .55), mix(.12, .4, smoothstep(.5, 3., uMpp)));

  // contorns: edificis, vorades, places
  float eb = float(b != isBuild(iL) || b != isBuild(iR) || b != isBuild(iU) || b != isBuild(iD));
  bool rd = id == 40;
  float er = float(rd != (iL == 40) || rd != (iR == 40) || rd != (iU == 40) || rd != (iD == 40));
  float ep = float(pub != isPublic(iL) || pub != isPublic(iR) || pub != isPublic(iU) || pub != isPublic(iD));
  c = mix(c, uC[0], eb * uP[0] * clamp(1.5 - uMpp * .25, .35, 1.));
  c = mix(c, uC[0] * 1.3, er * .28 * clamp(1.4 - uMpp * .5, 0., 1.));
  c = mix(c, uC[1], ep * .5 * smoothstep(1.4, .6, uMpp));
  return c;
}`,
  },
};
