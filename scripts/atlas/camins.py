"""python scripts/atlas/camins.py ICGC.npz OSM SORTIDA [CEL·LA…]

Camins i corriols de l'ICGC on OpenStreetMap no dibuixa cap via. No n'inventa cap: resta les vies que ja són als
paquets (OSM/osm-*.bin, de scripts/atlas/osm-linies.mjs) de la capa _35_transports_l del Referencial Topogràfic
Territorial v1 (2024, CC BY 4.0). SORTIDA es publica com a /camins-v1/ i l'índex de blocs queda a src/camins-celles.json
(o a SORTIDA/celles.json si només es demanen unes cel·les).

ICGC.npz: xy (Int32, decímetres UTM 31N), n (punts per línia) i t (0 camí vca, 1 corriol cor, 2 via no catalogada vnc),
sense les vies en desús, en projecte, en túnel o soterrades.
"""

import gzip
import json
import pickle
import sys
from collections import defaultdict
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from itertools import islice
from pathlib import Path

import numpy as np
import shapely as sh
from shapely.ops import substring

CELL, BLOCK, UNIT = 15000, 3000, 0.5  # els mateixos valors que src/camins.js
NEAR = 14  # m: el mateix camí, digitalitzat per dues fonts, se separa fins a uns 10 m
STEP = 5
SHORTEST = 20  # m: els trossos més curts són desajustos entre fonts, no camins


def missing(kinds, lines, tree):
    """Trams de cada línia lluny de qualsevol via existent, amb la punta que hi connecta."""
    lengths = sh.length(lines)
    counts = np.maximum(1, np.ceil(lengths / STEP)).astype(int) + 1
    owner = np.repeat(np.arange(len(lines)), counts)
    order = np.arange(len(owner)) - np.repeat(np.cumsum(counts) - counts, counts)
    at = order * (lengths / (counts - 1))[owner]
    points = sh.line_interpolate_point(lines[owner], at)
    close = np.zeros(len(owner), bool)
    if len(tree.geometries):
        close[tree.query(points, predicate="dwithin", distance=NEAR)[0]] = True
    free = np.flatnonzero(~close)
    if not len(free):
        return
    for run in np.split(
        free, np.flatnonzero((np.diff(free) > 1) | (np.diff(owner[free]) > 0)) + 1
    ):
        k = owner[run[0]]
        line, last = lines[k], counts[k] - 1
        first, final = order[run[0]], order[run[-1]]
        if first == 0 and final == last:
            yield kinds[k], line
            continue
        if at[run[-1]] - at[run[0]] < SHORTEST:
            continue
        part = substring(line, at[run[0] - (first > 0)], at[run[-1] + (final < last)])
        ends = list(part.coords)
        # La punta arriba fins a la via que ja es dibuixa.
        for side, cut in ((0, first > 0), (-1, final < last)):
            if cut:
                p = sh.Point(ends[side])
                near = tree.geometries[tree.nearest(p)]
                q = near.interpolate(near.project(p)).coords[0]
                ends.insert(0, q) if side == 0 else ends.append(q)
        yield kinds[k], sh.LineString(ends)


def encode(blocks):
    buf = bytearray()
    sizes = []

    def write(v, signed=True):
        v = int(v)
        if signed:
            v = v * 2 if v >= 0 else -2 * v - 1
        while v > 127:
            buf.append(128 | (v & 127))
            v >>= 7
        buf.append(v)

    for lines in blocks:
        start = len(buf)
        x = y = 0
        for kind, p in lines:
            write(2 * len(p) + kind, False)
            for u, v in p:
                write(u - x)
                write(v - y)
                x, y = u, v
        sizes.append(len(buf) - start)
    return np.array(sizes, "<u4").tobytes() + bytes(buf)


def cell(job):
    (i, j), kinds, lines, osm = job
    kinds, lines, osm = (
        pickle.loads(kinds),
        sh.from_wkb(pickle.loads(lines)),
        sh.from_wkb(pickle.loads(osm)),
    )
    found = list(missing(kinds, lines, sh.STRtree(osm)))
    x0, y0, side = i * CELL, j * CELL, CELL // BLOCK
    inside = lambda items: sh.length(
        sh.clip_by_rect(items, x0, y0, x0 + CELL, y0 + CELL)
    ).sum()
    before, after = (
        inside(lines),
        inside(np.array([l for _, l in found], object)) if found else 0,
    )
    blocks, mask = [], 0
    for k in range(side * side):
        x, y = x0 + k % side * BLOCK, y0 + k // side * BLOCK
        out = []
        parts = (
            sh.clip_by_rect([l for _, l in found], x, y, x + BLOCK, y + BLOCK)
            if found
            else []
        )
        for (kind, _), part in zip(found, parts, strict=True):
            for l in sh.get_parts(part):
                if l.geom_type != "LineString" or l.length < 1:
                    continue
                p = np.rint(
                    (sh.get_coordinates(sh.simplify(l, 0.7)) - (x0, y0)) / UNIT
                ).astype(int)
                p = p[np.r_[True, np.any(np.diff(p, axis=0), axis=1)]]
                if len(p) > 1:
                    out.append((int(kind), p.tolist()))
        mask |= bool(out) << k
        blocks.append(out)
    return (i, j), mask, encode(blocks), before, after


def by_cell(lines, margin=0):
    """Índexs de les línies que toquen cada cel·la."""
    boxes = sh.bounds(lines)
    lo, hi = (
        np.floor((boxes[:, :2] - margin) / CELL).astype(int),
        np.floor((boxes[:, 2:] + margin) / CELL).astype(int),
    )
    cells = defaultdict(list)
    for di in range((hi - lo)[:, 0].max() + 1):
        for dj in range((hi - lo)[:, 1].max() + 1):
            index = np.flatnonzero(
                (lo[:, 0] + di <= hi[:, 0]) & (lo[:, 1] + dj <= hi[:, 1])
            )
            keys = lo[index] + (di, dj)
            order = np.lexsort(keys.T)
            index, keys = index[order], keys[order]
            for part in np.split(
                index, np.flatnonzero(np.any(np.diff(keys, axis=0), axis=1)) + 1
            ):
                if len(part):
                    cells[tuple((lo[part[0]] + (di, dj)).tolist())].append(part)
    return {key: np.concatenate(parts) for key, parts in cells.items()}


def compile_tracks(kinds, tracks, osm, output, index, only=None):
    """kinds: 0 camí, 1 corriol. Desa una cel·la per fitxer i l'índex de blocs presents."""
    icgc, drawn = by_cell(tracks), by_cell(osm, 300)
    output.mkdir(parents=True, exist_ok=True)

    # Cada línia es resol sencera a cada cel·la que toca, amb 300 m de vies de marge, i després es talla.
    def jobs():
        for key in sorted(icgc):
            if not only or key in only:
                a, b = icgc[key], drawn.get(key, [])
                yield (
                    key,
                    *(
                        pickle.dumps(v)
                        for v in (kinds[a], sh.to_wkb(tracks[a]), sh.to_wkb(osm[b]))
                    ),
                )

    masks, total, pending, queue = {}, np.zeros(3), set(), jobs()
    with ProcessPoolExecutor(4) as pool:
        while True:
            # Poques cel·les alhora: les geometries de tot el país no caben dues vegades a la memòria.
            for job in islice(queue, 6 - len(pending)):
                pending.add(pool.submit(cell, job))
            if not pending:
                break
            done, pending = wait(pending, return_when=FIRST_COMPLETED)
            for (i, j), mask, data, before, after in (f.result() for f in done):
                total += before, after, 0
                if mask:
                    packed = gzip.compress(data, 9, mtime=0)
                    total[2] += len(packed)
                    (output / f"{i}_{j}.bin").write_bytes(packed)
                    masks[f"{i}_{j}"] = mask
    index.write_text(
        json.dumps(dict(sorted(masks.items())), separators=(",", ":")) + "\n"
    )
    print(
        f"{len(masks)} cel·les, {total[0] / 1000:.0f} km de l'ICGC, {total[1] / 1000:.0f} km que no eren a OSM, {total[2] / 1e6:.1f} MB"
    )


def load_osm(folder):
    lines = []
    for path in sorted(Path(folder).glob("osm-*.bin")):
        a = np.fromfile(path, np.int32)
        at, starts, counts = 0, [], []
        while at < len(a):
            starts.append(at + 1)
            counts.append(a[at])
            at += 1 + 2 * a[at]
        starts, counts = np.array(starts), np.array(counts)
        keep = counts > 1
        starts, counts = starts[keep], counts[keep]
        owner = np.repeat(np.arange(len(starts)), counts)
        first = np.repeat(np.cumsum(counts) - counts, counts)
        k = np.repeat(starts, counts) + 2 * (np.arange(len(owner)) - first)
        lines.append(
            sh.linestrings(np.column_stack([a[k], a[k + 1]]) / 10, indices=owner)
        )
    return np.concatenate(lines)


def load_icgc(path):
    data = np.load(path)
    owner = np.repeat(np.arange(len(data["n"])), data["n"])
    lines = sh.linestrings(data["xy"] / 10, indices=owner)
    return data["t"], lines


def main():
    source, osm, output, *cells = sys.argv[1:]
    only = {tuple(map(int, c.split("_"))) for c in cells}
    kinds, tracks = load_icgc(source)
    output = Path(output)
    index = (
        output / "celles.json"
        if only
        else Path(__file__).parents[2] / "src/camins-celles.json"
    )
    compile_tracks((kinds == 1).astype(int), tracks, load_osm(osm), output, index, only)


if __name__ == "__main__":
    main()
