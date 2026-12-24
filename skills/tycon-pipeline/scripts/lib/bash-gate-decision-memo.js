'use strict';
/**
 * bash-gate-decision-memo.js — lo que el freno de escrituras ya averiguó mientras decide un solo comando.
 *
 * Un guion largo hacía las mismas preguntas a git cientos de veces: la rama principal del remoto una vez por cada `git`
 * del guion (924 llamadas, 75 distintas, 15 s; T-1106). Mientras el freno decide no corre nada del comando, así que el
 * repo no cambia y la respuesta es la misma. Se guardan lecturas de git y lo que sale sólo de un texto ya leído
 * (`guionUnaVez`), nunca una consulta al disco: puede cambiar durante una decisión (el freno crea carpetas suyas entre
 * una lectura y otra). Las excepciones son consultas que lo que escribe el freno mientras decide (registros y carpetas de
 * su estado) no puede cambiar, y cada una dice su porqué donde se usa: el recorrido que busca las historias de un repo
 * (`repoConHistorias`: el freno nunca escribe un `.md`), el que busca las que alcanza un `find` (`alcanzadasPorFind`, por
 * lo mismo), la lista de los archivos de control (`archivosDeControles` de
 * lib/topics.js: nunca escribe un guion), el registro de ejecuciones (lib/open-runs.js), la ruta real de las constancias
 * (lib/bash-gate-records.js) y la lectura del texto que corre otro programa (lib/bash-gate-once.js). Entre dos decisiones
 * el repo cambia: fuera de `unaDecision` no se guarda nada, y cada decisión empieza vacía.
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

/**
 * El valor guardado de `clave` en `espacio`, o el que da `calcular()`. Se guarda si hay una decisión en curso y
 * `sirve(valor)`: una respuesta a medias no se guarda, y la próxima vez se calcula de nuevo.
 */
function recordado(espacio, clave, calcular, sirve = () => true) {
  if (!memoria) return calcular();
  let m = memoria.get(espacio);
  if (!m) { m = new Map(); memoria.set(espacio, m); }
  if (m.has(clave)) return m.get(clave);
  const v = calcular();
  if (sirve(v)) m.set(clave, v);
  return v;
}

/**
 * Lo que contesta git a `args` en la carpeta `dir`, una vez por decisión. `correr()` le pregunta y devuelve su salida, o
 * tira si git no salió con 0. Se recuerda lo que git contestó, también una salida con error («no es un repo», «no hay
 * origin»), que se vuelve a tirar igual; un git que no contestó (plazo vencido, no está en el PATH) no se recuerda, y la
 * próxima vez se le pregunta de nuevo, como antes. Un comando que escribe código le preguntaba lo mismo varias veces:
 * la raíz del repo el freno de lo deprecado y el criterio de los repos del arnés, y el remoto del arnés tres veces, una
 * por el enlace de las skills instaladas (11 llamadas, 3 repetidas; T-1154). Opciones:
 *   · `variante`: lo que distingue a quien pregunta con otras variables de entorno (sin las de un gancho de git, por
 *     ejemplo), que puede recibir otra respuesta;
 *   · `porCarpetaReal`: la respuesta no depende de cómo se escribe la carpeta (el remoto), y la misma carpeta por un
 *     enlace es la misma pregunta. Sin eso, la clave es la carpeta tal como se escribió: lo que imprime una ruta (la raíz
 *     del repo) puede salir escrito por el enlace.
 * Fuera de una decisión, pregunta siempre.
 */
function gitRecordado(dir, args, correr, { variante = '', porCarpetaReal = false } = {}) {
  if (!memoria) return correr();
  let carpeta = require('path').resolve(String(dir));
  if (porCarpetaReal) try { carpeta = require('fs').realpathSync.native(carpeta); } catch (_) { /* no existe: git dirá */ }
  const v = recordado('git-respuesta', [variante, porCarpetaReal ? 'real' : 'escrita', carpeta, ...args].join('\0'), () => {
    try { return { salida: correr() }; } catch (e) {
      if (e && typeof e.status === 'number' && !e.signal) return { error: e };
      throw e;
    }
  });
  if (v.error) throw v.error;
  return v.salida;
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

module.exports = { unaDecision, recordado, gitRecordado, guionUnaVez };
