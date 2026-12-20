// Amb npm run dev i public/atlas preparat, executa node scripts/bench-atlas-pan.mjs.
// URL pot apuntar a una compilació instrumentada. CPU=1 força SwiftShader.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const url = new URL('/?map=170947&quiet&fixres&notaa#maqueta', process.env.URL || 'http://localhost:5173');
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: process.env.CPU === '1' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400 && /\/(atlas|first|start)\//.test(r.url())) errors.push(r.url()); });
  await page.addInitScript(() => {
    window.__nowind = true;
    // Mateixa llum, núvols i aigua per a totes dues captures.
    const gl = WebGL2RenderingContext.prototype;
    const get = gl.getUniformLocation, set = gl.uniform1f, times = new WeakSet();
    gl.getUniformLocation = function (program, name) {
      const location = get.call(this, program, name);
      if (location && name === 'uTime') times.add(location);
      return location;
    };
    gl.uniform1f = function (location, value) {
      return set.call(this, location, times.has(location) ? 10 : value);
    };
  });
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const ready = () => page.waitForFunction(() => window.__app && window.__ready, null, { timeout: 120000 });
  await ready();
  await page.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
  await page.evaluate(() => window.__app.navigate(new URL('/?map=080193#maqueta', location.href), true));
  await ready();
  const pixels = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    return sharp(await page.screenshot()).removeAlpha().raw().toBuffer();
  };
  for (const [x, z, h] of [[7100, 6500, 3800], [8500, 9000, 4100], [5300, 4900, 5200], [11978, 10103, 850]]) {
    const start = await page.evaluate(goal => {
      window.__ev = [];
      window.__ready = false;
      Object.assign(window.__app.goal, goal);
      window.__app.touch();
      return performance.now();
    }, { x, z, h });
    await ready();
    const stats = await page.evaluate(t => {
      const { active, goal, view } = window.__app;
      return {
        id: active.id, ms: Math.round(performance.now() - t), draws: window.__ev.filter(k => k === 'draw').length,
        bytes: active.bytes, failures: active.failures, atGoal: goal.x === view.x && goal.z === view.z && goal.h === view.h,
      };
    }, start);
    assert.equal(stats.id, '080193');
    assert(stats.atGoal);
    assert.equal(stats.failures, 0);
    const incremental = await pixels();
    await page.evaluate(() => { const a = window.__app; a.applyStyle(a.cur()); });
    const full = await pixels();
    let delta = 0, max = 0;
    for (let i = 0; i < full.length; i++) {
      const d = Math.abs(incremental[i] - full[i]);
      delta += d;
      max = Math.max(max, d);
    }
    const mean = delta / full.length;
    console.log({ x, z, h, ...stats, mean, max });
    assert(mean < 0.1, 'Les ombres acumulades difereixen del redibuixat complet');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
