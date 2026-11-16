// Herba viva: tot el verd (prats, parcs, jardins i capçades) es redibuixa com una catifa contínua de fibres,
// com una foto de dron d'un aiguamoll. No és geometria real: és un pelatge que sempre té fibres de 2-6 píxels
// (octaves de mida lligada al píxel, amb fosa entre elles), ancorat al món, il·luminat pel sol de l'estil.
//  · fons de la catifa verd-blau profund, cos verd intens, puntes llima que agafen el sol;
//  · ondulacions i mates (2-20 m) que fan clapes de llum, i les capçades dels arbres com a bonys del pelatge;
//  · la vora del verd és esfilagarsada: les fibres pengen per sobre de l'aigua, camins i carrers, amb ombra a sota;
//  · l'aigua és turquesa lletosa amb remolins suaus.
// Només la vegetació real: res de jardins ni cobertes verdes inventades.
import g from './13-verd-ghibli.js';
export default {
  ...g,
  id: 'herba-viva',
  name: 'Herba viva',
  sub: 'El verd com un pelatge dens vist des d\'un dron',
  sun: [252, 32, '#ffe6b8', 1.9],
  lush: 0,
  clouds: 0.2,
  shadow: 0.9,
  colors: [
    '#16261c', // 0 fons de l'herba (ombra, verd-blau fosc)
    '#2b4426', // 1 cos fosc
    '#48642f', // 2 cos il·luminat
    '#7f9a48', // 3 fulles al sol
    '#b9c77c', // 4 vora que agafa el sol
    '#5f888a', // 5 aigua
    '#86a9a6', // 6 remolins lletosos
    '#1d3a34', // 7 herba molla (verd-blau)
  ],
  // 0 gra de fulles · 1 amplada de la vora (m) · 2 ombra de la vora · 3 saturació general
  params: [1, 1.6, 0.5, 0.86],
  post: { exposure: 1.0, contrast: 0.22, sat: 1.0, vignette: 0.22, grain: 0.035 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
vec3 sun3() { return normalize(vec3(-uShadowW.x, 1., -uShadowW.y)); }
bool vegId(int id) { return isGreen(id) || id == 2 || id == 9 || id == 10 || id == 53; }
// fulles: gra molt fi (1,5-3 px), lleugerament pentinat; dues octaves lligades al píxel amb fosa (no salta en fer zoom)
float blade1(vec2 w, float s, float sd) {
  float a = vnoise(w / 53. + sd) * 6.2832;
  vec2 d = vec2(cos(a), sin(a));
  vec2 q = vec2(dot(w, d) * .55, dot(w, vec2(-d.y, d.x))) / s + sd * 17.;
  return vnoise(q) * .72 + vnoise(q * 1.7 + 7.3) * .28;   // res per sota de ~2 px: amb el balanceig de la càmera no ha de formiguejar
}
float blades(vec2 w) {
  float ls = log2(uMpp * 4.5), lq = floor(ls), lt = ls - lq, s0 = exp2(lq);
  return mix(blade1(w, s0, mod(lq, 7.)), blade1(w, s0 * 2., mod(lq + 1., 7.)), lt);
}
// ondulació suau de la catifa (desenes de metres): només dóna degradats amplis, mai clapes
float swell(vec2 w) { return vnoise(w / 38. + 9.) * .55 + vnoise(w / 95.) * .45; }
vec3 run(vec2 uv, vec2 w) {
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  vec3 raw = texture2D(tColor, uv).rgb;
  vec3 c = tone(raw);
  float px = uMpp;
  vec3 L = sun3();
  float lit = mix(inf.b, textureLod(tInfo, uv, .8).b, .6);
  bool veg = vegId(id);

  // ---- aigua: turquesa lletosa amb remolins ----
  if (isWater(id) && id != 43) {
    vec2 q = w / 60. + vec2(vnoise(w / 35.), vnoise(w / 35. + 4.)) * 1.6;
    float sw = vnoise(q) * .6 + vnoise(q * 2.3 + 5.) * .4;
    c = mix(uC[5], uC[6], smoothstep(.4, .9, sw) * .4) * mix(.82, 1.02, lit);
  }

  // ---- vora esfilagarsada: fibres del verd veí que pengen per sobre del sòl (no dels edificis) ----
  float fw = max(uP[1], px * 2.5);
  if (!veg && !isBuild(id) && id != 43) {
    float fr = smoothstep(.3, .7, blades(w));
    vec2 off = (vec2(vnoise(w / fw * 1.3), vnoise(w / fw * 1.3 + 5.)) - .5) * 2.2 * fw;
    vec4 i2 = infoAt(w + off);
    if (vegId(idOf(i2)) && fr > .35) {
      veg = true; id = idOf(i2); inf = i2; lit = i2.b;
    } else {
      // ombra de la catifa sobre l'aigua, camins i carrers
      vec2 toSun = -normalize(uShadowW + 1e-5);
      float sh = 0.;
      for (int k = 1; k <= 2; k++) sh += vegId(idOf(infoAt(w + toSun * fw * float(k) * .9))) ? .5 : 0.;
      c *= 1. - sh * uP[2] * (isWater(id) ? .8 : .5);
    }
  }
  if (!veg) return mix(vec3(lumOf(c)), c, uP[3]);

  // ---- la catifa ----
  float lod = clamp(log2(3. / px), 0., 6.);
  float tH = infoLod(w, lod).g * 100.;
  float tX = infoLod(w + vec2(3., 0.), lod).g * 100., tZ = infoLod(w + vec2(0., 3.), lod).g * 100.;
  float m0 = swell(w), mx = swell(w + vec2(6., 0.)), mz = swell(w + vec2(0., 6.));
  // pendent suau: ondulació ampla + bonys de les capçades (molt atenuats: és una catifa, no boles)
  vec3 n = normalize(vec3(-(mx - m0) * 1.1 - (tX - tH) * .09, 1., -(mz - m0) * 1.1 - (tZ - tH) * .09));
  float lam = clamp(dot(n, L) / max(L.y, .2), 0., 1.6);     // 1 = pla al sol
  float hs = texture2D(tFx, texUV(w)).g;                      // ombrejat real del relleu
  // vora: cap al sol sense verd = marge que agafa la llum; d'esquena al sol = marge a l'ombra
  vec2 toSun = -normalize(uShadowW + 1e-5);
  float rim = 0., back = 0.;
  for (int k = 1; k <= 3; k++) {
    float d = fw * (.5 + float(k) * .8);
    rim += vegId(idOf(infoAt(w + toSun * d))) ? 0. : (4. - float(k)) / 6.;
    back += vegId(idOf(infoAt(w - toSun * d))) ? 0. : (4. - float(k)) / 6.;
  }
  // to de base: degradats amplis (relleu, ondulació, sol), sense clapes
  float wet = smoothstep(.45, .8, vnoise(w / 260. + 3.) * .65 + vnoise(w / 90.) * .35);   // zones més molles i fosques
  float base = lit * (.34 + .46 * lam) * (.18 + 1.25 * hs) + .1;
  base *= 1. - wet * .2;
  base = base * (1. - back * .4) + rim * lit * .45;
  vec3 col = mix(uC[0], uC[1], smoothstep(.05, .35, base));
  col = mix(col, uC[2], smoothstep(.28, 1.1, base));
  col = mix(col, uC[3], smoothstep(1., 1.6, base) * .5);
  col = mix(col, uC[7], wet * .35 * (1. - rim));
  // fulles: punts fins de llum sobre el to de base; més presents al sol i al marge
  float b = blades(w);
  float tipA = smoothstep(.48, .78, b) * (.22 + .62 * lit * lam + rim * .6) * uP[0];
  col = mix(col, mix(uC[3], uC[4], clamp(rim * 1.2 + (lam - 1.) * .6, 0., 1.)), clamp(tipA, 0., 1.));
  col *= 1. - smoothstep(.52, .22, b) * .38 * uP[0];           // entre fulles, fosc
  // capçades: una mica més fosques i fredes
  if (isTree(id)) col *= vec3(.93, .97, 1.);
  col += uC[1] * .1 * (1. - lit);                            // l'ombra s'omple de cel, mai negra
  col = mix(vec3(lumOf(col)), col, uP[3]);
  return col;
}`,
  },
};
