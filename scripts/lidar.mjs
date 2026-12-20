import { readFile } from 'node:fs/promises';
import { insideRing } from './roofs.mjs';

// Cada mostra és l'alçada sobre el terreny, en centímetres. Zero indica
// manca de retorns classificats. Evitem les plantes tallades entre fulls.
export async function measureRoofs(raw, buildings, bounds) {
  const sheets = JSON.parse(await readFile(raw + 'lidar.json', 'utf8'));
  const footprints = buildings.filter(b => b.cond !== 1).map(b => ({ b, box: bounds(b.outer) }));
  const measured = new Set();
  for (const { x, z, width, height, name } of sheets) {
    const pixels = await readFile(raw + name);
    for (const { b, box: [x0, z0, x1, z1] } of footprints) {
      if (measured.has(b) || x0 < x || z0 < z || x1 > x + width || z1 > z + height) continue;
      const samples = [], points = [];
      let cells = 0;
      for (let row = Math.floor(z0 - z); row < z1 - z; row++) {
        for (let col = Math.floor(x0 - x); col < x1 - x; col++) {
          const p = [x + col + 0.5, z + row + 0.5];
          if (!insideRing(p, b.outer) || b.holes.some(hole => insideRing(p, hole))) continue;
          cells++;
          const cm = pixels.readUInt16LE(2 * (row * width + col));
          if (cm) {
            samples.push(cm / 100);
            if (b.outer.length === 4 && !b.holes.length) points.push([...p, cm / 100]);
          }
        }
      }
      if (samples.length < Math.max(20, 0.75 * cells)) continue;
      samples.sort((a, b) => a - b);
      const at = fraction => samples[Math.floor(fraction * samples.length)];
      const rise = at(0.9) - at(0.1);
      const eave = rise < 0.55 ? at(0.5) : at(0.1);
      if (rise > 4.5 || Math.abs(eave - b.h) > Math.max(3, b.h * 0.35)) continue;
      const fit = fitGable(b.outer, points);
      if (fit && Math.abs(fit.eave - b.h) <= Math.max(3, b.h * .35)) {
        b.gable = fit.axis;
        b.h = fit.eave;
        b.rise = fit.rise;
      } else {
        b.h = eave;
        b.rise = rise;
      }
      measured.add(b);
    }
  }
  return measured.size;
}

// Ajust lineal de dos vessants simètrics en cadascun dels eixos de la planta.
// Només substitueix la hipòtesi cadastral quan els dos vessants tenen suport.
export function fitGable(ring, points) {
  if (ring.length !== 4 || points.length < 60) return null;
  let best = null;
  for (const axis of [0, 1]) {
    const [x, z] = ring[axis], [x1, z1] = ring[axis + 1];
    const length = Math.hypot(x1 - x, z1 - z);
    if (length < 6) continue;
    const dx = (x1 - x) / length, dz = (z1 - z) / length;
    const across = ([u, v]) => (v - z) * dx - (u - x) * dz;
    const opposite = ring[(axis + 2) % 4], last = ring[(axis + 3) % 4];
    const width = across(last);
    if (Math.abs(width) < 6 || Math.abs(across(opposite) - width) > .35 ||
        Math.abs((last[0] - x) * dx + (last[1] - z) * dz) > .35 ||
        Math.abs((opposite[0] - x1) * dx + (opposite[1] - z1) * dz) > .35) continue;
    let s = 0, ss = 0, y = 0, sy = 0, yy = 0;
    const bins = [0, 0, 0, 0], n = points.length;
    for (const p of points) {
      const t = across(p) / width, f = 1 - Math.abs(2 * t - 1), h = p[2];
      bins[Math.max(0, Math.min(3, Math.floor(4 * t)))]++;
      s += f; ss += f * f; y += h; sy += f * h; yy += h * h;
    }
    if (bins.some(count => count < .12 * n)) continue;
    const rise = (sy - s * y / n) / (ss - s * s / n);
    const eave = (y - rise * s) / n;
    const error = Math.sqrt(Math.max(0, (yy - rise * sy - eave * y) / n));
    if (rise >= 1 && rise <= Math.min(5, Math.abs(width) * .4) && eave >= 2 &&
        error < Math.min(.32, rise * .12) && (!best || error < best.error)) best = { axis, rise, eave, error };
  }
  return best;
}

// El model normalitzat mesura el cim, no pas el ràfec. Només s'actualitzen
// plans prou extensos, sense vegetació i amb una dispersió vertical petita.
export function planeHeight(b, box, info, pixels) {
  const {x,z,width,height,step}=info;
  const [x0,z0,x1,z1]=box;
  if (b.cond===1 || b.rise!=null || x1-x0<step*2 || z1-z0<step*2) return;
  const heights=[];
  let cells=0;
  for(let j=Math.max(0,Math.floor((z0-z)/step));j<Math.min(height,(z1-z)/step);j++) {
    for(let i=Math.max(0,Math.floor((x0-x)/step));i<Math.min(width,(x1-x)/step);i++) {
      const px=x+(i+.5)*step,pz=z+(j+.5)*step;
      const interior=point=>insideRing(point,b.outer) && !b.holes.some(h=>insideRing(point,h));
      const d=step*.36;
      if (!interior([px,pz]) || !interior([px-d,pz]) || !interior([px+d,pz]) ||
          !interior([px,pz-d]) || !interior([px,pz+d])) continue;
      cells++;
      const cm=pixels.readUInt16LE(2*(j*width+i));
      if(cm) heights.push(cm/100);
    }
  }
  if(heights.length<Math.max(5,cells*.8)) return;
  heights.sort((a,b)=>a-b);
  const at=f=>heights[Math.floor(f*heights.length)];
  if(at(.85)-at(.15)>.85 || Math.abs(at(.5)-b.h)>Math.max(2.5,b.h*.25))return;
  return Math.round(at(.5)*2)/2;
}

export async function measurePlanes(raw, buildings, bounds) {
  const info=JSON.parse(await readFile(raw+'model.json','utf8')), pixels=await readFile(raw+'model.bin');
  if (pixels.length!==2*info.width*info.height) throw Error('Model incomplet');
  let measured=0, changed=0;
  for (const b of buildings) {
    const h=planeHeight(b,bounds(b.outer),info,pixels);
    if(h===undefined)continue;
    measured++;
    if (b.h!==h) changed++;
    b.h=h;
    b.rise=0;
  }
  return {measured,changed};
}
