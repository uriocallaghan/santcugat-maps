"""Proves opcionals de fusió de fulls. Cal requirements-lidar.txt."""
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/atlas'))
try:
    import lidar
except ModuleNotFoundError as e:
    if e.name not in ('laspy', 'scipy'):
        raise
    lidar = None


@unittest.skipUnless(lidar, "Cal instal·lar les dependències opcionals de LiDAR")
class TestMosaic(unittest.TestCase):
    def test_overlap_and_seam(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cache = root / 'lidar' / lidar.sha256(Path(lidar.__file__))
            cache.mkdir(parents=True)
            for name, x, h in [('a', 0, 12.), ('b', 0, 14.), ('c', 200, 13.)]:
                ground = np.full((400, 200), h, dtype='f4')
                green = np.zeros_like(ground, dtype=bool)
                green[::2] = True
                np.savez(cache / (name + '.npz'), x=x, y=0, ground=ground, canopy=green,
                         roofs=np.zeros_like(ground, dtype='<u2'))
            def run(order):
                grid = np.full((100, 100), 10., dtype='f4')
                lidar.prepare([(root, k) for k in order], root, root,
                              dict(minE=0, maxE=400, maxN=400), grid)
                return grid, np.fromfile(root / 'canopy.bin', dtype='u1')
            g, c = run('aabc')
            other, green = run('cba')
            np.testing.assert_array_equal(g, other)
            np.testing.assert_array_equal(c, green)
            np.testing.assert_array_equal(g[50, 30:70], 13.)
            self.assertTrue(np.all(c == 117))
            self.assertLess(g[0, 0], 11.)


if __name__ == '__main__':
    unittest.main()
