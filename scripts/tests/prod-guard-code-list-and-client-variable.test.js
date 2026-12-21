'use strict';
/**
 * prod-guard-code-list-and-client-var.test.js — dos lecturas del freno de producción que fallaban (T-1845), con las
 * parecidas que no tienen que cambiar.
 *
 *  - Un hueco: en el código de un intérprete, un elemento de la lista de argumentos armado por partes
 *    (`'-'+'S'`, `'-' + f`, `"-" .. "S"`) se leía como dos palabras. La bandera del servidor quedaba partida, el cliente
 *    se conectaba al segundo servidor y el freno juzgaba el primero.
 *  - Un freno de más: el cliente que sale de una variable (`SQLCMD=/opt/…/sqlcmd; $SQLCMD -S localhost,1433 -Q x`)
 *    frenaba con «sqlcmd sin servidor explícito», aunque el servidor está escrito.
 *  - Dos llamadas a un proceso que no se leían: `os.posix_spawn` de python y `execa` de node.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const PROD = 'acme-sql.database.windows.net';

function mundo(t) {
  const c = casaDePrueba('prod-lista-y-cliente');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  for (const d of [path.join(c.home, '.claude', 'shell-snapshots'), path.join(repo, '.git'), path.join(repo, '.tycon')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  const temporal = os.tmpdir();
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, repo };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'lista-y-cliente' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

function todos(m, casos, esperado) {
  const mal = casos.map((cmd) => {
    const r = decide(m, cmd);
    return r.status === esperado ? null : { cmd, ...r };
  }).filter(Boolean);
  assert.deepStrictEqual(mal, [], `tenían que salir ${esperado}`);
}

const nl = (...l) => l.join('\n');
const py = (...l) => nl("python3 - <<'EOF'", 'import subprocess, os', ...l, 'EOF');
const js = (...l) => nl("node - <<'EOF'", ...l, 'EOF');

// ── la bandera armada por partes en una lista ─────────────────────────────────────────────────

test('BanderaArmadaEnLaLista_Frena — el segundo servidor es el que cuenta', (t) => {
  const m = mundo(t);
  todos(m, [
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-'+'S', '${PROD}', '-Q', 'x'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-' + 'S', '${PROD}', '-Q', 'x'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', "-" "S", '${PROD}', '-Q', 'x'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-' + f, '${PROD}', '-Q', 'x'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-S' + '', '${PROD}', '-Q', 'x'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-%s' % 'S', '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', '${PROD},%d' % port, '-Q', 'select 1'])`),
    // el servidor armado por partes también
    py(`subprocess.run(['sqlcmd', '-S', 'acme-sql' + '.database.windows.net', '-Q', 'x'])`),
    js(`require('child_process').execFileSync('sqlcmd', ['-S', 'localhost', '-' + 'S', '${PROD}', '-Q', 'x'])`),
    nl("lua - <<'EOF'", `os.execute(table.concat({'sqlcmd', '-S', 'localhost', '-' .. 'S', '${PROD}'}, ' '))`, 'EOF'),
  ], 2);
});

test('ListaConPartesSumadas_ContraUnServidorLocal_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    py("subprocess.run(['sqlcmd', '-S', 'local' + 'host,1433', '-Q', 'select ' + '1'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost,1433', '-Q', 'x' + 'y'])"),
    py("subprocess.run(['ls', '-l' + 'a', 'build'])"),
    // el puerto que sale de una variable, y lo que empieza opaco, como siempre (revisión de Fable)
    py("subprocess.run(['sqlcmd', '-S', 'localhost,' + str(port), '-Q', 'select 1'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost', '-i', base + '-Schema.sql'])"),
    py("subprocess.run(['sqlcmd', '-S', '127.0.0.1,%d' % port, '-Q', 'select 1'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost', '-i', '%s-Schema.sql' % base])"),
  ], 0);
});

// ── llamadas a un proceso que no se leían ─────────────────────────────────────────────────────

test('PosixSpawnYExeca_Frenan', (t) => {
  const m = mundo(t);
  todos(m, [
    py(`os.posix_spawn('/usr/bin/sqlcmd', ['sqlcmd', '-S', '${PROD}', '-Q', 'x'], os.environ)`),
    py(`os.posix_spawnp('sqlcmd', ['sqlcmd', '-S', '${PROD}', '-Q', 'x'], os.environ)`),
    js("const { execa } = require('execa');", `execa('sqlcmd', ['-S', '${PROD}', '-Q', 'x'])`),
    js("const { execaSync } = require('execa');", `execaSync('sqlcmd', ['-S', '${PROD}', '-Q', 'x'])`),
    js("const { execaCommand } = require('execa');", `execaCommand('sqlcmd -S ${PROD} -Q x')`),
  ], 2);
});

test('PosixSpawnYExeca_ContraUnServidorLocal_Pasan', (t) => {
  const m = mundo(t);
  todos(m, [
    py("os.posix_spawn('/usr/bin/sqlcmd', ['sqlcmd', '-S', 'localhost,1433', '-Q', 'x'], os.environ)"),
    js("const { execa } = require('execa');", "execa('sqlcmd', ['-S', 'localhost,1433', '-Q', 'x'])"),
  ], 0);
});

// ── el cliente que sale de una variable ───────────────────────────────────────────────────────

test('ClienteEnVariable_ConServidorEscrito_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    'SQLCMD=/opt/mssql-tools18/bin/sqlcmd; $SQLCMD -S localhost,1433 -Q x',
    'SQLCMD=/opt/mssql-tools18/bin/sqlcmd; "$SQLCMD" -S localhost,1433 -Q x',
    'SQLCMD=/opt/mssql-tools18/bin/sqlcmd; ${SQLCMD} -S localhost,1433 -Q x',
    'SQLCMD=/opt/mssql-tools18/bin/sqlcmd && $SQLCMD -S localhost,1433 -Q x',
    nl('SQLCMD=/opt/mssql-tools18/bin/sqlcmd', '$SQLCMD -S localhost,1433 -Q x'),
    'export SQLCMD=/opt/mssql-tools18/bin/sqlcmd; $SQLCMD -S localhost,1433 -Q x',
    // un valor que el lector no lee: cuenta lo que el texto le asigna
    'S=$HOME/bin/sqlcmd; $S -S localhost,1433 -Q x',
    'S=$(command -v sqlcmd); $S -S localhost,1433 -Q x',
    'S="$(which sqlcmd)"; "$S" -S localhost,1433 -Q x',
    // la variable con el comando entero, y rutas de SQL Server que no son el cliente (segunda vuelta de Fable)
    'SQL="sqlcmd -S localhost,1433 -U sa -P x"; $SQL -Q "select 1"',
    'COMPOSE="docker compose -f docker/mssql/compose.yml"; $COMPOSE up -d',
    'CONF=/opt/mssql/bin/mssql-conf; sudo $CONF set sqlagent.enabled true',
    'M=/opt/mssql/bin/sqlservr; $M --version',
    // tercera vuelta: una variable sin leer dentro del comando guardado
    'SQL="sqlcmd -S localhost,1433 -U sa -P $SA_PASSWORD -C"; $SQL -Q "select 1"',
  ], 0);
});

test('ClienteEnVariable_SinServidorOContraProduccion_SigueFrenando', (t) => {
  const m = mundo(t);
  todos(m, [
    `SQLCMD=/opt/mssql-tools18/bin/sqlcmd; $SQLCMD -S ${PROD} -Q x`,
    `SQLCMD=/opt/mssql-tools18/bin/sqlcmd; "$SQLCMD" -S ${PROD} -Q x`,
    'SQLCMD=/opt/mssql-tools18/bin/sqlcmd; $SQLCMD -Q x',
    `SQLCMD=/opt/mssql-tools18/bin/sqlcmd; $SQLCMD -S localhost $E-S ${PROD} -Q x`,
    // la revisión de Fable: un valor que el lector no lee, la variable detrás de un envoltorio, la asignación dentro de
    // un if, un valor por defecto, declare, y un uso que no es el programa
    `S=$HOME/bin/sqlcmd; $S -S ${PROD} -Q x`,
    'S=$HOME/bin/sqlcmd; $S -Q x',
    `S=/opt/mssql-tools18/bin/sqlcmd; gtimeout 30 $S -S ${PROD} -Q x`,
    'if [ -x /opt/mssql-tools18/bin/sqlcmd ]; then S=/opt/mssql-tools18/bin/sqlcmd; fi; $S -S "$DB_HOST" -Q x',
    `S=\${SQLCMD:-/opt/mssql-tools18/bin/sqlcmd}; $S -S ${PROD} -Q x`,
    'declare S=/opt/mssql-tools18/bin/sqlcmd; $S -S "$H" -Q x',
    `S=$(command -v sqlcmd); $S -S ${PROD} -Q x`,
    `S="$(which sqlcmd)"; "$S" -S ${PROD} -Q x`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost; bash -c "$S -S ${PROD}"`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; xargs $S -S ${PROD} < f`,
    'S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; echo $S',
    // segunda vuelta de Fable: detrás de sudo, if y xargs; otra forma de usar la variable; el comando entero en ella
    `S=/opt/mssql-tools18/bin/sqlcmd; sudo $S -S localhost $E-S ${PROD} -Q x`,
    `export S=/opt/mssql-tools18/bin/sqlcmd; if $S -S localhost $E-S ${PROD} -Q x; then echo y; fi`,
    `S=/opt/mssql-tools18/bin/sqlcmd; echo "-S ${PROD}" | xargs $S -S localhost -Q x`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; \${S:-x} -S ${PROD} -Q x`,
    `SQL="sqlcmd -S ${PROD}"; $SQL -Q x`,
    'SQL="sqlcmd -U sa"; $SQL -Q x',
    // tercera vuelta: las formas de zsh, y el comando guardado con un pedazo sin leer contra producción
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; \${=S} -S ${PROD} -Q x`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; $=S -S ${PROD} -Q x`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; \${(z)S} -S ${PROD} -Q x`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost,1433 -Q x; \${~S} -S ${PROD} -Q x`,
    `SQL="sqlcmd -S ${PROD} -P $SA_PASSWORD"; $SQL -Q x`,
    // revisor de seguridad: el nombre de la variable usado sin escribirse (indirección, eval)
    `S=sqlcmd; $S -S localhost -Q x; P=S; \${!P} -S ${PROD} -Q y`,
    `S=/opt/mssql-tools18/bin/sqlcmd; $S -S localhost -Q x; P=S; eval "\\\${$P} -S ${PROD}"`,
    // el cliente escrito entero, como siempre
    `sqlcmd -S ${PROD} -Q x`,
    'sqlcmd -Q x',
  ], 2);
});
