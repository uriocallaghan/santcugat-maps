// Serveix el visor com Cloudflare Pages, amb una compilació nova al damunt del lloc muntat i xarxa simulada.
//   node scripts/serve-pages.mjs PORT UI [SITE=dist]      LAT=40 (ms per petició) MBPS=60 (amplada compartida)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const [port, ui, site = 'dist'] = process.argv.slice(2);
const roots = [resolve(ui), resolve(site)];
const lat = +(process.env.LAT ?? 40), mbps = +(process.env.MBPS ?? 60);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
// els atributs de l'HTML (finestres i paquets de la portada) els posa assemble-pages: s'agafen del lloc muntat
const attrs = readFileSync(roots[1] + '/index.html', 'utf8').match(/<html ([\s\S]*?)lang=/)[1];
const page = gzipSync(readFileSync(roots[0] + '/index.html', 'utf8').replace(/<html [\s\S]*?lang=/, () => '<html ' + attrs + 'lang='));
let free = 0; // quan queda lliure la línia compartida
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path === '/' ? null : roots.map((r) => resolve(r + path)).find((f, i) => f.startsWith(roots[i] + sep) && existsSync(f) && statSync(f).isFile());
  const type = file ? TYPES[extname(file)] || 'application/octet-stream' : TYPES['.html'];
  let body = file ? readFileSync(file) : page, gz = !file;
  if (file && /javascript|json|css/.test(type)) { body = gzipSync(body, { level: 5 }); gz = true; }
  const now = Date.now();
  free = Math.max(now + lat, free) + (body.length * 8) / (mbps * 1000);
  setTimeout(() => {
    res.writeHead(200, { 'content-type': type, 'content-length': body.length, ...(gz ? { 'content-encoding': 'gzip' } : {}),
      'cache-control': /^\/(assets|atlas\/.*\/[a-f0-9]{64})\//.test(path) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' });
    res.end(body);
  }, free - now);
}).listen(+port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
