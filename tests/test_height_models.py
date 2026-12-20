"""Verifica mostreig, vores i tractament de la vegetació amb una piràmide local."""

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/atlas"))
from canopy_model import combine, density
from height_models import sample, tree_blocks


class Heights(unittest.TestCase):
    def test_alignment(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for key, number in [("chm", 0), ("ndsm", 12)]:
                data = np.full((64, 64), number, dtype="float32")
                if key == "chm":
                    data[:16, :16] = 8
                data[32:, 32:] = -9999
                with rasterio.open(
                    root / (key + "4.tif"),
                    "w",
                    driver="GTiff",
                    width=64,
                    height=64,
                    count=1,
                    dtype="float32",
                    crs=25831,
                    nodata=-9999,
                    transform=from_origin(100, 300, 1, 1),
                ) as ds:
                    ds.write(data, 1)
                    ds.build_overviews([2, 4], rasterio.enums.Resampling.average)
            box = {"minE": 96, "maxE": 160, "minN": 240, "maxN": 304}
            result = sample(root, box, 25831, root)
            r = np.fromfile(root / "model.bin", dtype="<u2").reshape(16, 16)
            self.assertEqual(result["trees"], 16)
            self.assertEqual(r[0, 0], 0)
            self.assertEqual(r[2, 2], 0)
            self.assertEqual(r[6, 6], 1200)
            self.assertEqual(r[-1, -1], 0)
            tree_blocks(root / "plants.bin", root / "trees.npz")
            with np.load(root / "trees.npz") as blocks:
                self.assertEqual(blocks["height"].sum(), 256)
                self.assertEqual(combine(blocks["count"], 3).sum(), 16)
            with self.assertRaises(ValueError):
                sample(root, box, 25830, root)

    def test_mask(self):
        d = np.tile(np.arange(256, dtype="u1"), (256, 1))
        blocks = {
            k: np.full((64, 64), n, dtype="u2")
            for k, n in [("known", 16), ("count", 12), ("height", 288)]
        }
        tuned, count = density(d, blocks, 4, 8)
        self.assertGreater(count, 0)
        np.testing.assert_array_equal(d > 0, tuned > 0)
        self.assertTrue(np.all(tuned[:, -1] == 255))
        self.assertGreater(tuned[0, 150], 150)


if __name__ == "__main__":
    unittest.main()
