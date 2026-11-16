// Sessió llarga d'ús real: arrossegar i fer zoom (amb esdeveniments de ratolí de veritat) per tot el terme durant uns
// minuts, i cada tram mesura el ritme de fotogrames, el temps de CPU per fotograma i el que creix (objectes a l'escena,
// textures, programes, memòria). Serveix per veure si el mapa «cada cop va més lent».
//   node scripts/bench-session.mjs [segons=150] [estil=maqueta]    (necessita `npm run dev`; PORT, W, H, DPR opcionals)
import { chromium } from 'playwright-core';
const SECS = +(process.argv[2] || 150), STYLE = process.argv[3] || 'maqueta';
const base = process.env.URL || `http://localhost:${process.env.PORT || 5173}/`;
const W = +(process.env.W || 1440), H = +(process.env.H || 900), DPR = +(process.env.DPR || 2);
const browser = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-blink-features=AutomationControlled', '--enable-precise-memory-info'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
// com un navegador normal (amb navigator.webdriver el mapa es posa en mode captura: sense cotxes ni núvols)
await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); document.hasFocus = () => true; });
// sense el client de Vite: els desats d'altres sessions no recarreguen la pàgina enmig de la mesura
await ctx.route('**/@vite/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript',
  body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=(u)=>u;export const ErrorOverlay=class{};' }));
const page = await ctx.newPage();
page.on('crash', () => console.log('LA PÀGINA HA PETAT'));
browser.on('disconnected', () => console.log('navegador desconnectat'));
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 400)); });
await page.goto(base + `?h=5200#${STYLE}`, { waitUntil: 'load' });
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
await page.evaluate(() => {
  window.__fcost = [];
  const iv = (window.__iv = []);
  let last = performance.now();
  // per fotograma: l'interval fins a aquest i el que va fer el fotograma anterior (la GPU el paga al següent)
  window.__ev = []; window.__tags = {}; window.__long = {};
  let prevTags = '', progs = 0;
  const f = (t) => {
    const d = t - last; iv.push(d); last = t;
    const r = window.__app?.renderer, np = r?.info.programs?.length || 0;
    if (np !== progs) { window.__ev.push('compile'); progs = np; }
    const tags = [...new Set(window.__ev.splice(0).filter((k) => k !== '|'))].sort().join(' ');
    const fc = window.__fcost[window.__fcost.length - 1];
    if (fc > 30 && window.__fcost.length !== window.__fcN) (window.__cpuLong ??= []).push(fc.toFixed(0) + 'ms ' + tags);
    window.__fcN = window.__fcost.length;
    const k = prevTags || '(res)';
    const T = (window.__tags[k] ??= { n: 0, ms: 0, long: 0 });
    T.n++; T.ms += d; if (d > 25) T.long++;
    prevTags = tags;
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
});
const stats = () => page.evaluate(() => {
  const a = window.__app, iv = window.__iv.splice(0), fc = window.__fcost.splice(0);
  const q = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  let meshes = 0; a.scene.traverse((o) => { if (o.isMesh) meshes++; });
  let imeshes = 0; a.infoScene.traverse((o) => { if (o.isMesh) imeshes++; });
  let smeshes = 0; a.shadowScene.traverse((o) => { if (o.isMesh) smeshes++; });
  const i = a.renderer.info;
  return {
    n: iv.length, p50: q(iv, 0.5), p95: q(iv, 0.95), max: q(iv, 1), long: iv.filter((x) => x > 25).length,
    cpu50: q(fc, 0.5), cpu95: q(fc, 0.95), cpuMax: q(fc, 1),
    meshes, imeshes, smeshes, geo: i.memory.geometries, tex: i.memory.textures, prog: i.programs?.length,
    heap: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0, h: Math.round(a.view.h), cars: a.traffic.count,
  };
});
// recorregut: arrossegades llargues en totes direccions i zoom amunt i avall, sense parar
const cx = W / 2, cy = H / 2;
async function drag(dx, dy, steps = 40) {
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let k = 1; k <= steps; k++) { await page.mouse.move(cx + (dx * k) / steps, cy + (dy * k) / steps); await page.waitForTimeout(16); }
  await page.mouse.up();
}
async function zoom(dir, n = 25) { await page.mouse.move(cx + 80, cy - 40); for (let k = 0; k < n; k++) { await page.mouse.wheel(0, dir * 40); await page.waitForTimeout(16); } }
const plan = [
  () => zoom(-1, 30), () => drag(500, 200), () => drag(-300, 350), () => zoom(-1, 20), () => drag(600, -100), () => drag(-500, -300),
  () => zoom(1, 45), () => drag(-600, 100), () => drag(200, -400), () => zoom(-1, 30), () => drag(400, 400), () => drag(-700, 0),
  () => zoom(1, 50), () => drag(700, -300), () => zoom(-1, 15), () => drag(-200, 500), () => page.waitForTimeout(800),
];
// PLAN=zoom: només zoom amunt i avall (entre ~300 m i ~6 km)
if (process.env.PLAN === 'zoom') { plan.length = 0; plan.push(() => zoom(-1, 30), () => zoom(1, 30), () => zoom(-1, 25), () => zoom(1, 25)); }
const t0 = Date.now();
let k = 0, block = 0;
console.log('  t   fps-p50  p95   max  >25ms | cpu p50  p95   max | malles inf ombra  geo  tex prog | heap   h  cotxes');
let tb = Date.now();
while (Date.now() - t0 < SECS * 1000) {
  await plan[k++ % plan.length]();
  if (Date.now() - tb > 10000) {
    tb = Date.now(); block++;
    const s = await stats();
    console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}  ${s.p50.toFixed(1).padStart(6)} ${s.p95.toFixed(1).padStart(5)} ${s.max.toFixed(0).padStart(5)} ${String(s.long).padStart(5)} | ${s.cpu50.toFixed(1).padStart(6)} ${s.cpu95.toFixed(1).padStart(5)} ${s.cpuMax.toFixed(0).padStart(5)} | ${String(s.meshes).padStart(5)} ${String(s.imeshes).padStart(4)} ${String(s.smeshes).padStart(5)} ${String(s.geo).padStart(4)} ${String(s.tex).padStart(4)} ${String(s.prog).padStart(4)} | ${s.heap.toFixed(0).padStart(4)} ${String(s.h).padStart(5)} ${s.cars}`);
  }
}
const tags = await page.evaluate(() => window.__tags);
console.log('CPU llarg:', JSON.stringify(await page.evaluate(() => window.__cpuLong || [])));
console.log('\nqu\u00e8 va fer el fotograma anterior → interval mitjà, fotogrames >25 ms');
for (const [k, T] of Object.entries(tags).sort((a, b) => b[1].long - a[1].long).slice(0, 30)) console.log(`${(T.ms / T.n).toFixed(1).padStart(6)} ms  ${String(T.long).padStart(4)}/${String(T.n).padEnd(5)} ${k}`);
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
