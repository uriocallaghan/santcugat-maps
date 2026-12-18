// Els bits de classe del sòl no admeten interpolació ni conversió de gamma.
// Tant el worker com el camí de compatibilitat llegeixen el mateix ImageBitmap.
export function redChannel(bitmap, canvas) {
  const { width, height } = bitmap;
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const rgba = context.getImageData(0, 0, width, height).data;
    const red = new Uint8Array(width * height);
    for (let i = 0; i < red.length; i++) red[i] = rgba[i * 4];
    return red;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
