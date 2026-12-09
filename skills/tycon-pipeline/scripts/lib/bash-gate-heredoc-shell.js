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
 * Y al revés, lo que no corre nadie: `sinTextosQueSeBuscan` saca de los textos entre comillas el que sólo se busca.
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
 * Lo que puede correr un shell en un comando con heredocs de delimitador que el freno no lee: si algún renglón fuera
 * de un cuerpo leído le da su entrada a un shell (tal cual, cortado en el primer `#` que puede abrir un comentario, o
 * sin comillas), todo lo que sigue al primer renglón raro, sin sus `<<` raros, como un comando. Vacío si no hay ninguno.
 */
function cuerposSinLeer(lineas, { heredocsCerrados, heredocVaAUnShell, tuberiasDelRenglon, shellLeeEntrada }) {
  if (!lineas.some((l) => l.includes('<<'))) return [];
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
// Vale escrito tal cual, donde va un comando, con opciones cortas delante (las que corren un programa son largas:
// `rg --pre`) y sin nada que el shell expanda adentro. En PowerShell, sólo el filtro de una tubería
// (`| ? { $_ -match '…' }`): ahí bash corre `?` con la llave de argumento, no la variable.
// (una cita de un solo renglón y sin comillas del otro tipo adentro: con ellas, vaciarla cambia el emparejado del resto)
const CITA = '(\'[^\'"\\n]*\'|"[^"\'$`\\\\\\n]*")';
const TEXTOS_QUE_SE_BUSCAN = [
  new RegExp(`((?:^|[;&|({\\n!]|\\b(?:if|then|else|elif|do|while|until)\\s)[ \\t]*(?:[ef]?grep|rg)(?:\\s+-[A-Za-z0-9]+(?:\\s+\\d+)?)*\\s+)${CITA}(?=[\\s;&|)]|$)`, 'g'),
  new RegExp(`(\\|\\s*(?:\\?|where|where-object)\\s*\\{\\s*\\$_(?:\\.\\w+)*\\s+-[ic]?(?:not)?(?:match|like)\\s+)${CITA}(?=\\s*\\})`, 'gi'),
];

/**
 * El comando con el texto que sólo se busca vaciado (sus comillas quedan), para no leerlo como un comando (T-722).
 * `fuera(i)` dice si el lugar `i` del comando está fuera de comillas: un `grep` escrito adentro de un texto (el que
 * corre `ssh`, `watch` o `su -c`) no cuenta, porque ahí sus comillas son las del texto de afuera y vaciarlas las
 * desempareja. Sin `fuera`, no se vacía nada.
 */
function sinTextosQueSeBuscan(cmd, fuera) {
  if (typeof fuera !== 'function') return String(cmd);
  return TEXTOS_QUE_SE_BUSCAN.reduce((t, re) => {
    // las posiciones son las del comando original: cada pasada conserva el largo de lo que no vacía, y lo vaciado se
    // rellena con blancos adentro de sus comillas
    return t.replace(re, (m, antes, cita, lugar) => (fuera(lugar + antes.length - 1) ? antes + cita[0] + ' '.repeat(cita.length - 2) + cita[0] : m));
  }, String(cmd));
}

module.exports = { cuerposSinLeer, sinTextosQueSeBuscan };
