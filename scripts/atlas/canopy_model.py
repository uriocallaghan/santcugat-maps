"""Calibratge fora de línia de la densitat del visor amb les mesures del CHM."""

import hashlib
import io
import json
import shutil
import tempfile
from pathlib import Path

import numpy as np
from build import current_version, publish, verify, viewer_metadata
from catalog import ID
from PIL import Image
from zopfli.gzip import compress


def combine(a, n):
    if n == 1:
        return a
    b = np.pad(a, ((0, (-len(a)) % n), (0, (-len(a)) % n)))
    return b.reshape(len(b) // n, n, len(b) // n, n).sum(axis=(1, 3), dtype="u4")


def density(d, blocks, n, q):
    # La capa cartogràfica conserva el perímetre, les clarianes i els vials.
    # Dins de cada rodal, calibrem la fracció aparent de capçada a partir de
    # l'alçària i els retorns de vegetació. No extrapolem als buits.
    known, count, height = [combine(blocks[k], n) for k in ("known", "count", "height")]
    h = height / np.maximum(count, 1) * 0.5
    coverage = count / np.maximum(known, 1)
    delta = np.where(
        (count >= 4) & (known >= 6),
        np.clip(np.round((h - 7) / 3 + (coverage - 0.45) * 3), -3, 2),
        0,
    ).astype("i2")
    strength = np.repeat(np.repeat(delta, n * 4, axis=0), n * 4, axis=1)[
        : len(d), : len(d)
    ]
    # Canvi màxim de dotze punts de probabilitat. Les vores no s'expandeixen.
    table = np.arange(256, dtype="i2")
    lut = np.clip(
        table + np.arange(-3, 3)[:, None] * np.minimum(10, table // 9), 0, 255
    )
    lut = np.clip(((lut + q // 2) // q) * q, 1, 255).astype("u1")
    lut[:, 0] = 0
    lut[:, 255] = 255
    return lut[strength + 3, d], int(
        np.count_nonzero((strength != 0) & (d >= 9) & (d < 255))
    )


def compact_json(meta):
    data = json.dumps(
        viewer_metadata(meta), ensure_ascii=False, separators=(",", ":")
    ).encode()
    return compress(data, numiterations=3)


def make(src, out, code, n=4, q=8, base=None):
    dest = out / code
    inputs = [src, base] if base else [src]
    if (
        not ID.fullmatch(code)
        or dest.is_symlink()
        or any(dest.resolve() == (root / code).resolve() for root in inputs)
    ):
        raise ValueError("Destí invàlid")
    version = current_version(src / code)
    folder = src / code / version
    dest.mkdir(parents=True, exist_ok=True)
    m = json.loads((folder / "map.json").read_bytes())
    a = m["atlas"]
    with np.load(src / "logs" / (code + ".npz")) as file:
        blocks = {k: file[k] for k in file.files}
    if int(blocks["px"]) != m["px"] or not a["heightData"]["valid"]:
        raise ValueError(code)
    filename = "crowns.webp" if a.get("crowns") else "fx_r.webp"
    path = folder / filename
    rgb = Image.open(path)
    d = np.array(rgb.getchannel("R"))
    calibrated, supported = density(d, blocks, n, q)
    if not supported:
        raise ValueError("Sense vegetació compatible " + code)
    if a.get("crowns"):
        g = np.array(rgb.getchannel("G"))
        calibrated[g != 128] = d[g != 128]
        image = Image.fromarray(np.stack([calibrated, g, np.zeros_like(g)], axis=2))
    else:
        image = Image.fromarray(calibrated)
    buf = io.BytesIO()
    image.save(buf, format="WEBP", lossless=True, method=4, quality=100)
    if not np.array_equal(np.array(Image.open(buf).getchannel("R")), calibrated):
        raise ValueError("Densitat alterada")
    if base:
        origin = base / code / current_version(base / code)
        b = json.loads((origin / "map.json").read_bytes())
        if b["bbox"] != m["bbox"] or b["px"] != m["px"]:
            raise ValueError(code)
        b["atlas"]["heightData"] = dict(
            a["heightData"], planes={"measured": 0, "changed": 0}
        )
        b["atlas"]["sources"]["heightModels"] = a["sources"]["heightModels"]
        b["atlas"]["credits"] = a["credits"]
        m = b
    else:
        origin = folder
    m["atlas"]["heightData"].update(block=n * 4, stepDensity=q, supported=supported)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        stage = Path(tmp) / "stage"
        shutil.copytree(origin, stage)
        (stage / "manifest.json").unlink()
        (stage / filename).write_bytes(buf.getvalue())
        (stage / "map.json").write_text(
            json.dumps(m, ensure_ascii=False, separators=(",", ":"))
        )
        (stage / "map.json.gz").write_bytes(compact_json(m))
        publish(
            stage,
            dest,
            hashlib.sha256(
                Path(__file__).read_bytes()
                + f"{version}:{n}:{q}:{origin.name}".encode()
            ).hexdigest(),
        )
        verify(dest)
    print(code, n, q, supported, len(buf.getvalue()) - path.stat().st_size, flush=True)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("src", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("codes", nargs="+")
    parser.add_argument("--n", type=int, default=4)
    parser.add_argument("--q", type=int, default=8)
    parser.add_argument("--base", type=Path)
    args = parser.parse_args()
    for code in args.codes:
        make(args.src, args.out, code, args.n, args.q, args.base)
