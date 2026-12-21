// Cada vèrtex duu el tipus del tram següent als dos bits baixos de X.
// Les coordenades són decímetres UTM (est, nord invertit).
import { readCoast } from './costa.js';

export function shoreline(bytes) {
  return readCoast(bytes).map((raw) => {
    const line = new Int32Array((raw.length / 2) * 3);
    for (let i = 0, j = 0; i < raw.length; i += 2) {
      line[j++] = raw[i] >> 2;
      line[j++] = raw[i + 1];
      line[j++] = raw[i] & 3;
    }
    return line;
  });
}

// Distància signada en metres i material del tram més proper. El signe
// prové dels encreuaments de tota la fila, inclosos els de fora de la vista.
// La distància inicial es calcula sobre els segments, abans de rasteritzar.
export function coastField(rings, { x, y, step, width: n }) {
  const size = n * n,
    out = new Uint8Array(2 * size),
    dist = new Int32Array(size);
  const far = 1 << 27;
  dist.fill(far);
  const scale = 0.1 / step,
    ox = x / step + 0.5,
    oy = y / step + 0.5;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 3; i < ring.length; j = i, i += 3) {
      const ax = ring[j] * scale - ox,
        ay = ring[j + 1] * scale - oy;
      const bx = ring[i] * scale - ox,
        by = ring[i + 1] * scale - oy;
      if (Math.min(ay, by) > n || Math.max(ay, by) < -1 || Math.min(ax, bx) > n) continue;
      const dx = bx - ax,
        dy = by - ay,
        len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const kind = ring[j + 2];
      const seed = (u, v) => {
        if (u < 0 || v < 0 || u >= n || v >= n) return;
        const px = u - ax,
          py = v - ay;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const d = Math.sqrt((px - t * dx) ** 2 + (py - t * dy) ** 2);
        const k = v * n + u;
        dist[k] = Math.min(dist[k], Math.round(d * 256) * 4 + kind);
      };
      for (let v = Math.max(0, Math.ceil(Math.min(ay, by))); v < Math.min(n, Math.max(ay, by)); v++) {
        const u = Math.ceil(ax + dx * ((v - ay) / dy));
        if (u < n) out[2 * (v * n + Math.max(0, u))] ^= 1;
        seed(u - 1, v);
        seed(u, v);
      }
      for (let u = Math.max(0, Math.ceil(Math.min(ax, bx))); u < Math.min(n, Math.max(ax, bx)); u++) {
        const v = Math.ceil(ay + dy * ((u - ax) / dx));
        seed(u, v - 1);
        seed(u, v);
      }
    }
  }
  // Dues passades lineals. Els dos bits de material viatgen amb la distància.
  const side = 1024,
    diagonal = 1448;
  for (let v = 0, k = 0; v < n; v++) {
    let sea = 0;
    for (let u = 0; u < n; u++, k++) {
      sea ^= out[k * 2];
      out[k * 2] = sea;
      let d = dist[k];
      if (u) d = Math.min(d, dist[k - 1] + side);
      if (v)
        d = Math.min(
          d,
          dist[k - n] + side,
          u ? dist[k - n - 1] + diagonal : far,
          u < n - 1 ? dist[k - n + 1] + diagonal : far,
        );
      dist[k] = d;
    }
  }
  for (let v = n - 1, k = size - 1; v >= 0; v--)
    for (let u = n - 1; u >= 0; u--, k--) {
      let d = dist[k];
      if (u < n - 1) d = Math.min(d, dist[k + 1] + side);
      if (v < n - 1)
        d = Math.min(
          d,
          dist[k + n] + side,
          u ? dist[k + n - 1] + diagonal : far,
          u < n - 1 ? dist[k + n + 1] + diagonal : far,
        );
      dist[k] = d;
      // 2 cm * q² + 7 cm * q. Més precisió al trencant i fins a 334 m de fons.
      const q = Math.min(127, Math.floor(Math.sqrt((d >> 2) * step * (50 / 256) + 3.0625) - 1.75));
      out[k * 2] = out[k * 2] ? 128 + q : 127 - q;
      out[k * 2 + 1] = Math.min(255, (d & 3) * 128);
    }
  return out;
}
