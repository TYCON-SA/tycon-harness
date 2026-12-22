#!/usr/bin/env node
'use strict';
/**
 * no-access.js — sacarle a un archivo o a una carpeta la lectura o la escritura, en una prueba, en cualquier sistema.
 *
 * Las pruebas de «lo que no se puede leer se dice» o «donde no se puede escribir no se escribe» armaban el archivo con
 * `chmod 000` o `chmod 555`. En Windows `chmod` no saca la lectura (sólo marca un archivo como de sólo lectura, y a una
 * carpeta no le hace nada): el archivo se leía igual y la prueba salía roja sin que el arnés tuviera la culpa. En
 * Windows esto niega con la lista de permisos del archivo (`icacls`), a todos (`*S-1-1-0`): leer, o escribir. En una
 * carpeta, la lectura se niega también a lo que tiene adentro, como pasa con `chmod 000`, que no deja entrar.
 *
 * Con root, en Mac o Linux, los permisos no frenan: `frenan()` da false y la prueba se saltea con ese motivo.
 *
 * Uso desde una prueba de node:
 *   const NA = require('./lib/no-access.js');
 *   NA.sinLectura(ruta); try { … } finally { NA.devolver(ruta); }
 * Desde un guion de bash (en Windows, el bash de Git le pasa la ruta a node ya en su forma de Windows):
 *   node "$RAIZ/scripts/tests/lib/no-access.js" sin-lectura|sin-escritura|devolver <ruta> [modo octal al devolver]
 *   node "$RAIZ/scripts/tests/lib/no-access.js" frenan   → sale 0 si los permisos frenan acá, 1 si no (root)
 * SALIDAS del modo de línea: 0 hecho · 1 no frenan (frenan) o no se pudo · 2 uso.
 */
const fs = require('fs');
const { execFileSync } = require('child_process');

const TODOS = '*S-1-1-0';
const enWindows = () => process.platform === 'win32';

function icacls(...args) {
  execFileSync('icacls', args, { stdio: 'pipe', windowsHide: true, timeout: 60000 });
}

function esCarpeta(p) {
  return fs.statSync(p).isDirectory();
}

/** ¿Negar un permiso frena acá? No con root en Mac o Linux, que lee y escribe igual. */
function frenan() {
  if (enWindows()) return true;
  return !(typeof process.getuid === 'function' && process.getuid() === 0);
}

/** Nadie puede leer `p` (ni lo de adentro, si es una carpeta). */
function sinLectura(p) {
  if (!enWindows()) return fs.chmodSync(p, 0o000);
  return icacls(p, '/deny', `${TODOS}:${esCarpeta(p) ? '(OI)(CI)(R)' : '(R)'}`);
}

/**
 * Nadie puede escribir en `p`: en una carpeta, crear algo adentro ni borrar lo que tiene (como con `chmod 555`); en un
 * archivo, cambiarlo. En Windows, borrar un archivo lo deja su propio permiso de borrado aunque la carpeta niegue el de
 * borrar lo de adentro: se le niega también a lo de adentro, heredado de la carpeta.
 */
function sinEscritura(p) {
  if (!enWindows()) return fs.chmodSync(p, esCarpeta(p) ? 0o555 : 0o444);
  if (!esCarpeta(p)) return icacls(p, '/deny', `${TODOS}:(W)`);
  icacls(p, '/deny', `${TODOS}:(WD,AD,DC)`);
  return icacls(p, '/deny', `${TODOS}:(OI)(CI)(IO)(DE)`);
}

/** Le devuelve a `p` lo que se le negó. `modo` (posix): el que tenía; si no, 755 a una carpeta y 644 a un archivo. */
function devolver(p, modo) {
  if (!fs.existsSync(p)) return;
  if (enWindows()) return icacls(p, '/remove:d', TODOS);
  return fs.chmodSync(p, modo !== undefined ? modo : (esCarpeta(p) ? 0o755 : 0o644));
}

module.exports = { frenan, sinLectura, sinEscritura, devolver, TODOS };

if (require.main === module) {
  const [orden, ruta, modo] = process.argv.slice(2);
  const ordenes = { 'sin-lectura': sinLectura, 'sin-escritura': sinEscritura, devolver };
  if (orden === 'frenan') process.exit(frenan() ? 0 : 1);
  if (!ordenes[orden] || !ruta || (modo !== undefined && !/^[0-7]{3,4}$/.test(modo))) {
    process.stderr.write('uso: no-access.js sin-lectura|sin-escritura|devolver <ruta> [modo octal] · no-access.js frenan\n');
    process.exit(2);
  }
  try {
    ordenes[orden](ruta, modo !== undefined ? parseInt(modo, 8) : undefined);
  } catch (e) {
    process.stderr.write(`no-access.js ${orden} ${ruta}: ${String((e && (e.stderr || e.message)) || e).trim().split('\n')[0]}\n`);
    process.exit(1);
  }
}
