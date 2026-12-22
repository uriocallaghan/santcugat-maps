# Sant Cugat des de dalt

Sant Cugat i Collserola vistos des de dalt, **reconstruïts a partir de dades** (sense cap fotografia): 135.000 volums d'edifici i 8.000 piscines del cadastre (INSPIRE), carrers, usos del sòl i arbres d'OpenStreetMap, i relleu de 5 m de l'ICGC. Render zenital amb Three.js i shaders propis.

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # web estàtica a dist/
```

## Atles municipal

**[Continuar la feina amb Astra o ChatGPT](CONTINUAR.md)** · [Descarregar els 947 mapes, les fonts i les proves](https://github.com/uriocallaghan/santcugat-maps/releases/tag/atles-v3-rc1)

El mateix generador produeix un paquet estàtic per territori. El visor obre el mapa original a `/` i resol cada paquet amb `/?map=<id>`, per exemple `/?map=170947#maqueta`. Els estils, els shaders, les cobertes, la geometria de carrers i la simulació viària són compartits.

Obre la lupa de la barra de làmines i escriu el nom del municipi. Pots ometre accents, guionets i apòstrofs. Tria un resultat amb el ratolí, el dit o les fletxes i Retorn. El visor conserva la làmina activa i centra la vista al nou nucli. L'entrada «Sant Cugat del Vallès · Original» torna a la versió de `/`.

Amb Node 22, Python 3.10 o posterior i SQLite amb R-tree, des de l'arrel del projecte:

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r scripts/atlas/requirements.txt
npm run atlas -- catalog                   # data-raw/atlas/catalog.json
npm run atlas -- index                     # un PBF i un índex SQLite per regió
npm run atlas -- check --all --jobs 2      # límits, correspondència, presència de vies i cobertura del relleu
npm run atlas -- build --all               # genera la regió i l'índex de cerca
npm run atlas -- verify --all
npm run dev
```

`build` prepara el catàleg i l'índex si cal. `npm run atlas -- build --all` processa els 947 municipis. Per repartir la feina, passa subconjunts de codis del catàleg als diferents processos. `--jobs` limita el nombre de municipis simultanis a cada procés (1 per defecte). Cada procés Node pot ocupar diversos GiB, sobretot en teixit urbà dens. Les descàrregues, les dades intermèdies i els paquets requereixen espai addicional. L'extracte regional observat ocupa 263 MiB i l'índex 1,6 GiB.

Com a referència per dimensionar els lots, Barcelona va generar 278.425 volums i un paquet de 105 MiB en 21 min 15 s amb un pic de 10,9 GiB de RAM i l'índex ja preparat. En aquesta prova, el càlcul de cobertes de CGAL en WebAssembly va arribar al límit de 2 GiB. Quan falla l'esquelet d'una teulada, el motor prova geometries més senzilles i pot acabar amb una coberta plana. El registre inclou els recomptes de cada mètode.

### De les fonts a l'estil

1. `scripts/atlas/catalog.py` llegeix els límits 1:5.000 i caps de municipi del [WFS de l'ICGC](https://geoserveis.icgc.cat/servei/catalunya/divisions-administratives/wfs?service=WFS&request=GetCapabilities) en EPSG:25831. Comprova la superfície, els codis i la posició del nucli. Manté illes i forats. Centra la vista al nucli i enquadra el terme en un quadrat mètric amb marge.
2. L'índex regional de [Geofabrik](https://download.geofabrik.de/europe/spain/cataluna.html) permet consultar vies, vegetació, mobiliari, edificis i usos del sòl per intersecció amb el terme més 100 m de marge. Conserva els nodes de les vies i els anells dels multipolígons. La línia de costa orientada delimita el mar. © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).
3. Els catàlegs ATOM d'[INSPIRE Buildings](https://www.catastro.hacienda.gob.es/INSPIRE/buildings/ES.SDGC.bu.atom.xml) aporten l'enllaç de cada ZIP. El codi de l'ICGC i el del Cadastre poden diferir. El generador creua província, posició del nucli i similitud del nom, i rebutja coincidències ambigües o duplicades. `check` comprova la correspondència i `build` descarrega i valida els GML. Els volums i piscines cadastrals tenen prioritat. OSM completa els buits. `--osm-only` prescindeix del Cadastre de manera explícita.
4. [Copernicus WorldDEM-30](https://registry.opendata.aws/copernicus-dem/) aporta un model de superfície global d'uns 30 m. Es reprojecta a la graella local i es comprova la cobertura dins del polígon. Per a més detall, passa `--dem relleu.tif --dem-credit "Atribució"` amb un GeoTIFF georeferenciat, cotes en metres i cobertura de tots els termes seleccionats. Es mostreja cada 5 m.
5. El compilador treballa en metres des de la cantonada nord-oest. Manté la precisió vectorial de 7,6 mm, adapta el nombre de peces i limita els ràsters de sòl a 4.096 píxels per costat. Quan falten inventaris locals, aproxima voreres i fanals a partir de les vies i deriva l'arbrat d'OSM i dels usos del sòl. La base municipal 1:500, els jardins classificats amb ortofoto i els trens FGC pertanyen a la generació original de Sant Cugat.

### Regeneració i publicació

Cada `build` publica `search.json` a l'arrel de la sortida amb els identificadors i noms dels paquets disponibles, inclosos els de lots previs. El cercador llegeix aquest índex quan s'obre. Publica'l després dels punters, amb revalidació. Per reconstruir-lo a partir dels paquets ja generats, executa `npm run atlas -- search-index` amb el mateix `--output`. La generació fa servir un bloqueig POSIX per coordinar les escriptures simultànies de l'índex (Linux o macOS).

Per generar només una part del catàleg, passa els codis, per exemple `npm run atlas -- build 170947 082055`. Cada fase de Node té un límit de 3.600 segons, configurable amb `--timeout`. El motor conserva la coberta plana si dos patis comparteixen un vèrtex i omet els segments de marques viàries que desapareixen en arrodonir-los. CGAL s'executa en un fil aïllat. Si triga més de tres segons en una planta o falla el mòdul WebAssembly, el generador descarta aquest càlcul, prova les alternatives de coberta i obre un fil nou per al següent càlcul.

L'índex regional conserva els extractes comprimits per àrea i versió de l'extractor. Si canvia el PBF, es recalcula l'extracte i es reutilitza el paquet quan coincideixen el contingut local i la resta d'entrades. El paquet reutilitzat conserva la procedència original.

Cada `--cache` representa una instantània de fonts. Per actualitzar-les, indica una carpeta nova a totes les ordres. Pots fixar un extracte local amb `--pbf`. El paquet inclou crèdits, CRS, enquadrament, recomptes i empremtes SHA-256 de les entrades i del compilador. Una segona execució comprova els fitxers de cada versió abans de reutilitzar-la. Un error queda identificat pel codi del municipi, el lot continua i l'ordre acaba amb estat d'error. Els registres del compilador són a `<cache>/logs/`. Torna a executar el mateix lot per reprendre'l.

La sortida és `public/atlas/<id>/<sha256>/` amb les peces, ràsters, `map.json` i un manifest. El generador actualitza `current.json` atòmicament després de validar el paquet. `npm run atlas -- verify --all` revisa els directoris de la sortida. Per publicar els paquets independentment de Vite, fes servir `--output` fora de `public/` i defineix `VITE_ATLAS_URL` en compilar el visor. Serveix els directoris versionats amb memòria cau immutable i els punters amb revalidació. En un altre domini cal habilitar CORS. Publica els punters al final i conserva les versions anteriors mentre hi hagi lectors.

### Pilot LiDAR opcional

```bash
python3 -m pip install -r scripts/atlas/requirements-lidar.txt
npm run atlas -- build --all --lidar fulls --lidar-credit "Font i llicència" --output data-raw/packages
```

El directori admet fulls LAS/LAZ classificats amb el mateix EPSG mètric que els límits, de fins a cinc milions de cel·les d'1 m² per full. El compilador indexa els fulls per extensió i reutilitza els ràsters per hash. La classe 2 ajusta les cotes, la 5 aporta densitat de capçada i la 6 permet estimar l'alçada del ràfec i el desnivell de la coberta. La geometria de les carenes continua sent procedimental. Es conserven les estimacions de base per a plantes tallades entre fulls, mostres insuficients i discrepàncies grans amb l'alçada prevista. El camp `atlas.measuredRoofs` registra el nombre de volums que passen els filtres.

### Distribució compacta

Per desplegar el visor i les dades junts, genera els paquets de treball fora de `public/` i exporta la distribució a una carpeta neta. Vite copia tot el contingut de `public/` durant la compilació.

```bash
npm run atlas -- build --all --output data-raw/packages
npm run atlas -- compact --all --source data-raw/packages --output public/atlas --jobs 4
npm run atlas -- verify --all --output public/atlas
npm run build
```

Si ja tens els originals a `public/atlas`, executa `npm run atlas -- compact --all --output data-raw/web/atlas` i publica aquesta sortida per separat. L'exportació verifica els originals, conserva els binaris gzip i les textures que utilitza el visor, calcula els límits de cada peça i genera els manifests, els punters i l'índex de cerca. Amb `--all` s'exporten tots els paquets presents a l'origen.

El visor prioritza la zona visible i les ombres, anticipa el desplaçament i demana les marques viàries i les cobertes detallades segons el zoom. Quan canvia el mapa, reutilitza el context WebGL i els recursos immutables de la memòria cau HTTP. Els paquets antics fan servir el radi de cada peça.

Per a un servei estàtic amb límit de fitxers, agrupa les peces de la distribució compacta. El compilador subdivideix les peces denses mantenint cada ordre d'edifici sencera. El visor extreu només les peces sol·licitades de cada grup. Amb `--originals`, el compilador crea una finestra de relleu i oclusió si estalvia almenys el 35 % i l'error quadràtic dels dos canals respecte a la font és igual o inferior al de la textura completa. En sortir-ne, el visor carrega la textura completa. Les cotes només es distribueixen en graella si la reconstrucció coincideix píxel per píxel amb la textura i pesa menys. La primera vista de referència és de 16:9 amb la llum d'Hora daurada. La càmera real i l'estil actiu determinen què es carrega.

```bash
npm run atlas -- bundle --all --source public/atlas --originals data-raw/packages --output data-raw/pages/atlas --jobs 4
npm run atlas -- verify --all --output data-raw/pages/atlas
npm run build -- --mode pages --outDir data-raw/pages-ui
cp -R data-raw/pages-ui/* public/data public/*.png public/*.ico public/*.webmanifest scripts/atlas/_headers data-raw/pages/
```

Per servir-ho amb Cloudflare Pages, comença amb una carpeta de destinació buida i comprova que el directori final tingui com a màxim 20.000 fitxers de fins a 25 MiB cadascun. El mode `pages` desa els preferits al navegador i simula els trens del mapa original. La compilació habitual utilitza les funcions de Netlify per sincronitzar els preferits i els trens en directe.

### Una altra regió

El contracte d'entrada és una FeatureCollection GeoJSON WGS84 amb Polygon o MultiPolygon, propietats `id` (text de fins a 80 caràcters, minúscules ASCII, dígits, guió i guió baix, primer caràcter alfanumèric) i `name`. El centre opcional `center: [longitud, latitud]` ha de ser interior. S'escull la zona UTM del centre. Aquests paquets fan servir edificis OSM. El format admet termes dins de la cobertura UTM, sense creuar l'antimeridià, que càpiguen en un quadrat de 64 km amb marge. Cal subdividir àrees més grans abans d'importar-les.

```bash
npm run atlas -- build --all --boundaries termes.geojson --boundary-credit "Atribució dels límits" --pbf regio.osm.pbf
python3 tests/test_atlas.py  # prova local amb un polígon amb forat i una illa a l'hemisferi sud
```

## Dades del mapa original de Sant Cugat

```bash
npm run data:fetch   # relleu (ICGC) i capes d'OSM a data-raw/ (no es versiona)
npm run data:build   # genera public/data/ (i el comprimeix: scripts/pack-data.mjs)
```

`node scripts/fetch-santcugat.mjs` baixa del geoportal de l'Ajuntament (geociutat.santcugat.cat) l'inventari d'arbres (41.964) i els espais verds a `data-raw/santcugat/`.

- Via del tren: esplanada, balast, travesses cada 60 cm i carrils amb l'ample real; andanes; pals de catenària cada 50 m (capa de prop).
- Fletxes de sentit a cada carril (abans de la cruïlla i en entrar al tram), a més de les de `turn:lanes`.
- Mobiliari en 3D a la capa de prop (`RD.props` a `scripts/roofs.mjs`, tipus 9): fanals d'OSM amb el braç cap a la calçada, bancs, papereres, fonts, contenidors, marquesines i pals de parada, pilones.
- Gespa: els parcs i prats d'OSM i els espais verds municipals són polígons de vora nítida (rol `garden`), no el ràster de 4 m.
Base topogràfica municipal 1:500 (`data-raw/santcugat-carto/carto_sc.gpkg`, 659 MB, del núvol públic de l'Ajuntament: `https://elnuvol.santcugat.cat/s/ZxCFlZ9QXA8fZOK`, carpeta «Geopackage»). `node scripts/carto.mjs` n'extreu `data-raw/santcugat/carto.json` (fanals per tipus, arbres, papereres, pilones, senyals, pals, contenidors, bancs, tapes, embornals i fletxes pintades) i `carto_streets.json` (voreres, illes, escocells, passos de vianants, franges i línies pintades). Si hi són, substitueixen el que es deduïa d'OSM: la calçada és l'espai entre les voreres i les illes reals (`realSurfaces` a `scripts/streets.mjs`), la vorada n'és el contorn, i les marques vials són les pintades. `STREETS=0` torna als carrers deduïts.

- `cover.webp`: color del sòl per usos (bosc, camps, prats, parcs, zones urbanes…), a 4 m/px.
- `fx.webp`: densitat d'arbres (R) i ombrejat del relleu (G).
- `flat.bin`: carrers amb voreres, camins, vies del tren, marques vials, rieres i piscines, en ordre de pintat.
- `b_x_z.bin`: edificis en 36 peces de 2 km, amb les plantes reals de cada volum, teulades de teula a quatre aigües o terrats amb volums de coberta.

El cadastre es baixa a mà a `data-raw/catastro/` (un zip per municipi, del servei ATOM d'INSPIRE Buildings) i es descomprimeix a `data-raw/catastro/x/<codi>/`. El servidor no envia el certificat intermedi de la FNMT; cal afegir-lo al bundle de CA per verificar la connexió.

- `r_x_z.bin`: detall de coberta (carenes, ràfecs, xemeneies, aparells d'aire, dipòsits, claraboies, lluernes de nau), generat a `scripts/roofs.mjs`; només es dibuixa de prop (càmera per sota de ~2.500 m).

Direcció de les cobertes (`scripts/roofdir.mjs`): el dibuix de teules i planxa es col·loca amb la coordenada «al llarg del pendent». Treure aquesta direcció de la normal calculada per píxel no serveix: amb coordenades de fins a 12 km, un error de mil·lèsimes de grau desplaça el dibuix metres i les fileres surten com a soroll. Per això cada cara de coberta de teula o de planxa porta la direcció del pendent al byte d'oclusió del vèrtex (256 passos; triangles coplanars veïns comparteixen direcció) i el visor en calcula les coordenades del dibuix per vèrtex. `map.json` ho indica amb `roofAz`. El pas s'aplica en generar les peces i també es pot aplicar a peces ja generades amb `node scripts/roofdir.mjs`.

Les malles es comprimeixen amb meshoptimizer. Les coordenades X/Z de tota la geometria es guarden amb passos de 7,6 mm: cada vèrtex porta la peça de 500 m on cau (1 byte per eix) i la posició dins la peça (16 bits) (`scripts/config.mjs`, `qvx`).

Carrers (`scripts/streets.mjs`): la calçada és la unió de polígons (Clipper) de totes les franges i cantonades arrodonides; el seu contorn, simplificat una sola vegada (3 cm), dona la vora de la calçada, la vora interior de la vorera, la vorada (18 cm cap a fora, on hi ha vorera o una illa) i la rigola (35 cm cap a dins). Piscines: coronament i aigua amb desplaçaments exactes de Clipper (cantonades en mitra). L'àrea és a `scripts/config.mjs` i la paleta de colors a `scripts/build-map.mjs`.

## Mòbil

- La capa plana va en peces de 1,2 km (`scripts/flattiles.mjs`): la base (calçades, voreres, jardins, piscines) es baixa per les peces de la vista inicial i la resta després; el detall (marques, vorades, rigoles, travesses, tapes) només per sota de 4.500 m i es dibuixa per sota de 3.700 m. Cada vèrtex porta el nivell de pintat com a profunditat, així que les peces es dibuixen en qualsevol ordre, es retallen fora de la vista i el sòl no s'ombreja sota els carrers.
- Al mòbil: sense balanceig ni redibuix en repòs (només uns fotogrames en parar perquè l'antiparpelleig convergeixi), detall de cobertes i mobiliari per sota de 1.300 m, com a molt 16 peces de detall a la memòria, i les còpies de les malles a JavaScript s'alliberen en pujar-les a la GPU.
- `node scripts/bench-mobile.mjs` mesura com un iPhone (390×844 a 3×, 20 Mbps): primer mapa 2,2 s i 3,9 MB (abans ~9 s i 21 MB).

## Estils

Hi ha 42 estils, **un fitxer per estil** a `src/estils/NN-id.js` (l'ordre és el del prefix, agrupat per categories a `src/categories.js`; el número que es veu és la posició). Cada fitxer combina paràmetres de l'escena il·luminada (sol, colors, arbres, edificis) i, si cal, una passada final pròpia en GLSL. El contracte complet i les ajudes disponibles (incloses les ombres del relleu i els estils animats) són a [`src/estils/README.md`](src/estils/README.md). Si un fitxer té un error, només cau aquell estil. Els estils retirats es guarden a `data-raw/estils-retirats/`.

- Maqueta · Paper retallat · Guix · Neu · Llums de l'espai · Hora daurada · Illa de calor · Píxel · Núvols · Hora blava · Concurs · Permeable · Campanya · Alba daurada · Daurada suau · Ciutat verda · Ciutat bosc · Mediterrani · Utopia verda · Estiu verd · Llum de maig · Tarda de juliol · Hivern clar · Capvespre rosa · Alba rosada · Nit càlida · Capvespre rosat · Capvespre d'arquitecte · Lumen · Després de la pluja · Pluja de nit · Boira a la vall · Ombra de Collserola · Tardor · Arbres en flor · Verd de Ghibli · Calitja d'agost · Lluna i fanals · Nevada de nit · Posta de foc · Gebrada · Dissabte al matí · Contrallum · Primera llum · Tempesta que passa · Cúmuls

Per comparar píxels, mesurar A/B o caçar errors de shader: `node scripts/probe.mjs '<json>'` (les instruccions són a la capçalera del fitxer). Les captures d'un sol fotograma mostren el soroll de l'oclusió ambiental sense convergir; per veure el que es veu en repòs cal dibuixar uns quants fotogrames abans.

Per provar un estil sense navegador: `node scripts/shot-server.mjs` (amb `npm run dev` en marxa) i `node scripts/shot.mjs <id> [x z h]`, que desa una captura a `shots/` i mesura el temps per fotograma.

Per fer-ho possible, l'escena es dibuixa també en una **passada d'informació**: cada píxel guarda el tipus de superfície, l'alçada, si és a l'ombra i si és edifici. Els modes llegeixen aquesta informació (i el render il·luminat, si en necessiten) i redibuixen el mapa. Totes les cel·les, punts i línies s'ancoren a coordenades del món, perquè no "nedin" en desplaçar.

Es canvia d'estil amb les fletxes de la barra inferior, amb ← → del teclat, obrint la llista, o amb l'àncora de l'URL (`#neu`, `#daurada`…). Amb ☆ (o `F`) es marca un preferit i amb ✕ (o `X`) es descarta; els descartats se salten. La llista té filtres (tots, preferits, descartats) i el botó «Copia la tria» copia la tria al porta-retalls. Tot es desa al navegador.

## Àrea

Només es mostra el **terme municipal de Sant Cugat** (límit d'OSM, `data-raw/osm_muni.json`). Les dades d'edificis i arbres es retallen al terme en generar-les, i el visor fa la resta amb una màscara (`mask.webp`). La càmera no pot sortir del terme ni allunyar-se més del que cal per veure'l sencer.

## Com es dibuixa

1. Sòl: color per usos, amb soroll a diverses escales, ombrejat del relleu i oclusió ambiental al voltant dels edificis.
2. Carrers, voreres, aparcaments, pistes i piscines (geometria plana). De lluny, els camins es fonen amb el sòl.
   Boques de túnel: llosa de formigó sobre els primers 6 m, parets i murs d'ala a la trinxera (fan l'ombra que entra al túnel). Coronaments de piscina d'1 m de gruix constant.
3. Arbres procedurals: cada cel·la de 4,6 m pot tenir una copa segons la densitat, amb llum i ombra pròpies. De lluny es passa a un to mitjà. A més dels usos del sòl i dels arbres d'OSM, les copes que es veuen a l'ortofoto (places, rambles, voreres, jardins) també hi posen arbres, on són de debò.
4. Edificis amb sol de tarda del sud-oest a 40°. Les ombres surten d'un mapa d'ombres de 4096 px que s'ajusta a la zona visible i cauen sobre terra, carrers, arbres i altres teulades.

Estil de maqueta: edificis quasi monocroms (crema, gris clar, teula pàl·lida), verds oliva, asfalt gris blavós, i la forma la donen les ombres. No hi ha postprocés; la corba de to es fa a cada shader.

Vista d'helicòpter: la càmera es balanceja molt lentament (mig per cent de l'alçada com a molt) i els núvols passen fent ombra, així que es dibuixa contínuament (al mòbil, en repòs, a 30 fps). El zoom amb la roda és suau; el desplaçament és directe. `?quiet` (i les captures automàtiques) treuen el balanceig.

Les ombres del sol fan servir un mapa d'ombres ajustat a la vista tal com la veu el sol, amb comparació per maquinari i 3×3 lectures (vores suaus). Els fanals són reals (`lamps.webp`). Els arbres tenen grumolls de fulles i llum a contrallum de prop, i de lluny un relleu de capçades que no perd detall.

Càrrega: els binaris es serveixen comprimits amb gzip (`*.bin.gz`, descomprimits amb `DecompressionStream`), `fx` va en dues parts (`fx_r.webp` sense pèrdua i `fx_gb.webp`) que es combinen a la GPU, el detall de cobertes només es baixa per a les peces que es veuen de prop i l'alçada del terreny només quan l'estil la necessita. A 30 Mbps el mapa surt en ~2,6 s i tots els edificis hi són en ~5 s.

Les teulades de planta irregular es fan amb l'esquelet recte sobre la planta real (aiguavessos i llimes); una teulada feta sobre el rectangle i retallada no es fa servir si deixaria una paret de més de 60 cm per sobre del ràfec. Les teules tenen relleu (normal pertorbada: canals i esglaó de filera).

Cobertes amb material real per edifici (teula, rajola catalana, tela asfàltica, grava, planxa; `roofReal`), oclusió ambiental entre volums calculada amb la profunditat (`ssao`) i antiparpelleig temporal reprojectat (`?notaa` el desactiva).

Robustesa:

- La mida del píxel a terra és una dada (`uPx`), no una derivada de pantalla: la càmera és zenital i no gira, i `fwidth` de coordenades de quilòmetres té soroll de coma flotant de prop.
- La caixa del mapa d'ombres arriba fins al volum més alt que pot fer ombra dins la vista (segons les peces d'1 km), i el pla proper de la càmera mai no talla el volum més alt.
- L'oclusió ambiental entre volums perd força amb la distància fins a zero al radi (sense banda ni soroll a 3 m de les façanes) i un pla inclinat s'anul·la exactament.
- Tanques, bardisses i mobiliari que queden sota una capçada no es dibuixen per sobre (es compara amb la textura d'alçada de capçades).
- El detall de cobertes apareix quan un píxel fa menys de ~0,85 m a terra (entre 2.500 i 4.200 m d'alçada segons la pantalla), no a una alçada fixa.
- Càrrega: reintents amb espera creixent; una peça que no arriba no atura la resta; les precàrregues de l'`index.html` porten la mateixa versió que les peticions del visor (sense, `flat.bin.gz` es baixava dues vegades); si la GPU perd el context, la pàgina es recarrega.
- Passos a diferent nivell: un túnel de menys de 26 m és un pas sota un pont (es dibuixa a cel obert, sense boques); els ponts del tren i les passeres es tornen a pintar per sobre del que creuen.
- Edificis: els d'OSM només s'afegeixen on el cadastre no cobreix la planta; plantes absurdes del cadastre (50 o 100) es descarten; una teulada d'esquelet que no cobreix tota la planta passa al mètode següent; la màscara del terme inclou sencers els edificis de la vora.

Rendiment: es dibuixa sempre a la resolució real de la pantalla (fins a 2×); mentre es mou el mapa no hi ha antiparpelleig (la imatge respon a l'instant) i torna en parar. Si no s’arriba a ~30 fps movent el mapa, la resolució baixa una mica i de manera estable. El detall de cobertes es baixa per sota de 5.000 m i es puja a la GPU en arribar, així que en creuar els 2.500 m no hi ha aturades. En repòs (només balanceig i núvols) es dibuixa a 30 fps. Els edificis es dibuixen primer i el sòl, els carrers i els arbres fan prova de profunditat, així que no s'ombreja res que quedi tapat. L'ombra que es fan els arbres llegeix una textura d'alçada de capçades calculada a mitja resolució a cada fotograma (abans recalculava 4 capçades per píxel). Amb densitat de 1,5× o més no hi ha MSAA. El desplaçament és directe; el zoom de roda és lleugerament suau.

## Navegació ràpida

- **Memòria cau del pla en desplaçar**: sòl, carrers i arbres (capa 1 de la càmera) es desen en una textura circular (pantalla + 256 px de marge). Mentre s'arrossega, la vista s'enganxa a la graella de píxels i només s'ombregen les franges noves; els volums i la passada final es dibuixen sempre. `?nocache` la desactiva per comparar.
- Mentre es toca el mapa i fins que la imatge s'assenta, les animacions (núvols, aigua) s'aturen; els fotogrames d'assentament només refan la passada final.
- Sense balanceig: en repòs no es dibuixa res (o 8 fps si l'estil té ombres de núvols).
- **Memòria cau del zoom** (doble còpia): fent zoom, la capa plana es dibuixa des d'una còpia a una escala propera (±0,32 octaves, Catmull-Rom; la informació al píxel més proper) mentre se'n prepara una altra a l'escala cap on va el zoom, en franges. En parar, fotograma exacte. `?nozc` la desactiva.
- **Passada d'informació de davant cap enrere** amb profunditat (volums, arbres, carrers, sòl): cada píxel s'ombreja un cop (idèntic bit a bit).
- **Horitzó del relleu precalculat** (`reliefShadow`, 20 estils): una lectura en lloc de 40 (`?norelief`).
- **Oclusió amb piràmide d'alçada màxima**: on res del voltant és més alt, l'AO és exactament 1 i no es mostreja (`?noaoskip`).
- Blit directe de l'antiparpelleig a la pantalla (`?noblit`), mipmaps d'informació només si l'estil en llegeix, camps d'estil reaprofitats si no canvien, `fieldPx` per estil (Tempesta: 6 de les 7 avaluacions del núvol surten del camp).
- En repòs: núvols a 6 fps, res si la finestra no té el focus; les còpies es buiden després de 15 s quiets.
- **Comparativa** (tecla `.`): quadrat de la vista al costat de l'ortofoto de l'ICGC del mateix rectangle UTM.
- **Preferits i descartats**: al servidor (`netlify/functions/valoracio.mjs`, Netlify Blobs), comuns a totes les adreces.

## Trànsit

Cotxes, furgonetes, autobusos, motos i bicicletes que circulen pels carrils reals quan la vista és prou a prop (≤ 1,3 m per píxel de pantalla; tecla `C` o el botó del cotxe per amagar-los, es recorda).

- **Graf** (`scripts/lanes.mjs`, cridat des de `build-map.mjs`; per refer només el graf: `node scripts/lanes.mjs`): un carril per cada carril pintat (mateix desplaçament que les marques, circulació per la dreta), sentits d'OSM, vies privades o prohibides fora. A cada cruïlla, connectors de Bézier segons `turn:lanes` (o la posició del carril) i amb la llista de connectors que es creuen. Controls: semàfors (nodes d'OSM a menys de 16 m de la cruïlla; dues fases per orientació), stops, cediu el pas, entrades de rotonda i via secundària. `public/data/lanes.bin(.gz)`, ~850 KB gzip, es baixa només en acostar-s'hi.
- **Simulació** (`src/traffic.js`): només una bombolla al voltant de la vista (com a molt 2.400 cotxes); seguiment del cotxe del davant (IDM), reserva de la cruïlla, cediu el pas i stop amb aturada, no s'entra si la sortida és plena. Un embús sense sortida s'esvaeix. ~0,15 ms de CPU per fotograma.
- **Cost en repòs**: els cotxes es mouen a 30 fps sobre la darrera imatge acabada (còpia de la història de l'antiparpelleig + una crida instanciada, ~3 ms en lloc dels ~25 d'un fotograma complet); l'escena no es torna a dibuixar. Els edificis i els arbres tapen els cotxes (profunditat de l'escena). Sense focus, a les captures (`?quiet`) o lluny: res.
- **Bicicletes** per la xarxa de carrils bici d'OSM (`highway=cycleway` i camins `bicycle=designated`): carrils només per a bicis, que creuen els carrers a les cruïlles i hi cedeixen el pas; de tant en tant, alguna pel carrer en zones residencials. Els cotxes i les motos mai no entren als carrils bici. **Motos** pels carrils de cotxes, més àgils.
- **Ombres**: la silueta escombrada en el sentit contrari al sol (la mateixa direcció que les ombres dels fanals). Moto i bicicleta: la màquina en fa una de curta i el conductor una de llarga separada de terra.
- **Sense canvis de qualitat en moure el mapa**: sempre la resolució completa i l'antiparpelleig (amb reprojecció); a l'ordinador, sense les memòries cau del desplaçament i del zoom (?cache, ?zc per provar-les). El vehicles no s'aturen mai mentre s'interactua.
- **Dins l'asfalt**: cada carril es col·loca dins la calçada real (base municipal) de manera que tota la carrosseria hi càpiga; els carrils que passen per on no hi ha asfalt dibuixat (camins, places, illes) es descarten, i la corba de cada gir es tria perquè el cotxe sencer (no només el centre) quedi dins. Als carrers estrets de doble sentit, quan se'n creuen dos, afluixen i s'arramben a la dreta el just per no tocar-se.
- **Pas fix**: la simulació fa 20 passos per segon sigui quina sigui la pantalla (60 o 120 Hz) i el dibuix interpola; ~0,3 ms de CPU per fotograma a l'escriptori, ~0,04 al mòbil. Al mòbil, si no s'arriba a 60 fps, els cotxes passen a 30 fps regulars; l'antiparpelleig hi fa servir 4 veïns en lloc de 8.
- Cada estil pot ajustar-los: `cars: false`, o `cars: { sat, tint, night }`.
- **Trens de l'FGC** (`scripts/rails.mjs`, cridat des de `build-map.mjs`; per refer-ho: `node scripts/rails.mjs`; `src/trains.js`): unitats de 4 cotxes (79,5 m, 2,75 m, com les sèries 112, 113 i 115) per les vies de la línia Barcelona-Vallès tal com es dibuixen, cada cotxe amb els bogis sobre la via. Via doble per la dreta, via única en tots dos sentits, parada a cada andana (~25 s), distància de seguretat i bloqueig als canvis d'agulles (un tren a la vegada). Els túnels llargs (que no es dibuixen) s'uneixen amb una via invisible i el tren es retalla exactament al pla de la boca: hi entra i en surt de mica en mica. Vist de dalt: sostre gris amb la climatització, pantògraf al cotxe del mig, manxes fosques entre cotxes, morro blanc amb el parabrisa negre envoltant i el filet verd de l'FGC; una sola ombra per tota la composició. Boques de túnel: mur de testa amb albardilla i murs d'ala (abans, una llosa a 7 m). `public/data/rails.bin(.gz)`, ~20 KB.
  - **Posicions reals** (`netlify/functions/trens.mjs` → `/api/trens`): les dades obertes d'FGC (`posicionament-dels-trens`) no són contínues: FGC publica una captura cada ~2 min (de vegades se'n salta una), així que quan arriba una posició pot tenir de 0 a 2-4 min. La funció retorna l'hora de la captura (`ts`, del `data_processed` del conjunt menys ~4 s), l'hora del servidor (`now`) i quan n'espera una de nova (`next`); la CDN la guarda fins aleshores. El navegador no dibuixa la posició vella: per a cada tren fa córrer un tren «previst» des de la posició d'FGC durant l'antiguitat de la dada (corbes, parades i estades a les andanes) i el tren visible hi convergeix sense salts. Comprovat amb dues captures reals separades 2 min: error mitjà de ~1.260 m (abans) a ~90 m. Límit: si un tren s'està més estona de l'habitual a una estació (p. ex. esperant l'enllaç S1/S2 a Sant Cugat), el previst l'haurà fet arrencar fins a la captura següent.
    El previst avança amb el rellotge real, no amb els fotogrames: en tornar d'estar en segon pla (mòbil bloquejat) o d'un zoom llunyà, els trens apareixen on toca i es torna a preguntar de seguida (abans, després d'uns 40 s sense dibuixar trens el sondeig es quedava aturat per sempre). Si les dades tenen més de 6 min (FGC encallat), no es mostra cap tren. Silenci nocturn (cap crida a FGC) només de 03:10 a 04:20, l'única franja sense trens cap nit segons el GTFS d'FGC (feiners: darrer ~00:35, primer 04:32; caps de setmana i festius: darrer 02:46, primer 05:19).
- **Càrrega**: la pantalla de càrrega no es treu fins que hi ha els edificis de la vista i s'han dibuixat els primers fotogrames sencers (res d'aparèixer primer el pla i després, de cop, els edificis). `lanes.bin` es llegeix en un treballador (`src/lanes-worker.js`) i el programa dels vehicles es compila abans que calgui: cap batzegada en acostar-s'hi.

## Mapa continu de Catalunya

La portada obre la vista conjunta. Els enllaços de municipis continuen admetent les coordenades locals. Per obrir la cartografia original de Sant Cugat, fes servir `/?original=1`.

La base regional es genera amb els 947 paquets de producció que contenen les cobertes, màscares i cotes. Calen NumPy, Pillow i SciPy. A partir d’una còpia del lloc estàtic a `SITE`, amb la configuració de primera vista de `scripts/atlas/start-config.json`, executa

```sh
python3 scripts/atlas/continuous.py "$SITE/atlas" "$SITE/territori-v2"
ATLAS_START_CONFIG=scripts/atlas/start-config.json npx vite build --mode pages --outDir data-raw/ui-continu
node scripts/atlas/assemble-pages.mjs "$SITE" data-raw/ui-continu
node --test tests/*.test.mjs
```

Per desenvolupar en local, serveix també `territori-v2` des de l’arrel pública del visor. La vista general i les finestres solapades en UTM 31N contenen els mateixos canals de cobertes, màscara, capçades, relleu i oclusió que els municipis. El visor hi aplica els mateixos shaders i la mateixa làmina activa a totes les escales. Les malles de carrers i edificis entren en apropar-se. Si es regeneren les dades amb una altra versió, canvia també el nom de la carpeta a region.js, les capçaleres i l’exclusió de la memòria cau del service worker.

La versió prèvia és l’etiqueta `abans-mapa-continu-20261220` i el desplegament de Pages `a494ee8f-4238-4ad3-b82a-22da6988958e`. Els paquets geogràfics es conserven fora de Git.
