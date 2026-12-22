'use strict';
// fake-tool.test.js — scripts/tests/lib/fake-tool.js: la herramienta falsa de una prueba se lanza con Node igual que la
// de verdad, por su ruta sin extensión y por su nombre en el PATH, con sus argumentos, su entrada y su código de salida.
// En Mac y Linux mide que el ayudante no cambia nada; en Windows, el lanzador `.exe` de verdad (T-1076).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeTool, windowsShim, removeFakeTool } = require('./lib/fake-tool.js');

const IS_WIN = process.platform === 'win32';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-tool-test-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));

// anota cada argumento en su renglón, copia la entrada a la salida y sale con 7
const ECHO_TOOL = '#!/bin/sh\nfor a in "$@"; do printf "arg=[%s]\\n" "$a"; done\ncat\nexit 7\n';

function run(file, args, opts = {}) {
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 60000, ...opts });
}

test('T1 FakeTool_ByPathWithoutExtension_RunsWithArgsInputAndExitCode @fix-T-1076', () => {
  const dir = path.join(work, 't1');
  const tool = fakeTool(dir, 'sqlcmd', ECHO_TOOL);
  // lo que el bash de Git expandiría si le llegara sin comillas: un @archivo que existe, llaves, un asterisco, un apóstrofo
  const body = path.join(dir, 'body.json');
  fs.writeFileSync(body, '{"x":1}');
  const args = ['-S', 'srv x', 'a"b', '', `@${body}`, '{a,b}', '*', "it's", 'c:\\x\\'];
  const r = run(tool, args, { input: 'entrada\n', cwd: dir });
  assert.strictEqual(r.error, undefined, String(r.error));
  assert.strictEqual(r.status, 7, r.stderr);
  assert.strictEqual(r.stdout, `${args.map((a) => `arg=[${a}]\n`).join('')}entrada\n`);
});

test('T2 FakeTool_ByNameOnThePath_IsFound @fix-T-1076', () => {
  const dir = path.join(work, 't2');
  fakeTool(dir, 'az', ECHO_TOOL);
  const sep = IS_WIN ? ';' : ':';
  const env = { ...process.env, PATH: `${dir}${sep}${process.env.PATH || process.env.Path || ''}` };
  if (IS_WIN) delete env.Path;
  const r = run('az', ['repos', 'pr', 'list'], { env, input: '' });
  assert.strictEqual(r.error, undefined, String(r.error));
  assert.strictEqual(r.status, 7, r.stderr);
  assert.match(r.stdout, /arg=\[repos\]\narg=\[pr\]\narg=\[list\]/);
});

test('T3 FakeTool_NodeShebang_RunsWithNode @fix-T-1076', () => {
  const tool = fakeTool(path.join(work, 't3'), 'claude', '#!/usr/bin/env node\nprocess.stdout.write("node:" + process.argv.slice(2).join("|"));\nprocess.exit(3);\n');
  const r = run(tool, ['-p', 'hola mundo']);
  assert.strictEqual(r.error, undefined, String(r.error));
  assert.strictEqual(r.status, 3, r.stderr);
  assert.strictEqual(r.stdout, 'node:-p|hola mundo');
});

test('T4 RemoveFakeTool_LeavesNothingToLaunch @fix-T-1076', () => {
  const tool = fakeTool(path.join(work, 't4'), 'engram', ECHO_TOOL);
  removeFakeTool(tool);
  assert.ok(!fs.existsSync(tool) && !fs.existsSync(`${tool}.exe`));
  const r = run(tool, []);
  assert.strictEqual(r.error && r.error.code, 'ENOENT');
});

test('T5 WindowsShim_OutsideWindows_DoesNothing @fix-T-1076', () => {
  const dir = path.join(work, 't5');
  fs.mkdirSync(dir, { recursive: true });
  const tool = path.join(dir, 'gh');
  fs.writeFileSync(tool, ECHO_TOOL, { mode: 0o755 });
  assert.strictEqual(windowsShim(tool, { platform: 'linux' }), null);
  assert.ok(!fs.existsSync(`${tool}.exe`));
});

test('T6 WindowsShim_OnWindows_LeavesTheExeNextToTheScript @fix-T-1076', { skip: !IS_WIN && 'el lanzador .exe sólo se arma en Windows (en Mac y Linux el guion se lanza solo por su #!)' }, () => {
  const tool = fakeTool(path.join(work, 't6'), 'npm', ECHO_TOOL);
  assert.ok(fs.existsSync(`${tool}.exe`));
  // el mismo guion reescrito después: el lanzador lo lee cada vez
  fs.writeFileSync(tool, '#!/bin/sh\necho otro\nexit 0\n');
  const r = run(tool, []);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'otro');
});

test('T7 WindowsShim_ProcessEnds_LeavesNothingInTheTempFolder @fix-T-1935', { skip: !IS_WIN && 'el lanzador .exe sólo se arma en Windows (en Mac y Linux el guion se lanza solo por su #!)' }, () => {
  // un proceso aparte con su propia carpeta temporal, como la que el corredor le da a cada suite
  const tmp = fs.mkdtempSync(path.join(work, 't7-tmp-'));
  const tool = path.join(work, 't7', 'gh');
  fs.mkdirSync(path.dirname(tool), { recursive: true });
  fs.writeFileSync(tool, ECHO_TOOL, { mode: 0o755 });
  const r = run(process.execPath, [path.join(__dirname, 'lib', 'fake-tool.js'), 'shim', tool], { env: { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(`${tool}.exe`), 'el .exe queda al lado del guion');
  assert.deepStrictEqual(fs.readdirSync(tmp), [], 'la carpeta del lanzador se borra cuando el proceso termina');
  const sale = run(tool, ['uno']);
  assert.strictEqual(sale.status, 7, sale.stderr);
  assert.match(sale.stdout, /arg=\[uno\]/);
});

test('T8 ReleaseShim_ProcessAlive_EmptiesTheTempFolderAndToolsStillRun @fix-T-2011', () => {
  const tmp = fs.mkdtempSync(path.join(work, 't8-tmp-'));
  const dir = path.join(work, 't8');
  const script = `const fs = require('fs');
const { fakeTool, releaseShim } = require(${JSON.stringify(path.join(__dirname, 'lib', 'fake-tool.js'))});
const [dir, tmp] = process.argv.slice(1);
releaseShim();
fakeTool(dir, 'gh', '#!/bin/sh\\nexit 7\\n');
releaseShim();
const alive = fs.readdirSync(tmp);
fakeTool(dir, 'az', '#!/bin/sh\\nexit 8\\n');
console.log(JSON.stringify(alive));`;
  const r = run(process.execPath, ['-e', script, dir, tmp], { env: { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [], 'con el proceso vivo quedó la carpeta del lanzador');
  assert.deepStrictEqual(fs.readdirSync(tmp), [], 'al terminar quedó la carpeta del segundo lanzador');
  assert.strictEqual(run(path.join(dir, 'gh'), []).status, 7);
  assert.strictEqual(run(path.join(dir, 'az'), []).status, 8);
});
