import * as THREE from 'three';
import CoastWorker from './litoral-worker.js?worker&inline';
import coastURL from './litoral.bin?url';
import { inflate } from './map-data.js';
import bands from './litoral-bands.json' with { type: 'json' };

// L'índex, per franges UTM de 5 km, evita carregar el perfil a l'interior.
function nearCoast(e, n, r) {
  for (let i = Math.floor((n - r) / 5000); i <= Math.floor((n + r) / 5000); i++) {
    const band = bands[i];
    if (band && e + r >= band[0] && e - r <= band[1]) return true;
  }
  return false;
}

// Només una comanda en curs. En canviar de municipi la textura continua
// en coordenades UTM, inclosos els píxels que encara no tenen veí carregat.
export function createShore(shared, mobile, redraw) {
  const width = mobile ? 896 : 1280;
  let worker,
    pending = false,
    box,
    texture,
    retry = 0;
  const fail = () => {
    worker?.terminate();
    worker = null;
    pending = false;
    retry = performance.now() + 15000;
  };
  async function build(next) {
    pending = true;
    try {
      let bytes;
      if (!worker) {
        const res = await fetch(coastURL);
        if (!res.ok) throw Error(res.status);
        bytes = await inflate(await res.arrayBuffer());
        worker = new CoastWorker();
        worker.onerror = fail;
        worker.onmessage = ({ data }) => {
          pending = false;
          box = data.box;
          if (!texture) {
            texture = new THREE.DataTexture(data.pixels, width, width, THREE.RGFormat);
            texture.magFilter = THREE.LinearFilter;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.generateMipmaps = true;
          } else texture.image.data = data.pixels;
          texture.needsUpdate = true;
          shared.tShore.value = texture;
          redraw();
        };
      }
      worker.postMessage({ box: next, bytes }, bytes ? [bytes] : []);
    } catch {
      fail();
    }
  }
  return (bbox, view, radius) => {
    const x = bbox.minE + view.x,
      y = view.z - bbox.maxN;
    const rect = shared.uShore.value;
    shared.uMarineOrigin.value.set(bbox.minE - 400000, 4600000 - bbox.maxN);
    rect.z = 0;
    if (!nearCoast(x, -y, radius + 1200)) return;
    const span = 2 ** (Math.ceil(2 * Math.log2(Math.max(512, radius * 3.2))) / 2);
    if (box) {
      const size = box.step * width;
      const margin = Math.min(x - box.x, y - box.y, box.x + size - x, box.y + size - y) - radius;
      if (margin >= 0) rect.set(box.x - bbox.minE, box.y + bbox.maxN, 1 / size, box.step);
      if (margin > size * 0.085 && size <= span * 1.6 && size >= span * 0.7) return;
    }
    if (pending || performance.now() < retry) return;
    const step = span / width;
    const snap = (v) => Math.round(v / step - width / 2) * step;
    build({ x: snap(x), y: snap(y), width, step });
  };
}
