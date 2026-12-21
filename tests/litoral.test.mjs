import test from 'node:test';
import assert from 'node:assert/strict';
import { coastField, shoreline } from '../src/litoral.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

// Coordenades en decímetres. 0 sorra, 1 roca, 2 moll.
const square = (a, b, c, d, k) => [a, b, k, c, b, k, c, d, k, a, d, k];
const rings = [square(123, 50, 900, 930, 0), square(316, 300, 620, 600, 1), square(701, 150, 732, 550, 2)];
const field = (x = 0, step = 1) => coastField(rings, { x, y: 0, step, width: 100 });
const at = (data, x, y) => data[(y * 100 + x) * 2];
test('La riba conserva els decímetres, els illots i els espigons estrets', () => {
  const data = field();
  assert.ok(at(data, 11, 40) < 128 && at(data, 12, 40) > 127);
  assert.ok(at(data, 31, 40) > 127 && at(data, 32, 40) < 128);
  assert.ok(at(data, 69, 40) > 127 && at(data, 70, 40) < 128 && at(data, 73, 40) > 127);
  assert.equal(data[2 * (40 * 100 + 11) + 1], 0);
  assert.equal(data[2 * (40 * 100 + 33) + 1], 128);
  assert.equal(data[2 * (40 * 100 + 70) + 1], 255);
});
test('En desplaçar la finestra no canvia el perfil ni apareixen costures', () => {
  const a = field(),
    b = field(8);
  for (let y = 10; y < 90; y++) for (let x = 14; x < 86; x++) assert.equal(at(a, x, y), at(b, x - 8, y));
  const inside = field(14, 0.1);
  assert.ok(at(inside, 45, 95) > 127);
});

const packed = readFileSync(new URL('../src/litoral.bin', import.meta.url));
const coast = shoreline(gunzipSync(packed));
function sample(e, n, step = 1) {
  const size = 128;
  const pixels = coastField(coast, { x: e - 64.5 * step, y: -n - 64.5 * step, width: size, step });
  const i = 2 * (64 * size + 64);
  return [pixels[i] > 127, pixels[i + 1]];
}

test('El perfil publicat conserva la roca separada de la cala de Palamós a tres escales', () => {
  assert.ok(packed.length < 256 * 1024);
  for (const step of [0.25, 1, 3]) {
    assert.deepEqual(sample(512523, 4634070, step), [false, 128]);
    assert.deepEqual(sample(512546, 4634070, step), [true, 128]);
    assert.deepEqual(sample(512498, 4634070, step), [true, 128]);
  }
});
test('Les Medes, el port de Palamós i la platja de la Barceloneta', () => {
  assert.equal(sample(518337, 4655020)[0], false);
  assert.equal(sample(517930, 4655020)[0], true);
  assert.deepEqual(sample(511313, 4632380, 2), [true, 255]);
  assert.deepEqual(sample(432351, 4580724, 2), [true, 0]);
});
