'use strict';
/**
 * bash-gate-once.js — las lecturas de un texto que el freno de escrituras repite dentro de una decisión, una vez.
 *
 * Un comando que corre por nombre un guion largo (`bash x.test.sh`, de 2.300 renglones) tardaba más de 30 s en el
 * freno, y con la máquina cargada pasaba su plazo de 50 s y frenaba un comando legítimo (T-1106, T-1213). Buena parte
 * del tiempo se iba en partir el mismo texto en sus comandos muchas veces: el guion que corre otro programa
 * (`bash x.sh`), una vez por cada regla que lo mira, y los comandos de adentro de cada `$(…)`, igual.
 *
 *   unaVezPorLectura('otro-programa', clave, () => leer(...))
 *   porLectura(module.exports)   // lo que exporta lib/bash-gate-commands.js, recordado por lectura
 *
 * Se guarda con la memoria de una decisión (lib/bash-gate-decision-memo.js): fuera de `unaDecision`, cada llamada lee
 * de nuevo. La clave lleva el modo de lectura de los comentarios: la segunda lectura del comando, con los comentarios
 * sin apagar, ve otros comandos, y no puede recibir lo que leyó la primera. La lectura por otro programa mira en el
 * disco si una palabra es un archivo; entre dos llamadas de la misma lectura no corre nada del comando. Quien recibe la
 * lista no la cambia: se le da una copia. Un error no se guarda: la próxima llamada lee de nuevo y vuelve a tirar.
 */

const { recordado } = require('./bash-gate-decision-memo.js');

const copia = (v) => (Array.isArray(v) ? v.slice() : v);

function unaVezPorLectura(espacio, clave, calcular) {
  // perezoso: bash-gate-targets.js carga las partes que usan esta memoria
  const modo = require('./bash-gate-targets.js').modoDeLectura;
  // si al leer se apagó un comentario, se vuelve a decir cada vez que se usa lo recordado: de eso depende la segunda
  // lectura del comando (como `guionUnaVez`, lib/bash-gate-decision-memo.js)
  const { valor, apago } = recordado(espacio, `${modo().leerComentarios ? 1 : 0}\0${clave}`, () => {
    const antes = modo().apagoAlgo;
    modo({ apagoAlgo: false });
    try {
      const v = calcular();
      return { valor: v, apago: modo().apagoAlgo };
    } finally {
      modo({ apagoAlgo: antes || modo().apagoAlgo });
    }
  });
  if (apago) modo({ apagoAlgo: true });
  return copia(valor);
}

/**
 * Cambia en `exportado` cada función nombrada en `hasta` (sin `hasta`, las dos de lib/bash-gate-commands.js: su tope
 * de largo no deja la lista allá) por la misma, recordada por lectura cuando se la llama con hasta
 * ese número de argumentos (el texto y, si va, su carpeta). Con más (la vuelta recursiva de `comandosAnidados`, con su
 * hondura y sus valores) lee siempre: no es el mismo pedido. Adentro de su módulo se la sigue llamando sin la memoria.
 */
function porLectura(exportado, hasta = { comandosAnidados: 1, comandosPorOtroPrograma: 2 }) {
  for (const [nombre, n] of Object.entries(hasta)) {
    const fn = exportado[nombre];
    exportado[nombre] = (...a) => (a.length > n ? fn(...a) : unaVezPorLectura(nombre, a.map(String).join('\0'), () => fn(...a)));
  }
}

module.exports = { unaVezPorLectura, porLectura };
