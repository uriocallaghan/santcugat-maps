// Posició en temps real dels trens de l'FGC (S1 i S2) dins el terme municipal de Sant Cugat del Vallès.
// Font pública: dadesobertes.fgc.cat (dataset posicionament-dels-trens).
//
// Anti-saturació:
//  - memòria cau compartida a la CDN de Netlify (durable) fins a la propera captura d'FGC (~2 min): 1 sola petició a FGC
//    per captura per a tots els usuaris (i cada 15 s com a molt si FGC va tard);
//  - filtratge en origen (només línies S1/S2 dins la caixa de les 8 estacions de Sant Cugat);
//  - silenci nocturn fora de l'horari de servei d'FGC (0 crides a FGC de matinada);
//  - projecció WGS84 -> coordenades locals (x, z) feta aquí (zero dependències al navegador).

const ALLOWED = /^(https:\/\/(santcugat\.uriocallaghan\.com|([a-z0-9-]+--)?sant-cugat-des-de-dalt\.netlify\.app)|http:\/\/localhost:\d+)$/;
const cors = (req) => {
  const o = req.headers.get('origin') || '';
  return ALLOWED.test(o)
    ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-expose-headers': 'age', vary: 'origin' }
    : {};
};

// Caixa de public/data/map.json (EPSG:25831)
const MIN_E = 416500;
const MAX_N = 4596500;

// Caixa WGS84 ajustada a les 8 estacions del terme municipal de Sant Cugat:
// LP (Les Planes), LF (La Floresta), VD (Valldoreix), SC (Sant Cugat Centre),
// MS (Mira-sol), HG (Hospital General), VO (Volpelleres) i SJ (Sant Joan),
// amb un marge de ~500 m als extrems per a una entrada/sortida suau.
const FGC_URL =
  'https://dadesobertes.fgc.cat/api/explore/v2.1/catalog/datasets/posicionament-dels-trens/records?' +
  new URLSearchParams({
    select: 'id,lin,geo_point_2d,dir,origen,desti,estacionat_a,en_hora,tipus_unitat',
    where: "lin IN ('S1','S2') AND in_bbox(geo_point_2d, 41.422, 2.036, 41.496, 2.098)",
    limit: '40',
  }).toString();

// Metadades del mateix conjunt: data_processed és quan FGC hi va carregar la darrera captura. Les posicions són les
// del feed GTFS-RT d'FGC amb marca de temps ~4 s anterior (comprovat el 2/12/2026), i es publiquen cada ~2 min
// (de vegades se'n salta una). Sense aquesta hora, el mapa mostrava com a «ara» posicions de fins a 2-4 min enrere.
const FGC_META_URL = 'https://dadesobertes.fgc.cat/api/explore/v2.1/catalog/datasets/posicionament-dels-trens';
const SAMPLE_LEAD_MS = 4000;
const PERIOD_MS = 120000;

// Horari de servei S1/S2 al pas per Sant Cugat (hora local Europe/Madrid), segons el GTFS d'FGC (desembre 2026):
//  - feiners: darrer tren ~00:35 (01:04 la nit de dg a dl) i primer a les 04:32
//  - dissabtes, diumenges i festius: darrer a les 02:46 i primer a les 05:19
// Com que els festius cauen qualsevol dia, el silenci és només la franja en què no hi passa cap tren cap nit: de 03:10
// a 04:20 (abans, de 01:00 a 04:55 els feiners: s'amagaven els primers trens del matí i els de les nits de festiu).
const madridFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function isFgcServiceOpen(now = new Date()) {
  const parts = Object.fromEntries(madridFmt.formatToParts(now).map((p) => [p.type, p.value]));
  const mins = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  return !(mins >= 190 && mins < 260);
}

// Projecció WGS84 -> EPSG:25831 (UTM fus 31N, el·lipsoide GRS80; precisió < 1 mm)
export function wgs84ToLocal(lat, lon) {
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const phi = (lat * Math.PI) / 180;
  const lam = ((lon - 3) * Math.PI) / 180;
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  const tanP = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * sinP * sinP);
  const T = tanP * tanP;
  const C = ep2 * cosP * cosP;
  const A = cosP * lam;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const M =
    a *
    ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi));
  const E =
    500000 +
    k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120);
  const No =
    k0 *
    (M +
      N *
        tanP *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  return [Math.round((E - MIN_E) * 10) / 10, Math.round((MAX_N - No) * 10) / 10];
}

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'method' }), {
      status: 405,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) },
    });
  }

  const ts = Date.now();
  if (!isFgcServiceOpen(new Date(ts))) {
    return new Response(JSON.stringify({ ts, closed: true, trains: [] }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=60',
        'netlify-cdn-cache-control': 'public, durable, s-maxage=300',
        ...cors(req),
      },
    });
  }

  try {
    const opts = () => ({ headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    const getProcessed = () =>
      fetch(FGC_META_URL, opts())
        .then((m) => (m.ok ? m.json() : null))
        .then((m) => Date.parse(m?.metas?.default?.data_processed || ''))
        .catch(() => NaN);
    const getRecords = async () => {
      const r = await fetch(FGC_URL, opts());
      if (!r.ok) throw new Error(`FGC HTTP ${r.status}`);
      return r.json();
    };
    // l'hora de la captura es llegeix abans i després de les posicions: si FGC n'ha publicat una de nova entremig, no
    // sabríem de quina són les posicions (i el previst aniria 2 min desfasat). En aquest cas, es tornen a demanar.
    // (en sèrie, no en paral·lel: si no, les posicions podrien ser anteriors a la primera lectura de l'hora)
    const before = await getProcessed();
    let data = await getRecords();
    let processed = await getProcessed();
    if (Number.isFinite(before) && Number.isFinite(processed) && before !== processed) data = await getRecords();
    else if (!Number.isFinite(before)) processed = NaN; // (sense la lectura d'abans no podem garantir-ho)
    const now = Date.now();
    // hora de la captura (si no hi ha metadades: desconeguda; suposem mig període)
    const dataTs = Number.isFinite(processed) && processed <= now + 5000 ? processed - SAMPLE_LEAD_MS : now - PERIOD_MS / 2;
    // propera captura esperada: si ja hauria d'haver arribat (FGC va tard), tornem a mirar d'aquí a poc
    let next = (Number.isFinite(processed) ? processed : now) + PERIOD_MS + 3000;
    if (next < now + 10000) next = now + 15000;
    const sMax = Math.max(5, Math.min(60, Math.round((next - now) / 1000)));
    const trains = [];
    for (const rec of data.results || []) {
      const p = rec.geo_point_2d;
      if (!p || typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      const [x, z] = wgs84ToLocal(p.lat, p.lon);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      const lin = String(rec.lin || '').trim();
      if (lin !== 'S1' && lin !== 'S2') continue;
      trains.push({
        id: String(rec.id || '').trim(),
        lin,
        x,
        z,
        dir: rec.dir === 'D' ? 'D' : 'A',
        st: String(rec.estacionat_a || '').trim() || null,
        o: String(rec.origen || '').trim() || null,
        d: String(rec.desti || '').trim() || null,
        ok: rec.en_hora !== 'False',
        u: String(rec.tipus_unitat || '').trim() || null,
      });
    }
    // ts: hora de les posicions; now: hora del servidor (el navegador en treu l'antiguitat sense dependre del seu
    // rellotge); next: quan n'esperem de noves. La CDN guarda la resposta fins aleshores (1 crida a FGC per captura).
    return new Response(JSON.stringify({ ts: dataTs, now, next, closed: false, trains }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-cache',
        'netlify-cdn-cache-control': `public, durable, s-maxage=${sMax}, stale-while-revalidate=5`,
        ...cors(req),
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ts, error: String(err?.message || err), trains: [] }), {
      status: 502,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'netlify-cdn-cache-control': 'public, s-maxage=10',
        ...cors(req),
      },
    });
  }
};

export const config = { path: '/api/trens' };
