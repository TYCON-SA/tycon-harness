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
const { ENVOLTORIOS_CON_VALOR, palabrasEnteras, pelarEnv } = require('./bash-gate-expansions.js');
const { tramos } = require('./bash-gate-targets.js');
const { comandosAnidados } = require('./bash-gate-commands.js');

// la palabra que asigna uno de esos nombres: también con `+=`, con el `(` o la `{` de un grupo pegados delante
// (`(BASH_ENV=g.sh bash ok.sh)`), o guardada en el valor de otra para pasarla después (`N='BASH_FUNC_x%%=…'; env "$N"`)
const ASIGNA_UNO = /^[({]*(?:BASH_FUNC_[^=]*|BASH_ENV\+?)=/;
const asignaUno = (w) => ASIGNA_UNO.test(w) || (w.includes('=') && ASIGNA_UNO.test(w.slice(w.indexOf('=') + 1)));
const OPCION_DE_ENV_CON_VALOR = /^-[iv0]*[uCPaS]$|^--[ucas][\w-]*$/;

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
// los envoltorios sin opciones con valor que pueden ir entre el `env` y el programa
const ENVOLTORIOS_SIMPLES = /^(?:nohup|command|exec|time|builtin|env)$/;

/** El programa de las palabras `ws`: sin las asignaciones ni los envoltorios, con sus opciones y sus valores. */
function programaDe(ws) {
  let i = 0;
  while (i < ws.length) {
    const w = ws[i];
    if (/^[^=\s-][^=\s]*=/.test(w)) { i++; continue; }
    const b = path.basename(w);
    const valor = Object.prototype.hasOwnProperty.call(ENVOLTORIOS_CON_VALOR, b) ? ENVOLTORIOS_CON_VALOR[b] : null;
    if (!valor && !ENVOLTORIOS_SIMPLES.test(b)) return w;
    i++;
    while (i < ws.length && ws[i].startsWith('-')) i += valor && valor.test(ws[i]) ? 2 : 1;
    // `timeout` lleva además la duración
    if (b === 'timeout') i++;
  }
  return undefined;
}

// un shell por su nombre, en cualquier lugar de las palabras
const NOMBRE_DE_SHELL = /^(?:\S*\/)?(?:sh|bash|zsh|dash|ksh)$/;
// los programas que corren otro con las palabras que siguen (`env -C "$D" xargs bash`)
const CORRE_OTRO = /^(?:xargs|parallel)$/;

/**
 * Si un `env -C`/`--chdir` con una carpeta que no se lee tal cual (una variable, `$(…)`, un comodín) corre un shell o un
 * programa por su ruta relativa (T-1096): el lector de guiones no sabe en qué carpeta buscar el guion, y lo que no se sabe
 * frena. Mira cada `env` del tramo, esté donde esté (detrás de un `&`, de la cabeza de un `case` o de una función); con
 * `env` anidados (`env -C a env -C "$D" bash g.sh`), cuenta cualquiera de sus carpetas. Si la carpeta tiene un `$(…)` o
 * unas comillas invertidas que se partieron en palabras, no se sabe dónde empieza el programa: frena si alguna palabra es
 * un shell, o si no queda programa.
 */
function envSinCarpeta(cmd) {
  const t = String(cmd);
  if (!/env/.test(t.replace(/['"\\[\]]/g, ''))) return false;
  const { RUTA_LISA } = require('./bash-gate-cd-parts.js');
  // el tramo entero (`pelarEnv` resuelve un `env` escrito con comillas o barras: `\env`, `"env"`) y desde cada `env` que
  // no está adentro de unas comillas (el texto de un `-m` que lo nombra no corre); los de adentro de otro shell
  // (`bash -c "…"`) los trae `comandosAnidados`
  const desdeCadaEnv = (tramo) => {
    const tapado = tramo.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (m) => ' '.repeat(m.length));
    return [tramo, ...[...tapado.matchAll(/(?:^|[\s;&|(){}])(?=(?:\S*\/)?env(?:\s|$))/g)].map((m) => tramo.slice(m.index + m[0].length))];
  };
  return comandosAnidados(t).flatMap((x) => tramos(x)).flatMap((x) => x.split(/(?<![&>|])&(?![&>])/)).flatMap(desdeCadaEnv).some((tramo) => {
    let r = pelarEnv(tramo);
    let dudosa = false;
    let armada = false;
    for (let k = 0; k < 8 && r.carpetas.length; k++) {
      if (r.carpetas.some((c) => !RUTA_LISA.test(c))) dudosa = true;
      // partida en palabras: un `$(` sin su `)` o unas comillas invertidas sin cerrar (`$(echo sub)` sin comillas)
      if (r.carpetas.some((c) => (c.match(/\(/g) || []).length > (c.match(/\)/g) || []).length || c.split('`').length % 2 === 0)) armada = true;
      const siguiente = pelarEnv(r.resto);
      if (!siguiente.carpetas.length) break;
      r = siguiente;
    }
    if (!dudosa) return false;
    const ws = palabrasEnteras(r.resto);
    if (armada && ws.some((w) => NOMBRE_DE_SHELL.test(w))) return true;
    // con la carpeta partida, el programa va después de la palabra que la cierra
    let resto = r.resto;
    if (armada) { const cierre = /[)`]\S*(?=\s|$)/.exec(resto); resto = cierre ? resto.slice(cierre.index + cierre[0].length) : ''; }
    const delResto = palabrasEnteras(resto);
    const programa = programaDe(delResto);
    if (programa === undefined) return armada;
    if (CORRE_OTRO.test(path.basename(programa))) return delResto.some((w) => NOMBRE_DE_SHELL.test(w) || /\.sh$/i.test(w));
    return SHELL_O_GUION.test(programa);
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
