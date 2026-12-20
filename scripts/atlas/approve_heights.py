"""Comprovacions incrementals de mides, geometria i cobertura LiDAR."""

import argparse
import json
import subprocess
import sys
import time
import traceback
from pathlib import Path

from approve import HERE, audit
from build import current_version, search_index, verify
from canopy_model import make


def assess(base, root, code):
    result = audit(base, root, [code])[0]
    if result["sources"] or result["tests"] != 168:
        raise ValueError(f"{code}: fonts o proves incompletes")
    return result


def accept(base, root, code):
    src = root / "new"
    output = root / "accepted"
    verify(src / code)
    origin = src / code / current_version(src / code)
    a = json.loads((origin / "map.json").read_bytes())["atlas"]
    if not a.get("heightData", {}).get("valid") or "heightModels" not in a["sources"]:
        raise ValueError("Falta el model")
    choices = []
    for name, n, q in [("tuned", 4, 8), ("local", 8, 8), ("wide", 12, 12)]:
        path = root / name
        make(src, path, code, n, q)
        row = assess(base, path, code)
        choices.append((path, row))
        if not row["regressions"]:
            break
        if row["maxRequests"] or row["worst"]["bytes"] > 5000:
            break
    path, row = min(
        choices, key=lambda p: (p[1]["regressions"] > 0, p[1]["worst"]["bytes"])
    )
    if row["regressions"]:
        for source, flag, name in [
            (path, "", "group"),
            (path, "--fine", "group--fine"),
            (path, "--mobile", "group--mobile"),
            (root / "group--mobile", "--fine", "both"),
            (root / "group--fine", "--mobile", "both2"),
            (root / "both", "--fine", "third"),
            (root / "both2", "--fine", "third2"),
        ]:
            candidate = root / name
            cmd = [sys.executable, HERE / "regroup.py", base, source, candidate, code]
            if flag:
                cmd.append(flag)
            subprocess.run(cmd, check=True)
            test = assess(base, candidate, code)
            if not test["regressions"]:
                path, row = candidate, test
                break
    if row["regressions"]:
        print("REVISAR", code, row["worst"], row["maxRequests"], flush=True)
        return False
    verify(path / code)
    (output / code).symlink_to((path / code).resolve(), target_is_directory=True)
    print("VALIDAT", code, path.name, row["worst"]["bytes"], flush=True)
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("root", type=Path)
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    base, root = args.base, args.root
    output = root / "accepted"
    output.mkdir(exist_ok=True)
    attempted = set()
    expected = {f.parent.name for f in base.glob("*/current.json")}
    if not expected:
        raise ValueError("Sense referència")
    while True:
        available = {
            p.parent.name
            for p in (root / "new").glob("*/current.json")
            if p.parent.name in expected
        }
        for code in sorted(available - attempted):
            attempted.add(code)
            if (output / code / "current.json").exists():
                continue
            try:
                accept(base, root, code)
            except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError):
                traceback.print_exc()
                print("REVISAR", code, flush=True)
        if not args.watch or available == expected:
            break
        time.sleep(10)
    total = search_index(output)
    print(total, "municipis", flush=True)
    if total != len(expected):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
