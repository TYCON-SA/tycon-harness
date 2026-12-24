'use strict';
/**
 * twin-files-check.test.js — los gemelos .sh/.ps1 cambian juntos, o el pedido dice por qué no.
 *
 *   T12 Twin_OneSide_Red — un pedido que toca un solo gemelo, sin «Twin-not-needed:», es rojo con el commit y el gemelo;
 *       dos commits que juntos tocan los dos lados, verde
 *   T13 Twin_TableMatchesTree — un par del árbol que la tabla no tiene es rojo; la tabla del repo cuadra con su árbol
 *   T14 Twin_OtherRepo_OwnPairs — el árbol armado del repo de mantenimiento (lo público encima y pares propios), y un repo
 *       sin la tabla: verde si el pedido no toca sus pares, rojo si toca uno solo
 *   T15 Twin_PublicStaysStrict — en el repo de la tabla, sacar un par de ella, borrar un gemelo, borrar el control o
 *       declararse el repo de mantenimiento en el mismo pedido sigue en rojo
 *   T16 Twin_ArmedCommit_ReadsTheRealOne — el renglón está en los commits del pedido y no en el que arma la revisión
 *   T17 Twin_ThroughTheReview_TwoPasses — lo mismo por run-base-controls.sh, con la pasada de la base y la del pedido
 *
 * 🔴 Falla con: un gemelo tocado solo que pasa sin la marca, un par nuevo que la tabla no cuenta, la tabla del público
 * exigida en otro repo, un pedido que apaga la tabla sobre sí mismo.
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
const SELF = 'scripts/ci/twin-files-check.js';
const FORMS = '.tycon/internal-forms.json';
// un repo con el control y todos los pares de la tabla, para que la tabla cuadre con su árbol; `skip` deja afuera un
// archivo y `extra` suma otros
function toyRepo(t, skip, extra = {}) {
  const d = tmp(t);
  git(d, 'init', '-q', '-b', 'main');
  put(d, SELF, '// el control\n');
  for (const p of PAIRS) for (const f of p) if (f !== skip) put(d, f, 'uno\n');
  for (const [f, text] of Object.entries(extra)) put(d, f, text);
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

const OWN = { 'propio/a.sh': 'uno\n', 'propio/a.ps1': 'uno\n' };
const THIN = { ...OWN, [FORMS]: '{"layout":"thin"}\n' };
const commit = (d, message, files) => {
  for (const [f, text] of Object.entries(files)) { if (text === null) fs.rmSync(path.join(d, f)); else put(d, f, text); }
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', message);
  return git(d, 'rev-parse', 'HEAD');
};
const last = (d) => run(['--range', 'HEAD~1..HEAD', '--root', d], d);

test('T14 Twin_OtherRepo_OwnPairs — otro repo: sus pares salen del árbol, sin la tabla del público', (t) => {
  // el árbol que mide la validación del repo de mantenimiento: el control y los pares del público, y los propios
  const armed = toyRepo(t, null, THIN);
  // un repo que ni siquiera trae el control, y así tampoco los pares de la tabla
  const bare = tmp(t);
  git(bare, 'init', '-q', '-b', 'main');
  commit(bare, 'base', OWN);
  for (const [name, d] of [['el árbol armado', armed], ['un repo sin la tabla', bare]]) {
    assert.equal(run(['--root', d], d).code, 0, name);
    commit(d, 'una guía', { 'guia.md': 'dos\n' });
    let r = last(d);
    assert.equal(r.code, 0, `${name}: ${r.out}`);
    commit(d, 'sólo el sh', { 'propio/a.sh': 'dos\n' });
    r = last(d);
    assert.equal(r.code, 1, `${name}: ${r.out}`);
    assert.match(r.out, /toca propio\/a\.sh \(commit [0-9a-f]{12}\) y no su gemelo propio\/a\.ps1/);
    commit(d, 'los dos', { 'propio/a.sh': 'tres\n', 'propio/a.ps1': 'tres\n' });
    assert.equal(last(d).code, 0, name);
    commit(d, 'borra uno', { 'propio/a.ps1': null });
    assert.equal(last(d).code, 1, `${name}: borrar uno solo también es tocarlo`);
  }
  commit(armed, 'un par público', { [SH]: 'dos\n' });
  assert.equal(last(armed).code, 1, 'los pares del público también cuentan en el árbol armado');
});

test('T15 Twin_PublicStaysStrict — en el repo de la tabla, un pedido no puede aflojarla sobre sí mismo', (t) => {
  const missing = /son un par que la tabla de scripts\/ci\/twin-files-check\.js no tiene/;
  // un par del árbol que la tabla no tiene: lo mismo que sacarlo de la tabla
  const d = toyRepo(t, null, OWN);
  for (const [name, files] of [
    ['nada', { 'guia.md': 'x\n' }],
    ['se declara el repo de mantenimiento', { [FORMS]: '{"layout":"thin"}\n' }],
    ['borra el control', { [SELF]: null }],
  ]) {
    git(d, 'checkout', '-q', '-B', 'pedido', 'main');
    commit(d, name, files);
    const r = last(d);
    assert.equal(r.code, 1, `${name}: ${r.out}`);
    assert.match(r.out, missing, name);
  }
  // una lista que no se lee no hace de este repo el de mantenimiento
  const broken = toyRepo(t, null, { ...OWN, [FORMS]: 'no es json\n' });
  assert.match(run(['--root', broken], broken).out, missing);
  // aunque no esté en la tabla, un par de la base se sigue mirando
  git(d, 'checkout', '-q', '-B', 'pedido', 'main');
  commit(d, 'toca uno solo de un par sin tabla', { 'propio/a.sh': 'dos\n' });
  assert.match(last(d).out, /toca propio\/a\.sh .* y no su gemelo propio\/a\.ps1/);
  // borrar un gemelo de la tabla
  git(d, 'checkout', '-q', '-B', 'pedido', 'main');
  commit(d, 'borra un gemelo', { [PS1]: null });
  assert.match(last(d).out, /uno de los dos no está en el árbol/);
});

test('T16 Twin_ArmedCommit_ReadsTheRealOne — el commit que arma la revisión manda a los del pedido', (t) => {
  const d = toyRepo(t, null, THIN);
  const base = git(d, 'rev-parse', 'HEAD');
  // como arman el pedido la validación y la revisión desde la base: el árbol de la punta en un commit con otro mensaje
  const arm = (tip, message) => git(d, 'commit-tree', `${tip}^{tree}`, '-p', base, '-m', message);
  const check = (tip) => run(['--range', `${base}..${tip}`, '--root', d], d);
  const silent = commit(d, 'sólo el sh', { 'propio/a.sh': 'dos\n' });
  assert.equal(check(arm(silent, `el pedido ${silent} sobre la base armada`)).code, 1, 'sin el renglón');
  const told = commit(d, 'otra vez\n\nTwin-not-needed: el ps1 no lee esa variable', { 'propio/a.sh': 'tres\n' });
  const once = arm(told, `el pedido ${told} sobre la base armada`);
  assert.equal(check(once).code, 0, check(once).out);
  // la revisión desde la base arma sobre lo ya armado, y nombra la punta abreviada
  const twice = arm(once, `el pedido ${once.slice(0, 12)} con la regla de la base ${base.slice(0, 12)}`);
  assert.equal(check(twice).code, 0, check(twice).out);
  // el renglón de un commit que no toca ese gemelo no vale, y una punta que no existe tampoco
  git(d, 'checkout', '-q', '-B', 'otro', silent);
  const other = commit(d, 'una guía\n\nTwin-not-needed: no es de este par', { 'guia.md': 'x\n' });
  assert.equal(check(arm(other, `el pedido ${other} sobre la base armada`)).code, 1);
  assert.equal(check(arm(silent, `el pedido ${'0'.repeat(40)} sobre la base armada`)).code, 1);
  // ni el de otro pedido que toca el mismo gemelo: ahí el archivo es otro
  assert.equal(check(arm(silent, `el pedido ${told} sobre la base armada`)).code, 1);
  // ni aunque el gemelo haya quedado igual, si el otro pedido no toca lo demás que toca éste
  git(d, 'checkout', '-q', '-B', 'tercero', base);
  const same = commit(d, 'el mismo sh, y otra cosa', { 'propio/a.sh': 'tres\n', 'otra.md': 'x\n' });
  assert.equal(check(arm(same, `el pedido ${told} sobre la base armada`)).code, 1);
  // un rango con más de dos puntas no se mide a medias
  for (const range of [`${base}..${told}..no-existe`, `${base}...${told}`]) assert.equal(run(['--range', range, '--root', d], d).code, 2, range);
  // los mensajes que se leen son los que escribe la revisión
  const review = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'run-base-controls.sh'), 'utf8');
  assert.ok(review.includes('`el pedido ${short(a.tip)} con ${label}`'), 'run-base-controls.sh cambió el mensaje del commit que arma: ARMED tiene que leerlo');
});

// La revisión corre por bash y saca varias copias de trabajo por corrida: en la CI la mide la parte de Linux.
test('T17 Twin_ThroughTheReview_TwoPasses — por run-base-controls.sh, con la pasada de la base y la del pedido', { skip: process.platform === 'win32' ? 'la revisión desde la base corre en Linux' : false }, (t) => {
  const inventory = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const named = (l) => l.filter((x) => x.name === 'twin-files');
  const RULES = 'scripts/ci/toy-rules.json';
  const toy = {
    [SELF]: fs.readFileSync(SCRIPT, 'utf8'),
    'scripts/lib/clean-git-env.js': fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'), 'utf8'),
    [RULES]: '{"uno":1}\n',
    'scripts/ci/toy.js': '// el control de juguete\n',
    '.githooks/pre-commit-checks': '#!/usr/bin/env bash\nnode "$REPO_ROOT/scripts/ci/toy.js"\n',
    'scripts/ci/controls-from-base.json': JSON.stringify({
      hook: '.githooks/pre-commit-checks',
      passes: named(inventory.passes),
      controls: [...named(inventory.controls), { name: 'toy', script: 'scripts/ci/toy.js', rules: [RULES] }],
      content: [FORMS],
      workflows: [],
      approvals: '.tycon/control-changes/',
      control_change_approval: 'platform',
    }),
  };
  const review = (d, tip, base = 'main', from = base) => {
    const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'ci', 'run-base-controls.sh'), 'run', '--root', d, '--base', base, '--range', `${from}...${tip}`], { cwd: d, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const why = '\n\nTwin-not-needed: el ps1 no lee esa variable';
  // cada pedido cambia además la regla de otro control: así la revisión hace las dos pasadas, y arma los commits
  const request = (d, message, files) => {
    git(d, 'checkout', '-q', '-B', 'pedido', 'main');
    return commit(d, message, { [RULES]: '{"dos":2}\n', ...files });
  };
  const bothPasses = (r, mark, code) => {
    const passes = r.out.split('\n').filter((l) => l.includes('base-controls: twin-files'));
    // la revisión puede sumar otras, con la base sólo en un archivo
    for (const which of [/\(base [0-9a-f]+\)$/, /\(pedido [0-9a-f]+\)$/]) assert.ok(passes.some((l) => which.test(l)), `${which}: ${r.out}`);
    assert.ok(passes.every((l) => l.startsWith(mark)), r.out);
    assert.equal(r.code, code, r.out);
  };
  const armed = toyRepo(t, null, { ...THIN, ...toy });
  // como la validación del repo de mantenimiento: arma main y la base del pedido en dos commits sueltos, y el pedido en
  // uno sobre esa base. Main armado no es ancestro del pedido, así que la revisión además los mezcla
  const mainTree = (message) => git(armed, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', message);
  const armedMain = mainTree('lo público sobre main');
  const armedBase = mainTree('lo público sobre la base del pedido');
  const armedReview = (tip) => review(armed, git(armed, 'commit-tree', `${tip}^{tree}`, '-p', armedBase, '-m', `el pedido ${tip} sobre la base armada`), armedMain, armedBase);
  bothPasses(armedReview(request(armed, 'no toca gemelos', {})), '✅', 0);
  bothPasses(armedReview(request(armed, 'sólo el sh', { 'propio/a.sh': 'dos\n' })), '❌', 1);
  bothPasses(armedReview(request(armed, `sólo el sh${why}`, { 'propio/a.sh': 'dos\n' })), '✅', 0);
  // en el público, sin ese armado previo: los commits los arma la propia revisión
  const own = toyRepo(t, null, toy);
  bothPasses(review(own, request(own, `sólo el sh${why}`, { [SH]: 'dos\n' })), '✅', 0);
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
