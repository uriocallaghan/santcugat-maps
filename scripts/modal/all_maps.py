from pathlib import Path

import modal

app = modal.App("atles-947")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(
        "nodejs-wheel>=22,<23",
        "osmium==4.1.1",
        "pyproj==3.7.1",
        "rasterio==1.4.3",
        "shapely==2.1.2",
        "numpy>=1.24,<3",
        "laspy[lazrs]==2.5.4",
        "scipy>=1.10,<2",
    )
    .pip_install("pillow", "zopfli")
    .workdir("/work")
    .add_local_file("package.json", "/work/package.json", copy=True)
    .add_local_file("package-lock.json", "/work/package-lock.json", copy=True)
    .run_commands("node -v && npm ci --no-audit --no-fund")
    .add_local_dir("scripts", "/work/scripts", ignore=["**/__pycache__/**"])
    .add_local_dir("src", "/work/src")
)


volume = modal.Volume.from_name("atles-947-rc1-1218")
models = modal.Volume.from_name("atles-alcaries-2021-23", create_if_missing=True)
shared = Path("/shared")
cache = Path("/tmp/atlas")


def inputs():
    import json
    import os
    import shutil
    import sys
    import zipfile

    os.chdir("/work")
    sys.path.insert(0, "/work/scripts/atlas")
    import catalog
    import storage

    cache.mkdir(exist_ok=True)
    index = json.loads((shared / "index.json").read_bytes())
    db = cache / index["db"]
    if not db.exists():
        shutil.copyfile(shared / db.name, db)
    if storage.sha256(db) != index["sha"]:
        raise ValueError("Índex alterat")
    with zipfile.ZipFile(shared / "Fonts-regionals.zip") as z:
        for name in z.namelist():
            if (
                name.endswith((".tif", "bounds.json", "centers.json"))
                or name
                in (
                    "b08",
                    "b17",
                    "b25",
                    "b43",
                )
            ) and not (cache / name).exists():
                z.extract(name, cache)
    return catalog.catalog(cache), (db, index["pbf"])


def surfaces(place, index):
    import gzip
    import json
    import sqlite3
    from contextlib import closing

    import osm
    import shapely
    from pyproj import Transformer

    project = Transformer.from_crs(place.crs, 4326, always_xy=True)
    area = shapely.transform(
        place.area.buffer(100), project.transform, interleaved=False
    )
    records, coast = [], []
    with closing(sqlite3.connect(index[0])) as db:
        for kind, oid, tags, geom, _ in osm.features(db, area):
            if kind == "node":
                continue
            tags = json.loads(tags)
            if tags.get("natural") == "coastline" and kind == "way":
                coast.append(geom.exterior if geom.geom_type == "Polygon" else geom)
            if tags.get("natural") != "water" and tags.get("landuse") not in (
                "farmland",
                "orchard",
                "vineyard",
                "basin",
                "reservoir",
            ):
                continue
            if geom.geom_type == "Polygon":
                geom = shapely.MultiPolygon([geom])
            if geom.geom_type == "MultiPolygon":
                records.append((oid, tags, shapely.to_geojson(geom)))
    for i, sea in enumerate(osm.sea_polygons(area, coast)):
        records.append(
            (
                -i - 1,
                {"natural": "water", "water": "sea"},
                shapely.to_geojson(shapely.MultiPolygon([sea])),
            )
        )
    return gzip.compress(json.dumps([index[1], records]).encode(), compresslevel=2)


def one(place, index, work, regional=False):
    import io
    import subprocess
    import sys
    import zipfile
    from types import SimpleNamespace

    import build
    import lidar

    code = place.id
    orig, compact, bundle, final = [
        work / name for name in ("orig", "compact", "bundle", "final")
    ]
    if place.cadastre:
        name = f"A.ES.SDGC.BU.{place.cadastre['code']}.zip"
        with zipfile.ZipFile(shared / "Cadastre.zip") as z:
            z.extract(name, cache)
    opts = []
    sheets = None
    if code == "082055":
        with zipfile.ZipFile(shared / "Pilot-LiDAR.zip") as z:
            sheet = Path(z.extract("lidar-test/423591.laz", work))
        sheets = lidar.SheetIndex(sheet.parent)
        opts = ["--lidar", str(sheet), "--terrain", str(cache)]
    args = SimpleNamespace(
        cache=cache,
        output=orig,
        sheets=sheets,
        dem=None,
        command="build",
        boundaries=None,
        timeout=3900,
        lidar_credit="LiDAR territorial v3 ICGC (CC BY 4.0), 2021–2023",
    )
    if regional:
        args.height_models = {
            "directory": Path("/models"),
            "version": "ICGC nDSM+CHM 2021-23 4m",
            "plants": work / "plants.bin",
            "credit": "Models d’alçàries i vegetació LiDAR ICGC 2021–2023, CC BY 4.0",
        }
    build.compile_map(place, args, index, build.compiler_id())
    build.compact(orig / code, compact / code, cache=cache)
    build.compact(
        compact / code, bundle / code, bundle=True, originals=orig, cache=cache
    )
    fields = work / "fields.gz"
    fields.write_bytes(surfaces(place, index))
    subprocess.run(
        [
            sys.executable,
            "scripts/atlas/visual.py",
            str(bundle),
            str(final),
            str(fields),
            code,
            *opts,
        ],
        check=True,
    )
    build.verify(final / code)
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED, compresslevel=2) as z:
        for f in (final / code).rglob("*"):
            if f.is_file():
                z.write(f, f.relative_to(final))
        if regional:
            from height_models import tree_blocks

            tree_blocks(work / "plants.bin", work / "blocks.npz")
            z.write(work / "blocks.npz", "logs/" + code + ".npz")
        z.write(cache / "logs" / (code + ".log"), "logs/" + code + ".log")
    return result.getvalue()


def worker(codes, regional):
    import tempfile
    import time
    import traceback

    places, index = inputs()
    for code in codes:
        t = time.monotonic()
        try:
            with tempfile.TemporaryDirectory() as d:
                data = one(places[code], index, Path(d), regional)
            yield code, round(time.monotonic() - t), data, None
        except Exception:  # noqa: BLE001 - registra la traça i continua amb els altres municipis
            log = cache / "logs" / (code + ".log")
            yield (
                code,
                0,
                None,
                traceback.format_exc()[-1200:]
                + (log.read_text()[-800:] if log.exists() else ""),
            )


@app.function(
    image=image,
    volumes={"/shared": volume, "/models": models},
    cpu=(1, 2),
    memory=(3584, 8192),
    timeout=3900,
    max_containers=58,
    scaledown_window=5,
)
def regular(codes, regional):
    yield from worker(codes, regional)


@app.function(
    image=image,
    volumes={"/shared": volume, "/models": models},
    cpu=(1, 3),
    memory=(8192, 20480),
    timeout=5200,
    max_containers=4,
    scaledown_window=5,
)
def large(codes, regional):
    yield from worker(codes, regional)


@app.local_entrypoint()
def main(
    sample: str = "",
    output: str = "data-raw/region-new",
    source: str = "data-raw/dense-web/atlas",
    workers: int = 58,
    regional: bool = False,
):
    import io
    import json
    import tempfile
    import traceback
    import zipfile
    from concurrent.futures import ThreadPoolExecutor, as_completed

    dest = Path(output)
    dest.mkdir(exist_ok=True, parents=True)
    (dest / "logs").mkdir(exist_ok=True)

    def handle(fn, codes):
        if not codes:
            return
        for code, seconds, data, error in fn.remote_gen(codes, regional):
            if error:
                (dest / "logs" / (code + ".err")).write_text(error)
                print("ERROR", code, error[:100], flush=True)
                continue
            with tempfile.TemporaryDirectory(dir=dest) as tmp:
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    z.extractall(tmp)
                (Path(tmp) / "logs" / (code + ".log")).replace(
                    dest / "logs" / (code + ".log")
                )
                if regional:
                    (Path(tmp) / "logs" / (code + ".npz")).replace(
                        dest / "logs" / (code + ".npz")
                    )
                (Path(tmp) / code).rename(dest / code)
            print("OK", code, seconds, len(data), flush=True)

    weights = []
    for f in Path(source).glob("*/current.json"):
        code = f.parent.name
        if sample and code not in sample.split(","):
            continue
        if (dest / code / "current.json").exists():
            continue
        m = json.loads(
            (f.parent / json.loads(f.read_text())["version"] / "map.json").read_text()
        )
        stats = m["atlas"]["counts"]
        weights.append(
            (stats["buildings"] + 10 * stats["roads"] + m["px"] ** 2 / 1500, code)
        )
    weights.sort(reverse=True)
    if not sample and len(list(Path(source).glob("*/current.json"))) != 947:
        raise ValueError("Catàleg incomplet")
    if not 1 <= workers <= 58 or not weights:
        raise ValueError("Lot buit o massa gran")
    if regional and sample:
        heavy, weights = (
            [v for v in weights if v[0] > 190000],
            [v for v in weights if v[0] <= 190000],
        )
    elif not sample and len(weights) >= 900:
        heavy, weights = weights[:4], weights[4:]
    else:
        heavy = []
    bins = [[] for _ in range(min(workers, len(weights)))]
    totals = [0] * len(bins)
    for score, code in weights:
        i = totals.index(min(totals))
        bins[i].append(code)
        totals[i] += score
    print("Lots", len(bins), len(heavy), len(weights), flush=True)
    with ThreadPoolExecutor(max_workers=62) as pool:
        futures = [pool.submit(handle, large, [code]) for _, code in heavy] + [
            pool.submit(handle, regular, codes) for codes in bins
        ]
        for task in as_completed(futures):
            try:
                task.result()
            except Exception:  # noqa: BLE001 - registra la traça i continua amb els altres municipis
                traceback.print_exc()
    missing = [
        code
        for _, code in heavy + weights
        if not (dest / code / "current.json").exists()
    ]
    print("Pendents", len(missing), missing, flush=True)
    if missing:
        raise RuntimeError("Lot incomplet")
