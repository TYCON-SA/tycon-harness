'use strict';
/**
 * cleanup-retry.js — en Windows, la limpieza de una prueba espera a que suelten sus archivos.
 *
 * Windows no deja borrar una carpeta mientras un proceso tiene abierto algo de adentro, o la tiene como carpeta de trabajo.
 * Un proceso que termina un instante después que la prueba la pone en rojo sin que nada esté roto. El corredor de las
 * portables (portable-suites.test.sh) carga este archivo con `NODE_OPTIONS`, sólo en Windows, en cada Node de una suite.
 *
 * Reintenta un borrado sólo si se cumplen las tres:
 *   · el borrado ya falló, y porque algo está tomado (`IN_USE`);
 *   · lo que se borra está adentro de la carpeta temporal de la suite;
 *   · lo pidió una prueba: todos los archivos de la pila son de una carpeta `tests/` de este repo.
 * El borrado que hace el código del arnés tiene su propio archivo en la pila, también cuando corre adentro del proceso de
 * la prueba: falla al primer intento, y la prueba lo ve. Si lo tomado no se suelta en `ATTEMPTS` intentos, sale el error
 * original.
 *
 * Cada vez que un borrado necesitó más de un intento queda un renglón JSON en `SUITE_CLEANUP_LOG`: qué se borraba, quién
 * lo pidió, el error y cuántos intentos. Nunca escribe en la salida, que las pruebas comparan; el corredor muestra lo
 * anotado (`notes`). Sin esa variable, cargar este archivo no cambia nada.
 *
 * No alcanza a lo que borra bash, ni a un Node lanzado con un ambiente que no trae `NODE_OPTIONS`.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const LOG_VAR = 'SUITE_CLEANUP_LOG';
const IN_USE = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY']);
// diez segundos de espera en total: alcanza para que un proceso termine, y uno colgado sigue saliendo rojo
const ATTEMPTS = 100;
const PAUSE_MS = 100;

const pauseSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pauseAsync = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/**
 * Los archivos de la pila de quien llamó a `below`, del más cercano al más lejano, sin los de Node. El código armado con
 * `eval` o `new Function` no tiene archivo: va como `[eval]`, que no es de una prueba.
 */
function callers(below) {
  const { stackTraceLimit, prepareStackTrace } = Error;
  const holder = {};
  try {
    Error.stackTraceLimit = Infinity;
    Error.prepareStackTrace = (_, sites) => sites.map((s) => s.getFileName() || (s.isEval() ? '[eval]' : null));
    Error.captureStackTrace(holder, below);
    return holder.stack.filter((f) => f && !f.startsWith('node:')).map((f) => (f.startsWith('file:') ? fileURLToPath(f) : f));
  } finally {
    Error.stackTraceLimit = stackTraceLimit;
    Error.prepareStackTrace = prepareStackTrace;
  }
}

/**
 * Cambia los borrados de `target` (el `fs` de Node, o uno de mentira en las pruebas) por los que reintentan. `tmp` es la
 * carpeta temporal de la suite, `root` la del repo y `log` dónde se anota.
 */
function install(target, { tmp, root, log, pause = pauseSync, pausePromise = pauseAsync }) {
  // la regla de rutas del arnés: en Windows no distingue mayúsculas ni el sentido de la barra
  const { insideOf, relativeInside, realPath } = require('../../../skills/tycon-pipeline/scripts/lib/path-resolver.js');
  // una prueba nombra su carpeta como la da el sistema o ya resuelta: valen las dos
  const roots = [tmp, realPath(tmp)].filter(Boolean).map((dir) => insideOf(dir, { strict: true }));
  const inTmp = (p) => roots.some((inside) => inside(p));
  // `[eval]` y lo que no es un archivo no son una prueba
  const isTest = (file) => {
    const rel = path.isAbsolute(file) ? relativeInside(root, file) : null;
    return rel !== null && rel.split('/').slice(0, -1).includes('tests');
  };
  const { appendFileSync } = fs;
  const retries = (error, p, files) => Boolean(error) && IN_USE.has(error.code) && typeof p === 'string'
    && inTmp(path.resolve(p)) && files.length > 0 && files.every(isTest);
  const note = (p, files, error, attempts, ok) => {
    // sin poder anotar, el borrado sigue su curso: un renglón de menos no cambia lo que mide la prueba
    try { appendFileSync(log, `${JSON.stringify({ test: path.basename(files[0]), target: path.basename(p), code: error.code, attempts, ok })}\n`); } catch { /* ver arriba */ }
  };

  for (const name of ['rmSync', 'rmdirSync', 'unlinkSync']) {
    const original = target[name];
    target[name] = function removal(p, ...rest) {
      let first;
      try { return original.call(this, p, ...rest); } catch (e) { first = e; }
      const files = callers(removal);
      if (!retries(first, p, files)) throw first;
      for (let attempt = 2; attempt <= ATTEMPTS; attempt++) {
        pause(PAUSE_MS);
        try {
          original.call(this, p, ...rest);
        } catch (e) {
          if (IN_USE.has(e.code)) continue;
          // ya no está: lo que quedaba se terminó de borrar
          if (e.code !== 'ENOENT') throw e;
        }
        note(p, files, first, attempt, true);
        return undefined;
      }
      note(p, files, first, ATTEMPTS, false);
      throw first;
    };
  }

  const originalRm = target.promises.rm;
  target.promises.rm = async function removal(p, ...rest) {
    // la pila se mira al llamar: después de esperar, ya no dice quién lo pidió
    const files = callers(removal);
    let first;
    try { return await originalRm.call(this, p, ...rest); } catch (e) { first = e; }
    if (!retries(first, p, files)) throw first;
    for (let attempt = 2; attempt <= ATTEMPTS; attempt++) {
      await pausePromise(PAUSE_MS);
      try {
        await originalRm.call(this, p, ...rest);
      } catch (e) {
        if (IN_USE.has(e.code)) continue;
        if (e.code !== 'ENOENT') throw e;
      }
      note(p, files, first, attempt, true);
      return undefined;
    }
    note(p, files, first, ATTEMPTS, false);
    throw first;
  };
}

/** Lo anotado en `log`, un renglón por borrado, para el registro del corredor; `[]` si nada necesitó otro intento. */
function notes(log) {
  let text;
  try { text = fs.readFileSync(log, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? [] : [`BORRADO-REINTENTADO no pude leer lo anotado (${e.code || e.message})`];
  }
  return text.split('\n').filter(Boolean).map((line) => {
    // dos procesos que anotan a la vez pueden dejar un renglón partido
    let n;
    try { n = JSON.parse(line); } catch { return 'BORRADO-REINTENTADO (renglón ilegible)'; }
    return `BORRADO-REINTENTADO ${n.test} · ${n.target} · ${n.code} · ${n.ok ? `se borró en el intento ${n.attempts}` : `seguía tomado después de ${n.attempts} intentos`}`;
  });
}

if (process.env[LOG_VAR]) {
  install(fs, { tmp: os.tmpdir(), root: path.join(__dirname, '..', '..', '..'), log: process.env[LOG_VAR] });
  // `import { rmSync } from 'fs'` lee su propia copia: ésta la pone igual
  require('module').syncBuiltinESMExports();
}

module.exports = { install, notes, LOG_VAR, ATTEMPTS };
