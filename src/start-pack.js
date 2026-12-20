// La capçalera precedeix les peces perquè es puguin descodificar en paral·lel
// amb la baixada. Cada entrada té el mateix format que en el camí convencional.
export async function startPack(request, id, signal, inflate) {
  const { controller, response } = request;
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  let timeout, reader;
  function finish() {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
  try {
    if (signal.aborted) throw signal.reason;
    const res = await response;
    if (!res?.ok || !res.body) throw Error('Sense paquet inicial');
    reader = res.body.getReader();
    let chunk = new Uint8Array(), offset = 0;
    async function read(size) {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size;) {
        if (offset === chunk.length) {
          // Limita la pausa entre fragments, no el temps total de baixada.
          timeout = setTimeout(abort, 2500);
          const { value, done } = await reader.read();
          clearTimeout(timeout);
          if (done) throw Error('Paquet inicial incomplet');
          chunk = value;
          offset = 0;
        }
        const count = Math.min(size-i, chunk.length-offset);
        bytes.set(chunk.subarray(offset,offset+count),i);
        offset += count;
        i += count;
      }
      return bytes.buffer;
    }
    const prefix = new DataView(await read(8));
    const size = prefix.getUint32(4,true);
    if (prefix.getUint32(0) !== 0x4d415031 || !size || size > 524288) throw Error('Capçalera invàlida');
    const header = JSON.parse(new TextDecoder().decode(await inflate(await read(size))));
    const { meta, version, entries } = header;
    if (header.id !== id || !meta?.chunks || !meta.flatTiles ||
        (id === null ? meta.atlas : meta.atlas?.id !== id || meta.atlas.schema !== 1 || !/^[a-f0-9]{64}$/.test(version)))
      throw Error('Municipi incompatible');
    const parts = new Map(), textures = new Map(), pending = [];
    let total = 0;
    for (const [name, length] of entries) {
      if (!Number.isSafeInteger(length) || length <= 0 || (total += length) > 25*1024*1024 ||
          parts.has(name) || textures.has(name)) throw Error('Entrada invàlida');
      const image = name.endsWith('.webp');
      (image ? textures : parts).set(name, new Promise(resolve => pending.push({ name, length, image, resolve })));
    }
    async function pump() {
      try {
        for (const part of pending) {
          const data = await read(part.length);
          if (!part.image) {
            part.resolve(data);
            continue;
          }
          const blob = new Blob([data], {type:'image/webp'});
          // Descodifica amb les mateixes opcions que map-data, en paral·lel
          // amb la descàrrega del visor. La finestra de focus depèn de la mida.
          if (request.mapController && typeof createImageBitmap === 'function' && part.name !== 'focus.webp' && part.name !== 'fx_gb.webp') {
            part.resolve(createImageBitmap(blob, {imageOrientation:'flipY', colorSpaceConversion:'none', premultiplyAlpha:'none'}).catch(() => blob));
          } else part.resolve(blob);
        }
      } catch {
        // Una interrupció no invalida les peces ja llegides. Les altres
        // tornen a la seva URL original, amb els reintents habituals.
        abort();
        for (const part of pending) part.resolve(null);
      } finally {
        reader.releaseLock();
        finish();
      }
    }
    void pump();
    return { meta, version, parts, textures, rasterWindow: header.window };
  } catch {
    abort();
    finish();
    signal.throwIfAborted();
    return null;
  }
}
