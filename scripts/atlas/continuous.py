"""Resample original shader inputs on one shared UTM grid. Never bake colours or lighting."""

import gzip
import json
import sys
import io
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import maximum_filter

root, out = map(Path, sys.argv[1:3])
out.mkdir(exist_ok=True, parents=True)
side = 8192
ids = np.zeros((side, side), "<u2")
layers = np.zeros((side, side, 7), np.uint8)
towns = []
for k, path in enumerate(sorted(root.glob("*/current.json")), 1):
    p = json.loads(path.read_text())
    m = p["meta"]
    a, box = m["atlas"], m["bbox"]
    folder = path.parent / p["version"]
    x, y = (box["minE"] - 246000) / 36, (4766000 - box["maxN"]) / 36
    w = m["size"] / 36
    l, t, r, b = map(round, (x, y, x + w, y + w))
    shape = r - l, b - t
    area = np.s_[t:b, l:r]

    def layer(name, mode="RGB", method=Image.Resampling.BOX):
        with Image.open(folder / (name + ".webp")) as im:
            return np.asarray(
                (im.getchannel(0) if mode == "L" else im).resize(shape, method)
            )

    mask = layer("mask", "L") >= 122
    land = layer(
        "surface" if a.get("surface") else "cover", "L", Image.Resampling.NEAREST
    )
    crowns = layer("crowns" if a.get("crowns") else "fx_r")
    relief = layer("fx_gb")
    if a.get("grid"):
        dem = (
            np.frombuffer(gzip.decompress((folder / "grid.bin.gz").read_bytes()), "<i4")
            .cumsum()
            .reshape((a["grid"],) * 2)
            .astype("f")
            / 10
        )
    else:
        packed = np.asarray(Image.open(folder / "height.webp")).astype("f")
        dem = packed[:, :, 1] * 256 + packed[:, :, 2]
    h = (
        np.asarray(Image.fromarray(dem).resize(shape, Image.Resampling.BILINEAR))
        .clip(0, 65535)
        .astype("uint16")
    )
    layers[area][mask] = np.stack(
        [
            land,
            crowns[:, :, 0],
            crowns[:, :, 1],
            relief[:, :, 1],
            relief[:, :, 2],
            h >> 8,
            h & 255,
        ],
        2,
    )[mask]
    ids[area][mask] = k
    towns.append(
        [
            a["id"],
            a["name"],
            round(box["minE"] + a["view"]["x"]),
            round(box["maxN"] - a["view"]["z"]),
            box["minE"],
            box["maxN"],
        ]
    )
    if k % 100 == 0:
        print(k, flush=True)
assert len(towns) == 947
for i in range(0, side, 256):
    sl = slice(max(0, i - 1), i + 257)
    v = ids[sl]
    holes = (v == 0) & (maximum_filter(v, 3) > 0)
    for dx, dy in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
        src = np.roll(v, (dy, dx), (0, 1))
        yy, xx = np.nonzero(holes & (src > 0) & (v == 0))
        v[yy, xx] = src[yy, xx]
        layers[sl][yy, xx] = layers[sl][(yy - dy) % len(v), (xx - dx) % side]
lookup = ids[1::2, 1::2]
rows, runs = [0], []
for row in lookup:
    x = np.r_[0, np.flatnonzero(row[1:] != row[:-1]) + 1]
    runs.append(np.stack([x, row[x]], 1).astype("<u2"))
    rows.append(rows[-1] + len(x))
(out / "towns.bin").write_bytes(
    np.asarray(rows, "<u4").tobytes() + np.concatenate(runs).tobytes()
)
(out / "towns.bin.gz").write_bytes(gzip.compress((out / "towns.bin").read_bytes(), mtime=0))
(out / "towns.json").write_text(
    json.dumps(towns, ensure_ascii=False, separators=(",", ":"))
)


# Pack the same numeric channels the municipal loader consumes. The active
# plate is applied in WebGL at runtime, including during zoom.
def package(key, x, y, width, px):
    region = np.s_[y : y + width, x : x + width]
    a = layers[region]
    mask = ids[region] > 0
    data = bytearray()
    entries = {}

    def add(name, image, lossless=True, method=Image.Resampling.BOX):
        buf = io.BytesIO()
        if image.size != (px, px):
            image = image.resize((px, px), method)
        image.save(buf, "WEBP", method=1, lossless=lossless, quality=78)
        entries[name + ".webp"] = [len(data), buf.tell()]
        data.extend(buf.getvalue())

    add("surface", Image.fromarray(a[:, :, 0]), True, Image.Resampling.NEAREST)
    add("mask", Image.fromarray(mask.astype("uint8") * 255))
    add(
        "crowns",
        Image.fromarray(
            np.stack([a[:, :, 1], a[:, :, 2], np.zeros_like(a[:, :, 0])], 2)
        ),
        False,
    )
    add(
        "fx_gb",
        Image.fromarray(
            np.stack([np.zeros_like(a[:, :, 0]), a[:, :, 3], a[:, :, 4]], 2)
        ),
        False,
    )
    head = json.dumps(entries).encode()
    (out / (key + ".pack")).write_bytes(len(head).to_bytes(4, "little") + head + data)
    height = Image.fromarray(
        np.stack([np.zeros_like(a[:, :, 0]), a[:, :, 5], a[:, :, 6]], 2)
    )
    height.resize((px // 2, px // 2), Image.Resampling.NEAREST).save(
        out / (key + ".webp"), lossless=True, method=1
    )
    print(key, len(data), flush=True)


package("cat", 0, 0, 8192, 1536)
package("cat-hi", 0, 0, 8192, 3072)
for j in range(7):
    for i in range(7):
        package(f"cat-{i}-{j}", 1024 * i, 1024 * j, 2048, 2048)
