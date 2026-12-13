'use strict';
/**
 * bash-gate-env-functions.js — la función o el guion de arranque que un comando le pasa al shell por el entorno, para
 * el freno de escrituras por consola (T-1095).
 *
 * Una función exportada (`env 'BASH_FUNC_git%%=() { …; }' bash g.sh`) cambia lo que hace cualquier comando del shell
 * que arranca, y `BASH_ENV` le hace correr otro guion antes del suyo: el freno no lee ninguno de los dos, y el guion que
 * sí lee puede parecer inofensivo. `cambiaElShell` dice si el comando asigna uno de esos nombres en cualquier tramo,
 * también anidado o detrás de `env -S` (con `palabras`, que resuelve `$'\x42…'`), o si detrás de `env` hay una
 * asignación con el nombre armado (`"${P}C_x%%=…"`) o una palabra que sólo se arma al correr (`"$(cat f)"`), que puede
 * ser una de ellas; también la asignación que guarda una de ellas en su valor. Nombrarlos en un texto que no es una asignación (`grep BASH_FUNC_`, un `-m` con la palabra) no cuenta.
 */
const path = require('path');
const { palabras } = require('./bash-gate-words.js');
const { palabrasEnteras } = require('./bash-gate-expansions.js');
const { tramos } = require('./bash-gate-targets.js');
const { comandosAnidados } = require('./bash-gate-commands.js');

// la palabra que asigna uno de esos nombres: también con `+=`, con el `(` o la `{` de un grupo pegados delante
// (`(BASH_ENV=g.sh bash ok.sh)`), o guardada en el valor de otra para pasarla después (`N='BASH_FUNC_x%%=…'; env "$N"`)
const ASIGNA_UNO = /^[({]*(?:BASH_FUNC_[^=]*|BASH_ENV\+?)=/;
const asignaUno = (w) => ASIGNA_UNO.test(w) || (w.includes('=') && ASIGNA_UNO.test(w.slice(w.indexOf('=') + 1)));
const OPCION_DE_ENV_CON_VALOR = /^-[iv0]*[uCPaS]$|^--(?:unset|chdir|argv0|split-string)$/;

/** El nombre que asigna una palabra (lo de antes del primer `=`), o null si no tiene `=`. */
const nombreAsignado = (w) => (w.includes('=') ? w.slice(0, w.indexOf('=')) : null);

/**
 * Si detrás de un `env` del tramo hay una asignación de nombre armado, o una palabra que sólo se arma al correr (con
 * `$(…)` o comillas invertidas). Una variable sola (`env -u X $N g.js`) es el programa: lo mira el resto del freno.
 */
function armadoDetrasDeEnv(tramo) {
  const ws = palabrasEnteras(tramo);
  // `env` también escrito con un comodín (`/usr/bin/[e]nv`)
  for (let j = ws.findIndex((w) => path.basename(w).replace(/[[\]]/g, '') === 'env') + 1; j > 0 && j < ws.length; j++) {
    const w = ws[j];
    if (OPCION_DE_ENV_CON_VALOR.test(w)) { j++; continue; }
    if (w.startsWith('-')) continue;
    const nombre = nombreAsignado(w);
    if (nombre === null) return /\$\(|`/.test(w);
    if (/[$`]/.test(nombre)) return true;
  }
  return false;
}

/** Si el comando le pasa al shell una función o un guion de arranque por el entorno, o puede pasárselo. */
function cambiaElShell(cmd) {
  const t = String(cmd);
  // sin `BASH` ni `env` a la vista (sin comillas, barras ni corchetes) ni una cadena `$'…'`, no hay cómo nombrarlos
  if (!/BASH|env/i.test(t.replace(/['"\\[\]]/g, '')) && !t.includes("$'")) return false;
  // las dos lecturas de las palabras: `palabras` resuelve `$'…'`, y `palabrasEnteras` las comillas pegadas a texto
  // (`BASH_"FUNC"_x%%=…`)
  return comandosAnidados(t).flatMap((x) => tramos(x)).some((tramo) =>
    [...palabras(tramo), ...palabrasEnteras(tramo)].some(asignaUno) || armadoDetrasDeEnv(tramo));
}

/** El cartel del freno, con el comando. */
function cartelDeCambiaElShell(via) {
  return `⛔ tycon-pipeline — FUNCIÓN O GUION DE ARRANQUE POR EL ENTORNO\n\n  ${via}\n  El comando le pasa al shell una función (\`BASH_FUNC_…\`), un guion de arranque (\`BASH_ENV\`) o una variable de\n  nombre armado: adentro puede cambiar lo que hace cualquier comando, y el freno no ve qué corre.\n  Cómo seguir: corré el comando sin esa variable; si la función o el arranque hacen falta, escribilos en el guion.\n`;
}

module.exports = { cambiaElShell, cartelDeCambiaElShell };
