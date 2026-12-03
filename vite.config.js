import { defineConfig } from 'vite';
const V = Date.now().toString(36);

// service worker (PWA): es genera a cada build amb la versió de les dades i la llista de fitxers de l'app.
// - pàgina: primer la xarxa, si no n'hi ha, la desada (funciona sense connexió)
// - /assets/* (amb hash) i /data/*?v=V: primer la memòria cau; les dades d'una versió vella s'esborren en activar-se
// - la resta del mateix domini (icones, manifest) i les fonts de Google: la desada al moment i s'actualitza al darrere
// - mai /api/ ni peticions que no siguin GET
const swSource = (precache) => `const V = ${JSON.stringify(V)};
const PREFIX = 'santcugat-maps-';
const SHELL = PREFIX + 'shell-' + V, DATA = PREFIX + 'data-' + V, RT = PREFIX + 'rt-v1';
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== SHELL && k !== DATA && k !== RT).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Una quota plena no ha d'impedir que es mostri la resposta de la xarxa.
const remember = async (cache, req, response) => {
  try { await cache.put(req, response); } catch {}
};
const cacheFirst = async (event, name) => {
  const req = event.request, cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) event.waitUntil(remember(cache, req, r.clone()));
  return r;
};
const staleWhileRevalidate = async (event) => {
  const req = event.request, cache = await caches.open(RT);
  const hit = await cache.match(req, { ignoreVary: true });
  const net = fetch(req).then(async (r) => {
    if (r.ok || r.type === 'opaque') await remember(cache, req, r.clone());
    return r;
  });
  event.waitUntil(net.catch(() => {}));
  return hit || net;
};
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.startsWith('/api/')) return;
    if (req.mode === 'navigate' && (u.pathname === '/' || u.pathname === '/index.html')) {
      e.respondWith(fetch(req).then((r) => {
        if (r.ok && r.headers.get('content-type')?.includes('text/html')) {
          const copy = r.clone();
          e.waitUntil(caches.open(SHELL).then((c) => remember(c, '/', copy)));
        }
        return r;
      }).catch(() => caches.open(SHELL).then((c) => c.match('/', { ignoreVary: true }))));
    } else if (u.pathname.startsWith('/assets/')) e.respondWith(cacheFirst(e, SHELL));
    else if (u.pathname.startsWith('/data/')) e.respondWith(cacheFirst(e, DATA));
    else if (PRECACHE.includes(u.pathname)) e.respondWith(cacheFirst(e, SHELL));
    else e.respondWith(staleWhileRevalidate(e));
  } else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(staleWhileRevalidate(e));
  }
});
`;

export default defineConfig({
  build: { target: 'es2022', assetsInlineLimit: 0 },
  // versió de les dades: va a la URL de cada fitxer de /data/, així una publicació nova mai no llegeix dades velles de la memòria cau
  define: { __DATA_V__: JSON.stringify(V) },
  plugins: [
    // les precàrregues de l'index.html porten la mateixa versió que les peticions del visor: sense, el navegador baixava
    // flat.bin.gz (13 MB) i les textures fx dues vegades (una per la precàrrega, sense versió, i una pel visor)
    { name: 'data-version', transformIndexHtml: (html) => html.replaceAll('__DATA_V__', V) },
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
          if (req.method === 'GET' && cached && cached.origin === req.headers.origin && now - cachedAt < 20000) {
            res.statusCode = cached.status;
            for (const [name, value] of cached.headers) res.setHeader(name, value);
            res.setHeader('age', String(Math.floor((now - cachedAt) / 1000)));
            res.end(cached.body);
            return;
          }
          try {
            const { default: handler } = await import('./netlify/functions/trens.mjs');
            const r = await handler(new Request(`http://localhost/api/trens`, { method: req.method || 'GET', headers: req.headers }));
            const body = await r.text();
            if (req.method === 'GET' && r.ok) { cached = { status: r.status, body, origin: req.headers.origin, headers: [...r.headers] }; cachedAt = now; }
            res.statusCode = r.status;
            r.headers.forEach((value, name) => res.setHeader(name, value));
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
});
