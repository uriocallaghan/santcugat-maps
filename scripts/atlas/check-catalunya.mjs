// Validació completa del lloc que es publicarà, sense connexió externa.
import assert from 'node:assert/strict';
import {readFileSync as read, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import sharp from 'sharp';
import {decodeTile} from '../../src/decode.js';
import {initialCamera, tileWindow} from '../../src/tile-window.js';
import {inspectTerrain} from './check-terrain.mjs';
import {slug} from '../../src/places.js';
import styles from '../../src/style-catalog.js';
const [root='dist',report]=process.argv.slice(2);
const json=p=>JSON.parse(read(p));
const catalog=json(root+'/atlas/search.json');
assert.equal(catalog.length,947);
assert.equal(new Set(catalog.map(row=>row.id)).size,947);
assert.equal(new Set(catalog.map(row=>slug(row.name))).size,947);
assert.deepEqual(styles.map(s=>s.id),['daurada','campanya','daurada-mati','posta-de-foc']);
const failed=[], warnings=[];
let lanes=0,pieces=0,images=0,views=0,triangles=0;
function header(file,id,version){
  const b=read(file), off=8+b.readUInt32LE(4);
  assert.equal(b.toString('ascii',0,4),'MAP1');
  const h=JSON.parse(gunzipSync(b.subarray(8,off)));
  assert.equal(h.id,id);
  assert.equal(h.version,version);
  let pos=off;
  const names=new Set();
  for(const [name,n] of h.entries){
    assert(n>0 && !names.has(name),name);
    names.add(name);
    if(!name.endsWith('.webp'))gunzipSync(b.subarray(pos,pos+n));
    else assert.equal(b.toString('ascii',pos+8,pos+12),'WEBP');
    pos+=n;
  }
  assert.equal(pos,b.length);
  assert(names.has('mask.webp'));
  return h.meta;
}
async function check({id,name}){
  assert(/^\d{6}$/.test(id));
  const folder=root+'/atlas/'+id+'/', {meta:m,version}=json(folder+'current.json');
  assert(/^[a-f0-9]{64}$/.test(version));
  const dir=folder+version+'/';
  assert.equal(m.atlas.id,id);
  assert.equal(m.atlas.name,name);
  assert.deepEqual(JSON.parse(gunzipSync(read(dir+'map.json.gz'))),m);
  assert(m.size>0 && m.px>0 && m.muni.every(Number.isFinite));
  const [x,z,r,b]=m.muni;
  assert(r>x && b>z);
  for(const kind of ['','wide/'])assert.deepEqual(header(root+'/first/'+kind+id+'.bin',id,version),m);
  for(const f of ['mask','lamps',m.atlas.surface?'surface':'cover',m.atlas.crowns?'crowns':'fx_r','fx_gb',...(m.atlas.focus?['focus']:[])]){
    const image=sharp(dir+f+'.webp',{failOn:'warning'});
    const {width,height}=await image.metadata();
    assert(width>0&&height>0&&width<=16384&&height<=16384,f);
    if(f!=='focus')assert.equal(width,height,f);
    images++;
  }
  lanes+=await inspectTerrain(dir,m,warnings);
  const groups=new Map(), names=new Set(), blocks=new Set([...m.chunks,...m.roofChunks]);
  for(const t of [...m.flatTiles,...blocks]){
    assert(!names.has(t.f),t.f);names.add(t.f);
    assert([t.x,t.z,t.r].every(Number.isFinite)&&t.r>=0,t.f);
    if(t.h>350)warnings.push({id,tile:t.f,height:t.h});
    const [g,start,n]=t.pack;
    assert([g,start,n].every(Number.isSafeInteger)&&start>=0&&n>0);
    if(!groups.has(g))groups.set(g,read(dir+g+'.pack'));
    const bytes=groups.get(g);
    assert(start+n<=bytes.length,t.f);
    const raw=gunzipSync(bytes.subarray(start,start+n));
    const {v,idx}=await decodeTile({buf:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length),qmax:Math.ceil(m.size/500)*65536-1});
    const stride=blocks.has(t)?12:8;
    assert(v.length%stride===0&&idx.length%3===0,t.f);
    const count=v.length/stride;
    for(const i of idx)if(i>=count)throw Error(t.f+' índex fora de rang');
    pieces++;triangles+=idx.length/3;
  }
  for(const aspect of [390/844,16/9]){
    const view=initialCamera(m,new URLSearchParams(),aspect);
    assert([view.x,view.z,view.h].every(Number.isFinite)&&view.h>0);
    for(const style of styles){
      const selection=tileWindow(view,aspect,style.sun)([...m.chunks,...m.flatTiles.filter(t=>!t.d)]);
      if(!selection.length)warnings.push({id,aspect,style:style.id,issue:'Sense geometria visible'});
      views++;
    }
  }
}
for(const row of catalog){
  try{await check(row)}catch(e){const fail={id:row.id,error:String(e).slice(0,200),at:e.stack.split('\n').find(l=>l.includes('at check'))};failed.push(fail);if(failed.length<=5)console.log(fail)}
}
const result={total:catalog.length,lanes,pieces,triangles,images,views,failed,warnings};
if(report)writeFileSync(report,JSON.stringify(result,null,2));
console.log({...result,failed:failed.length,warnings:warnings.length});
if(failed.length)process.exitCode=1;
