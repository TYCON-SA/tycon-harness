'use strict';
/**
 * Las comillas `$'…'` del shell (el citado ANSI-C) y las palabras con sus comillas resueltas, para el freno de escrituras.
 * Un `$'…'` se lee distinto en cada shell (medido con /bin/bash 3.2 y `zsh -f` 5.9): sus escapes y dónde corta un NUL.
 * Las lecturas: 'bash', 'zsh' y 'bash32' (el /bin/bash de la Mac), y 'texto', la de zsh sin cortar. Sin dependencias:
 * lo cargan los demás módulos del freno.
 */

// las lecturas de un `$'…'` en una palabra y en el cuerpo de un shell con -c: bash, zsh y bash 3.2, que no conoce `\u`
// y lo deja tal cual (`bash -c $'true \u0027; rm h.md \u0027'` borra en bash 3.2: el `\u0027` no es una comilla)
const LECTURAS = ['bash', 'zsh', 'bash32'];

/** Una palabra del shell con sus comillas y sus escapes resueltos: `.tycon/'control-changes.jsonl'` es una sola ruta. */
function palabraDelShell(w) {
  return String(w).replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g, (m, simple, doble, escapado) => (simple !== undefined ? simple
    : doble !== undefined ? doble.replace(/\\(["\\$`])/g, '$1') : escapado));
}

// un escape de un `$'…'` de bash (`ansiC`): el de bash 3.2 lee `\c\\` con una sola barra
const ESCAPE_DE_BASH = /\\(?:x\{([0-9A-Fa-f]*)\}?|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c(\\\\|.)|([\s\S]))/g;
const ESCAPE_DE_BASH32 = /\\(?:x\{([0-9A-Fa-f]*)\}?|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c(.)|([\s\S]))/g;

/**
 * El texto de un `$'…'` como lo deja el shell: `\n`, `\t`, `\xHH`, `\x{HH}`, `\uHHHH`, `\NNN` (octal), `\cX`, `\'` y `\\`.
 * `\cX` toma el primer byte de X (medido con /bin/bash 3.2: `\cक` es el NUL, por el 0xE0 de su primer byte), y un escape
 * que no conoce queda con su barra (`\p` es `\p`). bash 4.4 y siguientes leen `\c\\` con las dos barras (su código
 * fuente; en esta máquina no hay uno para medirlo), y bash 3.2 con una. `sinU`: como bash 3.2, que tampoco conoce `\u`
 * ni `\U`.
 */
function ansiC(s, sinU = false) {
  const simples = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  return String(s).replace(sinU ? ESCAPE_DE_BASH32 : ESCAPE_DE_BASH,
    (m, llaves, x, u, U, oct, ctl, otro) => {
      if ((u || U) && sinU) return m;
      // (`\x{…}` se queda con su último byte, las dos últimas cifras: `\x{164}` es `d`)
      if (llaves !== undefined) return String.fromCharCode(parseInt(llaves.slice(-2), 16) || 0);
      if (x || u || U) { const n = parseInt(x || u || U, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
      if (oct) return String.fromCharCode(parseInt(oct, 8) & 0xff);
      if (ctl) return String.fromCharCode(Buffer.from(ctl)[0] & 0x1f);
      return Object.prototype.hasOwnProperty.call(simples, otro) ? simples[otro] : `\\${otro}`;
    });
}

/**
 * `palabraDelShell`, también con el citado ANSI-C y sus escapes: `$'\x63p'` es `cp`. Un NUL adentro (`\0`, `\x00`, `\c@`…)
 * corta distinto en cada shell (medido con /bin/bash 3.2 y `zsh -f` 5.9): bash corta sólo el pedazo `$'…'` y
 * sigue con el resto de la palabra (`$'a\0b'c` es `ac`); zsh guarda el NUL y, al pasar la palabra a un programa o a una
 * ruta, la corta entera ahí (`$'a\0b'c` es `a`). Los escapes, cada uno con los suyos: en zsh `\c@` es `c@` y `\C-@` es el
 * NUL (`ansiCZsh`). `lectura` elige cuál: 'bash' (la de siempre), 'zsh' o 'bash32', que deja `\u` y `\U` tal cual.
 */
function palabraConAnsi(w, lectura = 'bash') {
  const zsh = lectura === 'zsh';
  const leer = (x) => (zsh ? ansiCZsh(x) : cortarEnNul(lectura === 'bash32' ? ansiC32(x) : ansiC(x)));
  const s = palabraDelShell(String(w).replace(/\$'((?:\\[\s\S]|[^'\\])*)'/g, (m, x) => `'${leer(x).replace(/'/g, "'\\''")}'`));
  return zsh ? cortarEnNul(s) : s;
}
/** Las lecturas de una palabra (una sola si coinciden): ver `palabraConAnsi`. */
const lecturasConAnsi = (w) => [...new Set(LECTURAS.map((l) => palabraConAnsi(w, l)))];
/** Lo que da `f` con cada lectura de la palabra, sin repetir. */
const conLecturas = (w, f) => [...new Set(lecturasConAnsi(w).flatMap((x) => f(x)))];
/**
 * El texto de un `$'…'` como lo deja zsh (medido con `zsh -f` 5.9): los escapes comunes como bash, pero uno que no conoce
 * deja la letra (`\p` es `p`, y `\c@` es `c@`). `\x`, `\u` y `\U` sin dígitos son el NUL. `\C` y `\M`, con guion o sin
 * él, quedan pendientes y se aplican al próximo carácter que sale, de una letra o de otro escape (`\C@` y `\C-\0` son
 * el NUL); lo que sale de un `\u` o un `\U` no los consume, y al final del texto se descartan.
 */
function ansiCZsh(s) {
  const simples = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  const t = String(s);
  let out = '';
  let ctrl = false;
  let meta = false;
  const poner = (ch, letra = false) => {
    if (!ctrl && !meta) { out += ch; return; }
    // (van al primer byte: el de una letra de varios bytes en UTF-8, `\C-Ā` son 0x84 0x80; el control conserva el bit
    // alto, `\C-\x80` es 0x80 y no el NUL)
    const b = letra && ch.codePointAt(0) > 0x7f ? [...Buffer.from(ch, 'utf8')] : [ch.charCodeAt(0)];
    let n = b[0];
    if (ctrl) n = n === 0x3f ? 0x7f : (n & 0x80) | (n & 0x1f);
    if (meta) n = (n | 0x80) & 0xff;
    out += String.fromCharCode(n, ...b.slice(1));
    ctrl = meta = false;
  };
  for (let i = 0; i < t.length;) {
    if (t[i] !== '\\' || i + 1 >= t.length) { const ch = String.fromCodePoint(t.codePointAt(i)); poner(ch, true); i += ch.length; continue; }
    const c = t[i + 1];
    let k = i + 2;
    if (c === 'C' || c === 'M') { if (t[k] === '-') k++; if (c === 'C') ctrl = true; else meta = true; i = k; continue; }
    const hex = { x: /^[0-9a-fA-F]{0,2}/, u: /^[0-9a-fA-F]{0,4}/, U: /^[0-9a-fA-F]{0,8}/ }[c];
    if (hex) {
      const m = hex.exec(t.slice(k))[0];
      const cp = m ? parseInt(m, 16) : 0;
      const ch = cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      if (c === 'x') poner(ch); else out += ch;
      i = k + m.length;
      continue;
    }
    if (/[0-7]/.test(c)) { const m = /^[0-7]{1,3}/.exec(t.slice(i + 1))[0]; poner(String.fromCharCode(parseInt(m, 8) & 0xff)); i = i + 1 + m.length; continue; }
    if (Object.prototype.hasOwnProperty.call(simples, c)) poner(simples[c]);
    else { const ch = String.fromCodePoint(t.codePointAt(i + 1)); poner(ch, true); k = i + 1 + ch.length; }
    i = k;
  }
  return out;
}
/** `ansiC` como bash 3.2, que no conoce `\u` ni `\U`: quedan tal cual (`$'\u0027'` es `\u0027`). */
function ansiC32(s) {
  return ansiC(s, true);
}
/** Un texto hasta su primer NUL: un argumento o una ruta no lo llevan, el programa recibe lo de antes. */
function cortarEnNul(s) {
  const t = String(s);
  const k = t.indexOf('\0');
  return k < 0 ? t : t.slice(0, k);
}

/**
 * El valor de un `$'…'` asignado a una variable, en cada lectura del shell: 'bash', 'bash32' y 'zsh' lo cortan en el NUL
 * (bash al asignar; zsh al pasarlo a un programa o a lo que exporta), y 'zsh-arg' lo guarda entero, como zsh adentro del
 * comando: armado en el texto de un `sh -c "…${F}…"`, el argumento entero se corta en el NUL.
 */
function valorEnLecturas(x) {
  return { bash: cortarEnNul(ansiC(x)), bash32: cortarEnNul(ansiC32(x)), zsh: cortarEnNul(ansiCZsh(x)), 'zsh-arg': ansiCZsh(x) };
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
  for (const l of LECTURAS) {
    const ws = (crudas || []).map((w) => palabraConAnsi(w, l));
    let k = ws.findIndex((w) => w.replace(/^.*\//, '') === programa);
    if (k < 0) k = ws.findIndex((w) => w.includes(programa));
    if (k >= 0) out.push([programa, ...ws.slice(k + 1)]);
  }
  return out;
}

module.exports = { LECTURAS, PALABRA_CON_ANSI, conLecturas, desdeElProgramaEnLecturas, ansiC, ansiC32, ansiCZsh, cortarEnNul, lecturasConAnsi, palabraConAnsi, palabraDelShell, palabrasConAnsi, valorEnLecturas };
