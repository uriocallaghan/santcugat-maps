// Llegeix els GML del cadastre (INSPIRE Buildings) descomprimits a data-raw/catastro/x/<codi>/
// i en treu, dins l'àrea: volums d'edifici (amb plantes i ús) i piscines.
// Resultat a data-raw/catastro/parsed3.json (coordenades locals: x = est, z = sud, en metres). Cada volum porta la
// referència de l'edifici (per ajuntar els volums d'una mateixa casa en una sola teulada).
import fs from 'node:fs';
import readline from 'node:readline';
import { BBOX, SIZE, RAW } from './config.mjs';

const DIR = RAW + 'catastro/x/';
const USE = { '1_residential': 1, '2_agriculture': 2, '3_industrial': 3, '4_1_office': 4, '4_2_retail': 5, '4_3_publicServices': 6 };

async function lines(file, onLine) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'latin1' }), crlfDelay: Infinity });
  for await (const l of rl) onLine(l);
}
function ring(txt) {
  const v = txt.trim().split(/\s+/).map(Number), out = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push([+(v[i] - BBOX.minE).toFixed(2), +(BBOX.maxN - v[i + 1]).toFixed(2)]);
  return out;
}
const inBox = (r) => r.some((p) => p[0] > -50 && p[0] < SIZE + 50 && p[1] > -50 && p[1] < SIZE + 50);

export async function parseCatastro() {
  const out = RAW + 'catastro/parsed3.json';
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, 'utf8'));
  const parts = [], pools = [];
  for (const code of fs.readdirSync(DIR).filter((d) => /^\d+$/.test(d))) {
    const f = (kind) => `${DIR}${code}/A.ES.SDGC.BU.${code}.${kind}.gml`;
    // ús i estat de cada edifici (0 en ús, 1 ruïna, 2 en declivi)
    const use = new Map(), cond = new Map();
    let ref = null;
    await lines(f('building'), (l) => {
      let m;
      if ((m = l.match(/<bu-ext2d:Building gml:id="ES\.SDGC\.BU\.([^"]+)"/))) ref = m[1];
      else if (ref && (m = l.match(/<bu-ext2d:currentUse>([^<]+)</))) use.set(ref, USE[m[1]] || 0);
      else if (ref && (m = l.match(/conditionOfConstruction>([a-z]+)</))) cond.set(ref, { ruin: 1, declined: 2 }[m[1]] || 0);
    });
    // volums
    let cur = null, interior = false, n0 = parts.length;
    await lines(f('buildingpart'), (l) => {
      let m;
      if ((m = l.match(/<bu-ext2d:BuildingPart gml:id="ES\.SDGC\.BU\.([^"_]+)/))) cur = { ref: m[1], rings: [], floors: 0 };
      else if (!cur) return;
      else if (l.includes('<gml:interior>')) interior = true;
      else if (l.includes('<gml:exterior>')) interior = false;
      else if ((m = l.match(/<gml:posList[^>]*>([^<]+)</))) cur.rings.push({ interior, pts: ring(m[1]) });
      else if ((m = l.match(/numberOfFloorsAboveGround>(\d+)</))) cur.floors = +m[1];
      else if (l.includes('</bu-ext2d:BuildingPart>')) {
        // un volum pot tenir diversos polígons: cada exterior amb els seus forats
        if (cur.floors > 0) {
          let poly = null;
          for (const r of cur.rings) {
            if (!r.interior) { if (poly && inBox(poly[0])) parts.push([use.get(cur.ref) || 0, cur.floors, poly, cond.get(cur.ref) || 0, cur.ref]); poly = [r.pts]; }
            else if (poly) poly.push(r.pts);
          }
          if (poly && inBox(poly[0])) parts.push([use.get(cur.ref) || 0, cur.floors, poly, cond.get(cur.ref) || 0, cur.ref]);
        }
        cur = null;
      }
    });
    // piscines
    let pool = false, n1 = pools.length;
    if (fs.existsSync(f('otherconstruction')))
      await lines(f('otherconstruction'), (l) => {
        let m;
        if (l.includes('<bu-ext2d:OtherConstruction ')) pool = true;
        else if (pool && (m = l.match(/<gml:posList[^>]*>([^<]+)</))) { const r = ring(m[1]); if (inBox(r)) pools.push(r); pool = false; }
      });
    console.log(`  cadastre ${code}: ${parts.length - n0} volums, ${pools.length - n1} piscines`);
  }
  const res = { parts, pools };
  fs.writeFileSync(out, JSON.stringify(res));
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`.replace(/ /g, '%20')) await parseCatastro();

// Parcel·les cadastrals (INSPIRE CadastralParcels, servei ATOM: CadastralParcels/08/08204-SANT CUGAT DEL VALLES/A.ES.SDGC.CP.08204.zip)
// descomprimides a data-raw/catastro/cp/<codi>/. Per a cada parcel·la: referència, polígons (exterior + forats) i, dels
// edificis del cadastre de la mateixa referència, l'ús i el nombre d'habitatges.
// Resultat a data-raw/catastro/parcels.json: [ref, ús, habitatges, [[exterior, forat…], …]] en coordenades locals.
export async function parseParcels() {
  const out = RAW + 'catastro/parcels.json';
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, 'utf8'));
  const CP = RAW + 'catastro/cp/', res = [];
  if (!fs.existsSync(CP)) return res;
  for (const code of fs.readdirSync(CP).filter((d) => /^\d+$/.test(d))) {
    // ús i habitatges dels edificis (la referència de l'edifici és la de la parcel·la)
    const info = new Map();
    let ref = null;
    const bf = `${DIR}${code}/A.ES.SDGC.BU.${code}.building.gml`;
    if (fs.existsSync(bf))
      await lines(bf, (l) => {
        let m;
        if ((m = l.match(/<bu-ext2d:Building gml:id="ES\.SDGC\.BU\.([^"]+)"/))) { ref = m[1]; info.set(ref, [0, 0]); }
        else if (ref && (m = l.match(/<bu-ext2d:currentUse>([^<]+)</))) info.get(ref)[0] = USE[m[1]] || 0;
        else if (ref && (m = l.match(/numberOfDwellings>(\d+)</))) info.get(ref)[1] = +m[1];
      });
    let cur = null, n0 = res.length;
    await lines(`${CP}${code}/A.ES.SDGC.CP.${code}.cadastralparcel.gml`, (l) => {
      let m;
      if ((m = l.match(/<cp:CadastralParcel gml:id="ES\.SDGC\.CP\.([^"]+)"/))) cur = { ref: m[1], polys: [], interior: false };
      else if (!cur) return;
      else if (l.includes('<gml:interior>')) cur.interior = true;
      else if (l.includes('<gml:exterior>')) cur.interior = false;
      else if ((m = l.match(/<gml:posList[^>]*>([^<]+)</))) {
        const r = ring(m[1]);
        if (!cur.interior) cur.polys.push([r]); else if (cur.polys.length) cur.polys[cur.polys.length - 1].push(r);
      } else if (l.includes('</cp:CadastralParcel>')) {
        const polys = cur.polys.filter((p) => inBox(p[0]));
        const bi = info.get(cur.ref) || [0, 0];
        if (polys.length) res.push([cur.ref, bi[0], bi[1], polys]);
        cur = null;
      }
    });
    console.log(`  parcel·les ${code}: ${res.length - n0}`);
  }
  fs.writeFileSync(out, JSON.stringify(res));
  return res;
}
