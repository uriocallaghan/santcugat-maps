import {viewList,cameraParams} from './views.mjs';
const views=viewList(process.env.ATLAS_VIEWS);
// Conserva els píxels originals dins la primera vista i una franja de seguretat.
// L'exterior només serveix mentre arriben les textures completes en desplaçar-se.
import sharp from 'sharp';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync,gzipSync} from 'node:zlib';
import {initialCamera,halfH} from '../../src/tile-window.js';

const [site,index,output,manifest]=process.argv.slice(2);
const starts=JSON.parse(readFileSync(index)), result={};
sharp.cache(false);
mkdirSync(output+'/start',{recursive:true});
for(const [key,hash] of Object.entries(starts).sort(([a],[b])=>a.localeCompare(b)).reverse()){
  const buf=readFileSync(site+'/start/'+hash+'.bin');
  let offset=8+buf.readUInt32LE(4);
  const header=JSON.parse(gunzipSync(buf.subarray(8,offset)));
  const {meta,entries}=header;
  // Un resum temporal no compensa una segona descàrrega per a capes petites.
  const rasterBytes=entries.reduce((sum,[name,n])=>sum+(/^(cover|surface|crowns|fx_r|fx_gb)\.webp$/.test(name)?n:0),0);
  if(rasterBytes<170000 || buf.length<640000){
    result[key]=hash;
    if(site!==output)writeFileSync(output+'/start/'+hash+'.bin',buf);
    continue;
  }
  const params=cameraParams(views.find(v=>v.key===key));
  const aspect=process.argv.includes("--wide")?16/9:.57, view=initialCamera(meta,params,aspect), px=meta.px;
  const scale=px/meta.size, hh=halfH*view.h, pad=Math.max(96,Math.ceil(scale*420));
  const left=Math.max(0,Math.floor(scale*(view.x-hh*aspect))-pad);
  const top=Math.max(0,Math.floor(scale*(view.z-hh))-pad);
  const width=Math.min(px,Math.ceil(scale*(view.x+hh*aspect))+pad)-left;
  const height=Math.min(px,Math.ceil(scale*(view.z+hh))+pad)-top;
  // Si el zoom queda limitat per l’amplada, una pantalla més estreta
  // pot veure més terreny vertical. Conserva el ràster complet en aquest cas.
  if(aspect>1 && initialCamera(meta,params,1.25).h!==view.h){
    result[key]=hash;
    if(site!==output)writeFileSync(output+'/start/'+hash+'.bin',buf);
    continue;
  }
  const pieces=[];
  for(const entry of entries){
    const [name,n]=entry;
    let data=buf.subarray(offset,offset+n);
    offset+=n;
    if(/^(cover|surface|crowns|fx_r|fx_gb)\.webp$/.test(name) && width*height<px*px*.55){
      const raw={width:px,height:px,channels:3};
      const pixels=await sharp(data).removeAlpha().raw().toBuffer();
      if(pixels.length!==px*px*3)throw Error(name);
      const small=await sharp(pixels,{raw}).resize(96,96,{kernel:name.startsWith('fx_')?'linear':'nearest'}).raw().toBuffer();
      const overview=await sharp(small,{raw:{width:96,height:96,channels:3}}).resize(px,px,{kernel:'nearest'}).raw().toBuffer();
      for(let y=top;y<top+height;y++){
        const p=3*(y*px+left);
        pixels.copy(overview,p,p,p+width*3);
      }
      const sparse=await sharp(overview,{raw}).webp({lossless:true,effort:2}).toBuffer();
      if(sparse.length<n){
        data=sparse;
        header.window={left,top,width,height};
      }
    }
    entry[1]=data.length;
    pieces.push(data);
  }
  const h=gzipSync(JSON.stringify(header),{level:9});
  const prefix=Buffer.from(buf.subarray(0,8));prefix.writeUInt32LE(h.length,4);
  const packed=Buffer.concat([prefix,h,...pieces]);
  const id=createHash('sha256').update(packed).digest('hex').slice(0,16);
  writeFileSync(output+'/start/'+id+'.bin',packed);
  result[key]=id;
  console.log(key,buf.length,packed.length,buf.length-packed.length);
}
writeFileSync(manifest,JSON.stringify(result));
