#!/usr/bin/env node
'use strict';
/**
 * shell-path.test.js — las rutas de Windows dentro del texto de un comando van con `/` (tests/lib/shell-path.js), y una
 * ruta de bash se le pasa a node en su forma nativa (tests/lib/native-path.sh).
 *
 * QUÉ CUIDA: bash lee cada `\` sin comillas como escape. Una prueba de los frenos que arma `rm -rf C:\Users\x` mide un
 * comando que bash deshace (`C:Usersx`): ni el freno ni bash ven la carpeta. Y node lee `/tmp/x` (la forma de bash) como
 * `D:\tmp\x`. Los dos ayudantes no cambian nada en Mac y Linux: las pruebas siguen midiendo lo mismo ahí.
 *
 * Correr: node --test scripts/tests/shell-path.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { shellPath, sh } = require('./lib/shell-path.js');

test('T1 ShellPath_WindowsAbsolute_GoesWithSlashes — en Windows la ruta absoluta va con barras; el resto queda igual', () => {
  assert.strictEqual(shellPath('C:\\Users\\x\\a b.js', 'win32'), 'C:/Users/x/a b.js');
  assert.strictEqual(shellPath('d:\\a', 'win32'), 'd:/a');
  // una relativa, una de bash, un texto con escapes o un valor que no es texto no se tocan
  for (const v of ['a\\b.js', '/c/Users/x', 'x\\\\\n/tmp/x.sh', '"C:\\x"', 7, undefined]) assert.strictEqual(shellPath(v, 'win32'), v);
});

test('T2 ShellPath_MacAndLinux_Unchanged — fuera de Windows ninguna ruta cambia', () => {
  for (const p of ['C:\\Users\\x', '/tmp/x', 'a\\b']) {
    assert.strictEqual(shellPath(p, 'darwin'), p);
    assert.strictEqual(shellPath(p, 'linux'), p);
  }
});

test('T3 Sh_Template_OnlyTheValuesChange — la plantilla pasa cada valor por shellPath y deja el texto del comando', () => {
  const d = process.platform === 'win32' ? 'C:\\lab\\x' : '/lab/x';
  const expected = process.platform === 'win32' ? 'C:/lab/x' : '/lab/x';
  assert.strictEqual(sh`rm -rf ${d}/.tycon && echo "\${DIR}" ${3}`, `rm -rf ${expected}/.tycon && echo "\${DIR}" 3`);
});

test('T4 NativePath_Shell — native_path da la forma de Windows en el bash de Git, y la deja como está en Mac y Linux', () => {
  // el guion va por la entrada y la carpeta del ayudante como cwd: ninguna ruta entra al texto del comando
  const r = spawnSync('bash', ['--noprofile', '--norc', '-s'], {
    cwd: path.join(__dirname, 'lib'), input: '. ./native-path.sh\nnative_path "/tmp/a b/c"\n', encoding: 'utf8', windowsHide: true,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  if (process.platform === 'win32') assert.match(r.stdout, /^[A-Za-z]:\/.*\/a b\/c\n$/, 'la carpeta temporal de bash, en la forma que lee node');
  else assert.strictEqual(r.stdout, '/tmp/a b/c\n');
});
