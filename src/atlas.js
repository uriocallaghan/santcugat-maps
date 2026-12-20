import { setupMapSearch } from './map-search.js';
import { input, world, stepZoom, goal, clampView, VH, maxH } from './controls.js';
import { halfH } from './tile-window.js';
import { region } from './region.js';

const params = new URLSearchParams(location.search);
const overview =
  !location.pathname.startsWith('/catalunya/') && !['map', 'x', 'original'].some((k) => params.has(k));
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
  region.initial = { id: 'cat' };
  const frame = window.__countryFrame;
  delete window.__countryFrame;
  if (frame) {
    // Els mateixos controls alimenten la càmera abans i després del primer dibuix WebGL.
    let queued = false;
    function draw(now) {
      queued = false;
      if (region.connected) return;
      stepZoom(now);
      clampView(goal);
      const { e, n, h } = world();
      const px = VH() / (2 * halfH * h);
      const x = (393000 - e) * px, y = (n - 4621000) * px;
      frame.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${maxH() / h})`;
    }
    input.notify = () => {
      if (!queued) requestAnimationFrame(draw);
      queued = true;
    };
    performance.mark('map-controls');
  }
}
import('./main.js');
