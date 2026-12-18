// Cerquem també sense diacrítics, apòstrofs, guionets ni espais.
function key(name) {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');
}

export function searchMaps(maps, query) {
  const term = key(query);
  if (!term) return maps;
  const words = query.split(/\s+/).map(key).filter(Boolean);
  const exact = [], prefix = [], parts = [], partial = [];
  for (const map of maps) {
    const name = key(map.name);
    if (name === term) exact.push(map);
    else if (name.startsWith(term)) prefix.push(map);
    else if (name.includes(term)) parts.push(map);
    else if (words.length > 1 && words.every((word) => name.includes(word))) partial.push(map);
  }
  return [...exact, ...prefix, ...parts, ...partial];
}

export function mapUrl(id, href) {
  const url = new URL(href);
  for (const param of ['x', 'z', 'h']) url.searchParams.delete(param);
  if (id === null) url.searchParams.delete('map');
  else url.searchParams.set('map', id);
  return url;
}

export function setupMapSearch(root, currentId, navigate) {
  const dialog = document.getElementById('map-search');
  const input = document.getElementById('municipality');
  const list = document.getElementById('municipalities');
  const status = dialog.querySelector('[role=status]');
  const original = { id: null, name: 'Sant Cugat del Vallès' };
  let maps, results = [], active = -1, loading = false;

  function select(index, scroll = false) {
    const option = list.children[index];
    if (!option || active === index) return;
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    if (!maps) return;
    active = -1;
    input.removeAttribute('aria-activedescendant');
    results = searchMaps(maps, input.value);
    list.replaceChildren(...results.map((map, index) => {
      const option = document.createElement('div');
      option.id = 'municipality-' + index;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.textContent = map.name;
      if (map === original || map.id === currentId()) {
        const label = document.createElement('small');
        label.textContent = map === original ? 'Original' : 'Actual';
        option.append(label);
      }
      return option;
    }));
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', String(results.length > 0));
    if (input.value.trim()) select(0);
    status.textContent = results.length ? '' : 'Cap municipi trobat';
  }

  async function open() {
    input.value = '';
    dialog.showModal();
    if (loading) return;
    if (!maps) {
      loading = true;
      status.textContent = 'Carregant municipis…';
      try {
        const response = await fetch(root + '/search.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error(response.statusText);
        const entries = await response.json();
        maps = entries.filter(({ id, name }) => typeof name === 'string' && typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(id));
        maps.push(original);
        maps.sort((a, b) => a.name.localeCompare(b.name, 'ca'));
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
    dialog.close();
    navigate(mapUrl(map.id, location.href));
  }

  document.getElementById('search-toggle').addEventListener('click', open);
  document.getElementById('search-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      dialog.close();
      return;
    }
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
