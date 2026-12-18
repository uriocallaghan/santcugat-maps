import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchBuildings } from '../src/building-batches.js';
import { elevationPixels } from '../src/elevation.js';

test('les peces agrupades respecten els índexs de 16 bits i el límit de WebGL2', () => {
  function part(x, count) {
    const tile = { x, z: 0, h: x + 1, bounds: [x, 0, x + 1, 1] };
    const geometry = { v: new Uint8Array(12 * count), idx: new Uint16Array([0, 1, count - 1]) };
    geometry.v.fill(x);
    return { tile, geometry };
  }
  const pieces = [part(1, 65532), part(2, 3), part(3, 3)];
  const [batch, rest] = batchBuildings(pieces, new Set(pieces.map(p => p.tile)));
  assert.deepEqual(batch.tile.parts, pieces.slice(0, 2).map(p => p.tile));
  assert.equal(batch.tile.h, 3);
  assert.deepEqual([...batch.geometry.idx], [0, 1, 65531, 65532, 65533, 65534]);
  assert.equal(batch.geometry.v[12 * 65532], 2);
  assert.equal(rest, pieces[2]);
});

test('la graella reconstrueix cotes, orientació vertical i bytes de més pes', () => {
  const grid = new Int32Array([1000, 2000, -1000, 2000]).buffer;
  const rgba = elevationPixels(grid, 2, 2, 50);
  assert.deepEqual([...rgba], [0, 0, 200, 255, 0, 1, 144, 255, 0, 0, 100, 255, 0, 1, 44, 255]);
  assert.throws(() => elevationPixels(grid, 3, 2, 50), /Graella/);
});
