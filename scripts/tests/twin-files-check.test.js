'use strict';
/**
 * twin-files-check.test.js — los gemelos .sh/.ps1 cambian juntos, o el pedido dice por qué no.
 *
 *   T12 Twin_OneSide_Red — un pedido que toca un solo gemelo, sin «Twin-not-needed:», es rojo con el commit y el gemelo;
 *       dos commits que juntos tocan los dos lados, verde
 *   T13 Twin_TableMatchesTree — un par del árbol que la tabla no tiene es rojo; la tabla del repo cuadra con su árbol
 *
 * 🔴 Falla con: un gemelo tocado solo que pasa sin la marca, un par nuevo que la tabla no cuenta.
 * stable-data: repos de juguete con su propio git en el temporal; sin red.
 * reloj: se prueba que el tope de reloj corte un git colgado (tope de 2 s; 60 s de margen para una máquina cargada).
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'twin-files-check.js');

const tmp = (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gemelos-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const run = (args, cwd, env = {}) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const { PAIRS } = require(SCRIPT);
const [SH, PS1] = PAIRS[0];
// un repo con todos los pares de la tabla, para que la tabla cuadre con su árbol; `skip` deja afuera un archivo
function toyRepo(t, skip) {
  const d = tmp(t);
  git(d, 'init', '-q', '-b', 'main');
  for (const p of PAIRS) for (const f of p) if (f !== skip) put(d, f, 'uno\n');
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'base');
  return d;
}

test('@story-10.13 @ac-12 T12 Twin_OneSide_Red — un gemelo tocado solo, sin «Twin-not-needed:», es rojo', (t) => {
  const d = toyRepo(t);
  const base = git(d, 'rev-parse', 'HEAD');
  put(d, SH, 'dos\n'); git(d, 'commit', '-q', '-am', 'arreglo del sh');
  const bad = git(d, 'rev-parse', 'HEAD');
  let r = run(['--range', `${base}..HEAD`, '--root', d], d);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes(`toca ${SH} (commit ${bad.slice(0, 12)}) y no su gemelo ${PS1}`), r.out);
  put(d, SH, 'tres\n'); git(d, 'commit', '-q', '-am', 'otro arreglo\n\nTwin-not-needed: el ps1 no lee esa variable');
  r = run(['--range', `${bad}..HEAD`, '--root', d], d);
  assert.equal(r.code, 0, r.out);
  put(d, SH, 'cuatro\n'); put(d, PS1, 'cuatro\n'); git(d, 'commit', '-q', '-am', 'los dos');
  const both = git(d, 'rev-parse', 'HEAD~1');
  assert.equal(run(['--range', `${both}..HEAD`, '--root', d], d).code, 0);
  // el pedido entero: un commit para el sh y otro para el ps1 cubren el par
  const split = git(d, 'rev-parse', 'HEAD');
  put(d, SH, 'seis\n'); git(d, 'commit', '-q', '-am', 'el sh');
  put(d, PS1, 'seis\n'); git(d, 'commit', '-q', '-am', 'el ps1');
  assert.equal(run(['--range', `${split}..HEAD`, '--root', d], d).code, 0, 'dos commits que juntos cubren el par');
  put(d, PS1, 'cinco\n'); git(d, 'commit', '-q', '-am', 'sólo el ps1\n\nTwin-not-needed:');
  assert.equal(run(['--range', 'HEAD~1..HEAD', '--root', d], d).code, 1, 'la marca sin motivo no vale');
});

test('@story-10.13 @ac-13 T13 Twin_TableMatchesTree — un par del árbol que la tabla no tiene es rojo; la del repo cuadra', (t) => {
  const d = toyRepo(t);
  put(d, 'otro/b.sh', 'x\n'); put(d, 'otro/b.ps1', 'x\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'par nuevo');
  const r = run(['--root', d], d);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /otro\/b\.sh y otro\/b\.ps1 son un par que la tabla de scripts\/ci\/twin-files-check\.js no tiene/);
  const gone = toyRepo(t, PS1);
  assert.equal(run(['--root', gone], gone).code, 1);
  const own = run(['--root', ROOT], ROOT);
  assert.equal(own.code, 0, own.out);
});

// En Windows node no corre un git falso de shell: ahí no hay cómo colgarlo desde la prueba.
test('@story-10.13 @ac-12 T12b Twin_HungGit_NotMeasured — un git que no termina corta en su tope: no medido, nunca verde', { skip: process.platform === 'win32' ? 'el git falso de shell no corre en Windows' : false }, (t) => {
  const d = toyRepo(t);
  const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const bin = tmp(t);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ls-files "*) exec sleep 90 ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const since = Date.now();
  const r = run(['--root', d, '--git-timeout-ms', '2000'], d, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.ok(Date.now() - since < 60000, `el tope no cortó (${Date.now() - since} ms)`);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /no medido — git ls-files pasó su tope de 2 s/);
});
