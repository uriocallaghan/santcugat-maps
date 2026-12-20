import test from 'node:test';
import assert from 'node:assert/strict';
import { translateVertices, linkTiles } from '../src/neighbours.js';

test('UTM offsets cross 500 m cells without changing materials or elevations', () => {
  const v = Uint8Array.of(0, 128, 0, 64, 7, 1, 2, 99);
  translateVertices(v, 8, { dx: -500, dz: 750, yr: 1 });
  assert.deepEqual([...v], [0, 128, 0, 192, 7, 0, 3, 99]);
  const b = Uint8Array.of(0, 0, 50, 1, 0, 0, 1, 2, 3, 4, 0, 0);
  translateVertices(b, 12, { dx: 250, dz: 750, yr: 2 });
  assert.deepEqual([...b], [0, 128, 100, 2, 0, 128, 1, 2, 3, 4, 0, 1]);
});
test('Neighbour layers retain the original file and pack, with unique cache keys', () => {
  const s = {
    blocks: new Set(),
    roofs: new Set(),
    base: [],
    baseWithRoofs: [],
    withDetail: [],
    withRoofs: [],
  };
  const t = { f: 'b.bin', x: 10, z: 30, bounds: [0, 0, 20, 60], pack: [1, 2, 3] };
  linkTiles(s, { id: '123456', meta: { chunks: [t], flatTiles: [], roofChunks: [] } }, { dx: 100, dz: 200 });
  assert.deepEqual(s.base[0].bounds, [100, 200, 120, 260]);
  assert.equal(s.base[0].local, t.f);
  assert.equal(s.base[0].f, '123456/b.bin');
  assert.equal(s.base[0].pack, t.pack);
  assert.ok(s.blocks.has(s.withRoofs[0]));
});
