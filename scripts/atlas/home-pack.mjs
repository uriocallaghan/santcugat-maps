// Empaquetem les peces originals una sola vegada, en ordre de proximitat.
// El primer fotograma no depèn de centenars de peticions individuals.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { HOME, homeView } from '../../src/home-view.js';
import { tileWindow } from '../../src/tile-window.js';
import { covers, focusCovers } from '../../src/focus.js';
import { STYLES } from '../../src/styles.js';

export function homePacks(site) {
  const root = site + '/atlas/' + HOME.id + '/';
  if (!existsSync(root + 'current.json')) return [];
  const { version, meta } = JSON.parse(readFileSync(root + 'current.json'));
  const dir = root + version + '/';
  const view = homeView(meta.bbox);
  const base = [...meta.flatTiles.filter(t => !t.d), ...meta.chunks];
  const groups = new Map();
  function piece(tile) {
    const [group, offset, length] = tile.pack;
    if (!groups.has(group)) groups.set(group, readFileSync(dir + group + '.pack'));
    const bytes = groups.get(group).subarray(offset, offset + length);
    if (bytes.length !== length) throw Error(tile.f);
    return [tile.f, bytes];
  }
  mkdirSync(site + '/first', {recursive:true});
  return [0.48, 0.57, 1.2, 1.61, 1.78, 2.45].map((aspect, i) => {
    const tiles = new Set(STYLES.flatMap(st => tileWindow(view, aspect, st.sun)(base)));
    const parts = [...tiles].map(piece);
    const relief = focusCovers({meta}, view, aspect) ? 'focus.webp' : 'fx_gb.webp';
    const images = ['mask.webp','surface.webp','crowns.webp',relief];
    // Reutilitza els ràsters retallats només si cobreixen el visor amb marge.
    const path = site + '/first/' + (aspect > .57 ? 'wide/' : '') + HOME.id + '.bin';
    const sparse = new Map();
    let window;
    if (existsSync(path)) {
      const buf = readFileSync(path);
      let offset = 8 + buf.readUInt32LE(4);
      const old = JSON.parse(gunzipSync(buf.subarray(8, offset)));
      if (old.version === version && covers(meta, old.window, view, aspect)) {
        window = old.window;
        for (const [name, size] of old.entries) {
          if (images.includes(name)) sparse.set(name, buf.subarray(offset, offset + size));
          offset += size;
        }
      }
    }
    parts.splice(3, 0, ...images.map(name => [name, sparse.get(name) ?? readFileSync(dir + name)]));
    const entries = parts.map(([name, data]) => [name, data.length]);
    const header = gzipSync(JSON.stringify({ id: HOME.id, meta, version, window, entries }), {level:9});
    const prefix = Buffer.alloc(8);
    prefix.write('MAP1');
    prefix.writeUInt32LE(header.length,4);
    const data = Buffer.concat([prefix,header,...parts.map(([,bytes]) => bytes)]);
    const hash = createHash('sha256').update(data).digest('hex').slice(0,16);
    const name = '/first/centre-' + i + '.bin';
    writeFileSync(site + name,data);
    return [aspect, name + '?v=' + hash];
  });
}
