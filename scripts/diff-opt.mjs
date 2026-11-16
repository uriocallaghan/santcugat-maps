// Comprova que una optimització no canvia la imatge: dibuixa la mateixa vista amb __app.OPT[clau] = true i = false
// (sense antiparpelleig, rellotge aturat) i compara els píxels de la pantalla.
//   node scripts/diff-opt.mjs <clau> [estil,estil…]
import { chromium } from 'playwright-core';
const KEY = process.argv[2] || 'mrt';
const styles = (process.argv[3] || 'capvespre-rosa,verd-ghibli,daurada,posta-de-foc,primera-llum,campanya,ombra-collserola,alba-rosada,archviz-capvespre').split(',');
const base = process.env.URL || `http://localhost:${process.env.PORT || 5173}/`;
const views = (process.env.VIEWS || '6224,4653,300;6600,5300,1500;6800,5600,5200;6800,5600,12000').split(';').map((v) => v.split(',').map(Number));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2 });
await ctx.route('**/@vite/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript',
  body: 'export const createHotContext=()=>({accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){},data:{}});export const updateStyle=()=>{};export const removeStyle=()=>{};export const injectQuery=(u)=>u;export const ErrorOverlay=class{};' }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 600)));
page.on('console', (m) => { if (m.type() === 'error' || /ERROR/.test(m.text())) errors.push(m.text().slice(0, 1500)); });
await page.goto(base + `?notaa&quiet#${styles[0]}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
let worst = 0;
for (const st of styles) for (const [x, z, h] of views) {
  const r = await page.evaluate(async ([st, x, z, h, KEY]) => {
    const a = window.__app, gl = a.renderer.getContext();
    const i = a.STYLES.findIndex((s) => s.id === st); if (a.cur() !== i) a.applyStyle(i);
    Object.assign(a.view, { x, z, h }); Object.assign(a.goal, { x, z, h });
    for (let k = 0; k < 20; k++) { a.frame(); await new Promise((r) => requestAnimationFrame(r)); }
    a.setTime(12345); window.__nowind = true;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = (on) => { a.OPT[KEY] = on; a.setTime(12345); a.touch(); a.frame(); a.setTime(12345); a.touch(); a.frame(); const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const A = grab(true), B = grab(false); a.OPT[KEY] = true;
    let n = 0, mx = 0;
    for (let k = 0; k < A.length; k += 4) { const d = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2])); if (d) { n++; mx = Math.max(mx, d); } }
    return { n, mx, tot: A.length / 4 };
  }, [st, x, z, h, KEY]);
  worst = Math.max(worst, r.mx);
  console.log(`${st.padEnd(18)} h=${String(h).padStart(5)}  píxels diferents ${r.n} de ${r.tot} (màx ${r.mx})`);
}
console.log(worst ? `DIFERÈNCIES (màx ${worst})` : 'idèntic');
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
