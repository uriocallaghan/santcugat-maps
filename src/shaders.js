// Shaders paramètrics. Les dades porten classes (sòl, rol de carrer, tipus de coberta, ús) i
// cada estil (src/styles.js) en decideix el color, la llum i els efectes.
// Escena: metres, x = est, z = sud (0..SIZE), y = alçada. Les capes surten en lineal (HDR)
// cap a una textura; la passada final (post.js) fa el to, la conversió sRGB i l'estilització.


// al mòbil, menys lectures per a les ombres (2×2 en comptes de 3×3)
export const MOBILE = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || innerWidth < 700);

// ---- Ajudes compartides amb la passada final (post.js) ----
// Ombres de núvols: només treuen sol directe (la llum del cel queda), es mouen amb el vent i s'ancoren al món.
export const cloudGLSL = /* glsl */ `
uniform float uTime, uCloud;
uniform vec2 uCloudOff;      // desplaçament acumulat pel vent (m)
uniform sampler2D uCloudTex; // cobertura precalculada a cada fotograma per a la zona visible
uniform vec3 uCloudRect;     // x0, z0 i mida (m) d'aquesta textura; mida 0 = encara no n'hi ha
// soroll de valor amb interpolació quíntica (sense la quadrícula visible del soroll simple)
float cn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}
float cloudFbm(vec2 p) {
  float s = 0., a = .5;
  for (int i = 0; i < 6; i++) { s += a * cn(p); p = mat2(1.6, -1.2, 1.2, 1.6) * p + 11.7; a *= .5; }
  return s / .984;
}
// forma de cúmul: domini deformat per un camp que canvia amb el temps (els núvols es formen, creixen i es desfan),
// més una vora esfilagarsada a escala petita. c en metres, t en segons.
float cloudShape(vec2 c, float t) {
  vec2 w = vec2(cloudFbm(c / 2100. + vec2(0., t * .011)), cloudFbm(c / 2100. + vec2(5.2, -t * .009))) - .5;
  float b = cloudFbm(c / 1000. + w * 1.9 + t * vec2(.0045, -.0035));
  float d = cloudFbm(c / 240. + w * 3.1 - t * .018) - .5;
  return b + d * .24;
}
float cloudField(vec2 p) {
  float n = cloudShape(p - uCloudOff, uTime);
  float cov = .49 + .05 * sin(uTime * .013);
  return smoothstep(cov, cov + .11, n);
}
float cloudCover(vec2 p) {
  vec2 uv = (p - uCloudRect.xy) / max(uCloudRect.z, 1.);
  if (uCloudRect.z <= 0. || uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) return cloudField(p);
  return texture2D(uCloudTex, uv).r;
}
float cloudAt(vec2 p) { return uCloud <= 0. ? 1. : 1. - uCloud * cloudCover(p); }
`;
// Deformació suau de la graella dels arbres (~25 i ~60 m): trenca les fileres rectes. La fan servir l'escena i els estils
// que recalculen les capçades, perquè coincideixin.
export const treeGLSL = /* glsl */ `
vec2 treeWarp(vec2 p) {
  return (vec2(vnoise(p / 23.), vnoise(p / 23. + 7.3)) - .5) * 4.6 + (vec2(vnoise(p / 61. + 3.1), vnoise(p / 61. + 11.4)) - .5) * 3.2;
}
`;
// Fanals reals (public/data/lamps.webp): cel·les de 8 m; R, G = posició dins la cel·la, B = força (0 = cap).
// lampsAt(p, r, px): bassal de llum gaussià de radi r (m) al punt p, amb px = metres per píxel.
// La gaussiana s'eixampla amb la mida del píxel i conserva l'energia: de lluny no parpelleja, es fon en una lluïssor.
export const lampsGLSL = /* glsl */ `
uniform sampler2D uLampTex;
uniform float uLampPx;
// Llista precalculada de les cel·les veïnes (±2) que tenen fanal: el 89 % de les cel·les no en té cap a prop i la resta
// gairebé sempre en té ≤ 5. 32 bits per cel·la: 3 de recompte (7 = més de 5: es fa el recorregut sencer) i 5 entrades
// de 5 bits (desplaçament 0..24, en l'ordre del recorregut). Es visiten només aquestes: el resultat és el mateix.
uniform sampler2D uLampList;
uniform float uLampListOn;
float lampOne(ivec2 c, vec2 p, float cs, float w2) {
  if (c.x < 0 || c.y < 0 || c.x >= int(uLampPx) || c.y >= int(uLampPx)) return 0.;
  vec4 t = texelFetch(uLampTex, ivec2(c.x, int(uLampPx) - 1 - c.y), 0);
  if (t.b <= 0.) return 0.;
  vec2 d = p - (vec2(c) + t.rg) * cs;
  return t.b * exp(-dot(d, d) / (2. * w2));
}
float lampsAt(vec2 p, float r, float px) {
  if (uLampPx < 2.) return 0.;
  float cs = uSize / uLampPx;
  float s2 = r * r, w2 = s2 + px * px * .35;
  float near = 0., far = 0.;
  float kf = smoothstep(1.4, 3.2, px * 2.2 / max(r, .3));
  if (kf < 1.) {
    ivec2 c0 = ivec2(floor(p / cs));
    int R = r > cs * .45 ? 2 : 1;
    int n = 7, v = 0;
    if (uLampListOn > .5 && c0.x >= 0 && c0.y >= 0 && c0.x < int(uLampPx) && c0.y < int(uLampPx)) {
      vec4 L = texelFetch(uLampList, ivec2(c0.x, int(uLampPx) - 1 - c0.y), 0) * 255. + .5;
      v = int(L.r) | (int(L.g) << 8) | (int(L.b) << 16) | (int(L.a) << 24);
      n = v & 7;
    }
    if (n < 6) {
      for (int k = 0; k < 5; k++) {
        if (k < n) {
          int e = (v >> (3 + 5 * k)) & 31;
          ivec2 o = ivec2(e - (e / 5) * 5 - 2, e / 5 - 2);
          if (abs(o.x) <= R && abs(o.y) <= R) near += lampOne(c0 + o, p, cs, w2);
        }
      }
    } else {
      for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
        if (abs(i) <= R && abs(j) <= R) near += lampOne(c0 + ivec2(i, j), p, cs, w2);
      }
    }
    near *= s2 / w2;
  }
  if (kf > 0.) {
    vec2 uv = vec2(p.x / uSize, 1. - p.y / uSize);
    float dens = textureLod(uLampTex, uv, max(log2(px * 1.5 / cs), 0.)).b;
    far = dens * 6.2832 * s2 / (cs * cs);
  }
  return mix(near, far, kf);
}
`;

const common = /* glsl */ `
// Segona sortida (MRT): la passada d'informació es fa dins la mateixa passada de color (uInfoOn = 1). Abans era un segon
// recorregut sencer de l'escena (geometria, capçades i ombres calculades dues vegades per píxel). El contingut és
// idèntic al de les passades d'informació d'abaix (groundInfoFrag, flatInfoFrag, treesInfoFrag, buildInfoFrag).
layout(location = 1) out highp vec4 pc_info;
uniform float uInfoOn;
uniform float uSize;
uniform vec3 uSun;
uniform vec2 uShadow;
uniform vec3 uBg;
uniform vec3 uSunCol;
uniform vec3 uAmb;
uniform float uShadowStr;
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowM;
uniform vec4 uShadowWin; // part vàlida de l'anell del mapa d'ombres (coordenades de textura sense embolcallar)
uniform vec2 uShadowSoft;
uniform float uShadowBias, uShadowTexel;
float normalBias(vec3 n, float lam) {
  float slope = 1. - lam;
  return (n.y > .4 ? .18 + .9 * slope : .5 + 1.5 * slope) * (.8 + .35 * uShadowTexel);
}
uniform float uShadowFade;

float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}
float fbm3(vec2 p) { return .5 * vnoise(p) + .3 * vnoise(p * 2.1 + 7.3) + .2 * vnoise(p * 4.3 + 19.1); }
${cloudGLSL}
${lampsGLSL}
${treeGLSL}
float edge(vec2 p) { return 1.; } // el retall al terme municipal es fa a la passada final
float shadowAt(vec3 wp, float contact) {
  vec4 s = uShadowM * vec4(wp, 1.);
  float cl = cloudAt(wp.xz);
  if (s.x < uShadowWin.x || s.x > uShadowWin.z || s.y < uShadowWin.y || s.y > uShadowWin.w) return cl;
  float d = s.z - uShadowBias;
  // 3×3 lectures amb comparació bilineal per maquinari: penombra suau i contínua
  // A l'escriptori reutilitzem la mostra central per estimar si l'oclusor
  // queda a més de 12 m. En mòbil mantenim quatre comparacions independents.
  ${MOBILE ? 'float distant = 0.;' : 'float distant = 1. - texture(uShadowMap, vec3(s.xy, d - 12. / 59000.));'}
  vec2 o = uShadowSoft * (.5 - .14 * contact + .09 * distant);
  float l = 0.;
${MOBILE ? `  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++)
    l += texture(uShadowMap, vec3(s.xy + (vec2(i, j) - .5) * o * 1.6, d)) * .25;` : `  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++)
    if (i != 0 || j != 0) l += texture(uShadowMap, vec3(s.xy + vec2(i, j) * o, d)) * ((i == 0 || j == 0) ? .16 : .09);`}
  return mix(1., mix(1., l, uShadowStr), uShadowFade) * cl;
}
float shadowAt(vec3 wp) { return shadowAt(wp, 0.); }
vec3 shade(vec3 albedo, float ndl, float sh, float ao) {
  return albedo * (uAmb * ao + uSunCol * ndl * sh);
}
vec4 outc(vec3 c, vec2 p) { return vec4(mix(uBg, max(c, 0.), edge(p)), 1.); }
`;

// ---------------- Sòl ----------------
const groundCommon = /* glsl */ `
${common}
uniform sampler2D uCover;   // R = classe
uniform sampler2D uFx;      // R = densitat d'arbres, G = ombrejat del relleu, B = oclusió dels edificis
uniform sampler2D uHeight;  // G/B = alçada (dm)
uniform vec3 uCls[16];
uniform float uGrain, uHill, uAO;
uniform float uContour, uContourStep;
uniform vec3 uContourCol;
uniform float uClassEdge;
uniform vec3 uClassEdgeCol;
uniform float uCoverPx, uHeightPx, uBorder;
uniform vec3 uUnder; // sotabosc
uniform float uLush;
uniform float uLamps;
uniform vec3 uLampCol;
// metres per píxel a terra. La càmera és zenital i no gira: és constant a tota la pantalla. (Abans es treia de
// fwidth(p.x), que amb coordenades de fins a 12.000 m té soroll de coma flotant de prop: blocs de 2×2 i formigueig.)
uniform float uPx;
uniform sampler2D uMask;   // terme municipal (passada d'informació)
varying vec2 vP;

vec2 uvOf(vec2 p) { return vec2(p.x / uSize, 1. - p.y / uSize); }
// The same land classes and relief continue outside a streamed window.
uniform vec3 uAtlasRect;
uniform sampler2D uAtlasMask,uAtlasCover,uAtlasFx;
vec2 atlasUV(vec2 p) {vec2 q=(p+uAtlasRect.xy)*uAtlasRect.z;return vec2(q.x,1.-q.y);}
vec2 maskUV(vec2 p) { return (uvOf(p)*uSize+uBorder)/(uSize+2.*uBorder); }
float localMask(vec2 p) {
  vec2 uv=maskUV(p);
  if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return 0.;
  return texture2D(uMask,uv).r;
}
float terrainMask(vec2 p){
  float m=localMask(p);
  // Un texel filtrat a la vora pot ser parcial malgrat tenir terra
  // a les dues bandes. Coincideix amb la cobertura de la passada final.
  if(uAtlasRect.z>0. && m<.5) {
    vec2 uv=atlasUV(p);
    if(m<.01)return textureLod(uAtlasMask,uv,0.).r;
    if(textureLod(uAtlasMask,uv,1.).r>.999)return 1.;
  }
  return m;
}
vec4 sampleFx(vec2 p) {
  vec2 edge=min(p,uSize-p);
  if(uAtlasRect.z>0. && min(edge.x,edge.y)<0.)return texture2D(uAtlasFx,atlasUV(p));
  return texture2D(uFx,uvOf(p));
}
int surfaceAt(ivec2 t) {
  if(uAtlasRect.z>0.){
    vec2 p=(vec2(t)+.5)*uSize/uCoverPx;
    p.y=uSize-p.y;
    if(localMask(p)<.01)return int(textureLod(uAtlasCover,atlasUV(p),0.).r*255.+.5);
  }
  int width=textureSize(uCover,0).x;
  t+=ivec2((width-int(uCoverPx))/2);
  return int(texelFetch(uCover, clamp(t, ivec2(0), ivec2(width-1)), 0).r * 255. + .5);
}
// Els quatre bits baixos sempre són la classe de la cartografia original.
int clsAt(ivec2 t) { return surfaceAt(t) & 15; }
// Reconstrucció cúbica de la riba només als quads mixtos de prop.
// La transició final depèn del píxel de pantalla, no dels metres del ràster.
vec4 bankWeights(float f) {
  float g=1.-f;
  return vec4(g*g*g,4.-6.*f*f+3.*f*f*f,4.-6.*g*g+3.*g*g*g,f*f*f)/6.;
}
float bankLand(ivec2 i, vec2 f, vec4 corners) {
  float linear=mix(mix(corners.x,corners.y,f.x),mix(corners.z,corners.w,f.x),f.y);
  if(uPx>=1.6 || linear<=0. || linear>=1.) return linear;
  vec4 wx=bankWeights(f.x), wy=bankWeights(f.y);
  // Una segona escala al llarg de ribes contínues redueix els graons.
  // El primer moment és petit en basses, illes i braços d'una cel·la:
  // allà preservem el perfil estret per no menjar-nos el curs.
  float land=0., wide=0.;
  vec2 slope=vec2(0.);
  float sx[6], sy[6];
  for(int j=0;j<6;j++){
    int l=clamp(j-2,0,3), c=clamp(j-1,0,3), r=clamp(j,0,3);
    vec3 k=vec3(j>=2?.32:0.,j>0 && j<5?.36:0.,j<4?.32:0.);
    sx[j]=dot(k,vec3(wx[l],wx[c],wx[r]));
    sy[j]=dot(k,vec3(wy[l],wy[c],wy[r]));
  }
  for(int y=0;y<6;y++) for(int x=0;x<6;x++) {
    float a;
    if(x>=2 && x<=3 && y>=2 && y<=3) a=corners[(y-2)*2+x-2];
    else a=clsAt(i+ivec2(x-2,y-2))==14 ? 0. : 1.;
    if(x>0 && x<5 && y>0 && y<5) land+=wx[x-1]*wy[y-1]*a;
    float weight=sx[x]*sy[y]*a;
    wide+=weight;
    slope+=(vec2(x-2,y-2)-f)*weight;
  }
  land=mix(mix(land,linear,.32),wide,smoothstep(.22,.37,length(slope)));
  float aa=clamp(1.25*uPx*uCoverPx/uSize,.018,.32);
  return mix(smoothstep(.5-aa,.5+aa,land),linear,smoothstep(.65,1.6,uPx));
}
// informació del sòl: fora del terme, 0; si no, la classe amb més pes bilineal entre les quatre cel·les veïnes (les vores
// entre classes surten en diagonals suaus en lloc dels quadrats de 4 m del ràster) i l'ombra sh
vec4 groundInfo(vec2 p, float sh) {
  if (terrainMask(p) < .5) return vec4(0.);
  vec2 cu = uvOf(p) * uCoverPx - .5;
  ivec2 ci = ivec2(floor(cu)); vec2 cf = fract(cu);
  int k0 = clsAt(ci), k1 = clsAt(ci + ivec2(1, 0)), k2 = clsAt(ci + ivec2(0, 1)), k3 = clsAt(ci + ivec2(1, 1));
  float w0 = (1. - cf.x) * (1. - cf.y), w1 = cf.x * (1. - cf.y), w2 = (1. - cf.x) * cf.y, w3 = cf.x * cf.y;
  float s0 = w0 + (k1 == k0 ? w1 : 0.) + (k2 == k0 ? w2 : 0.) + (k3 == k0 ? w3 : 0.);
  float s1 = w1 + (k0 == k1 ? w0 : 0.) + (k2 == k1 ? w2 : 0.) + (k3 == k1 ? w3 : 0.);
  float s2 = w2 + (k0 == k2 ? w0 : 0.) + (k1 == k2 ? w1 : 0.) + (k3 == k2 ? w3 : 0.);
  float s3 = w3 + (k0 == k3 ? w0 : 0.) + (k1 == k3 ? w1 : 0.) + (k2 == k3 ? w2 : 0.);
  int k = k0; float sb = s0;
  if (s1 > sb) { k = k1; sb = s1; }
  if (s2 > sb) { k = k2; sb = s2; }
  if (s3 > sb) { k = k3; }
  if(k0==14 || k1==14 || k2==14 || k3==14) {
    float land=bankLand(ci,cf,vec4(k0!=14,k1!=14,k2!=14,k3!=14));
    if(land<.5) k=14;
    else if(k==14) k=k0!=14 ? k0 : k1!=14 ? k1 : k2!=14 ? k2 : k3;
  }
  return vec4(float(k + 1) / 255., 0., sh, 0.);
}
// color del sòl amb fusió bilineal entre classes (vores suaus sense perdre la classe exacta)
// En làmines sense passada d'informació, l'alfa del color conserva
// la fracció sense aigua. La mateixa interpolació serveix per a la riba.
vec4 landSample(ivec2 cell) {
  int k = clsAt(cell);
  return vec4(uCls[k], k == 14 ? 0. : 1.);
}
vec4 groundSample(vec2 p) {
  vec2 uv = uvOf(p) * uCoverPx - .5;
  ivec2 i = ivec2(floor(uv)); vec2 f = fract(uv);
  vec4 a = landSample(i), b = landSample(i + ivec2(1, 0)), c = landSample(i + ivec2(0, 1)), d = landSample(i + ivec2(1, 1));
  vec4 result=mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  if(result.a>0. && result.a<1. && uPx<1.6){
    float land=bankLand(i,f,vec4(a.a,b.a,c.a,d.a));
    vec3 dry=(result.rgb-uCls[14]*(1.-result.a))/max(result.a,.0001);
    result=vec4(mix(uCls[14],dry,land),land);
  }
  return result;
}
float hgt(ivec2 t) { vec3 v = texelFetch(uHeight, clamp(t, ivec2(0), ivec2(int(uHeightPx) - 1)), 0).rgb; return (v.g * 65280. + v.b * 255.) * .1; }
// Textura de gespa (multiplicador de color): clapes seques i verdes (~3–12 m), mates d'herba (~0,4 m) i gra de fulles (~6 cm).
// Cada escala s'apaga quan seria més petita que un píxel, i en queda la mitjana: no parpelleja.
vec3 grassTex(vec2 p, float px) {
  vec2 q = mat2(.8, -.6, .6, .8) * p;
  float big = vnoise(q * .085) * .6 + vnoise(q * .31 + 4.2) * .4;
  vec3 k = mix(vec3(1.1, 1.05, .78), vec3(.86, 1., .9), smoothstep(.3, .75, big)); // sec groguenc ↔ verd fosc
  float tuft = vnoise(q * 2.4 + 7.) * .6 + vnoise(q * 5.1 + 3.) * .4;
  k *= mix(1., .82 + .36 * tuft, smoothstep(.45, .12, px));
  float blade = h12(floor(q / .06)) * .5 + h12(floor(q / .06 + .5) + 3.) * .5;
  k *= mix(1., .86 + .28 * blade, smoothstep(.06, .025, px));
  return k;
}
// Herba vellutada (uLush): l'herba com una catifa vista des d'un dron. Sense clapes de mida mitjana:
// degradats amplis (ondulació de desenes de metres) i un gra molt fi de fulles lligat a la mida del píxel
// (dues octaves amb fosa: sempre fulles d'un parell de píxels, a qualsevol zoom, ancorades al món).
float blade1(vec2 w, float s, float sd) {
  float a = vnoise(w / 53. + sd) * 6.2832;
  vec2 d = vec2(cos(a), sin(a));
  vec2 q = vec2(dot(w, d) * .55, dot(w, vec2(-d.y, d.x))) / s + sd * 17.;
  return vnoise(q) * .72 + vnoise(q * 1.7 + 7.3) * .28;   // res per sota de ~2 px: amb el balanceig de la càmera no ha de formiguejar
}
float blades(vec2 w, float px) {
  float ls = log2(px * 4.5), lq = floor(ls), lt = ls - lq, s0 = exp2(lq);
  return mix(blade1(w, s0, mod(lq, 7.)), blade1(w, s0 * 2., mod(lq + 1., 7.)), lt);
}
float swell(vec2 w) { return vnoise(w / 38. + 9.) * .55 + vnoise(w / 95.) * .45; }
// vegetació del sòl per classe (0 = res, 1 = herba alta)
float vegOf(int k) { return k == 2 || k == 3 || k == 11 ? 1. : k == 5 ? .9 : k == 1 ? .55 : k == 9 || k == 10 ? .45 : 0.; }
float vegAt(vec2 p) {
  vec2 uv = uvOf(p) * uCoverPx - .5;
  ivec2 i = ivec2(floor(uv)); vec2 f = fract(uv);
  return mix(mix(vegOf(clsAt(i)), vegOf(clsAt(i + ivec2(1, 0))), f.x), mix(vegOf(clsAt(i + ivec2(0, 1))), vegOf(clsAt(i + ivec2(1, 1))), f.x), f.y);
}
// torna (multiplicador de color, factor de llum que substitueix uSun.y). lit = sol directe (0 ombra, 1 sol);
// rim / back = marge del verd de cara al sol / d'esquena al sol (0..1)
vec4 velvet(vec2 p, float px, float lit, float rim, float back) {
  float m0 = swell(p), mx = swell(p + vec2(6., 0.)), mz = swell(p + vec2(0., 6.));
  vec3 n = normalize(vec3(-(mx - m0) * 1.1, 1., -(mz - m0) * 1.1));
  float lam = clamp(dot(n, uSun) / max(uSun.y, .2), 0., 1.6);
  float wet = smoothstep(.45, .8, vnoise(p / 260. + 3.) * .65 + vnoise(p / 90.) * .35);
  vec3 k = vec3(.8) * mix(vec3(1.), vec3(.78, .9, .96), wet * .5);       // base més fonda; zones molles, fredes
  float b = blades(p, px);
  float tipA = smoothstep(.48, .78, b) * (.22 + .62 * lit * lam + rim * .6);
  k = mix(k, mix(vec3(1.5, 1.45, 1.05), vec3(1.9, 1.8, 1.4), clamp(rim * 1.2, 0., 1.)), clamp(tipA, 0., 1.)); // fulles al sol
  k *= 1. - smoothstep(.52, .22, b) * .38;                               // entre fulles, fosc
  return vec4(k, uSun.y * (lam * (1. - back * .4) + rim * .5));
}
float heightAt(vec2 p) {
  vec2 uv = uvOf(p) * uHeightPx - .5;
  ivec2 i = ivec2(floor(uv)); vec2 f = fract(uv);
  return mix(mix(hgt(i), hgt(i + ivec2(1, 0)), f.x), mix(hgt(i + ivec2(0, 1)), hgt(i + ivec2(1, 1)), f.x), f.y);
}
`;

export const groundVert = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  gl_Position.z = gl_Position.w * .99999; // sòl al fons de la profunditat: els edificis (dibuixats abans) el tapen sense ombrejar-lo
}
`;

export const groundFrag = /* glsl */ `
${groundCommon}
void main() {
  vec2 p = vP;
  vec4 fx = sampleFx(p);
  vec4 land = groundSample(p);
  vec3 c = land.rgb;
  {
    int code = surfaceAt(ivec2(uvOf(p) * uCoverPx)), gk = code & 15, feature = code >> 4;
    // Dues escales de textura. Es conserva el nombre de lectures de soroll.
    vec2 freq = gk == 14 ? vec2(.055, .38) : gk == 1 ? vec2(.08) : gk == 3 ? vec2(.25) : vec2(.45);
    vec2 sampleAt = p * freq;
    if (gk == 1 && feature > 0) {
      // Orientació de la parcel·la, només on l'eix és inequívoc.
      float angle = float(feature - 1) * (3.14159265 / 15.);
      vec2 axis = vec2(cos(angle), sin(angle));
      sampleAt = vec2(dot(p, axis) * .023, dot(p, vec2(-axis.y, axis.x)) * .34);
    } else if (gk == 14 && feature > 0) {
      sampleAt = p * (feature == 1 ? vec2(.15, .26) : feature == 3 ? vec2(.042, .29) : vec2(.07, .14));
    }
    float grain = (vnoise(sampleAt) - .5) * (1. - smoothstep(.65, 2.4, uPx));
    float patchTone = fbm3(p * .012) - .5;
    c *= 1. + uGrain * (patchTone * (gk == 14 ? .09 : .28) + grain * (gk == 3 ? .19 : gk == 14 ? .055 : .10));
    if (gk == 2 || gk == 10 || gk == 11) c *= mix(vec3(1.), grassTex(p, uPx), uGrain * (1. - uLush));
  }
  c = mix(c, uUnder, textureLod(uFx, uvOf(p), 1.6).r * .5 * uGrain); // sotabosc difuminat: sense esglaons de 4 m
  float ao = 1. - uAO * smoothstep(.02, .55, fx.b);
  float hs = mix(1., .15 + 1.3 * fx.g + .08 * (1. - smoothstep(.05, .46, fx.g)), uHill);
  float ndl = uSun.y;
  float gsh = shadowAt(vec3(p.x, 0., p.y), smoothstep(.08, .58, fx.b));
  float lush = uLush * smoothstep(0., .3, uGrain);
  if (lush > 0.) {
    float v0 = vegAt(p), veg = v0 * lush;
    if (veg > .01) {
      float px = uPx;
      // marge: on el verd s'acaba de cara al sol agafa la llum; d'esquena al sol queda a l'ombra
      vec2 ts = normalize(uSun.xz + 1e-5);
      float fw = max(3., px * 2.5), rim = 0., back = 0.;
      for (int i = 1; i <= 2; i++) {
        float d = fw * float(i);
        rim += max(v0 - vegAt(p + ts * d), 0.) * (i == 1 ? .65 : .35);
        back += max(v0 - vegAt(p - ts * d), 0.) * (i == 1 ? .65 : .35);
      }
      vec4 f = velvet(p, px, gsh, clamp(rim / max(v0, .05), 0., 1.), clamp(back / max(v0, .05), 0., 1.));
      c = mix(c, c * f.rgb, veg);
      ndl = mix(ndl, f.a, veg);
    }
  }
  c = shade(c, ndl * hs, gsh, ao);
  if (uClassEdge > 0.) {
    float w = uPx * 1.3;
    int k0 = clsAt(ivec2(uvOf(p) * uCoverPx)), k1 = clsAt(ivec2(uvOf(p + vec2(w, 0.)) * uCoverPx)), k2 = clsAt(ivec2(uvOf(p + vec2(0., w)) * uCoverPx));
    c = mix(c, uClassEdgeCol, ((k0 != k1 || k0 != k2) ? 1. : 0.) * uClassEdge);
  }
  if (uContour > 0.) {
    float v = heightAt(p) / uContourStep, fw = fwidth(v);
    float line = 1. - smoothstep(.5, 1.4, abs(fract(v - .5) - .5) / max(fw, 1e-4));
    float idx = 1. - smoothstep(.5, 1.6, abs(fract(v / 5. - .5) - .5) / max(fw / 5., 1e-4));
    c = mix(c, uContourCol, max(line * .55 * (1. - smoothstep(.16, .45, fw)), idx * (1. - smoothstep(.8, 2.25, fw))) * uContour);
  }
  if (uLamps > 0.) c += uLampCol * uLamps * lampsAt(p, 4.2, uPx) * .8;
  gl_FragColor = outc(c, p);
  gl_FragColor.a = land.a;
  pc_info = uInfoOn > .5 ? groundInfo(p, gsh) : vec4(0.);
}
`;

// ---------------- Arbres ----------------
export const treesFrag = /* glsl */ `
${groundCommon}
uniform vec3 uTreeA, uTreeB, uTreeC;
uniform float uTreeFlat, uTreeShadow, uTreeOn, uTreeScale;
uniform bool uCrowns;
// alçada de les capçades precalculada a mitja resolució per a la zona visible (més marge): l'ombra que es fan els
// arbres llegeix aquí en lloc de recalcular 4 capçades per píxel. uTHRect.z = 0 si no n'hi ha.
uniform sampler2D uTreeH;
uniform vec4 uTHRect;
uniform vec2 uTHUV;    // part de la textura que s'ha omplert (viewport)
// Capçada irregular: el radi varia amb l'angle (lòbuls de branques). Al bosc dens (Collserola) la meitat són pins:
// lòbuls més profunds i clarianes entre grups d'agulles; a la resta, frondoses (alzines, plàtans) més arrodonides.
// Mateix cost que abans: 2×2 cel·les per píxel, un atan per candidat.
float lobeK(vec2 rel, float seed, float pine) {
  float a = atan(rel.y, rel.x);
  return 1. + sin(a * 5. + seed * 31.) * .12 + sin(a * 9. + seed * 17.) * .06 + pine * (sin(a * 7. + seed * 13.) * .1 + sin(a * 13. + seed * 5.) * .06);
}
float crown(vec2 p, float CELL, out vec3 n, out float id, out float rim, out float pine) {
  p += treeWarp(p);
  vec2 b = floor(p / CELL - .5);
  float best = 0.; n = vec3(0, 1, 0); id = 0.; rim = 0.; pine = 0.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 hh = h22(c);
    vec2 ctr = (c + .25 + .5 * hh) * CELL;
    float seed = h12(c + 1.1);
    vec2 tree = sampleFx(ctr - treeWarp(ctr) + (h22(c + 9.7) - .5) * 4.2).ra;
    float dens = tree.x; // lectura desplaçada: la vora del bosc no segueix la quadrícula de 4 m
    dens *= dens > .8 ? 1. : .5 + vnoise(ctr / 31. + 2.7) * 1.;                    // rodals i clarianes on no és bosc tancat
    if (seed * .98 + .01 > dens) continue;
    float pn = step(.82, dens) * step(.5, h12(c + 5.3)) * (1. - uTreeFlat);
    float r = CELL * (.34 + .42 * hh.x) * (1. + pn * .08);
    // Factor local centrat a 128. Limitem el radi al suport de les quatre cel·les.
    float growth = uCrowns ? tree.y * (255. / 128.) : 1.;
    if (uCrowns) r = min(.82 * CELL, r * (.5 + .5 * growth));
    vec2 rel = p - ctr;
    float rr = dot(rel, rel);
    // fora del radi màxim dels lòbuls (1,34 r) no cal calcular-los: el resultat és idèntic i s'estalvia l'atan i els sins
    if (rr < r * r * 1.8) {
      float lk = mix(lobeK(rel, seed, pn), 1., uTreeFlat * .7);
      float q = rr / (r * r * lk * lk);
      if (q < 1.) {
        float h = min(9. * uTreeScale, r * (1. + growth + (1.3 - pn * .4) * sqrt(1. - q)));
        if (h > best) { best = h; n = normalize(vec3(rel.x, r * sqrt(1. - q) * (1. - pn * .3) + .7, rel.y)); id = seed; rim = q; pine = pn; }
      }
    }
  }
  return best;
}
float crownH(vec2 p, float CELL) {
  p += treeWarp(p);
  vec2 b = floor(p / CELL - .5);
  float best = 0.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = b + vec2(i, j);
    vec2 hh = h22(c);
    vec2 ctr = (c + .25 + .5 * hh) * CELL;
    float seed = h12(c + 1.1);
    vec2 tree = sampleFx(ctr - treeWarp(ctr) + (h22(c + 9.7) - .5) * 4.2).ra;
    float dens = tree.x; // lectura desplaçada: la vora del bosc no segueix la quadrícula de 4 m
    dens *= dens > .8 ? 1. : .5 + vnoise(ctr / 31. + 2.7) * 1.;                    // rodals i clarianes on no és bosc tancat
    if (seed * .98 + .01 > dens) continue;
    float pn = step(.82, dens) * step(.5, h12(c + 5.3)) * (1. - uTreeFlat);
    float r = CELL * (.34 + .42 * hh.x) * (1. + pn * .08);
    // Factor local centrat a 128. Limitem el radi al suport de les quatre cel·les.
    float growth = uCrowns ? tree.y * (255. / 128.) : 1.;
    if (uCrowns) r = min(.82 * CELL, r * (.5 + .5 * growth));
    vec2 rel = p - ctr;
    float rr = dot(rel, rel);
    if (rr < r * r * 1.8) {
      float lk = lobeK(rel, seed, pn);
      float q = rr / (r * r * lk * lk);
      if (q < 1.) best = max(best, min(9. * uTreeScale, r * (1. + growth + (1.3 - pn * .4) * sqrt(1. - q))));
    }
  }
  return best;
}
// informació de l'arbre a l'alçada h (alfa 1: la mescla substitueix el que hi ha a sota; alfa 0: no hi toca)
vec4 treeInfo(vec2 p, float h) { return vec4(64. / 255., h / 100., shadowAt(vec3(p.x, h, p.y)), 1.); }
void main() {
  if (uTreeOn < .5) discard;
  vec2 p = vP;
  float CELL = 3.3 * uTreeScale;
  float px = uPx;
  vec4 fx = sampleFx(p);
  // (la passada d'informació hi té arbre on la densitat d'aquest punt és ≥ 0,01 i hi ha capçada, o de lluny ≥ 0,5)
  bool wantI = uInfoOn > .5 && fx.r >= .01;
  // descart ràpid amb la densitat difuminada (~20 m): així les ombres de la vora del bosc no es tallen a la quadrícula
  if (textureLod(uFx, uvOf(p), 2.3).r < .004) {
    if (!wantI) discard;
    // (cas límit: aquí no es pinta res, però la informació sí que hi pot tenir una capçada)
    float hI = 0.;
    if (px > 2. * uTreeScale) hI = fx.r >= .5 ? 9. : 0.;
    else { vec3 nI; float idI, rimI, pineI; hI = crown(p, CELL, nI, idI, rimI, pineI); }
    if (hI <= 0.) discard;
    gl_FragColor = vec4(0.);
    pc_info = treeInfo(p, hI);
    return;
  }
  float e = edge(p);
  float hs = mix(1., .15 + 1.3 * fx.g + .08 * (1. - smoothstep(.05, .46, fx.g)), uHill);
  // de lluny: la capçada es llegeix com un relleu (la densitat fa d'alçada) amb grumolls a una escala estable
  // (potència de 2 de la mida del píxel, amb fosa entre octaves): es manté el detall sense parpelleig
  float far = smoothstep(.9, 2., px / uTreeScale);
  // ombra del sol a 7 m: només on es fa servir (capçada de lluny o de prop), no als píxels que només porten l'ombra dels
  // arbres a terra (9 lectures del mapa d'ombres menys en molts píxels)
  float bsh = far > 0. ? mix(.35, 1., shadowAt(vec3(p.x, 7., p.y))) : 1.;
  vec3 farc = vec3(0.);
  float farA = smoothstep(.05, .7, fx.r) * .95;
  if (far > 0.) {
    float ee = max(px * 1.5, 4.);
    float dX = sampleFx(p + vec2(ee, 0.)).r - fx.r, dZ = sampleFx(p + vec2(0., ee)).r - fx.r;
    vec3 cn = normalize(vec3(-dX / ee * 16., 1., -dZ / ee * 16.));
    float ls = log2(max(px, .5) * 3.), lq = floor(ls), lt = ls - lq;
    float q0 = exp2(lq);
    float clump = mix(vnoise(p / q0 + 3.1), vnoise(p / (q0 * 2.) + 3.1), lt);
    vec3 farBase = mix(uTreeA, uTreeB, fbm3(p * .05)) * mix(.78 + .44 * clump, 1., uTreeFlat);
    float lamF = max(dot(cn, uSun), 0.) * .75 + uSun.y * .35;
    farc = mix(shade(farBase, lamF * hs * (.8 + .3 * clump), bsh, .72 + .3 * clump), farBase, uTreeFlat);
  }
  if (px > 2. * uTreeScale) {
    gl_FragColor = vec4(mix(uBg, farc, e), farA * e);
    pc_info = wantI && fx.r >= .5 ? treeInfo(p, 9.) : vec4(0.);
    return;
  }
  vec3 n; float id, rim, pine;
  float h = crown(p, CELL, n, id, rim, pine);
  // ombra de les capçades: el raig cap al sol, a tres alçades; si travessa una capçada, és ombra.
  // Així l'ombra s'allarga amb el sol baix i neix al peu de l'arbre (no és un disc separat)
  float sh = 0.;
  // amb el sol molt baix l'ombra real faria desenes de metres i tres mostres quedarien separades: es limita
  vec2 sdir = uShadow * min(1., 2. / max(length(uShadow), 1e-3));
  for (int k = 0; k < 4; k++) {
    float z = (1.5 + 2. * float(k)) * uTreeScale;
    vec2 sq = p - sdir * z, tu = (sq - uTHRect.xy) / uTHRect.zw;
    float ch = uTHRect.z > 0. && min(tu.x, tu.y) > 0. && max(tu.x, tu.y) < 1. ? texture2D(uTreeH, tu * uTHUV).r * 9. * uTreeScale : crownH(sq, CELL);
    sh = max(sh, smoothstep(h + z - 1.2, h + z + 1.8, ch));
  }
  sh *= uTreeShadow;
  if (h <= 0.) {
    float a = mix(sh * .55, farA, far);
    if (a <= 0.01) discard;
    gl_FragColor = vec4(mix(uBg, mix(uAmb * .08, farc, far), e), a * e);
    pc_info = vec4(0.);
    return;
  }
  if (far <= 0.) bsh = mix(.35, 1., shadowAt(vec3(p.x, 7., p.y)));
  vec3 base = mix(uTreeA, uTreeB, id);
  base = mix(base, uTreeC, step(.9, id));
  // pins: verd més clar i grisós; frondoses: el to de l'estil
  base = mix(base, mix(uTreeB, uTreeC, .55) * vec3(.98, 1., .9), pine * .75);
  vec3 c;
  if (uTreeFlat > .5) {
    c = base * mix(1., .8, smoothstep(.55, 1., rim));
  } else {
    // grumolls de fulles: un relleu de soroll (~0,7 m) trenca l'esfera; s'apaga quan seria més petit que un píxel
    vec2 lp = mat2(.8, -.6, .6, .8) * p * mix(1.3, 2., pine) + id * 40.;
    #define LN(x) (vnoise(x) * .65 + vnoise(mat2(.8, .6, -.6, .8) * (x) * 2.1 + 5.) * .35)
    float leaf = smoothstep(.75, .3, px);
    // (de lluny el grumoll de fulles no hi és: no es calcula)
    float n1 = .5;
    if (leaf > 0.) {
      n1 = LN(lp); float n2 = LN(lp + vec2(.3, 0.)), n3 = LN(lp + vec2(0., .3));
      n = normalize(n + vec3(n1 - n2, 0., n1 - n3) * 3.2 * leaf);
    }
    base *= mix(.92, .8 + .4 * n1, leaf) * (.9 + .2 * vnoise(p * .6 + id * 9.));
    float lam = dot(n, uSun) * .5 + .5;
    float ao = mix(1.25, .7, smoothstep(.3, 1., rim)) * mix(1., .78 + .44 * n1, leaf);
    c = shade(base, lam * lam * 1.15 * hs, (1. - sh * .6) * bsh, ao);
    // llum que travessa les fulles a la vora de la capçada que mira al sol
    vec2 sd = normalize(uSun.xz + 1e-4);
    float rimSun = smoothstep(.45, 1., rim) * max(dot(normalize(n.xz + 1e-4), sd), 0.);
    c += base * uSunCol * rimSun * .3 * bsh * (1. - sh * .6) * smoothstep(.9, .35, px); // de lluny faria espurnes
  }
  // vora de la capçada antialiasada: cobertura segons la distància a la vora (r ~ 2 m)
  float cover = clamp((1. - sqrt(rim)) * 2.1 / max(px, .04), 0., 1.);
  cover = mix(cover, farA, far);
  gl_FragColor = vec4(mix(uBg, mix(c, farc, far), e), cover);
  pc_info = wantI ? treeInfo(p, h) : vec4(0.);
}
`;

// ---------------- Carrers, piscines, pistes ----------------
export const flatVert = /* glsl */ `
// posició dins la peça de 500 m (0..65535, passos de 7,6 mm), en bytes: tot el vèrtex va en un sol búfer d'octets
// (abans la posició es llegia d'una segona vista de 16 bits i three en pujava una còpia sencera a part)
attribute vec4 aPosQ;
#define aPos vec2(aPosQ.x + aPosQ.y * 256., aPosQ.z + aPosQ.w * 256.)
attribute vec2 aTile; // peça de 500 m en x i en z
attribute float aCol;
attribute float aLevel; // nivell de pintat (scripts/flattiles.mjs)
uniform float uSize;
uniform vec3 uRole[32];
uniform vec2 uRoleEx[32];      // x = emissió, y = alçada on es comença a fondre (0 = mai)
uniform sampler2D uPal;        // paleta: una fila de texels (R = rol, G = modulació); sense límit d'uniforms
uniform float uH, uPx;
varying vec3 vC;
varying vec2 vP;
varying float vFade, vEmit, vLamp;
varying float vRole;
varying float vPool;
varying float vGarden;
uniform float uGardenRole;
uniform vec4 uRailFx; // rols de la via: x = travessa, y = carril, z = balast, w = esplanada
varying float vRail;  // 1 = travessa o carril (de lluny es fonen amb el balast), 2 = balast (gra de pedra)
varying vec3 vRailC;
void main() {
  vec2 p = ((aTile-256.*step(vec2(128.),aTile)) * 65536. + aPos) / 131.072;
  vP = p;
  vec4 pe = texelFetch(uPal, ivec2(int(aCol + .5), 0), 0);
  int r = int(pe.r + .5);
  vC = uRole[r] * pe.g;
  vEmit = uRoleEx[r].x;
  vRole = float(r);
  vLamp = (r == 8 || r == 5 || r == 18) ? 1. : 0.; // calçada, vorera i places
  vPool = r == 11 ? 1. : 0.;
  vGarden = float(r) == uGardenRole ? 1. : 0.;
  float f0 = uRoleEx[r].y;
  vFade = f0 > 0. ? smoothstep(f0, f0 * 2.6, f0 <= 1400. ? uPx * 1450. : uH) : 0.; // es fon quan seria més prim que un píxel
  float fr = float(r);
  vRail = (fr == uRailFx.x || fr == uRailFx.y) ? 1. : (fr == uRailFx.z || fr == uRailFx.w) ? 2. : 0.;
  vRailC = uRole[int(uRailFx.z + .5)];
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0., p.y, 1.);
  // per sota de qualsevol volum i just per davant del sòl; el nivell de pintat (0–63) dona l'ordre (més tard, més a prop)
  // Tres subnivells dins del mateix interval. La cota més propera
  // (.9999418) encara queda darrere del trànsit (.99994).
  gl_Position.z = gl_Position.w * (.99998 - (aLevel * 3. + pe.b) * 2e-7);
}
`;
export const flatFrag = /* glsl */ `
${groundCommon}
varying vec3 vC;
varying float vFade, vEmit, vLamp;
varying float vRole;
// informació: el rol del carrer; on la via s'ha fos (de lluny) o fora del terme, el sòl de sota (com abans, quan aquests
// píxels es descartaven a la passada d'informació i s'hi veia el sòl)
// (la capa plana es dibuixa amb mescla: alfa 1 substitueix la informació de sota, alfa 0 la deixa; el color sempre
// porta alfa 1 i, per tant, es substitueix com sense mescla). Una via fosa deixa la que hi ha a sota: per això el detall
// es dibuixa després del sòl i, de lluny (quan es fonen camins i voreres), el sòl abans de la capa plana (main.js).
uniform bool uWaterAlpha;
vec4 flatInfo(float sh) {
  if (uInfoOn < .5) return vec4(0.);
  if (terrainMask(vP) < .5) return vec4(0., 0., 0., 1.);
  if (vFade > .5) return vec4(0.);
  return vec4((32. + vRole) / 255., 0., sh, 1.);
}
varying float vPool;
varying float vGarden;
varying float vRail;
varying vec3 vRailC;
void main() {
  // Dins la làmina d'aigua l'eix només orienta el corrent. Pintar-lo
  // de nou afegiria una ratlla de color i d'ombra a la llera.
  if (vRole < .5 && groundSample(vP).a < .5) discard;
  vec4 fx = sampleFx(vP);
  if (vPool > .5) {
    // aigua de piscina vista des de dalt: el to de l'estil però sense el cian elèctric (menys saturat i més fosc),
    // amb el fons que varia suaument, el cel reflectit i il·luminada com la resta: de nit és fosca.
    // Els llums sota l'aigua (emit) es limiten a una lluïssor discreta.
    vec3 b = vC;
    float l = dot(b, vec3(.2126, .7152, .0722));
    b = mix(vec3(l), b, .8) * .74;
    float px = uPx;
    b *= .88 + .2 * vnoise(vP * .32) + .06 * vnoise(vP * 1.7 + uTime * vec2(.21, .13)) * smoothstep(.4, .1, px);
    float sh = shadowAt(vec3(vP.x, 0., vP.y));
    vec3 w = b * (uAmb * .95 + uSunCol * uSun.y * sh * .85) + uAmb * .07;
    w = mix(w, b * .55, min(vEmit, .22));
    gl_FragColor = outc(w, vP);
    pc_info = flatInfo(sh);
    return;
  }
  vec3 c = vC * mix(1., .93 + .12 * vnoise(vP * (vRole == 18. ? .32 : vRole == 8. ? .09 : vRole == 0. ? .05 : .16)), uGrain);
  if (vGarden > .5) c *= mix(vec3(1.), grassTex(vP, uPx), uGrain * (1. - uLush));

  if (vRail > .5) {
    // via del tren: travesses i carrils es fonen amb el balast quan serien més prims que un píxel (res de moaré);
    // el balast té gra de pedra picada (de prop) i clapes de brutícia (sempre)
    float pxr = uPx;
    vec3 bal = vRail > 1.5 ? c : vRailC;
    float stone = h12(floor(vP / .11)) * .6 + h12(floor(vP / .23) + 5.) * .4;
    bal *= mix(1., (.8 + .4 * stone) * mix(1., .9 + .2 * vnoise(vP * .6), .8), uGrain * smoothstep(.3, .08, pxr));
    bal *= mix(1., .92 + .16 * vnoise(vP * .13 + 3.), uGrain);
    c = vRail > 1.5 ? bal : mix(c, bal, vFade);
  } else if (vFade > 0.) {
    vec3 g = mix(groundSample(vP).rgb, uUnder, textureLod(uFx, uvOf(vP), 1.6).r * .5 * uGrain);
    c = mix(c, g, vFade * .85);
  }
  if (vRole > .5 && vRole < 2.5) {
    // corriols i pistes: de lluny, una línia clara que es llegeix sobre qualsevol sòl; de prop, terra trepitjada a clapes
    float near = smoothstep(.9, .3, uPx) * uGrain;
    if (near > 0.) c = mix(c, groundSample(vP).rgb, near * (.25 + .4 * vnoise(vP * .22) * vnoise(vP * .9 + 7.)));
  }
  float ao = 1. - uAO * .85 * smoothstep(.02, .55, fx.b);
  float hs = mix(1., .15 + 1.3 * fx.g + .08 * (1. - smoothstep(.05, .46, fx.g)), uHill);
  float ndl = uSun.y;
  float gsh = shadowAt(vec3(vP.x, 0., vP.y), smoothstep(.08, .58, fx.b));
  float lush = uLush * smoothstep(0., .3, uGrain);
  if (lush > 0. && vGarden > .5) {
    vec4 f = velvet(vP, uPx, gsh, 0., 0.);
    c = mix(c, c * f.rgb, lush); ndl = mix(ndl, f.a, lush);
  }
  vec3 lit = shade(c, ndl * hs, gsh, ao);

  c = mix(lit, c, vEmit);
  if (uLamps > 0.) {
    // fanals reals: bassal de llum ampli i el punt del llum, filtrats per la mida del píxel (no parpellegen)
    float px = uPx;
    c += uLampCol * uLamps * (lampsAt(vP, 4.2, px) * .85 + lampsAt(vP, .55, px) * 2.2 + .012);
  }
  gl_FragColor = outc(c, vP);
  if (uWaterAlpha && vRole < .5) gl_FragColor.a = 0.;
  pc_info = flatInfo(gsh);
}
`;

// ---------------- Edificis ----------------
// Tanques, bardisses i mobiliari sota una capçada: els arbres es pinten a terra, després dels volums, i tot el que és
// 3D (encara que faci un metre) quedava dibuixat per sobre de la copa. Es descarta el que queda per sota de l'alçada
// de la capçada al punt de terra que es veu en aquell píxel (textura d'alçades de capçades, la de l'ombra dels arbres).
const underCanopy = /* glsl */ `
uniform sampler2D uTreeH;
uniform vec4 uTHRect;
uniform vec2 uTHUV;
uniform float uTreeScale;
bool underCanopy(int kind, vec3 w) {
  if (uTHRect.z <= 0. || !(kind == 5 || kind == 6 || kind == 9)) return false;
  vec2 g = cameraPosition.xz + (w.xz - cameraPosition.xz) * cameraPosition.y / max(cameraPosition.y - w.y, 1.);
  vec2 tu = (g - uTHRect.xy) / uTHRect.zw;
  if (min(tu.x, tu.y) <= 0. || max(tu.x, tu.y) >= 1.) return false;
  return texture2D(uTreeH, tu * uTHUV).r * 9. * uTreeScale > w.y + .5;
}
`;
const buildDecode = /* glsl */ `
// x, z dins la peça de 500 m (passos de 7,6 mm); y en passos de 400 m / 65535; en bytes (un sol búfer per vèrtex)
attribute vec4 aPosA; // x, y
attribute vec2 aPosB; // z
#define aPos vec3(aPosA.x + aPosA.y * 256., aPosA.z + aPosA.w * 256., aPosB.x + aPosB.y * 256.)
attribute vec2 aTile; // peça de 500 m en x i en z
attribute vec4 aCol;
uniform float uSize;
uniform float uYR;
vec3 decodePos() { return vec3(((aTile.x-256.*step(128.,aTile.x)) * 65536. + aPos.x) / 131.072, aPos.y * uYR / 65535., ((aTile.y-256.*step(128.,aTile.y)) * 65536. + aPos.z) / 131.072); }
`;
export const buildVert = /* glsl */ `
${buildDecode}
varying vec3 vW;
varying vec4 vA;
// Dibuix de la coberta: xy = direcció del pendent (igual als tres vèrtexs de la cara), zw = coordenades al llarg i a
// través del pendent. A les cares de teula i de planxa, el byte d'oclusió porta la direcció (scripts/roofdir.mjs).
varying vec4 vRoof;
void main() {
  vec3 p = decodePos();
  vW = p;
  vA = aCol; // r = tipus de coberta, g = variació, b = ús, a = oclusió (0 base, 1 dalt) o direcció del pendent (cobertes)
  float az = aCol.a * (255. / 256.) * 6.2831853;
  vec2 rsd = vec2(cos(az), sin(az));
  vRoof = vec4(rsd, dot(p.xz, rsd), dot(p.xz, vec2(-rsd.y, rsd.x)));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}
`;
export const buildFrag = /* glsl */ `
${common}
uniform vec3 uRoof[5];
uniform float uRoofVar;
uniform vec3 uWall;
uniform float uWallMix;
uniform float uBuildMode;   // 0 tipus de coberta, 1 alçada, 2 ús
uniform vec3 uRamp[5];
uniform float uRampMax;
uniform vec3 uUse[7];
uniform float uWindows;
uniform vec3 uWindowCol;
uniform float uBuildFlat;   // 1 = sense llum (pla, gràfic)
uniform float uRoofReal;    // 0..1: quant es fa servir el material real de cada coberta en comptes del color de l'estil
uniform vec3 uTreeA, uTreeB; // per a les bardisses (tipus 6)
uniform vec3 uPoolCol, uRimCol; // piscines en 3D (tipus 7 aigua, 8 coronament)
uniform float uPx, uH;          // metres per píxel a terra i alçada de la càmera
// mida del píxel sobre un pla horitzontal a l'alçada y (més a prop de la càmera, píxels més petits); 1,27 = mitjana de
// |cos| + |sin|, el que donava fwidth segons l'orientació de la coberta (ara totes les cobertes canvien de detall alhora)
float pxAt(float y) { return uPx * max(1. - y / uH, .05) * 1.27; }
varying vec3 vW;
varying vec4 vA;
varying vec4 vRoof;
uniform float uRoofAz; // 1 = les dades porten la direcció del pendent de cada cara (map.json: roofAz)
${underCanopy}
// Direcció del pendent (sd) i coordenades al llarg (s) i a través (t) per col·locar el dibuix de la coberta.
// Amb la normal per píxel (derivades), un error de mil·lèsimes de grau multiplicat per coordenades de quilòmetres
// movia el dibuix metres: a les teulades inclinades les fileres eren soroll. Ara la direcció ve del vèrtex, exacta.
void roofFrame(vec3 n, vec3 w, out vec2 sd, out float s, out float t) {
  if (length(n.xz) > .08 && uRoofAz > .5) { sd = vRoof.xy; s = vRoof.z; t = vRoof.w; return; }
  sd = length(n.xz) > .08 ? normalize(n.xz) : vec2(.7071);
  s = dot(w.xz, sd); t = dot(w.xz, vec2(-sd.y, sd.x));
}
// detall de material de la coberta segons el tipus (dada del cadastre): fileres de teules en el sentit del pendent,
// rajoles als terrats, ondulat a les naus. Tot filtrat per la mida del píxel: quan seria més petit, es queda la mitjana.
// Fileres que no desapareixen amb el zoom: quan el període seria massa petit per als píxels, es dobla (potències de 2,
// amb fosa entre nivells), de manera que sempre es veu l'estriat de les teules o la quadrícula de rajoles, sense parpelleig.
float rowsLod(float s, float P, float px, out float amp) {
  float lv = max(0., log2(px * 3.4 / P));
  float l0 = floor(lv), f = smoothstep(0., 1., lv - l0);
  float p0 = P * exp2(l0);
  float r0 = smoothstep(0., .85, fract(s / p0)), r1 = smoothstep(0., .85, fract(s / (p0 * 2.)));
  amp = 1. / (1. + lv * .3);
  return mix(r0, r1, f);
}
float gridLod(vec2 q, float P, float px, out float amp) {
  float lv = max(0., log2(px * 3.4 / P));
  float l0 = floor(lv), f = smoothstep(0., 1., lv - l0);
  float p0 = P * exp2(l0);
  vec2 g0 = abs(fract(q / p0) - .5) * 2., g1 = abs(fract(q / (p0 * 2.)) - .5) * 2.;
  float w0 = 1. - 1.4 * px / p0, w1 = 1. - 1.4 * px / (p0 * 2.);
  // vora de la junta d'un píxel d'ample (abans era gairebé dura: les juntes sortien amb gruixos desiguals)
  float e0 = px / p0, e1 = px / (p0 * 2.);
  float j0 = smoothstep(w0 - e0, w0 + e0, max(g0.x, g0.y)), j1 = smoothstep(w1 - e1, w1 + e1, max(g1.x, g1.y));
  amp = 1. / (1. + lv * .3);
  return mix(j0, j1, f);
}
vec3 roofDetail(int kind, vec3 n, vec3 w, float var) {
  vec3 k = vec3(1.);
  vec2 sd; float s, t;
  roofFrame(n, w, sd, s, t);
  float px = pxAt(w.y);
  float coarseDirt = vnoise(w.xz * .35 + var * 50.);
  float dirt = mix(coarseDirt, vnoise(w.xz * 1.3), .4 * (1. - smoothstep(.2, .7, px)));
  // regalims: soroll estirat en el sentit del pendent (la pluja baixa per la coberta)
  float streak = vnoise(vec2(t * 1.6, s * .12) + var * 20.);
  if (kind == 0) {
    float a = smoothstep(.9, .25, px / .32);
    float row = fract(s / .32);
    float cIdx = floor(t / .22 + .5 * step(.5, fract(s / .64)));
    float can = abs(fract(t / .22 + .5 * step(.5, fract(s / .64))) - .5) * 2.;
    // cada teula, un to una mica diferent (cuites diferents), més vermellós o més terrós
    float th = h12(vec2(cIdx, floor(s / .32)) + var * 7.);
    vec3 tileTone = mix(vec3(1.), mix(vec3(1.05, .98, .94), vec3(.95, .96, .98), th), .6);
    float ampR; float rw = rowsLod(s, .32, px, ampR);
    k *= mix(1., .74 + .34 * rw, ampR * .95);                                       // fileres, a tots els zooms
    k *= mix(vec3(1.), tileTone * (.84 + .26 * (1. - can * can)), a);              // canals i teules soltes, de prop
    k *= .96 + .08 * dirt;
    k *= 1. - .05 * smoothstep(.6, .9, streak);              // brutícia pendent avall
    // de zoom mitjà: clapes de teules canviades i descolorides (1–3 m), visibles quan les fileres ja no ho són
    float mott = vnoise(vec2(t, s) * .75 + var * 13.) * .65 + vnoise(vec2(t, s) * 1.9 + 4.) * .35;
    k *= mix(vec3(1.), mix(vec3(1.05, .99, .95), vec3(.94, .95, .97), mott), smoothstep(1.6, .5, px) * .5);
  } else if (kind == 1 || kind == 2) {
    // pedaços de reparació i impermeabilització: cel·les grans amb un to diferent
    vec2 pc = floor(w.xz / 4.3 + vnoise(w.xz * .2) * .8);
    float patchT = h12(pc + var * 3.);
    k *= mix(1., .95 + .1 * patchT, step(.6, patchT) * .5);
    if (kind == 1) {
      float a = smoothstep(.8, .2, px / .3);
      float ampG; float joint = gridLod(w.xz + var * 3., .3, px, ampG);
      float tt = h12(floor((w.xz + var * 3.) / .3) + var);
      k *= 1. - .2 * joint * ampG;                                                   // junts de rajola, a tots els zooms
      k *= mix(1., .93 + .14 * tt, a);
    } else {
      float a = smoothstep(.6, .15, px / .12); // grava
      k *= mix(1., .9 + .2 * h12(floor(w.xz / .12)), a * .6);
    }
    k *= .96 + .08 * dirt;
    k *= 1. - .04 * smoothstep(.65, .9, vnoise(w.xz * .55 + 9.)); // taques d'aigua estancada, molt suaus
  } else if (kind == 3) {
    float a = smoothstep(.9, .25, px / .2);
    float cor = sin(t / .2 * 6.2832) * .5 + .5;
    float seam = smoothstep(.93, .99, abs(fract(s / 1.1) - .5) * 2.) * smoothstep(.9, .3, px / 1.1);
    k *= mix(1., .88 + .2 * cor, a) * (.95 + .1 * dirt) * (1. - .12 * seam);
    k = mix(k, k * vec3(1.06, .94, .86), smoothstep(.75, .95, streak) * .2); // una mica de rovell
  } else {
    k *= .95 + .1 * dirt;
  }
  return k;
}
// relleu de la coberta: normal pertorbada (xyz) i oclusió (w). Teula àrab: canals i cobertores alternats a través del
// pendent (secció de cosinus, 22 cm), cada filera de 32 cm munta sobre la de baix (esglaó i ombra sota el llavi).
// Planxa: ondulat. Tot filtrat per la mida del píxel: de lluny queda l'esglaó de filera, que es dobla (sense parpelleig).
vec4 roofBump(int kind, vec3 n, vec3 w, float var) {
  if (n.y > .985 || (kind != 0 && kind != 3) || (kind == 3 && pxAt(w.y) >= .1)) return vec4(n, 1.);
  vec2 sd; float s, t;
  roofFrame(n, w, sd, s, t);
  vec2 pd = vec2(-sd.y, sd.x);
  vec3 P = normalize(vec3(pd.x, 0., pd.y)), D = normalize(cross(P, n));
  if (dot(D.xz, sd) < 0.) D = -D; // D: pendent avall
  float px = pxAt(w.y);
  float gs = 0., gt = 0., ao = 1.;
  if (kind == 0) {
    float a = smoothstep(.07, .03, px);                 // canals visibles quan cada teula fa ≥ 4 píxels (amb 3 es llegien com a soroll)
    float row = floor(s / .32), u = t / .22 + .5 * mod(row, 2.);
    float c = cos(6.2832 * u);                           // 1 = cresta (cobertora), -1 = fons del canal
    gt = .045 * 6.2832 / .22 * sin(6.2832 * u) * a;      // inclinació a través del pendent (secció corba de 4,5 cm)
    ao *= mix(1., .7 + .3 * (.5 + .5 * c), a);           // el fons del canal és més fosc (oclusió)
    // esglaó de filera a tots els zooms (període que es dobla de lluny)
    float lv = max(0., log2(px * 3.4 / .32)), l0 = floor(lv), fl = smoothstep(0., 1., lv - l0);
    for (int j = 0; j < 2; j++) {
      float p0 = .32 * exp2(l0 + float(j)), ph = fract(s / p0), wd = clamp(2.5 * px / p0, .06, .5);
      float x = clamp((ph - (1. - wd)) / wd, 0., 1.);
      float wj = j == 0 ? 1. - fl : fl;
      gs += .35 * (1. - 6. * x * (1. - x) / wd) * wj;
      ao *= 1. - .28 * smoothstep(.0, .12, ph) * smoothstep(.3, .12, ph) * wj / (1. + lv * .5); // ombra sota el llavi
    }
    gs /= 1. + lv * .2;
  } else {
    float a = smoothstep(.1, .025, px);
    float c = cos(6.2832 * t / .2);
    gt = -.025 * 6.2832 / .2 * sin(6.2832 * t / .2) * a;
    ao *= mix(1., .82 + .18 * (.5 + .5 * c), a);
  }
  return vec4(normalize(n - P * gt - D * gs), ao);
}
// finestres a les façanes (es veuen a les vores de la imatge): plantes de 3 m, buits cada ~2,8 m, filtrats
float windowsAt(vec3 n, vec3 w) {
  vec2 tg = normalize(vec2(-n.z, n.x) + 1e-4);
  float u = dot(w.xz, tg), v = w.y;
  float fu = fwidth(u) + 1e-4, fv = fwidth(v) + 1e-4;
  float a = smoothstep(.55, .22, max(fu / 2.8, fv / 3.));
  float cu = abs(fract(u / 2.8) - .5) * 2., cv = fract(v / 3.);
  float win = (1. - smoothstep(.42, .42 + fu / 1.4, cu)) * smoothstep(.3, .3 + fv / 3., cv) * (1. - smoothstep(.78, .78 + fv / 3., cv));
  return win * a * step(3., v);
}
// materials reals de coberta (sRGB → lineal), triats per edifici: teula envellida, rajola catalana, tela asfàltica,
// grava, formigó, planxa. Cap blanc pur: a la realitat els terrats són terrosos i grisos.
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
// informació d'un edifici (la de buildInfoFrag)
vec4 buildInfo(int kind, vec3 n, float sh) {
  float id = kind == 6 ? 64. : kind == 7 ? 43. : kind == 8 ? 42. : n.y > .4 ? 80. + float(kind) : 90.;
  return vec4(id / 255., clamp(vW.y / 100., 0., 1.), sh, 1.);
}
vec3 realRoof(int kind, float r) {
  float k = floor(r * 6.);
  if (kind == 0) return lin(k < 1. ? vec3(.80, .41, .24) : k < 2. ? vec3(.71, .33, .21) : k < 3. ? vec3(.84, .50, .31) : k < 4. ? vec3(.64, .30, .21) : k < 5. ? vec3(.76, .45, .33) : vec3(.56, .31, .24));
  if (kind == 1) return lin(k < 1. ? vec3(.76, .44, .30) : k < 2. ? vec3(.70, .40, .29) : k < 3. ? vec3(.81, .54, .38) : k < 4. ? vec3(.67, .45, .34) : k < 5. ? vec3(.77, .50, .40) : vec3(.72, .59, .46));
  if (kind == 2) return lin(k < 1. ? vec3(.80, .69, .56) : k < 2. ? vec3(.75, .61, .49) : k < 3. ? vec3(.84, .74, .61) : k < 4. ? vec3(.72, .55, .44) : k < 5. ? vec3(.78, .65, .53) : vec3(.68, .64, .58));
  if (kind == 3) return lin(k < 1. ? vec3(.64, .67, .69) : k < 2. ? vec3(.56, .60, .62) : k < 3. ? vec3(.72, .71, .68) : k < 4. ? vec3(.47, .54, .58) : k < 5. ? vec3(.66, .58, .52) : vec3(.58, .63, .60));
  return lin(k < 3. ? vec3(.68, .65, .60) : vec3(.60, .57, .53));
}
vec3 ramp(float t) {
  t = clamp(t, 0., 1.) * 4.;
  int i = int(min(floor(t), 3.));
  return mix(uRamp[i], uRamp[i + 1], t - float(i));
}
// mobiliari de carrer (tipus 9): paleta fixa, lleugerament tenyida pel color de façana de l'estil perquè hi lligui
// 0 acer fosc, 1 galvanitzat, 2 fusta, 3 verd, 4 groc, 5 blau, 6 vidre fumat, 7 formigó, 8 lluminària, 9 ferro colat
vec3 propCol(int k) {
  vec3 c = k == 0 ? vec3(.17, .18, .19) : k == 1 ? vec3(.50, .52, .53) : k == 2 ? vec3(.47, .33, .21) : k == 3 ? vec3(.20, .40, .26) : k == 4 ? vec3(.80, .66, .16)
    : k == 5 ? vec3(.20, .38, .62) : k == 6 ? vec3(.36, .42, .46) : k == 7 ? vec3(.66, .64, .60) : k == 8 ? vec3(.86, .86, .82) : vec3(.30, .22, .18);
  return mix(c, c * (.5 + uWall), .3);
}
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (dot(n, cameraPosition - vW) < 0.) n = -n; // orientada cap a la càmera: a les façanes n.y ≈ 0 i el signe era aleatori
  int kind = int(vA.r * 255. + .5), use = int(vA.b * 255. + .5);
  bool slate = kind < 5 && use >= 128;
  if (slate) use -= 128;
  if (underCanopy(kind, vW)) discard;
  float var = vA.g - .5;
  // tipus 5 = murs i tanques de parcel·la (color de façana), 6 = bardisses (to dels arbres, amb grumolls)
  vec3 col = kind < 5 ? uRoof[min(kind, 4)] * (1. + var * uRoofVar * 2.) : kind == 5 ? uWall * (.92 + var * .3) : kind == 6 ? mix(uTreeA, uTreeB, .45 + var * .6) * (.8 + .4 * vnoise(vW.xz * 2.3 + vW.y)) : kind == 8 ? uRimCol * (.94 + var * .12) : kind == 9 ? propCol(use) * (.85 + vA.g * .3) : uPoolCol;
  if (kind == 7) {
    // aigua de piscina en 3D: més clara on és poc fonda, més fosca a la fondària; càustiques que es mouen al fons
    // (només amb sol), el cel reflectit i l'ombra real del coronament a la vora
    float deep = vA.b;
    vec3 b = mix(vec3(dot(uPoolCol, vec3(.2126, .7152, .0722))), uPoolCol, .85) * mix(1.12, .55, deep);
    float pxw = pxAt(vW.y);
    vec2 q = vW.xz * 1.7 + uTime * vec2(.13, .08);
    float c1 = vnoise(q + vnoise(q * .7 + 3.) * 1.3), c2 = vnoise(q * 1.9 + 11.);
    float caus = smoothstep(.55, .95, 1. - abs(c1 - c2) * 2.6) * smoothstep(.12, .03, pxw);
    float shw = shadowAt(vW + vec3(0., .05, 0.));
    vec3 w = b * (uAmb * .9 + uSunCol * uSun.y * shw * (.8 + .55 * caus)) + uAmb * .06;
    gl_FragColor = outc(w, vW.xz);
    if (uInfoOn > .5) { float lamI = max(dot(n, uSun), 0.); pc_info = buildInfo(kind, n, shadowAt(vW + n * normalBias(n, lamI))); }
    else pc_info = vec4(0.);
    return;
  }
  if (uBuildMode > .5 && uBuildMode < 1.5 && kind < 5) col = ramp(vW.y / uRampMax);
  if (uBuildMode > 1.5 && kind < 5) col = uUse[use] * (1. + var * uRoofVar);
  if (uBuildMode < .5 && uRoofReal > 0. && kind < 5) col = mix(col, realRoof(kind, fract(vA.g * 7.31 + .13)) * (1. + var * .16), uRoofReal);
  if (slate && n.y > .4 && uBuildMode < .5) {
    vec3 stone = lin(vec3(.32, .355, .395)) * (1. + var * .19);
    col = mix(col, stone, .5 + .5 * uRoofReal);
  }
  float lam = max(dot(n, uSun), 0.);
  float sh = shadowAt(vW + n * normalBias(n, lam)); // més desplaçament com més rasant: evita l'acne
  vec3 c;
  if (n.y > .4) {
    if (kind < 5) col *= mix(roofDetail(kind, n, vW, var), vec3(1.), uBuildFlat);
    // la llum de la coberta amb el relleu de les teules (l'ombra projectada continua mirant la normal geomètrica)
    float lamB = lam;
    // (el relleu no pot apagar ni encendre del tot un píxel: amb llum rasant, l'esglaó de filera — de 2 o 3 píxels —
    // feia un clapejat negre de sal i pebre a les vessants d'esquena al sol)
    if (kind < 5 && uBuildFlat < .5) { vec4 rb = roofBump(kind, n, vW, var); lamB = clamp(dot(rb.xyz, uSun), lam * .6, lam * 1.4 + .07); col *= rb.w; }
    c = mix(shade(col, lamB * 1.05, sh, 1.), col, uBuildFlat);
    if (uWindows > 0. && kind < 4) {
      vec2 f = fract(vW.xz / 2.6) - .5;
      float on = step(h12(floor(vW.xz / 2.6) + 3.7), uWindows * .22) * step(var, .1);
      c += uWindowCol * on * step(max(abs(f.x), abs(f.y)), .14);
    }
  } else {
    vec3 wall = kind >= 8 ? col : mix(uWall, col, uWallMix);
    float wn = 0.; // finestres de façana desactivades: vistes de biaix des de dalt fan puntets
    vec3 lw = shade(wall, lam, sh, mix(.3, 1., smoothstep(0., .9, vA.a)));
    lw = mix(lw, lw * .5 + uAmb * wall * .12, wn * .7); // vidre fosc (mai més clar que la paret)
    c = mix(lw, wall * mix(.55, .8, lam), uBuildFlat);
  }
  gl_FragColor = outc(c, vW.xz);
  pc_info = uInfoOn > .5 ? buildInfo(kind, n, sh) : vec4(0.);
}
`;

// Profunditat des del sol (mapa d'ombres)
export const depthVert = /* glsl */ `
${buildDecode}
uniform mat4 uLightVP;
void main() {
  gl_Position = uLightVP * vec4(decodePos(), 1.);
}
`;
export const depthFrag = /* glsl */ `void main() { gl_FragColor = vec4(1.); }`;

// ================= Passada d'informació =================
// Cada píxel guarda: R = identificador de superfície, G = alçada (m/100), B = llum (1) o ombra (0), A = 1 si és edifici.
// Identificadors: 0 fora del terme, 1..15 classe del sòl + 1, 32 + rol de carrer, 64 arbre, 80 + tipus de coberta, 90 façana.
export const groundInfoFrag = /* glsl */ `
${groundCommon}
void main() {
  vec2 p = vP;
  if (terrainMask(p) < .5) { gl_FragColor = vec4(0.); return; }
  gl_FragColor = groundInfo(p, shadowAt(vec3(p.x, 0., p.y)));
}
`;
// Pre-passada de la informació del sòl (només amb MRT i de lluny, quan camins i voreres ja es fonen): escriu la
// informació del sòl abans de la capa plana, i el color no el toca (alfa 0 a la primera sortida). Així a sota d'una via
// fosa (que deixa la informació de sota) hi ha la del sòl, sense haver d'ombrejar el color del sòl sota els carrers.
export const groundPreInfoFrag = /* glsl */ `
${groundCommon}
void main() {
  vec2 p = vP;
  gl_FragColor = vec4(0.);
  pc_info = terrainMask(p) < .5 ? vec4(0., 0., 0., 1.) : vec4(groundInfo(p, shadowAt(vec3(p.x, 0., p.y))).rgb, 1.);
}
`;
export const flatInfoVert = flatVert;
export const flatInfoFrag = /* glsl */ `
${groundCommon}
varying float vRole;
varying float vFade;
void main() {
  if (terrainMask(vP) < .5) discard;
  if (vRole < .5 && groundSample(vP).a < .5) discard;
  // les vies menors que de lluny ja s'han fos amb el que tenen a sota (travesses, carrils, marques, vorades) tampoc
  // no compten a la passada d'informació: allà sortien com a ratlles trencades i moaré
  if (vFade > .5) discard;
  gl_FragColor = vec4((32. + vRole) / 255., 0., shadowAt(vec3(vP.x, 0., vP.y)), 0.);
}
`;
export const treesInfoFrag = treesFrag.replace(/void main\(\) \{[\s\S]*$/, `
void main() {
  if (uTreeOn < .5) discard;
  vec2 p = vP;
  float CELL = 3.3 * uTreeScale;
  vec4 fx = sampleFx(p);
  if (fx.r < .01) discard;
  float h;
  if (uPx > 2. * uTreeScale) {
    if (fx.r < .5) discard;
    h = 9.;
  } else {
    vec3 n; float id, rim, pine;
    h = crown(p, CELL, n, id, rim, pine);
    if (h <= 0.) discard;
  }
  gl_FragColor = vec4(64. / 255., h / 100., shadowAt(vec3(p.x, h, p.y)), 0.);
}
`);
export const buildInfoFrag = /* glsl */ `
${common}
${underCanopy}
varying vec3 vW;
varying vec4 vA;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (dot(n, cameraPosition - vW) < 0.) n = -n; // orientada cap a la càmera: a les façanes n.y ≈ 0 i el signe era aleatori
  int kind = int(vA.r * 255. + .5);
  if (underCanopy(kind, vW)) discard;
  float id = kind == 6 ? 64. : kind == 7 ? 43. : kind == 8 ? 42. : n.y > .4 ? 80. + float(kind) : 90.;
  float lam = max(dot(n, uSun), 0.);
  gl_FragColor = vec4(id / 255., clamp(vW.y / 100., 0., 1.), shadowAt(vW + n * normalBias(n, lam)), 1.);
}
`;
// passada prèvia de l'alçada de les capçades (vegeu uTreeH): el quad cobreix uTHRect
export const treeHVert = /* glsl */ `
uniform vec4 uTHRect;
varying vec2 vP;
void main() { vP = uTHRect.xy + uv * uTHRect.zw; gl_Position = vec4(position.xy, 0., 1.); }
`;
export const treeHFrag = treesFrag.replace(/void main\(\) \{[\s\S]*$/, `
void main() { gl_FragColor = vec4(crownH(vP, 3.3 * uTreeScale) / (9. * uTreeScale), 0., 0., 1.); }
`);
