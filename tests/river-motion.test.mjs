import { makeFlow } from '../src/river-path.js';
import assert from 'node:assert/strict';
import { createRivers, riverBounds } from '../src/rivers.js';
import * as THREE from 'three';
import test from 'node:test';

test('La zona seca entre dos trams independents no activa el corrent', () => {
  const b = makeFlow(), out = {};
  for (const x of [100, 1100]) {
    const write = b.line(8, 1);
    for (const z of [100, 200])
      write([(x-4)*131.072,z*131.072],[(x+4)*131.072,z*131.072],[x,z],z===100,z===200,0);
  }
  b.finish(out);
  const boxes = riverBounds(out.flow, out.triangles);
  assert.equal(boxes.length, 10);
  assert.equal(boxes.byteLength, 20);
  const owner = new THREE.BufferGeometry();
  const preference = {matches:false};
  const r = createRivers({}, preference, 13);
  r.add(owner, out.flow, out.triangles);
  assert.equal(r.update({x:600,z:150},40,40,.1), false);
  assert.equal(r.due(500), false);
  assert.equal(r.update({x:1100,z:150},40,40,.1), true);
  let count = 0;
  for (let frame=0; frame<120; frame++)
    if (r.due(Math.round(frame*1000/60))) count++;
  assert.equal(count,60);
  assert.equal(r.update({x:1100,z:150},40,40,.8), true);
  count=0;
  for (let frame=0; frame<120; frame++)
    if (r.due(Math.round(frame*1000/60))) count++;
  assert.equal(count,30);
  preference.matches=true;
  assert.equal(r.due(5000),false);
  preference.matches=false;
  owner.dispose();
  assert.equal(r.update({x:1100,z:150},40,40,.8),false);
});

test('El riu veí es detecta només a les coordenades traslladades', () => {
  const b = makeFlow(), out = {};
  const write = b.line(8, 1);
  for (const z of [100, 200])
    write([96*131.072,z*131.072],[104*131.072,z*131.072],[100,z],z===100,z===200,0);
  b.finish(out);
  const owner = new THREE.BufferGeometry();
  const r = createRivers({}, {matches:false}, 13);
  r.add(owner, out.flow, out.triangles, {dx:-2200, dz:900});
  assert.equal(r.update({x:100,z:150},40,40,.1), false);
  assert.equal(r.update({x:-2100,z:1050},40,40,.1), true);
  owner.dispose();
});

test('La riba conserva la textura quan l’eix surt de pantalla i es descarrega amb la peça', () => {
  const b = makeFlow(), out = {};
  const write = b.line(8, 1);
  for (const z of [100, 200])
    write([96*131.072,z*131.072],[104*131.072,z*131.072],[100,z],z===100,z===200,0);
  b.finish(out);
  const owner = new THREE.BufferGeometry();
  const r = createRivers({}, {matches:false}, 13);
  r.add(owner, out.flow, out.triangles);
  const view = { x: 175, z: 150 };
  assert.equal(r.update(view, 18, 30, .1), true);
  assert.equal(r.update(view, 18, 30, 2), false);
  assert.equal(r.update(view, 18, 30, .1), true);
  owner.dispose();
  assert.equal(r.update(view, 18, 30, .1), false);
});
