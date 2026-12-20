import modal
from pathlib import Path

app = modal.App("atles-parcelles")
image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "osmium==4.1.1", "pyproj==3.7.1", "shapely==2.1.2"
)


@app.function(image=image, cpu=2, memory=4096, timeout=390, max_containers=1, retries=0)
def extract(boxes):
    import osmium, shapely, hashlib, urllib.request, zipfile, pyproj, gzip, json

    urllib.request.urlretrieve(
        "https://github.com/uriocallaghan/santcugat-maps/releases/download/atles-v3-rc1/Fonts-regionals.zip",
        "src.zip",
    )
    with open("src.zip", "rb") as f:
        if (
            hashlib.file_digest(f, "sha256").hexdigest()
            != "75e2c6b1a7ebb046224790561d769a3d6649ee0a3673254cf7f5db82ff15620e"
        ):
            raise ValueError("SHA-256 incorrecte")
    with zipfile.ZipFile("src.zip") as z:
        z.extract("cataluna.osm.pbf")
    trans = pyproj.Transformer.from_crs(25831, 4326, always_xy=True)
    mask = shapely.union_all([shapely.box(*trans.transform_bounds(*b)) for b in boxes])
    shapely.prepare(mask)
    out = []
    factory = osmium.geom.WKBFactory()
    stream = (
        osmium.FileProcessor("cataluna.osm.pbf")
        .with_locations()
        .with_areas()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
        .with_filter(
            osmium.filter.KeyFilter(
                "landuse", "natural", "water", "roof:material", "building:material"
            )
        )
    )
    for obj in stream:
        tags = dict(obj.tags)
        if not (
            tags.get("landuse")
            in ("farmland", "orchard", "vineyard", "reservoir", "basin")
            or tags.get("natural") == "water"
            or "roof:material" in tags
        ):
            continue
        try:
            g = shapely.from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
        except (RuntimeError, ValueError, osmium.InvalidLocationError):
            continue
        if mask.intersects(g):
            out.append([obj.id, tags, shapely.to_geojson(g)])
    print("elements", len(out))
    with open("cataluna.osm.pbf", "rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    return gzip.compress(json.dumps([digest, out]).encode())


@app.local_entrypoint()
def run(source: str = "data-raw/dense-web/atlas"):
    import json

    boxes = []
    for id in [
        "250030",
        "170947",
        "081141",
        "082055",
        "170329",
        "080193",
        "170792",
        "081878",
        "082798",
        "431482",
    ]:
        folder = Path(source, id)
        version = json.loads((folder / "current.json").read_text())["version"]
        m = json.loads((folder / version / "map.json").read_text())
        b = m["atlas"]["bbox"]
        boxes.append([b[k] for k in ("minE", "minN", "maxE", "maxN")])
    Path("data-raw/fields.json.gz").write_bytes(extract.remote(boxes))
