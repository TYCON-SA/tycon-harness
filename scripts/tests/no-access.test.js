'use strict';
// no-access.js: negar la lectura o la escritura frena de verdad, en Mac, Linux y Windows, y devolverla la devuelve
// (para que la prueba pueda borrar su carpeta al terminar). Desde node y desde el bash del sistema.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const NA = require('./lib/no-access.js');

const CLI = path.join(__dirname, 'lib', 'no-access.js');
const SIN_FRENO = !NA.frenan() && 'con root los permisos no frenan';

function carpeta(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'no-access-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('NoAccess_SinLectura_ArchivoNoSeLee_YDevolverLoDevuelve', { skip: SIN_FRENO }, (t) => {
  const f = path.join(carpeta(t), 'cerrado.json');
  fs.writeFileSync(f, '{"a":1}');
  NA.sinLectura(f);
  try {
    assert.throws(() => fs.readFileSync(f, 'utf8'), (e) => ['EACCES', 'EPERM'].includes(e.code), 'leer el archivo cerrado tira por permisos');
    assert.ok(fs.existsSync(f), 'el archivo sigue estando: lo que falta es el permiso');
  } finally { NA.devolver(f); }
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":1}', 'devuelto, se lee');
});

test('NoAccess_SinLectura_CarpetaNoSeLista_NiLoDeAdentro', { skip: SIN_FRENO }, (t) => {
  const d = path.join(carpeta(t), 'cerrada');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'adentro.txt'), 'x');
  NA.sinLectura(d);
  try {
    assert.throws(() => fs.readdirSync(d), (e) => ['EACCES', 'EPERM'].includes(e.code), 'listar la carpeta cerrada tira');
    assert.throws(() => fs.readFileSync(path.join(d, 'adentro.txt')), (e) => ['EACCES', 'EPERM'].includes(e.code), 'lo de adentro tampoco se lee');
  } finally { NA.devolver(d); }
  assert.deepStrictEqual(fs.readdirSync(d), ['adentro.txt']);
  assert.strictEqual(fs.readFileSync(path.join(d, 'adentro.txt'), 'utf8'), 'x', 'devuelta, lo de adentro se lee');
});

test('NoAccess_SinEscritura_CarpetaNoDejaCrear_ArchivoNoDejaCambiar', { skip: SIN_FRENO }, (t) => {
  const base = carpeta(t);
  const d = path.join(base, 'fija');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'adentro'), 'x');
  const f = path.join(base, 'fijo.txt');
  fs.writeFileSync(f, 'antes');
  NA.sinEscritura(d);
  NA.sinEscritura(f);
  try {
    assert.throws(() => fs.writeFileSync(path.join(d, 'nuevo'), 'x'), (e) => ['EACCES', 'EPERM'].includes(e.code), 'no se crea nada adentro');
    assert.throws(() => fs.rmSync(path.join(d, 'adentro')), (e) => ['EACCES', 'EPERM'].includes(e.code), 'ni se borra lo de adentro');
    assert.throws(() => fs.writeFileSync(f, 'después'), (e) => ['EACCES', 'EPERM'].includes(e.code), 'el archivo no se cambia');
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'antes', 'y se sigue leyendo');
  } finally { NA.devolver(d); NA.devolver(f); }
  fs.writeFileSync(path.join(d, 'nuevo'), 'x');
  fs.rmSync(path.join(d, 'adentro'));
  fs.writeFileSync(f, 'después');
});

test('NoAccess_LineaDeComandos_DesdeElBash', { skip: SIN_FRENO }, (t) => {
  const bash = process.platform === 'win32' ? require('../lib/git-bash.js').findGitBash().path : '/bin/bash';
  if (!bash) { t.skip('sin el bash de Git'); return; }
  const f = path.join(carpeta(t), 'cerrado.txt');
  fs.writeFileSync(f, 'x');
  // el bash le pasa la ruta a node como la ve él (en Windows, /c/… o /tmp/…): node la recibe en su forma de Windows
  const enBash = (orden) => spawnSync(bash, ['-c', `node "$1" ${orden} "$2"`, 'no-access', CLI.replace(/\\/g, '/'), f.replace(/\\/g, '/')], { encoding: 'utf8', windowsHide: true });
  let r = enBash('sin-lectura');
  try {
    assert.strictEqual(r.status, 0, r.stderr);
    assert.throws(() => fs.readFileSync(f), (e) => ['EACCES', 'EPERM'].includes(e.code), 'cerrado desde el bash');
  } finally { r = enBash('devolver'); }
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'x');
  assert.strictEqual(spawnSync(process.execPath, [CLI, 'frenan'], { windowsHide: true }).status, 0, 'frenan sale 0 donde frenan');
  assert.strictEqual(spawnSync(process.execPath, [CLI, 'abrir', f], { windowsHide: true }).status, 2, 'una orden que no existe sale 2');
});

test('NoAccess_Devolver_LoQueNoEsta_NoTira', (t) => {
  assert.doesNotThrow(() => NA.devolver(path.join(carpeta(t), 'no-esta')));
});
