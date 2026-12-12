'use strict';
/**
 * pr-messages.js — una sola lectura de los mensajes de los commits de un pedido.
 *
 * POR QUÉ EXISTE. Los commits de un pedido dicen dos cosas: qué fichas resuelve (un renglón «Cierra: T-12» o «Closes:
 * T-12») y, si cambia un control, qué cambia, por qué y su riesgo («Cambia-control:», «Por-que:», «Riesgo:»). Las leen
 * el latido de la retro al entrar a main (pending/close-from-merge.js), la oficina con los commits que le da la
 * plataforma (tools/office.js) y la firma del cambio de control (signature-sources.js). Con lecturas propias se
 * contradicen: el latido cerraría una ficha declarada en la descripción del merge, que la oficina no ve, y la firma
 * pegaría al riesgo un «Cierra: T-n» escrito justo debajo. Acá está la única lectura; los tres la usan.
 *
 * QUÉ LEE. Sólo los mensajes de los commits del pedido. El título y la rama nombran una ficha (la oficina une así el
 * pedido a su fila), pero no la declaran hecha; la descripción del pedido o del merge tampoco cuenta.
 */

// «Cierra: T-12» o «Cierra: T-12, T-13» (o «Closes:»), en un renglón propio y al principio (un ejemplo con sangría, en un
// bloque de código, no cuenta)
const CLOSES_MARK = /^(?:Cierra|Closes):[ \t]*(T-\d+(?:[ \t]*,[ \t]*T-\d+)*)[ \t]*$/gim;
// un renglón que empieza como la marca y no tiene su forma: se dice, para que no quede abierta creyendo que se declaró
const ALMOST_MARK = /^(?:Cierra|Closes)(?:[ \t]*:|[ \t]+T-\d).*$/gim;
// las claves de la explicación de un cambio de control
const EXPLAINS = [['cambia', /^cambia-control$/i], ['porque', /^por-qu[eé]$/i], ['riesgo', /^riesgo$/i]];
// un renglón de cierre, bien o mal escrito («Cierra: T-12», «Closes: #4», «Cierra T-12»): corta el valor de la
// explicación que venía arriba. El juez de la CI (scripts/ci/run-base-controls.sh, `declaraEn`) repite esta regla
const CLOSES_LINE = /^(?:Cierra|Closes)(?:[ \t]*:|[ \t]+T-\d)/i;
// un renglón «Clave: valor»
const KEY_LINE = /^([\p{L}][\p{L}-]*):\s*(.*?)\s*$/u;

/** Las fichas que declaran los mensajes, sin repetir y en orden, con la forma del tablero («T-12»). */
function closesOf(messages) {
  const out = [];
  for (const t of messages || []) {
    for (const m of String(t || '').matchAll(CLOSES_MARK)) {
      // como la escribe el tablero: «cierra: t-012» es la T-12
      for (const id of m[1].split(',').map((x) => `T-${Number(x.trim().slice(2))}`)) if (!out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** Los renglones que empiezan como la marca y no la cumplen («Cierra: T-12.», «Cierra T-12», «Closes: T-12 and T-13»). */
function oddMarksOf(messages) {
  const out = [];
  for (const t of messages || []) {
    for (const m of String(t || '').matchAll(ALMOST_MARK)) {
      const l = m[0].trim();
      if (!new RegExp(CLOSES_MARK.source, 'i').test(l) && !out.includes(l)) out.push(l);
    }
  }
  return out;
}

/**
 * Lo que un mensaje declara del cambio de control: `{ cambia, porque, riesgo }`, cada uno una lista de valores (vacía si
 * no lo dice). Un renglón partido sigue en los de abajo: el valor va hasta el renglón en blanco, la próxima clave (de la
 * explicación o un renglón de cierre), una nota al pie con guion («Co-Authored-By:», «Signed-off-by:») o el fin del
 * mensaje. Un renglón que sigue y empieza con «palabra:» (una dirección, «Nota:») es parte del valor. `noSeVe` dice si
 * un texto trae letras que no se ven: ése no se muestra, y lo dice.
 */
function explanationOf(message, { noSeVe = () => false } = {}) {
  const out = { cambia: [], porque: [], riesgo: [] };
  let open = null; // { key, parts }
  const close = () => {
    if (!open) return;
    const { key, parts } = open;
    const text = parts.join(' ');
    open = null;
    // sin una letra o un número no dice nada
    const value = !/[\p{L}\p{N}]/u.test(text) ? null : noSeVe(text) ? '(lo escrito trae letras que no se ven: no se muestra)' : text;
    if (value && !out[key].includes(value)) out[key].push(value);
  };
  for (const line of String(message == null ? '' : message).split(/\r?\n/)) {
    const m = KEY_LINE.exec(line);
    const key = m && EXPLAINS.find(([, re]) => re.test(m[1]));
    const ends = (m && !key && m[1].includes('-')) || CLOSES_LINE.test(line);
    if (key || ends || !line.trim()) {
      close();
      if (key) open = { key: key[0], parts: m[2] ? [m[2]] : [] };
      continue;
    }
    if (open) open.parts.push(line.trim());
  }
  close();
  return out;
}

/**
 * Cada commit de una salida de `git log --format=%H %P%x01%B%x00`: `{ commit, parents, message }`, en el orden de git.
 * Los commits van separados por NUL: un mensaje sin salto final (de la web o de la API) lo deja pegado a su último
 * renglón, así que se parte por commit antes que por renglón.
 */
function commitsOfLog(stdout) {
  const out = [];
  for (const raw of String(stdout || '').split('\0')) {
    const cut = raw.indexOf('\x01');
    if (cut < 0) continue;
    const [commit = '', ...parents] = raw.slice(0, cut).trim().split(/\s+/);
    out.push({ commit, parents, message: raw.slice(cut + 1) });
  }
  return out;
}
const LOG_FORMAT = '--format=%H %P%x01%B%x00';

/**
 * Los mensajes de los commits de un pedido que entró con el commit `merge`: `{ messages, pedido }` (`pedido`, el número
 * que dejó la plataforma en el mensaje del merge, o null), o `{ error }` si git no los dio. De un merge, los commits que
 * trajo (del primer padre al segundo), sin el mensaje del merge: lleva el título y, si lo mergeó el arnés, la
 * descripción, que no declaran. De un commit de un solo padre (un squash o un avance rápido), el suyo: es el pedido.
 * `git(repo, args)` da la salida o null.
 */
function mergeMessages(repo, merge, git) {
  const short = String(merge).slice(0, 9);
  const parents = git(repo, ['rev-list', '--parents', '-n', '1', merge]);
  if (parents === null) return { error: `no pude leer los padres de ${short}` };
  const p = parents.trim().split(/\s+/).slice(1);
  const own = git(repo, ['log', '-1', '--format=%B', merge]);
  if (own === null) return { error: `no pude leer el mensaje de ${short}` };
  let messages = [own];
  if (p.length >= 2) {
    const brought = git(repo, ['log', LOG_FORMAT, `${p[0]}..${p[1]}`]);
    if (brought === null) return { error: `no pude leer los commits que trajo ${short}` };
    messages = commitsOfLog(brought).map((c) => c.message);
  }
  // el número del pedido, en las tres formas que dejan las plataformas: «Merge pull request #N», un squash «título (#N)» y «Merged PR N:»
  const m = /^Merge pull request #(\d+)/m.exec(own) || /\(#(\d+)\)\s*$/m.exec(own.split('\n')[0]) || /^Merged PR (\d+):/m.exec(own);
  return { messages, pedido: m ? m[1] : null };
}

module.exports = { CLOSES_MARK, LOG_FORMAT, closesOf, oddMarksOf, explanationOf, commitsOfLog, mergeMessages };
