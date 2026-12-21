'use strict';
/**
 * path-forms.js — la misma ruta escrita de otra forma: una prueba compara rutas, no textos.
 *
 * En Windows una carpeta se escribe de varias formas, y todas nombran lo mismo:
 *   C:\Users\x       la de node (path.join, os.tmpdir(), process.cwd())
 *   C:/Users/x       la de cygpath -m, la de git y la que escribe un agente en un comando
 *   C:\\Users\\x     la de node dentro de un JSON (JSON.stringify duplica cada \)
 *   /c/Users/x       la del bash de Git (pwd)
 *   c:\users\x       Windows no distingue mayúsculas
 * Una prueba que busca `C:\Users\x` en una salida que trae `C:/Users/x` sale roja sin que nada ande mal. Estas funciones
 * llevan cada forma a una sola antes de comparar. En Mac y Linux no cambian nada: las pruebas miden lo mismo ahí.
 *
 *   const { slashPath, samePath, isInsidePath, slashText, hasPath } = require('<raíz>/scripts/tests/lib/path-forms.js');
 *   slashPath(ruta)            la forma única: `C:/Users/x` (unidad en mayúscula, barras normales, sin la del final)
 *   samePath(a, b)             ¿nombran la misma carpeta? (en Windows, sin distinguir mayúsculas)
 *   isInsidePath(hijo, padre)  ¿hijo es padre o está adentro?
 *   slashText(texto)           cada ruta absoluta de Windows del texto (`C:\…`, `C:\\…`, `/c/…` detrás de un espacio, una
 *                              comilla o un `=`) pasa a la forma única; el resto del texto queda igual
 *   hasPath(texto, ruta)       ¿el texto nombra la ruta, escrita de cualquiera de esas formas?
 * Cada una recibe la plataforma como último argumento (por defecto, la de la máquina): así se prueban las de Windows
 * desde la Mac.
 *
 * Lo que no hace: no resuelve enlaces ni nombres cortos (`RUNNER~1`), ni lleva `/tmp` de bash a la carpeta de Windows
 * (para eso está `native_path` de native-path.sh, que le pregunta a cygpath). Las pruebas de bash tienen sus pares en
 * native-path.sh: `slash_text` y `has_path`.
 */

const WIN = process.platform === 'win32';
const isWin = (platform) => platform === 'win32';

// Una ruta de Windows con su unidad: `C:` y después una o más `\` o `/`.
const DRIVE_ABSOLUTE = /^([A-Za-z]):[\\/]+/;
// La del bash de Git: `/c` sola o `/c/…`.
const BASH_DRIVE = /^\/([A-Za-z])(?=\/|$)/;

/** La forma única de una ruta: en Windows `C:/…` con barras normales y sin la del final; en Mac y Linux, sin la del final. */
function slashPath(p, platform = process.platform) {
  if (typeof p !== 'string' || p === '') return p;
  if (!isWin(platform)) return p.length > 1 ? p.replace(/\/+$/, '') : p;
  let s = p.replace(/^\\\\\?\\/, '');
  if (BASH_DRIVE.test(s)) s = s.replace(BASH_DRIVE, (_, d) => `${d}:`);
  s = s.replace(/[\\/]+/g, '/');
  s = s.replace(/^([A-Za-z]):/, (_, d) => `${d.toUpperCase()}:`);
  if (/^[A-Z]:$/.test(s)) return `${s}/`;
  return /^[A-Z]:\/$/.test(s) ? s : s.replace(/\/+$/, '');
}

function comparable(p, platform) {
  const s = slashPath(String(p == null ? '' : p), platform);
  return isWin(platform) ? s.toLowerCase() : s;
}

/** ¿Las dos nombran la misma carpeta? En Windows, sin distinguir la barra, la forma del bash de Git ni las mayúsculas. */
function samePath(a, b, platform = process.platform) {
  if (a == null || b == null || a === '' || b === '') return false;
  return comparable(a, platform) === comparable(b, platform);
}

/** ¿`child` es `parent` o está adentro? */
function isInsidePath(child, parent, platform = process.platform) {
  if (!child || !parent) return false;
  const c = comparable(child, platform);
  const p = comparable(parent, platform);
  return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`);
}

// Una ruta absoluta de Windows dentro de un texto: la unidad y lo que sigue hasta un espacio, una comilla, un separador
// de lista o el fin. Un nombre con espacios queda partido en el espacio: lo que sigue conserva su forma.
const WINDOWS_IN_TEXT = /(^|[^A-Za-z0-9])([A-Za-z]):((?:\\|\/)[^\s"'`<>|*?;,]*)/g;
// La del bash de Git dentro de un texto: `/c/…` al principio, o detrás de un espacio, una comilla o un `=`.
const BASH_IN_TEXT = /(^|[\s"'`=(])\/([A-Za-z])(\/[^\s"'`<>|*?;,]*)/g;

/** Cada ruta absoluta de Windows del texto, en la forma única. Fuera de Windows el texto queda igual. */
function slashText(text, platform = process.platform) {
  if (typeof text !== 'string' || !isWin(platform)) return text;
  return text
    .replace(WINDOWS_IN_TEXT, (_, before, d, rest) => `${before}${d.toUpperCase()}:${rest.replace(/[\\/]+/g, '/')}`)
    .replace(BASH_IN_TEXT, (_, before, d, rest) => `${before}${d.toUpperCase()}:${rest.replace(/\/+/g, '/')}`);
}

// Lo que sigue a la ruta en el texto no puede seguir el nombre: `…/t1` no está en `…/t10` ni en `…/t1.bak`. Un punto
// suelto (el de una oración) sí termina la ruta.
const NAME_CHAR = /[A-Za-z0-9_-]/;

function includesWhole(text, want) {
  for (let i = text.indexOf(want); i !== -1; i = text.indexOf(want, i + 1)) {
    const next = text.charAt(i + want.length);
    const goesOn = NAME_CHAR.test(next) || (next === '.' && NAME_CHAR.test(text.charAt(i + want.length + 1)));
    if (want.endsWith('/') || !goesOn) return true;
  }
  return false;
}

/**
 * ¿El texto nombra la ruta, escrita de cualquiera de sus formas? En Windows, sin distinguir mayúsculas ni barras (también
 * en un nombre con espacios). La ruta tiene que terminar ahí o seguir con otra carpeta: un nombre que sólo empieza igual
 * (`t1` en `t10` o en `t1.bak`) no cuenta.
 */
function hasPath(text, p, platform = process.platform) {
  if (typeof text !== 'string' || typeof p !== 'string' || p === '') return false;
  if (!isWin(platform)) return includesWhole(text, p.length > 1 ? p.replace(/\/+$/, '') : p);
  if (includesWhole(text, p)) return true;
  // para buscar, toda `\` es una barra: así también se encuentra lo que sigue al espacio de un nombre
  const flat = (s) => slashText(s, platform).replace(/[\\/]+/g, '/').toLowerCase();
  return includesWhole(flat(text), flat(slashPath(p, platform)));
}

module.exports = { WIN, slashPath, samePath, isInsidePath, slashText, hasPath };
