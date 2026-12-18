// Graella en centímetres → textura RGBA de cotes en decímetres.
// Mateixa interpolació i arrodoniment que la compilació del ràster.
export function elevationPixels(buffer, side, width, size, flip = true) {
  if (side < 2 || !Number.isInteger(side) || side * side * 4 !== buffer.byteLength ||
      !Number.isInteger(width) || width < 1 || width > 4096) throw Error('Graella de relleu incorrecta');
  const grid = new Float32Array(side * side);
  const deltas = new Int32Array(buffer);
  let cm = 0;
  for (let i = 0; i < grid.length; i++) {
    cm += deltas[i];
    grid[i] = cm / 100;
  }
  const channels = flip ? 4 : 3;
  const pixels = new Uint8Array(width * width * channels);
  const coord = i => Math.min(Math.max(((i + 0.5) * size / width) / (size / side) - 0.5, 0), side - 1.001);
  for (let row = 0; row < width; row++) {
    const z = coord(row), iz = Math.floor(z), tz = z - iz;
    let k = (flip ? width - 1 - row : row) * width * channels;
    for (let col = 0; col < width; col++, k += channels) {
      const x = coord(col), ix = Math.floor(x), tx = x - ix, i = iz * side + ix;
      const h = (grid[i] * (1 - tx) + grid[i + 1] * tx) * (1 - tz)
        + (grid[i + side] * (1 - tx) + grid[i + side + 1] * tx) * tz;
      const dm = Math.round(Math.min(65535, Math.max(0, h * 10)));
      pixels[k + 1] = dm >> 8;
      pixels[k + 2] = dm & 255;
      if (flip) pixels[k + 3] = 255;
    }
  }
  return pixels;
}
