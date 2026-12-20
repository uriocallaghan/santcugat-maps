// Només cares exactament coincidents, amb sentit oposat i dins la mateixa peça.
// Conservem patis, ruïnes, remats i parets de més de 24 costats.
export function partyWalls(commands) {
  const edges = new Map();
  let removed = 0;
  for (const cmd of commands) {
    const ring = cmd.R[0];
    if (!cmd.mode || ring.length > 24) continue;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k].join(','), b = ring[(k + 1) % ring.length].join(',');
      if (a === b) continue;
      const key = a < b ? a + '/' + b : b + '/' + a;
      const other = edges.get(key);
      if (!other) edges.set(key, { cmd, k, a });
      else if (other.cmd !== cmd && other.a !== a) {
        for (const [low, high, index] of [[cmd, other.cmd, k], [other.cmd, cmd, other.k]]) {
          const solid = high.mode === 1 ? high.yTop : high.yCap;
          if (low.yTop <= solid) {
            low.col[1] = (low.col[1] | (1 << (index + 8))) >>> 0;
            removed++;
          }
        }
        edges.delete(key);
      }
    }
  }
  return removed;
}

export function railGauge(tags) {
  const mm = (tags.gauge || '').split(';').map(Number).find(x => x >= 600 && x <= 1800);
  return mm ? mm / 1000 : 1.435;
}

export function laneClass(seg) {
  // Els quatre bits baixos continuen identificant la classe viària.
  const width = (seg.hi - seg.lo) / seg.L;
  if (!(width > 0 && width < 3.2) || seg.cls === 14 || seg.cls < 0) return seg.cls;
  return seg.cls | (Math.max(1, Math.min(15, Math.floor((width - 1.6) * 10))) << 4);
}

export function portWidth(t) {
  if (!['pier','groyne','breakwater'].includes(t.man_made) ||
      t.location === 'underwater' || t.submerged === 'yes' || t.tunnel === 'yes') return 0;
  const w = Number(t.width);
  return w >= .5 && w <= 80 ? w : t.man_made === 'pier' ? 2.4 : 4;
}

// El DEM és massa gruixut per moure els vèrtexs del sòcol. Modulació
// discreta del contacte només per a pendents amb un desnivell coherent.
export function downhillCorners(ring, height) {
  if (!height || ring.length > 24) return 0;
  const h = ring.map(p => height(...p));
  const lo = Math.min(...h), hi = Math.max(...h);
  if (!(hi - lo > 1.5 && hi - lo < 15)) return 0;
  let mask = 0;
  for (let i = 0; i < ring.length; i++) if (h[i] < lo + .35 * (hi - lo)) mask |= 1 << i;
  return mask;
}
