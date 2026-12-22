import { startPack } from './start-pack.js';
import { withTracks, isTracks, tracksUrl, trackCommands } from './camins.js';
import { encodeCmds } from './flatgen.js';
export const atlasRoot = (import.meta.env?.VITE_ATLAS_URL || '/atlas').replace(/\/$/, '');
const dataVersion = typeof __DATA_V__ !== 'undefined' ? __DATA_V__ : 'dev';

async function retry(fn, signal) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw signal.reason;
    try {
      return await fn();
    } catch (error) {
      if (signal.aborted || attempt >= 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 350 * 2 ** attempt));
    }
  }
}

async function checked(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(response.status + ' ' + url);
  return response;
}

export async function inflate(buffer) {
  const bytes = new Uint8Array(buffer);
  // Alguns servidors ja hi apliquen Content-Encoding.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  if (typeof DecompressionStream === 'undefined') {
    const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
    return gunzipSync(bytes).buffer;
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// Un sol pressupost de grups comprimits per a tota la finestra, inclosos
// els veïns. Les dades acabades són immutables i sobreviuen a un canvi
// d'origen. Les peticions en curs mantenen el seu propi AbortSignal.
const pointers = new Map(), resident = new Map();
const budget = (globalThis.navigator?.deviceMemory <= 4 ? 8 : 24) * 1024 * 1024;
let total = 0;
function forget(key) {
  total -= resident.get(key)?.byteLength || 0;
  resident.delete(key);
}
function remember(key, buffer) {
  forget(key);
  resident.set(key, buffer);
  total += buffer.byteLength;
  while (total > budget) forget(resident.keys().next().value);
}

export async function openMap(id, controller = new AbortController(), request, continuous = false) {
  const { signal } = controller;
  let base = '/data/', gz;
  let initial = request ? await (request.early ?? startPack(request, id, signal, inflate)) : null;
  signal.throwIfAborted();
  if (id !== null) {
    if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)) throw new Error('Identificador de mapa invàlid');
    base = atlasRoot + '/' + id + '/';
    const early = globalThis.__atlasStart;
    if (!initial && early?.base === base) {
      delete globalThis.__atlasStart;
      initial = await early.ready;
      if (signal.aborted) throw signal.reason;
    }
    const known = continuous && pointers.get(id);
    const reuse = !initial && known && performance.now() - known.time < 90000;
    if (reuse) {
      initial = {version:known.version, meta:{...known.meta}};
    }
    const pointer = initial ?? await retry(async () =>
      (await checked(base + 'current.json', { signal, cache: 'no-cache' })).json(), signal);
    const { version } = pointer;
    if (!initial && pointer.meta?.atlas?.id === id && pointer.meta.atlas.schema === 1) initial = pointer;
    gz = pointer.gz;
    if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('Versió de mapa invàlida');
    if (initial?.meta?.atlas?.id === id && !reuse) {
      pointers.delete(id);
      pointers.set(id, {version, meta:{...initial.meta}, time:performance.now()});
      if (pointers.size > 12) pointers.delete(pointers.keys().next().value);
    }
    base += version + '/';
  }
  // El paquet antic de Portbou codificava el 100% del terme com a mar.
  // Només substituïm aquesta versió immutable, també en obrir-la com a veïna.
  const repair = base.endsWith('/ef140a5fce8f6c650c943624e12f0e294f34d9bd15cd9252d5f29beb8bc5f53e/');
  const url = name => {
    if (repair && name === 'surface.webp') return new URL('./portbou.webp', import.meta.url).href;
    return base + name + (id === null ? '?v=' + dataVersion + (name.startsWith('rails.bin') ? '-5' : '') : '');
  };
  const options = { signal, cache: id === null ? 'default' : 'force-cache' };
  let meta = initial?.meta;
  if (gz && !meta) {
    try {
      const r = await checked(url('map.json.gz'), options);
      meta = JSON.parse(new TextDecoder().decode(await inflate(await r.arrayBuffer())));
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }
  meta ??= await retry(async () => (await checked(url('map.json'), options)).json(), signal);
  if (id !== null && (meta.atlas?.schema !== 1 || meta.atlas.id !== id)) throw new Error('Paquet incompatible');
  if (id !== null) meta = withTracks(meta);

  // Una sola descàrrega compartida per les peces simultànies del mateix grup.
  // Cada worker rep una còpia independent del seu interval descomprimit.
  const groups = new Map();
  let inflateMs = 0;
  async function decompress(buffer) {
    const start = performance.now();
    const bytes = await inflate(buffer);
    inflateMs += performance.now() - start;
    return bytes;
  }
  function requestGroup(group) {
    const key = url(group + '.pack');
    const cached = resident.get(key);
    if (cached) {
      remember(key,cached);
      return Promise.resolve(cached);
    }
    if (!groups.has(group)) {
      const request = retry(async () => {
        const response = await checked(key, options);
        const data = await response.arrayBuffer();
        signal.throwIfAborted();
        remember(key,data);
        return data;
      }, signal).finally(() => groups.delete(group));
      groups.set(group, request);
    }
    return groups.get(group);
  }
  function prefetchGroup(group) {
    if (!Number.isSafeInteger(group) || group < 0 || signal.aborted || groups.has(group) ||
        resident.has(url(group + '.pack')) || groups.size >= 6) return;
    requestGroup(group).catch(() => {});
  }
  async function packed([group, start, length]) {
    signal.throwIfAborted();
    if (![group, start, length].every(n => Number.isSafeInteger(n) && n >= 0) || !length) {
      throw new Error('Interval de peça invàlid');
    }
    const buffer = await requestGroup(group);
    signal.throwIfAborted();
    if (start + length > buffer.byteLength) {
      forget(url(group + '.pack'));
      throw new Error('Grup de peces truncat');
    }
    return decompress(buffer.slice(start, start + length));
  }

  // Els camins de l'ICGC són comuns a tots els municipis. Si no arriben, el mapa es dibuixa igualment sense.
  async function tracks(name) {
    const key = tracksUrl(name);
    let data = resident.get(key);
    if (data) remember(key, data);
    else {
      if (!groups.has(key)) groups.set(key, retry(async () => {
        // Sense force-cache: durant un desplegament pot arribar l'HTML de reserva, i no s'ha de reaprofitar.
        const response = await checked(key, { signal });
        const buffer = await inflate(await response.arrayBuffer());
        remember(key, buffer);
        return buffer;
      }, signal).finally(() => groups.delete(key)));
      data = await groups.get(key);
    }
    signal.throwIfAborted();
    return trackCommands(data, name, meta);
  }

  async function binary(name, pack) {
    if (isTracks(name)) return tracks(name).catch((error) => {
      if (signal.aborted) throw error;
      console.warn('Camins', name, error);
      return encodeCmds([]).slice().buffer;
    });
    const entry = initial?.parts?.get(name);
    if (entry) {
      initial.parts.delete(name);
      const data = await entry;
      signal.throwIfAborted();
      if (data) return decompress(data);
    }
    if (pack) return packed(pack);
    return retry(async () => {
      const compressed = await fetch(url(name + '.gz'), options);
      // Un allotjament amb fallback SPA pot retornar index.html amb estat 200.
      if (compressed.ok && !compressed.headers.get('content-type')?.includes('text/html')) {
        return decompress(await compressed.arrayBuffer());
      }
      if (meta.atlas?.compact) throw new Error(compressed.status + ' ' + name);
      return (await checked(url(name), options)).arrayBuffer();
    }, signal);
  }

  const textures = initial?.textures ?? new Map();
  if (repair) textures.delete('surface.webp');
  function prefetchTexture(name) {
    if (textures.has(name) || signal.aborted) return;
    textures.set(name, checked(url(name), options).then(r => r.blob()).catch(() => null));
  }

  function bitmap(name) {
    return retry(async () => {
      const early = textures.get(name);
      textures.delete(name);
      const blob = (early && await early) || await (await checked(url(name), options)).blob();
      const image = typeof ImageBitmap !== 'undefined' && blob instanceof ImageBitmap ? blob : await createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (signal.aborted) image.close();
      signal.throwIfAborted();
      return image;
    }, signal);
  }
  return {
    id, url, meta, binary, bitmap, prefetchGroup, prefetchTexture, controller, signal,
    rasterWindow: initial?.rasterWindow,
    hasStart: name => initial?.parts?.has(name),
    get packedBytes() { return total; },
    get inflateMs() { return inflateMs; },
  };
}
