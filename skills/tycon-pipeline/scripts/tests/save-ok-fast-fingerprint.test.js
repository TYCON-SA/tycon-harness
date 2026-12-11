'use strict';
/**
 * save-ok-fast-fingerprint.test.js — la huella del código no vuelve a leer todo el repo (T-794).
 *
 * El freno de guardar saca la huella de cada repo antes de empujar dentro de una corrida (save-ok.js, `huella`). La
 * armaba en un índice aparte desde cero: git volvía a leer y hashear cada archivo, 12,8 s en un repo de 15.600 archivos
 * con la máquina cargada, y el freno del commit no alcanzaba a decidir en sus 20 s. Arrancar el índice aparte desde una
 * copia del índice real (que ya sabe qué archivos no cambiaron) y volverlo a HEAD con `read-tree -m` da el mismo árbol.
 *
 * Lo que no se puede perder:
 *   · el árbol de la huella es exactamente el de siempre (HEAD más todo lo del disco que git no ignora), también con lo
 *     preparado de forma rara: un ignorado agregado a mano, uno de HEAD sacado del índice, un cambio preparado y
 *     deshecho en el disco;
 *   · con índice real, la huella parte de él (no de cero); sin índice, como siempre;
 *   · el índice real del repo no cambia.
 *
 * Cada caso con su repo de juguete en una carpeta temporal y su casa (HOME).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@lab', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@lab',
  GIT_AUTHOR_DATE: '2026-12-11T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-11T12:00:00Z' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
const git = (repo, args, env = {}) => cp.execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...GIT_ENV, ...env }, windowsHide: true }).trim();

// los comandos de git que lanza la huella, en orden: se anotan sin cambiar lo que hacen
const launched = [];
const realSpawnSync = cp.spawnSync;
cp.spawnSync = function (file, args, ...rest) {
  if (file === 'git' && Array.isArray(args)) launched.push(args.slice(2).join(' '));
  return realSpawnSync.call(this, file, args, ...rest);
};
const S = require('../lib/save-ok.js');

function toyRepo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-fast-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(repo, 'src', `f${i}.js`), `module.exports = ${i};\n`);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'build/\n*.log\n');
  fs.mkdirSync(path.join(repo, 'build'));
  fs.writeFileSync(path.join(repo, 'build', 'tracked.out'), 'en HEAD aunque se ignora\n');
  git(repo, ['add', '-A']);
  git(repo, ['add', '-f', 'build/tracked.out']);
  git(repo, ['commit', '-q', '-m', 'base']);
  return repo;
}

/** El árbol de siempre: un índice aparte desde HEAD, con todo lo del disco. */
function referenceTree(repo) {
  const index = path.join(repo, '.git', `ref-index-${process.pid}`);
  try {
    git(repo, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: index });
    git(repo, ['add', '-A'], { GIT_INDEX_FILE: index });
    return git(repo, ['write-tree'], { GIT_INDEX_FILE: index });
  } finally { fs.rmSync(index, { force: true }); fs.rmSync(`${index}.lock`, { force: true }); }
}

// 🔴 Falla con: un arreglo que copia el índice real sin volverlo a HEAD (un ignorado agregado a mano entra a la huella, o
// uno de HEAD sacado del índice se pierde), o que no ve los cambios del disco.
test('Huella_MismoArbolQueSiempre_ConLoPreparadoRaro @fix-T-794', (t) => {
  const repo = toyRepo(t);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "cambiado";\n');
  fs.rmSync(path.join(repo, 'src', 'f2.js'));
  fs.writeFileSync(path.join(repo, 'src', 'nuevo.js'), 'module.exports = "nuevo";\n');
  fs.writeFileSync(path.join(repo, 'ruido.log'), 'ignorado y sin seguir\n');
  // un ignorado agregado a mano al índice: no está en HEAD
  fs.writeFileSync(path.join(repo, 'build', 'forzado.out'), 'agregado con -f\n');
  git(repo, ['add', '-f', 'build/forzado.out']);
  // uno de HEAD que se ignora, sacado del índice pero todavía en el disco
  git(repo, ['rm', '-q', '--cached', 'build/tracked.out']);
  // un cambio preparado y deshecho en el disco
  fs.writeFileSync(path.join(repo, 'src', 'f3.js'), 'module.exports = "preparado";\n');
  git(repo, ['add', 'src/f3.js']);
  fs.writeFileSync(path.join(repo, 'src', 'f3.js'), 'module.exports = 3;\n');
  const indexBefore = fs.readFileSync(path.join(repo, '.git', 'index'));
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  assert.strictEqual(h.arbol, referenceTree(repo), 'el mismo árbol exacto que la huella de siempre');
  assert.ok(fs.readFileSync(path.join(repo, '.git', 'index')).equals(indexBefore), 'el índice real no cambia');
  assert.deepStrictEqual(fs.readdirSync(path.join(repo, '.git')).filter((f) => f.startsWith('save-ok-index')), [], 'no deja índices aparte');
});

// 🔴 Falla con: la huella que arma el índice aparte desde cero (read-tree HEAD sin -m): git vuelve a leer y hashear
// cada archivo del repo, y con la máquina cargada el freno del commit se pasa de su tope.
test('Huella_ConIndiceReal_ParteDeEl_YSinIndiceComoSiempre @fix-T-794', (t) => {
  const repo = toyRepo(t);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "cambiado";\n');
  launched.length = 0;
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  const add = launched.findIndex((c) => c === 'add -A');
  assert.ok(add > 0, launched.join('\n'));
  assert.strictEqual(launched[add - 1], 'read-tree -m HEAD', `parte del índice real: ${launched.join(' | ')}`);
  assert.strictEqual(h.arbol, referenceTree(repo));
  // sin índice real (un repo recién clonado con el índice borrado): como siempre, y el mismo árbol
  fs.rmSync(path.join(repo, '.git', 'index'));
  launched.length = 0;
  const sin = S.huella(repo);
  assert.ok(!sin.error, JSON.stringify(sin));
  assert.ok(launched.includes('read-tree HEAD'), launched.join(' | '));
  assert.strictEqual(sin.arbol, referenceTree(repo));
});
