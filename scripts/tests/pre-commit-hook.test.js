#!/usr/bin/env node
/**
 * pre-commit-hook.test.js — `publicHarnessHook` da el gancho del arnés público también en el árbol armado, y nunca
 * otro en su lugar.
 *
 * En el árbol armado (el privado con el público encima) `.githooks/pre-commit-checks` es la copia propia del privado:
 * las suites que miran el texto del gancho público lo leían y daban rojo en la noche, sin que el gancho público
 * cambiara. Leen el público de TYCON_CHECKS_PUBLIC_HOOK o, sin ella, el que la superposición deja en el `.git` del
 * árbol; sin ninguno de los dos, tiran (no poder mirarlo no es verde).
 *
 * Correr: node --test scripts/tests/pre-commit-hook.test.js
 */
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { preCommitHook, publicHarnessHook, OVERWRITTEN_DIR } = require('./lib/pre-commit-hook.js');

const dirs = [];
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-commit-hook-'));
  dirs.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

// 🔴 Falla con: las suites del gancho leyendo la copia propia del privado en el árbol armado (rojas desde el 23/11, sin
// que el gancho público cambiara), o un árbol armado sin el gancho público que pasa verde sin haberlo mirado
test('T1 PublicHarnessHook_ArbolArmado_LeeElPublicoOFalla — con la copia propia del privado, el público por la variable; sin ella, tira', () => {
  const publico = tree({ '.githooks/pre-commit-checks': '# el público\n' });
  const armado = tree({
    '.githooks/pre-commit-checks': '# la copia del privado\n',
    '.tycon/internal-forms.json': JSON.stringify({ layout: 'thin', own: { '.githooks/pre-commit-checks': 'la suya' }, mirror: {} }),
  });
  const conVariable = path.join(publico, '.githooks', 'pre-commit-checks');
  assert.strictEqual(publicHarnessHook(armado, { TYCON_CHECKS_PUBLIC_HOOK: conVariable }), conVariable);
  assert.throws(() => publicHarnessHook(armado, {}), /copia propia del privado.*TYCON_CHECKS_PUBLIC_HOOK/);
  assert.throws(() => publicHarnessHook(armado, { TYCON_CHECKS_PUBLIC_HOOK: path.join(publico, 'no-esta') }), /no existe/);
});

// 🔴 Falla con: el gancho público sólo por la variable (T-1703): el portón y `assemble-tree.js` no la ponían, y las suites
// del gancho salían rojas en toda corrida del árbol armado
test('T3 PublicHarnessHook_LoDejaLaSuperposicion_LoLeeSinVariable — también en un worktree; la variable gana, y el de otro repo no vale', () => {
  const armado = tree({
    '.githooks/pre-commit-checks': '# la copia del privado\n',
    '.tycon/internal-forms.json': JSON.stringify({ layout: 'thin', own: { '.githooks/pre-commit-checks': 'la suya' }, mirror: {} }),
  });
  const git = (dir, ...args) => {
    const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],
      { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-19T12:00:00Z' } });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  // cada motivo con su texto: quien lo lee sabe qué falta
  assert.throws(() => publicHarnessHook(armado, {}), /no pude preguntarle a git/, 'una carpeta que no es un repo');
  git(armado, 'init', '-q'); git(armado, 'add', '-A'); git(armado, 'commit', '-q', '-m', 'x');
  assert.throws(() => publicHarnessHook(armado, {}), /la superposición no lo dejó/, 'un repo sin el gancho guardado sigue tirando');
  const dejar = (dir) => {
    const f = path.resolve(dir, git(dir, 'rev-parse', '--git-path', `${OVERWRITTEN_DIR}/.githooks/pre-commit-checks`));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '# el público\n');
    fs.writeFileSync(path.join(path.dirname(path.dirname(f)), 'COMMIT'), `${git(dir, 'rev-parse', 'HEAD')}\n`);
    return f;
  };
  const dejado = dejar(armado);
  assert.strictEqual(publicHarnessHook(armado, {}), dejado);
  assert.strictEqual(git(armado, 'status', '--porcelain'), '', 'no ensucia el árbol');
  const sello = path.join(path.dirname(path.dirname(dejado)), 'COMMIT');
  fs.renameSync(sello, `${sello}.x`);
  assert.throws(() => publicHarnessHook(armado, {}), /la superposición no lo dejó/, 'sin el sello no se sabe de qué commit es');
  fs.renameSync(`${sello}.x`, sello);
  const worktree = path.join(tree({}), 'w');
  git(armado, 'worktree', 'add', '-q', '--detach', worktree);
  const delWorktree = dejar(worktree);
  assert.notStrictEqual(delWorktree, dejado);
  assert.strictEqual(publicHarnessHook(worktree, {}), delWorktree);
  // una variable que nombra algo que no está sigue tirando: no se cambia por otro gancho callado
  assert.throws(() => publicHarnessHook(armado, { TYCON_CHECKS_PUBLIC_HOOK: path.join(armado, 'no-esta') }), /no existe/);
  // una carpeta adentro de ese repo no toma el gancho de afuera
  const adentro = path.join(armado, 'sub');
  fs.cpSync(path.join(armado, '.tycon'), path.join(adentro, '.tycon'), { recursive: true });
  assert.throws(() => publicHarnessHook(adentro, {}), /no es la raíz de su repo/);
  // lo que dejó la superposición de otro commit puede ser un gancho viejo
  git(armado, 'commit', '-q', '--allow-empty', '-m', 'otro');
  assert.throws(() => publicHarnessHook(armado, {}), /es de otro commit/);
});

test('T2 PublicHarnessHook_FueraDelArbolArmado_ElDelRepo — sin la lista del privado, o sin el gancho en ella, el del repo', () => {
  const publico = tree({ '.githooks/pre-commit-checks': '# el público\n' });
  assert.strictEqual(publicHarnessHook(publico, {}), preCommitHook('harness', publico));
  const otraCopia = tree({
    '.githooks/pre-commit-checks': '# el del árbol\n',
    '.tycon/internal-forms.json': JSON.stringify({ layout: 'thin', own: { 'README.md': 'la suya' }, mirror: {} }),
  });
  assert.strictEqual(publicHarnessHook(otraCopia, { TYCON_CHECKS_PUBLIC_HOOK: '/no/importa' }), preCommitHook('harness', otraCopia));
  const rota = tree({ '.githooks/pre-commit-checks': '#\n', '.tycon/internal-forms.json': '{ roto' });
  assert.throws(() => publicHarnessHook(rota, {}), /no pude leer/);
});
