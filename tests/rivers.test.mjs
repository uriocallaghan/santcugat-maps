import assert from 'node:assert/strict';
import { riverPath, makeFlow } from '../src/river-path.js';
import { encodeCmds, decodeCmds } from '../src/flatgen.js';

const path = [[1, 1], [1, 41], [81, 41]];
const curve = riverPath(path, 8);
assert.deepEqual(curve[0], path[0]);
assert.deepEqual(curve.at(-1), path.at(-1));
for (let i = 1; i < curve.length - 1; i++) {
  const [a, b, c] = curve.slice(i - 1, i + 2);
  const bearing = (p, q) => Math.atan2(q[1] - p[1], q[0] - p[0]);
  assert.ok(Math.abs(bearing(a, b) - bearing(b, c)) < Math.PI / 10);
}
const line = { t: 1, ci: 7, lvl: 1, w: 8, pts: [[200, 200], [200, 4000]] };
const buf = encodeCmds([line, { ...line, pts: [[400, 4000], [400, 200]] }]).buffer;
assert.deepEqual(decodeCmds(buf, 65535), decodeCmds(buf, 65535, null, [2]));
const { flow, triangles } = decodeCmds(buf, 65535, null, [7]);
assert.ok(flow instanceof Uint16Array);
assert.ok(triangles instanceof Uint16Array);
assert.equal(flow.byteLength, 8 * 12);
assert.equal(triangles.length, 12);
for (const start of [0, 24]) {
  assert.equal(flow[start + 2], 0);
  assert.ok(flow[start + 14] / 32 > 28);
  assert.equal(flow[start + 5] & 255, 0);
  assert.equal(flow[start + 17], 0);
}
assert.ok(flow[1] < flow[13] && flow[25] > flow[37]);
assert.ok(triangles.slice(0, 6).every(i => i < 4));
assert.ok(triangles.slice(6).every(i => i >= 4));

// Una recta no activa escuma, un revolt tancat sí. Verifica els bits
// alts de la posició i la distància, inclosa la reserva d'índex de WebGL.
const builder = makeFlow();
const add = builder.line(8, 63);
for (let i = 0; i <= 32768; i++) {
  add([4000000, 3000000], [4000000, 3001000], [i, 0], i === 0, i === 32768, i === 1 ? .75 : 0);
}
const big = {};
builder.finish(big);
assert.ok(big.triangles instanceof Uint32Array);
assert.equal(big.triangles.at(-1), 65537);
assert.equal(big.flow[17] & 255, 191);
assert.equal(big.flow[4] >> 10, 63);
assert.ok(Math.abs((big.flow[0] + (big.flow[3] & 31) * 65536) / 32 - 128 - 4000000 / 131.072) < .016);
assert.equal((big.flow.at(-4) + (big.flow.at(-3) >> 10) * 65536) / 32, 32768);
