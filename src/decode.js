// Treballador: executa les ordres de dibuix d'una peça (capa plana: src/flatgen.js; edificis: src/bldgen.js) i torna
// els vèrtexs i els índexs (transferits, sense còpia), fora del fil principal.
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { decodeCmds, isCmdTile } from './flatgen.js';
import { buildTile, isBldTile } from './bldgen.js';
import { roofDirections } from './roofdir.js';
import { rdTile } from './roofgen.js';
export function unpack(u8) {
  if (u8.byteLength < 20) throw new Error('Malla buida');
  const h = new Uint32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + 20));
  const [nv, ni, stride, vb, ib] = h;
  const vOff = 20, iOff = vOff + vb + ((4 - (vb % 4)) % 4);
  if (!stride || stride > 64 || iOff + ib > u8.byteLength) throw new Error('Malla malmesa');
  const v = new Uint8Array(nv * stride), i8 = new Uint8Array(ni * 4);
  MeshoptDecoder.decodeVertexBuffer(v, nv, stride, u8.subarray(vOff, vOff + vb));
  MeshoptDecoder.decodeIndexBuffer(i8, ni, 4, u8.subarray(iOff, iOff + ib));
  return { v, idx: new Uint32Array(i8.buffer) };
}

function roofMesh(bytes) {
  const mesh = unpack(bytes);
  return roofDirections(mesh.v, mesh.idx);
}

// La capa plana i els volums antics també poden venir directament com a malla.
export async function decodeTile({ buf, qmax, water, pools }, emit) {
  if (isCmdTile(buf)) return decodeCmds(buf, qmax, null, water, pools);
  await MeshoptDecoder.ready;
  const magic = new DataView(buf).getUint32(0, true);
  if (magic === 0x31445243) return roofMesh(new Uint8Array(buf, 4)); // CRD1
  if (isBldTile(buf) || magic === 0x32445243) {
    // CBL1 i CRD2 combinen ordres i una malla opcional.
    const [, commandLength, meshLength] = new Uint32Array(buf, 0, 3);
    const mesh = meshLength ? roofMesh(new Uint8Array(buf, 12 + commandLength, meshLength)) : null;
    return magic === 0x32445243 ? rdTile(buf, mesh, pools) : buildTile(buf, mesh, emit);
  }
  return unpack(new Uint8Array(buf));
}
