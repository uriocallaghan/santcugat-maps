// Mesura el mapa com un iPhone (390×844 a 3×, tàctil): temps de càrrega amb xarxa 4G simulada, bytes baixats i
// ms per fotograma a diverses vistes. Necessita `npm run dev` (o `PORT`, o `URL` per a una adreça publicada).
//   node scripts/bench-mobile.mjs [rapid]   (rapid = sense limitar la xarxa)
import { chromium } from 'playwright-core';
const base = process.env.URL || `http://localhost:${process.env.PORT || 5173}/`;
const fast = process.argv[2] === 'rapid';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 400)); });
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
if (!fast) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: (20e6 / 8), uploadThroughput: (5e6 / 8) });
let bytes = 0, firstBytes = 0;
const urls = new Map(), seen = [];
cdp.on('Network.requestWillBeSent', (e) => urls.set(e.requestId, e.request.url));
cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; seen.push([urls.get(e.requestId) || '?', e.encodedDataLength]); });
const t0 = Date.now();
await page.goto(base + '?quiet#maqueta', { waitUntil: 'load' });
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
const tFirst = Date.now() - t0; firstBytes = bytes;
if (process.env.LIST) { const by = {}; for (const [u, n] of seen) { const k = u.replace(/\?.*$/, '').replace(/.*\/(data|assets|node_modules|src)\//, '$1/').replace(/_\d+_\d+\.bin\.gz/, '_*.bin.gz').replace(/^https?:\/\/[^/]+\//, ''); by[k] = (by[k] || 0) + n; } console.log(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, n]) => k + ' ' + (n / 1e6).toFixed(2)).join('\n')); }
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
const tAll = Date.now() - t0;
await page.waitForTimeout(1500);
console.log(`primer mapa: ${(tFirst / 1000).toFixed(1)} s (${(firstBytes / 1e6).toFixed(1)} MB) · tot: ${(tAll / 1000).toFixed(1)} s (${(bytes / 1e6).toFixed(1)} MB)${fast ? '' : ' a 20 Mbps'}`);
const hasApp = await page.evaluate(() => !!window.__app);
if (hasApp) {
  for (const [x, z, h] of [[6800, 5600, 5200], [6600, 5300, 1500], [6224, 4653, 400], [6100, 5400, 180]]) {
    const r = await page.evaluate(async ([x, z, h]) => {
      const a = window.__app; Object.assign(a.view, { x, z, h }); Object.assign(a.goal, { x, z, h });
      for (let i = 0; i < 40; i++) { a.frame(); await new Promise((r) => requestAnimationFrame(r)); }
      const ms = a.bench(30), i = a.renderer.info;
      return { ms, calls: i.render.calls, tris: i.render.triangles, geo: i.memory.geometries, tex: i.memory.textures, px: a.renderer.getDrawingBufferSize(new a.THREE.Vector2()).toArray() };
    }, [x, z, h]);
    console.log(`h=${String(h).padStart(4)}: ${r.ms.toFixed(1)} ms/fotograma · ${r.calls} crides · ${(r.tris / 1e6).toFixed(2)} M triangles · ${r.px.join('×')} px`);
  }
  const mem = await page.evaluate(() => performance.memory ? (performance.memory.usedJSHeapSize / 1e6).toFixed(0) + ' MB JS' : '');
  console.log(mem);
}
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
await browser.close();
