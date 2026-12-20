import { world, VW, VH, maxH, zoomAnim } from './controls.js';
import { halfH } from './tile-window.js';
import { mapUrl } from './map-search.js';

import { isRegion, isMedium, regionGrid, windowId } from './region-grid.js';
export { isRegion, isMedium };

const path = '/territori-v2/';
let lastWater, index,
  lookup,
  requested = false;
const available = new Set(document.documentElement.dataset.windows?.split(' '));
function loadIndex() {
  Promise.all([fetch(path + 'towns.json').then((r) => r.json()), loadLookup()])
    .then(([towns]) => {
      index = { towns };
    })
    .catch(() => setTimeout(loadIndex, 2000));
}
function loadLookup() {
  if (requested) return;
  requested = true;
  async function getBytes(compressed) {
    const response = await fetch(path + (compressed ? 'towns.bin.gz' : 'towns.bin'));
    if (!response.ok) throw Error(response.status);
    const bytes = await response.arrayBuffer();
    const prefix = new Uint8Array(bytes, 0, 2);
    if (compressed && prefix[0] === 31 && prefix[1] === 139) {
      return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    if (response.headers.get('content-type')?.includes('text/html')) throw Error('Municipis');
    return bytes;
  }
  const lookupBytes = typeof DecompressionStream === 'undefined'
    ? getBytes(false) : getBytes(true).catch(() => getBytes(false));
  return lookupBytes
    .then(bytes => {
      const rows = new Uint32Array(bytes, 0, 4097),
        runs = new Uint16Array(bytes, rows.byteLength);
      if (rows[4096] * 2 !== runs.length) throw Error('Municipis');
      lookup = (x, y) => {
        if (x < 0 || y < 0 || x >= 4096 || y >= 4096) return 0;
        let lo = rows[y],
          hi = rows[y + 1];
        while (hi - lo > 1) {
          const mid = (lo + hi) >>> 1;
          if (runs[2 * mid] <= x) lo = mid;
          else hi = mid;
        }
        return runs[lo * 2 + 1];
      };
    })
    .catch(() => {
      setTimeout(() => {
        requested = false;
        loadLookup();
      }, 3000);
    });
}
export const region = {
  connected: false,
  town() {
    if (!lookup || !index) return;
    const { e, n, h } = world();
    const x = Math.floor((e - 246000) / 72), y = Math.floor((4766000 - n) / 72);
    const center = lookup(x, y);
    if (center) return index.towns[center - 1];
    // The centre can be in the sea while much of the viewport is still land.
    // Keep the nearest visible town instead of replacing its coast with 36 m cells.
    const dy = halfH * Math.min(h, 10500) / 72, dx = dy * VW() / VH();
    if (lastWater?.x === x && lastWater.y === y && lastWater.dx === dx && lastWater.dy === dy)
      return lastWater.town;
    let distance = Infinity, town;
    for (let i = -6; i <= 6; i++) {
      for (let j = -6; j <= 6; j++) {
        const u = Math.round(i * dx / 6), v = Math.round(j * dy / 6);
        const d = u * u + v * v;
        if (!d || d >= distance) continue;
        const id = lookup(x + u, y + v);
        if (id) { distance = d; town = index.towns[id - 1]; }
      }
    }
    lastWater = { x, y, dx, dy, town };
    return town;
  },
  adjacent(skip) {
    if (!lookup || !index) return;
    const { e, n, h } = world(),
      dy = halfH * h,
      dx = (dy * VW()) / VH();
    const counts = new Map();
    for (let i = -6; i <= 6; i++)
      for (let j = -6; j <= 6; j++) {
        const x = Math.floor((e - 246000 + (i * dx) / 6) / 72),
          y = Math.floor((4766000 - n + (j * dy) / 6) / 72);
        const id = index.towns[lookup(x, y) - 1]?.[0];
        if (id && !skip.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
      }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  },
  target(town) {
    const { e, n, h } = world();
    const url = mapUrl(town[0], location.href);
    for (const [key, value] of Object.entries({ x: e - town[4], z: town[5] - n, h }))
      url.searchParams.set(key, value);
    return url;
  },
};

// The regional packs contain only input textures for the original Three.js pipeline.
async function readLayer(url, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal, cache: attempt ? 'reload' : 'default' });
      if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw Error(r.status + ' ' + url);
      return await r.blob();
    } catch (error) {
      if (signal.aborted || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt));
    }
  }
}

// Una sola descàrrega especulativa. No reservem textures GPU fins que calguin.
let ahead, mediumPack;
// A phone can keep the compressed intermediate pack (~2 MB) even when
// the decoded layers exceed its graphics budget.
addEventListener('pagehide', () => {
  cancelRegionPreview();
  mediumPack = null;
});
export function anticipateRegion(active, recent) {
  if (navigator.connection?.saveData || document.hidden) return;
  const { e, n, h } = world();
  const nextH = zoomAnim.on ? zoomAnim.h1 : h;
  const width = 2 * halfH * nextH * Math.max(1, VW() / VH());
  let id;
  if (active === 'cat' && nextH < maxH() * 0.96)
    id = width < 35000 ? windowId(false, e, n, width, available) : windowId(true, e, n, 154999, available);
  if (isMedium(active) && width < 90000) id = windowId(false, e, n, 34999, available);
  if (nextH < 8500 || recent.has(id) || id === mediumPack?.id) id = undefined;
  if (id === ahead?.id) return;
  ahead?.controller.abort();
  ahead = null;
  if (!id) return;
  const controller = new AbortController();
  const data = fetch(path + id + '.pack', { signal: controller.signal, priority: 'low' })
    .then(r => r.ok && !r.headers.get('content-type')?.includes('text/html') ? r.blob() : null)
    .catch(() => null);
  ahead = { id, controller, data };
}

export function cancelRegionPreview() {
  ahead?.controller.abort();
  ahead = null;
}

export async function openRegion(id, controller = new AbortController()) {
  if (ahead && id !== ahead.id) cancelRegionPreview();
  const { signal } = controller;
  const { x, y, size, px } = regionGrid(id);
  const minE = 246000 + x, maxN = 4766000 - y;
  const bbox = { minE, maxN, maxE: minE + size, minN: maxN - size };
  const url = () => path + id + '.pack';
  let early;
  if (id === 'cat') {
    early = window.__country;
    delete window.__country;
  } else if (id === mediumPack?.id) {
    early = mediumPack.data;
  } else if (id === ahead?.id) {
    const request = ahead;
    ahead = null;
    const cancel = () => request.controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    early = request.data.finally(() => signal.removeEventListener('abort', cancel));
  }
  // La geometria i els programes es poden preparar mentre arriben les capes.
  let packedBytes = 0;
  async function unpack() {
    const data = (await early) ?? await readLayer(url(), signal);
    packedBytes = data.size;
    const length = new DataView(await data.slice(0, 4).arrayBuffer()).getUint32(0, true);
    const parts = JSON.parse(await data.slice(4, 4 + length).text());
    signal.throwIfAborted();
    if (isMedium(id) && data.size <= 3 * 1024 * 1024) mediumPack = { id, data };
    return { data, length, parts };
  }
  const pack = unpack();
  pack.catch(() => {}); // bitmap propaga l'error encara que es cancel·li abans de prepare
  const atlas = {
    id,
    name: 'Catalunya',
    crs: 'EPSG:25831',
    bbox,
    surface: true,
    crowns: true,
    compact: true,
    credits: [
      '© OpenStreetMap contributors (ODbL)',
      'Límits i caps de municipi adaptats de l’ICGC (CC BY 4.0)',
      'Dirección General del Catastro',
      'Copernicus DEM · WorldDEM-30 © DLR e.V. i Airbus Defence and Space',
    ],
  };
  const meta = {
    atlas,
    bbox,
    size,
    px,
    yRange: 400,
    muni: [0, 0, size, size],
    palette: [],
    roles: [],
    chunks: [],
    flatTiles: [],
  };
  async function bitmap(name) {
    let blob;
    if (name === 'height.webp') blob = await readLayer(path + id + '.webp', signal);
    else {
      const { data, length, parts } = await pack;
      signal.throwIfAborted();
      const [start, len] = parts[name];
      blob = data.slice(4 + length + start, 4 + length + start + len, 'image/webp');
    }
    const image = await createImageBitmap(blob, {
      imageOrientation: 'flipY',
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
    if (signal.aborted) image.close();
    signal.throwIfAborted();
    return image;
  }
  return {
    id,
    meta,
    controller,
    signal,
    url,
    bitmap,
    regional: true,
    hasStart: () => false,
    get packedBytes() { return packedBytes; },
    inflateMs: 0,
  };
}

export function targetId(active, inFlight) {
  const { e, n, h } = world();
  const width = 2 * halfH * h * Math.max(1, VW() / VH());
  if (h < 90000 && !index) loadIndexOnce();
  if (h < (isRegion(active) ? 8500 : 10500)) {
    const town = region.town();
    if (town) return active === null && town[0] === '082055' ? null : town[0];
    // A direct link already has an exact camera. A partial index cannot
    // distinguish open water from a town whose name has not arrived yet.
    if (!isRegion(active) && (!lookup || !index)) return active;
  }
  const resident = isRegion(inFlight) ? inFlight : active;
  if (width < 35000) return windowId(false, e, n, width, available, resident);
  if (width < 155000 && !navigator.connection?.saveData) return windowId(true, e, n, width, available, resident);
  return 'cat';
}
let started = false;
function loadIndexOnce() {
  if (!started) {
    started = true;
    loadIndex();
  }
}
