#!/usr/bin/env node
/**
 * Lanza un gancho del banco fuera del árbol de procesos de quien corre el banco, sin pasar por un shell.
 *
 * Lo corre `lanzarGancho` de runner.js en dos papeles, el primer argumento:
 *   - `madre` <entrada> <salida> <error> <codigo> <bin> [args…]: abre a la vigía con los mismos argumentos y sale.
 *     El banco la lanza en un grupo de procesos propio, así cortar el grupo corta también a la vigía y al gancho.
 *   - `vigia` <pid de la madre> <entrada> <salida> <error> <codigo> <bin> [args…]: espera a que la madre se vaya (queda
 *     colgando del sistema, no del banco), corre el gancho con la entrada y las salidas en esos archivos y escribe su
 *     código de salida en <codigo>, un número y un fin de renglón. Un gancho cortado por una señal da 128 + la señal y uno
 *     que no se pudo lanzar da 127, lo mismo que diría un shell.
 */
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

function vigia(madre, [entrada, salida, error, codigo, bin, ...args]) {
  while (vivo(madre)) dormir(1);
  const fds = [fs.openSync(entrada, 'r'), fs.openSync(salida, 'w'), fs.openSync(error, 'w')];
  const r = spawnSync(bin, args, { stdio: fds });
  let status = r.status;
  if (status == null) status = r.signal ? 128 + (os.constants.signals[r.signal] || 0) : 127;
  fs.writeFileSync(codigo, `${status}\n`);
}

const [papel, ...resto] = process.argv.slice(2);
if (papel === 'madre') {
  spawn(process.execPath, [__filename, 'vigia', String(process.pid), ...resto], { stdio: 'ignore' }).unref();
} else if (papel === 'vigia') {
  vigia(Number(resto[0]), resto.slice(1));
} else {
  process.stderr.write('uso: detach-hook.js madre|vigia …\n');
  process.exitCode = 2;
}
