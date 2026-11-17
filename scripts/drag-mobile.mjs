// Arrossega el mapa com un iPhone (tàctil) i fa captures durant i després del gest: per veure errors de la memòria cau
// del pla en desplaçar (edificis duplicats o trencats). Necessita `npm run dev`.
//   node scripts/drag-mobile.mjs [carpeta] [paràmetres]
import { chromium } from 'playwright-core';
const out = process.argv[2] || '.';
const qs = process.argv[3] || '';
const base = process.env.URL || `http://localhost:${process.env.PORT || 5173}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)));
await page.goto(base + (qs ? '?' + qs : ''), { waitUntil: 'load' });
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/0-repos.png` });
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
let x = 200, y = 450;
await touch('touchStart', x, y);
for (let i = 0; i < 40; i++) { x -= 3; y -= 4; await touch('touchMove', x, y); await page.waitForTimeout(16); }
await page.screenshot({ path: `${out}/1-movent.png` });
for (let i = 0; i < 40; i++) { x += 5; y += 2; await touch('touchMove', x, y); await page.waitForTimeout(16); }
await page.screenshot({ path: `${out}/2-movent.png` });
await touch('touchEnd', x, y);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/3-repos.png` });
await browser.close();
