// Generalització visual al treballador. Conservem la planta original als paquets
// i a les eines de verificació. Unitats de coordenada quantitzades, no píxels.
import { QX } from './flatgen.js';
import { building, QY } from './bldgen.js';

function keepCourt(r, i) {
  if (!i) return true;
  let area2 = 0, left = Infinity, top = Infinity, right = 0, bottom = 0;
  for (let k = 0, j = r.length - 1; k < r.length; j = k++) {
    const [x, z] = r[k];
    area2 += r[j][0] * z - x * r[j][1];
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, z); bottom = Math.max(bottom, z);
  }
  return Math.abs(area2) > 2 * 64 * QX * QX || Math.max(right - left, bottom - top) > 12 * QX;
}

// Dos edificis adjacents poden compartir un pou de llum. Tanquem només
// entrants curts en murs alineats, sense travessar cap altre tram del contorn.
// Els anells exteriors de CBL1 estan orientats en sentit horari.
function soften(r) {
  const original = r;
  let n = r.length;
  if (n < 8 || n > 160) return original;
  for (let i = n - 1; i >= 0 && n >= 8; i--) {
    const a = r[(i + n - 1) % n], b = r[i];
    const u = b[0] - a[0], v = b[1] - a[1];
    const c = r[(i + 1) % n];
    if (u * (c[1] - b[1]) - v * (c[0] - b[0]) >= 0) continue;
    for (let step = 3; step <= Math.min(n - 3, 7); step++) {
      const e = r[(i + step) % n], f = r[(i + step + 1) % n];
      const x = e[0] - b[0], z = e[1] - b[1], l = x*x + z*z;
      if (!l || l > 36 * QX * QX || x*u + z*v <= 0 || Math.abs(x*v - z*u) > .06*l) continue;
      const cross = p => x * (p[1] - b[1]) - z * (p[0] - b[0]);
      const dot = p => x * (p[0] - b[0]) + z * (p[1] - b[1]);
      if (dot(f) <= l || Math.abs(cross(f)) > .06*l) continue;
      let valid = true, depth = 0;
      for (let j = 1; j < step; j++) {
        const p = r[(i + j) % n], h = -cross(p);
        if (h <= 0 || h*h > l*49*QX*QX || dot(p) < -.2*l || dot(p) > 1.2*l) { valid = false; break; }
        depth = Math.max(depth, h);
      }
      if (!valid || depth < .22*l) continue;
      for (let j = step + 1; j < n - 1; j++) {
        const p = r[(i + j) % n], q = r[(i + j + 1) % n];
        const h = cross(p), k = cross(q);
        if (h*k > 0) continue;
        if (h === k && Math.min(dot(p),dot(q)) <= l && Math.max(dot(p),dot(q)) >= 0) {
          valid = false; break;
        }
        const t = h === k ? 0 : h/(h-k);
        const along = dot(p) + t * (dot(q) - dot(p));
        if (along >= 0 && along <= l) { valid = false; break; }
      }
      if (!valid) continue;
      if (r === original) r = r.slice();
      // Si el tram creua l'origen de l'anell, el fem contigu abans de treure'l.
      if (i + step >= n) { r.push(...r.splice(0, i)); i = 0; }
      r.splice(i + 1, step - 1);
      n = r.length;
      break;
    }
  }
  return r;
}

export function roofPlan(o, rings, y, col, mode, cap) {
  const outer = rings[0];
  const kept = mode && rings.length > 1 ? rings.filter(keepCourt) : rings;
  const plan = (mode === 1 || mode === 3) && y > 5 * QY && kept.length === 1
    ? soften(outer) : outer;
  if (plan !== outer || kept.length !== rings.length) {
    // Conservem les màscares de pendent i de mitgeres dels punts que no es mouen.
    let slope = 0, hidden = 0, bit = 0;
    const prev = col[2] >>> 8, walls = col[1] >>> 8;
    for (let i = 0; i < plan.length && i < 24; i++) {
      const j = plan === outer ? i : outer.indexOf(plan[i]);
      if (j >= 24) continue;
      slope |= ((prev >>> j) & 1) << i;
      if (outer[(j+1) % outer.length] === plan[(i+1) % plan.length])
        hidden |= ((walls >>> j) & 1) << i;
    }
    bit = plan.length;
    let src = outer.length;
    for (let k = 1; k < rings.length && src < 24; k++) {
      const length = rings[k].length;
      if (kept.includes(rings[k])) {
        for (let i = 0; i < length && src+i < 24; i++)
          slope |= ((prev >>> (src+i)) & 1) << bit++;
      }
      src += length;
    }
    col = [col[0], (col[1] & 255) | (hidden << 8), (col[2] & 255) | (slope << 8)];
    rings = plan === outer ? kept : [plan];
  }
  building(o, rings, y, col, mode, cap);
}
