"""Build regional relief, zoom pyramid and municipality lookup from the published atlas."""

import gzip, json, sys, io
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import maximum_filter

root, out = map(Path, sys.argv[1:3])
out.mkdir(exist_ok=True, parents=True)
side = 16384
ids = np.zeros((side, side), np.uint16)
rgb = np.zeros((side, side, 3), np.uint8)
palette = np.array(
    [
        [int(h[i : i + 2], 16) for i in (0, 2, 4)]
        for h in "b4ad7e d3b77c 99a362 929660 d7c094 596d49 d5c6ae bdaea3 cbb591 a5a37e 93ab66 8ea763 c0b49a cf8d72 527e86 b4ad7e".split()
    ],
    np.float32,
)
towns = []
for k, path in enumerate(sorted(root.glob("*/current.json")), 1):
    p = json.loads(path.read_text())
    m = p["meta"]
    a, box = m["atlas"], m["bbox"]
    folder = path.parent / p["version"]
    x, y = (box["minE"] - 246000) / 18, (4766000 - box["maxN"]) / 18
    w = m["size"] / 18
    left, top, right, bottom = map(round, (x, y, x + w, y + w))
    shape = right - left, bottom - top
    area = np.s_[top:bottom, left:right]
    mask = (
        np.array(
            Image.open(folder / "mask.webp")
            .getchannel(0)
            .resize(shape, Image.Resampling.BILINEAR)
        )
        >= 124
    )
    land = (
        np.array(
            Image.open(folder / ("surface.webp" if a.get("surface") else "cover.webp"))
            .getchannel(0)
            .resize(shape, Image.Resampling.NEAREST)
        )
        & 15
    )
    if a.get("grid"):
        dem = (
            np.frombuffer(gzip.decompress((folder / "grid.bin.gz").read_bytes()), "<i4")
            .cumsum()
            .reshape((a["grid"],) * 2)
            .astype("f")
            / 100
        )
    else:
        packed = np.asarray(Image.open(folder / "height.webp")).astype("f")
        dem = (packed[:, :, 1] * 256 + packed[:, :, 2]) / 10
    height = np.asarray(Image.fromarray(dem).resize(shape, Image.Resampling.BICUBIC))
    dy, dx = np.gradient(height / 18)
    color = palette[land]
    snow = np.clip((height - 1550) / 1150, 0, 0.92)[:, :, None]
    shade = np.clip((1 + 1.55 * dx + dy) / np.sqrt(1 + dx * dx + dy * dy), 0.45, 1.42)
    rgb[area][mask] = np.clip(
        (color * (1 - snow) + snow * 232) * shade[:, :, None], 0, 255
    ).astype("uint8")[mask]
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
# Resolve subpixel rounding at common boundaries, including narrow enclaves.
for i in range(0, side, 512):
    sl = slice(max(0, i - 2), i + 514)
    v = ids[sl]
    missing = v == 0
    if missing.all() or not missing.any():
        continue
    fill = maximum_filter(v, 3)
    holes = missing & (fill > 0)
    v[holes] = fill[holes]
    for c in range(3):
        q = rgb[sl, :, c]
        q[holes] = maximum_filter(q, 3)[holes]
lookup = ids[2::4, 2::4]
# Row offsets followed by pairs of run start and municipality index.
rows, runs = [0], []
for row in lookup:
    x = np.r_[0, np.flatnonzero(row[1:] != row[:-1]) + 1]
    runs.append(np.stack([x, row[x]], 1).astype("<u2"))
    rows.append(rows[-1] + len(x))
raw = np.asarray(rows, "<u4").tobytes() + np.concatenate(runs).tobytes()
(out / "towns.bin").write_bytes(raw)
tiles = {}
groups = {}
for level in range(5, -1, -1):
    span = side >> level
    for j in range(1 << level):
        for i in range(1 << level):
            region = np.s_[j * span : (j + 1) * span, i * span : (i + 1) * span]
            if not ids[region].any():
                continue
            im = Image.fromarray(rgb[region])
            im.putalpha(Image.fromarray((ids[region] > 0).astype("uint8") * 255))
            im = im.resize((512, 512), Image.Resampling.LANCZOS)
            if level <= 1:
                im.save(out / f"{level}-{i}-{j}.webp", quality=86)
                continue
            buf = io.BytesIO()
            im.save(buf, "WEBP", quality=83)
            key = f"{level}-{i // 2}-{j // 2}"
            pack = groups.setdefault(key, bytearray())
            tiles[f"{level}-{i}-{j}"] = [key, len(pack), buf.tell()]
            pack.extend(buf.getvalue())
for key, data in groups.items():
    (out / f"{key}.pack").write_bytes(data)
(out / "index.json").write_text(
    json.dumps(
        dict(towns=towns, tiles=tiles), ensure_ascii=False, separators=(",", ":")
    )
)
