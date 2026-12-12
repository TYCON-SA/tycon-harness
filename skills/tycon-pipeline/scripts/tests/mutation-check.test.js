#!/usr/bin/env node
'use strict';
/**
 * mutation-check.test.js — el resultado del chequeo de mutantes llega entero a quien lo lee (T-827).
 *
 * Con la salida en un caño, `console.log` seguido de `process.exit` cortaba el JSON en los primeros 64 KB: el portón no
 * lo podía leer y daba el chequeo por no medido, con los mutantes ya medidos. Y quien lo lee, `lib/mutation-gate.js`,
 * tenía el tope de Node (1 MB), que se pasa con dos renglones largos. Una salida que ni así entra es «no medido», y quien
 * lee puede irse antes de tiempo sin cambiar el código de salida. La suite grande del chequeo es
 * test-mutation-check.js; ésta fija sólo la salida.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/mutation-check.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures', 'mutation');
// las fechas fijas de los commits del repo de prueba, y sin el mantenimiento automático de git
const FECHA = '2026-01-01T00:00:00Z';
// el tope de cada corrida del chequeo: una regresión que lo deje esperando falla acá, con su nombre, y no en el tope de la suite
const TOPE_MS = 120000;
const ENV_GIT = { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };

function git(args, cwd) {
  const r = spawnSync('git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
}

/** Un repo con calc.js y su prueba como renglones agregados; `cambiar` toca el texto de calc.js. */
function repoDePrueba(cambiar = (t) => t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-mutsalida-'));
  git(['init', '-q'], dir);
  git(['config', 'user.email', 'test@example.invalid'], dir);
  git(['config', 'user.name', 'tycon-test'], dir);
  git(['config', 'commit.gpgsign', 'false'], dir);
  fs.writeFileSync(path.join(dir, 'calc.js'), "'use strict';\n");
  fs.writeFileSync(path.join(dir, 'calc.test.js'), "'use strict';\n");
  git(['add', '.'], dir);
  git(['commit', '-q', '-m', 'base'], dir);
  fs.writeFileSync(path.join(dir, 'calc.js'), cambiar(fs.readFileSync(path.join(FIXTURES, 'calc.js'), 'utf8')));
  fs.copyFileSync(path.join(FIXTURES, 'calc.test.js'), path.join(dir, 'calc.test.js'));
  fs.copyFileSync(path.join(FIXTURES, 'story-con-tests.md'), path.join(dir, 'story-con-tests.md'));
  return dir;
}

test('T-827 Salida_JsonDeMasDe64KB_LlegaEnteraPorUnCanio @T-827', () => {
  const largo = 'x'.repeat(40 * 1024);
  const dir = repoDePrueba((t) => t.replace('if (a >= 1) {', `if (a >= 1) { // ${largo}`));
  try {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'mutation-check.js'), '--repo', dir, '--story', path.join(dir, 'story-con-tests.md'), '--json'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: TOPE_MS });
    let j;
    assert.doesNotThrow(() => { j = JSON.parse(r.stdout); }, `el JSON llegó cortado (${r.stdout.length} bytes)\n${r.stderr}`);
    assert.ok(r.stdout.length > 64 * 1024, `la salida tiene que pasar de 64 KB para que la prueba mida algo (${r.stdout.length} bytes)`);
    assert.ok(j.survived.some((m) => String(m.before).includes(largo)), 'el sobreviviente trae su renglón entero');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-827 Salida_Texto_LlegaEnteraYConSuCodigo @T-827', () => {
  const dir = repoDePrueba();
  try {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'mutation-check.js'), '--repo', dir, '--story', path.join(dir, 'story-con-tests.md')], { encoding: 'utf8', timeout: TOPE_MS });
    assert.match(r.stdout, /^mutantes: \d+ · muertos: \d+ · sobrevivientes: \d+ · veredicto: /m, r.stderr);
    assert.match(r.stdout, /SOBREVIVIÓ calc\.js:/, 'la lista de sobrevivientes sale entera');
    assert.ok(r.stdout.endsWith('\n'));
    assert.equal(r.status, 0, 'con un muerto y sobrevivientes, el código de salida es el de siempre');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-827 Portón_SalidaDeMasDe1MB_SeLeeEntera @T-827', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-mutsalida-'));
  try {
    const falso = path.join(dir, 'chequeo-falso.js');
    // un chequeo que contesta un JSON de 2 MB, como uno con varios renglones largos
    fs.writeFileSync(falso, "const r = { total: 1, killed: 1, survived: [], skipped: [{ file: 'a.js', line: 1, reason: 'x'.repeat(2 * 1024 * 1024) }], verdict: 'OK' };\n"
      + 'process.stdout.write(JSON.stringify(r), () => process.exit(0));\n');
    const out = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js')).defaultInvokeCheck({ scriptPath: falso, repo: dir, storyPath: path.join(dir, 's.md'), maxMutants: 1 });
    assert.equal(out.code, 0);
    assert.ok(out.result, `el portón no pudo leer la salida: ${out.parseError}`);
    assert.equal(out.result.skipped[0].reason.length, 2 * 1024 * 1024);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-827 Portón_SalidaDeMasDe64MB_EsNoMedido @T-827', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-mutsalida-'));
  try {
    const falso = path.join(dir, 'chequeo-falso.js');
    // un JSON sano que pasa el tope: no se puede leer entero, y eso no es ni un pase, ni un freno, ni una excepción
    fs.writeFileSync(falso, "const r = { total: 1, killed: 1, survived: [], skipped: [{ file: 'a.js', line: 1, reason: 'x'.repeat(65 * 1024 * 1024) }], verdict: 'OK' };\n"
      + 'process.stdout.write(JSON.stringify(r), () => process.exit(0));\n');
    const out = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js')).defaultInvokeCheck({ scriptPath: falso, repo: dir, storyPath: path.join(dir, 's.md'), maxMutants: 1 });
    assert.deepEqual([out.code, out.result, out.timedOut], [2, null, false], 'el portón lo toma por la rama de «sin resultado», que avisa y no frena');
    assert.match(out.parseError, /pasó de 64 MB/, 'el motivo dice qué pasó');
    // el portón: avisa «no medido» con el motivo, lo anota, y no frena
    const entries = [];
    const lines = [];
    const r = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js')).runMutationGate({
      marker: { storyId: '9.9', repoPath: dir, storyPath: 's.md' }, opts: [], env: {},
      appendLog: (_f, o) => entries.push(o), log: (...a) => lines.push(a.join(' ')),
      destinosDe: () => [dir], invokeCheck: () => out,
    });
    assert.equal(r.block, false);
    assert.deepStrictEqual(entries.map((e) => e.status), ['warn-unparsed']);
    assert.match(lines.join('\n'), /NO MEDIDO .*pasó de 64 MB/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-827 Salida_QuienLeeSeVa_ConservaElCodigo @T-827', { timeout: TOPE_MS }, async (t) => {
  const largo = 'x'.repeat(40 * 1024);
  const dir = repoDePrueba((txt) => txt.replace('if (a >= 1) {', `if (a >= 1) { // ${largo}`));
  let corriendo = null;
  try {
    const hijo = spawn(process.execPath, [path.join(SCRIPTS, 'mutation-check.js'), '--repo', dir, '--story', path.join(dir, 'story-con-tests.md'), '--json'],
      // al vencer el tope de la prueba, el hijo muere y el `await` termina
      { stdio: ['ignore', 'pipe', 'pipe'], signal: t.signal });
    corriendo = hijo;
    hijo.stdout.destroy();
    let err = '';
    hijo.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    const code = await new Promise((ok, mal) => { hijo.on('error', mal); hijo.on('close', ok); });
    // un error de la salida sin atender sale 1, que acá quiere decir «ningún mutante murió»
    assert.equal(code, 0, err);
    assert.doesNotMatch(err, /Error: write EPIPE|Unhandled/, 'el caño cerrado no tumba al chequeo');
    assert.match(err, /la salida no se pudo escribir entera/, 'y lo dice');
  } finally {
    if (corriendo && corriendo.exitCode === null) corriendo.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-827 Salida_Descartados_SinSuRenglon @T-827', () => {
  // un renglón largo y un solo mutante para correr: los demás se descartan, y la salida no los repite enteros
  const largo = 'y'.repeat(40 * 1024);
  const dir = repoDePrueba((t) => t.replace('if (a >= 1) {', `if (a >= 1) { // ${largo}`));
  try {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'mutation-check.js'), '--repo', dir, '--story', path.join(dir, 'story-con-tests.md'), '--json', '--max-mutants', '1'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: TOPE_MS });
    const j = JSON.parse(r.stdout);
    assert.ok(j.skipped.length > 0, `tiene que haber descartados para que la prueba mida algo\n${r.stderr}`);
    for (const s of j.skipped) {
      assert.deepStrictEqual(Object.keys(s).sort(), ['file', 'line', 'operator', 'reason'], JSON.stringify(s).slice(0, 200));
    }
    assert.ok(!r.stdout.includes(largo.repeat(2)) && r.stdout.split(largo).length - 1 <= 2, 'el renglón largo sale, a lo sumo, en el mutante que se corrió');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
