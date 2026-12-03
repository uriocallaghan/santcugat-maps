// Parteix la geometria plana (carrers, voreres, marques, piscines…) en peces de 1,2 km, en dos grups:
//   f_i_j.bin  base (calçades, voreres, jardins, camins, aigua, piscines): es baixa d'entrada
//   d_i_j.bin  detall (marques vials, vorades, rigoles, travesses, carrils, tapes): només de prop (el visor el
//              demana per sota de ~4.500 m; per sobre de ~3.700 m ja no es veu)
// L'ordre de pintat ja no depèn de l'ordre de dibuix: cada vèrtex porta el seu nivell (0–63, byte 7) segons la seva
// posició en l'ordre original, i el visor el converteix en profunditat. Així les peces es poden dibuixar en qualsevol
// ordre, retallar-se fora de la vista i baixar-se per separat; i la GPU no ombreja el sòl sota els carrers.
// Format de vèrtex (8 bytes): x, z dins la peça de 500 m (2 × 16 bits), color (paleta), peça de 500 m en x i z, nivell.
import { QX } from './config.mjs';
export const DETAIL_ROLES = ['marking', 'markingy', 'markingg', 'markingb', 'kerb', 'gutter', 'sleeper', 'railsteel', 'manhole'];
export const LEVELS = 64, TILE = 1200;
// v: vèrtexs de 8 bytes (byte 7 lliure), idx: índexs en ordre de pintat, roleOf(color) → nom del rol
export function flatTiles({ v, idx, roleOf, SIZE, MeshoptEncoder }) {
  const nv = v.length / 8, nt = idx.length / 3, TN = Math.ceil(SIZE / TILE);
  const dv = new DataView(v.buffer, v.byteOffset, v.byteLength);
  const X = (i) => ((v[i * 8 + 5] << 16) | dv.getUint16(i * 8, true)) / QX, Z = (i) => ((v[i * 8 + 6] << 16) | dv.getUint16(i * 8 + 2, true)) / QX;
  const detailCol = new Map();
  const isDetail = (c) => { let r = detailCol.get(c); if (r === undefined) detailCol.set(c, (r = DETAIL_ROLES.includes(roleOf(c)))); return r; };
  const groups = new Map();
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const cx = (X(a) + X(b) + X(c)) / 3, cz = (Z(a) + Z(b) + Z(c)) / 3;
    const i = Math.min(TN - 1, Math.max(0, Math.floor(cx / TILE))), j = Math.min(TN - 1, Math.max(0, Math.floor(cz / TILE)));
    const k = (isDetail(v[a * 8 + 4]) ? 'd' : 'f') + `_${i}_${j}`;
    let g = groups.get(k); if (!g) groups.set(k, (g = []));
    g.push(a, b, c);
  }
  const out = [];
  for (const [k, gi] of [...groups.entries()].sort()) {
    // vèrtexs de la peça en ordre de primer ús (bona compressió), amb el nivell al byte 7
    const remap = new Map(), list = [];
    const li = new Uint32Array(gi.length);
    for (let q = 0; q < gi.length; q++) { let r = remap.get(gi[q]); if (r === undefined) { remap.set(gi[q], (r = list.length)); list.push(gi[q]); } li[q] = r; }
    const vb = new Uint8Array(list.length * 8);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    list.forEach((o, n) => {
      vb.set(v.subarray(o * 8, o * 8 + 7), n * 8);
      vb[n * 8 + 7] = Math.min(LEVELS - 1, Math.floor((o / nv) * LEVELS));
      const x = X(o), z = Z(o); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    });
    const ve = MeshoptEncoder.encodeVertexBufferLevel(vb, list.length, 8, 3, 1);
    const ie = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(li.buffer), li.length, 4);
    const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc((4 - (b.length % 4)) % 4)]);
    const buf = Buffer.concat([Buffer.from(new Uint32Array([list.length, li.length, 8, ve.length, ie.length]).buffer), pad(ve), pad(ie)]);
    out.push({ f: k + '.bin', buf, x: +((x0 + x1) / 2).toFixed(1), z: +((z0 + z1) / 2).toFixed(1), r: +(Math.hypot(x1 - x0, z1 - z0) / 2 + 1).toFixed(1), n: li.length / 3, d: k[0] === 'd' ? 1 : 0 });
  }
  return out;
}

// Ús directe (per refer les peces d'un flat.bin ja generat): node scripts/flattiles.mjs <flat.bin>
if (process.argv[1]?.endsWith('flattiles.mjs')) {
  const fs = await import('node:fs');
  const { MeshoptDecoder, MeshoptEncoder } = await import('meshoptimizer');
  const { OUT } = await import('./config.mjs');
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  const { gzipSync } = await import('node:zlib');
  const src = fs.readFileSync(process.argv[2]), meta = JSON.parse(fs.readFileSync(OUT + 'map.json'));
  const ab = src.buffer.slice(src.byteOffset, src.byteOffset + src.length);
  const [nv, ni, stride, vbn] = new Uint32Array(ab, 0, 5);
  const iOff = 20 + vbn + ((4 - (vbn % 4)) % 4);
  const v = new Uint8Array(nv * stride); MeshoptDecoder.decodeVertexBuffer(v, nv, stride, new Uint8Array(ab, 20, vbn));
  const i8 = new Uint8Array(ni * 4); MeshoptDecoder.decodeIndexBuffer(i8, ni, 4, new Uint8Array(ab, iOff, new Uint32Array(ab, 16, 1)[0]));
  const tiles = flatTiles({ v, idx: new Uint32Array(i8.buffer), roleOf: (c) => meta.roles[meta.palette[c][0]], SIZE: meta.size, MeshoptEncoder });
  for (const f of fs.readdirSync(OUT).filter((f) => /^[fd]_\d+_\d+\.bin/.test(f))) fs.unlinkSync(OUT + f);
  for (const t of tiles) {
    fs.writeFileSync(OUT + t.f, t.buf);
    fs.writeFileSync(OUT + t.f + '.gz', gzipSync(t.buf, { level: 9 }));
  }
  meta.flatTiles = tiles.map(({ buf, ...m }) => m);
  fs.writeFileSync(OUT + 'map.json', JSON.stringify(meta));
  const sum = (d) => tiles.filter((t) => t.d === d).reduce((a, t) => a + t.buf.length, 0);
  console.log(`${tiles.length} peces: base ${(sum(0) / 1e6).toFixed(1)} MB, detall ${(sum(1) / 1e6).toFixed(1)} MB`);
}

// Peces de la capa plana en ordres de dibuix (src/flatgen.js): cada ordre va a la peça on cau el centre del seu
// rectangle; el centre i el radi de la peça cobreixen totes les seves ordres senceres (una ordre no es talla).
export function cmdTiles({ cmds, nv, roleOf, SIZE, encodeCmds, QX }) {
  const TN = Math.ceil(SIZE / TILE);
  const detail = new Map();
  const isD = (c) => { let r = detail.get(c); if (r === undefined) detail.set(c, (r = DETAIL_ROLES.includes(roleOf(c)))); return r; };
  const groups = new Map();
  for (const c of cmds) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const add = (p, m = 0) => { x0 = Math.min(x0, p[0] - m); z0 = Math.min(z0, p[1] - m); x1 = Math.max(x1, p[0] + m); z1 = Math.max(z1, p[1] + m); };
    if (c.t === 0) for (const r of c.rings) for (const p of r) add(p);
    else if (c.t === 1) for (const p of c.pts) add(p, (c.w / 2 + 1) * QX * 2);
    else add(c.p, c.r * QX);
    const cx = (x0 + x1) / 2 / QX, cz = (z0 + z1) / 2 / QX;
    const i = Math.min(TN - 1, Math.max(0, Math.floor(cx / TILE))), j = Math.min(TN - 1, Math.max(0, Math.floor(cz / TILE)));
    const k = (isD(c.ci) ? 'd' : 'f') + `_${i}_${j}`;
    let g = groups.get(k); if (!g) groups.set(k, (g = { cmds: [], x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, nt: 0 }));
    g.cmds.push({ ...c, lvl: Math.min(LEVELS - 1, Math.floor((c.v0 / nv) * LEVELS)) });
    g.x0 = Math.min(g.x0, x0); g.z0 = Math.min(g.z0, z0); g.x1 = Math.max(g.x1, x1); g.z1 = Math.max(g.z1, z1); g.nt += c.nt;
  }
  const out = [];
  for (const [k, g] of [...groups.entries()].sort()) {
    const buf = Buffer.from(encodeCmds(g.cmds));
    const x0 = g.x0 / QX, z0 = g.z0 / QX, x1 = g.x1 / QX, z1 = g.z1 / QX;
    out.push({ f: k + '.bin', buf, x: +((x0 + x1) / 2).toFixed(1), z: +((z0 + z1) / 2).toFixed(1), r: +(Math.hypot(x1 - x0, z1 - z0) / 2 + 1).toFixed(1), n: g.nt, d: k[0] === 'd' ? 1 : 0 });
  }
  return out;
}
