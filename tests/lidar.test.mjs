import test from 'node:test';
import assert from 'node:assert/strict';
import { fitGable } from '../scripts/lidar.mjs';

const ring = [[0, 0], [20, 0], [20, 10], [0, 10]];
const samples = h => Array.from({ length: 200 }, (_, i) => {
  const x = i % 20 + .5, z = Math.floor(i / 20) + .5;
  return [x, z, h(x, z)];
});
test('la carena mesurada pot seguir qualsevol dels dos eixos', () => {
  for (const axis of [0, 1]) {
    const fit = fitGable(ring, samples((x, z) => 11 - 3 * Math.abs((axis ? x / 10 : z / 5) - 1)));
    assert.equal(fit.axis, axis);
    assert.ok(Math.abs(fit.rise - 3) < .001 && Math.abs(fit.eave - 8) < .001);
  }
});
test('no inventa carenes en terrats, pendents simples o buits', () => {
  assert.equal(fitGable(ring, samples(() => 8)), null);
  assert.equal(fitGable(ring, samples(x => 8 + x / 5)), null);
  assert.equal(fitGable(ring, samples(x => 11 - Math.abs(x - 10) / 4).slice(0, 30)), null);
});

import { planeHeight } from '../scripts/lidar.mjs';
test('el nDSM requereix prou suport interior, sense patis, pendents ni salts', () => {
  const b={outer:ring,holes:[],h:7.5}, info={x:0,z:0,width:5,height:3,step:4};
  const data=Buffer.alloc(30);
  const height=building=>planeHeight(building,[0,0,20,10],info,data);
  for(let i=0;i<15;i++) data.writeUInt16LE(837,2*i);
  assert.equal(height(b),8.5);
  assert.equal(height({...b,h:22}),undefined);
  assert.equal(height({...b,rise:1}),undefined);
  assert.equal(height({...b,holes:[[[1,1],[19,1],[19,9],[1,9]]]}),undefined);
  for(let i=0;i<5;i++) data.writeUInt16LE(1020,2*i);
  assert.equal(height(b),undefined);
  data.fill(0,0,10);
  assert.equal(height(b),undefined);
});
