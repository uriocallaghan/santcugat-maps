# Continuar l’Atles de Catalunya amb Astra o ChatGPT

La branca de treball és `devin/1797538972-atlas`. El motor i el visor de la candidata són al commit `494ff7e`. La PR continua oberta i la web serveix la versió anterior. [PR #3](https://github.com/uriocallaghan/santcugat-maps/pull/3) · [Dades i pla de treball](https://github.com/uriocallaghan/santcugat-maps/releases/tag/atles-v3-rc1) · [Producció](https://atles-catalunya.pages.dev/)

## Missatge per a l’agent següent

> Llegeix CONTINUAR.md i README.md a la branca devin/1797538972-atlas. Treballa sobre un únic compilador territorial reutilitzable per a qualsevol regió. Els 947 municipis són entrades del lot. Resol els errors amb regles generals. Conserva l’estil de Sant Cugat, les 43 làmines i el cercador. Comença amb la candidata v3 de GitHub Releases. Reprodueix el bloqueig del desplaçament llarg, revisa les diferències visuals i mesura la primera interacció en ordinador i mòbil. Compara amb la versió publicada. Mantén el cost de servei a 0 € amb fitxers estàtics a Cloudflare Pages Free. Deixa R2 buit. Informa en català dels resultats del sistema i del que falta validar.

## Arrencada sense regenerar els mapes

Amb GitHub CLI, Node 22, Python 3.10+ i unzip en Linux o macOS. També es poden baixar els fitxers manualment des de Releases i posar-los a `data-raw/`. Els ZIP de codi automàtics de GitHub només contenen el repositori.

```bash
git clone --branch devin/1797538972-atlas https://github.com/uriocallaghan/santcugat-maps.git
cd santcugat-maps
mkdir -p data-raw
gh release download atles-v3-rc1 -D data-raw -p Atles-v3.zip -p Visor-v3.zip -p SHA256SUMS
(cd data-raw && grep -E '  (Atles|Visor)-v3.zip$' SHA256SUMS | shasum -a 256 -c -)
unzip -q data-raw/Atles-v3.zip -d data-raw/v3
unzip -qo data-raw/Visor-v3.zip -d data-raw/v3
python3 -m http.server 8080 --bind 127.0.0.1 --directory data-raw/v3
```

Obre [la vista de prova](http://127.0.0.1:8080/?map=170947#maqueta) i fes servir la lupa. La ruta `/` obre el Sant Cugat original. El primer ZIP conté la web completa amb la compilació utilitzada per a les captures. El segon hi aplica l'última compilació del visor amb els canvis de pujada de malles i gestió dels workers. Per editar el codi, en una altra terminal des de l’arrel d’un clon net, executa aquestes ordres.

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r scripts/atlas/requirements.txt
cp -R data-raw/v3/atlas public/
npm run atlas -- verify --all --output public/atlas --jobs 4
node --test tests/*.test.mjs
python3 tests/test_atlas.py
npm run dev
```

## Què hi ha a la release

| Fitxer | Ús |
| --- | --- |
| Atles-v3.zip i Visor-v3.zip | Candidata amb 947 paquets i actualització del visor. |
| atles-catalunya-estatic.zip | Versió estàtica anterior per comparar. Extreu-la a `data-raw/pages/`. |
| Atles-{Barcelona,Girona,Lleida,Tarragona}.zip | Originals complets amb textures font. Els quatre comparteixen el directori `atlas/`. |
| Visor-Catalunya.zip i Atles-Catalunya.csv | Visor inicial i inventari de la generació original amb avisos de cobertes. Els hashes del CSV corresponen als originals. |
| Fonts-regionals.zip i Cadastre.zip | Catàleg, límits, centres, índexs de província, PBF regional, DEM i els 947 ZIP del Cadastre. Extreu-los a `data-raw/atlas/`. |
| Pilot-LiDAR.zip | Full 423591 de l’ICGC i paquet experimental a `pilot/`. Extreu a `data-raw/`. |
| Monaco.zip | Exemple extern en una altra projecció amb l’identificador `mc`. |
| Validacio.zip | Scripts de treball, registres i 14 captures sincronitzades. També conté el GeoJSON i PBF de Mònaco. Extreu a `data-raw/`. |
| pla-optimitzacio-atles.html i SHA256SUMS | Pla interactiu amb la línia base anterior i sumes de verificació dels adjunts. |

Per descarregar el conjunt complet en una carpeta nova, usa `gh release download atles-v3-rc1 -D data-raw --skip-existing`. Els índexs SQLite, els extractes temporals, node_modules i l’entorn Python es reconstrueixen localment.

## Reproduir la distribució des dels originals

Des d’un clon amb les dependències instal·lades, mantén separades les carpetes de fonts, originals, paquets compactes i web. Les quatre províncies ja inclouen les geometries generades. Per assajar canvis del compilador des de les fonts, substitueix l’extracció provincial per `npm run atlas -- index` i `npm run atlas -- build --all --output data-raw/originals/atlas` després de restaurar les fonts. El README descriu els proveïdors, la represa i els territoris externs.

```bash
for f in data-raw/Atles-{Barcelona,Girona,Lleida,Tarragona}.zip; do
  unzip -q "$f" -d data-raw/originals
done
npm run atlas -- verify --all --output data-raw/originals/atlas
npm run atlas -- compact --all --source data-raw/originals/atlas --output data-raw/compact/dist/atlas --jobs 4
npm run atlas -- bundle --all --source data-raw/compact/dist/atlas --originals data-raw/originals/atlas --output data-raw/rebuilt/atlas --jobs 4
npm run atlas -- verify --all --output data-raw/rebuilt/atlas
npm run build -- --mode pages --outDir data-raw/rebuilt-ui
cp -R data-raw/rebuilt-ui/* public/data public/*.png public/*.ico public/*.webmanifest scripts/atlas/_headers data-raw/rebuilt/
```

Per restaurar les fonts, fes `unzip -q data-raw/Fonts-regionals.zip -d data-raw/atlas` i `unzip -q data-raw/Cadastre.zip -d data-raw/atlas`. Ajusta `--jobs` a la RAM disponible. La compilació més densa va arribar a 10,9 GiB. CGAL WebAssembly té un límit propi de 2 GiB. En canviar la generació de cobertes cal provar la recuperació després d’un timeout i la geometria de la planta següent. Els identificadors del Cadastre i de l’ICGC es relacionen a través del catàleg.

## Estat de les comprovacions i següents passos

1. **Reproduir la validació.** Els 947 paquets v3 han superat `verify`. Els descodificadors han llegit 116.193 peces i 573.641.105 vèrtexs. Han passat 10 proves Node i 6 de Python. Després d’extreure Validacio.zip, executa `ATLAS_ROOT=data-raw/v3/atlas node data-raw/decode-v2.mjs`. Per comparar ràsters, adapta `src=dir('public/atlas',id)` de `validate-final.mjs` a `data-raw/originals/atlas`. Les 941 graelles reconstruïdes coincideixen amb el relleu original. En els 920 retalls acceptats, l’error quadràtic mitjà arrel dels canals G/B baixa d’1,82 a 1,46 sobre 255, sense empitjorar cap retall.
2. **Desplaçament i memòria.** Un assaig de moviment llarg va superar 120 s sense GPU física. Repetir-lo amb el visor actual. Revisar `trimGeometry`, `drainUploads`, `warm`, les parts agrupades i la càrrega de cobertes a `src/main.js`. Mesurar `map-ready`, `map-response` i `map-converged`, bytes, temps de GPU i fotogrames amb memòria cau freda i calenta. Provar navegacions ràpides, reinici de workers i fallback sense OffscreenCanvas. Els scripts de navegador són experiments amb playwright-core, Chromium CDP local al port 29229 i servidors locals. `bench3-build.mjs` genera una UI instrumentada que necessita les dades de v3 i el port 4194 per a `bench3-pan.mjs`.
3. **Qualitat visual.** Les captures 4182 són la base i les 4193 la candidata prèvia a l’últim ajust del visor. En set parelles a 640 × 360 la diferència mitjana va ser de 0,19 a 0,34 nivells i la màxima de 29. Revisar ombres, zoom, vores del retall i vistes verticals abans de donar per bona l’equivalència. En la prova de divisió de 506 peces denses es van conservar 90.562.564 triangles. Nou comparacions per hash van diferir i el recompte posterior va donar zero triangles residuals. Repetir amb atributs complets, adaptant les rutes de v2 a v3 a `geometry-check.mjs` i `check-triangle.mjs`.
4. **Objectius pendents.** La web candidata ocupa uns 1,84 GB. Les estimacions 16∶9 de geometria i textures són 426 kB de mediana, 1,70 MB al P95 i 5,97 MB de màxim. Objectius del pla de 450 kB, 1,25 MB i 3 MB respectivament. `stats-final.mjs` compara les carpetes v3 i pages. Queda mesurar el primer gest al percentil 75 en dispositius físics amb objectius d’1 s en ordinador i 2 s en mòbil.
5. **LiDAR opcional.** Un sol full complet, 19.076.202 punts i 3.430 volums ajustats. Provar diversos fulls, solapaments, CRS, zones sense dades, arbres i carenes abans d’aplicar-ho al lot. Per repetir, instal·la `scripts/atlas/requirements-lidar.txt` amb pip i executa `npm run atlas -- build 082055 --lidar data-raw/lidar-test --lidar-credit "LiDAR territorial v3 ICGC (CC BY 4.0), 2021–2023" --output data-raw/pilot-new`.
6. **Publicació pendent.** Projecte Cloudflare Pages `atles-catalunya`. Comprovar els límits vigents del pla gratuït (20.000 fitxers i 25 MiB per fitxer en aquesta prova). Fer una previsualització amb `npx wrangler pages deploy data-raw/rebuilt --project-name atles-catalunya --branch v3-preview`. Comprovar per HTTP els 947 punters, el cercador, els tipus MIME, la memòria cau i els intervals .pack. L’esborrany `public-v3.mjs` requereix indicar `SITE`, adaptar la carpeta a la compilació servida i substituir la lectura de `v3-manifest.json` pel llistat d’assets locals. La web estàtica desa els preferits al navegador i simula els trens. La publicació de producció i la fusió de la PR són passos separats.

Conserva les atribucions de `map.json` en redistribuir les dades. [OpenStreetMap, ODbL](https://www.openstreetmap.org/copyright) · [ICGC, CC BY 4.0](https://www.icgc.cat/) · [Dirección General del Catastro](https://www.catastro.hacienda.gob.es/) · [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)

## Camins de l'ICGC

`/camins-v1/` (192 fitxers, 10,8 MB) té els 74.259 km de camins i corriols del Referencial Topogràfic Territorial v1 (2024, 1:5.000, CC BY 4.0) que no tenen cap via d'OpenStreetMap a menys de 14 m. Els dibuixa `src/camins.js` com a peces de detall de cada municipi, i `src/camins-celles.json` diu quins blocs existeixen. Si canvien els paquets, cal tornar-los a restar. Si canvia el contingut dels fitxers, cal una carpeta nova (`camins-v2`), perquè la memòria cau és immutable.

```bash
for k in 0 1 2 3 4 5; do node scripts/atlas/osm-linies.mjs dist data-raw/camins $k 6 & done; wait
.venv/bin/python scripts/atlas/camins.py data-raw/camins/icgc.npz data-raw/camins data-raw/camins/tot
cp data-raw/camins/tot/*.bin dist/camins-v1/
```

`icgc.npz` surt de la capa `_35_transports_l` del [GeoPackage](https://datacloud.icgc.cat/datacloud/topografia-territorial/gpkg/topografia-territorial-v1r0-2024.zip) (10,7 GB descomprimit). Per no superar els 20.000 fitxers de Pages, `dist/data/` ja només porta les versions `.bin.gz`. Les originals continuen a `public/data/`.

## Espai local

`data-raw/` és temporal i s'ha de buidar en acabar cada tasca. La norma completa és a `AGENTS.md`. Per compilar i publicar només calen el repositori i `dist/`:

```bash
ATLAS_START_CONFIG=scripts/atlas/start-config.json npx vite build --mode pages --outDir data-raw/ui --emptyOutDir
node scripts/atlas/assemble-pages.mjs dist data-raw/ui
npx wrangler pages deploy dist --project-name atles-catalunya --branch main
```

Per tornar enrere, `npx wrangler pages deployment list --project-name atles-catalunya` dona l'adreça de cada versió publicada i el seu commit. No calen còpies locals.
