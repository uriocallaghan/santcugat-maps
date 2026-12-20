import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { openMap } from '../src/map-data.js';

const version = 'a'.repeat(64), id = '082055';
const base = '/atlas/' + id + '/';
const meta = { atlas: { id, schema: 1, name: 'Sant Cugat del Vallès' } };

for (const mode of ['gzip','decoded','fallback','legacy']) {
  test('Lectura del mapa en mode ' + mode, async t => {
    const files = [];
    t.mock.method(globalThis, 'fetch', async url => {
      const file = url.split('/').pop();
      files.push(file);
      if (file === 'current.json') return Response.json({ version, gz: mode !== 'legacy' });
      assert(url.startsWith(base + version + '/'));
      if (file === 'map.json.gz') {
        if (mode === 'fallback') return new Response('incorrecte');
        if (mode === 'gzip') return new Response(gzipSync(JSON.stringify(meta)));
      }
      return Response.json(meta);
    });
    const map = await openMap(id);
    assert.deepEqual(map.meta, meta);
    assert.deepEqual(files, ['current.json', ...(mode === 'legacy' ? [] : ['map.json.gz']),
      ...(['legacy','fallback'].includes(mode) ? ['map.json'] : [])]);
  });
}

test('Reutilitza les dades de la primera vista sense repetir peticions', async t => {
  const blob = new Blob(['a']);
  globalThis.__atlasStart = {base, ready: Promise.resolve({version,meta,textures:new Map([['mask.webp',Promise.resolve(blob)]])})};
  globalThis.createImageBitmap = async data => data;
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.__atlasStart; });
  const calls = t.mock.method(globalThis,'fetch',async () => new Response('b'));
  const map = await openMap(id);
  assert.equal(await map.bitmap('mask.webp'),blob);
  assert.equal(calls.mock.callCount(),0);
  assert.equal(globalThis.__atlasStart,undefined);
  assert.equal(await (await map.bitmap('mask.webp')).text(),'b');
  assert.equal(calls.mock.callCount(),1);
});

function boot({ truncate = false, wrong = false } = {}) {
  const payload = gzipSync('triangles');
  const header = gzipSync(JSON.stringify({
    id: wrong ? '080193' : id, version, meta: { ...meta, chunks: [], flatTiles: [] },
    entries: [['a.bin', payload.length], ['mask.webp', 3]],
  }));
  const prefix = Buffer.alloc(8);
  prefix.write('MAP1');
  prefix.writeUInt32LE(header.length, 4);
  const data = Buffer.concat([prefix, header, payload, Buffer.from(truncate ? 'im' : 'img')]);
  const response = new Response(new ReadableStream({
    start(stream) {
      for (let i = 0; i < data.length; i += 3) stream.enqueue(data.subarray(i, i+3));
      stream.close();
    },
  }));
  return { controller: new AbortController(), response };
}

for (const truncate of [true, false]) {
  test('Paquet inicial fragmentat' + (truncate ? ' i tallat' : ''), async t => {
    const calls = t.mock.method(globalThis, 'fetch', async () => new Response('fallback'));
    globalThis.createImageBitmap = async data => data;
    t.after(() => { delete globalThis.createImageBitmap; });
    const map = await openMap(id, undefined, boot({ truncate }));
    assert.equal(new TextDecoder().decode(await map.binary('a.bin')), 'triangles');
    assert.equal(await (await map.bitmap('mask.webp')).text(), truncate ? 'fallback' : 'img');
    assert.equal(calls.mock.callCount(), truncate ? 1 : 0);
    if (truncate) assert.equal(calls.mock.calls[0].arguments[0], base + version + '/mask.webp');
  });
}

test('Un paquet d’un altre municipi no substitueix les dades originals', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async url =>
    Response.json(url.endsWith('current.json') ? { version } : meta));
  assert.deepEqual((await openMap(id, undefined, boot({ wrong: true }))).meta, meta);
  assert.equal(calls.mock.callCount(), 2);
});

test('El punter amb metadades evita la segona consulta fins i tot en navegar', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ version, gz: true, meta }));
  const map = await openMap(id);
  assert.deepEqual(map.meta, meta);
  assert.equal(map.url('mask.webp'), base + version + '/mask.webp');
  assert.equal(calls.mock.callCount(), 1);
});

test('Ignora metadades alienes al municipi indicat pel punter', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('current.json')
    ? { version, meta: { atlas: { id: '080193', schema: 1 } } } : meta));
  assert.deepEqual((await openMap(id)).meta, meta);
  assert.equal(calls.mock.callCount(), 2);
});
