"""Recupera les classes del sòl d'un paquet inundat sense recompilar-ne els edificis.
python scripts/atlas/repair-surface.py PBF dist/atlas/171387/current.json src/portbou.webp
"""

import json
import sys
from pathlib import Path

import osmium
import shapely
from PIL import Image
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_bounds


def cover(t):
    if "building" in t:
        return 0
    use = t.get("landuse")
    nature = t.get("natural")
    leisure = t.get("leisure")
    if nature == "water" or use in ("reservoir", "basin"):
        return 14
    if use in ("farmland", "farmyard", "orchard", "vineyard", "allotments"):
        return 1
    if (
        use in ("meadow", "grass", "village_green", "recreation_ground")
        or nature == "grassland"
    ):
        return 2
    if nature in ("heath", "scrub"):
        return 3
    if use in (
        "brownfield",
        "construction",
        "greenfield",
        "landfill",
        "quarry",
    ) or nature in ("bare_rock", "sand"):
        return 4
    if use == "forest" or nature == "wood":
        return 5
    if use == "residential":
        return 6
    if use in ("industrial", "commercial", "retail", "railway", "garages"):
        return 7
    if (
        t.get("amenity") in ("school", "university", "college", "hospital")
        or use == "education"
    ):
        return 8
    if use == "cemetery" or t.get("amenity") == "grave_yard":
        return 9
    if leisure == "golf_course":
        return 10
    if leisure in ("park", "garden", "playground"):
        return 11
    if leisure in ("sports_centre", "stadium"):
        return 12
    if leisure == "track":
        return 13
    return 0


def recover(pbf, path, out):
    meta = json.loads(path.read_text())["meta"]
    box = meta["bbox"]
    bounds = box["minE"], box["minN"], box["maxE"], box["maxN"]
    px = meta["px"]
    transform = from_bounds(*bounds, px, px)
    factory = osmium.geom.WKBFactory()
    project = Transformer.from_crs(4326, 25831, always_xy=True).transform
    west, south, east, north = Transformer.from_crs(
        25831, 4326, always_xy=True
    ).transform_bounds(*bounds)
    shapes = []
    filt = osmium.filter.KeyFilter("natural", "landuse", "leisure", "amenity")
    reader = (
        osmium.FileProcessor(pbf)
        .with_locations()
        .with_areas(filt)
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
        .with_filter(filt)
    )
    for obj in reader:
        ring = next(iter(obj.outer_rings()), None)
        if not ring:
            continue
        node = ring[0]
        if not (
            west - 0.15 < node.lon < east + 0.15
            and south - 0.15 < node.lat < north + 0.15
        ):
            continue
        code = cover(obj.tags)
        if not code:
            continue
        geom = shapely.from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
        if not shapely.intersects(geom, shapely.box(west, south, east, north)):
            continue
        shapes.append((shapely.transform(geom, project, interleaved=False), code))
    surface = rasterize(
        sorted(shapes, key=lambda pair: pair[1]),
        out_shape=(px, px),
        transform=transform,
        dtype="uint8",
    )
    print(len(shapes), (surface == 14).mean())
    if (surface == 14).mean() > 0.8:
        raise ValueError("Cobertura no vàlida")
    Image.fromarray(surface).convert("RGB").save(out, lossless=True)


if __name__ == "__main__":
    recover(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
