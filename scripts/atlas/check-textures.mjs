// node scripts/atlas/check-textures.mjs http://127.0.0.1:18502 [id ...]
// Compara byte a byte amb l'extracció RGBA original, incloses files parcials.
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const [host, ...ids] = process.argv.slice(2);
if (!ids.length) ids.push('080193', '082798', '080018', '080023');
const moduleSource = readFileSync(new URL('../../src/red-channel.js', import.meta.url), 'utf8');
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.goto(host + '/atlas/search.json');
  const results = await page.evaluate(async ({ids, moduleSource}) => {
    const {supportsRedBitmap, redChannel} = await import(URL.createObjectURL(new Blob([moduleSource], {type:'text/javascript'})));
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!await supportsRedBitmap(gl)) throw Error('R8 directe no disponible en aquest entorn de prova');
    const results = [];
    for (const id of ids) {
      const root = '/atlas/' + id + '/';
      const {meta,version} = await (await fetch(root+'current.json')).json();
      for (const name of [meta.atlas.surface ? 'surface' : 'cover', 'mask']) {
        const response = await fetch(root + version + '/' + name + '.webp');
        const bitmap = await createImageBitmap(await response.blob(), {
          imageOrientation:'flipY', colorSpaceConversion:'none', premultiplyAlpha:'none',
        });
        const {width:w, height:h} = bitmap;
        const canvas = new OffscreenCanvas(w,h);
        const ctx = canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(bitmap,0,0);
        const original = ctx.getImageData(0,0,w,h).data;
        canvas.width = canvas.height = 0;
        const texture = gl.createTexture(), buffer = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.R8,w,h);
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RED,gl.UNSIGNED_BYTE,bitmap);
        gl.bindFramebuffer(gl.FRAMEBUFFER,buffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
        const gpu = new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,gpu);
        if (gl.getError() !== gl.NO_ERROR) throw Error(id+' '+name);
        gl.deleteFramebuffer(buffer);
        gl.deleteTexture(texture);
        const cpu = redChannel(bitmap, new OffscreenCanvas(1,1));
        let changed = 0;
        for (let i=0; i<cpu.length; i++) {
          if (original[4*i] !== cpu[i] || gpu[4*i] !== cpu[i]) changed++;
        }
        results.push({id,name,w,h,changed});
      }
    }
    return results;
  }, {ids,moduleSource});
  console.table(results);
  assert(results.every(row => row.changed === 0));
} finally {
  await browser.close();
}
