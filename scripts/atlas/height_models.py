"""Models nDSM i CHM coregistrats. El píxel es refereix al centre de la cel·la."""

import hashlib
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window, from_bounds
from storage import write_json


def sample(directory, box, crs, raw, step=4):
    datasets = []
    left, top = box["minE"], box["maxN"]
    with rasterio.Env(GDAL_CACHEMAX=67108864):
        for key in ["ndsm", "chm"]:
            path = Path(directory) / f"{key}{step}.tif"
            with rasterio.open(path, overview_level={4: 1, 2: 0}[step]) as ds:
                if (
                    ds.crs.to_epsg() != crs
                    or ds.res != (step, step)
                    or ds.nodata is None
                ):
                    raise ValueError(f"GeoTIFF incompatible: {key}")
                if not datasets:
                    window = from_bounds(
                        left, box["minN"], box["maxE"], top, transform=ds.transform
                    )
                    col, row = (
                        int(np.floor(window.col_off)),
                        int(np.floor(window.row_off)),
                    )
                    w = int(np.ceil(window.col_off + window.width)) - col
                    h = int(np.ceil(window.row_off + window.height)) - row
                    bounds = Window(col, row, w, h)
                    transform = ds.window_transform(bounds)
                    origin = ds.transform
                if ds.transform != origin:
                    raise ValueError("Models desalineats")
                crop = bounds.intersection(Window(0, 0, ds.width, ds.height))
                data = np.full((h, w), ds.nodata, dtype="float32")
                i, j = int(crop.row_off - row), int(crop.col_off - col)
                data[i : i + int(crop.height), j : j + int(crop.width)] = ds.read(
                    1, window=crop
                )
                if data.shape != (h, w) or not np.isfinite(data).all():
                    raise ValueError(f"Finestra incompleta: {key}")
                datasets.append(data)
    surface, green = datasets
    valid = (surface >= 0) & (surface < 400)
    if not valid.any():
        raise ValueError("Fora de cobertura")
    # El CHM pot ser NoData allà on no hi ha vegetació.
    supported = valid & (surface >= 2) & (green < 1)
    roofs = np.where(supported, np.rint(surface * 100), 0).astype("<u2")
    roofs.tofile(raw / "model.bin")
    desc = {
        "x": transform.c - left,
        "z": top - transform.f,
        "width": w,
        "height": h,
        "step": step,
    }
    write_json(raw / "model.json", desc)
    size = box["maxE"] - left
    px = min(4096, size // 4)
    ctr = (np.arange(px) + 0.5) * size / px
    col = np.floor((ctr - desc["x"]) / step).astype(int)
    row = np.floor((ctr - desc["z"]) / step).astype(int)
    plants = np.where((green >= 0) & (green < 90), np.rint(green * 2), 255).astype("u1")
    plants[np.ix_(row, col)].tofile(raw / "plants.bin")
    return {
        "step": step,
        "valid": int(valid.sum()),
        "trees": int(((green >= 2) & (green < 90)).sum()),
        "digest": hashlib.sha256(roofs.tobytes() + plants.tobytes()).hexdigest(),
    }


def tree_blocks(path, output):
    """Blocs de 4×4 píxels. Conservar les sumes permet tornar a agregar sense biaix."""
    data = np.fromfile(path, dtype="u1")
    px = int(np.sqrt(data.size))
    data = data.reshape(px, px)
    pad = (-px) % 4
    a = np.pad(data, ((0, pad), (0, pad)), constant_values=255)

    def total(v):
        return v.reshape(len(a) // 4, 4, len(a) // 4, 4).sum(axis=(1, 3), dtype="u2")

    tree = (a >= 4) & (a < 180)
    np.savez_compressed(
        output, px=px, known=total(a < 255), count=total(tree), height=total(a * tree)
    )
