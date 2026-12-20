// PRODUCTION=1 obre cada mapa de zero. Per defecte navega amb el visor instrumentat.
import { readFileSync, existsSync, appendFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { exposeAlpha, readAlpha } from './check-alpha.mjs';
import assert from 'node:assert/strict';

const [root, report] = process.argv.slice(2);
const url = process.env.URL || 'http://127.0.0.1:14250/';
const done = new Set(existsSync(report) ? readFileSync(report,'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)).filter(r => r.ok).map(r => r.version) : []);
const production = process.env.PRODUCTION === '1';
const browser = await chromium.launch({channel:'chrome'});
let boot, page, count = 0, errors = [], failed = 0;
const record = row => appendFileSync(report, JSON.stringify(row) + '\n');
try {
  for (const id of readdirSync(root).filter(x=>/^\d{6}$/.test(x)).sort()) {
    const {version,meta} = JSON.parse(readFileSync(join(root,id,'current.json')));
    if (done.has(version)) continue;
    const target = new URL('?quiet&fixres&map=' + id + '#daurada',url);
    errors = [];
    boot = null;
    try {
      if (!page || count % 25 === 0) {
        if (page) await page.context().close();
        page = await browser.newPage({ viewport:{width:390,height:844}, deviceScaleFactor:2,
          isMobile:true,hasTouch:true,serviceWorkers:'block' });
        page.on('response', r => { if (new URL(r.url()).pathname.startsWith('/first/')) boot = r; });
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => {if (m.type()==='error') errors.push(m.text().slice(0,200));});
        await exposeAlpha(page);
      }
      if (production || count % 25 === 0 || !page.url().startsWith(url)) {
        await page.goto(target.href,{waitUntil:'domcontentloaded'});
      } else {
        await page.evaluate(href=>window.__app.navigate(new URL(href),true),target.href);
      }
      await page.waitForFunction(()=>window.__ready && document.body.classList.contains('ready'));
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      if (production) {
        const urls = await page.evaluate(()=>performance.getEntriesByType('resource')
          .filter(r=>/\/(atlas|first|start)\//.test(r.name)).map(r=>r.name));
        if (boot) {
          const bytes = await boot.body();
          assert.equal(bytes.toString('ascii', 0, 4), 'MAP1');
          const header = JSON.parse(gunzipSync(bytes.subarray(8, 8+bytes.readUInt32LE(4))));
          assert.equal(header.id, id);
          assert.equal(header.version, version);
          assert(header.entries.some(([name]) => name === 'mask.webp'));
        } else {
          if (meta?.atlas?.id === id) {
            assert(urls.some(u=>u.endsWith('/'+id+'/current.json')));
            assert(!urls.some(u=>u.includes('/'+id+'/'+version+'/map.json')));
          } else assert(urls.some(u=>u.includes('/'+id+'/'+version+'/map.json')));
          assert(urls.some(u=>u.includes('/'+id+'/'+version+'/mask.webp')));
        }
        assert.equal(new Set(urls).size, urls.length);
      } else {
        const current = await page.evaluate(()=>{
          const a = window.__app.active;
          return {id:a.id,path:a.url('map.json'), failures:a.failures};
        });
        assert.equal(current.id,id);
        assert(current.path.includes(version));
        assert.equal(current.failures,0);
      }
      assert.deepEqual(errors,[]);
      const stats = await readAlpha(page);
      assert(stats.alpha && stats.transparent===0 && stats.black<.85,JSON.stringify(stats));
      record({id,version,ok:true,...stats});
    } catch (error) {
      failed++;
      record({id,version,ok:false,error:String(error).slice(0,400),errors});
      if (page) await page.context().close();
      page = null;
      if (failed >= 5) throw error;
    }
    count++;
  }
} finally { await browser.close(); }
console.log({count,failed});
assert.equal(failed,0);
