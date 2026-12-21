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
let pinch, safariScale = 0;
function pair() {
  const [a, b] = pointers.values();
  return { x: (a.x+b.x)/2, y: (a.y+b.y)/2, d: Math.hypot(a.x-b.x, a.y-b.y) };
}
function startPinch() {
  const { x, y, d } = pair();
  const point = screenToGround(x, y, goal);
  // Coordenades absolutes: un canvi d'origen del mapa no mou l'ancoratge.
  pinch = { e: point.x + origin.minE, n: origin.maxN - point.z, d, h: goal.h };
}
// La resposta ha de ser immediata: cada esdeveniment mou l'objectiu i el fotograma següent ja el mostra tal qual
// (cap suavitzat ni inèrcia: era la sensació de retard).
canvas.addEventListener('pointerdown', (e) => {
  markInput();
  if (pointers.size >= 2) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) startPinch();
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
    p.x = e.clientX;
    p.y = e.clientY;
    const { x, y, d } = pair();
    if (!pinch.d) startPinch();
    if (!d) return;
    // Calculem el gest sencer respecte a l'inici. Així el moviment
    // alternat dels dos punters no acumula zoom als límits.
    goal.h = clamp(pinch.h * pinch.d / d, H_MIN, maxH());
    const k = 2 * halfH * goal.h / VH();
    goal.x = pinch.e - origin.minE - (x - VW()/2)*k;
    goal.z = origin.maxN - pinch.n - (y - VH()/2)*k;
    return;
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
addEventListener('blur', () => { pointers.clear(); safariScale = 0; });
function zoomAt(sx, sy, f) {
  const before = screenToGround(sx, sy, goal);
  goal.h = clamp(goal.h * f, H_MIN, maxH());
  const after = screenToGround(sx, sy, goal);
  goal.x += before.x - after.x;
  goal.z += before.z - after.z;
}
// El trackpad envia dos eixos en píxels. El pessic de Chromium i
// Firefox arriba amb Ctrl. Reservem el zoom també per a la roda discreta.
let lastScroll = -Infinity;
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (safariScale || pointers.size >= 2) return;
  markInput();
  zoomAnim.on = false;
  const wheel = e.deltaMode !== 0 || (e.timeStamp - lastScroll > 180 && !e.deltaX &&
    (Math.abs(e.deltaY) % 100 === 0 || Math.abs(e.deltaY) % 120 === 0) &&
    (!e.wheelDeltaY || e.wheelDeltaY % 120 === 0));
  if (e.ctrlKey || wheel) {
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const d = e.deltaY * unit * (e.ctrlKey ? 4.5 : 1);
    zoomAt(e.clientX, e.clientY, Math.exp(clamp(d, -120, 120) * .0022));
  } else {
    const k = 2 * halfH * goal.h / VH();
    // Un delta rodó a mitja lliscada no ha de convertir el gest en zoom.
    lastScroll = e.timeStamp;
    goal.x += e.deltaX * k;
    goal.z += e.deltaY * k;
  }
}, { passive: false });

// Safari d'escriptori envia el pessic com a GestureEvent acumulatiu.
// En pantalles tàctils els dos punters ja controlen el mateix gest.
canvas.addEventListener('gesturestart', e => {
  e.preventDefault();
  safariScale = e.scale || 1;
  zoomAnim.on = false;
}, { passive: false });
canvas.addEventListener('gesturechange', e => {
  e.preventDefault();
  if (!safariScale || pointers.size >= 2 || !(e.scale > 0)) return;
  zoomAt(e.clientX ?? VW()/2, e.clientY ?? VH()/2, safariScale / e.scale);
  safariScale = e.scale;
  markInput();
}, { passive: false });
canvas.addEventListener('gestureend', e => {
  e.preventDefault();
  safariScale = 0;
}, { passive: false });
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
