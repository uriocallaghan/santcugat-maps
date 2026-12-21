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

// Consultar LINK_STATUS i els uniforms a cada frontera obligava el navegador
// a esperar tots els fotogrames pendents. El programa és fix per context WebGL.
const copies = new WeakMap();
export function copyProgram(gl) {
  if (copies.has(gl)) return copies.get(gl);
  const program = gl.createProgram();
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
    const copy = { program };
    for (const name of ['transform', 'land', 'outline', 'writeMask'])
      copy[name] = gl.getUniformLocation(program, name);
    copies.set(gl, copy);
    return copy;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

// Copy only the neighbour's footprint into the existing R8 textures.
// Source and destination use the same UTM grid, with north at texture y=1.
export function extendSurface(renderer, cover, mask, land, outline, { dx, dz, size, side }) {
  const gl = renderer.getContext();
  const copy = copyProgram(gl);
  const texture = (t) => {
    renderer.initTexture(t);
    return renderer.properties.get(t).__webglTexture;
  };
  const targets = [texture(cover), texture(mask)],
    inputs = [texture(land), texture(outline)];
  const fb = gl.createFramebuffer(), vao = gl.createVertexArray();
  try {
    gl.useProgram(copy.program);
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const cap of [gl.DEPTH_TEST, gl.CULL_FACE, gl.BLEND, gl.STENCIL_TEST])
      gl.disable(cap);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.SCISSOR_TEST);
    gl.uniform3f(copy.transform, -dx / side, 1 + (dz - size) / side, size / side);
    for (const [i, name] of ['land', 'outline'].entries()) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i]);
      gl.uniform1i(copy[name], i);
    }
    for (const [i, t] of [cover, mask].entries()) {
      // R8 amb un sol adjunt és renderitzable a WebGL2. Comprovar l'estat
      // aquí sincronitzava la GPU després de pujar els dos ràsters.
      const { width, height } = t.userData;
      if (!targets[i] || !width || !height) throw Error('R8 unavailable');
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targets[i], 0);
      gl.viewport(0, 0, width, height);
      // Només la intersecció de les dues quadrícules, amb l'eix vertical invertit.
      const left = Math.max(0, Math.floor(dx * width / size));
      const bottom = Math.max(0, Math.floor((size - dz - side) * height / size));
      const right = Math.min(width, Math.ceil((dx + side) * width / size));
      const top = Math.min(height, Math.ceil((size - dz) * height / size));
      if (right <= left || top <= bottom) continue;
      gl.scissor(left, bottom, right - left, top - bottom);
      gl.uniform1i(copy.writeMask, i);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, targets[1]);
    gl.generateMipmap(gl.TEXTURE_2D);
  } finally {
    gl.deleteFramebuffer(fb);
    gl.deleteVertexArray(vao);
    gl.disable(gl.SCISSOR_TEST);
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
