'use strict';
/**
 * slow-clock.test.js — el reloj más lento con que una prueba corre un programa (scripts/tests/lib/slow-clock.js): el
 * programa con su tope corto llega a leer a uno que tarda, y a uno que no contesta lo sigue cortando.
 *
 * stable-data: el programa de mentira lee el reloj a propósito, que es lo que se prueba; ningún resultado depende del día.
 * reloj: el tope de medio segundo es del programa de mentira; la prueba mira qué contesta, no cuánto tarda.
 * Correr: node --test scripts/tests/slow-clock.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const { slowClockEnv, slowTime, stretchTimeout } = require('./lib/slow-clock.js');

const HANG_MS = 120000;
function run(program, factor, env = {}) {
  const r = spawnSync(process.execPath, ['-e', program], { env: { ...process.env, ...slowClockEnv(factor), ...env }, encoding: 'utf8', timeout: HANG_MS, windowsHide: true });
  assert.strictEqual(r.status, 0, `el programa no terminó bien (salida ${r.status}): ${r.stderr}`);
  return r.stdout.trim();
}

// un programa con medio segundo de tope para leer a otro
const READS_ANOTHER = `
  const { spawnSync } = require('child_process');
  const deadline = Date.now() + 500;
  const r = spawnSync(process.execPath, ['-e', process.env.OTHER], { timeout: deadline - Date.now(), encoding: 'utf8', windowsHide: true });
  console.log(r.status === 0 ? r.stdout.trim() : 'no llegué: ' + r.error.code);`;
const ANSWERS_LATE = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); console.log('contesté');";
const NEVER_ANSWERS = 'setInterval(() => {}, 1000);';

test('elTopeDelPrograma_DejaLlegarAlQueTarda', () => {
  assert.strictEqual(run(READS_ANOTHER, 200, { OTHER: ANSWERS_LATE }), 'contesté');
  // con el reloj de verdad, el mismo programa no llega: es lo que le pasa en una máquina lenta
  assert.strictEqual(run(READS_ANOTHER, 1, { OTHER: ANSWERS_LATE }), 'no llegué: ETIMEDOUT');
});

test('elTopeDelPrograma_SigueCortandoAlQueNoContesta', () => {
  assert.strictEqual(run(READS_ANOTHER, 4, { OTHER: NEVER_ANSWERS }), 'no llegué: ETIMEDOUT');
});

test('elPlazoDeUnTemporizador_TambienSeEstira', () => {
  // al vencer corta al otro: si siguiera, terminaría después que la prueba y, con la cobertura puesta, dejaría la suya en
  // la carpeta temporal que Node ya había borrado
  const program = `
    const clock = setTimeout(() => { console.log('venció'); other.kill(); process.exit(0); }, 100);
    const other = require('child_process').spawn(process.execPath, ['-e', process.env.OTHER], { stdio: 'ignore', windowsHide: true })
      .on('exit', () => { clearTimeout(clock); console.log('decidió'); });`;
  assert.strictEqual(run(program, 1000, { OTHER: ANSWERS_LATE }), 'decidió');
  assert.strictEqual(run(program, 1, { OTHER: ANSWERS_LATE }), 'venció');
});

test('lasFechas_SalenDelMismoReloj_YElHijoYElHiloLoSiguen', () => {
  // con un factor enorme el reloj queda quieto en su comienzo: se compara sin que importe cuánto tarda la máquina
  const program = `
    const { Worker } = require('worker_threads');
    const child = require('child_process').spawnSync(process.execPath, ['-p', 'Date.now()'], { encoding: 'utf8', windowsHide: true });
    const start = Date.now();
    new Worker("require('worker_threads').parentPort.postMessage(Date.now())", { eval: true }).on('message', (thread) => console.log(JSON.stringify({
      child: Number(child.stdout) === start, thread: thread === start, date: new Date().getTime() === start,
      given: new Date(5).getTime(), parsed: Date.parse('1970-01-01T00:00:00.007Z'), isDate: new Date() instanceof Date })));`;
  assert.deepStrictEqual(JSON.parse(run(program, 1e12)), { child: true, thread: true, date: true, given: 5, parsed: 7, isDate: true });
});

test('laCuentaDelReloj_YLosArgumentosQueSeEstiran', () => {
  assert.strictEqual(slowTime(1000, 1000, 12), 1000);
  assert.strictEqual(slowTime(61000, 1000, 12), 6000);
  assert.deepStrictEqual(stretchTimeout(['git', ['status'], { timeout: 5000, cwd: '.' }], 12), ['git', ['status'], { timeout: 60000, cwd: '.' }]);
  // sin plazo, o con el plazo en cero (que es «sin plazo»), quedan como estaban
  assert.deepStrictEqual(stretchTimeout(['git', ['status'], { timeout: 0 }], 12), ['git', ['status'], { timeout: 0 }]);
  assert.deepStrictEqual(stretchTimeout(['git status'], 12), ['git status']);
});
