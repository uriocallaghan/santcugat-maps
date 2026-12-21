// node scripts/atlas/assemble-pages.mjs SITE UI [DEST]
// Els manifests de construcció queden a l'origen de treball. El navegador
// només necessita current.json, les peces versionades i la primera vista.
import {cpSync,readFileSync,writeFileSync,readdirSync,statSync,existsSync} from 'node:fs';
import {homePacks} from './home-pack.mjs';
import {constants} from 'node:fs';
import {resolve,relative,sep} from 'node:path';

const [source,ui,site=source]=process.argv.slice(2).map(p=>resolve(p));
const html=readFileSync(ui+'/index.html','utf8');
const entry=html.match(/<script[^>]+type="module"[^>]+src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
if (!entry || !statSync(ui+entry).isFile()) throw Error('Entrada ESM absent');
// Manté intacte la carpeta de treball. El visor tria surface.webp
// en lloc de cover.webp quan el punter anuncia la capa combinada.
if (site !== source) {
  if (existsSync(site) || site.startsWith(source+sep)) throw Error('Cal una destinació nova i separada');
  cpSync(source,site,{recursive:true,mode:constants.COPYFILE_FICLONE,filter(path) {
    const file = relative(source,path);
    if (file === 'start') return false; // paquets intermedis amb hash
    const match = /^atlas\/([a-z0-9_-]+)\/([a-f0-9]{64})\/cover\.webp$/.exec(file);
    if (!match) return true;
    const pointer = JSON.parse(readFileSync(source+'/atlas/'+match[1]+'/current.json'));
    return pointer.version !== match[2] || !pointer.meta?.atlas?.surface ||
      !existsSync(resolve(path,'../surface.webp'));
  }});
}
cpSync(ui,site,{recursive:true});
// Només anunciem les finestres que tenen el paquet i el relleu publicats.
const territory = resolve(site, 'territori-v2');
if (existsSync(territory)) {
  // Cobertura del sòl independent del relleu i les capçades. Mateixos
  // píxels que cat.pack, disponibles encara que la resta arribi tard.
  const country = readFileSync(resolve(territory, 'cat.pack'));
  const start = 4 + country.readUInt32LE(0);
  const layers = JSON.parse(country.subarray(4,start));
  const parts = {}, images = [];
  let offset = 0;
  for (const name of ['mask.webp', 'surface.webp']) {
    const [at, length] = layers[name];
    const image = country.subarray(start+at,start+at+length);
    if (image.length !== length) throw Error('Capa incompleta ' + name);
    parts[name] = [offset, length];
    offset += length;
    images.push(image);
  }
  const header = Buffer.from(JSON.stringify(parts)), prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(header.length);
  writeFileSync(resolve(territory, 'land.pack'), Buffer.concat([prefix, header, ...images]));
  const windows = readdirSync(territory).filter(file => /^cat-[fm]-[0-8]-[0-8]\.pack$/.test(file))
    .map(file => file.slice(0, -5)).filter(id => existsSync(resolve(territory, id + '.webp')));
  writeFileSync(site + '/index.html', html.replace('<html ', `<html data-land data-centre='${JSON.stringify(homePacks(site))}' ` + 'data-windows="' + windows.join(' ') + '" '));
}
const headers=readFileSync(new URL('./_headers',import.meta.url),'utf8');
writeFileSync(site+'/_headers',headers.trimEnd()+'\n/\n  Link: <'+entry+'>; rel=modulepreload; crossorigin; fetchpriority=high\n');
let count=0;
for(const file of readdirSync(site,{recursive:true,withFileTypes:true})){
  if(!file.isFile()||file.name==='_headers')continue;
  const path=file.parentPath+'/'+file.name;
  if(statSync(path).size>25*1024*1024)throw Error('Fitxer massa gran '+relative(site,path));
  count++;
}
if(count>20000)throw Error('Superat el pressupost de Pages. Separa atlas/ i first/ del visor estàtic.');
console.log({count,entry});
