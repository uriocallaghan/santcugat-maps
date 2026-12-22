# Atles de Catalunya

Consulta `CONTINUAR.md` abans de reprendre feina del projecte.

Publica sempre a producció els canvis demanats per a l’Atles de Catalunya. El projecte és `atles-catalunya` de Cloudflare Pages i el domini públic és `https://catalunya.uriocallaghan.com/`. Verifica els canvis al domini públic un cop desplegats.

## Res descarregat es queda en local

El disc del Mac va just. Tot ha de viure al núvol: el codi a GitHub, el web a Cloudflare Pages i els originals pesants a GitHub Releases. `data-raw/` és només espai de treball temporal.

- Tot el que es descarregui o es generi a `data-raw/` s'esborra de local en acabar la mateixa tasca, un cop publicat i verificat. Inclou fonts, ZIP descomprimits, captures, registres i compilacions de prova.
- Abans d'esborrar, comprova que el que no es pugui tornar a baixar o generar ja és al núvol (mateixa mida i SHA-256). Si no hi és, puja-ho primer.
- No facis còpies `abans-*` del web. Per tornar enrere hi ha els desplegaments anteriors de Cloudflare Pages i l'historial de git.
- Tot el que calgui per compilar ha de ser a git, mai només a `data-raw/`. La configuració de la primera vista és `scripts/atlas/start-config.json`.
- Apunta a `CONTINUAR.md` d'on surt cada font i com es torna a baixar.
- `dist/` és l'única excepció: és la carpeta que es publica i cal tenir-la sencera per desplegar.
- Si trobes a `data-raw/` fitxers que no has creat en la tasca actual, ensenya'n la llista i demana confirmació abans d'esborrar-los.
