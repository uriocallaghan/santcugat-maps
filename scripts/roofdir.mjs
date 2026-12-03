// (el càlcul és a src/roofdir.js, compartit amb el visor)
import { roofDirections } from '../src/roofdir.js';
export { roofDirections };
const STRIDE = 12;

// ---------- aplicació a les peces ja generades ----------
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const fs = await import('node:fs');
  const { MeshoptEncoder, MeshoptDecoder } = await import('meshoptimizer');
  const { gzipSync } = await import('node:zlib');
  const { OUT } = await import('./config.mjs');
  await MeshoptEncoder.ready; await MeshoptDecoder.ready;
  const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc((4 - (b.length % 4)) % 4)]);
  let nf = 0, nt = 0, na = 0, b0 = 0, b1 = 0;
  for (const f of fs.readdirSync(OUT).filter((f) => /^[br]_\d+_\d+\.bin$/.test(f))) {
    const buf = fs.readFileSync(OUT + f);
    const [nv, ni, stride, vb, ib] = new Uint32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + 20));
    if (stride !== STRIDE) continue;
    const vOff = 20, iOff = vOff + vb + ((4 - (vb % 4)) % 4);
    const v = new Uint8Array(nv * stride), i8 = new Uint8Array(ni * 4);
    MeshoptDecoder.decodeVertexBuffer(v, nv, stride, buf.subarray(vOff, vOff + vb));
    MeshoptDecoder.decodeIndexBuffer(i8, ni, 4, buf.subarray(iOff, iOff + ib));
    const r = roofDirections(v, new Uint32Array(i8.buffer));
    // mateix empaquetat que packMesh (scripts/build-map.mjs)
    const [remap, unique] = MeshoptEncoder.reorderMesh(r.idx, true, true);
    const vv = new Uint8Array(unique * stride), n2 = r.v.length / stride;
    for (let i = 0; i < n2; i++) if (remap[i] !== 0xffffffff) vv.set(r.v.subarray(i * stride, (i + 1) * stride), remap[i] * stride);
    const ve = MeshoptEncoder.encodeVertexBuffer(vv, unique, stride);
    const ie = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(r.idx.buffer), r.idx.length, 4);
    const res = Buffer.concat([Buffer.from(new Uint32Array([unique, r.idx.length, stride, ve.length, ie.length]).buffer), pad(ve), pad(ie)]);
    fs.writeFileSync(OUT + f, res);
    fs.writeFileSync(OUT + f + '.gz', gzipSync(res, { level: 9 }));
    nf += r.faces; nt += r.tris; na += unique - nv; b0 += buf.length; b1 += res.length;
  }
  const meta = JSON.parse(fs.readFileSync(OUT + 'map.json', 'utf8'));
  meta.roofAz = 1;
  fs.writeFileSync(OUT + 'map.json', JSON.stringify(meta));
  console.log(`direcció de coberta: ${nf} cares (${nt} triangles), ${na} vèrtexs més, ${(b0 / 1e6).toFixed(1)} → ${(b1 / 1e6).toFixed(1)} MB`);
}
