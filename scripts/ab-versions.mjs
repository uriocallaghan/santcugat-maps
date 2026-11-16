// Compara dues versions servides alhora (p. ex. main a :5175 i la branca a :5173): fotogrames d'arrossegar i de zoom,
// intercalats al mateix navegador (la mateixa càrrega externa per a totes dues), mediana de blocs.
//   node scripts/ab-versions.mjs [estil,estil…]   (A=URL B=URL; per defecte A = :5175, B = :5173)
import { chromium } from 'playwright-core';
const A = process.env.A || 'http://localhost:5175/', B = process.env.B || 'http://localhost:5173/';
const styles = (process.argv[2] || 'capvespre-rosa,verd-ghibli,posta-de-foc').split(',');
const W = +(process.env.W || 1440), H = +(process.env.H || 900), DPR = +(process.env.DPR || 2);
const views = (process.env.VIEWS || '6600,5300,400;6600,5300,1500;6800,5600,5200;6800,5600,12000').split(';').map((v) => v.split(',').map(Number));
const browser = await chromium.launch({ channel: 'chrome', headless: !!process.env.HEADLESS, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); document.hasFocus = () => true; });
await ctx.route('**/@vite/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript',
  body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=(u)=>u;export const ErrorOverlay=class{};' }));
const pages = [];
for (const u of [A, B]) {
  const p = await ctx.newPage();
  await p.goto(u + `?h=5200#${styles[0]}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
  pages.push(p);
}
const MODES = (process.env.MODES || 'drag,zoom').split(',');
for (const st of styles) for (const [x, z, h] of views) {
  const res = { A: {}, B: {} };
  for (const [k, p] of [['A', pages[0]], ['B', pages[1]]]) await p.evaluate(async ([st, x, z, h]) => {
    const a = window.__app; const i = a.STYLES.findIndex((s) => s.id === st); if (a.cur() !== i) a.applyStyle(i);
    Object.assign(a.view, { x, z, h }); Object.assign(a.goal, { x, z, h });
    for (let k = 0; k < 30; k++) { a.frame(); await new Promise((r) => requestAnimationFrame(r)); }
  }, [st, x, z, h]);
  for (let b = 0; b < 7; b++) for (const m of MODES) for (const [k, p] of [['A', pages[0]], ['B', pages[1]]]) {
    await p.bringToFront();
    const ms = await p.evaluate(([m, x, z, h]) => { const a = window.__app; Object.assign(a.goal, { x, z, h }); a.bench(3, m); return a.bench(10, m); }, [m, x, z, h]);
    (res[k][m] ??= []).push(ms);
  }
  const med = (v) => { const s = [...v].sort((p, q) => p - q); return s[s.length >> 1]; };
  console.log(`${st.padEnd(16)} h=${String(h).padStart(5)} | ` + MODES.map((m) => `${m}: ${med(res.A[m]).toFixed(1)} → ${med(res.B[m]).toFixed(1)} ms (${((1 - med(res.B[m]) / med(res.A[m])) * 100).toFixed(0)}% menys)`).join(' · '));
}
await browser.close();
