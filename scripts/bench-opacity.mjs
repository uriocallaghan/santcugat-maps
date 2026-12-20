import { exposeAlpha, readAlpha } from './check-alpha.mjs';
// Prova la sortida real, inclòs el canal alfa que Chrome sol amagar al compositor.
// URL=http://127.0.0.1:14248/ node scripts/bench-opacity.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome' });
const failures = [];
try {
  for (const [view, style, flags, live] of [
    ['250030', 'daurada', ''],
    ['080193&x=10814&z=9062&h=2200', 'daurada', ''],
    ['080193&x=10814&z=9062&h=850', 'daurada', '', true],
    ['250030', 'campanya', '&notaa'],
    ['080193&x=10814&z=9062&h=2200', 'maqueta', '&notaa'],
  ]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true,
      hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
    page.on('pageerror', e => failures.push(e.message));
    page.on('console', m => { if (m.type() === 'error') failures.push(m.text()); });
    await exposeAlpha(page);
    if (live) await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    const mode = live ? '?' : '?quiet&';
    await page.goto((process.env.URL || 'http://localhost:5173/') + mode + 'fixres&map=' + view + flags + '#' + style);
    await page.waitForFunction(() => window.__ready && document.body.classList.contains('ready'));
    if (live) await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('lanes.bin')));
    for (const action of ['inici', 'zoom']) {
      if (action === 'zoom') {
        await page.mouse.move(195, 330);
        await page.mouse.wheel(0, -180);
      }
      await page.evaluate(async () => { for (let i = 0; i < 32; i++) await new Promise(requestAnimationFrame); });
      await page.waitForFunction(() => window.__ready);
      const stats = await readAlpha(page);
      console.log(view, style, flags, action, stats);
      if (!stats.alpha || stats.transparent || stats.black > .15) failures.push({ view, style, action, stats });
    }
    await page.close();
  }
} finally { await browser.close(); }
assert.deepEqual(failures, []);
