// Primera llum: el minut exacte de la sortida del sol.
// Tot el poble encara és a l'ombra blava de l'alba; el sol, que surt per darrere la Serralada de Marina, només toca
// el que és alt: les carenes de Collserola, els terrats dels edificis alts i les capçades més altes. La llum
// revela la topografia de la ciutat per alçades.
//
// L'escena es renderitza només amb llum blanca de cel (sol a zero): així el render és l'albedo amb l'oclusió, i la
// passada pròpia ho reil·lumina tot:
//  - cel d'alba: blau profund i lluminós, més clar cap a llevant; les valls una mica més fosques.
//  - llindar de llum: altitud del terreny (elevAt) + alçada de l'objecte (.g) comparada amb el terreny mitjà del
//    voltant (~300 m) i amb un pla inclinat cap a llevant (els raigs rasants baixen cap a ponent). Penombra suau.
//  - sol rasant d'or rosat: les capçades es modelen amb la normal treta del camp d'alçades (.g), el terreny només
//    s'encén on la vessant mira al sol i el que tapen els veïns (ombra real, .b) queda a l'ombra.
//  - franja rosada a la vora de la llum (penombra del disc solar), boira baixa als fons de vall i fanals encara
//    encesos als carrers.
export default {
  id: 'primera-llum',
  name: 'Primera llum',
  sub: 'El sol surt i només encén el que és alt: carenes, terrats i capçades',
  ui: 'dark',
  bg: '#1a2232',
  sun: [112, 4, '#ffffff', 0],
  amb: ['#ffffff', 1],
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#bdb69c',
    field: '#c8bf96',
    grass: '#8aa86c',
    scrub: '#7f9663',
    bare: '#cbc1a8',
    forest: '#557a4b',
    res: '#a9ad8c',
    ind: '#b9b8b1',
    edu: '#c0b9a3',
    cem: '#96a683',
    golf: '#82a868',
    park: '#7ea465',
    sport: '#bcb9a7',
    track: '#c39383',
    water: '#4f8fa3',
  },
  under: '#33503a',
  grain: 0.6,
  hill: 0,
  ao: 0.75,
  tree: { on: 1, a: '#2a4a33', b: '#527d49', c: '#86aa6a', flat: 0, shadow: 0, scale: 1 },
  roles: {
    road: '#5c626e',
    sidewalk: '#c9c5bc',
    marking: '#ebe9e3',
    parking: '#666c78',
    plaza: '#d4cbba',
    path: '#d0c3a5',
    footway: '#d8cebc',
    track: '#c7b795',
    cycleway: '#b8897d',
    rail: '#928d87',
    railtrack: '#595651',
    water: '#4b8fa6',
    pool: '#4596a6',
    poolrim: '#e0ddd6',
    pitch: '#6ea05c',
    pitchhard: '#82a0c0',
    pitchclay: '#c49889',
  },
  lamps: [0, '#ffb060'],
  roof: ['#cc9f88', '#d8d3ca', '#e2ded6', '#cdd0d5', '#e3e0da'],
  roofVar: 0.1,
  wall: '#cfc3b6',
  wallMix: 0.2,
  colors: [
    '#ffb468', // 0 or ataronjat del sol que surt
    '#ff8f8a', // 1 rosa de la penombra (vora de la llum)
    '#3c5590', // 2 cel d'alba (ombra)
    '#9fb2dc', // 3 cel de llevant, més clar
    '#a7b8ec', // 4 boira baixa
    '#ffad5c', // 5 fanals
    '#ffcfa6', // 6 halo
  ],
  // 0 alçada sobre el terreny mitjà perquè toqui el sol (m) · 1 inclinació del llindar cap a llevant (m/km)
  // 2 força del sol · 3 boira · 4 fanals · 5 halo · 6 llum de cel · 7 penombra (m)
  params: [12, 5, 1.0, 1.0, 1.0, 1.0, 1.0, 3.5],
  post: { exposure: 1.0, contrast: 0.22, sat: 1.0, vignette: 0.32 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
float hAt(vec2 uv) { return infoUV(uv).g * 100.; }
float elevN(vec2 w) { return hgt(ivec2(texUV(w) * uHeightPx)); }
vec3 run(vec2 uv, vec2 w) {
  vec3 A = texture2D(tColor, uv).rgb;         // albedo × oclusió (l'escena només té llum blanca de cel)
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool bld = isBuild(id), tree = isTree(id);
  bool green = tree || isGreenGround(id);
  float far = smoothstep(1.2, 4., uMpp);      // de lluny: valors mitjans (mipmaps), sense parpelleig

  // alçada de l'objecte i visibilitat del sol (ombres reals), filtrades segons el zoom
  float lod = clamp(log2(uMpp / .6), 0., 2.5);
  vec4 infL = textureLod(tInfo, uv, lod);
  float hObj = mix(inf.g, infL.g, far) * 100.;
  float vis = mix(inf.b, infL.b, mix(bld ? .2 : .45, 1., far));
  vis = smoothstep(.15, .85, vis);

  // ---- el llindar de la llum ----
  vec2 toSun = -normalize(uShadowW);
  float sinE = 1. / sqrt(1. + dot(uShadowW, uShadowW));
  float e0 = elevAt(w);
  // terreny mitjà del voltant: sis mostres en hexàgon a 300 m (texel més proper: n'hi ha prou per a una mitjana)
  float eLoc = 0.;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + .3;
    eLoc += elevN(w + vec2(cos(a), sin(a)) * 300.);
  }
  eLoc = mix(eLoc / 6., e0, .15);
  float along = dot(w - vec2(6000.), toSun) / 1000.;      // km cap al sol
  float thr = eLoc + uP[0] + along * uP[1];
  float pen = uP[7] + uMpp * .5;
  float top = e0 + hObj;
  float gate = smoothstep(-pen, pen, top - thr);

  // ---- com mira cada superfície al sol rasant ----
  vec3 S = vec3(toSun * sqrt(1. - sinE * sinE), sinE);
  float ndl;
  // vessant del terreny cap al sol (només on arriba la llum)
  float face = 1.;
  if (!bld && gate > 0.) {
    float sl = (elevAt(w + toSun * 10.) - elevAt(w - toSun * 10.)) / 20.;
    face = clamp((sl + sinE) * 3.2, 0., 1.);
  }
  if (tree || (bld && id == 80)) {
    // normal del camp d'alçades (capçades i teulades), de prop; de lluny un valor mitjà
    float near = 1. - smoothstep(.35, 1.4, uMpp);
    float nd = .3;
    if (near > 0. && gate > 0.) {
      vec2 px = vec2(1. / uRes.x, 1. / uRes.y);
      float hx = (hAt(uv + vec2(px.x, 0.)) - hAt(uv - vec2(px.x, 0.))) / (2. * uMpp);
      float hz = (hAt(uv - vec2(0., px.y)) - hAt(uv + vec2(0., px.y))) / (2. * uMpp);
      vec2 g = vec2(hx, hz);
      g *= min(1., 2.5 / max(length(g), 1e-3));
      nd = max(dot(normalize(vec3(-g, 1.)), S), 0.);
    }
    ndl = mix(tree ? .42 : .5, .15 + nd * 1.1, near);
    if (tree) ndl *= .4 + .75 * face;          // el bosc de les carenes: la vessant de llevant brilla més
  } else if (bld) {
    ndl = id == 90 ? .8 : .5;                  // terrats: la llum rasant els fa brillar igualment
  } else {
    ndl = face * .8;
  }
  float L = gate * vis;
  float rim = gate * (1. - gate) * 4. * vis;    // franja de penombra

  // ---- cel d'alba ----
  float east = clamp(along / 5. + .5, 0., 1.);
  vec3 sky = mix(lin(uC[2]), lin(uC[3]), .18 + .32 * east) * .55 * uP[6];
  // valls més fosques, carenes amb més cel
  float vy = clamp((e0 - eLoc) / 25., -1., 1.);
  sky *= 1. + .18 * vy;
  if (green) sky *= vec3(1.05, 1.25, 1.12);

  // ---- el sol que surt ----
  vec3 gold = lin(uC[0]), pink = lin(uC[1]);
  vec3 sunC = mix(gold, pink, .6 * rim + .08) * 3.9 * uP[2];
  vec3 col = A * (sky + sunC * ndl * L);
  // el verd tocat pel sol rasant es daura (no oliva): una mica de llum que l'aire mateix escampa
  if (green) col = mix(col, vec3(lumOf(col)) * mix(gold, pink, .3) / lumOf(mix(gold, pink, .3)) * 1.1, .55 * L);
  col += sunC * L * ndl * .018;

  // ---- boira baixa: s'assenta als fons de vall i en dibuixa el drenatge; el que és alt en sobresurt ----
  float drift = uTime * 1.2;
  float nz = vnoise((w + vec2(drift, 0.)) / 900.) * .65 + vnoise((w - vec2(0., drift * .6)) / 330. + 3.7) * .35;
  float depth = eLoc - e0;                                   // quant més avall que el voltant
  float mist = smoothstep(6., 30., depth + nz * 12. - 6.) * (1. - .75 * smoothstep(4., 16., hObj));
  mist *= (.5 + .5 * nz) * .3 * uP[3] * (1. - L);
  vec3 mistC = lin(uC[4]) * (.085 + .05 * east);
  col = mix(col, mistC, mist);

  // ---- fanals encara encesos ----
  if (!bld) {
    float lp = lampsAt(w, 4., uMpp);
    float rec = isPaved(id) ? 1. : (green ? .45 : .7);
    col += A * lin(uC[5]) * lp * rec * (1. - L) * .22 * uP[4] * (1. - .7 * far);
  }

  // ---- halo net del que brilla ----
  col += lin(uC[6]) * L * ndl * .015 * uP[5];

  vec3 c = tone(col);
  // gradat: negres blaus aixecats, altes llums d'or comprimides
  c += vec3(.004, .008, .02) * (1. - smoothstep(.0, .3, lumOf(c)));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .82) c *= (.82 + .18 * (1. - exp(-(mx - .82) / .18))) / mx;
  return c;
}`,
  },
};
