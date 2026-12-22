// Fluïdesa i salts d'imatge en un recorregut repetible. Necessita una compilació amb VITE_DEBUG=1.
//   node scripts/bench-smooth.mjs URL [desk|mobile] [fps|pops] [carpeta de captures]
// fps:  interval entre fotogrames i cost de CPU de cada tram (arrossegar, zoom, travessar municipis, repòs).
// pops: canvi d'imatge que NO explica la càmera. Reprojecta el fotograma anterior i compara miniatures.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const POP = 5; // nivells (0-255) de canvi mitjà d'un bloc de 12 × 12 miniatures
const [url, kind = 'desk', what = 'fps', out] = process.argv.slice(2);
const mobile = kind === 'mobile';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 300)); });
await page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  document.hasFocus = () => true;
  if (/nocars/.test(location.search)) localStorage.setItem('cotxes', '0');
});
const cdp = await page.context().newCDPSession(page);
await page.goto(url, { waitUntil: 'commit' });
await page.waitForFunction(() => document.body?.classList.contains('ready'), null, { timeout: 60000 });
const boot = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark').map((m) => [m.name, Math.round(m.startTime)])));
await page.waitForTimeout(2500);
await page.evaluate(([pops, POP]) => {
  window.__fcost = []; window.__ev = [];
  const S = (window.__S = { frames: [], shots: [] });
  let last = performance.now(), prev = null;
  const W = 192, H = Math.round(W * innerHeight / innerWidth);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const scene = document.getElementById('scene');
  const hh = Math.tan(13 * Math.PI / 180);
  const f = (t) => {
    const a = window.__app, tags = [...new Set(window.__ev.splice(0).filter((k) => k !== '|'))];
    const row = { t, d: t - last, cpu: window.__fcost.at(-1) ?? 0, tags, phase: S.phase };
    window.__fcost.length = 0; last = t;
    if (pops && tags.length) {
      g.drawImage(scene, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data;
      const { minE, maxN } = a.active.meta.bbox;
      const v = { e: minE + a.view.x, n: maxN - a.view.z, h: a.view.h };
      if (prev) {
        // cada píxel d'ara, on era abans (bilineal): el que queda és canvi de contingut
        const kx = (hh * v.h * innerWidth / innerHeight) * 2 / W, kz = hh * v.h * 2 / H;
        const px0 = (hh * prev.v.h * innerWidth / innerHeight) * 2 / W, pz0 = hh * prev.v.h * 2 / H;
        const B = 12, bw = Math.ceil(W / B), blocks = new Float32Array(bw * Math.ceil(H / B)), cnt = new Uint16Array(blocks.length);
        let sum = 0, n = 0;
        for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
          const e = v.e + (x + .5 - W / 2) * kx, no = v.n - (y + .5 - H / 2) * kz;
          const X = (e - prev.v.e) / px0 + W / 2 - .5, Y = (prev.v.n - no) / pz0 + H / 2 - .5;
          const i = Math.floor(X), j = Math.floor(Y);
          if (i < 0 || j < 0 || i >= W - 1 || j >= H - 1) continue;
          const u = X - i, w = Y - j; let d = 0;
          for (let k = 0; k < 3; k++) {
            const A = (q, r) => prev.px[((j + r) * W + i + q) * 4 + k];
            d += px[(y * W + x) * 4 + k] - ((A(0, 0) * (1 - u) + A(1, 0) * u) * (1 - w) + (A(0, 1) * (1 - u) + A(1, 1) * u) * w);
          }
          d /= 3; sum += Math.abs(d); n++;
          const b = Math.floor(y / B) * bw + Math.floor(x / B); blocks[b] += d; cnt[b]++;
        }
        let peak = 0; for (let b = 0; b < blocks.length; b++) if (cnt[b] > 60) peak = Math.max(peak, Math.abs(blocks[b]) / cnt[b]);
        row.mean = n ? sum / n : 0; row.peak = peak; row.h = Math.round(v.h);
        let lum = 0; for (let i = 0; i < px.length; i += 4) lum += (px[i] + px[i + 1] + px[i + 2] < 24) ? 1 : 0;
        row.black = lum / (W * H);
        if (peak > POP && S.shots.length < 60) { const u = c.toDataURL('image/png'); S.shots.push({ i: S.frames.length, before: prev.url, after: u, peak, tags, phase: S.phase }); prev = { v, px, url: u }; }
        else prev = { v, px, url: c.toDataURL('image/jpeg', .8) };
      } else prev = { v, px };
    }
    S.frames.push(row);
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}, [what === 'pops', POP]);

const W = mobile ? 390 : 1440, H = mobile ? 844 : 900;
const phase = (p) => page.evaluate((p) => { window.__S.phase = p; }, p);
const ptr = (type, x, y) => mobile
  ? cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y, id: 0 }] })
  : cdp.send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type], x, y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1 });
async function drag(dx, dy, ms) {
  const x0 = W / 2 - dx / 2, y0 = H / 2 - dy / 2;
  await ptr('down', x0, y0);
  const t0 = Date.now();
  for (let k = 0; k < 1;) { k = Math.min(1, (Date.now() - t0) / ms); await ptr('move', x0 + dx * k, y0 + dy * k); await new Promise((r) => setTimeout(r, 6)); }
  await ptr('up', x0 + dx, y0 + dy);
}
async function wheel(dir, ms, x = W * .6, y = H * .45) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dir * 26 }).catch(() => {}); await new Promise((r) => setTimeout(r, 16)); }
}
const R = mobile ? 300 : 900;
await phase('zoom-in'); await wheel(-1, 1100);
await phase('drag-near'); for (const d of [[-R, 160], [-R, -200], [R * .7, 260]]) await drag(...d, 700);
await phase('rest-near'); await page.waitForTimeout(1500);
await phase('zoom-out'); await wheel(1, 1500);
await phase('cross'); for (let k = 0; k < 8; k++) await drag(-R, k % 2 ? -200 : -120, 520); // de Sant Cugat a Barcelona
await phase('rest-far'); await page.waitForTimeout(2000);
await phase('zoom-city'); await wheel(-1, 1300); await wheel(1, 1300);
await phase('rest-end'); await page.waitForTimeout(1800);
const S = await page.evaluate(() => ({ ...window.__S, mem: performance.memory?.usedJSHeapSize, info: window.__app.renderer.info.memory, res: window.__app.renderer.domElement.width, id: window.__app.active.id, switches: performance.getEntriesByName('map-switch').length, links: performance.getEntriesByName('atlas-neighbour').length }));
await browser.close();
const q = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
console.log(JSON.stringify({ kind, what, ready: boot['map-ready'], preview: boot['map-preview'], res: S.res, heapMB: Math.round(S.mem / 1e6), ...S.info, id: S.id, switches: S.switches, links: S.links }));
for (const p of [...new Set(S.frames.map((f) => f.phase))].filter(Boolean)) {
  const F = S.frames.filter((f) => f.phase === p), d = F.map((f) => f.d), cpu = F.map((f) => f.cpu);
  const row = { p, n: F.length, fps: +(1000 * F.length / d.reduce((a, b) => a + b, 0)).toFixed(1), p95: +q(d, .95).toFixed(1), max: +Math.max(...d).toFixed(0), 'j>25': d.filter((x) => x > 25).length, 'j>50': d.filter((x) => x > 50).length, cpu50: +q(cpu, .5).toFixed(1), cpu95: +q(cpu, .95).toFixed(1), cpuMax: +Math.max(...cpu).toFixed(0) };
  if (what === 'pops') { const P = F.filter((f) => f.peak !== undefined); Object.assign(row, { mean95: +q(P.map((f) => f.mean), .95).toFixed(2), peak95: +q(P.map((f) => f.peak), .95).toFixed(1), peakMax: +Math.max(0, ...P.map((f) => f.peak)).toFixed(1), pops: P.filter((f) => f.peak > POP).length, black: +Math.max(0, ...P.map((f) => f.black)).toFixed(3) }); }
  console.log(JSON.stringify(row));
}
const slow = S.frames.map((f, i) => ({ d: Math.round(f.d), prev: S.frames[i - 1]?.tags.join(' '), cpu: Math.round(S.frames[i - 1]?.cpu ?? 0), phase: f.phase })).filter((f) => f.phase && f.d > 30).sort((a, b) => b.d - a.d).slice(0, 14);
if (what === 'fps') console.log('lents', slow.map((s) => `${s.d}ms cpu${s.cpu} [${s.phase}] ${s.prev}`).join('\n      '));
else {
  const by = {}; for (const f of S.frames) if (f.peak > POP) for (const t of f.tags) by[t] = (by[t] || 0) + 1;
  console.log('salts per etiqueta', JSON.stringify(by));
  if (out) { mkdirSync(out, { recursive: true }); S.shots.forEach((s, k) => { for (const w of ['before', 'after']) if (s[w]) writeFileSync(`${out}/${String(k).padStart(2, '0')}-${s.phase}-${w}.png`, Buffer.from(s[w].split(',')[1], 'base64')); }); console.log(S.shots.map((s, k) => `${k} ${s.phase} ${s.peak.toFixed(0)} ${s.tags.join(' ')}`).join('\n')); }
}
console.log('errors', errors.length, [...new Set(errors)].slice(0, 6));
