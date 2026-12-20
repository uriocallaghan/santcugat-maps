// Pages publica tot el lloc de manera atòmica. S'hi poden incloure les
// metadades amb el punter sense canviar les URL ni les versions de les peces.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const root = process.argv[2] + '/atlas/';
const json = path => JSON.parse(readFileSync(path));
const maps = json(root + 'search.json');
for (const { id } of maps) {
  assert(/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id));
  const file = root + id + '/current.json';
  const pointer = json(file);
  assert(/^[a-f0-9]{64}$/.test(pointer.version));
  const path = root + id + '/' + pointer.version + '/map.json';
  const meta = pointer.gz ? JSON.parse(gunzipSync(readFileSync(path + '.gz'))) : json(path);
  assert.equal(meta.atlas.id, id);
  assert.equal(meta.atlas.schema, 1);
  writeFileSync(file + '.tmp', JSON.stringify({ ...pointer, meta }));
  renameSync(file + '.tmp', file);
}
console.log(maps.length);
