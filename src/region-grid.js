// Coordinates in metres, relative to the NW corner of the original UTM grid.
const grids = {
  'cat-m': { size: 202752, step: 46080, px: 2112, last: 2 },
  'cat-f': { size: 46080, step: 31104, px: 1280, last: 8 },
  cat: { size: 73728, step: 36864, px: 2048, last: 6 },
};
export const isRegion = id => /^cat(?:-hi|-m-[0-2]-[0-2]|-f-[0-8]-[0-8]|-[0-6]-[0-6])?$/.test(id);
export const isMedium = id => id === 'cat-hi' || id?.startsWith('cat-m-');

export function regionGrid(id) {
  if (id === 'cat' || id === 'cat-hi')
    return { x: 0, y: 0, size: 294912, px: id === 'cat' ? 1536 : 3072 };
  const { step, size, px } = grids[id.slice(0, -4)];
  return { x: Number(id.at(-3)) * step, y: Number(id.at(-1)) * step, size, px };
}

export function windowId(medium, e, n, width, available, active) {
  const x = e - 246000, y = 4766000 - n;
  function nearest(prefix) {
    const { size, step, last } = grids[prefix];
    const cell = v => Math.min(last, Math.max(0, Math.round((v - size / 2) / step)));
    return prefix + '-' + cell(x) + '-' + cell(y);
  }
  function fits(id, margin) {
    const box = regionGrid(id);
    const edge = Math.min(x - box.x, y - box.y, box.x + box.size - x, box.y + box.size - y);
    return edge >= width / 2 + margin;
  }
  // Prefer an already resident equal-resolution window while it still covers the view.
  if (isRegion(active) && active !== 'cat' && !!isMedium(active) === medium && fits(active, 360))
    return active;
  const small = nearest(medium ? 'cat-m' : 'cat-f');
  if (available.has(small) && fits(small, 720)) return small;
  return medium ? 'cat-hi' : nearest('cat');
}
