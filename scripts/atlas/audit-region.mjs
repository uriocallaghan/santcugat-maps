// Cost de la selecció inicial per làmina i per pantalla. Compteu separadament la UI.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { halfH, initialCamera, tileWindow, DETAIL_SHOW } from '../../src/tile-window.js';

const [before, after, ...ids] = process.argv.slice(2);
import styles from '../../src/style-catalog.js';
const json = p => JSON.parse(readFileSync(p));
export function assess(root,id,inspect=false,override) {
  const pointer = join(root,id,'current.json');
  const {version,gz} = json(pointer);
  const dir = join(root,id,version);
  const m = override || json(join(dir,'map.json')), a = m.atlas;
  if (a.id !== id || !a.bundled) throw Error(id);
  const sizes = new Map();
  function bytes(f) {
    if (!sizes.has(f)) sizes.set(f, statSync(join(dir,f)).size);
    return sizes.get(f);
  }
  const fixed = statSync(pointer).size + bytes(gz?'map.json.gz':'map.json') + bytes('mask.webp') +
    bytes(a.crowns?'crowns.webp':'fx_r.webp') + bytes(a.surface?'surface.webp':'cover.webp');
  const results = [];
  for (const [w,h,dpr] of [[390,844,2],[320,568,2],[844,390,2],[1440,810,2]]) {
    const aspect = w/h, view = initialCamera(m,new URLSearchParams(),aspect);
    const scale = m.px/m.size, hh = halfH * view.h * scale;
    const x = view.x*scale, z = view.z*scale, pad = Math.max(48,240*scale);
    const f = a.focus;
    const crop = f && (!f.left || x-hh*aspect>=f.left+pad) && (!f.top || z-hh>=f.top+pad) &&
      (f.left+f.width===m.px || x+hh*aspect<=f.left+f.width-pad) &&
      (f.top+f.height===m.px || z+hh<=f.top+f.height-pad);
    const base = fixed + bytes(crop?'focus.webp':'fx_gb.webp');
    const threshold = Math.min(4200,Math.max(DETAIL_SHOW,.6*h*dpr/halfH));
    const layers = [...m.flatTiles.filter(t=>!t.d || view.h<threshold),...m.chunks];
    for (const st of styles) {
      const tiles = tileWindow(view,aspect,st.sun || [238,40])(layers);
      const groups = new Set(tiles.map(t=>t.pack[0]));
      let total = base, calls = 6 + groups.size;
      for (const group of groups) total += bytes(group+'.pack');
      const shader = st.mode?.glsl || '';
      if (st.contour?.[0]>0 || /elevAt|reliefShadow|heightAt/.test(shader)) {
        total += bytes(a.grid?'grid.bin.gz':'height.webp'); calls++;
      }
      if (st.lamps?.[0]>0 || /lampsAt|uLamp/.test(shader)) {
        total += bytes('lamps.webp'); calls++;
      }
      results.push({w,style:st.id,total,calls,...(inspect ? { aspect,sun:st.sun || [238,40],tiles, groups:groups.size,
        fixed:total - [...groups].reduce((n,g)=>n+bytes(g+'.pack'),0) } : {})});
    }
  }
  return {version,results,atlas:a,m,dir};
}
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
for (const id of ids.length ? ids : readdirSync(after).filter(s=>/^\d{6}$/.test(s))) {
  const a=assess(before,id), b=assess(after,id);
  const changes=b.results.map(({w,style,total,calls},i)=>({w,style,bytes:total-a.results[i].total,requests:calls-a.results[i].calls}));
  const sources=['boundary','cadastre','osm','terrain'].filter(k=>JSON.stringify(a.atlas.sources[k])!==JSON.stringify(b.atlas.sources[k]));
  const worst=changes.reduce((p,c)=>c.bytes>p.bytes?c:p);
  const maxRequests=Math.max(...changes.map(c=>c.requests));
  const golden=changes.find(c=>c.w===390 && c.style==='daurada');
  console.log(JSON.stringify({id,version:b.version,name:b.atlas.name,sources,tests:changes.length,
    worst,maxRequests,golden,regressions:changes.filter(c=>c.bytes>0 || c.requests>0).length}));
}
