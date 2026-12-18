// Projecció zenital. Les peces antigues només porten una esfera envoltant.
export const halfH = Math.tan(13 * Math.PI / 180);
export const DETAIL_SHOW = 3700;

export function tileWindow(view, aspect, sun, ahead = { x: 0, z: 0 }) {
  const hh = halfH * view.h, hw = hh * aspect;
  const x0 = view.x - hw - 65, x1 = view.x + hw + 65;
  const z0 = view.z - hh - 65, z1 = view.z + hh + 65;
  const az = sun[0] * Math.PI / 180;
  const cot = 1 / Math.max(0.03, Math.tan(sun[1] * Math.PI / 180));
  const sx = Math.sin(az) * cot, sz = -Math.cos(az) * cot;

  function priority(tile) {
    const { x, z, r, h = 0 } = tile;
    const [left, top, right, bottom] = tile.bounds || [x - r, z - r, x + r, z + r];
    // Un volum fora de pantalla encara pot projectar ombra sobre la vista.
    const dx = h * sx, dz = h * sz;
    const minX = left - Math.max(dx, 0), maxX = right - Math.min(dx, 0);
    const minZ = top - Math.max(dz, 0), maxZ = bottom - Math.min(dz, 0);
    if (minX <= x1 && maxX >= x0 && minZ <= z1 && maxZ >= z0) {
      return Math.hypot(x - view.x, z - view.z);
    }
    if (minX <= x1 + Math.max(ahead.x, 0) && maxX >= x0 + Math.min(ahead.x, 0) &&
        minZ <= z1 + Math.max(ahead.z, 0) && maxZ >= z0 + Math.min(ahead.z, 0)) {
      return 1e6 + Math.hypot(x - view.x - ahead.x, z - view.z - ahead.z);
    }
    return Infinity;
  }

  return (tiles, skip) => {
    const queue = [];
    for (const tile of tiles) {
      if (skip?.has(tile.f)) continue;
      const score = priority(tile);
      if (Number.isFinite(score)) queue.push({ tile, score });
    }
    return queue.sort((a, b) => a.score - b.score).map(entry => entry.tile);
  };
}

export function initialCamera(meta, params, aspect) {
  const view = { ...(meta.atlas?.view ?? { x: meta.size * 0.59, z: meta.size * 0.42, h: 5200 }) };
  for (const k of ['x', 'z', 'h']) {
    if (params.has(k) && Number.isFinite(+params.get(k))) view[k] = +params.get(k);
  }
  clampCamera(view, meta.muni, aspect);
  return view;
}

export function maxHeight([x0, z0, x1, z1], aspect) {
  return Math.min((x1 - x0) / aspect, z1 - z0) * 0.98 / (2 * halfH);
}

export function clampCamera(view, bounds, aspect) {
  const [x0, z0, x1, z1] = bounds;
  view.h = Math.max(140, Math.min(view.h, maxHeight(bounds, aspect)));
  const hh = halfH * view.h, hw = hh * aspect;
  view.x = x1 - x0 > 2 * hw ? Math.max(x0 + hw, Math.min(x1 - hw, view.x)) : (x0 + x1) / 2;
  view.z = z1 - z0 > 2 * hh ? Math.max(z0 + hh, Math.min(z1 - hh, view.z)) : (z0 + z1) / 2;
}
