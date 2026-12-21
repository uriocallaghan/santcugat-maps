// Auditoria de les piscines cadastrals amb l'ortofoto ICGC (scripts/atlas/audit-pools.py).
// Coordenades locals en decímetres. Els paquets antics tenen ordres separades per a
// cada to, fins i tot en peces diferents. Només els tons interiors són subconjunts.
import exclusions from './pool-exclusions.json' with { type: 'json' };

export function excludedPool(id, ring, scale = 1, inset = false) {
  const town = exclusions[id];
  if (!town || !ring?.length) return false;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of ring) {
    x0 = Math.min(x0, x); z0 = Math.min(z0, z);
    x1 = Math.max(x1, x); z1 = Math.max(z1, z);
  }
  const k = 10 / scale;
  x0 *= k; z0 *= k; x1 *= k; z1 *= k;
  // 10 cm cobreixen l'arrodoniment de l'índex i les dues quantitzacions.
  if (!inset) return town[0].some(([a,b,c,d]) =>
    Math.abs(x0-a)<1 && Math.abs(z0-b)<1 && Math.abs(x1-c)<1 && Math.abs(z1-d)<1);
  const contains = ([a,b,c,d]) => x0>=a-1 && z0>=b-1 && x1<=c+1 && z1<=d+1;
  return town[0].some(contains) && !town[1].some(contains);
}
