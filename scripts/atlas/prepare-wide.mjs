// node scripts/atlas/prepare-wide.mjs SITE ORIGINAL_JSON CACHE CONFIG_MOBIL
// Genera els paquets panoràmics en una carpeta de publicació independent.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const [site, original, cache, mobile] = process.argv.slice(2).map(p => resolve(p));
if (!mobile || site === cache || cache.startsWith(site + sep)) throw Error('Cal una memòria cau externa');
const read = file => JSON.parse(readFileSync(file));
function run(script, ...args) {
  const path = fileURLToPath(new URL(script + '.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [path, ...args], { stdio: 'inherit' });
  if (child.status !== 0) throw child.error || Error(script);
}
mkdirSync(cache, { recursive: true });
const raw = cache + '/wide-raw.json', index = cache + '/wide-index.json';
const config = cache + '/wide.json';
run('start-packs', site, original, raw, cache, '--wide');
run('window-start', cache, raw, cache, index, '--wide');
run('publish-start', cache, index, site, config, '--wide');
run('verify-start', site, original, index, 'wide');
const phone = read(mobile), wide = read(config);
assert.deepEqual(phone.views, wide.views);
writeFileSync(cache + '/config-both.json', JSON.stringify({ ...phone, wide: wide.revision }));
