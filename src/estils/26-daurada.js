// Hora daurada: Sol arran de les teulades, ombres de cent metres
export default {
  id: 'daurada',
  name: 'Hora daurada',
  sub: 'Sol arran de les teulades, ombres de cent metres',
  ui: 'light',
  bg: '#ece2d5',
  sea: ['#bcbcac', '#2b373d'], // arran de costa i mar endins
  sun: [252, 15, '#ffc98a', 2.2],
  amb: ['#6d7cae', 0.66],
  cls: {
    base: '#c9b48e',
    field: '#d9bf86',
    grass: '#9ba763',
    scrub: '#8a915d',
    bare: '#d8c09a',
    forest: '#56693f',
    res: '#a9a77f',
    ind: '#bfb5a6',
    edu: '#c8b597',
    cem: '#a5a37e',
    golf: '#93ab66',
    park: '#8ea763',
    sport: '#c0b49a',
    track: '#cf8d72',
    water: '#5e8f9a'
  },
  // camins de terra trepitjada: més clars que qualsevol sòl (base, camps, terra nua). Si s'hi assemblen, desapareixen
  // fora del bosc i les cases de pagès queden soltes al mig del camp
  roles: { pool: '#3f9cab', poolrim: '#e6dccb', track: '#f6e8cb', path: '#f1e1c0', footway: '#f3e9d6' },
  roof: ['#cfa688', '#e2cdb8', '#e9dfcf', '#d8d6d2', '#ece3d6'],
  post: { exposure: 1.3, contrast: 0.26, sat: 1.0, tint: '#fff6ea', vignette: 0.25, glow: 0.35 },
};
