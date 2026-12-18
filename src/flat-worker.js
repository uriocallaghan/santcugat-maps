import { decodeTile } from './decode.js';

self.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    const { v, idx } = await decodeTile(data);
    self.postMessage({ id, v, idx }, [v.buffer, idx.buffer]);
  } catch (err) {
    self.postMessage({ id, err: String(err) });
  }
};
