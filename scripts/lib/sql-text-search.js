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

const SENTENCE = /drop(?:\s|\/\*[\s\S]*?\*\/|--[^\n]*\n)+(?:table|database)(?![A-Za-z0-9_])/i;
const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack']);
const VIEWERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'less', 'more', 'cat', 'nl', 'tr', 'column', 'grep', 'egrep', 'fgrep', 'rg']);
const RUNS_TEXT = /^(?:sqlcmd|osql|isql|psql|mysql|mariadb|sqlite3|bcp|invoke-sqlcmd|mssql-cli|usql|sqlpackage|sh|bash|zsh|dash|ksh|fish|eval|source|\.|xargs|parallel|env|sudo)$/i;
// las opciones largas que corren otro programa, también abreviadas como las acepta git (rg --pre, git grep --open-files-in-pager,
// ag --pager, --hook): por su comienzo
const EXEC_OPTION = /^(?:-{2}(?:pre|pa|op|ho)|-[A-Za-z]*O)/;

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
  if (!SENTENCE.test(text)) return false;
  if (RUNNER_ANYWHERE.test(text) || CARRIES_OUT.test(text) || FILE_REDIRECT.test(text.replace(/\d*>&\d*-?|&>>?\s*\/dev\/null/g, ''))) return false;
  let segs;
  try { segs = segmentos(text); } catch (_) { return false; }
  let rest = text;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const { name, words } = programOf(seg.texto);
    if (RUNS_TEXT.test(name) || (name === 'dotnet' && words[0] === 'ef')) return false;
    if (!SENTENCE.test(seg.texto)) continue;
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
  return !SENTENCE.test(rest);
}

module.exports = { onlySearchesSqlText };

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => { process.stdout.write(onlySearchesSqlText(input) ? 'busca=1' : 'busca=0'); });
}
