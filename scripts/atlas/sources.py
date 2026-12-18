"""Fonts puntuals del Cadastre i mosaic regional de relleu."""
import math
import re
import shutil
from threading import Lock
from zipfile import ZipFile

import numpy as np
import rasterio
import shapely
from rasterio.features import geometry_mask
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling

from storage import fetch

COPERNICUS = "https://copernicus-dem-30m.s3.amazonaws.com/{0}/{0}.tif"
WARP_LOCK = Lock()


def building_archive(cache, entry):
    name = f"A.ES.SDGC.BU.{entry['code']}"

    def check(path):
        with ZipFile(path) as archive:
            for kind in ("building", "buildingpart"):
                archive.getinfo(f"{name}.{kind}.gml")
            if archive.testzip():
                raise ValueError(f"ZIP corrupte: {name}")

    return fetch(entry["url"], cache / f"{name}.zip", check)


def buildings(archive, raw):
    # El lector GML i les seves memòries cau treballen en coordenades locals.
    directory = raw / "catastro/x"
    directory.mkdir(parents=True)
    if not archive:
        return
    target = directory / archive.stem.split(".")[-1]
    target.mkdir()
    with ZipFile(archive) as z:
        for kind in ("building", "buildingpart", "otherconstruction"):
            filename = f"{archive.stem}.{kind}.gml"
            if kind == "otherconstruction" and filename not in z.namelist():
                continue
            with z.open(filename) as src, (target / filename).open("wb") as dest:
                # El lector de volums treballa directament en les coordenades de l'ICGC.
                header = src.read(16384)
                crs = re.search(rb'srsName="([^"]+)"', header)
                if crs and not crs[1].endswith(b":25831"):
                    raise ValueError(f"{filename}: cal reprojecció del Cadastre a EPSG:25831")
                dest.write(header)
                shutil.copyfileobj(src, dest)


def dem_tiles(cache, area):
    def check(path):
        with rasterio.open(path) as src:
            if not src.crs or not src.count:
                raise ValueError("GeoTIFF sense CRS o dades")

    west, south, east, north = area.bounds
    for y in range(math.floor(south), math.ceil(north)):
        for x in range(math.floor(west), math.ceil(east)):
            # Copernicus omet les cel·les de mar obert que pot tocar el quadrat del mapa.
            if not area.intersects(shapely.box(x, y, x + 1, y + 1)):
                continue
            lat = f"{'N' if y >= 0 else 'S'}{abs(y):02}"
            lon = f"{'E' if x >= 0 else 'W'}{abs(x):03}"
            name = f"Copernicus_DSM_COG_10_{lat}_00_{lon}_00_DEM"
            yield fetch(COPERNICUS.format(name), cache / (name + ".tif"), check)


def terrain(place, tiles, raw, resolution, lidar_files=(), cache=None):
    box = place.info()["bbox"]
    grid = terrain_grid(box, place.crs, tiles, resolution, place.area)
    if raw is None:
        return
    if lidar_files:
        from lidar import prepare
        prepare(lidar_files, cache, raw, box, grid)
    pixels = grid.shape[0]
    step = (box["maxE"] - box["minE"]) / pixels
    with (raw / "dem.asc").open("w") as f:
        f.write(f"NCOLS {pixels}\nNROWS {pixels}\nXLLCORNER {box['minE']}\n"
                f"YLLCORNER {box['minN']}\nCELLSIZE {step}\nNODATA_VALUE -9999\n")
        np.savetxt(f, grid, fmt="%.2f")


def terrain_grid(box, crs, tiles, resolution, area=None):
    width = box["maxE"] - box["minE"]
    pixels = math.ceil(width / resolution)
    step = width / pixels
    transform = from_origin(box["minE"], box["maxN"], step, step)
    grid = np.full((pixels, pixels), np.nan, dtype="float32")
    # Serialitza les operacions en memòria de GDAL. Les compilacions Node són independents.
    with WARP_LOCK:
        for tile in tiles:
            with rasterio.open(tile) as src:
                if not src.crs or src.transform.is_identity:
                    raise ValueError(f"Relleu sense georeferència: {tile}")
                reproject(rasterio.band(src, 1), grid, dst_transform=transform, dst_crs=crs,
                          init_dest_nodata=False, dst_nodata=np.nan, resampling=Resampling.bilinear)
        missing = ~np.isfinite(grid)
        if missing.any():
            if area is not None and (missing & geometry_mask([area], grid.shape, transform, invert=True)).any():
                raise ValueError("El relleu no cobreix tot el terme")
            grid[missing] = 0
    return grid
