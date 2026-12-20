"""Regressions dels ràsters opcionals i dels grups comprimits."""

import gzip
import random
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image
import shapely

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/atlas"))
from visual import field_axis, annotate, recompress


class VisualTest(unittest.TestCase):
    def test_axis(self):
        field = shapely.box(0, 0, 120, 20)
        self.assertEqual(field_axis(field), 1)
        self.assertEqual(field_axis(shapely.reverse(field)), 1)
        self.assertIn(field_axis(shapely.box(0, 0, 20, 120)), (8, 9))
        self.assertEqual(field_axis(shapely.box(0, 0, 40, 40)), 0)
        self.assertEqual(field_axis(shapely.box(0, 0, 20, 5)), 0)

    def test_water(self):
        meta = dict(
            px=4,
            atlas=dict(sources=dict(osm="a"), crs=4326),
            bbox=dict(minE=0, minN=0, maxE=4, maxN=4),
        )
        shapes = [
            [
                i,
                dict(natural="water", water=kind),
                shapely.to_geojson(shapely.MultiPolygon([shapely.box(i, 0, i + 1, 4)])),
            ]
            for i, kind in enumerate(["canal", "lake", "unknown"])
        ]
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            cover = np.full((4, 4), 14, dtype=np.uint8)
            cover[0, 0] = 3
            Image.fromarray(cover).save(folder / "cover.webp", lossless=True)
            with self.assertRaises(ValueError):
                annotate(folder, meta, ("b", shapes))
            self.assertEqual(annotate(folder, meta, ("a", shapes)), 7)
            surface = np.array(Image.open(folder / "surface.webp").getchannel("R"))
            np.testing.assert_array_equal(surface & 15, cover)
            self.assertEqual(list(surface[1]), [30, 46, 14, 14])

    def test_pack(self):
        raw = [random.Random(i).randbytes(1500) * 5 for i in range(2)]
        a, b = [gzip.compress(x, compresslevel=0) for x in raw]
        tiles = [
            dict(pack=[0, 0, len(a)], x=1, z=1, r=1),
            dict(pack=[0, len(a), len(b)],x=0,z=0,r=1),
        ]
        meta = dict(
            atlas=dict(view=dict(x=1, z=1)),
            chunks=tiles[:1],
            flatTiles=[],
            roofChunks=tiles[1:],
        )
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "0.pack"
            path.write_bytes(a + b)
            self.assertGreater(recompress(Path(d), meta, Path(d)), 0)
            for tile, original in zip(tiles, raw):
                _, start, size = tile["pack"]
                self.assertEqual(
                    gzip.decompress(path.read_bytes()[start : start + size]), original
                )


if __name__ == "__main__":
    unittest.main()
