import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeCmds, decodeCmds } from '../src/flatgen.js';

const max = 65535, edge = max - 1;
const river = { t: 1, ci: 7, lvl: 1, w: 8 };
const decode = (...paths) => decodeCmds(encodeCmds(paths.map(pts => ({ ...river, pts }))).buffer, max, null, [7]);

test('Un curs projectat sobre el marc no produeix ni sòl aquàtic ni corrent', () => {
  const box = [[0, 0], [edge, 0], [edge, edge], [0, edge], [0, 0]];
  assert.deepEqual(decode(box), decode());
  // El límit el determina la mida del municipi, no les peces internes de 500 m.
  const inside = decodeCmds(encodeCmds([{ ...river, pts: [[65536, 0], [65536, 131070]] }]).buffer, 131071, null, [7]);
  assert.equal(inside.idx.length, 6);
  assert.equal(inside.triangles.length, 6);
});

test('Quan el riu surt i torna a entrar, els braços no es connecten ni comparteixen animació', () => {
  const a = [[20000, 200], [0, 200]], b = [[0, 30000], [20000, 30000]];
  assert.deepEqual(decode([...a, [0, 12000], ...b]), decode(a, b));
  assert.deepEqual(decode([[0, 0], ...b]), decode(b));
  assert.deepEqual(decode([...a, [0, edge]]), decode(a));
});

test('Els canals rectes interiors i els cursos que travessen el marc es conserven', () => {
  const { idx, triangles } = decode([[0, 8000], [edge, 8000]], [[2, 0], [2, edge]]);
  assert.equal(idx.length, 12);
  assert.equal(triangles.length, 12);
});

test('La cua obliqua d’un curs comprimit contra el marc tampoc es pinta', () => {
  const valid = [[24000, 20000], [18000, 1400]];
  assert.deepEqual(decode([...valid, [21000, 0], [30000, 0]]), decode(valid));
  assert.deepEqual(decode([[edge, 0], [edge, 11000], [edge - 50, 15000]]), decode());
});

test('El generador calcula les interseccions i separa les reentrades abans de quantitzar', async () => {
  const { clipLine } = await import('../scripts/clip-line.mjs');
  const a = [3, 5], b = [7, 5];
  const parts = clipLine([a, [-1, 1], [-1, 7], [3, 7], b], 1, 9);
  assert.deepEqual(parts, [[a, [1, 3]], [[1, 7], [3, 7], b]]);
  assert.equal(parts[0][0], a);
  assert.equal(parts[1].at(-1), b);
  assert.deepEqual(clipLine([[-3, 5], [13, 5]], 1, 9), [[[1, 5], [9, 5]]]);
  assert.deepEqual(clipLine([[4, 12], [4, -4]], 1, 9), [[[4, 9], [4, 1]]]);
  assert.deepEqual(clipLine([[10, 4], [10, 8]], 1, 9), []);
  assert.deepEqual(clipLine([[0, 2], [2, 0]], 1, 9), []);
  const inside = [a, b];
  assert.equal(clipLine(inside, 1, 9)[0], inside);
});
