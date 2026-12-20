// Only immutable regional ground layers are reusable. Geometry, height maps,
// pan targets and scene state still belong to the current view.
export function regionCache(budget) {
  const entries = new Map();
  let bytes = 0;
  function take(id) {
    const item = entries.get(id);
    if (!item) return;
    entries.delete(id);
    bytes -= item.bytes;
    return item;
  }
  function evict(id) {
    const old = take(id);
    if (!old) return;
    old.source.controller.abort(); // releases the FX render target
    old.next.mask.dispose();
    old.next.cover.dispose();
  }
  return {
    take,
    has: id => entries.has(id),
    keep(source, cover, mask, fx) {
      // R8 cover, mipmapped R8 mask and RGBA8 FX, plus compressed source.
      const cost = source.meta.px ** 2 * 8 + source.packedBytes;
      if (cost > budget || !fx.isRenderTargetTexture || source.signal.aborted) return false;
      evict(source.id);
      while (bytes + cost > budget) evict(entries.keys().next().value);
      entries.set(source.id, { source, next: { cover, mask, fx, meshes: [] }, bytes: cost });
      bytes += cost;
      return true;
    },
    covering(box) {
      let best;
      for (const entry of entries.values()) {
        const { bbox, size, px } = entry.source.meta;
        if (box.minE < bbox.minE || box.maxE > bbox.maxE ||
            box.minN < bbox.minN || box.maxN > bbox.maxN) continue;
        if (!best || size / px < best.source.meta.size / best.source.meta.px) best = entry;
      }
      return best;
    },
    clear() {
      for (const id of entries.keys()) evict(id);
    },
  };
}
