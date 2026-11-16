// Contrallum: el matí fotografiat contra el sol des d'un helicòpter.
// Sol baix de llevant (100°, 12°), de color mel; tota la ciutat es veu a contrallum: les cobertes i les capçades
// queden en la seva pròpia ombra, profunda però plena d'aire, i només les vores que miren el sol s'encenen.
// L'escena és el render real (ombres llargues de sol, AO, relleu). La passada pròpia hi afegeix:
//  · l'ombra llarga del relleu (Collserola i els turons de llevant tapen el sol a les valls);
//  · el retall de llum (rim): a les vores de terrats i capçades que donen al sol, mesurat amb el gradient
//    d'alçada filtrat pels mipmaps (gruix estable en píxels, mai un veí sol que s'encengui i s'apagui);
//  · la fulla translúcida: les capçades brillen de verd llima a les vores, on la llum travessa les fulles;
//  · l'enlluernament: un vel d'aire càlid i una lluïssor oberta cap al costat del sol (gradient de pantalla
//    alineat amb uLight), que aixeca els negres i apaga una mica el contrast cap a llevant, com a la fotografia;
//  · l'asfalt i l'aigua que fan mirall: un llustre platejat, més intens com més a prop del costat del sol.
// Res inventat: només la ciutat real, il·luminada d'una altra manera.
export default {
  id: 'contrallum',
  name: 'Contrallum',
  sub: 'Matí contra el sol: vores enceses, fulles que brillen i aire daurat',
  ui: 'light',
  bg: '#e6ddd0',
  sun: [100, 12, '#ffd9aa', 2.0],
  amb: ['#9ba7c2', 0.58],
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#b5ab8a',
    field: '#c3b688',
    grass: '#86a25c',
    scrub: '#7c8f56',
    bare: '#cbbd9c',
    forest: '#4a6a3e',
    res: '#9ea47e',
    ind: '#b9b4aa',
    edu: '#bdb296',
    cem: '#8f9f6c',
    golf: '#7aa258',
    park: '#78a056',
    sport: '#b9b39e',
    track: '#c99780',
    water: '#5a95a3'
  },
  under: '#2f4a2b',
  grain: 0.65,
  hill: 0.85,
  ao: 0.7,
  tree: { on: 1, a: '#1b3323', b: '#3a5f36', c: '#7f9f56', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#646870',
    sidewalk: '#d1cbc0',
    marking: '#efece5',
    parking: '#6c7078',
    pool: '#43a2b0',
    poolrim: '#e4ddcf',
    path: '#d4c6a2',
    footway: '#d8cfbe',
    cycleway: '#bb8b74',
    track: '#cbb994',
    plaza: '#d9cfbd',
    rail: '#99917f',
    railtrack: '#5e5850',
    water: '#5596a8',
    pitch: '#5f9447',
    pitchhard: '#86a3bd',
    pitchclay: '#c69a80',
    pitchline: '#f0f0ea',
  },
  lamps: [0, '#ffb060'],
  roof: ['#c39079', '#cdc7bc', '#d8d3c9', '#c3c6c9', '#d6d1c7'],
  roofVar: 0.1,
  wall: '#e0cdb4',
  wallMix: 0.22,
  colors: [
    '#ffd9a4', // 0 sol de mel (guany del que el veu)
    '#7f95c4', // 1 cel a les ombres (fred, lluminós)
    '#ffe2b0', // 2 retall de llum a les vores
    '#f4e6b4', // 3 fulla translúcida a contrallum
    '#ffd8a8', // 4 vel d'aire càlid
    '#fff1d6', // 5 enlluernament del sol
    '#eef2f4', // 6 llustre platejat de l'asfalt i l'aigua
    '#8fa0c8', // 7 ombra del relleu
  ],
  // 0 sol de mel · 1 ombra · 2 retall · 3 fulla · 4 vel · 5 enlluernament · 6 llustre · 7 ombra del relleu
  params: [0.6, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.75],
  post: { exposure: 1.18, contrast: 0.3, sat: 1.04, vignette: 0.18 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// ombra del relleu, més barata que reliefShadow (prou per al sol de 12°): els dos primers passos amb
// alçada bilineal (vores netes a prop), els llunyans amb un sol texel (de lluny, el detall no es veu)
float relShadow(vec2 w, float e0) {
  float sh = 1., s = 5.;
  for (int i = 0; i < 6; i++) {
    vec2 p = w - uShadowW * s;
    float e = i < 2 ? elevAt(p) : hgt(ivec2(floor(texUV(p) * uHeightPx)));
    sh = min(sh, 1. - smoothstep(1.5, 12., e - (e0 + s)));      // els petits ressalts no fan ombra
    s *= 2.;
  }
  return sh;
}
vec3 screenB(vec3 a, vec3 b) { return 1. - (1. - a) * (1. - b); }

vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id) && id != 90;
  bool tree = isTree(id);
  float hq = floor(inf.g * 255. + .5);

  // ---- detall de material (ancorat al món, s'esvaeix abans de ser més petit que el píxel) ----
  // a les cobertes, w és el terra sota el píxel i llisca amb la càmera: la posició real és més a prop del centre
  float camH = uView.w / tan(radians(13.));
  vec2 wr = bld ? uView.xy + (w - uView.xy) * (1. - hObj / camH) : w;
  if (id == 80 && uMpp < 2.5) {
    float fT = 1. - smoothstep(.1, .5, uMpp);
    vec2 tq = wr * vec2(3.8, 2.6);
    float tt = h12(floor(tq) + hq) - .5;
    float ridge = smoothstep(0., .5, abs(fract(tq.x) - .5));
    float m = vnoise(wr * .8 + hq) * .6 + vnoise(wr * 3.) * .4;
    c *= 1. + (m - .5) * .14 + (tt * .12 - ridge * .07) * fT;
  } else if ((id == 81 || id == 82 || id == 84) && uMpp < 2.5) {
    float fT = 1. - smoothstep(.05, .28, uMpp);
    vec2 tq = abs(fract(wr / .5) - .5);
    float joint = smoothstep(.44, .5, max(tq.x, tq.y)) * fT;
    float m = vnoise(wr * .35 + hq) * .6 + vnoise(wr * 1.9) * .4;
    c *= (1. - .05 * joint) * (1. + (m - .5) * .08);
  } else if (isRoad(id) && uMpp < 2.) {
    float a = vnoise(w * 4.) * .5 + vnoise(w * .5) * .5;
    c *= 1. + (a - .5) * .09 * (1. - smoothstep(.1, 1.2, uMpp));
  }

  // ---- geometria de la llum: on és el sol a la pantalla i al món ----
  vec2 Ls = normalize(uLight);
  vec2 sunW = -normalize(uShadowW);              // cap al sol, al món
  vec2 q = (uv - .5) * vec2(uRes.x / uRes.y, 1.);
  float toward = dot(q, Ls);                      // -0,8 (costat de l'ombra) .. 0,8 (costat del sol)
  float sunSide = smoothstep(-.8, .85, toward);

  // ---- què veu el sol ----
  float e0 = elevAt(w);
  float rs = relShadow(w, e0 + hObj);
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.2, .7, bS)) : mix(inf.b, bS, .35);
  float lit = smoothstep(.08, .92, litRaw) * mix(1., rs, .6);
  float shade = 1. - lit;
  float dens = texture2D(tFx, texUV(w)).r;
  bool green = isGreen(id) || dens > .5;

  // vessants: els que pugen cap al sol s'encenen de mel, els que en baixen s'enfosqueixen (només on hi ha
  // pendent de debò: el pla de la ciutat no ondula)
  float eS = elevAt(w + sunW * 18.);
  float slope = (eS - e0) / 18.;
  float face = sign(slope) * smoothstep(.04, .3, abs(slope));
  c *= 1. + max(face, 0.) * .32 * rs * (vec3(1.05, .98, .82)) - max(-face, 0.) * .22;

  // ombra del relleu: blau de cel, profunda però no negra
  vec3 relT = uC[7] / max(lumOf(uC[7]), .01);
  c *= mix(vec3(1.), relT * .8, (1. - rs) * uP[7]);

  // a contrallum, les superfícies que mirem són la cara fosca: tot baixa una mica de valor,
  // i les ombres encara més (fredes i netes; el vel les omplirà d'aire)
  vec3 skyT = uC[1] / max(lumOf(uC[1]), .01);
  float Lc = lumOf(c);
  vec3 sh = mix(c, vec3(Lc), bld ? .25 : (tree || green ? 0. : .12)) * mix(vec3(1.), skyT, bld ? .1 : .14);
  sh *= tree || green ? .82 : (isPaved(id) ? .9 : .8);
  if (!bld && !tree) sh += uC[1] * .025;          // l'aire blau del cel omple el terra a l'ombra
  c = mix(c, sh, shade * uP[1]);
  c *= mix(.84, .92, lit);

  // el que veu el sol: mel, més com més alt
  vec3 gain = uC[0] / max(uC[0].r, 1e-3) * 1.08;
  float up = max(smoothstep(2., 18., hObj), dens * .5) * .55 + (bld ? .2 : .15);
  float g = clamp(lit * uP[0] * up * (green ? .45 : 1.), 0., 1.);
  c = mix(c, c * gain, g);

  // ---- retall de llum: vores que miren el sol (gradient d'alçada filtrat) ----
  // fil nítid: mirem ~0,3 m cap al sol (com a mínim 1,3 píxels); els mipmaps fan la mitjana de la petjada
  float onObj = smoothstep(.6, 2., hObj);
  float rimN = 0., rimG = 0., back = 0.;
  if (onObj > 0.) {
    float d1 = max(.32, uMpp * 1.3);
    float l1 = clamp(log2(d1 / uMpp) - 1., 0., 6.);
    float hC1 = textureLod(tInfo, uv, l1).g * 100.;
    float hS1 = textureLod(tInfo, uvOfW(w + sunW * d1), l1).g * 100.;
    // (l'alçada ve en esglaons de 0,39 m: per sota d'un parell d'esglaons no és una vora, és un vessant)
    rimN = clamp((hC1 - hS1 - (tree ? .45 : .85)) / (tree ? 1.4 : 2.), 0., 1.);
    // halo ample: la mateixa vora vista amb una petjada 4 vegades més gran
    float d2 = d1 * 4.;
    float l2 = l1 + 2.;
    float hC2 = textureLod(tInfo, uv, l2).g * 100.;
    float hS2 = textureLod(tInfo, uvOfW(w + sunW * d2), l2).g * 100.;
    float hB2 = textureLod(tInfo, uvOfW(w - sunW * d2), l2).g * 100.;
    rimG = clamp((hC2 - hS2 - 1.) / 5., 0., 1.);
    back = clamp((hC2 - hB2 - 1.) / 5., 0., 1.);
    rimN *= onObj; rimG *= onObj; back *= onObj;
  }
  // de lluny, el fil es fon en una lluïssor general del cantó que dona al sol
  float farK = smoothstep(.35, 2.6, uMpp);
  float sunR = .3 + .7 * rs;
  float rimA = (rimN * mix(1., .35, farK) + rimG * .35) * sunR;

  if (tree || (green && dens > .5 && hObj > 1.)) {
    // el cos de la capçada a contrallum: verd profund i fresc (mai oliva gris)
    float Lg = lumOf(c);
    c = mix(vec3(Lg), c, 1.12) * mix(vec3(.9, .95, .97), vec3(1.), lit * .5);
    // fulla translúcida: or verdós a la vora del sol; a la silueta de l'altra banda, un fil molt tènue
    vec3 leaf = uC[3] * uC[3];
    float tr = (rimA * 1.05 + back * .16 * sunSide * sunR) * (1. - .55 * farK);
    c = mix(c, screenB(c, leaf), clamp(tr, 0., 1.) * uP[3]);
  } else if (bld) {
    // ampits i vores de terrat: un fil de llum càlida i el seu halo
    c = mix(c, screenB(c, uC[2]), clamp(rimA, 0., 1.) * uP[2]);
  }

  // ---- llustre: l'asfalt, els terrats i l'aigua fan mirall cap al costat del sol ----
  bool asph = id == 40 || id == 44 || id == 41;
  bool flatR = id == 81 || id == 82 || id == 83 || id == 84;
  bool wat = isWater(id);
  if (asph || wat || flatR) {
    float tex = uMpp < 2. ? vnoise(w * .9) * .5 + vnoise(w * .23) * .5 : .5;
    float k = (wat ? .5 : (flatR ? .1 : .28)) * sunSide * sunSide * (.5 + .5 * lit) * uP[6];
    if (!wat) k *= .7 + .6 * tex;
    else {
      // aigua: arrugues ancorades al món, filtrades per la mida del píxel (de lluny, un llustre llis)
      float fr = 1. - smoothstep(.15, .6, uMpp);
      float rip = vnoise(w * 1.6 + vec2(uTime * .05, 0.)) * .6 + vnoise(w * 4.1) * .4;
      k *= mix(1., .5 + 1. * rip, fr);
    }
    c = screenB(c, uC[6] * k);
  }

  // ---- aire: el vel càlid que entra pel costat del sol ----
  // més aire com més lluny (més gruix d'atmosfera)
  float air = mix(.7, 1., smoothstep(.8, 8., uMpp));
  float veil = sunSide * sunSide * .45 * air;
  vec2 sunP = Ls * 1.1;                           // el sol, just fora del quadre
  float dsun = length(q - sunP);
  float glare = exp(-dsun * 1.9) * .5 + exp(-dsun * 5.) * .4;
  // lluïssor del que el sol toca, ampla (mipmaps de la llum directa): més forta cap al sol
  float bl = textureLod(tInfo, uv, clamp(log2(24. / uMpp), 0., 10.)).b;
  vec3 V = uC[4] * veil + uC[5] * (glare * .8 + bl * bl * .05 * sunSide);
  V *= uP[4];
  // el vel aixeca sobretot les ombres (aire il·luminat entre la càmera i el terra)
  c = screenB(c, V * (.8 + .2 * shade));
  // i treu contrast i color cap al sol
  float Lv = lumOf(c);
  float wash = clamp(veil * 1.6 + glare * .7, 0., 1.) * uP[5];
  c = mix(c, mix(vec3(Lv), c, .86) * .97 + .03 * uC[4], wash);
  // al costat contrari, l'aire és net: una mica més de color i de fondària
  c = mix(c, mix(vec3(lumOf(c)), c, 1.08) * .98, (1. - sunSide) * .6);

  // ---- gradat: negres d'aire blau, altes llums de mel comprimides ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.975, .99, 1.03), c * vec3(1.035, 1., .94), smoothstep(.15, .8, L0));
  c += vec3(.008, .012, .022) * (1. - smoothstep(.02, .3, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .82) c *= (.82 + .17 * (1. - exp(-(mx - .82) / .17))) / mx;
  return c;
}`,
  },
};
