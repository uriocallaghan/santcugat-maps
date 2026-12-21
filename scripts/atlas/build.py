"""Compilació aïllada i publicació atòmica de paquets estàtics."""
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer

import osm
import sources
from catalog import ID
from storage import atomic, sha256, write_json

ROOT = Path(__file__).resolve().parents[2]
RASTERS = ("cover", "fx", "fx_gb", "fx_r", "mask", "height", "lamps")
COPERNICUS_CREDIT = (
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH "
    "2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved"
)


def compiler_id():
    files = [ROOT / "package-lock.json", ROOT / "scripts/atlas/requirements.txt",
             ROOT / "scripts/atlas/requirements-lidar.txt"]
    for pattern in ("scripts/*.mjs", "scripts/atlas/*.py", "src/*gen.js", "src/roofdir.js",
                    "src/pools.js", "src/pool-exclusions.json"):
        files.extend(sorted(ROOT.glob(pattern)))
    return hashlib.sha256("".join(map(sha256, files)).encode()).hexdigest()


def viewer_metadata(meta):
    """Metadades de pantalla. El JSON complet continua accessible des dels crèdits."""
    atlas = {k: v for k, v in meta["atlas"].items() if k not in {
        "compiler", "counts", "cadastre", "sources", "osmElements", "heightData", "measuredRoofs"
    }}
    return {**meta, "atlas": atlas}


def validate(folder, code):
    meta = json.loads((folder / "map.json").read_bytes())
    atlas = meta["atlas"]
    bbox = atlas["bbox"]
    if (atlas["schema"] != 1 or atlas["id"] != code or meta["bbox"] != bbox
            or meta["size"] != bbox["maxE"] - bbox["minE"]
            or meta["size"] != bbox["maxN"] - bbox["minN"]):
        raise ValueError(f"{code}: metadades incompatibles")
    if not meta["flatTiles"] or not meta["chunks"] or not atlas["counts"]["roads"]:
        raise ValueError(f"{code}: falta geometria de carrers o edificis")
    if atlas["cadastre"] and not atlas["counts"]["cadastre"]:
        raise ValueError(f"{code}: el GML no ha produït volums dins del municipi")
    if (folder / "map.json.gz").exists():
        decoded = gzip.decompress((folder / "map.json.gz").read_bytes())
        if decoded != (folder / "map.json").read_bytes() and json.loads(decoded) != viewer_metadata(meta):
            raise ValueError("Les metadades comprimides no coincideixen")
    if atlas.get("grid"):
        grid = gzip.decompress((folder / "grid.bin.gz").read_bytes())
        if len(grid) != 4 * atlas["grid"] ** 2:
            raise ValueError("Graella de relleu incorrecta")
    extra = tuple(k for k in ("focus", "crowns", "surface") if atlas.get(k))
    for name in RASTERS + extra:
        if name == "height" and atlas.get("grid"):
            continue
        if name == "fx" and atlas.get("compact"):
            continue
        with (folder / f"{name}.webp").open("rb") as f:
            header = f.read(12)
            if (header[:4] != b"RIFF" or header[8:] != b"WEBP"
                    or int.from_bytes(header[4:8], "little") + 8 != os.fstat(f.fileno()).st_size):
                raise ValueError(f"Ràster incorrecte: {name}")
    files = [{"f": "lanes.bin"}]
    for key in ("flatTiles", "chunks", "roofChunks"):
        files.extend(meta[key])
    packs = {}
    for tile in files:
        name = tile["f"]
        if Path(name).name != name or not name.endswith(".bin"):
            raise ValueError(f"Nom de peça incorrecte: {name}")
        binary = folder / name
        if atlas.get("bundled") and name != "lanes.bin":
            group, start, length = tile["pack"]
            if not all(type(i) is int and i >= 0 for i in (group, start, length)):
                raise ValueError(f"Interval incorrecte: {name}")
            if group not in packs:
                packs[group] = (folder / f"{group}.pack").read_bytes()
            data = packs[group][start:start + length]
            if len(data) != length:
                raise ValueError(f"Peça truncada: {name}")
        else:
            data = (folder / (name + ".gz")).read_bytes()
        raw = gzip.decompress(data)
        if not raw or (not atlas.get("compact") and raw != binary.read_bytes()):
            raise ValueError(f"Peça incorrecta: {name}")
    return atlas["counts"]


def current_version(directory):
    pointer = json.loads((directory / "current.json").read_bytes())
    version = pointer["version"]
    if not re.fullmatch("[0-9a-f]{64}", version):
        raise ValueError("Versió incorrecta")
    return version


def search_index(output):
    # Els lots independents poden acabar alhora. Serialitzem només la lectura
    # dels punters i la publicació de l'índex, que inclou també els lots anteriors.
    import fcntl

    output.mkdir(parents=True, exist_ok=True)
    lock = os.open(output, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        entries = []
        for pointer in sorted(output.glob("*/current.json")):
            directory = pointer.parent
            if not ID.fullmatch(directory.name):
                continue
            try:
                version = current_version(directory)
                atlas = json.loads((directory / version / "map.json").read_bytes())["atlas"]
                if atlas["id"] == directory.name and atlas["schema"] == 1:
                    entries.append(dict(id=directory.name, name=atlas["name"]))
            except (OSError, ValueError, KeyError, TypeError) as exc:
                print(f"{directory.name}: paquet omès del cercador ({exc})")
        write_json(output / "search.json", entries)
        return len(entries)
    finally:
        os.close(lock)


def verify(directory, fingerprint=None, version=None):
    version = version or current_version(directory)
    folder = directory / version
    manifest = folder / "manifest.json"
    if sha256(manifest) != version:
        raise ValueError("Manifest alterat")
    data = json.loads(manifest.read_bytes())
    if fingerprint and fingerprint != data["fingerprint"]:
        return False
    for name, checksum in data["files"].items():
        if Path(name).name != name:
            raise ValueError(f"Nom de fitxer incorrecte: {name}")
        if sha256(folder / name) != checksum:
            raise ValueError(f"Fitxer alterat: {name}")
    validate(folder, directory.name)
    return True


def grid_sources(atlas, cache):
    inputs = atlas.get("sources", {})
    if not cache or inputs.get("lidar") or inputs.get("terrainStep") != 25:
        return []
    tiles = []
    for name, digest in inputs.get("terrain", {}).items():
        path = cache / name
        if Path(name).name != name or not path.is_file() or source_digest(path) != digest:
            return []
        tiles.append(path)
    return tiles


def compact(source, destination, bundle=False, originals=None, cache=None):
    """Exporta una versió verificada sense canviar el paquet de treball."""
    version = current_version(source)
    verify(source, version=version)
    folder = source / version
    manifest = json.loads((folder / "manifest.json").read_bytes())
    atlas = json.loads((folder / "map.json").read_bytes())["atlas"]
    repack = atlas.get("bundled") and bundle
    if repack and originals:
        raise ValueError("En reagrupar paquets les textures ja estan incloses. Omet --originals.")
    if (atlas.get("bundled") and not bundle) or (bundle and not atlas.get("compact")):
        raise ValueError("compact requereix originals i bundle requereix paquets compactes")
    indexer = ROOT / "scripts/atlas" / ("bundle.mjs" if bundle else "bounds.mjs")
    dependencies = [indexer, ROOT / "package-lock.json", Path(__file__)]
    dependencies.extend(ROOT / "src" / name for name in
                        ("bldgen.js", "flatgen.js", "roofgen.js", "roofdir.js", "decode.js",
                         "pools.js", "pool-exclusions.json"))
    original = None
    tiles = []
    if bundle:
        dependencies.extend(ROOT / path for path in ("scripts/atlas/first-view.mjs", "scripts/atlas/dense.mjs", "scripts/pack-mesh.mjs", "src/tile-window.js"))
    if bundle and not repack:
        dependencies.extend(ROOT / path for path in ("scripts/atlas/raster.mjs", "scripts/atlas/sources.py", "src/elevation.js"))
        tiles = grid_sources(atlas, cache)
        if originals:
            base = originals.resolve() / source.name
            original = base / current_version(base)
            verify(base, version=original.name)
            for layer in ("fx_gb.webp", "fx_r.webp"):
                if sha256(original / layer) != manifest["files"][layer]:
                    raise ValueError("Textures incompatibles amb l'original")
            dependencies.append(original / "fx.webp")
    fingerprint = hashlib.sha256((version + str(bool(tiles)) + "".join(map(sha256, dependencies))).encode()).hexdigest()
    destination.mkdir(parents=True, exist_ok=True)
    try:
        if verify(destination, fingerprint):
            return "verificat i reutilitzat"
    except (OSError, KeyError, ValueError, TypeError, EOFError):
        pass
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        output = Path(tmp) / "package"
        output.mkdir()
        for name in manifest["files"]:
            if name.endswith(".bin") or name in ("fx.webp", "map.json", "map.json.gz"):
                continue
            if repack and name.endswith(".pack"):
                continue
            if bundle and not repack and name.endswith(".bin.gz") and name != "lanes.bin.gz":
                continue
            shutil.copyfile(folder / name, output / name)
        # L'índex espacial es calcula sobre les peces descodificades pel mateix visor.
        if tiles:
            grid = sources.terrain_grid(atlas["bbox"], atlas["crs"], tiles, 25)
            cm = np.rint(grid.astype("float64") * 100).astype("<i4").ravel()
            np.diff(cm, prepend=np.int32(0)).tofile(output / "grid.bin")
        cmd = ["node", indexer, folder, output]
        if original:
            cmd.append(original)
        subprocess.run(cmd, check=True)
        if bundle:
            (output / "map.json.gz").write_bytes(gzip.compress((output / "map.json").read_bytes(), mtime=0))
        validate(output, source.name)
        return publish(output, destination, fingerprint)


def publish(output, directory, fingerprint):
    files = {path.name: sha256(path) for path in sorted(output.iterdir())}
    manifest = output / "manifest.json"
    write_json(manifest, dict(fingerprint=fingerprint, files=files))
    version = sha256(manifest)
    destination = directory / version
    try:
        output.rename(destination)
    except OSError:
        if not destination.is_dir():
            raise
        # Mateixa versió en una represa o concurrència. Repara només peces malmeses.
        for filename, digest in {**files, "manifest.json": version}.items():
            target = destination / filename
            if not target.is_file() or sha256(target) != digest:
                os.replace(output / filename, target)
    pointer = dict(version=version)
    if "map.json.gz" in files:
        pointer["gz"] = True
    write_json(directory / "current.json", pointer)
    return version


@lru_cache(maxsize=64)
def source_digest(path):
    return sha256(path)


def osm_layer(cache, database, pbf_hash, area):
    """Identitat del contingut local independent dels canvis del PBF fora de l'àrea."""
    extractor = sha256(Path(osm.__file__))
    key = hashlib.sha256(area.wkb).hexdigest()
    directory = cache / "extracts" / extractor / pbf_hash
    path = directory / f"{key}.json.gz"
    info = directory / f"{key}.json"
    try:
        record = json.loads(info.read_bytes())
        if sha256(path) == record["gzip"]:
            return path, record["count"], record["digest"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    with atomic(path) as tmp:
        raw = tmp.with_suffix("")
        count = osm.extract(database, area, raw)
        digest = sha256(raw)
        with raw.open("rb") as src, gzip.open(tmp, "wb", compresslevel=2) as out:
            shutil.copyfileobj(src, out)
        checksum = sha256(tmp)
    write_json(info, dict(gzip=checksum, count=count, digest=digest))
    return path, count, digest


def compile_map(place, args, index, compiler):
    database, pbf_hash = index
    project = Transformer.from_crs(place.crs, 4326, always_xy=True)
    area = shapely.transform(place.area, project.transform, interleaved=False)
    tiles = [args.dem] if args.dem else list(sources.dem_tiles(args.cache, area))
    resolution = 5 if args.dem else 25
    if args.command == "check":
        osm.check_coverage(database, area)
        sources.terrain(place, tiles, None, resolution)
        return "cobertura OSM i relleu verificada"

    job = place.info()
    job["schema"] = 1
    job["credits"] = ["© OpenStreetMap contributors (ODbL) https://www.openstreetmap.org/copyright"]
    if not args.boundaries:
        job["credits"].append("Límits i caps de municipi adaptats de l’ICGC (CC BY 4.0) https://www.icgc.cat/")
    archive = None
    if place.cadastre:
        archive = sources.building_archive(args.cache, place.cadastre)
        job["credits"].append("Edificis adaptats de la Dirección General del Catastro (Ministerio de Hacienda) "
                              + place.cadastre["updated"])
    job["credits"].append(args.dem_credit if args.dem else COPERNICUS_CREDIT)
    if args.boundaries:
        job["credits"].append(args.boundary_credit)
    job["sources"] = dict(osm=pbf_hash, boundary=hashlib.sha256(place.area.wkb).hexdigest(),
                          cadastre=sha256(archive) if archive else None,
                          terrainStep=resolution,
                          terrain={t.name: source_digest(t) for t in tiles})
    lidar_files = []
    if args.sheets:
        lidar_files = [(path, source_digest(path)) for path in args.sheets.select(place)]
        if lidar_files:
            job["sources"]["lidar"] = [digest for _, digest in lidar_files]
            job["credits"].append(args.lidar_credit)
    padded = shapely.transform(place.area.buffer(100), project.transform, interleaved=False)
    extract, count, digest = osm_layer(args.cache, database, pbf_hash, padded)
    job["osmElements"] = count
    job["sources"]["osmArea"] = digest
    models = getattr(args, "height_models", None)
    if models:
        job["sources"]["heightModels"] = models["version"]
        job["credits"].append(models["credit"])
    job["compiler"] = compiler
    # El manifest conserva la procedència del paquet que es va compilar.
    # Si el nou PBF dóna exactament el mateix extracte, encara és vàlid.
    local = dict(job["sources"])
    del local["osm"]
    fingerprint = hashlib.sha256(json.dumps(dict(job, sources=local), sort_keys=True).encode()).hexdigest()
    directory = args.output / place.id
    directory.mkdir(parents=True, exist_ok=True)
    try:
        if verify(directory, fingerprint):
            return "verificat i reutilitzat"
    except (OSError, KeyError, ValueError, TypeError, EOFError):
        pass

    with tempfile.TemporaryDirectory(dir=args.cache) as work, tempfile.TemporaryDirectory(dir=directory) as stage:
        raw = Path(work)
        output = Path(stage) / "package"
        rings = [list(ring.coords) for poly in shapely.get_parts(place.area)
                 for ring in (poly.exterior, *poly.interiors)]
        write_json(raw / "boundary.json", rings)
        with gzip.open(extract, "rb") as src, (raw / "osm.json").open("wb") as out:
            shutil.copyfileobj(src, out)
        sources.buildings(archive, raw)
        sources.terrain(place, tiles, raw, resolution, lidar_files, args.cache)
        if models:
            from height_models import sample
            job["heightData"] = sample(models["directory"], job["bbox"], place.crs, raw)
            shutil.copyfile(raw / "plants.bin", models["plants"])
        write_json(raw / "job.json", job)
        env = {**os.environ, "ATLAS_JOB": str(raw / "job.json"), "OUT_DIR": str(output)}
        for key in ("ONLY", "SKIP_RASTER", "LANES_ONLY", "RAILS_ONLY", "QA_OUT"):
            env.pop(key, None)
        log = args.cache / "logs" / f"{place.id}.log"
        log.parent.mkdir(exist_ok=True)
        with log.open("w") as f:
            for script in ("build-map", "pack-data"):
                result = subprocess.run(["node", "--max-old-space-size=12288", f"scripts/{script}.mjs"],
                                        cwd=ROOT, env=env, stdout=f, stderr=subprocess.STDOUT,
                                        timeout=args.timeout)
                if result.returncode:
                    raise RuntimeError(f"{script} ({result.returncode}), vegeu {log}")
        counts = validate(output, place.id)
        version = publish(output, directory, fingerprint)
        return f"{version[:12]} · {counts['buildings']} volums · {counts['roads']} vies"
