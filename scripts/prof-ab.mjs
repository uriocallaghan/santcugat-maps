// Cost de cada part del fotograma per diferència (A/B): fotograma sencer amb i sense cada passada, intercalat i amb la
// mediana de blocs. Chrome amb finestra (la GPU de debò).   node scripts/prof-ab.mjs [estil,estil…]
import { chromium } from 'playwright-core';
const styles = (process.argv[2] || 'capvespre-rosa,verd-ghibli').split(',');
const base = process.env.URL || `http://localhost:${process.env.PORT || 5173}/`;
const W = +(process.env.W || 1440), H = +(process.env.H || 900), DPR = +(process.env.DPR || 2);
const views = (process.env.VIEWS || '6600,5300,400;6600,5300,1500;6800,5600,5200;6800,5600,12000').split(';').map((v) => v.split(',').map(Number));
const browser = await chromium.launch({ channel: 'chrome', headless: !!process.env.HEADLESS, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); document.hasFocus = () => true; });
// sense el client de Vite: els desats d'altres sessions no recarreguen la pàgina enmig de la mesura
await ctx.route('**/@vite/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript',
  body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=(u)=>u;export const ErrorOverlay=class{};' }));
const page = await ctx.newPage();
page.on('crash', () => console.log('LA PÀGINA HA PETAT'));
browser.on('disconnected', () => console.log('navegador desconnectat'));
await page.goto(base + `?h=5200#${styles[0]}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
const MODE = process.env.MODE === 'post' ? false : process.env.MODE || 'drag';
const VARS = (process.env.VARS || 'info,trees,ao,post,cars').split(',');
for (const st of styles) for (const [x, z, h] of views) {
  const r = await page.evaluate(async ([st, x, z, h, VARS, MODE]) => {
    const a = window.__app;
    const i = a.STYLES.findIndex((s) => s.id === st); if (a.cur() !== i) a.applyStyle(i);
    Object.assign(a.view, { x, z, h }); Object.assign(a.goal, { x, z, h });
    for (let k = 0; k < 30; k++) { a.frame(); await new Promise((r) => requestAnimationFrame(r)); }
    const S = a.STYLES[i], M = a.post.MODES[S.mode];
    const set = {
      base: [() => {}, () => {}],
      info: [() => { M._i = M.info; M.info = false; }, () => { M.info = M._i; }],
      trees: [() => { a.shared.uTreeOn.value = 0; }, () => { a.shared.uTreeOn.value = S.tree.on; }],
      ao: [() => { S._ao = S.ssao; S.ssao = 0; }, () => { S.ssao = S._ao; }],
      post: [() => { S._m = S.mode; S.mode = 'tone'; }, () => { S.mode = S._m; }],
      cars: [() => { a.setCarsQuiet(true); }, () => { a.setCarsQuiet(false); }],
      mrt: [() => { a.OPT.mrt = false; }, () => { a.OPT.mrt = true; }],
      shadow: [() => { a.shared.uShadowStr.value = 0; }, () => { a.shared.uShadowStr.value = S.shadow; }],
    };
    const keys = ['base', ...VARS];
    const res = Object.fromEntries(keys.map((k) => [k, []]));
    for (let b = 0; b < 7; b++) for (const k of keys) { set[k][0](); a.bench(3, MODE); res[k].push(a.bench(12, MODE)); set[k][1](); }
    const med = (v) => { const s = [...v].sort((p, q) => p - q); return s[s.length >> 1]; };
    return Object.fromEntries(keys.map((k) => [k, med(res[k])]));
  }, [st, x, z, h, VARS, MODE]);
  console.log(`${st.padEnd(16)} h=${String(h).padStart(5)} total ${r.base.toFixed(1).padStart(5)} ms | ` + VARS.map((k) => `${k} ${(r.base - r[k]).toFixed(1)}`).join(' · '));
}
await browser.close();
