import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partyWalls, railGauge, downhillCorners, laneClass, portWidth } from '../scripts/urban.mjs';
import { decodeBld, encodeBld } from '../src/bldgen.js';

function block(x, yTop = 500) {
  return { R: [[[x,0],[x,200],[x+200,200],[x+200,0]]], mode: 1, yTop, col: [0,213,3] };
}
function mesh(parts) {
  const out = { p: [], i: [], c: [] };
  decodeBld(encodeBld(parts), out);
  return out;
}
test('Les mitgeres només amaguen superfícies coincidents sota un terrat sòlid', () => {
  const parts = [block(0),block(200, 700)];
  const before = mesh(parts);
  assert.equal(partyWalls(parts), 1);
  const after = mesh(parts);
  assert.deepEqual(after.p, before.p);
  assert.deepEqual(after.c, before.c);
  assert.equal(before.i.length - after.i.length, 6);
  assert.equal(partyWalls([block(0),block(202)]), 0);
  assert.equal(partyWalls([block(0),{...block(200),mode:0}]), 0);
});
test('El contacte varia amb la cota sense desplaçar el sòcol', () => {
  const b = block(0), before = mesh([b]);
  assert.equal(downhillCorners(b.R[0], () => 1), 0);
  b.col[2] += 256 * downhillCorners(b.R[0], x => x/50);
  const after = mesh([b]);
  assert.deepEqual(after.p, before.p);
  assert.deepEqual(after.c.slice(0,4), [0,213,3,55]);
  assert.equal(after.c[19], 0);
});
test('Amplada útil del carril, ample de via i construccions portuàries', () => {
  assert.equal(railGauge({ gauge:'1000' }),1);
  assert.equal(railGauge({ gauge:'1668;1435' }),1.668);
  assert.equal(railGauge({}),1.435);
  const c = laneClass({ cls: 6, lo:-2.5, hi:2.5, L:2 });
  assert.equal(c & 15,6);
  assert.ok(c >> 4);
  assert.equal(portWidth({ man_made:'pier', submerged:'yes' }),0);
  assert.equal(portWidth({ man_made:'breakwater', width:'7' }),7);
});
