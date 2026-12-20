// Cada revolt és una Bézier tangent als dos trams. Acotem el retall per
// no desplaçar el curs a les rectes llargues. Els extrems no es mouen.
export function riverPath(points, width) {
  if (points.length < 3) return points;
  const result = [points[0]];
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const toward = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const limit = Math.min(32, Math.max(6, width * 2));
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1],
      b = points[i],
      c = points[i + 1];
    const l = distance(a, b),
      r = distance(b, c);
    if (!l || !r) continue;
    const d = Math.min(limit, 0.48 * l, 0.48 * r);
    const p = toward(b, a, d / l),
      q = toward(b, c, d / r);
    const bend = distance(b, toward(p, q, 0.5));
    if (bend < 0.045) {
      result.push(b);
      continue;
    }
    const n = Math.max(2, Math.ceil(Math.sqrt(bend / 0.06)));
    result.push(p);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      result.push(toward(toward(p, b, t), toward(b, q, t), t));
    }
    result.push(q);
  }
  result.push(points.at(-1));
  return result;
}

// Cada vèrtex ocupa 12 bytes. X, Z i distància al llarg del curs van
// en passos de 1/32 m. El quart enter en desa els bits alts (5+5+6).
// El marge de 128 m cobreix l'amplada afegida fora de la peça.
// Buffers temporals del worker. Només s'assignen si la peça conté aigua.
// Els índexs comencen en 16 bits i només creixen per a peces grans.
export function makeFlow() {
  let vertices = new Uint16Array(384);
  let indices = new Uint16Array(192);
  let n = 0, m = 0;
  function grow(source, Type) {
    const next = new Type(source.length * 2);
    next.set(source);
    return next;
  }
  function line(width, level) {
    const first = n;
    const extra = Math.min(14, width * 1.6) / width;
    const code = level * 1024 + Math.round(width * 10);
    let s = 0, last;
    function bank(x, z, bend) {
      x = Math.round(x / 4.096) + 4096;
      z = Math.round(z / 4.096) + 4096;
      const d = Math.round(s * 32);
      vertices[n++] = x;
      vertices[n++] = z;
      vertices[n++] = d;
      vertices[n++] = (x >>> 16) | ((z >>> 16) << 5) | ((d >>> 16) << 10);
      vertices[n++] = code;
      vertices[n++] = Math.round(255 * bend);
    }
    return (a, b, point, start, end, bend) => {
      const i = n / 6;
      if (last) s += Math.hypot(point[0] - last[0], point[1] - last[1]);
      last = point;
      const dx = (a[0] - b[0]) * extra, dz = (a[1] - b[1]) * extra;
      if (n + 12 > vertices.length) vertices = grow(vertices, Uint16Array);
      bank(a[0] + dx, a[1] + dz, bend);
      bank(b[0] - dx, b[1] - dz, bend);
      if (!start) {
        // WebGL reserva l'índex 65535.
        if (i + 1 >= 65535 && indices instanceof Uint16Array) indices = new Uint32Array(indices);
        if (m + 6 > indices.length) indices = grow(indices, indices.constructor);
        indices[m++] = i - 2; indices[m++] = i - 1; indices[m++] = i;
        indices[m++] = i; indices[m++] = i - 1; indices[m++] = i + 1;
      }
      // El byte baix indica la curvatura. L'alt limita la fosa al final del tram.
      if (end) {
        const span = Math.min(width, s * .5) || 1;
        for (let j = first; j < n; j += 12) {
          const d = (vertices[j + 2] + (vertices[j + 3] >>> 10) * 65536) / 32;
          const remaining = Math.min(255, Math.max(0, Math.round(8 * (s - d) / span)));
          vertices[j + 5] |= remaining << 8;
          vertices[j + 11] = vertices[j + 5];
        }
      }
    };
  }
  function finish(result) {
    if (!m) return;
    result.flow = vertices.slice(0, n);
    result.triangles = indices.slice(0, m);
  }
  return { line, finish };
}
