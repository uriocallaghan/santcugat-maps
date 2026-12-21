import test from 'node:test';
import assert from 'node:assert/strict';
import { QX, encodeCmds, decodeCmds } from '../src/flatgen.js';
import { encodeRd, decodeRd } from '../src/roofgen.js';
import { excludedPool } from '../src/pools.js';

const pools = { id: '171181', colors: { 1:'base', 2:'inset', 3:'rim' } };
const parcel = [3551.5, 4661.8, 3799.5, 4905.4];
const real = [3566.7, 4827.1, 3587.7, 4860.8];
const rect = ([a,b,c,d], gap = 0) => [
  [a+gap,b+gap], [c-gap,b+gap], [c-gap,d-gap], [a+gap,d-gap],
].map(p => p.map(n => Math.round(n * QX / 2) * 2));

test('Palamós: conserva el vas real i les altres capes dins la parcel·la', () => {
  const commands = [
    [3, rect(parcel,-0.9), rect(parcel)], [1, rect(parcel)], [2, rect(parcel,1)],
    [1, rect(real)], [2, rect(real,1)], [4, rect(parcel)],
  ].map(([ci,...rings]) => ({ t:0, ci, lvl:1, rings }));
  const kept = [];
  decodeCmds(encodeCmds(commands).buffer, 8000*QX-1, c => kept.push(c.ci), null, pools);
  assert.deepEqual(kept, [1,2,4]);
  assert.equal(excludedPool('170340', rect(parcel), QX), false);
});

test('El model 3D descarta la mateixa parcel·la sense alterar la piscina següent', () => {
  const geometry = boxes => {
    const out = { p:[], c:[], i:[] };
    decodeRd(encodeRd(boxes.map(box => ({
      t:2, r:rect(box), inner:rect(box,0.3), g:24, deep:[0,0,255,255],
    }))), out, pools);
    return out;
  };
  const expected = geometry([real]);
  assert.ok(expected.i.length);
  assert.deepEqual(geometry([parcel,real]), expected);
});
