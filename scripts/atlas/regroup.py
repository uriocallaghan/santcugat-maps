"""Publica els candidats de reagrupació en una carpeta independent."""

import argparse
import gzip
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from build import current_version, publish, verify, viewer_metadata
from catalog import ID
from storage import sha256
from zopfli.gzip import compress

parser = argparse.ArgumentParser()
parser.add_argument("before", type=Path)
parser.add_argument("after", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("ids", nargs="+")
parser.add_argument("--fine", action="store_true")
parser.add_argument("--mobile", action="store_true")
parser.add_argument("--repack", action="store_true")
args = parser.parse_args()
script = Path(__file__).with_suffix(".mjs")
for code in args.ids:
    dest = args.output / code
    if (
        not ID.fullmatch(code)
        or dest.is_symlink()
        or dest.resolve() in [(p / code).resolve() for p in (args.before, args.after)]
    ):
        parser.error("Destí invàlid")
    dest.mkdir(parents=True, exist_ok=True)
    source = args.after / code
    verify(source)
    version = current_version(source)
    with tempfile.TemporaryDirectory(dir=dest) as d:
        folder = Path(d) / "map"
        shutil.copytree(source / version, folder)
        (folder / "manifest.json").unlink()
        subprocess.run(
            [
                "node",
                script,
                args.before,
                args.after,
                code,
                folder,
                *(["--fine"] if args.fine else []),
                *(["--repack"] if args.repack else []),
                *(["--mobile"] if args.mobile else []),
            ],
            check=True,
        )
        raw = (folder / "map.json").read_bytes()
        if b'"heightModels"' in raw:
            raw = json.dumps(
                viewer_metadata(json.loads(raw)),
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode()
        packed = compress(raw, numiterations=5)
        if gzip.decompress(packed) != raw:
            raise ValueError(code)
        if len(packed) < (folder / "map.json.gz").stat().st_size:
            (folder / "map.json.gz").write_bytes(packed)
        publish(
            folder,
            dest,
            version
            + "-"
            + sha256(script)
            + ("-fine" if args.fine else "")
            + ("-mobile" if args.mobile else "")
            + ("-repack" if args.repack else ""),
        )
        verify(dest)
