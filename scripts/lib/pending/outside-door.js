'use strict';
/*
 * outside-door.js — los pendientes que alguien escribió fuera de la puerta (T-596).
 *
 * Desde la mudanza, un pendiente del equipo se anota sólo por scripts/lib/pending/pending.js (el tablero, o la plataforma
 * que elija el perfil). Los dos archivos donde se escribían antes quedaron congelados: `tasks/todo.md` (las deudas, un
 * renglón `- [ ] [CLAVE] …` por pendiente abierto) y `guides/guide-update-proposals.md` (las propuestas de guías, una
 * sección `## <clave> — … — ⏳ PENDIENTE` por propuesta). Este módulo compara dos versiones de uno de esos archivos y
 * dice qué pendientes abrió la segunda. Lo usa el control del commit (scripts/ci/check-frozen-pending.js).
 *
 * Qué cuenta como abrir: comparado con el commit anterior, aparece una clave abierta que no estaba abierta (un renglón
 * nuevo, o uno tachado que vuelve a `- [ ]`), un renglón abierto más con una clave que ya estaba abierta (un código, un
 * pendiente), o una sección de propuesta pendiente con una clave que el archivo no tenía.
 * No cuentan: reescribir el texto de un pendiente que ya estaba, cerrarlo, moverlo de lugar, los pasos de un pendiente
 * (con dos espacios o más adelante), ni cambiarle el estado a una propuesta. Por eso se compara por clave y no por
 * renglones agregados del diff. Un renglón abierto sin clave cuenta por su texto.
 *
 * Sólo cuentan los archivos congelados: los que llevan la marca `<!-- congelado: T-596 -->` (la escribe la mudanza,
 * scripts/tools/move-pending.js del privado) antes o después del commit. Un `tasks/todo.md` de un producto que guarda el
 * plan de una sesión no está congelado y no se mira.
 *
 * Los fines de renglón de Windows (`\r\n`) se leen igual que los de Unix.
 *
 * Uso desde otro módulo: `abiertos(file, antes, despues)` → `[{ kind, key }]`.
 * Casos: scripts/tests/pending-outside-door.test.js
 */

const TODO = 'tasks/todo.md';
const PROPOSALS = 'guides/guide-update-proposals.md';
// una casilla abierta de primer nivel (hasta un espacio adelante), con cualquiera de las tres viñetas y uno o más
// espacios o tabuladores después de la viñeta y de la casilla: la lectura que tenía el control de las aprobaciones de
// la lista, retirado en T-639
const ABIERTA = /^ ?[-*+][ \t]+\[ \][ \t]+(.*)$/;
const CLAVE = /^\[([A-Za-z0-9._:-]+)\]/;
const SECCION = /^## (.+)$/;
// la marca que deja la mudanza en un archivo congelado
const MARCA = '<!-- congelado: T-596 -->';
const congelado = (...textos) => textos.some((t) => String(t || '').includes(MARCA));

const lineas = (t) => String(t || '').split(/\r?\n/);
const normal = (t) => t.replace(/\s+/g, ' ').trim().slice(0, 200);

/** Cuántos renglones abiertos tiene cada clave de un `todo.md`: `Map<clave, cantidad>`. */
function cuentasDeTodo(texto) {
  const out = new Map();
  for (const l of lineas(texto)) {
    const m = l.match(ABIERTA);
    if (!m) continue;
    const c = m[1].match(CLAVE);
    const k = c ? c[1] : `texto:${normal(m[1])}`;
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
}

/** Las claves abiertas de un `todo.md`: la clave entre corchetes, o el texto del renglón si no tiene. */
const abiertasDeTodo = (texto) => new Set(cuentasDeTodo(texto).keys());

// el estado de una propuesta va al final del título, después del último « — »: cambiarlo no la hace otra
const ESTADO = /⏳|✅|❌|🟡|📝|PENDIENTE|DESCARTAD|IMPLEMENTAD|CERRAD|RESUELT|TENTATIVA/;

/** Las secciones de la lista de propuestas: `Map<clave, pendiente>`. La clave es el título sin su estado del final. */
function seccionesDePropuestas(texto) {
  const out = new Map();
  for (const l of lineas(texto)) {
    const m = l.match(SECCION);
    if (!m) continue;
    const titulo = m[1].trim();
    const i = titulo.lastIndexOf(' — ');
    const conEstado = i > 0 && ESTADO.test(titulo.slice(i));
    const clave = normal(conEstado ? titulo.slice(0, i) : titulo);
    const pendiente = /⏳|PENDIENTE/.test(titulo) && !/✅|❌|DESCARTAD|IMPLEMENTAD|CERRAD/.test(titulo);
    out.set(clave, (out.get(clave) || false) || pendiente);
  }
  return out;
}

/** Lo que abrió un cambio de `antes` a `despues` en un archivo. `[{ kind, key }]`. */
function abiertos(file, antes, despues) {
  if (file.endsWith(PROPOSALS)) {
    const a = seccionesDePropuestas(antes);
    const d = seccionesDePropuestas(despues);
    return [...d].filter(([k, pend]) => pend && !a.has(k)).map(([k]) => ({ kind: 'propuesta-guia', key: k }));
  }
  // un código, un pendiente: un segundo renglón abierto con la clave de uno que ya estaba también abre uno
  const a = cuentasDeTodo(antes);
  return [...cuentasDeTodo(despues)].filter(([k, n]) => n > (a.get(k) || 0)).map(([k]) => ({ kind: 'deuda', key: k }));
}

module.exports = { abiertos, abiertasDeTodo, seccionesDePropuestas, congelado, TODO, PROPOSALS, MARCA };
