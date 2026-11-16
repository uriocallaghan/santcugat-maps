// Pluja de nit: acaba de ploure i la ciutat és un mirall fosc.
// Cel tapat, sense lluna: l'escena és només la llum difusa d'un cel de nit blau-verd. A sobre, la llum dels
// fanals REALS (posicions de les dades): bassals de llum al terra i, a l'asfalt mullat, el reflex de cada
// capçal, desplaçat i estirat cap al punt sota la càmera, tal com el veuria un mirall rugós vist des de dalt.
// Barreja de vapor de sodi càlid i LED fred per barris (com quan s'han anat renovant per zones),
// halos suaus a l'aire humit, finestres enceses discretes i bassals que reflecteixen el resplendor del cel urbà.
// Tot filtrat per la mida del píxel: res no parpelleja quan la càmera es mou.
export default {
  id: 'pluja-nit',
  name: 'Pluja de nit',
  sub: 'L\'asfalt mullat fa de mirall als fanals de sodi i de LED',
  ui: 'dark',
  bg: '#070d12',
  // cel tapat: llum difusa i alta, sense ombres marcades
  sun: [200, 62, '#9fb4c8', 0.32],
  amb: ['#3f6470', 0.5],
  shadow: 0.35,
  clouds: 0,
  cls: {
    base: '#8a8a78',
    field: '#8e8e70',
    grass: '#6e8a5e',
    scrub: '#66785a',
    bare: '#8c8878',
    forest: '#46624a',
    res: '#858d76',
    ind: '#9a9894',
    edu: '#9a9484',
    cem: '#7b8770',
    golf: '#6c8c5e',
    park: '#6a885c',
    sport: '#96948a',
    track: '#9a7a6c',
    water: '#2f5866'
  },
  under: '#25362a',
  grain: 0.35,
  hill: 1.25,
  ao: 0.8,
  tree: { on: 1, a: '#1d3326', b: '#36523c', c: '#58745a', flat: 0, shadow: 1, scale: 1 },
  roles: {
    road: '#4a4f56',
    sidewalk: '#8f8a82',
    marking: '#d6d3cc',
    parking: '#52575e',
    plaza: '#9a9184',
    path: '#9c9078',
    footway: '#a39886',
    cycleway: '#8a6258',
    track: '#958a72',
    rail: '#5a5752',
    railtrack: '#33312e',
    water: '#25505e',
    pool: '#3a909f',
    poolrim: '#c8c2b6',
    pitch: '#5f8456',
    pitchhard: '#5f7a8e',
    pitchclay: '#9a7462',
    pitchline: '#e0ded6',
    parkingdirt: '#958a74'
  },
  roof: ['#a07a66', '#a6a198', '#b2ada4', '#9a9ea2', '#b0aaa0'],
  roofVar: 0.12,
  wall: '#8c8276',
  wallMix: 0.25,
  colors: [
    '#ff9a45', // 0 vapor de sodi (2100 K)
    '#e4ecff', // 1 LED (4000 K)
    '#0c2830', // 2 nit blau-verda de les ombres
    '#ffc684', // 3 finestres
    '#33404a', // 4 cel tapat reflectit (fora de la ciutat)
    '#4a4a48', // 5 resplendor urbana als núvols reflectida
    '#ffb46a', // 6 halo humit de la ciutat (lluny)
  ],
  // 0 força dels fanals · 1 reflexos a l'asfalt · 2 halos · 3 finestres · 4 proporció de LED · 5 nit de base · 6 bassals
  params: [1.0, 1.0, 1.0, 1.0, 0.45, 1.0, 1.0],
  post: { exposure: 1.0, contrast: 0.3, vignette: 0.3 },
  mode: {
    color: true,
    info: true,
    glsl: /* glsl */ `
// color d'un fanal segons el barri: sodi o LED per zones (camp suau ancorat al món, no per fanal)
vec3 lampTint(vec2 p) {
  float z = vnoise(p / 420. + 7.3) * .7 + vnoise(p / 130. + 1.1) * .3;
  float led = smoothstep(.62 - uP[4] * .3, .7 - uP[4] * .3, z);
  vec3 na = pow(uC[0], vec3(2.2)), le = pow(uC[1], vec3(2.2));
  return mix(na / lumOf(na), le / lumOf(le), led);
}
vec3 run(vec2 uv, vec2 w) {
  vec3 L = texture2D(tColor, uv).rgb;               // escena sota el cel tapat (lineal)
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool b = isBuild(id);
  float hM = inf.g * 100.;
  vec4 fx = texture2D(tFx, texUV(w));
  float px = uMpp;

  // teixit urbà (densitat construïda) per als halos i el cel urbà
  float bd = textureLod(tInfo, uv, max(log2(160. / px), 0.)).a;
  float bd2 = textureLod(tInfo, uv, max(log2(600. / px), 0.)).a;
  float urban = smoothstep(.01, .08, max(bd, bd2 * .9));

  // ---- base: nit blau-verda, colors apagats però no grisos ----
  float lm = lumOf(L);
  vec3 C = mix(vec3(lm), L, .65) * vec3(.5, .82, .92) * .42 * uP[5];
  C *= max(1. + (fx.g - .75) * mix(2.6, 1.2, urban), .2);   // el relleu es llegeix (0.75 = pla), més fora de la ciutat

  // albedo aproximat: el color de la superfície tal com el veu el fanal
  vec3 alb = clamp(L * 3.2, 0., 1.);
  if (isWater(id)) alb *= .3;

  // ---- què està mullat i com reflecteix ----
  bool asphalt = id == 40 || id == 44 || id == 41;
  bool paved = isPaved(id) && id != 38 && id != 39;
  float wetR = asphalt ? 1. : (id == 50 || id == 37 || id == 35 || id == 36) ? .7 : paved ? .45 : (b && hM > 0. && id != 80 && id != 90) ? .35 : 0.;
  // la pàtina d'aigua no és uniforme: trams més brillants i trams més mats, ancorats al món
  float film = .55 + .45 * smoothstep(.25, .8, vnoise(w / 7. + 2.7) * .7 + (vnoise(w / 2.3) - .5) * .3 * (1. - smoothstep(.15, .5, px)) + .15);
  // bassals (mateixa lògica que de dia: només on és pla), més mirall
  float pud = 0.;
  if (paved || id == 81 || id == 82) {
    float pla = 1. - smoothstep(.012, .05, abs(fx.g - .75));
    float o2 = 1. - smoothstep(.15, .35, px);
    float n = vnoise(w / 7.5 + 4.1) * .5 + vnoise(w / 2.9 + 1.3) * .3 + (vnoise(w / 1.1 + 6.2) - .5) * .16 * o2;
    float thr = .7 - .1 * smoothstep(.3, .8, vnoise(w / 41. + 2.)) + .08 * (1. - pla);
    float fw = fwidth(n) * 1.2 + .004;
    pud = mix(smoothstep(thr - fw, thr + fw, n), .05, smoothstep(.6, 2.2, px)) * uP[6];
  }
  float refl = clamp(wetR * film + pud, 0., 1.);

  // ---- fanals reals ----
  vec2 tanV = (w - uView.xy) * (.2309 / uView.w);    // raig de vista (FOV 26°)
  vec3 E = vec3(0.), R = vec3(0.), Hd = vec3(0.);
  float near = 1. - smoothstep(1.1, 2.2, px);
  if (uLampPx >= 2. && near > 0.) {
    float cs = uSize / uLampPx;
    ivec2 c0 = ivec2(floor(w / cs - .5)) - 1;
    float Hl = 7.5;                                  // alçada del capçal
    vec2 ax = length(tanV) > 1e-4 ? normalize(tanV) : vec2(1., 0.);
    float sAl = .9 + 5.5 * length(tanV);              // el reflex s'estira cap al nadir de la càmera
    float sAc = .55;
    float p2 = px * px * .35;
    float sP = 4.6;                                   // bassal de llum
    float nP = sP * sP / (sP * sP + p2);
    float nR = sqrt(sAl * sAl / (sAl * sAl + p2) * sAc * sAc / (sAc * sAc + p2));
    float sH = .35, nH = sH * sH / (sH * sH + p2);
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      ivec2 c = c0 + ivec2(i, j);
      if (c.x < 0 || c.y < 0 || c.x >= int(uLampPx) || c.y >= int(uLampPx)) continue;
      vec4 t = texelFetch(uLampTex, ivec2(c.x, int(uLampPx) - 1 - c.y), 0);
      if (t.b <= 0.) continue;
      vec2 lp = (vec2(c) + t.rg) * cs;
      vec3 tint = lampTint(lp) * t.b;
      // bassal de llum al terra
      vec2 d = w - lp;
      E += tint * exp(-dot(d, d) / (2. * (sP * sP + p2))) * nP;
      // reflex del capçal: el mirall el posa a lp - tanV·H, estirat al llarg del raig de vista
      vec2 dr = w - (lp - tanV * Hl);
      float da = dot(dr, ax), dc = dot(dr, vec2(-ax.y, ax.x));
      R += tint * exp(-.5 * (da * da / (sAl * sAl + p2) + dc * dc / (sAc * sAc + p2))) * nR;
      // el capçal mateix, vist en perspectiva (a lp + tanV·H)
      vec2 dh = w - (lp + tanV * Hl);
      Hd += tint * exp(-dot(dh, dh) / (2. * (sH * sH + p2))) * nH;
    }
  }
  // de lluny: la mateixa llum, mitjanada pel mipmap (no parpelleja, es fon en fils de llum)
  vec3 tintW = lampTint(w);
  float farW = 1. - near;
  if (farW > 0.) {
    float lf = uLampPx >= 2. ? lampsAt(w, 3.5, px) * 1.7 : (paved ? .45 : 0.) * urban;
    E = mix(E, tintW * lf, farW);
    R = mix(R, tintW * lf * .35, farW);
  }
  // halo a l'aire humit: ample i suau (1 lectura de mipmap)
  float hal = uLampPx >= 2. ? lampsAt(w, 6., max(px, 18.)) : bd * .6;

  // qui rep la llum dels fanals
  float recv = b ? (id == 90 ? .7 : (1. - smoothstep(2., 9., hM)) * .5 + .08) : isTree(id) ? .45 : 1.;
  float k = uP[0];
  C += E * alb * recv * k * 1.7;
  // reflexos al mullat: el color del llum, no de la superfície
  C += R * refl * k * .55 * uP[1] * (b ? .5 : 1.);
  // capçals: petits i càlids, només a prop
  C += Hd * k * .9 * near * (b && hM > 9. ? .3 : 1.);
  C += tintW * hal * .017 * uP[2] * k;

  // piscines: fosques com la resta de l'aigua a aquesta hora (l'escena ja les il·lumina com tot); només unes
  // poques tenen el focus de sota encès, tènue, decidit per zones de ~30 m ancorades al món (mai per píxel)
  if (id == 43) C += vec3(.008, .04, .045) * smoothstep(.72, .8, vnoise(w * .033 + 5.7));
  // ---- el cel reflectit als bassals i al mullat: tapat, amb la resplendor de la ciutat a sota ----
  vec3 skyG = mix(pow(uC[4], vec3(2.2)), pow(uC[5], vec3(2.2)), smoothstep(.02, .2, bd2));
  C = mix(C, C * .6 + skyG * .12, pud * .8);
  C += skyG * .05 * refl;

  // ---- finestres enceses, discretes: per plantes a les façanes ----
  float nearW = 1. - smoothstep(.5, 1.6, px);
  vec3 wc = pow(uC[3], vec3(2.2));
  if (id == 90 && nearW > 0.) {
    float fl = floor(hM / 3.1), fy = fract(hM / 3.1);
    vec2 cw = floor(w / 2.6);
    float on = step(h12(cw + fl * 7.13 + 4.4), .12 * uP[3]) * step(1., hM);
    float win = smoothstep(.22, .36, fy) * smoothstep(.84, .7, fy);
    // plantes de menys d'uns 3 px a la pantalla: la mitjana, mai el patró (espurnejaria)
    float sub = smoothstep(.12, .35, fwidth(hM) / 3.1);
    on = mix(on, .12 * uP[3], sub); win = mix(win, .45, sub);
    C += wc * on * win * (.35 + .4 * h12(cw + fl)) * .2 * nearW;
  }
  // llum d'interior que vessa als patis i voreres del peu dels edificis
  float d0 = textureLod(tInfo, uv, max(log2(5. / px), 0.)).a;
  if (!b) C += wc * alb * smoothstep(.05, .5, d0) * (1. - smoothstep(.6, .95, d0)) * .05 * uP[3] * urban;

  // ---- de lluny: la ciutat respira llum a través de l'aire humit ----
  float farG = smoothstep(1.5, 9., px);
  C += pow(uC[6], vec3(2.2)) * (bd * .03 + bd2 * bd2 * .1) * farG * k;

  C *= min(1., 1.6 / max(max(C.r, C.g), max(C.b, 1e-4)));
  vec3 c = tone(C);
  // ombres cap al blau-verd de nit, mai negre pur
  float lc = lumOf(c);
  c = mix(c, uC[2] + c * .9, .35 * (1. - smoothstep(0., .3, lc)));
  return c;
}`,
  },
};
