import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { viewList } from '../scripts/atlas/views.mjs';

function loader(wide, opening, saveData=false) {
  const source = readFileSync(new URL('../index.html',import.meta.url),'utf8')
    .split('<script>').map(part=>part.split('</script>')[0]).find(part=>part.includes('/* START_CONFIG */'));
  const config = {wide,opening,base:'/first',revision:'1234',views:[{id:'region-42',key:'center',x:10,z:20,h:900}]};
  const calls=[];
  const window={Image:class {},navigator:{connection:{saveData}},innerWidth:390,innerHeight:844,AbortController,ReadableStream,DecompressionStream,
    document:{querySelector:()=>({remove(){}})},location:{search:'?map=region-42',hash:''},
    URLSearchParams,performance:{getEntriesByType:()=>[{requestStart:0,responseStart:300}]},
    fetch:async (url,options)=>{calls.push([url,options]);return new Response();},
    setTimeout,clearTimeout};
  window.window=window;
  runInNewContext(source.replace('/* START_CONFIG */ null',JSON.stringify(config)),window);
  return {window,calls};
}

test('Una ciutat nova té una ruta directa sense afegir-la al visor',async()=>{
  const {window,calls}=loader();
  assert.equal(calls.length,0);
  window.__atlasModuleReady();
  await window.__mapRequest.response;
  assert.equal(calls[0][0],'/first/region-42.bin?v=1234');
  assert.equal(calls[0][1].priority,'low');
  await window.__firstPack('other_81',new URLSearchParams(),'#daurada').response;
  assert.equal(calls[1][0],'/first/other_81.bin?v=1234');
  assert.equal(calls[1][1].priority,'high');
});

test('Les càmeres lliures, les làmines alternatives i les pantalles amples usen la selecció espacial',async()=>{
  const {window,calls}=loader();
  window.__atlasModuleReady();
  const start=(q,style='')=>window.__firstPack('region-42',new URLSearchParams(q),style);
  assert.equal(start('x=10'),undefined);
  assert.equal(start('x=10&z=20&h=901'),undefined);
  assert.equal(start('','#maqueta'),undefined);
  assert.equal(window.__firstPack('../invalid',new URLSearchParams(),''),undefined);
  await start('x=10&z=20&h=900').response;
  assert.equal(calls.at(-1)[0],'/first/views/center.bin?v=1234');
  window.innerWidth=900;
  assert.equal(start(''),undefined);
});

test('La configuració de vistes rebutja rutes ambigües o coordenades incompletes',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atlas-view-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'views.json');
  const view={key:'center',id:'region-42',x:0,z:5,h:700};
  for(const bad of [[view,view],[{...view,id:'../b'}],[{...view,h:null}],[{...view,key:'home'}]]){
    writeFileSync(file,JSON.stringify(bad));
    assert.throws(()=>viewList(file));
  }
});

test('La primera vista panoràmica usa una revisió pròpia dins del marge verificat',async()=>{
  const {window,calls}=loader('abcdef0123456789');
  window.__atlasModuleReady();
  await window.__mapRequest.response;
  window.innerHeight=900;
  const start=(id,params='')=>window.__firstPack(id,new URLSearchParams(params),'#daurada');
  window.innerWidth=1440;
  await start('region-42').response;
  assert.equal(calls.at(-1)[0],'/first/wide/region-42.bin?v=abcdef0123456789');
  await start(null).response;
  assert.equal(calls.at(-1)[0],'/first/wide/home.bin?v=abcdef0123456789');
  await start('region-42','x=10&z=20&h=900').response;
  assert.equal(calls.at(-1)[0],'/first/wide/views/center.bin?v=abcdef0123456789');
  window.innerWidth=1601;
  assert.equal(start('region-42'),undefined);
  window.innerWidth=1124;
  assert.equal(start('region-42'),undefined);
});

test('La captura és opcional i es descarta quan es demana estalvi de dades',async()=>{
  const opening={frames:['region-42'],desktopFrames:[],portraitFrames:['region-42'],revision:'1234'};
  for(const saveData of [true,false]){
    const {window,calls}=loader('abcdef0123456789',opening,saveData);
    assert.equal(window.__opening?.src,saveData?undefined:'/opening/phone/region-42.webp?v=1234');
    window.__atlasModuleReady();
    await window.__mapRequest.response;
    assert.equal(calls[0][0],'/first/region-42.bin?v=1234');
  }
});
