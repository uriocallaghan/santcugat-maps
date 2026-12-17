import { createRequire } from 'node:module';
import { workerData } from 'node:worker_threads';

const { port, ready } = workerData;

function reply(value) {
  port.postMessage(value);
  Atomics.store(ready, 0, 1);
  Atomics.notify(ready, 0);
}

// straight-skeleton espera un worker de navegador.
globalThis.self = globalThis;
globalThis.importScripts = () => {};
try {
  const { SkeletonBuilder } = createRequire(import.meta.url)('straight-skeleton');
  await SkeletonBuilder.init();
  port.on('message', rings => {
    try {
      reply({ roof: SkeletonBuilder.buildFromPolygon(rings) });
    } catch (error) {
      reply({ error: String(error) });
    }
  });
} catch (error) {
  reply({ initError: String(error) });
}
