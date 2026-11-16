// Verd de Ghibli: el pla d'establiment d'una pel·lícula de Ghibli, però fotogràfic.
// Tarda alta d'estiu: sol daurat de ponent a ~30°, cel blau intens que omple les ombres, i grans cúmuls
// que passen i deixen anar clapes d'ombra tova sobre la ciutat i el bosc (només treuen el sol directe).
// L'escena és el render real (ombres de sol i de núvol, AO, relleu). La passada pròpia hi afegeix:
//  · el desdoblament del verd: al sol, verd groguenc lluminós (la llum que travessa la fulla);
//    a l'ombra i sota els núvols, maragda fresca i profunda (mai oliva ni gris);
//  · les ombres plenes de cel (blau clar, conservant el valor) i l'ombra del relleu amb to de cel;
//  · el sol que acaricia les capçades pel cantó de ponent;
//  · una lluïssor càlida i ampla sobre el que brilla al sol (terrats, places), des dels mipmaps;
//  · teula, rajola i asfalt ancorats al món que s'esvaeixen abans de ser més petits que el píxel.
// Només la vegetació real: res de jardins ni cobertes verdes inventades.
export default {
  id: 'verd-ghibli',
  name: 'Verd de Ghibli',
  sub: 'Tarda alta d\'estiu: verds lluminosos i ombres de núvol que passen',
  ui: 'light',
  bg: '#dfe7e0',
  sun: [252, 24, '#ffd096', 1.95],
  amb: ['#8bb0e0', 0.7],
  shadow: 0.95,
  clouds: 0.85,
  animate: true,
  cls: {
    base: '#8a9264',
    field: '#aaa676',
    grass: '#6d8856',
    scrub: '#66804c',
    bare: '#c4b592',
    forest: '#4d6a45',
    res: '#7e905a',
    ind: '#b6b1a3',
    edu: '#919e6f',
    cem: '#728852',
    golf: '#6c8b58',
    park: '#668756',
    sport: '#b8b49c',
    track: '#c9977c',
    water: '#4b98a8'
  },
  under: '#4a5a3a',
  grain: 0.35,
  hill: 1.35,
  ao: 0.7,
  tree: { on: 1, a: '#23422f', b: '#486b3e', c: '#7a9758', flat: 0, shadow: 1, scale: 1.05 },
  roles: {
    road: '#76777a',
    sidewalk: '#d3cec2',
    marking: '#f5f3ec',
    parking: '#7a7c80',
    pool: '#3fabb8',
    poolrim: '#e8e2d4',
    path: '#d8caa4',
    footway: '#d7d0c1',
    cycleway: '#bf8e74',
    track: '#cfbd93',
    plaza: '#d9d1be',
    rail: '#9a9284',
    railtrack: '#5f5a52',
    water: '#48a3b6',
    pitch: '#4f8c40',
    pitchhard: '#88a9c1',
    pitchclay: '#c99a7b',
    pitchline: '#f1f2ec',
  },
  lamps: [0, '#ffb060'],
  roof: ['#c48b6d', '#dbd5ca', '#e8e4dc', '#c9cccf', '#e5e1d8'],
  roofVar: 0.1,
  wall: '#e6d6bd',
  wallMix: 0.22,
  colors: [
    '#ffe6bd', // 0 sol daurat de tarda (guany sobre el que veu el sol)
    '#86b4ee', // 1 cel que omple les ombres
    '#ffe9c8', // 2 lluïssor càlida
    '#e4f07c', // 3 llum que travessa la fulla (cantó de ponent de les capçades)
    '#2f8a6a', // 4 maragda de l'ombra dels núvols
    '#9cc3ee', // 5 cel de l'ombra del relleu
    '#d8f2ee', // 6 reflex del cel a les piscines
  ],
  // 0 sol daurat · 1 cel a l'ombra · 2 ombra del relleu · 3 lluïssor · 4 vora de capçada · 5 verd viu · 6 ombra de núvol
  params: [0.6, 0.55, 0.6, 0.2, 0.3, 1.0, 1.0],
  post: { exposure: 1.06, contrast: 0.3, sat: 1.0, vignette: 0.18 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// ombra projectada pel relleu, més lleugera que reliefShadow(): 7 passos en lloc de 10 (28 lectures)
float reliefSh7(vec2 w, float e0) {
  float sh = 1., s = 4.;
  for (int i = 0; i < 7; i++) {
    float d = elevAt(w - uShadowW * s) - (e0 + s);
    sh = min(sh, 1. - smoothstep(-2., 6. + s * .04, d));
    s *= 1.9;
  }
  return sh;
}
vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id), tree = isTree(id);
  float px = uMpp;
  vec3 raw = texture2D(tColor, uv).rgb;
  float hq = floor(inf.g * 255. + .5);

  // ---- capçades de lluny: filtre de petjada (les capçades de 1-2 píxels no han d'espurnejar en moure's) ----
  float fb = smoothstep(.6, 2., px);
  if ((tree || id == 6) && fb > 0.) {
    vec2 o = (.6 + .7 * fb) / uRes;
    vec3 bl = texture2D(tColor, uv + o).rgb + texture2D(tColor, uv - o).rgb
            + texture2D(tColor, uv + vec2(o.x, -o.y)).rgb + texture2D(tColor, uv + vec2(-o.x, o.y)).rgb;
    raw = mix(raw, bl * .25, fb * .9);
  }

  // ---- material, ancorat al món; cada escala s'apaga abans de fer-se més petita que ~2 píxels ----
  if (id == 80) {
    // teula àrab: canals de 26 cm, peces de 40 cm; de lluny només clapes de teula vella i nova
    float fT = 1. - smoothstep(.05, .12, px);
    float a = floor(vnoise(w / 40. + hq) * 2. + .5) * 1.5708;
    vec2 d = vec2(cos(a), sin(a));
    float ridge = abs(fract(dot(w, d) / .26) - .5) * 2.;
    float cour = fract(dot(w, vec2(-d.y, d.x)) / .4);
    float t = smoothstep(0., .5, ridge) * (.78 + .22 * smoothstep(0., .15, cour));
    raw *= 1. + (t - .6) * .16 * fT;
    raw *= 1. + (vnoise(w * .9 + hq) - .5) * .14 * (1. - smoothstep(.4, 1.6, px));
  } else if (id == 81 || id == 82 || id == 84) {
    // terrat: rajola de 40 cm i taques d'envelliment
    float fT = 1. - smoothstep(.07, .16, px);
    vec2 q = abs(fract(w / .4) - .5);
    raw *= 1. - .05 * smoothstep(.43, .5, max(q.x, q.y)) * fT;
    raw *= 1. + (vnoise(w * .35 + hq) * .6 + vnoise(w * 1.7) * .4 - .5) * .1 * (1. - smoothstep(.3, 1.2, px));
  } else if (isRoad(id) && id != 41) {
    float a = vnoise(w * 3.) * .5 + vnoise(w * .45) * .5;
    raw *= 1. + (a - .5) * .1 * (1. - smoothstep(.15, 1.4, px));
  } else if (id == 11) {
    // golf regat: ondulacions suaus de la gespa (de lluny) i franges de tall molt fluixes (de prop)
    float m = vnoise(w / 120.) * .5 + vnoise(w / 40.) * .35 + vnoise(w / 9.) * .15;
    float fS = 1. - smoothstep(.3, 1.2, px);
    float a = h12(floor(w / 160.)) * 3.1416;
    float strip = step(.5, fract(dot(w, vec2(cos(a), sin(a))) / 9.));
    raw *= mix(vec3(.93, .97, 1.02), vec3(1.06, 1.03, .95), m) * (1. + (strip - .5) * .06 * fS);
  } else if (id == 3 || id == 4 || id == 7 || id == 12 || id == 46) {
    // herba: mates de ~2 m, clapes de ~10 m i algun clap més sec al sol
    float m = vnoise(w / 9.) * .6 + vnoise(w / 2.2) * .4 * (1. - smoothstep(.25, .9, px));
    float dry = smoothstep(.55, .85, vnoise(w / 38. + 4.) * .7 + vnoise(w / 11.) * .3) * (id == 3 || id == 4 ? 1. : .4);
    raw *= mix(vec3(1.), vec3(1.1, 1.03, .78), dry * .6) * (1. + (m - .5) * .26);
  } else if (id == 2 || id == 5) {
    // camps i prats: parcel·les de color a gran escala
    float m = vnoise(w / 70.) * .55 + vnoise(w / 19.) * .3 + vnoise(w / 5.) * .15 * (1. - smoothstep(.5, 2., px));
    raw *= mix(vec3(1.), vec3(1.06, 1.03, .9), smoothstep(.35, .75, m)) * (1. + (m - .5) * .2);
  }

  vec3 c = tone(raw);

  // ---- què veu el sol ----
  float bS = textureLod(tInfo, uv, .8).b;           // ombra suavitzada (sense escales que parpellegen)
  float lit0 = mix(inf.b, bS, .7);
  float e0 = elevAt(w);
  float rs = reliefSh7(w, e0 + hObj);
  float cov = cloudCover(w);
  float sky = 1. - uCloud * cov;                     // el que deixen passar els núvols
  float geo = clamp(lit0 / max(sky, .05), 0., 1.);   // ombra d'objectes (edificis, arbres)
  float lit = geo * sky * rs;
  float shade = 1. - lit;
  float cloudSh = (1. - sky) * geo * rs;             // a l'ombra només per culpa del núvol

  bool green = isGreen(id) || id == 7 || id == 2;
  float gm = (isGreen(id) || id == 7) ? 1. : (id == 2 ? .35 : 0.);

  // ---- ombra del relleu: llum de cel, mai negra ----
  vec3 relT = uC[5] / max(lumOf(uC[5]), .01);
  c *= mix(vec3(1.), relT * .82, (1. - rs) * uP[2]);

  // ---- ombres plenes de cel: més blaves i lluminoses, conservant el valor ----
  vec3 skyT = uC[1] / max(lumOf(uC[1]), .01);
  float k = bld ? .1 : (green ? .1 : .2);
  float objSh = 1. - geo * rs;                        // ombra d'edifici, arbre o relleu (no la del núvol)
  c = mix(c, c * mix(vec3(1.), skyT, k) * (bld ? 1.06 : 1.03), objSh * uP[1]);

  // ---- el desdoblament del verd ----
  if (gm > 0.) {
    float L = lumOf(c);
    vec3 em = uC[4] / max(lumOf(uC[4]), .01);
    vec3 warmG = c * vec3(1.04, 1.03, .93);                       // al sol: groc de llum que travessa
    vec3 coolG = c * mix(vec3(1.), em, .3) * 1.02;             // a l'ombra: maragda fresca
    vec3 g = mix(coolG, warmG, lit * (tree ? .5 : 1.));
    g = mix(vec3(lumOf(g)), g, 1. + .06 * uP[5]);
    c = mix(c, g, gm);
  }
  // sòl verd a l'ombra: el cel l'omple de llum fresca (mai fang)
  if (!bld && !tree && !isPaved(id) && gm > 0.) c = mix(c, c * 1.2 + uC[1] * .03, objSh * .7 * gm);
  // el bosc respira: pins més blau-verds i alzines més grogues, en clapes ancorades al món
  if (tree || id == 6) {
    // el relleu modela el dosser: vessants de ponent daurats, de llevant frescos
    float hs = texture2D(tFx, texUV(w)).g;
    c *= mix(vec3(.84, .9, 1.0), vec3(1.1, 1.06, .96), smoothstep(.25, .75, hs));
    float sp = vnoise(w / 260. + 9.) * .65 + vnoise(w / 85.) * .35;
    c *= mix(vec3(.94, 1.0, 1.03), vec3(1.05, 1.03, .92), smoothstep(.3, .7, sp));
    c = mix(vec3(lumOf(c)), c, .84);
  }
  // ombra de núvol: tot es refreda una mica, el verd s'aprofundeix
  // (la cúpula del núvol: l'ombra és més densa al cor i tova a la vora)
  float cs = smoothstep(.0, 1., cov) * geo * rs;
  // fora del verd, l'ombra del núvol no ha de ser una taca blava: es compensa cap a un gris càlid i tou
  c = mix(c, (tree || id == 6) ? c * vec3(.9, .96, .98) : c * vec3(1.03, 1.0, .95), cs * uP[6]);

  // ---- sol daurat: guany càlid sobre el que veu el sol (més a les cobertes i capçades) ----
  vec3 gain = uC[0] / max(uC[0].r, 1e-3) * 1.06;
  float up = bld ? 1. : (tree ? .3 : (green ? .3 : .6));
  c = mix(c, c * gain * (1.05 - .12 * smoothstep(.6, .92, lumOf(c))), clamp(lit * uP[0] * up, 0., 1.));

  // ---- capçades: el cantó de ponent rep el sol que travessa la fulla ----
  if (tree) {
    vec2 toSun = normalize(uLight) * vec2(1., -1.);
    float hS = infoLod(w + toSun * max(1.3, px * 1.6), 0.).g * 100.;
    float rim = smoothstep(.4, 3., hObj - hS) * lit * (1. - smoothstep(.3, 1.1, px));
    c = mix(c, c * .62 + uC[3] * .4, rim * uP[4]);
  }

  // ---- piscines: turquesa amb el cel reflectit ----
  if (id == 43) c = mix(c, c * .85 + uC[6] * .14, .4);

  // ---- lluïssor càlida i ampla del que brilla al sol (bloom des dels mipmaps de l'informació) ----
  vec4 m1 = textureLod(tInfo, uv, clamp(log2(18. / px), 0., 12.));
  vec4 m2 = textureLod(tInfo, uv, clamp(log2(70. / px), 0., 12.));
  float src = m1.b * (.25 + .75 * m1.a) * .6 + m2.b * (.25 + .75 * m2.a) * .4;
  vec3 glow = uC[2] * src * src * uP[3] * (.6 + .4 * rs);
  float hl = smoothstep(.62, .95, lumOf(c)) * lit;
  glow += uC[2] * hl * .05;
  c = 1. - (1. - c) * (1. - glow);

  // ---- gradat: negres de verd-blau profund, altes llums de crema, espatlla suau ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.96, 1.0, 1.04), c * vec3(1.03, 1.01, .96), smoothstep(.25, .85, L0));
  c += vec3(.0, .012, .016) * (1. - smoothstep(.02, .3, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .8) c *= (.8 + .19 * (1. - exp(-(mx - .8) / .19))) / mx;
  return c;
}`,
  },
};
