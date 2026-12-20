import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const host=process.argv[2];
const browser=await chromium.launch({channel:'chrome'});
const errors=[];
try{
const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,permissions:['clipboard-read','clipboard-write']});
page.setDefaultTimeout(15000);
page.on('pageerror',e=>{errors.push(e.message);console.log(String(e))});
page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(host))errors.push(r.url())});
page.on('console',m=>{if(m.type()==='error'&&m.text().includes('THREE.'))errors.push(m.text().slice(0,200))});
async function ready(name){
 await page.waitForFunction(n=>window.__ready&&document.title===n+' des de dalt'&&document.body.classList.contains('ready'),name);
 console.log(name,page.url());
}
const open=()=>page.click('#search-toggle');
await page.goto(host+'/?map=080193#maqueta',{waitUntil:'domcontentloaded'});
await ready('Barcelona');
assert.equal(new URL(page.url()).hash,'#daurada');
assert.equal(await page.locator('.dock-actions .plate').count(),5);
await open();
await page.click('#star-place');
await page.fill('#municipality','Terrasa');
await page.getByRole('option',{name:'Terrassa',exact:true}).click();
await ready('Terrassa');
assert.equal(new URL(page.url()).pathname,'/catalunya/terrassa');
await page.reload({waitUntil:'domcontentloaded'});await ready('Terrassa');
await open();await page.waitForSelector('#municipalities [role=option]');
assert((await page.locator('#municipalities [role=option]').first().textContent()).includes('Barcelona'));
await page.fill('#municipality','Gérone');await page.press('#municipality','Enter');await ready('Girona');
await page.goBack();await ready('Terrassa');
await page.goForward();await ready('Girona');
for(const [i,id] of ['daurada','campanya','daurada-mati','posta-de-foc'].entries()){
 await page.locator('.dock-actions .plate').nth(i+1).click();
 await page.waitForFunction(id=>location.hash==='#'+id,id);
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}
await open();await page.click('#share-place');await page.waitForSelector('#share-place:text("Copiat")');
const link=await page.evaluate(()=>navigator.clipboard.readText());
console.log(link);assert(link.includes('/catalunya/girona?x=')&&link.endsWith('#posta-de-foc'));
await page.goto(link,{waitUntil:'domcontentloaded'});await ready('Girona');
await page.goto(host+'/catalunya/barcelona',{waitUntil:'domcontentloaded'});await ready('Barcelona');
await open();assert.equal(await page.locator('#star-place').getAttribute('aria-pressed'),'true');
await page.click('#star-place');assert.equal(await page.locator('#star-place').getAttribute('aria-pressed'),'false');
assert.deepEqual(errors,[]);
}finally{await browser.close()}
