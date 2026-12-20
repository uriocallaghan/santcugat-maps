import {translateVertices} from './neighbours.js';
import { roofPlan } from './roof-plan.js';
import { redChannel } from './red-channel.js';
import { elevationPixels } from './elevation.js';
import { decodeTile } from './decode.js';

self.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    if (data.red) {
      const pixels = redChannel(data.buf, new OffscreenCanvas(1, 1));
      self.postMessage({ id, pixels }, [pixels.buffer]);
      return;
    }
    if (data.grid) {
      const pixels = elevationPixels(data.buf, data.grid, data.width, data.size);
      self.postMessage({ id, pixels }, [pixels.buffer]);
      return;
    }
    const start = performance.now();
    const { v, idx, flow, triangles } = await decodeTile(data, roofPlan);
    if (data.offset) translateVertices(v,data.stride,data.offset);
    // WebGL2 reserva 65535 per al reinici de primitives. No partim mai
    // una malla només per escurçar els índexs.
    const indices = v.length / data.stride <= 65535 ? new Uint16Array(idx) : idx;
    self.postMessage({ id, v, flow, triangles, idx: indices, decodeMs: performance.now() - start }, [v.buffer, indices.buffer, ...(flow ? [flow.buffer, triangles.buffer] : [])]);
  } catch (err) {
    self.postMessage({ id, err: String(err) });
  }
};
