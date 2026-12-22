import { HOME } from './home-view.js';
import { setupMapSearch } from './map-search.js';
import { input, world, stepZoom, goal, clamp, clampView, VW, VH, maxH } from './controls.js';
import { halfH } from './tile-window.js';
import { region } from './region.js';

const params = new URLSearchParams(location.search);
const overview =
  location.pathname === '/' && !['map', 'x', 'z', 'h', 'original'].some((k) => params.has(k));
setupMapSearch(
  import.meta.env.VITE_ATLAS_URL || '/atlas',
  () => (document.body.classList.contains('regional') ? 'overview' : region.search?.current()),
  (url, permanent) => {
    if (!url.searchParams.has('map')) permanent.searchParams.set('original', '1');
    if (region.connected) region.search.go(url, permanent);
    else location.assign(permanent);
  },
  (url) => region.search?.anticipateMap(url),
  () => region.search?.view(),
);
document.body.classList.add('search-enabled');
if (overview) {
  region.initial = HOME;
  const frame = window.__homeFrame;
  delete window.__homeFrame;
  if (frame) {
    // Els mateixos controls alimenten la càmera abans i després del primer dibuix WebGL.
    let queued = false;
    function draw(now) {
      queued = false;
      if (region.connected) return;
      stepZoom(now);
      clampView(goal);
      // Fins que arribi la geometria, atura el desplaçament al límit de la captura.
      const ratio = frame.naturalWidth ? frame.naturalWidth / frame.naturalHeight : frame.src.includes('/phone-') ? .8 : 2.4;
      const dx = halfH * Math.max(0, maxH() * ratio - goal.h * VW() / VH());
      const dz = halfH * (maxH() - goal.h);
      const pos = world();
      goal.x += clamp(pos.e, HOME.e - dx, HOME.e + dx) - pos.e;
      goal.z -= clamp(pos.n, HOME.n - dz, HOME.n + dz) - pos.n;
      const { e, n, h } = world();
      const px = VH() / (2 * halfH * h);
      const x = (HOME.e - e) * px, y = (n - HOME.n) * px;
      frame.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${maxH() / h})`;
    }
    input.notify = () => {
      if (!queued) requestAnimationFrame(draw);
      queued = true;
    };
    performance.mark('map-controls');
  }
}
import('./main.js').catch((error) => {
  window.__recover?.();
  throw error;
});
