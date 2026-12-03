'use strict';
/**
 * closure-blocks.js — lo que todavía frena el cierre, para decirlo junto con la firma que se ofrece.
 *
 * Los cierres de los revisores se miran uno detrás de otro y cada uno sale con su propio cartel: el que ofrece eximir a un
 * revisor sin reporte (o un crítico eximido sin el ok de una persona) no sabía si el conteo de revisores estaba en rojo.
 * La persona firmaba, y el cierre seguía frenado por otra cosa (2.1 del reporte de fricción de un dev: «dos frenos
 * encadenados, se ve uno; firma al vacío»). Antes de ofrecer una firma, el cartel nombra lo demás que frena y que esa
 * firma no destraba.
 *
 * Sólo lee: el conteo del marcador (`checks.advisors`), los críticos eximidos sin el ok de una persona
 * (critical-waivers.js) y los críticos de seguridad o de datos abiertos (review-rounds.js). Lo que no se pudo leer no se
 * dice como un freno: lo dice el cierre que lo mira.
 *
 * Casos: tests/reported-criticals.test.js (AntesDeFirmar_NombraLosOtrosFrenos).
 */

/**
 * Lo que frena además de lo que el cartel ya dice, una frase cada uno. `omitir`: lo que ese cartel ya nombra
 * ('eximidos', 'abiertos').
 */
function otrosFrenos({ marker, rd, omitir = [] }) {
  const out = [];
  try {
    const st = marker && marker.checks ? marker.checks.advisors : undefined;
    const prov = marker && marker.checksProvenance ? marker.checksProvenance.advisors : undefined;
    // un rojo esperado de la matriz no frena el cierre: no se nombra
    if (st !== undefined && st !== 'green' && !String(st).startsWith('rojo-esperado')) {
      out.push(`el conteo de revisores no está en verde (checks.advisors=${st || 'vacío'}): se registra con run-check advisors -- pipeline.js check-count`);
    } else if (st === 'green' && prov !== undefined && prov !== 'run-check' && prov !== 'manual-forced') {
      // en verde por una lista dada por el agente: el cierre de los revisores no lo acepta
      out.push(`el conteo de revisores está en verde por una lista dada a mano (provenance=${prov}), no por el registro: se registra con run-check advisors -- pipeline.js check-count`);
    } else if (st === 'green') {
      // el verde es de una vuelta anterior: la última vuelta tomó su foto después del conteo
      const at = Date.parse(marker.checksAt && marker.checksAt.advisors);
      const fotos = Object.values(marker.iterations || {}).map((x) => Date.parse(x && x.ts)).filter(Number.isFinite);
      if (Number.isFinite(at) && fotos.length && Math.max(...fotos) > at) {
        out.push('el conteo de revisores en verde es de una vuelta anterior: se vuelve a registrar con run-check advisors -- pipeline.js check-count');
      }
    }
  } catch (_e) { /* no se pudo leer: no se dice como freno */ }
  if (rd && !omitir.includes('eximidos')) {
    try {
      const v = require('./critical-waivers.js').verificarExenciones(rd, { story: marker && marker.storyId });
      if (v.faltan && v.faltan.length) out.push(`${v.faltan.length} crítico(s) eximido(s) sin el ok de una persona`);
    } catch (_e) { /* lo dice su cierre */ }
  }
  if (rd && !omitir.includes('abiertos')) {
    try {
      const rr = require('./review-rounds.js');
      const b = rr.abiertos(rr.hallazgosDe(rd).lista || []).filter((a) => a.bloquea);
      if (b.length) out.push(`${b.length} crítico(s) de seguridad o de datos abierto(s): lo decide una persona`);
    } catch (_e) { /* lo dice su cierre */ }
  }
  return out;
}

/** Los renglones que van debajo de la firma ofrecida; vacío si no hay nada más que frene. */
function antesDeFirmar(lista) {
  if (!lista.length) return [];
  return ['   Antes de firmar: el cierre también frena por esto, y la firma que se ofrece acá no lo destraba:', ...lista.map((x) => `     · ${x}`)];
}

module.exports = { otrosFrenos, antesDeFirmar };
