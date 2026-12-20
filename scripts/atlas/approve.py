"""Verifica els pressupostos de càrrega i crea un atles local amb enllaços."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

from build import search_index, verify

HERE = Path(__file__).resolve().parent


def audit(before, after, ids):
    if not ids:
        return []
    run = subprocess.run(
        ["node", HERE / "audit-region.mjs", before, after, *ids],
        capture_output=True,
        check=True,
        text=True,
    )
    rows = [json.loads(line) for line in run.stdout.splitlines()]
    if [row["id"] for row in rows] != ids:
        raise ValueError("Comparació incompleta")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--count", type=int, default=947)
    args = parser.parse_args()
    base, src, dest = (p.resolve() for p in (args.before, args.after, args.output))
    if dest.exists() or dest.is_relative_to(base) or dest.is_relative_to(src):
        parser.error("Cal una carpeta de sortida nova fora dels dos atles")
    ids = sorted(p.parent.name for p in base.glob("*/current.json"))
    if len(ids) != args.count or set(ids) != {
        p.parent.name for p in src.glob("*/current.json")
    }:
        parser.error("Catàlegs incomplets o diferents")
    dest.mkdir(parents=True)
    stage = dest / "atlas"
    stage.mkdir()
    with (dest / "report.ndjson").open("w") as log:
        for i in range(0, len(ids), 40):
            pending = ids[i : i + 40]
            for mode in ("original", "regroup", "fine"):
                if not pending:
                    break
                candidate = src if mode == "original" else dest / mode
                if candidate != src:
                    cmd = [
                        sys.executable,
                        HERE / "regroup.py",
                        base,
                        src,
                        candidate,
                        *pending,
                    ]
                    if mode == "fine":
                        cmd.append("--fine")
                    subprocess.run(cmd, check=True)
                rows = audit(base, candidate, pending)
                pending = []
                for row in rows:
                    code = row["id"]
                    if row["sources"] or row["tests"] != 168:
                        raise ValueError(f"{code} fonts o nombre de proves diferents")
                    if row["regressions"]:
                        pending.append(code)
                        continue
                    verify(candidate / code)
                    (stage / code).symlink_to(
                        candidate / code, target_is_directory=True
                    )
                    print(json.dumps(dict(**row, mode=mode)), file=log, flush=True)
            if pending:
                raise ValueError(f"Cal revisar {pending}")
    if search_index(stage) != args.count:
        raise ValueError("Cercador incomplet")


if __name__ == "__main__":
    main()
