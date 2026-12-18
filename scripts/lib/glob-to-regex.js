'use strict';

/**
 * glob-to-regex.js — un patrón de comodines pasado a expresión regular.
 *
 * `**` cruza carpetas (seguido de una barra vale por cero carpetas o más); `*` es cualquier tramo sin `/`; `?` es un
 * carácter que no es `/`; todo lo demás es texto, también los signos de una expresión regular. No hay clases (`[abc]`) ni
 * llaves (`{a,b}`): un corchete o una llave del patrón son texto.
 *
 * Armarla a mano en cada lugar deja un comodín sin convertir: escapar todo menos `*` y `?` y convertir sólo `*` hace
 * que `?` quede como signo de la expresión, y `a?.js` coincide con `.js` y no con `ab.js`.
 *
 * Sin dependencias. Pura.
 */

/**
 * El texto de la expresión, sin anclas: para quien busca el patrón dentro de una ruta (entre `(^|/)` y `(/|$)`, por
 * ejemplo). Un patrón que no es texto falla: convertido en silencio coincidiría con cualquier cosa o con nada.
 */
function globToRegexSource(glob) {
  if (typeof glob !== 'string') throw new TypeError(`globToRegexSource: el patrón tiene que ser un texto (es ${glob === null ? 'null' : typeof glob})`);
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; source += '(?:.*/)?'; } else source += '.*';
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return source;
}

/** La expresión que coincide con la ruta entera. */
function globToRegex(glob) {
  return new RegExp(`^${globToRegexSource(glob)}$`);
}

module.exports = { globToRegex, globToRegexSource };
