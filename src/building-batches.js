// Agrupa només peces ja visibles. Els vèrtexs codifiquen coordenades
// absolutes, així que es poden copiar sense tornar a quantitzar.
export function batchBuildings(meshes, blocks) {
  const result = [], small = [];
  for (const item of meshes) {
    if (blocks.has(item.tile) && item.tile.bounds && item.geometry.idx instanceof Uint16Array) small.push(item);
    else result.push(item);
  }
  small.sort((a, b) => a.tile.x - b.tile.x || a.tile.z - b.tile.z);
  let batch = [], vertices = 0, indices = 0;
  function flush() {
    if (batch.length < 2) result.push(...batch);
    else {
      const v = new Uint8Array(vertices * 12), idx = new Uint16Array(indices);
      const parts = [];
      let offset = 0, index = 0, h = 0;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const { tile, geometry } of batch) {
        parts.push(tile);
        const [x0, z0, x1, z1] = tile.bounds;
        left = Math.min(left, x0);
        top = Math.min(top, z0);
        right = Math.max(right, x1);
        bottom = Math.max(bottom, z1);
        h = Math.max(h, tile.h);
        v.set(geometry.v, offset * 12);
        for (const i of geometry.idx) idx[index++] = i + offset;
        offset += geometry.v.length / 12;
      }
      const r = Math.hypot(right - left, bottom - top) / 2;
      const tile = { parts, x: (left + right) / 2, z: (top + bottom) / 2, r, h };
      result.push({ tile, geometry: { v, idx } });
    }
    batch = [];
    vertices = indices = 0;
  }
  for (const item of small) {
    const count = item.geometry.v.length / 12;
    if (vertices + count > 65535 || (batch.length &&
        Math.hypot(batch[0].tile.x - item.tile.x, batch[0].tile.z - item.tile.z) > 1050)) flush();
    batch.push(item);
    vertices += count;
    indices += item.geometry.idx.length;
  }
  flush();
  return result;
}
