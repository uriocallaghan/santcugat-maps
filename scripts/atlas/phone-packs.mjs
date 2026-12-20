// Reutilitza els grups de la primera vista si es poden separar les franges
// laterals sense més peticions a cap de les quatre finestres de referència.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstView } from './first-view.mjs';
import { DETAIL_SHOW } from '../../src/tile-window.js';

const dir = process.argv[2];
const path = join(dir, 'map.json');
const meta = JSON.parse(readFileSync(path));
const tiles = [...meta.flatTiles, ...meta.chunks, ...meta.roofChunks];
const selections = [390 / 844, 16 / 9].flatMap(aspect => {
  const { view, model, golden } = firstView(meta, aspect);
  const base = [...meta.flatTiles.filter(t => !t.d || view.h < DETAIL_SHOW), ...meta.chunks];
  return [model(base), golden(base)];
});
const groups = list => new Set(list.map(t => t.pack[0]));
const phone = new Set([...selections[0], ...selections[1]]);
const first = groups([...selections[2], ...selections[3]]);
const extra = tiles.filter(t => first.has(t.pack[0]) && !phone.has(t));
const file = id => join(dir, id + '.pack');
const bytes = list => list.reduce((s,t) => s + t.pack[2], 0);
const mobileGroups = groups([...phone]);
if (first.size !== 2 || !extra.some(t => mobileGroups.has(t.pack[0])) ||
    ![...phone].every(t => first.has(t.pack[0])) ||
    bytes([...phone]) > 512 * 1024 || bytes(extra) > 512 * 1024) process.exit(0);
const previous = new Map([...first].map(i => [i, readFileSync(file(i))]));
const before = selections.map(list => [...groups(list)].map(i => previous.get(i).length));
const next = new Map();
for (const [index, list] of [[...phone], extra].entries()) {
  const id = [...first][index];
  let offset = 0;
  next.set(id, Buffer.concat(list.map(t => {
    const [group, start, length] = t.pack;
    const bytes = previous.get(group).subarray(start, start + length);
    if (bytes.length !== length) throw Error('Peça truncada');
    t.pack = [id, offset, length];
    offset += length;
    return bytes;
  })));
}
const total = a => a.reduce((x, y) => x + y, 0);
for (const [i, list] of selections.entries()) {
  const after = [...groups(list)].map(id => next.get(id).length);
  if (after.length > before[i].length || total(after) > total(before[i])) process.exit(0);
}
for (const [id, data] of next) writeFileSync(file(id), data);
writeFileSync(path, JSON.stringify(meta));
