import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, minifySync } from 'vite';
const V = Date.now().toString(36);

// service worker (PWA): es genera a cada build amb la versió de les dades i la llista de fitxers de l'app.
// - pàgina: primer la xarxa, si no n'hi ha, la desada (funciona sense connexió)
// - /assets/* (amb hash) i /data/*?v=V: primer la memòria cau; les dades d'una versió vella s'esborren en activar-se
// - la resta del mateix domini (icones, manifest) i les fonts de Google: la desada al moment i s'actualitza al darrere
// - mai /api/ ni peticions que no siguin GET
const swSource = (precache) => `const V = ${JSON.stringify(V)};
const SHELL = 'shell-' + V, DATA = 'data-' + V, RT = 'rt-v1';
const PRECACHE = ${JSON.stringify(precache)};
// Mentre es publica una versió, un fitxer que encara no ha arribat al servidor es respon amb la portada, amb estat 200 i
// un any de memòria cau. Ni es desa ni es fa servir: es torna a demanar saltant-se la memòria cau.
const good = (url, r) => r.ok && !(/\\/(assets|data)\\//.test(url) && (r.headers.get('content-type') || '').includes('text/html'));
const load = async (req) => {
  const url = req.url || req, r = await fetch(req);
  return good(url, r) ? r : fetch(url, { cache: 'reload' });
};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(PRECACHE.map(async (path) => {
    const r = await load(path);
    if (!good(path, r)) throw Error(r.status + ' ' + path);
    await c.put(path, r);
  }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== DATA && k !== RT).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const cacheFirst = async (req, name) => {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit && good(req.url, hit)) return hit;
  const r = await load(req);
  if (good(req.url, r)) (await caches.open(name)).put(req, r.clone());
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
    if (u.pathname.startsWith('/territori-v2/') || u.pathname.startsWith('/camins-v1/') || u.pathname.startsWith('/opening/') || u.pathname.startsWith('/first/') || u.pathname.startsWith('/start/') || u.pathname.startsWith('/atlas/') || u.pathname.endsWith('/current.json') || u.pathname.endsWith('/search.json')) return;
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
    {
      name: 'initial-modules',
      apply: 'build',
      enforce: 'pre',
      buildStart() {
        for (const prefix of ['phone-', 'wide-']) for (const style of ['daurada', 'campanya', 'daurada-mati', 'posta-de-foc']) {
          const fileName = 'opening/centre/' + prefix + style + '.webp';
          this.emitFile({ type: 'asset', fileName, source: readFileSync('src/opening/' + prefix + style + '.webp') });
        }
      },
      transformIndexHtml: {
        order: 'post',
        handler(html, ctx) {
          const entry = html.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1];
          if (!entry) return html;
          // La precàrrega i l'execució comparteixen la mateixa entrada ESM.
          const main = ctx.bundle?.[entry.slice(1)]?.dynamicImports?.find(f => f.startsWith('assets/main-'));
          if (main) {
            const files = [main, ...ctx.bundle[main].imports.filter(f => f.startsWith('assets/three.core-'))];
            // La portada prioritza primer la imatge i els controls. A la resta
            // de pàgines mantenim la precàrrega dels mòduls grans.
            html = html.replace('const placePath =', `
              if (!landing) for (const href of ${JSON.stringify(files.map(f => '/' + f))}) {
                const link = document.createElement('link');
                link.rel = 'modulepreload';
                link.crossOrigin = 'anonymous';
                link.href = href;
                document.head.append(link);
              }
              const placePath =`);
          }
          html = html.replace(/\[(['"`])__APP_FILES__\1\]/, () => JSON.stringify(Object.keys(ctx.bundle || {}).filter(f => /^assets\/.*\.js$/.test(f)).map(f => '/' + f)));
          html = html.replace('/src/opening/', '/opening/centre/');
          html = html.replace('</title>', '</title><link rel="modulepreload" crossorigin fetchpriority="high" href="' + entry + '">');
          html = html.replace('<script type="module" crossorigin src=', '<script type="module" fetchpriority="high" crossorigin src=');
          return html.replace(/<link rel="stylesheet" crossorigin href="\/(assets\/index-[\w-]+\.css)">/, (link, path) => {
            const css = ctx.bundle?.[path]?.source;
            return typeof css === 'string' && css.length < 24000 && !/<\/style/i.test(css)
              ? '<style>' + css + '</style>' : link;
          });
        },
      },
    },
    // Els comentaris dins de les cadenes GLSL arriben sencers fins al mòbil.
    // Conservem els salts de línia (directives i diagnòstics) i les interpolacions.
    {
      name: 'compact-glsl',
      apply: 'build',
      enforce: 'pre',
      transform(code, id) {
        if (!/\/src\/(?:shaders|post|estils\/[^/]+)\.js$/.test(id)) return;
        const edits = [];
        function visit(node) {
          if (!node || typeof node !== 'object') return;
          if (node.type === 'TemplateLiteral' && node.quasis.some(q =>
            /\b(?:vec[234]|float|uniform|sampler2D|void)\s+\w+/.test(q.value.raw))) {
            for (const q of node.quasis) {
              const raw = code.slice(q.start, q.end);
              if (raw !== q.value.raw || !raw.includes('\n')) continue;
              const text = raw.replace(/\/\/[^\n]*/g, '').replace(/^[ \t]+|[ \t]+$/gm, '');
              if (text !== raw) edits.push({ start: q.start, end: q.end, text });
            }
            return;
          }
          for (const child of Object.values(node)) if (typeof child === 'object') visit(child);
        }
        visit(this.parse(code));
        for (const e of edits.sort((a, b) => b.start - a.start)) code = code.slice(0, e.start) + e.text + code.slice(e.end);
        if (edits.length) return { code, map: null };
      },
    },
    // les precàrregues de l'index.html porten la mateixa versió que les peticions del visor: sense, el navegador baixava
    // flat.bin.gz (13 MB) i les textures fx dues vegades (una per la precàrrega, sense versió, i una pel visor)
    { name: 'data-version', transformIndexHtml: (html) => {
      const root = loadEnv(mode, process.cwd()).VITE_ATLAS_URL;
      const remote = loadEnv(mode, process.cwd()).VITE_START_URL;
      if ((!root || remote) && mode === 'pages' && process.env.ATLAS_START_CONFIG) {
        const { revision, views, direct, wide, opening } = JSON.parse(readFileSync(process.env.ATLAS_START_CONFIG));
        if (!/^[a-f0-9]{16}$/.test(revision) || !Array.isArray(views)) throw Error('Índex invàlid');
        if (wide !== undefined && !/^[a-f0-9]{16}$/.test(wide)) throw Error('Revisió panoràmica invàlida');
        const base = remote?.replace(/\/$/, '') || '/first';
        if (direct && (!Array.isArray(direct) || direct.length > 256 || direct.some(id => !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)))) throw Error('Revisió parcial invàlida');
        const config = JSON.stringify({ revision, views, base, direct, wide, opening }).replaceAll('<', '\\u003c');
        html = html.replace('/* START_CONFIG */ null', () => config);
        const reader = readFileSync(new URL('./src/start-pack.js', import.meta.url), 'utf8')
          .replace('export async function startPack', 'async function startPack');
        html = html.replace('/* EARLY_READER */ null', () => '(' + reader + ')');
      }
      if (root) html = html.replace("'/atlas/' + mapId", JSON.stringify(root.replace(/\/$/, '') + '/') + " + mapId");
      return html.replaceAll('__DATA_V__', V);
    } },
    // Els dos scripts de càrrega de l'HTML no passen pel minificador de mòduls.
    {
      name: 'compact-loader',
      apply: 'build',
      transformIndexHtml(html) {
        return html.replace(/<script>([\s\S]*?)<\/script>/g, (_, source) => {
          const { code, errors } = minifySync('loader.js', source, { module: false });
          if (errors.length || /<\/script/i.test(code)) throw Error('Script de càrrega invàlid');
          return '<script>' + code + '</script>';
        });
      },
    },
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
        children: "if ('serviceWorker' in navigator) addEventListener('atlas-ready', () => navigator.serviceWorker.register('/sw.js').catch(() => {}), {once:true});",
      }],
      generateBundle(_, bundle) {
        const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => '/' + f);
        const precache = ['/', ...files, '/favicon.ico', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(precache) });
      },
    },
  ],
}));
