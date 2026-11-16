// Gebrada: un matí de gener després d'una nit serena. Sol baix (11°) del sud-est, aire de vidre.
// La gebre (glaç blanc de rosada) només queda on encara hi ha ombra: l'ombra real dels edificis i dels arbres,
// l'ombra llarga del relleu i els vessants que el sol toca de biaix. Allà gespes, camps, terrats, teulades i
// aparcaments són blancs-blaus (més clars que el sol!): les ombres es llegeixen com siluetes de gebre.
// On el sol ja ha tocat, tot s'ha desglaçat: superfícies molles i més fosques, verd viu de l'hivern mediterrani,
// i una franja humida just allà d'on l'ombra s'acaba de retirar, amb un baf molt suau que s'enlaira.
// La quantitat de sol que rep cada coberta es dedueix del render (albedo conegut de cada tipus de coberta),
// i la del sòl, del pendent real del terreny. Res inventat: tot surt de la geometria i del sol.
const lin = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.substr(i, 2), 16) / 255, 2.2));
const v3 = (a, k = 1) => `vec3(${a.map((x) => (x * k).toFixed(4)).join(', ')})`;
const lum = (a) => a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;

const SUN = [132, 14, '#ffdcae', 2.7];
const AMB = ['#a6bfe8', 0.62];
const ROOF = ['#b47c62', '#cbc5bb', '#dad6cf', '#bfc4c9', '#d8d4cd'];
const sunL = lin(SUN[2]).map((x) => x * SUN[3]);
const ambL = lin(AMB[0]).map((x) => x * AMB[1]);

export default {
  id: 'gebrada',
  name: 'Gebrada',
  sub: 'Matí de gener: la gebre resisteix just on encara hi ha ombra',
  ui: 'light',
  bg: '#dfe6ee',
  sun: SUN,
  amb: AMB,
  shadow: 1,
  clouds: 0,
  cls: {
    base: '#a9a487',
    field: '#8c955f',
    grass: '#6c8a52',
    scrub: '#6f8150',
    bare: '#a89a7c',
    forest: '#3f5a3a',
    res: '#93997a',
    ind: '#b0b0a8',
    edu: '#a5a689',
    cem: '#7f9068',
    golf: '#668d4f',
    park: '#69894f',
    sport: '#a9a993',
    track: '#b98272',
    water: '#46798c'
  },
  under: '#2e4229',
  grain: 0.7,
  hill: 1.1,
  ao: 0.7,
  tree: { on: 1, a: '#1f3427', b: '#3d5c3a', c: '#6f8c58', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5b5f64',
    sidewalk: '#aeaaa3',
    marking: '#eceae4',
    parking: '#686c71',
    pool: '#3f93a3',
    poolrim: '#e3e1dc',
    path: '#b9ab8c',
    footway: '#b9b1a2',
    track: '#b4a483',
    plaza: '#b6afa2',
    rail: '#8a857e',
    railtrack: '#57534f',
    water: '#4a8296',
    pitch: '#5f9150',
    pitchhard: '#7f98b0',
    pitchclay: '#b98a74',
    pitchline: '#eef0ea',
    parkingdirt: '#ab9d80'
  },
  roof: ROOF,
  roofVar: 0.08,
  wall: '#cbbfb0',
  wallMix: 0.2,
  colors: [
    '#ffffff', // 0 albedo de la gebre (s'il·lumina amb el cel o el sol de l'escena)
    '#fff3e2', // 1 baf il·luminat pel sol
    '#8eaee0', // 2 blau glaçat de l'ombra
    '#ffe4bf', // 3 to càlid del sol
  ],
  // 0 gebre · 1 humitat · 2 baf · 3 ombra del relleu · 4 to fred de l'ombra · 5 to càlid del sol
  params: [1.0, 1.0, 0.7, 1.0, 1.0, 1.0],
  post: { exposure: 1.18, contrast: 0.3, sat: 1.0, vignette: 0.16 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
const vec3 SUNL = ${v3(sunL)};
const vec3 AMBL = ${v3(ambL)};
const float YSUN = ${lum(sunL).toFixed(4)};
const float YAMB = ${lum(ambL).toFixed(4)};
const float YROOF[5] = float[5](${ROOF.map((r) => lum(lin(r)).toFixed(4)).join(', ')});

// quanta gebre pot aguantar cada superfície (0 = mai: aigua, calçada amb trànsit)
float frostable(int id) {
  if (id >= 80 && id <= 84) return id == 83 ? 1. : (id == 80 ? .95 : .85);  // xapa i teula: radien de nit
  if (id == 90) return .15;
  if (id == 64) return .5;                                            // capçades: gebre a les fulles de dalt
  if (id == 15 || id == 32 || id == 43) return 0.;
  if (id == 40) return .06;
  if (id == 41) return .12;
  if (id == 37 || id == 50 || id == 36) return .08;
  if (id == 35) return .4;
  if (id == 44) return .6;                                             // aparcaments: cotxes i vidres
  if (id == 33 || id == 34 || id == 45) return .75;
  if (id == 38 || id == 39) return .5;
  if (id == 42) return .5;
  if (id == 46 || id == 49) return .95;
  if (id == 47 || id == 48) return .6;
  if (id >= 1 && id <= 14) {
    if (id == 3 || id == 11 || id == 12 || id == 4 || id == 2) return 1.;  // gespa, golf, parc, matoll, conreu
    if (id == 6) return .7;
    if (id == 7) return .5;                                            // patis i jardins privats
    if (id == 8) return .45;
    return .8;
  }
  return .4;
}

vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;            // escena lineal HDR
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float hObj = inf.g * 100.;
  bool bld = isBuild(id);
  bool roofP = bld && id != 90;
  vec4 fx = texture2D(tFx, texUV(w));
  float gw = bld ? 0. : (isGreen(id) ? 1. : smoothstep(.3, .7, fx.r));

  // ---- què veu el sol ----
  float lod = clamp(log2(1.5 / uMpp), 0., 1.5);
  float bS = textureLod(tInfo, uv, lod).b;
  float litRaw = bld ? max(inf.b, smoothstep(.25, .75, bS)) : mix(inf.b, bS, .45);
  float lit = smoothstep(.06, .94, litRaw);
  float e0 = elevAt(w);
  float rs = lit > .01 ? reliefShadow(w, e0 + hObj) : 1.;
  float litR = lit * rs;
  // ombra del relleu: traiem el sol que l'escena hi havia posat (queda la llum del cel)
  L *= mix(vec3(1.), vec3(.42, .46, .56), lit * (1. - rs) * uP[3]);

  // ---- quant sol rep de debò (irradiància relativa a un pla horitzontal) ----
  vec2 sunD = -normalize(uShadowW);
  float tanE = 1. / length(uShadowW);
  float irr = 1.;
  if (roofP) {
    // coberta: albedo conegut per tipus -> energia del sol a partir del render
    int k = clamp(id - 80, 0, 4);
    float lam = (lumOf(L) / YROOF[k] - YAMB * .9) / YSUN;
    irr = clamp(lam / max(tanE / sqrt(1. + tanE * tanE), .05), 0., 3.);
  } else if (litR > .01) {
    // sòl: pendent real del terreny (els vessants obacs aguanten la gebre); només cal on toca el sol
    float d = max(18., uMpp * 2.);
    float ex = elevAt(w + vec2(d, 0.)) - e0, ez = elevAt(w + vec2(0., d)) - e0;
    vec3 n = normalize(vec3(-ex / d, 1., -ez / d));
    vec3 s3 = normalize(vec3(sunD.x, tanE, sunD.y));
    irr = max(dot(n, s3), 0.) / s3.y;
  }
  float sunE = litR * clamp(irr, 0., 2.);          // 0 ombra ... 1 pla al sol ... >1 de cara al sol

  // ---- gebre: on no hi ha arribat prou sol ----
  float fr = frostable(id);
  // a les cobertes l'estimació d'irradiància porta el soroll de la teula: llindar més alt i més estret
  float cold = roofP ? 1. - smoothstep(.32, .6, sunE) : 1. - smoothstep(.1, .55, sunE);
  // textura de la gebre: clapes grans i cristall fi, ancorada al món; cada octava s'apaga abans de ser més
  // petita que el píxel (es queda la mitjana): de lluny és un to continu, mai parpelleja
  float tex = .5, f = .09, asum = 1.;
  if (fr * cold > .01) { tex = 0.; asum = 0.; }
  for (int o = 0; o < 6; o++) {
    if (fr * cold <= .01) break;
    float amp = o == 0 ? .14 : (o == 1 ? .22 : .3 * pow(.82, float(o - 2)));
    float fade = 1. - smoothstep(.18, .42, f * uMpp);
    tex += amp * mix(.5, vnoise(w * f + float(o) * 7.31), fade);
    asum += amp;
    f *= 2.7;
  }
  tex /= asum;
  // al peu de les parets (on mai hi ha tocat el sol) n'hi ha més
  float foot = smoothstep(.05, .5, fx.b) * (bld ? 0. : 1.);
  float cover = clamp(fr * cold * (.5 + 1.1 * (tex - .5) + .62 + .25 * foot) * uP[0], 0., 1.);
  // cobertes: un pla de gebre força uniforme (la teula hi treu el cap pels cavallons)
  if (roofP) cover = clamp(fr * cold * (.9 + .5 * (tex - .5)) * uP[0], 0., 1.);
  // capçades (pins i alzines): només una pols de gebre platejada, el verd fosc continua manant
  if (id == 64) cover = fr * cold * (.12 + .3 * tex) * (.5 + .5 * smoothstep(5., 14., hObj)) * uP[0];
  // sota bosc dens el sòl no es veu: el mateix criteri
  else if (fx.r > .6 && !bld) cover = min(cover, fr * cold * (.15 + .3 * tex) * uP[0]);

  // la gebre s'il·lumina amb la llum de l'escena: cel blau a l'ombra, sol càlid on n'hi arriba una mica
  float ao = mix(1., .8, smoothstep(.0, 1., fx.b) * (bld ? 0. : 1.));
  vec3 skyW = mix(vec3(lumOf(AMBL)), AMBL, .5) * 1.7;   // el gel retorna el cel, però blanquejat
  vec3 Lfrost = pow(uC[0], vec3(2.2)) * .86 * (skyW * ao + SUNL * tanE / sqrt(1. + tanE * tanE) * sunE);
  // el gel no amaga del tot la forma: conserva una mica del valor del que cobreix
  Lfrost *= (.7 + .3 * clamp(lumOf(L) / max(lumOf(AMBL) * .3, 1e-3), 0., 1.6)) * (.9 + .2 * tex);

  // ---- desglaç: al sol, tot és humit; just on l'ombra s'ha retirat, xop ----
  float wetable = clamp(fr * 1.2, 0., 1.) * (isWater(id) ? 0. : 1.);
  float r0 = max(6., uMpp * 1.5);
  float prevB = textureLod(tInfo, uvOfW(w + sunD * r0), clamp(log2(r0 / uMpp), 0., 8.)).b;
  float fresh = litR * smoothstep(.1, .7, 1. - prevB) * (bld ? .3 : 1.);                    // fa poc era a l'ombra
  float wet = clamp(litR * (.55 + .45 * fresh) * (1. - cover), 0., 1.) * wetable * uP[1];
  if (id == 40 || id == 44) wet = max(wet, litR * fresh * .7 * uP[1]);   // l'aigua de fusió corre per l'asfalt
  vec3 Lw = L * mix(vec3(1.), vec3(.6, .64, .67), wet);                // mullat: més fosc
  float Yw = lumOf(Lw);
  Lw = mix(vec3(Yw), Lw, 1. + .12 * wet * (gw > .5 || id == 80 ? 1. : .4)); // i una mica més saturat

  vec3 C = mix(Lw, Lfrost, cover);

  // ---- to: ombra glaçada, sol càlid ----
  vec3 cold3 = uC[2] / dot(uC[2], vec3(1. / 3.));
  vec3 warm3 = uC[3] / dot(uC[3], vec3(1. / 3.));
  float shade = 1. - litR;
  bool pav = isPaved(id) || id == 38 || id == 39;
  float kc = (pav || bld ? .1 : .2) * uP[4];
  C *= mix(vec3(1.), mix(vec3(1.), cold3, kc), shade * (1. - cover * .8));
  C *= mix(vec3(1.), mix(vec3(1.), warm3, .26 * uP[5]), litR * (1. - cover));
  // l'ombra mai és fang: el cel l'omple
  C += AMBL * .012 * shade;

  vec3 c = tone(C);

  // ---- baf: alè tènue que s'enlaira del que es desglaça al sol (de prop, deriva lenta amb el vent) ----
  // flocs allargats en la direcció del vent, grans i suaus: només aclareixen, mai taquen
  float nearS = 1. - smoothstep(.9, 3.5, uMpp);
  if (nearS > 0. && wet > .05 && !bld) {
    vec2 wind = normalize(vec2(.8, -.35));
    vec2 q = w - wind * uTime * .6;
    vec2 qa = vec2(dot(q, wind) * .07, dot(q, vec2(-wind.y, wind.x)) * .2);
    float s = vnoise(qa) * .6 + vnoise(qa * 2.3 + 5.1) * .4;
    float stm = smoothstep(.5, .95, s) * wet * (.4 + .6 * fresh) * nearS;
    c += (uC[1] - c) * stm * .14 * uP[2];
  }

  // ---- gradat d'aire de vidre: negres freds, altes llums netes ----
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, .99, 1.04), c * vec3(1.02, 1., .975), smoothstep(.25, .8, L0));
  float mx = max(c.r, max(c.g, c.b));
  if (mx > .86) c *= (.86 + .13 * (1. - exp(-(mx - .86) / .13))) / mx;
  return c;
}`,
  },
};
