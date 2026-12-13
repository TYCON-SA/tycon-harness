'use strict';
/**
 * Las comillas `$'…'` del shell (el citado ANSI-C) y las palabras con sus comillas resueltas, para el freno de escrituras.
 * Un `$'…'` se lee distinto en cada shell (medido con /bin/bash 3.2 y `zsh -f` 5.9): sus escapes y dónde corta un NUL.
 * Las lecturas: 'bash', 'zsh' y 'bash32' (el /bin/bash de la Mac), y 'texto', la de zsh sin cortar. Sin dependencias:
 * lo cargan los demás módulos del freno.
 */

/** Una palabra del shell con sus comillas y sus escapes resueltos: `.tycon/'control-changes.jsonl'` es una sola ruta. */
function palabraDelShell(w) {
  return String(w).replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g, (m, simple, doble, escapado) => (simple !== undefined ? simple
    : doble !== undefined ? doble.replace(/\\(["\\$`])/g, '$1') : escapado));
}

/** El texto de un `$'…'` como lo deja el shell: `\n`, `\t`, `\xHH`, `\uHHHH`, `\NNN` (octal), `\cX`, `\'` y `\\`. */
function ansiC(s) {
  const simples = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' };
  return String(s).replace(/\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c(.)|([\s\S]))/g,
    (m, x, u, U, oct, ctl, otro) => {
      if (x || u || U) { const n = parseInt(x || u || U, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
      if (oct) return String.fromCharCode(parseInt(oct, 8) & 0xff);
      if (ctl) return String.fromCharCode(ctl.charCodeAt(0) & 0x1f);
      return Object.prototype.hasOwnProperty.call(simples, otro) ? simples[otro] : otro;
    });
}

/**
 * `palabraDelShell`, también con el citado ANSI-C y sus escapes: `$'\x63p'` es `cp`. Un NUL adentro (`\0`, `\x00`, `\c@`…)
 * corta distinto en cada shell (medido con /bin/bash 3.2 y `zsh -f` 5.9): bash corta sólo el pedazo `$'…'` y
 * sigue con el resto de la palabra (`$'a\0b'c` es `ac`); zsh guarda el NUL y, al pasar la palabra a un programa o a una
 * ruta, la corta entera ahí (`$'a\0b'c` es `a`). Los escapes, cada uno con los suyos: en zsh `\c@` es `c@` y `\C-@` es el
 * NUL (`ansiCZsh`). `lectura` elige cuál: 'bash' (la de siempre) o 'zsh'.
 */
function palabraConAnsi(w, lectura = 'bash') {
  const zsh = lectura === 'zsh';
  const s = palabraDelShell(String(w).replace(/\$'((?:\\[\s\S]|[^'\\])*)'/g, (m, x) => `'${(zsh ? ansiCZsh(x) : cortarEnNul(ansiC(x))).replace(/'/g, "'\\''")}'`));
  return zsh ? cortarEnNul(s) : s;
}
/** Las lecturas de bash y de zsh de una palabra (una sola si coinciden): ver `palabraConAnsi`. */
const lecturasConAnsi = (w) => [...new Set([palabraConAnsi(w), palabraConAnsi(w, 'zsh')])];
/** Lo que da `f` con cada lectura de la palabra, sin repetir. */
const conLecturas = (w, f) => [...new Set(lecturasConAnsi(w).flatMap((x) => f(x)))];
/**
 * El texto de un `$'…'` como lo deja zsh (medido con `zsh -f` 5.9): los escapes comunes como bash, pero uno que no conoce
 * deja la letra (`\p` es `p`, y `\c@` es `c@`), y entiende `\C-x` y `\M-x`. El mismo que el del lector común
 * (`decodeAnsiCZsh` de scripts/lib/shell-parse.js), que no lo publica.
 */
function ansiCZsh(s) {
  const simples = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  const t = String(s);
  let out = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '\\' || i + 1 >= t.length) { out += t[i]; continue; }
    const c = t[++i];
    if (Object.prototype.hasOwnProperty.call(simples, c)) { out += simples[c]; continue; }
    let m;
    if (c === 'x' && (m = /^[0-9a-fA-F]{1,2}/.exec(t.slice(i + 1)))) { out += String.fromCharCode(parseInt(m[0], 16)); i += m[0].length; continue; }
    if ((c === 'u' || c === 'U') && (m = (c === 'u' ? /^[0-9a-fA-F]{1,4}/ : /^[0-9a-fA-F]{1,8}/).exec(t.slice(i + 1)))) {
      const cp = parseInt(m[0], 16); out += cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; i += m[0].length; continue;
    }
    if (/[0-7]/.test(c)) { m = /^[0-7]{1,3}/.exec(t.slice(i)); out += String.fromCharCode(parseInt(m[0], 8) & 0xff); i += m[0].length - 1; continue; }
    if ((c === 'C' || c === 'M') && t[i + 1] === '-' && i + 2 < t.length) {
      const x = t[i + 2].charCodeAt(0); i += 2;
      out += String.fromCharCode(c === 'C' ? (x === 0x3f ? 0x7f : x & 0x1f) : (x | 0x80) & 0xff); continue;
    }
    out += c;
  }
  return out;
}
/** `ansiC` como bash 3.2, que no conoce `\u` ni `\U`: quedan tal cual (`$'\u0027'` es `\u0027`). */
function ansiC32(s) {
  return String(s).split(/(\\\\|\\[uU])/).map((x) => (/^\\[uU]$/.test(x) ? x : ansiC(x))).join('');
}
/** Un texto hasta su primer NUL: un argumento o una ruta no lo llevan, el programa recibe lo de antes. */
function cortarEnNul(s) {
  const t = String(s);
  const k = t.indexOf('\0');
  return k < 0 ? t : t.slice(0, k);
}

// una palabra del shell entera: también con `$'…'`, `$"…"` y con tramos citados pegados (`'a'"'"'b'` es `a'b`)
const PALABRA_CON_ANSI = /(?:\$'(?:\\[\s\S]|[^'\\])*'|'[^']*'|\$?"(?:\\.|[^"\\])*"|\\.|[^\s'"|;&<>\\])+/g;

/**
 * Las palabras de un tramo como las lee el shell, con sus comillas, sus escapes y los `$'…'` resueltos. Un NUL de un
 * `$'…'`: 'bash' corta el pedazo, 'zsh' corta la palabra entera (ver `palabraConAnsi`) y 'texto' lo deja, como
 * zsh en lo que va a la entrada de un programa (`<<< $'a\0b'`), que no es un argumento. 'zsh' y 'texto', con los
 * escapes de zsh (`ansiCZsh`). 'bash32' es bash 3.2 (el /bin/bash de la Mac): corta como bash, pero no conoce `\u` ni
 * `\U` y los deja tal cual.
 */
function palabrasConAnsi(tramo, lectura = 'bash') {
  return (String(tramo).match(PALABRA_CON_ANSI) || []).map((w) => {
    const s = w.replace(/\$'((?:\\[\s\S]|[^'\\])*)'|'([^']*)'|\$?"((?:\\.|[^"\\])*)"|\\(.)/g,
      (m, ansi, simple, doble, escapado) => (ansi !== undefined ? (lectura === 'bash' ? cortarEnNul(ansiC(ansi))
        : lectura === 'bash32' ? cortarEnNul(ansiC32(ansi)) : ansiCZsh(ansi))
        : simple !== undefined ? simple : doble !== undefined ? doble.replace(/\\(["\\$`])/g, '$1') : escapado));
    return lectura === 'zsh' ? cortarEnNul(s) : s;
  });
}

/**
 * Las palabras de un comando desde su programa, con cada lectura de `$'…'` de sus palabras crudas: el programa y lo que
 * le sigue. El programa disfrazado (`rsync$x`) se encuentra por la primera palabra que lo nombra; sin ninguna, nada.
 */
function desdeElProgramaEnLecturas(crudas, programa) {
  const out = [];
  for (const l of ['bash', 'zsh']) {
    const ws = (crudas || []).map((w) => palabraConAnsi(w, l));
    let k = ws.findIndex((w) => w.replace(/^.*\//, '') === programa);
    if (k < 0) k = ws.findIndex((w) => w.includes(programa));
    if (k >= 0) out.push([programa, ...ws.slice(k + 1)]);
  }
  return out;
}

// las lecturas del cuerpo de un shell con -c: bash, zsh y bash 3.2, que no conoce `\u` y lo deja tal cual
// (`bash -c $'true \u0027; rm h.md \u0027'` borra en bash 3.2: el `\u0027` no es una comilla)
const LECTURAS = ['bash', 'zsh', 'bash32'];

module.exports = { LECTURAS, PALABRA_CON_ANSI, conLecturas, desdeElProgramaEnLecturas, ansiC, ansiC32, ansiCZsh, cortarEnNul, lecturasConAnsi, palabraConAnsi, palabraDelShell, palabrasConAnsi };
