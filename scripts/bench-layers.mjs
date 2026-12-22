// Desglossa el cost d'un fotograma per capes i per resolució. Compilació amb VITE_DEBUG=1.
//   node scripts/bench-layers.mjs URL [desk|mobile] [alçada]
import { chromium } from 'playwright-core';
const [url, kind = 'desk', h = 5200] = process.argv.slice(2), mobile = kind === 'mobile';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 3 : 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
await page.goto(url + `?map=080193&x=10814&z=9062&h=${h}&fixres&nocars`, { waitUntil: 'commit' });
await page.waitForFunction(() => document.body?.classList.contains('ready') && window.__ready, null, { timeout: 60000 });
await page.waitForTimeout(800);
const r = await page.evaluate(() => {
  const a = window.__app, T = a.THREE, R = a.renderer, gl = R.getContext(), px = new Uint8Array(4);
  R.setAnimationLoop(null); a.setCarsQuiet(true);
  // cal llegir del mateix destí: si no, el navegador no espera la GPU
  const sync = () => R.readRenderTargetPixels(a.post.colorTarget, 0, 0, 1, 1, px, undefined, 1);
  // mediana de diverses mostres, perquè altres apps també fan servir la GPU
  const med = (f, n = 9) => { f(); sync(); const v = []; for (let i = 0; i < n; i++) { const t = performance.now(); f(); sync(); v.push(performance.now() - t); } return +v.sort((x, y) => x - y)[n >> 1].toFixed(1); };
  const kids = a.scene.children, flat = kids.filter((m) => m.geometry?.attributes.aLevel), build = kids.filter((m) => m.geometry?.attributes.aPosA);
  const planes = kids.filter((m) => m.geometry?.type === 'PlaneGeometry' && m.visible), ground = planes.find((m) => m.renderOrder === 1), trees = planes.find((m) => m.renderOrder === 2);
  const draw = () => { R.setRenderTarget(a.post.colorTarget); R.clear(); R.autoClear = false; R.render(a.scene, a.camera); R.autoClear = true; R.setRenderTarget(null); };
  const all = [...flat, ...build, ...planes];
  const only = (list) => { const was = all.map((m) => m.visible); all.forEach((m) => (m.visible = list.includes(m) && m.visible)); const t = med(draw); all.forEach((m, i) => (m.visible = was[i])); return t; };
  const out = { size: a.post.colorTarget.width + 'x' + a.post.colorTarget.height, buit: only([]), escena: med(draw), edificis: only(build), planes: only(flat), sol: only([ground]), arbres: only([trees]), 'planes+sol': only([...flat, ground]) };
  const tri = (l) => +(l.reduce((s, m) => s + m.geometry.index.count / 3, 0) / 1e6).toFixed(2);
  Object.assign(out, { nEd: build.length, triEd: tri(build), nPl: flat.length, triPl: tri(flat) });
  a.renderer.setPixelRatio(R.getPixelRatio() / 2); R.setSize(innerWidth, innerHeight, false); a.post.resize(); a.frame();
  Object.assign(out, { 'mitja res': { escena: med(draw), edificis: only(build), planes: only(flat), sol: only([ground]), arbres: only([trees]) } });
  out.fotogramaAmbOmbra = med(() => { a.sWin.ok = false; a.touch(); a.frame(); }); out.fotograma = med(() => { a.touch(); a.frame(); });
  return out;
});
console.log(kind, h, JSON.stringify(r));
await browser.close();
