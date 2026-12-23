'use strict';
/**
 * real-shell-and-names.test.js — las dos piezas con que una prueba de Node corre igual en Windows: la consola y un PATH
 * sin un programa (lib/real-shell.js), y un nombre raro que el disco admite (lib/disk-names.js).
 *
 * 🔴 Falla con: un PATH «sin git» que todavía encuentra git, uno que pierde los demás programas con él, o un nombre de
 * Windows que no tiene la propiedad que la prueba cuida. Las ramas de Windows se miden desde cualquier máquina: la
 * plataforma y la lista de archivos van como argumento. La casa de la prueba es temporal.
 *
 * Correr: node --test scripts/tests/real-shell-and-names.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const RS = require('./lib/real-shell.js');
const { wildcardName, gitQuotedName, controlName } = require('./lib/disk-names.js');

const WINDOWS_FORBIDDEN = /["*:<>?|]/;

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-shell-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// una máquina de Windows de juguete: qué archivos hay en cada carpeta del PATH
const USR = 'C:\\Git\\usr\\bin';
const CMD = 'C:\\Git\\cmd';
const SYSTEM = 'C:\\Windows\\System32';
const NODE = 'C:\\node';
const FILES = new Set([`${USR}\\bash.exe`, `${USR}\\cat.exe`, `${USR}\\find.exe`, `${USR}\\ps.exe`, `${CMD}\\git.exe`,
  `${SYSTEM}\\find.exe`, `${SYSTEM}\\bash.exe`, `${NODE}\\node.exe`, `${NODE}\\npm.cmd`]);
const DIRS = [USR, CMD, SYSTEM, NODE];
const plan = (missing, programs) => RS.planWithout(DIRS, missing, programs, (f) => FILES.has(f));

test('RealShell_Windows_DropsOnlyTheFoldersThatCarryTheMissingProgram', () => {
  assert.deepStrictEqual(plan(['git'], ['bash', 'cat', 'node', 'git']), { keep: [USR, SYSTEM, NODE], replaced: {} });
  assert.deepStrictEqual(plan([], ['bash', 'node']), { keep: DIRS, replaced: {} }, 'sin nada que sacar, el PATH entero');
});

test('RealShell_Windows_ReplacesWhatWasLostWithTheFolder_AlsoWhenSystem32HasOneOfTheSameName', () => {
  assert.deepStrictEqual(plan(['ps'], ['bash', 'cat', 'find', 'node', 'ps', 'no-existe']), {
    keep: [CMD, SYSTEM, NODE],
    // `find` y `bash` siguen en System32, pero son otros programas
    replaced: { bash: `${USR}\\bash.exe`, cat: `${USR}\\cat.exe`, find: `${USR}\\find.exe` },
  });
});

// 🔴 Falla con: un PATH «sin ps» que conserva `<Git>\bin`: el bash de Git la lee como su `usr\bin`, y ps vuelve a estar.
test('RealShell_Windows_TheBinFolderOfGitCountsAsItsUsrBin', () => {
  const bin = 'C:\\Git\\bin';
  const files = new Set([...FILES, `${bin}\\bash.exe`, `${bin}\\sh.exe`, `${bin}\\git.exe`]);
  const withBin = (dirs, missing, programs) => RS.planWithout(dirs, missing, programs, (f) => files.has(f));
  assert.deepStrictEqual(withBin([USR, bin, CMD, SYSTEM], ['ps'], ['bash', 'cat', 'git']),
    { keep: [CMD, SYSTEM], replaced: { bash: `${USR}\\bash.exe`, cat: `${USR}\\cat.exe`, git: `${bin}\\git.exe` } });
  assert.deepStrictEqual(withBin([bin, SYSTEM], ['ps'], ['bash']), { keep: [SYSTEM], replaced: { bash: `${USR}\\bash.exe` } },
    'también sola, y el bash repuesto es el de adentro');
  assert.deepStrictEqual(withBin([USR, bin, NODE], ['node'], ['bash']), { keep: [USR, bin], replaced: {} }, 'sin node no se va ninguna de las dos');
});

test('RealShell_Windows_UsesTheBashInsideGit_NotItsLauncher', () => {
  const inner = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  assert.strictEqual(RS.innerBash('C:\\Program Files\\Git\\bin\\bash.exe', (f) => f === inner), inner);
  assert.strictEqual(RS.innerBash('D:\\otro\\bin\\bash.exe', () => false), 'D:\\otro\\bin\\bash.exe', 'si no está, el que se encontró');
});

test('RealShell_ThisMachine_PathWithoutAProgram_LosesItAndKeepsTheRest', (t) => {
  const dir = tmp(t);
  // en Windows `git` y `ps` viven en carpetas distintas de Git, y la de `ps` es la del bash
  for (const gone of ['git', 'ps']) {
    const bin = path.join(dir, `sin-${gone}`);
    const PATH = RS.pathWithout(bin, gone, ['bash', 'cat', 'git', 'node', 'ps']);
    const [shell, ...args] = RS.bashArgv('-c', `command -v ${gone} || echo no-esta; cat /dev/null && echo con-cat; command -v node >/dev/null && echo con-node`);
    const r = spawnSync(shell, args, { encoding: 'utf8', env: RS.setPath({ ...process.env }, PATH) });
    assert.strictEqual(r.stdout, 'no-esta\ncon-cat\ncon-node\n', `sin ${gone}: ${r.stderr || String(r.error)}`);
    assert.strictEqual(RS.pathWithout(bin, gone, ['bash', 'cat', 'git', 'node', 'ps']), PATH, 'pedirlo otra vez da lo mismo');
  }
});

test('RealShell_ThisMachine_WhatTheTestWritesInTheFolderWins', (t) => {
  const dir = path.join(tmp(t), 'bin');
  const PATH = RS.pathWithout(dir, 'node', ['bash', 'cat', 'node']);
  fs.writeFileSync(path.join(dir, 'node'), '#!/bin/sh\necho de-juguete\n', { mode: 0o755 });
  const [shell, ...args] = RS.bashArgv('-c', 'node');
  const r = spawnSync(shell, args, { encoding: 'utf8', env: RS.setPath({ ...process.env }, PATH) });
  assert.strictEqual(r.stdout, 'de-juguete\n', r.stderr || String(r.error));
});

test('DiskNames_Windows_AdmitsThem_AndKeepsTheProperty', () => {
  const names = [wildcardName('v', '1', '.js', '?', 'win32'), wildcardName('a', 'b', '.js', '*', 'win32'), gitQuotedName('b', 'c.md', 'win32')];
  assert.deepStrictEqual(names, ['v[1].js', 'a[b].js', 'bñc.md']);
  for (const n of names) assert.doesNotMatch(n, WINDOWS_FORBIDDEN);
  assert.deepStrictEqual([wildcardName('v', '1', '.js', '?', 'darwin'), wildcardName('a', 'b', '.js', '*', 'linux'), gitQuotedName('b', 'c.md', 'linux')],
    ['v?.js', 'a*.js', 'b"c.md'], 'en Mac y Linux, los de siempre');
  assert.throws(() => wildcardName('a', 'b', '.js', '+'), /el comodín es/);
});

test('DiskNames_ControlCharacters_WindowsLeavesThemOut_ElsewhereKeepsThem', (t) => {
  const raro = `otra${String.fromCharCode(10)}Firmado${String.fromCharCode(27)}[2K.html`;
  assert.strictEqual(controlName(raro, 'win32'), 'otraFirmado[2K.html');
  assert.doesNotMatch(controlName(raro, 'win32'), WINDOWS_FORBIDDEN);
  assert.strictEqual(controlName(raro, 'linux'), raro, 'en Mac y Linux, el de siempre');
  // el de esta máquina se puede crear en su disco
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, controlName(raro)), 'x\n');
  assert.ok(fs.existsSync(path.join(dir, controlName(raro))));
});

test('DiskNames_Git_ReadsTheWildcardAsAWildcard_AndQuotesTheOther_InEverySystem', (t) => {
  const repo = tmp(t);
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.quotepath=true', '-C', repo, ...a], { encoding: 'utf8' });
  assert.strictEqual(git('init', '-q').status, 0);
  // los de Windows se pueden crear en cualquier sistema; los de Mac y Linux, sólo ahí
  for (const platform of process.platform === 'win32' ? ['win32'] : ['win32', 'linux']) {
    const wild = wildcardName('a', 'b', '.js', '*', platform);
    const quoted = gitQuotedName('b', 'c.md', platform);
    for (const n of ['ab.js', wild, quoted]) fs.writeFileSync(path.join(repo, n), 'x\n');
    git('add', '.');
    assert.match(git('ls-files', '--', wild).stdout, /^ab\.js$/m, `${wild}: git lo lee como comodín y alcanza a ab.js`);
    assert.strictEqual(git('--literal-pathspecs', 'ls-files', '--', wild).stdout, `${wild}\n`, `${wild}: como nombre, sólo a sí mismo`);
    assert.match(git('--literal-pathspecs', 'ls-files', '--', quoted).stdout, /^"b\\.*c\.md"\n$/, `${quoted}: git lo escribe entre comillas`);
  }
});
