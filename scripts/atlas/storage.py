"""Cau immutable per instantània. Només es fan visibles fitxers complets."""
import hashlib
import json
import os
import shutil
import tempfile
from contextlib import contextmanager
from pathlib import Path
from time import sleep
from urllib.request import urlopen


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@contextmanager
def atomic(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        tmp = Path(folder) / path.name
        yield tmp
        os.replace(tmp, path)


def write_json(path, value):
    with atomic(path) as tmp:
        tmp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n")


def fetch(url, path, validate):
    if path.exists():
        return path
    for attempt in range(3):
        try:
            with atomic(path) as tmp:
                with urlopen(url, timeout=90) as response, tmp.open("wb") as f:
                    shutil.copyfileobj(response, f)
                    size = response.headers.get("Content-Length")
                    if size and f.tell() != int(size):
                        raise ValueError("Descàrrega truncada")
                validate(tmp)
            return path
        except (OSError, ValueError) as exc:
            if attempt == 2:
                raise RuntimeError(f"{url}: {exc}") from exc
            sleep(2 ** attempt)
