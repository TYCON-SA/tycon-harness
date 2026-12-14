'use strict';
/**
 * bash-gate-decision-memo.js — lo que el freno de escrituras ya averiguó mientras decide un solo comando.
 *
 * Un guion largo hacía las mismas preguntas a git cientos de veces: la rama principal del remoto una vez por cada `git`
 * del guion (924 llamadas, 75 distintas, 15 s; T-1106). Mientras el freno decide no corre nada del comando, así que el
 * repo no cambia y la respuesta es la misma. Se guardan lecturas de git y lo que sale sólo de un texto ya leído
 * (`guionUnaVez`), nunca una consulta al disco: puede cambiar durante una decisión (el freno crea carpetas suyas entre
 * una lectura y otra). Entre dos decisiones el repo cambia: fuera de `unaDecision` no se guarda nada, y cada decisión
 * empieza vacía.
 *
 *   unaDecision(() => decidir(evento))
 *   recordado('git', clave, () => preguntarle(...))   // fuera de una decisión, pregunta siempre
 */

let memoria = null;

/** Corre `fn` con una memoria nueva; si ya hay una (una decisión adentro de otra), usa la misma. */
function unaDecision(fn) {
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

/**
 * `analizar(g)`, una vez por guion en cada decisión: un comando con varias lecturas (`variantesConSeparador`) analizaba
 * en cada una los mismos guiones y sus módulos (1.200 análisis de 120 guiones, 15 s; T-1130). El resultado sale sólo del
 * texto, del intérprete, de los argumentos y de si se leen los comentarios: todo eso es la clave. `modo` es
 * `modoDeLectura`: si al analizarlo se apagó un comentario, se vuelve a decir cada vez, porque de eso depende la segunda
 * lectura del comando. Quien recibe el resultado no lo cambia: es el mismo objeto para todos.
 */
function guionUnaVez(g, analizar, modo) {
  const clave = `${JSON.stringify([modo().leerComentarios, g.interprete, g.argv])}\0${g.texto}`;
  const { valor, apago } = recordado('guion', clave, () => {
    const antes = modo().apagoAlgo;
    modo({ apagoAlgo: false });
    try {
      const v = analizar(g);
      return { valor: v, apago: modo().apagoAlgo };
    } finally {
      modo({ apagoAlgo: antes || modo().apagoAlgo });
    }
  });
  if (apago) modo({ apagoAlgo: true });
  return valor;
}

module.exports = { unaDecision, recordado, guionUnaVez };
