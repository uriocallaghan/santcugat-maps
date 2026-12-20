import modal
from pathlib import Path

app = modal.App("atles-regenera")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(
        "nodejs-wheel>=22,<23",
        "osmium==4.1.1",
        "pyproj==3.7.1",
        "rasterio==1.4.3",
        "shapely==2.1.2",
        "numpy>=1.24,<3",
        "laspy[lazrs]==2.5.4",
        "scipy>=1.10,<2",
    )
    .workdir("/work")
    .add_local_file("package.json", "/work/package.json", copy=True)
    .add_local_file("package-lock.json", "/work/package-lock.json", copy=True)
    .run_commands("node -v && npm ci --no-audit --no-fund")
    .add_local_dir("scripts", "/work/scripts", ignore=["**/__pycache__/**"])
    .add_local_dir("src", "/work/src")
)


@app.function(
    image=image, cpu=3, memory=8192, timeout=1400, max_containers=1, retries=0
)
def generate():
    import urllib.request, hashlib, zipfile, subprocess, sys, io, os

    os.chdir("/work")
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
        urllib.request.urlretrieve(
            "https://github.com/uriocallaghan/santcugat-maps/releases/download/atles-v3-rc1/"
            + name
            + ".zip",
            "input.zip",
        )
        with open("input.zip", "rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError(f"SHA-256 incorrecte de {name}")
        with zipfile.ZipFile("input.zip") as z:
            if name == "Pilot-LiDAR":
                z.extract("lidar-test/423591.laz")
            else:
                z.extractall("data-raw/atlas")
        print(name, flush=True)
    ids = ["250030", "170947", "081141", "082055"]

    def run(*args):
        try:
            subprocess.run([sys.executable, "scripts/atlas", *args], check=True)
        except Exception:
            for log in Path("data-raw/atlas/logs").glob("*.log"):
                print(log.read_text()[-850:])
            raise

    run(
        "build",
        *ids,
        "--jobs",
        "2",
        "--lidar",
        "lidar-test",
        "--lidar-credit",
        "LiDAR territorial v3 ICGC (CC BY 4.0), 2021–2023",
        "--output",
        "orig",
    )
    run("compact", "--all", "--source", "orig", "--output", "compact")
    run(
        "bundle",
        "--all",
        "--source",
        "compact",
        "--originals",
        "orig",
        "--output",
        "final",
    )
    run("verify", "--all", "--output", "final")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for folder in ("final", "data-raw/atlas/logs"):
            for f in Path(folder).rglob("*"):
                if f.is_file():
                    z.write(f)
    return buf.getvalue()


@app.local_entrypoint()
def main():
    Path("data-raw/regenerated.zip").write_bytes(generate.remote())
