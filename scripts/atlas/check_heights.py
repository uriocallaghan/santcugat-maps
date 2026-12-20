"""Comprova que les capçades publicades coincideixen amb els blocs CHM de cada terme."""

import argparse
import json
from pathlib import Path

import numpy as np
from build import current_version
from canopy_model import density
from PIL import Image


def check(root, code):
    original = root / "new" / code
    output = root / "accepted" / code
    src = original / current_version(original)
    dst = output / current_version(output)
    meta = json.loads((dst / "map.json").read_bytes())
    atlas = meta["atlas"]
    info = atlas["heightData"]
    if (
        info["step"] != 4
        or not info["valid"]
        or "heightModels" not in atlas["sources"]
        or atlas["id"] != code
        or info["planes"]["measured"] < info["planes"]["changed"]
    ):
        raise ValueError(f"Model incompatible a {code}")
    size = (meta["px"], meta["px"])
    mask = np.array(Image.open(dst / "mask.webp").getchannel("R").resize(size)) > 127
    name = "crowns.webp" if atlas.get("crowns") else "fx_r.webp"
    before, after = [Image.open(folder / name) for folder in [src, dst]]
    d = np.array(before.getchannel("R"))
    pixels = np.array(after.getchannel("R"))
    with np.load(root / "new" / "logs" / (code + ".npz")) as blocks:
        expected, supported = density(
            d, blocks, info["block"] // 4, info["stepDensity"]
        )
    if atlas.get("crowns"):
        green = np.array(before.getchannel("G"))
        if not np.array_equal(green, np.array(after.getchannel("G"))):
            raise ValueError(f"S’ha alterat el pilot de {code}")
        expected[green != 128] = d[green != 128]
    if (
        not np.array_equal(d > 0, pixels > 0)
        or not np.array_equal(expected, pixels)
        or supported != info["supported"]
    ):
        raise ValueError(f"Densitat incorrecta a {code}")
    # Un canvi superior a mig pas no es pot explicar només per la quantificació.
    impact = int(
        np.count_nonzero(
            mask & (np.abs(pixels.astype("i2") - d) > info["stepDensity"] / 2)
        )
    )
    if not impact and not info["planes"]["changed"]:
        raise ValueError(f"Sense canvi dins de {code}")
    return {"id": code, "version": dst.name, "impact": impact, "planes": info["planes"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--count", type=int, default=947)
    args = parser.parse_args()
    records = json.loads((args.root / "accepted/search.json").read_bytes())
    ids = {record["id"] for record in records}
    available = {p.parent.name for p in (args.root / "new").glob("*/current.json")}
    if len(records) != args.count or len(ids) != args.count or ids != available:
        raise ValueError("Catàleg incomplet")
    for code in sorted(ids):
        print(json.dumps(check(args.root, code)), flush=True)


if __name__ == "__main__":
    main()
