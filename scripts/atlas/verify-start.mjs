import {viewList,cameraParams} from './views.mjs';
const views=viewList(process.env.ATLAS_VIEWS);
import sharp from 'sharp';
import { covers } from '../../src/focus.js';
import { initialCamera } from '../../src/tile-window.js';
// Comprova totes les entrades contra les peces de referència, també després
// de canviar la compressió. La portada subdividida usa el seu propi índex.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
const [site, original, index, format] = process.argv.slice(2);
const json = path => JSON.parse(readFileSync(path));
let count=0, images=0, pieces=0;
for (const [key,hash] of Object.entries(json(index))) {
  const slug=views.some(v=>v.key===key)?'views/'+key:key;
  const b=readFileSync(site+(format==='wide'?'/first/wide/'+slug:format==='published'?'/first/'+slug:'/start/'+hash)+'.bin');
  assert.equal(createHash('sha256').update(b).digest('hex').slice(0,16),hash);
  assert.equal(b.toString('ascii',0,4),'MAP1');
  let offset=8+b.readUInt32LE(4);
  const {id,meta,entries,version,window: rect}=JSON.parse(gunzipSync(b.subarray(8,offset)));
  assert.equal(id,key==='home'?null:(views.find(v=>v.key===key)?.id ?? key));
  const dir=id?site+'/atlas/'+id+'/'+version+'/':site+'/data/';
  if(id)assert.equal(json(site+'/atlas/'+id+'/current.json').version,version);
  assert.deepEqual(meta,id?JSON.parse(gunzipSync(readFileSync(dir+'map.json.gz'))):json(original));
  if(rect){
    const params=cameraParams(views.find(v=>v.key===key));
    for(const aspect of format==='wide'?[1.25,4/3,1.5,1.6,16/9]:[.35,.425,390/844,.47,.5,.54,.5625,.57]){
      const view=initialCamera(meta,params,aspect);
      assert(covers(meta,rect,view,aspect),key+' fora del marge a '+aspect);
    }
  }
  const tiles=new Map([...meta.flatTiles,...meta.chunks,...(meta.roofChunks||[])].map(t=>[t.f,t]));
  const files=new Map();
  for(const [name,size] of entries){
    const part=b.subarray(offset,offset+size);
    offset+=size;
    if(name.endsWith('.webp')){
      const source=readFileSync(dir+name);
      if(!part.equals(source)){
        assert(rect && /^(cover|surface|crowns|fx_r|fx_gb)\.webp$/.test(name));
        const crop=async bytes=>{
          const image=sharp(bytes);
          const {width,height}=await image.metadata();
          assert.equal(width,meta.px);
          assert.equal(height,meta.px);
          return image.extract(rect).removeAlpha().raw().toBuffer();
        };
        assert((await crop(part)).equals(await crop(source)),key+' '+name);
      }
      images++;
      continue;
    }
    const t=tiles.get(name);
    let data;
    if(t.pack) {
      const [g,start,n]=t.pack;
      if(!files.has(g))files.set(g,readFileSync(dir+g+'.pack'));
      data=files.get(g).subarray(start,start+n);
    } else data=readFileSync(dir+name+'.gz');
    assert(gunzipSync(data).equals(gunzipSync(part)),key+' '+name);
    pieces++;
  }
  assert.equal(offset,b.length);
  count++;
}
console.log({count,images,pieces});
