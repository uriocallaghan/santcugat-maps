// Centre UTM de la portada original de Sant Cugat (416500 + 7080, 4596500 - 5040).
export const HOME = { id: '082055', e: 423580, n: 4591460, h: 5200 };
export const MAX_HEIGHT = HOME.h * 1.25;

export function homeView(bbox) {
  return { x: HOME.e - bbox.minE, z: bbox.maxN - HOME.n, h: HOME.h };
}
