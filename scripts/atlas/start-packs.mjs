import {viewList,cameraParams} from './views.mjs';
const views=viewList(process.env.ATLAS_VIEWS);
// Paquets de primera vista per a Cloudflare Pages. Cada entrada és una còpia
// de la textura o de l'interval gzip que el visor llegiria del paquet original.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {initialCamera,tileWindow} from '../../src/tile-window.js';
import {focusCovers} from '../../src/focus.js';

const [site,original,output,cache=site]=process.argv.slice(2);
const json=p=>JSON.parse(readFileSync(p));
const desktop=process.argv.includes("--wide");
const aspect=desktop?16/9:390/844, sun=[252,15];
const folder=cache+'/start';
mkdirSync(folder,{recursive:true});
const index={};
const ids=new Set(json(site+'/atlas/search.json').map(row=>row.id));
for (const {key} of views) if (ids.has(key)) throw Error('Clau duplicada '+key);
if(ids.has('home'))throw Error('Clau reservada home');
function city(id){
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id) || !ids.has(id)) throw Error(id);
  const path=site+'/atlas/'+id+'/', {version}=json(path+'current.json');
  if (!/^[a-f0-9]{64}$/.test(version)) throw Error(id);
  const dir=path+version+'/';
  const meta=JSON.parse(gunzipSync(readFileSync(dir+'map.json.gz')));
  return {id,dir,version,meta};
}
function build({id,dir,meta,version},key=id,params=''){
  const view=initialCamera(meta,new URLSearchParams(params),aspect);
  const select=tileWindow(view,aspect,sun);
  const a=meta.atlas, chunks=[], entries=[], files=new Map();
  function push(name,bytes){
    entries.push([name,bytes.length]);chunks.push(bytes);
  }
  const tiles=select([...meta.flatTiles.filter(t=>!t.d||view.h<4200),...meta.chunks]);
  const roofs=view.h<2600?select(meta.roofChunks||[]):[];
  function tile(t){
    if(!t.pack)return push(t.f,readFileSync(dir+t.f+'.gz'));
    const [group,offset,n]=t.pack;
    if(!files.has(group))files.set(group,readFileSync(dir+group+'.pack'));
    const bytes=files.get(group).subarray(offset,offset+n);
    if(bytes.length!==n||bytes.readUInt16BE(0)!==0x1f8b)throw Error(t.f);
    push(t.f,bytes);
  }
  // Els primers blocs es descomprimeixen mentre arriben les imatges.
  tiles.slice(0,4).forEach(tile);
  for(const f of ['mask.webp',a?.surface?'surface.webp':'cover.webp',a?.crowns?'crowns.webp':'fx_r.webp',focusCovers({meta},view,aspect)?'focus.webp':'fx_gb.webp'])
    push(f,readFileSync(dir+f));
  tiles.slice(4).forEach(tile);
  roofs.forEach(tile);
  // Evita haver de baixar de nou tot un grup ja inclòs parcialment
  // quan les barres del navegador redueixen l’alçada de pantalla.
  if(a && !desktop){
    const wide=initialCamera(meta,new URLSearchParams(params),.57);
    const names=new Set(entries.map(([f])=>f));
    const extra=tileWindow(wide,.57,sun)([...meta.flatTiles.filter(t=>!t.d||wide.h<4200),...meta.chunks,...(wide.h<2600?meta.roofChunks||[]:[])],names);
    for(const t of extra)if(files.has(t.pack[0]))tile(t);
  }
  const header=gzipSync(JSON.stringify({id,version,meta,entries}),{level:9});
  const prefix=Buffer.alloc(8);prefix.write('MAP1');prefix.writeUInt32LE(header.length,4);
  const data=Buffer.concat([prefix,header,...chunks]);
  const hash=createHash('sha256').update(data).digest('hex').slice(0,16);
  if(data.length>25*1024*1024||new Set(entries.map(([f])=>f)).size!==entries.length)throw Error(key);
  writeFileSync(folder+'/'+hash+'.bin',data);
  index[key]=hash;
  console.log(key,data.length,tiles.length,roofs.length,files.size,[...files.values()].reduce((s,b)=>s+b.length,0));
}
build({id:null,dir:site+'/data/',meta:json(original)},'home');
for(const id of ids)build(city(id));
for(const view of views)build(city(view.id),view.key,cameraParams(view));
writeFileSync(output,JSON.stringify(index));
