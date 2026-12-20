import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePalette, translateVertices } from '../src/neighbours.js';
import { regionCache } from '../src/region-cache.js';

test('La paleta veïna conserva els rols i la modulació sense recolorir el municipi actiu', () => {
  const local = {roles:['road','water'],palette:[[0,1],[1,.9]]};
  const other = {roles:['water','road'],palette:[[0,.9],[1,.7],[1,1]]};
  const {palette,remap} = mergePalette(local, other);
  assert.deepEqual(palette, [[0,1],[1,.9],[0,.7]]);
  assert.deepEqual(local.palette, [[0,1],[1,.9]]);
  const v=Uint8Array.of(0,0,0,0,0,0,0,8, 0,0,0,0,1,0,0,9, 0,0,0,0,2,0,0,10);
  translateVertices(v,8,{dx:0,dz:0,yr:1,remap});
  assert.deepEqual([v[4],v[12],v[20]], [1,2,0]);
  assert.deepEqual([v[7],v[15],v[23]], [8,9,10]);
  const b=Uint8Array.of(0,0,0,0,2,0,6,7,8,9,0,0);
  translateVertices(b,12,{dx:0,dz:0,yr:1,remap});
  assert.equal(b[4],2);
});

function layers(id,size,px) {
  const controller = new AbortController();
  const bbox = {minE:0,minN:0,maxE:size,maxN:size};
  const source = {id,meta:{size,px,bbox},packedBytes:10,controller,signal:controller.signal};
  const texture = () => ({ disposed: false, dispose(){ this.disposed=true; } });
  return [source,texture(),texture(),{isRenderTargetTexture:true}];
}

test('El retorn al zoom reutilitza la finestra més fina i separa les textures actives', () => {
  const cache=regionCache(2000);
  const a=layers('a',100,10), b=layers('b',50,10);
  assert.ok(cache.keep(...a));
  assert.ok(cache.keep(...b));
  assert.equal(cache.covering(b[0].meta.bbox).source,b[0]);
  assert.equal(cache.covering(a[0].meta.bbox).source,a[0]);
  assert.equal(cache.take('b').next.mask,b[2]);
  assert.equal(cache.has('b'),false);
  cache.clear();
  assert.ok(a[0].signal.aborted && a[1].disposed && a[2].disposed);
  assert.ok(!b[0].signal.aborted && !b[1].disposed && !b[2].disposed);
});

test('El pressupost de memòria expulsa la finestra antiga i rebutja les massa grans', () => {
  const cache=regionCache(1000);
  const a=layers('a',100,10), b=layers('b',50,10);
  cache.keep(...a);
  assert.equal(cache.keep(...layers('c',200,20)),false);
  assert.equal(cache.has('a'),true);
  cache.keep(...b);
  assert.ok(a[0].signal.aborted && a[1].disposed && a[2].disposed);
  assert.equal(cache.has('b'),true);
});
