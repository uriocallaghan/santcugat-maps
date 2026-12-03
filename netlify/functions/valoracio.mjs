// Preferits i descartats dels estils, desats al servidor (Netlify Blobs): són els mateixos des de qualsevol adreça
// (localhost, *.netlify.app, el domini propi) i qualsevol dispositiu. Abans vivien al localStorage de cada adreça.
import { getStore } from '@netlify/blobs';

const ALLOWED = /^(https:\/\/(santcugat\.uriocallaghan\.com|([a-z0-9-]+--)?sant-cugat-des-de-dalt\.netlify\.app)|http:\/\/localhost:\d+)$/;
const cors = (req) => {
  const o = req.headers.get('origin') || '';
  return ALLOWED.test(o) ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, PUT, PATCH, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' } : {};
};
const json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) } });

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!['GET', 'PUT', 'PATCH'].includes(req.method)) return json(req, { error: 'method' }, 405);
  const store = getStore({ name: 'valoracio', consistency: 'strong' });
  if (req.method === 'GET') return json(req, (await store.get('marks', { type: 'json' })) || {});
  let body;
  try { body = await req.json(); } catch { return json(req, { error: 'json' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(req, { error: 'format' }, 400);
  const clean = {};
  for (const [k, v] of Object.entries(body)) {
    if (/^[a-z0-9-]{1,40}$/.test(k) && (v === 'fav' || v === 'out' || (req.method === 'PATCH' && v === null))) clean[k] = v;
  }
  if (Object.keys(clean).length > 300) return json(req, { error: 'massa' }, 400);
  if (req.method === 'PUT') {
    await store.setJSON('marks', clean);
    return json(req, clean);
  }
  // Cada dispositiu envia només els estils tocats. Si un altre ha escrit mentrestant, rellegim les marques.
  for (let attempt = 0; attempt < 5; attempt++) {
    const { blobs } = await store.list({ prefix: 'marks' });
    const current = blobs.find((b) => b.key === 'marks');
    const merged = current ? { ...await store.get('marks', { type: 'json' }) } : {};
    for (const [id, value] of Object.entries(clean)) {
      if (value === null) delete merged[id]; else merged[id] = value;
    }
    if (Object.keys(merged).length > 300) return json(req, { error: 'massa' }, 400);
    const condition = current ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
    if ((await store.setJSON('marks', merged, condition)).modified) return json(req, merged);
  }
  return json(req, { error: 'conflicte' }, 409);
};

export const config = { path: '/api/valoracio' };
