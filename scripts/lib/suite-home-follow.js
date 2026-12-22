'use strict';
/**
 * suite-home-follow.js — en Windows, cuando una prueba cambia `HOME`, `USERPROFILE` lleva la misma carpeta.
 *
 * Node saca la carpeta personal de `USERPROFILE` en Windows, y de `HOME` en Mac y Linux. Una prueba que arma su casa de
 * juguete sólo en `HOME` deja que el programa que lanza lea y escriba en la carpeta de quien corre. `entornoDeSuite`
 * (lab-home.js) carga este archivo con `NODE_OPTIONS`, sólo en Windows, en cada Node que lanza una suite.
 *
 * Sigue a `HOME` sólo si cambió desde lo último visto y nadie puso `USERPROFILE` por su cuenta. Lo último visto viaja en
 * `SUITE_HOME_SEEN` (la `HOME`) y `SUITE_PROFILE_SEEN` (la `USERPROFILE`), y se mueve con cada cambio: una prueba que
 * cambia de casa dos veces queda bien las dos. Los nombres no empiezan con `TYCON_` porque muchas suites le sacan esas
 * variables al programa que lanzan.
 *
 * Cada vez que actúa agrega un renglón JSON a `SUITE_HOME_LOG`: el programa, la casa anterior y la nueva. Nunca escribe en
 * la salida, que las pruebas comparan. El corredor muestra el resumen (`casasSeguidas`, en lab-home.js).
 *
 * No alcanza a un Node que no recibe `NODE_OPTIONS`: `env -i`, un ambiente armado a mano o una prueba que la pisa.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { nativePath, samePath, sameFile } = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js');

const env = process.env;
const { appendFileSync } = fs;
const homedir = os.homedir;

function note(from, to) {
  if (!env.SUITE_HOME_LOG) return;
  // con `-e`, argv[1] es el primer argumento y no un programa
  const inline = process.execArgv.some((a) => /^(-e|-p|-pe|--eval|--print)(=|$)/.test(a));
  const program = process.argv[1] && !inline ? path.basename(process.argv[1]) : 'node -e';
  // sin poder anotar, la prueba sigue: un renglón de menos no cambia lo que mide
  try { appendFileSync(env.SUITE_HOME_LOG, `${JSON.stringify({ program, from, to })}\n`); } catch { /* ver arriba */ }
}

function follow() {
  if (!env.HOME || !env.SUITE_PROFILE_SEEN || samePath(env.HOME, env.SUITE_HOME_SEEN)) return;
  // `sameFile` mira el disco: Git Bash puede devolver con el nombre largo una que recibió con el corto (`RUNNER~1`)
  if (sameFile(env.HOME, env.SUITE_HOME_SEEN) || !sameFile(env.USERPROFILE, env.SUITE_PROFILE_SEEN)) return;
  const from = env.USERPROFILE;
  const to = nativePath(env.HOME);
  env.SUITE_HOME_SEEN = to;
  if (sameFile(from, to)) return;
  env.USERPROFILE = to;
  env.SUITE_PROFILE_SEEN = to;
  note(from, to);
}

follow();
// se carga antes que cualquier módulo, así que un `import` de `os` ya encuentra ésta
os.homedir = () => { follow(); return env.USERPROFILE || homedir(); };
