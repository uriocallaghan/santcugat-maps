import { halfH } from './tile-window.js';

export function focusCovers(source, cameraView, aspect) {
  return covers(source.meta, source.meta.atlas?.focus, cameraView, aspect);
}

export function covers({ size, px }, rect, cameraView, aspect) {
  if (!rect) return false;
  const { left, top, width, height } = rect;
  const scale = px / size;
  const x = cameraView.x * scale, y = cameraView.z * scale;
  const hh = halfH * cameraView.h * scale;
  const margin = Math.max(48, 240 * scale);
  return (left === 0 || x - hh * aspect >= left + margin) &&
    (top === 0 || y - hh >= top + margin) &&
    (left + width === px || x + hh * aspect <= left + width - margin) &&
    (top + height === px || y + hh <= top + height - margin);
}
