#!/usr/bin/env node
'use strict';
/**
 * no-access.js — sacarle a un archivo o a una carpeta la lectura o la escritura, en una prueba, en cualquier sistema.
 *
 * Las pruebas de «lo que no se puede leer se dice» o «donde no se puede escribir no se escribe» armaban el archivo con
 * `chmod 000` o `chmod 555`. En Windows eso no frena, y negarlo con la lista de permisos (`icacls`) tampoco frena en una
 * máquina donde se corre como administrador con el privilegio de respaldo prendido (la de Windows de GitHub): node abre
 * los archivos en modo de respaldo y lee y escribe igual, como root en Mac o Linux. Por eso:
 *
 * - LEER (`sinLectura`) no usa permisos, y frena igual en los tres sistemas, también con root: un archivo pasa a ser una
 *   carpeta con su nombre (leerlo da EISDIR) y una carpeta pasa a ser un archivo con su nombre (listarla, o leer lo de
 *   adentro, da ENOTDIR). Lo que había queda guardado: el archivo, adentro de la carpeta que lo reemplaza; la carpeta, en
 *   la temporal del sistema, y el archivo que la reemplaza dice dónde. `devolver` lo pone otra vez en su lugar.
 *   Donde `p` tiene que seguir siendo un archivo (o una carpeta) y no leerse, `sinLecturaPorPermiso` lo niega con los
 *   permisos, y la prueba se saltea donde `frenan()` da false.
 * - ESCRIBIR un archivo (`sinEscritura`): sólo lectura (`chmod 444`; en Windows es el atributo de sólo lectura, que el
 *   privilegio de respaldo no saltea) y, en Windows, además la lista de permisos. Con root en Mac o Linux no frena.
 * - ESCRIBIR en una carpeta (`sinEscritura`): `chmod 555`, o en Windows la lista de permisos. Eso depende de los permisos:
 *   `frenan()` mide si frena acá, y donde no (root, o el administrador con el privilegio de respaldo) la prueba se
 *   saltea con ese motivo.
 *
 * Uso desde una prueba de node:
 *   const NA = require('./lib/no-access.js');
 *   NA.sinLectura(ruta); try { … } finally { NA.devolver(ruta); }
 *   test('…', { skip: !NA.frenan() && NA.SIN_FRENO }, …)            // sólo las que niegan escribir en una carpeta
 *   test('…', { skip: !NA.frenanEnArchivo() && NA.SIN_FRENO }, …)   // las que niegan escribir un archivo
 * Desde un guion de bash (en Windows, el bash de Git le pasa la ruta a node ya en su forma de Windows):
 *   node "$RAIZ/scripts/tests/lib/no-access.js" sin-lectura|sin-lectura-por-permiso|sin-escritura|devolver <ruta> [modo octal al devolver]
 *   node "$RAIZ/scripts/tests/lib/no-access.js" frenan            → 0 si negar escribir en una carpeta frena acá, 1 si no
 *   node "$RAIZ/scripts/tests/lib/no-access.js" frenan-en-archivo → 0 si negar escribir un archivo frena acá, 1 si no
 * SALIDAS del modo de línea: 0 hecho · 1 no frenan o no se pudo · 2 uso.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const TODOS = '*S-1-1-0';
// el archivo que guarda lo que había, adentro de la carpeta que lo reemplaza
const GUARDADO = '.no-access-original';
// el principio del archivo que reemplaza a una carpeta; sigue la ruta donde quedó guardada
const MARCA_CARPETA = 'no-access: carpeta guardada en ';
const SIN_FRENO = 'los permisos no frenan acá (root, o administrador con el privilegio de respaldo): node lee y escribe igual';
const enWindows = () => process.platform === 'win32';
const esRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;

function icacls(...args) {
  execFileSync('icacls', args, { stdio: 'pipe', windowsHide: true, timeout: 60000 });
}

function esCarpeta(p) {
  return fs.statSync(p).isDirectory();
}

// mover dentro del mismo disco es renombrar; entre discos, copiar y borrar
function mover(de, a) {
  try { fs.renameSync(de, a); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(de, a, { recursive: true, preserveTimestamps: true });
    fs.rmSync(de, { recursive: true, force: true });
  }
}

function negarEscrituraEnCarpeta(p) {
  if (!enWindows()) return fs.chmodSync(p, 0o555);
  icacls(p, '/deny', `${TODOS}:(WD,AD,DC)`);
  // borrar un archivo lo deja su propio permiso de borrado aunque la carpeta niegue borrar lo de adentro: se le niega
  // también a lo de adentro, heredado de la carpeta
  return icacls(p, '/deny', `${TODOS}:(OI)(CI)(IO)(DE)`);
}

let medido;
/**
 * ¿Negar la escritura en una carpeta frena acá? Con root en Mac o Linux, no. En Windows se mide, una vez por proceso:
 * como administrador con el privilegio de respaldo prendido, node escribe igual.
 */
function frenan() {
  if (!enWindows()) return !esRoot();
  if (medido !== undefined) return medido;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'no-access-mide-'));
  try {
    negarEscrituraEnCarpeta(d);
    try { fs.writeFileSync(path.join(d, 'prueba'), 'x'); medido = false; } catch (e) { medido = true; }
  } catch (e) {
    medido = false;
  } finally {
    try { icacls(d, '/remove:d', TODOS); } catch (_) { /* se borra igual abajo, o queda el motivo en la prueba */ }
    fs.rmSync(d, { recursive: true, force: true });
  }
  return medido;
}

/** ¿Negar la escritura de un archivo frena acá? En Windows sí (el atributo de sólo lectura); con root en Mac o Linux, no. */
function frenanEnArchivo() {
  return enWindows() || !esRoot();
}

/** Nadie puede leer `p`: un archivo no se lee (EISDIR); una carpeta no se lista ni deja leer lo de adentro (ENOTDIR). */
function sinLectura(p) {
  if (esCarpeta(p)) {
    const guarda = fs.mkdtempSync(path.join(os.tmpdir(), 'no-access-'));
    const destino = path.join(guarda, 'carpeta');
    mover(p, destino);
    fs.writeFileSync(p, `${MARCA_CARPETA}${destino}\n`);
    return;
  }
  const st = fs.statSync(p);
  const contenido = fs.readFileSync(p);
  fs.rmSync(p, { force: true });
  fs.mkdirSync(p);
  const g = path.join(p, GUARDADO);
  fs.writeFileSync(g, contenido);
  fs.chmodSync(g, st.mode & 0o777);
  fs.utimesSync(g, st.atime, st.mtime);
}

/**
 * Como `sinLectura`, pero con los permisos (`chmod 000`, o en Windows la lista de permisos): para la prueba donde `p`
 * tiene que seguir siendo lo que es (un archivo, o una carpeta) y no leerse. Depende de los permisos: la prueba se
 * saltea donde `frenan()` da false.
 */
function sinLecturaPorPermiso(p) {
  if (!enWindows()) return fs.chmodSync(p, 0o000);
  return icacls(p, '/deny', `${TODOS}:${esCarpeta(p) ? '(OI)(CI)(R)' : '(R)'}`);
}

/** Nadie puede escribir en `p`: en una carpeta, crear algo adentro ni borrar lo que tiene; en un archivo, cambiarlo. */
function sinEscritura(p) {
  if (esCarpeta(p)) return negarEscrituraEnCarpeta(p);
  fs.chmodSync(p, 0o444);
  if (enWindows()) icacls(p, '/deny', `${TODOS}:(W)`);
}

// la carpeta guardada, si `p` es el archivo que la reemplaza
function carpetaGuardada(p) {
  if (fs.statSync(p).size > 4096) return null;
  let t;
  // un archivo al que se le negó la lectura por permiso no se lee: no es una carpeta guardada, y se le devuelve el permiso
  try { t = fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
  return t.startsWith(MARCA_CARPETA) ? t.slice(MARCA_CARPETA.length).trim() : null;
}

/**
 * Le devuelve a `p` lo que se le negó: lo que había, si se le negó leer; el permiso, si se le negó escribir. `modo`
 * (posix): el que tenía; si no, el de antes al archivo que no se dejaba leer, y 755 a una carpeta y 644 a un archivo.
 */
function devolver(p, modo) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory() && fs.existsSync(path.join(p, GUARDADO))) {
    const g = path.join(p, GUARDADO);
    const gs = fs.statSync(g);
    const contenido = fs.readFileSync(g);
    fs.rmSync(p, { recursive: true, force: true });
    fs.writeFileSync(p, contenido);
    fs.chmodSync(p, modo !== undefined ? modo : (gs.mode & 0o777));
    fs.utimesSync(p, gs.atime, gs.mtime);
    return;
  }
  const guardada = st.isFile() ? carpetaGuardada(p) : null;
  if (guardada) {
    fs.rmSync(p, { force: true });
    mover(guardada, p);
    fs.rmSync(path.dirname(guardada), { recursive: true, force: true });
    if (modo !== undefined) fs.chmodSync(p, modo);
    return;
  }
  if (enWindows()) {
    icacls(p, '/remove:d', TODOS);
    if (st.isFile()) fs.chmodSync(p, 0o666);
    return;
  }
  fs.chmodSync(p, modo !== undefined ? modo : (st.isDirectory() ? 0o755 : 0o644));
}

module.exports = { frenan, frenanEnArchivo, sinLectura, sinLecturaPorPermiso, sinEscritura, devolver, TODOS, SIN_FRENO };

if (require.main === module) {
  const [orden, ruta, modo] = process.argv.slice(2);
  const ordenes = { 'sin-lectura': sinLectura, 'sin-lectura-por-permiso': sinLecturaPorPermiso, 'sin-escritura': sinEscritura, devolver };
  if (orden === 'frenan') process.exit(frenan() ? 0 : 1);
  if (orden === 'frenan-en-archivo') process.exit(frenanEnArchivo() ? 0 : 1);
  if (!ordenes[orden] || !ruta || (modo !== undefined && !/^[0-7]{3,4}$/.test(modo))) {
    process.stderr.write('uso: no-access.js sin-lectura|sin-lectura-por-permiso|sin-escritura|devolver <ruta> [modo octal] · no-access.js frenan|frenan-en-archivo\n');
    process.exit(2);
  }
  try {
    ordenes[orden](ruta, modo !== undefined ? parseInt(modo, 8) : undefined);
  } catch (e) {
    process.stderr.write(`no-access.js ${orden} ${ruta}: ${String((e && (e.stderr || e.message)) || e).trim().split('\n')[0]}\n`);
    process.exit(1);
  }
}
