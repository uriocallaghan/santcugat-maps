import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTrains } from '../src/trains.js';
import { isFgcServiceOpen } from '../netlify/functions/trens.mjs';

test('el silenci nocturn segueix l’hora de Barcelona a l’estiu i a l’hivern', () => {
  for (const [day, offset] of [['2026-07-14', '+02:00'], ['2026-12-03', '+01:00']]) {
    for (const [time, open] of [['03:09', true], ['03:10', false], ['04:19', false], ['04:20', true]]) {
      assert.equal(isFgcServiceOpen(new Date(day + 'T' + time + ':00' + offset)), open);
    }
  }
});

test('la simulació de reserva també s’atura quan comença el silenci nocturn', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-03T03:08:00+01:00') });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('sense xarxa'); });
  const trains = createTrains();
  trains.load(Uint8Array.from(await readFile(new URL('../public/data/rails.bin', import.meta.url))).buffer);
  const update = () => trains.update(0.1, { x: 6529, z: 5390 }, 1700, 1300);
  update();
  await Promise.resolve();
  t.mock.timers.tick(30000);
  await Promise.resolve();
  assert.equal(trains.live, false);
  t.mock.timers.setTime(new Date('2026-12-03T03:10:00+01:00').getTime());
  trains.reset();
  update();
  assert.equal(trains.closed, true);
  assert.equal(trains.live, true);
  assert.equal(trains.count, 0);
  assert.equal(fetch.mock.callCount(), 2);
  trains.reset();
});
