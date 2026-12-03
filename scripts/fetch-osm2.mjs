// Capes addicionals d'OSM per a la reconstrucció zenital, en consultes petites (els servidors van saturats).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import proj4 from 'proj4';
import { RAW, osmBounds } from './config.mjs';
proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
const bb = osmBounds((p) => proj4('EPSG:25831', 'EPSG:4326', p));

const PARTS = {
  landuse: `nwr["landuse"](${bb});`,
  natural: `nwr["natural"~"^(wood|scrub|grassland|heath|water|bare_rock|sand|tree_row)$"](${bb});`,
  leisure: `nwr["leisure"~"^(park|garden|pitch|golf_course|swimming_pool|playground|track|stadium|sports_centre)$"](${bb});nwr["amenity"~"^(parking|school|university|grave_yard|college|hospital)$"](${bb});`,
  water: `way["waterway"](${bb});`,
  trees: `node["natural"="tree"](${bb});`,
  paths: `way["highway"~"^(footway|path|track|cycleway|service|steps|bridleway)$"](${bb});`,
  // fanals reals i nodes de la calçada (passos de vianants, semàfors, stops, cediu el pas) per a les marques vials
  lamps: `node["highway"="street_lamp"](${bb});node["man_made"="street_lamp"](${bb});`,
  nodes: `node["highway"~"^(crossing|traffic_signals|stop|give_way)$"](${bb});node["crossing"](${bb});node["railway"="crossing"](${bb});`,
  // tanques de parcel·la (bardisses, murs, reixes) i illetes de trànsit (àrees de calçada i illetes de vianants)
  // ferrocarril: andanes, estacions, topalls, senyals i pals de catenària mapats
  railx: `nwr["railway"~"^(platform|station|halt|buffer_stop|signal|switch)$"](${bb});nwr["public_transport"="platform"](${bb});node["power"="catenary_mast"](${bb});`,
  // mobiliari urbà: bancs, papereres, fonts, aparcabicis, contenidors, pilones, parades de bus i marquesines
  furniture: `node["amenity"~"^(bench|waste_basket|drinking_water|bicycle_parking|recycling|waste_disposal)$"](${bb});nwr["amenity"~"^(fountain|shelter)$"](${bb});node["barrier"="bollard"](${bb});node["highway"="bus_stop"](${bb});node["leisure"="picnic_table"](${bb});node["playground"](${bb});`,
  barriers: `way["barrier"~"^(hedge|wall|fence|retaining_wall)$"](${bb});way["area:highway"](${bb});way["footway"="traffic_island"](${bb});way["traffic_calming"="island"](${bb});`,
};
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

await fs.mkdir(RAW, { recursive: true });

async function downloadLayer(name, query) {
  const file = RAW + `osm_${name}.json`;
  if (existsSync(file)) { console.log('ja hi és', name); return; }
  for (let i = 0; i < 12; i++) {
    const host = HOSTS[i % HOSTS.length];
    try {
      const r = await fetch(host, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'sant-cugat-map/0.2' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(200000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (data.remark || !Array.isArray(data.elements)) throw new Error(data.remark || 'Resposta incompleta');
      if (name === 'muni' && !data.elements[0]?.members?.some((m) => m.role === 'outer' && m.geometry?.length)) throw new Error('Falta el contorn municipal');
      await fs.writeFile(file + '.tmp', JSON.stringify(data));
      await fs.rename(file + '.tmp', file);
      console.log('ok', name, host);
      return;
    } catch (e) { console.log(name, host, e.message); }
    if (i < 11) await new Promise((s) => setTimeout(s, 4000 * (i + 1)));
  }
  throw new Error('Overpass no respon per a ' + name);
}

// El generador necessita el contorn sencer, també on surt de la caixa de dibuix.
await downloadLayer('muni', '[out:json][timeout:120];rel["boundary"="administrative"]["admin_level"="8"]["name"="Sant Cugat del Vallès"];out geom;');
for (const [name, body] of Object.entries(PARTS)) {
  await downloadLayer(name, `[out:json][timeout:120];(${body});out geom(${bb});`);
}

// Els polígons grans que surten de l'àrea arriben retallats; els baixem sencers perquè no quedin talls rectes
const fullFile = RAW + 'osm_full.json';
if (!existsSync(fullFile)) {
  const rels = new Set(), ways = new Set();
  for (const n of ['landuse', 'natural', 'leisure']) {
    for (const e of JSON.parse(await fs.readFile(RAW + `osm_${n}.json`, 'utf8')).elements) {
      if (e.type === 'relation' && e.members?.some((m) => m.geometry?.includes(null))) rels.add(e.id);
      if (e.type === 'way' && e.geometry?.includes(null)) ways.add(e.id);
    }
  }
  const q = `[out:json][timeout:180];(${rels.size ? `relation(id:${[...rels]});` : ''}${ways.size ? `way(id:${[...ways]});` : ''});out geom;`;
  if (rels.size || ways.size) await downloadLayer('full', q);
  else await fs.writeFile(fullFile, JSON.stringify({ elements: [] }));
}
