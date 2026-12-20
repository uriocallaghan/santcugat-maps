"""Recompress independent gzip streams losslessly. Requires zopfli."""
import gzip
import hashlib
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import sys

import zopfli.gzip


def compact(data):
    raw = gzip.decompress(data)
    result = zopfli.gzip.compress(raw, numiterations=2)
    if gzip.decompress(result) != raw:
        raise ValueError("gzip mismatch")
    return result if len(result) < len(data) else data


def pack(path):
    data = path.read_bytes()
    offset = 8 + int.from_bytes(data[4:8], 'little')
    header = json.loads(gzip.decompress(data[8:offset]))
    pieces = []
    for entry in header['entries']:
        name, size = entry
        part = data[offset:offset+size]
        offset += size
        if name.endswith('.bin'):
            part = compact(part)
        entry[1] = len(part)
        pieces.append(part)
    if offset != len(data) or data[:4] != b'MAP1':
        raise ValueError(path)
    head = compact(gzip.compress(json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode(), mtime=0))
    out = b'MAP1' + len(head).to_bytes(4, 'little') + head + b''.join(pieces)
    key = hashlib.sha256(out).hexdigest()[:16]
    path.with_name(key+'.bin').write_bytes(out)
    print(path.stem, key, len(data), len(out), flush=True)
    return key


if __name__ == '__main__':
    site, src, dest = map(Path, sys.argv[1:])
    index = json.loads(src.read_text())
    with ProcessPoolExecutor(3) as pool:
        hashes = pool.map(pack, [site/'start'/(v+'.bin') for v in index.values()])
        dest.write_text(json.dumps(dict(zip(index, hashes))))
