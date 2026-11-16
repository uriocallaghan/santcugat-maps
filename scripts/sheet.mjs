// Full de contactes: node scripts/sheet.mjs sortida.png col img1.png img2.png …
import sharp from 'sharp';
const [out, colsArg, ...files] = process.argv.slice(2);
const cols = +colsArg || 3, W = 640, H = 400;
const rows = Math.ceil(files.length / cols);
const tiles = await Promise.all(files.map((f) => sharp(f).resize(W, H).toBuffer()));
await sharp({ create: { width: W * cols, height: H * rows, channels: 3, background: '#ffffff' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % cols) * W, top: Math.floor(i / cols) * H })))
  .png().toFile(out);
console.log(out);
