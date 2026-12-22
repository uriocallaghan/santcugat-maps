// Quines operacions de la GPU i del fil principal hi ha darrere de cada aturada (traça de Chrome).
//   node scripts/trace-stalls.mjs URL [desk|mobile]
import { chromium } from 'playwright-core';
const [url, kind = 'desk'] = process.argv.slice(2), mobile = kind === 'mobile';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); document.hasFocus = () => true; });
await page.goto(url, { waitUntil: 'commit' });
await page.waitForFunction(() => document.body?.classList.contains('ready'), null, { timeout: 60000 });
await page.waitForTimeout(2500);
await browser.startTracing(page, { categories: ['gpu', 'gpu.angle', 'disabled-by-default-gpu.service', 'disabled-by-default-gpu.device', 'devtools.timeline', 'blink.user_timing', 'v8'] });
const cdp = await page.context().newCDPSession(page);
await page.evaluate(() => { window.__ev = []; const f = () => { const t = [...new Set(window.__ev.splice(0).filter((k) => k !== '|'))]; if (t.length) performance.mark('F ' + t.join(' ')); requestAnimationFrame(f); }; f(); });
const W = mobile ? 390 : 1440, H = mobile ? 844 : 900, sleep = (n) => new Promise((r) => setTimeout(r, n));
async function wheel(dir, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: W * .6, y: H * .45, deltaX: 0, deltaY: dir * 26 }).catch(() => {}); await sleep(16); } }
async function drag(dx, dy, ms) { await page.mouse.move(W / 2 - dx / 2, H / 2 - dy / 2); await page.mouse.down(); const t0 = Date.now(); for (let k = 0; k < 1;) { k = Math.min(1, (Date.now() - t0) / ms); await page.mouse.move(W / 2 + dx * (k - .5), H / 2 + dy * (k - .5)); await sleep(6); } await page.mouse.up(); }
const R = mobile ? 300 : 900;
await wheel(-1, 1100); for (const d of [[-R, 160], [-R, -200], [R * .7, 260]]) await drag(...d, 700);
await wheel(1, 1500); for (let k = 0; k < 5; k++) await drag(-R, k % 2 ? -200 : -120, 520);
const { traceEvents: E } = JSON.parse(await browser.stopTracing());
await browser.close();
const names = {}; for (const e of E) if (e.name === 'process_name') names[e.pid] = e.args.name; 
const t0 = Math.min(...E.filter((e) => e.name.startsWith('F ')).map((e) => e.ts));
const long = E.filter((e) => e.ph === 'X' && e.dur > 14000 && e.ts >= t0).sort((a, b) => b.dur - a.dur);
console.log(kind, 'esdeveniments > 14 ms');
for (const e of long.slice(0, 45)) console.log(((e.ts - t0) / 1000).toFixed(0).padStart(6), (e.dur / 1000).toFixed(0).padStart(5) + 'ms', names[e.pid] || e.pid, e.name, JSON.stringify(e.args).slice(0, 110));
const agg = {}; for (const e of E) if (e.ph === 'X' && e.dur && e.ts >= t0) { const k = (names[e.pid] || e.pid) + ' ' + e.name; const a = (agg[k] ??= { n: 0, ms: 0, max: 0 }); a.n++; a.ms += e.dur / 1000; a.max = Math.max(a.max, e.dur / 1000); }
console.log(Object.entries(agg).filter(([k]) => /compil|pipeline|link|upload|texture|mip|program|shader|gc/i.test(k)).sort((a, b) => b[1].ms - a[1].ms).slice(0, 16).map(([k, v]) => `${k} n${v.n} ${v.ms.toFixed(0)}ms max${v.max.toFixed(0)}`).join('\n'));
