// npm run qa:cat -- dist
import {preview} from 'vite';
import {spawn} from 'node:child_process';
import {resolve,join} from 'node:path';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const site=resolve(process.argv[2]||'dist');
const folder=resolve('data-raw','qa-cat',String(Date.now()));
mkdirSync(folder,{recursive:true});
console.log('Informes',folder);
async function run(...args){
  const child=spawn(process.execPath,args,{stdio:'inherit'});
  const [code]=await once(child,'close');
  if(code!==0) throw Error('Ha fallat '+args.join(' '));
}
await run('--test','tests/*.test.mjs');
const summary=join(folder,'data.json'), report=join(folder,'views.jsonl');
await run('scripts/atlas/check-catalunya.mjs',site,summary);
const server=await preview({configFile:false,build:{outDir:site},preview:{host:'127.0.0.1',port:0}});
try{
  const {port}=server.httpServer.address();
  const origin='http://127.0.0.1:'+port;
  await run('scripts/atlas/check-navigation.mjs',origin);
  await run('scripts/atlas/check-textures.mjs',origin);
  await run('scripts/atlas/check-views.mjs',site,origin,report);
  const rows=readFileSync(report,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(new Set(rows.filter(r=>r.ok).map(r=>r.id)).size,947);
  const {warnings}=JSON.parse(readFileSync(summary));
  writeFileSync(join(folder,'result.json'),JSON.stringify({checked:rows.length,warnings},null,2));
  if(warnings.length) console.warn('Avisos per revisar',warnings);
}finally{await server.close()}
