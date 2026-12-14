'use strict';
/**
 * bash-gate-decision-memo.js — lo que el freno de escrituras ya averiguó mientras decide un solo comando.
 *
 * Un guion largo hacía las mismas preguntas a git cientos de veces: la rama principal del remoto una vez por cada `git`
 * del guion (924 llamadas, 75 distintas, 15 s; T-1106). Mientras el freno decide no corre nada del comando, así que el
 * repo no cambia y la respuesta es la misma. Sólo se guardan lecturas de git: el disco sí puede cambiar durante una
 * decisión (el freno crea carpetas suyas entre una lectura y otra). Entre dos decisiones el repo cambia: fuera de
 * `conMemoriaDeUnaDecision` no se guarda nada, y cada decisión empieza vacía.
 *
 *   conMemoriaDeUnaDecision(() => decidir(evento))
 *   recordado('git', clave, () => preguntarle(...))   // fuera de una decisión, pregunta siempre
 */

let memoria = null;

/** Corre `fn` con una memoria nueva; si ya hay una (una decisión adentro de otra), usa la misma. */
function conMemoriaDeUnaDecision(fn) {
  if (memoria) return fn();
  memoria = new Map();
  try { return fn(); } finally { memoria = null; }
}

/** El valor guardado de `clave` en `espacio`, o el que da `calcular()` (y se guarda, si hay una decisión en curso). */
function recordado(espacio, clave, calcular) {
  if (!memoria) return calcular();
  let m = memoria.get(espacio);
  if (!m) { m = new Map(); memoria.set(espacio, m); }
  if (m.has(clave)) return m.get(clave);
  const v = calcular();
  m.set(clave, v);
  return v;
}

module.exports = { conMemoriaDeUnaDecision, recordado };
