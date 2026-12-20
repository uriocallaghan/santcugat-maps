"""Llegeix les piràmides GeoTIFF oficials amb comprovació de versió i de rang."""

import modal

app = modal.App("atles-alcaries-947")
volume = modal.Volume.from_name("atles-alcaries-2021-23", create_if_missing=True)
image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "requests", "rasterio==1.4.3", "numpy<3", "pillow", "scipy"
)
SOURCES = {
    "chm": ("model-alcaries-vegetacio", '"d787a5edbdbdc1:0"', 84757840889),
    "ndsm": ("model-alcaries", '"6e9419dfecdcdc1:0"', 98277193439),
}


def url(key):
    name = SOURCES[key][0]
    return f"https://datacloud.icgc.cat/datacloud/{name}/tif_unzip/{name}-lidar-catalunya-1m-2021-2023.tif"


@app.function(
    image=image,
    volumes={"/cache": volume},
    cpu=(0.25, 1),
    memory=(512, 2048),
    region="eu",
    timeout=1000,
    max_containers=4,
    scaledown_window=5,
)
def fetch(key, step):
    import hashlib
    import os
    import struct
    import time
    from concurrent.futures import ThreadPoolExecutor
    from pathlib import Path

    import rasterio
    import requests

    _, tag, size = SOURCES[key]

    def read(a, b):
        for i in range(4):
            try:
                with requests.get(
                    url(key),
                    headers={"Range": f"bytes={a}-{b}", "If-Match": tag},
                    timeout=(12, 60),
                    stream=True,
                ) as r:
                    r.raise_for_status()
                    if (
                        r.status_code != 206
                        or r.headers.get("ETag") != tag
                        or r.headers.get("Content-Range") != f"bytes {a}-{b}/{size}"
                    ):
                        raise ValueError(
                            (
                                r.status_code,
                                r.headers.get("ETag"),
                                r.headers.get("Content-Range"),
                            )
                        )
                    data = r.content
                    if len(data) != b - a + 1:
                        raise OSError("rang incomplet")
                    return data
            except (requests.RequestException, OSError):
                if i == 3:
                    raise
                time.sleep(2**i)

    idx = read(0, 4314290)
    stop = struct.unpack_from("<Q", idx, {2: 4028, 4: 3235772, 8: 4043708}[step])[0] - 4
    print(key, step, stop, flush=True)
    path = Path(f"/cache/{key}{step}.tif")
    if not path.exists():
        tmp = path.with_suffix(".tmp")
        chunk = 16 * 1024**2
        if not tmp.exists():
            tmp.touch()
        start = (tmp.stat().st_size // chunk) * chunk
        with open(tmp, "r+b") as f, ThreadPoolExecutor(3) as pool:
            if start and (f.read(len(idx)) != idx or start > stop):
                raise ValueError("Capçalera parcial")
            f.seek(start)
            f.truncate()
            for j, block in enumerate(
                pool.map(
                    lambda a: read(a, min(stop, a + chunk) - 1),
                    range(start, stop, chunk),
                )
            ):
                f.write(block)
                if j % 25 == 0:
                    print(key, j, f.tell(), flush=True)
        if tmp.stat().st_size != stop:
            raise ValueError("Mida")
        os.replace(tmp, path)
        volume.commit()
    if path.stat().st_size != stop:
        raise ValueError("Model incomplet")
    with rasterio.open(path, overview_level={2: 0, 4: 1, 8: 2}[step]) as ds:
        assert ds.crs.to_epsg() == 25831 and ds.width == 269000 // step
        samples = ds.read(
            1, window=ds.window(429000, 4580000, 431000, 4582000), masked=True
        )
        if not samples.count():
            raise ValueError("Sense mostres")
        print(
            key,
            ds.transform,
            samples.count(),
            samples.mean(),
            samples.max(),
            flush=True,
        )
    return key, step, stop, hashlib.sha256(idx).hexdigest()


@app.local_entrypoint()
def main(step: int = 4, key: str = ""):
    if step not in (2, 4, 8) or (key and key not in SOURCES):
        raise ValueError("Model o resolució desconeguts")
    errors = []
    for row in fetch.starmap(
        [(k, step) for k in SOURCES if not key or k == key], return_exceptions=True
    ):
        print(row, flush=True)
        if isinstance(row, Exception):
            errors.append(row)
    if errors:
        raise RuntimeError("Descàrrega incompleta") from errors[0]
