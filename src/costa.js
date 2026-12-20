// Lectura de costa.bin i trams de mar per fila. Sense navegador: ho comparteixen el visor i les proves.
export const CELL = 8, EAST = 286420, NORTH = 4705603; // EPSG:25831, origen i pas dels vèrtexs

export function readCoast(buffer) {
  const b = new Uint8Array(buffer), rings = [];
  let i = 0, x = 0, y = 0;
  const next = () => { let v = 0, s = 0, c; do { c = b[i++]; v |= (c & 127) << s; s += 7; } while (c > 127); return v; };
  const delta = () => { const v = next(); return v & 1 ? -(v + 1) / 2 : v / 2; };
  while (i < b.length) {
    const ring = new Int32Array(next()); // el nombre de vèrtexs va doblat: x i y
    for (let k = 0; k < ring.length; k += 2) { ring[k] = x += delta(); ring[k + 1] = y += delta(); }
    rings.push(ring);
  }
  return rings;
}

// Trams de mar de cada fila de la màscara (regla parell-senar), en coordenades 0..1 del quadrat: [z, x0, x1].
// Les files seguides amb el mateix tram comparteixen rectangle: [z0, z1, x0, x1].
export function seaSpans(rings, { minE, maxN }, size, rows) {
  const ox = (minE - EAST) / CELL, oy = (NORTH - maxN) / CELL, n = size / CELL, cuts = Array.from({ length: rows }, () => []);
  for (const r of rings) for (let k = 0, p = r.length - 2; k < r.length; p = k, k += 2) {
    let x0 = (r[p] + .5 - ox) / n, y0 = (r[p + 1] + .5 - oy) / n * rows - .5, x1 = (r[k] + .5 - ox) / n, y1 = (r[k + 1] + .5 - oy) / n * rows - .5;
    if (y0 > y1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    for (let j = Math.max(0, Math.ceil(y0)), end = Math.min(rows, Math.ceil(y1)); j < end; j++) cuts[j].push(x0 + (x1 - x0) * (j - y0) / (y1 - y0));
  }
  const out = [];
  let open = [];
  cuts.forEach((row, j) => {
    row.sort((a, b) => a - b);
    const now = [];
    for (let k = 0; k + 1 < row.length; k += 2) {
      const a = Math.max(0, row[k]), b = Math.min(1, row[k + 1]);
      if (b <= a) continue;
      const same = open.find((o) => out[o + 2] === a && out[o + 3] === b);
      if (same !== undefined) { out[same + 1] = (j + 1) / rows; now.push(same); } else { now.push(out.length); out.push(j / rows, (j + 1) / rows, a, b); }
    }
    open = now;
  });
  return new Float32Array(out);
}
