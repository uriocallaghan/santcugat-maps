import { searchMaps, placeUrl } from './places.js';
export { searchMaps } from './places.js';

export function mapUrl(id, href) {
  const url = new URL(href);
  if (url.pathname.startsWith('/catalunya/')) url.pathname='/';
  for (const param of ['x', 'z', 'h']) url.searchParams.delete(param);
  if (id === null) url.searchParams.delete('map');
  else url.searchParams.set('map', id);
  return url;
}

export function setupMapSearch(root, currentId, navigate, anticipate, getView) {
  const panel = document.getElementById('map-search');
  const input = document.getElementById('municipality');
  const list = document.getElementById('municipalities');
  const status = panel.querySelector('[role=status]');
  const original = { id: null, name: 'Sant Cugat del Vallès' };
  let maps, results = [], active = -1, loading = false;

  const star = document.getElementById('star-place');
  const share = document.getElementById('share-place');
  const storageKey = 'atlas.favorites.v1';
  const placeKey = id => id ?? 'home';
  const selectedMap = () => maps?.find(m => m.id === currentId());
  let favorites = new Set();
  function readFavorites() {
    try { favorites = new Set(JSON.parse(localStorage.getItem(storageKey) || '[]')); } catch {}
  }
  function updateButtons() {
    const saved = favorites.has(placeKey(currentId()));
    star.setAttribute('aria-pressed',String(saved));
    star.textContent = saved ? '★ Desat' : '☆ Desa el municipi';
    star.title = saved ? 'Treu dels favorits' : 'Afegeix als favorits';
    share.disabled = !selectedMap() || !getView();
  }
  star.onclick = () => {
    const id = placeKey(currentId());
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    let error = false;
    try { localStorage.setItem(storageKey,JSON.stringify([...favorites])); } catch { error = true; }
    previous = null;
    render();
    if (error) status.textContent = 'Aquest navegador només permet desar durant la sessió.';
  };
  share.onclick = async () => {
    const map = selectedMap(), view = getView();
    if (!map || !view) return;
    const link = placeUrl(map,location.href,view).href;
    try {
      await navigator.clipboard.writeText(link);
      share.textContent = 'Copiat ✓';
      setTimeout(() => { share.textContent = 'Copia l’enllaç'; },1600);
    } catch { prompt('Copia l’enllaç de la vista',link); }
  };
  window.addEventListener('storage',event => {
    if (event.key !== storageKey) return;
    readFavorites(); previous = null;
    if (!panel.inert) render();
  });
  window.addEventListener('atlas-ready', updateButtons, {once:true});
  window.addEventListener('atlas-switch', () => { if (!panel.inert) render(); });
  function select(index, scroll = false) {
    const option = list.children[index];
    if (!option || active === index) return;
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  let previous, intent;
  function cancelIntent() {
    clearTimeout(intent);
    anticipate?.(null);
  }
  function render() {
    updateButtons();
    if (!maps) return;
    list.children[active]?.removeAttribute('aria-selected');
    active = -1;
    input.removeAttribute('aria-activedescendant');
    const query = input.value.trim();
    const id = currentId();
    if (previous && previous.id === id && previous.query === query) {
      list.scrollTop = 0;
      if (query) select(0);
      return;
    }
    cancelIntent();
    previous = { id, query };
    results = searchMaps(maps, input.value);
    const saved = map => favorites.has(placeKey(map.id));
    if (!query && favorites.size) results = [...maps.filter(saved), ...maps.filter(map => !saved(map))];
    list.replaceChildren(...results.map((map, index) => {
      const option = document.createElement('div');
      option.id = 'municipality-' + index;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.textContent = map.name;
      if (saved(map)) {
        const marker = document.createElement('span');
        marker.className = 'saved-place';
        marker.setAttribute('aria-hidden','true');
        marker.textContent = '★';
        option.prepend(marker);
      }
      if (map === original || map.id === id) {
        const label = document.createElement('small');
        label.textContent = map === original ? 'Original' : 'Actual';
        option.append(label);
      }
      return option;
    }));
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', String(results.length > 0));
    if (query) select(0);
    // Una coincidència inequívoca permet solapar la petició amb el toc.
    if (!panel.inert && query.length >= 3 && results.length === 1 && results[0].id !== id) {
      intent = setTimeout(() => anticipate?.(mapUrl(results[0].id, location.href)), 160);
    }
    status.textContent = results.length ? '' : 'Cap municipi trobat';
  }

  const dock = document.getElementById('dock');
  const actions = dock.querySelector('.dock-actions');
  const toggle = document.getElementById('search-toggle');
  const viewport = window.visualViewport;

  // Manté la vora inferior just per sobre del teclat virtual.
  function fitViewport() {
    if (!viewport || panel.inert) return;
    const inset = Math.max(0, innerHeight - viewport.height - viewport.offsetTop);
    dock.style.setProperty('--keyboard', inset + 'px');
    dock.style.setProperty('--visible', viewport.height + 'px');
  }
  viewport?.addEventListener('resize', fitViewport);
  viewport?.addEventListener('scroll', fitViewport);
  new ResizeObserver(() => {
    dock.style.setProperty('--actions-width', actions.offsetWidth + 'px');
  }).observe(actions);

  function close(restoreFocus = true, chosen = false) {
    if (!chosen) cancelIntent();
    dock.classList.remove('searching');
    actions.inert = false;
    panel.inert = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }

  let index = window.__atlasIndex;
  function requestIndex() {
    return index ??= fetch(root + '/search.json', { cache: 'no-cache', priority: 'low' })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null).then(entries => {
        if (!Array.isArray(entries)) { index = null; return null; }
        return entries;
      });
  }
  window.addEventListener('atlas-ready', () => {
    if (!navigator.connection?.saveData) setTimeout(requestIndex, 500);
  }, { once: true });
  async function open(initial = '') {
    readFavorites();
    updateButtons();
    input.value = initial;
    panel.inert = false;
    actions.inert = true;
    toggle.setAttribute('aria-expanded', 'true');
    fitViewport();
    dock.classList.add('searching');
    input.focus({ preventScroll: true });
    if (loading) return;
    if (!maps) {
      loading = true;
      status.textContent = 'Carregant municipis…';
      try {
        const entries = await requestIndex();
        if (!entries) throw Error('Catàleg no disponible');
        maps = entries.filter(({ id, name }) => typeof name === 'string' && typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(id));
        maps.push(original);
        const collator = new Intl.Collator('ca');
        maps.sort((a, b) => collator.compare(a.name, b.name));
      } catch {
        status.textContent = "No s'ha pogut carregar el catàleg. Tanca i torna a obrir la cerca.";
        return;
      } finally {
        loading = false;
      }
    }
    render();
  }

  function go(index) {
    const map = results[index];
    if (!map) return;
    clearTimeout(intent);
    close(true, true);
    navigate(mapUrl(map.id, location.href),placeUrl(map,location.href));
  }

  toggle.addEventListener('click', () => open());
  // El primer caràcter ja és a la consulta quan arriba el catàleg.
  // La resta entra pel camp natiu, inclosos els espais i els accents.
  window.addEventListener('keydown', event => {
    if (!panel.inert || event.defaultPrevented || event.isComposing ||
        event.metaKey || event.ctrlKey || event.altKey ||
        event.target.isContentEditable || event.target.closest?.('input,textarea,select,[role=textbox]')) return;
    if (/^[1-4]$/.test(event.key) || event.key === '.' || event.code === 'NumpadDecimal' || document.getElementById('compare')) return;
    if (event.key === 'Dead') {
      open();
      return;
    }
    if (!event.key?.trim() || [...event.key].length !== 1) return;
    event.preventDefault();
    open(event.key);
  });
  document.getElementById('search-close').addEventListener('click', () => close());
  document.addEventListener('pointerdown', event => {
    if (!panel.inert && !dock.contains(event.target)) close(false);
  }, true);
  dock.addEventListener('focusout', event => {
    if (!panel.inert && event.relatedTarget && !dock.contains(event.relatedTarget)) close(false);
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || !results.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      go(active);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? active + 1 : Math.max(0, active) - 1;
      select((next + results.length) % results.length, true);
    }
  });
  list.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') select(resultsIndex(event));
  });
  list.addEventListener('click', (event) => go(resultsIndex(event)));

  function resultsIndex(event) {
    return Number(event.target.closest('[role=option]')?.dataset.index);
  }
}
