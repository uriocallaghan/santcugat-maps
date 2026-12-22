# 40 millores visuals per a l’Atles de Catalunya

Els registres, captures i ZIP de `data-raw/` que se citen en aquest document es van esborrar el 22 de desembre de 2026. Les mesures són l’històric.
## Catalunya · 19 de desembre · 12047655

[Producció](https://atles-catalunya.pages.dev/) · [Versió comprovada](https://12047655.atles-catalunya.pages.dev/)

El catàleg explícit de `src/style-catalog.js` és l’únic origen de les quatre làmines. La resta de les definicions queda a Git. El mòdul principal passa de 212,57 a 157,21 kB gzip. El mòdul compartit de Three.js es manté en 48,46 kB. La galeria té 24 captures.

Per validar una carpeta publicable executeu `npm run qa:cat -- dist` amb Chrome disponible. Els resultats es desen a `data-raw/qa-cat/` fora del lloc públic. Els errors produeixen un codi de sortida diferent de zero. Els avisos requereixen revisió. El control visual obre la vista inicial dels 947 municipis a 270 × 480, amb la mateixa escena entre canvis. La selecció espacial comprova les quatre làmines en dues proporcions. Aquestes comprovacions no certifiquen la correspondència de cada element amb el terreny.

La primera passada ha validat 120.389 peces, 460.252.743 triangles, 2.618.950 trams i connectors de trànsit i 5.655 capçaleres de textura. S’han descodificat totes les màscares municipals. Les 947 vistes han passat sense errors. L’alerta inicial a Vielha e Mijaran corresponia a 97 cel·les de la graella exterior. Després de limitar el control d’altitud a l’interior del terme, el màxim interior és 2.994,48 m i la nova passada territorial no ha generat cap avís.

Els enllaços antics amb `?map=` continuen disponibles. Les rutes noves fan servir el nom normalitzat i `x`, `z`, `h` i el fragment de làmina per compartir la vista. Els favorits són locals al navegador. Si canvia un topònim cal conservar-ne la ruta anterior com a àlies. La configuració de recompilació del visor per a aquestes dades és a `scripts/atlas/start-config.json`.

## Desplegament públic 19e46d5e · 18 de desembre

[Atles públic](https://atles-catalunya.pages.dev/) · [Versió comprovada](https://19e46d5e.atles-catalunya.pages.dev/)

Els 947 municipis, la portada i l’Eixample tenen paquets verticals i panoràmics. S’han verificat 26.327 peces i 3.796 textures dels panoràmics. Les 342 captures inicials provenen del mateix visor. Les 104 més prioritàries també tenen un retall per a telèfon. La marca `map-preview` indica la inserció de la captura i `map-ready` indica la disponibilitat de la vista interactiva. El detall de les cobertes pot acabar més tard.

Comparació puntual de Chrome amb un context nou per visita, sense trànsit, primer a 96d37db8 i després al domini públic. Una parella per vista. Temps en ms des de la navegació.

| Vista | Interacció anterior | Captura nova | Interacció nova |
|---|---:|---:|---:|
| Portada 390 × 844 | 624 | 169 | 601 |
| Barcelona 390 × 844 | 585 | 216 | 584 |
| Terrassa 390 × 844 | 759 | 252 | 682 |
| Portada 1440 × 900 | 1140 | 261 | 1107 |
| Barcelona 1440 × 900 | 880 | 236 | 771 |
| Terrassa 1440 × 900 | 992 | 300 | 764 |

En una altra passada a producció, Terrassa a 1440 × 900 va registrar 268 ms i 2.364 ms. Els temps depenen de la ruta i la memòria cau. A 390 × 844 i densitat 3× amb trànsit, la portada, Barcelona, Sabadell, Terrassa i l’Eixample van registrar entre 555 i 795 ms fins a la interacció. Les recàrregues van trigar entre 444 i 592 ms sense tornar a transferir el paquet. Són proves emulades. La navegació per cinc municipis, la recàrrega i la galeria de 252 enllaços van passar sense errors.

## Desplegament regional 96d37db8

[Domini públic](https://atles-catalunya.pages.dev/) · [Versió regional](https://96d37db8.atles-catalunya.pages.dev/) · [Referència](https://88669130.atles-catalunya.pages.dev/)

El visor deriva la ruta del paquet a partir de l’identificador. Els 947 municipis disposen de paquet per a la primera vista vertical compatible. La portada i la càmera compartida de l’Eixample fan 949 paquets en total. No cal descarregar la llista de municipis per obrir un enllaç. Les vistes amb una altra relació d’aspecte, estil o càmera continuen seleccionant les peces al moment. La cerca sí que llegeix un índex regional quan s’obre.

### Temps al domini principal

Comparació de 80 càrregues en fred amb Chrome en mode mòbil, 390 × 844 i densitat 2×, context nou a cada visita, sense trànsit i amb ordre altern. Dues sèries de cinc rondes per vista i versió. La primera va començar amb una resposta de Cloudflare des de Los Angeles i va acabar durant un canvi de ruta. A la segona, les comprovacions de les capçaleres abans, durant i després van indicar Barcelona (BCN). No són mesures amb un telèfon físic.

Temps fins a `map-ready` en segons. Les medianes no inclouen el temps posterior per completar el detall de les cobertes.

#### Segona sèrie amb ruta BCN

| Vista | Mediana anterior | Mediana nova | Cinc mesures noves |
|---|---:|---:|---|
| Barcelona | 5,71 | 4,50 | 3,77 · 4,50 · 2,75 · 7,89 · 32,98 |
| Terrassa | 6,86 | 9,34 | 2,06 · 3,12 · 9,34 · 74,90 · 16,23 |
| Eixample | 6,47 | 5,13 | 2,19 · 3,24 · 5,13 · 12,04 · 26,51 |
| Abrera | 3,08 | 3,27 | 3,27 · 3,06 · 3,14 · 17,19 · 8,66 |

#### Primera sèrie amb canvi de ruta

| Vista | Mediana anterior | Mediana nova | Cinc mesures noves |
|---|---:|---:|---|
| Barcelona | 20,98 | 16,35 | 22,13 · 77,97 · 16,35 · 13,71 · 0,92 |
| Terrassa | 9,36 | 6,93 | 23,73 · 55,06 · 6,93 · 6,45 · 5,12 |
| Eixample | 20,70 | 12,33 | 13,42 · 58,55 · 12,33 · 1,07 · 1,29 |
| Abrera | 2,53 | 9,58 | 35,24 · 9,58 · 12,78 · 0,72 · 0,88 |

A la sèrie BCN, la mediana conjunta de les tres vistes denses passa de 5,94 a 5,13 s. L’espera del primer byte del JavaScript baixa de 557 a 322 ms. Terrassa empitjora i en una visita triga 74,90 s. El paquet de mapa acaba d’arribar als 74,76 s. La variabilitat és massa gran per prometre una millora uniforme. A l’Eixample el detall complet triga entre 2,81 i 40,28 s en aquesta sèrie. En la primera sèrie una visita va trigar 92,88 s a completar-lo.

Una prova separada a 3× amb trànsit i memòria cau va coincidir parcialment amb les dues últimes rondes de BCN. Les primeres visites de Barcelona, Terrassa i l’Eixample van trigar 18,16, 25,43 i 11,87 s. Les recàrregues van reutilitzar el paquet sense transferir-lo i van trigar 1,32, 1,04 i 0,93 s respectivament.

En una prova visual es va interrompre la descàrrega directa de l’Eixample i es va superar el límit de 95 s. En repetir la vista es va completar en 7 s. Les deu comprovacions finals d’inici i zoom, amb tres estils i una vista amb trànsit, van donar zero píxels transparents o negres.

### Control regional

Per comparar els paquets directes amb la càrrega per peces de d61254cc hem triat 13 municipis espaiats per quantils del pes dels 895 paquets afegits. En 52 obertures locals a 16 Mb/s i 80 ms, la mediana de peticions de mapa passa de sis a una. El pes total dels recursos de mapa disminueix de 12.560.540 a 11.532.860 bytes sense compressió HTTP addicional. La mediana del primer fotograma baixa de 1.072 a 1.055 ms. Dotze de tretze municipis milloren el temps mitjà. El municipi 172082 empitjora 12 ms. A Abrera, al domini públic, el paquet suma 570 bytes més que les peces amb compressió HTTP.

La versió regional ha passat les 947 obertures locals i la validació dels 949 paquets. A producció hem comparat amb els locals els 947 fitxers de metadades, 19 paquets directes i els recursos del visor. També hem comprovat la cerca, cinc municipis en una sessió, la recàrrega i la galeria. Les set comparacions de píxels de la versió intermèdia es documenten més avall. Els dos mòduls del visor només difereixen en la versió de la memòria cau de la portada.

El desplegament ocupa 19.598 dels 20.000 fitxers pressupostats a Pages. Per afegir regions cal separar les dades del visor i particionar la cerca, tal com descriu `scripts/modal/README.md`.

## Desplegament intermedi d61254cc

[Domini públic](https://atles-catalunya.pages.dev/) · [Versió publicada](https://d61254cc.atles-catalunya.pages.dev/) · [Referència](https://88669130.atles-catalunya.pages.dev/)

En una traça de Barcelona de la versió anterior, el navegador demanava el JavaScript i el paquet al mateix instant (873 ms). El primer byte del JavaScript arribava quan acabava el paquet (5.686 ms). El primer fotograma arribava als 10.835 ms. Hem observat el mateix ordre en algunes càrregues de Terrassa i l’Eixample. La variabilitat entre càrregues de la mateixa versió impedeix atribuir tota la regressió al codi.

El visor ara anuncia el mòdul principal a la capçalera HTTP i al document, incorpora els estils inicials i ajusta l’inici del paquet a la latència de navegació amb un màxim de 140 ms. En canviar de municipi, la nova petició es fa directament amb prioritat alta. Les tres vistes conserven els mateixos bytes de mapa que abans. La primera publicació inclou 52 municipis amb paquet directe, la portada i una càmera compartida. Els altres 895 mantenen les peticions per peces. Les vistes amples, les càmeres lliures i els altres estils seleccionen les peces necessàries en temps real.

### Prova controlada de la versió publicada

Chrome en mode mòbil a 390 × 844 i densitat 2×. Servidor local, 16 Mb/s, 80 ms de latència simulats, sense compressió HTTP addicional. Cinc càrregues en fred per versió i vista, en ordre altern. Mediana fins a la marca `map-ready`. No inclou la transició del carregador.

| Vista | 88669130 | d61254cc | Paquet de mapa |
|---|---:|---:|---:|
| Barcelona | 1.605 ms | 1.565 ms | 1.585.474 B |
| Terrassa | 1.969 ms | 1.956 ms | 2.394.707 B |
| Eixample | 1.561 ms | 1.517 ms | 2.183.216 B |

La comparació local amb el temps de simulació fixat ha donat set captures idèntiques píxel per píxel. La compilació regional completa ha passat les 947 obertures locals amb el canal alfa opac i ha validat les 3.796 textures i les 15.016 peces de 949 paquets. Aquesta compilació completa és independent del desplegament parcial de paquets al domini públic.

### Mesures al domini públic

Chrome en mode mòbil, 390 × 844 i densitat 2×. Dues rondes per vista amb la memòria cau buida i l’ordre invertit. El domini públic ha respost des del punt de presència LAX de Cloudflare en comprovar la capçalera. La velocitat efectiva dels paquets de mapa ha variat entre 26 i 209 kB/s. No és una estimació d’una connexió mòbil típica a Catalunya.

| Vista | 88669130, rondes 1 i 2 | d61254cc, rondes 1 i 2 |
|---|---:|---:|
| Barcelona | 58,17 i 57,60 s | 49,65 i 62,47 s |
| Terrassa | 12,88 i 54,09 s | 65,73 i 60,86 s |
| Eixample | 59,33 i 41,13 s | 41,35 i 47,16 s |

La mediana de l’espera del primer byte del JavaScript des de la petició ha baixat de 3.232 a 373 ms. La mediana conjunta fins al primer fotograma ha passat de 55,85 a 55,26 s. Les dades no demostren una millora general. A Terrassa, la darrera baixada de dades de la segona ronda acaba als 53,99 s abans i als 60,78 s ara. El fotograma apareix uns 100 ms després en tots dos casos. La geometria dels edificis ocupa 1.746.506 dels 2.394.707 bytes del paquet de Terrassa. El següent canvi hauria de reduir els bytes de geometria necessaris per a la pantalla visible i verificar cada vista amb els mateixos píxels.

En una prova separada amb densitat 3×, trànsit i servei de memòria cau, la primera navegació a la portada va superar el límit de 30 s de la prova. Amb més marge, les recàrregues de Barcelona, Terrassa i l’Eixample han trigat 0,80, 1,11 i 2,76 s. A l’Eixample, la primera visita d’aquesta prova va marcar 43,55 s fins al primer fotograma i 91,34 s fins al detall complet. La cerca, el canvi entre cinc municipis, la recàrrega, la galeria i les deu comprovacions del canal alfa han passat. Els 947 fitxers `current.json` i els 54 paquets directes publicats coincideixen byte per byte amb la versió local.

Per repetir la comparació entre dominis amb un context nou a cada navegació, feu servir

```sh
node scripts/bench-first-load.mjs https://88669130.atles-catalunya.pages.dev/ https://atles-catalunya.pages.dev/ '?map=080193#daurada' '?map=082798#daurada' '?map=080193&x=10814&z=9062&h=2200#daurada'
```

## Primera vista mòbil del desplegament 88669130

[Domini públic](https://atles-catalunya.pages.dev/) · [Versió publicada](https://88669130.atles-catalunya.pages.dev/) · [Versió anterior](https://346d68c0.atles-catalunya.pages.dev/)

Les textures d’arrencada dels municipis densos inclouen la zona visible a resolució completa i un marge de 420 m o més. Fora del marge hi ha un resum mentre es demanen les textures originals en moure el mapa. El visor conserva les textures actives fins que pot substituir-les juntes. Els 947 punters contenen les metadades per evitar una segona petició en obrir altres vistes. El catàleg d’estils i els shaders arriben amb el codi principal. La transició del carregador ha passat de 700 a 260 ms.

### Prova controlada

Chrome a 390 × 844, 2×, servidor local amb 16 Mb/s i 80 ms de latència simulats. Una passada per versió i vista, en fred. Temps fins al primer fotograma marcat amb `map-ready`, sense sumar la transició del carregador. El pes correspon només al paquet de dades inicial, sense JavaScript ni interfície. Abrera utilitza les peces individuals.

| Vista | Paquet abans → ara (MB) | Abans → ara (s) |
|---|---:|---:|
| Portada | 2,979 → 1,951 | 2,31 → 1,74 |
| Barcelona | 2,004 → 1,585 | 1,79 → 1,62 |
| Sant Cugat | 1,599 → 1,386 | 1,54 → 1,53 |
| Sabadell | 2,916 → 2,715 | 2,26 → 2,16 |
| Terrassa | 2,706 → 2,395 | 2,17 → 2,00 |
| Eixample | 3,425 → 2,183 | 2,17 → 1,67 |
| Abrera | Peces individuals | 1,41 → 1,25 |

### Comparació al domini públic

Cada vista s’ha provat cinc vegades amb cada versió, alternant l’ordre de les versions, amb la memòria cau buida i sense limitar la connexió. Els temps depenen de la xarxa. Són mesures de Chrome amb mòbil emulat a 2×.

| Vista | Abans (s) | Ara (s) | Mediana abans → ara (s) |
|---|---:|---:|---:|
| Portada | 3,57 / 3,53 / 2,75 / 3,14 / 3,03 | 3,34 / 6,99 / 2,94 / 3,80 / 2,71 | 3,14 → 3,34 |
| Barcelona | 2,99 / 3,52 / 5,29 / 3,83 / 6,08 | 3,13 / 2,78 / 5,01 / 5,16 / 4,84 | 3,83 → 4,84 |
| Sant Cugat | 3,71 / 3,03 / 4,76 / 3,52 / 3,40 | 3,10 / 2,96 / 6,34 / 4,97 / 2,49 | 3,52 → 3,10 |
| Sabadell | 3,42 / 3,41 / 3,05 / 4,21 / 3,15 | 4,75 / 3,49 / 3,64 / 2,98 / 3,23 | 3,41 → 3,49 |
| Terrassa | 2,91 / 3,02 / 2,87 / 2,67 / 3,71 | 3,31 / 2,80 / 4,69 / 5,18 / 8,42 | 2,91 → 4,69 |
| Eixample | 2,77 / 5,38 / 3,23 / 3,44 / 2,87 | 3,26 / 4,43 / 3,16 / 4,47 / 5,52 | 3,23 → 4,43 |
| Abrera | 3,09 / 2,99 / 3,38 / 2,65 / 3,50 | 2,49 / 2,78 / 2,67 / 2,53 / 3,20 | 3,09 → 2,67 |

En una altra prova amb Chrome a 3× i les animacions habilitades, les cinc recàrregues han trigat entre 0,58 i 0,90 s. La memòria cau ha evitat tornar a transferir el paquet de dades en totes cinc. La primera visita ha trigat entre 2,79 i 5,19 s.

### Controls visuals i de dades

Han passat les 36 proves automàtiques. S’han obert els 947 municipis localment amb la compilació de producció i s’han comprovat les versions i el canal alfa. Cap ha donat píxels transparents. S’han verificat 216 textures dins el marge i 1.869 peces de geometria descomprimides. En set comparacions amb el rellotge de l’animació fixat, la diferència absoluta mitjana màxima entre captures ha estat de 0,037 nivells sobre 255. Les captures no són idèntiques. A Barcelona, després d’un desplaçament fins al port i un allunyament, el fons negre fora del terme municipal ocupa aproximadament el 17,5% en totes dues versions.

El domini públic ha superat la navegació entre cinc municipis, la recàrrega, la galeria de 252 imatges i els deu controls d’opacitat. El verificador ha contrastat les 947 versions i els 54 paquets d’arrencada amb els fitxers locals. Registres a `data-raw/sprint/`. Els resultats que segueixen a continuació són de publicacions anteriors.

## Càrrega de la primera vista a Cloudflare Pages

[Domini públic](https://atles-catalunya.pages.dev/) · [Desplegament 346d68c0](https://346d68c0.atles-catalunya.pages.dev/) · [Referència 4388dc1a](https://4388dc1a.atles-catalunya.pages.dev/)

En vertical, amb una relació d’amplada sobre alçada de fins a 0,57 i llum daurada, 52 municipis, la portada i la vista compartida de l’Eixample disposen de paquets d’arrencada. El navegador pot descodificar la primera peça abans que arribi l’última. La resta de vistes també disposen del descodificador integrat i poden avançar la càrrega dels primers grups. La instal·lació del servei de memòria cau comença després del primer fotograma del mapa.

Una passada de Chrome amb pantalla de 390 × 844 a 2×, memòria cau buida, servidor local i xarxa simulada de 16 Mb/s amb 80 ms de latència. Els temps corresponen a la marca `map-ready`. El pes suma només les dades del mapa fins que s’acaben de carregar les peces visibles. A l’Eixample les cobertes fines acaben després de la primera imatge.

| Vista | Peticions de mapa | MB abans → ara | Segons abans → ara |
|---|---:|---:|---:|
| Portada | 26 → 1 | 5,420 → 2,979 | 3,71 → 2,28 |
| Eixample | 28 → 1 | 5,724 → 3,425 | 3,57 → 2,14 |
| Barcelona | 10 → 1 | 2,003 → 2,004 | 2,00 → 1,78 |
| Sabadell | 11 → 1 | 2,921 → 2,916 | 2,45 → 2,23 |
| Terrassa | 11 → 1 | 2,708 → 2,706 | 2,40 → 2,14 |
| Sant Cugat | 10 → 1 | 1,600 → 1,599 | 1,77 → 1,55 |

Amb el rellotge de l’animació fixat al banc de proves, Barcelona, Sabadell, Terrassa, Sant Cugat i l’Hospitalet coincideixen píxel per píxel. A l’Eixample la diferència màxima és d’un nivell de color sobre 255. A la portada canvia un sol píxel de 1.316.640. El verificador compara les 216 textures, les 1.869 peces descomprimides i les metadades. La subdivisió de la portada verifica els triangles i els seus atributs abans d’escriure cada conjunt.

Les instruccions de generació són a `scripts/modal/README.md`. Els registres locals són a `data-raw/turbo/`.

### Mesures públiques

Dues passades en ordre invers amb Chrome, 390 × 844 a 2×, una sessió nova per vista, sense servei de memòria cau ni limitació artificial de xarxa. Les dues versions són a Cloudflare. La referència és el desplegament anterior i la nova és el domini públic. Són mostres puntuals des del mateix ordinador. La latència i el cabal poden canviar entre peticions.

| Vista | Abans (s) | Ara (s) | Mitjana abans → ara (s) |
|---|---:|---:|---:|
| Portada | 6,12 / 5,60 | 5,25 / 5,97 | 5,86 → 5,61 |
| Barcelona | 3,45 / 3,01 | 4,67 / 3,29 | 3,23 → 3,98 |
| Sabadell | 4,42 / 6,00 | 5,58 / 4,34 | 5,21 → 4,96 |
| Eixample | 6,72 / 3,87 | 3,54 / 3,09 | 5,30 → 3,31 |
| Terrassa | 3,14 / 3,96 | 2,67 / 3,56 | 3,55 → 3,11 |
| Sant Cugat | 2,84 / 3,13 | 3,30 / 3,60 | 2,99 → 3,45 |

En una altra passada al domini públic amb pantalla a 3× i les animacions habilitades, la portada ha trigat 6,24 s, Barcelona 3,40 s, Sabadell 3,01 s, Terrassa 3,36 s i l’Eixample 4,53 s. En recarregar, els cinc casos han trigat de 0,50 a 0,68 s, sense transferir el paquet del mapa una segona vegada.

Després de la propagació s’han contrastat els 947 punters de versió i els 54 paquets públics amb les còpies locals. Les deu comprovacions de transparència sobre el domini públic, a l’inici i després del zoom, han donat zero píxels transparents.

## Resultat local del 18 de desembre

[Visor a l’Eixample](http://127.0.0.1:14248/?map=080193&x=10814&z=9062&h=2200#daurada) · [Galeria de les 252 captures](http://127.0.0.1:14248/galeria/) · [Versió de comparació](http://127.0.0.1:14245/?map=080193&x=10814&z=9062&h=2200#daurada)

## Simplificació dels terrats

El visor cobreix els pous de llum de fins a 64 m² amb una extensió màxima de 12 m per eix. També simplifica els entrants estrets en trams de façana alineats dels terrats plans. Són convencions visuals. Les dades originals conserven els buits i les mesures LiDAR. El treballador aplica la correcció en descodificar els edificis, sense descàrregues addicionals.

La verificació dels 947 municipis troba canvis en 132.699 volums de 887 municipis i una reducció total de 4.761.118 triangles. S’han repetit les 252 captures, els controls d’opacitat i el desplaçament. En 32 obertures a Chrome amb pantalla mòbil emulada a Barcelona, Sabadell, Terrassa i Sant Cugat, la mitjana a 2× passa de 1.772 a 1.765 ms i a 3× es manté en 1.771 ms arrodonits. El codi del treballador creix 1.808 bytes abans de comprimir.

El paquet amb els terrats actualitzats és el que serveix la web publicada.

## LiDAR als 947 municipis

### Què s’ha mesurat

La regeneració en dos lots i una represa a Modal utilitza els [models d’alçàries i de vegetació de l’ICGC](https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries) del vol 2021–2023. Es llegeix el nivell de 4 m de les piràmides regionals. Només el pilot de Sant Cugat aporta també punts del núvol LAZ original. Es mantenen els límits, les fonts del Cadastre i OpenStreetMap i el model del terreny de la versió precedent.

- **Cobertes.** El procés accepta 105.841 mesures regionals en 939 municipis. Canvien 88.324 alçàries en 936 municipis. Les altres onze localitats mantenen tots els valors previs. Els recomptes són de volums, ja que una casa pot tenir més d’un cos. Es conserven les 3.430 mesures del pilot de Sant Cugat.
- **Filtre.** S’exclouen els patis i les vores. Calen cinc mostres útils com a mínim, un 80 % de cobertura interior, una diferència de com a màxim 85 cm entre els percentils 15 i 85 i coherència amb l’alçària prèvia. El resultat s’arrodoneix al mig metre. El mètode identifica superfícies compatibles amb cobertes planes. No permet determinar la forma exacta de cada teulada.
- **Vegetació.** En els 947 municipis s’ha comprovat un canvi de densitat dins del terme per damunt de l’efecte de quantificar la textura. L’ajust per rodals utilitza la cobertura i l’alçària de la vegetació. Es conserven els buits i els detalls del pilot. No s’identifica cada arbre individual.
- **Mòbil.** El processament queda fora del dispositiu. El visor rep les alçàries i les densitats en els paquets i textures existents, sense afegir shaders, capes o descàrregues de ràsters LiDAR. Les metadades comprimides es limiten a les que utilitza el visor. El JSON complet conserva la procedència.

### Controls de la versió LiDAR

Els 947 manifests, les 947 entrades del cercador i els 947 ajustos de vegetació reconstruïts a partir dels blocs del model passen els controls. En 159.096 comparacions de càrrega inicial (42 estils × 4 pantalles × 947 municipis), totes les vistes necessiten menys bytes i cap necessita més peticions. A Hora daurada, amb amplada de 390 píxels, l’estalvi medià és de 12.914 bytes. Onze municipis redueixen també les peticions.

S’han fet 947 obertures directes i 947 comprovacions de navegació a Chrome, a 390 × 844 i densitat 2×. No hi ha píxels transparents ni peticions duplicades en les càrregues directes. La variació absoluta màxima de la proporció de negre és inferior a 0,00023 punts percentuals respecte de la versió precedent. El fons fora del terme continua sent negre. També passen els deu controls específics d’opacitat i les 252 captures. En quatre desplaçaments a Barcelona, la diferència mitjana més alta respecte del redibuixat complet és 0,000847 sobre 255 i la màxima puntual és 14. Han passat 27 proves JavaScript i 12 de Python.

### Temps de càrrega i moviment

S’han fet 240 obertures en fred amb Chrome local en perfil mòbil tàctil de 390 × 844, a 20 Mbit/s i 65 ms de latència simulada. Les rondes inicials han alternat les versions per lots. Una ronda addicional les ha alternat dins de cada municipi, començant per la versió anterior. S’inclouen totes les mostres de la variant final, amb sis obertures per versió i densitat als sis primers municipis i quatre als altres sis. La taula indica la mediana fins a `map-ready` en mil·lisegons.

| Municipi | Bytes estalviats | Peticions abans → ara | 2× abans → ara | 3× abans → ara |
|---|---:|---:|---:|---:|
| Barcelona | 46963 | 10 → 10 | 1663,5 → 1668,5 | 1656,5 → 1637,0 |
| Sabadell | 46777 | 14 → 11 | 2020,5 → 2023,0 | 2025,0 → 2031,5 |
| Terrassa | 15042 | 13 → 11 | 1973,5 → 1962,5 | 1980,5 → 1962,5 |
| Sant Cugat del Vallès | 32918 | 10 → 10 | 1514,0 → 1448,5 | 1484,5 → 1448,5 |
| Badalona | 35696 | 11 → 11 | 1611,5 → 1578,5 | 1572,0 → 1562,5 |
| l'Hospitalet de Llobregat | 10325 | 10 → 10 | 1455,5 → 1438,0 | 1430,0 → 1425,0 |
| Girona | 48293 | 10 → 10 | 1508,0 → 1481,0 | 1491,0 → 1465,0 |
| Tarragona | 27905 | 9 → 9 | 1392,0 → 1321,0 | 1314,5 → 1305,0 |
| Alella | 9441 | 8 → 8 | 1039,5 → 1028,0 | 1038,5 → 1028,5 |
| Agramunt | 12681 | 7 → 7 | 1010,0 → 1013,0 | 1009,5 → 1007,5 |
| Llívia | 12039 | 7 → 7 | 909,5 → 908,5 | 915,5 → 904,0 |
| Maspujols | 1070 | 8 → 8 | 874,0 → 827,5 | 821,5 → 807,0 |

Dotze municipis a 2×, mitjana amb el mateix pes per municipi, de 1437,9 a 1436,2 ms (-0,1 %).

Dotze municipis a 3×, mitjana amb el mateix pes per municipi, de 1396,1 a 1381,5 ms (-1,0 %).

Sis primers a 2×, mitjana amb el mateix pes per municipi, de 1731,0 a 1689,6 ms (-2,4 %).

Sis primers a 3×, mitjana amb el mateix pes per municipi, de 1693,2 a 1676,3 ms (-1,0 %).

Abans a Barcelona durant el recorregut amb zoom i arrossegaments, medianes de quatre passades, 59,36 fotogrames/s, percentil 95 de l’interval 16,8 ms i 1,73 ms de feina del fil principal per fotograma.

Ara a Barcelona durant el recorregut amb zoom i arrossegaments, medianes de quatre passades, 59,36 fotogrames/s, percentil 95 de l’interval 16,8 ms i 1,89 ms de feina del fil principal per fotograma.


El primer candidat de Sabadell amb 13 peticions era més lent. S’ha tornat a dividir la geometria, s’han refet les proves amb 11 peticions i s’han substituït les mesures del candidat descartat a la taula. El registre inicial es conserva a `data-raw/lidar947/perf.md`. Es manté la mostra d’Alella de 2.341 ms. Les medianes de Sabadell pugen 2,5 i 6,5 ms. Barcelona i Agramunt també registren increments de 5 i 3 ms a 2×. Són mesures locals amb emulació de pantalla i xarxa. No garanteixen els temps en un dispositiu físic.

[Reproducció del procés](scripts/modal/README.md)

## Regeneració prèvia al LiDAR regional

Aquest apartat descriu la versió que s’ha utilitzat com a referència per a la comparació anterior. S’ha conservat la versió anterior per poder comparar les dades i servir les sessions obertes. La galeria inclou 42 làmines per a Barcelona, Cadaqués, Girona, Llívia, Martorell i Sant Cugat. Les seccions del pilot més avall són històriques.

### Què ha canviat

- Edificis. Es descarten les cares de mitgeres completament amagades quan els segments coincideixen dins d’una peça. Els patis i els trams descoberts es conserven. Als pendents, l’alçada de les cantonades modula la llum de contacte. La base geomètrica continua plana.
- Cobertes. Els materials tenen en compte les etiquetes disponibles, inclosa la pissarra. El full LiDAR 423591 de Sant Cugat aporta mesures de 3.430 volums i correccions de capçades. La resta de Catalunya continua amb les fonts regionals disponibles.
- Ombres. L’escriptori estima la separació de l’objecte que projecta ombra amb una mostra de profunditat. El mòbil conserva les quatre mostres del filtre.
- Sòl i mar. El gra dels conreus segueix l’eix de les parcel·les identificades. Es distingeixen mar, cursos i aigües quietes quan hi ha prou dades. Molls, espigons i esculleres respecten el límit del terme i les etiquetes de submersió.
- Mobilitat. S’aprofiten les amplades dels carrils i de les vies de tren. L’ordre de les marques viàries i dels carrils bici es resol amb nivells de dibuix estables.
- Càrrega. Es comprimeixen les metadades i es pot tornar al JSON sense comprimir. El visor anticipa tres textures necessàries, reutilitza les respostes i comença a baixar el catàleg de làmines durant l’arrencada. L’HTML passa de 17.179 a 15.572 bytes.

### Controls

Els 947 manifests i els índexs de paquets han passat la verificació. El cercador té 947 entrades. La prova de càrrega directa a Chrome i la de navegació instrumentada obren els 947 municipis en Hora daurada, a 390 × 844 i densitat 2×. Totes dues donen zero píxels transparents. La primera també comprova que no es descarregui dues vegades el mateix recurs del mapa. El negre exterior al terme és el fons previst del visor.

Els deu controls d’opacitat amb zoom, trànsit i antialiàsing temporal activat o desactivat passen. Les 252 captures tenen variació tonal i alfa opac. En quatre desplaçaments, la diferència mitjana màxima respecte del redibuixat complet és de 0,000861 sobre 255 i el màxim puntual és 15. Han passat 26 proves de JavaScript i 10 de Python.

La revisió automàtica compta 1.263.677 teulades. No ha trobat patis tapats ni pendents invertits en els casos que examina. S’han conservat deu fragments petits de vorada i un de vorera marcats per superfície. La mida sola no permet confirmar si són errors. La fidelitat industrial i les alçades de cada arbre no s’han contrastat sobre el terreny.

### Càrrega inicial

Amb els mateixos límits municipals, cadastre, terreny i OSM, s’han comparat 42 làmines i quatre pantalles per municipi a 2×. Les mides són 390 × 844, 320 × 568, 844 × 390 i 1440 × 810. S’han reagrupat 71 municipis. En 159.096 seleccions inicials calculades no augmenten ni els bytes ni les peticions del mapa. A 390 × 844 en Hora daurada l’estalvi medià és de 15.541 bytes i 97 municipis redueixen també les peticions. Els càlculs exclouen la interfície i el trànsit posterior.


Chrome local amb perfil mòbil de 390 × 844, 20 Mbit/s de baixada i 65 ms de latència simulada. Cada ronda obre quatre contextos nous en ordre candidat, anterior, anterior, candidat. Dues rondes per densitat als quatre primers municipis i una als altres cinc. La taula mostra la mitjana fins a map-ready en mil·lisegons. Els bytes i les peticions corresponen als recursos del mapa.

| Municipi | Bytes estalviats | Peticions abans → ara | 2× abans → ara | 3× abans → ara |
|---|---:|---:|---:|---:|
| Barcelona | 88873 | 11 → 10 | 1686,0 → 1685,8 | 1700,0 → 1677,8 |
| Sabadell | 46242 | 15 → 14 | 2057,8 → 2023,8 | 2063,5 → 2044,8 |
| Terrassa | 62309 | 14 → 13 | 2163,5 → 1980,2 | 2066,2 → 2009,8 |
| Sant Cugat del Vallès | 35123 | 10 → 10 | 1545,0 → 1530,0 | 1541,5 → 1495,0 |
| Alella | 17821 | 8 → 8 | 1107,5 → 1050,5 | 1120,5 → 1045,0 |
| Agramunt | 26305 | 7 → 7 | 1095,0 → 1045,5 | 1114,0 → 1041,0 |
| Llívia | 4468 | 7 → 7 | 999,5 → 946,0 | 1015,0 → 923,5 |
| Girona | 12813 | 11 → 10 | 1535,5 → 1525,5 | 1524,0 → 1509,5 |
| Tarragona | 21493 | 9 → 9 | 1386,0 → 1317,5 | 1402,0 → 1324,5 |

A 2×, amb el mateix pes per municipi, la mitjana passa de 1508,4 a 1456,1 ms (-3,47 %).

A 3×, amb el mateix pes per municipi, la mitjana passa de 1505,2 a 1452,3 ms (-3,51 %).

Abans a Barcelona durant el recorregut amb zoom i arrossegaments, medianes de quatre passades, 59,36 fotogrames/s, percentil 95 de l’interval 16,7 ms i 1,49 ms de feina del fil principal per fotograma.

Ara a Barcelona durant el recorregut amb zoom i arrossegaments, medianes de quatre passades, 59,36 fotogrames/s, percentil 95 de l’interval 16,8 ms i 1,25 ms de feina del fil principal per fotograma.


Una càrrega anterior de Terrassa a 2× ha trigat 2.574 ms i fa pujar la mitjana. Si es pren la mediana de cada municipi i es dona el mateix pes a tots nou, l’estalvi és del 2,84 % a 2× i del 3,41 % a 3×. A Barcelona a 2×, les medianes són 1.681 i 1.683 ms, pràcticament empatades.

La primera passada de la nova versió a Barcelona ha baixat a 46,31 fps. Les altres tres han donat entre 59,32 i 59,40 fps. La causa de la primera baixada no s’ha pogut aïllar. Les proves de navegador amb perfil mòbil no mesuren consum, temperatura ni GPU d’un telèfon físic.

Modal ha acabat sense municipis pendents. El compte ha passat d’uns 13,19 a 15,10 dòlars de consum acumulat durant la feina, amb zero dòlars facturats a la darrera consulta. El volum de fonts públiques i l’índex es conserven per a futures regeneracions. [Instruccions de reproducció](scripts/modal/README.md).

## Històric dels pilots

## Correcció del terra negre i segon pilot

[Barcelona](http://127.0.0.1:14248/?map=080193&x=10814&z=9062&h=2200&rev=H15TY13Z#daurada) · [Agramunt](http://127.0.0.1:14248/?map=250030&rev=H15TY13Z#daurada) · [Full LiDAR de Sant Cugat](http://127.0.0.1:14248/?map=082055&x=8218&z=6050&h=1750&rev=H15TY13Z#daurada)

La cota de l’historial temporal arribava al canal alfa de la pantalla. Això feia desaparèixer el sòl en compositors que respectaven la transparència. La sortida final és opaca tant amb historial com sense, inclosa la còpia que es reutilitza quan hi ha trànsit. La prova anterior podia passar perquè Chrome ocultava l’alfa.

La prova nova força un llenç amb alfa i llegeix la sortida WebGL abans de la composició. La versió amb l’error fallava en les vuit vistes originals. La corregida ha donat zero píxels transparents en deu lectures de 780 × 1.688, inclosos dos casos amb trànsit. Les 252 captures de la galeria també han passat el control d’alfa i variació tonal. Aquest control no avalua tot el detall de cada imatge. Els quatre desplaçaments comparats amb redibuixat complet donen una diferència mitjana inferior a 0,001 sobre 255 i un màxim puntual de 15.

S’han regenerat a Modal Agramunt, Llívia, Martorell i Sant Cugat. Barcelona, Cadaqués, Girona, Sabadell, Tarragona i Terrassa reutilitzen la geometria i incorporen les noves textures de superfície i la recompressió sense pèrdua. Els altres 937 municipis comparteixen els canvis del visor. Les dades i la galeria són locals. [Reproducció del pilot](scripts/modal/README.md).

El full 423591 aporta mesures per a 3.430 volums i 5.123 cel·les amb prou suport de vegetació. En 4.538 canvia el factor de creixement. El relleu passa d’1.008.080 B del WebP regenerat a 459.632 B de graella comprimida. El descodificador reprodueix exactament el ràster. La versió anterior sense LiDAR ocupava 470.238 B. Només les làmines que necessiten relleu demanen aquesta dada.

### Càrrega del segon pilot

El visor solapa la descàrrega del punter i les metadades amb la lectura de JavaScript. Cada geometria es recomprimeix verificant els bytes desinflats. En dividir peces es comproven els triangles i es conserven les alçades reals per a les ombres. Cada textura enriquida substitueix una descàrrega existent. Les versions anteriors continuen accessibles per a sessions obertes.

Chrome local amb perfil tàctil 390 × 844 i xarxa de 20 Mbit/s amb 65 ms de latència. Dues càrregues en fred per versió en ordre nova, anterior, anterior, nova. Mesura de map-ready en Hora daurada. Els bytes corresponen als recursos del mapa. Els temps són orientatius i no permeten garantir el rendiment de cada telèfon. La comparació de bytes inclou els 947 municipis a 390/844 i 16/9 en Maqueta i Hora daurada.

| Municipi | Estalvi mòbil (B) | Peticions | Abans → ara a 2× (ms) | Abans → ara a 3× (ms) |
|---|---:|---:|---:|---:|
| Barcelona | 55.406 | 11 → 11 | 1900,5 → 1797,5 | 1948 → 1903,5 |
| Sabadell | 89.865 | 15 → 15 | 2207 → 2139,5 | 2212 → 2135,5 |
| Terrassa | 79.973 | 14 → 14 | 2159 → 2104,5 | 2180 → 2100,5 |
| Cadaqués | 92.462 | 8 → 7 | 1328 → 1253 | 1330 → 1271,5 |
| Sant Cugat del Vallès | 3.274 | 10 → 10 | 1641 → 1604 | — |
| Agramunt | 55.428 | 8 → 7 | 1246,5 → 1155,5 | — |
| Martorell | 18.194 | 8 → 8 | 1310,5 → 1174 | — |
| Llívia | 16.728 | 7 → 7 | 1127 → 987 | — |
| Girona | 38.240 | 11 → 11 | 1670,5 → 1526 | — |
| Tarragona | 28.646 | 9 → 9 | 1544,5 → 1399,5 | — |

Registres a `data-raw/{start2-fast,start3-fast,pilot-start,alpha-final,qa-verified,pan-final,gains}.log`. La galeria nova és a `data-raw/visual-verified`. Les proves de 2× i 3× dels quatre primers municipis utilitzen una compilació amb accés de diagnòstic. Els sis restants utilitzen la compilació local de producció.

### Què ha canviat en els 40 punts

| Punts | Estat i límit de la prova |
|---|---|
| 1, 5 | La reprojecció temporal aprofita l’alfa de les textures existents per desar la cota, en metres fins a 255. Rebutja mostres incompatibles i té en compte la perspectiva en fer zoom. L’oclusió a mitja resolució descarta veïns a més de 2 m de desnivell. Els arbres de la capa plana no tenen profunditat individual. |
| 2, 11 | Radi de contacte entre 3,2 i 6 m, amb menys contaminació de plans veïns. Falta classificar les mitgeres per topologia. |
| 3, 33, 35 | La fosa de pintura, vorades, travesses i rails depèn dels metres per píxel. Gra diferenciat per a plaça, asfalt i camí. No s’eixampla la geometria subpíxel. |
| 4, 36 | S’activen alhora la geometria, la informació i les ombres de coberta quan les peces necessàries són residents. Es manté la resolució adaptativa existent. Falta mesura física amb bateria i temperatura. |
| 6 | En ampliar el relleu es conserva l’interior del retall inicial amb 32 texels de transició. Es fa una vegada en la fusió de textures. |
| 7, 8, 13, 14 | Pilot LiDAR amb suport del terreny i ajust de dos plans simètrics en plantes rectangulars. Es conserva l’estimació prèvia als buits. S’eviten lluernes aleatòries en naus mesurades. Queden pendents la validació industrial i la cota individual de les cantonades. |
| 9, 10 | Menys soroll d’alta freqüència a les teulades. Fosa suau entre escales de fileres, juntes i relleu. Es conserven les paletes actuals. Les poques etiquetes de pissarra disponibles no s’han extrapolat. |
| 12 | El compilador manté l’anell original si la simplificació elimina el pati o n’altera més del 5 % de la superfície. Els casos degenerats conserven la coberta plana. |
| 15–18 | La penombra de contacte usa la proximitat estimada als edificis. El biaix depèn del pendent i del texel. S’inclouen volums base i cobertes en calcular les ombres llargues. La penombra té més marge entre escales. No s’ha afegit una cerca física de la distància a l’oclusor. |
| 19–21 | Fusió de fulls LiDAR per la vora exterior del mosaic, llum als obacs i fosa separada de les corbes mestres quan s’ajunten les secundàries. |
| 22–25 | El LiDAR descarta falses capçades i solapaments. La fosa llunyana usa l’opacitat del bosc i octaves contínues. Textura segons la classe del sòl. El pilot ajusta les capçades i les ombres per cel·la. Falten mesures individuals. |
| 26 | El pilot orienta el gra segons l’eix llarg de les parcel·les agrícoles compactes de 800 m² o més, en 15 direccions. No és una mesura dels solcs. |
| 27–29 | Acabat diferenciat per a masses d’aigua, cursos i piscines. Gra limitat al terme. El compilador usa amplada i règim quan consten a OSM. La prova d’illa i costa passa. El pilot distingeix cursos i aigües quietes etiquetades. Queden els espigons i les masses sense classificació. |
| 30–32, 34 | Ponts ordenats per nivell explícit a la base OSM, tangents de cruïlla a sis metres i tractament de túnels i passos d’edifici. L’empaquetador anterior ja protegia l’ordre de marques solapades. Falta revisar a escala de carril els vehicles i els encreuaments ferroviaris. |
| 37, 39 | Gra final en píxels CSS. Barra i cerca provades a 320 × 568, 844 × 390, 390 × 844 i 1280 × 720, a 1×, 2× o 3× segons el cas. |
| 38, 40 | Galeria amb les 42 làmines en cadascuna de sis vistes, recorregut repetible, percentils de gris i tres simulacions de daltonisme. Una captura no plana no garanteix llegibilitat de cada classe. Cal revisar especialment Espai i Pluja de nit al bosc. |

### Mesures històriques anteriors a la correcció

La interfície de producció baixa de 304,0 a 270,2 kB gzip sumant CSS, JS principal, shaders i catàleg. S’eliminen comentaris i espais de GLSL durant la compilació i s’inicia la preparació dels programes mentre baixa el mapa. No canvien les textures, els triangles ni els bytes de dades sol·licitats en les quatre vistes mesurades.

Mitjana de dues càrregues per versió en ordre nova, anterior, anterior, nova. Chrome local, context nou, sense service worker, 390 × 844 a 2×, 20 Mbit/s, 65 ms, Hora daurada, resolució fixa, antialiàsing temporal actiu. Es mesura la marca map-ready. El servidor local no comprimeix les respostes HTTP. Són dades orientatives i no permeten predir el temps en producció.

| Municipi | Abans | Ara | Dades del mapa |
|---|---:|---:|---:|
| Barcelona | 1.916 ms | 1.842 ms | 2.194.277 B |
| Sabadell | 2.252 ms | 2.151 ms | 3.103.965 B |
| Terrassa | 2.155 ms | 2.090 ms | 2.865.771 B |
| Sant Cugat | 1.682 ms | 1.663 ms | 1.671.045 B |

En la sessió de moviment a Barcelona, el temps medià per fotograma s’ha mantingut en 16,7 ms. El P95 passa de 16,7 a 16,8 ms. El màxim passa de 133 a 117 ms, amb tres intervals de més de 25 ms en tots dos casos. Una prova preliminar havia registrat una pausa de compilació de 306 ms. No s’ha repetit a la prova final. La sessió utilitza la GPU del Mac, amb dimensions de mòbil i esdeveniments de ratolí. No és una prova de maquinari mòbil.

El recorregut de quatre desplaçaments a Barcelona ha donat una diferència mitjana inferior a 0,001 sobre 255 entre ombres incrementals i redibuixat complet. El màxim puntual és 15. Les proves de codi inclouen 17 casos de Node i 7 de Python, un dels quals requereix les dependències opcionals de LiDAR.

### Primer pilot i reproducció

Modal ha processat el full públic ICGC 423591, verificat el ZIP de Cadastre amb SHA-256 i comprovat les 947 entrades. El recompte local i el remot coincideixen en 173.790 cel·les amb vegetació alta i 433.487 de coberta. Sobre el retall cadastral de Sant Cugat s’han pogut mesurar 3.427 volums. Només un ha superat tots els filtres del nou ajust de carena, cap d’industrial. No s’ha extrapolat el resultat.

Les captures i registres locals són a data-raw/visual-final, data-raw/prod-network.log, data-raw/prod-fps.log i data-raw/qapan.log. Per refer la galeria amb el servidor de desenvolupament i els paquets instal·lats a public/atlas, executa les ordres següents.

```sh
FULL=1 URL=http://localhost:5173/ node scripts/bench-visual.mjs data-raw/visual-final
node scripts/visual-gallery.mjs data-raw/visual-final
node --test tests/*.test.mjs
.venv/bin/python tests/test_visual.py
.venv/bin/python tests/test_atlas.py
.venv/bin/python tests/test_lidar.py
```

## Propostes originals i criteris de revisió

El punt de partida és la làmina Maqueta. Conservaria el caràcter de Sant Cugat i comprovaria cada canvi també a Hora daurada, Ciutat verda i en una làmina gràfica. L’ordre prioritza els defectes que es veuen navegant amb un telèfon. Les sis primeres són les que provaria abans.

## Primeres sis proves

| Núm. | Proposta | Com la validaria |
|---|---|---|
| 1 | Estabilitzar les vores fines de les teulades durant el zoom. Acumular mostres només on la profunditat continuï sent compatible. | A l’Eixample, seguir una cornisa durant un zoom lent. Comprovar que no tremoli ni deixi rastre. |
| 2 | Suavitzar les ombres de contacte sota els ràfecs i al peu dels edificis. Ajustar-ne el radi en metres. | A Llívia, comparar dues cases separades per un carreró. Han de conservar dues ombres diferenciades i un pas llegible. |
| 3 | Conservar l’amplada aparent dels passos de vianants, vorades i carrils bici quan ocupen menys d’un píxel. | A Sabadell, fer deu passos de zoom i descartar franges que apareguin i desapareguin. |
| 4 | Fer que les cobertes detallades entrin sense un canvi sobtat de silueta ni d’ombra. Sincronitzar el canvi de detall amb l’arribada de la geometria. | A Terrassa, apropar-se i allunyar-se del mateix terrat amb la memòria cau freda. |
| 5 | Reduir els halos clars o foscos entre arbres i façanes. Rebutjar les mostres d’oclusió que travessin una discontinuïtat de profunditat. | A Sant Cugat, comprovar arbres arran dels murs, piscines i patis petits. |
| 6 | Evitar salts de to quan el visor passa del retall inicial a la textura de relleu completa. | Travessar cada costat del retall amb llum rasant, aturar-se i tornar enrere. Comparar la mateixa coordenada. |

## Arquitectura i profunditat

7. Ajustar l’alçada del ràfec amb LiDAR quan hi hagi prou mostres fiables. Mantenir l’estimació cadastral als buits.
8. Orientar les carenes amb els plans detectats a la coberta. Començar per naus grans i edificis aïllats.
9. Diferenciar terrats, teula, pissarra i coberta industrial amb una paleta pròpia de cada làmina. Evitar presentar una inferència com a material observat.
10. Fer contínues les fileres de teula dins d’un mateix vessant i filtrar-les segons la mida en pantalla.
11. Evitar que les mitgeres interiors enfosqueixin blocs contigus com si fossin carrerons.
12. Preservar el buit dels patis de llum petits quan es simplifiquen anells o es recupera una coberta fallida.
13. Revisar els edificis sobre pendents perquè les cantonades no semblin suspeses ni quedin enterrades.
14. Mantenir la llegibilitat dels volums industrials amb claraboies i canvis de pendent només quan la font els justifiqui.

## Llum, ombra i relleu

15. Variar la penombra amb la distància entre el volum i la superfície receptora. Mantenir-la curta als punts de contacte.
16. Evitar les ratlles d’ombra a les façanes amb un biaix que tingui en compte el pendent i la mida del texel.
17. Conservar les ombres llargues de torres fora de pantalla durant els desplaçaments laterals.
18. Suavitzar les transicions entre escales del mapa d’ombres quan es fa zoom a poc a poc.
19. Fer contínua la il·luminació entre fulls de relleu i neutralitzar els esglaons causats per buits de dades.
20. Donar més lectura als vessants obacs sense aclarir les ombres petites dels edificis.
21. Regular el contrast i l’espaiat de les corbes de nivell segons el pendent i el zoom, amb les mestres sempre identificables.

## Vegetació, aigua i territori

22. Ajustar el diàmetre i l’alçada de les capçades amb inventaris locals o LiDAR quan n’hi hagi.
23. Fer gradual el pas de capçades individuals a massa forestal. Mantenir la densitat i el color mitjà mentre canvia l’escala.
24. Reduir les repeticions visibles a les vores de bosc amb variacions deterministes lligades a coordenades territorials.
25. Separar visualment bosc, matollar, prat sec i conreu mitjançant textura i llum, a més del color.
26. Alinear la textura agrícola amb l’eix de la parcel·la quan les dades indiquin una direcció clara.
27. Distingir el riu, la bassa, la piscina i la mar amb variacions subtils d’acabat. Respectar el fons negre fora del terme.
28. Revisar la continuïtat d’illes, espigons i vores portuàries a totes les escales sense eixamplar el límit administratiu.
29. Separar visualment la llera seca del curs d’aigua permanent quan la font ho permeti.

## Carrers, vies i espai públic

30. Corregir l’ordre de ponts, passos inferiors i vies superposades a partir dels atributs de nivell i estructura.
31. Donar continuïtat als girs de vorera en cruïlles obliqües i rotondes. Evitar puntes i solapaments de color.
32. Conservar l’ordre dels passos de zebra, les línies d’aturada i els carrils quan una cruïlla travessa dues peces.
33. Filtrar travesses i rails llunyans perquè es fonguin amb el balast sense generar bandes de moaré.
34. Ajustar l’escala de cotxes i trens a la via que ocupen i comprovar que desapareguin als túnels.
35. Distingir paviment de plaça, calçada i camí amb gra ancorat al món perquè no llisqui sota la càmera.

## Lectura en pantalla petita i coherència de les làmines

36. Prioritzar en moviment els contorns, les vies principals i les ombres. Recuperar el detall fi en repòs sense cap pols de nitidesa.
37. Mantenir una escala física coherent del gra a 1×, 2× i 3×. Comparar captures a mida de lectura.
38. Comprovar l’escala tonal de cada làmina en grisos i amb simulacions de daltonisme. Garantir que els usos bàsics continuïn sent distingibles.
39. Evitar que la barra de làmines o el cercador tapin el nucli en pantalles estretes i en girar el telèfon.
40. Crear una sèrie fixa de captures i recorreguts per a les 42 làmines. Incloure ciutat densa, costa, vall, bosc, nucli històric i polígon industrial.

## Criteris per acceptar els canvis

- Per a una optimització de dades, exigir els mateixos triangles orientats, amb tots els atributs, i conservar les textures. Investigar les diferències de píxel concentrades en una zona.
- Per a una millora de dibuix, revisar la zona que es vol modificar i comprovar que la resta es conserva. Comparar la imatge quieta, el moviment i la transició de càrrega.
- Separar les proves de xarxa, les de GPU i les de qualitat. Mesurar la primera resposta amb memòria cau freda i calenta en un iPhone, un Android de gamma mitjana i un ordinador.
- Provar qualsevol font nova en diversos municipis i conservar-ne la procedència i les atribucions. Evitar regles específiques per a un únic lloc.

## Mar blau a la costa (19 de desembre de 2026)

- El mar es pinta fora del terme als 78 municipis que en veuen. La terra dels termes veïns continua negra.
- **Cap textura nova.** `src/mar.js` dibuixa el mar una sola vegada dins la mateixa `mask.webp` que ja és a la GPU (mescla MAX, valor 40: 0 = terra veïna, 40 = mar, >127 = terme), refà els mipmaps i esborra els auxiliars. Textures i buffers mesurats a Cadaqués, Girona i Barcelona: mateixos bytes abans i després.
- `src/post.js` pinta el mar dins la passada final, sense cap passada nova, i ja no calcula l'estil ni l'AO dels píxels de fora del terme, que abans es calculaven i es tapaven de negre.
- `src/costa.bin` (8,6 kB) conté tota la costa. Només el demanen els municipis costaners, en paral·lel amb el paquet, i l'obertura no l'espera més de 400 ms. El genera `scripts/atlas/costa.py`; si canvien les màscares, cal tornar-lo a generar i revisar `EAST`/`NORTH` (`src/costa.js`) i `COASTAL` (`src/mar.js`).
- Colors per làmina: `sea: [arran de costa, mar endins]` a `src/estils/`.
- Passada final a 1170 × 2532 (mediana, ms, abans → després): Cadaqués amb mar 2,88 → 2,36; Barcelona 1,84 → 1,79; Girona 2,57 → 2,62. Primera càrrega a 16 Mb/s: Cadaqués 1085 → 1085, Barcelona 1492 → 1499, Girona 1438 → 1440.
- S'han refet les 56 captures `opening` dels municipis costaners (i 38 de mòbil) perquè no es vegi el pas de negre a blau.
- Proves: `tests/mar.test.mjs` i les 947 vistes amb `scripts/atlas/check-views.mjs`. Desplegament `39c9f125`; arxiu de l'anterior a `data-raw/stream/archive-18543951`.
- Pendent, anterior a aquest canvi: a Portbou (171387) la cobertura del sòl és tota aigua i el terme surt blau.
