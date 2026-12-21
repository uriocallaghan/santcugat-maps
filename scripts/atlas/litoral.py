"""python scripts/atlas/litoral.py cataluna.osm.pbf [src]
Perfil i tipus de riba, © OpenStreetMap contributors (ODbL).
El paquet de producció parteix de l'extracte de Geofabrik 2026-12-20.
"""

import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import osmium
import shapely as sh
from pyproj import Transformer


def ways(path):
    names = {"coastline", "pier", "breakwater", "groyne", "cliff", "beach", "bare_rock"}
    # Moltes platges i dàrsenes són multipolígons. La via de costa que
    # en forma part només porta natural=coastline.
    members = defaultdict(set)
    for rel in osmium.FileProcessor(path, osmium.osm.RELATION):
        tags = rel.tags
        if tags.get("natural") == "beach":
            role = "beach"
        elif (
            tags.get("leisure") == "marina"
            or tags.get("water") == "harbour"
            or tags.get("industrial") == "port"
            or tags.get("man_made") in {"quay", "breakwater", "groyne"}
        ):
            role = "port"
        else:
            continue
        for m in rel.members:
            if m.type == "w" and m.role != "inner":
                members[m.ref].add(role)
    reader = (
        osmium.FileProcessor(path, osmium.osm.NODE | osmium.osm.WAY)
        .with_locations("sparse_mem_array")
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        .with_filter(
            osmium.filter.KeyFilter(
                "natural",
                "man_made",
                "harbour",
                "leisure",
                "water",
                "seamark:type",
                "industrial",
            )
        )
    )
    for w in reader:
        key = w.tags.get("natural") or w.tags.get("man_made")
        t = w.tags
        port = (
            t.get("man_made") in {"quay", "breakwater", "groyne", "pier", "seawall"}
            or t.get("leisure") == "marina"
            or t.get("water") == "harbour"
            or t.get("harbour") == "yes"
            or t.get("industrial") == "port"
            or t.get("seamark:type") in {"harbour", "berth", "mooring", "pontoon"}
        )
        if key in names or port or w.id in members:
            coords = [(n.lon, n.lat) for n in w.nodes if n.location.valid()]
            if len(coords) >= 2:
                if key in names:
                    yield key, coords
                if port:
                    yield "port", coords
                for role in sorted(members.get(w.id, ())):
                    yield role, coords


def compile_coast(source, target):
    project = Transformer.from_crs(4326, 25831, always_xy=True).transform
    features = defaultdict(list)
    for k, p in source:
        a, b = project(*zip(*p, strict=True))
        features[k].append(sh.LineString(zip(a, b, strict=True)))
    lines = sh.get_parts(sh.line_merge(sh.MultiLineString(features["coastline"])))
    (mainland,) = [l for l in lines if not l.is_closed]
    xy = sh.get_coordinates(mainland)
    if xy[0, 1] > xy[-1, 1]:
        xy = xy[::-1]
    # Tancament més enllà de la finestra navegable. Les illes són forats.
    cap = sh.LineString(
        [*xy, (560000, xy[-1, 1] + 20000), (560000, xy[0, 1] - 20000), xy[0]]
    )
    sea = sh.build_area(sh.MultiLineString([cap, *[l for l in lines if l.is_closed]]))
    if not sea.is_valid or sea.area < 1e10:
        raise ValueError("Costa oberta o incompleta")
    # Amplades aproximades només per als elements que OSM representa amb un eix.
    works = []
    for k, r in [("pier", 1.25), ("groyne", 2.5), ("breakwater", 3.5)]:
        for l in features[k]:
            if l.is_ring:
                works.append(sh.Polygon(l))
            else:
                works.append(l.buffer(r, cap_style="flat", join_style="mitre"))
    sea = sh.simplify(sea.difference(sh.union_all(works)), 0.4)
    built = sh.STRtree(works)
    port = sh.STRtree([sh.Polygon(l) if l.is_ring else l for l in features["port"]])
    rock = sh.STRtree(features["cliff"] + features["bare_rock"])
    sand = sh.STRtree(features["beach"])
    bands = {}
    buf = bytearray()

    def write(v):
        v = v * 2 if v >= 0 else -2 * v - 1
        while v > 127:
            buf.append(128 | (v & 127))
            v >>= 7
        buf.append(v)

    x = y = 0
    count = 0
    for ring in sh.get_rings(sh.get_parts(sea)):
        if sh.Polygon(ring).area < 1:
            continue
        p = sh.get_coordinates(ring)[:-1]
        delta = np.roll(p, -1, axis=0) - p
        mid = p + delta * 0.5
        points = sh.points(mid)
        # Una platja sense etiqueta tendeix a ser rectilínia en trams de 50 m.
        # Mesura la tortuositat en metres, independentment del nombre de nodes.
        length = np.linalg.norm(delta, axis=1)
        ends = length.cumsum()
        s = ends - length * 0.5

        def at(u, ends=ends, p=p, length=length, delta=delta):
            u = u % ends[-1]
            j = np.searchsorted(ends, u, side="right")
            return p[j] + delta[j] * ((u + length[j] - ends[j]) / length[j])[:, None]

        chord = np.linalg.norm(at(s + 25) - at(s - 25), axis=1)
        kind = np.where(chord > 49.4, 0, 1)
        kind[rock.query(points, predicate="dwithin", distance=16)[0]] = 1
        # Molls, bocanes i dàrsenes. La continuïtat d'una façana portuària
        # preval sobre els talls entre pantalans i murs de contenció.
        kind[port.query(points, predicate="dwithin", distance=80)[0]] = 2
        nearby = port.query(points, predicate="dwithin", distance=180)[0]
        kind[nearby[length[nearby] > 38]] = 2
        kind[sand.query(points, predicate="dwithin", distance=6)[0]] = 0
        kind[built.query(points, predicate="dwithin", distance=7)[0]] = 2
        for e, n in p:
            if e > 540000:
                continue
            key = int(n // 5000)
            lo, hi = bands.get(key, [600000, 0])
            bands[key] = [min(lo, int(e)), max(hi, int(e) + 1)]
        write(len(p))
        count += len(p)
        for (u, v), k in zip(
            np.rint(p * 10).astype(int).tolist(), kind.tolist(), strict=True
        ):
            u = 4 * u + k
            write(u - x)
            write(-v - y)
            x, y = u, -v
    print(count, len(buf), len(bands))
    (target / "litoral.bin").write_bytes(gzip.compress(bytes(buf), 9, mtime=0))
    (target / "litoral-bands.json").write_text(json.dumps(bands, sort_keys=True) + "\n")


if __name__ == "__main__":
    compile_coast(ways(sys.argv[1]), Path(sys.argv[2] if len(sys.argv) > 2 else "src"))
