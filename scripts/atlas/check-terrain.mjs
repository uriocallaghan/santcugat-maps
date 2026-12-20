import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {parseLanes} from '../../src/lanes-parse.js';
import assert from 'node:assert/strict';
import sharp from 'sharp';

// Separa els errors d'integritat de les anomalies que requereixen revisió.
// Un cul-de-sac o una pista aïllada poden ser correctes.
export async function inspectTerrain(dir,m,warnings){
  const id=m.atlas.id;
  const raw=gunzipSync(readFileSync(dir+'lanes.bin.gz'));
  const d=parseLanes(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
  const incoming=new Uint32Array(d.N);
  for(const next of d.succ){
    assert(next<d.N,'Destí de carril inexistent');
    incoming[next]++;
  }
  for(const next of d.conf)assert(next<d.N,'Conflicte de carril invàlid');
  let isolated=0;
  for(let i=0;i<d.N;i++){
    assert(d.ptCount[i]>=2 && Number.isFinite(d.len[i]),'Carril sense traçat');
    if(i>=d.nSeg)assert(d.pred[i]>=0 && d.sCount[i]>0,'Connector trencat');
    else if(!incoming[i]&&!d.sCount[i])isolated++;
  }
  if(d.nSeg>50 && isolated>d.nSeg*.25)warnings.push({id,isolated,segments:d.nSeg});
  // La màscara ha de contenir terme municipal. Un WebP amb capçalera
  // vàlida pot estar tallat al mig de les dades.
  const {data:mask,info}=await sharp(dir+'mask.webp',{failOn:'warning'}).extractChannel(0).raw().toBuffer({resolveWithObject:true});
  assert(mask.some(value=>value>127),'Màscara municipal buida');
  if(m.atlas.grid){
    const grid=gunzipSync(readFileSync(dir+'grid.bin.gz'));
    assert.equal(grid.length,m.atlas.grid**2*4);
    // La graella inclou territori veí. Les alertes de cota només
    // corresponen als centres de cel·la dins del terme municipal.
    const side=m.atlas.grid;
    let cm=0,lo=Infinity,hi=-Infinity;
    for(let i=0;i<grid.length;i+=4){
      cm+=grid.readInt32LE(i);
      const cell=i/4;
      const col=Math.floor((cell%side+.5)*info.width/side);
      const row=Math.floor((Math.floor(cell/side)+.5)*info.height/side);
      if(mask[row*info.width+col]<=127)continue;
      if(cm<lo)lo=cm;
      if(cm>hi)hi=cm;
    }
    assert(Number.isFinite(hi), "Sense relleu dins del terme");
    if(hi>330000||lo< -10000||hi===lo)warnings.push({id,minMetres:lo/100,maxMetres:hi/100});
  }else await sharp(dir+'height.webp').metadata();
  return d.N;
}
