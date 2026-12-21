import { halfH } from './tile-window.js';

// Consulta cada cel·la de 72 m de la finestra, incloses les franges estretes.
// El marge previst mai no desplaça un municipi que ja és a la pantalla.
export function visibleTowns(lookup, towns, { e, n, h }, aspect, ahead) {
  const hz = h * halfH, hx = hz * aspect;
  const x = e - 246000, z = 4766000 - n;
  const cell = m => Math.floor(m / 72);
  const margin = ahead ? Math.min(350, hz * .3) : 0;
  const left = cell(x - hx), right = cell(x + hx);
  const top = cell(z - hz), bottom = cell(z + hz);
  const x0 = Math.max(0, cell(x - hx - margin + Math.min(0, ahead?.x || 0)));
  const x1 = Math.min(4095, cell(x + hx + margin + Math.max(0, ahead?.x || 0)));
  const z0 = Math.max(0, cell(z - hz - margin + Math.min(0, ahead?.z || 0)));
  const z1 = Math.min(4095, cell(z + hz + margin + Math.max(0, ahead?.z || 0)));
  const counts = new Map();
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
    const id = lookup(i, j);
    if (!id) continue;
    const visible = i >= left && i <= right && j >= top && j <= bottom;
    counts.set(id, (counts.get(id) || 0) + (visible ? 1 : 1e-8));
  }
  const center = lookup(cell(x), cell(z));
  return [...counts].sort(([a, ca], [b, cb]) =>
    (b === center) - (a === center) || cb - ca
  ).map(([id, count]) => ({ town: towns[id - 1], visible: count >= 1 }));
}

// La càmera pot travessar la frontera sense canviar l'origen de les malles.
// Reserva espai per a les ombres i fes el relleu d'origen abans de sortir-ne.
export function fitsWindow({ x, z, h }, aspect, size, padding) {
  const hh = halfH * h;
  return Math.min(x - hh * aspect, size - x - hh * aspect, z - hh, size - z - hh) + padding >= 180;
}
