"""Adaptador opcional de fulls LAS/LAZ classificats en el CRS mètric del lot."""
from pathlib import Path

import laspy
import numpy as np
import shapely
from scipy.ndimage import distance_transform_edt, gaussian_filter

from storage import atomic, sha256, write_json


class SheetIndex:
    def __init__(self, directory):
        self.paths = sorted(p for p in directory.rglob("*") if p.is_file() and p.suffix.lower() in (".laz", ".las"))
        if not self.paths:
            raise ValueError("Falten fulls LAS/LAZ")
        boxes = []
        self.crs = set()
        for path in self.paths:
            with laspy.open(path) as f:
                crs = f.header.parse_crs()
                if not crs or not crs.to_epsg():
                    raise ValueError(f"Cal un CRS amb codi EPSG: {path}")
                self.crs.add(crs.to_epsg())
                boxes.append(shapely.box(*f.header.mins[:2], *f.header.maxs[:2]))
        self.tree = shapely.STRtree(boxes)

    def select(self, place):
        if self.crs != {place.crs}:
            raise ValueError("El CRS de tots els fulls LiDAR ha de coincidir amb el del territori")
        return [self.paths[i] for i in sorted(self.tree.query(place.area, predicate="intersects"))]


def rasterize(path):
    # Un metre per cel·la i memòria limitada per full, independent del nombre de punts.
    with laspy.open(path) as f:
        x0, y0 = np.floor(f.header.mins[:2]).astype(int)
        width, height = np.floor(f.header.maxs[:2]).astype(int) + 1 - (x0, y0)
        cells = int(width) * int(height)
        if cells <= 0 or cells > 5_000_000:
            raise ValueError(f"Cal dividir el núvol en fulls de fins a 5 km²: {path}")
        count = np.zeros((3, cells), dtype=np.uint32)
        sums = np.zeros((3, cells), dtype=np.float64)
        for chunk in f.chunk_iterator(500_000):
            col = np.floor(chunk.x).astype(int) - x0
            row = np.floor(chunk.y).astype(int) - y0
            if (col < 0).any() or (row < 0).any() or (col >= width).any() or (row >= height).any():
                raise ValueError(f"Punts fora del full: {path}")
            index = row * width + col
            valid = (chunk.withheld == 0) & (chunk.synthetic == 0)
            for i, cls in enumerate((2, 6, 5)):
                take = valid & (chunk.classification == cls)
                indices = index[take]
                np.add.at(count[i], indices, 1)
                np.add.at(sums[i], indices, np.asarray(chunk.z)[take])

    ground, roof, trees = (sums / np.maximum(count, 1)).reshape(3, height, width)
    known, built, green = (count >= 3).reshape(3, height, width)
    if not known.any():
        raise ValueError(f"Falten punts de terreny de classe 2: {path}")
    distance, nearest = distance_transform_edt(~known, return_indices=True)
    surface = gaussian_filter(ground[tuple(nearest)], 3)
    # Llindar conservador sota teulades grans. El valor zero indica manca de suport.
    above = roof - surface
    supported = built & (distance <= 20) & (above >= 2) & (above < 400)
    roofs = np.where(supported, np.rint(above * 100), 0).astype("<u2")
    # Descartem vegetació baixa, punts sense suport i retorns damunt d'edificis.
    height_m = trees - surface
    canopy = green & ~built & (distance <= 20) & (height_m >= 2) & (height_m < 100)
    surface[distance > 12] = np.nan
    return dict(x=int(x0), y=int(y0), roofs=roofs, canopy=canopy,
                canopy_m=np.where(canopy, height_m, 0).astype("f4"), ground=surface.astype("f4"))


def prepare(files, cache, raw, box, grid):
    """La clau de cada ràster depèn només del full i de l'adaptador."""
    directory = cache / "lidar" / sha256(Path(__file__))
    size = box["maxE"] - box["minE"]
    px = min(4096, size // 4)
    canopy = np.zeros((px, px), dtype=np.uint16)
    sums = np.zeros_like(grid, dtype="f8")
    weights = np.zeros_like(sums)
    footprint = np.zeros_like(grid, dtype=bool)
    sheets = []
    # Ordre estable per a les interseccions i cap retorn comptat dues vegades.
    for digest, path in sorted({digest: path for path, digest in files}.items()):
        raster = directory / (digest + ".npz")
        if not raster.exists():
            with atomic(raster) as tmp:
                np.savez_compressed(tmp, **rasterize(path))
        with np.load(raster) as data:
            roofs = data["roofs"][::-1]
            height, width = roofs.shape
            x = int(data["x"]) - box["minE"]
            z = box["maxN"] - int(data["y"]) - height
            name = f"roofs-{len(sheets)}.bin"
            roofs.tofile(raw / name)
            sheets.append(dict(x=x, z=z, width=width, height=height, name=name))
            green = data["canopy"][::-1]
            for prior in sheets[:-1]:
                x0, z0 = max(x, prior["x"]), max(z, prior["z"])
                x1 = min(x + width, prior["x"] + prior["width"])
                z1 = min(z + height, prior["z"] + prior["height"])
                if x0 < x1 and z0 < z1:
                    with np.load(directory / (prior["digest"] + ".npz")) as prev:
                        green[z0-z:z1-z, x0-x:x1-x] &= ~prev["canopy"][::-1][
                            z0-prior["z"]:z1-prior["z"], x0-prior["x"]:x1-prior["x"]]
            sheets[-1]["digest"] = digest
            rows, cols = np.nonzero(green)
            u = np.floor((cols + x + 0.5) * px / size).astype(int)
            v = np.floor((rows + z + 0.5) * px / size).astype(int)
            ok = (u >= 0) & (v >= 0) & (u < px) & (v < px)
            np.add.at(canopy, (v[ok], u[ok]), 1)
            # Mostreig als centres del DEM. Transició gradual als límits del full.
            centers = (np.arange(len(grid)) + 0.5) * size / len(grid)
            ix, iz = np.floor(centers - x).astype(int), np.floor(centers - z).astype(int)
            cols = np.flatnonzero((ix >= 0) & (ix < width))
            rows = np.flatnonzero((iz >= 0) & (iz < height))
            u, v = ix[cols], iz[rows]
            surface = data["ground"][::-1][np.ix_(v, u)]
            edge = np.minimum(np.minimum(u, width - 1 - u), np.minimum(v, height - 1 - v)[:, None])
            region = np.ix_(rows, cols)
            delta = surface - grid[region]
            valid = np.abs(delta) < 30
            footprint[region] = True
            weight = np.where(valid, np.minimum((edge + 1) / 60, 1), 0)
            sums[region] += np.where(valid, delta, 0) * weight
            weights[region] += weight
    # La vora que s'ha de fondre amb el DEM és la del mosaic, no la de
    # cadascun dels fulls. Un límit interior no ha de produir una vall.
    border = distance_transform_edt(np.pad(footprint, 1))[1:-1, 1:-1]
    blend = np.clip((border - .5) * (size / len(grid)) / 60, 0, 1)
    np.divide(sums, weights, out=sums, where=weights > 0)
    grid += sums * blend
    for sheet in sheets:
        del sheet["digest"]
    np.clip(canopy * (235 * (px / size) ** 2), 0, 235).astype("u1").tofile(raw / "canopy.bin")
    write_json(raw / "lidar.json", sheets)
