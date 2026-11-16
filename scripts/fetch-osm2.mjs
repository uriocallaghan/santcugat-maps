// Capes addicionals d'OSM per a la reconstrucció zenital, en consultes petites (els servidors van saturats).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import proj4 from 'proj4';
import { BBOX, RAW } from './config.mjs';
proj4.defs('EPSG:25831', '+proj=utm +zone=31 +ellps=GRS80 +units=m +no_defs');
const [w0, s0] = proj4('EPSG:25831', 'EPSG:4326', [BBOX.minE, BBOX.minN]);
const [e1, n1] = proj4('EPSG:25831', 'EPSG:4326', [BBOX.maxE, BBOX.maxN]);
const bb = `${s0.toFixed(5)},${w0.toFixed(5)},${n1.toFixed(5)},${e1.toFixed(5)}`;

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

for (const [name, body] of Object.entries(PARTS)) {
  const file = RAW + `osm_${name}.json`;
  if (existsSync(file)) { console.log('ja hi és', name); continue; }
  const q = `[out:json][timeout:120];(${body});out geom(${bb});`;
  let ok = false;
  for (let i = 0; i < 12 && !ok; i++) {
    const host = HOSTS[i % HOSTS.length];
    try {
      const r = await fetch(host, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'sant-cugat-map/0.2' },
        body: 'data=' + encodeURIComponent(q),
        signal: AbortSignal.timeout(150000),
      });
      if (r.ok) { await fs.writeFile(file, Buffer.from(await r.arrayBuffer())); ok = true; console.log('ok', name, host); break; }
      console.log(name, host, r.status);
    } catch (e) { console.log(name, host, e.message); }
    await new Promise((s) => setTimeout(s, 4000 * (i + 1)));
  }
  if (!ok) throw new Error('Overpass no respon per a ' + name);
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
  for (let i = 0; i < 10; i++) {
    const r = await fetch(HOSTS[0], { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'sant-cugat-map/0.2' }, body: 'data=' + encodeURIComponent(q) }).catch(() => null);
    if (r?.ok) { await fs.writeFile(fullFile, Buffer.from(await r.arrayBuffer())); console.log('ok polígons sencers', rels.size + ways.size); break; }
    await new Promise((s) => setTimeout(s, 8000 * (i + 1)));
  }
}
