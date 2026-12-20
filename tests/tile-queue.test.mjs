import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { tileQueue } from '../src/tile-queue.js';

test('La cua omple cada plaça lliure i descarta les peticions antigues sense iniciar', async () => {
  const started = [], pending = new Map();
  const queue = tileQueue(2, () => true, tile => new Promise(resolve => {
    started.push(tile);
    pending.set(tile, resolve);
  }), assert.fail);
  queue.replace(['a', 'b', 'c', 'd']);
  assert.deepEqual(started, ['a', 'b']);
  pending.get('b')();
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c']);
  queue.replace(['e']);
  pending.get('a')();
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c', 'e']);
  assert.equal(queue.idle, false);
  pending.get('c')();
  pending.get('e')();
  await tick();
  assert.equal(queue.idle, true);
});

test('Quan la GPU va plena la cua espera, i un error no atura el lot', async () => {
  let open = true;
  const started = [], failed = [];
  const queue = tileQueue(1, () => open, async tile => {
    started.push(tile);
    if (tile === 'a') open = false;
    if (tile === 'b') throw new Error('descodificació');
  }, (tile, error) => failed.push([tile, error.message]));
  queue.replace(['a', 'b', 'c']);
  await tick();
  assert.deepEqual(started, ['a']);
  assert.equal(queue.idle, false);
  open = true;
  queue.replace(['b', 'c']);
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c']);
  assert.deepEqual(failed, [['b', 'descodificació']]);
  assert.equal(queue.idle, true);
});
