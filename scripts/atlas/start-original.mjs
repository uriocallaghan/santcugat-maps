// Partició sense pèrdues de les peces grans de la portada de Sant Cugat.
// La planta sencera i les ordres planes superposades continuen juntes.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {initialCamera, tileWindow, halfH} from '../../src/tile-window.js';
import {gunzipSync} from 'node:zlib';
import {decodeTile} from '../../src/decode.js';
import {QX} from '../../src/flatgen.js';
import {splitDense} from './dense.mjs';
import {sameTriangles, splitFlat} from './first-view.mjs';

const [root, output] = process.argv.slice(2);
const m=JSON.parse(readFileSync(root+'/data/map.json'));
const aspect=.47, sun=[252,15], v=initialCamera(m,new URLSearchParams(),aspect);
const select=tileWindow(v,aspect,sun);
const hh=halfH*v.h, hw=hh*aspect;
const qmax=Math.ceil(m.size/500)*65536-1;
for(const layer of ['chunks','flatTiles']){
  const result=[];
  const flat=layer==='flatTiles';
  for(const tile of m[layer]){
    if(tile.d || !select([tile]).length){result.push(tile);continue}
    const original=readFileSync(root+'/data/'+tile.f+'.gz');
    // Les velles esferes engloben fins i tot peces senceres fora de la vista.
    const raw=gunzipSync(original);
    const {v:vertices}=await decodeTile({buf:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length),qmax});
    const dv=new DataView(vertices.buffer,vertices.byteOffset,vertices.byteLength);
    let l=Infinity,t=Infinity,r=0,b=0;
    for(let k=0;k<vertices.length;k+=flat?8:12){
      const x=(dv.getUint16(k,true)+vertices[k+(flat?5:10)]*65536)/QX;
      const z=(dv.getUint16(k+(flat?2:4),true)+vertices[k+(flat?6:11)]*65536)/QX;
      l=Math.min(l,x);t=Math.min(t,z);r=Math.max(r,x);b=Math.max(b,z);
    }
    if(l!==Infinity) tile.bounds=[Math.floor(l),Math.floor(t),Math.ceil(r),Math.ceil(b)];
    if(!select([tile]).length){result.push(tile);continue}
    const cut=(x,z,X,Z)=>{
      const l=Math.floor(x/QX)-1, t=Math.floor(z/QX)-1, r=Math.ceil(X/QX)+1, b=Math.ceil(Z/QX)+1;
      if(select([{x:0,z:0,bounds:[l,t,r,b],h:tile.h||0}]).length){
        return 'v'+Math.floor((l+r)/900)+'_'+Math.floor((t+b)/900);
      }
      if(r<v.x-hw-65)return 'w';
      if(l>v.x+hw+65)return 'e';
      return b<v.z-hh?'n':'s';
    };
    const parts=flat?splitFlat(tile,original,cut,qmax):await splitDense(tile,original,cut);
    if(!parts || !(await sameTriangles(original,parts,flat?8:12,qmax))){result.push(tile);continue}
    for(const {meta,bytes} of parts){
      meta.f=meta.f.replace('.bin','_'+createHash('sha256').update(bytes).digest('hex').slice(0,12)+'.bin');
      writeFileSync(root+'/data/'+meta.f+'.gz',bytes);
      result.push(meta);
    }
    console.log(tile.f,original.length,parts.length,parts.filter(p=>select([p.meta]).length).reduce((s,p)=>s+p.bytes.length,0));
  }
  m[layer]=result;
}
writeFileSync(output,JSON.stringify(m));
