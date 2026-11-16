// Píxel: Vuit colors i tramat ordenat, cel·la a cel·la
export default {
  id: 'pixel',
  name: 'Píxel',
  sub: 'Vuit colors i tramat ordenat, cel·la a cel·la',
  ui: 'light',
  bg: '#d6cfbf',
  colors: ['#2a2c2e', '#5d6955', '#8ea36f', '#c6bf99', '#ebe5d3', '#b86f53', '#7c8ea0', '#d8a167'],
  mode: {
    color: true, info: false,
    glsl: /* glsl */ `
float bayer(vec2 p) {
  vec2 q = mod(p, 4.);
  int i = int(q.x) + int(q.y) * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + .5) / 16.;
}
vec3 run(vec2 uv, vec2 w) {
  float C = cellSize(.25, 3.);
  vec2 cell = floor(w / C);
  vec3 col = colorAt((cell + .5) * C);
  float d1 = 9., d2 = 9.;
  vec3 p1 = uC[0], p2 = uC[0];
  for (int i = 0; i < 8; i++) {
    float d = distance(col, uC[i]);
    if (d < d1) { d2 = d1; p2 = p1; d1 = d; p1 = uC[i]; } else if (d < d2) { d2 = d; p2 = uC[i]; }
  }
  float t = d1 / max(d1 + d2, 1e-4);
  vec3 c = t * 2. > bayer(cell) + .35 ? p2 : p1;
  vec2 f = fract(w / C);
  float aa = uMpp / C;
  float grid = smoothstep(0., aa, min(f.x, f.y));
  return mix(c * .9, c, mix(1., grid, step(7., C / uMpp)));
}`,
  },
};
