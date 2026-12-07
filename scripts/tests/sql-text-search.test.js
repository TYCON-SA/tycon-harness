#!/usr/bin/env node
/**
 * sql-text-search.test.js — el freno de SQL destructivo (SQL-C1, SQL-C2 de safety-guard-pre.sh) con un buscador de texto
 * en un comando compuesto (T-413).
 *
 * Bajar un archivo y buscar en él, entre otras, la sentencia que borra una tabla (`cd lab && curl … -o s.go; wc -l
 * s.go; grep -n "…\|<borrar tabla>\|…" s.go | head -60`) pasa: un buscador sólo lee, el texto es lo que busca. Lo que
 * corre SQL (un cliente de base, un shell, la sentencia fuera del buscador) sigue frenando.
 *
 * Todo corre con una casa de prueba (HOME de mkdtemp). Correr: node --test scripts/tests/sql-text-search.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh');
// las sentencias armadas, para que este archivo no las nombre enteras
const TABLA = ['DROP', 'TABLE'].join(' ');
const BASE = ['DROP', 'DATABASE'].join(' ');

function correr(command) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sql-busca-'));
  try {
    const r = spawnSync('bash', [HOOK], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'prueba', cwd: home }),
      env: { ...process.env, HOME: home, TYCON_SAFETY_GUARD: '1' },
      encoding: 'utf8',
      windowsHide: true,
    });
    return { frena: r.status === 2 || /BLOCK \[SQL-C/.test(r.stdout + r.stderr), salida: r.stdout + r.stderr };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

// 🔴 Falla con el freno de antes: cualquier comando con la sentencia en mayúsculas y sin un `.sql` frenaba SQL-C2, y
// SQL-C1 sólo dejaba pasar un buscador solo, sin tuberías ni `;`.
test('T1 BuscadorEnUnComandoCompuesto_Pasa', () => {
  for (const c of [
    // el caso real
    `cd /private/tmp/lab && curl -fsSL -A "curl" -o s.go https://example.invalid/s.go; echo "rc=$?"; wc -l s.go; grep -n "func (s \\*Store) migrate\\|${TABLA}\\|RENAME TO\\|journal_mode" s.go | head -60`,
    `grep -rn "${TABLA}" scripts/ | head -20`,
    `cd repo && rg -n "${TABLA}|${BASE}" src | sort | uniq -c`,
    `git grep -n "${BASE}" -- scripts | wc -l`,
  ]) {
    const r = correr(c);
    assert.strictEqual(r.frena, false, `${c}\n${r.salida.slice(0, 300)}`);
  }
});

test('T2 LoQueCorreSql_SigueFrenando', () => {
  for (const c of [
    `sqlcmd -S localhost -Q "${TABLA} clientes"`,
    `sqlcmd -S localhost -Q "${BASE} acmebase_dev"`,
    // lo que encuentra el buscador va a un programa que corre SQL o un shell
    `grep "${TABLA}" migracion.txt | sqlite3 base.db`,
    `grep -h "${TABLA}" a.txt | sh`,
    `grep -l x a.txt | xargs sqlcmd -S localhost -Q "${BASE} acmebase_dev"`,
    // la sentencia fuera del buscador, en otro tramo
    `grep -n x a.go; sqlite3 base.db "${TABLA} t"`,
    `grep -n x a.go && node tools/db.js "${TABLA} t"`,
    // dentro de un heredoc, que el lector del comando saca
    `grep -n x a.go; sqlite3 base.db <<EOF\n${TABLA} t;\nEOF`,
    // un buscador que corre otro programa con su texto
    `git grep -O'sqlite3 base.db "${TABLA} t" #' x | head`,
    `rg --pre 'sh -c' "${TABLA}" . | head`,
    // una sustitución dentro del tramo del buscador
    `grep "$(sqlite3 base.db '${TABLA} t')" a.go | head`,
    // la revisión de Fable: un cliente con opciones o un programa delante, una redirección a archivo, una sustitución
    // sin comillas y una tubería que sale de un bucle o de un grupo
    `grep -h "${TABLA}" dump.txt > q.txt && sudo -u postgres psql -f q.txt`,
    `grep -h "${BASE}" dump.txt > q.txt && timeout -s KILL 30 psql -f q.txt`,
    `grep -h "${TABLA}" dump.txt | nice -n 5 sqlite3 base.db`,
    `Q=$(grep -h "${TABLA}" dump.txt); docker exec pg psql -U app -c "$Q"`,
    `for f in *.txt; do grep -h "${TABLA}" "$f"; done | docker exec -i pg psql`,
    `{ grep -h "${TABLA}" a.txt; cat b.txt; } | docker exec -i pg psql`,
    `grep -h "${TABLA}" dump.txt > q.txt; node tools/run.js q.txt`,
  ]) {
    const r = correr(c);
    assert.strictEqual(r.frena, true, `${c}\n${r.salida.slice(0, 300)}`);
  }
});

// T3 SentenciaConComentarios_SeLeeEnTiempoLineal
// 🔴 Falla con el lector de antes: la expresión de la sentencia anidaba un comentario `/* … */` con repetición, y con
// «drop/*» seguido de muchos «*//*» volvía atrás de forma exponencial (CodeQL js/redos): con 28 repeticiones tardaba
// segundos, y un freno lento deja pasar. Las formas con comentarios se siguen reconociendo igual.
test('T3 SentenciaConComentarios_SeLeeEnTiempoLineal', () => {
  const { onlySearchesSqlText } = require(path.join(ROOT, 'scripts', 'lib', 'sql-text-search.js'));
  for (const n of [28, 2000]) {
    // stable-data: mide cuánto tarda, no compara una fecha
    const t0 = Date.now();
    onlySearchesSqlText(`grep "drop/*${'*//*'.repeat(n)}x" a.sql | head`);
    onlySearchesSqlText(`grep "${'drop/*'.repeat(n)}x */" a.sql | head`);
    onlySearchesSqlText(`grep "drop${'--'.repeat(n)}x" a.sql | head`);
    assert.ok(Date.now() - t0 < 300, `${n} repeticiones: ${Date.now() - t0} ms`);
  }
  // las formas que la sentencia tiene que seguir viendo: comentarios entre las palabras, de bloque y de renglón, y un
  // bloque que termina en un cierre más lejano (los comentarios anidados de PostgreSQL)
  const [d, t] = ['drop', 'table'];
  for (const s of [`${d}/**/${t}`, `${d} /* a */ ${t}`, `${d} -- nota\n${t}`, `${d}\t/* a */ -- b\n ${t}`, `${d} /* a /* b */ c */ ${t}`, `back${d} ${t}`, `${d.toUpperCase()}  ${'DATABASE'}`]) {
    assert.strictEqual(onlySearchesSqlText(`grep -n "${s} x" a.sql | head`), true, JSON.stringify(s));
    assert.strictEqual(onlySearchesSqlText(`grep -n x a.go; sqlite3 b.db "${s} x"`), false, JSON.stringify(s));
  }
  // lo que no es la sentencia: sin separador, una palabra más larga, un comentario sin cerrar
  for (const s of [`${d}${t}`, `${d} ${t}s`, `${d} /* ${t}`, `${d} -- ${t}`, `${d} x ${t}`]) {
    assert.strictEqual(onlySearchesSqlText(`grep -n "${s}" a.sql | head`), false, JSON.stringify(s));
  }
});
