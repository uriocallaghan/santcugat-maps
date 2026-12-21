import test from 'node:test';
import assert from 'node:assert/strict';
import { fitsWindow, visibleTowns } from '../src/town-window.js';
import { openMap } from '../src/map-data.js';

const towns = [['center'],['main'],['thin'],['next']];
const position = { e:246000 + 72*100 + 36, n:4766000 - 72*100 - 36, h:2700 };
test('Fins i tot una franja municipal d’una cel·la es carrega abans dels veïns previstos', () => {
  const at = (x,y) => x===100 && y===100 ? 1 : x===103 && y===104 ? 3 : x>=114 ? 4 : 2;
  const list = visibleTowns(at,towns,position,1,{x:500,z:0});
  assert.deepEqual(list.map(t=>[t.town[0],t.visible]), [
    ['center',true],['main',true],['thin',true],['next',false],
  ]);
  assert.equal(visibleTowns(at,towns,position,1,null).length,3);
  assert.equal(visibleTowns(at,towns,position,1,{x:-500,z:0}).length,3);
});
test('La finestra es conserva en creuar el límit i canvia quan s’esgota el marge', () => {
  const view = { x:4020,z:1423,h:2700 };
  assert(fitsWindow(view,1.6,6000,2000));
  assert(fitsWindow({...view,x:6100},1.6,6000,2000));
  assert(!fitsWindow({...view,x:7000},1.6,6000,2000));
  assert(!fitsWindow({...view,x:6100},1.6,6000,0));
});
test('El canvi d’origen reutilitza el grup immutable i respecta un canvi de versió',async t=>{
  const id='window', meta={atlas:{schema:1,id},palette:[[0,1]]};
  let version='b'.repeat(64), pointers=0, packs=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('current.json')) {
      pointers++;
      return Response.json({meta,version});
    }
    packs++;
    return new Response(new Uint8Array([packs,0]));
  });
  const a=await openMap(id);
  await a.binary('chunk',[0,0,2]);
  a.meta.palette=[[0,2]];
  a.controller.abort();
  const b=await openMap(id,undefined,null,true);
  assert.deepEqual(b.meta.palette,meta.palette);
  assert.equal(new Uint8Array(await b.binary('chunk',[0,0,2]))[0],1);
  assert.equal(pointers,1);
  assert.equal(packs,1);
  version='c'.repeat(64);
  const c=await openMap(id);
  assert.equal(new Uint8Array(await c.binary('chunk',[0,0,2]))[0],2);
  assert.equal(pointers,2);
});
