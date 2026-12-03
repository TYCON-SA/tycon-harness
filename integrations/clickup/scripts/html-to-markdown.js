'use strict';
// html-to-markdown.js — la descripción de una tarea de ClickUp va en `markdown_description`, y ClickUp no dibuja HTML
// ahí: lo muestra a la vista. La historia llega con su descripción y sus criterios en HTML (lo que guarda Azure DevOps),
// así que se pasan a markdown antes de mandarlos.
//
// Sólo se convierten las etiquetas que arma la skill de la tarjeta: p, br, ol, ul, li, strong, b, em, i, code, a y
// h1 a h4. Una etiqueta fuera de esa lista queda tal cual, con su contenido: nada se pierde. Un texto sin ninguna
// etiqueta de la lista ya es markdown y vuelve sin un carácter cambiado. Una lista dentro de un ítem va sangrada bajo
// él con el ancho de su marcador (dos espacios bajo `- `, tres bajo `1. `), y cada lista numera la suya.

const LISTADA = /<\/?(?:p|br|ol|ul|li|strong|b|em|i|code|a|h[1-4])(?=[\s>/])/i;

// el `&amp;` va último: traducirlo antes convertiría `&amp;lt;` en `<`
const CARACTERES = [[/&lt;/g, '<'], [/&gt;/g, '>'], [/&quot;/g, '"'], [/&#0*39;/g, "'"], [/&apos;/g, "'"], [/&#x0*27;/gi, "'"],
  [/&nbsp;/g, ' '], [/&amp;/g, '&']];

/** La dirección de un `<a …>` (entre comillas o sin ellas), o null si no trae `href`. */
function href(atributos) {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(atributos);
  if (!m) return null;
  const url = [m[1], m[2], m[3]].find((x) => x !== undefined);
  // un paréntesis o un espacio cortarían el enlace de markdown: van escritos con %
  return url.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

// marca de un renglón que ya es de una lista convertida: conserva su sangría cuando la lista de afuera lo acomoda
const RENGLON = '\u0001';
// una lista que no tiene otra adentro: se convierten de adentro hacia afuera
const INTERNA = /<(ol|ul)(?:\s[^>]*)?>((?:(?!<\/?(?:ol|ul)(?:\s[^>]*)?>)[\s\S])*?)<\/\1\s*>/i;

/** Los renglones de un trozo de lista: los de una sublista quedan como están; los demás, sin espacios a los costados. */
function renglonesDe(trozo) {
  return trozo.replace(/<\/?p(?:\s[^>]*)?>/gi, '\n').split('\n')
    .map((r) => (r.startsWith(RENGLON) ? r : r.trim())).filter((r) => r && r !== RENGLON);
}

/** Cada `<ol>` o `<ul>` como renglones `1.` o `-`, separado de lo que lo rodea por un renglón en blanco. */
function listas(texto) {
  let s = texto;
  for (let m = INTERNA.exec(s); m; m = INTERNA.exec(s)) {
    const [entera, tipo, cuerpo] = m;
    const [antes, ...items] = cuerpo.split(/<li(?:\s[^>]*)?>/i).map((x) => x.replace(/<\/li\s*>/gi, ''));
    const renglones = renglonesDe(antes).map((r) => (r.startsWith(RENGLON) ? r : RENGLON + r));
    items.forEach((item, i) => {
      const marca = tipo.toLowerCase() === 'ol' ? `${i + 1}. ` : '- ';
      const sangria = ' '.repeat(marca.length);
      renglonesDe(item).forEach((r, j) => {
        const limpio = r.startsWith(RENGLON) ? r.slice(1) : r;
        renglones.push(RENGLON + (j === 0 ? marca : sangria) + limpio);
      });
      if (!renglonesDe(item).length) renglones.push(RENGLON + marca.trimEnd());
    });
    s = s.slice(0, m.index) + `\n\n${renglones.join('\n')}\n\n` + s.slice(m.index + entera.length);
  }
  return s.split(RENGLON).join('');
}

/** El texto en markdown: igual si no trae etiquetas de la lista; convertido si las trae. */
function htmlAMarkdown(texto) {
  if (typeof texto !== 'string' || !LISTADA.test(texto)) return texto;
  let s = texto.replace(/>\s*\n\s*</g, '><');
  s = listas(s);
  s = s.replace(/<h([1-4])(?:\s[^>]*)?>([\s\S]*?)<\/h\1\s*>/gi, (_, n, x) => `\n\n${'#'.repeat(Number(n))} ${x.trim()}\n\n`);
  s = s.replace(/<\/?p(?:\s[^>]*)?>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<(strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi, (_, __, x) => `**${x}**`);
  s = s.replace(/<(em|i)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi, (_, __, x) => `*${x}*`);
  s = s.replace(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code\s*>/gi, (_, x) => `\`${x}\``);
  s = s.replace(/<a(\s[^>]*)?>([\s\S]*?)<\/a\s*>/gi, (_, atributos, x) => {
    const url = href(atributos || '');
    return url === null ? x : `[${x}](${url})`;
  });
  for (const [re, c] of CARACTERES) s = s.replace(re, c);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = { htmlAMarkdown };
