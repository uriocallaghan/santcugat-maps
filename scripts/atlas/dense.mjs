// Particiona les peces CBL1 costoses fora del navegador. Cada ordre conté
// un volum complet. Les cares amb un vèrtex comú comparteixen la mateixa
// peça perquè roofDirections pugui reconstruir els vessants sencers.
import { gunzipSync, gzipSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer';
import { MeshoptDecoder as ViewerDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { decodeBld, encodeBld, isBldTile, packBldTile } from '../../src/bldgen.js';
import { QX } from '../../src/flatgen.js';
import { unpack, decodeTile } from '../../src/decode.js';
import { packMesh } from '../pack-mesh.mjs';

function components({ v, idx }, cell, partition) {
  const count = v.length / 12;
  const parent = Uint32Array.from({ length: count }, (_, i) => i);
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  const seen = new Map();
  const data = new DataView(v.buffer);
  for (let i = 0; i < count; i++) {
    const k = i * 12;
    const key = data.getUint32(k, true) + ':' + data.getUint16(k + 4, true) + ':' + data.getUint16(k + 10, true);
    if (seen.has(key)) parent[i] = seen.get(key);
    else seen.set(key, i);
  }
  for (let i = 0; i < idx.length; i += 3) {
    const a = root(idx[i]);
    parent[root(idx[i + 1])] = a;
    parent[root(idx[i + 2])] = a;
  }
  const boxes = new Map();
  if (partition) {
    for (const vertex of idx) {
      const id = root(vertex), k = vertex * 12;
      const x = data.getUint16(k, true) + v[k + 10] * 65536;
      const z = data.getUint16(k + 4, true) + v[k + 11] * 65536;
      if (!boxes.has(id)) boxes.set(id, [x, z, x, z]);
      const box = boxes.get(id);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
    }
  }
  const groups = new Map();
  for (let i = 0; i < idx.length; i += 3) {
    const id = root(idx[i]);
    let group = groups.get(id);
    if (!group) {
      const k = id * 12;
      const x = data.getUint16(k, true) + v[k + 10] * 65536;
      const z = data.getUint16(k + 4, true) + v[k + 11] * 65536;
      group = partition ? cell(...boxes.get(id)) : cell(x, z);
      groups.set(id, group);
    }
    for (let j = i; j < i + 3; j++) {
      const vertex = idx[j];
      if (!group.local.has(vertex)) group.local.set(vertex, group.local.size);
      group.indices.push(group.local.get(vertex));
    }
  }
}

export async function splitDense(tile, bytes, partition, force = false) {
  if (!partition && !force && tile.n < 210000) return;
  const raw = gunzipSync(bytes);
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  if (!isBldTile(buf)) return;
  await Promise.all([MeshoptEncoder.ready, ViewerDecoder.ready]);
  const [, length, meshLength] = new Uint32Array(buf, 0, 3);
  const step = tile.n > 900000 ? 350 : 600;
  const cells = new Map();
  function cell(x, z, right, bottom) {
    const key = partition ? partition(x, z, right, bottom) : Math.floor(x / QX / step) + ':' + Math.floor(z / QX / step);
    if (!cells.has(key)) cells.set(key, { commands: [], local: new Map(), indices: [] });
    return cells.get(key);
  }
  decodeBld(new Uint8Array(buf, 12, length), null, (_, R, yTop, col, mode, yCap) => {
    let [l, t] = R[0][0], r = l, b = t;
    if (partition) for (const ring of R) for (const [x, z] of ring) {
      l = Math.min(l, x); t = Math.min(t, z); r = Math.max(r, x); b = Math.max(b, z);
    }
    cell(l, t, r, b).commands.push({ R, yTop, col, mode, yCap });
  });
  const mesh = meshLength && unpack(new Uint8Array(buf, 12 + length, meshLength));
  if (mesh) components(mesh, cell, partition);
  if (cells.size < 2) return;

  const parts = [];
  let total = 0;
  for (const { commands, local, indices } of cells.values()) {
    const vertices = new Uint8Array(local.size * 12);
    for (const [from, to] of local) vertices.set(mesh.v.subarray(from * 12, from * 12 + 12), to * 12);
    const packed = local.size ? packMesh(vertices, 12, indices, false) : new Uint8Array();
    const part = packBldTile(encodeBld(commands), packed);
    const { v, idx } = await decodeTile({ buf: part.buffer });
    total += idx.length;
    if (!idx.length) continue;
    const data = new DataView(v.buffer);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, height = 0;
    for (let k = 0; k < v.length; k += 12) {
      const x = (data.getUint16(k, true) + v[k + 10] * 65536) / QX;
      const z = (data.getUint16(k + 4, true) + v[k + 11] * 65536) / QX;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      height = Math.max(height, data.getUint16(k + 2, true) * 400 / 65535);
    }
    const meta = {
      f: tile.f.slice(0, -4) + (partition ? '_v' : '_') + parts.length + '.bin',
      x: Math.round((x0 + x1) / 2), z: Math.round((z0 + z1) / 2),
      r: Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + 1,
      h: Math.ceil(height), n: idx.length,
      bounds: [Math.floor(x0), Math.floor(z0), Math.ceil(x1), Math.ceil(z1)],
    };
    parts.push({ meta, bytes: gzipSync(part, { level: 9 }) });
  }
  if (total !== tile.n) throw Error('Recompte de triangles incorrecte: ' + tile.f);
  return parts;
}
