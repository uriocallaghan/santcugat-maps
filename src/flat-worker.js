// Treballador: executa les ordres de dibuix d'una peça de la capa plana (src/flatgen.js) i torna els vèrtexs i els
// índexs (transferits, sense còpia), fora del fil principal.
import { decodeCmds } from './flatgen.js';
self.onmessage = (e) => {
  const { id, buf, qmax } = e.data;
  try {
    const { v, idx } = decodeCmds(buf, qmax);
    self.postMessage({ id, v, idx }, [v.buffer, idx.buffer]);
  } catch (err) { self.postMessage({ id, err: String(err) }); }
};
