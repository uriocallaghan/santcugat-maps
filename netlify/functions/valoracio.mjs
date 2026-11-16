// Preferits i descartats dels estils, desats al servidor (Netlify Blobs): són els mateixos des de qualsevol adreça
// (localhost, *.netlify.app, el domini propi) i qualsevol dispositiu. Abans vivien al localStorage de cada adreça.
import { getStore } from '@netlify/blobs';

const ALLOWED = /^(https:\/\/(santcugat\.uriocallaghan\.com|([a-z0-9-]+--)?sant-cugat-des-de-dalt\.netlify\.app)|http:\/\/localhost:\d+)$/;
const cors = (req) => {
  const o = req.headers.get('origin') || '';
  return ALLOWED.test(o) ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, PUT, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' } : {};
};
const json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) } });

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const store = getStore({ name: 'valoracio', consistency: 'strong' });
  if (req.method === 'GET') return json(req, (await store.get('marks', { type: 'json' })) || {});
  if (req.method === 'PUT') {
    let body;
    try { body = await req.json(); } catch { return json(req, { error: 'json' }, 400); }
    // només {id: "fav" | "out"}, ids curts: res més s'hi pot desar
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(req, { error: 'format' }, 400);
    const clean = {};
    for (const [k, v] of Object.entries(body)) if (/^[a-z0-9-]{1,40}$/.test(k) && (v === 'fav' || v === 'out')) clean[k] = v;
    if (Object.keys(clean).length > 300) return json(req, { error: 'massa' }, 400);
    await store.setJSON('marks', clean);
    return json(req, clean);
  }
  return json(req, { error: 'method' }, 405);
};

export const config = { path: '/api/valoracio' };
