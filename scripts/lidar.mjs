import { readFile } from 'node:fs/promises';
import { insideRing } from './roofs.mjs';

// Cada mostra és l'alçada sobre el terreny, en centímetres. Zero indica
// manca de retorns classificats. Evitem les plantes tallades entre fulls.
export async function measureRoofs(raw, buildings, bounds) {
  const sheets = JSON.parse(await readFile(raw + 'lidar.json', 'utf8'));
  const footprints = buildings.filter(b => b.cond !== 1).map(b => ({ b, box: bounds(b.outer) }));
  let measured = 0;
  for (const { x, z, width, height, name } of sheets) {
    const pixels = await readFile(raw + name);
    for (const { b, box: [x0, z0, x1, z1] } of footprints) {
      if (x0 < x || z0 < z || x1 > x + width || z1 > z + height) continue;
      const samples = [];
      let cells = 0;
      for (let row = Math.floor(z0 - z); row < z1 - z; row++) {
        for (let col = Math.floor(x0 - x); col < x1 - x; col++) {
          const p = [x + col + 0.5, z + row + 0.5];
          if (!insideRing(p, b.outer) || b.holes.some(hole => insideRing(p, hole))) continue;
          cells++;
          const cm = pixels.readUInt16LE(2 * (row * width + col));
          if (cm) samples.push(cm / 100);
        }
      }
      if (samples.length < Math.max(20, 0.75 * cells)) continue;
      samples.sort((a, b) => a - b);
      const at = fraction => samples[Math.floor(fraction * samples.length)];
      const rise = at(0.9) - at(0.1);
      const eave = rise < 0.55 ? at(0.5) : at(0.1);
      if (rise > 4.5 || Math.abs(eave - b.h) > Math.max(3, b.h * 0.35)) continue;
      b.h = eave;
      b.rise = rise;
      measured++;
    }
  }
  return measured;
}
