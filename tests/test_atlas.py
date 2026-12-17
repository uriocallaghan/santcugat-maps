"""Prova de tot el compilador sense xarxa ni dades municipals. python3 tests/test_atlas.py"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import osmium
import rasterio
from rasterio.transform import from_bounds
from shapely.geometry import LineString, MultiPolygon, box, mapping

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/atlas"))
from osm import sea_polygons


def fixture(folder):
    # Dos exteriors i un forat. Un edifici a cada zona, tots tres dins del mateix enquadrament.
    mainland = box(18, -34, 18.005, -33.995).difference(box(18.002, -33.998, 18.003, -33.997))
    island = box(18.006, -34, 18.007, -33.999)
    feature = dict(type="Feature", properties=dict(id="sud", name="Sud"),
                   geometry=mapping(MultiPolygon([mainland, island])))
    (folder / "area.json").write_text(json.dumps(dict(type="FeatureCollection", features=[feature])))

    points = [(18.0002, -33.999), (18.0048, -33.999)]
    ways = [osmium.osm.mutable.Way(id=1, nodes=[1, 2], tags={"highway": "residential"})]
    for x, y in [(18.001, -33.996), (18.0022, -33.9978), (18.0062, -33.9998)]:
        start = len(points) + 1
        points.extend(list(box(x, y, x + 0.0002, y + 0.0002).exterior.coords)[:-1])
        ways.append(osmium.osm.mutable.Way(id=len(ways) + 1, tags={"building": "yes"},
                                           nodes=[*range(start, start + 4), start]))
    with osmium.SimpleWriter(str(folder / "region.pbf")) as out:
        for i, location in enumerate(points, 1):
            out.add_node(osmium.osm.mutable.Node(id=i, location=location))
        for way in ways:
            out.add_way(way)

    with rasterio.open(folder / "dem.tif", "w", driver="GTiff", width=64, height=64,
                       count=1, dtype="float32", crs="EPSG:4326",
                       transform=from_bounds(17.98, -34.02, 18.02, -33.98, 64, 64)) as dem:
        dem.write(np.ones((64, 64), dtype="float32"), 1)


class AtlasTest(unittest.TestCase):
    def test_rounded_road_marking(self):
        # L'aresta inicial desapareix en passar a mil·límetres. Abans Clipper no retornava.
        script = """
            import assert from 'node:assert/strict';
            import { asphaltClipper } from './scripts/streets.mjs';
            const clip = asphaltClipper([{ outer: [[0, 0], [10, 0], [10, 10], [0, 10]], holes: [] }]);
            const line = [[1, 2], [1.0002, 2], [2, 1], [3, 4]];
            assert.deepEqual(clip(line), [[[1, 2], [2, 1], [3, 4]]]);
            assert.deepEqual(clip(line.slice(0, 2)), []);
        """
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, check=True, timeout=10)

    def test_coast(self):
        area = box(0, 0, 1, 1)
        coast = LineString([(-1, .5), (2, .5)])
        island = box(.2, .2, .3, .3)
        sea, = sea_polygons(area, [coast, island.exterior])
        self.assertTrue(sea.equals(box(0, 0, 1, .5).difference(island)))
        # Una línia incompleta no pot inundar tot el terme.
        self.assertEqual(sea_polygons(area, [LineString([(0, .5), (.5, .5)])]), [])

    def test_build_resume_repair(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            fixture(folder)
            cli = [sys.executable, str(ROOT / "scripts/atlas")]
            paths = ["--cache", "cache", "--output", "out"]
            build = cli + ["build", "sud", *paths, "--boundaries", "area.json",
                           "--pbf", "region.pbf", "--dem", "dem.tif",
                           "--boundary-credit", "test", "--dem-credit", "test"]
            verify = cli + ["verify", *paths, "sud"]
            subprocess.run(build, cwd=folder, check=True)
            dest = folder / "out/sud"
            pointer = dest / "current.json"
            version = json.loads(pointer.read_text())["version"]
            package = dest / version
            meta = json.loads((package / "map.json").read_text())
            self.assertEqual(meta["atlas"]["crs"], "EPSG:32734")
            self.assertEqual(meta["atlas"]["counts"]["buildings"], 2)
            original = pointer.stat().st_mtime_ns
            subprocess.run(build, cwd=folder, check=True)
            self.assertEqual(pointer.stat().st_mtime_ns, original)
            (package / "mask.webp").write_bytes(b"truncat")
            self.assertNotEqual(subprocess.run(verify, cwd=folder, capture_output=True).returncode, 0)
            subprocess.run(build, cwd=folder, check=True)
            self.assertEqual(json.loads(pointer.read_text())["version"], version)
            subprocess.run(verify, cwd=folder, check=True)

            # Una font sense cobertura deixa publicat el paquet vàlid anterior.
            with rasterio.open(folder / "dem.tif", "r+") as dem:
                dem.nodata = -9999
                dem.write(np.full(dem.shape, dem.nodata, dtype="float32"), 1)
            failed = subprocess.run(build, cwd=folder, capture_output=True, text=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn("El relleu no cobreix tot el terme", failed.stderr)
            self.assertEqual(json.loads(pointer.read_text())["version"], version)
            subprocess.run(verify, cwd=folder, check=True)


if __name__ == "__main__":
    unittest.main()
