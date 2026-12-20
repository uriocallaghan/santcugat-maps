import { setupMapSearch } from './map-search.js';
import { region, paintRegion } from './region.js';
import { input, goal, clampView, stepZoom, zoomAnim, pointers, home, maxH } from './controls.js';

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
if (!overview) import('./main.js');
else {
  let raf,
    previousMax = maxH(),
    timer,
    lastInput = -1000;
  function draw(now) {
    raf = 0;
    if (region.connected) return;
    stepZoom(now);
    clampView(goal);
    paintRegion(undefined, pointers.size || zoomAnim.on || now - lastInput < 85, (town) => {
      if (region.initial) return;
      region.initial = { id: town[0], url: region.target(town) };
      import('./main.js');
    });
    if (zoomAnim.on) schedule();
  }
  function schedule() {
    if (!raf && !region.connected) raf = requestAnimationFrame(draw);
  }
  region.invalidate = schedule;
  input.notify = () => {
    lastInput = performance.now();
    clearTimeout(timer);
    timer = setTimeout(() => {
      lastInput = -1000;
      schedule();
    }, 90);
    schedule();
  };
  addEventListener('resize', () => {
    if (!region.connected && goal.h === previousMax) home();
    previousMax = maxH();
    schedule();
  });
  document.body.classList.add('ready', 'regional');
  schedule();
}
