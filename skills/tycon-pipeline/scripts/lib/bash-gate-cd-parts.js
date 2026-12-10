'use strict';
// Las partes de un comando que empieza con un `cd`. Sólo la usa bash-gate-records.js: vive aparte para que ese módulo
// quede debajo del tope de tamaño.
const { quitarCuerposDeHeredoc } = require('./bash-gate-targets.js');

/**
 * Las dos partes de un comando que empieza con un `cd` (o `pushd`, `chdir`) encadenado con `&&`: `antes`, lo que va
 * encadenado con `&&` o `|` desde el `cd`, y `despues`, desde el primer separador que puede correr algo en la carpeta de
 * partida (un `;`, un salto de línea, `||`, un `&` suelto, un paréntesis, llaves o una comilla invertida fuera de
 * comillas). Lo de `antes` corre sólo en la carpeta del `cd`, porque si el `cd` falla el `&&` corta; lo de `despues`
 * puede correr en la de partida. `despues` vacío: todo corre después del `cd`. null si no empieza así.
 */
function partesDelCd(cmd) {
  const s = quitarCuerposDeHeredoc(String(cmd));
  if (!/^\s*(?:builtin\s+)?(?:cd|pushd|chdir)\s/.test(s)) return null;
  let q = null;
  let encadenado = false;
  const corte = (i) => (encadenado ? { antes: s.slice(0, i), despues: s.slice(i) } : null);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && q !== "'") { i++; continue; }
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '&' && s[i + 1] === '&') { encadenado = true; i++; continue; }
    if (c === '|' && s[i + 1] === '|') return corte(i);
    // el primer separador es el `&&` del cd: `cd d | x` corre el cd en otro proceso
    if (c === '|') { if (!encadenado) return null; continue; }
    if (c === ';' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '{' || c === '}' || c === '`') return corte(i);
    // `2>&1`, `>&2`, `&>archivo` y `|&` son redirecciones, no un `&` que manda al fondo
    if (c === '&' && !/[>&|]/.test(s[i - 1] || '') && s[i + 1] !== '>') return corte(i);
  }
  return encadenado ? { antes: s, despues: '' } : null;
}

module.exports = { partesDelCd };
