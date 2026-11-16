// Direcció del pendent de cada cara de coberta, desada al vèrtex.
//
// El dibuix de les cobertes (fileres de teula, canals, ondulat de la planxa) es col·loca amb la coordenada «al llarg del
// pendent» de cada punt. El visor treia la direcció del pendent de la normal calculada per píxel (derivades de pantalla),
// i amb coordenades de fins a 12 km qualsevol error de mil·lèsimes de grau desplaça el dibuix metres: a totes les
// teulades inclinades les fileres sortien com a soroll píxel a píxel (les planes, amb direcció fixa, sortien netes).
//
// Aquí es calcula la direcció exacta de cada cara (triangles coplanars veïns → una sola direcció) i es desa al byte
// d'oclusió del color (el quart), que a les cobertes no es fa servir: 256 passos d'1,4°. Els vèrtexs compartits amb
// façanes o amb altres vessants es dupliquen. El visor (buildVert a src/shaders.js) en treu les coordenades del dibuix
// per vèrtex, que s'interpolen de manera exacta dins del triangle.
//
// Ús:  import { roofDirections } from './roofdir.mjs'   →  ({ v, idx } = roofDirections(v, idx)) abans d'empaquetar
//      node scripts/roofdir.mjs                           →  l'aplica a les peces b_* i r_* ja generades (public/data)
import { QX } from './config.mjs';

const STRIDE = 12, QY = 65535 / 400;
const ROOF_MIN_NY = 0.38;   // el visor tracta com a coberta les cares amb normal.y > 0,4
const SLOPE_MIN = 0.06;     // per sota (≈ 3,5°) és un terrat pla: el visor hi fa servir una direcció fixa (a partir de 0,08)
const COPLANAR = 0.9995;    // ≈ 1,8°: triangles de la mateixa cara

export function roofDirections(v, idx) {
  const nv = v.length / STRIDE, nt = Math.floor(idx.length / 3);
  const dv = new DataView(v.buffer, v.byteOffset, v.byteLength);
  // posicions en metres i identificador de posició (vèrtexs duplicats amb atributs diferents comparteixen posició)
  const X = new Float64Array(nv), Y = new Float64Array(nv), Z = new Float64Array(nv), pid = new Int32Array(nv);
  const seen = new Map();
  let npos = 0;
  for (let i = 0; i < nv; i++) {
    const o = i * STRIDE;
    const xi = v[o + 10] * 65536 + dv.getUint16(o, true), yi = dv.getUint16(o + 2, true), zi = v[o + 11] * 65536 + dv.getUint16(o + 4, true);
    X[i] = xi / QX; Y[i] = yi / QY; Z[i] = zi / QX;
    const k1 = xi * 2097152 + zi; // 21 + 21 bits
    let m = seen.get(k1);
    if (!m) seen.set(k1, (m = new Map()));
    let id = m.get(yi);
    if (id === undefined) { id = npos++; m.set(yi, id); }
    pid[i] = id;
  }
  // normal (cap amunt, ponderada per l'àrea) de cada triangle de coberta inclinada
  const NX = new Float64Array(nt), NY = new Float64Array(nt), NZ = new Float64Array(nt), roof = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const kind = v[a * STRIDE + 6];
    if (kind !== 0 && kind !== 3) continue; // només la teula i la planxa tenen dibuix orientat (roofDetail / roofBump)
    const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], wx = X[c] - X[a], wy = Y[c] - Y[a], wz = Z[c] - Z[a];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const L = Math.hypot(nx, ny, nz);
    if (!(L > 1e-7)) continue;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    if (ny / L <= ROOF_MIN_NY || Math.hypot(nx, nz) / L <= SLOPE_MIN) continue;
    NX[t] = nx; NY[t] = ny; NZ[t] = nz; roof[t] = 1;
  }
  // cares: triangles de coberta que comparteixen una aresta i són coplanars
  const parent = new Int32Array(nt);
  for (let t = 0; t < nt; t++) parent[t] = t;
  const find = (t) => { while (parent[t] !== t) { parent[t] = parent[parent[t]]; t = parent[t]; } return t; };
  const edges = new Map();
  for (let t = 0; t < nt; t++) {
    if (!roof[t]) continue;
    const Lt = Math.hypot(NX[t], NY[t], NZ[t]);
    for (let e = 0; e < 3; e++) {
      const p = pid[idx[t * 3 + e]], q = pid[idx[t * 3 + ((e + 1) % 3)]];
      if (p === q) continue;
      const k = p < q ? p * npos + q : q * npos + p;
      const o = edges.get(k);
      if (o === undefined) { edges.set(k, t); continue; }
      const Lo = Math.hypot(NX[o], NY[o], NZ[o]);
      if ((NX[t] * NX[o] + NY[t] * NY[o] + NZ[t] * NZ[o]) / (Lt * Lo) > COPLANAR) { const ra = find(t), rb = find(o); if (ra !== rb) parent[ra] = rb; }
    }
  }
  const GX = new Float64Array(nt), GZ = new Float64Array(nt);
  for (let t = 0; t < nt; t++) if (roof[t]) { const r = find(t); GX[r] += NX[t]; GZ[r] += NZ[t]; }
  // vèrtexs nous per a les cobertes (el mateix vèrtex amb la mateixa direcció es reaprofita)
  const extra = [], made = new Map(), out = Uint32Array.from(idx);
  let faces = 0, tris = 0;
  for (let t = 0; t < nt; t++) {
    if (!roof[t]) continue;
    const r = find(t);
    if (r === t) faces++;
    tris++;
    const az = Math.round((Math.atan2(GZ[r], GX[r]) / (2 * Math.PI)) * 256) & 255;
    for (let e = 0; e < 3; e++) {
      const i = idx[t * 3 + e], k = i * 256 + az;
      let j = made.get(k);
      if (j === undefined) { j = nv + extra.length / 2; extra.push(i, az); made.set(k, j); }
      out[t * 3 + e] = j;
    }
  }
  const nx2 = extra.length / 2, v2 = new Uint8Array((nv + nx2) * STRIDE);
  v2.set(v.subarray(0, nv * STRIDE));
  for (let k = 0; k < nx2; k++) {
    const src = extra[k * 2] * STRIDE, dst = (nv + k) * STRIDE;
    v2.set(v.subarray(src, src + STRIDE), dst);
    v2[dst + 9] = extra[k * 2 + 1];
  }
  return { v: v2, idx: out, faces, tris, added: nx2 };
}

// ---------- aplicació a les peces ja generades ----------
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const fs = await import('node:fs');
  const { MeshoptEncoder, MeshoptDecoder } = await import('meshoptimizer');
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
    nf += r.faces; nt += r.tris; na += unique - nv; b0 += buf.length; b1 += res.length;
  }
  const meta = JSON.parse(fs.readFileSync(OUT + 'map.json', 'utf8'));
  meta.roofAz = 1;
  fs.writeFileSync(OUT + 'map.json', JSON.stringify(meta));
  console.log(`direcció de coberta: ${nf} cares (${nt} triangles), ${na} vèrtexs més, ${(b0 / 1e6).toFixed(1)} → ${(b1 / 1e6).toFixed(1)} MB`);
}
