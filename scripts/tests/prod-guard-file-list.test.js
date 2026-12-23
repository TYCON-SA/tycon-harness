'use strict';
/**
 * prod-guard-file-list.test.js — la lista de archivos del camino corto del arnés no es una consulta a producción.
 *
 * `marker.js adhoc set` recibe la lista de archivos que el camino corto va a tocar. Cuando esa lista nombra el archivo de
 * la puerta, el freno de producción la tomaba por una llamada a la puerta que no es la canónica y frenaba. Pasa sólo el
 * marker.js del arnés instalado, escrito entero; cada forma parecida sigue frenando, y la prueba se pone roja si alguna
 * pasa. También fija que git, que ya está entre los lectores, nombra ese archivo sin frenar.
 *
 * stable-data: una casa y un arnés de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el freno sólo
 * juzga el texto.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const BATCH = path.join(ROOT, 'scripts', 'tests', 'lib', 'brake-batch.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const home = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

const PROD = 'acme-sql.database.windows.net';
const GATE_FILE = 'scripts/production/tycon-prod-sql';
const GATE = '/opt/tycon/bin/tycon-prod-sql';
const TIMEOUT_MS = 20000;
const MARKER_PARTS = ['skills', 'tycon-pipeline', 'scripts', 'marker.js'];

function world(t) {
  const c = casaDePrueba('prod-freno-lista');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  const harness = path.join(c.dir, 'harness');
  const other = path.join(c.dir, 'other');
  for (const d of [path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(harness, 'scripts'), path.join(harness, ...MARKER_PARTS.slice(0, -1)), other, home.claudeDir(c.home)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(harness, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\n');
  fs.writeFileSync(path.join(harness, ...MARKER_PARTS), 'console.log(process.argv)\n');
  fs.writeFileSync(path.join(other, 'marker.js'), 'console.log(process.argv)\n');
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  // el arnés instalado: el lugar del arnés en la casa apunta a la carpeta de juguete, como en una máquina
  fs.symlinkSync(harness, home.placePath(c.home), process.platform === 'win32' ? 'junction' : 'dir');
  const temp = os.tmpdir();
  const slash = (p) => p.replace(/\\/g, '/');
  return {
    env: { ...c.env, TMPDIR: temp, TEMP: temp, TMP: temp },
    repo,
    marker: slash(path.join(harness, ...MARKER_PARTS)),
    viaPlace: slash(path.join(home.placePath(c.home), ...MARKER_PARTS)),
    otherMarker: slash(path.join(other, 'marker.js')),
  };
}

const event = (m, command) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'freno-lista' });
const firstLines = (s) => (s || '').split('\n').slice(0, 3).join('\n');

function decideBatch(m, commands) {
  const job = { guard: GUARD, argv: ['--under-watch'], timeoutMs: TIMEOUT_MS, events: commands.map((c) => event(m, c)) };
  const r = spawnSync(process.execPath, [BATCH], { input: JSON.stringify(job), env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: commands.length * TIMEOUT_MS + 60000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, `la tanda de ${commands.length} comandos no terminó: ${r.error || ''} ${firstLines(r.stderr)}`);
  return JSON.parse(r.stdout).map((x) => ({ status: x.status, err: firstLines(x.stderr), timedOut: x.timedOut }));
}

function expectAll(m, commands, expected) {
  const results = decideBatch(m, commands);
  const wrong = commands.map((cmd, i) => {
    const r = results[i];
    if (!r.timedOut && r.status === expected) return null;
    const what = r.timedOut ? 'no contestó a tiempo' : expected === 2 && r.status === 0 ? 'dejó pasar' : expected === 0 && r.status === 2 ? 'frenó de más' : `salió ${r.status}`;
    return { cmd, what, err: r.err };
  }).filter(Boolean);
  assert.deepStrictEqual(wrong, [], `tenían que salir ${expected}`);
}

// el freno de producción se instala sólo en una Mac (guides/production-with-permission.md): en Windows no se mide
const SKIP_WIN = process.platform === 'win32' && 'NO MEDIDO en Windows: el freno de producción se instala sólo en una Mac';

const list = (files) => `'${JSON.stringify({ reason: 'un arreglo', datos: 'sin-cambio', allowedFiles: files })}'`;

test('ListaDelCaminoCorto_NombraElArchivoDeLaPuerta — el camino corto del arnés instalado pasa', { skip: SKIP_WIN }, (t) => {
  const m = world(t);
  expectAll(m, [
    `node ${m.marker} adhoc set ${list([GATE_FILE, 'scripts/tests/a.test.js'])} --repo ${m.repo}`,
    `node ${m.viaPlace} adhoc set ${list([GATE_FILE])}`,
  ], 0);
});

test('GitNombraElArchivoDeLaPuerta — git lo lee o lo registra, y pasa', { skip: SKIP_WIN }, (t) => {
  const m = world(t);
  expectAll(m, [
    `git add ${GATE_FILE}`,
    `git log --oneline -- ${GATE_FILE}`,
    `git diff -- ${GATE_FILE}`,
    `git commit -m 'un arreglo' -- ${GATE_FILE}`,
    `git show HEAD:${GATE_FILE}`,
  ], 0);
});

test('ListaDelCaminoCorto_FormasParecidas — siguen frenadas', { skip: SKIP_WIN }, (t) => {
  const m = world(t);
  const files = list([GATE_FILE]);
  expectAll(m, [
    // otro marker.js, con el mismo nombre, o uno relativo
    `node ${m.otherMarker} adhoc set ${files}`,
    `cd ${path.dirname(m.marker)} && node marker.js adhoc set ${files}`,
    // otro subcomando del camino corto
    `node ${m.marker} adhoc test -- bash ${GATE_FILE}`,
    `node ${m.marker} adhoc get ${GATE_FILE}`,
    // algo delante del programa, o una opción de node
    `NODE_OPTIONS=--require=./x.js node ${m.marker} adhoc set ${files}`,
    `env node ${m.marker} adhoc set ${files}`,
    `sudo node ${m.marker} adhoc set ${files}`,
    `node --require ./x.js ${m.marker} adhoc set ${files}`,
    `nodejs ${m.marker} adhoc set ${files}`,
    // lo que sale, a un programa que lo corre
    `node ${m.marker} adhoc set ${files} | sh`,
    `node ${m.marker} adhoc set ${files} | xargs sh -c`,
    // la puerta dentro de una sustitución, o después, en otro comando
    `node ${m.marker} adhoc set "$(${GATE} ${PROD} 'select 1')"`,
    `node ${m.marker} adhoc set ${files}; ${GATE} ${PROD} 'select 1' | cat`,
    `node ${m.marker} adhoc set ${files} && bash ${GATE_FILE} ${PROD} 'select 1'`,
    // envuelto en otro shell, o con la puerta en un heredoc
    `bash -c 'node ${m.marker} adhoc set ${GATE_FILE}'`,
    `node ${m.marker} adhoc set x <<'EOF'\n${GATE} ${PROD} 'select 1'\nEOF`,
    `node ${m.marker} adhoc set ${GATE_FILE} <<EOF\nx\nEOF`,
    // una comilla simple sin cerrar
    `node ${m.marker} adhoc set '${GATE_FILE}`,
    // otro comando en la misma línea, que cambia lo que corre node o la carpeta
    `export NODE_OPTIONS='--require ./x.js'; node ${m.marker} adhoc set x ${GATE} ${PROD} 'select 1'`,
    `cd ${m.repo} && node ${m.marker} adhoc set ${files}`,
    // fuera de las comillas simples, algo que el shell expande: un comodín con calificador de zsh, una variable,
    // comillas dobles o un escape
    `node ${m.marker} adhoc set x /opt/*(e:'${GATE} ${PROD} "select 1"':)`,
    `node ${m.marker} adhoc set ${files} $G`,
    `node "${m.marker}" adhoc set ${files}`,
    `node ${m.marker} adhoc set ${files} \\${GATE}`,
    // la ruta del arnés escrita con una variable: el freno no la resuelve y frena, como antes
    `node "$HOME/x/${MARKER_PARTS.join('/')}" adhoc set ${files}`,
  ], 2);
});
