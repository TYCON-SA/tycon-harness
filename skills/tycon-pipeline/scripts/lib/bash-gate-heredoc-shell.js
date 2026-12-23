'use strict';
/**
 * bash-gate-heredoc-shell.js — el cuerpo de un heredoc que puede correr otro shell cuando el freno no sabe leer su
 * delimitador, para el freno de escrituras por consola (A245).
 *
 * El freno lee como comando el cuerpo de un heredoc que va a un shell (`dash <<EOF`, `cat <<EOF | sh`). Si el
 * delimitador no es una palabra simple (`'E F'`, `"E F"`, `E\ F`, `'E'F`, `''`, `$'E'`), no sabe dónde termina el
 * cuerpo y antes no lo leía: `dash << 'E F'` con `echo hi <>nota.txt` adentro escribía en la carpeta de estado.
 *
 * Acá se lee de más, a propósito: leer de más sólo puede frenar de más. Un `<<` es raro si el lector de delimitadores
 * del freno (`DELIMITADOR_DE_HEREDOC`) no lee la palabra que le sigue. Se buscan en crudo, sin mirar comillas ni
 * comentarios, porque una comilla o un `#` de otro renglón cambian lo que es texto: una cuenta `1 << 4` no es rara,
 * un texto `"a << b"` sí, y frena de más si el comando corre un shell. Fuera de los cuerpos que el freno lee y que no
 * van a un shell, si algún renglón le da su entrada a un shell, todo lo que sigue al primer renglón con un `<<` raro se
 * lee como un solo comando, sin esos `<<`: la palabra queda como un argumento y ningún cuerpo queda escondido detrás de
 * otro heredoc raro.
 *
 * Y al revés, lo que no corre nadie: `sinTextosQueSeBuscan` saca de los textos entre comillas el que sólo se busca
 * (`grep`, `rg`, `git grep`, `git log --grep` / `-S`, el filtro de PowerShell y su `Select-String -Pattern`). Sus
 * límites conocidos están en su comentario: el freno es contra errores, no contra quien lo quiere esquivar.
 */

const { DELIMITADOR_DE_HEREDOC } = require('./bash-gate-words.js');

// un `<<` en crudo, con el descriptor de delante: no `<<<`
const OPERADOR = /(?:(?<![^\s;&|(])\d+)?(?<!<)<<(?!<)/g;

// una palabra que empieza con barra y comilla: el lector toma `\'E'` por «E», y el shell lee `'E F`
const BARRA_Y_COMILLA = /-?[ \t]*\\['"]/y;

/** ¿El `<<` que termina en `linea[fin - 1]` tiene una palabra que el freno no lee (o que lee distinto que el shell)? */
function esRaro(linea, fin) {
  BARRA_Y_COMILLA.lastIndex = fin;
  if (BARRA_Y_COMILLA.test(linea)) return true;
  const lector = new RegExp(DELIMITADOR_DE_HEREDOC.source, 'y');
  lector.lastIndex = fin;
  return !lector.test(linea);
}

/** El renglón sin sus `<<` raros (con su descriptor), y cuántos tenía. */
function sinRaros(linea) {
  let n = 0;
  const texto = linea.replace(OPERADOR, (m, off) => (esRaro(linea, off + m.length) ? (n++, ' ') : m));
  return { texto, n };
}

// un `<<` (no `<<<`), con el descriptor de delante (`0<<`), y su palabra como la arma el shell: comillas que abarcan
// blancos, `$'…'` y lo escapado
const OPERADOR_Y_PALABRA = /(?:(?<![^\s;&|(])\d+)?(?<!<)<<-?(?!<)[ \t]*(?:'[^']*'|"(?:\\.|[^"\\])*"|\$'(?:\\.|[^'\\])*'|\\.|[^\s;&|<>()'"\\])*/g;

/** El renglón como lo puede leer un shell: sin los `<<` con su palabra (no son archivos: `dash << E\ F` no corre `F`). */
function sinOperadores(linea) {
  return linea.replace(OPERADOR_Y_PALABRA, ' ');
}

/**
 * Lo que puede correr un shell sin que el freno lo vea como un comando: lo de un heredoc de delimitador que el freno no
 * lee (`cuerposConDelimitadorRaro`) y lo que llega desde una sustitución de proceso (`ordenesDeSustituciones`).
 */
function cuerposSinLeer(lineas, { heredocsCerrados, heredocVaAUnShell, tuberiasDelRenglon, shellLeeEntrada }) {
  const otras = [...ordenesDeSustituciones(lineas.join('\n')), ...ordenesDeFunciones(lineas.join('\n'))];
  if (!lineas.some((l) => l.includes('<<'))) return otras;
  return [...cuerposConDelimitadorRaro(lineas, { heredocsCerrados, heredocVaAUnShell, tuberiasDelRenglon, shellLeeEntrada }), ...otras];
}

// un cuerpo que corre lo que recibe: con un shell (`bash -c "$1"`), con `eval "$@"` o como el comando mismo (`"$@"`)
const CORRE_SUS_ARGUMENTOS = /(?:\b(?:sh|bash|zsh|dash|ksh|mksh)\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*c\s+|\beval\s+|(?:^|[;{&|(]\s*|\b(?:then|do|else)\s+))["']?\$(?:[@*1-9]|\{[@*1-9]\})/;

/**
 * Lo que corre una función que corre lo que recibe (`f() { bash -c "$1"; }; f '…'`, `function f { eval "$@"; }`): los
 * argumentos de cada llamada, juntos, son un comando. Vale también para una función con el nombre de un programa
 * (`echo() { … }`).
 */
function ordenesDeFunciones(texto) {
  const s = String(texto);
  if (!/\(\s*\)|\bfunction\b/.test(s)) return [];
  const E = require('./bash-gate-expansions.js');
  const { palabras } = require('./bash-gate-words.js');
  const nombres = new Set();
  const DEFINICION = /(?:^|[\s;&|(])(?:function\s+([\w.:-]+)\s*(?:\(\s*\))?|([\w.:-]+)\s*\(\s*\))\s*\{([\s\S]*?)\}(?=\s*(?:[;&|\n]|$))/g;
  for (const m of s.matchAll(DEFINICION)) if (CORRE_SUS_ARGUMENTOS.test(m[3].trim())) nombres.add(m[1] || m[2]);
  if (!nombres.size) return [];
  const out = [];
  for (const pedazo of pedazos(s)) {
    const w = palabras(E.sinPalabrasDelShell(pedazo.trim())).filter((x) => x !== '');
    if (w.length > 1 && nombres.has(w[0])) out.push(w.slice(1).join(' '));
  }
  return out;
}

// los que corren lo que reciben como guion (`bash <(…)`, `source <(…)`) o por la entrada (`sh < <(…)`)
const CORREN_UN_GUION = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'source', '.']);

/** Los pedazos de `s` separados por `;`, `&&`, `||`, `|` o un salto, fuera de comillas. */
function pedazos(s) {
  const out = [];
  let actual = '';
  for (let i = 0, q = null; i < s.length; i++) {
    const c = s[i];
    if (q) { actual += c; if (c === '\\' && q === '"') actual += s[++i] || ''; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; actual += c; continue; }
    if (c === '\\') { actual += c + (s[i + 1] || ''); i++; continue; }
    if (/[;&|\n]/.test(c)) { out.push(actual); actual = ''; continue; }
    actual += c;
  }
  out.push(actual);
  return out;
}

/**
 * Lo que corre un shell desde una sustitución de proceso (`bash <(echo …)`, `source <(printf …)`, `sh < <(echo …)`): lo
 * que escribe cada `echo` o `printf` de adentro es su guion, como en `echo … | sh`. Una sustitución que lee otro
 * programa (`diff <(echo …) x`) no corre nada.
 */
function ordenesDeSustituciones(texto) {
  const s = String(texto);
  if (!s.includes('<(')) return [];
  const E = require('./bash-gate-expansions.js');
  const { palabras } = require('./bash-gate-words.js');
  const palabrasDe = (t) => palabras(E.sinPalabrasDelShell(String(t).trim())).filter((w) => w !== '');
  const out = [];
  let inicio = 0;
  for (let i = 0, q = null; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '\\') { i++; continue; }
    if (/[;&|\n]/.test(c)) { inicio = i + 1; continue; }
    if (c !== '<' || s[i + 1] !== '(') continue;
    // hasta su `)`, con comillas y paréntesis adentro
    let j = i + 2;
    for (let hondo = 1, qq = null; j < s.length && hondo; j++) {
      const d = s[j];
      if (qq) { if (d === '\\' && qq === '"') j++; else if (d === qq) qq = null; continue; }
      if (d === "'" || d === '"') qq = d;
      else if (d === '\\') j++;
      else if (d === '(') hondo++;
      else if (d === ')') hondo--;
    }
    const antes = palabrasDe(s.slice(inicio, i).replace(/<\s*$/, ''));
    if (CORREN_UN_GUION.has(E.nombreDeComando(antes[0] || ''))) {
      for (const pedazo of pedazos(s.slice(i + 2, j - 1))) {
        const w = palabrasDe(pedazo);
        const programa = E.nombreDeComando(w[0] || '');
        if (programa === 'echo' || programa === 'print') out.push(w.slice(1).filter((x) => !/^-[neE]+$/.test(x)).join(' '));
        else if (programa === 'printf') out.push(E.formatoDePrintf(w.slice(1)));
      }
    }
    i = j - 1;
  }
  return out;
}

/**
 * Lo que puede correr un shell en un comando con heredocs de delimitador que el freno no lee: si algún renglón fuera
 * de un cuerpo leído le da su entrada a un shell (tal cual, cortado en el primer `#` que puede abrir un comentario, o
 * sin comillas), todo lo que sigue al primer renglón raro, sin sus `<<` raros, como un comando. Vacío si no hay ninguno.
 */
function cuerposConDelimitadorRaro(lineas, { heredocsCerrados, heredocVaAUnShell, tuberiasDelRenglon, shellLeeEntrada }) {
  // (el cuerpo de un heredoc que va a un shell es comando: un heredoc raro adentro cuenta)
  const enCuerpo = new Set();
  for (const { abre, desde, cierre, indice } of heredocsCerrados(lineas)) {
    if (heredocVaAUnShell(lineas[abre], indice)) continue;
    for (let n = desde; n <= cierre; n++) enCuerpo.add(n);
  }
  let primero = -1;
  for (let n = 0; n < lineas.length - 1 && primero < 0; n++) if (!enCuerpo.has(n) && sinRaros(lineas[n]).n) primero = n;
  if (primero < 0) return [];
  const leeEntrada = (texto) => tuberiasDelRenglon(texto).some((tuberia) => tuberia.some((tramo) => shellLeeEntrada(tramo)));
  // (también sin comillas, ni paréntesis o llaves: una comilla que abrió en otro renglón tapa el shell de éste, y
  // `(dash << 'E F')` lo envuelve)
  const formas = (l) => [l, l.replace(/(^|[\s;&|()])#[\s\S]*$/, '$1')]
    .flatMap((v) => [sinOperadores(v), sinOperadores(v).replace(/['"`(){}]/g, ' ')]);
  const aUnShell = lineas.some((l, n) => !enCuerpo.has(n) && formas(l).some(leeEntrada));
  return aUnShell ? [lineas.slice(primero + 1).map((l) => sinRaros(l).texto).join('\n')] : [];
}

// El texto que busca un `grep` o un `rg` y el de un `-match` de PowerShell no lo corre nadie: el programa sólo lo compara.
// Vale escrito tal cual, al empezar un comando de verdad (o corrido por `xargs` o por el `-exec` de `find`:
// `loCorreXargsOFind`), con opciones cortas delante (las que corren un programa son largas: `rg --pre`) y sin nada que
// el shell expanda adentro. En PowerShell, el filtro de una tubería (`| ? { $_ -match '…' }`: ahí bash corre `?` con
// la llave de argumento, no la variable) y el `-Pattern` de `Select-String` en un comando sin nada que corra un texto.
// Lo mismo el texto que busca `git grep` (con opciones cortas delante) y el de `git log --grep` o `git log -S`: git
// sólo lo compara (T-724). Salvo `git grep -O` / `--open-files-in-pager`, que abre los archivos con otro programa: con
// esa opción en el comando, antes o después del patrón, no se vacía nada. Un texto que empieza con `-` tampoco: es una
// opción entre comillas (`'-Ogit pull'` le da a `-O` su programa).
// El buscador devuelve el texto que busca: si su salida llega a un programa que corre lo que recibe (un shell, `eval`,
// un intérprete; `CORRE_LO_QUE_RECIBE`), a un archivo que después se corre, o a una sustitución que se corre, tampoco se
// vacía. Salvo con `-l`, `-c` o `-q` delante del patrón y ninguna opción después: ahí sale un archivo, una cuenta o nada.
// LÍMITES CONOCIDOS (el freno es contra errores, no contra quien lo quiere burlar): un programa redefinido por el PATH,
// `hash`, `source` u otra forma que `REDEFINE` no nombra; una opción `-O` que llega en una variable puesta fuera del
// comando; un programa que corre lo que recibe con un programa propio (`awk '{system($0)}'`, `sed e`, `perl -ne 'system $_'`);
// el `)` de un `case` adentro de una sustitución; el filtro de PowerShell con su salida a `iex` o a `cmd`; y la regla
// de `Select-String`, que no sabe qué herramienta corre el comando (en bash, `Select-String` sería otro programa).
// (la del filtro y de `Select-String` de PowerShell: una cita de un solo renglón y sin comillas del otro tipo adentro;
// con ellas, vaciarla puede cambiar el emparejado del resto)
const CITA = '(\'[^\'"\\n]*\'|"[^"\'$`\\\\\\n]*")';
// la de los buscadores de bash y de git, que también lleva la comilla del otro tipo adentro (`'Map(Post|Patch)\("x'`,
// `"it's"`): adentro de unas comillas, la otra es una letra más. Se vacía sólo si el lector del shell lee la cita igual
// (`citaComoLaLeeElShell`); si no, vaciarla cambiaría el emparejado del resto, y queda como está (T-1216)
const CITA_CON_LA_OTRA = '(\'[^\'\\n]*\'|"[^"$`\\\\\\n]*")';
// el programa, donde podría empezar un comando; si empieza uno de verdad lo decide `empiezaUnComando`
const AL_EMPEZAR = '(?<![^\\s;&|({!])';
// `git`, quizás sin paginador, y nada más entre `git` y lo que corre: `git -c` y `git -C` dan configuración
const GIT = 'git(?:[ \\t]+--no-pager)?[ \\t]+';
// una palabra de `git log` sin comillas ni nada que el shell expanda o corte
const PALABRA = '[^\\s\'"`$\\\\;&|()<>]+';

/** ¿`t[k]` está escapado? (una cantidad impar de barras justo antes) */
function escapado(t, k) {
  let b = 0;
  while (k - 1 - b >= 0 && t[k - 1 - b] === '\\') b++;
  return b % 2 === 1;
}

/**
 * ¿En `t[i]` empieza un comando de verdad? Después de un separador fuera de comillas y sin barra (ni la comilla
 * invertida de PowerShell) delante, o de un `!`, un `{`, un `(` o una palabra de control que a su vez empiezan uno. Un
 * `\;`, o un `!` que es argumento de `ssh`, no: ahí el texto es argumento de otro programa, que puede correrlo.
 */
function empiezaUnComando(t, i, fuera, hondo = 0) {
  let k = i - 1;
  while (k >= 0 && (t[k] === ' ' || t[k] === '\t')) k--;
  if (k < 0) return true;
  if (hondo > 16 || !fuera(k) || escapado(t, k) || t[k - 1] === '`') return false;
  const c = t[k];
  if (c === '\n' || c === ';' || c === '|') return true;
  if (c === '&') return !/[<>]/.test(t[k - 1] || '');
  // `$(`, `<(` y `>(` abren un comando (si su salida se corre lo dice `sustitucionCorre`); `a=(…)` es una lista
  if (c === '(') return /[$<>]/.test(t[k - 1] || '') || (t[k - 1] !== '=' && empiezaUnComando(t, k, fuera, hondo + 1));
  if (c === '!' || c === '{') return empiezaUnComando(t, k, fuera, hondo + 1);
  const palabra = /(?:^|[\s;&|(){}])(if|then|else|elif|do|while|until)$/.exec(t.slice(Math.max(0, k - 6), k + 1));
  return !!palabra && empiezaUnComando(t, k + 1 - palabra[1].length, fuera, hondo + 1);
}

// los programas que corren lo que reciben (por la entrada o como argumento)
const CORRE_LO_QUE_RECIBE = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'eval', 'source', '.',
  'exec', 'iex', 'invoke-expression', 'python', 'python2', 'python3', 'node', 'perl', 'ruby', 'php', 'pwsh', 'powershell', 'osascript']);
const corre = (w) => CORRE_LO_QUE_RECIBE.has(String(w).replace(/^.*\//, '').toLowerCase());
// los que corren su argumento siempre (los demás de la lista corren la entrada sólo sin un programa propio: `| bash`,
// `| python3 -`; `| python3 -c '…'` corre su texto, no lo que recibe)
const SIEMPRE_CORRE = new Set(['eval', 'source', '.', 'exec', 'iex', 'invoke-expression']);
// los que corren otro programa con lo que sigue (`xargs sh -c`, `sudo bash`, `% { iex $_ }` de PowerShell)
const ENVOLVENTES = new Set(['xargs', 'env', 'sudo', 'doas', 'nohup', 'time', 'command', 'nice', 'timeout', 'stdbuf', 'parallel', 'watch',
  '%', 'foreach-object', 'foreach', '?', 'where-object']);
// los que guardan lo que reciben en un archivo (`tee`, `sort -o`, `Out-File`)
const GUARDAN = new Set(['tee', 'out-file', 'set-content', 'sc', 'add-content', 'ac', 'tee-object']);
// los archivos que corre el shell al abrir
const ARRANQUE_DEL_SHELL = /(?:^|\/)\.(?:zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|bash_login|profile)$/i;

/** Las palabras de `t[a..b)` con su lugar; `rara` si tiene algo entre comillas o algo que el shell expande. */
function palabras(t, a, b, fuera) {
  const out = [];
  for (const m of t.slice(a, b).matchAll(/[^\s;&|()]+/g)) {
    const i = a + m.index;
    let citada = false;
    for (let k = i; k < i + m[0].length && !citada; k++) citada = !fuera(k) || /['"]/.test(t[k]);
    out.push({ w: m[0], i, rara: citada || /[$`]/.test(m[0]) });
  }
  return out;
}

/** Dónde empieza el comando simple que contiene `i`: después del separador anterior fuera de comillas. */
function inicioDelComando(t, i, fuera) {
  let s = i - 1;
  while (s >= 0 && !(fuera(s) && !escapado(t, s) && /[;&|\n(`]/.test(t[s]))) s--;
  return s + 1;
}

/**
 * ¿El buscador que está en `t[i]` lo corre `xargs` o el `-exec` de `find`, que empiezan un comando de verdad (T-724)?
 * Los dos le pasan sus argumentos al programa sin un shell en el medio. `xargs` vale sólo con opciones cortas, con o sin
 * un número (`-0`, `-n 1`); `find`, con un solo `-exec` o `-execdir`, pegado al buscador.
 */
function loCorreXargsOFind(t, i, fuera) {
  const ps = palabras(t, inicioDelComando(t, i, fuera), i, fuera);
  if (!ps.length || ps[0].rara || !empiezaUnComando(t, ps[0].i, fuera)) return false;
  const resto = ps.slice(1);
  if (ps[0].w === 'xargs') return resto.every((p) => !p.rara && /^(?:-[A-Za-z0-9]+|\d+)$/.test(p.w));
  // un `-exec` anterior hace del buscador el argumento de otro programa (`find . -exec sh -c '$2' -exec grep '…'`)
  const ultima = resto[resto.length - 1];
  return ps[0].w === 'find' && !!ultima && !ultima.rara && /^-exec(?:dir)?$/.test(ultima.w)
    && !resto.slice(0, -1).some((p) => /^-(?:exec|ok)(?:dir)?$/.test(p.w));
}

/** ¿Lo que hay en `t[i]` se corre? Empieza un comando, o un programa de `CORRE_LO_QUE_RECIBE` lo tiene de argumento. */
function seCorre(t, i, fuera) {
  return empiezaUnComando(t, i, fuera) || palabras(t, inicioDelComando(t, i, fuera), i, fuera).some((p, n) => !p.rara && corre(p.w) && (p.w !== '.' || n === 0));
}

/** ¿El archivo `nombre` se corre más adelante (`sh /tmp/x.sh`, `/tmp/x.sh`)? */
function archivoQueSeCorre(t, desde, nombre, fuera) {
  const citado = /['"$]/.test(nombre);
  nombre = nombre.replace(/['"]/g, '');
  if (!nombre || /`|\$\(/.test(nombre) || ARRANQUE_DEL_SHELL.test(nombre)) return true;
  for (let j = t.indexOf(nombre, desde); j >= 0; j = t.indexOf(nombre, j + 1)) {
    const ini = j - (/(?:^|[\s;&|("'])\.[\\/]$/.test(t.slice(Math.max(0, j - 3), j)) ? 2 : 0);
    const ini2 = ini - (/["']/.test(t[ini - 1] || '') ? 1 : 0);
    if ((citado || fuera(j)) && (seCorre(t, ini2, fuera) || seCorre(t, j, fuera))) return true;
  }
  return false;
}

/**
 * Las sustituciones que contienen el lugar `i` (dónde abre cada una: `$(`, `<(`, `>(`, `=(`, comilla invertida) y si
 * está adentro de un grupo o de un bucle (`( … )`, `{ …; }`, `do … done`, `then … fi`).
 */
function envoltorios(t, i, fuera) {
  const pila = [];
  let invertida = -1;
  let bucles = 0;
  for (let k = 0; k < i; k++) {
    if (!fuera(k) || escapado(t, k)) continue;
    const c = t[k];
    if (c === '`') invertida = invertida < 0 ? k : -1;
    else if (c === '(') pila.push({ abre: k - 1, sub: /[$<>=]/.test(t[k - 1] || '') });
    else if (c === '{') pila.push({ abre: k - 1, grupo: /\s/.test(t[k + 1] || '') && t[k - 1] !== '$' });
    else if ((c === ')' || c === '}') && pila.length) pila.pop();
    else if (/[dtf]/.test(c) && /[\s;&|(){}]/.test(t[k - 1] || ' ')) {
      const p = /^(do|then|done|fi)(?=[\s;&|)]|$)/.exec(t.slice(k, k + 5));
      if (p && empiezaUnComando(t, k, fuera)) bucles += p[1] === 'do' || p[1] === 'then' ? 1 : -1;
    }
  }
  const subs = pila.filter((p) => p.sub).map((p) => p.abre).concat(invertida >= 0 ? [invertida] : []);
  return { subs, grupo: bucles > 0 || pila.some((p) => !p.sub && (p.grupo || t[p.abre + 1] === '(')) };
}

/**
 * ¿La salida de la sustitución que abre en `o` se corre? `$(…)` o `<(…)` donde va un comando o como argumento de un
 * shell (`eval $(…)`, `bash <(…)`), o guardada en una variable que después se corre (`x=$(…); $x`).
 */
function sustitucionCorre(t, o, fuera) {
  if (seCorre(t, o, fuera)) return true;
  // (`x=$(…)` abre en el `$`; una lista `a=(…)`, en el `=`)
  const variable = /([A-Za-z_]\w*)=$/.exec(t.slice(Math.max(0, o - 64), t[o] === '=' ? o + 1 : o));
  if (!variable) return false;
  const usos = new RegExp(`\\$\\{?${variable[1]}\\b`, 'g');
  for (const m of t.slice(o).matchAll(usos)) if (seCorre(t, o + m.index, fuera)) return true;
  return false;
}

/** ¿La etapa de una tubería que empieza en `k` corre lo que recibe? */
function etapaCorre(t, k, fuera) {
  // un bucle o un grupo: se mira todo lo que sigue, un programa que corre o una variable donde va un comando
  if (/^(?:while|until|for|select|if|case|do|then|\{|\()(?=[\s;(]|$)/.test(t.slice(k))) {
    return palabras(t, k, t.length, fuera).some((p) => (!p.rara && corre(p.w) && (p.w !== '.' || empiezaUnComando(t, p.i, fuera))) || (/^\$/.test(p.w) && fuera(p.i) && empiezaUnComando(t, p.i, fuera)));
  }
  const fin = (() => { for (let j = k; j < t.length; j++) if (fuera(j) && !escapado(t, j) && /[|;&\n)]/.test(t[j])) return j; return t.length; })();
  const ps = palabras(t, k, fin, fuera);
  while (ps.length && /^[A-Za-z_]\w*=/.test(ps[0].w)) ps.shift();
  if (!ps.length) return false;
  const [programa, ...resto] = ps;
  if (programa.rara) return true;
  const nombre = programa.w.replace(/^.*\//, '').toLowerCase();
  if (SIEMPRE_CORRE.has(nombre)) return true;
  if (corre(nombre)) return resto.filter((p, n) => !/^\d*[<>]/.test(p.w) && !/^\d*[<>]+$/.test((resto[n - 1] || {}).w || '')).every((p) => /^-/.test(p.w) || /^\d$/.test(p.w));
  // un bloque de PowerShell: lo corre `iex` o el operador de llamada (`% { & $_ }`), que el corte de la etapa no ve
  if (/^[%?]$|^(?:foreach|where)/.test(nombre)) return resto.some((p) => corre(p.w)) || /(?:^|[\s{;])[&.]\s*\$/.test(t.slice(k));
  if (ENVOLVENTES.has(nombre)) return resto.some((p) => /[$`]/.test(p.w) || (p.w !== '.' && corre(p.w.replace(/['"]/g, ''))));
  if (nombre === 'sort') return resto.some((p, n) => (/^-o./.test(p.w) || (resto[n - 1] || {}).w === '-o') && archivoQueSeCorre(t, fin, p.w.replace(/^-o/, ''), fuera));
  if (GUARDAN.has(nombre)) return resto.some((p) => (!/^-/.test(p.w) || /^-o./.test(p.w)) && archivoQueSeCorre(t, fin, p.w.replace(/^-o/, ''), fuera));
  return false;
}

// una redirección: la del error, la que copia otra salida (`2>&1`, `>&2`) y la que va a /dev/null no guardan el texto
const REDIRECCION = /^(\d*)(>&|&>>?|>>?\|?)\s*([^\s;&|<>()]*)/;

/**
 * ¿La salida del buscador que termina en `desde` no llega a algo que la corre? Se mira el resto de su tubería (con
 * `entero`, el resto del comando: el buscador está adentro de un grupo o un bucle, cuya salida sigue después).
 */
function salidaASalvo(t, desde, fuera, entero) {
  let etapa = false;
  for (let k = desde; k < t.length; k++) {
    // (el programa de una etapa entre comillas no se puede leer: `| 'sh'`)
    if (!fuera(k)) { if (etapa) return false; continue; }
    const c = t[k];
    if (c === '\\') { k++; continue; }
    if (!entero && (c === ';' || c === '\n' || c === ')' || c === '`' || (c === '&' && t[k + 1] === '&') || (c === '|' && t[k + 1] === '|'))) return true;
    if (!entero && c === '&' && !/[<>]/.test(t[k - 1] || '') && t[k + 1] !== '>') return true;
    if (c === '|' && t[k + 1] === '|') { k++; continue; }
    if (c === '|') { etapa = true; if (t[k + 1] === '&') k++; continue; }
    if (etapa) {
      if (/\s/.test(c)) continue;
      if (etapaCorre(t, k, fuera)) return false;
      etapa = false;
      continue;
    }
    if (c === '>' || (c === '&' && t[k + 1] === '>')) {
      let ini = k;
      while (ini > 0 && /\d/.test(t[ini - 1])) ini--;
      const r = REDIRECCION.exec(t.slice(ini));
      if (!r) return false;
      const [todo, fd, op, destino] = r;
      const inofensiva = op === '>&' || fd === '2' || /^(?:\/dev\/(?:null|stderr|stdout)|&?\d+|-)$/.test(destino);
      if (!inofensiva && archivoQueSeCorre(t, ini + todo.length, destino, fuera)) return false;
      k = ini + todo.length - 1;
    }
  }
  return true;
}

// Un comando que redefine el nombre del programa: un alias, una función (también con el nombre entre comillas o en la
// tabla de zsh, o armada con `eval`), el alias de PowerShell. Sólo donde empieza un comando: `grep -v function` no
// define nada.
const REDEFINE = /(?<![\w-])(?:alias|functions?|autoload|eval|set-alias|new-alias|sal|nal)(?=[\s[]|$)/gi;
const DEFINE_EL_PROGRAMA = /(?<![\w-])(['"]?)(?:git|[ef]?grep|rg|xargs|find)\1[ \t]*\([ \t]*\)/;

// Lo que en PowerShell corre un texto, una variable o un archivo, fuera de comillas: un programa de
// `CORRE_LO_QUE_RECIBE`, `cmd`, los que lanzan otro proceso o un bloque, un `filter` (que redefine un nombre), un guion
// (`.\x.ps1`), un bloque armado (`[scriptblock]::Create`) y el operador de llamada (`& $x`, `. $x`).
const CORRE_EN_POWERSHELL = new Set(['cmd', 'invoke-command', 'icm', 'start-process', 'saps', 'start', 'start-job', 'sajb',
  'wsl', 'filter']);
const ARMA_UN_BLOQUE = /scriptblock|invokecommand/i;
const OPERADOR_DE_LLAMADA = /(?:^|[\s;|{(])([&.])[ \t]*[$('"{]/g;
function powershellPuedeCorrer(t, fuera) {
  if (ARMA_UN_BLOQUE.test(t)) return true;
  for (const m of t.matchAll(OPERADOR_DE_LLAMADA)) if (fuera(m.index + m[0].indexOf(m[1]))) return true;
  return palabras(t, 0, t.length, fuera).some((p) => {
    // (pegado a la llave de un bloque: `% {iex $_}`; con comillas o con la barra de Windows, que bash lee como escape
    // en `.\x.ps1`, se mira igual: ante la duda, no se vacía)
    const pelada = p.w.replace(/['"]/g, '').replace(/^\{+|\}+$/g, '');
    const w = pelada.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
    if (!w) return false;
    if (corre(w) || CORRE_EN_POWERSHELL.has(w) || /^\.[\\/]/.test(pelada)) return true;
    // un guion donde empieza un comando (como argumento, `-Path x/*.sh`, es un archivo que se lee)
    return /\.(?:ps1|psm1|bat|cmd|sh)$/i.test(pelada) && empiezaUnComando(t, p.i + /^\{*/.exec(p.w)[0].length, fuera);
  });
}
function redefine(t, fuera) {
  if (DEFINE_EL_PROGRAMA.test(t)) return true;
  for (const m of t.matchAll(REDEFINE)) if (fuera(m.index) && empiezaUnComando(t, m.index, fuera)) return true;
  return false;
}

// `git grep -O`: la opción en cualquier lugar del comando sin comillas ni barras (`-n'O'`, `o=-O`), o una opción armada
// con lo que el shell expande (`-{O,n}`, `-${x}O`, `-[O]`). `--op…` es el prefijo más corto que git toma por
// `--open-files-in-pager`.
const ABRE_LOS_ARCHIVOS = /(?:^|[\s=])-(?:[A-Za-z0-9]*O|-op)|(?:^|\s)-\S*[{[*?`]/;
const sinComillas = (t) => t.replace(/\\\r?\n/g, ' ').replace(/['"\\$]/g, '');

// las opciones con que la salida no trae el texto: archivos, una cuenta o nada; y ninguna opción después del patrón
// (hasta `--`: lo que sigue son rutas)
const SALIDA_SIN_TEXTO = /(?:^|\s)-[A-Za-z0-9]*[lcq]/;
const opcionesDespues = (t, fin) => /(?:^|\s)-/.test(sinComillas(t.slice(fin)).split(/[;&|\n)]/)[0].split(/(?:^|\s)--(?=\s|$)/)[0]);
const buscadorSinTexto = (antes, t, fin) => SALIDA_SIN_TEXTO.test(antes.replace(/^\S+/, '')) && !opcionesDespues(t, fin);

const TEXTOS_QUE_SE_BUSCAN = [
  {
    re: new RegExp(`(${AL_EMPEZAR}(?:[ef]?grep|rg)(?:\\s+-[A-Za-z0-9]+(?:\\s+\\d+)?)*\\s+)${CITA_CON_LA_OTRA}(?=[\\s;&|)]|$)`, 'g'),
    buscador: true,
  },
  { re: new RegExp(`(\\|\\s*(?:\\?|where|where-object)\\s*\\{\\s*\\$_(?:\\.\\w+)*\\s+-[ic]?(?:not)?(?:match|like)\\s+)${CITA}(?=\\s*\\})`, 'gi'), filtro: true },
  {
    re: new RegExp(`(${AL_EMPEZAR}${GIT}grep(?:[ \\t]+-[A-NP-Za-z0-9]+(?:[ \\t]+\\d+)?)*[ \\t]+)${CITA_CON_LA_OTRA}(?=[\\s;&|)]|$)`, 'g'),
    buscador: true,
    vale: (cita, t) => !ABRE_LOS_ARCHIVOS.test(sinComillas(t)),
  },
  {
    re: new RegExp(`(${AL_EMPEZAR}${GIT}log(?:[ \\t]+${PALABRA})*?[ \\t]+(?:--grep=|--grep[ \\t]+|-S[ \\t]*))${CITA_CON_LA_OTRA}(?=[\\s;&|)]|$)`, 'g'),
  },
  // el `-Pattern` de `Select-String` de PowerShell, con opciones delante (T-724). No es `buscador`: `-SimpleMatch` o
  // `-AllMatches` no son el `-c` o el `-l` de grep. Y vale sólo sin nada en el comando que pueda correr un texto
  // (`powershellPuedeCorrer`): su salida llega lejos sin tubería (`-OutVariable m; iex $m.Line`, `$c = $_.Line`)
  {
    re: new RegExp(`(${AL_EMPEZAR}select-string(?:[ \\t]+-(?!pattern(?![\\w-]))[A-Za-z]+(?:[ \\t]+${PALABRA})?)*?[ \\t]+-pattern[ \\t]+)${CITA}(?=[\\s;&|)]|$)`, 'gi'),
    vale: (cita, t, fuera) => !powershellPuedeCorrer(t, fuera),
  },
];

/** ¿El texto que busca el comando que empieza en `lugar` (y termina en `fin`) puede llegar a correrse? */
function seBuscaNomas(t, { antes, cita, lugar, fin }, { buscador, vale }, fuera) {
  const arranca = empiezaUnComando(t, lugar, fuera) || (buscador && loCorreXargsOFind(t, lugar, fuera));
  if (cita[1] === '-' || !arranca || (vale && !vale(cita, t, fuera))) return false;
  // en el cuerpo de un heredoc sin comillas el shell de afuera corre la sustitución aunque esté entre comillas simples
  if (/[$`]/.test(cita) && t.includes('<<')) return false;
  if (buscador && buscadorSinTexto(antes, t, fin)) return true;
  // adentro de una sustitución o de un grupo, la salida sigue después del cierre (`echo $(…) | sh`): se mira el resto
  const { subs, grupo } = envoltorios(t, lugar, fuera);
  return !subs.some((o) => sustitucionCorre(t, o, fuera)) && salidaASalvo(t, fin, fuera, grupo || subs.length > 0);
}

/**
 * ¿La cita que empieza en `desde` es, para el lector del shell, un solo texto entre comillas que termina donde termina
 * la cita? Sólo se pregunta por la que lleva la comilla del otro tipo adentro: con ella, un lector que empareja distinto
 * (un apóstrofo de antes que abrió otra cita) dejaría el resto desparejo al vaciarla.
 */
function citaComoLaLeeElShell(cita, desde, fuera, largo) {
  const otra = cita[0] === "'" ? '"' : "'";
  if (!cita.slice(1, -1).includes(otra)) return true;
  // (el lector cuenta las comillas como parte de la cita: adentro va de la que abre a la que cierra, y lo que sigue ya
  // está afuera)
  const fin = desde + cita.length;
  for (let i = desde; i < fin; i++) if (fuera(i)) return false;
  return fin >= largo || fuera(fin);
}

/**
 * El comando con el texto que sólo se busca vaciado (sus comillas quedan), para no leerlo como un comando (T-722).
 * `fuera(i)` dice si el lugar `i` del comando está fuera de comillas: un `grep` escrito adentro de un texto (el que
 * corre `ssh`, `watch` o `su -c`) no cuenta, porque ahí sus comillas son las del texto de afuera y vaciarlas las
 * desempareja. Sin `fuera`, no se vacía nada.
 */
function sinTextosQueSeBuscan(cmd, fuera) {
  if (typeof fuera !== 'function') return String(cmd);
  // (con `--%`, PowerShell pasa el resto tal cual, separadores incluidos, al programa)
  if (redefine(String(cmd), fuera) || String(cmd).includes('--%')) return String(cmd);
  return TEXTOS_QUE_SE_BUSCAN.reduce((t, regla) => {
    // las posiciones son las del comando original: cada pasada conserva el largo de lo que no vacía, y lo vaciado se
    // rellena con blancos adentro de sus comillas
    return t.replace(regla.re, (m, antes, cita, lugar) => {
      const sirve = fuera(lugar + antes.length - 1) && citaComoLaLeeElShell(cita, lugar + antes.length, fuera, t.length)
        && (regla.filtro || seBuscaNomas(t, { antes, cita, lugar, fin: lugar + m.length }, regla, fuera));
      return sirve ? antes + cita[0] + ' '.repeat(cita.length - 2) + cita[0] : m;
    });
  }, String(cmd));
}

/**
 * El texto de un guion de shell con los renglones enteros de comentario en blanco: lo que nombran (`` `…` ``, `$(…)`)
 * no corre, y un apóstrofo suyo (`# it's`) no abre comillas que tapen lo que sigue. Sólo un renglón que empieza con `#` (tras espacios o tabuladores) donde el lector sabe que está
 * en el nivel de arriba: fuera de comillas, de `$(…)`, `${…}`, `((…))`, `[[…]]`, del cuerpo de un heredoc y sin el
 * renglón anterior continuado con `\`. Lo que no sabe leer deja el texto como está, y se lee entero como antes: `$'…'`,
 * comillas invertidas que cruzan un renglón, un `case` adentro de `$(…)`, una marca de heredoc que no es una palabra
 * simple, algo que no cierra.
 */
function sinComentariosDeGuion(texto) {
  const s = String(texto);
  if (!/^[ \t]*#/m.test(s)) return s;
  const pila = ['arriba'];
  const tope = () => pila[pila.length - 1];
  const marcas = [];
  // los paréntesis abiertos de cada `[[…]]` abierto: con uno sin cerrar, un `]]` es parte del patrón de un `=~`
  const parentesisDeCondicion = [];
  let out = '';
  let inicioDePalabra = true;
  let continuado = false;
  let renglonContinuado = false;
  let conBarra = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    // la barra de escape vale sólo para el carácter que sigue
    const conBarraAntes = conBarra;
    conBarra = false;
    const enCodigo = tope() === 'arriba' || tope() === 'sustitucion' || tope() === 'parentesis';
    if (i === 0 || s[i - 1] === '\n') {
      if (marcas.length) {
        // el cuerpo de cada heredoc abierto en el renglón anterior, tal cual, hasta su marca
        if (!enCodigo || continuado) return s;
        for (const { marca, tabs, citada } of marcas.splice(0)) {
          for (;;) {
            if (i >= s.length) return s;
            const fin = s.indexOf('\n', i);
            const renglon = s.slice(i, fin < 0 ? s.length : fin);
            // sin comillas en la marca, un `\` al final une el renglón con el que sigue (`a\` y `EOF` son `aEOF`)
            if (!citada && /(?:^|[^\\])(?:\\\\)*\\$/.test(renglon)) return s;
            out += renglon + (fin < 0 ? '' : '\n');
            i = fin < 0 ? s.length : fin + 1;
            if ((tabs ? renglon.replace(/^\t+/, '') : renglon) === marca) break;
          }
        }
        i--;
        continuado = false;
        inicioDePalabra = true;
        continue;
      }
      // si el renglón anterior siguió con `\`, este no empieza una palabra: vale para todo el renglón
      renglonContinuado = continuado;
      const m = /^[ \t]*#[^\n]*/.exec(s.slice(i, i + 64 * 1024));
      if (m && !continuado && pila.length === 1) {
        out += ' '.repeat(m[0].length);
        i += m[0].length - 1;
        continue;
      }
      continuado = false;
    }
    if (tope() === 'simples') { out += c; if (c === "'") pila.pop(); continue; }
    if (c === '\\') {
      // `\` y salto une los renglones: la palabra sigue como estaba antes de la barra
      if (s[i + 1] === '\n') continuado = true;
      else { inicioDePalabra = false; conBarra = true; }
      out += c + (s[i + 1] || '');
      i++;
      continue;
    }
    if (tope() === 'invertidas') {
      if (c === '\n') return s;
      out += c;
      if (c === '`') pila.pop();
      continue;
    }
    const sig = s[i + 1];
    // `$'…'` sin `\'` adentro termina en la misma comilla para bash, zsh y dash (que lo lee como `$` y `'…'`); con
    // `\'`, no: no se sabe dónde termina. Entre comillas dobles es texto
    // adentro de `"${…}"` cada shell lee distinto las comillas simples (`"${y%'…'}"`): no se sabe, salvo que lo de adentro
    // no tenga nada que cambie la lectura (`}`, comillas, `$`, comillas invertidas, un salto, una barra que no sea la de
    // una letra en `$'\n'`): ahí, sean comillas o texto, el `${…}` termina en el mismo lugar (T-1088)
    if ((c === "'" || (c === '$' && sig === "'")) && tope() === 'parametro' && pila[pila.length - 2] === 'dobles') {
      const desde = c === '$' ? i + 2 : i + 1;
      const cierre = s.indexOf("'", desde);
      const adentro = cierre < 0 ? null : s.slice(desde, cierre);
      if (adentro === null || /[}"`$\n]/.test(adentro) || /\\(?![A-Za-z0-9])/.test(c === '$' ? adentro : adentro.replace(/\\/g, '\\\\'))) return s;
      out += s.slice(i, cierre + 1);
      i = cierre;
      continue;
    }
    if (c === '$' && sig === "'" && tope() !== 'dobles') {
      const cierre = s.indexOf("'", i + 2);
      if (cierre < 0 || s.slice(i + 2, cierre + 1).includes("\\'")) return s;
      out += s.slice(i, cierre + 1);
      i = cierre;
      inicioDePalabra = false;
      continue;
    }
    if (c === '$' && sig === '(' && s[i + 2] === '(') { pila.push('cuenta'); out += '$(('; i += 2; inicioDePalabra = false; continue; }
    if (c === '$' && sig === '(') { pila.push('sustitucion'); out += '$('; i++; inicioDePalabra = true; continue; }
    if (c === '$' && sig === '{') { pila.push('parametro'); out += '${'; i++; inicioDePalabra = false; continue; }
    if (c === '`') { pila.push('invertidas'); out += c; inicioDePalabra = false; continue; }
    if (tope() === 'dobles') { out += c; if (c === '"') pila.pop(); continue; }
    if (c === '"') { pila.push('dobles'); out += c; inicioDePalabra = false; continue; }
    if (tope() === 'parametro') {
      out += c;
      if (c === "'") pila.push('simples');
      else if (c === '}') pila.pop();
      continue;
    }
    if (tope() === 'cuenta' || tope() === 'condicion') {
      // lo que en una cuenta o en `[[…]]` no tiene un sentido solo (en dash `((…))` son dos subshells; `[[` puede ser un
      // argumento): una comilla simple, un `<<`, un `#` que empieza palabra. En `[[…]]` la comilla simple es comilla para
      // todos (en dash `[[` es una palabra más), y se lee (T-1088)
      if (c === "'" && tope() === 'condicion') { pila.push('simples'); out += c; continue; }
      // el `#` pegado a un `)` también puede empezar un comentario (`[[ (a) ]] && (true)#…`)
      if (c === "'" || (c === '<' && sig === '<') || (c === '#' && /[\s;&|()]/.test(s[i - 1] || ' '))) return s;
      out += c;
      if (tope() === 'condicion' && c === '(') parentesisDeCondicion[parentesisDeCondicion.length - 1]++;
      else if (tope() === 'condicion' && c === ')') parentesisDeCondicion[parentesisDeCondicion.length - 1]--;
      if (tope() === 'cuenta' && c === '(') pila.push('cuenta');
      else if (tope() === 'cuenta' && c === ')') {
        pila.pop();
        if (tope() !== 'cuenta') { if (sig !== ')') return s; out += ')'; i++; }
      } else if (tope() === 'condicion' && c === ']' && sig === ']' && /[ \t]/.test(s[i - 1] || '') && !conBarraAntes && /^(?:[\s;&|)]|$)/.test(s[i + 2] || '')) {
        // `]]` cierra sólo como palabra suelta: el de `[[:space:]]` en un `=~` es parte del patrón (T-1088). Con un
        // paréntesis sin cerrar (`[[ a =~ (x ]] … ) ]]`), el shell sigue adentro: no se sabe
        if (parentesisDeCondicion.pop() !== 0) return s;
        out += ']'; i++; pila.pop();
      }
      continue;
    }
    // en código: el de arriba o el de adentro de un `$(…)`
    if (c === "'") { pila.push('simples'); out += c; inicioDePalabra = false; continue; }
    if (inicioDePalabra && c === '(' && sig === '(') { pila.push('cuenta'); out += '(('; i++; continue; }
    if (inicioDePalabra && c === '[' && sig === '[') { pila.push('condicion'); parentesisDeCondicion.push(0); out += '[['; i++; continue; }
    // un paréntesis de código (subshell, arreglo, `f()`) se cuenta para cerrar bien el `$(…)`; un `case` adentro, con
    // sus patrones `a)` sin abrir, no se sabe contar
    if ((tope() === 'sustitucion' || tope() === 'parentesis') && !/[\w.-]/.test(s[i - 1] || '') && /^case(?![\w.-])/.test(s.slice(i, i + 5))) return s;
    // `@(…)`, `!(…)`, `*(…)`… de los comodines extendidos: lo de adentro no es código
    if (c === '(' && /[?*+@!]/.test(s[i - 1] || '')) return s;
    if (c === '(') { pila.push(inicioDePalabra ? 'parentesis' : 'sustitucion'); out += c; inicioDePalabra = true; continue; }
    // después del `)` de un subshell empieza una palabra; después del de un `$(…)`, no
    if ((tope() === 'sustitucion' || tope() === 'parentesis') && c === ')') { inicioDePalabra = pila.pop() === 'parentesis'; out += c; continue; }
    if (c === '#') {
      // un `#` es comentario sólo después de un blanco sin escapar (o al principio de un renglón no continuado); pegado a
      // `;`, `&`, `|`, `(`, `)` o al principio de un renglón continuado, no se sabe
      const antes = s[i - 1] || '\n';
      const blanco = (antes === ' ' || antes === '\t') && !conBarraAntes;
      if (!blanco && !(antes === '\n' && !renglonContinuado)) {
        if (/[;&|()\n]/.test(antes)) return s;
        out += c; inicioDePalabra = false; continue;
      }
      // un comentario en el medio del renglón: no se blanquea, pero tampoco se lee como código
      const fin = s.indexOf('\n', i);
      const hasta = fin < 0 ? s.length : fin;
      out += s.slice(i, hasta);
      i = hasta - 1;
      continue;
    }
    if (c === '<' && sig === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([A-Za-z_]\w*)"|([A-Za-z_]\w*))(?=[ \t\n;&|)<>]|$)/.exec(s.slice(i, i + 256));
      if (!m) return s;
      marcas.push({ marca: m[2] || m[3] || m[4], tabs: m[1] === '-', citada: Boolean(m[2] || m[3]) });
      out += m[0];
      i += m[0].length - 1;
      inicioDePalabra = false;
      continue;
    }
    out += c;
    inicioDePalabra = c === ' ' || c === '\t' || c === '\n' || c === ';' || c === '&' || c === '|' || c === '(' || c === ')';
  }
  return pila.length === 1 && !marcas.length ? out : s;
}

// los intérpretes que no corren una comilla invertida ni un `$(…)` de su programa (perl, ruby y php sí las corren)
const SIN_SUSTITUCIONES = /^(?:node|nodejs|python[0-9.]*|bun|deno|tsx|ts-node)$/;
// lo que puede ir delante del intérprete en su renglón: un `then`/`do`/`{`/`(`, y `V="$(` o `$(` (su salida a una variable)
const DELANTE = /^\s*(?:(?:then|else|do|\{|\()\s+)*(?:[A-Za-z_]\w*=)?(?:"?\$\(\s*)?/;

/**
 * El comando con el cuerpo de cada heredoc de marca entre comillas que es el programa de uno de esos intérpretes en
 * blanco, con el mismo largo y sus saltos de renglón: el shell no expande ese cuerpo y el intérprete no corre sus
 * `` `…` `` ni sus `$(…)`, ni lee sus comillas como textos del shell (T-1153: el `` `git pull` `` de un texto de Python
 * frenaba harness-install.test.sh). Los heredocs los dicen las dos lecturas del partidor común (shell-parse.js): un
 * cuerpo se blanquea sólo si las dos lo ven igual. Con algo raro delante del intérprete en su renglón (otro `<<`, un
 * `#`, una tubería, otra sustitución, otro comando delante o detrás) el cuerpo queda.
 */
function sinCuerposDeInterprete(cmd) {
  const s = String(cmd);
  // sin un heredoc de marca entre comillas en el renglón de uno de esos intérpretes no hay nada que buscar
  if (!/(?:^|[\s;&|({\/])(?:node|nodejs|python[0-9.]*|bun|deno|tsx|ts-node)\s[^\n]*<<-?[ \t]*['"\\]/.test(s)) return s;
  const E = require('./bash-gate-expansions.js');
  const p = E.partidorComun();
  if (!p || typeof p.heredocsLeidos !== 'function' || typeof p.heredocsPorOperador !== 'function') return s;
  // el mismo guion se lee varias veces en una decisión: las últimas respuestas se recuerdan
  if (yaLeidos.has(s)) return yaLeidos.get(s);
  const { palabras } = require('./bash-gate-words.js');
  const porOperador = new Set(p.heredocsPorOperador(s).map((h) => `${h.indice}:${h.fin}:${h.comillas}`));
  let out = '';
  let hasta = 0;
  for (const h of p.heredocsLeidos(s)) {
    if (!h.comillas || !h.cuerpo || h.indice < hasta || !porOperador.has(`${h.indice}:${h.fin}:${h.comillas}`)) continue;
    const ini = s.lastIndexOf('\n', h.indice - 1) + 1;
    const antes = s.slice(ini, h.indice);
    const resto = antes.replace(DELANTE, '');
    // tampoco con otro comando en el renglón, delante (`node -v; bash <<'SH'`) o detrás (`… <<'E' | sh`): el heredoc
    // puede ser de él, o su salida llegar a un shell
    const fin = s.indexOf('\n', h.indice);
    // (una redirección, `2>&1` o `> x`, no es otro comando)
    const detras = s.slice(h.indice, fin < 0 ? s.length : fin).replace(/^<<-?[ \t]*(['"]?)[^\s'"]*\1/, '')
      .replace(/(?:^|[ \t])(?:\d*>&\d+|\d*>>?[ \t]*[\w./-]+)(?=[ \t]|$)/g, ' ');
    if (/[#|`<;&]|\$\(|>\(/.test(resto) || /[|`<;&]|\$\(|>\(/.test(detras) || s.slice(0, ini).endsWith('\\\n')) continue;
    const w = palabras(E.sinPalabrasDelShell(resto)).filter((x) => x !== '');
    if (!SIN_SUSTITUCIONES.test(E.nombreDeComando(w[0]))) continue;
    const en = s.indexOf(h.cuerpo, h.indice);
    if (en < 1 || s[en - 1] !== '\n' || en + h.cuerpo.length > h.fin) continue;
    out += s.slice(hasta, en) + h.cuerpo.replace(/[^\n]/g, ' ');
    hasta = en + h.cuerpo.length;
  }
  if (yaLeidos.size >= 16) yaLeidos.delete(yaLeidos.keys().next().value);
  yaLeidos.set(s, out + s.slice(hasta));
  return yaLeidos.get(s);
}
const yaLeidos = new Map();

module.exports = { sinComentariosDeGuion, cuerposSinLeer, sinTextosQueSeBuscan, sinCuerposDeInterprete };
