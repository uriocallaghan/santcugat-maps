// Nevada de nit: la nevada rara de Sant Cugat, de matinada, quan acaba de parar de nevar.
// Neu fresca a les teulades, als camps i al bosc; les vies principals (classe real del carrer: terciària i amunt)
// ja s'han netejat i queden fosques i molles, i els carrers de veïns, d'habitatges, queden de neu trepitjada.
// El cel tapat reflecteix la llum de la ciutat: sobre el teixit urbà la neu té un rebot càlid i fora, al bosc i als camps,
// és blava. Entre els núvols que passen (camp `clouds`) la lluna fa clarianes amb ombres suaus.
// Els fanals reals (lampsAt) fan bassals càlids sobre la neu que reboten amples; a l'asfalt moll, un reflex brillant.
// Truc de dades: la calçada es dibuixa emissiva i blanca a l'escena, de manera que el render guarda la modulació
// per classe de via (0.8 autopista … 1 residencial); la passada pròpia la llegeix i torna a il·luminar la calçada.
export default {
  id: 'nevada-nit',
  name: 'Nevada de nit',
  sub: 'Acaba de nevar: neu blava, fanals càlids i l\'asfalt moll',
  ui: 'dark',
  bg: '#10161f',
  // la lluna entre núvols: alta i tènue; els núvols (que passen) en fan clarianes
  sun: [168, 40, '#d6e0ff', 0.95],
  amb: ['#8796b8', 0.62],
  shadow: 0.75,
  clouds: 0.35,
  cls: {
    base: '#e8ecf1',
    field: '#f1f3f6',
    grass: '#eef1f5',
    scrub: '#e2e7ec',
    bare: '#eef1f4',
    forest: '#d3dae0',
    res: '#e9edf1',
    ind: '#e6e9ed',
    edu: '#e9ecf0',
    cem: '#e5e9ed',
    golf: '#f0f3f6',
    park: '#ebeff3',
    sport: '#eceff3',
    track: '#e3dfe0',
    water: '#33434f',
  },
  under: '#7e8a91',
  grain: 0.12,
  hill: 1.6,
  ao: 0.7,
  tree: { on: 1, a: '#2a3833', b: '#8d9a99', c: '#e6ebef', flat: 0, shadow: 1, scale: 0.95 },
  roles: {
    road: '#ffffff', // dada: emissiva, la passada la reil·lumina (no es veu mai així)
    sidewalk: '#dde2e8',
    marking: '#f4f4f2',
    parking: '#d9dee5',
    plaza: '#e4e8ed',
    path: '#eceff3',
    footway: '#e3e7ec',
    track: '#e8ebef',
    cycleway: '#dcdfe5',
    rail: '#8b8f96',
    railtrack: '#3a3d42',
    water: '#26343e',
    pool: '#6d7b84',
    poolrim: '#eef1f4',
    pitch: '#eef1f4',
    pitchhard: '#e8ecf0',
    pitchclay: '#ebe8e8',
    pitchline: '#f4f5f6',
    parkingdirt: '#e6e9ed',
  },
  emit: { road: 1 },
  roofReal: 0, // el blanc o el monocrom és el concepte
  roof: ['#eef0f3', '#f1f3f5', '#f3f5f7', '#eceff2', '#f2f4f6'],
  roofVar: 0.03,
  wall: '#5f5c62',
  wallMix: 0.1,
  colors: [
    '#ffb066', // 0 fanal càlid (sodi i 3000 K)
    '#fff0dc', // 1 LED de les vies amples
    '#ffc884', // 2 finestres
    '#ffb48a', // 3 rebot càlid del cel tapat sobre la ciutat
    '#7d97d6', // 4 neu blava fora de la ciutat
    '#8796b8', // 5 ambient de l'escena (igual que amb)
    '#d6e0ff', // 6 lluna de l'escena (igual que sun)
    '#b0563a', // 7 teula que treu el cap on la neu es fon
    '#141a20', // 8 asfalt moll
    '#0e1420', // 9 blau nit dels negres
  ],
  // 0 exposició · 1 fanals · 2 rebot · 3 cel càlid urbà · 4 finestres · 5 intensitat amb · 6 intensitat lluna · 7 sin(elevació)
  params: [0.2, 1.0, 1.0, 1.0, 1.0, 0.62, 0.95, 0.643],
  post: { exposure: 1.0, contrast: 0.24, vignette: 0.28 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
// modulació de la classe de via guardada a la calçada emissiva: 1 residencial, <0.95 vies principals
float roadMod(vec2 uv, float m0) {
  vec2 px = 1. / uRes;
  float m = m0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k == 0 ? 1. : k == 1 ? -1. : 0., k == 2 ? 1. : k == 3 ? -1. : 0.) * px;
    if (idOf(infoUV(uv + o)) == 40) m = max(m, texture2D(tColor, uv + o).r);
  }
  return m;
}
// posició real al món d'un punt a alçada h (la càmera és en perspectiva: sense això, les finestres "llisquen")
vec2 trueWorld(vec2 w, float h) {
  float camH = uView.w / tan(radians(13.));
  return uView.xy + (w - uView.xy) * (1. - h / camH);
}
// fanals reals (lampsAt): bassal i rebot ample
vec2 lampPools(vec2 w) {
  return vec2(lampsAt(w, 3.4, uMpp), lampsAt(w, 12., max(uMpp, 26.)));
}
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool bld = isBuild(id);
  float hObj = inf.g * 100.;
  vec4 fx = texture2D(tFx, texUV(w));
  // bosc de lluny: les capçades queden sota el píxel i el render en fa un granet que, amb la càmera a la deriva,
  // parpellejaria. Filtre de tenda 3×3 (4 lectures bilineals a mig píxel), només on cal.
  float fz = smoothstep(.9, 1.8, uMpp) * smoothstep(.3, .6, fx.r);
  if (fz > 0. && id != 40) {   // la calçada no: hi ha la dada de la classe de via
    vec2 h = .5 / uRes;
    vec3 Lb = (texture2D(tColor, uv + h).rgb + texture2D(tColor, uv - h).rgb + texture2D(tColor, uv + vec2(h.x, -h.y)).rgb + texture2D(tColor, uv + vec2(-h.x, h.y)).rgb) * .25;
    L = mix(L, Lb, fz);
  }

  // la il·luminació de l'escena (la mateixa fórmula que el sòl): per reil·luminar la calçada i les teules
  vec3 amb = lin(uC[5]) * uP[5], moon = lin(uC[6]) * uP[6];
  float lod = clamp(log2(1.6 / uMpp), 0., 2.);
  float bS = textureLod(tInfo, uv, lod).b;
  float lit = mix(inf.b, bS, .5);
  float hs = max(1. + 1.6 * (.15 + 1.3 * fx.g - 1.), 0.);   // igual que l'escena amb hill 1.6
  vec3 E = amb * (1. - .6 * smoothstep(.02, .55, fx.b)) + moon * uP[7] * hs * lit;

  // ---- calçada: la via principal neta i molla; la de veïns, neu trepitjada
  float wet = 0.;
  if (id == 40) {
    float m = roadMod(uv, L.r);
    float main = smoothstep(.985, .955, m);
    vec3 slush = vec3(.56, .6, .66) * (.94 + .1 * vnoise(w * .7));
    vec3 asph = lin(uC[8]) * 1.4;
    L = mix(slush, asph, main) * E;
    wet = main;
  } else if (id == 41) {
    // marques viàries: es veuen sobre l'asfalt net; als carrers nevats, només s'endevinen
    float m = 0., n = 0.;
    float o = max(1.4, uMpp * 2.5);
    for (int k = 0; k < 4; k++) {
      vec2 dw = vec2(k == 0 ? o : k == 1 ? -o : 0., k == 2 ? o : k == 3 ? -o : 0.);
      vec2 u2 = uvOfW(w + dw);
      if (idOf(infoUV(u2)) == 40) { m += texture2D(tColor, u2).r; n += 1.; }
    }
    float main = n > 0. ? smoothstep(.985, .955, m / n) : 1.;
    vec3 slush = vec3(.56, .6, .66) * E;
    L = mix(mix(slush, L, .25), L * .7, main);
    wet = main * .6;
  }

  // ---- teules: la neu hi és més prima que als terrats (pendent, calor de les cases velles):
  // cada coberta un punt de teula que hi transparenta, constant per edifici (no per píxel)
  if (id == 80) {
    float hq = floor(inf.g * 255. + .5);
    float thin = .04 + .1 * h12(vec2(hq, 7.7));
    L = mix(L, lin(uC[7]) * L / .85, thin);
  }

  // ---- el cel tapat: càlid sobre la ciutat (rebot dels fanals als núvols), blau fora
  float d1 = textureLod(tInfo, uv, max(log2(140. / uMpp), 0.)).a;
  float d2 = textureLod(tInfo, uv, max(log2(600. / uMpp), 0.)).a;
  float d3 = textureLod(tInfo, uv, max(log2(1800. / uMpp), 0.)).a;
  float glowU = smoothstep(.01, .16, d2 * .5 + d3 * .7 + d1 * .2);
  vec3 warmT = uC[3] / max(lumOf(uC[3]), .01), coolT = uC[4] / max(lumOf(uC[4]), .01);
  // a l'ombra, la neu és blava; a la clariana de lluna, blanca de plata; a la ciutat, un tel càlid del cel
  float direct = smoothstep(.2, .9, lit);
  vec3 C = L * mix(coolT * mix(vec3(1.), coolT, .35), mix(vec3(1.), coolT, .25), direct) * uP[0];
  C *= mix(vec3(1.), warmT, glowU * uP[3] * .15 * (.35 + .65 * direct));
  // capçades nevades: la part de dalt de cada capçada (la més il·luminada) aguanta la neu
  // pes d'arbre: de lluny, del camp de densitat (suau), no de l'identificador per píxel (que té forats i parpellejaria)
  float treeW = mix(isTree(id) ? 1. : 0., smoothstep(.35, .75, fx.r), fz);
  if (treeW > 0.) {
    float s = lumOf(L) / max(lumOf(E), .01);
    // de prop, la neu a la part alta de cada capçada; de lluny (capçades sota el píxel), la mitjana: mig nevat
    float cap = mix(smoothstep(.06, .3, s) * .7, .5 + .25 * smoothstep(.35, .8, fx.g), smoothstep(.4, 1.6, uMpp));
    // de lluny, el bosc nevat és clapejat: clarianes i capçades denses (soroll del món, prou gran per no parpellejar)
    float mot = vnoise(w / 22.) * .6 + vnoise(w / 70. + 3.) * .4;
    cap *= mix(1., .55 + .7 * mot, fz);
    C = mix(C, E * .82 * mix(coolT, vec3(1.), .5 + .3 * direct) * uP[0], clamp(cap, 0., 1.) * treeW);
  }

  // ---- fanals reals
  vec2 lp = lampPools(w);
  float d14 = textureLod(tInfo, uv, max(log2(16. / uMpp), 0.)).a;
  float narrow = max(smoothstep(.18, .5, d14), smoothstep(.3, .5, d1));
  vec3 lampC = mix(lin(uC[1]), lin(uC[0]), .55 + .45 * narrow);
  lampC /= max(lumOf(lampC), .01);
  vec3 alb = clamp(L / max(E, vec3(.05)), 0., 1.);
  float recv = bld ? (id == 90 ? .6 : (1. - smoothstep(3., 14., hObj)) * .55 + .1) : (isTree(id) ? .4 : 1.);
  if (isWater(id)) recv *= .3;
  C += lampC * alb * (lp.x * .45 * uP[1] + lp.y * .12 * uP[2]) * recv;
  // la neu rebota la llum amunt: lluïssor ampla i suau al voltant de cada fanal, fins i tot sobre les teulades
  C += lampC * lp.y * .015 * uP[2];
  // asfalt moll: el reflex del fanal s'allarga i brilla més que el difús
  C += lampC * wet * (lp.x * .2 + lp.y * .08) * uP[1];
  // ... i reflecteix el cel tapat, càlid sobre la ciutat
  C += lin(uC[3]) * wet * .012 * glowU;
  float headK = pow(clamp(lp.x, 0., 1.5), 7.) * (1. - smoothstep(.35, 1.1, uMpp));
  C += mix(lampC, vec3(1.), .6) * headK * .5 * (bld && hObj > 9. ? .15 : 1.);

  // ---- finestres: més que un dia qualsevol (tothom és a casa), filtrades per la mida del píxel
  vec3 wc = lin(uC[2]);
  if (id == 90) {
    float cw = 2.2, fy = fract(hObj / 3.1);
    vec2 cell = floor(trueWorld(w, hObj) / cw);
    float on = step(h12(cell + floor(hObj / 3.1) * 7.13 + 4.4), .18) * step(1., hObj);
    float win = on * smoothstep(.22, .36, fy) * smoothstep(.86, .72, fy) * (.6 + .6 * h12(cell + 2.));
    win = mix(.18 * .45 * .9, win, 1. - smoothstep(.55, 1.1, uMpp));   // cel·la < ~2 px: la mitjana
    C += wc * win * .35 * uP[4];
  }
  if (!bld) {
    float d0 = textureLod(tInfo, uv, max(log2(6. / uMpp), 0.)).a;
    float spill = smoothstep(.04, .35, d0) * (1. - smoothstep(.65, .95, d0));
    C += wc * alb * spill * .03 * uP[4] * glowU;
  }

  C *= min(1., 1.6 / max(max(C.r, C.g), max(C.b, 1e-4)));
  vec3 c = tone(C);
  c = pow(c, vec3(1.18)) * 1.12;     // més fondària a les valls i a les ombres; la neu clara queda neta
  float l0 = lumOf(c);
  c = mix(c, uC[9] + c * .92, .4 * (1. - smoothstep(0., .25, l0)));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .84) c *= (.84 + .14 * (1. - exp(-(mx - .84) / .14))) / mx;
  return c;
}`,
  },
};
