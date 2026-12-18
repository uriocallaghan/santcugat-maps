import { defineConfig, loadEnv } from 'vite';
const V = Date.now().toString(36);

// service worker (PWA): es genera a cada build amb la versió de les dades i la llista de fitxers de l'app.
// - pàgina: primer la xarxa, si no n'hi ha, la desada (funciona sense connexió)
// - /assets/* (amb hash) i /data/*?v=V: primer la memòria cau; les dades d'una versió vella s'esborren en activar-se
// - la resta del mateix domini (icones, manifest) i les fonts de Google: la desada al moment i s'actualitza al darrere
// - mai /api/ ni peticions que no siguin GET
const swSource = (precache) => `const V = ${JSON.stringify(V)};
const SHELL = 'shell-' + V, DATA = 'data-' + V, RT = 'rt-v1';
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== DATA && k !== RT).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const cacheFirst = async (req, name) => {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) (await caches.open(name)).put(req, r.clone());
  return r;
};
const staleWhileRevalidate = async (req) => {
  const c = await caches.open(RT), hit = await c.match(req, { ignoreVary: true });
  const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
  return hit || net;
};
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.startsWith('/api/')) return;
    // El punter també es revalida si VITE_ATLAS_URL tria una altra ruta del mateix domini.
    if (u.pathname.startsWith('/atlas/') || u.pathname.endsWith('/current.json') || u.pathname.endsWith('/search.json')) return;
    if (req.mode === 'navigate') {
      e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put('/', copy)); } return r; })
        .catch(() => caches.match('/', { ignoreVary: true })));
    } else if (u.pathname.startsWith('/assets/')) e.respondWith(cacheFirst(req, SHELL));
    else if (u.pathname.startsWith('/data/')) e.respondWith(cacheFirst(req, DATA));
    else e.respondWith(staleWhileRevalidate(req));
  } else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(staleWhileRevalidate(req));
  }
});
`;

export default defineConfig(({ mode }) => ({
  server: { watch: { ignored: ['**/data-raw/**', '**/public/atlas/**'] } },
  // Pages es munta amb els paquets agrupats. Evita copiar les versions de treball.
  build: { target: 'es2022', assetsInlineLimit: 0, copyPublicDir: mode !== 'pages' },
  // versió de les dades: va a la URL de cada fitxer de /data/, així una publicació nova mai no llegeix dades velles de la memòria cau
  define: { __DATA_V__: JSON.stringify(V) },
  plugins: [
    // les precàrregues de l'index.html porten la mateixa versió que les peticions del visor: sense, el navegador baixava
    // flat.bin.gz (13 MB) i les textures fx dues vegades (una per la precàrrega, sense versió, i una pel visor)
    { name: 'data-version', transformIndexHtml: (html) => {
      const root = loadEnv(mode, process.cwd()).VITE_ATLAS_URL;
      if (root) html = html.replace("'/atlas/' + mapId", JSON.stringify(root.replace(/\/$/, '') + '/') + " + mapId");
      return html.replaceAll('__DATA_V__', V);
    } },
    // en desenvolupament local (`npm run dev`), serveix /api/trens directament des de netlify/functions/trens.mjs
    // amb memòria cau de 20 s en memòria (equivalent a la CDN de Netlify en producció)
    {
      name: 'dev-api-trens',
      apply: 'serve',
      configureServer(server) {
        let cached = null;
        let cachedAt = 0;
        server.middlewares.use('/api/trens', async (req, res) => {
          const now = Date.now();
          if (cached && now - cachedAt < 20000) {
            res.statusCode = cached.status;
            res.setHeader('content-type', 'application/json');
            res.setHeader('age', String(Math.floor((now - cachedAt) / 1000)));
            res.end(cached.body);
            return;
          }
          try {
            const { default: handler } = await import('./netlify/functions/trens.mjs');
            const r = await handler(new Request(`http://localhost/api/trens`, { method: req.method || 'GET' }));
            const body = await r.text();
            if (r.ok) { cached = { status: r.status, body }; cachedAt = now; }
            res.statusCode = r.status;
            res.setHeader('content-type', 'application/json');
            res.end(body);
          } catch (e) {
            res.statusCode = 502;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ error: String(e?.message || e), trains: [] }));
          }
        });
      },
    },
    {
      name: 'pwa-sw',
      apply: 'build',
      transformIndexHtml: () => [{
        tag: 'script', injectTo: 'body',
        children: "if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js'));",
      }],
      generateBundle(_, bundle) {
        const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => '/' + f);
        const precache = ['/', ...files, '/favicon.ico', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(precache) });
      },
    },
  ],
}));
