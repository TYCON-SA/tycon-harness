#!/usr/bin/env node
'use strict';
// with-retry.js — la forma única de reintentar una descarga en la CI.
//
//   node scripts/ci/with-retry.js --tries <n> --pause <s> [--timeout <s>] -- <comando> [argumentos…]
//
// Corre el comando hasta n veces, con s segundos entre un intento y el siguiente, y sale con el código del último. Dice
// cada intento por la salida de error. Cada intento tiene tope (--timeout, 600 s si no se dice): un servidor que se
// cuelga sin contestar cuenta como un intento fallido (sale 124) y se reintenta, como uno que corta. Con n menor que 1,
// un tope menor que 1, sin `--`, sin comando o con una opción que no conoce, sale 2 con el uso y no corre nada.
//
// Por qué existe: un corte de un minuto del otro lado (la base de sumas de Go, un registro de imágenes) tira un pedido
// de la cola entera. Cada paso armaba su propio bucle; éste es uno solo, en Node, para que ande igual en los trabajos de
// Linux y de Windows. La regla que pide reintentar vive en scripts/ci/check-public-workflow.js (`downloadWithoutRetry`),
// y la prueba que la aplica a toda la CI es scripts/tests/ci-downloads.test.js. Un paso del ci.yml que corre antes del
// public-ci.sh de la base no lo usa: ahí no corre código del pedido, y el reintento va en un bucle dentro del paso.
//
// El comando corre sin una consola en el medio: los argumentos le llegan tal cual. En Windows eso pide un ejecutable
// (`go.exe`, `node.exe`, `curl.exe`): `npm`, `npx` y cualquier `.cmd` o `.bat` van con `cmd /c` (Node no los busca ni los
// lanza sin consola), y el mensaje lo dice. Un comando que no existe sale 127, y uno que existe y no se puede lanzar (sin
// permiso de ejecución, por ejemplo), 126: los dos lo dicen y no se reintentan, porque esperar no los arregla. Uno
// cortado por una señal sale 128 más el número de la señal, y lo dice.
const { spawnSync } = require('child_process');
const os = require('os');

const USAGE = 'uso: node scripts/ci/with-retry.js --tries <n> --pause <segundos> [--timeout <segundos>] -- <comando> [argumentos…]';
const DEFAULT_TIMEOUT = 600;

/** Lee los argumentos: { tries, pause, timeout, cmd, args } o { error }. No corre nada. */
function parseArgs(argv) {
  const sep = argv.indexOf('--');
  if (sep < 0) return { error: 'falta `--` antes del comando' };
  const opts = argv.slice(0, sep);
  const [cmd, ...args] = argv.slice(sep + 1);
  if (!cmd) return { error: 'falta el comando después de `--`' };
  let tries = null;
  let pause = 0;
  let timeout = DEFAULT_TIMEOUT;
  for (let i = 0; i < opts.length; i++) {
    const o = opts[i];
    const v = opts[i + 1];
    if (o === '--tries' || o === '--pause' || o === '--timeout') {
      if (v === undefined || !/^\d+$/.test(v)) return { error: `${o} pide un número entero, no «${v === undefined ? '' : v}»` };
      if (o === '--tries') tries = Number(v); else if (o === '--pause') pause = Number(v); else timeout = Number(v);
      i++;
    } else {
      return { error: `no conozco la opción «${o}»` };
    }
  }
  if (tries === null) return { error: 'falta --tries' };
  if (tries < 1) return { error: `--tries tiene que ser 1 o más, no ${tries}` };
  if (timeout < 1) return { error: `--timeout tiene que ser 1 o más, no ${timeout}` };
  return { tries, pause, timeout, cmd, args };
}

/** Espera s segundos sin ocupar el procesador. */
function sleepSeconds(s) {
  if (s > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
}

/**
 * El código de salida de un intento: el del proceso, 124 si pasó el tope, 127 si no existe, 126 si existe y no se pudo
 * lanzar (sin permiso, por ejemplo), 128 + señal si lo cortaron.
 */
function exitCodeOf(r) {
  if (r.error && r.error.code === 'ETIMEDOUT') return 124;
  if (r.error) return r.error.code === 'ENOENT' ? 127 : 126;
  if (r.status !== null && r.status !== undefined) return r.status;
  const n = r.signal && os.constants.signals[r.signal];
  return n ? 128 + n : 1;
}

/** Si el intento ni siquiera arrancó: eso no lo arregla esperar, y no se reintenta. */
function couldNotLaunch(r) {
  return Boolean(r.error && r.error.code !== 'ETIMEDOUT');
}

/** Por qué falló un intento, dicho para una persona. */
function whyFailed(r, cmd, code, timeout, platform = process.platform) {
  const e = r.error && r.error.code;
  if (e === 'ETIMEDOUT') return `pasó el tope de ${timeout} s sin terminar`;
  if ((e === 'ENOENT' || e === 'EINVAL') && platform === 'win32') return `no pude lanzar «${cmd}»: en Windows, npm, npx y los .cmd o .bat van con \`cmd /c\``;
  if (e === 'ENOENT') return `no encontré «${cmd}»`;
  if (r.error) return `no pude lanzar «${cmd}»: ${e || 'sin código'}${r.error.message ? ` (${r.error.message})` : ''}`;
  if ((r.status === null || r.status === undefined) && r.signal) return `lo cortó la señal ${r.signal}`;
  return `salió ${code}`;
}

/**
 * Corre el comando hasta `tries` veces, cada intento con tope de `timeout` segundos. Devuelve el código del último.
 * deps (para la prueba): spawn(cmd, args, timeoutMs) → resultado de spawnSync · sleep(s) · err(texto) · platform.
 */
function run({ tries, pause, timeout = DEFAULT_TIMEOUT, cmd, args }, deps = {}) {
  const spawn = deps.spawn || ((c, a, ms) => spawnSync(c, a, { stdio: 'inherit', timeout: ms, killSignal: 'SIGTERM' }));
  const sleep = deps.sleep || sleepSeconds;
  const err = deps.err || ((t) => process.stderr.write(`${t}\n`));
  const shown = [cmd, ...args].join(' ');
  let code = 1;
  for (let i = 1; i <= tries; i++) {
    err(`with-retry: intento ${i} de ${tries}: ${shown}`);
    const r = spawn(cmd, args, timeout * 1000);
    code = exitCodeOf(r);
    if (code === 0) return 0;
    const why = whyFailed(r, cmd, code, timeout, deps.platform);
    if (couldNotLaunch(r)) {
      err(`with-retry: ${why}; no lo reintento, porque no es un corte de la red; salgo con ${code}`);
      return code;
    }
    if (i < tries) {
      err(`with-retry: el intento ${i} ${why}; espero ${pause} s y vuelvo a probar`);
      sleep(pause);
    } else {
      err(`with-retry: ${shown} falló en los ${tries} intentos (el último ${why}); salgo con ${code}`);
    }
  }
  return code;
}

function main(argv) {
  const p = parseArgs(argv);
  if (p.error) {
    process.stderr.write(`with-retry: ${p.error}\n${USAGE}\n`);
    return 2;
  }
  return run(p);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseArgs, run, exitCodeOf, whyFailed, USAGE, DEFAULT_TIMEOUT };
