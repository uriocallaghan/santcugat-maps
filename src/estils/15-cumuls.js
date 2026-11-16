// Cúmuls: cel de quatre capes translúcides que es transformen lentament, cadascuna a la seva altura (paral·laxi pròpia):
//   serrells esfilagarsats (~630 m) · cúmuls (900–1600 m) · vel mitjà (2300 m) · cirrus (3800 m).
// Motor (forma a baixa resolució + erosió amb detall, com als jocs), pensat per anar ràpid i ocupar poc:
//  · field: textura de 256² (192² al mòbil) que cobreix la vista amb marge, recalculada a cada fotograma.
//    R forma dels cúmuls, G llum cap al sol, B vel, A cirrus. Soroll 3D amb el temps com a tercera dimensió:
//    les formes es transformen al seu lloc (les octaves petites més de pressa), no només llisquen.
//  · run: per píxel, només lectures de textura. Cúmuls: N mostres amb jitter al llarg del raig (l'antiparpelleig
//    les fon), cadascuna amb 1 lectura del camp i 1 de detall; les columnes buides surten amb 1 sola lectura.
//    Serrells, vel i cirrus: 2 lectures cadascun. El detall (128², 4 canals independents) també es transforma:
//    els pesos dels canals giren lentament amb una fase diferent a cada lloc.
//  Memòria total: ~340 KB de GPU. Cap dada a la CPU.
import { MOBILE } from '../shaders.js';
const N = MOBILE ? 4 : 6;
// capa alta de cirrus: altura (m) i vent propi (més ràpid i en una altra direcció que els cúmuls)
const CIR = `
#define CIR_H 3800.
#define VEIL_H 2300.
#define CIR_WIND (uCloudOff * vec2(.4, -.12) + vec2(uTime * 6., uTime * -1.5))
`;

export default {
  id: 'cumuls',
  name: 'Cúmuls',
  sub: 'Núvols que creixen, canvien i es desfan per sobre del Vallès',
  ui: 'light',
  animate: true,
  clouds: 0, // les ombres dels núvols les fa aquest estil
  bg: '#e4e8e7',
  sun: [236, 34, '#fff3e2', 1.75],
  amb: ['#8eaad8', 0.5],
  shadow: 1,
  cls: {
    base: '#cbc3a2', field: '#d9c58e', grass: '#7f9550', scrub: '#7f8a52', bare: '#d6c9a6', forest: '#4d6a34',
    res: '#c6c0a6', ind: '#c9c6bc', edu: '#cbc3a6', cem: '#a9ae86', golf: '#78a052', park: '#76944c',
    sport: '#bcb9a0', track: '#c08a6c', water: '#45879a',
  },
  under: '#4f6636',
  grain: 0.5, hill: 1, ao: 0.8,
  tree: { on: 1, a: '#1a2f1c', b: '#3d5e2b', c: '#7a9a4c', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#5e6064', sidewalk: '#d2cec4', marking: '#e8e7e2', parking: '#8f8f8b', pool: '#43a5b3', poolrim: '#e3dccd',
    path: '#d7c8a5', footway: '#dbd3c2', track: '#cbb88e', plaza: '#d6d0c3', rail: '#77716a', railtrack: '#47443f',
    water: '#3d7e90', pitch: '#5f8d45', pitchhard: '#b0644f', pitchclay: '#c48a60',
  },
  roof: ['#a97c66', '#cdc6b9', '#d9d3c8', '#b7babc', '#d3cec4'],
  roofVar: 0.08, wall: '#d8c8ae', wallMix: 0.15,
  // uC[0] tint de l'ombra al terra (cel) · uC[1] tint del sol · uC[2] núvol al sol · uC[3] núvol a l'ombra · uC[4] llum del cel (vels prims)
  colors: ['#6f93cc', '#fff5e6', '#ffffff', '#9aa6ba', '#d4dfec'],
  // uP[0] mida de cel·la (m) · uP[1] llindar (més alt = menys núvols) · uP[2] base (m) · uP[3] gruix (m)
  // uP[4] opacitat de l'ombra al terra · uP[5] mida de la tessel·la de detall (m) · uP[6] velocitat d'evolució · uP[7] llavor
  params: [1800, 0.585, 900, 700, 0.8, 1700, 0.006, 17.],
  post: { exposure: 1.0, contrast: 0.3, sat: 1.0, vignette: 0.12 },
  mode: {
    color: true, info: true,
    fieldMargin: 2600, // la llum i les ombres miren ~2,5 km cap al sol
    // ---- camp (baixa resolució): R forma dels cúmuls, G profunditat òptica cap al sol, B vel mitjà (i deformació del detall), A cirrus
    field: /* glsl */ `${CIR}
// soroll de valor 3D: la tercera dimensió és el temps. Les formes es transformen al seu lloc (no només llisquen).
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  vec2 o = vec2(37.1, 17.3);
  float a = mix(mix(h12(i.xy + o * i.z), h12(i.xy + vec2(1, 0) + o * i.z), f.x), mix(h12(i.xy + vec2(0, 1) + o * i.z), h12(i.xy + vec2(1, 1) + o * i.z), f.x), f.y);
  float b = mix(mix(h12(i.xy + o * (i.z + 1.)), h12(i.xy + vec2(1, 0) + o * (i.z + 1.)), f.x), mix(h12(i.xy + vec2(0, 1) + o * (i.z + 1.)), h12(i.xy + vec2(1, 1) + o * (i.z + 1.)), f.x), f.y);
  return mix(a, b, f.z);
}
// fbm que evoluciona: cada octava avança en el temps 1,9 vegades més de pressa que l'anterior
// (els lòbuls petits bullen, la massa canvia molt lentament)
float fbm3(vec2 p, float t, int n) {
  vec3 q = vec3(p, t);
  float s = 0., a = .5;
  for (int i = 0; i < 4; i++) {
    if (i >= n) break;
    s += a * n3(q);
    q = vec3(mat2(1.6, -1.2, 1.2, 1.6) * q.xy + 11.7, q.z * 1.9 + 3.1);
    a *= .5;
  }
  return s;
}
float shape(vec2 c, float t) {
  vec2 p = (c - uCloudOff * .15) / uP[0];
  p = mat2(.93, .37, -.37, .93) * p * vec2(.85, 1.08) + uP[7];
  vec2 q = vec2(fbm3(p * .5, t * .6, 2), fbm3(p * .5 + 4.1, t * .6 + 7., 2)) - .375;
  float mac = (n3(vec3(p * .18 + 3.3, t * .3)) - .5) * .22;   // on en neixen i on es desfan
  return fbm3(p + q * .85, t, 4) + mac + .03;
}
vec4 field(vec2 w) {
  float t = uTime * uP[6], th = uP[3];
  vec2 L = -uShadowW;
  float od = max(shape(w + L * th * .3, t) - uP[1], 0.) + max(shape(w + L * th * .7, t) - uP[1], 0.) * .8
           + max(shape(w + L * th * 1.3, t) - uP[1], 0.) * .6;
  // B: vel mitjà (grans làmines que apareixen i es fonen) — també torça el detall perquè no es repeteixi
  float ve = n3(vec3((w - uCloudOff * .2) / 3800. + 5.7, t * .5)) * .7 + n3(vec3((w - uCloudOff * .2) / 1500., t * .9 + 2.)) * .3;
  // A: cirrus (capa alta, amb vent propi): grans bandes, la majoria del cel net
  vec2 pc = (w - CIR_WIND) / 5200.;
  pc = mat2(.8, .6, -.6, .8) * pc * vec2(.45, 1.4);
  float ci = smoothstep(.5, .78, n3(vec3(pc + 3., t * .25)) * .7 + n3(vec3(pc * 2.3 + 9., t * .5)) * .3);
  return vec4(shape(w, t), clamp(od * 1.6, 0., 1.), ve, ci);
}`,
    glsl: /* glsl */ `${CIR}
vec3 toLin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); }
// coordenades de detall: es mouen amb el vent i llisquen lentament respecte a la forma
vec2 dUV(vec2 c, vec4 f) { float t = uTime * uP[6]; return (c - uCloudOff * .15) / uP[5] + vec2(t * .35, -t * .22) + (f.b - .5) * vec2(.2, -.15); }
// el detall també es transforma: els tres canals de bombolles són sorolls independents i els pesos giren lentament,
// amb una fase diferent a cada lloc. Els lòbuls creixen i es fonen sense cap lectura més.
vec3 wts(vec4 f) { return .5 + .5 * sin(uTime * uP[6] * 5. + f.b * 9. + vec3(0., 2.09, 4.19)); }
// les bombolles es barregen amb el soroll suau (B): sense això les cel·les, totes iguals, fan un patró d'escates
float puffOf(vec4 d, vec3 k) { vec3 m = k * vec3(.6, .45, .3); return mix((d.r * m.x + d.g * m.y + d.a * m.z) / (m.x + m.y + m.z), d.b, .38); }
// densitat 0..1 a l'alçada relativa zz: envolupant suau del camp, erosionada pel detall
float densAt(float n, vec4 dt, vec3 k, float zz) {
  float need = uP[1] + .2 * zz * zz + .06 * (1. - smoothstep(0., .15, zz));
  float b = (n - need) * 3.;
  float e = b + (puffOf(dt, k) - .5) * .55 + (dt.b - .5) * .35;
  return clamp(e * 2.4, 0., 1.);
}
vec2 par(vec2 w, float z) { float h = uCamZ.z; return uView.xy + (w - uView.xy) * (h - z) / h; }   // paral·laxi: on talla el raig l'altura z
vec4 over(vec4 top, vec4 bot) { return vec4(top.rgb + bot.rgb * (1. - top.a), 1. - (1. - top.a) * (1. - bot.a)); }

// ---- capa 2: cúmuls (raymarch curt dins la capa, N mostres amb jitter)
vec4 cumulus(vec2 w) {
  float h = uCamZ.z, Hb = uP[2], th = uP[3], Ht = Hb + th;
  float vis = smoothstep(Ht * 1.15, Ht * 2.1, h);   // en baixar fins als núvols, desapareixen
  if (vis <= 0.) return vec4(0.);
  vec2 L = -uShadowW;
  // sortida ràpida: una sola lectura a mitja capa; si no hi ha res a prop, la columna és buida
  if (fieldAt(par(w, Hb + th * .5)).r < uP[1] - .3) return vec4(0.);
  float jit = fract(h12(gl_FragCoord.xy) + fract(uTime * 7.31) * 1.618);
  vec3 acc = vec3(0.); float tr = 1.;
  for (int i = 0; i < ${N}; i++) {
    float zz = 1. - (float(i) + jit) / ${N}.;
    vec2 c = par(w, Hb + zz * th);
    vec4 f = fieldAt(c);
    if (f.r < uP[1] - .2) continue;                   // cel net: ni tan sols llegeix el detall
    vec3 k = wts(f);
    vec4 dt = detailAt(dUV(c, f));
    float d = densAt(f.r, dt, k, zz);
    if (d <= .003) continue;
    // llum: profunditat òptica precalculada + el lòbul de detall que hi ha just cap al sol
    // (només per a les mostres del davant: les de darrere gairebé no es veuen i s'estalvien la lectura)
    float pd = puffOf(dt, k), ps = tr > .45 ? puffOf(detailAt(dUV(c + L * 40., f)), k) : pd;
    float sunL = exp(-f.g * 1.5 * (1.2 - .7 * zz)) * clamp(1. - (ps - pd) * 1.8, .6, 1.12);
    vec3 col = mix(uC[3], uC[2] * mix(vec3(1.), uC[1], .5), clamp(sunL, 0., 1.));
    col = mix(col, uC[4], (1. - d) * .25);            // els vels prims agafen el blau del cel
    col *= mix(.88, 1.03, zz);
    float a = 1. - exp(-d * d * 1.45);                // d²: vores de vapor transparent, cors opacs
    acc += tr * a * col;
    tr *= 1. - a;
    if (tr < .03) break;
  }
  return vec4(acc, 1. - tr) * vis;
}
// ---- capa 1 (la més baixa): serrells esfilagarsats al voltant i per sota dels cúmuls (fractus). 2 lectures.
vec4 fringe(vec2 w) {
  float z = uP[2] * .7, vis = smoothstep(z * 2.2, z * 3.6, uCamZ.z);
  if (vis <= 0.) return vec4(0.);
  vec2 c = par(w, z);
  vec4 f = fieldAt(c);
  float m = smoothstep(uP[1] - .16, uP[1] + .04, f.r);
  if (m <= .002) return vec4(0.);
  vec2 q = mat2(.6, .8, -.8, .6) * dUV(c, f) * 1.9 + 3.3;      // una altra escala i un altre gir: no coincideix amb els cúmuls
  vec4 d = detailAt(q);
  float wisp = smoothstep(.35, .85, d.b * .5 + puffOf(d, wts(f)) * .5);
  float a = m * wisp * .5;
  return vec4(mix(uC[3], uC[2], .72) * a, a) * vis;
}
// ---- capa 3: vel mitjà a VEIL_H m, làmines molt transparents que apareixen i es fonen. 2 lectures.
vec4 veil(vec2 w) {
  float vis = smoothstep(VEIL_H * 1.3, VEIL_H * 2., uCamZ.z);
  if (vis <= 0.) return vec4(0.);
  vec2 c = par(w, VEIL_H);
  vec4 f = fieldAt(c);
  float m = smoothstep(.56, .8, f.b);
  if (m <= .002) return vec4(0.);
  vec4 d = detailAt((c - uCloudOff * .2) / 3400. + vec2(uTime * uP[6] * .2, 0.));
  float a = m * (.12 + .26 * smoothstep(.3, .8, d.b * .6 + d.r * .4));
  return vec4(mix(uC[4], uC[2], .6) * a, a) * vis;
}
// ---- capa 4 (la més alta): cirrus a CIR_H m, filaments corbats amb vent propi. 2 lectures.
vec4 cirrus(vec2 w) {
  float vis = smoothstep(CIR_H * 1.3, CIR_H * 2., uCamZ.z);
  if (vis <= 0.) return vec4(0.);
  vec2 c = par(w, CIR_H);
  vec4 f = fieldAt(c);
  float m = f.a;
  if (m <= .004) return vec4(0.);
  vec2 q = mat2(.8, .6, -.6, .8) * (c - CIR_WIND) / 2600.;
  q.y += (f.b - .5) * 1.6 + (m - .5) * .5;                  // els filaments es corben
  q *= vec2(.4, 1.15);                                      // estirats en la direcció del vent
  vec4 d = detailAt(q + vec2(uTime * uP[6] * .3, 0.));
  float fib = smoothstep(.4, .9, d.b * .55 + d.r * .3 + d.g * .15);
  float a = m * fib * .36;
  return vec4(mix(uC[4], uC[2], .75) * a, a) * vis;
}
// ombra al terra: els cúmuls entre el punt i el sol, amb el mateix detall (vores subdividides), i una mica del vel
float cloudShadow(vec2 w) {
  vec2 c = w - uShadowW * (uP[2] + uP[3] * .5);
  vec4 f = fieldAt(c);
  float vs = smoothstep(.56, .8, f.b) * .18;   // el vel és gran i suau: n'hi ha prou amb la mateixa lectura
  if (f.r < uP[1] - .2) return vs;
  vec3 k = wts(f);
  vec4 dt = detailAt(dUV(c, f));
  float col = densAt(f.r, dt, k, .2) + densAt(f.r, dt, k, .5) + densAt(f.r, dt, k, .8);
  return max(1. - exp(-col * 1.1), vs);
}

vec3 run(vec2 uv, vec2 w) {
  vec3 lin = texture2D(tColor, uv).rgb;
  float lit = infoUV(uv).b;
  float cs = cloudShadow(w);
  float sunVis = 1. - uP[4] * cs;
  // fora del sol directe queda la llum del cel, blavosa. El que ja era a l'ombra gairebé no canvia.
  vec3 cool = toLin(uC[0]) / max(lumOf(toLin(uC[0])), 1e-3);
  vec3 shade = lin * mix(.92, .4, lit) * mix(vec3(1.), cool, .45 * (.4 + .6 * lit));
  vec3 sunny = lin * toLin(uC[1]) * 1.04;
  lin = mix(shade, sunny, mix(1., sunVis, lit));   // només minva on hi tocava el sol
  vec3 c = tone(lin);
  c = mix(vec3(lumOf(c)), c, uSat + .15 * cs);
  float gex = c.g - max(c.r, c.b);
  c = mix(c, vec3(lumOf(c)) * vec3(1.04, 1., .8), clamp(gex * 2., 0., .35) * smoothstep(.35, .6, lumOf(c)));
  // els núvols van per sobre de tot (també fora del terme); el cirrus, més alt, per sobre dels cúmuls
  // quatre capes, de dalt a baix: cirrus, vel, cúmuls i serrells. Cadascuna amb la seva paral·laxi.
  gOver = over(cirrus(w), over(veil(w), over(cumulus(w), fringe(w))));
  return c;
}`,
  },
};
