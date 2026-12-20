import test from 'node:test';
import assert from 'node:assert/strict';
import { building, qy } from '../src/bldgen.js';
import { roofPlan } from '../src/roof-plan.js';
import { QX } from '../src/flatgen.js';

const rect = (x,z,w,h) => [[x,z],[x,z+h],[x+w,z+h],[x+w,z]];
const outer = rect(0,0,40,40), small = rect(3,3,4,4), large = rect(12,12,14,12);
const notch = [[0,0],[0,10],[3,10],[3,14],[0,14],[0,40],[40,40],[40,0]];
function run(rings, mode=3, fn=roofPlan, col=[2,40,1], h=20) {
  const geo={p:[],c:[],i:[]};
  const input=rings.map(r=>r.map(p=>p.map(x=>Math.round(x*QX))));
  const saved=structuredClone(input);
  fn(geo,input,qy(h),col,mode,qy(h-1));
  assert.deepEqual(input,saved);
  return geo;
}

test('Tanca els pous de llum, conserva els patis i els buits llargs',()=>{
  const long=rect(34,4,2,20);
  for(const mode of [1,2,3]) {
    assert.deepEqual(run([outer,small,large,long],mode),run([outer,large,long],mode,building));
    assert.deepEqual(run([outer,small],mode),run([outer],mode,building));
  }
  assert.deepEqual(run([outer,small],0),run([outer,small],0,building));
});

test('Corregeix un entrant petit sense modificar un pati obert gran ni un pòrtic baix',()=>{
  const plain=notch.filter((_,i)=>i!==2 && i!==3);
  assert.deepEqual(run([notch]),run([plain],3,building));
  for(const shift of [2,3,4,5]) {
    const ring=notch.slice(shift).concat(notch.slice(0,shift));
    assert.equal(run([ring]).p.length,run([plain]).p.length);
  }
  const wide=notch.map(([x,z])=>[x,z===14?22:z]);
  assert.deepEqual(run([wide]),run([wide],3,building));
  assert.deepEqual(run([notch],1,roofPlan,undefined,4),run([notch],1,building,undefined,4));
  assert.deepEqual(run([notch,large]),run([notch,large],3,building));
});

test('Manté les mitgeres ocultes i el pendent dels vèrtexs conservats',()=>{
  const col=[2,40+(32<<8),1+(16<<8)];
  assert.deepEqual(run([notch],3,roofPlan,col),
    run([notch.filter((_,i)=>i!==2 && i!==3)],3,building,[2,40+(8<<8),1+(4<<8)]));
  assert.deepEqual(run([outer,small,large],1,roofPlan,[1,23,1+(256<<8)]),
    run([outer,large],1,building,[1,23,1+(16<<8)]));
});
