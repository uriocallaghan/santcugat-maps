// Treballador: executa les ordres de dibuix d'una peça (capa plana: src/flatgen.js; edificis: src/bldgen.js) i torna
// els vèrtexs i els índexs (transferits, sense còpia), fora del fil principal.
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { decodeCmds } from './flatgen.js';
import { buildTile } from './bldgen.js';
import { roofDirections } from './roofdir.js';
import { rdTile } from './roofgen.js';
function unpack(u8) {
  // malla de meshoptimizer (capçalera + vèrtexs + índexs), com unpackMesh de main.js
  const h = new Uint32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + 20));
  const [nv, ni, stride, vb, ib] = h;
  const vOff = 20, iOff = vOff + vb + ((4 - (vb % 4)) % 4);
  const v = new Uint8Array(nv * stride), i8 = new Uint8Array(ni * 4);
  MeshoptDecoder.decodeVertexBuffer(v, nv, stride, u8.subarray(vOff, vOff + vb));
  MeshoptDecoder.decodeIndexBuffer(i8, ni, 4, u8.subarray(iOff, iOff + ib));
  return { v, idx: new Uint32Array(i8.buffer) };
}
self.onmessage = async (e) => {
  const { id, buf, qmax, kind } = e.data;
  try {
    let r;
    if (kind === 'bld') {
      const [, cl, ml] = new Uint32Array(buf, 0, 3);
      let mesh = null;
      if (ml) { await MeshoptDecoder.ready; mesh = unpack(new Uint8Array(buf, 12 + cl, ml)); mesh = roofDirections(mesh.v, mesh.idx); }
      r = buildTile(buf, mesh);
    } else if (kind === 'rd') {
      // cobertes de prop: triangles + direcció del pendent de cada cara
      // ('CRD2': prismes, tanques i piscines com a ordres, src/roofgen.js, i la resta com a triangles)
      await MeshoptDecoder.ready;
      if (new Uint32Array(buf, 0, 1)[0] === 0x32445243) {
        const [, cl, ml] = new Uint32Array(buf, 0, 3);
        let mesh = null;
        if (ml) { mesh = unpack(new Uint8Array(buf, 12 + cl, ml)); mesh = roofDirections(mesh.v, mesh.idx); }
        r = rdTile(buf, mesh);
      } else {
        const m = unpack(new Uint8Array(buf, 4));
        r = roofDirections(m.v, m.idx);
      }
    } else r = decodeCmds(buf, qmax);
    self.postMessage({ id, v: r.v, idx: r.idx }, [r.v.buffer, r.idx.buffer]);
  } catch (err) { self.postMessage({ id, err: String(err) }); }
};
