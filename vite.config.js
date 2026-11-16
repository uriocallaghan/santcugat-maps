import { defineConfig } from 'vite';
const V = Date.now().toString(36);
export default defineConfig({
  build: { target: 'es2022', assetsInlineLimit: 0 },
  // versió de les dades: va a la URL de cada fitxer de /data/, així una publicació nova mai no llegeix dades velles de la memòria cau
  define: { __DATA_V__: JSON.stringify(V) },
  // les precàrregues de l'index.html porten la mateixa versió que les peticions del visor: sense, el navegador baixava
  // flat.bin.gz (13 MB) i les textures fx dues vegades (una per la precàrrega, sense versió, i una pel visor)
  plugins: [{ name: 'data-version', transformIndexHtml: (html) => html.replaceAll('__DATA_V__', V) }],
});
