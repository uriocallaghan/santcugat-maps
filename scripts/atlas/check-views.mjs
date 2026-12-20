// Comprova l'escena WebGL publicada, reutilitzant el visor entre municipis.
import {chromium} from 'playwright-core';
import {exposeAlpha,readAlpha} from '../check-alpha.mjs';
import {appendFileSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {slug} from '../../src/places.js';
const [site,url,report]=process.argv.slice(2);
const maps=JSON.parse(readFileSync(site+'/atlas/search.json'));
const browser=await chromium.launch({channel:'chrome'});
const failed=[];
let page,errors;
try {
  for(const [i,{id,name}] of maps.entries()){
    errors=[];
    try {
      if(!page || i%70===0){
        if(page)await page.close();
        page=await browser.newPage({viewport:{width:270,height:480},hasTouch:true,isMobile:true,serviceWorkers:'block'});
        page.setDefaultTimeout(9000);
        await exposeAlpha(page);
        page.on('pageerror',e=>errors.push(String(e)));
        page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(url))errors.push(r.url())});
        page.on('console',m=>{if(m.type()==='error'&&m.text().includes('THREE.'))errors.push(m.text().slice(0,200))});
        await page.goto(url+'/catalunya/'+slug(name)+'?quiet&fixres#daurada',{waitUntil:'domcontentloaded'});
      }else{
        await page.evaluate(({id,link})=>{
          history.pushState({map:id},'',link);
          window.dispatchEvent(new PopStateEvent('popstate',{state:{map:id}}));
        },{id,link:'/catalunya/'+slug(name)+'?quiet&fixres#daurada'});
      }
      await page.waitForFunction(name=>window.__ready&&document.title===name+' des de dalt'&&document.body.classList.contains('ready'),name);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const stats=await readAlpha(page);
      assert(stats.alpha && stats.transparent===0 && stats.black<.85,JSON.stringify(stats));
      assert.deepEqual(errors,[]);
      appendFileSync(report,JSON.stringify({id,ok:true,...stats})+'\n');
    }catch(error){
      failed.push(id);
      appendFileSync(report,JSON.stringify({id,ok:false,error:String(error),errors})+'\n');
      await page?.close();page=null;
      if(failed.length>=5)throw error;
    }
  }
}finally{await browser.close()}
console.log({checked:maps.length,failed});
assert.deepEqual(failed,[]);
