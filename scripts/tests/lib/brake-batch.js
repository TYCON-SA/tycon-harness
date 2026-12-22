'use strict';
/**
 * brake-batch.js — juzga varios comandos con un freno de consola en UNA lanzada de node, para las pruebas.
 *
 * Por qué: una suite que lanza el freno una vez por caso paga el arranque de un proceso por caso, y en Windows cada
 * proceso que arranca lo revisa el antivirus. prod-guard-false-stops.test.js lanzaba unos 800 (y el freno, otro hijo por
 * cada uno que nombra algo protegido): en la CI de Windows tardaba de 444 a más de 600 s, su tope (T-1954).
 *
 * Cómo: la prueba lanza ESTE archivo una vez por tanda, con el ambiente de su casa de prueba (la casa de verdad del
 * proceso es la falsa: os.homedir() no lee el ambiente de un hilo). Por la entrada recibe
 * `{ guard, argv, timeoutMs, events: [<el evento de cada caso>] }`, y juzga cada evento en un hilo propio (worker_threads),
 * de a uno: cada hilo carga el freno desde cero, con su propio registro de módulos, y lee el evento por su entrada
 * estándar, como el proceso suelto. Contesta por la salida un JSON: por evento `{ status, stderr, stdout, ms, timedOut }`.
 *
 * `argv` va detrás del nombre del freno en el hilo. Al freno de producción se le pasa `--under-watch`: decide en el
 * hilo, sin lanzar el proceso vigilado que el freno suelto lanza para cortarse a los 6 s; ese tope lo cubre
 * prod-guard-slow-clock.test.js. El reloj propio del freno (5 s) arranca con el hilo y corre igual que en el proceso.
 *
 * `timedOut`: el hilo no contestó en `timeoutMs` y se lo cortó (`status` null). Es distinto de un freno que contestó 0:
 * uno es la máquina lenta, el otro un comando que pasó.
 */
const fs = require('fs');
const { Worker } = require('worker_threads');
const { performance } = require('perf_hooks');

function judge(guard, argv, event, timeoutMs) {
  return new Promise((resolve) => {
    // reloj: lo que tardó el caso sólo va al mensaje de un caso que falla; no decide nada
    const started = performance.now();
    // Un hilo arranca con unos 4 MB de pila y el proceso suelto con 1: con 1 MB, un comando muy anidado desborda en el
    // hilo antes o igual que suelto, nunca después.
    const worker = new Worker(guard, { argv, stdin: true, stdout: true, stderr: true, resourceLimits: { stackSizeMb: 1 } });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let code = null;
    let pending = 3;
    const done = () => {
      pending -= 1;
      if (pending > 0) return;
      clearTimeout(clock);
      resolve({ status: timedOut ? null : code, stderr, stdout, ms: Math.round(performance.now() - started), timedOut });
    };
    const clock = setTimeout(() => { timedOut = true; worker.terminate(); }, timeoutMs);
    worker.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; }).on('end', done);
    worker.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; }).on('end', done);
    worker.on('error', (e) => { stderr += `\n${(e && e.stack) || e}`; });
    worker.on('exit', (exitCode) => { code = exitCode; done(); });
    worker.stdin.end(event);
  });
}

async function main() {
  const job = JSON.parse(fs.readFileSync(0, 'utf8'));
  const results = [];
  for (const event of job.events) results.push(await judge(job.guard, job.argv || [], event, job.timeoutMs));
  fs.writeSync(1, JSON.stringify(results));
}

main().then(() => process.exit(0), (e) => { fs.writeSync(2, `brake-batch.js: ${(e && e.stack) || e}\n`); process.exit(3); });
