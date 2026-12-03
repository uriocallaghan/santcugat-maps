import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setEnvironmentContext, getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import handler from '../netlify/functions/valoracio.mjs';

test('dues edicions simultànies conserven les marques dels dos dispositius', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'santcugat-valoracio-'));
  const server = new BlobsServer({ directory, token: 'test' });
  const { port } = await server.start();
  t.after(async () => { await server.stop(); await rm(directory, { recursive: true, force: true }); });
  setEnvironmentContext({ apiURL: 'http://127.0.0.1:' + port, siteID: 'test', token: 'test' });
  const call = (method, body) => handler(new Request('http://localhost/api/valoracio', {
    method, body: JSON.stringify(body),
  }));
  assert.deepEqual(await (await call('PUT', { neu: 'out' })).json(), { neu: 'out' });

  // El primer dispositiu llegeix la versió antiga. El segon la canvia abans que el primer escrigui.
  const prototype = Object.getPrototypeOf(getStore('valoracio'));
  const read = prototype.get;
  let interleave = true;
  t.mock.method(prototype, 'get', async function (...args) {
    const snapshot = await read.apply(this, args);
    if (interleave) {
      interleave = false;
      assert.equal((await call('PATCH', { guix: 'fav' })).status, 200);
    }
    return snapshot;
  });
  assert.equal((await call('PATCH', { neu: null })).status, 200);
  assert.deepEqual(await (await call('GET')).json(), { guix: 'fav' });
  assert.equal((await call('PATCH', [])).status, 400);
});
