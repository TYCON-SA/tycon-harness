'use strict';
// fails-on-base.test.js — a fix proves itself only if its test fails on the base and passes with the change (T-513).
// Every case builds a toy repo with a base and a head commit and asks scripts/tools/fails-on-base.js about them.
// Nothing here reads the real HOME or the real repo.
// stable-data: the commit dates of the toy repo are fixed; the runs compare exit codes and test names, never dates.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'fails-on-base.js');
const ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-12-05T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-05T12:00:00Z', GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (repo, rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const commit = (repo, msg) => { git(repo, 'add', '-A'); git(repo, 'commit', '-qm', msg); return git(repo, 'rev-parse', 'HEAD'); };

const ADD_BUG = "module.exports = (a, b) => a - b;\n";
const ADD_OK = "module.exports = (a, b) => a + b;\n";
const addTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\nconst add = require('../lib/add.js');\ntest('${name}', () => { assert.strictEqual(add(2, 2), 4); });\n`;

function lab() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fob-')));
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, 'scripts/lib/add.js', ADD_BUG);
  write(repo, 'scripts/tests/other.test.js', "require('node:test')('otra', () => {});\n");
  const base = commit(repo, 'base');
  return { repo, base };
}
const ask = (repo, base, head, extra = []) => {
  const r = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--head', head, '--json', ...extra], { encoding: 'utf8', env: ENV, timeout: 120000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { out = null; }
  return { code: r.status, out, stderr: r.stderr, stdout: r.stdout };
};

test('T1 Reproduces @T-513: el arreglo con una prueba que falla en la base y pasa con el cambio, reproduce', () => {
  const { repo, base } = lab();
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'fix');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 0, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'reproduce');
  assert.deepStrictEqual(r.out.files.map((f) => [f.file, f.verdict]), [['scripts/tests/add.test.js', 'reproduce']]);
  assert.deepStrictEqual(r.out.files[0].reproduced, ['suma bien']);
});

test('T2 PassesOnBase @T-513: la prueba que ya pasaba en la base no prueba el arreglo', () => {
  const { repo, base } = lab();
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', "const test = require('node:test');\ntest('no mira nada', () => {});\n");
  const head = commit(repo, 'fix sin prueba de verdad');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'no-reproduce');
  assert.strictEqual(r.out.files[0].verdict, 'no-reproduce');
});

test('T3 NoTests @T-513: un arreglo sin pruebas tocadas no reproduce nada, y lo dice', () => {
  const { repo, base } = lab();
  write(repo, 'scripts/lib/add.js', ADD_OK);
  const head = commit(repo, 'fix sin prueba');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.out.verdict, 'sin-pruebas');
});

test('T4 FailsWithTheChange @T-513: la prueba que falla también con el cambio no prueba nada: el arreglo no arregla', () => {
  const { repo, base } = lab();
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'sólo la prueba');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.out.files[0].verdict, 'falla-con-el-cambio');
});

test('T5 HumanText_And_Usage @T-513: sin --json lo dice en llano; sin la base, el uso y código 2', () => {
  const { repo, base } = lab();
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'fix');
  const r = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--head', head], { encoding: 'utf8', env: ENV, timeout: 120000 });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /reproduce: scripts\/tests\/add\.test\.js falla en la base y pasa con el cambio \(suma bien\)/);
  const u = spawnSync(process.execPath, [TOOL, '--repo', repo], { encoding: 'utf8', env: ENV });
  assert.strictEqual(u.status, 2);
  assert.match(u.stderr, /uso:/);
  assert.ok(!git(repo, 'worktree', 'list').includes('fob-copia'), 'no deja copias temporales');
});
