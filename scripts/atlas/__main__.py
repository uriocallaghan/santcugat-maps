"""npm run atlas -- {catalog,index,check,build,verify,compact,bundle,search-index}"""
import argparse
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import osm
from build import ROOT, compact, compile_map, compiler_id, search_index, verify
from catalog import catalog, ID
from storage import write_json


def main():
    parser = argparse.ArgumentParser(description="Generador de mapes per lots")
    parser.add_argument("command", choices=["catalog", "index", "check", "build", "verify", "compact", "bundle", "search-index"])
    parser.add_argument("--source", type=Path, default=ROOT / "public/atlas", help="Paquets per compactar")
    parser.add_argument("--originals", type=Path, help="Paquets originals per generar finestres de textures a bundle")
    parser.add_argument("ids", nargs="*", help="Codis del catàleg")
    parser.add_argument("--all", action="store_true", help="Tot el catàleg")
    parser.add_argument("--cache", type=Path, default=ROOT / "data-raw/atlas")
    parser.add_argument("--output", type=Path, default=ROOT / "public/atlas")
    parser.add_argument("--jobs", type=int, default=1, help="Compilacions simultànies")
    parser.add_argument("--timeout", type=int, default=3600, help="Segons màxims per fase de Node")
    parser.add_argument("--pbf", type=Path, help="Extracte regional OSM local")
    parser.add_argument("--osm-only", action="store_true", help="Edificis d'OSM sense Cadastre")
    parser.add_argument("--boundaries", type=Path, help="GeoJSON WGS84 amb id i name")
    parser.add_argument("--boundary-credit", help="Atribució dels límits propis")
    parser.add_argument("--lidar", type=Path, help="Directori de fulls classificats LAS/LAZ")
    parser.add_argument("--lidar-credit", help="Atribució del núvol de punts")
    parser.add_argument("--dem", type=Path, help="GeoTIFF local en metres, amb CRS")
    parser.add_argument("--dem-credit", help="Atribució del GeoTIFF")
    args = parser.parse_intermixed_args()
    args.sheets = None
    if args.lidar:
        if args.command != "build" or not args.lidar_credit:
            parser.error("--lidar requereix build i --lidar-credit")
        from lidar import SheetIndex
        args.sheets = SheetIndex(args.lidar)
    args.cache = args.cache.resolve()
    args.output = args.output.resolve()
    if args.jobs < 1 or args.timeout < 1 or any(not ID.fullmatch(code) for code in args.ids):
        parser.error("Cal indicar identificadors vàlids, almenys un procés i un temps positiu")
    if args.command == "search-index":
        print(f"{search_index(args.output)} mapes al cercador")
        return 0
    if args.command == "index":
        print(osm.regional_index(args.cache, args.pbf)[0])
        return 0
    if args.command != "catalog" and bool(args.ids) == args.all:
        parser.error("Tria codis o --all")
    if args.command in ("verify", "compact", "bundle"):
        origin = args.output if args.command == "verify" else args.source.resolve()
        if args.command != "verify" and (origin == args.output or origin in args.output.parents):
            parser.error("Tria un --output fora de l'atles d'origen")
        ids = args.ids or [d.name for d in origin.iterdir() if d.is_dir() and ID.fullmatch(d.name)]
        if not ids:
            parser.error("No hi ha paquets per verificar")
    else:
        if args.command in ("build", "check"):
            if args.boundaries and not (args.pbf and args.boundary_credit):
                parser.error("Amb --boundaries calen --pbf i --boundary-credit")
            if args.dem and not args.dem_credit:
                parser.error("Amb --dem cal --dem-credit")
        places = catalog(args.cache, args.boundaries, not args.osm_only)
        if args.command == "catalog":
            path = args.cache / "catalog.json"
            write_json(path, [p.info() for p in places.values()])
            print(f"{len(places)} municipis · {path}")
            return 0
        ids = args.ids or list(places)
        unknown = set(ids) - places.keys()
        if unknown:
            parser.error(f"Codis inexistents: {sorted(unknown)}")
        index = osm.regional_index(args.cache, args.pbf)
        compiler = compiler_id()

    def run(code):
        if args.command in ("compact", "bundle"):
            return compact(origin / code, args.output / code, bundle=args.command == "bundle",
                           originals=args.originals, cache=args.cache)
        if args.command == "verify":
            verify(args.output / code)
            return "verificat"
        return compile_map(places[code], args, index, compiler)

    errors = 0
    with ThreadPoolExecutor(args.jobs) as pool:
        tasks = {pool.submit(run, code): code for code in dict.fromkeys(ids)}
        for i, task in enumerate(as_completed(tasks), 1):
            label = f"[{i}/{len(tasks)}] {tasks[task]}"
            try:
                print(label, task.result(), flush=True)
            except Exception as exc:
                errors += 1
                print(label, "ERROR", exc, file=sys.stderr, flush=True)
    if args.command in ("build", "compact", "bundle"):
        print(f"{search_index(args.output)} mapes al cercador")
    print(f"{len(tasks) - errors}/{len(tasks)} correctes · {errors} errors")
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
