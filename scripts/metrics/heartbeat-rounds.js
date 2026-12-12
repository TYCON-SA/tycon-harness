'use strict';
/**
 * heartbeat-rounds.js — LA cuenta de vueltas de revisión de una corrida, sobre su volcado ya leído.
 *
 * La usan el latido de la retrospectiva y la vista de corridas: una sola función, para que las dos páginas digan lo
 * mismo. Vive aparte del latido porque la vista de corridas la carga también dentro del sitio, y el latido entero
 * arrastra piezas que el sitio no lleva. Por eso este archivo no carga nada.
 */

// Las claves numéricas ≥ 1 de un objeto, ordenadas, y la más alta (null si no hay ninguna).
function ultimaVuelta(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { max: null, vueltas: [] };
  const vueltas = Object.keys(obj).filter((k) => /^\d+$/.test(k)).map(Number).filter((n) => n >= 1).sort((a, b) => a - b);
  return { max: vueltas.length ? vueltas[vueltas.length - 1] : null, vueltas };
}

// La clave numérica ≥ 1 más alta de `revisores.por_vuelta` (la vuelta de cada lanzamiento según el registro) y, si no
// hay, la de `marker.iterations` (las fotos). Null si no registra ninguna.
// Nota: `costo.iteraciones` del volcado NO son vueltas — cuenta las veces que se calculó el set de
// revisores (eventos step5-start): acertó 17 de 43 contra los revisores medidos.
function vueltaDeVolcado(d) {
  if (!d || typeof d !== 'object') return null;
  const porVuelta = ultimaVuelta(d.revisores && d.revisores.por_vuelta);
  if (porVuelta.max !== null) return { value: porVuelta.max, fuente: 'revisores.por_vuelta', vueltas: porVuelta.vueltas };
  const fotos = ultimaVuelta(d.marker && d.marker.iterations);
  if (fotos.max !== null) return { value: fotos.max, fuente: 'marker.iterations', vueltas: fotos.vueltas };
  return null;
}

module.exports = { ultimaVuelta, vueltaDeVolcado };
