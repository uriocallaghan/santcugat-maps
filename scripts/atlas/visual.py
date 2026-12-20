"""Refina paquets agrupats en una sortida independent. Requereix Pillow i zopfli."""

import argparse
import gzip
import hashlib
import json
import math
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import shapely
from build import current_version, publish, search_index, verify
from catalog import ID
from PIL import Image
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from storage import sha256
from zopfli.gzip import compress


def field_axis(polygon):
    # La parcel·la ha de ser allargada, compacta i amb prou superfície.
    if polygon.area < 800:
        return 0
    rect = polygon.minimum_rotated_rectangle
    if rect.geom_type != "Polygon" or polygon.area < 0.72 * rect.area:
        return 0
    a, b, c = list(rect.exterior.coords)[:3]
    if math.dist(a, b) < math.dist(b, c):
        a, c = c, a
    if math.dist(a, b) < 1.65 * math.dist(b, c):
        return 0
    # Eix en coordenades del visor (+z sud), sense sentit de circulació.
    return 1 + round(math.atan2(a[1] - b[1], b[0] - a[0]) * 15 / math.pi) % 15


def annotate(folder, meta, features):
    digest, records = features
    if meta["atlas"]["sources"]["osm"] != digest:
        raise ValueError("Versions d'OSM diferents")
    box = meta["bbox"]
    bounds = tuple(box[k] for k in ("minE", "minN", "maxE", "maxN"))
    project = Transformer.from_crs(4326, meta["atlas"]["crs"], always_xy=True)
    area = shapely.box(*bounds)
    shapes = []
    for _, tags, geo in records:
        land = tags.get("landuse")
        field = land in ("farmland", "orchard", "vineyard")
        if (
            not field
            and tags.get("natural") != "water"
            and land not in ("basin", "reservoir")
        ):
            continue
        geom = shapely.transform(
            shapely.from_geojson(geo), project.transform, interleaved=False
        )
        if not area.intersects(geom):
            continue
        for poly in geom.geoms:
            if not poly.is_valid or poly.is_empty:
                continue
            if field:
                axis = field_axis(poly)
                if axis:
                    shapes.append((poly, 1 + 16 * axis))
            else:
                kind = tags.get("water", land)
                if kind == "sea":
                    shapes.append((poly, 62))
                elif kind in (
                    "river",
                    "canal",
                    "stream",
                    "pond",
                    "basin",
                    "reservoir",
                    "lake",
                ):
                    shapes.append(
                        (poly, 30 if kind in ("river", "canal", "stream") else 46)
                    )
    if not shapes:
        return 0
    side = meta["px"]
    overlay = rasterize(
        shapes,
        out_shape=(side, side),
        transform=from_bounds(*bounds, side, side),
        dtype="uint8",
    )
    base = np.array(Image.open(folder / "cover.webp").getchannel("R"))
    valid = (overlay > 0) & ((overlay & 15) == base)
    if not valid.any():
        return 0
    result = np.where(valid, overlay, base)
    # El visor antic continua llegint cover.webp. El nou només baixa un dels dos.
    target = folder / "surface.webp"
    Image.fromarray(result).save(target, lossless=True, method=6)
    if not np.array_equal(np.array(Image.open(target).getchannel("R")), result):
        raise ValueError("Codificació incorrecta de la coberta")
    meta["atlas"]["surface"] = 1
    return int(valid.sum())


def crowns(folder, meta, path):
    from lidar import rasterize as lidar_raster

    if sha256(path) not in meta["atlas"]["sources"].get("lidar", []):
        raise ValueError("El full no pertany a aquest paquet")
    data = lidar_raster(path)
    box = meta["bbox"]
    side = meta["px"]
    y, x = np.nonzero(data["canopy"])
    u = np.floor((x + data["x"] + 0.5 - box["minE"]) * side / meta["size"]).astype(int)
    v = np.floor((box["maxN"] - data["y"] - y - 0.5) * side / meta["size"]).astype(int)
    valid = (u >= 0) & (v >= 0) & (u < side) & (v < side)
    idx = v[valid] * side + u[valid]
    unique, inverse, count = np.unique(idx, return_inverse=True, return_counts=True)
    mean = np.bincount(inverse, weights=data["canopy_m"][y[valid], x[valid]]) / count
    density = np.array(Image.open(folder / "fx_r.webp").getchannel("R"))
    # Factor relatiu en passos d'1/8, suavitzat pel filtre bilineal. Els buits
    # i les cel·les amb poques mostres conserven el model de capçada del visor.
    supported = (count >= 5) & (density.ravel()[unique] > 0)
    growth = np.full_like(density, 128)
    growth.ravel()[unique[supported]] = (
        np.clip(np.rint(mean[supported] / 7 * 8), 5, 11) * 16
    )
    rgb = np.stack([density, growth, np.zeros_like(density)], axis=2)
    target = folder / "crowns.webp"
    Image.fromarray(rgb).save(target, lossless=True, method=6, quality=100)
    if not np.array_equal(np.array(Image.open(target).convert("RGB")), rgb):
        raise ValueError("S'ha alterat la densitat")
    meta["atlas"]["crowns"] = 1
    print("Capçades", int(supported.sum()), "cel·les amb suport", flush=True)


def terrain_grid(folder, meta, cache, sheet):
    """Recupera el DEM mesurat si reconstrueix exactament el WebP de referència."""
    from lidar import prepare
    from sources import terrain_grid as sample

    inputs = meta["atlas"]["sources"]
    if inputs["lidar"] != [sha256(sheet)]:
        raise ValueError("Calen tots els fulls del mosaic")
    tiles = []
    for name, digest in inputs["terrain"].items():
        if Path(name).name != name or sha256(cache / name) != digest:
            raise ValueError("Font de relleu incorrecta")
        tiles.append(cache / name)
    grid = sample(meta["bbox"], meta["atlas"]["crs"], tiles, inputs["terrainStep"])
    with tempfile.TemporaryDirectory() as tmp:
        prepare([(sheet, inputs["lidar"][0])], cache, Path(tmp), meta["bbox"], grid)
    cm = np.rint(grid.astype("float64") * 100).astype("<i4").ravel()
    np.diff(cm, prepend=np.int32(0)).tofile(folder / "grid.bin")
    # compactHeight compara tots els canals amb el descodificador del visor.
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            """
        import { compactHeight } from './raster.mjs';
        import { readFileSync } from 'node:fs';
        const dir = process.argv[1];
        const m = JSON.parse(readFileSync(dir + '/map.json'));
        await compactHeight(m, dir);
        if (!m.atlas.grid) throw Error('DEM diferent del ràster');
        """,
            folder.resolve(),
        ],
        cwd=Path(__file__).parent,
        check=True,
    )
    meta["atlas"]["grid"] = len(grid)
    target = folder / "grid.bin.gz"
    raw = gzip.decompress(target.read_bytes())
    packed = compress(raw, numiterations=3)
    if len(packed) < target.stat().st_size and gzip.decompress(packed) == raw:
        target.write_bytes(packed)
    print("DEM", target.stat().st_size, "bytes", flush=True)


def recompress(folder, meta, cache):
    # Únicament els grups de la zona inicial. L'ordre i els bytes desinflats han de ser idèntics.
    center = meta["atlas"]["view"]
    groups = {}
    primary = {id(t) for t in meta["chunks"] + meta["flatTiles"] if not t.get("d")}
    for tile in meta["flatTiles"] + meta["chunks"] + meta["roofChunks"]:
        groups.setdefault(tile["pack"][0], []).append(tile)
    saved = 0
    for group, tiles in groups.items():
        if not any(
            abs(t["x"] - center["x"]) < 2700 + t["r"]
            and abs(t["z"] - center["z"]) < 1600 + t["r"]
            and id(t) in primary
            for t in tiles
        ):
            continue
        path = folder / f"{group}.pack"
        original = path.read_bytes()
        new = bytearray()
        for t in sorted(tiles, key=lambda x: x["pack"][1]):
            _, start, size = t["pack"]
            old = original[start : start + size]
            best = old
            if size > 600:
                cached = cache / hashlib.sha256(old).hexdigest()
                if not cached.exists():
                    cached.write_bytes(compress(gzip.decompress(old), numiterations=3))
                candidate = cached.read_bytes()
                if len(candidate) < size and gzip.decompress(
                    candidate
                ) == gzip.decompress(old):
                    best = candidate
            t["pack"] = [group, len(new), len(best)]
            new.extend(best)
        saved += len(original) - len(new)
        path.write_bytes(new)
    return saved


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("fields", type=Path)
    parser.add_argument("ids", nargs="+")
    parser.add_argument("--lidar", type=Path)
    parser.add_argument("--terrain", type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("Cal una sortida nova")
    if any(
        not ID.fullmatch(code) or (args.output / code).is_symlink() for code in args.ids
    ):
        parser.error("Identificador o carpeta de destí incorrectes")
    splitter = Path(__file__).with_name("phone-packs.mjs")
    bundle = splitter.with_name("bundle.mjs")
    revision = (
        sha256(Path(__file__))
        + sha256(splitter)
        + sha256(bundle)
        + sha256(args.fields)
        + (sha256(args.lidar) if args.lidar else "")
    )
    cache = args.output.parent / "zopfli-cache"
    cache.mkdir(parents=True, exist_ok=True)
    features = json.loads(gzip.decompress(args.fields.read_bytes()))
    for code in args.ids:
        source, dest = args.source / code, args.output / code
        verify(source)
        version = current_version(source)
        dest.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest) as tmp:
            stage = Path(tmp) / "new"
            shutil.copytree(source / version, stage)
            (stage / "manifest.json").unlink()
            meta = json.loads((stage / "map.json").read_bytes())
            if args.lidar and meta["atlas"]["sources"].get("lidar"):
                for pack in stage.glob("*.pack"):
                    pack.unlink()
                subprocess.run(
                    ["node", bundle, source / version, stage, "--fine"], check=True
                )
                meta = json.loads((stage / "map.json").read_bytes())
                crowns(stage, meta, args.lidar)
                if args.terrain and not meta["atlas"].get("grid"):
                    terrain_grid(stage, meta, args.terrain, args.lidar)
            n = annotate(stage, meta, features)
            saved = recompress(stage, meta, cache)
            (stage / "map.json").write_text(
                json.dumps(meta, ensure_ascii=False, separators=(",", ":"))
            )
            subprocess.run(["node", splitter, stage], check=True)
            raw = (stage / "map.json").read_bytes()
            packed = compress(raw, numiterations=3)
            if gzip.decompress(packed) != raw:
                raise ValueError("Metadades alterades")
            if len(packed) + 32 < len(raw) or (stage / "map.json.gz").exists():
                (stage / "map.json.gz").write_bytes(packed)
            publish(
                stage, dest, hashlib.sha256((version + revision).encode()).hexdigest()
            )
            verify(dest)
            print(code, n, "cel·les", saved, "bytes estalviats als grups", flush=True)
    search_index(args.output)


if __name__ == "__main__":
    main()
