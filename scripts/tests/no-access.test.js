'use strict';
// no-access.js: negar la lectura frena en los tres sistemas sin depender de permisos (también con root, o como
// administrador con el privilegio de respaldo), negar la escritura frena donde los permisos frenan, y devolver lo deja
// todo como estaba (para que la prueba pueda leerlo y borrar su carpeta al terminar). Desde node y desde el bash.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const NA = require('./lib/no-access.js');

const CLI = path.join(__dirname, 'lib', 'no-access.js');
const NO_SE_LEE = ['EISDIR', 'ENOTDIR'];
const SIN_PERMISO = ['EACCES', 'EPERM'];

function carpeta(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'no-access-prueba-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
// lo que el ayudante guarda en la temporal mientras una carpeta no se deja leer
const guardadas = () => fs.readdirSync(os.tmpdir()).filter((n) => /^no-access-(?!prueba-)/.test(n));

test('NoAccess_SinLectura_ArchivoNoSeLee_YDevolverLoDevuelveIgual', (t) => {
  const f = path.join(carpeta(t), 'cerrado.json');
  fs.writeFileSync(f, '{"a":1}');
  fs.chmodSync(f, 0o640);
  const antes = fs.statSync(f);
  NA.sinLectura(f);
  try {
    assert.throws(() => fs.readFileSync(f, 'utf8'), (e) => NO_SE_LEE.includes(e.code), 'leer el archivo cerrado tira');
    assert.ok(fs.existsSync(f), 'sigue estando: lo que falta es poder leerlo');
  } finally { NA.devolver(f); }
  const despues = fs.statSync(f);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":1}', 'devuelto, se lee lo mismo');
  assert.ok(despues.isFile(), 'vuelve a ser un archivo');
  assert.strictEqual(Math.floor(despues.mtimeMs / 1000), Math.floor(antes.mtimeMs / 1000), 'con su fecha (al segundo)');
  if (process.platform !== 'win32') assert.strictEqual(despues.mode & 0o777, 0o640, 'y su modo');
});

test('NoAccess_SinLectura_CarpetaNoSeLista_NiLoDeAdentro_YVuelveEntera', (t) => {
  const d = path.join(carpeta(t), 'cerrada');
  fs.mkdirSync(path.join(d, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(d, 'adentro.txt'), 'x');
  fs.writeFileSync(path.join(d, 'sub', 'hondo.txt'), 'y');
  const antes = guardadas().length;
  NA.sinLectura(d);
  try {
    assert.throws(() => fs.readdirSync(d), (e) => NO_SE_LEE.includes(e.code), 'listar la carpeta cerrada tira');
    assert.throws(() => fs.readFileSync(path.join(d, 'adentro.txt')), (e) => ['ENOTDIR', 'ENOENT'].includes(e.code), 'lo de adentro tampoco se lee');
  } finally { NA.devolver(d); }
  assert.deepStrictEqual(fs.readdirSync(d).sort(), ['adentro.txt', 'sub']);
  assert.strictEqual(fs.readFileSync(path.join(d, 'sub', 'hondo.txt'), 'utf8'), 'y', 'devuelta, entera');
  assert.strictEqual(guardadas().length, antes, 'y no queda nada guardado en la temporal');
});

test('NoAccess_SinEscritura_ArchivoNoSeCambia_YSeSigueLeyendo', { skip: !NA.frenanEnArchivo() && NA.SIN_FRENO }, (t) => {
  const f = path.join(carpeta(t), 'fijo.txt');
  fs.writeFileSync(f, 'antes');
  NA.sinEscritura(f);
  try {
    assert.throws(() => fs.writeFileSync(f, 'después'), (e) => SIN_PERMISO.includes(e.code), 'el archivo no se cambia');
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'antes', 'y se sigue leyendo');
  } finally { NA.devolver(f); }
  fs.writeFileSync(f, 'después');
});

test('NoAccess_SinEscritura_CarpetaNoDejaCrearNiBorrar', { skip: !NA.frenan() && NA.SIN_FRENO }, (t) => {
  const d = path.join(carpeta(t), 'fija');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'adentro'), 'x');
  NA.sinEscritura(d);
  try {
    assert.throws(() => fs.writeFileSync(path.join(d, 'nuevo'), 'x'), (e) => SIN_PERMISO.includes(e.code), 'no se crea nada adentro');
    assert.throws(() => fs.rmSync(path.join(d, 'adentro')), (e) => SIN_PERMISO.includes(e.code), 'ni se borra lo de adentro');
    assert.deepStrictEqual(fs.readdirSync(d), ['adentro'], 'y se sigue listando');
  } finally { NA.devolver(d); }
  fs.writeFileSync(path.join(d, 'nuevo'), 'x');
  fs.rmSync(path.join(d, 'adentro'));
});

test('NoAccess_LineaDeComandos_DesdeElBash', (t) => {
  const bash = process.platform === 'win32' ? require('../lib/git-bash.js').findGitBash().path : '/bin/bash';
  if (!bash) { t.skip('sin el bash de Git'); return; }
  const f = path.join(carpeta(t), 'cerrado.txt');
  fs.writeFileSync(f, 'x');
  // el bash le pasa la ruta a node como la ve él (en Windows, /c/… o /tmp/…): node la recibe en su forma de Windows
  // el bash lee un guion fijo por su entrada (-s) y la orden y las rutas le llegan como argumentos: ningún comando se
  // arma con texto de afuera
  const guion = (texto, ...args) => spawnSync(bash, ['-s', '--', ...args], { input: texto, encoding: 'utf8', windowsHide: true });
  const enBash = (orden) => guion('node "$1" "$2" "$3"\n', CLI.replace(/\\/g, '/'), orden, f.replace(/\\/g, '/'));
  let r = enBash('sin-lectura');
  try {
    assert.strictEqual(r.status, 0, r.stderr);
    assert.throws(() => fs.readFileSync(f), (e) => NO_SE_LEE.includes(e.code), 'cerrado desde el bash');
    const cat = guion('cat "$1"\n', f.replace(/\\/g, '/'));
    assert.notStrictEqual(cat.status, 0, 'el cat del bash tampoco lo lee');
  } finally { r = enBash('devolver'); }
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'x');
  const frenan = spawnSync(process.execPath, [CLI, 'frenan'], { windowsHide: true }).status;
  assert.strictEqual(frenan, NA.frenan() ? 0 : 1, 'frenan dice lo mismo desde la línea que desde node');
  assert.strictEqual(spawnSync(process.execPath, [CLI, 'frenan-en-archivo'], { windowsHide: true }).status, NA.frenanEnArchivo() ? 0 : 1);
  assert.strictEqual(spawnSync(process.execPath, [CLI, 'abrir', f], { windowsHide: true }).status, 2, 'una orden que no existe sale 2');
});

test('NoAccess_SinLecturaPorPermiso_ArchivoSigueSiendoArchivo_YDevolverLoDevuelve', { skip: !NA.frenan() && NA.SIN_FRENO }, (t) => {
  const f = path.join(carpeta(t), 'cerrado.json');
  fs.writeFileSync(f, '{"a":1}');
  NA.sinLecturaPorPermiso(f);
  try {
    assert.ok(fs.statSync(f).isFile(), 'sigue siendo un archivo');
    assert.throws(() => fs.readFileSync(f, 'utf8'), (e) => SIN_PERMISO.includes(e.code), 'y no se lee por permisos');
  } finally { NA.devolver(f); }
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":1}', 'devuelto, se lee');
});

test('NoAccess_Devolver_LoQueNoEsta_NoTira', (t) => {
  assert.doesNotThrow(() => NA.devolver(path.join(carpeta(t), 'no-esta')));
});

test('NoAccess_Devolver_UnArchivoComun_SoloLeDevuelveElPermiso', (t) => {
  const f = path.join(carpeta(t), 'comun.txt');
  fs.writeFileSync(f, 'texto común');
  NA.devolver(f);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'texto común', 'un archivo que no se cerró queda como estaba');
});
