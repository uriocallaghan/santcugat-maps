// Cada mapa té una cua. Només reservem una peça quan comença la petició.
// En canviar de vista, els treballadors lliures passen a la nova selecció.
export function tileQueue(limit, canStart, load, onError) {
  let tiles = [], next = 0, busy = 0;
  function pump() {
    while (next < tiles.length && busy < limit && canStart()) {
      const tile = tiles[next++];
      busy++;
      load(tile).catch(error => onError(tile, error)).finally(() => {
        busy--;
        pump();
      });
    }
  }
  return {
    replace(selection) { tiles = selection; next = 0; pump(); },
    get idle() { return !busy && next === tiles.length; },
  };
}
