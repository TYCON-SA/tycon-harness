'use strict';
/**
 * harness-packs-stub.js — en las pruebas que lanzan un guion por subproceso, la carpeta de paquetes del arnés es una de prueba.
 *
 * Las acciones extra salen siempre de la carpeta `packs/` del propio arnés (lib/packs.js `harnessPacksDir`), que ninguna
 * variable cambia. Una prueba que corre acciones de mentira necesita que esa carpeta sea la suya. Se carga con
 * `NODE_OPTIONS=--require <este archivo>` y `TYCON_TEST_HARNESS_PACKS=<carpeta de prueba>` (los hijos lo heredan).
 *
 * Sólo con una carpeta de prueba: tiene que estar dentro de la carpeta temporal del sistema; si no, no cambia nada. Ningún
 * guion fuera de las carpetas de pruebas lo nombra.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const dir = process.env.TYCON_TEST_HARNESS_PACKS;
if (dir && path.isAbsolute(dir) && real(dir).startsWith(real(os.tmpdir()) + path.sep)) {
  require('../../lib/packs.js').harnessPacksDir = () => dir;
}
