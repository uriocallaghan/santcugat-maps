// Només captures del visor. Les matrius s'apliquen en RGB lineal al navegador.
import { readFile, writeFile } from 'node:fs/promises';
const out = process.argv[2] || 'data-raw/visual';
import stylesPublic from '../src/style-catalog.js';
const rows = JSON.parse(await readFile(out + '/resultats.json')).rows.filter(r => stylesPublic.some(s=>s.id===r.style));
const places = { '080193': 'Barcelona', '170329': 'Cadaqués', '170947': 'Llívia', '082055': 'Sant Cugat', '170792': 'Girona', '081141': 'Martorell' };
// Machado, Oliveira i Fernandes (2009), severitat 1.0.
const matrices = {
  Protanopia: '.152286 1.052583 -.204868 0 0 .114503 .786281 .099216 0 0 -.003882 -.048116 1.051998 0 0 0 0 0 1 0',
  Deuteranopia: '.367322 .860646 -.227968 0 0 .280085 .672501 .047413 0 0 -.011820 .042940 .968881 0 0 0 0 0 1 0',
  Tritanopia: '1.255528 -.076749 -.178779 0 0 -.078411 .930809 .147602 0 0 .004733 .691367 .303900 0 0 0 0 0 1 0',
};
for (const r of rows) if (!places[r.id] || !/^[a-z0-9-]+$/.test(r.style) || r.file !== r.id + '-' + r.style + '.png') throw Error('Captura desconeguda');
const filters = Object.keys(matrices);
const styles = [...new Set(rows.map(r => r.style))].sort();
await writeFile(out + '/index.html', `<!doctype html><html lang="ca"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Atles · Proves de lectura</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;background:#151513;color:#faf8f3;font:15px system-ui;max-width:1800px;padding:0 3vw 6vh}
header{padding:24px 0 12px}h1{font:normal clamp(30px,5vw,68px) Georgia;margin:0}p,small{color:#c6c2b6}
nav{display:flex;flex-wrap:wrap;gap:8px;position:sticky;top:0;z-index:2;background:#151513;padding:14px 0}
select{font:inherit;color:inherit;background:#302f2b;border:1px solid #605f5b;border-radius:8px;padding:10px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,268px),1fr));gap:30px 16px}
figure{margin:0;max-width:520px}figcaption{display:grid;gap:4px;padding-top:8px}img{width:100%;display:block;filter:var(--view,none);border-radius:11px}
</style><svg width="0" height="0" style="position:absolute"><defs>${filters.map(k => '<filter id="'+k+'"><feColorMatrix type="matrix" values="'+matrices[k]+'"/></filter>').join('')}</defs></svg>
<header><h1>Atles de Catalunya</h1><p>${rows.length} captures del visor · Sis municipis · 390 × 844 punts</p></header>
<nav><select aria-label="Simulació" id="vision"><option value="none">Color original</option><option value="grayscale(1)">Grisos</option>${filters.map(k=>'<option value="url(#'+k+')">'+k+'</option>').join('')}</select>
<select aria-label="Municipi" id="place"><option value="">Tots els municipis</option>${Object.entries(places).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select>
<select aria-label="Làmina" id="plate"><option value="">Totes les làmines</option>${styles.map(k=>'<option value="'+k+'">'+k.replaceAll('-', ' ')+'</option>').join('')}</select></nav>
<main>${rows.map(r=>`<figure data-id="${r.id}" data-style="${r.style}"><a href="${r.file}"><img width="390" height="844" style="height:auto" loading="lazy" src="${r.file}" alt="${r.style} a ${places[r.id]}"></a><figcaption>${places[r.id]} · ${r.style.replaceAll('-', ' ')}<small>Gris P5 / P50 / P95 · ${r.p05} / ${r.p50} / ${r.p95}</small></figcaption></figure>`).join('')}</main>
<script>document.querySelector('#vision').onchange=e=>document.body.style.setProperty('--view',e.target.value);
const town=document.querySelector('#place'),style=document.querySelector('#plate');
town.onchange=style.onchange=()=>document.querySelectorAll('figure').forEach(f=>{
  f.hidden=(town.value&&town.value!==f.dataset.id)||(style.value&&style.value!==f.dataset.style);
});</script></html>`);
