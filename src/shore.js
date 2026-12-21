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

// La finestra ampla cobreix el zoom màxim i continua disponible mentre
// canvia el detall. Les dues comparteixen les línies i el mateix worker.
export function createShore(shared, mobile, redraw) {
  const width = mobile ? 896 : 1280;
  const wide = { rect: shared.uShore.value, map: shared.tShore };
  const fine = { rect: shared.uNearShore.value, map: shared.tNearShore };
  let worker,
    pending = false,
    retry = 0,
    latest,
    cachedBytes;
  const fail = () => {
    worker?.terminate();
    worker = null;
    pending = false;
    retry = performance.now() + 15000;
  };
  function margin(box) {
    if (!box || !latest) return -Infinity;
    const { x, y } = latest,
      side = box.width * box.step;
    return Math.min(x - box.x, y - box.y, box.x + side - x, box.y + side - y);
  }
  function install({ box, pixels }) {
    const layer = box.wide ? wide : fine;
    // Un gest pot haver acabat o canviat de sentit durant el càlcul.
    if (
      margin(box) > 0 &&
      (box.wide ||
        (box.span === latest.span && (margin(box) >= latest.radius || margin(box) > margin(layer.box))))
    ) {
      const t = layer.map.value;
      if (!t) {
        const texture = new THREE.DataTexture(pixels, box.width, box.width, THREE.RGFormat);
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        layer.map.value = texture;
      } else t.image.data = pixels;
      layer.map.value.needsUpdate = true;
      layer.box = box;
      return true;
    }
    return false;
  }
  function receive({ data }) {
    pending = false;
    const updated = install(data);
    const detail = data.detail && install(data.detail);
    if (updated || detail) redraw();
    request();
  }
  function windowAt(span, broad) {
    const n = broad ? (mobile ? 1024 : 1536) : width;
    const step = span / n;
    const snap = (v) => Math.round(v / step - n / 2) * step;
    return { x: snap(latest.x), y: snap(latest.y), width: n, step, span, wide: broad };
  }
  async function request() {
    if (pending || !latest || performance.now() < retry) return;
    const broad = margin(wide.box) < latest.radius + 1350;
    const span = broad ? Math.max(12288, latest.radius * 4) : latest.span;
    if (
      !broad &&
      fine.box &&
      margin(fine.box) > latest.radius + fine.box.span * 0.09 &&
      fine.box.span <= span * 1.6 &&
      fine.box.span >= span * 0.7
    )
      return;
    pending = true;
    try {
      let bytes;
      if (!worker) {
        if (!cachedBytes) {
          const res = await fetch(coastURL);
          if (!res.ok) throw Error(res.status);
          cachedBytes = await inflate(await res.arrayBuffer());
        }
        if (!latest) {
          pending = false;
          return;
        }
        bytes = cachedBytes;
        cachedBytes = null;
        worker = new CoastWorker();
        worker.onerror = fail;
        worker.onmessage = receive;
      }
      const box = windowAt(broad ? Math.max(12288, latest.radius * 4) : span, broad);
      // En entrar a la costa, publiquem les dues escales en el mateix fotograma.
      const detail = broad && margin(fine.box) < 0 ? windowAt(latest.span, false) : null;
      worker.postMessage({ box, bytes, detail }, bytes ? [bytes] : []);
    } catch {
      fail();
    }
  }
  function bind(layer, bbox) {
    const b = layer.box;
    if (latest && margin(b) > (layer === fine ? -latest.radius : 0))
      layer.rect.set(b.x - bbox.minE, b.y + bbox.maxN, 1 / b.span, b.step);
    else layer.rect.z = 0;
  }
  return (bbox, view, radius) => {
    const x = bbox.minE + view.x,
      y = view.z - bbox.maxN;
    shared.uMarineOrigin.value.set(bbox.minE - 400000, 4600000 - bbox.maxN);
    latest = nearCoast(x, -y, radius + 1200)
      ? { x, y, radius, span: 2 ** (Math.ceil(2 * Math.log2(Math.max(512, radius * 3.6))) / 2) }
      : null;
    bind(wide, bbox);
    bind(fine, bbox);
    request();
  };
}
