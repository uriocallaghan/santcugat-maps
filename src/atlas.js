import { setupMapSearch } from './map-search.js';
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
if (overview) region.initial = { id: 'cat' };
import('./main.js');
