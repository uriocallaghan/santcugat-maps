// Cost real (amb la GPU sincronitzada) d'un fotograma a diferents alçades i sense cada passada. Compilació amb VITE_DEBUG=1.
//   node scripts/bench-gpu.mjs URL [desk|mobile]
import { chromium } from 'playwright-core';
const [url, kind = 'desk'] = process.argv.slice(2), mobile = kind === 'mobile';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
await page.goto(url + (url.includes('?') ? '&' : '?') + 'map=080193&x=10814&z=9062&h=5200&fixres', { waitUntil: 'commit' });
await page.waitForFunction(() => document.body?.classList.contains('ready') && window.__ready, null, { timeout: 60000 });
for (const h of [5200, 2400, 1200, 500]) {
  await page.evaluate((h) => { const a = window.__app; Object.assign(a.goal, { x: 10814, z: 9062, h }); window.__ready = false; a.touch(); }, h);
  await page.waitForTimeout(400);
  await page.waitForFunction(() => window.__ready, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => {
    const a = window.__app, st = a.STYLES[a.cur()], o = {};
    const m = (k, f) => { o[k] = +f().toFixed(1); };
    a.renderer.setAnimationLoop(null);
    m('drag', () => a.bench(14, 'drag')); m('zoom', () => a.bench(14, 'zoom')); m('full', () => a.bench(14, true)); m('post', () => a.bench(14, false));
    const ao = st.ssao; st.ssao = 0; m('postNoAO', () => a.bench(14, false)); st.ssao = ao;
    a.setCarsQuiet(true); m('postNoCars', () => a.bench(14, false)); a.setCarsQuiet(false);
    const tr = a.shared.uTreeOn.value; a.shared.uTreeOn.value = 0; m('fullNoTrees', () => a.bench(14, true)); a.shared.uTreeOn.value = tr;
    a.renderer.info.autoReset = false; a.renderer.info.reset(); a.bench(1, true); o.calls = a.renderer.info.render.calls / 2; o.mtris = +(a.renderer.info.render.triangles / 2e6).toFixed(2); a.renderer.info.autoReset = true;
    o.tiles = a.active.withRoofs.length; o.res = a.renderer.domElement.width + 'x' + a.renderer.domElement.height;
    a.renderer.setAnimationLoop(a.frame);
    return o;
  });
  console.log(kind, h, JSON.stringify(r));
}
await browser.close();
