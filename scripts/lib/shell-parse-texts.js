'use strict';
/**
 * shell-parse-texts.js — qué texto de un comando corre y cuál no: lo que el lector común de comandos
 * (`scripts/lib/shell-parse.js`) aprende de los textos, en un archivo aparte.
 *
 * Lee lo que devuelve `leerComando`, sin pedirle nada más: los comandos y los textos que el común deja, cada uno con el
 * comando que lo tiene como palabra. El freno de escrituras lo carga siempre y no arranca sin él; los otros frenos no lo
 * cargan.
 *
 * Lo que sabe:
 *   · el guion de un `sed -i` o el programa de un `perl -pi -e` que sólo cambian el texto que leen son texto, si nada más
 *     del comando puede correrlos después (`textosQueNoCorren`);
 *   · una sustitución entre comillas simples no corre, y la herramienta de pendientes del arnés guarda su texto sin
 *     correrlo (`paraVerSiCorreTexto`, para `ejecutaTexto` del común);
 *   · el `for` del programa de un intérprete que no es shell no es un `for` de la consola (`forDelShell`);
 *   · los `<` y `>` entre las comillas de un `echo` son texto (`sinMayoresDeEcho`), y las rutas de las órdenes de
 *     PowerShell que escriben archivos (`rutasDePowerShell`).
 * Y dos preguntas del freno de las historias por consola, leídas con eso: qué carpetas nombradas recorre un editor en el
 * lugar (`carpetasDelEditor`, `editorQueCorre`) y las palabras de un `sed` que sólo imprime (`palabrasDeSedsSinI`).
 *
 * FALLA CERRADO: lo que no se sabe leer cuenta como texto que corre. Sin los textos de la lectura, ningún texto se
 * exime, y un texto que el común deja sin que se sepa de qué comando es no deja eximir a otro igual.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./shell-parse.js');

// quién anota una falla propia del lector (la da el freno que lo carga, con `anotarFallas`): lo que falla se lee como
// lo que no se sabe leer, y además queda en el registro de fallas del freno
let anotar = null;
/** El freno que carga el lector le pasa cómo anotar una falla suya (`f(error, motivo)`); sin eso no se anota nada. */
function anotarFallas(f) { anotar = typeof f === 'function' ? f : null; }
const fallo = (e) => { if (anotar) try { anotar(e, 'shell-parse-texts: cuenta como lo que no se sabe leer'); } catch (_) { /* sin registro */ } };

// ── los lenguajes de sed y perl ────────────────────────────────────────────

/**
 * ¿El guion de `sed` sólo cambia el texto que lee? Sin `r`, `R`, `w`, `W`, `e` ni `F` (leen, escriben o corren algo
 * aparte) y sin los indicadores `w` o `e` de un `s`. Lo que no se sabe leer cuenta como que no.
 */
function guionDeSedSinEfectos(guion) {
  const s = String(guion);
  let i = 0;
  // hasta el delimitador sin escapar (`\/` no corta); -1 si no cierra
  const hasta = (d, j) => { for (; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === d) return j; } return -1; };
  const direccion = () => {
    if (/\d/.test(s[i] || '')) { while (/[\d~]/.test(s[i] || '')) i++; return true; }
    // las de GNU sed después de la coma: `addr,+N` y `addr,~N`
    if (/[+~]/.test(s[i] || '') && /\d/.test(s[i + 1] || '')) { i++; while (/\d/.test(s[i] || '')) i++; return true; }
    if (s[i] === '$') { i++; return true; }
    if (s[i] === '/' || s[i] === '\\') {
      const d = s[i] === '\\' ? s[++i] : '/';
      const fin = hasta(d, i + 1);
      if (fin < 0) return false;
      i = fin + 1;
      while (/[IM]/.test(s[i] || '')) i++;
    }
    return true;
  };
  while (i < s.length) {
    while (/[\s;{}]/.test(s[i] || '')) i++;
    if (i >= s.length) break;
    if (!direccion()) return false;
    if (s[i] === ',') { i++; if (!direccion()) return false; }
    while (/[\s!]/.test(s[i] || '')) i++;
    const c = s[i++];
    if (c === undefined) return false;
    if (c === '}' || c === '{') continue;
    if (c === 's' || c === 'y') {
      const d = s[i];
      if (!d || /[\s\\\n]/.test(d)) return false;
      const medio = hasta(d, i + 1);
      const fin = medio < 0 ? -1 : hasta(d, medio + 1);
      if (fin < 0) return false;
      i = fin + 1;
      const flags = /^[gGiIpmM\d]*/.exec(s.slice(i))[0];
      i += flags.length;
      if (!/^(?:$|[\s;}])/.test(s.slice(i))) return false;
      continue;
    }
    if ('dDpPnNgGhHxlz='.includes(c)) continue;
    if (c === 'q' || c === 'Q') { while (/\d/.test(s[i] || '')) i++; continue; }
    // el texto de `a`, `i` y `c` llega hasta el fin de la línea; la etiqueta de `b`, `t`, `T` y `:`, hasta el primer
    // espacio o `;`, como la corta el `sed` de GNU: lo que sigue es otro comando (`t x e` corre `e`)
    if ('aic'.includes(c)) { const nl = s.indexOf('\n', i); i = nl < 0 ? s.length : nl + 1; continue; }
    if ('btT:'.includes(c)) { while (/[ \t]/.test(s[i] || '')) i++; while (i < s.length && !/[\s;]/.test(s[i])) i++; continue; }
    return false;
  }
  return true;
}

/**
 * ¿El programa de un `perl -pi -e` es sólo sustituciones? Uno o más `s<d>…<d>…<d><indicadores>` separados por `;`, con
 * un delimitador que no abre ni cierra (`/ # | ! , : ~`) y los indicadores `g i m s x`, sin `$`, `@`, llaves, comillas
 * invertidas ni salto de renglón, y sin una barra seguida de una cifra en el reemplazo (perl lee `\1` como `$1`).
 */
function programaDePerlSoloSustituye(programa) {
  const s = String(programa);
  if (/[$@{}`\n\r]/.test(s)) return false;
  const hasta = (d, j) => { for (; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === d) return j; } return -1; };
  let i = 0;
  let sustituciones = 0;
  while (i < s.length) {
    while (/[\s;]/.test(s[i] || '')) i++;
    if (i >= s.length) break;
    if (s[i] !== 's' || !/[/#|!,:~]/.test(s[i + 1] || '')) return false;
    const d = s[i + 1];
    const medio = hasta(d, i + 2);
    if (medio < 0) return false;
    const fin = hasta(d, medio + 1);
    if (fin < 0 || /\\\d/.test(s.slice(medio + 1, fin))) return false;
    i = fin + 1;
    while (/[gimsx]/.test(s[i] || '')) i++;
    if (i < s.length && !/[\s;]/.test(s[i])) return false;
    sustituciones++;
  }
  return sustituciones > 0;
}

// ── el guion de un editor en el lugar ──────────────────────────────────────

// Lo que hace que un texto exento corra igual, o que `sed` o `perl` no sean el programa que el freno cree. Con cualquiera
// de estas cosas, en cualquier lugar del comando y aun entre comillas, no se exime ningún texto: `$_` (la última palabra
// del comando anterior), las banderas de zsh que evalúan un texto (`${(e)…}`), una sustitución de bash 5.3 y zsh
// (`${ …; }`, `${|…}`), las tablas de funciones de zsh (`functions[perl]=…`), las variables con que el shell relee el
// comando y las que cambian qué programa corre (`PATH`, `PERL5OPT`, `BASH_ENV`…).
const REUSA_UN_TEXTO = new RegExp(String.raw`\$\{?_(?![A-Za-z0-9_])|\$\{[(\s|]`
  + String.raw`|\b(?:functions|aliases|galiases|saliases|dis_functions|builtins|commands)\s*\[`
  + String.raw`|\b(?:BASH_COMMAND|ZSH_DEBUG_CMD|ZSH_EXECUTION_STRING|BASH_EXECUTION_STRING|PATH|path|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|ZDOTDIR|PERL5OPT|PERL5LIB`
  + String.raw`|PERLLIB|LD_PRELOAD|DYLD_INSERT_LIBRARIES|DYLD_LIBRARY_PATH|IFS|PROMPT_COMMAND|PS4|SHELLOPTS|BASHOPTS)\b`);
// lo que define, carga o relee algo: con uno de éstos como comando, ningún texto se exime
const DEFINE_O_RELEE = new Set(['source', '.', 'eval', 'trap', 'alias', 'unalias', 'autoload', 'function', 'functions',
  'unfunction', 'fc', 'history', 'r', 'hash', 'enable', 'disable', 'exec', 'command', 'builtin', 'export', 'declare',
  'typeset', 'local', 'readonly', 'set', 'shopt', 'setopt', 'unsetopt', 'emulate', 'read', 'mapfile', 'readarray',
  'pushd', 'popd', 'zmodload']);
// las palabras del shell en el lugar de un comando: un bucle, una condición o un grupo pueden volver a correr un tramo
const PALABRA_DEL_SHELL = /^(?:for|while|until|select|case|esac|if|then|else|elif|fi|do|done|function|coproc|time|!|\{|\}|\[\[|\]\])$/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish']);
const SHELL_CON_VALOR = /^[-+](?:o|O)$|^--(?:rcfile|init-file)$/;
// la edición en el lugar de un `sed` o un `perl` (`-i`, `-i.bak`, `-pi`, `--in-place`)
const EN_EL_LUGAR = (w) => /^-[A-Za-z0-9]*i/.test(w) || /^--in-place\b/.test(w);
// las opciones con que un `sed` o un `perl` que editan en el lugar no cargan ni corren nada más que su guion
const OPCIONES_DEL_SED = /^(?:-i(?:\.[\w.-]+)?|-[Enr]|--in-place(?:=\.[\w.-]+)?|--regexp-extended|--quiet|--silent)$/;
const OPCIONES_DEL_PERL = /^-(?:[pnlw]*i(?:\.[\w-]+)?|[pnlw]+|[pnlw]*e)$/;
// los programas que pueden acompañar a un texto exento, con las únicas opciones que aceptan. Pocos a propósito: muchos
// programas que «sólo leen» corren algo con una opción (`sort --compress-program`, `rg --pre`)
const ACOMPANANTES = new Map([
  ['cd', /^$/], ['echo', /^$/], ['printf', /^$/], ['cat', /^$/], ['pwd', /^$/], ['true', /^$/], ['false', /^$/],
  ['tail', /^-n?\d+$/], ['head', /^-n?\d+$/], ['wc', /^-[lcw]$/],
]);
// lo que el shell puede convertir en otra cosa en una palabra: comodines, calificadores y banderas de zsh, llaves, `~`
const PALABRA_RARA = /[()*?[\]{}~`]|\$[^A-Za-z_?]/;
// lo que separa un comando del siguiente afuera de las comillas
const ENTRE_COMANDOS = /\$\(|<\(|>\(|[;&|\n(){}`]/;

/** El comando con lo citado en `"` y los comentarios en blanco (lo que el común lee afuera de las comillas). */
function afueraDeComillas(s) {
  const f = S.posicionesFueraDeComillas(s);
  let out = '';
  for (let i = 0; i < s.length; i++) out += f(i) ? s[i] : f.esComentario(i) ? ' ' : '"';
  return out;
}

/** La primera palabra de cada tramo, afuera de las comillas: donde va un comando o una palabra del shell. */
function primerasPalabras(afuera) {
  return afuera.replace(/\d*[<>]&(?:\d+|-)?|&>>?/g, ' ').split(ENTRE_COMANDOS)
    .map((t) => t.trim().split(/\s+/)[0]).filter(Boolean);
}

/** El programa de un comando del común, por su nombre (sin ruta, en minúsculas); null si no se sabe. */
const nombreDe = (k) => (typeof k.palabras[0] === 'string' ? path.basename(k.palabras[0]).toLowerCase() : null);

/** ¿El comando del común no corre nada? Uno de `ACOMPANANTES`, escrito tal cual, con sus opciones y palabras simples. */
function noCorreNada(k) {
  const opciones = ACOMPANANTES.get(String(k.crudas[0]));
  if (!opciones || nombreDe(k) !== k.crudas[0]) return false;
  return k.crudas.slice(1).every((w) => !PALABRA_RARA.test(String(w)) && (!String(w).startsWith('-') || opciones.test(String(w))));
}

/** ¿El comando corre un texto que nadie ve? Una variable o una sustitución como programa, un shell que lee su entrada. */
function correTextoSinVer(k) {
  const c = k.crudas[0];
  if (typeof c !== 'string' || typeof k.palabras[0] !== 'string' || /[$`]|\{\}/.test(c)) return true;
  const nombre = nombreDe(k);
  const w = k.palabras;
  if (SHELLS.has(nombre)) {
    for (let i = 1; i < w.length; i++) {
      const x = w[i];
      if (typeof x !== 'string') return true;
      if (x === '-s' || /^-[A-Za-z]*s[A-Za-z]*$/.test(x)) return true;
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(x)) return false;
      if (SHELL_CON_VALOR.test(x)) { i++; continue; }
      if (x === '--') return i + 1 >= w.length;
      if (!/^[-+]/.test(x)) return false;
    }
    return true;
  }
  if (nombre === 'source' || nombre === '.') {
    const arg = w[1];
    return typeof arg !== 'string' || !arg || arg === '-' || /^\/dev\//.test(arg) || /[$`<(]/.test(String(k.crudas[1] || ''));
  }
  return false;
}

/** La palabra cruda sin lo que va entre comillas simples de verdad (afuera de unas dobles); con una que no cierra, entera. */
function sinComillasSimples(crudo) {
  let out = '';
  let q = null;
  for (let i = 0; i < crudo.length; i++) {
    const ch = crudo[i];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '\\') { out += ch + (crudo[i + 1] || ''); i++; continue; }
    if (ch === '"') q = q === '"' ? null : '"';
    else if (ch === "'" && q !== '"') { q = "'"; continue; }
    out += ch;
  }
  return q ? crudo : out;
}

/**
 * El guion que no corre de un comando del común que edita en el lugar: `{ texto, crudo }`, o null. El de un `sed` es su
 * primer argumento que no es una opción; el de un `perl`, el del único `-e`. Sólo con opciones de una lista cerrada, con
 * el guion escrito sin nada que la consola corra adentro, sin blancos en las otras palabras y con los archivos escritos
 * tal cual: uno con `$` puede traer el texto a la lista de archivos, y `perl -p` abre como comando el que lleva `|`.
 */
function guionQueNoCorre(k) {
  const nombre = nombreDe(k);
  if (!['sed', 'gsed', 'perl'].includes(nombre) || k.palabras.length !== k.crudas.length) return null;
  const pares = k.palabras.map((p, i) => ({ p, c: k.crudas[i] })).slice(1).filter((x) => x.p !== '');
  if (pares.some((x) => typeof x.p !== 'string' || typeof x.c !== 'string')) return null;
  const opciones = pares.filter((x) => x.p.startsWith('-'));
  if (!opciones.some((x) => EN_EL_LUGAR(x.p))) return null;
  let cual = -1;
  if (nombre === 'perl') {
    if (!opciones.every((x) => OPCIONES_DEL_PERL.test(x.p))) return null;
    const conE = pares.map((x, i) => (/^-[pnlw]*e$/.test(x.p) ? i : -1)).filter((i) => i >= 0);
    if (conE.length !== 1) return null;
    cual = conE[0] + 1;
    if (!pares[cual] || !programaDePerlSoloSustituye(pares[cual].p)) return null;
  } else {
    if (!opciones.every((x) => OPCIONES_DEL_SED.test(x.p))) return null;
    cual = pares.findIndex((x) => !x.p.startsWith('-'));
    if (cual < 0 || !guionDeSedSinEfectos(pares[cual].p)) return null;
  }
  const guion = pares[cual];
  // lo que corre adentro del guion: una sustitución o unas comillas invertidas afuera de las comillas simples (las de
  // adentro de unas dobles no cuentan como simples)
  if (/\$\(|`|[<>]\(/.test(sinComillasSimples(guion.c))) return null;
  const otras = pares.filter((x, i) => i !== cual);
  if (otras.some((x) => /\s/.test(x.p))) return null;
  if (!otras.filter((x) => !x.p.startsWith('-')).every((x) => /^[\w./@%=:,-]+$/.test(x.c))) return null;
  return { texto: guion.p, crudo: guion.c };
}

/**
 * Los textos de la lectura que no corren: el guion de cada editor en el lugar sin efectos, si nada más del comando puede
 * correrlo después. `est`: los comandos del común (`comandos`, y `funciones` o `formasSinLeer`). `vistos`: los textos
 * que dejó el común, con el comando de cada uno (`textosConSuComando`); sin ellos ninguno se exime.
 * `{ noCorren: [{ texto, crudo }], dudoso }`; `dudoso`: algo corre un texto que nadie ve.
 */
function analizar(cmd, est, vistos) {
  const s = String(cmd || '');
  const comandos = (est && est.comandos) || [];
  const dudoso = comandos.some(correTextoSinVer);
  const nada = { noCorren: [], dudoso };
  // lo que el común no supo leer entero tampoco exime nada
  if (!Array.isArray(vistos) || REUSA_UN_TEXTO.test(s) || /<</.test(s) || (est.dudas || []).length) return nada;
  const funciones = (est.funciones && est.funciones.size) || (est.formasSinLeer || []).some((f) => f.forma === 'funcion');
  if (funciones || comandos.some((k) => k.via !== 'directo' || DEFINE_O_RELEE.has(nombreDe(k)))) return nada;
  const afuera = afueraDeComillas(s);
  // un paréntesis afuera de las comillas (un grupo, una función, `$(…)`) o una palabra del shell como comando
  // (o un tramo sin programa, que empieza con una redirección: no es un comando del común, y el shell lo lee igual)
  if (/[()]/.test(afuera) || primerasPalabras(afuera).some((w) => PALABRA_DEL_SHELL.test(w) || /^\d*[<>]/.test(w))) return nada;
  const noCorren = [];
  const duenos = new Set();
  for (const k of comandos) {
    const g = guionQueNoCorre(k);
    if (g) { noCorren.push({ ...g, comando: k }); duenos.add(k); }
  }
  // los demás comandos no corren nada: el guion queda escrito en un archivo que un `bash` del comando puede correr
  if (!noCorren.length || comandos.some((k) => !duenos.has(k) && !noCorreNada(k))) return nada;
  // un texto que aparece más de una vez, o que deja otro comando, puede correr en otro lado
  const quedan = noCorren.filter((g) => s.indexOf(g.crudo) === s.lastIndexOf(g.crudo)
    && !vistos.some((v) => v.texto === g.texto && v.comando !== g.comando)
    && !comandos.some((k) => k !== g.comando && k.palabras.includes(g.texto)));
  return { noCorren: quedan.map(({ texto, crudo }) => ({ texto, crudo })), dudoso };
}

/**
 * Los textos que dejó el común en la lectura `r`, cada uno con su comando: el único que lo tiene como palabra, o null si
 * no lo tiene ninguno o lo tienen varios. null sin textos.
 */
function textosConSuComando(r) {
  if (!r || !Array.isArray(r.textos)) return null;
  const comandos = Array.isArray(r.comandos) ? r.comandos : [];
  return r.textos.map((texto) => {
    const suyos = comandos.filter((k) => Array.isArray(k.palabras) && k.palabras.includes(texto));
    return { texto, comando: suyos.length === 1 ? suyos[0] : null };
  });
}

// lo leído del último comando: el freno pregunta varias veces por el mismo
let memo = { cmd: null, cwd: null, valor: null };
/**
 * `analizar` del comando, con su lectura del común, en la carpeta `cwd` (la del proceso si no se da: un
 * guion con `"$PWD"` adentro se lee con ella). Lo que no se puede leer no exime nada.
 */
function leer(cmd, cwd) {
  const s = String(cmd || '');
  const donde = typeof cwd === 'string' ? cwd : process.cwd();
  if (memo.cmd === s && memo.cwd === donde) return memo.valor;
  let valor;
  try {
    const r = S.leerComando(s, { cwd: donde });
    valor = analizar(s, r, textosConSuComando(r));
  } catch (e) {
    fallo(e);
    valor = { noCorren: [], dudoso: true };
  }
  memo = { cmd: s, cwd: donde, valor };
  return valor;
}

/** Los textos de un comando que no corren (el guion de un editor en el lugar sin efectos), como el común los lee. */
function textosQueNoCorren(cmd, cwd) {
  return new Set(leer(cmd, cwd).noCorren.map((g) => g.texto));
}

/** ¿`w` es una palabra entera de `texto` (entre blancos, comillas, operadores o los bordes)? */
function nombraLaPalabra(texto, w) {
  const e = String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\s'"\`;&|()<>=])${e}(?=$|[\\s'"\`;&|()<>])`).test(texto);
}

/** ¿Algún comando del común edita en el lugar? (`sed`/`perl`/`ruby -i`, `awk -i inplace`, `ed`, `ex`). */
function hayEditorEnElLugar(cmd) {
  let comandos;
  try { comandos = S.leerComando(String(cmd || ''), { cwd: null }).comandos; } catch (e) { fallo(e); return true; }
  return comandos.some((k) => {
    const n = nombreDe(k);
    const resto = k.palabras.slice(1).map((w) => (typeof w === 'string' ? w : ''));
    if (['sed', 'gsed', 'perl', 'ruby'].includes(n) && resto.some(EN_EL_LUGAR)) return true;
    if (['awk', 'gawk'].includes(n) && resto.some((x, i) => x === '-iinplace' || (x === '-i' && resto[i + 1] === 'inplace'))) return true;
    return n === 'ed' || n === 'ex' || n === null;
  });
}

/**
 * De las palabras que el freno toma por archivos del editor (`nombradas`), las que pueden nombrar una carpeta que el
 * editor recorre: todas menos las que sólo están adentro de un guion que no corre. Todas si el comando corre un texto
 * que nadie ve o si no hay ningún guion exento.
 */
function carpetasDelEditor(cmd, nombradas, cwd) {
  const { dudoso, noCorren } = leer(cmd, cwd);
  if (dudoso || !noCorren.length) return nombradas;
  let sinGuiones = String(cmd || '');
  for (const g of noCorren) sinGuiones = sinGuiones.split(g.crudo).join(' ');
  return nombradas.filter((w) => nombraLaPalabra(sinGuiones, w));
}

/** ¿Edita en el lugar algo más que un texto que no corre? (La regla de las carpetas de los `cd`.) */
function editorQueCorre(cmd, cwd) {
  const { dudoso, noCorren } = leer(cmd, cwd);
  return dudoso || !noCorren.length || hayEditorEnElLugar(cmd);
}

// ── el for de la consola ──────────────────────────────────────────────────

// Un `for … in` del shell. Lo único que se deja de mirar es el programa que se le pasa a un intérprete que no es un
// shell (`python -c '…'`, `node -e "…"`, el heredoc de `python3 - <<'PY'`): su `for p in (…):` no es un bucle del
// shell. Se saca sólo cuando no hay duda: el intérprete en el lugar de un comando y arrancándolo; el programa, un texto
// cerrado (entre comillas dobles, sin `$(…)` ni comillas invertidas); el heredoc, exactamente `<intérprete> [- [args]]
// <<MARCA`, único en su renglón y cerrado por la marca. Con un comentario, un `$'…'`, un heredoc de marca rara o un
// renglón que sigue al anterior con `\`, el comando se lee entero.
const FOR_IN = /(?:^|[\s;&|(])for\s+\w+\s+in\s/i;
const INTERPRETE_NO_SHELL = String.raw`(?:[^\s;&|()'"]*\/)?(?:python[\d.]*|node|nodejs|ruby|perl|php)`;
const CUERPO_POR_OPCION = new RegExp(String.raw`(^|[;&|(\n][ \t]*)(${INTERPRETE_NO_SHELL}(?:\s+-[A-Za-z]+)*\s+-[ceE]\s+)("(?:\\[\s\S]|[^"\\])*"|'[^']*')`, 'g');
const VARIABLE_SIMPLE = String.raw`\$(?:[A-Za-z_]\w*(?!\w)|\{[A-Za-z_]\w*\})`;
const ARGUMENTO_SIMPLE = String.raw`(?:'[^'\n]*'|"(?:[^"\\$\`\n]|${VARIABLE_SIMPLE})*"|[^\s;&|()<>'"\`$\\#]|${VARIABLE_SIMPLE})+`;
const CUERPO_POR_HEREDOC = new RegExp(String.raw`(^|[;&|(\n][ \t]*)(${INTERPRETE_NO_SHELL}(?:[ \t]+-(?:[ \t]+${ARGUMENTO_SIMPLE})*)?[ \t]*<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\3[ \t]*\n)((?:[^\n]*\n)*?)([ \t]*\4[ \t]*)(?=\n|$)`, 'g');
const CORRE_EL_SHELL = /\$\(|`/;

/** Qué posiciones son texto de comando, como las lee el común: afuera de las comillas y de los cuerpos de los heredocs. */
function posicionesDeComando(s) {
  const f = S.posicionesFueraDeComillas(s);
  const es = Array.from(s, (_, i) => f(i) || f.esComentario(i));
  let hs = [];
  try { hs = S.heredocs(s); } catch (e) { fallo(e); return es.map(() => false); }
  for (const h of hs) {
    const desde = s.indexOf('\n', h.indice) + 1;
    if (desde > 0) for (let i = desde; i < h.fin && i < s.length; i++) es[i] = false;
  }
  return es;
}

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
      const desde = s.lastIndexOf('\n', en + antes.length - 1) + 1;
      const renglon = s.slice(desde, s.indexOf('\n', en + antes.length));
      if ((renglon.match(/<</g) || []).length !== 1 || /\\[ \t]*$/.test(s.slice(0, desde).replace(/\n$/, ''))) return todo;
      if (!comilla && CORRE_EL_SHELL.test(cuerpo)) return todo;
      return `${antes}${apertura}${cierre}`;
    });
  return FOR_IN.test(t);
}

// ── qué texto corre: las comillas simples y la herramienta de pendientes ───

/** Las herramientas del arnés que guardan el texto de sus argumentos y no lo corren, como rutas reales. */
function herramientasDeTexto() {
  const raices = [path.join(__dirname, '..', '..')];
  // las de un arnés instalado (las mismas raíces que el freno de escrituras), si este arnés sabe dónde están
  try {
    const casa = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
    if (casa.isReleaseMachine(os.homedir())) {
      const arnes = casa.harnessDir(os.homedir());
      if (arnes) raices.push(arnes);
      const propia = path.dirname(casa.ownStateDir(os.homedir()));
      for (const d of ['team', 'third-party', 'previous']) raices.push(path.join(propia, d));
    }
  } catch (_) { /* sin raíces instaladas */ }
  const out = new Set();
  for (const r of raices) {
    try { out.add(fs.realpathSync(path.join(r, 'scripts', 'tools', 'pending.js'))); } catch (_) { /* no está */ }
  }
  return out;
}

/**
 * La ruta real que nombra la palabra, escrita entera o desde la casa; null si es relativa o lleva otra cosa. Desde la
 * casa vale sólo si el comando no toca `HOME` en otro lado: el shell usa la casa de ese momento, no la del freno.
 */
function rutaReal(palabra, casaConfiable) {
  const casa = os.homedir();
  if (!casaConfiable && /^(?:~|\$HOME|\$\{HOME\})/.test(String(palabra))) return null;
  const p = String(palabra).replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, casa);
  if (!path.isAbsolute(p) || /[$`*?[\]{}~]/.test(p)) return null;
  try { return fs.realpathSync(p); } catch (_) { return null; }
}

/** El comando con lo citado en `"` y los comentarios en blanco, sin las redirecciones a un descriptor. */
function fueraDeComillas(s, f) {
  let afuera = '';
  for (let i = 0; i < s.length; i++) afuera += f(i) ? s[i] : f.esComentario(i) ? ' ' : '"';
  return afuera.replace(/\d*[<>]&(?:\d+|-)?|&>>?/g, (m) => ' '.repeat(m.length));
}
const TRAMOS = /\$\(|<\(|>\(|[;&|\n(){}`]/;

/** ¿Algún tramo del comando empieza con una asignación (`NOMBRE=…`)? */
function conAsignacion(s, f) {
  return fueraDeComillas(s, f).split(TRAMOS).some((t) => /^[A-Za-z_]\w*=/.test(t.trim()));
}

/** La palabra del shell sin sus comillas ni sus barras (`'-v'`, `\-v` y `-'v'` son `-v`). */
const sinComillas = (w) => String(w).replace(/\\([\s\S])|'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"/g, (m, b, q1, q2) => (b !== undefined ? b : q1 !== undefined ? q1 : q2.replace(/\\([\s\S])/g, '$1')));

/**
 * ¿Cada programa del comando sólo imprime su texto? `echo`, `printf` sin `-v` y `cd`, sin asignaciones: con ellos, lo
 * que va entre comillas simples no vuelve a leerse como código (`printf -v 'a[$(…)]'` evalúa el subíndice).
 */
function soloImprime(s, f) {
  const afuera = fueraDeComillas(s, f);
  const corte = new RegExp(TRAMOS.source, 'g');
  let desde = 0;
  const piezas = [];
  for (const m of afuera.matchAll(corte)) { piezas.push([desde, m.index]); desde = m.index + m[0].length; }
  piezas.push([desde, afuera.length]);
  for (const [a, b] of piezas) {
    const w = afuera.slice(a, b).trim().split(/\s+/).filter(Boolean);
    if (!w.length) continue;
    const programa = /^[^<>]*/.exec(w[0])[0];
    if (!['echo', 'printf', 'cd'].includes(programa)) return false;
    if (programa !== 'printf') continue;
    // una primera palabra que el shell expande al correr (`$V`, `-[v]`, `~`) puede terminar en la opción
    if (w[1] !== undefined && /[$`*?[\]{}~]/.test(w[1])) return false;
    // printf toma opciones sólo antes del formato: su primera palabra, ya sin comillas ni barras, no puede tener forma de
    // opción (un guion seguido de una letra o de otro guion). Un formato que empieza con «- » (una viñeta) no lo es
    const reales = S.splitWords(s.slice(a, b).trim());
    if (!Array.isArray(reales) || reales[1] === undefined || /^-[A-Za-z-]/.test(sinComillas(reales[1]))) return false;
  }
  return true;
}

/** El comando con `$`, `(`, `)` y las comillas invertidas de adentro de comillas simples en blanco, o null si no se puede. */
function taparSimples(s, f) {
  let out = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") {
      if (ch === "'") { q = null; out += ch; continue; }
      // el común tiene que ver esta posición también entre comillas: si no, las dos lecturas no coinciden
      if (f(i) || f.esComentario(i)) return null;
      out += ch === '`' || ch === '$' || ch === '(' || ch === ')' ? ' ' : ch;
      continue;
    }
    if (ch === '\\') { out += ch + (s[i + 1] || ''); i++; continue; }
    if (ch === '"') q = q === '"' ? null : '"';
    else if (ch === "'" && q !== '"') q = "'";
    out += ch;
  }
  return q ? null : out;
}

/**
 * El comando con lo que no corre tapado, para `ejecutaTexto` del común: las sustituciones de adentro de comillas
 * simples, y `node <herramienta de pendientes>` cambiado por `echo`. Las comillas simples se tapan sólo si cada programa
 * sólo imprime; con un `$'…'`, un `${…}` (que puede volver a expandir un valor), un heredoc o una comilla que no cierra,
 * el comando queda como está. La herramienta cuenta sólo nombrada con su ruta entera (o desde la casa), sin opciones de
 * `node` delante y sin ninguna variable asignada en el comando.
 */
function paraVerSiCorreTexto(cmd) {
  const s = String(cmd);
  if (s.includes("$'") || s.includes('<<') || s.includes('${')) return s;
  const f = S.posicionesFueraDeComillas(s);
  const out = soloImprime(s, f) ? taparSimples(s, f) : s;
  if (out === null) return s;
  const confiables = herramientasDeTexto();
  if (!confiables.size || conAsignacion(s, f)) return out;
  const g = S.posicionesFueraDeComillas(out);
  const casaConfiable = !/\bHOME\b/.test(s.replace(/\$\{HOME\}|\$HOME\b/g, ''));
  return out.replace(/(^|[;&|\n(){}`]|\$\()([ \t]*)node[ \t]+([^\s;&|<>()`'"]+)(?=[ \t]|$)/g, (m, antes, blancos, ruta, en) => {
    const donde = en + antes.length + blancos.length;
    if (!g(donde) || g.esComentario(donde)) return m;
    const real = rutaReal(ruta, casaConfiable);
    return real && confiables.has(real) ? `${antes}${blancos}echo` : m;
  });
}

// ── los `<` y `>` de un echo, los sed que sólo imprimen y PowerShell ──────

// `echo` o `printf` al principio de un tramo, con sus palabras: las comillas sin `$(` ni comillas invertidas adentro
const ARGS_DE_ECHO = /((?:^|[;&|(\n{]|[\s;](?:do|then|else))[ \t]*)((?:echo|printf)(?:[ \t]+(?:'[^'\n]*'|"(?:[^"\\$`\n]|\\.|\$(?!\())*"|[^\s;&|<>'"`$()]+|\$\{?\w+\}?))+)/g;

/** Por cada posición del texto, si está afuera de comillas (con `\` que escapa afuera, en las dobles y en `$'…'`). */
function posicionesAfuera(s) {
  const out = [];
  let q = null;
  for (let i = 0; i < s.length; i++) {
    out[i] = q === null;
    const ch = s[i];
    if (q !== "'" && ch === '\\') { out[++i] = q === null; continue; }
    if (q === null && ch === '$' && s[i + 1] === "'") { q = '$'; out[++i] = false; continue; }
    if (q === null && (ch === '"' || ch === "'")) q = ch;
    else if (q === '$' ? ch === "'" : ch === q) q = null;
  }
  return out;
}

/**
 * El comando con cada texto entre comillas de un `echo` o un `printf` como lo deja `cambia`. Sólo el que corre como
 * comando (al principio de un tramo, afuera de comillas y de paréntesis) y cuya salida no va a otro programa (`|`); los de
 * afuera de las comillas quedan como están.
 */
function conTextosDeEcho(cmd, cambia) {
  const s = String(cmd);
  const fuera = posicionesAfuera(s);
  // con un heredoc, comillas invertidas, un comentario (también pegado a un separador), un `$(` entre comillas, un `eval`,
  // un `alias` o una función, el texto puede correr como comando: queda como está
  const dudoso = (m) => (m[0].startsWith('$') ? !fuera[m.index] : fuera[m.index + m[1].length]);
  if (/<<|`|\b(?:eval|alias|function)\b|\(\s*\)/.test(s) || [...s.matchAll(/(^|[\s;&|<>()])#|\$\(/g)].some(dudoso)) return s;
  const adentro = (pos) => { let d = 0; for (let i = 0; i < pos; i++) if (fuera[i]) d += s[i] === '(' ? 1 : s[i] === ')' ? -1 : 0; return d > 0; };
  return s.replace(ARGS_DE_ECHO, (m, antes, resto, en) => (fuera[en + antes.length] && !adentro(en + antes.length)
    && !/^[ \t]*\|(?!\|)/.test(s.slice(en + m.length))
    ? antes + resto.replace(/'[^']*'|"[^"]*"/g, cambia) : m));
}

/** El comando con los `<` y `>` de esos textos en blanco: se imprimen (`echo "$p => $d"`). */
const sinMayoresDeEcho = (cmd) => conTextosDeEcho(cmd, (q) => q.replace(/[<>]/g, ' '));

/**
 * Un comando de bash sin las órdenes de PowerShell que esos textos nombran (`printf 'usa Set-Content adentro'`): se
 * imprimen. Queda como está si algo puede correr el texto: con una tubería o un `$` en cualquier parte, o, fuera de esos
 * textos, con un PowerShell, un `.ps1`, o un `>` y otra orden (`echo … > r.sh; sh r.sh`). Sólo para lo que lee bash:
 * PowerShell cierra las comillas en otros lugares.
 */
function sinOrdenesDeEcho(cmd) {
  const s = String(cmd);
  const resto = conTextosDeEcho(s, () => ' ').trim().replace(/\\\n|['"\\]/g, '');
  if (/\$|(?<!\|)\|(?!\|)/.test(s) || /powershell|pwsh|\.psm?1/i.test(resto) || (resto.includes('>') && /[;&|\n(]/.test(resto))) return s;
  return conTextosDeEcho(s, (q) => q.replace(/\b(?:Set-Content|Out-File|Add-Content)\b/gi, '_'));
}

/**
 * Las palabras de Set-Content, Out-File y Add-Content que no son opciones, hasta el fin de la instrucción: la ruta puede
 * ir después de una opción con valor (`-Encoding utf8 notas.md`), y el valor cuenta también. Con `soloVariables`, sólo
 * las que empiezan con `$` o `(`. Una expresión entre paréntesis (`(Join-Path $HOME "x")`) es una sola palabra. Un
 * `Join-Path` con la casa o la carpeta actual y un texto escrito (`(Join-Path $HOME "notas/x")`) es la ruta que arma:
 * `$HOME/notas/x`.
 */
function rutasDePowerShell(texto, soloVariables) {
  const out = [];
  for (const p of String(texto).matchAll(/\b(?:Set-Content|Out-File|Add-Content)\b(?=([^\n;|&]*))/gi)) {
    for (const palabra of palabrasDePowerShell(p[1])) {
      // `-Path:<ruta>`: el valor pegado a la opción con dos puntos cuenta como una palabra más
      const w = rutaDeJoinPath(/^-\w+:(?!$)/.test(palabra) ? palabra.slice(palabra.indexOf(':') + 1) : palabra);
      const m = soloVariables ? /^[$(][^\s'"]*/.exec(w) : /^(['"]?)([^\s'"-][^\s'"]*)\1(?=\s|$)/.exec(w) || /^(['"]?)([^\s'"-][^\s'"]*)/.exec(w);
      if (m) out.push(soloVariables ? m[0] : m[2]);
    }
  }
  return out;
}

// `(Join-Path <base> "<resto>")` o `$(…)`, también con `-Path`/`-ChildPath`: la casa (`$HOME`, `$env:HOME`,
// `$env:USERPROFILE`, `~`) o la carpeta actual (`(Get-Location)`, `$PWD`, `.`) y un texto escrito
const JOIN_PATH = /^\$?\(\s*Join-Path\s+(?:-Path\s+)?(\$HOME|\$\{HOME\}|\$env:(?:HOME|USERPROFILE)|~|\(Get-Location\)|\$PWD|\.)\s+(?:-ChildPath\s+)?(['"]?)([^'"\s$()`]+)\2\s*\)$/i;
// Las barras, con la regla de rutas del pipeline; sin esa pieza, el Join-Path queda como la expresión entera, como antes.
function rutaDeJoinPath(w) {
  const m = JOIN_PATH.exec(w);
  if (!m) return w;
  let forma;
  try { forma = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-shape.js')); } catch { return w; }
  const resto = forma.slashPath(m[3].replace(/^[\\/]+/, ''));
  return /^(?:\(Get-Location\)|\$PWD|\.)$/i.test(m[1]) ? resto : `$HOME/${resto}`;
}

/** Las palabras de un renglón de PowerShell, con cada `( … )` y cada texto entre comillas adentro de la suya. */
function palabrasDePowerShell(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    const desde = i;
    let hondo = 0;
    let q = null;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === '(') hondo++;
      else if (ch === ')' && hondo > 0) hondo--;
      else if (/\s/.test(ch) && hondo === 0) break;
    }
    if (i > desde) out.push(s.slice(desde, i));
  }
  return out;
}

// los programas que pueden ir en el renglón de un `sed` que sólo imprime: leen y no escriben
const SOLO_LEEN = /^(?:cat|head|tail|grep|egrep|fgrep|wc|nl|cut|ls|diff|cmp|file|stat|tr|column)$/;

/**
 * Las palabras de los `sed` del comando, cuando son los únicos editores y cada uno sólo imprime un rango: `sed -n
 * "$A,$Bp" a.txt`, al principio de su tramo, con el guion como un rango que imprime y archivos escritos, y los otros
 * tramos son programas que sólo leen. Uno así no escribe nada, y las palabras de los otros comandos no son suyas. null
 * en cualquier otro caso (un `-i`, otro editor, algo anidado, un `for`, una función, una asignación, una redirección):
 * entonces cuentan todas. Los cortes y las palabras son los del freno que pregunta.
 */
function palabrasDeSedsSinI(cmd, { tramos, palabras, editaEnSitio, anidados }) {
  const c = String(cmd);
  if (anidados || /\b(?:for|while|until|read|mapfile|readarray|getopts|eval|source|declare|typeset|let|set|function)\b|\(\)/.test(c)) return null;
  // sin asignaciones, redirecciones a un archivo ni paréntesis afuera de comillas (`2>&1` y `>/dev/null` no escriben)
  const fuera = posicionesAfuera(c);
  const sinNulos = c.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, (m) => ' '.repeat(m.length));
  for (let i = 0; i < sinNulos.length; i++) if (fuera[i] && /[=<>()]/.test(sinNulos[i])) return null;
  const veces = (texto, nombre) => (String(texto).match(new RegExp(`(?<!\\w)${nombre}(?!\\w)`, 'g')) || []).length;
  const VALOR = String.raw`(?:\d+|\$|\$\{?[A-Za-z_]\w*\}?)`;
  const RANGO = new RegExp(`^${VALOR}(?:,${VALOR})?p$`);
  const out = [];
  for (const t of tramos(c)) {
    const w = palabras(t).filter(Boolean);
    if (!w.length) continue;
    // los otros tramos del renglón, sólo programas que leen, por su nombre solo: un `./cat` es otro programa
    if (!editaEnSitio(t)) { if (!SOLO_LEEN.test(w[0])) return null; continue; }
    if (!/^g?sed$/.test(w[0])) return null;
    let j = 1;
    while (/^(?:-[nErsuz]+|--(?:quiet|silent|regexp-extended))$/.test(w[j] || '')) j++;
    const guion = String(w[j] || '').replace(/["']/g, '');
    const archivos = w.slice(j + 1);
    if (!RANGO.test(guion) || archivos.some((x) => /^-|[$`]/.test(x))) return null;
    // una variable del guion que el comando nombra en otro lado puede recibir un `w` (`A="1w h.md"`)
    for (const m of guion.matchAll(/\$\{?([A-Za-z_]\w*)/g)) if (veces(c, m[1]) > veces(t, m[1])) return null;
    out.push(...w);
  }
  return out.length ? out : null;
}

module.exports = {
  anotarFallas, analizar, textosConSuComando, textosQueNoCorren, carpetasDelEditor, editorQueCorre, forDelShell,
  paraVerSiCorreTexto, sinMayoresDeEcho, sinOrdenesDeEcho, palabrasDeSedsSinI, rutasDePowerShell,
  guionDeSedSinEfectos, programaDePerlSoloSustituye,
};
