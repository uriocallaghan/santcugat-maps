// Sonda del visor: obre el mapa en un Chrome sense finestra, hi executa codi i fa captures o mesures. Serveix per
// comparar píxel a píxel (retalls ampliats), per mesurar A/B dins d'una mateixa pàgina i per caçar errors de shader.
// Necessita un servidor de desenvolupament (npm run dev, port 5173; un altre port amb "port").
//
//   node scripts/probe.mjs '{"x":6630,"z":5215,"h":160,"w":2048,"hh":1536,"style":"maqueta","steps":[
//     {"frames":24},                                   // dibuixa n fotogrames (l'antiparpelleig convergeix)
//     {"shot":"nom","crop":[700,560,300,200],"scale":4}, // captura (retall opcional, ampliat sense suavitzar) a shots/probe/
//     {"js":"__app.shared.uAO.value = 0"},             // codi dins la pàgina (window.__app: renderer, shared, STYLES, bench…)
//     {"bench":40},                                    // ms per fotograma complet
//     {"wait":500}]}'
// Les captures d'un sol fotograma mostren el soroll de l'oclusió ambiental sense convergir: per veure el que veu
// l'usuari en repòs, cal {"frames":24} abans de {"shot"}.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'shots', 'probe') + '/';
fs.mkdirSync(OUT, { recursive: true });
const cfg = JSON.parse(process.argv[2] || '{}');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ deviceScaleFactor: cfg.dsf || 1, viewport: { width: cfg.w || 1280, height: cfg.hh || 800 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || /THREE\.WebGLProgram|ERROR:|WARNING/.test(m.text())) errors.push(m.text().slice(0, 3000)); });
page.on('pageerror', (e) => errors.push(String(e).slice(0, 2000)));
const p = new URLSearchParams();
for (const k of ['x', 'z', 'h']) if (cfg[k] != null) p.set(k, cfg[k]);
await page.goto(`http://localhost:${cfg.port || 5173}/?${p}${cfg.query ? '&' + cfg.query : ''}#${cfg.style || 'maqueta'}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
await page.waitForTimeout(500);
const res = [];
for (const s of cfg.steps || [{ shot: 'a' }]) {
  if (s.js) res.push(await page.evaluate(s.js));
  if (s.wait) await page.waitForTimeout(s.wait);
  if (s.frames) await page.evaluate((n) => window.__app.bench(n), s.frames);
  if (s.bench) res.push({ bench: +(await page.evaluate((n) => window.__app.bench(n), s.bench)).toFixed(2) });
  if (s.shot) {
    const f = OUT + s.shot + '.png';
    await page.screenshot({ path: f, type: 'png' });
    if (s.crop) {
      const [l, t, w, h] = s.crop, k = s.scale || 4;
      const b = await sharp(f).extract({ left: l, top: t, width: w, height: h }).resize(w * k, h * k, { kernel: 'nearest' }).png().toBuffer();
      fs.writeFileSync(f, b);
    }
    res.push(f);
  }
}
console.log(JSON.stringify(res, null, 1));
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n---\n'));
await browser.close();
