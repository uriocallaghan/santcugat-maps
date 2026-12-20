// Dues finestres de referència per a l'empaquetat. Les peces mantenen els
// límits dels vèrtexs reals i el visor sempre calcula la selecció en viu.
import { halfH, initialCamera, tileWindow } from '../../src/tile-window.js';
import { QX, isCmdTile, decodeCmds, encodeCmds } from '../../src/flatgen.js';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeTile } from '../../src/decode.js';

export function firstView(meta, aspect) {
  const view = initialCamera(meta, new URLSearchParams(), aspect);
  const hh = halfH * view.h, hw = hh * aspect;
  // Límits de la selecció a Hora daurada, incloent-hi les ombres.
  const side = (l, t, r, b, h) => {
    const reach = h / Math.tan(15 * Math.PI / 180);
    if (r + reach < view.x - hw - 67) return 'w';
    if (l > view.x + hw + 67) return 'e';
    if (b < view.z - hh - 67) return 'n';
    if (t - reach * .31 > view.z + hh + 67) return 's';
    return 'c';
  };
  return { view, side, golden: tileWindow(view, aspect, [252, 15]), model: tileWindow(view, aspect, [238, 40]) };
}

export function partition(views, tile) {
  const [l, t, r, b] = tile.bounds;
  const key = (x0, z0, x1, z1) => views.map(v => v.side(x0, z0, x1, z1, tile.h || 0)).join('');
  if (key(l, t, l, t) === key(r, b, r, b)) return;
  return (x0, z0, x1, z1) => key(x0 / QX, z0 / QX, x1 / QX, z1 / QX);
}

// Compara el multiconjunt complet, inclosos color, ús, oclusió i direcció
// de coberta. Meshopt pot rotar el primer índex del triangle, mai el sentit.
export async function sameTriangles(bytes, parts, stride = 12, qmax) {
  const counts = new Map();
  async function add(data, delta) {
    const raw = gunzipSync(data);
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const { v, idx } = await decodeTile({ buf, qmax });
    const vertices = Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('latin1');
    const vertex = i => vertices.slice(idx[i] * stride, (idx[i] + 1) * stride);
    for (let i = 0; i < idx.length; i += 3) {
      const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
      const key = [a + b + c, b + c + a, c + a + b].sort()[0];
      const n = (counts.get(key) || 0) + delta;
      if (n) counts.set(key, n);
      else counts.delete(key);
    }
  }
  await add(bytes, 1);
  for (const part of parts) await add(part.bytes, -1);
  return counts.size === 0;
}

// Classifica cada ordre sencera amb els límits dels triangles generats.
// No retalla línies, ni torna a calcular els traços o els taps de les vies.
export function splitFlat(tile, bytes, cut, qmax) {
  const raw = gunzipSync(bytes);
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  if (!isCmdTile(buf)) return;
  const commands = [];
  const levels = new Map();
  decodeCmds(buf, qmax, (cmd, pos, start) => {
    if (start * 2 === pos.length) return;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let k = start * 2; k < pos.length; k += 2) {
      l = Math.min(l, pos[k]); t = Math.min(t, pos[k + 1]);
      r = Math.max(r, pos[k]); b = Math.max(b, pos[k + 1]);
    }
    // A igual profunditat, dues ordres que se superposen s’han de pintar
    // en l’ordre original. Agrupa'n els components connexos dins de cada nivell.
    if (!levels.has(cmd.lvl)) levels.set(cmd.lvl, []);
    const active = levels.get(cmd.lvl);
    const box = { l, t, r, b };
    for (let i = active.length - 1; i >= 0; i--) {
      const other = active[i];
      if (l > other.r || r < other.l || t > other.b || b < other.t) continue;
      other.parent = box;
      box.l = Math.min(box.l, other.l); box.t = Math.min(box.t, other.t);
      box.r = Math.max(box.r, other.r); box.b = Math.max(box.b, other.b);
      active.splice(i, 1);
    }
    active.push(box);
    commands.push({ cmd, box });
  });
  const groups = new Map();
  for (const { cmd, box } of commands) {
    let root = box;
    while (root.parent) root = root.parent;
    if (box !== root) box.parent = root;
    const { l, t, r, b } = root;
    const key = cut(l, t, r, b);
    if (!groups.has(key)) groups.set(key, { cmds: [], l, t, r, b });
    const g = groups.get(key);
    g.cmds.push(cmd);
    g.l = Math.min(g.l, l); g.t = Math.min(g.t, t);
    g.r = Math.max(g.r, r); g.b = Math.max(g.b, b);
  }
  if (groups.size < 2) return;
  const parts = [];
  for (const g of groups.values()) {
    const encoded = encodeCmds(g.cmds);
    const n = decodeCmds(encoded.buffer, qmax).idx.length / 3;
    if (!n) continue;
    const bounds = [Math.floor(g.l / QX), Math.floor(g.t / QX), Math.ceil(g.r / QX), Math.ceil(g.b / QX)];
    const [x0, z0, x1, z1] = bounds;
    const meta = { ...tile, bounds, n, f: tile.f.slice(0, -4) + '_v' + parts.length + '.bin',
      x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2) + 1 };
    parts.push({ meta, bytes: gzipSync(encoded, { level: 9 }) });
  }
  return parts;
}
