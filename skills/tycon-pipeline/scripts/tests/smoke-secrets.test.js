#!/usr/bin/env node
/**
 * smoke-secrets.test.js — los registros de prueba de humo nunca guardan una contraseña.
 *
 * El riesgo: contraseñas SQL escritas tal cual en `.advisors/dod-runtime/*-smoke-ledger.jsonl`, incluso la de
 * la base de producción. Un tapado que sólo reconozca valores de letras y números deja pasar enteros
 * `SQLCMDPASSWORD='…'` con un símbolo y el `-P` de sqlcmd.
 *
 * Se prueba el módulo (lib/smoke-secrets.js) y su uso por smoke-run.sh. Que el freno de on-pre-commit.js frena con
 * estas formas lo mide el banco de controles (47-secretos-en-la-evidencia.json).
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('node:child_process');

const LIB = path.join(__dirname, '..', 'lib', 'smoke-secrets.js');
const SMOKE_RUN = path.join(__dirname, '..', 'smoke-run.sh');
const s = require(LIB);

// Inventada: lo que se prueba es la forma, no el valor.
const PW = 'Inventada#Pw1!';
// Armados por partes: escritos enteros, el detector de la copia pública (scripts/publishing/detector.js) los lee como
// una clave en una cadena de conexión, que es justamente la forma que se prueba.
const PASSWORD = ['Pass', 'word'].join('');
const PWD_COL = ['p', 'wd'].join('');
const Q = "'";

// [comando, forma que lo atrapa, lo que tiene que quedar a la vista]
const CON_SECRETO = [
  [`SQLCMDPASSWORD=${Q}${PW}${Q} sqlcmd -S srv -Q "select 1"`, 'env-var', `SQLCMDPASSWORD=${Q}***${Q}`],
  [`out=$(SQLCMDPASSWORD="${PW}" sqlcmd -S srv)`, 'env-var', 'SQLCMDPASSWORD="***"'],
  [`env SQLCMDPASSWORD=${PW} sqlcmd -S srv`, 'env-var', 'SQLCMDPASSWORD=***'],
  [`bash -c SQLCMDPASSWORD="${PW}" sqlcmd -S srv`, 'env-var', 'SQLCMDPASSWORD="***"'],
  [`GITHUB_TOKEN=${PW} curl http://x`, 'env-var', 'GITHUB_TOKEN=***'],
  [`CLIENT_SECRET=${PW} node x.js`, 'env-var', 'CLIENT_SECRET=***'],
  [`ACME_PASS=${PW} bash x.sh`, 'env-var', 'ACME_PASS=***'],
  [`sqlcmd -S srv -U sa -P ${Q}${PW}${Q} -Q "select 1"`, 'sqlcmd-P', `-P ${Q}***${Q}`],
  [`sqlcmd -S srv -U sa -P${PW} -Q "select 1"`, 'sqlcmd-P', '-P***'],
  [`sqlcmd.exe -S srv -U sa -P "${PW}"`, 'sqlcmd-P', '-P "***"'],
  [`dotnet run -- "Server=srv;User Id=u;Password=${PW};Encrypt=True"`, 'connection-string', 'Password=***;'],
  [`dotnet run -- "Server=srv;User Id=u;Password=con espacio;Encrypt=True"`, 'connection-string', 'Password=***;'],
  [`node x.js "Data Source=srv;pwd={${PW}};"`, 'connection-string', 'pwd={***}'],
  [`az x "DefaultEndpointsProtocol=https;AccountName=a;AccountKey=abc+/def==;EndpointSuffix=e"`, 'connection-string', 'AccountKey=***;'],
  ['curl -H "Authorization: Bearer abc.def" http://x', 'bearer', 'Authorization: Bearer ***'],
  ['curl "https://a.blob/c/f?sv=2022&sig=AbC%2Bd%3D&se=1"', 'sas-sig', '&sig=***&se=1'],
];

// Mutación: sacar una forma de FORMS (o romper su valor) → su fila sale con el valor a la vista.
for (const [cmd, form, visible] of CON_SECRETO) {
  test(`tapa la forma ${form}: ${visible}`, () => {
    const r = s.redact(cmd);
    assert.ok(r.text.includes(visible), `quedó: ${r.text}`);
    assert.ok(!r.text.includes(PW) && !r.text.includes('con espacio') && !r.text.includes('abc+/def') && !r.text.includes('abc.def') && !r.text.includes('AbC%2B'),
      `el valor no puede quedar: ${r.text}`);
    assert.ok(r.count >= 1);
    assert.deepEqual(s.findLeaks(cmd).map((l) => l.form).filter((f) => f === form), [form], 'el freno ve la forma antes');
    assert.deepEqual(s.findLeaks(r.text), [], 'y no ve nada después de tapar');
  });
}

// Mutación: que isSafeValue no acepte `***` o `$X` → estas filas salen tocadas o como hallazgo.
const LIMPIOS = [
  `SQLCMDPASSWORD=${Q}***${Q} sqlcmd -S srv -P "$DB_PASS" -Q x`,
  'SQLCMDPASSWORD="$DB_PASS" sqlcmd -S srv',
  'SQLCMDPASSWORD=${DB_PASS} sqlcmd -S srv -P ***',
  'TOKEN=$(az account get-access-token) curl -H "Authorization: Bearer $TOKEN" http://x',
  'node x.js "Server=srv;Password=***;"',
  'node x.js "Server=srv;Password=$DB_PASS;"',
  'curl "https://a.blob/c/f?sv=2022&sig=***"',
  'curl -sf http://localhost:5001/api/acciones/pendientes?page=1&pageSize=3',
  'PATH=/usr/bin NODE_ENV=test npm run smoke',
  'sqlcmd -S srv -E -Q "select 1" -p',
];
for (const cmd of LIMPIOS) {
  test(`limpio queda intacto y sin hallazgo: ${cmd.slice(0, 50)}`, () => {
    const r = s.redact(cmd);
    assert.equal(r.text, cmd);
    assert.equal(r.count, 0);
    assert.deepEqual(s.findLeaks(cmd), []);
  });
}

// Mutación: correr el tapado general ANTES de las formas → `$VAL!x` deja la cola de la contraseña a la vista.
test('las formas corren antes que el tapado general: no queda la cola de la contraseña', () => {
  const r = s.redact(`PGPASSWORD=${Q}Ab1234!xyz${Q} psql`);
  assert.equal(r.text, `PGPASSWORD=${Q}***${Q} psql`);
});

// Mutación: que `legacy: false` (TYCON_SMOKE_REDACT=0) apague también las formas de la lista.
test('TYCON_SMOKE_REDACT=0 apaga sólo el tapado general, nunca las formas de la lista', () => {
  const r = s.redact(`SQLCMDPASSWORD=${Q}${PW}${Q} sqlcmd -H "X-Api-Key: abcdefghij0123456789"`, { legacy: false });
  assert.ok(r.text.includes(`SQLCMDPASSWORD=${Q}***${Q}`));
  assert.ok(r.text.includes('abcdefghij0123456789'), 'el tapado general quedó apagado');
});

// Mutación: cortar a 300 sin la guarda → un `**` suelto que el freno lee como un valor.
test('cortar no parte un *** a la mitad', () => {
  const pre = 'x'.repeat(296);
  const out = s.truncate(`${pre}=***;`, 298);
  assert.equal(out, `${pre}=`);
  assert.equal(s.truncate('corto', 300), 'corto');
});

// Mutación: cortar ANTES de tapar → la comilla de cierre queda afuera y la contraseña pasa.
test('el cmd del registro se tapa antes de cortarse', () => {
  const cmd = `${'a'.repeat(280)} SQLCMDPASSWORD=${Q}${PW}${'z'.repeat(40)}${Q} sqlcmd`;
  const r = s.ledgerCmd(cmd);
  assert.ok(r.text.length <= 300);
  assert.ok(!r.text.includes('Inventada'), r.text);
});

// Mutación: unir con espacios a secas → `-P mi clave` y sólo se tapa `mi`.
test('un argumento con blancos se arma entre comillas y se tapa entero', () => {
  assert.equal(s.joinArgs(['sqlcmd', '-P', 'mi clave larga']), `sqlcmd -P ${Q}mi clave larga${Q}`);
  assert.equal(s.joinArgs(['bash', '-c', `X=${Q}a${Q} y`]), `bash -c X=${Q}a${Q} y`, 'el guion de un -c va tal cual');
  assert.equal(s.joinArgs(['curl', '-sf', 'http://x']), 'curl -sf http://x');
  assert.ok(!s.ledgerCmd(s.joinArgs(['sqlcmd', '-S', 'srv', '-P', 'mi clave larga'])).text.includes('clave'));
});

// Mutación: mirar la línea JSON en crudo → `\"` corre el final del valor y aparecen falsos hallazgos o se pierden.
test('findLeaksInContent: lee el registro por sus textos decodificados y da línea y forma, sin el valor', () => {
  const ledger = [
    JSON.stringify({ ts: 't1', story: '9.9', acs: [1], cmd: `SQLCMDPASSWORD="***" sqlcmd -P "$DB_PASS"`, exit: 0 }),
    JSON.stringify({ ts: 't2', story: '9.9', acs: [2], cmd: `sqlcmd -S srv -P "${PW}"`, exit: 0 }),
    '',
  ].join('\n');
  const h = s.findLeaksInContent(ledger);
  assert.deepEqual(h.map((x) => [x.line, x.form]), [[2, 'sqlcmd-P']]);
  assert.ok(!JSON.stringify(h).includes(PW), 'el hallazgo no lleva el valor');
  const md = `# Smoke\n\`Server=srv;Password=${PW};\`\n`;
  assert.deepEqual(s.findLeaksInContent(md).map((x) => [x.line, x.form]), [[2, 'connection-string']]);
});

// Mutación: que isEvidencePath acepte cualquier `.advisors/` o pida la carpeta en la raíz.
test('isEvidencePath: la carpeta de evidencia, en la raíz o en un subproyecto', () => {
  assert.ok(s.isEvidencePath('.advisors/dod-runtime/9.9-smoke-ledger.jsonl'));
  assert.ok(s.isEvidencePath('frontend/.advisors/dod-runtime/9.9-20261004.md'));
  assert.ok(s.isEvidencePath('frontend\\.advisors\\dod-runtime\\x.md'));
  assert.ok(!s.isEvidencePath('.advisors/pipeline-runs/x/findings.json'));
  assert.ok(!s.isEvidencePath('docs/dod-runtime.md'));
});

function correrSmoke(script, args, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-secretos-'));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  const res = spawnSync('bash', [script, evidence, '9.9', '--acs', '1', '--pass-if', 'el comando termina bien', '--', ...args], {
    env: { ...process.env, HOME: home, ...env }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  const entry = JSON.parse(fs.readFileSync(path.join(evidence, '9.9-smoke-ledger.jsonl'), 'utf8').split('\n')[0]);
  return { res, entry, home };
}

// Mutación: volver a `$*` en smoke-run.sh, o no llamar al módulo → la contraseña queda en el registro.
test('smoke-run.sh: el -P de sqlcmd con espacios no llega al registro, ni con TYCON_SMOKE_REDACT=0', () => {
  const { res, entry, home } = correrSmoke(SMOKE_RUN, ['true', 'sqlcmd', '-S', 'srv', '-P', 'mi clave larga', '-Q', 'select 1'],
    { TYCON_SMOKE_REDACT: '0' });
  assert.equal(res.status, 0);
  assert.ok(!entry.cmd.includes('clave'), entry.cmd);
  assert.match(entry.cmd, /-P '\*\*\*'/);
  assert.match(res.stderr, /taparon 1 valor/);
  const espejo = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(espejo, /"repoPath":"[^"]+repo"/, 'el espejo sigue llevando el repo (sin python)');
  fs.rmSync(home, { recursive: true, force: true });
});

// Mutación: usar `|| CMD_SAFE="$CMD_STR"` → sin el módulo, el comando se escribe tal cual.
test('smoke-run.sh: si el tapado no puede correr, el comando NO se escribe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-sin-lib-'));
  const copia = path.join(dir, 'smoke-run.sh');
  fs.copyFileSync(SMOKE_RUN, copia);
  const { res, entry, home } = correrSmoke(copia, ['true', `SQLCMDPASSWORD=${PW}`]);
  assert.equal(res.status, 0, 'el exit es el del comando');
  assert.ok(!entry.cmd.includes(PW));
  assert.match(entry.cmd, /comando no registrado/);
  assert.equal(entry.exit, 0);
  assert.match(res.stderr, /NO se escribe/);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Lo que una versión simple del tapado deja a la vista ──────────────────────────────
// Cada fila es el argv tal como lo recibe smoke-run.sh (el shell ya quitó las comillas y expandió las variables).
// Mutación: volver a citar sólo los argumentos con blancos, o leer el valor como UN tramo → la cola queda detrás de `***`.
const ARGV_CON_SECRETO = [
  [['sqlcmd', '-S', 'srv', '-P', 'Ab;cd9X', '-Q', 'select 1'], 'cd9X'],
  [['sqlcmd', '-P', 'Ab(1)Cd'], '(1)Cd'],
  [['sqlcmd', '-P', "Ab'cd12"], 'cd12'],
  [['sqlcmd', '-P', 'Ab\\cd12'], 'cd12'],
  [['sqlcmd', '-PAb;cd9X'], 'cd9X'],
  [['env', 'SQLCMDPASSWORD=Ab;cd9X', 'sqlcmd'], 'cd9X'],
  [['env', `DB_PASSWORD=a'b "c d`, 'x'], 'c d'],
  [['dotnet', 'run', '--', "Server=srv;User Id=sa;Password=Ab'cd;"], "'cd"],
  [['bash', '-c', 'sqlcmd -S srv -U sa \\\n  -P Secr3tX -Q "select 1"'], 'Secr3tX'],
  [['curl', '-H', "Authorization: Bearer abc'def"], 'def'],
  // Casos límite: un `|` entre comillas antes del -P, `$` y comillas dentro de una cadena de
  // conexión, valores que empiezan como un marcador, y un nombre de configuración que igual dice PASSWORD.
  [['sqlcmd', '-S', 'srv', '-s', '|', '-W', '-P', 'Secr3tX9'], 'Secr3tX9'],
  [['sqlcmd', '-Q', "print 'a && b'", '-P', 'Secr3tX9'], 'Secr3tX9'],
  [['dotnet', 'run', '--', 'Server=srv;User Id=sa;Password=$ecret9X;'], 'ecret9X'],
  [['dotnet', 'run', '--', `Server=srv;${PASSWORD}='Ab;cd9X';`], 'cd9X'],
  [['dotnet', 'run', '--', `Server=srv;${PASSWORD}=(xY9#k2;`], 'xY9#k2'],
  [['dotnet', 'run', '--', `Server=srv;${PASSWORD}=***xY9k2;`], 'xY9k2'],
  [['env', 'DB_PASSWORD_MAX=Secr3tX9', 'x'], 'Secr3tX9'],
  [['dotnet', 'run', '--', "Server=srv;Password=Ab' cd9X;"], 'cd9X'],
  [['sqlcmd', '-v', 'Password=Ab;cd9X'], 'cd9X'],
  // Caso límite: `--opción=NAME=valor` en un solo argumento, y `-eNAME=` pegado.
  [['docker', 'run', '--env=SQLCMDPASSWORD=Ab;cd9X', 'img'], 'cd9X'],
  [['docker', 'build', '--build-arg=DB_PASSWORD=Ab;cd9X', '.'], 'cd9X'],
  [['docker', 'run', '-eSQLCMDPASSWORD=Ab;cd9X', 'img'], 'cd9X'],
];
for (const [argv, cola] of ARGV_CON_SECRETO) {
  test(`argv con símbolo: no queda «${cola}»`, () => {
    const out = s.ledgerCmdFromArgs(argv).text;
    assert.ok(!out.includes(cola), out);
    assert.deepEqual(s.findLeaks(out), [], 'y el freno no ve nada después');
  });
}

// Mutación: volver a tratar como variable todo valor que empieza con `$` → la contraseña `$ecret9X` pasa entera.
test('un $ que el shell ya expandió es parte de la contraseña, no una variable', () => {
  assert.equal(s.ledgerCmdFromArgs(['sqlcmd', '-P', '$ecret9X']).text, `sqlcmd -P ${Q}***${Q}`);
  assert.equal(s.ledgerCmdFromArgs(['env', 'SQLCMDPASSWORD=$ecret9X', 'x']).text, `env SQLCMDPASSWORD=${Q}***${Q} x`);
  assert.ok(!s.isSafeValue(`${Q}$ecret${Q}`), 'entre comillas simples, `$` es literal');
  assert.ok(s.isSafeValue('"$DB_PASS"'), 'entre comillas dobles, es una variable');
});

// Mutación: sacar los marcadores de documentación, el sufijo de configuración o el corte en `&&` → el freno frena sin secreto.
const SIN_SECRETO_PARA_EL_FRENO = [
  'El header es `Authorization: Bearer <token>`.',
  'curl -H "Authorization: Bearer ..." http://localhost:5001/api/x',
  'Se probó con TOKEN_TTL=60 y PASSWORD_MIN_LENGTH=8.',
  'env MAX_TOKENS=50 node scripts/smoke.js',
  `sqlcmd -Q "SELECT COUNT(*) FROM Usuarios WHERE ${PWD_COL} = NULL"`,
  'sqlcmd -S srv -E -Q "x" && git -P log',
  'PASSWORD_MAX_AGE=90 node smoke.js',
  'DB_PASSWORD_FILE=/run/secrets/db node smoke.js',
];
for (const linea of SIN_SECRETO_PARA_EL_FRENO) {
  test(`sin secreto, el freno no ve nada: ${linea.slice(0, 50)}`, () => {
    assert.deepEqual(s.findLeaks(linea), []);
  });
}

// Caso límite: el `-P` de sqlcmd con muchos tramos entre comillas y sin `-P` tarda minutos
// (retroceso exponencial), y un freno pasado de tiempo deja pasar el commit.
// Mutación: volver a aceptar comillas en el carácter suelto de esa regla → esta prueba no termina en 2 s.
test('el -P de sqlcmd no se cuelga con muchos tramos entre comillas', () => {
  const valores = Array.from({ length: 30 }, (_, i) => `'v${i}'`).join(',');
  const linea = `sqlcmd -S srv -E -Q "INSERT INTO T VALUES (${valores})" && echo fin`;
  const t0 = Date.now();
  assert.deepEqual(s.findLeaks(linea), []);
  s.ledgerCmdFromArgs(['sqlcmd', '-S', 'srv', '-E', '-Q', `INSERT INTO T VALUES (${valores})`]);
  s.findLeaksInContent(JSON.stringify({ cmd: linea }));
  assert.ok(Date.now() - t0 < 2000, `tardó ${Date.now() - t0} ms`);
});

// Mutación: reconocer sólo `-c` exacto → el guion de `bash -lc` se toma como argumento literal y se pierde.
test('el guion de bash -lc va tal cual, y se tapa como texto', () => {
  const out = s.ledgerCmdFromArgs(['bash', '-lc', 'X=1 sqlcmd -S srv -P Secr3tX9 -Q "select 1"']).text;
  assert.ok(out.includes('X=1 sqlcmd -S srv -P *** -Q'), out);
});

// ── La expectativa y la salida de un humo pasan por el MISMO tapado ─────────────────────────────────

// Mutación: guardar la salida entera, o recortar sólo por el principio → el archivo pasa de 8 KB o pierde el final.
test('la salida se recorta a 8 KB con las primeras y las últimas líneas y la marca en el medio', () => {
  const texto = Array.from({ length: 5000 }, (_, i) => `linea ${i}`).join('\n');
  const out = s.recortarSalida(texto);
  assert.ok(Buffer.byteLength(out) <= s.SALIDA_MAX_BYTES, `${Buffer.byteLength(out)} bytes`);
  assert.match(out, /^linea 0\n/);
  assert.match(out, /\nlinea 4999$/);
  assert.match(out, /\[… \d+ líneas omitidas …\]/);
  assert.equal(s.recortarSalida('corta\n'), 'corta\n', 'una salida dentro del tope queda igual');
});

// Mutación: cortar la línea larga sin tope → una sola línea de 1 MB entra entera.
// Mutación: leer la cola sólo de lo que queda después de la ventana de la cabeza → una salida apenas pasada del tope se
// guarda sin sus últimas líneas.
test('de cualquier largo pasado del tope quedan las primeras y las últimas líneas', () => {
  for (let n = 280; n <= 1000; n += 9) {
    const lineas = Array.from({ length: n }, (_, i) => `renglon ${String(i).padStart(4, '0')} ${'x'.repeat(17)}`);
    const texto = lineas.join('\n');
    assert.ok(Buffer.byteLength(texto) > s.SALIDA_MAX_BYTES);
    const out = s.salidaParaGuardar(Buffer.from(texto)).text.split('\n');
    const marca = out.findIndex((l) => l.startsWith('[… '));
    const cola = out.length - marca - 1;
    assert.ok(marca > 100 && cola > 100, `con ${n} líneas quedaron ${marca} del principio y ${cola} del final`);
    assert.deepEqual([...out.slice(0, marca), ...out.slice(marca + 1)], [...lineas.slice(0, marca), ...lineas.slice(-cola)]);
    assert.equal(out[marca], `[… ${n - marca - cola} líneas omitidas …]`);
  }
});

test('una sola línea enorme también queda dentro del tope', () => {
  const out = s.salidaParaGuardar(Buffer.from('x'.repeat(1024 * 1024))).text;
  assert.ok(Buffer.byteLength(out) <= s.SALIDA_MAX_BYTES, `${Buffer.byteLength(out)} bytes`);
  const conFin = s.salidaParaGuardar(Buffer.from(`${'x'.repeat(1024 * 1024)}\nfin`)).text;
  assert.match(conFin, /^x{1000,} \[… línea recortada …\]\n(?:[\s\S]*\n)?fin(?:\n|$)/);
  assert.ok(Buffer.byteLength(conFin) <= s.SALIDA_MAX_BYTES);
});

// Mutación: guardar la salida sin pasar por `redact` → la contraseña queda en el archivo que viaja por git.
test('la salida guardada se tapa con las formas de la lista', () => {
  const out = s.salidaParaGuardar(Buffer.from(`Server=acme;${PASSWORD}=${PW};\nlisto\n`)).text;
  assert.ok(!out.includes(PW), out);
  assert.ok(out.includes(`${PASSWORD}=***`), out);
});

// Mutación: decodificar con `latin1` o tirar los bytes inválidos → el sha deja de ser el del texto guardado.
test('bytes que no son texto se guardan como texto con reemplazo', () => {
  const out = s.salidaParaGuardar(Buffer.from([0xff, 0xfe, 0x41, 0x0a])).text;
  assert.equal(out, '��A\n');
});

// Mutación: no tapar `--pass-if` → la credencial que alguien escribió en la expectativa llega al registro.
test('la expectativa se tapa y se corta', () => {
  assert.equal(s.expectativaParaGuardar(`conecta con ${PASSWORD}=${PW}`).text, `conecta con ${PASSWORD}=***`);
  assert.ok(s.expectativaParaGuardar('x'.repeat(5000)).text.length <= 1000);
});

// Mutación: escribir la salida aunque la carpeta no se pueda crear (o dejar el sha) → la matriz contaría un archivo que
// no existe; o no escribirla con apertura exclusiva → dos humos del mismo segundo se pisan.
test('ledgerExtras: escribe la salida con su sha, y con la carpeta bloqueada deja output: null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-extras-'));
  const tmp = path.join(dir, 'salida.tmp');
  fs.writeFileSync(tmp, 'HTTP 200\n');
  const a = s.ledgerExtras({ pasaSi: 'responde 200', salidaTmp: tmp, evidenceDir: dir, key: '9.9', ts: '2026-10-15T21:45:00Z' });
  const b = s.ledgerExtras({ pasaSi: 'responde 200', salidaTmp: tmp, evidenceDir: dir, key: '9.9', ts: '2026-10-15T21:45:00Z' });
  assert.match(a.ledger.output, /^9\.9-smoke-outputs\/20261015T214500Z-[0-9a-f]{6}\.txt$/);
  assert.notEqual(a.ledger.output, b.ledger.output, 'el mismo segundo no pisa');
  assert.equal(a.mirror.output_sha, a.ledger.output_sha);
  assert.equal(a.mirror.pass_if_sha, require('crypto').createHash('sha256').update('responde 200').digest('hex'));
  fs.writeFileSync(path.join(dir, '9.8-smoke-outputs'), '');
  const c = s.ledgerExtras({ pasaSi: 'x', salidaTmp: tmp, evidenceDir: dir, key: '9.8', ts: '2026-10-15T21:45:00Z' });
  assert.equal(c.ledger.output, null);
  assert.equal(c.mirror.output_sha, undefined);
  assert.equal(s.fragmento({ a: 1, b: 'x' }), ',"a":1,"b":"x"');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Casos límite ───────────────────────────────────────────────────

// Mutación: tapar la expectativa o la salida en modo guion (sin `literal`) → un valor que empieza con `$` se toma por
// una variable y la contraseña queda tal cual. Son textos ya resueltos, como los argumentos de `cmd`.
test('una contraseña que empieza con $ se tapa en la expectativa y en la salida', () => {
  const pw = '$' + 'ecret9X';
  assert.ok(!s.expectativaParaGuardar(`conecta con ${PASSWORD}=${pw}`).text.includes(pw));
  const out = s.salidaParaGuardar(Buffer.from(`${PASSWORD}=${pw}\nDB_PASSWORD=${pw}\n`)).text;
  assert.ok(!out.includes(pw), out);
});

// Mutación: sacar la red final por línea → una línea JSON con `\n` justo antes de la forma pasa el tapado (en crudo ve
// una `n` delante) y el freno del commit, que decodifica el JSON, la frena.
test('la salida guardada no deja nada que el freno del commit vea como secreto', () => {
  const linea = JSON.stringify({ log: `inicio\n${PASSWORD}=${PW};\nfin` });
  const out = s.salidaParaGuardar(Buffer.from(`${linea}\nlisto\n`)).text;
  assert.deepEqual(s.findLeaksInContent(out), [], out);
  assert.ok(!out.includes(PW), out);
});

// Mutación: guardar los `\r\n` tal cual → git los reescribe al hacer checkout y la matriz da la salida por editada.
test('la salida se guarda con finales de línea \\n', () => {
  assert.equal(s.salidaParaGuardar(Buffer.from('HTTP/1.1 200 OK\r\nx: 1\r\n')).text, 'HTTP/1.1 200 OK\nx: 1\n');
});

// Mutación: recortar ANTES de tapar → si el corte cae entre `sqlcmd … \` y su `-P '<clave>'`, la cola guarda la línea
// del -P sin su sqlcmd y nadie la reconoce. Se prueba en todos los puntos de corte de la zona.
test('recortar no parte una credencial de dos líneas', () => {
  const relleno = (n) => Array.from({ length: n }, (_, i) => `relleno ${String(i).padStart(4, '0')} ${'x'.repeat(24)}`);
  for (let i = 80; i <= 330; i += 3) {
    const lineas = relleno(400);
    lineas.splice(i, 0, 'sqlcmd -S acme -U sa \\', `  -P '${PW}' -Q "select 1"`);
    const out = s.salidaParaGuardar(Buffer.from(lineas.join('\n'))).text;
    assert.ok(!out.includes(PW), `con el par en la línea ${i} la contraseña quedó: ${out.slice(0, 200)}`);
  }
});

// Mutación: ventanas que se pisan con 400 líneas esconden el caso en que son disjuntas → con 5.000 líneas, el par en
// las dos puntas del corte.
test('recortar no parte una credencial de dos líneas en una salida larga', () => {
  const relleno = Array.from({ length: 5000 }, (_, i) => `relleno ${String(i).padStart(4, '0')} ${'x'.repeat(24)}`);
  for (const i of [...Array.from({ length: 25 }, (_, k) => 85 + k), ...Array.from({ length: 25 }, (_, k) => 4880 + k)]) {
    const lineas = relleno.slice();
    lineas.splice(i, 0, 'sqlcmd -S acme -U sa \\', `  -P '${PW}' -Q "select 1"`);
    const out = s.salidaParaGuardar(Buffer.from(lineas.join('\n'))).text;
    assert.ok(!out.includes(PW), `con el par en la línea ${i} la contraseña quedó`);
  }
});

// Mutación: cortar sin mirar si parte un `***` → queda un `**` suelto que el freno del commit lee como un valor.
test('cortar no deja un *** partido', () => {
  assert.equal(s.cortaSinPartirMascara('aaa***bbb', 4), 'aaa');
  assert.equal(s.cortaSinPartirMascara('aaa***bbb', 6), 'aaa***');
  assert.equal(s.cortaSinPartirMascara('corto', 100), 'corto');
});

// Mutación: sacar el tope final → el tapado general alarga los valores cortos (`a:bcde` → `$USUARIO:$VAL`) y una salida
// que entraba justa queda pasada de 8 KB.
test('el tapado que alarga los valores no deja la salida pasada del tope', () => {
  const linea = 'curl -u a:bcde http://x';
  const n = Math.floor((s.SALIDA_MAX_BYTES - 10) / (linea.length + 1));
  const texto = Array.from({ length: n }, () => linea).join('\n');
  assert.ok(Buffer.byteLength(texto) <= s.SALIDA_MAX_BYTES, 'la entrada entra justa');
  const out = s.salidaParaGuardar(Buffer.from(texto)).text;
  assert.ok(Buffer.byteLength(out) <= s.SALIDA_MAX_BYTES, `${Buffer.byteLength(out)} bytes`);
  assert.ok(!out.includes('a:bcde'));
});

// Mutación: cortar una línea larga antes de taparla → un token partido queda más corto que lo que reconoce el tapado.
test('una línea larga no deja un pedazo de token sin tapar', () => {
  for (let pos = 3880; pos <= 4060; pos += 11) {
    const json = `{"datos":"${'d'.repeat(pos)}","token":"Zq9Xw7${'k'.repeat(30)}","mas":"${'m'.repeat(20000)}"}`;
    const out = s.salidaParaGuardar(Buffer.from(json + '\nfin\n')).text;
    assert.ok(!out.includes('Zq9'), `con el token en ${pos} quedó un pedazo`);
    assert.ok(Buffer.byteLength(out) <= s.SALIDA_MAX_BYTES);
  }
});

// ── La lista de formas de clave y el volcado de las variables ──────────────────────────────────────
// Claves de juguete, armadas por partes en el momento: ninguna se escribe entera ni sale de la máquina que corre.
const azar = (n) => require('crypto').randomBytes(64).toString('hex').slice(0, n);
const FORMA = 'gh' + 'p_' + azar(36);
const SIN_FORMA = azar(40);
// un renglón de llave mezcla mayúsculas y minúsculas; `aB` lo asegura cualquiera sea el azar
const renglon = (n) => ('aB' + require('crypto').randomBytes(64).toString('base64').replace(/[+/=]/g, 'x')).slice(0, n);
const LLAVE = [renglon(64), renglon(64), renglon(12)];
const PEM = [`-----BEGIN ${'PRIVATE'} KEY-----`, ...LLAVE, `-----END ${'PRIVATE'} KEY-----`].join('\n');
const JUGUETE = {
  X: FORMA,
  SESION: `eyJ${azar(20)}.eyJ${azar(20)}.${azar(43)}`,
  DEMO_TOKEN: SIN_FORMA, DEMO_PAT: azar(40), OTRO_PAT_DEMO: azar(52), DEMOPAT: azar(44),
  DEMO_KEY: azar(32), DB_PASSWORD: `con espacio ${azar(8)}`, Correo__ClientSecret: `Zz9#${azar(12)}`,
  Db__Password: `${azar(9)} con espacio ${azar(8)}`, Jwt__Key: azar(32), SecretKey: azar(32),
  BASE_URL: `postgres://u:${azar(12)}@h/db`, OTRA_URL: `postgres://u:ab@${azar(12)}@h/db`, CERTIFICADO: PEM,
};
const LIMPIAS = { NODE_COMPAT: 'modo-anterior', TOKEN_TTL: '3600', APP_URL: 'http://localhost:5001/api', ESTADO: 'verde', PATHEXT_DEMO: '.exe;.cmd', LOGIN_TOKEN_URL: 'https://demo/login' };
const PARTES = Object.entries(JUGUETE).flatMap(([k, v]) => {
  if (v === PEM) return LLAVE.map((l) => [k, l]);
  if (k === 'SESION') return v.split('.').map((l) => [k, l]);
  if (k.endsWith('_URL')) return [[k, v.slice(-17, -5)]];
  return [[k, v], [k, v.slice(-8)]];
});
const aLaVista = (texto) => [...new Set(PARTES.filter(([, p]) => texto.includes(p)).map(([k]) => k))];

/** De la máquina, sólo lo que hace falta para arrancar un programa. */
const entornoBase = () => Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

/** Corre smoke-run.sh con un entorno armado acá (nunca el de la máquina): `{ res, entry, salida, espejo }`. */
function correrConEntorno(args, entorno, pasaSi = 'el comando termina bien') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-entorno-'));
  try {
    const repo = path.join(home, 'repo');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const evidence = path.join(repo, '.advisors', 'dod-runtime');
    const res = spawnSync('bash', [SMOKE_RUN, evidence, '9.9', '--acs', '1', '--pass-if', pasaSi, '--fail-if', `sale DEMO_PAT=${JUGUETE.DEMO_PAT}`, '--', ...args],
      { env: { ...entornoBase(), HOME: home, USERPROFILE: home, ...entorno }, cwd: repo, encoding: 'utf8' });
    const linea = fs.readFileSync(path.join(evidence, '9.9-smoke-ledger.jsonl'), 'utf8').split('\n')[0];
    const entry = JSON.parse(linea);
    const espejo = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
    return { res, linea, entry, espejo, salida: entry.output ? fs.readFileSync(path.join(evidence, entry.output), 'utf8') : '' };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

const deNode = (codigo) => [process.execPath, '-e', codigo];
const VOLCADOS = [
  ['env', ['env']],
  ['declare -x', ['bash', '-c', 'export -p']],
  ['JSON con sangría', deNode('console.log(JSON.stringify(process.env, null, 2))')],
  ['JSON en un renglón', deNode('console.log(JSON.stringify(process.env))')],
  ['el objeto de Node', deNode('console.log(process.env)')],
  ['clave: valor', deNode(String.raw`for (const [k, v] of Object.entries(process.env)) console.log(k + ': ' + (/\s/.test(v) ? JSON.stringify(v) : v))`)],
  ['tabla de PowerShell', deNode(String.raw`console.log('Name'.padEnd(30) + ' Value\n----'.padEnd(37) + '-----'); for (const [k, v] of Object.entries(process.env)) console.log(k.padEnd(30) + ' ' + v)`)],
];

// Mutación: sacar una de las formas del volcado (REDACT_ONLY), la llave privada o la lista de formas → su variable
// aparece en `aLaVista`; o tapar por cualquier nombre → falta un valor de LIMPIAS.
for (const [nombre, comando] of VOLCADOS) {
  test(`volcado de las variables (${nombre}): se tapan las claves y queda lo demás`, () => {
    const r = spawnSync(comando[0], comando.slice(1), { env: { ...entornoBase(), ...JUGUETE, ...LIMPIAS } });
    assert.equal(r.status, 0, String(r.stderr));
    assert.equal(aLaVista(String(r.stdout)).length, Object.keys(JUGUETE).length, 'el volcado trae todas las claves de juguete');
    const salida = s.salidaParaGuardar(r.stdout).text;
    assert.deepEqual(aLaVista(salida), []);
    assert.equal(salida.split('\n').length, String(r.stdout).split('\n').length, 'el tapado no cambia cuántos renglones hay');
    for (const [k, v] of Object.entries(LIMPIAS)) assert.ok(salida.includes(v), `${k} se tapó de más:\n${salida}`);
    assert.deepEqual(s.findLeaksInContent(salida), []);
  });
}

// Mutación: que smoke-run.sh guarde la salida sin pasarla por el módulo → el archivo trae las claves.
test('smoke-run.sh: un volcado de las variables se guarda tapado, con la huella de lo guardado', () => {
  const { res, linea, espejo, salida, entry } = correrConEntorno(['bash', '-c', 'export -p'], { ...JUGUETE, ...LIMPIAS });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(salida.includes(LIMPIAS.APP_URL), salida);
  assert.deepEqual(aLaVista(salida + linea + espejo), []);
  assert.equal(entry.output_sha, require('crypto').createHash('sha256').update(salida).digest('hex'));
});

// Mutación: tapar sólo la salida → la clave queda en el comando, en lo esperado o en el motivo de un «NO MEDIDO».
test('el comando, lo esperado y el motivo de un «NO MEDIDO» pasan por el mismo tapado', () => {
  const cmd = correrConEntorno(['true', ...Object.entries(JUGUETE).map(([k, v]) => `${k}=${v}`)], {}, `sale X=${FORMA} y DEMO_PAT=${JUGUETE.DEMO_PAT}`);
  assert.deepEqual(aLaVista(cmd.linea + cmd.espejo), []);
  assert.equal(cmd.entry.pass_if, 'sale X=*** y DEMO_PAT=***');
  assert.equal(cmd.entry.fail_if, 'sale DEMO_PAT=***');
  // con el tapado general apagado, las formas siguen y lo que sólo tapa el general queda como salió
  const nm = correrConEntorno(['bash', '-c', 'echo "⏭ demo: NO MEDIDO — sin servidor, X=$X DEMO_PAT=$DEMO_PAT x-api-key: valor-bajo-prueba"'], { ...JUGUETE, TYCON_SMOKE_REDACT: '0' });
  assert.equal(nm.res.status, 77);
  assert.deepEqual(aLaVista(nm.linea.replace(/"cmd":"[^"]*"/, '') + nm.espejo), []);
  assert.equal(nm.entry.not_measured, 'sin servidor, X=*** DEMO_PAT=*** x-api-key: valor-bajo-prueba');
});

// Mutación: tapar lo esperado y la salida con dos funciones distintas → dejan de coincidir.
test('lo esperado y lo que salió se tapan igual', () => {
  for (const t of [`X=${FORMA}`, `declare -x DEMO_PAT="${SIN_FORMA}"`, `"DEMO_PAT": "${SIN_FORMA}"`, `clave ${FORMA} vigente`, `DEMO_TOKEN=${SIN_FORMA}`,
    `DB_PASSWORD: ${SIN_FORMA} con ${SIN_FORMA}`, `Db__Password=${SIN_FORMA} con ${SIN_FORMA}`, `"Correo__ClientSecret": "ab ${SIN_FORMA}"`, `postgres://u:abc?${SIN_FORMA}@h/db`,
    `{\\"DEMO_PAT\\": \\"${SIN_FORMA}\\", \\"n\\": 1}`, `DEMOAPIKEY=${SIN_FORMA}`, `DB_PASSWORD: abcdef,x}${SIN_FORMA}`,
    `{"name":"DB_PASSWORD","value":"${SIN_FORMA}"}`, `{\n  "name": "DEMO_PAT",\n  "slotSetting": false,\n  "value": "${SIN_FORMA}"\n}`,
    // lo que un nombre, un valor o una URL pueden traer de más
    ...['AWSSecretKey', 'JWTSigningKey', 'OpenAIKey', 'GHPat', 'E2E_KEY', 'K8SPAT', 'SIGNINGKEY', 'DB_PASS'].flatMap((n) => [`${n}=${SIN_FORMA}`, `${n}: ${SIN_FORMA}`, `{"${n}":"${SIN_FORMA}"}`]),
    ...[',', ' ', '}'].map((c) => `{"log":"{\\"DB_PASSWORD\\": \\"abcdefgh${c}${SIN_FORMA}\\"}"}`),
    `            "Db__Password=abc ${SIN_FORMA}",`, `Jwt__Key='abc'\\''${SIN_FORMA}'`,
    `- name: DEMO_PAT\n  value: ${SIN_FORMA}`, `{"name":"DEMO_PAT","type":"Custom","value":"${SIN_FORMA}"}`,
    `postgres://u:2024?${SIN_FORMA}@h/db`, `postgres://u:2024?${SIN_FORMA}=@h/db`, `smtp://yo@example.com:${SIN_FORMA}@h:25`, `postgres://u:ab'${SIN_FORMA}@h/db`,
    `Name     Value\n----     -----\nDEMO_PAT ${SIN_FORMA}`, `Name     Value\n----     -----\nDEMO_SERVICIO… ${SIN_FORMA}`, `Name     Value\n----     -----\nDEMO_SERVICIO... ${SIN_FORMA}`,
    // los mismos volcados en Ruby, PHP, CSV, la lista de PowerShell y las tablas de Azure
    `{"DEMO_PAT"=>"${SIN_FORMA}", "HOME"=>"/root"}`, `  'DEMO_PAT' => '${SIN_FORMA}',`, `    [DB_PASSWORD] => ab cd ${SIN_FORMA}`,
    `"Name","Value"\n"DB_PASSWORD","ab ""cd"" ${SIN_FORMA}"`, `{"Key": "DEMO_PAT",\n "Value": "${SIN_FORMA}", "Name": "DEMO_PAT"}`,
    ...['Name ', 'Key  '].map((c) => `${c} : DB_PASSWORD\nValue : ab cd\n        ${SIN_FORMA}\n\nName  : HOME`),
    ...['  False          V', '  V  False', '\tFalse\tV', '\tV'].map((c) => `DB_PASSWORD${c.replace('V', SIN_FORMA)}`),
    ...['GPG_PASSPHRASE', 'clientSecretValue'].flatMap((n) => [`${n}=${SIN_FORMA}`, `{"${n}":"${SIN_FORMA}"}`])]) {
    const esperado = s.expectativaParaGuardar(t).text;
    assert.ok(!esperado.includes(SIN_FORMA) && !esperado.includes(FORMA), esperado);
    assert.equal(s.salidaParaGuardar(Buffer.from(t)).text, esperado);
  }
  assert.equal(s.redact(`DEMOAPIKEY=${SIN_FORMA}`, { legacy: false }).text, 'DEMOAPIKEY=***', 'sin la ayuda del tapado general');
});

// Mutación: descartar todo valor numérico sin mirar el nombre → la contraseña de sólo números queda a la vista.
test('una contraseña de sólo números se tapa en cada manera de volcarla', () => {
  const numero = String(require('crypto').randomInt(1e9, 1e10));
  for (const n of ['DB_PASS', 'DB_PASSWORD', 'Correo__ClientSecret']) {
    for (const t of [`"${n}": "${numero}"`, `  ${n}: '${numero}',`, `{"name":"${n}","value":"${numero}"}`, `- name: ${n}\n  value: "${numero}"`,
      `"${n}=${numero}"`, `${n}=${numero}`, `Name     Value\n----     -----\n${n} ${numero}`]) {
      for (const legacy of [true, false]) assert.ok(!s.salidaParaGuardar(Buffer.from(t), { legacy }).text.includes(numero), `${t} quedó a la vista`);
    }
  }
});

// Mutación: sumar las formas del volcado a FORMS → el freno del commit frenaría por ellas, y esto sólo tapa.
test('las formas del volcado sólo tapan: el freno del commit no las mira', () => {
  assert.deepEqual(s.findLeaks(`DEMO_PAT=${SIN_FORMA} X=${FORMA} DEMO_KEY=${SIN_FORMA}\n"DEMO_PAT": "${SIN_FORMA}"\n${PEM}\n${JUGUETE.OTRA_URL}\n`
    + `Db__Password=${SIN_FORMA} con ${SIN_FORMA}\nDB_PASSWORD: ${SIN_FORMA} con blancos\nDEMO_TOKEN   ${SIN_FORMA}\n{"name":"DEMO_PAT","value":"${SIN_FORMA}"}`), []);
});

// Mutación: buscar el título de la tabla en cada ventana del recorte y no en la salida entera → la cola lo pierde.
test('en una tabla de variables larga, la clave con blancos de la cola también se tapa', () => {
  const filas = Array.from({ length: 900 }, (_, i) => `VARIABLE_${i}`.padEnd(30) + ' valor comun');
  const tabla = ['Name'.padEnd(30) + ' Value', '----'.padEnd(30) + ' -----', ...filas, 'Z_PASSWORD'.padEnd(30) + ` ab cd ${SIN_FORMA}`, ''].join('\n');
  const out = s.salidaParaGuardar(Buffer.from(tabla)).text;
  assert.ok(out.endsWith(`${'Z_PASSWORD'.padEnd(30)} ***\n`), out.slice(-200));
  assert.ok(out.includes('valor comun'));
});

// Mutación: aflojar un nombre o un valor de las formas del volcado → una de estas líneas de evidencia cambia.
test('la evidencia común queda como salió', () => {
  const lineas = [
    'PASS  src/login.test.ts', 'PASS: el login responde 200', '# pass 12', 'pass=12 fail=0', 'Token  Descripcion',
    'HTTP/1.1 200 OK', 'GET http://localhost:5001/api/acciones?page=1&pageSize=3 → 200',
    '{"tokenType":"Bearer","tokenValid":true,"expiresIn":3600}', '{"errors":{"Password":"La clave es obligatoria"}}',
    '{"hasToken":false,"key":"accion-pendiente-de-firma","compat":"modo-anterior"}', 'NODE_COMPAT=modo-anterior', 'DEMO_PAT=',
    'DEMO_PAT=***','PRIMARY KEY (Id)', 'cacheKey=lista', 'DEMO_TOKEN   falta', 'risk-assessment-de-la-historia',
    'correo a persona@example.com: enviado', 'https://demo.com/a:b/c@d', 'http://localhost:5001?para=a@example.com',
    'RESET_PASSWORD   200 OK en 35 ms', 'Path  : C:/x\nname value\nRESET_PASSWORD   200 OK en 35 ms','DEMO_TOKEN: falta en el servidor', 'DEMO_KEY=lista-corta', '"clientSecret": "falta"',
    'TESTS_PASS: login-responde', 'http://localhost:5001;Contacto=a@example.com', 'url=http://localhost:5001,email=qa@example.com listo',
    'http://localhost:4200#?para=a@example.com', 'http://[::1]:5001?para=a@example.com', "{'url':'http://localhost:80','correo':'a@example.com'}",
    'GET /a?demoSecret=abc&estado=listo&pagina=2','{"storyKey":"9-4-titulo-de-la-historia"}',
    'const f = token => buscarUsuario(token)', '"Token","Descripcion"', '"DEMO_PASS": 12', '"TESTS_PASS": 1234567', 'Name  : login\nValue : correcto', '[PASS] => login-responde',
  ];
  for (const l of lineas) assert.equal(s.salidaParaGuardar(Buffer.from(l)).text, l);
});

// Mutación: tapar todo lo que hay entre la cabecera y el final → se pierde el resultado de las pruebas del medio.
test('entre dos menciones de una llave privada, el resultado de las pruebas queda', () => {
  const [inicio, final] = [PEM.split('\n')[0], PEM.split('\n').pop()];
  const medio = ['ok 2 el login responde 200', '    at /demo/dev/SourceCode/MyApp2/src/Features/Auth/LoginHandler', 'FAIL ShouldReturnUnauthorizedWhenRefreshTokenIsExpired2', 'not ok 3 la factura total da 0', 'FAILED', 'ab'.repeat(20) + ' correcto', '# fail 1'];
  const out = s.salidaParaGuardar(Buffer.from([`ok 1 rechaza una sin ${inicio}`, ...medio, `ok 4 rechaza una sin ${final}`, 'fin'].join('\n'))).text;
  assert.equal(out, ['ok 1 rechaza una sin ***', ...medio, 'ok 4 rechaza una sin ***', 'fin'].join('\n'));
  // sin el final, la ruta del renglón de abajo no es la continuación de la llave
  const ruta = `busca ${inicio}\n/demo/dev/SourceCode/MyApp/src/Features/Auth/Login.cs: limpio`;
  assert.equal(s.salidaParaGuardar(Buffer.from(ruta)).text, ruta.replace(inicio, '***'));
});

// Mutación: tapar sólo los renglones largos → el último de la llave, corto y con algo delante o detrás, queda a la vista.
test('de una llave privada no queda ni su último renglón, con un prefijo o una coma', () => {
  const linea = 'aB3'.repeat(21);
  const llave = [PEM.split('\n')[0], linea, linea, 'cOlA9xyz=', PEM.split('\n').pop()];
  for (const [antes, despues] of [['web | ', ''], ['12:', ''], ['+', ''], ["  '", "',"]]) {
    const out = s.salidaParaGuardar(Buffer.from(['inicio', ...llave.map((l) => antes + l + despues), 'fin'].join('\n'))).text;
    assert.ok(!out.includes('cOlA9xyz') && !out.includes(linea), out);
    assert.ok(out.startsWith('inicio\n') && out.endsWith('\nfin') && out.split('\n').length === 7, out);
  }
});

// Mutación: contar sobre los renglones de la salida cruda → el tapado general se lleva un salto y el final se repite.
test('el recorte no repite renglones cuando el tapado general se lleva un salto', () => {
  const medio = Array.from({ length: 60 }, (_, i) => `r${i} sqlcmd ${PASSWORD}=${'ab'.repeat(100)};`);
  const texto = [...Array(3).fill('auth: Basic\nconfiguration').flatMap((l) => l.split('\n')), ...medio, 'ANTEULTIMA', 'fin'].join('\n');
  const out = s.salidaParaGuardar(Buffer.from(texto)).text.split('\n');
  assert.equal(out.filter((l) => l === 'fin').length, 1);
  assert.equal(out.filter((l) => l.startsWith('r59 ')).length, 1);
});

// Mutación: tapar la llave privada sólo desde su cabecera → el recorte la parte y la cola queda en la segunda ventana.
test('una llave privada partida por el recorte se tapa entera', () => {
  const cuerpo = Array.from({ length: 25 }, () => azar(64));
  const llave = [`-----BEGIN ${'PRIVATE'} KEY-----`, ...cuerpo, `-----END ${'PRIVATE'} KEY-----`];
  const maneras = { tal: (l) => l, sangría: (l) => `    ${l}`, Node: (l) => `    '${l}\\n' +`, JSON: (l) => `  "${l}\\n"` };
  for (const [manera, escribir] of Object.entries(maneras)) for (let antes = 150; antes <= 420; antes += 9) {
    const lineas = Array.from({ length: antes }, (_, i) => `renglon ${i} ${'x'.repeat(24)}`);
    const out = s.salidaParaGuardar(Buffer.from([...lineas, ...llave.map(escribir), 'fin'].join('\n'))).text;
    assert.deepEqual(cuerpo.filter((l) => out.includes(l.slice(0, 20))), [], `${manera}: con ${antes} renglones antes`);
  }
});

// Mutación: una forma que relee el mismo tramo desde cada posición → una salida larga cuelga el humo.
test('el tapado termina a tiempo con salidas largas y repetidas', () => {
  for (const t of ['a=', 'aKey: ', 'A_KEY=x', '://a:', 'a'.repeat(19) + ' ', `${'A'.repeat(64)}\n`, '"a":"\\"', '"A=\\', ':1,a=', '"name":"A",', '"A","', 'Name : A\nValue : b\n        c\n', '        c\n', '[A] => b\n', '"A"=>"', 'A\tFalse\t', '"key":"A",', `-----BEGIN ${'PRIVATE'} KEY-----\n`, ' ']) {
    const t0 = Date.now();
    s.salidaParaGuardar(Buffer.from(t.repeat(Math.ceil(60000 / t.length))));
    assert.ok(Date.now() - t0 < 5000, `${JSON.stringify(t.slice(0, 20))} tardó ${Date.now() - t0} ms`);
  }
  // una llave que se corta y sigue con renglones en blanco: 22 alcanzan para notar una forma que los lee de dos maneras
  for (const t of ['  \n', '\\n\n', '" +\n', '    \'\n', '\\n']) {
    const t0 = Date.now();
    s.redact(`-----BEGIN ${'PRIVATE'} KEY-----${t.repeat(22)}-`, { literal: true });
    assert.ok(Date.now() - t0 < 1000, `la llave cortada con ${JSON.stringify(t)} tardó ${Date.now() - t0} ms`);
  }
});

// Mutación: en `contenidosDelIndice`, sumar 0 en vez de 1 al saltar el fin de cada contenido (o cortar por caracteres y
// no por bytes) → del segundo archivo en adelante el contenido sale corrido y no coincide con lo stageado.
test('el freno del commit lee lo stageado en una sola pasada y da lo mismo que git show, archivo por archivo', () => {
  const { contenidosDelIndice } = require('../on-pre-commit.js');
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'indice-lote-')));
  try {
    const git = (...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    // Windows no admite un salto de renglón en un nombre de archivo: ahí ese archivo no puede existir, y el resto corre igual
    const conSalto = process.platform === 'win32' ? [] : ['sub/.advisors/dod-runtime/salto\nen el nombre.md'];
    const archivos = {
      '.advisors/dod-runtime/9.9-smoke-ledger.jsonl': '{"cmd":"echo hola"}\n{"cmd":"ñandú ✓"}\n',
      '.advisors/dod-runtime/con espacio.md': 'sin salto final',
      '.advisors/dod-runtime/vacio.txt': '',
      ...Object.fromEntries(conSalto.map((f) => [f, 'el nombre con salto va por git show\n'])),
    };
    for (const [r, c] of Object.entries(archivos)) {
      fs.mkdirSync(path.join(d, path.dirname(r)), { recursive: true });
      fs.writeFileSync(path.join(d, r), c);
    }
    git('add', '-A');
    // el disco cambia después de stagear: el lote lee el índice, no el disco
    fs.writeFileSync(path.join(d, '.advisors/dod-runtime/con espacio.md'), 'otra cosa');
    const nombres = Object.keys(archivos);
    const porUno = [];
    const leidos = contenidosDelIndice(nombres, d, (f) => { porUno.push(f); return git('show', `:${f}`); });
    for (const f of nombres) assert.equal(leidos.get(f), archivos[f], JSON.stringify(f));
    assert.deepEqual(porUno, conSalto, 'por git show va sólo el nombre con un salto');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
