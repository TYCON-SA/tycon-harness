'use strict';
/**
 * round-seen.js — qué vio cada revisor de una vuelta y si la vieron entera, leído del registro de lanzamientos de la
 * sesión (`advisor-runs/<sid>.jsonl`) y de las vueltas congeladas. Sin dependencias del resto del pipeline: lo carga
 * también el freno de la otra vuelta (steps.js `reviewersRound`), que corre dentro del sitio.
 */
const path = require('path');
const { NO_REVISORES, ADHOC } = require('./advisor-round.js');

function parseJsonl(lineas) {
  const out = [];
  for (const l of Array.isArray(lineas) ? lineas : []) {
    if (typeof l !== 'string' || !l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { /* línea corrupta: se ignora, no rompe */ }
  }
  return out;
}

/**
 * ¿Ese subagente es un REVISOR? Mismos sets que `advisor-round.js` (no se copian: dos listas que
 * nada obliga a moverse juntas se separan solas). Quedan afuera la exploración libre (ADHOC) y los
 * chequeadores de otras etapas (el capturador post-merge, el checker de DoD, el validador…): ésos
 * corren en cualquier momento y moverían el corte hacia adelante, que es la dirección insegura.
 */
function esRevisor(a) {
  return typeof a === 'string' && !ADHOC.has(a) && !NO_REVISORES.has(a);
}

/**
 * Qué versión del cambio vio CADA revisor de una vuelta: la hora en que se lanzó.
 *
 * 🔴 Por qué no alcanza con el último revisor: la foto del aviso se toma al lanzar el último, y sin el recorte al sello
 * de la vuelta, un arreglo hecho mientras corrían los demás quedaría ADENTRO de la foto. El revisor que se lanzó
 * antes del arreglo no lo vio nunca, y el delta de la vuelta siguiente —que mira desde la foto— no
 * lo trae: el revisor se saltea por «superficie no tocada». La hora de lanzamiento de cada uno ya
 * está en el registro que escribe el hook en cada spawn real; no hace falta que nadie la declare.
 *
 * La vuelta se ubica por su `step5-start` con ese número de iteración. Se toma la ÚLTIMA y se
 * extiende hacia atrás sobre los `step5-start` de la misma iteración que la preceden sin otra
 * iteración en el medio (un reintento de `smart-reloop`, o el `--force-full-reloop` que lo sigue):
 * así una sesión que corrió dos stories no mezcla vueltas, y un reintento no corre el inicio hacia
 * adelante. Los lanzamientos se cuentan hasta el `step5-start` de la iteración siguiente.
 *
 * 🔴 Si un revisor se lanzó DOS veces en la vuelta (se cayó y se relanzó), cuenta el PRIMER
 * lanzamiento: no se sabe cuál de los dos informes se usó, y el primero es el que vio menos.
 *
 * Sin vuelta registrada (otra sesión, registro borrado) no se finge nada: `medible: false` con el
 * motivo, y quien llama decide lo conservador.
 *
 * @param {string[]} lineas líneas crudas del `advisor-runs/<sessionId>.jsonl`.
 * @param {number} iter la iteración cuya vuelta se busca.
 * @returns {{medible: boolean, motivo: string|null, inicioMs: number|null,
 *            esperados: Set<string>, lanzamientos: Map<string, number>}}
 */
function vistaPorRevisor(lineas, iter) {
  const vacio = (motivo) => ({ medible: false, motivo, inicioMs: null, esperados: new Set(), lanzamientos: new Map() });
  const parsed = parseJsonl(lineas);
  if (!parsed.length) return vacio('no hay registro de lanzamientos en esta sesión (advisor-runs/<sid>.jsonl vacío o ausente)');
  const esInicio = (d) => d && d.event === 'step5-start';
  let ancla = -1;
  for (let i = parsed.length - 1; i >= 0; i--) {
    if (esInicio(parsed[i]) && parsed[i].iter === iter) { ancla = i; break; }
  }
  if (ancla === -1) return vacio(`el registro no tiene el arranque de la vuelta ${iter} (step5-start con iter ${iter})`);
  let desde = ancla;
  for (let i = ancla - 1; i >= 0; i--) {
    if (!esInicio(parsed[i])) continue;
    if (parsed[i].iter !== iter) break;
    desde = i;
  }
  const esperados = new Set();
  const lanzamientos = new Map();
  let inicioMs = null;
  for (let i = desde; i < parsed.length; i++) {
    const d = parsed[i];
    if (!d) continue;
    if (esInicio(d)) {
      if (i > ancla && d.iter !== iter) break;      // empezó la vuelta siguiente
      const t = Date.parse(d.ts);
      if (Number.isFinite(t) && (inicioMs === null || t < inicioMs)) inicioMs = t;
      for (const a of Array.isArray(d.expected) ? d.expected : []) if (typeof a === 'string') esperados.add(a);
      continue;
    }
    if (typeof d.advisor !== 'string') continue;
    // el renglón de `reviewers-run` se escribe al terminar el proceso: su arranque va en `lanzado_ts`, y sin él no consta
    const t = Date.parse(d.launcher === 'pipeline' ? d.lanzado_ts : d.ts);
    if (!Number.isFinite(t)) continue;
    const previo = lanzamientos.get(d.advisor);
    if (previo === undefined || t < previo) lanzamientos.set(d.advisor, t);
  }
  if (inicioMs === null) return vacio(`el arranque de la vuelta ${iter} no tiene hora legible`);
  return { medible: true, motivo: null, inicioMs, esperados, lanzamientos };
}

/**
 * ¿La vuelta `n` la vieron entera sus revisores? Sí sólo si el marcador tiene su foto con los mismos sellos que la última
 * vuelta sellada con su etiqueta (`rev-iter<n>`), y el registro de lanzamientos (`advisor-runs/<sid>.jsonl`) muestra cada
 * revisor esperado de esa vuelta lanzado después de ese sello (lo mismo que pide la vuelta sin código). El sello y los
 * lanzamientos se buscan en toda la ejecución, no sólo en la sesión actual: después de `adopt-session` los dejó la
 * sesión anterior (frozen-tree.js `vueltasDelMarcador`, advisor-round.js `lineasDeLaEjecucion`). La
 * foto es la de la vuelta (`iterations`, la que toma el gancho al lanzar el último revisor) o, si ésa no quedó, la que
 * pipeline.js toma al sellarla (`fotosAlLanzar`, de esta historia): lleva los mismos sellos, y lo que prueba que la
 * vieron entera es el registro de lanzamientos. Una foto tomada a mano sobre una vuelta pedida y no lanzada, o lanzada a
 * medias, no cuenta. Cualquier duda es no.
 */
function fotoDeLaVuelta(marker, n) {
  const it = marker && marker.iterations && marker.iterations[String(n)];
  if (it && it.sellos) return it;
  const al = marker && marker.fotosAlLanzar && marker.fotosAlLanzar[String(n)];
  return al && al.sellos && String(al.story) === String(marker.storyId || null) ? al : null;
}
function rondaVistaEntera({ stateDir, sid, marker, n }) {
  try {
    const foto = fotoDeLaVuelta(marker, n);
    const sellos = foto && foto.sellos;
    if (!sellos || typeof sellos !== 'object') return false;
    const ft = require('./frozen-tree.js');
    const v = ft.vueltaSelladaDelMarcador(stateDir, marker, sid, `rev-iter${n}`);
    if (!v || !(v.repos || []).length || !v.repos.every((r) => sellos[r.repo] === r.tree)) return false;
    const selloMs = Date.parse(v.ts);
    if (!Number.isFinite(selloMs)) return false;
    const ej = require('./advisor-round.js').lineasDeLaEjecucion({ marker, sid: String(sid).replace(/[/\\]/g, '_'), dir: path.join(stateDir, 'advisor-runs') });
    // un registro de la cadena que no se pudo leer: no se sabe si la vieron entera
    if (ej.problemas.length || !ej.lineas.length) return false;
    const vista = vistaPorRevisor(ej.lineas.map((d) => JSON.stringify(d)), n);
    if (!vista.medible) return false;
    const deLaVuelta = [...vista.esperados].filter((a) => esRevisor(a));
    return deLaVuelta.length > 0 && deLaVuelta.every((a) => { const t = vista.lanzamientos.get(a); return Number.isFinite(t) && t >= selloMs; });
  } catch (_) { return false; }
}


module.exports = { parseJsonl, esRevisor, vistaPorRevisor, fotoDeLaVuelta, rondaVistaEntera };
