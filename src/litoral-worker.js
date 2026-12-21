import { coastField, shoreline } from './litoral.js';

let rings;
self.onmessage = ({ data: { bytes, box } }) => {
  if (bytes) rings = shoreline(bytes);
  const pixels = coastField(rings, box);
  self.postMessage({ box, pixels }, [pixels.buffer]);
};
