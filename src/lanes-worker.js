// Treballador: llegeix lanes.bin fora del fil principal i torna les taules (transferides, sense còpia).
import { parseLanes } from './lanes-parse.js';
self.onmessage = (e) => {
  try {
    const D = parseLanes(e.data);
    const tr = [];
    for (const k in D) if (ArrayBuffer.isView(D[k])) tr.push(D[k].buffer);
    self.postMessage({ D }, [...new Set(tr)]);
  } catch (err) { self.postMessage({ err: String(err) }); }
};
