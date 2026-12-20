import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { inflate, openMap } from '../src/map-data.js';
import { covers } from '../src/focus.js';
import { initialCamera, tileWindow } from '../src/tile-window.js';

test('La finestra inclou les ombres i prioritza la vista per davant del moviment', () => {
  const view = { x: 500, z: 500, h: 500 };
  const sun = [90, 45];
  const center = { x: 500, z: 500, r: 20, f: 'a' };
  const east = { x: 750, z: 500, bounds: [720, 490, 780, 510], h: 70, f: 'b' };
  const west = { x: 250, z: 500, bounds: [220, 490, 280, 510], h: 70, f: 'c' };
  const tiles = [west, center, east];
  assert.deepEqual(tileWindow(view, 1, sun)(tiles), [center, east]);
  const moving = tileWindow(view, 1, sun, { x: -150, z: 0 });
  assert.deepEqual(moving(tiles, new Set(['a'])), [east, west]);
  assert.deepEqual(tileWindow(view, 2, sun)(tiles).length, 3);
});

test("L'enquadrament inicial aplica els límits abans de triar peces", () => {
  const meta = { size: 2000, muni: [500, 500, 1500, 1500] };
  const view = initialCamera(meta, new URLSearchParams('x=0&z=0&h=100'), 2);
  assert.equal(view.h, 140);
  assert.ok(view.x > view.z && view.z > 500);
});

test('El binari és idèntic amb gzip natiu, amb el descodificador alternatiu i ja descomprimit', async t => {
  const raw = new Uint8Array([1, 2, 3, 4]);
  const gz = Uint8Array.from(gzipSync(raw)).buffer;
  assert.deepEqual(new Uint8Array(await inflate(gz)), raw);
  assert.equal(await inflate(raw.buffer), raw.buffer);
  const original = globalThis.DecompressionStream;
  t.after(() => { globalThis.DecompressionStream = original; });
  globalThis.DecompressionStream = undefined;
  assert.deepEqual(new Uint8Array(await inflate(gz)), raw);
});

test('Dues peces simultànies del mateix grup comparteixen la descàrrega i es poden transferir per separat', async t => {
  const a = gzipSync('carrer'), b = gzipSync('edifici');
  const version = 'a'.repeat(64);
  let downloads = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/atlas/test/current.json') return Response.json({ version });
    if (url.endsWith('/map.json')) return Response.json({ atlas: { schema: 1, id: 'test', compact: true, bundled: true } });
    assert.equal(url, '/atlas/test/' + version + '/0.pack');
    downloads++;
    return new Response(Buffer.concat([a, b]));
  });
  const map = await openMap('test');
  map.prefetchGroup(-1);
  map.prefetchGroup(0);
  map.prefetchGroup(0);
  assert.equal(downloads, 1);
  const [street, building] = await Promise.all([
    map.binary('a.bin', [0, 0, a.length]),
    map.binary('b.bin', [0, a.length, b.length]),
  ]);
  assert.equal(downloads, 1);
  assert.equal(new TextDecoder().decode(street.transfer()), 'carrer');
  assert.equal(new TextDecoder().decode(building), 'edifici');
  await assert.rejects(map.binary('b.bin', [0, a.length, b.length + 1]), /truncat/);
  map.controller.abort();
  await assert.rejects(map.binary('a.bin', [0, 0, a.length]), { name: 'AbortError' });
});

test("El visor recupera el binari antic si l'allotjament retorna HTML pel gzip absent", async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const name = url.split('?')[0];
    if (name === '/data/map.json') return Response.json({});
    if (name === '/data/a.bin.gz') return new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
    assert.equal(name, '/data/a.bin');
    return new Response(new Uint8Array([1, 2, 3]));
  });
  const map = await openMap(null);
  assert.deepEqual(new Uint8Array(await map.binary('a.bin')), new Uint8Array([1, 2, 3]));
});

test('La precàrrega es consumeix un sol cop i la navegació posterior revalida el punter', async t => {
  const version = 'a'.repeat(64), meta = { atlas: { schema: 1, id: 'test' } };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return Response.json(url.endsWith('/current.json') ? { version } : meta);
  });
  const base = '/atlas/test/';
  t.after(() => { delete globalThis.__atlasStart; });
  globalThis.__atlasStart = { base, ready: Promise.resolve({ version, meta }) };
  assert.deepEqual((await openMap('test')).meta, meta);
  assert.deepEqual(requests, []);
  await openMap('test');
  const expected = [base + 'current.json', base + version + '/map.json'];
  assert.deepEqual(requests, expected);
  globalThis.__atlasStart = { base, ready: Promise.resolve(null) };
  await openMap('test');
  assert.deepEqual(requests, [...expected, ...expected]);
  globalThis.__atlasStart = { base, ready: Promise.resolve({ version: '../bad', meta }) };
  await assert.rejects(openMap('test'), /invàlida/);
});

test('El marge de textura s’esgota abans de veure el resum en girar o allunyar-se', () => {
  const meta = { px: 2500, size: 10000 };
  const rect = { left: 1100, top: 1000, width: 300, height: 500 };
  const view = { x: 5000, z: 5000, h: 2800 };
  assert(covers(meta, rect, view, 390 / 844));
  assert(!covers(meta, rect, view, 844 / 390));
  assert(!covers(meta, rect, { ...view, x: 5100 }, 390 / 844));
  assert(!covers(meta, rect, { ...view, h: 3600 }, 390 / 844));
  assert(covers(meta, { left: 0, top: 0, width: 2500, height: 2500 }, view, 2));
});
