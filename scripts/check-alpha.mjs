export async function exposeAlpha(page) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, options) {
      if (type === 'webgl2' && this.id === 'scene') {
        options = { ...options, alpha: true, preserveDrawingBuffer: true };
      }
      return original.call(this, type, options);
    };
  });
}

export async function readAlpha(page) {
  return page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2');
    const prev = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev);
    let transparent = 0, black = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] !== 255) transparent++;
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 6) black++;
    }
    return { alpha: gl.getContextAttributes().alpha, transparent, black: black / (w * h) };
  });
}
