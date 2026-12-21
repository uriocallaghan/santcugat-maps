// Retalla cada segment al quadrat abans de quantitzar. Projectar cada
// vèrtex per separat dibuixaria el contorn entre la sortida i la reentrada.
// Conserva les referències dels extrems originals (taps i tangents).
export function clipLine(points, lo, hi) {
  if (points.length < 2) return [];
  if (points.every(([x, z]) => x >= lo && x <= hi && z >= lo && z <= hi)) return [points];
  const parts = [];
  let part;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    let enter = 0, exit = 1;
    for (let axis = 0; axis < 2; axis++) {
      const d = b[axis] - a[axis];
      if (!d) {
        if (a[axis] < lo || a[axis] > hi) exit = -1;
        continue;
      }
      const t0 = (lo - a[axis]) / d, t1 = (hi - a[axis]) / d;
      enter = Math.max(enter, Math.min(t0, t1));
      exit = Math.min(exit, Math.max(t0, t1));
    }
    if (enter >= exit) {
      part = null;
      continue;
    }
    const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (!part || enter > 0) {
      part = [enter === 0 ? a : at(enter)];
      parts.push(part);
    }
    part.push(exit === 1 ? b : at(exit));
    if (exit < 1) part = null;
  }
  return parts;
}
