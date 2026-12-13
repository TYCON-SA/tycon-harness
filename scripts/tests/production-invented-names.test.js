'use strict';
/**
 * production-invented-names.test.js — los nombres inventados de la convención no cuentan como servidor.
 *
 * Un nombre que no puede llegar a un servidor real (los sufijos reservados `.invalid`, `.example` y `.test`, y los
 * dominios `example.com`, `example.net` y `example.org`) no es una base de producción: el freno lo deja pasar aunque
 * ningún catálogo lo declare. Todo lo demás se juzga igual: un servidor real parecido, uno sin declarar, una variable
 * que no se puede leer y un nombre inventado que un catálogo declara como producción siguen frenados.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const INDEX = require(path.join(ROOT, 'scripts', 'production', 'production-index.js'));
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const PROD = 'acme-sql.database.windows.net';
// un servidor de Azure con más etiquetas delante, armado por partes: el control de publicación lee el texto entero
const AZURE = (delante) => [delante, 'database', 'windows', 'net'].join('.');

function mundo(t, { catalogoRoto = false } = {}) {
  const c = casaDePrueba('prod-inventados');
  t.after(() => c.limpiar());
  const { dir: raiz, home: casa, repos } = c;
  const repo = path.join(repos, 'backend-acme');
  fs.mkdirSync(path.join(casa, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [
      { host: PROD, environment: 'production', keychain: 'tycon-prod-acme' },
      { host: 'prod.example.com', environment: 'production', keychain: 'tycon-prod-acme' },
    ],
  }));
  if (catalogoRoto) {
    // otro repo cuyo catálogo no se lee: lo que declara (quizás un inventado como producción) no se miró
    const roto = path.join(repos, 'otro');
    fs.mkdirSync(path.join(roto, '.git'), { recursive: true });
    fs.mkdirSync(path.join(roto, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(roto, '.tycon', 'production.json'), '{"servers":[{"host":"sql.corp.test","environment":"prod"');
  }
  return { raiz, casa, repos, env: c.env };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'inventados' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0' };
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: r.stderr || '' };
}

const primeras = (s) => s.split('\n').slice(0, 3).join('\n');

test('NombresInventados_Lista — la lista cerrada reconoce cada forma y nada parecido', () => {
  for (const h of ['acme-sql.invalid', 'db.example', 'srv.test', 'example.com', 'db.example.com', 'example.net',
    'a.b.example.net', 'example.org', 'x.example.org']) {
    assert.ok(INDEX.esInventado(h), `inventado: ${h}`);
  }
  for (const h of ['acme-sql.database.windows.net', 'acme-sql', 'myexample.com', 'example.com.evil.net',
    AZURE('acme-sql.example.com'), 'srv.invalid.net', 'srv.testing', AZURE('acme-sql.test'),
    'notexample.org', 'example.co', 'acme-sql.example.io', 'invalid', 'test', 'example', 'acme-db.local', '', null]) {
    assert.ok(!INDEX.esInventado(h), `NO inventado: ${h}`);
  }
});

test('NombresInventados_SinDeclarar_Pasan — cada forma inventada pasa el freno', (t) => {
  const m = mundo(t);
  for (const cmd of [
    'sqlcmd -S acme-sql.invalid -Q "select 1"',
    'sqlcmd -S db.example -Q "select 1"',
    'sqlcmd -S srv.test -Q "select 1"',
    'sqlcmd -S example.com -Q "select 1"',
    'sqlcmd -S db.example.net -Q "select 1"',
    'sqlcmd -S DB.EXAMPLE.ORG. -Q "select 1"',
    'sqlcmd -S tcp:acme-sql.invalid,1433 -Q "select 1"',
    'dotnet ef database update --connection "Server=tcp:acme-sql.invalid,1433;Database=App"',
    'S=acme-sql.invalid; sqlcmd -S "$S" -Q "select 1"',
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${primeras(r.err)}`);
    assert.strictEqual(r.status, 0, `sale limpio: ${cmd}\n${primeras(r.err)}`);
  }
});

test('NombresInventados_LoReal_SigueFrenando — servidores reales parecidos, variables y producción declarada', (t) => {
  const m = mundo(t);
  for (const cmd of [
    'sqlcmd -S acme-sql -Q "select 1"',
    `sqlcmd -S ${PROD} -Q "select 1"`,
    'sqlcmd -S otro.database.windows.net -Q "select 1"',
    'sqlcmd -S myexample.com -Q "select 1"',
    'sqlcmd -S example.com.evil.net -Q "select 1"',
    `sqlcmd -S ${AZURE('acme-sql.example.com')} -Q "select 1"`,
    'sqlcmd -S srv.invalid.net -Q "select 1"',
    'sqlcmd -S srv.testing -Q "select 1"',
    `sqlcmd -S ${AZURE('acme-sql.test')} -Q "select 1"`,
    'sqlcmd -S acme-sql.example.io -Q "select 1"',
    `S=${PROD}; sqlcmd -S "$S" -Q "select 1"`,
    'sqlcmd -S "$SERVIDOR" -Q "select 1"',
    'sqlcmd -S {acme-sql,otro}.invalid -Q "select 1"',
    'sqlcmd -S prod.example.com -Q "select 1"',
    'sqlcmd -S acme-sql.invalid -Q "select 1"; sqlcmd -S otro.database.windows.net -Q "select 1"',
    // lo cortado detrás de la barra o de la coma puede ser otro servidor: el texto tiene que ser el nombre entero
    'sqlcmd -S sql.test\\."acme-sql.net" -Q "select 1"',
    'dotnet ef database update --connection Server=db.example.com\\pany.io',
    `dotnet ef database update --connection "Server=acme-sql.invalid,${PROD};Database=App"`,
    'sqlcmd -S acme-sql.invalid\\SQLEXPRESS -Q "select 1"',
    // los lectores del freno cortan en una comilla, una barra o una sustitución, y lo que sigue llega al cliente
    'dotnet ef database update --connection Server=db.example.com""pany.io',
    'S="sql.test".acme-sql.net; sqlcmd -S $S -Q "select 1"',
    'usql mssql://sql.test\\.acme-sql.net/db -c "select 1"',
    `sqlcmd -S acme-sql.test$(echo ,${PROD}) -Q "select 1"`,
    'sqlcmd -S acme-sql.test`echo .acme-sql.net` -Q "select 1"',
    "sqlcmd -S acme-sql.test$'\\x2e'acme-sql.net -Q \"select 1\"",
    // un nombre inventado no le compra paso al tramo opaco del mismo comando, igual que localhost
    'sqlcmd -S acme-sql.invalid -Q "select 1"; bash -c "$CMD"',
    'sqlcmd -S localhost -Q "select 1"; bash -c "$CMD"',
  ]) {
    const r = decide(m, cmd);
    assert.ok(r.frena, `frena: ${cmd} (status ${r.status})`);
  }
  for (const cmd of [
    'S="sql.test."acme-sql.net; sqlcmd -S $S -Q "select 1"',
    'dotnet ef database update --connection Server=db.example.com.""acme-sql.net',
  ]) {
    const r = decide(m, cmd);
    assert.ok(r.frena, `frena: ${cmd} (status ${r.status})`);
  }
});

test('NombresInventados_CatalogoIlegible — con un catálogo que no se lee, el inventado vuelve a frenar', (t) => {
  const m = mundo(t, { catalogoRoto: true });
  for (const cmd of ['sqlcmd -S acme-sql.invalid -Q "select 1"', 'sqlcmd -S sql.corp.test -Q "select 1"']) {
    const r = decide(m, cmd);
    assert.ok(r.frena, `frena: ${cmd} (status ${r.status})`);
  }
});

test('NombresInventados_LaPuerta — sin el texto del cliente la excepción no vale', () => {
  const vacio = { hosts: {}, errores: [] };
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio).estado, 'desconocido', 'la puerta no pasa el texto');
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio, null).estado, 'desconocido', 'opciones nulas');
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio, { valor: 'acme-sql.invalid', textos: ['-S acme-sql.invalid'] }).estado, 'no-produccion');
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio, { valor: '"tcp:ACME-SQL.invalid,1433"', textos: ['-S "tcp:ACME-SQL.invalid,1433"'] }).estado, 'no-produccion');
  for (const valor of ['acme-sql.invalid\\inst', `acme-sql.invalid,${PROD}`, 'acme-sql.inva"lid"', 'acme-sql.invalid ;x', '']) {
    assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio, { valor }).estado, 'desconocido', `no es el nombre entero: ${valor}`);
  }
  const roto = { hosts: {}, errores: [{ repo: 'otro', motivo: 'no es JSON válido' }] };
  const escrito = (cmd) => INDEX.clasificar('acme-sql.invalid', vacio, { valor: 'acme-sql.invalid', textos: [cmd] }).estado;
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', roto, { valor: 'acme-sql.invalid', textos: ['-S acme-sql.invalid'] }).estado, 'desconocido');
  assert.strictEqual(INDEX.clasificar('acme-sql.invalid', vacio, { valor: 'acme-sql.invalid' }).estado, 'desconocido', 'sin los textos del comando, no');
  for (const cmd of ['-S acme-sql.invalid', '-S "acme-sql.invalid" -Q x', 'Server=tcp:acme-sql.invalid,1433;Database=App',
    'S=acme-sql.invalid; x -S "$S"', '-S ACME-SQL.INVALID.', 'mssql://acme-sql.invalid/db', 'mssql://acme-sql.invalid:1433/db',
    'S="acme-sql.invalid."; x', '-S "acme-sql.invalid,1433" -Q x', '-S acme-sql.invalid,1433;x']) {
    assert.strictEqual(escrito(cmd), 'no-produccion', `escrito entero: ${cmd}`);
  }
  for (const cmd of ['-S acme-sql.invalid""pany.io', '-S acme-sql.invalid\\.otro', '-S acme-sql.invalid$(x)', '-S acme-sql.invalid`x`',
    '-S acme-sql.invalid{,.x}', '-S acme-sql.invalid.x', '-S acme-sql.invalid-x', '-S x-acme-sql.invalid', '-Sacme-sql.invalid',
    '-S acme-sql.invalid "x" -S acme-sql.invalid"x"', '-S acme-sql.invalid,otro', '-S otro',
    // una comilla detrás del punto final o del puerto tiene que cerrar la palabra
    'S="acme-sql.invalid."x', 'Server=acme-sql.invalid.""otro', 'Server=acme-sql.invalid,14""33.otro', '-S "acme-sql.invalid,1433"x',
    // el resto del texto entero, no un pedazo
    '-S acme-sql.invalid,12345678901x',
    // una letra pegada: si el borde de detrás coincidiera siempre, esto pasaría
    '-S acme-sql.invalidx', '-S acme-sql.invalid0']) {
    assert.strictEqual(escrito(cmd), 'desconocido', `no está escrito entero: ${cmd}`);
  }
});

test('NombresInventados_UnSoloLugar — la lista vive en el índice y el freno no la repite', () => {
  const freno = fs.readFileSync(GUARD, 'utf8');
  assert.ok(!/\binvalid\b/.test(freno), 'el freno no nombra el final .invalid: la lista es del índice');
  assert.ok(!/['"`]example\.(?:com|net|org)['"`]|example\\\\?\.\(?(?:com|net|org)/.test(freno), 'el freno no escribe su propia lista de dominios de ejemplo');
  assert.ok(!/esInventado|FINALES_INVENTADOS|DOMINIOS_INVENTADOS/.test(freno), 'el freno no juzga los nombres por su cuenta: usa clasificar');
});
