// node scripts/bench-start.mjs http://localhost:14245/ http://localhost:14248/ 080193 082055
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const [before, after, ...ids] = process.argv.slice(2);
assert(before && after && ids.length, 'Calen dues URL i almenys un municipi');
const browser = await chromium.launch({ channel: 'chrome' });
const failures = [], results = new Map();
try {
  for (const base of [after, before, before, after]) {
    for (const id of ids) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 },
        deviceScaleFactor: Number(process.env.DPR || 2), hasTouch: true, isMobile: true, serviceWorkers: 'block' });
      page.on('pageerror', e => failures.push(e.message));
      page.on('console', m => { if (m.type() === 'error') failures.push(m.text()); });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 65,
        downloadThroughput: 2500000, uploadThroughput: 500000 });
      const query = id === 'home' ? '' : id === 'eixample' ? '&map=080193&x=10814&z=9062&h=2200' : '&map=' + encodeURIComponent(id);
      const url = new URL('?quiet&fixres' + query + '#daurada', base);
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready && document.body.classList.contains('ready'));
      const row = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource').filter(r => /\/(atlas|data|first|start)\//.test(r.name));
        if (new Set(entries.map(r => r.name)).size !== entries.length) throw Error("Petició duplicada");
        return { ms: Math.round(performance.getEntriesByName('map-ready')[0].startTime),
          bytes: entries.reduce((n, r) => n + r.encodedBodySize, 0), requests: entries.length };
      });
      console.log(JSON.stringify({ base, id, ...row }));
      assert(row.bytes > 0, 'Cal accés a les mides del mapa');
      const key = base + id;
      const prev = results.get(key) || { ms: 0 };
      results.set(key, { ...row, ms: prev.ms + row.ms / 2 });
      await page.context().close();
    }
  }
  for (const id of ids) {
    const a = results.get(before + id), b = results.get(after + id);
    console.log(id, a, b);
    if (b.bytes > a.bytes || b.requests > a.requests) failures.push({ id, a, b });
  }
} finally { await browser.close(); }
assert.deepEqual(failures, []);
