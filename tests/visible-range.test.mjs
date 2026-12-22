import test from 'node:test';
import assert from 'node:assert/strict';
import { batchBuildings, visibleRange } from '../src/building-batches.js';

const item = (x, n) => ({ tile: { x, z: 0, r: 50, h: 9, f: 'b' + x, bounds: [x - 50, -50, x + 50, 50] },
  geometry: { v: new Uint8Array(12 * 3), idx: Uint16Array.from({ length: n * 3 }, (_, i) => i % 3) } });

test('cada peça del grup conserva el seu tram i la vista només demana els que toca', () => {
  const items = [item(0, 1), item(100, 2), item(200, 3)];
  const [batch] = batchBuildings(items, new Set(items.map((i) => i.tile)));
  assert.deepEqual(batch.tile.ranges.map((r) => [r.start, r.end]), [[0, 3], [3, 9], [9, 18]]);
  assert.deepEqual(visibleRange(batch.tile.ranges, 90, -10, 110, 10), [3, 6]);
  assert.deepEqual(visibleRange(batch.tile.ranges, 40, -10, 60, 10), [0, 9]);
  assert.deepEqual(visibleRange(batch.tile.ranges, -900, -900, 900, 900), [0, 18]);
  assert.equal(visibleRange(batch.tile.ranges, 300, 300, 400, 400), null);
});
