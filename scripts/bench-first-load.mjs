// node scripts/bench-first-load.mjs URL_ANTERIOR URL_NOVA '?map=...' ...
// Cada línia de sortida és una observació JSON. Les dues versions s'alternen.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';

const [before, after, ...routes] = process.argv.slice(2);
const repeats = Number(process.env.REPEATS || 5);
assert(before && after && routes.length && Number.isInteger(repeats) && repeats > 0);
const browser = await chromium.launch({channel:'chrome'});
try {
  for (let i=0; i<repeats; i++) {
    for (const route of routes) {
      for (const base of i%2 ? [after,before] : [before,after]) {
        const url = new URL(route, base);
        assert.equal(url.origin, new URL(base).origin);
        url.searchParams.set('quiet','');
        url.searchParams.set('fixres','');
        const context = await browser.newContext({
          viewport:{width:390,height:844}, deviceScaleFactor:2,
          isMobile:true, hasTouch:true, serviceWorkers:'block',
        });
        try {
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror',e=>errors.push(e.message));
          page.on('response',r=>{ if (r.status()>=400) errors.push([r.status(),r.url()]); });
          await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:90000});
          await page.waitForFunction(()=>window.__ready && document.body.classList.contains('ready'),null,{timeout:95000});
          const result = await page.evaluate(()=>{
            const resources = performance.getEntriesByType('resource');
            const data = resources.filter(e=>/\/(atlas|data|first|start)\//.test(e.name));
            const entry = resources.find(e=>/\/assets\/index-.*\.js/.test(e.name));
            const pack = data.find(e=>/\/(first|start)\//.test(e.name));
            return {
              ready:Math.round(performance.getEntriesByName('map-ready')[0].startTime),
              settled:Math.round(performance.now()),
              bytes:data.reduce((n,e)=>n+e.encodedBodySize,0), requests:data.length,
              moduleStart:entry?.responseStart, moduleEnd:entry?.responseEnd,
              packStart:pack?.responseStart, packEnd:pack?.responseEnd,
            };
          });
          console.log(JSON.stringify({i,route,base,...result,errors}));
          assert.deepEqual(errors,[]);
        } finally { await context.close(); }
      }
    }
  }
} finally { await browser.close(); }
