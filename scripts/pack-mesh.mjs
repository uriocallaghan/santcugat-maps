import { MeshoptEncoder } from 'meshoptimizer';

// Empaqueta una malla comprimida amb meshoptimizer: capçalera + vèrtexs + índexs
export function packMesh(vbytes, stride, idx, reorder) {
  let nv = vbytes.length / stride, indices = Uint32Array.from(idx);
  if (reorder) {
    // reordena per a millor compressió (només on l'ordre de dibuix no importa)
    const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, true);
    const out = new Uint8Array(unique * stride);
    for (let i = 0; i < nv; i++) if (remap[i] !== 0xffffffff) out.set(vbytes.subarray(i * stride, (i + 1) * stride), remap[i] * stride);
    vbytes = out; nv = unique;
  }
  const ve = MeshoptEncoder.encodeVertexBuffer(vbytes, nv, stride);
  const ie = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(indices.buffer), indices.length, 4);
  const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc((4 - (b.length % 4)) % 4)]);
  return Buffer.concat([Buffer.from(new Uint32Array([nv, indices.length, stride, ve.length, ie.length]).buffer), pad(ve), pad(ie)]);
}
