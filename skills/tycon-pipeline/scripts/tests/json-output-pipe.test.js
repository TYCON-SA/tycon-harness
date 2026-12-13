#!/usr/bin/env node
/**
 * json-output-pipe.test.js — el JSON de cada comando llega entero por un caño, y el comando termina (T-835).
 *
 * 🔴 POR QUÉ EXISTE. Un comando que escribe su JSON y llama a `process.exit()` en el acto pierde lo que todavía no
 * salió: en macOS el caño es asíncrono para Node, y quien lo lee recibe 64 KB (el resto, cortado) con salida 0. Le pasó
 * a `advisor-runs --json` con el registro real de una máquina (718 KB) y a `mech-check` con una historia grande.
 *
 * EL ROJO EN CUALQUIER SISTEMA. En Linux y en Windows el caño es sincrónico y no corta: la prueba por caño a secas sólo
 * se pone roja en una Mac. Por eso cada comando corre además con `cano-lento.js` cargado antes (`node -r`): demora cada
 * escritura un turno, como un caño asíncrono. Con la forma vieja no llega nada; con la buena llega todo. Esa simulación
 * es la que da rojo en la CI.
 *
 * EL TOPE. Con la forma buena el proceso termina solo cuando no le queda nada pendiente: algo abierto lo colgaría. Cada
 * comando corre con un tope de tiempo y la prueba exige que haya terminado antes.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/json-output-pipe.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const REVIEW_LOAD = path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'review-load.js');
const TOPE_MS = 60000;
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

const CARPETA = tmp('salida-json-');
process.on('exit', () => fs.rmSync(CARPETA, { recursive: true, force: true }));

// demora cada escritura a la salida estándar un turno del bucle: un caño asíncrono, en cualquier sistema
const CANO_LENTO = path.join(CARPETA, 'cano-lento.js');
fs.writeFileSync(CANO_LENTO, [
  'const orig = process.stdout.write.bind(process.stdout);',
  'process.stdout.write = (chunk, enc, cb) => {',
  "  if (typeof enc === 'function') { cb = enc; enc = undefined; }",
  '  setImmediate(() => orig(chunk, enc, cb));',
  '  return true;',
  '};',
].join('\n'));

const HOME = path.join(CARPETA, 'home');
fs.mkdirSync(HOME);
// sin las variables de git de un gancho que lance la suite, y con una casa de prueba
const ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k) && !/^TYCON_/.test(k) && k !== 'NODE_TEST_CONTEXT')),
  HOME, USERPROFILE: HOME, CLAUDE_SESSION_ID: 'json-output-pipe', GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

/** Un repo con una historia de `n` pruebas, cada una implementada sólo por su nombre (mech-check la anota como ambigua). */
function repoConHistoria(nombre, n) {
  const repo = path.join(CARPETA, nombre);
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'));
  const nombres = Array.from({ length: n }, (_, i) => `Algo_Pasa_SeVe_Con_Un_Nombre_Largo_${i}`);
  fs.writeFileSync(path.join(repo, 'tests', 'algo.test.js'), nombres.map((x) => `test('${x}', () => {});\n`).join(''));
  fs.writeFileSync(path.join(repo, 'specs', 'story-9-1.md'), [
    '---', 'epic: 9', 'story: "9.1"', 'title: "Juguete"', 'status: in-progress', '---', '',
    '# Story 9.1: Juguete', '', '## Acceptance Criteria', '', '1. **Given** algo **When** pasa **Then** se ve.', '',
    `### Tests (${n} verificaciones)`, '',
    '| # | Test | AC | Nivel | Escenario | Resultado esperado |',
    '|---|------|----|-------|-----------|--------------------|',
    ...nombres.map((x, i) => `| T${i} | \`${x}\` | 1 | unit | algo | se ve |`), '',
  ].join('\n'));
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'maintenance.auto=false', ...a], { env: ENV, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'uno');
  return { repo, story: path.join(repo, 'specs', 'story-9-1.md') };
}

/** Corre `node [-r cano-lento] <guion> …args` por un caño, con el tope. */
function porCano(guion, args, { lento = true, cwd, env = ENV } = {}) {
  return spawnSync(process.execPath, [...(lento ? ['-r', CANO_LENTO] : []), guion, ...args],
    { cwd, env, encoding: 'utf8', timeout: TOPE_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 28, windowsHide: true });
}

/** Lo mismo con la salida a un archivo: ahí la escritura es sincrónica y nunca se corta. Es lo que tiene que llegar. */
function aArchivo(guion, args, { cwd, env = ENV } = {}) {
  const f = path.join(CARPETA, `salida-${process.hrtime.bigint()}.txt`);
  const fd = fs.openSync(f, 'w');
  const r = spawnSync(process.execPath, [guion, ...args], { cwd, env, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: TOPE_MS, killSignal: 'SIGKILL', windowsHide: true });
  fs.closeSync(fd);
  return { status: r.status, signal: r.signal, error: r.error, stdout: fs.readFileSync(f, 'utf8') };
}

const terminoATiempo = (r, quien) => {
  assert.ok(!(r.error && r.error.code === 'ETIMEDOUT') && r.signal !== 'SIGKILL', `${quien}: no terminó en ${TOPE_MS / 1000} s (algo quedó abierto)`);
};
const jsonEntero = (texto, quien) => {
  try { return JSON.parse(texto); } catch (e) { assert.fail(`${quien}: el JSON llegó cortado o vacío (${texto.length} bytes): ${e.message}`); }
  return null;
};

// T1 MechCheck_HistoriaGrande_LlegaEntero
// 🔴 Falla con: `mech-check` que escribe su resultado y sale en el acto. Con 600 pruebas el JSON pasa de 150 KB.
test('T1 MechCheck_HistoriaGrande_LlegaEntero @T-835 — el resultado de una historia grande llega entero', () => {
  const { repo, story } = repoConHistoria('grande', 600);
  const args = ['mech-check', '--repo', repo, '--story', story, '--files', 'tests/algo.test.js'];
  const esperado = aArchivo(PIPELINE, args, { cwd: repo });
  assert.ok(esperado.stdout.length > 100000, `la historia de juguete tiene que dar más de 64 KB: dio ${esperado.stdout.length}`);
  // por el caño lento (rojo en cualquier sistema) y por el caño de verdad (rojo en una Mac)
  for (const lento of [true, false]) {
    const r = porCano(PIPELINE, args, { lento, cwd: repo });
    terminoATiempo(r, 'mech-check');
    assert.equal(r.status, esperado.status, `mech-check${lento ? ' (caño lento)' : ''}: el código de salida cambió`);
    assert.deepStrictEqual(jsonEntero(r.stdout, `mech-check${lento ? ' (caño lento)' : ''}`), JSON.parse(esperado.stdout));
  }
});

// T2 AdvisorRuns_RegistroGrande_LlegaEntero
// 🔴 Falla con: `advisor-runs --json` que escribe y sale en el acto. El registro de una máquina con uso pesó 718 KB.
test('T2 AdvisorRuns_RegistroGrande_LlegaEntero @T-835 — el registro de corridas llega entero', () => {
  const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
  const estado = stateDir(HOME);
  fs.mkdirSync(estado, { recursive: true });
  const linea = (i) => JSON.stringify({ ts: '2026-08-26T02:27:58.587Z', sessionId: `sesion-${i}`, from: '2026-08-18T16:10:48.867Z',
    to: '2026-08-19T01:01:27.596Z', repos: [`/repos/un-repo-${i % 7}`], stories: [`${i % 40}.1`], spawns: 12,
    advisors: { 'tycon-story-validator': 7, 'tycon-plugin-tests-coverage': 3, 'tycon-plugin-security-basics': 2 } });
  fs.writeFileSync(path.join(estado, 'advisor-runs-summary.jsonl'), Array.from({ length: 1500 }, (_, i) => linea(i)).join('\n') + '\n');
  try {
    const esperado = aArchivo(PIPELINE, ['advisor-runs', '--json'], { cwd: CARPETA });
    assert.ok(esperado.stdout.length > 100000, `el registro de juguete tiene que dar más de 64 KB: dio ${esperado.stdout.length}`);
    for (const lento of [true, false]) {
      const r = porCano(PIPELINE, ['advisor-runs', '--json'], { lento, cwd: CARPETA });
      terminoATiempo(r, 'advisor-runs');
      assert.equal(r.status, 0);
      assert.equal(jsonEntero(r.stdout, `advisor-runs${lento ? ' (caño lento)' : ''}`).spawns, 1500 * 12);
    }
  } finally {
    fs.rmSync(path.join(estado, 'advisor-runs-summary.jsonl'), { force: true });
  }
});

// T3 CadaComando_ConCanoLento_TerminaYLlegaEntero
// 🔴 Falla con: cualquiera de los comandos que escriben un JSON y salen en el acto. Con el caño lento no llega nada.
// Y con: uno que, al no salir en el acto, quede colgado de algo abierto (el tope).
test('T3 CadaComando_ConCanoLento_TerminaYLlegaEntero @T-835 — cada comando con salida JSON termina y la entrega entera', () => {
  const { repo, story } = repoConHistoria('chica', 3);
  const base = ['--story', story, '--repo', repo, '--json', '--files', 'tests/algo.test.js'];
  const COMANDOS = [
    ['deep-review-gate'], ['lint-config'], ['advisor-runs'], ['story-review-gate'],
    ['story-review-record', '--result', 'limpio'], ['validation-record', '--result', 'verde', '--validators', 'x'],
    ['org-rules'], ['mech-check'], ['write-followups'], ['write-findings'], ['verify-finding'], ['record-refutation'],
    ['findings-status'], ['dod-checker-needed'], ['deferrals-open'], ['qa-readability', '--marks', '0'], ['followups-status'],
    ['timing-report'], ['cost-report'], ['evidence-key'], ['compare-candidates'], ['evidence-dir'], ['e2e-config'],
    ['review-rounds'], ['reviewer-agents'], ['next'], ['risk-class'], ['model-hint'], ['next-story'],
  ];
  const fallas = [];
  for (const [cmd, ...extra] of COMANDOS) {
    const args = [cmd, ...base, ...extra];
    const esperado = aArchivo(PIPELINE, args, { cwd: repo });
    const r = porCano(PIPELINE, args, { cwd: repo });
    if ((r.error && r.error.code === 'ETIMEDOUT') || r.signal === 'SIGKILL') { fallas.push(`${cmd}: no terminó en ${TOPE_MS / 1000} s`); continue; }
    if (r.status !== esperado.status) fallas.push(`${cmd}: salió ${r.status}, a un archivo sale ${esperado.status}`);
    let a = null;
    try { a = JSON.parse(esperado.stdout); } catch (_) { fallas.push(`${cmd}: a un archivo no da JSON (la prueba no llega a la rama del JSON): ${esperado.stdout.slice(0, 120)}`); continue; }
    // entero y con las mismas claves (las constancias llevan la hora en que se escribieron: el valor cambia de una
    // corrida a la otra)
    try { assert.deepStrictEqual(Object.keys(JSON.parse(r.stdout)).sort(), Object.keys(a).sort()); } catch (_) { fallas.push(`${cmd}: por el caño lento llegaron ${r.stdout.length} bytes de ${esperado.stdout.length}`); }
  }
  assert.deepStrictEqual(fallas, []);
});

// T3b LosDemasComandos_ConCanoLento_LleganIgualQueAUnArchivo
// 🔴 Falla con: cualquier otro comando del pipeline (JSON o texto, la ayuda incluida) que escriba y salga en el acto:
// con el caño lento no llega nada. Y con: uno que, al no salir en el acto, quede colgado de algo abierto (el tope).
// Cada uno tiene que llegar por el caño como a un archivo, con el mismo código de salida: el texto byte a byte; el JSON
// entero y con las mismas claves (algunos llevan la hora en que se pidieron). `reviewer-notes` no está: sin notas de
// los paquetes no escribe nada.
test('T3b LosDemasComandos_ConCanoLento_LleganIgualQueAUnArchivo @T-959 — los demás comandos llegan enteros y terminan', () => {
  const { repo, story } = repoConHistoria('texto', 3);
  // los revisores y los hermanos leen los paquetes del arnés: sin saber dónde está, frenan antes de responder
  const env = { ...ENV, TYCON_GUIDES_DIR: path.join(SCRIPTS, '..', '..', '..') };
  const COMANDOS = [
    ['tooling-expected', '--repo', repo], ['preflight-frontmatter', '--story-path', story, '--target-status', 'review'],
    ['dep-gate', '--repo', repo, '--story', story], ['siblings', '--repo', repo], ['lint-config', '--repo', repo],
    ['advisor-runs', '--story', 'nada-9-9'], ['run-dir', '--story', story, '--repo', repo, '--create'],
    ['evidence-dir', '--story', story, '--plain'], ['readability-brief'], ['compare-candidates', '--story', story],
    ['advisors', '--story', story, '--repo', repo, '--files', 'tests/algo.test.js'], ['validators', '--story', story, '--repo', repo],
    ['--help'], ['mech-check', '--help'],
  ];
  const fallas = [];
  for (const args of COMANDOS) {
    const quien = args.slice(0, 2).join(' ');
    const esperado = aArchivo(PIPELINE, args, { cwd: repo, env });
    if (!esperado.stdout) { fallas.push(`${quien}: a un archivo no escribe nada (la prueba no llega a su salida)`); continue; }
    const r = porCano(PIPELINE, args, { cwd: repo, env });
    if ((r.error && r.error.code === 'ETIMEDOUT') || r.signal === 'SIGKILL') { fallas.push(`${quien}: no terminó en ${TOPE_MS / 1000} s`); continue; }
    if (r.status !== esperado.status) fallas.push(`${quien}: salió ${r.status}, a un archivo sale ${esperado.status}`);
    let claves = null;
    try { claves = Object.keys(JSON.parse(esperado.stdout)).sort(); } catch (_) { claves = null; }
    let llego = r.stdout === esperado.stdout;
    if (!llego && claves) { try { llego = JSON.stringify(Object.keys(JSON.parse(r.stdout)).sort()) === JSON.stringify(claves); } catch (_) { llego = false; } }
    if (!llego) fallas.push(`${quien}: por el caño lento llegaron ${r.stdout.length} bytes de ${esperado.stdout.length}`);
  }
  assert.deepStrictEqual(fallas, []);
});

// T4 ReviewLoad_ConCanoLento_TerminaYLlegaEntero
// 🔴 Falla con: la cuenta de revisión que escribe y sale en el acto. Deja consultas a git sin esperar a propósito: no
// puede terminar sola, tiene que salir recién cuando terminó de escribir.
test('T4 ReviewLoad_ConCanoLento_TerminaYLlegaEntero @T-835 — la cuenta de revisión llega entera y termina', () => {
  const r = porCano(REVIEW_LOAD, ['--json', '--timeout-ms', '2000'], { cwd: CARPETA });
  terminoATiempo(r, 'review-load');
  assert.equal(r.status, 0, r.stderr);
  assert.ok('total' in jsonEntero(r.stdout, 'review-load'));
});

// T5 LectorQueCierraAntes_SaleCallado
// 🔴 Falla con: un comando que, cuando quien lo lee cierra el caño antes de tiempo (`| head`), tira la traza de «caño
// roto» y sale con 1. Tiene que salir callado y con su código: el que lee ya tiene lo que quería.
test('T5 LectorQueCierraAntes_SaleCallado @T-835 — con el caño cerrado por el lector, sale con su código y sin traza', async () => {
  // grande de sobra: el hijo tiene que seguir escribiendo cuando el lector cierra, o la prueba no ejerce nada
  const { repo, story } = repoConHistoria('cierra', 1200);
  const total = aArchivo(PIPELINE, ['mech-check', '--repo', repo, '--story', story, '--files', 'tests/algo.test.js'], { cwd: repo }).stdout.length;
  assert.ok(total > 250000, `la salida tiene que pasar de 250 KB para que el lector cierre antes del final: dio ${total}`);
  const hijo = spawn(process.execPath, [PIPELINE, 'mech-check', '--repo', repo, '--story', story, '--files', 'tests/algo.test.js'],
    { cwd: repo, env: ENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let err = '';
  hijo.stderr.on('data', (d) => { err += d; });
  hijo.stdout.once('data', () => hijo.stdout.destroy());
  const tope = setTimeout(() => hijo.kill('SIGKILL'), TOPE_MS);
  const [codigo, senal] = await new Promise((ok) => hijo.on('close', (c, s) => ok([c, s])));
  clearTimeout(tope);
  assert.notEqual(senal, 'SIGKILL', `no terminó en ${TOPE_MS / 1000} s`);
  assert.equal(codigo, 0, err);
  assert.doesNotMatch(err, /EPIPE|Error:/, err);
});

// T6 FallaDeEscrituraQueNoEsCanoRoto_SaleConError
// 🔴 Falla con: tapar cualquier falla de escritura como si fuera el caño cerrado por el lector. Una salida que no se
// pudo escribir por otra cosa (acá, la salida estándar abierta sólo para leer) sale con error y lo dice.
test('T6 FallaDeEscrituraQueNoEsCanoRoto_SaleConError @T-835 — una salida que no se pudo escribir no sale en verde', () => {
  const { repo, story } = repoConHistoria('noescribe', 3);
  const f = path.join(CARPETA, 'solo-lectura.txt');
  fs.writeFileSync(f, '');
  const fd = fs.openSync(f, 'r');
  const r = spawnSync(process.execPath, [PIPELINE, 'mech-check', '--repo', repo, '--story', story, '--files', 'tests/algo.test.js'],
    { cwd: repo, env: ENV, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: TOPE_MS, killSignal: 'SIGKILL', windowsHide: true });
  fs.closeSync(fd);
  terminoATiempo(r, 'mech-check');
  assert.notEqual(r.status, 0, 'no pudo escribir su salida: no es un verde');
  assert.match(r.stderr, /no pude escribir la salida/);
});

// T7 NingunComandoDelPipeline_EscribeFueraDeSalidaGrande
// 🔴 Falla con: un comando del pipeline (cualquier lib/pipeline-*.js, también uno nuevo, o pipeline.js) que escriba a
// stdout por su cuenta: con `process.stdout` en cualquier forma (directo, elegido con un condicional, en un alias) o con
// `console.log`. Sólo `salidaGrande` escribe la respuesta: escribe, deja el código y el proceso termina cuando vació la
// salida. Y toda llamada a `salidaGrande` termina el comando: lleva `return` delante, o un `return` en el renglón siguiente.
test('T7 NingunComandoDelPipeline_EscribeFueraDeSalidaGrande @T-835 @T-959 — en el pipeline sólo salidaGrande escribe a stdout, y quien la llama vuelve', () => {
  const LIB = path.join(SCRIPTS, 'lib');
  const archivos = fs.readdirSync(LIB).filter((f) => /^pipeline-.*\.js$/.test(f)).map((f) => path.join(LIB, f)).concat(PIPELINE);
  assert.ok(archivos.length > 10, `la carpeta del pipeline no se leyó: ${archivos.length} archivos`);
  // renglón por renglón: un `/*` dentro de un texto o de un comentario `//` no abre un bloque que tape el resto
  const sinComentarios = (texto) => {
    let dentro = false;
    return texto.split('\n').map((l) => {
      if (dentro) { if (/\*\//.test(l)) dentro = false; return ''; }
      if (/^\s*\/\//.test(l)) return '';
      if (/^\s*\/\*/.test(l)) { if (!/\*\//.test(l)) dentro = true; return ''; }
      return l;
    });
  };
  const fuera = [];
  const sinVolver = [];
  for (const f of archivos) {
    const crudo = fs.readFileSync(f, 'utf8');
    const lineas = sinComentarios(crudo);
    // quitar comentarios no se lleva código: cada comando sigue a la vista
    const comandos = (x) => x.filter((l) => /^function cmd/.test(l)).length;
    assert.equal(comandos(lineas), comandos(crudo.split('\n')), `${path.basename(f)}: quitar los comentarios tapó comandos`);
    // el cuerpo de salidaGrande: de su `function` a la llave que la cierra, en la primera columna
    const desde = lineas.findIndex((l) => /^function salidaGrande\(/.test(l));
    const hasta = desde < 0 ? -1 : lineas.findIndex((l, k) => k > desde && /^\}/.test(l));
    lineas.forEach((l, i) => {
      if (desde >= 0 && i >= desde && i <= hasta) return;
      if (/process\.stdout\b|console\.log\(|writeSync\(\s*1\b/.test(l)) fuera.push(`${path.basename(f)}:${i + 1}`);
      if (/(^|[^\w.])salidaGrande\(/.test(l) && !/function salidaGrande\(/.test(l) && !/\breturn\s+salidaGrande\(/.test(l)) {
        // la llamada puede seguir en varios renglones: el `return` va después del renglón que la cierra. Si cierra en
        // el mismo renglón, el `return` va en el siguiente
        let fin = i;
        if (!/\);/.test(l.slice(l.search(/salidaGrande\(/)))) while (fin < lineas.length - 1 && !/\)\s*;\s*$/.test(lineas[fin])) fin++;
        if (!/^\s*return\b/.test(lineas[fin + 1] || '')) sinVolver.push(`${path.basename(f)}:${i + 1}`);
      }
    });
  }
  assert.deepStrictEqual(fuera, [], `escriben a stdout fuera de salidaGrande (usá return salidaGrande(texto, código)): ${fuera.join(', ')}`);
  assert.deepStrictEqual(sinVolver, [], `llaman a salidaGrande y el comando sigue (poné return): ${sinVolver.join(', ')}`);
});

// T7b ReviewLoad_SaleEnElCallback
// 🔴 Falla con: la cuenta de revisión que escribe y sale en el acto. Deja consultas a git abiertas a propósito y no
// puede terminar sola: sale en el callback de la escritura.
test('T7b ReviewLoad_SaleEnElCallback @T-835 — la cuenta de revisión sale recién cuando terminó de escribir', () => {
  const lineas = fs.readFileSync(REVIEW_LOAD, 'utf8').split('\n');
  const escrituras = lineas.map((l, i) => [l, i]).filter(([l]) => /process\.stdout\.write\(/.test(l));
  assert.equal(escrituras.length, 1, 'la cuenta escribe en un solo lugar');
  assert.match(escrituras[0][0], /,\s*\(e\)\s*=>\s*\{\s*$/, 'sale dentro del callback de la escritura');
});

// T8 ReviewLoad_FallaDeEscritura_SaleConError
// 🔴 Falla con: la cuenta de revisión que sale 0 aunque no haya podido escribir su respuesta. Sólo el caño cerrado por
// el lector se calla; cualquier otra falla sale 1 y lo dice.
test('T8 ReviewLoad_FallaDeEscritura_SaleConError @T-835 — la cuenta que no pudo escribir no sale en verde', () => {
  const f = path.join(CARPETA, 'solo-lectura-cuenta.txt');
  fs.writeFileSync(f, '');
  const fd = fs.openSync(f, 'r');
  const r = spawnSync(process.execPath, [REVIEW_LOAD, '--json', '--timeout-ms', '2000'],
    { cwd: CARPETA, env: ENV, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: TOPE_MS, killSignal: 'SIGKILL', windowsHide: true });
  fs.closeSync(fd);
  terminoATiempo(r, 'review-load');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no pude escribir la salida/);
});

// T9 CanoCerradoEnWindows_LlegaComoEOF_SaleCallado
// 🔴 Falla con: en Windows, el caño que cerró el lector llega como EOF, no como EPIPE: saldría 1 con un aviso. Se trata
// igual que EPIPE, sólo en Windows. En la Mac y en Linux ninguna escritura falla con EOF: ahí sigue siendo una falla.
// La prueba finge la plataforma y la falla con una precarga: prueba el manejo, no que Windows la mande así (no se pudo
// probar en Windows).
test('T9 CanoCerradoEnWindows_LlegaComoEOF_SaleCallado @T-959 — en Windows, EOF al escribir es el caño cerrado', () => {
  const falla = (plataforma) => {
    const pre = path.join(CARPETA, `eof-${plataforma}.js`);
    fs.writeFileSync(pre, [
      `Object.defineProperty(process, 'platform', { value: '${plataforma}' });`,
      'process.stdout.write = function (c, enc, cb) {',
      "  const listo = typeof enc === 'function' ? enc : cb;",
      "  const e = Object.assign(new Error('write EOF'), { code: 'EOF' });",
      "  process.nextTick(() => { if (listo) listo(e); process.stdout.emit('error', e); });",
      '  return true;',
      '};',
    ].join('\n'));
    return pre;
  };
  const { repo, story } = repoConHistoria('eof', 5);
  const correr = (pre, guion, args) => spawnSync(process.execPath, ['-r', pre, guion, ...args],
    { cwd: repo, env: ENV, encoding: 'utf8', timeout: TOPE_MS, killSignal: 'SIGKILL', windowsHide: true });
  const args = ['mech-check', '--repo', repo, '--story', story, '--files', 'tests/algo.test.js'];
  const esperado = aArchivo(PIPELINE, args, { cwd: repo }).status;
  const win = correr(falla('win32'), PIPELINE, args);
  terminoATiempo(win, 'mech-check (win32)');
  assert.equal(win.status, esperado, win.stderr);
  assert.doesNotMatch(win.stderr, /no pude escribir/);
  const mac = correr(falla('darwin'), PIPELINE, args);
  assert.equal(mac.status, 1, mac.stderr);
  assert.match(mac.stderr, /no pude escribir la salida/);
  const cuentaWin = correr(falla('win32'), REVIEW_LOAD, ['--json', '--timeout-ms', '2000']);
  terminoATiempo(cuentaWin, 'review-load (win32)');
  assert.equal(cuentaWin.status, 0, cuentaWin.stderr);
  const cuentaMac = correr(falla('darwin'), REVIEW_LOAD, ['--json', '--timeout-ms', '2000']);
  assert.equal(cuentaMac.status, 1, cuentaMac.stderr);
});
