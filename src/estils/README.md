# Com es fa un estil

Cada estil és **un sol fitxer** `src/estils/NN-id.js` que exporta un objecte. Només es publiquen els fitxers importats explícitament a `src/style-catalog.js`, en l’ordre del catàleg. La resta són l’arxiu d’estils.
El mapa és **totalment zenital** (càmera perpendicular, nord amunt). No es pot inclinar la càmera ni canviar geometria.

Hi ha dues palanques, que es poden combinar:

1. **L'escena il·luminada** (paràmetres de color, sol, arbres, edificis). És un render 3D real amb ombres de sol, AO i relleu.
   Els estils preferits de l'usuari, `05-neu.js` i `07-daurada.js`, són només això: llegeix-los primer.
2. **Una passada final pròpia** (`mode: { color, info, glsl }`): un shader de pantalla que pot redibuixar-ho tot
   a partir del render il·luminat i/o d'un buffer d'informació semàntica.

## 1. Paràmetres de l'escena (tots opcionals; els valors per defecte són a `src/styles.js`, `BASE` i `POST`)

Colors de l'escena en hex sRGB.

| camp | què és |
|---|---|
| `ui` | `'light'` o `'dark'`: color de la interfície (títol, selector). Tria'l segons el fons. |
| `bg` | color de fons fora del terme municipal (el terme es veu com una illa amb ombra suau) |
| `sun: [azimut°, elevació°, color, intensitat]` | azimut 0 = nord, 90 = est, 180 = sud, 270 = oest. Elevació baixa = ombres llargues |
| `amb: [color, intensitat]` | llum ambient del cel (omple les ombres) |
| `shadow` | força de les ombres 0..1 |
| `clouds` | força de les ombres de núvols 0..1 (per defecte 0.3): només treuen sol directe i es mouen amb el vent |
| `cls` | color del sòl per classe: `base field grass scrub bare forest res ind edu cem golf park sport track water` |
| `under` | color del sotabosc (sota la densitat d'arbres) |
| `lush` | 0..1 (per defecte 1): herba vellutada. Prats, parcs, matolls i jardins amb gra molt fi de fulles lligat al píxel, degradats amplis i marge clar de cara al sol; conserva el color de l'estil. S'apaga sola si `grain` és 0 |
| `grain, hill, ao` | textura del sòl, ombrejat del relleu (0..1+), oclusió ambiental al peu dels edificis |
| `contour: [força, equidistància m, color]` | corbes de nivell dibuixades al sòl |
| `classEdge: [força, color]` | línia entre classes de sòl |
| `tree: { on, a, b, c, flat, shadow, scale }` | capçades: a fosc, b mitjà, c llum; `flat` 1 = taques planes; `scale` mida |
| `roles` | color per rol de superfície plana: `water path track footway cycleway sidewalk rail railtrack road marking poolrim pool parking parkingdirt pitch pitchhard pitchclay pitchline plaza` |
| `emit` | `{ rol: 0..1 }` fa que un rol emeti llum pròpia (no s'apaga a l'ombra/nit) |
| `lamps: [força, color]` | fanals reals (`public/data/lamps.webp`): bassals de llum sobre el sòl i els carrers |
| `roof: [5 colors]` | cobertes per tipus: 0 teula, 1 terrat, 2 terrat clar, 3 nau metàl·lica, 4 casetes i instal·lacions de terrat |
| `roofVar` | variació aleatòria de color entre edificis |
| `wall, wallMix` | color de les façanes i quant es barreja |
| `buildMode` | 0 color per tipus de coberta, 1 rampa per alçada (`ramp` 5 colors, `rampMax` m), 2 color per ús (`use` 7 colors: cap, residencial, agrari, industrial, oficines, comerç, equipaments) |
| `windows: [força, color]` | finestres il·luminades a les façanes (per a nit) |
| `buildFlat` | 1 = edificis sense ombrejat (color pla) |
| `animate` | `true` = es redibuixa contínuament (per a núvols que passen, etc.) |
| `post: { exposure, contrast, sat, tint, grain, vignette }` | to de la passada final per defecte (`tone`) |
| `colors: [fins a 12 hex]` | arriben a la passada pròpia com `uC[0..11]` (vec3 sRGB 0..1) |
| `params: [fins a 8 nombres]` | arriben com `uP[0..7]` |

Ull: alguns camps de `BASE` només es fan servir en certs casos (p. ex. `ramp` amb `buildMode: 1`).

## 2. Passada final pròpia

```js
mode: {
  color: true,   // necessites el render il·luminat (tColor)
  info: true,    // necessites el buffer d'informació (tInfo)
  glsl: /* glsl */ `
vec3 run(vec2 uv, vec2 w) {   // uv de pantalla 0..1; w = posició al món en metres (x est, y = z sud)
  ...
  return color;               // sRGB 0..1. Després s'hi aplica el retall al terme, el gra i la vinyeta.
}`,
}
```
Posa `color`/`info` a `false` si no els fas servir: cada passada costa temps.

### Què tens disponible dins el GLSL (definit a `src/post.js`, `head`)

- `colorUV(uv)`, `colorAt(w)`: el render il·luminat ja amb to (sRGB). `texture2D(tColor, uv)` és el cru, lineal HDR.
- `infoUV(uv)`, `infoAt(w)` (texel exacte) i `infoLod(w, lod)` / `textureLod(tInfo, uv, lod)` (mitjanes per mipmap, barat per a difuminats grans).
  - `.r` → identificador (`idOf(i)` dóna l'enter):
    - 0 fora del terme
    - 1..15 sòl, classe+1 en l'ordre `base field grass scrub bare forest res ind edu cem golf park sport track water` (1 base … 6 bosc, 7 residencial, 15 aigua)
    - 32+rol, en l'ordre `water path track footway cycleway sidewalk rail railtrack road marking poolrim pool parking parkingdirt pitch pitchhard pitchclay pitchline plaza` (40 calçada, 37 vorera, 38 tren, 43 piscina, 44 aparcament, 50 plaça)
    - 64 arbre
    - 80..84 coberta d'edifici (80+tipus), 90 façana
  - `.g` → alçada sobre el terreny / 100 m (edificis i arbres)
  - `.b` → il·luminació directa 0 = a l'ombra, 1 = al sol
  - `.a` → 1 si és edifici (el mipmap dóna la densitat construïda)
  - Ajudes: `isBuild(id) isTree(id) isWater(id) isGreenGround(id) isGreen(id) isRoad(id) isPaved(id)`.
- `tFx` (textura del terreny, `texUV(w)`): `.r` densitat d'arbres, `.g` ombrejat del relleu, `.b` AO dels edificis.
- `elevAt(w)`: altitud del terreny en metres (≈100–450 m).
- `reliefShadow(w, e0)`: ombra projectada pel relleu (p. ex. Collserola sobre les valls) amb el sol de l'estil; `e0 = elevAt(w)` (o més l'alçada de l'objecte). 1 al sol, 0 a l'ombra. ~40 lectures: fes-la servir amb cap.
- `maskAt(w)`: dins el terme (≈1) o fora (0).
- `lampsAt(w, radiMetres, uMpp)`: llum dels **fanals reals** (gaussianes a les posicions de `lamps.webp`). Ja va filtrada per la mida del píxel: de lluny es fon en una lluïssor i no parpelleja. Fes-la servir per a qualsevol llum de carrer; no inventis fanals amb hash.
- **Camp precalculat** (opcional): si el `mode` porta `field: glsl` amb una funció `vec4 field(vec2 w)`, es dibuixa a cada fotograma en una textura de 384² (256² al mòbil) que cobreix la vista més `fieldMargin` metres. Hi té `uP`, `uTime`, `uCloudOff`, `uShadowW`, `h12 h22 vnoise cn`. Dins `run` es llegeix amb `fieldAt(w)`. Posa-hi el que és car i suau (fbm, llum precalculada) i deixa per al píxel només lectures.
- `detailAt(p)`: textura de detall tileable de 128² amb mipmaps (R, G, A bombolles de Worley a 4, 8 i 16 cel·les per tessel·la; B fbm). `p` en tessel·les (repeteix).
- `gOver` (vec4 global): capa per sobre de tot, en sRGB premultiplicat (`rgb`, opacitat `a`). Si `run` l'omple, es compon després de l'oclusió ambiental i del retall al terme (p. ex. núvols que també passen per fora del terme; vegeu `78-cumuls.js`, amb paral·laxi real).
- `cloudCover(w)` (0..1) i `cloudAt(w)` (factor de sol): els núvols que passen, ancorats al món i animats amb `uTime`. L'escena ja enfosqueix el sol directe amb el camp `clouds`, i `.b` de la info ja ho porta.
- `uMpp` metres per píxel; `uRes` resolució; `uView` (centre x, z, mitja amplada, mitja alçada en m); `uLight` direcció cap al sol a la pantalla; `uShadowW` desplaçament de l'ombra per metre d'alçada; `uTime` segons (el mapa només es redibuixa quan es mou; si l'estil porta `animate: true` es redibuixa cada fotograma i pots animar amb `uTime`, però costa bateria: només si el concepte ho demana).
- Utilitats: `h12 h22` (hash), `vnoise`, `lumOf`, `aaLine(d, fwidth, px)`, `cellSize(minMetres, minPx)` (mida de cel·la al món que no salta), `tone(c)`.

### Normes de qualitat

- **Res de filtres d'efecte** (puntillisme, ASCII, mosaic, risografia, píxel, tramats de còmic…). L'usuari els ha rebutjat.
  Vol mapes **professionals**: cartografia d'autor, renders d'arquitectura, propostes conceptuals, editorial, aspecte de videojoc AAA.
  Res infantil, res saturat de joguina, res gris o boirós sense intenció.
- Tot el que tingui forma (patrons, línies, cel·les) s'ha d'**ancorar al món** (`w`), no a la pantalla, perquè no "nedi" en desplaçar.
  Les línies han de tenir gruix en píxels estable (usa `uMpp`/`fwidth`).
- Ha de funcionar a **tots els zooms**: tot el terme (h ≈ 9000), barri (h ≈ 2000) i carrer (h ≈ 300).
- **Res que parpellegi**: la càmera es balanceja sempre una mica (vista d'helicòpter) i es redibuixa cada fotograma. Qualsevol detall brillant o petit (finestres, llums, reflexos) s'ha de filtrar per `uMpp`: quan faria menys d'1–2 px, eixampla'l i dóna'n la mitjana. Mai decideixis encès/apagat amb un hash per píxel o llegint un sol texel veí.
- **No inventis**: res de jardins, terrats verds, plaques solars o arbres on les dades no en tenen. L'estil ve de la llum, el color i el material.
- **Rendiment**: el mapa ha d'anar fluid. Pressupost orientatiu ≤ 25 lectures de textura per píxel; prefereix mipmaps a bucles.
- Nom i subtítol en català, curts i evocadors (`name` ≤ 22 caràcters, `sub` una frase).

## Captures

Cal tenir `npm run dev` (port 5173) i `node scripts/shot-server.mjs` (port 5199) en marxa. Llavors:

```
node scripts/shot.mjs <id> [x z h]
```
Imprimeix el camí del PNG (1280×800) i els errors de compilació del shader si n'hi ha. Obre el PNG amb l'eina de lectura d'imatges.
El servidor recarrega la pàgina a cada captura, així que sempre veus l'última versió del fitxer.

Vistes útils (x est, z sud, en metres; h alçada de càmera):
- tot el terme: `6000 6000 20000` (l'alçada es limita sola al màxim)
- centre i monestir: `6800 5600 2200`
- carrer, nucli antic: `6700 5300 600`
- molt a prop: `6650 5250 250`
- bosc de Collserola i relleu: `8200 8600 2600`
- parcs empresarials, límit del terme: `4500 2500 2000`
- camps, bosc i autopista: `2500 6000 1500`
- gran equipament i autopista: `3600 4600 1200`
