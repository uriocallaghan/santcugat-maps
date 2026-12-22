// Simula obrir la pàgina mentre es publica: els primers cops un mòdul torna la portada amb un any de memòria cau, i el
// visor s'ha de refer sol.   node tests/publishing-browser.mjs PORT   (el d'un scripts/serve-pages.mjs en marxa)
import { createServer, request } from 'node:http'; import { chromium } from 'playwright-core';
const up = +process.argv[2]; let left = 0, which;
createServer((q, s) => { const poison = left > 0 && which.test(q.url); if (poison) left--;
  request({ port: up, host: '127.0.0.1', path: poison ? '/' : q.url, headers: q.headers }, r => { const h = { ...r.headers }; if (poison) h['cache-control'] = 'public, max-age=31536000, immutable'; s.writeHead(r.statusCode, h); r.pipe(s); }).end(); }).listen(4310, '127.0.0.1');
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'] });
for (const [name, re, n] of [['main', /assets\/main-/, 1], ['entrada', /assets\/index-.*js/, 2], ['three', /assets\/three/, 3], ['cap', /^$/, 0]]) {
  which = re; left = n; const c = await b.newContext({ viewport: { width: 900, height: 600 } }), p = await c.newPage(); let loads = 0; p.on('load', () => loads++);
  const t = Date.now(); await p.goto('http://127.0.0.1:4310/', { waitUntil: 'commit' });
  const ok = await p.waitForSelector('body.ready', { timeout: 15000 }).then(() => true, () => false), ms = Date.now() - t;
  let sw = ''; if (ok) { await p.waitForTimeout(2500); sw = await p.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) { const m = await (await caches.open(k)).match(r); if (/assets/.test(r.url)) out.push(m.headers.get('content-type').includes('html')); } return out.length + ' desats, dolents ' + out.filter(Boolean).length; }); }
  console.log(name, ok ? 'obre' : 'ESPATLLAT', ms + ' ms', 'càrregues', loads, '|', sw); await c.close(); if (!ok || / dolents [1-9]/.test(sw)) process.exitCode = 1; }
await b.close(); process.exit();
