import { world, VW, VH } from './controls.js';
import { halfH } from './tile-window.js';
import { mapUrl } from './map-search.js';

const path = '/regio-v1/';
const canvas = document.getElementById('region'),
  ctx = canvas.getContext('2d');
const scene = document.getElementById('scene');
const span = 294912;
const cache = new Map(),
  pending = new Map(),
  retry = new Map();
let index,
  lookup,
  previous = '',
  revision = 0,
  frame = 0,
  requested = false;
const limit = matchMedia('(pointer:coarse)').matches ? 32 : 48;
const major = [
  'Barcelona',
  'Girona',
  'Lleida',
  'Tarragona',
  'Tortosa',
  'Manresa',
  'la Seu d’Urgell',
  'Vielha e Mijaran',
  'Vic',
  'Figueres',
  'Tremp',
  'Balaguer',
  'Berga',
  'Olot',
  'Puigcerdà',
  'Reus',
  'Falset',
  'Gandesa',
  'Ripoll',
  'Cervera',
  'Mataró',
  'Vilafranca del Penedès',
  'Solsona',
  'Amposta',
];
const redraw = () => {
  revision++;
  region.invalidate?.();
};
const loadIndex = () =>
  fetch(path + 'index.json')
    .then((r) => r.json())
    .then((data) => {
      index = data;
      index.labels = [...index.towns].sort(
        (a, b) => (major.indexOf(a[1]) + 1 || 100) - (major.indexOf(b[1]) + 1 || 100),
      );
      redraw();
    });
function loadLookup() {
  if (requested) return;
  requested = true;
  fetch(path + 'towns.bin')
    .then(async (response) => {
      if (!response.ok) throw Error(response.status);
      const bytes = await response.arrayBuffer();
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
      redraw();
    })
    .catch(() => {
      setTimeout(() => {
        requested = false;
        redraw();
      }, 3000);
    });
}
export const region = {
  connected: false,
  town() {
    if (!lookup || !index) return;
    const { e, n } = world();
    return index.towns[lookup(Math.floor((e - 246000) / 72), Math.floor((4766000 - n) / 72)) - 1];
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
// Pages serves complete files. Four adjacent tiles share one fetch.
const groups = new Map();
function group(key) {
  let promise = groups.get(key);
  if (!promise) {
    promise = fetch(path + key + '.pack')
      .then((r) => {
        if (!r.ok) throw Error(r.status);
        return r.blob();
      })
      .catch((err) => {
        groups.delete(key);
        throw err;
      });
  }
  groups.delete(key);
  groups.set(key, promise);
  if (groups.size > 14) groups.delete(groups.keys().next().value);
  return promise;
}
async function request(key) {
  const controller = new AbortController();
  pending.set(key, controller);
  try {
    const pack = index?.tiles[key];
    const [n, start, length] = pack || [];
    const blob = pack
      ? (await group(n)).slice(start, start + length, 'image/webp')
      : await fetch(path + key + '.webp', { signal: controller.signal }).then((r) => r.blob());
    controller.signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob);
    if (controller.signal.aborted) {
      bitmap.close();
      return;
    }
    cache.set(key, bitmap);
    if (cache.size > limit) {
      const oldest = [...cache.keys()].find((k) => k[0] > '1');
      cache.get(oldest).close();
      cache.delete(oldest);
    }
    if (!frame) {
      performance.mark('region-ready');
      frame++;
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      retry.set(key, Date.now() + 3000);
      setTimeout(redraw, 3100);
    }
  } finally {
    if (pending.get(key) === controller) pending.delete(key);
    redraw();
  }
}
function ensureIndex() {
  loadIndex().catch(() => setTimeout(ensureIndex, 3000));
}
ensureIndex();
request('0-0-0');
let lastTown,
  stableAt = 0,
  wasWide,
  levelSince = 0,
  lastLevel;
export function paintRegion(active, busy, follow) {
  const { e, n, h } = world(),
    w = VW(),
    height = VH();
  const wide = h >= 14000;
  if (wide !== wasWide) {
    document.body.classList.toggle('regional', wide);
    if (wide) document.title = 'Atles de Catalunya — Mapa 3D dels 947 municipis';
    else if (active && index)
      document.title = (index.towns.find((t) => t[0] === active)?.[1] || 'Catalunya') + ' des de dalt';
    if (wide && region.connected) history.replaceState({ overview: true }, '', '/' + location.hash);
    if (!wide && active && !location.pathname.startsWith('/catalunya/') && !location.search)
      history.replaceState({ map: active }, '', mapUrl(active, location.href));
    wasWide = wide;
  }
  const opacity = active === undefined ? 0 : Math.min(1, Math.max(0, (14000 - h) / 6500));
  if (scene.style.opacity !== String(opacity)) scene.style.opacity = String(opacity);
  const dpr = Math.min(devicePixelRatio, 2, Math.sqrt(3000000 / (w * height)));
  const stamp = [e, n, h, w, height, dpr, revision, opacity, busy].join('/');
  if (previous === stamp && (wide || performance.now() < stableAt)) return wide;
  if (h < 90000) loadLookup();
  if (!wide && lookup) {
    const town = region.town();
    if (town !== lastTown) {
      lastTown = town;
      stableAt = performance.now() + 120;
    }
    if (town && town[0] !== active && !(active === null && town[0] === '082055') && !busy) {
      if (performance.now() >= stableAt) {
        stableAt = performance.now() + 1600;
        follow(town);
      } else if (!region.connected) setTimeout(redraw, 140);
    }
  }
  if (previous === stamp) return wide;
  previous = stamp;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const scale = height / (2 * halfH * h);
  const x = w / 2 + (246000 - e) * scale,
    y = height / 2 + (n - 4766000) * scale;
  const size = span * scale;
  const level = Math.min(5, Math.max(0, Math.round(Math.log2((size * dpr) / 512))));
  if (level !== lastLevel) {
    levelSince = performance.now();
    lastLevel = level;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, height);
  const wanted = new Map();
  for (let l = 0; l <= level; l++) {
    const count = 1 << l,
      tile = size / count;
    for (let j = Math.max(0, Math.floor(-y / tile)); j < Math.min(count, (height - y) / tile); j++) {
      for (let i = Math.max(0, Math.floor(-x / tile)); i < Math.min(count, (w - x) / tile); i++) {
        const key = [l, i, j].join('-'),
          left = x + i * tile,
          top = y + j * tile;
        const bitmap = cache.get(key);
        if (bitmap) {
          cache.delete(key);
          cache.set(key, bitmap);
          ctx.drawImage(bitmap, left, top, tile + 0.45 / dpr, tile + 0.45 / dpr);
        } else if ((l === 0 || l === level) && (l <= 1 || index?.tiles[key])) {
          wanted.set(
            key,
            Math.hypot(left + tile / 2 - w / 2, top + tile / 2 - height / 2) + (l === level ? 0 : w),
          );
        }
      }
    }
  }
  for (const [k, c] of pending) if (k[0] > '1' && !wanted.has(k)) c.abort();
  for (const [key] of [...wanted].sort((a, b) => a[1] - b[1])) {
    if (pending.size >= 5) break;
    if (busy && level > 1 && (performance.now() - levelSince < 130 || pending.size >= 2)) continue;
    if (!pending.has(key) && !(retry.get(key) > Date.now())) request(key);
  }
  if (index && opacity < 1 && cache.size) {
    const boxes = [];
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#253224ae';
    ctx.fillStyle = '#fffcf1';
    ctx.globalAlpha = 1 - opacity;
    for (const [, name, E, N] of index.labels) {
      const rank = major.indexOf(name);
      if (h > 190000 && rank < 0) break;
      const X = w / 2 + (E - e) * scale,
        Y = height / 2 + (n - N) * scale;
      if (X < 5 || Y < 20 || X > w - 5 || Y > height - 34) continue;
      ctx.font = rank >= 0 && rank < 4 ? 'bold 15px system-ui' : '600 12px system-ui';
      const width = ctx.measureText(name).width,
        left = Math.max(6, Math.min(w - width - 6, X - width / 2));
      if (boxes.some(([a, b, c]) => left < b + 17 && left + width > a - 17 && Math.abs(Y - c) < 34)) continue;
      boxes.push([left, left + width, Y]);
      ctx.beginPath();
      ctx.arc(X, Y, 2.7, 0, 7);
      ctx.stroke();
      ctx.fill();
      ctx.strokeText(name, left, Y - 8);
      ctx.fillText(name, left, Y - 8);
    }
    ctx.globalAlpha = 1;
  }
  return wide;
}
