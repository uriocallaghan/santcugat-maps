"""Prova de tot el compilador sense xarxa ni dades municipals. python3 tests/test_atlas.py"""
import gzip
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


def fixture(folder, extra_road=None):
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
    if extra_road:
        points.extend(extra_road)
        ways.append(osmium.osm.mutable.Way(id=100, nodes=[len(points) - 1, len(points)],
                                           tags={"highway": "residential"}))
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
    def test_touching_courtyards(self):
        # CGAL es pot bloquejar amb dos patis que comparteixen un vèrtex.
        script = """
            import assert from 'node:assert/strict';
            import { createRoofDetail } from './scripts/roofs.mjs';
            const engine = createRoofDetail({ SIZE: 5000, QY: 16, BLD: [], centroid: r => r[0] });
            const square = (x, d) => [[x, x], [x, x+d], [x+d, x+d], [x+d, x]];
            const outer = square(10, 24);
            const holes = [square(14, 4), square(18, 4)];
            assert.equal(engine.tileRoof({ outer, holes }, outer, 6, [1, 2, 3], 42, holes), false);
        """
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, check=True, timeout=3)

    def test_skeleton_recovery(self):
        # Planta vàlida amb arestes alineades que bloqueja straight-skeleton 3.0.
        script = """
            import assert from 'node:assert/strict';
            import { buildSkeleton } from './scripts/roofs.mjs';
            const ring = [
                [3717.41,3461.29], [3705.81,3461.29], [3705.81,3451.19],
                [3714.108027,3451.19], [3713.528027,3433.95], [3722.652393,3433.95],
                [3722.052393,3451.19], [3726.68,3451.19], [3726.68,3454.489428],
                [3728.318227,3460.04], [3724.909184,3460.04], [3724.879184,3472.89],
                [3717.41,3472.89], [3717.41,3461.29],
            ];
            const rectangle = [[[0,0], [8,0], [8,4], [0,4], [0,0]]];
            const before = buildSkeleton(rectangle);
            assert.equal(before.polygons.length, 4);
            assert.equal(buildSkeleton([ring]), null);
            assert.deepEqual(buildSkeleton(rectangle), before);
        """
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, check=True, timeout=15)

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

    def test_coast_reversed_fragment(self):
        # Un tram curt invertit no ha de marcar com a mar tota la cara interior.
        coast = [LineString([(0,.5),(.8,.5)]), LineString([(1,.5),(.8,.5)])]
        faces = sea_polygons(box(0,0,1,1), coast)
        self.assertEqual(len(faces), 1)
        self.assertTrue(faces[0].equals(box(0,0,1,.5)))

    def test_local_osm_fingerprint(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            cli = [sys.executable, str(ROOT / "scripts/atlas"), "build", "sud",
                   "--cache", "cache", "--output", "out", "--boundaries", "area.json",
                   "--pbf", "region.pbf", "--dem", "dem.tif",
                   "--boundary-credit", "test", "--dem-credit", "test"]

            def compile_with(road):
                (folder / "region.pbf").unlink(missing_ok=True)
                fixture(folder, road)
                subprocess.run(cli, cwd=folder, check=True)
                return (folder / "out/sud/current.json").read_bytes()

            initial = compile_with(None)
            outside = compile_with([(20, -34), (20.005, -34)])
            local = compile_with([(18.001, -33.996), (18.004, -33.996)])
            self.assertEqual(initial, outside)
            self.assertNotEqual(initial, local)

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
            search = folder / "out/search.json"
            self.assertEqual(json.loads(search.read_bytes()), [dict(id="sud", name="Sud")])
            dest = folder / "out/sud"
            pointer = dest / "current.json"
            version = json.loads(pointer.read_text())["version"]
            package = dest / version
            meta = json.loads((package / "map.json").read_text())
            self.assertEqual(meta["atlas"]["crs"], "EPSG:32734")
            self.assertEqual(meta["atlas"]["counts"]["buildings"], 2)
            subprocess.run(cli + ["compact", "--source", "out", "--output", "web", "--all"],
                           cwd=folder, check=True)
            subprocess.run(cli + ["verify", "--output", "web", "--all"], cwd=folder, check=True)
            web = folder / "web/sud"
            exported = web / json.loads((web / "current.json").read_bytes())["version"]
            self.assertFalse(list(exported.glob("*.bin")))
            self.assertFalse((exported / "fx.webp").exists())
            self.assertEqual((exported / "fx_gb.webp").read_bytes(), (package / "fx_gb.webp").read_bytes())
            tiles = json.loads((exported / "map.json").read_bytes())["chunks"]
            self.assertTrue(all(len(tile["bounds"]) == 4 for tile in tiles))
            subprocess.run(cli + ["bundle", "--source", "web", "--output", "pages", "--all"],
                           cwd=folder, check=True)
            subprocess.run(cli + ["verify", "--output", "pages", "--all"], cwd=folder, check=True)
            pages = folder / "pages/sud"
            bundle = pages / json.loads((pages / "current.json").read_bytes())["version"]
            for tile in json.loads((bundle / "map.json").read_bytes())["chunks"]:
                group, start, length = tile["pack"]
                data = (bundle / f"{group}.pack").read_bytes()
                self.assertEqual(data[start:start + length], (exported / (tile["f"] + ".gz")).read_bytes())
            subprocess.run(cli + ["bundle", "--source", "pages", "--output", "mobile", "--all"],
                           cwd=folder, check=True)
            subprocess.run(cli + ["verify", "--output", "mobile", "--all"], cwd=folder, check=True)
            mobile = folder / "mobile/sud"
            copied = mobile / json.loads((mobile / "current.json").read_bytes())["version"]
            self.assertEqual((copied / "map.json").read_bytes(), (bundle / "map.json").read_bytes())
            self.assertTrue(json.loads((mobile / "current.json").read_bytes())["gz"])
            self.assertEqual(gzip.decompress((copied / "map.json.gz").read_bytes()), (copied / "map.json").read_bytes())
            original = pointer.stat().st_mtime_ns
            subprocess.run(build, cwd=folder, check=True)
            self.assertEqual(pointer.stat().st_mtime_ns, original)
            (package / "mask.webp").write_bytes(b"truncat")
            self.assertNotEqual(subprocess.run(verify, cwd=folder, capture_output=True).returncode, 0)
            subprocess.run(build, cwd=folder, check=True)
            self.assertEqual(json.loads(pointer.read_text())["version"], version)
            subprocess.run(verify, cwd=folder, check=True)

            # Un altre lot al mateix directori s'afegeix al cercador.
            area = json.loads((folder / "area.json").read_bytes())
            area["features"][0]["properties"] = dict(id="nou", name="Nou")
            (folder / "nou.json").write_text(json.dumps(area))
            second = build.copy()
            second[second.index("sud")] = "--all"
            second[second.index("area.json")] = "nou.json"
            subprocess.run(second, cwd=folder, check=True)
            self.assertEqual(json.loads(search.read_bytes()),
                             [dict(id="nou", name="Nou"), dict(id="sud", name="Sud")])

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
