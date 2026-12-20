import { exposeAlpha, readAlpha } from './check-alpha.mjs';
// URL=http://localhost:5173/ node scripts/bench-visual.mjs data-raw/prova
// FULL=1 per fer totes les combinacions. Sense FULL reparteix les làmines entre sis vistes.
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
const out = process.argv[2] || 'data-raw/visual';
const places = ['080193', '170329', '170947', '082055', '170792', '081141'];
// Mateix enquadrament final per a totes les làmines de cada municipi.
const views = [[10814, 9062, 2200], [4344, 5417, 2340], [2633, 3710, 2800],
  [8800, 7700, 2600], [4318, 5228, 1700], [1400, 1200, 2450]];
const errors = [], rows = [];
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu'] });
try {
  for (const [j, id] of places.entries()) {
    if (process.env.PLACES && !process.env.PLACES.split(",").includes(id)) continue;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      deviceScaleFactor: Number(process.env.DPR || 1), serviceWorkers: 'block' });
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await exposeAlpha(page);
    await page.goto((process.env.URL || 'http://localhost:5173/') + '?quiet&fixres&map=' + id + '#daurada');
    await page.waitForFunction(() => window.__app && window.__ready);
    await page.addStyleTag({ content: 'body > *:not(canvas){display:none!important}' });
    const styles = await page.evaluate(() => __app.STYLES.map(s => s.id));
    if (styles.length !== 4) throw Error('Catàleg incomplet ' + styles.length);
    for (const [i, style] of styles.entries()) {
      if (!process.env.FULL && i !== j % styles.length) continue;
      await page.evaluate(async ([i, [x, z, h]]) => {
        const a = __app, tick = () => new Promise(requestAnimationFrame);
        a.applyStyle(i);
        window.__ready = false;
        for (const t of [0, .25, .5, .75, 1]) {
          a.setTime(10000);
          Object.assign(a.goal, { x: x - 80 * (1 - t), z: z + 40 * (1 - t), h: h * (2 - t) });
          a.touch(); await tick();
        }
      }, [i, views[j]]);
      await page.waitForFunction(() => window.__ready && Math.abs(__app.goal.h - __app.view.h) < 1);
      await page.evaluate(async () => { for (let k = 0; k < 15; k++) await new Promise(requestAnimationFrame); });
      const file = id + '-' + style + '.png';
      const stats = await readAlpha(page);
      if (!stats.alpha || stats.transparent) errors.push('Transparència inesperada ' + file);
      const png = await page.screenshot({ path: out + '/' + file });
      const pixels = await sharp(png).greyscale().raw().toBuffer();
      const hist = new Uint32Array(256);
      for (const v of pixels) hist[v]++;
      function quantile(p) {
        let n = 0;
        return hist.findIndex(x => (n += x) >= p * pixels.length);
      }
      if (quantile(.99) === quantile(.01)) errors.push('Imatge plana ' + file);
      rows.push({ id, style, file, p05: quantile(.05), p50: quantile(.5), p95: quantile(.95) });
      console.log(rows.length, file);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await writeFile(out + '/resultats.json', JSON.stringify({ rows, errors }, null, 2));
}
if (errors.length) throw Error(errors.join('\n'));
