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
 * Uso desde el freno: `printf '%s' "$CMD" | node sql-text-search.js` imprime `busca=1` o `busca=0`. También contesta
 * `busca=1` cuando lo único que el comando borra son vínculos de Oracle (`onlyDropsLinks`, T-2488).
 *
 * La segunda pregunta del freno (U1c, 12/12, el lector común de comandos): ¿el comando le da la sentencia a un cliente de
 * base que corre? (`sqlRunByClient`, abajo). `printf '%s' "$CMD" | node sql-text-search.js --runs --cwd <carpeta>`
 * imprime `corre=SQL-C1`, `corre=SQL-C2` o `corre=0`. Red: scripts/tests/sql-text-search.test.js (T4, T5).
 */
const path = require('path');
const { segmentos, tokens, PREFIJOS, leerComando, nombreDePrograma } = require(path.join(__dirname, 'shell-parse.js'));

// lo que borra cada regla: la base entera (SQL-C1) y una tabla (SQL-C2)
const OBJECTS = ['table', 'database'];

const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack']);
const VIEWERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'less', 'more', 'cat', 'nl', 'tr', 'column', 'grep', 'egrep', 'fgrep', 'rg']);
const RUNS_TEXT = /^(?:sqlcmd|osql|isql|psql|mysql|mariadb|sqlite3|bcp|invoke-sqlcmd|mssql-cli|usql|sqlpackage|sh|bash|zsh|dash|ksh|fish|eval|source|\.|xargs|parallel|env|sudo)$/i;
// las opciones largas que corren otro programa, también abreviadas como las acepta git (rg --pre, git grep --open-files-in-pager,
// ag --pager, --hook): por su comienzo
const EXEC_OPTION = /^(?:-{2}(?:pre|pa|op|ho)|-[A-Za-z]*O)/;

// los clientes de base, como el freno los nombra (`_sql_c1_cliente_re` de safety-guard-pre.sh)
const CLIENTS = 'sqlcmd|osql|isql|psql|mysql|mariadb|sqlite3|bcp|invoke-sqlcmd|mssql-cli|usql|sqlpackage';
const CLIENT_NAMED = new RegExp(`(?:^|[^\\w-])(?:${CLIENTS})(?![\\w-])`, 'i');

// lo que sigue a «database» en el borrado de un vínculo de Oracle: LINK, un nombre en el mismo renglón, y ahí termina
const LINK_NAME = /[ \t]+link[ \t]+([a-z][\w#.@]*)(?:["']|[ \t]*(?:[;|\r\n]|$))/iy;
// lo que otros motores aceptan ahí después de una base que se llama «link»: no es el nombre de un vínculo
const NOT_A_LINK_NAME = new Set(('at cascade destroy dump force if no nowait on restrict sync wait with '
  + 'alter begin break checkpoint commit continue create declare delete drop else end exec execute go insert print '
  + 'reconfigure return revert rollback select set shutdown throw update use').split(' '));

/** ¿En `at`, justo después de «database», sigue un vínculo de Oracle? «DROP DATABASE link» solo borra una base «link». */
function linkAt(s, at) {
  LINK_NAME.lastIndex = at;
  const m = LINK_NAME.exec(s);
  return Boolean(m) && !NOT_A_LINK_NAME.has(m[1].toLowerCase());
}

/**
 * ¿Lo único que el comando borra son vínculos de Oracle (`DROP DATABASE LINK ventas_remotas`)? Un vínculo es un acceso a
 * otra base: borrarlo no borra datos. Con un cliente de CLIENTS en el comando la respuesta es no: son de otros motores,
 * donde LINK no es una palabra de la sentencia (`usql`, que habla con todos, queda con ellos).
 */
function onlyDropsLinks(cmd) {
  const text = String(cmd || '');
  return hasSentence(text, ['database']) && !hasSentence(text, OBJECTS, { beyondLinks: true }) && !CLIENT_NAMED.test(text);
}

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
 *
 * Con `beyondLinks`, si trae algo más que vínculos de Oracle (`linkAt`): ahí «table» y «database» cuentan también como
 * comienzo de palabra (`DROP TABLES`), como en la regla de texto del freno.
 */
function hasSentence(text, objects = OBJECTS, { beyondLinks = false } = {}) {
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
      for (const w of objects) {
        if (!low.startsWith(w, i)) continue;
        if (beyondLinks ? !(w === 'database' && linkAt(s, i + w.length)) : !isWord(s[i + w.length])) return true;
      }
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

// los clientes de base, por el programa que corre
const SQL_CLIENT = new RegExp(`^(?:${CLIENTS})(?:\\.exe)?$`, 'i');

/**
 * ¿El comando le da la sentencia a un cliente de base que corre? Lo lee el lector común (`leerComando`): si alguno de
 * los programas que corren es un cliente de base (escrito tal cual, detrás de `sudo`, `docker exec`, `bash -c`…) y la
 * sentencia está en el comando, en mayúsculas o no (en sus palabras, en lo que le llega por la entrada o un heredoc, en
 * un archivo que el comando escribe), devuelve la regla: 'SQL-C1' si borra una base, 'SQL-C2' si borra una tabla.
 * Si no, null. Las palabras se miran también como las arma el shell (`"DR""OP"` es «DROP»).
 *
 * Suma a la regla de texto del freno, que sigue igual (la sentencia en mayúsculas en cualquier lado): esto ve la que
 * corre aunque esté en minúscula o partida por comillas, y la de borrar una tabla aunque el comando nombre un `.sql`.
 * La sentencia en otra parte del comando cuenta igual que la que le llega al cliente, como en la regla de la base de
 * siempre: el comando que corre un cliente de base y nombra la sentencia se frena.
 *
 * Lo que no sigue (límites conocidos, como el freno de antes): la sentencia que llega en un archivo escrito por otro
 * comando, el código de un intérprete con su propio cliente (`python3 -c '…execute(…)'`) y un programa que sale de una
 * variable que el comando no define.
 * @param {string} cmd
 * @param {{ cwd?: string|null }} [opciones]
 * @returns {{ rule: string|null, problem?: string }}
 */
function sqlRunByClient(cmd, opciones) {
  const text = String(cmd || '');
  let lectura;
  try { lectura = leerComando(text, { cwd: (opciones && opciones.cwd) || null }); } catch (e) {
    return { rule: null, problem: `el lector común no pudo leer el comando (${(e && e.message) || e})` };
  }
  if (!lectura.comandos.some((c) => SQL_CLIENT.test(nombreDePrograma(c.programa || '')))) return { rule: null };
  // las piezas van separadas por un carácter que no separa la sentencia: dos piezas no la forman entre las dos
  const pieces = [text];
  for (const c of lectura.comandos) pieces.push((c.palabras || []).filter((w) => typeof w === 'string').join(' '));
  for (const t of lectura.textos) pieces.push(String(t));
  for (const e of lectura.escrituras) if (typeof e.texto === 'string') pieces.push(e.texto);
  const pool = pieces.join('\0');
  if (hasSentence(pool, ['database'])) return { rule: 'SQL-C1' };
  // la tabla que borra una migración que el mismo comando escribe (`… > db/migrations/021_x.sql && sqlcmd -i …`) no
  // frena: es la excepción del `.sql` de la regla de texto, acá sólo para el archivo que el comando escribe
  // (el nombre con una variable que el comando no define queda como está escrito, con su comilla final: `"$MIG/021.sql"`)
  if (lectura.escrituras.some((e) => /\.sql["']?$/i.test(String(e.nombre || e.ruta || '')))) return { rule: null };
  if (hasSentence(pool, ['table'])) return { rule: 'SQL-C2' };
  return { rule: null };
}

module.exports = { onlySearchesSqlText, onlyDropsLinks, sqlRunByClient, hasSentence };

if (require.main === module) {
  // la salida llega entera aunque salga en el acto (T-1003)
  try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ }
  // `--runs [--cwd <carpeta>]`: la pregunta de sqlRunByClient, contestada `corre=SQL-C1`, `corre=SQL-C2` o `corre=0`
  // (`corre=0 <motivo>` si el lector no pudo leer). Sin opciones, si la regla de texto no tiene que frenar: `busca=1` si
  // el comando sólo busca la sentencia (onlySearchesSqlText) o sólo borra vínculos (onlyDropsLinks); si no, `busca=0`.
  const args = process.argv.slice(2);
  const runs = args.includes('--runs');
  const at = args.indexOf('--cwd');
  const cwd = at >= 0 ? args[at + 1] || null : null;
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => {
    if (!runs) { process.stdout.write(onlySearchesSqlText(input) || onlyDropsLinks(input) ? 'busca=1' : 'busca=0'); return; }
    const r = sqlRunByClient(input, { cwd });
    process.stdout.write(r.rule ? `corre=${r.rule}` : `corre=0${r.problem ? ` ${r.problem.replace(/\s+/g, ' ')}` : ''}`);
  });
}
