"""Un PBF per regió. L'índex conserva la topologia viària i els forats dels multipolígons."""
import json
import math
import sqlite3
from contextlib import closing

import osmium
import shapely
from shapely.geometry import Polygon

from storage import atomic, fetch, sha256

GEOFABRIK = "https://download.geofabrik.de/europe/spain/cataluna/cataluna-latest.osm.pbf"


def regional_index(cache, pbf):
    def check(path):
        with osmium.io.Reader(str(path)) as reader:
            reader.header()

    source = pbf or fetch(GEOFABRIK, cache / "cataluna.osm.pbf", check)
    digest = sha256(source)
    target = cache / f"osm-v1-{digest}.sqlite"
    if not target.exists():
        with atomic(target) as tmp:
            index_pbf(source, tmp)
    return target, digest


KEYS = ("highway", "railway", "public_transport", "building", "landuse", "natural",
        "waterway", "amenity", "leisure", "barrier", "playground", "crossing",
        "traffic_calming", "area:highway", "power", "man_made")


def index_pbf(source, target):
    factory = osmium.geom.WKBFactory()
    stream = (osmium.FileProcessor(str(source)).with_locations()
              .with_areas(osmium.filter.KeyFilter(*KEYS))
              .with_filter(osmium.filter.KeyFilter(*KEYS)))
    with closing(sqlite3.connect(target)) as db:
        # El fitxer és temporal fins que s'ha indexat tot el PBF.
        db.executescript("""
            PRAGMA journal_mode=OFF;
            PRAGMA cache_size=-131072;
            CREATE TABLE osm(id INTEGER PRIMARY KEY, kind TEXT, osm_id INTEGER,
                             tags TEXT, geom BLOB, nodes TEXT);
            CREATE VIRTUAL TABLE bounds USING rtree(id, west, east, south, north);
        """)
        count = skipped = 0
        for obj in stream:
            nodes = None
            try:
                if obj.is_node():
                    kind, oid, wkb = "node", obj.id, factory.create_point(obj)
                elif obj.is_way():
                    kind, oid = "way", obj.id
                    wkb = factory.create_linestring(obj, use_nodes=osmium.geom.ALL)
                    if "highway" in obj.tags:
                        nodes = json.dumps([n.ref for n in obj.nodes])
                elif obj.is_area() and not obj.from_way():
                    kind, oid = "relation", obj.orig_id()
                    wkb = factory.create_multipolygon(obj)
                else:
                    continue
            except (osmium.InvalidLocationError, RuntimeError):
                skipped += 1
                continue
            data = bytes.fromhex(wkb)
            west, south, east, north = shapely.from_wkb(data).bounds
            count += 1
            db.execute("INSERT INTO osm VALUES (?,?,?,?,?,?)",
                       (count, kind, oid, json.dumps(dict(obj.tags)), data, nodes))
            db.execute("INSERT INTO bounds VALUES (?,?,?,?,?)", (count, west, east, south, north))
        if not count:
            raise ValueError("PBF sense elements cartogràfics")
        db.commit()
        print(f"OSM: {count} elements indexats, {skipped} geometries incompletes", flush=True)


def points(line):
    return [{"lon": lon, "lat": lat} for lon, lat in line.coords]


def members(poly):
    return [{"role": "outer", "geometry": points(poly.exterior)},
            *({"role": "inner", "geometry": points(ring)} for ring in poly.interiors)]


def sea_polygons(area, coast):
    """OSM orienta la costa amb terra a l'esquerra. El contorn del retall tanca el mar."""
    if not coast:
        return []
    lines = shapely.union_all([area.boundary, *coast])
    faces = [face for face in shapely.get_parts(shapely.polygonize([lines]))
             if area.contains(face.representative_point())]
    tree = shapely.STRtree(faces)
    # La mateixa cara pot tocar centenars de trams. Un únic tram invertit
    # no pot convertir en aigua tot el continent (o en terra tot el mar).
    balance = [0.0] * len(faces)
    for line in coast:
        for part in shapely.get_parts(line.intersection(area)):
            if part.geom_type != "LineString" or not part.length:
                continue
            # Dues mostres a banda i banda del segment més llarg. Si una línia queda
            # oberta a mig terme, les dues cauen a la mateixa cara i la descartem.
            coords = list(part.coords)
            a, b = max(zip(coords, coords[1:]), key=lambda pair: math.dist(*pair))
            scale = 1e-8 / math.dist(a, b)
            dx, dy = (b[1] - a[1]) * scale, (a[0] - b[0]) * scale
            x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            right = tree.query(shapely.Point(x + dx, y + dy), predicate="within")
            left = tree.query(shapely.Point(x - dx, y - dy), predicate="within")
            if len(right) and len(left) and right[0] != left[0]:
                balance[right[0]] += part.length
                balance[left[0]] -= part.length
    return [face for face, score in zip(faces, balance) if score > 0]


def features(db, area):
    shapely.prepare(area)
    west, south, east, north = area.bounds
    rows = db.execute("""
        SELECT kind,osm_id,tags,geom,nodes FROM bounds JOIN osm USING(id)
        WHERE west<=? AND east>=? AND south<=? AND north>=? ORDER BY bounds.id
    """, (east, west, north, south))
    for kind, oid, tags, data, nodes in rows:
        geom = shapely.from_wkb(data)
        if kind == "way" and geom.is_ring:
            geom = Polygon(geom)
        if area.intersects(geom):
            yield kind, oid, tags, geom, nodes


def check_coverage(db_path, area):
    with closing(sqlite3.connect(db_path)) as db:
        for kind, _, tags, _, _ in features(db, area):
            if kind == "way" and "highway" in json.loads(tags):
                return
    raise ValueError("Cap via d'OSM al terme")


def extract(db_path, area, output):
    """Escriu el format out geom que ja entén el compilador, sense consultar Overpass."""
    count = 0
    coast = []
    with closing(sqlite3.connect(db_path)) as db, output.open("w") as f:
        f.write('{"elements":[')
        for kind, oid, tags, geom, nodes in features(db, area):
            el = {"type": kind, "id": oid, "tags": json.loads(tags)}
            if kind == "node":
                el.update(lon=geom.x, lat=geom.y)
            elif kind == "way":
                line = geom.exterior if geom.geom_type == "Polygon" else geom
                if el["tags"].get("natural") == "coastline":
                    coast.append(line)
                el["geometry"] = points(line)
                if nodes:
                    el["nodes"] = json.loads(nodes)
            else:
                el["members"] = [m for poly in geom.geoms if area.intersects(poly) for m in members(poly)]
            if count:
                f.write(",")
            f.write(json.dumps(el, separators=(",", ":")))
            count += 1
        for i, sea in enumerate(sea_polygons(area, coast), 1):
            f.write("," + json.dumps(dict(type="relation", id=-i, tags={"natural": "water"},
                                          members=members(sea)), separators=(",", ":")))
        f.write("]}")
    if not count:
        raise ValueError("Cap element d'OSM dins l'àrea. Comprova la cobertura del PBF i el CRS")
    return count
