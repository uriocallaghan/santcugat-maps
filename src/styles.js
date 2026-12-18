// Estils de mapa. Cada estil reinterpreta les mateixes classes de dades:
// sòl (cls), rols de carrer (roles), cobertes (roof), ús dels edificis (use), arbres, llum i passada final (post).
// Els colors de l'escena es donen en sRGB i es converteixen a lineal; els de post es fan servir tal qual.

// Classes del sòl: 0 terra, 1 conreu, 2 prat, 3 matoll, 4 terra nua, 5 bosc, 6 residencial, 7 industrial,
// 8 equipaments, 9 cementiri, 10 golf, 11 parc, 12 esports, 13 pista d'atletisme, 14 aigua
const CLS = ['base', 'field', 'grass', 'scrub', 'bare', 'forest', 'res', 'ind', 'edu', 'cem', 'golf', 'park', 'sport', 'track', 'water'];
// Ús dels edificis: 0 desconegut, 1 residencial, 2 agrari, 3 industrial, 4 oficines, 5 comerç, 6 equipaments
const USE = ['none', 'res', 'agri', 'ind', 'office', 'retail', 'public'];

const BASE = {
  ui: 'dark',
  bg: '#14181d',
  sun: [238, 40, '#fff0d6', 1.3],
  amb: ['#707fa8', 0.46],
  shadow: 1,
  clouds: 0.42,
  ssao: 0.75, // oclusió ambiental entre volums (patis, peus de façana, ampits, aparells dels terrats)
  cls: { base: '#c4bd9e', field: '#d8cba0', grass: '#98ad74', scrub: '#8a966a', bare: '#d8c8a8', forest: '#5b7350', res: '#a5ab88', ind: '#bdbab2', edu: '#c8bea8', cem: '#a6aa8a', golf: '#8fae74', park: '#8aa970', sport: '#bfbba6', track: '#cf9c8a', water: '#6aa9a8' },
  under: '#3e4a34',
  grain: 1, hill: 1, ao: 0.72,
  lush: 1, // herba vellutada (gra fi de fulles i degradats amplis) a prats, parcs i jardins; 0 = plana
  contour: [0, 10, '#6b5a45'],
  classEdge: [0, '#000000'],
  tree: { on: 1, a: '#40543a', b: '#687d52', c: '#7b875e', flat: 0, shadow: 1, scale: 1 },
  roles: {
    water: '#7fa9a2', path: '#dccdab', track: '#cdb994', footway: '#e5dcc9', cycleway: '#c58a75', sidewalk: '#cbc8bf',
    rail: '#9d968c', railtrack: '#817b74', road: '#606972', marking: '#f1efe7', poolrim: '#ece6d8', pool: '#58c6d6',
    parking: '#6d747d', parkingdirt: '#cfbe9c', pitch: '#84a86c', pitchhard: '#86a5c0', pitchclay: '#cfa08e', pitchline: '#eef0ea', plaza: '#dbd0b9',
    kerb: '#cdc8be', gutter: '#4b5057', garden: '#7f9b5c',
  },
  emit: {},
  lamps: [0, '#ffb060'],
  roof: ['#d7b3a0', '#e2d2c6', '#e6e2d9', '#d6dbde', '#e9e6df'],
  roofReal: 0.85, // material real de cada coberta (0 = només el color de l'estil)
  roofVar: 0.12, wall: '#cfc4b4', wallMix: 0.25,
  buildMode: 0, ramp: ['#000', '#333', '#666', '#999', '#ccc'], rampMax: 40,
  use: ['#cfc9c0', '#d9cfc4', '#c9cfa8', '#a9b4c2', '#b9a9c8', '#d9b49c', '#a8c4be'],
  windows: [0, '#ffc477'], buildFlat: 0,
  post: {},
  mode: 'tone', colors: [], params: [0, 0, 0, 0],
};
const POST = {
  exposure: 1, contrast: 0.28, sat: 1, tint: '#ffffff',
  duo: [0, '#000000', '#808080', '#ffffff'],
  hatch: 0, ink: '#1d1d1b', paper: '#f4efe4',
  halftone: [0, 5],
  edge: [0, 0, 1, '#000000'],
  grid: [0, 100, '#ffffff'],
  scan: 0, glow: 0, grain: 0, paperTex: 0, vignette: 0.12, wobble: 0, posterize: 0,
};

import { CATEGORIES } from './categories.js';
const catOf = Object.fromEntries(CATEGORIES.flatMap((c) => c.ids.map((id) => [id, c.name])));
const mixHex = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
// Cada estil viu en un fitxer propi a ./estils (NN-id.js). L'ordre és el del prefix numèric, agrupat per
// categories (./categories.js): el número que es veu és la posició.
// Si l'estil porta "mode" (un objecte { color, info, glsl }), es registra com a passada final pròpia.
// A producció s'agrupen en una sola petició. En desenvolupament un estil trencat queda aïllat.
async function localStyles() {
  const files = import.meta.glob('./estils/*.js', { import: 'default' });
  const keys = Object.keys(files).sort();
  const loaded = await Promise.allSettled(keys.map(k => files[k]()));
  const styles = [];
  loaded.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value?.id) styles.push(r.value);
    else console.error('Estil amb error:', keys[i], r.reason);
  });
  return styles;
}
const S = import.meta.env.DEV ? await localStyles() : (await import('./style-catalog.js')).default;
export const OWN_MODES = {};
for (const st of S) if (st.mode && typeof st.mode === 'object') OWN_MODES[st.id] = st.mode;

export const STYLES = S.map((st) => ({
  ...BASE,
  ...st,
  cat: catOf[st.id] || 'Altres',
  mode: OWN_MODES[st.id] ? st.id : st.mode || 'tone',
  cls: { ...BASE.cls, ...(st.cls || {}) },
  // els jardins segueixen l'herba de l'estil (neu, nit, tardor…) si l'estil no en diu res
  // la via segueix els colors de l'estil: travesses (formigó) més clares que el balast, carrils d'acer més foscos,
  // andanes com la vorera una mica més clara. Un estil pot fixar-los a roles: { sleeper, railsteel, platform }.
  roles: (() => {
    const r = { ...BASE.roles, ...(st.cls?.grass ? { garden: st.cls.grass } : {}), ...(st.roles || {}) };
    return { sleeper: mixHex(r.railtrack, '#ffffff', 0.38), railsteel: mixHex(r.railtrack, '#000000', 0.58), platform: mixHex(r.sidewalk, '#ffffff', 0.14), manhole: mixHex(r.road, '#000000', 0.3), markingy: mixHex(r.marking, '#d9a400', 0.8), markingg: mixHex(r.marking, '#3f9a5c', 0.8), markingb: mixHex(r.marking, '#2f6fc0', 0.8), ...r, ...(st.roles || {}) };
  })(),
  tree: { ...BASE.tree, ...(st.tree || {}) },
  post: { ...POST, ...(st.post || {}) },
}));
export { CLS, USE, BASE, POST };
