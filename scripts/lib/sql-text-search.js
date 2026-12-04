#!/usr/bin/env node
'use strict';
/**
 * sql-text-search.js — ¿el comando sólo BUSCA una sentencia SQL destructiva, sin correrla? Lo usa el freno de SQL
 * destructivo de safety-guard-pre.sh (SQL-C1 y SQL-C2) antes de frenar (T-413).
 *
 * Un buscador de texto sólo lee: bajar un archivo y buscar en él la sentencia que borra una tabla, en un comando
 * compuesto (`cd lab && curl … -o s.go; wc -l s.go; grep -n "…" s.go | head -60`), no corre SQL. Sin esto, el freno
 * para toda búsqueda que no sea un buscador solo.
 *
 * Contesta que sólo busca cuando se cumple todo esto:
 * - cada aparición de la sentencia está en el tramo de un buscador (grep, egrep, fgrep, rg, ag, ack, git grep), que
 *   no trae una sustitución (`$(…)`, comillas invertidas, `<(…)`) ni una opción que corre otro programa (`--pre`,
 *   `-O`, `--open…`, `--pager`, `--hook`);
 * - lo que sale de ese buscador va, por tubería, sólo a programas que muestran texto (head, tail, wc, sort…);
 * - ningún tramo del comando es un cliente de base, `dotnet ef` o algo que corre un texto (sh, bash, eval, xargs…).
 * Lo que el lector saca del comando (el cuerpo de un heredoc) cuenta como fuera del buscador: frena.
 *
 * Uso desde el freno: `printf '%s' "$CMD" | node sql-text-search.js` imprime `busca=1` o `busca=0`.
 */
const path = require('path');
const { segmentos, tokens, PREFIJOS } = require(path.join(__dirname, 'shell-parse.js'));

const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack']);
const VIEWERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'less', 'more', 'cat', 'nl', 'tr', 'column', 'grep', 'egrep', 'fgrep', 'rg']);
const RUNS_TEXT = /^(?:sqlcmd|osql|isql|psql|mysql|mariadb|sqlite3|bcp|invoke-sqlcmd|mssql-cli|usql|sqlpackage|sh|bash|zsh|dash|ksh|fish|eval|source|\.|xargs|parallel|env|sudo)$/i;
// las opciones largas que corren otro programa, también abreviadas como las acepta git (rg --pre, git grep --open-files-in-pager,
// ag --pager, --hook): por su comienzo
const EXEC_OPTION = /^(?:-{2}(?:pre|pa|op|ho)|-[A-Za-z]*O)/;

/**
 * ¿El texto trae la sentencia que borra una tabla o una base? «drop», uno o más separadores (un espacio, un comentario
 * `/* … *\/` o uno de renglón `-- …` con su fin de renglón) y «table» o «database» como palabra entera, sin distinguir
 * mayúsculas. Un comentario de bloque puede cerrar en cualquier `*\/` de más adelante, no sólo en el primero (así se
 * ven los comentarios anidados de PostgreSQL).
 *
 * Es un recorrido de una sola pasada, no una expresión: con un comentario anidado en una repetición, una expresión
 * vuelve atrás de forma exponencial con «drop/*» y muchos «*\/\/*», y un freno lento deja pasar. `reach[i]`: se llega a
 * la posición i desde un «drop» con al menos un separador; `commentFrom`: desde dónde vale el cierre de un comentario
 * abierto en una posición alcanzada.
 */
function hasSentence(text) {
  const s = String(text || '');
  const low = s.toLowerCase();
  const n = s.length;
  const reach = new Uint8Array(n + 2);
  let commentFrom = Infinity;
  let nl = -1;
  const isWord = (c) => /[A-Za-z0-9_]/.test(c || '');
  for (let i = 0; i <= n; i++) {
    if (!reach[i] && i >= 2 && i - 2 >= commentFrom && s[i - 2] === '*' && s[i - 1] === '/') reach[i] = 1;
    if (reach[i]) {
      for (const w of ['table', 'database']) if (low.startsWith(w, i) && !isWord(s[i + w.length])) return true;
    }
    if (!reach[i] && !(i >= 4 && low.startsWith('drop', i - 4))) continue;
    if (i === n) break;
    if (/\s/.test(s[i])) reach[i + 1] = 1;
    else if (s[i] === '/' && s[i + 1] === '*') commentFrom = Math.min(commentFrom, i + 2);
    else if (s[i] === '-' && s[i + 1] === '-') {
      if (nl !== Infinity && nl < i + 2) { nl = s.indexOf('\n', i + 2); if (nl === -1) nl = Infinity; }
      if (nl !== Infinity) reach[nl + 1] = 1;
    }
  }
  return false;
}

/** El programa de un tramo, sin variables ni prefijos (`sudo`, `env`, `then`…), y sus palabras. */
function programOf(text) {
  const words = tokens(String(text).replace(PREFIJOS, '').trim());
  const name = path.basename(words[0] || '');
  if (name === 'git' && words[1] === 'grep') return { name: 'git grep', words: words.slice(2) };
  return { name, words: words.slice(1) };
}

// En cualquier lugar del comando (no sólo como primera palabra de un tramo: `sudo -u x psql`, `timeout 30 psql`,
// `docker exec pg psql`, un bucle que termina en `| psql`): un cliente de base, `dotnet ef` o algo que corre un texto.
const RUNNER_ANYWHERE = /(?:^|[^\w.-])(?:sqlcmd|osql|isql|psql|mysql|mariadb|sqlite3|bcp|invoke-sqlcmd|mssql-cli|usql|sqlpackage|sh|bash|zsh|dash|ksh|fish|eval|source|xargs|parallel)(?![\w-])|\bdotnet\s+ef\b/i;
// lo que se lleva lo encontrado a otro lado: una sustitución (`Q=$(grep …)`, comillas invertidas, `<(…)`) o una
// redirección a un archivo (`> q.txt`); las que van a otro descriptor o a /dev/null no
const CARRIES_OUT = /\$\(|`|<\(|>\(/;
const FILE_REDIRECT = />{1,2}\s*(?!&|\/dev\/null(?![\w/.-]))[^\s>]/;

function onlySearchesSqlText(cmd) {
  const text = String(cmd || '');
  if (!hasSentence(text)) return false;
  if (RUNNER_ANYWHERE.test(text) || CARRIES_OUT.test(text) || FILE_REDIRECT.test(text.replace(/\d*>&\d*-?|&>>?\s*\/dev\/null/g, ''))) return false;
  let segs;
  try { segs = segmentos(text); } catch (_) { return false; }
  let rest = text;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const { name, words } = programOf(seg.texto);
    if (RUNS_TEXT.test(name) || (name === 'dotnet' && words[0] === 'ef')) return false;
    if (!hasSentence(seg.texto)) continue;
    if (!(SEARCHERS.has(name) || name === 'git grep')) return false;
    if (/\$\(|`|<\(/.test(seg.texto) || words.some((w) => EXEC_OPTION.test(w))) return false;
    // lo que encuentra va por tubería sólo a programas que muestran texto
    for (let j = i; j < segs.length && segs[j].sep === '|'; j++) {
      if (!VIEWERS.has(programOf(segs[j + 1] ? segs[j + 1].texto : '').name)) return false;
    }
    const at = rest.indexOf(seg.texto);
    if (at < 0) return false;
    rest = rest.slice(0, at) + rest.slice(at + seg.texto.length);
  }
  // la sentencia que quedó fuera de los buscadores (en un heredoc, en un tramo que el lector no vio) frena
  return !hasSentence(rest);
}

module.exports = { onlySearchesSqlText };

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => { process.stdout.write(onlySearchesSqlText(input) ? 'busca=1' : 'busca=0'); });
}
