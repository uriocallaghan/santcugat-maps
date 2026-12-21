"""Auditoria fora de línia dels paquets originals de l’atles (abans del filtre).
Des de l’arrel, amb un directori temporal buit i dist/atlas disponible:
node scripts/atlas/list-pools.mjs > "$TMP/pools"
python scripts/atlas/audit-pools.py "$TMP" > "$TMP/index.json"
Revisa l’índex abans de copiar-lo a src/pool-exclusions.json.
Ortofoto de Catalunya, ICGC (CC BY 4.0). La falta de blau per si sola no
és concloent perquè hi pot haver piscines buides o cobertes.
"""

import collections
import concurrent.futures
import io
import json
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
import shapely
from PIL import Image, ImageDraw

d = sys.argv[1].rstrip("/") + "/"
os.makedirs(d + "img", exist_ok=True)
all_shapes = collections.defaultdict(list)
groups = collections.defaultdict(list)
with open(d + "pools") as source:
    for line in source:
        i, p = json.loads(line)
        xy = np.array(p) / 65.536
        q = shapely.Polygon(xy)
        all_shapes[i].append(q)
        if np.ptp(xy, axis=0).max() < 19:
            continue
        if q.area < 360 and q.length < 100:
            continue
        groups[i].append(q)


def areas(i, ps):
    box = shapely.total_bounds(ps)
    span = max(box[2:] - box[:2])
    if span > 2200 and len(ps) > 1:
        k = np.argmax(box[2:] - box[:2])
        ps = sorted(ps, key=lambda p: p.centroid.coords[0][k])
        h = len(ps) // 2
        yield from areas(i, ps[:h])
        yield from areas(i, ps[h:])
        return
    yield i, ps, box


def get(job):
    i, ps, (x, y, r, b) = job
    m = json.loads(Path("dist/atlas/" + i + "/current.json").read_text())["meta"][
        "bbox"
    ]
    x = int(x) - 10
    y = int(y) - 10
    r = int(r) + 11
    b = int(b) + 11
    w = min(1300, max(128, int((r - x) * 1.5)))
    h = min(1300, max(128, int((b - y) * 1.5)))
    url = (
        "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?REQUEST=GetMap&SERVICE=WMS&VERSION=1.3.0&LAYERS=ortofoto_color_vigent&STYLES=&CRS=EPSG:25831&BBOX="
        f"{x + m['minE']},{m['maxN'] - b},{r + m['minE']},{m['maxN'] - y}&WIDTH={w}&HEIGHT={h}&FORMAT=image/jpeg"
    )
    file = d + "img/" + i + "-" + str(x) + "-" + str(y) + f"-{r}-{b}.jpg"
    if not os.path.exists(file):
        try:
            with urllib.request.urlopen(url, timeout=12) as res:
                data = res.read()
            Image.open(io.BytesIO(data)).verify()
            Path(file).write_bytes(data)
        except Exception as e:
            raise RuntimeError(i) from e
    im = np.array(Image.open(file).convert("RGB")).astype("int16")
    R, G, B = im.transpose(2, 0, 1)
    water = (B > R + 22) & (G > R + 8) & (B > G - 10)

    def dry(p):
        x0, y0, x1, y1 = p.bounds
        if x0 < x or y0 < y or x1 > r or y1 > b:
            return False
        a = Image.new("1", (w, h))
        ImageDraw.Draw(a).polygon(
            [
                ((u - x) * w / (r - x), (v - y) * h / (b - y))
                for u, v in p.exterior.coords
            ],
            1,
        )
        mask = np.array(a)
        return (
            mask.sum() >= 30
            and water[mask].mean() < 0.08
            and (R[mask] > 248).mean() < 0.3
        )

    def suspicious(p):
        rect = p.minimum_rotated_rectangle
        sides = np.linalg.norm(np.diff(np.array(rect.exterior.coords), axis=0), axis=1)
        return (
            p.area > 1500
            or p.length > 165
            or sides.max() > 55
            or p.area < 0.82 * rect.area
            or p.length**2 > 24 * p.area
        )

    window = shapely.box(x, y, r, b)
    covered = {p for p in all_shapes[i] if p.area >= 100 and window.covers(p)}
    candidates = {p for p in covered if dry(p)}
    return i, {p for p in ps if p in candidates and suspicious(p)}, candidates, covered


jobs = [j for i, ps in groups.items() for j in areas(i, ps)]
rejected = collections.defaultdict(set)
dry_shapes = collections.defaultdict(set)
with concurrent.futures.ThreadPoolExecutor(2) as pool:
    seen = collections.defaultdict(set)
    for i, shapes, candidates, covered in pool.map(get, jobs):
        seen[i].update(covered)
        rejected[i].update(shapes)
        dry_shapes[i].update(candidates)
    # Una parcel·la veïna pot travessar el límit de dues ortofotos.
    extra = []
    for i, shapes in rejected.items():
        if not shapes:
            continue
        tree = shapely.STRtree(list(shapes))
        missing = [
            p
            for p in all_shapes[i]
            if p.area >= 100
            and p not in seen[i]
            and len(tree.query(p, predicate="dwithin", distance=20))
        ]
        if missing:
            extra.extend(areas(i, missing))
    for i, _, candidates, _ in pool.map(get, extra):
        dry_shapes[i].update(candidates)
out = {}
for i, bad in sorted(rejected.items()):
    if not bad:
        continue
    # Parcel·les cadastrals contigües, incloses les subdivisions petites.
    tree = shapely.STRtree(all_shapes[i])
    # En grups de falsos vasos els carrers i camins separen les parcel·les.
    suspects = shapely.STRtree(list(bad))
    queue = list(bad)
    while queue:
        p = queue.pop()
        dense = len(suspects.query(p, predicate="dwithin", distance=100)) >= 4
        for k in tree.query(p, predicate="dwithin", distance=20 if dense else 0.4):
            q = all_shapes[i][k]
            if q not in bad and q in dry_shapes[i]:
                bad.add(q)
                queue.append(q)

    def box(p):
        return [round(c * 10) for c in p.bounds]

    # Protegeix els vasos reals dins del rectangle d'una parcel·la irregular.
    boxes = [box(p) for p in bad]
    keep = [
        box(p)
        for p in all_shapes[i]
        if p not in bad
        and any(
            a <= p.bounds[0] * 10 + 1
            and b <= p.bounds[1] * 10 + 1
            and c >= p.bounds[2] * 10 - 1
            and d >= p.bounds[3] * 10 - 1
            for a, b, c, d in boxes
        )
    ]
    out[i] = [sorted(boxes), sorted(keep)]
print(json.dumps(out, separators=(",", ":")))
