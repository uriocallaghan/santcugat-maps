import { coastField, shoreline } from './litoral.js';

let rings;
self.onmessage = ({ data: { bytes, box, detail } }) => {
  if (bytes) rings = shoreline(bytes);
  const pixels = coastField(rings, box);
  const result = { box, pixels };
  const transfers = [pixels.buffer];
  if (detail) {
    result.detail = { box: detail, pixels: coastField(rings, detail) };
    transfers.push(result.detail.pixels.buffer);
  }
  self.postMessage(result, transfers);
};
