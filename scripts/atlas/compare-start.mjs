// node scripts/atlas/compare-start.mjs carpeta/atlas nova/atlas
// Estima els bytes dels recursos del mapa. No compta la UI ni la compressió HTTP.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { firstView } from './first-view.mjs';
import { DETAIL_SHOW, halfH } from '../../src/tile-window.js';

const [before, after] = process.argv.slice(2);
const json = file => JSON.parse(readFileSync(file));
function sizes(root, id) {
  const pointer = join(root, id, 'current.json');
  const dir = join(root, id, json(pointer).version);
  const m = json(join(dir, 'map.json'));
  const bytes = file => statSync(join(dir, file)).size;
  return [390 / 844, 16 / 9].flatMap(aspect => {
    const { view, model, golden } = firstView(m, aspect);
    const layers = [...m.flatTiles.filter(t => !t.d || view.h < DETAIL_SHOW), ...m.chunks];
    const f = m.atlas.focus, scale = m.px / m.size;
    const x = view.x * scale, z = view.z * scale, hh = halfH * view.h * scale;
    const pad = Math.max(48, 240 * scale);
    const crop = f && (!f.left || x - hh * aspect >= f.left + pad) && (!f.top || z - hh >= f.top + pad) &&
      (f.left + f.width === m.px || x + hh * aspect <= f.left + f.width - pad) &&
      (f.top + f.height === m.px || z + hh <= f.top + f.height - pad);
    const base = statSync(pointer).size + bytes(json(pointer).gz ? 'map.json.gz' : 'map.json') + bytes(m.atlas.surface ? 'surface.webp' : 'cover.webp') +
      bytes('mask.webp') + bytes(m.atlas.crowns ? 'crowns.webp' : 'fx_r.webp') + bytes(crop ? 'focus.webp' : 'fx_gb.webp');
    return [model, golden].map(select => {
      const groups = new Set(select(layers).map(t => t.pack[0]));
      let total = base;
      for (const group of groups) total += bytes(group + '.pack');
      return total;
    });
  });
}
for (const { id, name } of json(join(before, 'search.json'))) {
  const a = sizes(before, id), b = sizes(after, id);
  console.log(JSON.stringify({ id, name, before: a, after: b }));
}
