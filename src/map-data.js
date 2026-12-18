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

export async function openMap(id, controller = new AbortController()) {
  const { signal } = controller;
  let base = '/data/';
  if (id !== null) {
    if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)) throw new Error('Identificador de mapa invàlid');
    base = atlasRoot + '/' + id + '/';
    const { version } = await retry(async () =>
      (await checked(base + 'current.json', { signal, cache: 'no-cache' })).json(), signal);
    if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('Versió de mapa invàlida');
    base += version + '/';
  }
  const url = name => base + name + (id === null ? '?v=' + dataVersion + (name.startsWith('rails.bin') ? '-5' : '') : '');
  const options = { signal, cache: id === null ? 'default' : 'force-cache' };
  const meta = await retry(async () => (await checked(url('map.json'), options)).json(), signal);
  if (id !== null && (meta.atlas?.schema !== 1 || meta.atlas.id !== id)) throw new Error('Paquet incompatible');

  // Una sola descàrrega compartida per les peces simultànies del mateix grup.
  // Cada worker rep una còpia independent del seu interval descomprimit.
  const groups = new Map();
  const resident = new Map();
  let total = 0, inflateMs = 0;
  async function decompress(buffer) {
    const start = performance.now();
    const bytes = await inflate(buffer);
    inflateMs += performance.now() - start;
    return bytes;
  }
  const budget = (globalThis.navigator?.deviceMemory <= 4 ? 4 : 12) * 1024 * 1024;

  function remember(group, bytes) {
    if (resident.has(group)) resident.delete(group);
    else total += bytes;
    resident.set(group, bytes);
    while (total > budget && resident.size > 1) {
      const oldest = resident.keys().next().value;
      total -= resident.get(oldest);
      resident.delete(oldest);
      groups.delete(oldest);
    }
  }
  async function packed([group, start, length]) {
    signal.throwIfAborted();
    if (![group, start, length].every(n => Number.isSafeInteger(n) && n >= 0) || !length) {
      throw new Error('Interval de peça invàlid');
    }
    if (!groups.has(group)) {
      const request = retry(async () => {
        const response = await checked(url(group + '.pack'), options);
        return response.arrayBuffer();
      }, signal).catch(error => {
        groups.delete(group);
        throw error;
      });
      groups.set(group, request);
    }
    const buffer = await groups.get(group);
    signal.throwIfAborted();
    if (start + length > buffer.byteLength) {
      total -= resident.get(group) || 0;
      resident.delete(group);
      groups.delete(group);
      throw new Error('Grup de peces truncat');
    }
    remember(group, buffer.byteLength);
    return decompress(buffer.slice(start, start + length));
  }

  function binary(name, pack) {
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

  function bitmap(name) {
    return retry(async () => {
      const blob = await (await checked(url(name), options)).blob();
      const image = await createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (signal.aborted) image.close();
      signal.throwIfAborted();
      return image;
    }, signal);
  }
  return {
    id, url, meta, binary, bitmap, controller, signal,
    get packedBytes() { return total; },
    get inflateMs() { return inflateMs; },
  };
}
