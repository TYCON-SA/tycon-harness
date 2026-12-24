'use strict';
/**
 * disk-names.js — un nombre de archivo raro que el disco de esta máquina admite.
 *
 * Windows no admite `" * : < > ? |` en un nombre. Una prueba que cuida «un signo de comodín en el nombre es un carácter
 * más» o «git escribe este nombre entre comillas» no puede ni crear su archivo ahí: falla antes de medir nada. Cada una
 * de estas funciones da un nombre con la misma propiedad: en Mac y Linux, el de siempre; en Windows, otro que ahí existe.
 *
 *   const { wildcardName, gitQuotedName } = require('<raíz>/scripts/tests/lib/disk-names.js');
 *   wildcardName('v', '1', '.js', '?')   `v?.js`; en Windows `v[1].js`. Leído como comodín alcanza a `v1.js`; leído
 *                                        como nombre, sólo a sí mismo. El último argumento es el comodín: `?` o `*`
 *   gitQuotedName('b', 'c.md')           `b"c.md`; en Windows `bñc.md`. Sin `-z`, git escribe los dos entre comillas y
 *                                        con escapes (el segundo, con `core.quotepath` en su valor por defecto)
 *   controlName('a\nb.html')             igual; en Windows `ab.html`. Windows no admite caracteres de control (del 1 al 31) en
 *                                        un nombre: ahí un nombre no puede armar renglones falsos, y se mide el resto
 * Cada una recibe la plataforma como último argumento (por defecto, la de la máquina): así se prueban las de Windows
 * desde la Mac.
 */

/** Un nombre con un signo de comodín que, leído como comodín, alcanza a `<before><letter><after>`. */
function wildcardName(before, letter, after, sign, platform = process.platform) {
  if (sign !== '?' && sign !== '*') throw new Error(`disk-names: el comodín es ? o *, no ${sign}`);
  return platform === 'win32' ? `${before}[${letter}]${after}` : `${before}${sign}${after}`;
}

/** Un nombre que git, sin `-z`, escribe entre comillas y con escapes. */
function gitQuotedName(before, after, platform = process.platform) {
  return `${before}${platform === 'win32' ? 'ñ' : '"'}${after}`;
}

/** Un nombre con caracteres de control (un salto de línea, un escape de la terminal): en Windows, sin ellos. */
function controlName(name, platform = process.platform) {
  if (platform !== 'win32') return name;
  let out = '';
  for (const c of String(name)) if (c.charCodeAt(0) > 31) out += c;
  return out;
}

module.exports = { wildcardName, gitQuotedName, controlName };
