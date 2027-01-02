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

// ── Donde corre SQL, con el lector común (U1c, 12/12) ───────────────────────────────────────────────────────────────
// Las formas armadas para que este archivo no nombre las sentencias enteras.
const [D, TB, DB] = ['drop', 'table', 'database'];
const regla = (r) => (/BLOCK \[(SQL-C\d)\]/.exec(r.salida) || [])[1] || null;

// T4 LaSentenciaQueLlegaAUnCliente_Frena
// 🔴 Falla con el freno de antes: la regla de borrar una tabla sólo veía la sentencia en mayúsculas y la de borrar una
// base no la veía partida por comillas, y la de la tabla callaba si el comando nombraba un `.sql` en cualquier lado. El
// lector común dice qué programas corren: si uno es un cliente de base y la sentencia está en el comando (sus palabras,
// lo que le llega por la entrada, un heredoc, un archivo escrito antes), frena, en mayúsculas o no.
test('T4 LaSentenciaQueLlegaAUnCliente_Frena', () => {
  for (const [c, esperada] of [
    [`sqlcmd -S localhost -Q "${D} ${TB} clientes"`, 'SQL-C2'],
    [`psql -c '${D} ${TB} t'`, 'SQL-C2'],
    [`mysql -e "Drop /* x */ Table t"`, 'SQL-C2'],
    [`psql app <<EOF\n${D} ${TB} t;\nEOF`, 'SQL-C2'],
    [`echo "${D} ${TB} t" | psql app`, 'SQL-C2'],
    [`psql app <<< "${D} ${TB} t"`, 'SQL-C2'],
    [`printf '${D} ${TB} t;' > /tmp/q.txt && sqlcmd -S localhost -i /tmp/q.txt`, 'SQL-C2'],
    [`sudo -u postgres psql -c "${D} ${TB} t"`, 'SQL-C2'],
    [`docker exec pg psql -c "${D} ${TB} t"`, 'SQL-C2'],
    [`bash -c "psql -c '${D} ${TB} t'"`, 'SQL-C2'],
    // el `.sql` de otra parte del comando no hace de la sentencia una migración
    [`sqlcmd -S localhost -Q "${D.toUpperCase()} ${TB.toUpperCase()} t" -o salida.sql`, 'SQL-C2'],
    // partida por comillas: el shell la junta
    [`psql -c "DR""OP ${TB.toUpperCase()} t"`, 'SQL-C2'],
    [`psql -c "dr""op ${DB} app_dev"`, 'SQL-C1'],
  ]) {
    const r = correr(c);
    assert.strictEqual(regla(r), esperada, `${c}\n${r.salida.slice(0, 300)}`);
  }
});

// T5 SinUnClienteQueLaCorra_SiguePasando
// Lo que pasaba sigue pasando: la sentencia en minúscula escrita a un archivo, en un mensaje de commit o en lo que busca
// un buscador, sin un cliente de base que la corra; o un cliente que corre otra cosa.
test('T5 SinUnClienteQueLaCorra_SiguePasando', () => {
  for (const c of [
    `printf '${D} ${TB} x;\\n' > db/new.sql`,
    `git commit -m "${D} ${TB} viejo en la migración"`,
    `psql -c "select 1"`,
    `echo "la guía de psql: ${D} ${TB} va en una migración"`,
    `grep -rn "${D} ${TB}" docs | head`,
    // la revisión de Fable: una migración que el mismo comando escribe y corre (la excepción del `.sql` de hoy)
    `printf '${D} ${TB} legacy;\\n' > db/migrations/021_drop_legacy.sql && sqlcmd -S localhost -d X_DEV -i db/migrations/021_drop_legacy.sql`,
    `cat > db/m/022.sql <<'EOF'\n${D} ${TB} viejo;\nEOF\npsql app -f db/m/022.sql`,
    `printf '${D} ${TB} legacy;\\n' > "$MIG/021.sql" && sqlcmd -S localhost -i "$MIG/021.sql"`,
  ]) {
    const r = correr(c);
    assert.strictEqual(r.frena, false, `${c}\n${r.salida.slice(0, 300)}`);
  }
});

// ── El vínculo de Oracle (T-2488) ────────────────────────────────────────────────────────────────────────────────────

// T7 BorrarUnVinculoDeOracle_Pasa
// 🔴 Falla con el freno de antes: tomaba el borrado de un vínculo, que es un acceso a otra base y no tiene datos, por el
// de la base entera.
test('T7 BorrarUnVinculoDeOracle_Pasa', () => {
  for (const c of [
    `sqlplus app/x@xe <<< "${BASE} LINK ventas_remotas;"`,
    `echo "${BASE} LINK ventas_remotas;" | docker exec -i oracle sqlplus -s app/x@xe`,
    `sqlplus -s app/x@xe <<EOF\n${BASE} LINK ventas.empresa.example@norte;\nexit\nEOF`,
    `sqlplus -s app/x@xe <<EOF\n${BASE} LINK VENTAS\n/\nEOF`,
    `python3 borrar.py '${BASE} LINK a; ${BASE} LINK b'`,
  ]) {
    const r = correr(c);
    assert.strictEqual(r.frena, false, `${c}\n${r.salida.slice(0, 300)}`);
  }
});

// T8 UnaBaseQueSeLlamaLink_SigueFrenando
// En los otros motores, la misma sentencia sin un segundo nombre borra una base que se llama «link»: con lo que cada uno
// acepta después del nombre, con otra sentencia atrás, con un comentario en el medio o con el nombre en una variable. Y
// con el cliente de otro motor en el comando frena siempre: las palabras sueltas que recibe no forman un vínculo.
test('T8 UnaBaseQueSeLlamaLink_SigueFrenando', () => {
  for (const c of [
    `mysql -e "${BASE} link"`,
    `mysql -e "${BASE} link" ventas`,
    `mysql -e DROP\\ DATABASE\\ link ventas`,
    `psql -c "DR""OP DATABASE link" ventas`,
    `psql -c "${D} ${DB} link with (force)"`,
    `psql -c "DROP /* x */ DATABASE link"`,
    `node db.js "${BASE} LINK a; ${BASE} b"`,
    `node db.js "${BASE} LINK a; ${TABLA} t"`,
    `node db.js "${BASE} link CASCADE"`,
  ]) {
    const r = correr(c);
    assert.strictEqual(regla(r), 'SQL-C1', `${c}\n${r.salida.slice(0, 300)}`);
  }
  const { onlyDropsLinks } = require(path.join(ROOT, 'scripts', 'lib', 'sql-text-search.js'));
  assert.strictEqual(onlyDropsLinks(`node db.js "${BASE} LINK ventas"`), true);
  for (const s of [
    'link', 'link;', 'link, ventas', 'link_viejo', 'link SYNC', 'link FORCE', 'link WITH (FORCE)', 'link END', 'link\nGO',
    'link\nventas', 'link SELECT 1', 'link /* la vieja */', '/* x */ link ventas', 'link /* x */ ventas', 'link -- la vieja',
    'link $OTRA', 'link$OTRA', 'link %s', 'IF EXISTS link', `LINK a; ${BASE} link`, `LINK a; ${TABLA}S t`,
  ]) assert.strictEqual(onlyDropsLinks(`node db.js "${BASE} ${s}"`), false, JSON.stringify(s));
  for (const c of ['node db.js "select 1"', `psql -c "${BASE} LINK ventas"`]) assert.strictEqual(onlyDropsLinks(c), false, c);
});

// T6 ComandoLargoConComillas_LaPreguntaPreviaNoLoDemora
// 🔴 Falla con la primera versión de la pregunta: sacaba las comillas del comando con un reemplazo de bash antes de
// mirar si traía la sentencia, y en el bash de la Mac ese reemplazo crece con el cuadrado del largo: un comando real de
// 9.000 caracteres con comillas tardaba más de un minuto en el freno (la repetición del corpus lo vio). Ahora es una
// expresión que acepta comillas entre las letras.
test('T6 ComandoLargoConComillas_LaPreguntaPreviaNoLoDemora', () => {
  const largo = `${'echo "a b" \'c\' x\\y '.repeat(600)}; echo ${D} it; echo the ${TB}`;
  // stable-data: mide cuánto tarda, no compara una fecha
  const t0 = Date.now();
  const r = correr(largo);
  const ms = Date.now() - t0;
  assert.strictEqual(r.frena, false, r.salida.slice(0, 300));
  assert.ok(ms < 8000, `el freno tardó ${ms} ms con un comando de ${largo.length} caracteres`);
});
