// Cost real (CPU + GPU, sincronitzat) de cada fotograma d'un zoom i d'un arrossegament, el primer cop i el segon.
// La diferència entre passades és el que no s'ha escalfat abans. Alterna les URL perquè la càrrega de la màquina les
// afecti igual. Compilació amb VITE_DEBUG=1.   node scripts/bench-steps.mjs desk|mobile URL [URL...]
import { chromium } from 'playwright-core';
const [kind, ...urls] = process.argv.slice(2), mobile = kind === 'mobile';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const med = (a, q = .5) => [...a].sort((x, y) => x - y)[Math.floor(a.length * q)];
const all = Object.fromEntries(urls.map((u) => [u, []]));
for (let round = 0; round < 2; round++) for (const url of urls) {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.goto(url + '?fixres', { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body?.classList.contains('ready') && window.__ready, null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  all[url].push(await page.evaluate(async () => {
    const a = window.__app, R = a.renderer, px = new Uint8Array(4), gl = R.getContext();
    R.setAnimationLoop(null);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const canvas = document.getElementById('scene'), rows = [];
    const pause = () => new Promise((r) => setTimeout(r, 4));
    window.__ev = [];
    const one = async (name) => {
      window.__ev.length = 0; sync();
      const t = performance.now(); a.frame(t); const c = performance.now(); sync();
      rows.push({ name, h: Math.round(a.view.h), ms: performance.now() - t, cpu: c - t, tags: [...new Set(window.__ev)].filter((k) => k !== '|' && k !== 'draw').join(' ') });
      await pause();
    };
    const wheel = (d) => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: d, clientX: innerWidth * .6, clientY: innerHeight * .45, cancelable: true }));
    for (const pass of [1, 2]) {
      for (let i = 0; i < 36; i++) { wheel(-34); await one('entra' + pass); }
      for (let i = 0; i < 30; i++) { a.goal.x += 6e-3 * a.goal.h; wheel(-.001); await one('mou' + pass); }
      for (let i = 0; i < 36; i++) { wheel(34); await one('surt' + pass); }
    }
    return rows;
  }));
  await ctx.close();
}
await browser.close();
for (const u of urls) {
  console.log(u);
  for (const n of ['entra1', 'entra2', 'mou1', 'mou2', 'surt1', 'surt2']) { const v = all[u].flat().filter((r) => r.name === n); console.log(' ', n.padEnd(7), 'mediana', med(v.map((r) => r.ms)).toFixed(1), 'p90', med(v.map((r) => r.ms), .9).toFixed(1), 'cpu', med(v.map((r) => r.cpu)).toFixed(1)); }
  console.log('  pitjors:', all[u].flat().sort((x, y) => y.ms - x.ms).slice(0, 9).map((r) => `${r.name}@${r.h} ${r.ms.toFixed(0)}ms(cpu ${r.cpu.toFixed(0)}) ${r.tags}`).join('\n           '));
}
