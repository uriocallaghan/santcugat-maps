"""Instantània verificada de les fonts comunes del lot."""

from pathlib import Path

import modal

app = modal.App("atles-fonts-947")
volume = modal.Volume.from_name("atles-947-rc1-1218", create_if_missing=True)
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("osmium==4.1.1", "shapely==2.1.2")
    .add_local_dir("scripts/atlas", "/tools", ignore=["**/__pycache__/**"])
)


@app.function(
    image=image,
    volumes={"/shared": volume},
    cpu=(1, 2),
    memory=(4096, 8192),
    timeout=1200,
    retries=0,
)
def prepare():
    import shutil
    import sys
    import urllib.request
    import zipfile

    sys.path.insert(0, "/tools")
    import osm
    import storage

    dest = Path("/shared")
    for name, digest in [
        (
            "Fonts-regionals",
            "75e2c6b1a7ebb046224790561d769a3d6649ee0a3673254cf7f5db82ff15620e",
        ),
        (
            "Cadastre",
            "164b7c33ed7196e07216c52e632e83b40e664205772bd34d3bfec9cd7ea169ee",
        ),
        (
            "Pilot-LiDAR",
            "a3ad82664200b3bc08e21aa698e76faec9b07f5e30b1e77300f008aa25dda472",
        ),
    ]:
        target = dest / (name + ".zip")
        if not target.exists():
            urllib.request.urlretrieve(
                "https://github.com/uriocallaghan/santcugat-maps/releases/download/atles-v3-rc1/"
                + name
                + ".zip",
                "input.zip",
            )
            if storage.sha256(Path("input.zip")) != digest:
                raise ValueError(name)
            shutil.copyfile("input.zip", target)
        if storage.sha256(target) != digest:
            raise ValueError(name)
        print(name, target.stat().st_size, flush=True)
        if name == "Fonts-regionals":
            with zipfile.ZipFile(target) as z:
                z.extract("cataluna.osm.pbf", "/tmp")
    volume.commit()
    db, digest = osm.regional_index(Path("/tmp"), Path("/tmp/cataluna.osm.pbf"))
    shutil.copyfile(db, dest / db.name)
    storage.write_json(
        dest / "index.json", {"db": db.name, "sha": storage.sha256(db), "pbf": digest}
    )
    volume.commit()
    return db.stat().st_size


@app.local_entrypoint()
def main():
    print(prepare.remote())
