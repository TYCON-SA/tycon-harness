'use strict';
/**
 * bash-gate-inline-programs.js — el intérprete con su programa en la línea que lanza un shell, para el freno de
 * escrituras por consola (T-929): `perl -e 'exec "sh", "-s", @ARGV' h.md <<EOF` le pasa el heredoc a un shell, que lo
 * corre como comandos, con `h.md` como `$1`. Vive aparte para que el lector de expansiones quede debajo del tope de
 * tamaño; lo carga a demanda (los dos se necesitan).
 */

// el lector de expansiones, a demanda: él también carga éste
const E = () => require('./bash-gate-expansions.js');
const { palabras } = require('./bash-gate-words.js');

// un intérprete con su programa en la línea, y la opción que lo trae (`perl -e`, `python3 -c`, `ruby -e`, `node -e` o
// `-p`, `php -r`, `bun -e`, `deno eval`); `perl -le` y `-ne` también. `awk` lleva el programa como primer argumento
const INTERPRETE_EN_LINEA = /^(?:perl[\d.]*|python[\d.]*|pypy[\d.]*|ruby|node|nodejs|bun|deno|php|lua[\d.]*|[gnm]?awk)$/;
const OPCION_DEL_PROGRAMA = /^-[A-Za-z]*[eEcp]$|^--(?:eval|print)$|^eval$/;
// un shell nombrado como palabra suelta (`"sh"`, `/bin/bash`, `qw(sh -s)`, el de `$SHELL`), no `x.sh` ni `shutil`
const NOMBRA_UN_SHELL = /(?<![\w.-])(?:sh|bash|zsh|dash|ksh|mksh|fish|csh|tcsh|SHELL)(?![\w.-])/;
// lo que lanza otro programa: `exec`, `system`, `spawn`, `popen`, `subprocess`, `fork`, comillas invertidas, `qx`,
// `open(…, "|sh")` o la tubería de awk (`print | "sh"`)
// (también detrás de un `_`: `shell_exec`, `proc_open`, `posix_spawnp`), `passthru` y el `Command` de Deno
const LANZA_UN_PROGRAMA = /(?<![A-Za-z\d])(?:exec\w*|system|spawn\w*|popen\w*|subprocess|Popen|fork|qx|open|passthru|Command)(?![A-Za-z\d])|`|\|[ \t]*["']/;

/** Las palabras del intérprete con su programa en la línea: `{ programa, args }` (lo que sigue al programa), o null. */
function programaEnLinea(words) {
  const { nombreDeComando } = E();
  if (!INTERPRETE_EN_LINEA.test(nombreDeComando(words[0]))) return null;
  // `-r` trae el programa sólo en php; en ruby y node carga un módulo
  const opcion = nombreDeComando(words[0]) === 'php' ? /^-r$/ : OPCION_DEL_PROGRAMA;
  let k = /awk$/.test(nombreDeComando(words[0])) ? 0 : words.findIndex((w, i) => i > 0 && opcion.test(w));
  if (k < 0) return null;
  // las opciones que siguen (`perl -p -e …`, `awk -F: …`) no son el programa
  let j = k + 1;
  while (j < words.length && /^-/.test(words[j]) && words[j] !== '-') j += /^-[Fvfr]$/.test(words[j]) ? 2 : 1;
  if (j >= words.length) return null;
  return { programa: String(words[j]), args: words.slice(j + 1) };
}

/**
 * ¿El programa en la línea de un intérprete puede lanzar un shell? El shell hereda la entrada del intérprete y la lee
 * como comandos (`perl -e 'exec "sh", "-s", @ARGV' h.md <<EOF`). Cuenta si el programa lanza algo y el shell aparece en
 * el programa o en sus argumentos (`perl -e 'exec @ARGV' sh -s`): leer de más el cuerpo de un heredoc sólo puede frenar
 * de más, pero un programa que sólo busca la palabra (`perl -ne 'print if /bash/'`) no lanza nada.
 */
function programaLanzaUnShell(words) {
  const p = programaEnLinea(words);
  return Boolean(p) && LANZA_UN_PROGRAMA.test(p.programa) && NOMBRA_UN_SHELL.test([p.programa, ...p.args].join(' '));
}

/** Los `$1`, `$2`… de un shell que lee su entrada, desde sus palabras: lo que sigue a `-s`, a `-` o a `/dev/stdin`. */
function argumentosDeUnShell(words) {
  const { LA_ENTRADA_COMO_ARCHIVO } = E();
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (/^-[A-Za-z]*s[A-Za-z]*$/.test(w) || w === '-' || LA_ENTRADA_COMO_ARCHIVO.test(w)) {
      const resto = words.slice(i + 1);
      return resto[0] === '--' || resto[0] === '-' ? resto.slice(1) : resto;
    }
    if (!/^-/.test(w)) return [];
  }
  return [];
}

/**
 * Lo que el shell que lee la entrada del tramo recibe como `$1`, `$2`…: lo que sigue a `-s` (`sh -s a b <<EOF`), o, si
 * lo lanza un intérprete, lo que sigue a su programa (`perl -e 'exec "sh", "-s", @ARGV' a <<EOF`), y si ahí va el shell
 * entero (`perl -e 'exec @ARGV' sh -s a`), lo de ese shell. Vacío si no hay.
 */
function argumentosDelShellQueLee(tramo) {
  const { sinPalabrasDelShell, REDIRECCION, SHELLS_QUE_LEEN_COMANDOS } = E();
  const words = palabras(sinPalabrasDelShell(String(tramo).replace(REDIRECCION, ' '))).filter((w) => w !== '');
  const p = programaEnLinea(words);
  if (!p) return argumentosDeUnShell(words);
  return SHELLS_QUE_LEEN_COMANDOS.has(E().nombreDeComando(p.args[0])) ? argumentosDeUnShell(p.args) : p.args;
}

module.exports = { programaEnLinea, programaLanzaUnShell, argumentosDeUnShell, argumentosDelShellQueLee };
