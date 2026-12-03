'use strict';
// html-to-markdown.js — la descripción de una tarea de ClickUp va en `markdown_description`, y ClickUp no dibuja HTML
// ahí: lo muestra a la vista. La historia llega con su descripción y sus criterios en HTML (lo que guarda Azure DevOps),
// así que se pasan a markdown antes de mandarlos.
//
// Sólo se convierten las etiquetas que arma la skill de la tarjeta: p, br, ol, ul, li, strong, b, em, i, code, a y
// h1 a h4. Una etiqueta fuera de esa lista queda tal cual, con su contenido: nada se pierde. Un texto sin ninguna
// etiqueta de la lista ya es markdown y vuelve sin un carácter cambiado. Las listas anidadas no se sangran.

const LISTADA = /<\/?(?:p|br|ol|ul|li|strong|b|em|i|code|a|h[1-4])(?=[\s>/])/i;

// el `&amp;` va último: traducirlo antes convertiría `&amp;lt;` en `<`
const CARACTERES = [[/&lt;/g, '<'], [/&gt;/g, '>'], [/&quot;/g, '"'], [/&#0*39;/g, "'"], [/&nbsp;/g, ' '], [/&amp;/g, '&']];

/** La dirección de un `<a …>`, o null si no trae `href`. */
function href(atributos) {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(atributos);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
}

/** Cada `<ol>` o `<ul>` como renglones `1.` o `-`, separado de lo que lo rodea por un renglón en blanco. */
function listas(texto) {
  return texto.replace(/<(ol|ul)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi, (_, tipo, cuerpo) => {
    const items = cuerpo.split(/<li(?:\s[^>]*)?>/i).slice(1).map((x) => x.replace(/<\/li\s*>/gi, '').trim());
    const renglones = items.map((x, i) => (tipo.toLowerCase() === 'ol' ? `${i + 1}. ${x}` : `- ${x}`));
    return `\n\n${renglones.join('\n')}\n\n`;
  });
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
