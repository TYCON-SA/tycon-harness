'use strict';
// Las carpetas que cuentan por todas sus historias cuando el comando edita en el lugar (`sed -i`, `perl -pi`), para el
// freno de historias por consola (T-1157), y si el comando tiene un `for` del shell. Vive aparte para que
// bash-gate-records.js quede debajo del tope de tamaño.
//
// Con un editor en el lugar, una carpeta que nombra el comando cuenta por las historias que tiene adentro
// (`grep -rl x specs | xargs sed -i …`), también la que nombra un texto que puede correr (`python3 -c "…"`, `trap "…"`,
// `git submodule foreach "…"`): ese texto se parte en palabras. Uno solo no se parte, porque no corre: el guion de un
// `sed` o el programa de un `perl` que editan en el lugar y no corren ni escriben nada aparte
// (`'s#$(cd "$(dirname x)/../..")#'"$PWD"'#'` dejaba `x)/../..`, la carpeta de arriba). Y sólo cuando nada más en
// el comando puede correr ese texto después: cada condición de abajo cierra un camino que encontró una revisión.
// Un texto que aparece más de una vez en el comando no se exime: el mismo texto puede correr en otro lado.
// Lo dudoso sigue como antes, con todas las palabras: un comando que corre un texto que el freno no ve (una variable
// como comando, un shell que lee la entrada, un `source` de algo que no es un archivo, el `{}` de un `xargs`).
const path = require('path');
const { guionDeSedSinEfectos, palabras, piezasDeTramo, posicionesDeComando, programaDePerlSoloSustituye, textosCitados } = require('./bash-gate-words.js');
const { pelarEnv, sinPalabrasDelShell } = require('./bash-gate-expansions.js');
const { scriptsInline, tramos } = require('./bash-gate-targets.js');
const { FOR_IN, anidadosHasta, editaEnSitio } = require('./bash-gate-commands.js');

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish']);
// las opciones de un shell que llevan su valor en la palabra siguiente
const SHELL_CON_VALOR = /^[-+](?:o|O)$|^--(?:rcfile|init-file)$/;
// la edición en el lugar de un `sed` o un `perl` (`-i`, `-i.bak`, `-pi`, `--in-place`)
const EN_EL_LUGAR = (w) => /^-[A-Za-z0-9]*i/.test(w) || /^--in-place\b/.test(w);
// Lo que hace que un texto exento corra igual, o que `sed` o `perl` no sean el programa que el freno cree. Con
// cualquiera de estas cosas no se exime ningún texto:
//   · en cualquier lugar del comando, aun entre comillas: `$_` (la última palabra del comando anterior), las tablas de
//     funciones de zsh (`functions[perl]=…`), las variables con que el shell relee el comando (`BASH_COMMAND`,
//     `ZSH_DEBUG_CMD`), las banderas de zsh que evalúan un texto (`${(e)…}`) o las variables con que cambia qué
//     programa corre (`PATH`, `PERL5OPT`, `BASH_ENV`…);
//   · como comando, también en lo que corre adentro: una función (`node() { trap "$6" EXIT; }`) y lo que define, carga
//     o relee algo (`source`, `.`, `eval`, `trap`, `alias`, `fc`, `export`…). Un `grep "^firma() "` no define nada.
const REUSA_UN_TEXTO = new RegExp(String.raw`\$\{?_(?![A-Za-z0-9_])|\$\{\(`
  + String.raw`|\b(?:functions|aliases|galiases|saliases|dis_functions|builtins|commands)\s*\[`
  + String.raw`|\b(?:BASH_COMMAND|ZSH_DEBUG_CMD|ZSH_EXECUTION_STRING|BASH_EXECUTION_STRING|PATH|path|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|ZDOTDIR|PERL5OPT|PERL5LIB`
  + String.raw`|PERLLIB|LD_PRELOAD|DYLD_INSERT_LIBRARIES|DYLD_LIBRARY_PATH|IFS|PROMPT_COMMAND|PS4|SHELLOPTS|BASHOPTS)\b`);
const DEFINE_O_RELEE = new Set(['source', '.', 'eval', 'trap', 'alias', 'unalias', 'autoload', 'function', 'functions',
  'unfunction', 'fc', 'history', 'r', 'hash', 'enable', 'disable', 'exec', 'command', 'builtin', 'export', 'declare',
  'typeset', 'local', 'readonly', 'set', 'shopt', 'setopt', 'unsetopt', 'emulate', 'read', 'mapfile', 'readarray',
  'pushd', 'popd', 'zmodload']);

/** Cada tramo que corre, con su texto y sus palabras: los del comando y los de lo que corre adentro, sin partir. */
function tramosQueCorren(cmd) {
  const textos = [String(cmd || ''), ...anidadosHasta(cmd).leidos];
  return textos.flatMap((t) => tramos(t)).map((tramo) => ({
    texto: tramo,
    words: palabras(sinPalabrasDelShell(pelarEnv(tramo).resto)).filter((w) => w !== ''),
  }));
}

/** Las palabras de cada comando que corre. */
function comandosQueCorren(cmd) {
  return tramosQueCorren(cmd).map((t) => t.words);
}

/** ¿Corre un texto que el freno no ve? Entonces no se sabe qué palabra llega a un comando. */
function correTextoSinVer(words) {
  const c = String(words[0] || '');
  if (!c) return false;
  // una variable, una sustitución o el `{}` de un `xargs` como comando
  if (/[$`]|\{\}/.test(c)) return true;
  const nombre = path.basename(c).toLowerCase();
  if (SHELLS.has(nombre)) {
    // un shell sin `-c` y sin guion lee sus comandos de la entrada
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (w === '-s' || /^-[A-Za-z]*s[A-Za-z]*$/.test(w)) return true;
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(w)) return false;
      if (SHELL_CON_VALOR.test(w)) { i++; continue; }
      if (w === '--') return i + 1 >= words.length;
      if (!/^[-+]/.test(w)) return false;
    }
    return true;
  }
  if (nombre === 'source' || nombre === '.') {
    const arg = String(words[1] || '');
    return !arg || arg === '-' || /^\/dev\//.test(arg) || /[$`<(]/.test(arg);
  }
  return false;
}

/**
 * Los pedazos de un guion que empieza en `desde`. El lector parte en las comillas pegadas una palabra del shell
 * (`'s#a#'"$PWD"'#'` da tres), y un pedazo solo no es un guion que se sepa leer: se juntan, en orden y sin nada en el
 * medio, hasta el primer guion que `sinEfectos` acepta. Devuelve sus pedazos si son todas las palabras con blancos del
 * comando (las otras pueden ser cualquier cosa); si no, ninguno.
 */
function guionEntero(resto, desde, sinEfectos) {
  if (desde < 0 || desde >= resto.length) return [];
  for (let hasta = desde + 1; hasta <= resto.length; hasta++) {
    if (!sinEfectos(resto.slice(desde, hasta).join(''))) continue;
    const pedazos = resto.slice(desde, hasta);
    const conBlancos = resto.filter((w) => /\s/.test(w));
    return conBlancos.every((w) => pedazos.includes(w)) ? pedazos : [];
  }
  return [];
}

// Los programas que pueden acompañar a un texto exento, con las únicas opciones que aceptan. Pocos a propósito: muchos
// programas que «sólo leen» corren algo con una opción (`sort --compress-program`, `rg --pre`, `grep` con su
// preprocesador) o con un calificador de zsh en sus archivos (`ls *(e:'sh f':)`).
const ACOMPANANTES = new Map([
  ['cd', /^$/], ['echo', /^$/], ['printf', /^$/], ['cat', /^$/], ['pwd', /^$/], ['true', /^$/], ['false', /^$/],
  ['tail', /^-n?\d+$/], ['head', /^-n?\d+$/], ['wc', /^-[lcw]$/],
]);
// lo que el shell puede convertir en otra cosa en una palabra: comodines, calificadores y banderas de zsh, llaves, `~`
const PALABRA_RARA = /[()*?[\]{}~`]|\$[^A-Za-z_?]/;

/**
 * ¿El tramo no corre nada? Una asignación (`COMUN="…"`, con variables sólo por su nombre), o uno
 * de `ACOMPANANTES` con sus opciones y sin palabras que el shell convierta en otra cosa.
 */
function noCorreNada(words) {
  if (!words.length) return true;
  // `X=1`, o `COMUN=` y su valor entre comillas, que el lector deja en dos palabras
  const asigna = /^[A-Za-z_]\w*=/.test(String(words[0]));
  if (asigna && (words.length === 1 || (words.length === 2 && /=$/.test(String(words[0]))))) {
    // sólo variables por su nombre: `${ sh f; }`, `${|sh f}`, `$(…)` o las comillas invertidas corren un comando
    return !words.some((w) => /`|\$(?![A-Za-z_]|\{[A-Za-z_])/.test(String(w)));
  }
  const opciones = ACOMPANANTES.get(String(words[0]));
  if (!opciones) return false;
  return words.slice(1).every((w) => !PALABRA_RARA.test(String(w)) && (!String(w).startsWith('-') || opciones.test(String(w))));
}

// las opciones con que un `sed` o un `perl` que editan en el lugar no cargan ni corren nada más que su guion
const OPCIONES_DEL_SED = /^(?:-i(?:\.[\w.-]+)?|-[Enr]|--in-place(?:=\.[\w.-]+)?|--regexp-extended|--quiet|--silent)$/;
const OPCIONES_DEL_PERL = /^-(?:[pnlw]*i(?:\.[\w-]+)?|[pnlw]+|[pnlw]*e)$/;

/**
 * Los pedazos del guion, si los archivos del editor son nombres simples: uno con `$` o comillas invertidas puede traer
 * el texto exento a la lista de archivos (`${ZSH_EXECUTION_STRING#…}`), y `perl -p` abre como un comando el que lleva
 * `|` o `<` (`'sh</tmp/f.sh|'`).
 */
function soloConArchivosLiterales(resto, pedazos) {
  const archivos = resto.filter((w) => !w.startsWith('-') && !pedazos.includes(w));
  return archivos.every((w) => /^[\w./@%=:,-]+$/.test(w) && !w.startsWith('-')) ? pedazos : [];
}

/** Los textos de un comando que no corren: el guion de un editor en el lugar sin efectos. */
function textosQueNoCorren(cmd) {
  const out = new Set();
  if (REUSA_UN_TEXTO.test(String(cmd || ''))) return out;
  const todos = tramosQueCorren(cmd);
  const nombres = todos.map(({ words }) => path.basename(String(words[0] || '')).toLowerCase());
  if (nombres.some((n) => DEFINE_O_RELEE.has(n))) return out;
  // `node() …`, `node () …`, `node()(…)`: un paréntesis en el comando o al empezar la palabra que sigue
  if (todos.some(({ words }) => /\(/.test(String(words[0] || '')) || /^\(/.test(String(words[1] || '')))) return out;
  // cada tramo, un solo comando: el lector de palabras pierde un `&` suelto, y `true & sh f.sh` se leería `true sh f.sh`
  if (todos.some(({ texto }) => piezasDeTramo(texto.replace(/\d*[<>]&\d+|&>>?/g, ' ')).length !== 1)) return out;
  // los tramos que dejan un texto exento
  const duenos = new Set();
  for (const [i, { words }] of todos.entries()) {
    const antes = out.size;
    const c = path.basename(String(words[0] || '')).toLowerCase();
    const resto = words.slice(1);
    // el guion de un `sed` que edita en el lugar (el primero que no es una opción, sin `-e` ni `-f`) o el programa del `-e`
    // de un `perl -pi`
    // sólo con opciones de una lista cerrada: otra opción puede cargar o correr código (`perl -I. -Mf`, `sed -f`, `-e1e…`)
    if (['sed', 'gsed'].includes(c) && resto.filter((w) => w.startsWith('-')).every((w) => OPCIONES_DEL_SED.test(w))
      && resto.some(EN_EL_LUGAR)) {
      for (const w of soloConArchivosLiterales(resto, guionEntero(resto, resto.findIndex((x) => !x.startsWith('-')), guionDeSedSinEfectos))) out.add(w);
    }
    if (c === 'perl' && resto.filter((w) => w.startsWith('-')).every((w) => OPCIONES_DEL_PERL.test(w))
      && resto.some(EN_EL_LUGAR)) {
      const e = resto.findIndex((x) => /^-[pnlw]*e$/.test(x));
      if (e >= 0 && resto.filter((x) => /^-[pnlw]*e$/.test(x)).length === 1) {
        for (const w of soloConArchivosLiterales(resto, guionEntero(resto, e + 1, programaDePerlSoloSustituye))) out.add(w);
      }
    }
    if (out.size > antes) duenos.add(i);
  }
  // los demás comandos no corren nada: el guion se escribe en un archivo, y un `bash`, un `make` o un `git commit` del
  // mismo comando lo pueden correr después (`perl -pi -e 's#x#<comando>#' f.sh; bash f.sh`)
  if (todos.some(({ words }, i) => !duenos.has(i) && !noCorreNada(words))) return new Set();
  // un texto que aparece más de una vez puede correr en otro lado (`sed -i '' '<x>' f; watch '<x>'`): ese no se exime
  const veces = new Map();
  for (const w of palabrasSinPartir(cmd, new Set())) veces.set(w, (veces.get(w) || 0) + 1);
  for (const w of [...out]) if ((veces.get(w) || 0) > 1) out.delete(w);
  // ni uno con algo que la consola corre adentro (`"… $(grep -rl x specs | xargs sed -i …)"`): eso sí corre
  const leidos = anidadosHasta(cmd).leidos.filter(Boolean);
  for (const w of [...out]) if (leidos.some((l) => w.includes(l))) out.delete(w);
  return out;
}

/** Como `palabrasProfundas` (bash-gate-targets.js), sin partir los textos de `noPartir`. */
function palabrasSinPartir(cmd, noPartir) {
  const out = [];
  const ver = (texto, nivel) => {
    for (const tramo of tramos(texto)) {
      const citados = textosCitados(tramo, cmd);
      for (const w of palabras(tramo)) {
        if (!w || citados.has(w)) continue;
        out.push(w);
        if (nivel < 2 && /\s/.test(w) && !noPartir.has(w)) ver(w, nivel + 1);
      }
    }
  };
  ver(cmd, 0);
  for (const { script } of scriptsInline(cmd)) {
    for (const m of script.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) out.push(m[2]);
  }
  return out;
}

/** El análisis de un comando: si corre un texto que no se ve, y los textos que no corren. */
function analisis(cmd) {
  return { dudoso: comandosQueCorren(cmd).some(correTextoSinVer), noCorren: textosQueNoCorren(cmd) };
}

/**
 * De las palabras que el freno toma por archivos del editor (`nombradas`), las que pueden nombrar una carpeta que el
 * editor recorre: todas menos las que sólo salen de partir un texto que no corre. Ninguna si el editor en el lugar sólo
 * aparece en uno de esos textos; todas si el comando corre un texto que el freno no ve.
 */
function carpetasDelEditor(cmd, nombradas) {
  const { dudoso, noCorren } = analisis(cmd);
  if (dudoso || !noCorren.size) return nombradas;
  if (!editaEnSitio(cmd, { textos: noCorren })) return [];
  const quedan = new Set(palabrasSinPartir(cmd, noCorren));
  return nombradas.filter((w) => quedan.has(w));
}

/** ¿Edita en el lugar algo más que un texto que no corre? (La regla de las carpetas de los `cd`.) */
function editorQueCorre(cmd) {
  const { dudoso, noCorren } = analisis(cmd);
  return dudoso || !noCorren.size || editaEnSitio(cmd, { textos: noCorren });
}

// Un `for … in` del shell. Lo único que se deja de mirar es el programa que se le pasa a un intérprete que no es un
// shell (`python -c '…'`, `node -e "…"`, `ruby`/`perl`/`php`, o el heredoc de `python3 - <<'PY'`): su `for p in (…):`
// no es un bucle del shell. Se saca sólo cuando no hay duda; si no, el comando se lee entero, como siempre:
//   · el nombre del intérprete está en posición de comando (no dentro de un texto: `echo "usar node -e"; for …`);
//   · el programa es un texto cerrado; entre comillas dobles, sin `$(…)` ni comillas invertidas, que el shell sí corre;
//   · el heredoc es exactamente `<intérprete> [- [argumentos]] <<MARCA`, y se cierra con un renglón que es la marca (con
//     la marca sin comillas, sin `$(…)` ni comillas invertidas adentro). Los argumentos van sólo detrás de `-`, que dice
//     que el programa es el heredoc (con `-e`, `-c` o un guion nombrado, el heredoc es la entrada de otro programa, que
//     puede pasársela a un shell). Cada uno es una palabra hecha de texto, comillas y variables (`"$S/x.sh"`): sin
//     `$(…)`, comillas invertidas ni redirecciones, que correrían o cambiarían algo antes del programa;
//   · el intérprete arranca un comando (al principio, o después de `|`, `;`, `&&` o un salto de renglón): no es el
//     argumento de otro programa (`eval node -e …`);
//   · el heredoc es el único del renglón que lo abre, y ese renglón no sigue al anterior con `\`;
//   · fuera de las comillas no hay un comentario (`# …`), ni un `$'…'`, ni un heredoc cuya marca no sea una palabra
//     simple (`<<\MARCA`, `<<D-C`, `<<'D OC'`), ni un renglón que sigue al anterior con `\`: la lectura de las comillas
//     no conoce esas formas.
const INTERPRETE_NO_SHELL = String.raw`(?:[^\s;&|()'"]*\/)?(?:python[\d.]*|node|nodejs|ruby|perl|php)`;
const CUERPO_POR_OPCION = new RegExp(String.raw`(^|[;&|(\n][ \t]*)(${INTERPRETE_NO_SHELL}(?:\s+-[A-Za-z]+)*\s+-[ceE]\s+)("(?:\\[\s\S]|[^"\\])*"|'[^']*')`, 'g');
// (una variable se lee de una sola manera: `$A0` no es `$A` y `0`, si no la expresión tarda de más con muchas)
const VARIABLE_SIMPLE = String.raw`\$(?:[A-Za-z_]\w*(?!\w)|\{[A-Za-z_]\w*\})`;
const ARGUMENTO_SIMPLE = String.raw`(?:'[^'\n]*'|"(?:[^"\\$\`\n]|${VARIABLE_SIMPLE})*"|[^\s;&|()<>'"\`$\\#]|${VARIABLE_SIMPLE})+`;
const CUERPO_POR_HEREDOC = new RegExp(String.raw`(^|[;&|(\n][ \t]*)(${INTERPRETE_NO_SHELL}(?:[ \t]+-(?:[ \t]+${ARGUMENTO_SIMPLE})*)?[ \t]*<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\3[ \t]*\n)((?:[^\n]*\n)*?)([ \t]*\4[ \t]*)(?=\n|$)`, 'g');
const CORRE_EL_SHELL = /\$\(|`/;
function forDelShell(cmd) {
  const s = String(cmd || '');
  if (!FOR_IN.test(s)) return false;
  const es = posicionesDeComando(s);
  let fuera = '';
  for (let i = 0; i < s.length; i++) fuera += es[i] ? s[i] : ' ';
  if (/(?:^|[\s;&|()])#/.test(fuera) || /\$'|\\\r?\n/.test(s)) return true;
  for (const m of s.matchAll(/(?<!<)<<(?!<)-?[ \t]*(\S*)/g)) if (!/^(['"]?)[A-Za-z_]\w*\1(?:$|[;&|)])/.test(m[1])) return true;
  const enComando = (i) => es[i] === true;
  const t = s
    .replace(CUERPO_POR_OPCION, (todo, antes, interprete, cuerpo, en) => {
      const ini = en + antes.length;
      if (!enComando(ini) || !enComando(ini + interprete.length - 1)) return todo;
      if (cuerpo[0] === '"' && CORRE_EL_SHELL.test(cuerpo)) return todo;
      return `${antes}${interprete}''`;
    })
    .replace(CUERPO_POR_HEREDOC, (todo, antes, apertura, comilla, _marca, cuerpo, cierre, en) => {
      if (!enComando(en + antes.length)) return todo;
      // el renglón que lo abre: el único heredoc, y no la continuación del anterior
      const desde = s.lastIndexOf('\n', en + antes.length - 1) + 1;
      const renglon = s.slice(desde, s.indexOf('\n', en + antes.length));
      if ((renglon.match(/<</g) || []).length !== 1 || /\\[ \t]*$/.test(s.slice(0, desde).replace(/\n$/, ''))) return todo;
      if (!comilla && CORRE_EL_SHELL.test(cuerpo)) return todo;
      return `${antes}${apertura}${cierre}`;
    });
  return FOR_IN.test(t);
}

module.exports = { carpetasDelEditor, comandosQueCorren, correTextoSinVer, editorQueCorre, forDelShell, textosQueNoCorren };
