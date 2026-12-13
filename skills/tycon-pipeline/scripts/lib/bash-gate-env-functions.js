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
const { palabrasEnteras, pelarEnv } = require('./bash-gate-expansions.js');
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

// un shell, o un programa nombrado por su ruta relativa (`./g.sh`, `sub/g.sh`, `g.sh`): lo que se busca en la carpeta
const SHELL_O_GUION = /^(?:\S*\/)?(?:sh|bash|zsh|dash|ksh)$|^(?![\\/~])\S*(?:\/|\.sh$)/;
// lo que puede ir entre el `env` y el programa sin ser el programa
const DELANTE_DEL_PROGRAMA = /^(?:[^=\s]+=.*|-.*|nice|nohup|time|command|exec|timeout|env)$/;

/**
 * Si un `env -C`/`--chdir` con una carpeta que no se lee tal cual (una variable, `$(…)`, un comodín) corre un shell o un
 * programa por su ruta relativa (T-1096): el lector de guiones no sabe en qué carpeta buscar el guion, y lo que no se sabe
 * frena. Con `env` anidados (`env -C a env -C "$D" bash g.sh`), cuenta cualquiera de sus carpetas.
 */
function envSinCarpeta(cmd) {
  const t = String(cmd);
  if (!/env/.test(t.replace(/['"\\[\]]/g, ''))) return false;
  const { RUTA_LISA } = require('./bash-gate-cd-parts.js');
  return comandosAnidados(t).flatMap((x) => tramos(x)).some((tramo) => {
    let r = pelarEnv(tramo);
    let dudosa = false;
    let armada = false;
    for (let k = 0; k < 8 && r.carpetas.length; k++) {
      if (r.carpetas.some((c) => !RUTA_LISA.test(c))) dudosa = true;
      // una carpeta con `$(…)` o comillas invertidas se parte en palabras (`$(echo sub)`): no se sabe cuál es el programa
      if (r.carpetas.some((c) => /\$\(|`/.test(c))) armada = true;
      const siguiente = pelarEnv(r.resto);
      if (!siguiente.carpetas.length) break;
      r = siguiente;
    }
    if (!dudosa) return false;
    const ws = palabrasEnteras(r.resto);
    if (armada) return ws.some((w) => SHELL_O_GUION.test(w));
    const programa = ws.find((w) => !DELANTE_DEL_PROGRAMA.test(w));
    return programa !== undefined && SHELL_O_GUION.test(programa);
  });
}

/** El cartel del freno de `envSinCarpeta`, con el comando. */
function cartelDeEnvSinCarpeta(via) {
  return `⛔ tycon-pipeline — GUION EN UNA CARPETA QUE NO SE PUEDE LEER\n\n  ${via}\n  El comando corre un shell o un guion desde la carpeta de un \`env -C\` (o \`--chdir\`) que no se lee tal cual\n  (una variable, \`$(…)\`, un comodín): el freno no sabe qué guion corre ni qué hace.\n  Cómo seguir: escribí la carpeta tal cual (\`env -C sub bash g.sh\`), o entrá antes con \`cd\`.\n`;
}

/** El cartel del freno, con el comando. */
function cartelDeCambiaElShell(via) {
  return `⛔ tycon-pipeline — FUNCIÓN O GUION DE ARRANQUE POR EL ENTORNO\n\n  ${via}\n  El comando le pasa al shell una función (\`BASH_FUNC_…\`), un guion de arranque (\`BASH_ENV\`) o una variable de\n  nombre armado: adentro puede cambiar lo que hace cualquier comando, y el freno no ve qué corre.\n  Cómo seguir: corré el comando sin esa variable; si la función o el arranque hacen falta, escribilos en el guion.\n`;
}

module.exports = { cambiaElShell, cartelDeCambiaElShell, envSinCarpeta, cartelDeEnvSinCarpeta };
