// La vora de la finestra de detall es fon amb la costa ampla en metres
// del mapa. La mateixa mostra retalla la desembocadura dels rius.
export const shoreGLSL = /* glsl */ `
uniform sampler2D tShore, tNearShore;
uniform vec4 uShore, uNearShore;
float fineWeight(vec2 uv) {
  vec2 e = min(uv, 1.-uv);
  return smoothstep(.015,.14,min(e.x,e.y));
}
float shoreCode(vec2 w) {
  vec2 uv = (w-uNearShore.xy)*uNearShore.z;
  float f = fineWeight(uv);
  if(f>=1.) return textureLod(tNearShore,uv,0.).r;
  float wide = textureLod(tShore,(w-uShore.xy)*uShore.z,0.).r;
  if(f<=0.) return wide;
  return mix(wide,textureLod(tNearShore,uv,0.).r,f);
}
`;
