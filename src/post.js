import { shoreGLSL } from './shore-glsl.js';
// Passada final. Cada estil és un "mode": un shader de pantalla que redibuixa el mapa a partir de
//   tColor: el render il·luminat de l'escena (HDR lineal),
//   tInfo:  què hi ha a cada píxel (identificador, alçada, ombra, edifici),
//   tFx / tHeight / tMask: densitat d'arbres i relleu, alçada del terreny i terme municipal.
// Tot el que té forma (cel·les, línies, punts) s'ancora a coordenades del món: no "neda" en desplaçar.
import * as THREE from 'three';
import { waterCopyShader } from './rivers.js';
import { OWN_MODES } from './styles.js';
import { cloudGLSL, lampsGLSL, treeGLSL, MOBILE } from './shaders.js';

const vert = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

// hash i soroll de valor, compartits per la passada final, el camp i la textura de detall
const noiseGLSL = /* glsl */ `
float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}
float cn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}
`;
const head = /* glsl */ `
uniform sampler2D tColor, tInfo, tFx, tHeight, tMask, tDepth;
// camp precalculat de l'estil (mode.field) a baixa resolució, i textura de detall tileable (128², 4 octaves)
uniform sampler2D tField, tDetail;
uniform vec3 uFieldRect;   // x0, z0 i mida (m) del camp
vec4 fieldAt(vec2 w) { return texture2D(tField, (w - uFieldRect.xy) / uFieldRect.z); }
vec4 detailAt(vec2 p) { return texture2D(tDetail, p); }
uniform vec3 uCamZ;      // near, far, alçada de càmera (per passar de profunditat a alçada)
uniform float uAO;       // força de l'oclusió ambiental entre volums (0 = cap)
uniform float uAOJit;    // llavor del soroll de l'AO: canvia a cada fotograma només amb l'antiparpelleig (sense, quiet)
uniform vec2 uRes;
uniform vec4 uView;      // centre (x, z) i mitja amplada / alçada visibles, en metres
uniform float uMpp;      // metres per píxel
uniform float uSize,uBorder;
uniform vec3 uAtlasRect;
uniform sampler2D uAtlasMask;
uniform float uHeightPx;
uniform vec3 uBgD;       // fons fora del terme (sRGB)
${shoreGLSL}
uniform vec2 uMarineOrigin;
uniform float uSea;      // 1 si la màscara porta el mar (mar.js)
uniform vec3 uSeaC[2];   // color arran de costa i mar endins (sRGB)
uniform vec2 uLight;     // direcció cap al sol, a la pantalla (x dreta, y amunt)
uniform vec2 uShadowW;   // desplaçament de l'ombra per metre d'alçada, al món
uniform vec3 uC[12];
uniform float uP[8];
uniform bool uHistoryPass;
uniform float uExposure, uContrast, uSat, uGrain, uGrainPx, uVignette;
uniform vec3 uTint;
varying vec2 vUv;
// capa opcional per sobre de tot (núvols): rgb premultiplicat en sRGB i opacitat. Es compon després de l'AO i del retall al terme.
vec4 gOver = vec4(0.);

float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}
${cloudGLSL}
${lampsGLSL}
${treeGLSL}
vec2 worldOf(vec2 uv) { return uView.xy + (uv * 2. - 1.) * uView.zw * vec2(1., -1.); }
vec2 uvOfW(vec2 w) { return ((w - uView.xy) / uView.zw * vec2(1., -1.) + 1.) * .5; }
vec2 texUV(vec2 w) { return vec2(w.x / uSize, 1. - w.y / uSize); }
float maskAt(vec2 w) {
  vec2 edge = min(w, uSize-w)+uBorder;
  float m=texture2D(tMask, (texUV(w)*uSize+uBorder)/(uSize+2.*uBorder)).r * smoothstep(0., 25., min(edge.x,edge.y));
  if(uAtlasRect.z>0. && m<.999){
    vec2 q=(w+uAtlasRect.xy)*uAtlasRect.z;
    vec2 uv=vec2(q.x,1.-q.y);
    // Preserve coastal coverage. A partially filtered municipal edge on
    // continuous inland ground is not an outer boundary of the atlas.
    if(m<.01) {
      float atlas=textureLod(uAtlasMask,uv,0.).r;
      // A la frontera exterior no ampliem una cel·la parcial de la vista
      // regional sobre la vora fina. La costa real es resol a coastAt.
      m=uShore.z>0. && atlas<.995 && min(edge.x,edge.y)>25. ? 0. : atlas;
    }
    else if(textureLod(uAtlasMask,uv,1.).r>.999) m=1.;
  }
  return m;
}
vec3 tone(vec3 c) {
  c *= uExposure;
  c = c * (1. + c * .15) / (1. + c * .52) * 1.17;
  c = mix(c, c * c * (3. - 2. * c), uContrast);
  return pow(max(c, 0.), vec3(1. / 2.2));
}
vec3 colorUV(vec2 uv) { return tone(texture2D(tColor, uv).rgb); }
vec3 colorAt(vec2 w) { return colorUV(uvOfW(w)); }
vec4 infoUV(vec2 uv) { return texelFetch(tInfo, clamp(ivec2(uv * uRes), ivec2(0), ivec2(uRes) - 1), 0); }
vec4 infoAt(vec2 w) { return infoUV(uvOfW(w)); }
vec4 infoLod(vec2 w, float lod) { return textureLod(tInfo, uvOfW(w), lod); }
int idOf(vec4 i) { return int(i.r * 255. + .5); }
bool isBuild(int id) { return id >= 80; }
bool isTree(int id) { return id == 64; }
bool isWater(int id) { return id == 15 || id == 32 || id == 43; }
bool isGreenGround(int id) { return id == 3 || id == 4 || id == 6 || id == 10 || id == 11 || id == 12 || id == 46; }
bool isGreen(int id) { return isTree(id) || isGreenGround(id); }
bool isRoad(int id) { return id == 40 || id == 44 || id == 50 || id == 41; }
bool isPaved(int id) { return (id >= 33 && id <= 41) || id == 44 || id == 45 || id == 50; }
float lumOf(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
float hgt(ivec2 t) { vec3 v = texelFetch(tHeight, clamp(t, ivec2(0), ivec2(int(uHeightPx) - 1)), 0).rgb; return (v.g * 65280. + v.b * 255.) * .1; }
float elevAt(vec2 w) {
  vec2 uv = texUV(w) * uHeightPx - .5;
  ivec2 i = ivec2(floor(uv)); vec2 f = fract(uv);
  return mix(mix(hgt(i), hgt(i + ivec2(1, 0)), f.x), mix(hgt(i + ivec2(0, 1)), hgt(i + ivec2(1, 1)), f.x), f.y);
}
// ombra del relleu: el terreny que hi ha entre el punt i el sol el tapa (Collserola sobre les valls).
// e0 = altitud del punt (m) més l'alçada de l'objecte; retorna 1 al sol, 0 a l'ombra.
// min(1 − smoothstep(elev_s − s − e0)) = 1 − smoothstep(max(elev_s − s) − e0): el màxim només depèn del lloc i del sol,
// i es precalcula un cop per estil (tRelief, ~4 m per texel). Així és una lectura en lloc de 40.
uniform sampler2D tRelief;
uniform float uRelief;
float reliefHorizon(vec2 w) {
  float H = -1e4, s = 4.;
  for (int i = 0; i < 10; i++) { H = max(H, elevAt(w - uShadowW * s) - s); s *= 1.55; }
  return H;
}
float reliefShadow(vec2 w, float e0) {
  if (uRelief > .5) return 1. - smoothstep(-2., 6., texture2D(tRelief, texUV(w)).r - e0);
  float sh = 1., s = 4.;
  for (int i = 0; i < 10; i++) {
    float d = elevAt(w - uShadowW * s) - (e0 + s);
    sh = min(sh, 1. - smoothstep(-2., 6., d));
    s *= 1.55;
  }
  return sh;
}
// alçada sobre el terreny de cada píxel, a partir de la profunditat del render (càmera zenital)
float heightUV(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  return uCamZ.z - uCamZ.x * uCamZ.y / (uCamZ.y - d * (uCamZ.y - uCamZ.x));
}
// oclusió ambiental per camp d'alçades: quant tapen els volums del voltant (2 radis × 8 direccions)
// Piràmide de l'alçada màxima (blocs de 8, 32, 128 i 512 píxels): si res dins el radi de l'oclusió no és més alt que
// el píxel, totes les mostres donen pendent ≤ 0 i l'oclusió és exactament 1. Quatre lectures en lloc de 24.
uniform sampler2D tMax0, tMax1, tMax2, tMax3;
uniform float uAOSkip;
float mx4(sampler2D t, vec2 p, float r, float B) {
  ivec2 n = textureSize(t, 0) - 1, a = clamp(ivec2(floor((p - r) / B)), ivec2(0), n), b = clamp(ivec2(floor((p + r) / B)), ivec2(0), n);
  return max(max(texelFetch(t, a, 0).r, texelFetch(t, ivec2(b.x, a.y), 0).r), max(texelFetch(t, ivec2(a.x, b.y), 0).r, texelFetch(t, b, 0).r));
}
float maxAround(vec2 uv, float r) {
  vec2 p = uv * uRes;
  if (r * 2. <= 8.) return mx4(tMax0, p, r, 8.);
  if (r * 2. <= 32.) return mx4(tMax1, p, r, 32.);
  if (r * 2. <= 128.) return mx4(tMax2, p, r, 128.);
  if (r * 2. <= 512.) return mx4(tMax3, p, r, 512.);
  return 1e9;
}
float aoAt(vec2 uv, float h0) {
  if (uAO <= 0.) return 1.;
  // oclusió per horitzó: a cada direcció, el pendent màxim cap als volums del costat (3 passos fins a R).
  // Es sumen les dues direccions oposades: un pla inclinat s'anul·la (vessants nets) i la foscor baixa contínuament
  // amb la distància al mur (sense "ecos" a distàncies fixes).
  float occ = 0.;
  float R = max(3.2, min(6., uMpp * 3.));
  #ifdef AO_MAX
  if (uAOSkip > .5 && maxAround(uv, R / uMpp * 1.03 + 2.) <= h0) return 1.;
  #endif
  vec2 rp = vec2(R / uMpp) / uRes;
  // soroll de gradient intercalat, diferent a cada fotograma: l'antiparpelleig el promedia i no queden bandes
  float jt = fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))) + fract(uAOJit * 7.31) * 61.8);
  for (int i = 0; i < ${MOBILE ? 2 : 4}; i++) {
    float a = (float(i) + jt) * ${MOBILE ? '1.5708' : '.7854'};
    vec2 d = vec2(cos(a), sin(a)) * rp;
    float t2 = 0.;
    for (int k = 1; k <= 3; k++) {
      float f = (float(k) - fract(jt * 3.7)) / 3. + .02;
      // El pes baixa fins a zero al radi: abans un mur alt (pendent sempre > 2) enfosquia igual fins a R i allà es
      // tallava de cop (una banda a 3 m de cada façana, amb el soroll del mostreig a la vora). Les dues direccions
      // oposades se sumen a cada pas, amb el mateix pes: un pla inclinat continua anul·lant-se exactament.
      float wf = clamp(1. - f * f, 0., 1.);
      t2 = max(t2, (clamp((heightUV(uv + d * f) - h0) / (R * f), -2., 2.) + clamp((heightUV(uv - d * f) - h0) / (R * f), -2., 2.)) * wf);
    }
    occ += clamp(t2 * .5, 0., 1.);
  }
  return 1. - clamp(occ / ${MOBILE ? '2.' : '4.'}, 0., 1.) * .7;
}
// Oclusió a mitja resolució quan el radi és gran (≥ 8 píxels, és a dir, de prop): és un efecte suau i amb una quarta
// part de les mostres n'hi ha prou. Es reconstrueix amb un filtre conjunt (bilateral) amb l'alçada: els texels de mitja
// resolució que són a una altra alçada (un mur, un terrat) no compten, i l'enfosquiment no travessa les vores.
uniform sampler2D tAO;
uniform float uAOHalf;
float aoFull(vec2 uv, float h0) {
  if (uAOHalf < .5) return aoAt(uv, h0);
  vec2 hs = vec2(textureSize(tAO, 0));
  vec2 p = uv * hs - .5, f = fract(p);
  vec2 b = (floor(p) + .5) / hs;
  float sw = 0., sa = 0.;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 q = b + vec2(i, j) / hs;
    float wb = (i == 0 ? 1. - f.x : f.x) * (j == 0 ? 1. - f.y : f.y) + 1e-4;
    // Evita importar l'ombra d'un altre pla. Si cap veí és compatible, deixa passar la llum.
    float dh = abs(heightUV(q) - h0);
    float w = wb * (1. - smoothstep(.45, 2., dh)) / (.05 + dh * dh);
    sa += texture2D(tAO, q).r * w; sw += w;
  }
  return (sa + .001) / (sw + .001);
}
// línia antialiàsing: distància d en unitats de la funció, amb gruix en píxels
float aaLine(float d, float fw, float px) { return 1. - smoothstep(px * .5 * fw, (px * .5 + 1.) * fw, abs(d)); }
// mida de cel·la al món: com a mínim n píxels, arrodonida a potència de 2 perquè no salti contínuament
float cellSize(float minMeters, float minPx) { return max(minMeters, exp2(ceil(log2(minPx * uMpp)))); }
// retall al terme, amb ombra de l'illa sobre el fons
// Mar: només es calcula fora del terme, on ja no s'ombreja res més. La distància a la costa surt dels nivells
// reduïts de la mateixa màscara (dues lectures); les ones són soroll ancorat al món i s'esvaeixen abans de centellejar.
const float SEA = 40. / 255.;
float maskLod(vec2 w, float lod) {
  vec2 p = (texUV(w)*uSize+uBorder)/(uSize+2.*uBorder);
  if(uAtlasRect.z>0. && (any(lessThan(p,vec2(0.))) || any(greaterThan(p,vec2(1.))))) {
    vec2 q=(w+uAtlasRect.xy)*uAtlasRect.z;
    return textureLod(uAtlasMask,vec2(q.x,1.-q.y),0.).r;
  }
  return textureLod(tMask,p,lod).r;
}
float seaHere(vec2 w, float v) {
  if (abs(maskLod(w, 2.) - SEA) + abs(v - SEA) < .01) return 1.;   // mar obert: gairebé tots els píxels acaben aquí
  // A les vores els valors es barregen (i el WebP hi deixa soroll per sota de 16): decideix el que hi ha al voltant.
  float n = 0., l = 0., r = max(16., uMpp * 2.);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * .7854, q = maskLod(w + r * vec2(cos(a), sin(a)), 0.);
    if (q < .4 * SEA) l++; else if (q > .7 * SEA && q < 1.3 * SEA) n++;
  }
  // costa dels termes veïns: el contorn surt del nivell de 32 m, sense els esglaons de la graella
  if (v < 1.05 * SEA) return smoothstep(.45, .6, maskLod(w, 2.) / SEA) * (l < .5 ? 1. : step(2.5, n));
  return l < .5 || n > l ? 1. : 0.;
}
// Positiu dins el mar. El perfil vectorial és independent del límit municipal.
// El material es filtra a escala mètrica per unir trams consecutius.
float coastD = -999., beach = 0., quay = 0., crag = 0.;
float shoreDistance(vec2 w) {
  float q = shoreCode(w) * 255. - 127.5;
  return q * (.07 + .02 * abs(q));
}
// En zones de sedimentació el traçat antic pot diferir centenars de
// metres. No hi ha cap tall per distància. Conservem la frontera exterior.
bool marineProfile(float municipal) {
  return uShore.z>0. && (coastD>=0. || municipal>.09 || coastD > -12.);
}
void coastAt(vec2 w) {
  if (uShore.z <= 0.) return;
  coastD = shoreDistance(w);
  if (abs(coastD) > 250.) return;
  vec2 uv = (w-uNearShore.xy)*uNearShore.z;
  float footprint = max(10.,abs(coastD)*1.5);
  float weight = fineWeight(uv);
  float material = 0.;
  if(weight<1.) material = textureLod(tShore, (w-uShore.xy)*uShore.z, log2(footprint/uShore.w)).g;
  if(weight>0.) material = mix(material,textureLod(tNearShore,uv,log2(footprint/uNearShore.w)).g,weight);
  beach = 1.-smoothstep(.06,.45,material);
  quay = smoothstep(.54,.89,material);
  crag = 1.-beach-quay;
  // Rugositat submètrica només a la roca. La sorra i els dics retenen el traçat.
  if(abs(coastD)<2. && crag>.01 && uMpp<1.6) {
    vec2 p = w+uMarineOrigin;
    vec4 chip = textureLod(tDetail,p/18.,log2(uMpp*7.));
    coastD += crag * (1.-smoothstep(.6,1.6,uMpp)) * (1.42*(chip.b-.5)+.77*(chip.a-.5))*(1.-smoothstep(.9,2.,abs(coastD)));
  }
}
// Lleixes obertes de granit. Les pinzellades llargues segueixen el plec
// principal i es perden dins la roca, sense contorns tancats ni cel·les.
vec3 ledges(vec2 p, vec3 base, float mip) {
  mat2 axis=mat2(.83,-.56,.56,.83);
  vec2 q=axis*p;
  vec2 sun=axis*vec2(uLight.x,-uLight.y);
  vec4 fold=textureLod(tDetail,q/164.,mip-.35);
  q+=(fold.br-.5)*5.4;
  vec4 crossCut=textureLod(tDetail,mat2(.78,.63,-.63,.78)*q/45.,mip+1.5);
  q.y+=(crossCut.b-.5)*1.6;
  vec4 slab=textureLod(tDetail,q*vec2(.009,.025),mip+1.68);
  vec4 brush=textureLod(tDetail,q*vec2(.021,.097),mip+3.63);
  float dry=1.-smoothstep(-.4,6.,coastD);
  float light=slab.b*.42+fold.b*.22+brush.b*.13+crossCut.g*.23;
  vec3 tone=mix(vec3(.54,.55,.61),vec3(1.02,.98,.93),smoothstep(.24,.69,light));
  float detail=dry*(1.-smoothstep(.50,2.1,uMpp));
  if(detail>.001) {
    // Plans inclinats amb una aresta clara i ombra curta a sotavent.
    float slope=clamp((slab.g-.5)*3.2,-1.,1.);
    float aa=.009+uMpp*.065;
    float plane=slab.b+.16*(brush.b-.5)+.33*(crossCut.b-.5);
    float face=smoothstep(.47-aa,.47+aa,plane);
    float cut=smoothstep(.52-aa,.52+aa,crossCut.b+.15*(fold.r-.5));
    float exposure=(face-.5)*sun.y+.24*slope*sun.x+.56*(cut-.5)*(sun.x-.4*sun.y);
    tone*=1.+detail*(.48*exposure+.19*(brush.g-.5));
    vec4 fleck=textureLod(tDetail,q*vec2(.135,.25),mip+4.85);
    float edge=smoothstep(.50,.54,brush.b)*smoothstep(.42,.64,slab.g);
    float grain=textureLod(tDetail,q/5.,mip+4.68).a;
    tone+=detail*(edge*vec3(.16,.14,.12)+.22*(fleck.a-.5)+.19*(grain-.5));
  }
  return base*tone;
}
vec3 strand(vec3 land,vec2 w) {
  if(coastD < -25. || coastD > 1.) return land;
  vec2 p=w+uMarineOrigin;
  float mip=log2(uMpp);
  vec4 slab=textureLod(tDetail,p/86.,mip+.58);
  float exposed=1.-smoothstep(2.,9.+16.*slab.b,-coastD);
  vec3 c=land;
  // Les passeres estretes poden tenir aigua com a classe del sòl a sota.
  if(quay>.05 && coastD > -3. && maskAt(w)<.5)
    c=mix(c,uSeaC[0]*vec3(.86,.73,.60)*(.81+.22*slab.b),quay);
  if(crag*exposed>.01) {
    vec3 stone=ledges(p,mix(land,uSeaC[0]*vec3(1.10,.96,.83),.87),mip);
    // Lleixes més fosques al peu i mineral clar a les cares assolellades.
    float rim=1.-smoothstep(.1,2.7,-coastD);
    vec2 sun=vec2(uLight.x,-uLight.y);
    float aspect=clamp((shoreDistance(w+sun*1.6)-coastD)/1.6,-1.,1.);
    stone*=1.+rim*(.28*aspect-.09);
    c=mix(land,stone,crag*exposed);
  }
  float wet=1.-smoothstep(.05,1.3+beach*3.+1.7*slab.b,-coastD);
  vec3 damp=mix(c,c*vec3(.51,.57,.60),wet*crag);
  return damp*(1.-wet*(.25*beach+.12*quay));
}
vec3 seaColor(vec2 w) {
  // Només els nivells de 128 i 512 m: el centre de les badies conserva el color de mar obert.
  float lod = log2(128. * float(textureSize(tMask, 0).x) / (uSize+2.*uBorder));
  float shore = uShore.z>0. ? 0. : max(0., maskLod(w, lod) - SEA);
  float shelf = uShore.z>0. ? 0. : max(0., maskLod(w, lod + 2.) - SEA);
  vec2 p = mat2(.94, .34, -.34, .94) * (w+uMarineOrigin);
  float bank = vnoise(p / vec2(185., 108.)) - .5;
  float bed = vnoise((p + 48. * bank) / vec2(42., 26.)) - .5;
  float shoal = clamp((.84 * shore + 1.85 * shelf) * (1. + .26 * bank), 0., 1.);
  float d = max(0., coastD);
  if(uShore.z>0.) {
    // Perfils batimètrics estilitzats. La sorra baixa suaument, la roca
    // forma plataformes trencades i els molls entren directament al blau.
    float depth = max(0.,d*(1.+bank*.46+bed*.26));
    float ramp = exp2(-depth/(61.+beach*24.));
    shoal = mix(.94*ramp,.35*exp2(-depth/84.),quay);
    shoal *= 1.-smoothstep(180.,250.,d);
  }
  vec3 c = uSeaC[1];
  if (shoal > .002) {
    // Fons sintètic fix al món. Reutilitza el detall del visor amb nivells explícits
    // perquè la roca fina es fongui sense parpellejar quan ens allunyem.
    vec2 bottom = p + vec2(54. * bank, 12. * bed);
    float mip = log2(uMpp);
    vec4 reef = textureLod(tDetail, bottom / 256., mip - 1.);
    vec4 stone = textureLod(tDetail, mat2(.8, -.6, .6, .8) * bottom / vec2(186.,78.), mip + .75);
    float patches = bed + .8 * (reef.b - .5) + .32 * (stone.b - .5) + .58 * bank;
    float grass = smoothstep(.04, .42, patches);
    float rock = smoothstep(.64, .93, reef.g + .32 * (stone.a - .5) - .42 * patches);
    vec3 sand = uSeaC[0] * (1. + .13 * (stone.b - .5));
    vec3 floorColor = mix(sand, sand * vec3(.48, .63, .63), grass);
    floorColor = mix(floorColor, sand * (.60 + .30 * stone.g), rock);
    if(uShore.z>0.) {
      // Bancs allargats amb el mateix gra de la roca emergida.
      float mass = reef.r*.14 + reef.b*.42 + stone.g*.08 + stone.b*.36 + bank*.14 + bed*.22;
      float shelfEdge = 1.-smoothstep(1.,18.+24.*reef.b,d);
      float ridge = smoothstep(.456,.68,mass+.116*shelfEdge)*crag*(1.-smoothstep(40.,115.,d));
      if (ridge>.01) {
        vec3 shelfRock = ledges(w+uMarineOrigin,sand,mip);
        vec3 reefColor = mix(sand*vec3(.24,.43,.47),shelfRock*vec3(.73,.88,.86),.39+.34*shelfEdge);
        float caustic = smoothstep(.42,.74,stone.g+.24*(reef.b-.5));
        reefColor *= .90+.20*caustic;
        floorColor = mix(floorColor,reefColor,ridge*.92);
      }
      floorColor = mix(floorColor,sand,.73*beach);
      floorColor = mix(floorColor,uSeaC[0],.85*quay);
    }
    vec3 transmission = shoal * vec3(.58 + .28 * shoal, .98, 1.06 - .10 * shoal);
    c = mix(c, floorColor, transmission);
    // Aigua de cala. El fons clar vira a aiguamarina i el canal a blau
    // verdós. Conservem la llum de cada estil i el color de mar obert.
    float clearWater = smoothstep(.015,.39,shoal)*(1.-quay);
    vec3 tint = mix(vec3(.12,.73,.89),vec3(.64,1.10,1.13),smoothstep(.33,.99,shoal));
    vec3 lagoon = floorColor*tint;
    vec3 channel = uSeaC[1]*vec3(.53,1.36,1.62);
    c = mix(c,mix(channel,lagoon,shoal),clearWater*.82);
  }
  c *= 1. + .08 * bank + .04 * bed;

  // Ones creuades i reflexos només si es poden resoldre. El temps és el del visor.
  if (uMpp < 9.) {
    float fade = 1. - smoothstep(2., 9., uMpp);
    float wave = vnoise(p / vec2(29., 11.) + vec2(bed, bank - uTime * .09)) - .5;
    c *= 1. + .09 * fade * wave;
    if (uMpp < 3.) {
      vec2 q = vec2(p.x + .46 * p.y, p.y - .22 * p.x);
      float ripple = vnoise(q / vec2(8., 2.8) + vec2(wave, wave + uTime * .23));
      float detail = 1. - smoothstep(.65, 3., uMpp);
      c *= 1. + detail * (.12 * (ripple - .5) + .25 * smoothstep(.91, 1.15, ripple + .43 * wave));
    }
  }
  if(uShore.z>0. && d<21.) {
    // L'escuma ressegueix la distància real al perfil, sense pintar
    // una línia blanca contínua. S'esvaeix dins els ports.
    float px = max(.08,uMpp);
    vec4 spray = textureLod(tDetail,p/37.,log2(px*3.46));
    float surge = .5+.5*sin(uTime*.72+bank*7.+bed*4.);
    float reach = .38 + beach*1.25 + surge + crag*spray.g*2.45;
    float lip = (1.-smoothstep(.0,reach+px,d))*smoothstep(.09,.55,spray.b+.12*bed);
    vec4 curl=textureLod(tDetail,(p+spray.b)/8.,log2(px*16.));
    float crest = d-2.4-surge*2.5-bed*4.-spray.b*2.1-1.6*(curl.b-.5);
    float wash = (1.-smoothstep(.1,reach*1.9+px,d))*smoothstep(.32,.68,spray.a+.24*(curl.b-.5));
    float foam = lip*(.30+.68*spray.a) + (1.-smoothstep(.0,1.05+px,abs(crest)))*smoothstep(.37,.84,spray.b)*.45;
    foam*=.42+.86*curl.a;
    foam+=crag*(.56*wash*smoothstep(.18,.69,curl.g)+.24*(1.-smoothstep(.0,.45+px,d)));
    foam+=.25*lip*smoothstep(.37,.67,curl.g);
    float fade = 1.-smoothstep(1.,6.,px);
    foam+=.26*crag*wash*(1.-smoothstep(.08,.31,abs(curl.r-.56)));
    vec3 froth = min(vec3(1.),uSeaC[0]*vec3(1.23,1.29,1.35));
    c *= 1.-quay*.32*(1.-smoothstep(0.,2.+px,d));
    c = mix(c,froth,min(1.,foam*fade*(1.-.94*quay)));
    // L'ombra curta dels espadats i dels molls cau en la mateixa direcció
    // que la dels edificis. La platja queda plana i sense ombra.
    if(beach<.99) {
      vec2 offset=uShadowW*(.68+crag*(.8+spray.b));
      float a=shoreDistance(w-offset*.36);
      float b=shoreDistance(w-offset);
      float occ=max(1.-smoothstep(-px,px+.6,a),.68*(1.-smoothstep(-px,px+1.6,b)));
      occ*=1.-smoothstep(.0,7.5,d);
      c*=1.-vec3(.35,.29,.21)*occ*(1.-beach)*(1.-smoothstep(11.,20.,d));
    }
  }
  return c;
}
vec3 finish(vec3 c, vec2 w, float coverage, float fw) {
  // Una vora de prop d’un píxel tant en allunyar-se com en fer zoom.
  // El llindar central conserva la posició del límit municipal.
  float aa = clamp(.65 * fw, .012, .5);
  float m = smoothstep(.5 - aa, .5 + aa, coverage);
  float sh = smoothstep(.2, .8, maskAt(w - vec2(-1., 1.) * uMpp * 9.));
  vec3 bg = uBgD * (1. - .16 * sh * (1. - m));
  if (marineProfile(coverage)) {
    m = smoothstep(-.72*uMpp,.72*uMpp,-coastD);
    if(m>0.) c = strand(c,w);
    if(m<1.) bg = seaColor(w);
  } else if (m < 1. && uShore.z<=0.) {
    float sea = uSea > .5 ? seaHere(w, coverage) : 0.;
    // El valor interpolat de costa és ambigu. Consulta la marca de mar
    // de les cel·les originals per no confondre-la amb el límit exterior.
    if (sea < 1. && uAtlasRect.z > 0.) {
      vec2 q=(w+uAtlasRect.xy)*uAtlasRect.z;
      vec2 uv=vec2(q.x,1.-q.y);
      ivec2 size=textureSize(uAtlasMask,0);
      ivec2 at=ivec2(floor(uv*vec2(size)-.5));
      for(int i=0;i<4;i++){
        ivec2 t=clamp(at+ivec2(i&1,i>>1),ivec2(0),size-1);
        if(abs(texelFetch(uAtlasMask,t,0).r-SEA)<.002){sea=1.;break;}
      }
    }
    if (sea > 0.) bg = mix(bg, seaColor(w), sea);
  }
  c = mix(bg, c, m);
  c += (h12(floor(gl_FragCoord.xy / uGrainPx) + .5) - .5) * uGrain * m; // gra fix: amb la càmera sempre en moviment, un gra animat semblaria soroll
  vec2 q = (vUv - .5) * vec2(uRes.x / uRes.y, 1.);
  c *= 1. - uVignette * smoothstep(.35, 1.1, length(q));
  c += (h12(gl_FragCoord.xy * 1.37 + 17.) - .5) / 255.; // tramat imperceptible: evita anells als degradats
  return clamp(c, 0., 1.);
}
`;

// ---------------------------------------------------------------------------------------------
// Cada mode: color = necessita el render il·luminat, info = necessita la passada d'informació.
export const MODES = {
  // Els estils de paleta: el render il·luminat, amb to i retall
  tone: { color: true, info: false, glsl: `
vec3 run(vec2 uv, vec2 w) {
  vec3 c = colorUV(uv);
  c = mix(vec3(lumOf(c)), c, uSat) * uTint;
  return c;
}` },
};

// ---------------------------------------------------------------------------------------------
// optimitzacions que es poden apagar (per comparar): ?aoskip, ?norelief, o en viu amb OPT
const _q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
// (la piràmide de l'oclusió queda apagada: construir-la costa més del que estalvia, mesurat amb la GPU lliure)
export const OPT = { aoskip: _q.has('aoskip'), relief: !_q.has('norelief'), aohalf: !_q.has('noaohalf') };
export function createPost(renderer, shared, water) {
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.Camera();
  const C = Array.from({ length: 12 }, () => new THREE.Vector3());
  const uniforms = {
    tNearShore: shared.tNearShore, uNearShore: shared.uNearShore,
    tShore: shared.tShore, uShore: shared.uShore, uMarineOrigin: shared.uMarineOrigin,
    tRelief: { value: null }, uRelief: { value: 0 },
    tAO: { value: null }, uAOHalf: { value: 0 },
    tMax0: { value: null }, tMax1: { value: null }, tMax2: { value: null }, tMax3: { value: null }, uAOSkip: { value: 0 },
    tColor: { value: null }, tInfo: { value: null }, tFx: { value: null }, tHeight: { value: null }, tMask: { value: null }, tDepth: { value: null },
    uCamZ: { value: new THREE.Vector3(1, 2, 1) }, uAO: { value: 0 }, uAOJit: { value: 0 },
    uRes: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector4() }, uMpp: { value: 1 }, uSize: shared.uSize, uBorder: shared.uBorder, uAtlasRect: shared.uAtlasRect, uAtlasMask: shared.uAtlasMask, uHeightPx: shared.uHeightPx,
    uBgD: { value: new THREE.Vector3() }, uSea: { value: 0 }, uSeaC: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uLight: { value: new THREE.Vector2() }, uShadowW: shared.uShadow,
    uC: { value: C }, uP: { value: [0, 0, 0, 0, 0, 0, 0, 0] },
    uHistoryPass: { value: false }, uExposure: { value: 1 }, uContrast: { value: 0.28 }, uSat: { value: 1 }, uGrain: { value: 0 }, uGrainPx: { value: 1 }, uVignette: { value: 0 }, uTime: shared.uTime, uCloud: shared.uCloud, uCloudOff: shared.uCloudOff, uCloudTex: shared.uCloudTex, uCloudRect: shared.uCloudRect, uLampTex: shared.uLampTex, uLampPx: shared.uLampPx, uLampList: shared.uLampList, uLampListOn: shared.uLampListOn,
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    tField: { value: null }, tDetail: { value: null }, uFieldRect: { value: new THREE.Vector3(0, 0, 1) },
  };
  const mats = {};
  // Fora del terme no es veu ni l'estil ni l'oclusió: no es calculen (el marge cobreix els blocs de 2 × 2 de les derivades).
  const matFor = (mode) =>
    (mats[mode] ??= new THREE.ShaderMaterial({
      vertexShader: vert,
      // Deixa quatre unitats lliures a WebGL2 quan no cal la piràmide opcional.
      defines: OPT.aoskip && renderer.capabilities.maxTextures > 16 ? { AO_MAX: 1 } : {},
      fragmentShader: head + MODES[mode].glsl + `\nvoid main() { vec2 w = worldOf(vUv); coastAt(w); float v = maskAt(w);
        if(marineProfile(v)) v=clamp(.5-coastD/max(.1,2.*uMpp),0.,1.);
        float fw = fwidth(v); vec3 c = vec3(0.); float z = ${MODES[mode].color ? "heightUV(vUv)" : "0."}; if (v + 2. * fw + max(.65 * fw, .012) > .5) { c = run(vUv, w); c *= mix(1., aoFull(vUv, z), uAO); } c = finish(c, w, v, fw); gl_FragColor = vec4(c * (1. - gOver.a) + gOver.rgb, uHistoryPass ? clamp(z / 255., 0., 1.) : 1.); }`,
      uniforms, depthTest: false, depthWrite: false,
    }));
  Object.assign(MODES, OWN_MODES);

  // ---- Camp precalculat (mode.field): una textura petita que cobreix la vista amb marge, recalculada a cada fotograma.
  // L'estil hi posa el que és car i suau (forma dels núvols, llum cap al sol...) i la passada final només hi llegeix.
  const FPX = MOBILE ? 192 : 256;   // 256² RGBA8 = 256 KB (192² = 144 KB al mòbil): el camp és suau, el detall el posa la textura de 128²
  // (un estil pot demanar-ne més resolució amb fieldPx; una textura per mida)
  const fieldRTs = new Map();
  const fieldRTof = (px) => {
    if (!fieldRTs.has(px)) fieldRTs.set(px, new THREE.WebGLRenderTarget(px, px, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }));
    return fieldRTs.get(px);
  };
  uniforms.tField.value = fieldRTof(FPX).texture;
  let fieldKey = '';
  const fieldRect = new THREE.Vector3();
  const fieldU = { uTime: shared.uTime, uCloudOff: shared.uCloudOff, uShadowW: shared.uShadow, uP: uniforms.uP, uRect: { value: fieldRect }, tDetail: uniforms.tDetail, uMppF: { value: 1 } };
  const fieldMats = {};
  const fieldHead = /* glsl */ `
uniform float uTime; uniform vec2 uCloudOff, uShadowW; uniform float uP[8]; uniform vec3 uRect; uniform float uMppF;
uniform sampler2D tDetail;
varying vec2 vUv;
${noiseGLSL}
`;
  const fieldMat = (mode) => (fieldMats[mode] ??= new THREE.ShaderMaterial({
    uniforms: fieldU, vertexShader: vert, depthTest: false, depthWrite: false,
    fragmentShader: fieldHead + MODES[mode].field + '\nvoid main() { gl_FragColor = field(uRect.xy + vUv * uRect.z); }',
  }));
  function renderField(mode, view, halfW, halfH) {
    // mida quantitzada (salts de 2^¼) i origen ajustat a la graella de texels: el camp no tremola en moure's
    const px = MODES[mode].fieldPx ? Math.round(MODES[mode].fieldPx * (MOBILE ? 0.75 : 1)) : FPX;
    const want = 2 * Math.max(halfW, halfH) + 2 * (MODES[mode].fieldMargin ?? 2500);
    const size = Math.pow(2, Math.ceil(Math.log2(want) * 4) / 4), tx = size / px;
    fieldRect.set(Math.floor((view.x - size / 2) / tx) * tx, Math.floor((view.z - size / 2) / tx) * tx, size);
    const rt = fieldRTof(px);
    uniforms.tField.value = rt.texture;
    uniforms.uFieldRect.value.copy(fieldRect);
    // el mateix camp que el fotograma anterior (mateixa zona, mateix moment i mateix sol): no cal tornar-lo a calcular
    const key = mode + ':' + px + ':' + fieldRect.x + ':' + fieldRect.y + ':' + size + ':' + fieldU.uTime.value + ':' + fieldU.uCloudOff.value.x + ':' + fieldU.uShadowW.value.x + ':' + uniforms.uP.value.join(',');
    if (key === fieldKey) return;
    fieldKey = key;
    window.__ev?.push('field');
    fieldU.uMppF.value = tx;
    quad.material = fieldMat(mode);
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
  }
  // ---- Textura de detall: 128² RGBA, tileable, amb mipmaps (de lluny es fon sola, sense parpelleig). Es genera un cop.
  // R, G, A: "bombolles" (Worley invertit) de 4, 8 i 16 cel·les per tessel·la; B: fbm de 8 (vels i filaments).
  const detailRT = new THREE.WebGLRenderTarget(128, 128, { type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  quad.material = new THREE.ShaderMaterial({ vertexShader: vert, depthTest: false, depthWrite: false, fragmentShader: /* glsl */ `
varying vec2 vUv;
${noiseGLSL}
float wor(vec2 p, float P) {
  vec2 i = floor(p), f = fract(p); float m = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y); vec2 o = h22(mod(i + g, P) + 3.7);
    m = min(m, length(g + o - f));
  }
  return clamp(1. - m, 0., 1.);
}
float vnT(vec2 p, float P) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h12(mod(i, P)), h12(mod(i + vec2(1, 0), P)), f.x), mix(h12(mod(i + vec2(0, 1), P)), h12(mod(i + vec2(1, 1), P)), f.x), f.y);
}
void main() {
  vec2 u = vUv;
  float r = wor(u * 4., 4.) * .75 + wor(u * 8., 8.) * .25;
  float g = wor(u * 8., 8.) * .7 + wor(u * 16., 16.) * .3;
  float b = vnT(u * 8., 8.) * .5 + vnT(u * 16., 16.) * .3 + vnT(u * 32., 32.) * .2;
  float a = wor(u * 16., 16.) * .7 + wor(u * 32., 32.) * .3;
  gl_FragColor = vec4(r, g, b, a);
}` });
  renderer.setRenderTarget(detailRT); renderer.render(scene, cam); renderer.setRenderTarget(null);
  uniforms.tDetail.value = detailRT.texture;
  // antiparpelleig temporal: cada fotograma es barreja amb l'anterior reprojectat al món (la càmera només es desplaça
  // i fa zoom), limitat al rang de colors del veïnat del píxel perquè no deixi rastres. Treu el centelleig del balanceig.
  const taaU = { uCamZ: uniforms.uCamZ, tCur: { value: null }, tHist: { value: null }, uView: uniforms.uView, uViewPrev: { value: new THREE.Vector4() }, uRes: uniforms.uRes, uHistRes: { value: new THREE.Vector2(1, 1) }, uBlend: { value: 0 }, uFade: { value: 0 } };
  // Al mòbil, el límit del veïnatge amb la creu (4 lectures) en lloc del quadrat de 3 × 3 (8): la passada d'antiparpelleig
  // es fa a cada fotograma en moviment i a resolució sencera; la diferència no es veu a densitats de 2× o més.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const taaMat = new THREE.ShaderMaterial({ uniforms: taaU, vertexShader: vert, depthTest: false, depthWrite: false, defines: coarse ? { TAA_CROSS: 1 } : {}, fragmentShader: `
uniform sampler2D tCur, tHist; uniform vec3 uCamZ; uniform vec4 uView, uViewPrev; uniform vec2 uRes, uHistRes; uniform float uBlend, uFade; varying vec2 vUv;
// historial amb Catmull-Rom (5 lectures): la lectura bilineal es tornava a filtrar a cada fotograma i, amb la càmera
// sempre en moviment, acumulava desenfocament
vec3 histCR(vec2 uv, out float previous) {
  vec2 sp = uv * uHistRes, tp = floor(sp - .5) + .5, f = sp - tp;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2, tc12 = (tp + w2 / w12) / uHistRes, tc0 = (tp - 1.) / uHistRes, tc3 = (tp + 2.) / uHistRes;
  vec4 center = texture2D(tHist, tc12);
  previous = center.a;
  vec3 r = texture2D(tHist, vec2(tc12.x, tc0.y)).rgb * w12.x * w0.y
    + texture2D(tHist, vec2(tc0.x, tc12.y)).rgb * w0.x * w12.y + center.rgb * w12.x * w12.y + texture2D(tHist, vec2(tc3.x, tc12.y)).rgb * w3.x * w12.y
    + texture2D(tHist, vec2(tc12.x, tc3.y)).rgb * w12.x * w3.y;
  float n = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / n, 0.);
}
void main() {
  vec4 cur = texture2D(tCur, vUv);
  vec3 c = cur.rgb, mn = c, mx = c;
  vec2 px = 1. / uRes;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
#ifdef TAA_CROSS
    if (i != 0 && j != 0) continue;
#endif
    vec3 s = texture2D(tCur, vUv + vec2(i, j) * px).rgb; mn = min(mn, s); mx = max(mx, s);
  }
  // La mateixa cornisa es desplaça més que el carrer. L'alfa de la història
  // guarda l'alçada en metres sense una altra textura ni una altra passada.
  float z = cur.a * 255.;
  float offset = z / uCamZ.z;
  vec2 w = uView.xy + (vUv * 2. - 1.) * uView.zw * vec2(1., -1.) * (1. - offset);
  float scale = 1. - offset * uView.w / uViewPrev.w;
  vec2 pu = ((w - uViewPrev.xy) / (uViewPrev.zw * max(scale, .001)) * vec2(1., -1.) + 1.) * .5;
  float ok = step(0., pu.x) * step(pu.x, 1.) * step(0., pu.y) * step(pu.y, 1.);
  float previous;
  vec3 raw = histCR(pu, previous), h = clamp(raw, mn, mx);
  ok *= step(.001, scale);
  float inside = ok, dz = previous * 255. - z;
  ok *= 1. - smoothstep(.8, 3., abs(dz));
  // Fosa dels canvis de contingut (peces, detall, estil, resolució): el que la història té fora del rang actual no
  // desapareix de cop, sinó que s'esvaeix en uns 0,2 s. On no ha canviat res, raw = h i la imatge és exactament la de sempre.
  // El que abans tapava un volum més alt que ara ja no hi és per la perspectiva: no deixa rastre.
  float keep = uFade * inside * (1. - smoothstep(12., 20., dz));
  vec3 col = mix(c, h, max(uBlend * ok, keep)) + (raw - h) * keep;
  gl_FragColor = vec4(col, cur.a);
}` });
  const copyU = {
    tNearShore: shared.tNearShore, uNearShore: shared.uNearShore,
    tShore: shared.tShore, uShore: shared.uShore,
    base: { value: null }, surface: { value: null }, hasInfo: { value: false },
    mask: uniforms.tMask, size: uniforms.uSize, border: uniforms.uBorder,
    viewRect: uniforms.uView, px: uniforms.uMpp, time: water.time, style: water.style,
  };
  const copyMat = new THREE.ShaderMaterial({ uniforms: copyU, vertexShader: vert, depthTest: false, depthWrite: false,
    fragmentShader: waterCopyShader });
  function presentOpaque(texture) {
    copyU.base.value = texture;
    copyU.hasInfo.value = !!uniforms.tInfo.value;
    copyU.surface.value = uniforms.tInfo.value || uniforms.tColor.value;
    quad.material = copyMat;
    renderer.setRenderTarget(null);
    renderer.render(scene, cam);
  }
  let outRT, hist = [], hi = 0, histValid = false;
  const prevView = new THREE.Vector4();
  // alguns mòbils no poden dibuixar en coma flotant: llavors el render il·luminat va en 8 bits
  const halfOk = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
  let colorRT;
  let infoMRT = false; // la informació d'aquest fotograma és la segona sortida del render il·luminat
  const infoRTof = () => (cur.infoRT ??= makeInfoRT(cur.size));
  // MSAA 4× només a densitats baixes: a 1,5× o més els píxels ja són prou petits (i el MSAA de coma flotant amb
  // profunditat és la part més cara del render: memòria ×4 i resolució de color i profunditat a cada fotograma).
  // Els jocs de textures es guarden per mida: en passar de la resolució de moviment a la de repòs (i tornar) no es
  // tornen a crear, així el canvi no costa res.
  const sets = new Map();
  // Sense MSAA, el render il·luminat té dues sortides (MRT): la segona és la passada d'informació, que així surt de la
  // mateixa passada de l'escena (vegeu pc_info a shaders.js). Amb MSAA no (els identificadors no es poden promitjar):
  // llavors, i per a les memòries cau del desplaçament i del zoom, la informació es dibuixa a part a infoRT.
  const makeInfoRT = (s) => new THREE.WebGLRenderTarget(s.x, s.y, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  function makeSet(s, msaa) {
    const colorRT = new THREE.WebGLRenderTarget(s.x, s.y, { type: halfOk ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: msaa ? 4 : 0, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, count: msaa ? 1 : 2 });
    if (!msaa) {
      const it = colorRT.textures[1];
      it.type = THREE.UnsignedByteType; it.generateMipmaps = true; it.minFilter = THREE.LinearMipmapLinearFilter; it.magFilter = THREE.LinearFilter;
    }
    // profunditat del render il·luminat: serveix per a l'oclusió ambiental
    colorRT.depthTexture = new THREE.DepthTexture(s.x, s.y, THREE.UnsignedIntType);
    const o = { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    return {
      colorRT, outRT: new THREE.WebGLRenderTarget(s.x, s.y, o),
      hist: [new THREE.WebGLRenderTarget(s.x, s.y, o), new THREE.WebGLRenderTarget(s.x, s.y, o)],
      infoRT: null, size: s.clone(), mrt: !msaa, // (infoRT es crea quan cal: amb MRT gairebé mai)
    };
  }
  let carry = null; // la història d'una altra mida, fins al primer fotograma de la nova
  function freeSet(key, set) {
    set.colorRT.dispose(); set.outRT.dispose(); set.infoRT?.dispose();
    for (const h of set.hist) h.dispose();
    if (carry?.set === set) carry = null;
    sets.delete(key);
  }
  function resize() {
    const s = renderer.getDrawingBufferSize(new THREE.Vector2());
    // Si l'ajust adaptatiu redueix la resolució en un monitor dens,
    // activar MSAA 4× en aquell moment tornaria a augmentar la càrrega.
    const msaa = renderer.getPixelRatio() < 1.5 && (coarse || devicePixelRatio < 1.5);
    const key = s.x + 'x' + s.y + (msaa ? 'm' : '');
    let set = sets.get(key);
    if (!set) {
      window.__ev?.push('newRTset');
      // només es guarden dues mides (repòs i moviment): les altres (canvis de finestra) s'alliberen
      if (sets.size >= 2) for (const [k, v] of sets) { if (v === cur) continue; freeSet(k, v); break; }
      set = makeSet(s, msaa); sets.set(key, set);
    }
    uniforms.uRes.value.copy(s);
    if (set === cur) return;
    // La darrera imatge acabada passa a la mida nova: el canvi de nitidesa es fon en lloc de saltar.
    if (histValid) carry = { set: cur, texture: hist[hi].texture };
    cur = set;
    ({ colorRT, outRT, hist } = set);
    histValid = false;
  }
  let cur = null, screenFade = false, jitter = 0;
  // ---- Piràmide de l'alçada màxima per a l'oclusió (vegeu maxAround); només amb textures de coma flotant de 32 bits:
  // amb 16 bits el màxim arrodonit per sota podria saltar-se una oclusió de veritat
  const maxOk = renderer.extensions.has('EXT_color_buffer_float');
  const maxRT = [], maxMat = [];
  const maxU = { tDepth: uniforms.tDepth, uCamZ: uniforms.uCamZ, tSrc: { value: null }, uN: { value: 8 } };
  maxMat[0] = new THREE.ShaderMaterial({ uniforms: maxU, vertexShader: vert, depthTest: false, depthWrite: false, fragmentShader: `
uniform sampler2D tDepth; uniform vec3 uCamZ; varying vec2 vUv;
float hOf(float d) { return uCamZ.z - uCamZ.x * uCamZ.y / (uCamZ.y - d * (uCamZ.y - uCamZ.x)); }
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) * 8, n = textureSize(tDepth, 0) - 1;
  float m = -1e9;
  for (int j = 0; j < 8; j++) for (int i = 0; i < 8; i++) m = max(m, hOf(texelFetch(tDepth, min(o + ivec2(i, j), n), 0).r));
  gl_FragColor = vec4(m, 0., 0., 1.);
}` });
  maxMat[1] = new THREE.ShaderMaterial({ uniforms: maxU, vertexShader: vert, depthTest: false, depthWrite: false, fragmentShader: `
uniform sampler2D tSrc; varying vec2 vUv;
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) * 4, n = textureSize(tSrc, 0) - 1;
  float m = -1e9;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) m = max(m, texelFetch(tSrc, min(o + ivec2(i, j), n), 0).r);
  gl_FragColor = vec4(m, 0., 0., 1.);
}` });
  function sizeMax() {
    const s = uniforms.uRes.value;
    [8, 32, 128, 512].forEach((B, k) => {
      const w = Math.ceil(s.x / B), h = Math.ceil(s.y / B);
      if (maxRT[k]?.width === w && maxRT[k]?.height === h) return;
      maxRT[k]?.dispose();
      maxRT[k] = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
      uniforms['tMax' + k].value = maxRT[k].texture;
    });
  }
  let aoRT = null;
  const aoOptions = { type: THREE.UnsignedByteType, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
  const aoMat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, depthTest: false, depthWrite: false,
    fragmentShader: head + '\nvoid main() { gl_FragColor = vec4(aoAt(vUv, heightUV(vUv)), 0., 0., 1.); }' });
  function buildAO() {
    const s = uniforms.uRes.value, w = Math.ceil(s.x / 2), h = Math.ceil(s.y / 2);
    if (!aoRT || aoRT.width !== w || aoRT.height !== h) {
      aoRT?.dispose();
      aoRT = new THREE.WebGLRenderTarget(w, h, aoOptions);
      uniforms.tAO.value = aoRT.texture;
    }
    quad.material = aoMat;
    window.__ev?.push('aoHalf');
    renderer.setRenderTarget(aoRT); renderer.render(scene, cam);
  }
  function buildMax() {
    sizeMax();
    for (let k = 0; k < 4; k++) {
      if (k) maxU.tSrc.value = maxRT[k - 1].texture;
      quad.material = maxMat[k ? 1 : 0];
      renderer.setRenderTarget(maxRT[k]); renderer.render(scene, cam);
    }
  }
  resize();
  // ---- Horitzó del relleu precalculat (vegeu reliefShadow): es refà quan canvia el sol o arriba l'alçada del terreny
  const fl = renderer.extensions.has('EXT_color_buffer_float');
  let reliefRT = null, reliefKey = '';
  const reliefMat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, depthTest: false, depthWrite: false,
    fragmentShader: head + `\nvoid main() { vec2 w = vec2(vUv.x, 1. - vUv.y) * uSize; gl_FragColor = vec4(reliefHorizon(w), 0., 0., 1.); }` });
  function bakeRelief(needed) {
    const px = uniforms.uHeightPx.value;
    if (!needed || px < 2 || !uniforms.tHeight.value) { uniforms.uRelief.value = 0; return; }
    const sw = uniforms.uShadowW.value, key = uniforms.tHeight.value.id + ':' + px + ':' + sw.x.toFixed(5) + ':' + sw.y.toFixed(5);
    if (key === reliefKey) { uniforms.uRelief.value = 1; return; }
    const n = Math.min(4096, px);
    if (!reliefRT || reliefRT.width !== n) {
      reliefRT?.dispose();
      reliefRT = new THREE.WebGLRenderTarget(n, n, { type: fl ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    }
    uniforms.uRelief.value = 0;
    window.__ev?.push('relief');
    quad.material = reliefMat;
    renderer.setRenderTarget(reliefRT); renderer.render(scene, cam); renderer.setRenderTarget(null);
    uniforms.tRelief.value = reliefRT.texture; uniforms.uRelief.value = 1; reliefKey = key;
  }
  return {
    _matFor: matFor, _quadScene: scene, _cam: cam, _quad: quad,
    bakeRelief,
    uniforms, resize, MODES,
    get colorTarget() { return colorRT; },
    get infoTarget() { return infoRTof(); },
    // allibera els jocs de textures d'altres mides (una resolució anterior): ~100 MB a l'escriptori
    freeOtherSizes() { for (const [k, v] of sets) if (v !== cur) freeSet(k, v); },
    // MRT disponible amb la mida actual; la textura d'informació que en surt; i si aquest fotograma l'ha feta servir
    get mrt() { return cur.mrt; },
    get mrtInfo() { return cur.mrt ? colorRT.textures[1] : null; },
    useMRT(on) { infoMRT = on && cur.mrt; },
    compile(mode) { quad.material = matFor(mode); renderer.compile(scene, cam); },
    // els programes auxiliars (oclusió a mitja resolució, antiparpelleig, còpia, camp de l'estil): abans el de l'oclusió es
    // compilava el primer cop que t'acostaves (un salt de ~80 ms a mig zoom)
    precompile(mode) {
      for (const m of [aoMat, taaMat, copyMat, matFor(mode), MODES[mode].field ? fieldMat(mode) : null]) if (m) { quad.material = m; renderer.compile(scene, cam); }
    },
    // compile() no crea la canonada definitiva del controlador: es fa en el primer dibuix de debò. Un dibuix d'un píxel
    // en repòs evita que la primera aproximació s'aturi mentre es compila l'oclusió a mitja resolució.
    warm() {
      if (aoRT || uniforms.uAO.value <= 0 || !OPT.aohalf) return;
      const s = uniforms.uRes.value;
      aoRT = new THREE.WebGLRenderTarget(Math.ceil(s.x / 2), Math.ceil(s.y / 2), aoOptions);
      uniforms.tAO.value = aoRT.texture;
      quad.material = aoMat;
      aoRT.scissor.set(0, 0, 1, 1); aoRT.scissorTest = true;
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(aoRT); renderer.render(scene, cam); renderer.setRenderTarget(before);
      aoRT.scissorTest = false;
    },
    // canvi d'origen de coordenades: la història continua valent, només es desplaça
    shiftHistory(dx, dz) { prevView.x += dx; prevView.y += dz; },
    // salt a un altre lloc: no hi ha res a reprojectar, la imatge anterior es fon a la pantalla
    dissolve() { screenFade = true; },
    // la darrera imatge acabada (després de l'antiparpelleig) encara és a la història: es pot tornar a posar a la
    // pantalla sense refer res (els fotogrames que només mouen els cotxes)
    get finalTexture() { return hist[hi].texture; },
    get hasFinal() { return histValid; },
    present() {
      // còpia amb una passada de shader (no blit): a Chrome, una còpia per blit al framebuffer de la pantalla no compta
      // com a dibuix, i el primer dibuix de després (els cotxes) n'esborrava el resultat (flaixos del color de fons)
      presentOpaque(hist[hi].texture);
    },
    // toScreen = false: no es copia a la pantalla (qui crida ho farà amb present(), p. ex. per dibuixar-hi els cotxes a
    // sobre: abans es copiava dues vegades, una passada sencera de més a cada fotograma en moviment)
    render(mode, view, halfW, halfH, time, camZ, ao, taa, toScreen = true, fade = 0, still = false) {
      if (MODES[mode].field) renderField(mode, view, halfW, halfH);
      uniforms.tColor.value = colorRT.textures[0];
      uniforms.tInfo.value = infoMRT ? colorRT.textures[1] : MODES[mode].info ? infoRTof().texture : null;
      uniforms.tDepth.value = colorRT.depthTexture;
      uniforms.uView.value.set(view.x, view.z, halfW, halfH);
      uniforms.uMpp.value = (2 * halfH) / uniforms.uRes.value.y;
      uniforms.uTime.value = time;
      uniforms.uHistoryPass.value = taa;
      // Una llavor nova a cada fotograma. Abans depenia del rellotge de les animacions, que s'atura mentre la imatge
      // s'assenta: el soroll no es promediava mai i, en repòs, canviava de cop a cada pas dels núvols.
      uniforms.uAOJit.value = taa ? (jitter = (jitter + 1) % 100) : 0;
      uniforms.uCamZ.value.copy(camZ);
      uniforms.uAO.value = MODES[mode].color ? ao : 0; // sense render il·luminat no hi ha profunditat
      uniforms.uAOSkip.value = 0;
      uniforms.uRelief.value = OPT.relief && reliefKey ? 1 : 0;
      if (maxOk && renderer.capabilities.maxTextures > 16 && uniforms.uAO.value > 0 && OPT.aoskip) { buildMax(); uniforms.uAOSkip.value = 1; }
      // radi de l'oclusió en píxels (el mateix càlcul que aoAt): de prop, a mitja resolució
      uniforms.uAOHalf.value = 0;
      if (uniforms.uAO.value > 0 && OPT.aohalf && uniforms.uMpp.value <= .4) { buildAO(); uniforms.uAOHalf.value = 1; }
      quad.material = matFor(mode);
      if (!taa) { renderer.setRenderTarget(null); renderer.render(scene, cam); histValid = false; carry = null; return; }
      renderer.setRenderTarget(outRT);
      renderer.render(scene, cam);
      const next = hist[hi ^ 1];
      const valid = histValid || !!carry;
      taaU.tCur.value = outRT.texture; taaU.tHist.value = carry ? carry.texture : hist[hi].texture;
      taaU.uHistRes.value.copy(carry ? carry.set.size : cur.size);
      taaU.uViewPrev.value.copy(valid && !screenFade ? prevView : uniforms.uView.value);
      taaU.uBlend.value = histValid && !screenFade ? (still ? 0.88 : 0.75) : 0; // quiet, la mitjana pot ser més llarga
      taaU.uFade.value = valid ? fade : 0;
      carry = null; screenFade = false;
      quad.material = taaMat;
      renderer.setRenderTarget(next); renderer.render(scene, cam);
      // L'alfa de la història és una cota. Un blit directe la faria arribar al
      // compositor de WebKit i el terreny a cota zero quedaria transparent.
      if (toScreen) presentOpaque(next.texture);
      prevView.copy(uniforms.uView.value); hi ^= 1; histValid = true;
    },
  };
}
