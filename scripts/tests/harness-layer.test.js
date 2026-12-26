'use strict';
/**
 * harness-layer.test.js — lo que quedó en una máquina de la capa interna, que ya no existe (scripts/setup/harness/layer.js).
 *
 * El módulo sólo lee. Lo que no se puede perder:
 *   · lo que la capa dejó y sigue igual se nombra; lo que la persona editó, lo que no está y lo que ya es del público, no;
 *   · un agregado editado a mano que la versión nueva empieza a seguir se nombra ANTES de mover el árbol: git lo pisaría
 *     sin avisar, porque el bloque de la capa lo excluye;
 *   · un agregado que el público ya sigue deja de contar: si no, la primera versión que lo cambie frenaría para siempre;
 *   · un manifiesto ilegible o con una ruta que sale del árbol es un problema dicho, nunca «no hay capa»;
 *   · la regla de la ruta segura, que también usa la capa del equipo (team.js).
 * En Node a propósito: corre igual en el agente Windows. Repos de juguete en un temporal, sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const L = require(path.join(__dirname, '..', 'setup', 'harness', 'layer.js'));

const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'layer-left-'));
test.after(() => fs.rmSync(LAB, { recursive: true, force: true }));

const GIT_ENV = (() => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid',
    GIT_AUTHOR_DATE: '2026-10-06T00:00:00Z', GIT_COMMITTER_DATE: '2026-10-06T00:00:00Z',
  });
})();
function git(dir, args) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args], { windowsHide: true, env: GIT_ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
function write(dir, rel, text) {
  const file = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const PLAN = '# plan privado\n';
const README = '# README interno\n';
/** El árbol de una máquina que tuvo la capa: dos commits públicos, un pisado, un agregado excluido y el manifiesto. */
function machine(name) {
  const tree = path.join(LAB, name);
  fs.mkdirSync(tree);
  git(tree, ['init', '-q']);
  write(tree, 'README.md', '# README público\n');
  git(tree, ['add', '-A']); git(tree, ['commit', '-q', '-m', 'v1']);
  const v1 = git(tree, ['rev-parse', 'HEAD']);
  write(tree, 'tasks/plan.md', '# plan público\n');
  git(tree, ['add', '-A']); git(tree, ['commit', '-q', '-m', 'v2']);
  const v2 = git(tree, ['rev-parse', 'HEAD']);
  git(tree, ['reset', '-q', '--hard', v1]);
  write(tree, '.git/info/exclude', '# tycon-layer begin\n/tasks/\n# tycon-layer end\n');
  write(tree, 'README.md', README);
  write(tree, 'tasks/plan.md', PLAN);
  const files = [
    { path: 'README.md', kind: 'overwrite', sha256: sha256(README) },
    { path: 'tasks/plan.md', kind: 'add', sha256: sha256(PLAN) },
  ];
  return { tree, v1, v2, files };
}

test('T3 LayerLeftovers_NamesWhatStayedAsLeft_NotTheEdited_NotTheMissing_NotThePublic', () => {
  const m = machine('leftovers');
  assert.deepStrictEqual(L.leftovers(m.tree, m.files), { adds: ['tasks/plan.md'], overwrites: ['README.md'] });
  write(m.tree, 'README.md', '# README editado\n');
  assert.deepStrictEqual(L.leftovers(m.tree, m.files), { adds: ['tasks/plan.md'], overwrites: [] }, 'lo editado no es de la capa');
  fs.rmSync(path.join(m.tree, 'tasks'), { recursive: true });
  assert.deepStrictEqual(L.leftovers(m.tree, m.files), { adds: [], overwrites: [] }, 'lo que no está no quedó');
  // el público publica ese mismo contenido: desde ahí es del público
  const published = machine('published');
  git(published.tree, ['add', '-f', 'tasks/plan.md']); git(published.tree, ['commit', '-q', '-m', 'lo publica']);
  assert.deepStrictEqual(L.leftovers(published.tree, published.files).adds, [], 'lo que el commit instalado sigue igual es del público');
  // un pisado que el commit instalado ya no sigue no se puede devolver: queda como agregado, y no arrastra a los demás
  const dropped = machine('dropped');
  git(dropped.tree, ['rm', '-q', '--cached', 'README.md']); git(dropped.tree, ['commit', '-q', '-m', 'sin README']);
  assert.deepStrictEqual(L.leftovers(dropped.tree, dropped.files), { adds: ['README.md', 'tasks/plan.md'], overwrites: [] });
  assert.deepStrictEqual(L.leftovers(m.tree, null), { adds: [], overwrites: [] }, 'sin capa, nada');
  assert.throws(() => L.leftovers(LAB, m.files), /no pude leer el commit/, 'un árbol que no se lee se dice');
});

test('T4 LayerEditedAdds_FreshlyTrackedAndEdited_IsNamed_OnceThePublicTracksItNoMore', () => {
  const m = machine('edited');
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, m.v2), [], 'un agregado intacto es del mecanismo');
  write(m.tree, 'tasks/plan.md', '# plan editado a mano\n');
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, m.v2), ['tasks/plan.md'], 'editado y seguido por la versión nueva');
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, m.v1), [], 'una versión que no lo sigue no lo toca');
  write(m.tree, 'tasks/plan.md', '# plan público\n');
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, m.v2), [], 'ya tiene el contenido de la versión nueva: no se pierde nada');
  fs.rmSync(path.join(m.tree, 'tasks'), { recursive: true });
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, m.v2), [], 'lo que no está no se pierde');
  // ya en la versión que lo sigue: el manifiesto viejo no puede frenar la que venga después
  git(m.tree, ['reset', '-q', '--hard', m.v2]);
  write(m.tree, 'tasks/plan.md', '# plan público, otra versión\n');
  git(m.tree, ['add', '-f', 'tasks/plan.md']); git(m.tree, ['commit', '-q', '-m', 'v3']);
  const v3 = git(m.tree, ['rev-parse', 'HEAD']);
  git(m.tree, ['reset', '-q', '--hard', m.v2]);
  assert.deepStrictEqual(L.editedAdds(m.tree, m.files, v3), [], 'lo que el commit instalado sigue lo cuida git, no el manifiesto');
});

test('T5 LayerManifest_MissingIsNoLayer_BrokenOrUnsafeIsSaid', () => {
  const file = path.join(LAB, 'layer.json');
  assert.deepStrictEqual(L.readManifest(file), { ok: true, files: null, problem: null }, 'sin archivo: la máquina no tuvo la capa');
  const files = [{ path: 'a.md', kind: 'add', sha256: 'x' }, { path: 'b.md', kind: 'overwrite', sha256: 'y' }];
  fs.writeFileSync(file, JSON.stringify({ schema: 1, files }));
  assert.deepStrictEqual(L.readManifest(file), { ok: true, files, problem: null });
  for (const [what, text] of [['roto', '{'], ['sin files', '{}'], ['null', 'null'], ['una entrada nula', '{"files":[null]}'], ['sin path', '{"files":[{"kind":"add"}]}'],
    ['sale del árbol', '{"files":[{"path":"../fuera","kind":"add"}]}']]) {
    fs.writeFileSync(file, text);
    const r = L.readManifest(file);
    assert.strictEqual(r.ok, false, what);
    assert.strictEqual(r.files, null, what);
    assert.ok(r.problem.includes(file), `${what}: no nombra el archivo: ${r.problem}`);
  }
});

test('T7 LayerWritersList_StaysForTheUpdateOfAnOlderVersion', () => {
  // La lee del árbol YA actualizado el programa de una versión de antes, para volver a apilar la capa. Medido contra ese
  // programa: sin el archivo, o sin rutas en él, la actualización vuelve atrás y la máquina queda trabada.
  const file = path.join(__dirname, 'fixtures', 'harness-tree-writers.json');
  assert.ok(fs.existsSync(file), 'harness-tree-writers.json no se borra: con él se actualiza una máquina con la capa interna');
  const { writers } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(Array.isArray(writers) && writers.length > 0, 'la lista trae «writers»');
  const paths = writers.flatMap((w) => w.paths || []);
  assert.ok(paths.length > 0 && paths.every((p) => typeof p === 'string' && p), 'y sus rutas: una por lo menos, y son texto');
});

test('T6 LayerSafePath_NeverLeavesTheTree', () => {
  for (const p of ['a.md', 'tasks/plan.md', '.github/x.yml', '.gitignore']) assert.ok(L.isSafeLayerPath(p), p);
  for (const p of ['', null, 3, '/etc/x', '../x', 'a/../b', 'a//b', './a', 'C:x', 'C:/x', 'a\\b', '.git/config', 'a/.GIT/x']) assert.ok(!L.isSafeLayerPath(p), String(p));
});
