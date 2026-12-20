// Els bits de classe del sòl no admeten interpolació ni conversió de gamma.
// Tant el worker com el camí de compatibilitat llegeixen el mateix ImageBitmap.
export function redChannel(bitmap, canvas) {
  const { width, height } = bitmap;
  canvas.width = width;
  canvas.height = Math.min(height, 256);
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const red = new Uint8Array(width * height);
    // Limita el llenç i cada lectura RGBA a una franja, també en el fil principal.
    for (let y = 0; y < height; y += canvas.height) {
      const rows = Math.min(canvas.height, height - y);
      context.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows);
      const rgba = context.getImageData(0, 0, width, rows).data;
      for (let i = 0, dst = y * width; i < rgba.length; i += 4) red[dst++] = rgba[i];
    }
    return red;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

// Prova una sola vegada el mateix camí ImageBitmap → R8 que utilitza Three.
// Un format acceptat pel driver no garanteix que conservi els bits i l'orientació.
export async function supportsRedBitmap(gl) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray([
      3, 5, 7, 255, 158, 78, 89, 255,
    ]), 1, 2), { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const texture = gl.createTexture(), buffer = gl.createFramebuffer();
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    try {
      if (!texture || !buffer) return false;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, 1, 2);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RED, gl.UNSIGNED_BYTE, bitmap);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
      const bytes = new Uint8Array(8);
      gl.readPixels(0, 0, 1, 2, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      return bytes[0] === 158 && bytes[4] === 3;
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.bindTexture(gl.TEXTURE_2D, bound);
      gl.deleteFramebuffer(buffer);
      gl.deleteTexture(texture);
    }
  } catch {
    return false;
  } finally {
    bitmap?.close();
  }
}
