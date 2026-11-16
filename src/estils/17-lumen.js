// Lumen: Sant Cugat com un fotograma d'un motor de joc de nova generació (Unreal Engine 5, Lumen).
// Escena: sol de mig matí, blanc càlid, des del sud-sud-oest; cel net que tenyeix poc les ombres.
// La passada pròpia fa el que fa Lumen: les ombres no són mai negres ni grises, s'omplen amb la llum
// que rebota de les superfícies assolellades del voltant, i agafen el seu color (teula, pedra, gespa).
//  · rebot de llum (GI) acolorit: anell de mostres del render al voltant + densitat de sol (mipmap de l'info),
//  · AO de contacte nítid al peu de les façanes i AO gran de carrer estret,
//  · micro-detall de prop: teules peça a peça, terrats de grava i membrana, plaques solars, panots,
//    asfalt amb àrid, gespa amb segues, capçades amb fulla i vora de llum,
//  · aigua amb reflex de cel i espurnes de sol, ombra del relleu omplerta de rebot (Collserola),
//  · halo suau de les altes llums i corba de to fílmica neta.
export default {
  id: 'lumen',
  name: 'Lumen',
  sub: 'Llum que rebota a les ombres, com en un joc de nova generació',
  ui: 'light',
  bg: '#e6e4dc',
  sun: [208, 40, '#fff5e8', 1.7],
  amb: ['#afbfd8', 0.64],
  shadow: 0.95,
  cls: {
    base: '#b3b0a2',
    field: '#c6bd9a',
    grass: '#748d5f',
    scrub: '#77845c',
    bare: '#c4bca5',
    forest: '#4f6c42',
    res: '#aaab9d',
    ind: '#c6c3b8',
    edu: '#bdb8a6',
    cem: '#9aa784',
    golf: '#6f905a',
    park: '#6f8c5a',
    sport: '#c3bea6',
    track: '#c39a82',
    water: '#5f9ea6'
  },
  under: '#344e30',
  grain: 0.6,
  hill: 1.45,
  ao: 0.95,
  tree: { on: 1, a: '#203a26', b: '#4d7340', c: '#8fab6a', flat: 0, shadow: 1, scale: 1.0 },
  roles: {
    road: '#6f7377',
    sidewalk: '#cfccc6',
    marking: '#f4f2ec',
    parking: '#7f8285',
    pool: '#47a9b5',
    poolrim: '#e4ddcf',
    path: '#cdc4ae',
    footway: '#d3cfc6',
    cycleway: '#bf9783',
    track: '#c9bea3',
    plaza: '#d3cfc7',
    rail: '#9c968b',
    railtrack: '#5e5a54',
    water: '#5f9fa8',
    pitch: '#6e9a55',
    pitchhard: '#8ea8bc',
    pitchclay: '#c99a7f'
  },
  roof: ['#b48a7b', '#d3d1cb', '#dfddd8', '#c9ced2', '#e3e1dc'],
  roofVar: 0.08,
  wall: '#e4d8c4',
  wallMix: 0.22,
  // uC[0] cel a l'ombra · uC[1] rebot càlid · uC[2] llum del sol · uC[3] plaques · uC[4] reflex de cel a l'aigua · uC[5] halo
  colors: ['#b9c8e0', '#ffd9b0', '#fffcf7', '#18222f', '#cfe6f0', '#ffe9cc'],
  // uP[0] rebot GI · uP[1] AO · uP[2] micro-detall · uP[3] plaques · uP[4] ombra del relleu · uP[5] halo · uP[6] nitidesa · uP[7] aigua
  params: [1.0, 0.6, 1.0, 1.0, 0.7, 0.35, 0.5, 1.0],
  post: { exposure: 0.88, contrast: 0.38, sat: 1.02, vignette: 0.14 },
  mode: {
    color: true, info: true,
    glsl: /* glsl */ `
vec3 lin2(vec3 c) { return pow(c, vec3(2.2)); }
vec3 run(vec2 uv, vec2 w) {
  vec3 lin = texture2D(tColor, uv).rgb;
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  bool bld = isBuild(id);
  bool roofC = id >= 80 && id <= 84;
  bool tree = isTree(id);
  float hq = floor(inf.g * 255. + .5);
  float hObj = inf.g * 100.;
  float lit = inf.b;
  if (!bld) lit = mix(lit, textureLod(tInfo, uv, 1.).b, .4);
  float shade = 1. - lit;
  vec2 px = 1. / uRes;

  // ================= GI de Lumen: rebot acolorit de l'entorn assolellat =================
  // radi del rebot: ~10 m al món, però almenys 3 px i com a molt 36 px. Dos anells esglaonats (8 mostres)
  float rPx = clamp(10. / uMpp, 3., 36.);
  vec3 nb = vec3(0.);
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 1.5708 + .3;
    nb += texture2D(tColor, uv + vec2(cos(a), sin(a)) * rPx * px).rgb;
    nb += texture2D(tColor, uv + vec2(cos(a + .785), sin(a + .785)) * rPx * .5 * px).rgb;
  }
  nb /= 8.;
  float around1 = textureLod(tInfo, uv, clamp(log2(4. / uMpp), 0., 6.)).b;   // llum a tocar (vora de l'ombra)
  float around = textureLod(tInfo, uv, clamp(log2(rPx * 1.6), 1., 6.)).b;   // llum del barri
  vec3 warm = lin2(uC[1]); warm /= max(lumOf(warm), 1e-3);
  vec3 sky = lin2(uC[0]); sky /= max(lumOf(sky), 1e-3);
  // ombra oberta: to de cel net; a prop de superfícies al sol, la llum que hi rebota amb el seu color
  lin *= mix(vec3(1.), sky * 1.06, shade * .5 * (1. - around) * uP[0]);
  vec3 add = lin * clamp(nb, 0., 3.) * mix(vec3(1.), warm, .4);
  float gi = (around1 * .9 + around * .7) * 1.4 * mix(1., .6, smoothstep(2., 8., uMpp));
  lin += add * shade * uP[0] * gi;

  // ================= AO =================
  if (!bld) {
    float lodC = clamp(log2(max(3. / uMpp, 1.)), 0., 5.);
    float dens = textureLod(tInfo, uv, lodC).a;
    float densW = textureLod(tInfo, uv, lodC + 2.5).a;
    float near = 1. - smoothstep(1.5, 7., uMpp);
    float ao = clamp(dens * 1.7, 0., 1.) * near + clamp(densW * 1.2 - .2, 0., 1.) * .35 * (1. - smoothstep(4., 12., uMpp));
    lin *= 1. - uP[1] * ao * .42;
  }

  // ================= micro-detall (tot ancorat al món) =================
  float D = uP[2];
  // teules: filades, peces i taques de pàtina
  if (id == 80 && uMpp < 3.5) {
    float rr = h12(vec2(hq, 7.1) + floor(w / 36.) * .21);
    float m = vnoise(w * .45 + rr * 13.) * .55 + vnoise(w * 1.9) * .3 + vnoise(w * 6.) * .15;
    float fT = 1. - smoothstep(.1, .5, uMpp);
    vec2 tq = w * vec2(3.4, 2.6);
    tq.x += step(.5, fract(tq.y * .5)) * .5;
    float t = h12(floor(tq) + hq) - .5;
    float row = mix(.8, 1., smoothstep(.0, .3, fract(tq.y)));
    float gutter = mix(.92, 1.06, smoothstep(.1, .5, abs(fract(tq.x) - .5)));
    vec3 tint = mix(vec3(1.05, .98, .93), vec3(.96, .98, 1.0), rr);
    lin *= tint * (1. + (m - .5) * .22 * D) * mix(1., (1. + t * .16) * row * gutter, fT * D);
  }
  // terrats: grava, membrana, juntes de rajola i taques
  if ((id == 81 || id == 82 || id == 84) && uMpp < 4. && D > 0.) {
    float fade = 1. - smoothstep(.6, 4., uMpp);
    float fine = 1. - smoothstep(.1, .45, uMpp);
    float n = vnoise(w * .28 + hq) * .45 + vnoise(w * 1.7) * .3 + (h12(floor(w * 6.)) - .5) * .3 * fine;
    float zone = h12(floor(w / 9.) + hq * .7);
    vec3 tintR = zone > .7 ? vec3(.97, .99, 1.02) : zone < .2 ? vec3(1.03, 1., .96) : vec3(1.);
    vec2 tl = fract(w / .6);
    float joint = mix(1., .93, (1. - smoothstep(.0, .06, min(tl.x, tl.y))) * fine * step(.5, zone));
    lin *= mix(vec3(1.), tintR * (1. + (n - .5) * .14) * joint, fade * D);
  }
  // plaques solars sobre alguns terrats (ciutat solarpunk)
  if ((id == 81 || id == 82) && uMpp < 1.8 && uP[3] > 0.) {
    float has = step(.86, h12(floor(w / 48.) * .17 + hq * .41));
    vec2 inB = fract(w / 10.);
    float inside = step(.14, inB.x) * step(inB.x, .86) * step(.2, inB.y) * step(inB.y, .8);
    if (has * inside > 0.) {
      float roofAll = float(isBuild(idOf(infoAt(w + vec2(5., 0.)))) && isBuild(idOf(infoAt(w - vec2(5., 0.))))
                         && isBuild(idOf(infoAt(w + vec2(0., 5.)))) && isBuild(idOf(infoAt(w - vec2(0., 5.)))));
      if (roofAll > 0.) {
        vec2 cell = fract(w * vec2(1. / 1.05, 1. / 1.75));
        vec2 sub = fract(w * vec2(1. / .175, 1. / .175));
        float fade = 1. - smoothstep(.4, 1.6, uMpp);
        float fine = 1. - smoothstep(.06, .2, uMpp);
        float gap = smoothstep(.0, .05, cell.x) * smoothstep(1., .95, cell.x) * smoothstep(.0, .05, cell.y) * smoothstep(1., .95, cell.y);
        float cellL = mix(1., .82, fine * (1. - smoothstep(.0, .08, min(sub.x, sub.y))));
        vec3 pc = lin2(uC[3]);
        vec3 panel = pc * (1. + .9 * cell.y) * cellL + vec3(.05, .07, .1) * smoothstep(.5, 1., cell.y);
        vec3 frame = vec3(.42, .43, .45);
        lin = mix(lin, mix(frame, panel, mix(.88, gap, fade)) * (.55 + .45 * lit) * 1.6, uP[3]);
      }
    }
  }
  // voreres i places: panot i llambordes
  if ((id == 37 || id == 50 || id == 35) && uMpp < 1.2 && D > 0.) {
    float fade = 1. - smoothstep(.15, 1.2, uMpp);
    vec2 g = fract(w / .4);
    float j = 1. - (1. - smoothstep(.0, .07, min(g.x, g.y))) * (1. - smoothstep(.08, .25, uMpp)) * .1;
    float n = vnoise(w * .8) * .5 + vnoise(w * 3.1) * .5;
    lin *= mix(1., j * (1. + (n - .5) * .1), fade * D);
  }
  // asfalt: àrid fi, pedaços, rodades
  if ((id == 40 || id == 44) && uMpp < 2. && D > 0.) {
    float fade = 1. - smoothstep(.3, 2., uMpp);
    float n = vnoise(w * .12) * .4 + vnoise(w * .9) * .3 + (h12(floor(w * 9.)) - .5) * .5 * (1. - smoothstep(.06, .2, uMpp));
    lin *= mix(1., 1. + (n - .4) * .14, fade * D);
  }
  // verd: segues, clapes i textura de gespa
  if ((isGreenGround(id) || id == 2) && D > 0.) {
    float m = vnoise(w / 30.) * .5 + vnoise(w / 7.) * .3 + vnoise(w * .9) * .2 * (1. - smoothstep(.3, 1.5, uMpp));
    lin *= mix(vec3(.92, .96, .95), vec3(1.05, 1.04, .97), m);
    if ((id == 12 || id == 46 || id == 3 || id == 11) && uMpp < 1.2) {
      float s = step(.5, fract(w.x / 4.5));
      lin *= 1. + (s - .5) * .06 * (1. - smoothstep(.4, 1.2, uMpp));
    }
    if (uMpp < .5) lin *= 1. + (h12(floor(w * 14.)) - .5) * .1 * (1. - smoothstep(.12, .5, uMpp));
  }
  // capçades: fulla, grumolls i vora de llum cap al sol
  if (tree) {
    vec2 sd = normalize(uLight + 1e-5) * vec2(1., -1.);
    float leaf = vnoise(w * .9) * .5 + vnoise(w * 2.6) * .3 + vnoise(w * 7.) * .2 * (1. - smoothstep(.15, .8, uMpp));
    lin *= mix(vec3(.82, .9, .86), vec3(1.12, 1.1, .94), leaf * D + (1. - D) * .5);
    float rim = vnoise((w - sd * 1.2) * .9) - vnoise(w * .9);
    lin *= 1. + clamp(rim, 0., 1.) * .5 * lit * (1. - smoothstep(.3, 1.5, uMpp));
    // la variació d'espècie per arbre (verd groguenc, verd blau)
    float sp = h12(floor(w / 7.) + 3.1);
    lin *= sp > .8 ? vec3(1.06, 1.05, .9) : sp < .2 ? vec3(.92, .99, 1.02) : vec3(1.);
  }

  // ---- bisell: vora de coberta cap al sol ----
  if (roofC && uMpp < 1.) {
    vec2 sd = normalize(uLight + 1e-5) * vec2(1., -1.);
    bool edgeS = !isBuild(idOf(infoAt(w + sd * max(uMpp, .3) * 1.5)));
    if (edgeS) lin *= 1. + .35 * (1. - smoothstep(.4, 1., uMpp)) * lit;
  }

  // ================= aigua: cel reflectit i espurnes de sol =================
  if (isWater(id) && uP[7] > 0.) {
    vec3 skyR = lin2(uC[4]);
    float fres = .25 + .2 * vnoise(w * .08);
    float rip = vnoise(w * 1.3 + vec2(0., 3.)) * .6 + vnoise(w * 4.1) * .4;
    lin = mix(lin, skyR * (.6 + .4 * lit), fres * uP[7]);
    float glint = smoothstep(.86, .97, rip) * lit * (1. - smoothstep(.2, 1.5, uMpp));
    lin += vec3(1., .96, .88) * glint * .35 * uP[7];
    // vora més fosca (profunditat al revés a les piscines: blau més intens al centre)
    if (id == 43) lin *= mix(1., 1.08, smoothstep(.0, .5, vnoise(w * .2)));
  }

  // ================= ombra del relleu, omplerta de rebot =================
  if (uP[4] > 0. && uMpp > 1.5) {
    float rs = reliefShadow(w, elevAt(w) + hObj);
    float k = uP[4] * smoothstep(1.5, 4., uMpp);
    vec3 rsF = mix(sky * .55, vec3(1.), rs);
    rsF = mix(rsF, rsF * mix(vec3(1.), warm, .25), 1. - rs);     // les valls a l'ombra també reben rebot càlid
    lin *= mix(vec3(1.), rsF, k);
  }

  // sol net
  lin *= mix(vec3(1.), lin2(uC[2]), lit);

  vec3 c = tone(lin);

  // ---- nitidesa (només de prop: micro-contrast de motor de joc) ----
  if (uP[6] > 0.) {
    vec3 n = colorUV(uv + vec2(px.x, 0.)) + colorUV(uv - vec2(px.x, 0.)) + colorUV(uv + vec2(0., px.y)) + colorUV(uv - vec2(0., px.y));
    c += clamp(colorUV(uv) - n * .25, -.05, .05) * uP[6] * (1. - smoothstep(1.2, 4., uMpp));
  }

  // ---- halo de les altes llums (bloom suau de les cobertes al sol) ----
  if (uP[5] > 0.) {
    float bl = textureLod(tInfo, uv, 5.).b * textureLod(tInfo, uv, 5.).a;
    c += lin2(uC[5]) * bl * uP[5] * .12;
  }

  // ---- gradat fílmic: blancs nets, negres oberts, lleuger split càlid/fresc ----
  float L = lumOf(c);
  c = mix(vec3(L), c, uSat);
  c = mix(c * vec3(.98, 1., 1.025), c * vec3(1.01, 1.003, .99), smoothstep(.25, .8, L));
  c = c * .965 + .02;
  c = c / (1. + max(c - .9, 0.) * 1.6);
  return c;
}`,
  },
};
