'use strict';

/**
 * frontmatter-list.js — una lista del encabezado de una historia (`files_to_modify`, `files_to_create`), leída igual
 * escrita de cualquiera de sus formas.
 *
 * YAML deja escribir la misma lista de tres maneras, y las historias usan las tres:
 *
 *     files_to_modify:            files_to_modify:           files_to_modify: [a.js, b.js]
 *       - a.js    # con sangría   - a.js    # al margen
 *       - b.js                    - b.js
 *
 * Un lector que entiende sólo la primera ve cero archivos en las otras dos, y el que decide con esa lista (el riesgo de
 * una historia, qué pruebas le faltan, qué guías cita) decide como si la historia no declarara nada. Por eso hay una
 * sola lectura, y dice tres cosas distintas:
 *
 *   - `ausente`: la clave no está;
 *   - `lista`: se leyó (puede estar vacía: `[]`);
 *   - `ilegible`: la clave está y su valor no es una lista, con el `motivo`. Nunca pasa por lista vacía.
 *
 * `rutas` trae siempre lo que se pudo leer, también de una lista ilegible a medias (un corchete sin cerrar).
 *
 * No es un lector de YAML: lee listas de textos de un nivel. Sin dependencias. Pura.
 */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const KEY_LINE = /^\s*[A-Za-z0-9_-]+\s*:(?:\s|$)/;

/** El encabezado de un texto (lo que va entre los dos `---`), o null si no tiene. */
function frontmatterOf(text) {
  const m = FRONTMATTER.exec(String(text == null ? '' : text));
  return m ? m[1] : null;
}

/** ¿Empieza un comentario en `i`? Un `#` al principio o después de un espacio (así lo define YAML). */
const startsComment = (s, i) => s[i] === '#' && (i === 0 || /\s/.test(s[i - 1]));
/**
 * Un valor sin su comentario y sin sus comillas. Entre comillas, un ` #` es texto; lo que siga a la comilla de cierre
 * (un comentario, una coma, una aclaración) no es parte del valor. Una comilla que abre y no cierra se saca.
 */
function cleanValue(raw) {
  const t = String(raw).trim();
  const q = t[0];
  if (q === '"' || q === "'") {
    const close = t.indexOf(q, 1);
    if (close > 0) return t.slice(1, close).trim();
    return cleanValue(t.slice(1));
  }
  for (let i = 0; i < t.length; i++) if (startsComment(t, i)) return t.slice(0, i).trim();
  return t;
}

/**
 * La lectura tolerante de una lista en línea que no cerró bien: sin comillas ni corchetes que interpretar. Parte por
 * comas, y de cada pedazo saca el comentario, las comillas sueltas de las puntas y lo que siga a un corchete de cierre
 * sin su apertura. Lo que entrega son rutas: ninguna arrastra el resto del renglón.
 */
function tolerantValues(rawLines) {
  const uncommented = rawLines.map((line) => {
    for (let i = 0; i < line.length; i++) if (startsComment(line, i)) return line.slice(0, i);
    return line;
  });
  return uncommented.join(',').split(',').map((piece) => {
    let value = piece.trim().replace(/^["']+|["']+$/g, '');
    let depth = 0;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === '[') depth += 1;
      else if (value[i] === ']') { if (depth === 0) { value = value.slice(0, i); break; } depth -= 1; }
    }
    return value.trim();
  }).filter(Boolean);
}

/**
 * La lista en línea, desde lo que sigue al `[` del renglón de la clave: `{ values, closed }`. Sigue en los renglones de
 * abajo hasta el `]` que la cierra; sin él, corta en la clave siguiente. Las comas y los `#` de adentro de unas
 * comillas son texto, y un corchete de adentro de una ruta (`src/[id]/page.tsx`) no la cierra. Si no cierra, los
 * valores son los de la lectura tolerante.
 */
function readFlow(lines, start, firstRest) {
  const values = [];
  const raw = [];
  let current = '';
  let quote = null;
  let depth = 0;
  let closed = false;
  let unclosedQuote = false;
  const push = () => { const v = cleanValue(current); if (v) values.push(v); current = ''; };
  let rest = firstRest;
  for (let n = start; ;) {
    raw.push(rest);
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i];
      if (quote) { current += c; if (c === quote) quote = null; continue; }
      // unas comillas abren sólo al comienzo de un valor: un apóstrofo en el medio de una ruta es texto
      if ((c === '"' || c === "'") && current.trim() === '') { quote = c; current += c; continue; }
      if (startsComment(rest, i)) break;
      if (c === '[') { depth += 1; current += c; continue; }
      if (c === ']') {
        // cierra la lista el corchete del final del renglón (con su comentario, si lo trae); uno suelto de adentro de
        // una ruta, con texto detrás, es texto
        if (depth === 0 && /^\s*(#.*)?$/.test(rest.slice(i + 1))) { closed = true; break; }
        if (depth === 0) { current += c; continue; }
        depth -= 1; current += c; continue;
      }
      if (c === ',' && depth === 0) { push(); continue; }
      current += c;
    }
    // unas comillas no cruzan de renglón: si quedaron abiertas, la lista está mal escrita aunque después cierre
    if (quote) unclosedQuote = true;
    if (closed) break;
    quote = null;
    n += 1;
    if (n >= lines.length || KEY_LINE.test(lines[n])) break;
    current += ' ';
    rest = lines[n];
  }
  push();
  if (closed && !unclosedQuote) return { values, closed: true, reason: null };
  return { values: tolerantValues(raw), closed: false, reason: unclosedQuote ? 'la lista en línea tiene unas comillas que no cierran' : 'la lista en línea tiene un corchete que no cierra' };
}

const result = (estado, items, extra = {}) => ({ estado, items, rutas: items.map((i) => i.valor), motivo: null, suelto: null, ...extra });

/** Una aparición de la clave, desde su renglón `at`: lo que sigue a los dos puntos es `afterKey`. */
function readOccurrence(lines, at, afterKey) {
  const rest = afterKey.trim();
  if (rest.startsWith('[')) {
    const flow = readFlow(lines, at, afterKey.slice(afterKey.indexOf('[') + 1));
    const items = flow.values.map((valor) => ({ valor, forma: 'linea' }));
    return flow.closed ? result('lista', items) : result('ilegible', items, { motivo: flow.reason });
  }
  if (rest && !startsComment(rest, 0)) {
    return result('ilegible', [], { motivo: 'después de la clave hay un texto suelto, no una lista', suelto: cleanValue(rest) });
  }
  const items = [];
  for (let n = at + 1; n < lines.length; n++) {
    const line = lines[n];
    if (/^\s*(#.*)?$/.test(line)) continue;   // un renglón en blanco o un comentario no cortan la lista
    const indented = /^\s/.test(line);
    const item = /^\s*-\s*(.*)$/.exec(line);
    if (!indented && !item) break;            // otra clave al margen
    if (!item) continue;                      // un renglón de continuación, más adentro: no es un ítem
    const valor = cleanValue(item[1]);
    if (valor) items.push({ valor, forma: indented ? 'sangria' : 'margen' });
  }
  return items.length ? result('lista', items) : result('ilegible', [], { motivo: 'la clave quedó vacía: no trae ningún ítem' });
}

/**
 * La lista de `key` en un encabezado ya separado (`frontmatterOf`):
 * `{ estado, items: [{ valor, forma }], rutas, motivo, suelto }`. `forma` es `sangria`, `margen` o `linea`; `suelto`,
 * el texto que venía después de la clave cuando no era una lista.
 *
 * La clave es la que está al margen: una con sangría es texto de otra clave (un bloque de notas que la nombra). Si
 * está repetida se leen todas sus apariciones, en orden: con una sola ilegible, el conjunto es ilegible.
 */
const keyLineOf = (key) => new RegExp(`^${String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:(.*)$`);

function listInFrontmatter(frontmatter, key) {
  const lines = String(frontmatter == null ? '' : frontmatter).split(/\r?\n/);
  const keyLine = keyLineOf(key);
  const found = [];
  lines.forEach((line, at) => { const m = keyLine.exec(line); if (m) found.push(readOccurrence(lines, at, m[1])); });
  if (!found.length) return result('ausente', []);
  if (found.length === 1) return found[0];
  const bad = found.find((r) => r.estado === 'ilegible');
  const suelto = found.map((r) => r.suelto).find(Boolean) || null;
  return result(bad ? 'ilegible' : 'lista', found.flatMap((r) => r.items), { motivo: bad ? bad.motivo : null, suelto });
}

/** La lista de `key` en el texto entero de una historia. Sin encabezado es `ilegible`, no «sin lista». */
function frontmatterList(text, key) {
  const frontmatter = frontmatterOf(text);
  if (frontmatter === null) return result('ilegible', [], { motivo: 'sin frontmatter legible' });
  return listInFrontmatter(frontmatter, key);
}

/**
 * Lo que la clave declara, para quien decide con la lista y no puede preguntar: las rutas leídas y, si después de la
 * clave venía un texto suelto, ese texto como una ruta más. Una lista mal escrita no llega como «no declara nada»: lo
 * que se pudo leer cuenta. Quien necesita saber si se leyó bien usa `frontmatterList` y mira `estado`.
 */
function declaredPathsIn(frontmatter, key) {
  const list = listInFrontmatter(frontmatter, key);
  return list.suelto ? [...list.rutas, list.suelto] : list.rutas;
}

/** Lo mismo, desde el texto entero de una historia. Sin encabezado no declara nada. */
function declaredPaths(text, key) {
  const frontmatter = frontmatterOf(text);
  return frontmatter === null ? [] : declaredPathsIn(frontmatter, key);
}

/**
 * Las rutas de la lista `key` de un archivo de configuración (`.tycon/advisors.yaml`), como están escritas. Además de
 * las formas de `listInFrontmatter`, entiende lo que YAML deja en el renglón de la clave y no es una ruta (un ancla
 * `&x`, una marca `!!seq`, un `|` o un `>`), el `[` en el renglón de abajo, y `~` o `null` como la lista vacía. Suma
 * todas las apariciones de la clave, con la ruta suelta de cada una. Una referencia a otra lista (`*x`) queda como ruta.
 * La lista termina en la clave siguiente al margen (también una entre comillas o con un punto) o en el fin del
 * documento (`---`, `...`): una lista mal cerrada no se come lo que sigue.
 */
function configListPaths(text, key) {
  const all = String(text == null ? '' : text).split(/\r?\n/);
  const keyLine = keyLineOf(key);
  const out = [];
  all.forEach((line, at) => {
    const m = keyLine.exec(line);
    if (!m) return;
    let end = at + 1;
    while (end < all.length && !/^(?:---|\.\.\.)\s*(#.*)?$|^[^\s#[\]-][^#]*?:(?:\s|$)/.test(all[end])) end += 1;
    const lines = all.slice(0, end);
    const rest = m[1].replace(/^\s*(?:[&!]\S*\s*)+/, ' ').replace(/^\s*[|>][-+0-9]*(?=\s|$)/, '');
    if (/^(~|null)$/i.test(cleanValue(rest))) return;
    let below = at + 1;
    while (below < lines.length && /^\s*(#.*)?$/.test(lines[below])) below += 1;
    const r = !cleanValue(rest) && /^\s*\[/.test(lines[below] || '') ? readOccurrence(lines, below, lines[below]) : readOccurrence(lines, at, rest);
    out.push(...r.rutas, ...(r.suelto ? [r.suelto] : []));
  });
  return out;
}

module.exports = { frontmatterList, listInFrontmatter, frontmatterOf, declaredPaths, declaredPathsIn, configListPaths };
