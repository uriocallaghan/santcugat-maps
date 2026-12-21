import { HOME, MAX_HEIGHT } from './home-view.js';
import { halfH } from './tile-window.js';
const canvas = document.getElementById('scene');
export const VW = () => canvas.clientWidth || innerWidth,
  VH = () => canvas.clientHeight || innerHeight;
const H_MIN = 140;
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
export const maxH = () => MAX_HEIGHT;
export const goal = { x: HOME.e, z: -HOME.n, h: HOME.h };
export let origin = { minE: 0, maxN: 0 };
export const world = () => ({ e: goal.x + origin.minE, n: origin.maxN - goal.z, h: goal.h });
export function rebase(box, position = world()) {
  origin = box;
  Object.assign(goal, { x: position.e - box.minE, z: box.maxN - position.n, h: position.h });
}
export function clampView(v) {
  v.h = clamp(v.h, H_MIN, maxH());
  v.x = clamp(v.x, 258000 - origin.minE, 529000 - origin.minE);
  v.z = clamp(v.z, origin.maxN - 4750000, origin.maxN - 4488000);
}
export const input = { notify: () => {} };
const markInput = () => input.notify();
export function home() {
  zoomAnim.on = false;
  rebase(origin, HOME);
  markInput();
}
document.getElementById('whole').onclick = () => {
  input.cancelNavigation?.();
  if (input.reset) input.reset(true);
  else home();
};
for (const [id, factor] of [
  ['closer', 0.5],
  ['further', 2],
]) {
  document.getElementById(id).onclick = () => {
    Object.assign(zoomAnim, {
      on: true,
      h0: goal.h,
      // Repeated taps accumulate even if the previous frame is still rendering.
      h1: clamp((zoomAnim.on ? zoomAnim.h1 : goal.h) * factor, H_MIN, maxH()),
      t0: performance.now(),
      sx: VW() / 2,
      sy: VH() / 2,
    });
    markInput();
  };
}
export { pointers, zoomAnim, stepZoom };
function screenToGround(sx, sy, v) {
  const nx = (sx / VW()) * 2 - 1,
    ny = -(sy / VH()) * 2 + 1;
  return { x: v.x + (nx * halfH * v.h * VW()) / VH(), z: v.z - ny * halfH * v.h };
}
const pointers = new Map();
// La resposta ha de ser immediata: cada esdeveniment mou l'objectiu i el fotograma següent ja el mostra tal qual
// (cap suavitzat ni inèrcia: era la sensació de retard).
canvas.addEventListener('pointerdown', (e) => {
  markInput();
  if (pointers.size >= 2) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  zoomAnim.on = false;
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  markInput();
  if (pointers.size === 1) {
    const k = (2 * halfH * goal.h) / VH();
    goal.x -= (e.clientX - p.x) * k;
    goal.z -= (e.clientY - p.y) * k;
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d0 = Math.hypot(a.x - b.x, a.y - b.y),
      mx0 = (a.x + b.x) / 2,
      my0 = (a.y + b.y) / 2;
    p.x = e.clientX;
    p.y = e.clientY;
    const d1 = Math.hypot(a.x - b.x, a.y - b.y),
      mx1 = (a.x + b.x) / 2,
      my1 = (a.y + b.y) / 2;
    // dos dits: el punt del mig arrossega el mapa i la distància fa zoom
    const k = (2 * halfH * goal.h) / VH();
    goal.x -= (mx1 - mx0) * k;
    goal.z -= (my1 - my0) * k;
    if (d1 > 0 && d0 > 0) zoomAt(mx1, my1, d0 / d1);
  }
  p.x = e.clientX;
  p.y = e.clientY;
});
const up = (e) => {
  if (pointers.delete(e.pointerId)) markInput();
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('lostpointercapture', up);
// si la finestra perd el focus a mig arrossegar, no queda cap dit «enganxat»
addEventListener('blur', () => pointers.clear());
function zoomAt(sx, sy, f) {
  const before = screenToGround(sx, sy, goal);
  goal.h = clamp(goal.h * f, H_MIN, maxH());
  const after = screenToGround(sx, sy, goal);
  goal.x += before.x - after.x;
  goal.z += before.z - after.z;
}
// roda i pessic del trackpad: zoom immediat, amb el punt sota el cursor fix
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    markInput();
    zoomAnim.on = false;
    // (el pessic del trackpad arriba com a roda amb ctrl i valors molt petits: sense el factor, gairebé no feia zoom)
    const d =
      (e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY) *
      (e.ctrlKey ? 4.5 : 1);
    zoomAt(e.clientX, e.clientY, Math.exp(clamp(d, -120, 120) * 0.0022));
  },
  { passive: false },
);
// doble clic: l'únic zoom animat (un salt de 2,5× de cop desorienta), curt i que comença a moure's al fotograma següent
const zoomAnim = { on: false, h0: 0, h1: 0, t0: 0, sx: 0, sy: 0 };
const ZOOM_MS = 170;
canvas.addEventListener('dblclick', (e) => {
  const h1 = clamp(goal.h * 0.4, H_MIN, maxH());
  Object.assign(zoomAnim, {
    on: true,
    h0: goal.h,
    h1,
    t0: performance.now() - 16,
    sx: e.clientX,
    sy: e.clientY,
  });
  markInput();
});
function stepZoom(now) {
  if (!zoomAnim.on) return;
  const p = clamp((now - zoomAnim.t0) / ZOOM_MS, 0, 1),
    e = 1 - Math.pow(1 - p, 3);
  const h = zoomAnim.h0 * Math.pow(zoomAnim.h1 / zoomAnim.h0, e);
  zoomAt(zoomAnim.sx, zoomAnim.sy, h / goal.h);
  markInput();
  if (p >= 1) zoomAnim.on = false;
}
