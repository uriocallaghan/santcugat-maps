// El mar s'escriu un sol cop dins de la màscara municipal, que ja és a la GPU: cap textura ni cap passada nova.
// Els valors per sota de .5 no els feia servir ningú. 0 = terra d'un altre terme, 40 = mar, > 127 = el terme.
// costa.bin és la costa de tot Catalunya (8,6 kB, scripts/atlas/costa.py) i només es baixa als termes que veuen mar.
import costaUrl from './costa.bin?url';
import { inflate } from './map-data.js';
import { readCoast, seaSpans } from './costa.js';

const COASTAL = new Set('080039 080060 080155 080193 080291 080327 080351 080403 080569 080749 080898 081108 081189 081213 081265 081635 081691 081727 081944 081976 082037 082191 082303 082310 082359 082613 082649 082704 082845 083015 083073 170118 170139 170237 170329 170340 170470 170486 170545 170622 170926 170950 171100 171175 171181 171241 171387 171404 171523 171609 171788 171812 171997 172023 430043 430120 430136 430141 430379 430385 430509 430516 430923 431042 431310 431362 431482 431508 431536 431567 431628 431634 431711 439018 439023 439039 439057 439060'.split(' '));
export const seesSea = (meta) => COASTAL.has(meta.atlas?.id);

let coast;
export const loadCoast = () => (coast ??= fetch(costaUrl).then((r) => { if (!r.ok) throw Error(r.status + ' costa'); return r.arrayBuffer(); })
  .then(inflate).then(readCoast).catch((e) => { coast = null; throw e; }));

// mescla MAX: el terme i la seva vora suavitzada no canvien; només puja a 40 el que és mar
export function paintSea(renderer, mask, rings, meta, pad = 0) {
  const gl = renderer.getContext();
  renderer.initTexture(mask);
  const texture = renderer.properties.get(mask).__webglTexture, { width, height } = mask.userData;
  if (!texture || !width) return false;
  const {minE,maxN} = meta.bbox;
  const spans = seaSpans(rings, {minE:minE-pad,maxN:maxN+pad}, meta.size+2*pad, height);
  if (!spans.length) return false;
  const program = gl.createProgram(), shaders = [
    [gl.VERTEX_SHADER, '#version 300 es\nin vec4 s; void main(){ vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = vec4(mix(s.z, s.w, c.x) * 2. - 1., 1. - mix(s.x, s.y, c.y) * 2., 0., 1.); }'],
    [gl.FRAGMENT_SHADER, '#version 300 es\nprecision lowp float; out vec4 o; void main(){ o = vec4(40. / 255.); }'],
  ].map(([type, source]) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s); return s; });
  gl.bindAttribLocation(program, 0, 's'); gl.linkProgram(program);
  const vao = gl.createVertexArray(), buffer = gl.createBuffer(), fb = gl.createFramebuffer();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, spans, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const ok = gl.getProgramParameter(program, gl.LINK_STATUS) && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  if (ok) {
    gl.viewport(0, 0, width, height); gl.useProgram(program); gl.colorMask(true, true, true, true);
    for (const f of [gl.DEPTH_TEST, gl.CULL_FACE, gl.SCISSOR_TEST, gl.STENCIL_TEST]) gl.disable(f);
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spans.length / 4);
    gl.blendEquation(gl.FUNC_ADD);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.deleteFramebuffer(fb); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); gl.deleteProgram(program); shaders.forEach((s) => gl.deleteShader(s));
  renderer.resetState();
  return ok;
}
