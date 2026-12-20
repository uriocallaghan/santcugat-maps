// Recorregut repetible a producció, sense dependre de les eines internes del visor.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const [before, after, id = '080193'] = process.argv.slice(2);
assert(before && after && /^\d{6}$/.test(id));
const browser = await chromium.launch({channel:'chrome', args:['--use-angle=metal','--enable-gpu']});
const errors = [];
try {
  for (const base of [after,before,before,after]) {
    const page = await browser.newPage({ viewport:{width:390,height:844}, deviceScaleFactor:2,
      isMobile:true,hasTouch:true,serviceWorkers:'block' });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype,'webdriver',{get:()=>false});
      document.hasFocus=()=>true;
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const cpu = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='TaskDuration').value;
    await page.goto(new URL('?map='+id+'&h=5200#daurada',base).href);
    await page.waitForFunction(()=>document.body.classList.contains('ready'));
    await page.waitForTimeout(1000);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(start=>{
      window.samples=[];
      let last=start;
      function frame(t) {
        window.samples.push(t-last);
        last=t;
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
      resolve();
    })));
    const initial = await cpu();
    const touch = (type,x,y) => cdp.send('Input.dispatchTouchEvent',{
      type, touchPoints:type==='touchEnd'?[]:[{x,y,id:0}],
    });
    for (const dir of [-1,1]) {
      await page.mouse.move(195,380);
      for (let k=0;k<23;k++) {
        await page.mouse.wheel(0,dir*40);
        await page.waitForTimeout(16);
      }
      for (const [dx,dy] of [[150,-260],[-155,230],[100,285],[-145,-260]]) {
        await touch('touchStart',195,380);
        for (let k=1;k<=32;k++) {
          await touch('touchMove',195+dx*k/32,380+dy*k/32);
          await page.waitForTimeout(16);
        }
        await touch('touchEnd');
      }
    }
    const ms = ((await cpu())-initial)*1000;
    const durations = await page.evaluate(()=>window.samples);
    assert(durations.length>30);
    durations.sort((a,b)=>a-b);
    const n=durations.length, total=durations.reduce((a,b)=>a+b,0);
    console.log(JSON.stringify({base,id,n,fps:1000*n/total,p95:durations[Math.floor(.95*n)],
      over25:durations.filter(t=>t>25).length/n,mainThreadMs:ms/n}));
    await page.context().close();
  }
} finally { await browser.close(); }
assert.deepEqual(errors,[]);
