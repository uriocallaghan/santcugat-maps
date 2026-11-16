// Hivern clar: un matí de gener sense neu, aire net de tramuntana, sol baix (25°) del sud-sud-est.
// L'escena és el render real (ombres llargues d'edificis i capçades, AO, relleu). La passada pròpia hi afegeix:
//  · ombra del relleu (Collserola projecta la seva ombra sobre les valls amb el sol baix);
//  · capçades caducifòlies nues (plàtans i lledoners de carrer, segons el hash de cada arbre i la densitat:
//    al bosc dominen pins i alzines perennes), de color gris-bru amb branquilló fi;
//  · ombres fresques i transparents (llum blava del cel), sol pàl·lid i net, teules peça a peça de prop;
//  · gradat d'aire fred i nítid, sense vel.
export default {
  id: 'hivern-clar',
  name: 'Hivern clar',
  sub: 'Un matí net de gener: sol baix, ombres llargues i arbres nus entre pins',
  ui: 'light',
  bg: '#e3e8ec',
  sun: [158, 25, '#fff0dc', 1.55],
  amb: ['#a0b3d2', 0.76],
  shadow: 1,
  cls: {
    base: '#b8b49b',
    field: '#a4a87b',
    grass: '#7e8a62',
    scrub: '#7a8559',
    bare: '#c9bea0',
    forest: '#465a40',
    res: '#aaa991',
    ind: '#bcbbb2',
    edu: '#b9b9a0',
    cem: '#8a9676',
    golf: '#78905c',
    park: '#7a8a5e',
    sport: '#b9b9a4',
    track: '#bf8e7c',
    water: '#4e8fa0'
  },
  under: '#374b38',
  grain: 0.7,
  hill: 1.8,
  ao: 0.8,
  tree: { on: 1, a: '#1d3129', b: '#3c5940', c: '#6b8560', flat: 0, shadow: 1, scale: 1.02 },
  roles: {
    road: '#646a70',
    sidewalk: '#d7d5cd',
    marking: '#f2f2ee',
    parking: '#71777c',
    pool: '#4497a6',
    poolrim: '#e2e0da',
    path: '#d3c8ab',
    footway: '#dcd8cc',
    cycleway: '#b08a7a',
    track: '#c8bc9c',
    plaza: '#dbd7cc',
    rail: '#948f86',
    railtrack: '#57554f',
    water: '#4a92a6',
    pitch: '#64875a',
    pitchhard: '#7c9fbd',
    pitchclay: '#c39883'
  },
  roof: ['#c29a85', '#dcd9d2', '#e9e8e3', '#cfd4d8', '#e9e8e4'],
  roofVar: 0.08,
  wall: '#d8cfc0',
  wallMix: 0.2,
  // uC[0] blau de l'ombra · uC[1] llum del sol · uC[2] branquilló nu (clar) · uC[3] branquilló nu (fosc)
  // uC[4] to de pinedes · uC[5] to d'alzinars
  colors: ['#9fb9e2', '#fff8ec', '#a59f94', '#58524b', '#30493f', '#5a6136'],
  // uP[0] to fred de l'ombra · uP[1] proporció d'arbres nus · uP[2] ombra del relleu · uP[3] teules · uP[4] nitidesa
  // uP[5] barreja de pinedes i alzinars
  params: [0.12, 0.42, 0.75, 1.0, 0.45, 0.55],
  post: { exposure: 1.04, contrast: 0.3, sat: 1.0, vignette: 0.12 },
  mode: {
    color: true, info: true,
    glsl: /* glsl */ `
// mateixa disposició de capçades que el render d'arbres: dóna la llavor de cada arbre
float treeSeed(vec2 p, out float rim, out vec2 relO, out float rO) {
  float CELL = 3.3 * 1.02;
  vec2 b = floor(p / CELL - .5);
  float best = 0., sd = -1.; rim = 1.; relO = vec2(0.); rO = 1.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 hh = h22(c);
    vec2 ctr = (c + .25 + .5 * hh) * CELL;
    float seed = h12(c + 1.1);
    if (seed * .98 + .01 > texture2D(tFx, texUV(ctr)).r) continue;
    float r = CELL * (.4 + .35 * hh.x);
    vec2 rel = p - ctr;
    float q = dot(rel, rel) / (r * r);
    if (q < 1.) {
      float h = r * 2. + r * 1.3 * sqrt(1. - q);
      if (h > best) { best = h; sd = h12(c + 7.7); rim = q; relO = rel; rO = r; }
    }
  }
  return sd;
}
vec3 run(vec2 uv, vec2 w) {
  vec3 lin = texture2D(tColor, uv).rgb;
  vec4 inf = infoUV(uv);
  int id = idOf(inf);
  float lit = inf.b;
  bool bld = isBuild(id);
  bool green = isGreen(id);
  float hq = floor(inf.g * 255. + .5);
  vec4 fx = texture2D(tFx, texUV(w));

  // ---- arbres caducifolis nus: sobretot arbres de carrer i jardí (densitat baixa) ----
  if (isTree(id) && uP[1] > 0.) {
    float urban = 1. - smoothstep(.35, .8, fx.r);
    float share = uP[1] * mix(.18, 1., urban);
    float rim = .5, sd, rO = 2.;
    vec2 rel = vec2(0.);
    float bare;
    if (uMpp < 1.2) {
      sd = treeSeed(w, rim, rel, rO);
      bare = sd >= 0. && sd < share ? 1. : 0.;
    } else {
      // lluny: barreja en taques ancorades al món
      bare = smoothstep(share + .12, share - .12, vnoise(w / 9.)) * .85;
    }
    // perennes: taques de pineda (verd blavós) i d'alzinar (verd oliva fosc), ancorades al món
    if (uP[5] > 0.) {
      float pm = smoothstep(.3, .7, vnoise(w / 70.) * .7 + vnoise(w / 17.) * .3);
      vec3 tt = mix(pow(uC[5], vec3(2.2)), pow(uC[4], vec3(2.2)), pm);
      tt /= max(lumOf(tt), 1e-3);
      lin = mix(lin, lin * tt, uP[5]);
    }
    if (bare > 0.) {
      vec3 dk = pow(uC[3], vec3(2.2)), lt = pow(uC[2], vec3(2.2));
      float tw = vnoise(w * 3.1) * .55 + vnoise(w * 7.3) * .45;
      float br = smoothstep(.3, .75, tw);
      if (uMpp < 1.2) {
        // branques radials que es ramifiquen cap a fora, i branquilló fi a la perifèria
        float ang = atan(rel.y, rel.x);
        float rr = length(rel) / rO;
        float wob = vnoise(vec2(rr * 6., sd * 50.)) * 1.6;
        float b1 = abs(sin(ang * (5. + floor(sd * 4.)) + wob + rr * 2.));
        float b2 = abs(sin(ang * 13. + wob * 2.3 + rr * 7.));
        float fw = max(uMpp / rO * 6., .08);
        float lines = max(1. - smoothstep(.0, .18 + fw, b1) , (1. - smoothstep(.0, .25 + fw, b2)) * smoothstep(.25, .7, rr) * .8);
        br = mix(br * .5, 1., lines * (1. - smoothstep(.2, 1., uMpp)));
        br *= 1. - .35 * smoothstep(.6, 1., rr) * (1. - tw);
      }
      vec3 twig = mix(dk, lt, br);
      float sunK = .38 + .85 * lit;
      vec3 bc = twig * sunK * (1.05 - .3 * smoothstep(.5, 1., rim));
      lin = mix(lin, bc, bare);
    }
  }

  // ---- teules peça a peça de prop ----
  if (id == 80 && uMpp < 3. && uP[3] > 0.) {
    float rr = h12(vec2(hq, 3.3) + floor(w / 50.) * .17);
    float fadeT = 1. - smoothstep(.1, .5, uMpp);
    float m = vnoise(w * .8 + rr * 20.) * .6 + vnoise(w * 2.7) * .4;
    vec2 tq = w * vec2(3.4, 2.3);
    float t = h12(floor(tq) + hq) - .5;
    float row = smoothstep(.0, .18, fract(tq.y)) * .1 + .9;
    vec3 tint = mix(vec3(1.05, .98, .93), vec3(.96, .97, 1.0), rr);
    lin *= tint * (1. + (m - .5) * .2 * uP[3]) * mix(1., (1. + t * .16) * row, fadeT * uP[3]);
  }

  // ---- ombra del relleu: el sol baix fa que Collserola ombregi les valls ----
  if (uP[2] > 0. && !bld) {
    float e0 = elevAt(w) + inf.g * 100.;
    float rs = reliefShadow(w, e0);
    lit = min(lit, rs);
    lin *= mix(1., .42, (1. - rs) * uP[2]);
  }

  // ---- ombra fresca, sol pàl·lid ----
  float shade = 1. - lit;
  vec3 coolT = pow(uC[0], vec3(2.2)); coolT /= max(lumOf(coolT), 1e-3);
  float coolK = uP[0] * (isPaved(id) || isWater(id) ? .7 : bld ? .55 : green ? 1. : .85);
  lin *= mix(vec3(1.), coolT, clamp(coolK * shade, 0., 1.));
  lin *= mix(vec3(1.), pow(uC[1], vec3(2.2)), lit);

  vec3 c = tone(lin);

  // ---- nitidesa local ----
  if (uP[4] > 0.) {
    vec2 px = 1. / uRes;
    vec3 n = colorUV(uv + vec2(px.x, 0.)) + colorUV(uv - vec2(px.x, 0.)) + colorUV(uv + vec2(0., px.y)) + colorUV(uv - vec2(0., px.y));
    c += clamp(colorUV(uv) - n * .25, -.07, .07) * uP[4];
  }

  // ---- gradat d'aire fred i net ----
  c = mix(vec3(lumOf(c)), c, uSat);
  float L0 = lumOf(c);
  c = mix(c * vec3(.97, .995, 1.03), c * vec3(1.01, 1.005, .995), smoothstep(.25, .85, L0));
  c = c / (1. + max(c - .9, 0.) * 1.6);
  return c;
}`,
  },
};
