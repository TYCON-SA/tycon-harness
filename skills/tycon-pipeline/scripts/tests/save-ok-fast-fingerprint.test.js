'use strict';
/**
 * save-ok-fast-fingerprint.test.js — la huella del código no vuelve a leer todo el repo (T-794).
 *
 * El freno de guardar saca la huella de cada repo antes de empujar dentro de una corrida (save-ok.js, `huella`). La
 * armaba en un índice aparte desde cero: git volvía a leer y hashear cada archivo, 12,8 s en un repo de 15.600 archivos
 * con la máquina cargada, y el freno del commit no alcanzaba a decidir en sus 20 s. Arrancar el índice aparte desde una
 * copia del índice real (que ya sabe qué archivos no cambiaron) y volverlo a HEAD con `read-tree --reset` da el mismo
 * árbol.
 *
 * Lo que no se puede perder:
 *   · el árbol de la huella es exactamente el de siempre (HEAD más todo lo del disco que git no ignora), también con lo
 *     preparado de forma rara: un ignorado agregado a mano, uno de HEAD sacado del índice, un cambio preparado y
 *     deshecho en el disco, uno preparado y vuelto a editar, archivos marcados para no mirarse, un cambio del mismo
 *     tamaño en el segundo del índice;
 *   · con índice real, la huella parte de él (no de cero), salvo en Windows (T-1221); sin índice, como siempre;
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
const WIN = process.platform === 'win32';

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

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// espera al principio del próximo segundo del reloj
// stable-data: lee el reloj sólo para alinearse con el segundo en que git anota los archivos; no compara fechas con él
const startOfASecond = () => pause(1000 - (Date.now() % 1000) + 5);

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

// 🔴 Falla con: la huella que arma el índice aparte desde cero (read-tree HEAD sin --reset): git vuelve a leer y hashear
// cada archivo del repo, y con la máquina cargada el freno del commit se pasa de su tope.
test('Huella_ConIndiceReal_ParteDeEl_YSinIndiceComoSiempre @fix-T-794', (t) => {
  const repo = toyRepo(t);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "cambiado";\n');
  launched.length = 0;
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  const add = launched.findIndex((c) => c === 'add -A');
  assert.ok(add > 0, launched.join('\n'));
  if (WIN) {
    // en Windows no parte del índice real (T-1221): Huella_EnWindows_ArmaDesdeHead
    assert.ok(launched.includes('read-tree HEAD'), `en Windows arma desde HEAD: ${launched.join(' | ')}`);
  } else {
    assert.ok(launched.slice(0, add).includes('read-tree --reset HEAD'), `parte del índice real: ${launched.join(' | ')}`);
    assert.ok(!launched.includes('read-tree HEAD'), `no arma desde cero: ${launched.join(' | ')}`);
  }
  assert.strictEqual(h.arbol, referenceTree(repo));
  // sin índice real (un repo recién clonado con el índice borrado): como siempre, y el mismo árbol
  fs.rmSync(path.join(repo, '.git', 'index'));
  launched.length = 0;
  const sin = S.huella(repo);
  assert.ok(!sin.error, JSON.stringify(sin));
  assert.ok(launched.includes('read-tree HEAD'), launched.join(' | '));
  assert.strictEqual(sin.arbol, referenceTree(repo));
});

// 🔴 Falla con: volver el índice copiado a HEAD con `read-tree -m`: con algo preparado y vuelto a editar git se niega, y
// la huella vuelve a armar el índice desde cero (lo lento).
test('Huella_PreparadoYVueltoAEditar_NoVuelveALoLento @fix-T-794', (t) => {
  const repo = toyRepo(t);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "preparado";\n');
  git(repo, ['add', 'src/f1.js']);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "vuelto a editar";\n');
  launched.length = 0;
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  if (!WIN) assert.ok(!launched.includes('read-tree HEAD'), `no arma desde cero: ${launched.join(' | ')}`);
  assert.strictEqual(h.arbol, referenceTree(repo));
});

// 🔴 Falla con: una huella que en Windows parte de la copia del índice real. Git de Windows anota como último cambio la
// fecha de creación, que editar no mueve: un cambio del mismo tamaño con la fecha vuelta atrás queda fuera de la huella,
// y la firma de guardar sigue valiendo (los dos casos de abajo, en Windows).
test('Huella_EnWindows_ArmaDesdeHead @fix-T-1221', (t) => {
  assert.strictEqual(S.copiaElIndiceReal('win32'), false);
  assert.strictEqual(S.copiaElIndiceReal('darwin'), true);
  assert.strictEqual(S.copiaElIndiceReal('linux'), true);
  assert.strictEqual(S.copiaElIndiceReal(), !WIN);
  const repo = toyRepo(t);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "cambiado";\n');
  launched.length = 0;
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  assert.strictEqual(launched.includes('read-tree --reset HEAD'), !WIN, launched.join(' | '));
  assert.strictEqual(h.arbol, referenceTree(repo));
});

// 🔴 Falla con: una huella que copia el índice real con sus marcas de no mirar: `add -A` saltea el archivo
// assume-unchanged editado y el skip-worktree borrado, y la huella no ve esos cambios.
test('Huella_ArchivosMarcadosParaNoMirarse_MismoArbolQueSiempre @fix-T-794', (t) => {
  const repo = toyRepo(t);
  git(repo, ['update-index', '--assume-unchanged', 'src/f1.js']);
  fs.writeFileSync(path.join(repo, 'src', 'f1.js'), 'module.exports = "cambiado sin mirar";\n');
  git(repo, ['update-index', '--skip-worktree', 'src/f2.js']);
  fs.rmSync(path.join(repo, 'src', 'f2.js'));
  launched.length = 0;
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  assert.ok(launched.includes('read-tree HEAD'), `con marcas se arma desde HEAD: ${launched.join(' | ')}`);
  assert.strictEqual(h.arbol, referenceTree(repo));
});

// 🔴 Falla con: una copia del índice real con fecha nueva. Un archivo cambiado con el mismo tamaño y la misma fecha que
// el índice deja de volver a mirarse (git sólo desconfía de los archivos tan nuevos como su índice) y queda fuera.
test('Huella_CambioDelMismoTamanoEnElSegundoDelIndice_LoVe @fix-T-794', (t) => {
  const repo = toyRepo(t);
  const f1 = path.join(repo, 'src', 'f1.js');
  const index = path.join(repo, '.git', 'index');
  const second = 1765454400;
  // todo dentro de un mismo segundo del reloj: así el instante del último cambio de f1 tampoco lo delata, y lo único que
  // hace que git lo vuelva a leer es la fecha del índice
  startOfASecond();
  fs.utimesSync(f1, second, second);
  git(repo, ['update-index', '--refresh']);
  fs.writeFileSync(f1, 'module.exports = 7;\n');
  fs.utimesSync(f1, second, second);
  fs.utimesSync(index, second, second);
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  assert.notStrictEqual(h.arbol, git(repo, ['rev-parse', 'HEAD^{tree}']), 'el cambio entra a la huella');
  assert.strictEqual(h.arbol, referenceTree(repo));
});

// 🔴 Falla con: una huella que deja mandar a la configuración de git de la persona. Con core.trustctime=false y
// core.checkStat=minimal, git sólo mira el tamaño y la fecha: un cambio del mismo tamaño con la fecha forzada hacia atrás
// no entra en la huella, aunque se haga mucho después.
test('Huella_ConfigQueNoMiraElUltimoCambio_IgualVeElCambio @fix-T-794', (t) => {
  const repo = toyRepo(t);
  git(repo, ['config', 'core.trustctime', 'false']);
  git(repo, ['config', 'core.checkStat', 'minimal']);
  const f1 = path.join(repo, 'src', 'f1.js');
  const second = 1765454400;
  fs.utimesSync(f1, second, second);
  git(repo, ['update-index', '--refresh']);
  // otro segundo del reloj: el instante del último cambio de f1 ya no es el que anotó el índice
  pause(1100);
  fs.writeFileSync(f1, 'module.exports = 7;\n');
  fs.utimesSync(f1, second, second);
  const h = S.huella(repo);
  assert.ok(!h.error, JSON.stringify(h));
  assert.notStrictEqual(h.arbol, git(repo, ['rev-parse', 'HEAD^{tree}']), 'el cambio entra a la huella');
  assert.strictEqual(h.arbol, referenceTree(repo));
});

// 🔴 Falla con: una regla fija que no saca lo que deja un `git -c` en el entorno (GIT_CONFIG_PARAMETERS). Gana sobre la
// regla: un commit con `-c core.trustctime=false -c core.checkStat=minimal` esconde un cambio del mismo tamaño con la
// fecha forzada hacia atrás.
test('Huella_GitConDashC_NoAflojaLaRegla @fix-T-794', (t) => {
  const repo = toyRepo(t);
  const f1 = path.join(repo, 'src', 'f1.js');
  const second = 1765454400;
  fs.utimesSync(f1, second, second);
  git(repo, ['update-index', '--refresh']);
  pause(1100);
  fs.writeFileSync(f1, 'module.exports = 7;\n');
  fs.utimesSync(f1, second, second);
  const before = process.env.GIT_CONFIG_PARAMETERS;
  process.env.GIT_CONFIG_PARAMETERS = "'core.trustctime'='false' 'core.checkstat'='minimal'";
  let h;
  try { h = S.huella(repo); } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_PARAMETERS; else process.env.GIT_CONFIG_PARAMETERS = before;
  }
  assert.ok(!h.error, JSON.stringify(h));
  assert.notStrictEqual(h.arbol, git(repo, ['rev-parse', 'HEAD^{tree}']), 'el cambio entra a la huella');
  assert.strictEqual(h.arbol, referenceTree(repo));
});
