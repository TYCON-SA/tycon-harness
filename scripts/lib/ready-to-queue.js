'use strict';
/**
 * scripts/lib/ready-to-queue.js — el veredicto único de «¿listo para encolar?» de un pedido, con sus motivos.
 *
 * POR QUÉ EXISTE. Un pedido con todos sus controles a la vista en verde podía entrar a main con algo que ningún control
 * miró: el análisis de CodeQL sin correr o en rojo en la mezcla, un hallazgo de calidad nuevo, o main con un hallazgo
 * abierto que había que arreglar antes. Cada sesión lo revisaba a mano, con memorias. Esta función lo decide una vez, sin
 * red, sobre lo que ya trae la lista de pedidos de la capa de plataforma (`change-request.list`) y la calidad de main
 * (`quality-findings.list`). La usan el comando `scripts/tools/ready-to-queue.js` y el re-encolado de fondo
 * (`scripts/hooks/stuck-pr-notice.js`).
 *
 * QUÉ CONTESTA: `{ listo, motivos: [{ codigo, texto }] }`, con los motivos en el orden en que hay que resolverlos.
 * `listo` es true sólo sin ningún motivo. Lo que no se sabe (sin la lectura, con un estado que no se conoce) es un motivo:
 * nunca «sí».
 *
 *   borrador        el pedido es un borrador
 *   en-cola         ya está en la cola (o no se sabe si está)
 *   choque          choca con su destino
 *   revision        la revisión exigida no está aprobada
 *   no-limpio       la plataforma no lo da por limpio para entrar
 *   ci              sus comprobaciones de la punta no están en verde
 *   analisis        su análisis de seguridad no está en verde: sin correr, en rojo o corriendo, alertas en la punta o en
 *                   la mezcla, o hallazgos de calidad nuevos (el `codeScanning` del conector)
 *   sin-id          la plataforma no dio su identificador: sin él no se puede encolar
 *   calidad-main    main de su repo tiene hallazgos de calidad abiertos, o no se sabe
 */

// lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>` (como el aviso de arranque)
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
// el motivo de una lectura que dijo que no, en una línea y sin etiquetas
const motivoBreve = (x) => limpio(String((x && (x.detail || x.reason)) || '').replace(/<[^>]*>/g, ' '), 120) || 'sin motivo';
// el identificador opaco que da la plataforma (base64: también `+` y `/`); nunca empieza con `-`
const ID_PEDIDO = /^[A-Za-z0-9_=+/][A-Za-z0-9_=+/-]*$/;

/** Por qué el análisis de seguridad del pedido no deja darlo por listo, o null (`no-aplica` y `verde` no frenan). */
function analisisNoVerde(p) {
  const a = p && p.codeScanning;
  if (!a || a.estado === 'verde' || a.estado === 'no-aplica') return null;
  return limpio(a.motivo || `el análisis de seguridad está ${a.estado}`, 120);
}

/**
 * Por qué la calidad de main del repo no deja encolar, o null si está en cero o apagada. `lectura` es la respuesta de
 * `quality-findings.list` (`{ ok, value }` o `{ ok: false, reason, detail }`); sin ella, no se sabe.
 */
function calidadDeMain(lectura, nombre) {
  const noSe = (por) => `no sé si main de ${nombre} tiene hallazgos de calidad abiertos (${por}): sin saberlo no lo encolo`;
  if (!lectura || typeof lectura !== 'object') return noSe('no hay una lectura de hoy');
  if (lectura.reason === 'no_soportado') return null;
  if (!lectura.ok) return noSe(motivoBreve(lectura));
  if (!Array.isArray(lectura.value)) return noSe('la lectura no trajo una lista');
  if (!lectura.value.length) return null;
  const [h] = lectura.value.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.number - a.number);
  const n = lectura.value.length;
  return `main de ${nombre} tiene ${n >= 100 ? '100 o más' : n} ${n > 1 ? 'hallazgos de calidad abiertos' : 'hallazgo de calidad abierto'}`
    + ` (el más nuevo, #${Number(h.number)} ${limpio(h.rule, 80)}): se arregla con un pedido antes de encolar el siguiente`;
}

/**
 * El veredicto de un pedido de la lista de la capa. `calidad` es la lectura de calidad de main de su repo; `undefined`
 * no se mira (quien llama ya la mira aparte); `null` es «no hay lectura». `nombre` nombra el repo en los textos.
 */
function veredicto(p, { calidad, nombre = 'su repo' } = {}) {
  const motivos = [];
  const m = (codigo, texto) => motivos.push({ codigo, texto });
  if (!p || typeof p !== 'object') return { listo: false, motivos: [{ codigo: 'no-medido', texto: 'no hay datos del pedido' }] };
  if (p.draft) m('borrador', 'es un borrador');
  if (p.inQueue === true) m('en-cola', 'ya está en la cola');
  else if (p.inQueue !== false) m('en-cola', 'no sé si ya está en la cola');
  if (p.mergeState === 'conflict') m('choque', 'choca con su destino: traé main y resolvé el choque');
  if (p.reviewDecision === 'CHANGES_REQUESTED') m('revision', 'le pidieron cambios');
  else if (p.reviewDecision === 'REVIEW_REQUIRED') m('revision', 'le falta la aprobación');
  else if (p.reviewDecision != null && p.reviewDecision !== 'APPROVED') m('revision', `la revisión dice ${limpio(p.reviewDecision, 30)}`);
  if (p.mergeStatus !== 'CLEAN') m('no-limpio', `no está limpio (${limpio(p.mergeStatus || 'sin estado', 20)})`);
  if (p.ciState !== 'SUCCESS') m('ci', `sus comprobaciones no están en verde (${limpio(p.ciState || 'sin leer', 20)})`);
  const sinAnalisis = analisisNoVerde(p);
  if (sinAnalisis) m('analisis', `su análisis de seguridad no está en verde (${sinAnalisis})`);
  if (!ID_PEDIDO.test(String(p.nodeId || ''))) m('sin-id', 'la plataforma no dio su identificador: sin identificador no se puede encolar');
  if (calidad !== undefined) {
    const c = calidadDeMain(calidad, nombre);
    if (c) m('calidad-main', c);
  }
  return { listo: motivos.length === 0, motivos };
}

module.exports = { veredicto, analisisNoVerde, calidadDeMain };
