# Regeneració dels 947 municipis

Els volums de Modal i les carpetes de `data-raw/` citades aquí es van esborrar el 22 de desembre de 2026, un cop
publicat el resultat. `region.py` i `lidar_region.py` tornen a crear els volums des de la release i l’ICGC.

Cal treballar des de l’arrel amb Node, npm ci, Python amb les dependències de
`scripts/atlas/requirements-visual.txt` i el client de Modal autenticat. Abans
de repetir el lot, revisa `modal billing summary`. Un límit de contenidors
no garanteix que hi hagi prou crèdits. La preparació i el lot utilitzen el
mateix volum de fonts públiques de la versió atles-v3-rc1.

```sh
modal run scripts/modal/region.py
modal run --detach scripts/modal/all_maps.py --source data-raw/dense-web/atlas --output data-raw/region-new
python scripts/atlas/approve.py data-raw/merged-visual data-raw/region-new data-raw/review
python scripts/atlas verify --all --output data-raw/review/atlas --jobs 2
node scripts/atlas/audit-region.mjs data-raw/merged-visual data-raw/review/atlas >data-raw/audit.ndjson
```

El primer atles aporta els identificadors i la mida per repartir els lots.
La referència de comparació inclou els deu municipis del segon pilot. Per
provar un subconjunt, afegeix `--sample 080039,170947` a all_maps i utilitza
una carpeta nova. En reprendre un lot, els punters locals existents se salten.
Conserva el procés local en marxa fins que hagi rebut tots els paquets.
La verificació comprova les sumes de cada fitxer i les metadades.

El directori de revisió ha de ser nou. La selecció compara 42 làmines per
quatre pantalles i rebutja qualsevol augment de bytes o peticions inicials de
mapa. Compara també els identificadors de les fonts. Si cal, reagrupa els
intervals gzip. Quan torna a dividir un volum o una via, compara tots els
triangles descodificats. La sortida atlas conté enllaços locals. En distribuir
el conjunt cal materialitzar els fitxers i mantenir les versions que encara
necessitin les sessions antigues.

La prova de navegació i la galeria necessiten una compilació amb `window.__app`
exposat, com en desenvolupament. Cal que el servidor serveixi l’atles candidat
a /atlas. Les mesures de temps i la prova d’opacitat funcionen amb la compilació
de producció. Utilitza un informe nou si canvia el visor, perquè la prova de
navegació permet reprendre versions ja verificades.

```sh
URL=http://127.0.0.1:14252/ node scripts/bench-region.mjs data-raw/review/atlas data-raw/qa.ndjson
PRODUCTION=1 URL=http://127.0.0.1:14251/ node scripts/bench-region.mjs data-raw/review/atlas data-raw/prod.ndjson
FULL=1 URL=http://127.0.0.1:14252/ node scripts/bench-visual.mjs data-raw/gallery
node scripts/visual-gallery.mjs data-raw/gallery
URL=http://127.0.0.1:14252/ node scripts/bench-atlas-pan.mjs
URL=http://127.0.0.1:14251/ node scripts/bench-opacity.mjs
node scripts/bench-start.mjs http://127.0.0.1:14248/ http://127.0.0.1:14251/ 080193 081878 082798 082055
node scripts/bench-motion.mjs http://127.0.0.1:14248/ http://127.0.0.1:14251/ 080193
```

# Regeneració del pilot a Modal

Executa les ordres des de l’arrel del projecte. Es necessita el client de Modal
autenticat, Node, les dependències del projecte i l’entorn Python amb
`scripts/atlas/requirements-visual.txt`. Comprova els crèdits disponibles amb
`modal billing summary` abans d’executar-les. Els límits de CPU, temps i
contenidors acoten els recursos. No imposen un sostre de facturació.

Les dues funcions temporals comproven els SHA-256 dels fitxers públics de la
versió atles-v3-rc1. La primera rep les caixes dels deu municipis en EPSG:25831
i retorna els polígons d’OSM. La segona utilitza el compilador de scripts i src
per generar quatre municipis. No munta el directori personal ni data-raw.

```sh
mkdir -p data-raw
modal run scripts/modal/fields_modal.py --source data-raw/dense-web/atlas
modal run scripts/modal/regenerate.py
unzip data-raw/regenerated.zip -d data-raw/regenerated
python scripts/atlas verify --all --output data-raw/regenerated/final
mkdir -p data-raw/terrain-pilot
for i in 1 2
do
  n="Copernicus_DSM_COG_10_N41_00_E00${i}_00_DEM"
  curl -fsSL "https://copernicus-dem-30m.s3.amazonaws.com/$n/$n.tif" -o "data-raw/terrain-pilot/$n.tif"
done
python scripts/atlas/visual.py data-raw/regenerated/final data-raw/pilot-new/atlas data-raw/fields.json.gz 250030 170947 081141 082055 --lidar data-raw/lidar-source/lidar-test/423591.laz --terrain data-raw/terrain-pilot
python scripts/atlas/visual.py data-raw/dense-web/atlas data-raw/pilot-surface/atlas data-raw/fields.json.gz 170329 170792 431482 081878 082798 080193
```

El directori dense-web/atlas conté la versió agrupada de referència. El LAZ
s’extreu de Pilot-LiDAR.zip de la mateixa versió. L’opció --lidar és específica
del pilot d’un sol full. El programa comprova la suma amb les fonts del mapa.

Cada sortida té el seu propi índex parcial. Per comparar el conjunt, prepara
un directori separat amb l’índex complet, els municipis antics i els candidats
substituïts. Mantén les versions antigues accessibles per als visors oberts.

```sh
node scripts/atlas/compare-start.mjs data-raw/dense-web/atlas data-raw/merged-visual
node scripts/bench-start.mjs http://127.0.0.1:14245/ http://127.0.0.1:14248/ 080193 082055
URL=http://127.0.0.1:14248/ node scripts/bench-opacity.mjs
```

### Segona divisió per a zones denses

Sabadell i Terrassa tenen una segona passada específica sobre el resultat
de la selecció inicial. Es trien els components fora de pantalla a 390 × 844
en Hora daurada i es mantenen les cotes reals de les ombres.

```sh
python scripts/atlas/regroup.py --mobile data-raw/merged-visual data-raw/review/atlas data-raw/mobile-new 081878 082798
node scripts/atlas/audit-region.mjs data-raw/merged-visual data-raw/mobile-new 081878 082798
```

Per activar els dos candidats en una còpia de treball, comprova els 168 casos
de cada municipi i els temps en fred abans de substituir els enllaços locals.
Torna a generar l’índex, verifica els manifests i repeteix les proves de
navegació i càrrega directa dels municipis amb canvi de versió.

## Alçàries regionals LiDAR de l’ICGC

Els [models d’alçàries de l’ICGC](https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries)
permeten llegir superfície normalitzada i vegetació del vol 2021–2023. El procés agafa la piràmide de 4 m. Els fitxers del volum Modal són prefixos GeoTIFF per llegir amb `overview_level=1`. No són ràsters complets a 1 m. Els desplaçaments de les piràmides depenen dels ETag fixats al codi. Si canvien, cal tornar a verificar els índexs i fer servir una memòria cau nova.

El catàleg de referència ha de contenir els 947 municipis verificats. Cal disposar del volum de fonts de la regeneració anterior i comprovar el saldo abans de dimensionar els lots. Els exemples fan servir un directori de sortida nou. El processament es pot reprendre sobre el mateix directori si les fonts i els paràmetres no han canviat.

```sh
modal billing summary --json
modal run scripts/modal/lidar_region.py --step 4
modal run --detach scripts/modal/all_maps.py --regional --source data-raw/approved-947 --workers 48 --output data-raw/lidar947/new
python scripts/atlas/approve_heights.py data-raw/approved-947 data-raw/lidar947
python scripts/atlas/check_heights.py data-raw/lidar947 > data-raw/lidar947/controls.ndjson
python scripts/atlas verify --all --output data-raw/lidar947/accepted --jobs 2
node scripts/atlas/audit-region.mjs data-raw/approved-947 data-raw/lidar947/accepted > data-raw/lidar947/audit.ndjson
```

Per a un pilot, es pot passar `--sample 080193,081878,080039` a la regeneració. L’aprovació exigeix el conjunt complet per tornar un codi de sortida zero. Els fitxers intermedis `logs/*.npz` només s’utilitzen per calibrar les capçades. Cada municipalitat acceptada queda enllaçada a la variant que passa els 168 escenaris. Cal conservar aquestes carpetes o copiar el resultat seguint els enllaços. El JSON complet manté les dades de procedència i el comprimit conté les claus del visor i els crèdits.

Abans de canviar el visor, repetiu les proves de navegació i opacitat, les captures dels estils i les comparacions de temps en fred i moviment amb els dos servidors locals. Les mides calculades per l’auditoria no mesuren latència ni fotogrames per segon.

Per reproduir la variant de Sabadell després de l’aprovació, feu servir la
mateixa entrada calibrada i comproveu la nova distribució abans de substituir
l’enllaç local. La combinació `--mobile --repack` reparteix la geometria
segons la vista inicial i torna a agrupar els fitxers amb un límit inicial de
550 KiB per grup. A Sabadell s’evita una segona tanda de peticions de geometria.

```sh
python scripts/atlas/regroup.py --mobile --repack data-raw/approved-947 data-raw/lidar947/tuned data-raw/lidar947/five 081878
node scripts/atlas/audit-region.mjs data-raw/approved-947 data-raw/lidar947/five 081878
```

## Primera vista de Cloudflare Pages

Cada origen de dades conté `atlas/<id>/current.json`, els recursos
versionats i `first/<id>.bin`. El navegador resol una única clau sense
descarregar el catàleg de totes les ciutats. Una revisió de contingut
canvia la URL quan es publiquen dades noves. La portada té la clau
reservada `home`. Els enllaços compartits es declaren com a dades a
`scripts/atlas/views.json`. En una altra regió definiu `ATLAS_VIEWS`
amb el camí a un JSON propi, que pot ser una llista buida.

Feu servir una còpia neta per a la publicació. Manteniu els manifests de
construcció i la memòria cau fora del directori publicable. Per evitar que
un HTML anterior es quedi sense recursos durant la propagació, conserveu
també els fitxers amb hash de la versió precedent.

```sh
d=data-raw/stream
node scripts/atlas/inline-metadata.mjs "$d/site"
node scripts/atlas/start-original.mjs "$d/site" "$d/root.json"
node scripts/atlas/prepare-first.mjs "$d/site" "$d/root.json" "$d/cache"
node scripts/atlas/prepare-wide.mjs "$d/site" "$d/root.json" "$d/cache" "$d/cache/config.json"
ATLAS_START_CONFIG="$d/cache/config-both.json" npm run build -- --mode pages --outDir "$d/ui"
node scripts/atlas/assemble-pages.mjs "$d/site" "$d/ui" dist
node --test tests/*.test.mjs
```

Per afegir les captures d’arrencada, serviu la carpeta anterior amb
`npm run preview -- --host 127.0.0.1 --port 18453`. En un segon terminal
executeu aquestes ordres des del projecte.

```sh
d=data-raw/stream
node scripts/atlas/capture-start.mjs dist http://127.0.0.1:18453/ "$d/cache/config-both.json" "$d/cache"
node scripts/atlas/encode-start.mjs "$d/cache"
ATLAS_START_CONFIG="$d/cache/config-frames.json" npm run build -- --mode pages --outDir "$d/ui-frames"
cp -R "$d/cache/opening" "$d/ui-frames/"
node scripts/atlas/assemble-pages.mjs dist "$d/ui-frames"
```

Les captures provenen del llenç WebGL amb la vista estabilitzada. Es
prioritzen els paquets més pesants quan es conserva la mateixa càmera.
El navegador les omet amb estalvi de dades. Mesureu `map-preview` quan
s’insereix la captura i `map-ready` quan comença la interacció. Les
captures no substitueixen cap textura ni malla del visor interactiu.

El generador llegeix un municipi alhora. A cada paquet hi afegeix els
intervals comprimits necessaris i les textures. Les parts amb un cost de
textura prou alt poden fer servir la finestra amb marge. La clau de la
memòria cau incorpora el contingut, la càmera i el codi de retall. Si no
canvien, es reutilitza el resultat i se’n comprova la integritat. La
verificació compara la geometria descomprimida, les textures dins el marge i
la cobertura per a vuit proporcions de pantalla.

El visor fa servir la primera vista fins a una relació d’amplada sobre
alçada de 0,57 i entre 1,25 i 16/9, amb llum daurada. La carpeta
final `dist` ha de ser nova. El muntatge omet els paquets intermedis i les
textures cover.webp quan el visor ja utilitza surface.webp. Altres càmeres, orientacions i estils
fan servir la selecció de peces en viu. El marge inicial de les textures
és almenys de 420 m. Quan en queden aproximadament 240 m, es demanen en
paral·lel les capes completes. Si es talla el paquet, el visor pot recuperar
les peces que falten de l’origen versionat.

Per a una migració parcial, el camp opcional `direct` del JSON de
configuració accepta fins a 256 claus disponibles. Si s’omet, el visor
deriva la ruta de cada identificador. El desplegament complet no necessita
aquesta llista. Les claus de vistes compartides i la portada han de tenir
paquet en totes dues modalitats.

### Creixement fora del projecte actual

El pressupost d’aquest projecte de Pages és de 20.000 fitxers i 25 MiB
per objecte. Quan es publiquin regions noves, separeu el visor dels
recursos (inclòs l’índex de cerca) amb `VITE_ATLAS_URL` i `VITE_START_URL`.
Els orígens externs han de permetre la lectura del visor per CORS. Munteu
els paquets i les dades en emmagatzematge d’objectes abans de publicar
la interfície que els referencia. En aquesta configuració, no copieu
`atlas/` i `first/` a la carpeta final de Pages. La cerca actual encara
llegeix el catàleg de l’origen quan s’obre. Un cercador mundial requerirà
particionar o consultar aquest índex al servidor.

### Controls

Amb un servidor local apuntant a la carpeta publicable, feu servir un
registre nou quan canviï el visor encara que la geometria sigui la mateixa.

```sh
URL=http://127.0.0.1:14275/ PRODUCTION=1 node scripts/bench-region.mjs "$d/site/atlas" "$d/qa-$(date +%s).jsonl"
```

Compareu la marca de primer fotograma, el final de les cobertes detallades,
el primer byte del mòdul i el final de la descàrrega del paquet. Feu
passades alternades amb memòria cau buida i una altra amb recàrrega.
