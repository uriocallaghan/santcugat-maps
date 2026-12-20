// Índex de construcció fora del web. El visor només rep una revisió,
// independentment del nombre de ciutats de cada origen.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,renameSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {viewList} from './views.mjs';

const [source,index,site,config] = process.argv.slice(2);
const packs=JSON.parse(readFileSync(index));
const views=viewList(process.env.ATLAS_VIEWS);
const aliases=new Map(views.map(v=>[v.key,v.id]));
const digest=createHash('sha256');
const folder=site+(process.argv.includes('--wide')?'/first/wide/':'/first/');
mkdirSync(folder+'views',{recursive:true});
for(const key of Object.keys(packs).sort()){
  const hash=packs[key];
  if(!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(key)||!/^[a-f0-9]{16}$/.test(hash))throw Error(key);
  const path=source+'/start/'+hash+'.bin';
  const bytes=readFileSync(path);
  if(createHash('sha256').update(bytes).digest('hex').slice(0,16)!==hash)throw Error(key);
  const {id,version}=JSON.parse(gunzipSync(bytes.subarray(8,8+bytes.readUInt32LE(4))));
  if(id!==(key==='home'?null:aliases.get(key)??key))throw Error(key);
  if(id && version!==JSON.parse(readFileSync(site+'/atlas/'+id+'/current.json')).version)throw Error(key);
  const dest=folder+(aliases.has(key)?'views/':'')+key+'.bin';
  copyFileSync(path,dest+'.tmp');
  renameSync(dest+'.tmp',dest);
  digest.update(key+' '+hash+'\n');
}
writeFileSync(config,JSON.stringify({revision:digest.digest('hex').slice(0,16),views}));
