// node scripts/atlas/capture-start.mjs SITE URL CONFIG CACHE
// Captura la mateixa càmera i llum del visor. Només s'admet retall central
// quan el centre i l'alçada es conserven en tot el rang indicat.
import {chromium} from 'playwright-core';
import {readFileSync,writeFileSync,mkdirSync,existsSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {initialCamera} from '../../src/tile-window.js';
import {cameraParams} from './views.mjs';
import sharp from 'sharp';
import assert from 'node:assert/strict';

const [site,url,config,cache]=process.argv.slice(2);
const read=file=>JSON.parse(readFileSync(file));
const boot=read(config);
const candidates=[];
for(const key of ['home',...boot.views.map(v=>'views/'+v.key),...read(site+'/atlas/search.json').map(m=>m.id)]){
  const file=site+'/first/wide/'+key+'.bin';
  const data=readFileSync(file);
  const {meta,id}=JSON.parse(gunzipSync(data.subarray(8,8+data.readUInt32LE(4))));
  const params=cameraParams(boot.views.find(v=>'views/'+v.key===key));
  const wide=initialCamera(meta,params,16/9);
  const same=aspect=>JSON.stringify(wide)===JSON.stringify(initialCamera(meta,params,aspect));
  if(!same(1.25))continue;
  if(id)params.set('map',id);
  const size=statSync(site+'/first/'+key+'.bin').size;
  if(size<400000 && data.length<750000)continue;
  const hash=createHash('sha256').update(data).update(readFileSync(site+'/index.html')).digest('hex').slice(0,16);
  candidates.push({key,params,hash,score:size+data.length*.6,desktopOnly:!same(.01)});
}
const selected=candidates.sort((a,b)=>b.score-a.score).slice(0,420);
mkdirSync(cache+'/frames',{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1,serviceWorkers:'block'});
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(kind,options){
      if(kind==='webgl2'&&this.id==='scene')options={...options,preserveDrawingBuffer:true};
      return get.call(this,kind,options);
    };
  });
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.route('https://**/*',r=>r.abort());
  let n=0;
  for(const {key,params,hash} of selected){
    const path=cache+'/frames/'+hash+'.webp';
    if(existsSync(path))continue;
    params.set('quiet','');params.set('fixres','');
    await page.goto(url+'?'+params+'#daurada',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__ready&&performance.getEntriesByName('map-converged').length);
    assert.deepEqual(errors,[]);
    const image=await page.evaluate(()=>document.querySelector('#scene').toDataURL('image/webp',.79));
    assert(image.startsWith('data:image/webp;base64,'));
    const bytes=Buffer.from(image.split(',')[1],'base64');
    const stats=await sharp(bytes).stats();
    assert(stats.channels.some(c=>c.stdev>6),key+' captura buida');
    writeFileSync(path,bytes);
    console.log(++n,selected.length,key,bytes.length);
  }
}finally{await browser.close()}
writeFileSync(cache+'/captures.json',JSON.stringify({boot,selected}));
