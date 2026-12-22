"""python scripts/atlas/icgc_camins.py ICGC.npz [ZIP]

Extreu els camins de la capa _35_transports_l del Referencial Topogràfic Territorial v1 de l'ICGC (2024, CC BY 4.0) i
desa l'entrada de scripts/atlas/camins.py. Llegeix el GeoPackage directament del ZIP remot, en flux: baixa 5,4 GB
(uns 18 minuts) però no en desa cap al disc. ZIP pot ser també un fitxer local.
"""

import collections
import io
import sys
import time
import urllib.request
import zipfile
import zlib

import numpy as np

URL = "https://datacloud.icgc.cat/datacloud/topografia-territorial/gpkg/topografia-territorial-v1r0-2024.zip"
KINDS = {"vca": 0, "cor": 1, "vnc": 2}
PAGE = 4096
FULL = PAGE - 35
LEAST = (PAGE - 12) * 32 // 255 - 23
ENVELOPE = [0, 32, 48, 48, 64]


class Remote(io.RawIOBase):
    """Fitxer remot amb lectures per intervals, per al directori del ZIP."""

    def __init__(self, url):
        self.url, self.at = url, 0
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=60) as r:
            self.size = int(r.headers["Content-Length"])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def open(self, first, last):
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={first}-{last}"})
        r = urllib.request.urlopen(request, timeout=60)
        if r.status != 206:
            raise OSError("El servidor no admet intervals")
        return r

    def read(self, n=-1):
        n = self.size - self.at if n < 0 else min(n, self.size - self.at)
        if n <= 0:
            return b""
        with self.open(self.at, self.at + n - 1) as r:
            data = r.read()
        self.at += len(data)
        return data


def compressed(source, first, size):
    """Bytes comprimits de l'entrada. Si es talla la connexió, continua on era."""
    at = 0
    while at < size:
        try:
            if isinstance(source, Remote):
                stream = source.open(first + at, first + size - 1)
            else:
                source.seek(first + at)
                stream = source
            while at < size and (data := stream.read(min(1 << 22, size - at))):
                at += len(data)
                yield data
        except OSError as error:
            print("represa", at, error, flush=True)
            time.sleep(2)


def varint(b, p):
    v = 0
    for i in range(9):
        c = b[p]
        p += 1
        if i == 8:
            return (v << 8) | c, p
        v = (v << 7) | (c & 127)
        if c < 128:
            return v, p


def record(b):
    head, p = varint(b, 0)
    at, out = head, []
    while p < head:
        s, p = varint(b, p)
        n = (0, 1, 2, 3, 4, 6, 8, 8, 0, 0)[s] if s < 10 else (s - 12) // 2
        data = b[at : at + n]
        at += n
        out.append(data.decode("utf8", "replace") if s > 12 and s % 2 else data if s >= 12 else None)
    return out


def cells(page):
    """(mida, bytes locals, primera pàgina de desbordament) de cada fila d'una fulla."""
    for i in range(int.from_bytes(page[3:5], "big")):
        p = int.from_bytes(page[8 + 2 * i : 10 + 2 * i], "big")
        size, p = varint(page, p)
        _, p = varint(page, p)
        if size <= FULL:
            yield size, page[p : p + size], 0
            continue
        k = LEAST + (size - LEAST) % (PAGE - 4)
        k = LEAST if k > FULL else k
        yield size, page[p : p + k], int.from_bytes(page[p + k : p + k + 4], "big")


def is_line(row):
    """Si la primera fila d'una fulla té 9 columnes i una geometria de línia."""
    head, p = varint(row, 0)
    columns = 0
    while p < head and p < len(row):
        _, p = varint(row, p)
        columns += 1
    g = row[head:]
    if columns != 9 or g[:2] != b"GP":
        return False
    o = 8 + ENVELOPE[(g[3] >> 1) & 7]
    return int.from_bytes(g[o + 1 : o + 5], "little") % 1000 == 2


class Tracks:
    def __init__(self):
        self.recent, self.waiting = collections.OrderedDict(), {}
        self.xy, self.count, self.kind = [], [], []

    def row(self, raw):
        r = record(raw)
        kind = KINDS.get(r[2])
        # en desús, en projecte, en túnel o soterrades: no es veuen
        if kind is None or r[4] in ("dus", "prj") or r[5] in ("tun", "sot"):
            return
        g = r[1]
        o = 8 + ENVELOPE[(g[3] >> 1) & 7]
        order = "little" if g[o] == 1 else "big"
        shape = int.from_bytes(g[o + 1 : o + 5], order)
        n = int.from_bytes(g[o + 5 : o + 9], order)
        width = 3 if shape >= 2**31 else 2 + (shape // 1000 in (1, 2)) + 2 * (shape // 1000 == 3)
        points = np.frombuffer(g, "<f8" if order == "little" else ">f8", n * width, o + 9).reshape(n, width)[:, :2]
        self.xy.append(np.rint(points * 10).astype(np.int32))
        self.count.append(n)
        self.kind.append(kind)

    def follow(self, item):
        """Completa una fila amb les pàgines de desbordament. Si encara no han arribat, espera."""
        data, size, link = item
        while len(data) < size and link:
            page = self.recent.get(link)
            if page is None:
                self.waiting[link] = (data, size, link)
                return
            data += page[4 : 4 + size - len(data)]
            link = int.from_bytes(page[:4], "big")
        self.row(data)

    def page(self, number, page):
        self.recent[number] = page
        if len(self.recent) > 60000:
            self.recent.popitem(last=False)
        if number in self.waiting:
            self.follow(self.waiting.pop(number))
            return
        if page[0] != 13 or not 0 < int.from_bytes(page[3:5], "big") < 800:
            return
        try:
            rows = list(cells(page))
            if not is_line(rows[0][1]):
                return
        except (IndexError, TypeError):  # una pàgina de desbordament que comença per 13
            return
        for size, data, link in rows:
            self.follow((data, size, link))


def main(output, source=URL):
    file = Remote(source) if source.startswith("http") else open(source, "rb")
    entry = max(zipfile.ZipFile(file).infolist(), key=lambda i: i.file_size)
    file.seek(entry.header_offset)
    head = file.read(30)
    first = entry.header_offset + 30 + int.from_bytes(head[26:28], "little") + int.from_bytes(head[28:30], "little")
    inflate, tail, number, done, shown = zlib.decompressobj(-15), b"", 0, 0, 0
    tracks = Tracks()
    for data in compressed(file, first, entry.compress_size):
        done += len(data)
        block = tail + inflate.decompress(data)
        if not number and block[16:18] != PAGE.to_bytes(2, "big"):
            raise ValueError("No és un SQLite amb pàgines de 4096 bytes")
        whole = len(block) // PAGE
        for i in range(whole):
            number += 1
            tracks.page(number, block[i * PAGE : (i + 1) * PAGE])
        tail = block[whole * PAGE :]
        if done * 20 // entry.compress_size > shown:
            shown = done * 20 // entry.compress_size
            print(shown * 5, "%", len(tracks.kind), "línies", flush=True)
    if tracks.waiting or not tracks.kind:
        raise ValueError(f"Lectura incompleta: {len(tracks.waiting)} files a mitges, {len(tracks.kind)} línies")
    np.savez_compressed(
        output,
        xy=np.concatenate(tracks.xy),
        n=np.array(tracks.count, np.int32),
        t=np.array(tracks.kind, np.int8),
    )


if __name__ == "__main__":
    main(*sys.argv[1:])
