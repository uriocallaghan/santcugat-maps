// Palette indices are local to each pack. Keep the resident indices stable
// and append missing role/value pairs before decoding any neighbouring mesh.
export function mergePalette(meta, other) {
  const palette = meta.palette.slice();
  const remap = other.palette.map(([role, value]) => {
    const local = meta.roles.indexOf(other.roles[role]);
    if (local < 0) throw Error('Rol desconegut: ' + other.roles[role]);
    const index = palette.findIndex(([r, v]) => r === local && v === value);
    if (index >= 0) return index;
    if (palette.length >= 256) throw Error('Paleta massa gran');
    return palette.push([local, value]) - 1;
  });
  return { palette, remap: Uint8Array.from(remap) };
}

// Coordinates in each municipal mesh are quantised in 500 m cells.
// Rebase them once in the decoder. No new vertex buffers or draw passes.
export function translateVertices(v, stride, { dx, dz, yr, remap }) {
  const cell = stride === 8 ? 5 : 10,
    z = stride === 8 ? 2 : 4;
  const ox = Math.round(dx * 131.072),
    oz = Math.round(dz * 131.072);
  for (let i = 0; i < v.length; i += stride) {
    const x = ox + v[i] + 256 * v[i + 1] + 65536 * v[i + cell];
    const y = oz + v[i + z] + 256 * v[i + z + 1] + 65536 * v[i + cell + 1];
    v[i] = x;
    v[i + 1] = x >>> 8;
    v[i + cell] = x >>> 16;
    v[i + z] = y;
    v[i + z + 1] = y >>> 8;
    v[i + cell + 1] = y >>> 16;
    if (stride === 8 && remap) v[i + 4] = remap[v[i + 4]];
    if (stride === 12 && yr !== 1) {
      const h = Math.min(65535, Math.round((v[i + 2] + 256 * v[i + 3]) * yr));
      v[i + 2] = h;
      v[i + 3] = h >>> 8;
    }
  }
}

export function linkTiles(source, other, offset) {
  const { dx, dz } = offset;
  const shift = (t) => ({
    ...t,
    other,
    offset,
    local: t.f,
    f: other.id + '/' + t.f,
    x: t.x + dx,
    z: t.z + dz,
    bounds: t.bounds?.map((value, i) => value + (i % 2 ? dz : dx)),
  });
  const blocks = other.meta.chunks.map(shift);
  const roads = other.meta.flatTiles.map(shift);
  const roofs = (other.meta.roofChunks || []).map(shift);
  for (const t of blocks) source.blocks.add(t);
  for (const t of roofs) source.roofs.add(t);
  const base = [...roads.filter((t) => !t.d), ...blocks];
  source.base.push(...base);
  source.baseWithRoofs.push(...base, ...roofs);
  source.withDetail.push(...roads, ...blocks);
  source.withRoofs.push(...roads, ...blocks, ...roofs);
  source.settled = null;
}

// Copy only the neighbour's footprint into the existing R8 textures.
// Source and destination use the same UTM grid, with north at texture y=1.
export function extendSurface(renderer, cover, mask, land, outline, { dx, dz, size, side }) {
  const gl = renderer.getContext();
  const texture = (t) => {
    renderer.initTexture(t);
    return renderer.properties.get(t).__webglTexture;
  };
  const targets = [texture(cover), texture(mask)],
    inputs = [texture(land), texture(outline)];
  const program = gl.createProgram(),
    fb = gl.createFramebuffer(),
    vao = gl.createVertexArray();
  const shaders = [];
  try {
    for (const [kind, text] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
      out vec2 uv;
      void main(){ uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);gl_Position=vec4(uv*2.-1.,0.,1.); }`,
      ],
      [
        gl.FRAGMENT_SHADER,
        `#version 300 es
      precision highp float;
      in vec2 uv;
      uniform sampler2D land,outline;
      uniform vec3 transform;
      uniform bool writeMask;
      out vec4 color;
      void main(){
        vec2 p=uv*transform.z+transform.xy;
        if(any(lessThan(p,vec2(0.)))||any(greaterThan(p,vec2(1.)))) discard;
        if(textureLod(outline,p,0.).r<.37)discard;
        color=vec4(writeMask?1.:textureLod(land,p,0.).r,0.,0.,1.);
      }`,
      ],
    ]) {
      const shader = gl.createShader(kind);
      shaders.push(shader);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const cap of [gl.DEPTH_TEST, gl.CULL_FACE, gl.BLEND, gl.SCISSOR_TEST, gl.STENCIL_TEST])
      gl.disable(cap);
    gl.colorMask(true, true, true, true);
    gl.uniform3f(
      gl.getUniformLocation(program, 'transform'),
      -dx / side,
      1 + (dz - size) / side,
      size / side,
    );
    for (const [i, name] of ['land', 'outline'].entries()) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i]);
      gl.uniform1i(gl.getUniformLocation(program, name), i);
    }
    for (const [i, t] of [cover, mask].entries()) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targets[i], 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('R8 unavailable');
      gl.viewport(0, 0, t.userData.width, t.userData.height);
      gl.uniform1i(gl.getUniformLocation(program, 'writeMask'), i);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, targets[1]);
    gl.generateMipmap(gl.TEXTURE_2D);
  } finally {
    gl.deleteFramebuffer(fb);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    renderer.resetState();
  }
}

// Copy on the GPU only when an adjacent town enters the viewport.
export function padTexture(THREE, renderer, original, border) {
  const gl = renderer.getContext();
  const width = original.userData.width,
    side = width + 2 * border;
  const padded = new THREE.DataTexture(null, side, side, THREE.RedFormat, THREE.UnsignedByteType);
  padded.userData.width = padded.userData.height = side;
  padded.minFilter = original.minFilter;
  padded.magFilter = original.magFilter;
  padded.generateMipmaps = original.generateMipmaps;
  // texStorage2D reserves zeroed R8 storage. copyTexSubImage2D fills it below.
  padded.source.dataReady = false;
  padded.needsUpdate = true;
  renderer.initTexture(original);
  renderer.initTexture(padded);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    renderer.properties.get(original).__webglTexture,
    0,
  );
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, renderer.properties.get(padded).__webglTexture);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, border, border, 0, 0, width, width);
  if (padded.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
  gl.deleteFramebuffer(fb);
  renderer.resetState();
  return padded;
}
