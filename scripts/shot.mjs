// Fa una captura d'un estil a través del servidor de captures.
// node scripts/shot.mjs <estil> [x z h]   (x, z en metres dins 0..12000; h = alçada de càmera, 140..~9000)
// Vistes útils: centre 6800 5600 2200 · casc antic 6650 5250 700 · tot el terme (sense x z h)
const [style = 'maqueta', x, z, h] = process.argv.slice(2);
const q = new URLSearchParams({ style });
if (x) q.set('x', x);
if (z) q.set('z', z);
if (h) q.set('h', h);
const r = await (await fetch(`http://localhost:${process.env.PORT || 5199}/shot?${q}`)).json();
console.log(r.file ? `captura: ${r.file}\nfotograma: ${r.frameMs} ms a 1280×800 (orientatiu)` : 'sense captura');
if (r.errors.length) console.log('ERRORS:\n' + r.errors.join('\n---\n'));
