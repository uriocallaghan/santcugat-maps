// node scripts/atlas/prepare-first.mjs SITE ORIGINAL_JSON CACHE
// Els fitxers intermedis queden fora del lloc publicable. El resultat depèn
// del contingut del paquet i de la càmera, sense una classificació de ciutats.
import {mkdirSync,readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {viewList} from './views.mjs';

const [site,original,cache]=process.argv.slice(2).map(p=>resolve(p));
if (!cache || cache===site || cache.startsWith(site+sep)) throw Error('Cal una memòria cau externa');
const script=name=>fileURLToPath(new URL(name,import.meta.url));
const read=p=>JSON.parse(readFileSync(p));
const write=(p,obj)=>{
  writeFileSync(p+'.tmp',JSON.stringify(obj));
  renameSync(p+'.tmp',p);
};
function run(file,...args){
  const child=spawnSync(process.execPath,[script(file),...args],{stdio:'inherit'});
  if(child.status!==0)throw child.error||Error(file);
}
mkdirSync(cache,{recursive:true});
const path=name=>cache+'/'+name+'.json';
const views=viewList(process.env.ATLAS_VIEWS);
const fingerprint=createHash('sha256');
for(const file of ['window-start.mjs','views.mjs','../../src/tile-window.js'])
  fingerprint.update(readFileSync(script(file)));
const recipe=fingerprint.digest('hex');
const state=existsSync(path('cache'))?read(path('cache')):{};
const next={}, pending={}, result={};
run('start-packs.mjs',site,original,path('raw'),cache);
for(const [key,hash] of Object.entries(read(path('raw')))){
  const input=JSON.stringify([recipe,hash,views.find(v=>v.key===key)]);
  const hit=state[key];
  if(hit?.input===input && /^[a-f0-9]{16}$/.test(hit.hash) && existsSync(cache+'/start/'+hit.hash+'.bin'))
    result[key]=hit.hash;
  else pending[key]=hash;
  next[key]={input};
}
write(path('pending'),pending);
run('window-start.mjs',cache,path('pending'),cache,path('processed'));
Object.assign(result,read(path('processed')));
for(const [key,hash] of Object.entries(result))next[key].hash=hash;
write(path('index'),result);
run('publish-start.mjs',cache,path('index'),site,path('config'));
run('verify-start.mjs',site,original,path('index'),'published');
write(path('cache'),next);
console.log({total:Object.keys(result).length,processed:Object.keys(pending).length});
