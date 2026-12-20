// Combina peces segons quines finestres en necessiten els bytes. Els intervals
// es copien sense recodificar. Les peces de detall que no hi entren es mantenen agrupades.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { assess } from './audit-region.mjs';
import { gzipSync } from 'node:zlib';

const [before, after, id, out] = process.argv.slice(2);
import { splitDense } from './dense.mjs';
import { QX } from "../../src/flatgen.js";
import { tileWindow, initialCamera, halfH } from "../../src/tile-window.js";
import { sameTriangles, splitFlat } from './first-view.mjs';
const prev=assess(before,id,true);
let next=assess(after,id,true);
const {m,dir}=next;
// El nombre d'índexs canvia en retirar mitgeres. Conservem la partició
// fina si abans superava el llindar, sempre que coincideixin tots els triangles.
const replacements = new Map(), chunks = [];
for (const tile of m.chunks) {
  const prefix = tile.f.slice(0,-4) + '_';
  if (!prev.m.chunks.some(t=>t.f.startsWith(prefix))) { chunks.push(tile); continue; }
  const [g,start,len] = tile.pack;
  const bytes = readFileSync(join(dir,g+'.pack')).subarray(start,start+len);
  const parts = await splitDense(tile,bytes,null,true);
  if (!parts || !(await sameTriangles(bytes,parts))) { chunks.push(tile); continue; }
  for (const part of parts) {
    part.meta.pack = tile.pack;
    chunks.push(part.meta);
    replacements.set(part.meta,part.bytes);
  }
}
m.chunks=chunks;
if (replacements.size) next=assess(after,id,true,m);
// En segona passada, separa els components que queden fora de la vista.
const mobile = process.argv.includes('--mobile');
if (mobile || process.argv.includes('--fine')) {
  const diff = next.results.map((r,i) => r.fixed + r.tiles.reduce((n,t)=>n+t.pack[2],0) - prev.results[i].total);
  const worst = mobile ? next.results.findIndex(r=>r.w===390 && r.style==='daurada') : diff.indexOf(Math.max(...diff));
  const {sun, aspect} = next.results[worst];
  const view = initialCamera(m, new URLSearchParams(),aspect);
  const select = tileWindow(view,aspect,sun);
  function side(l,t,r,b,h) {
    if (select([{ x:0,z:0,bounds:[l,t,r,b],h }]).length) return 'inside';
    if (r < view.x - halfH*view.h*aspect - 65) return 'west';
    if (l > view.x + halfH*view.h*aspect + 65) return 'east';
    return b < view.z ? 'north' : 'south';
  }
  const qmax = Math.ceil(m.size / 500) * 65536 - 1;
  const visible = new Set(next.results[worst].tiles);
  for (const layer of ['chunks', 'flatTiles']) {
    const flat = layer === 'flatTiles', result = [];
    for (const tile of m[layer]) {
      if (!visible.has(tile) || tile.pack[2]<1000) { result.push(tile); continue; }
      const [l,t,r,b] = tile.bounds;
      if ([[l,t],[l,b],[r,t],[r,b]].every(([x,z])=>side(x,z,x,z,0)==='inside')) {
        result.push(tile); continue;
      }
      const [g,start,len] = tile.pack;
      const bytes = replacements.get(tile) ?? readFileSync(join(dir,g+'.pack')).subarray(start,start+len);
      let best = 600, parts;
      for (const h of new Set([0,8,16,24,40,64,tile.h||0].filter(x=>x<=(tile.h||0)))) {
        const cut = (x,z,X,Z)=>side(Math.floor(x/QX)-1,Math.floor(z/QX)-1,Math.ceil(X/QX)+1,Math.ceil(Z/QX)+1,h);
        const trial = flat ? splitFlat(tile,bytes,cut,qmax) : await splitDense(tile,bytes,cut);
        if (!trial || trial.length<2) continue;
        const saved = bytes.length - trial.reduce((n,p)=>n+(select([p.meta]).length?p.bytes.length:0),0);
        if (saved>best) { best=saved; parts=trial; }
      }
      if (!parts || !(await sameTriangles(bytes,parts,flat?8:12,qmax))) {
        result.push(tile);
        continue;
      }
      for (const part of parts) {
        part.meta.pack = tile.pack;
        result.push(part.meta);
        replacements.set(part.meta,part.bytes);
      }
    }
    m[layer] = result;
  }
  next = assess(after,id,true,m);
}
const members = [...m.flatTiles, ...m.chunks, ...m.roofChunks];
const demand = new Map(members.map(t=>[t,[]]));
const limits = next.results.map((r,i)=>{
  for (const tile of r.tiles) demand.get(tile).push(i);
  return {bytes:prev.results[i].total-r.fixed, calls:prev.results[i].groups};
});
const buckets = new Map(), unused = new Map(), source = new Map();
for (const t of members) {
  const [g,pos,len]=t.pack;
  if (!source.has(g)) source.set(g,readFileSync(join(dir,g+'.pack')));
  const payload = replacements.get(t) ?? source.get(g).subarray(pos,pos+len);
  if (!replacements.has(t) && payload.length!==len) throw Error('Peça truncada');
  const indices=demand.get(t), key=indices.length?indices.join(','):g;
  const store=indices.length?buckets:unused;
  if (!store.has(key)) store.set(key,{indices,parts:[],size:0});
  const block=store.get(key);
  block.parts.push({t,payload});
  block.size+=payload.length;
}
function originalGroups() {
  const prior = new Map([...prev.m.flatTiles,...prev.m.chunks,...prev.m.roofChunks].map(t=>[t.f,t.pack[0]]));
  const groups = new Map();
  for (const {parts} of [...buckets.values(),...unused.values()]) for (const p of parts) {
    const key = prior.get(p.t.f);
    if (key===undefined) return;
    if (!groups.has(key)) groups.set(key,{parts:[],indices:new Set(),size:0});
    const group = groups.get(key);
    group.parts.push(p);
    for (const i of demand.get(p.t)) group.indices.add(i);
    group.size+=p.payload.length;
  }
  return [...groups.values()];
}
function plan(max,penalty,previous) {
  const groups=previous || [];
  if (!previous) for (const block of buckets.values()) {
    let a;
    for (const p of block.parts) {
      if (!a || a.size+p.payload.length>max) {
        a={indices:new Set(block.indices),size:0,parts:[]};
        groups.push(a);
      }
      a.size+=p.payload.length;
      a.parts.push(p);
    }
  }
  const bytes=limits.map(()=>0), calls=limits.map(()=>0);
  for (const g of groups) for (const i of g.indices) { bytes[i]+=g.size; calls[i]++; }
  // S’hi afegeix marge per a les variacions de longitud dels offsets al JSON.
  let passes=0;
  while (calls.some((n,i)=>n>limits[i].calls) && ++passes<200) {
    let best;
    for (let a=0;a<groups.length;a++) for (let b=a+1;b<groups.length;b++) {
      const x=groups[a],y=groups[b];
      if (x.size+y.size>max) continue;
      let gain=0,cost=0;
      for (const i of x.indices) {
        if (y.indices.has(i)) { if(calls[i]>limits[i].calls) gain++; }
        else cost+=y.size+penalty*Math.max(0,bytes[i]+y.size-limits[i].bytes+256);
      }
      if (!gain) continue;
      for (const i of y.indices) if (!x.indices.has(i)) cost+=x.size+penalty*Math.max(0,bytes[i]+x.size-limits[i].bytes+256);
      const score=cost/gain;
      if (!best || score<best.score) best={a,b,score};
    }
    if (!best) break;
    const x=groups[best.a], y=groups.splice(best.b,1)[0];
    for (const i of x.indices) if (y.indices.has(i)) calls[i]--; else bytes[i]+=y.size;
    for (const i of y.indices) if (!x.indices.has(i)) { bytes[i]+=x.size; x.indices.add(i); }
    x.parts.push(...y.parts);
    x.size+=y.size;
  }
  const data = (previous || [...groups,...unused.values()]).map(({parts},i)=>{
    let offset=0;
    for (const {t,payload} of parts) {
      t.pack=[i,offset,payload.length];
      offset+=payload.length;
    }
    return Buffer.concat(parts.map(p=>p.payload));
  });
  const raw=Buffer.from(JSON.stringify(m)), gz=gzipSync(raw,{level:9});
  const delta=gz.length-readFileSync(join(dir,'map.json.gz')).length;
  const over=Math.max(...limits.map((l,i)=>Math.max(0,calls[i]-l.calls)*1e7+Math.max(0,bytes[i]+delta-l.bytes)));
  return {raw,gz,data,over};
}
const original = process.argv.includes("--repack") ? undefined : originalGroups();
let best = original && plan(Infinity,2000,original);
for (const max of (process.argv.includes("--repack") ? [550,640,768] : [352,415,512,640,768])) {
  const attempt=plan(max*1024,2000);
  if (!best || attempt.over<best.over) best=attempt;
  if (best.over===0) break;
}
for (const k of source.keys()) unlinkSync(join(out,k+'.pack'));
best.data.forEach((v,i)=>writeFileSync(join(out,i+'.pack'),v));
writeFileSync(join(out,'map.json'),best.raw);
writeFileSync(join(out,'map.json.gz'),best.gz);
console.log(id,best.over);
