import test from 'node:test';
import assert from 'node:assert/strict';
import { isRegion, regionGrid, windowId } from '../src/region-grid.js';

const available = new Set();
for (const [prefix, count] of [['cat-m', 3], ['cat-f', 9]]) {
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++) available.add(prefix + '-' + i + '-' + j);
}

test('Les finestres comparteixen la resolució i la graella dels paquets originals', () => {
  for (const id of available) {
    assert.ok(isRegion(id));
    const { x, y, size, px } = regionGrid(id);
    const step = id.startsWith('cat-m') ? 96 : 36;
    assert.equal(size / px, step);
    assert.equal(x % step, 0);
    assert.equal(y % step, 0);
    assert.ok(x + size <= 294912 && y + size <= 294912);
  }
  for (const id of ['cat-f-9-0', 'cat-m-0-3', 'cat-7-7', '081786', null]) assert.ok(!isRegion(id));
});

test('El zoom profund reutilitza la finestra resident i admet catàlegs antics', () => {
  for (const [medium, width, small, full] of [[true, 154999, 'cat-m-1-1', 'cat-hi'], [false, 34999, 'cat-f-4-4', 'cat-3-3']]) {
    assert.equal(windowId(medium, 393000, 4621000, width, available), small);
    assert.equal(windowId(medium, 393000, 4621000, width, new Set()), full);
    assert.equal(windowId(medium, 393000, 4621000, width, available, full), full);
  }
});

test('Les vores de les finestres no retallen la vista en desplaçar-se', () => {
  for (const [medium, width] of [[true, 154999], [false, 34999], [false, 12999]]) {
    let last;
    for (let y = 0; y <= 294912; y += 3072) {
      for (let x = 0; x <= 294912; x += 3072) {
        last = windowId(medium, 246000 + x, 4766000 - y, width, available, last);
        const box = regionGrid(last);
        for (const [offset, pos] of [[box.x, x], [box.y, y]]) {
          assert.ok(offset <= Math.max(0, pos - width / 2));
          assert.ok(offset + box.size >= Math.min(294912, pos + width / 2));
        }
      }
    }
  }
});
