// Servidor de captures: un Chrome sense finestra que fa fotos del mapa per encàrrec.
// Ús: node scripts/shot-server.mjs  (escolta a :5199; necessita `npm run dev` a :5173)
// Petició: GET /shot?style=neu&x=6400&z=5000&h=1500&w=1280&hh=800 → { file, ms, errors }
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const POOL = +process.env.POOL || 3;

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ deviceScaleFactor: 1 });
// sense el client de Vite: els desats d'altres fitxers no recarreguen la pàgina enmig d'una captura
await ctx.route('**/@vite/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript',
  body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=(u)=>u;export const ErrorOverlay=class{};' }));
const free = [];
for (let i = 0; i < POOL; i++) free.push(await ctx.newPage());
const waiting = [];
const acquire = () => (free.length ? Promise.resolve(free.pop()) : new Promise((r) => waiting.push(r)));
const release = (p) => (waiting.length ? waiting.shift()(p) : free.push(p));

async function shot(q, tries = 4) {
  const r = await shotOnce(q);
  if (r.retry && tries > 1) { await new Promise((s) => setTimeout(s, 400 + Math.random() * 600)); return shot(q, tries - 1); }
  delete r.retry;
  return r;
}
async function shotOnce(q) {
  const page = await acquire();
  const errors = [];
  const onMsg = (m) => { if (m.type() === 'error' || /THREE\.WebGLProgram|ERROR:/.test(m.text())) errors.push(m.text().slice(0, 4000)); };
  const onErr = (e) => errors.push(String(e).slice(0, 2000));
  page.on('console', onMsg);
  page.on('pageerror', onErr);
  const t0 = Date.now();
  try {
    const w = +q.get('w') || 1280, h = +q.get('hh') || 800;
    await page.setViewportSize({ width: w, height: h });
    const params = new URLSearchParams();
    for (const k of ['x', 'z', 'h']) if (q.get(k)) params.set(k, q.get(k));
    const style = q.get('style') || 'maqueta';
    await page.goto(`http://localhost:5173/?${params}&t=${Date.now()}#${style}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    await page.waitForTimeout(600);
    // força un redibuixat amb tot carregat
    await page.evaluate((id) => {
      const a = window.__app, i = a.STYLES.findIndex((s) => s.id === id);
      if (i < 0) throw new Error(`L'estil "${id}" no s'ha carregat: el fitxer té un error de sintaxi o l'id no coincideix`);
      a.applyStyle(i);
    }, style);
    await page.waitForTimeout(250);
    const file = path.join(OUT, `${style}-${q.get('x') || 'c'}-${q.get('z') || 'c'}-${q.get('h') || 'd'}-${Date.now() % 100000}.png`);
    await page.screenshot({ path: file, type: 'png' });
    // si un altre fitxer s'ha desat mentre fèiem la foto, Vite recarrega la pàgina i pot quedar un altre estil
    const ok = await page.evaluate((id) => window.__ready === true && location.hash.slice(1) === id, style).catch(() => false);
    if (!ok) return { file: null, retry: true, errors: ['la pàgina s\'ha recarregat durant la captura; es torna a provar'] };
    const frameMs = await page.evaluate(() => window.__app.bench(20));
    return { file, ms: Date.now() - t0, frameMs: +frameMs.toFixed(2), errors };
  } catch (e) {
    const retry = /navigation|context was destroyed|bench|__app|Timeout/i.test(String(e));
    return { file: null, retry, ms: Date.now() - t0, errors: [...errors, String(e).slice(0, 2000)] };
  } finally {
    page.off('console', onMsg);
    page.off('pageerror', onErr);
    release(page);
  }
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/shot') { res.writeHead(404).end(); return; }
  const r = await shot(u.searchParams);
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r));
}).listen(+process.env.PORT || 5199, () => console.log('captures a http://localhost:5199/shot?style=…'));
