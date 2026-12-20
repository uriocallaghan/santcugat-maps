import {readFileSync} from 'node:fs';

export function viewList(file = new URL('./views.json', import.meta.url)) {
  const views = JSON.parse(readFileSync(file));
  const seen = new Set();
  for (const {key, id, x, z, h} of views) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(key) || key === 'home' || seen.has(key) ||
        !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id) || ![x,z,h].every(Number.isFinite) || h <= 0)
      throw Error('Vista compartida invàlida');
    seen.add(key);
  }
  return views;
}

export function cameraParams(view) {
  return new URLSearchParams(view ? {x:view.x,z:view.z,h:view.h} : {});
}
