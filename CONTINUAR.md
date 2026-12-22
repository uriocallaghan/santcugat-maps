# Continuar l’Atles de Catalunya

La branca de treball és `mapa-continu-original` i la web publicada és [catalunya.uriocallaghan.com](https://catalunya.uriocallaghan.com/) (projecte `atles-catalunya` de Cloudflare Pages). Llegeix també `AGENTS.md`, amb les normes de publicació i d'espai local.

Els 947 municipis són entrades del mateix compilador territorial: els errors es resolen amb regles generals. Conserva l'estil de Sant Cugat i el cost de servei a 0 € amb fitxers estàtics a Pages Free (20.000 fitxers, 25 MiB per fitxer).

## On és cada cosa

| Què | On |
| --- | --- |
| Codi i configuració | Aquest repositori |
| Mapes compilats i web | Cloudflare Pages, i `dist/` en local (no és a git) |
| Fonts per regenerar els mapes | [Release atles-v3-rc1](https://github.com/uriocallaghan/santcugat-maps/releases/tag/atles-v3-rc1): `Fonts-regionals.zip` (catàleg, límits, índexs, PBF i DEM), `Cadastre.zip` (947 ZIP) i `Pilot-LiDAR.zip` (full 423591) |
| Altres adjunts de la release | `Monaco.zip` (exemple extern), `Validacio.zip` (scripts i captures), `Atles-Catalunya.csv` (inventari inicial) i el pla d'optimització |
| Alçàries LiDAR i camins | ICGC. Els baixen `scripts/modal/lidar_region.py` i `scripts/atlas/icgc_camins.py` |

El 22 de desembre de 2026 es van esborrar els mapes anteriors a la versió publicada (`Atles-*.zip`, `Visor-*.zip`, `atles-catalunya-estatic.zip`), els dos volums de Modal i les versions de prova de Pages. Els documents que en parlen descriuen feina passada. `scripts/modal/region.py` i `lidar_region.py` tornen a crear els volums. Els originals amb les textures font només es poden recuperar regenerant-los.

Sense `dist/` no es pot desplegar. Si es perd, els fitxers s'han de baixar un per un de la web publicada.

## Regenerar els mapes

El procés és a `README.md` i `scripts/modal/README.md`. Per restaurar les fonts:

```bash
gh release download atles-v3-rc1 -D data-raw -p Fonts-regionals.zip -p Cadastre.zip -p SHA256SUMS
(cd data-raw && grep -E '  (Fonts-regionals|Cadastre).zip$' SHA256SUMS | shasum -a 256 -c -)
unzip -q data-raw/Fonts-regionals.zip -d data-raw/atlas
unzip -q data-raw/Cadastre.zip -d data-raw/atlas
```

Ajusta `--jobs` a la RAM disponible: la compilació més densa va arribar a 10,9 GiB. CGAL WebAssembly té un límit propi de 2 GiB.

Conserva les atribucions de `map.json` en redistribuir les dades. [OpenStreetMap, ODbL](https://www.openstreetmap.org/copyright) · [ICGC, CC BY 4.0](https://www.icgc.cat/) · [Dirección General del Catastro](https://www.catastro.hacienda.gob.es/) · [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)

## Camins de l'ICGC

`/camins-v1/` (192 fitxers, 10,8 MB) té els 74.259 km de camins i corriols del Referencial Topogràfic Territorial v1 (2024, 1:5.000, CC BY 4.0) que no tenen cap via d'OpenStreetMap a menys de 14 m. Els dibuixa `src/camins.js` com a peces de detall de cada municipi, i `src/camins-celles.json` diu quins blocs existeixen. Si canvien els paquets, cal tornar-los a restar. Si canvia el contingut dels fitxers, cal una carpeta nova (`camins-v2`), perquè la memòria cau és immutable.

```bash
mkdir -p data-raw/camins
.venv/bin/python scripts/atlas/icgc_camins.py data-raw/camins/icgc.npz
for k in 0 1 2 3 4 5; do node scripts/atlas/osm-linies.mjs dist data-raw/camins $k 6 & done; wait
.venv/bin/python scripts/atlas/camins.py data-raw/camins/icgc.npz data-raw/camins data-raw/camins/tot
cp data-raw/camins/tot/*.bin dist/camins-v1/
```

`icgc.npz` surt de la capa `_35_transports_l` del [GeoPackage de l'ICGC](https://datacloud.icgc.cat/datacloud/topografia-territorial/gpkg/topografia-territorial-v1r0-2024.zip). `icgc_camins.py` el llegeix en flux (5,4 GB de baixada, uns 18 minuts) i no el desa al disc. Per no superar els 20.000 fitxers de Pages, `dist/data/` només porta les versions `.bin.gz`. Les originals són a `public/data/`.

## Espai local

`data-raw/` és temporal i s'ha de buidar en acabar cada tasca. La norma completa és a `AGENTS.md`. Per compilar i publicar només calen el repositori i `dist/`:

```bash
ATLAS_START_CONFIG=scripts/atlas/start-config.json npx vite build --mode pages --outDir data-raw/ui --emptyOutDir
node scripts/atlas/assemble-pages.mjs dist data-raw/ui
npx wrangler pages deploy dist --project-name atles-catalunya --branch main
```

Per tornar enrere, `npx wrangler pages deployment list --project-name atles-catalunya` dona l'adreça de cada versió publicada i el seu commit. No calen còpies locals.
