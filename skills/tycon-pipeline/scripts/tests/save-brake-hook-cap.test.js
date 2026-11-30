'use strict';
/**
 * save-brake-hook-cap.test.js — en save-brake.test.js, los ganchos que corren de a varios tienen tope: uno que no
 * termina se mata con su grupo de procesos (lo que lanzó también) y el caso da rojo diciendo qué gancho se colgó.
 *
 * Corre un caso de save-brake.test.js (T4 de la 8.151, que lanza sus ganchos de a varios) con un gancho de juguete que
 * no termina y lanza un nieto que tampoco termina, y con el tope achicado (las dos variables que la suite lee para
 * esto). Vive aparte de save-brake.test.js porque esa suite es de las bajadas (scripts/tests/slow-suites-goal.json): no
 * se le suman casos.
 *
 *   T1 GanchoColgado_RojoYSinProcesosVivos — la suite da rojo con el mensaje del tope y no queda ningún proceso vivo
 *
 * 🔴 Falla con: un gancho colgado que cuelga la suite, que da rojo sin decir cuál, o que deja vivo al gancho o a lo
 *    que lanzó.
 * stable-data: no compara con el reloj; espera al tope de 2 s que fija para el gancho de juguete.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SUITE = path.join(__dirname, 'save-brake.test.js');

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('GanchoColgado_RojoYSinProcesosVivos (T1)', (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-tope-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const pids = path.join(d, 'pids');
  fs.mkdirSync(pids);
  const casa = path.join(d, 'casa');
  fs.mkdirSync(casa);
  // el gancho de juguete: anota su pid, lanza un nieto que anota el suyo, y ninguno de los dos termina
  const juguete = path.join(d, 'gancho-colgado.js');
  fs.writeFileSync(juguete, [
    "const fs = require('fs'); const path = require('path'); const { spawn } = require('child_process');",
    `const dir = ${JSON.stringify(pids)};`,
    "fs.writeFileSync(path.join(dir, `gancho-${process.pid}`), '');",
    "const nieto = spawn(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(dir)} + '/nieto-' + process.pid, ''); setInterval(() => {}, 1000)`], { stdio: 'ignore' });",
    'nieto.unref();',
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  // sin NODE_TEST_CONTEXT: con él, node --test adentro de una prueba no corre la suite
  const { NODE_TEST_CONTEXT, ...ambiente } = process.env;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-name-pattern=PestanaQuePregunta_Y_PestanaSinPreguntas', SUITE], {
    encoding: 'utf8', timeout: 120000,
    env: { ...ambiente, HOME: casa, USERPROFILE: casa, TYCON_SAVE_BRAKE_TEST_HOOK: juguete, TYCON_SAVE_BRAKE_TEST_HOOK_MS: '2000' },
  });
  const salida = `${r.stdout}${r.stderr}`;
  assert.ok(r.status !== null, `la suite no terminó: ${salida.slice(-2000)}`);
  assert.notStrictEqual(r.status, 0, `con el gancho colgado la suite da rojo: ${salida.slice(-2000)}`);
  assert.match(salida, /el gancho no terminó en 2000 ms/, 'el rojo dice que el gancho se colgó y con qué tope');
  const anotados = fs.readdirSync(pids);
  assert.ok(anotados.some((f) => f.startsWith('gancho-')) && anotados.some((f) => f.startsWith('nieto-')), `el juguete corrió: ${anotados}`);
  // un proceso muerto puede tardar un instante en desaparecer (lo recoge su padre o el sistema): hasta 3 s
  let vivos = anotados.map((f) => Number(f.split('-')[1])).filter(vivo);
  for (let i = 0; i < 30 && vivos.length; i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    vivos = vivos.filter(vivo);
  }
  // si algo quedó vivo, se mata acá para no dejarlo en la máquina, y la prueba da rojo igual
  for (const pid of vivos) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
  assert.deepStrictEqual(vivos, [], 'ningún proceso del gancho colgado queda vivo');
});
