#!/usr/bin/env node
/**
 * touched-files.test.js — ¿qué archivos toca la story, y SE SABE?
 *
 * El test-gate del arnés deja de correr exportador-real (24-41 min) cuando la story no toca
 * su carpeta de publicación (en este laboratorio, `scripts/lab-pub/**`). Esa decisión se apoya en esta lib, así que la pregunta que importa no es
 * sólo «¿toca?» sino «¿se pudo mirar?»: si git falla o no hay de dónde sacar los cambios, la respuesta
 * es `known: false` y el gate corre todo. «No pude mirar» nunca se lee como «no toca».
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib', 'touched-files.js');
// Los archivos del laboratorio llevan nombres que no existen en el arnés: la copia pública traduce las rutas del arnés
// ya renombradas, y una ruta real aquí se traduciría a medias.
const PUBLICATION = ['scripts/lab-pub/**'];

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.email=t@t', '-c', 'user.name=t', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Repo git de laboratorio con un commit base; devuelve { repo, base, write, story }. */
function lab() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-files-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  const write = (rel, body = 'x\n') => {
    const p = path.join(repo, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  };
  write('scripts/lab-pub/lab-tool.js', 'module.exports = 1;\n');
  write('scripts/hooks/x.js', 'module.exports = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  const base = git(repo, 'rev-parse', 'HEAD');
  const story = (declared) => {
    const p = path.join(root, 'story.md');
    fs.writeFileSync(p, ['---', 'epic: 9', 'story: "9.9"', 'status: in-progress',
      'files_to_modify:', ...declared.map((d) => `  - "${d}"`), '---', '', '# Story 9.9', ''].join('\n'));
    return p;
  };
  return { root, repo, base, write, story };
}

test('T1 TouchedFiles_DeclaredButUnchanged_DoesNotTouch — lo que la story declara y la corrida no cambió NO cuenta', () => {
  // El corte es el cambio REAL, no la lista de la story. Una story
  // de varias tandas declara archivos de las tandas que vienen; sumarlos haría correr exportador-real (más de
  // 10 min) en una tanda que no toca la publicación. Lo commiteado antes de la
  // base es de una tanda anterior, que ya pasó su control; lo que la corrida cambia lo ve el diff.
  // 🔴 rojo si: volver a sumar `sources.declared` a `files` → la declarada sin cambio «toca».
  const { touchedFiles, touches } = require(LIB);
  const L = lab();
  const r = touchedFiles({ repo: L.repo, storyPath: L.story(['scripts/lab-pub/lab-tool.js']), baseRef: L.base });
  assert.equal(r.known, true, `esperaba known:true y salió ${JSON.stringify(r)}`);
  assert.ok(!r.files.includes('scripts/lab-pub/lab-tool.js'), `lo declarado sin cambio no entra: ${JSON.stringify(r.files)}`);
  assert.deepEqual(r.sources.declared, ['scripts/lab-pub/lab-tool.js'], 'lo declarado queda como dato');
  assert.equal(touches(r.files, PUBLICATION), false);
});

test('T2 TouchedFiles_InDiffOrUntracked_Touches — un cambio real bajo la carpeta cuenta aunque la story no lo declare', () => {
  // 🔴 rojo si: mirar sólo lo declarado → la story que edita exportar.js sin declararlo se saltea
  //    la única prueba que mira la copia pública.
  const { touchedFiles, touches } = require(LIB);
  const modified = lab();
  modified.write('scripts/lab-pub/lab-tool.js', 'module.exports = 2;\n');
  const r1 = touchedFiles({ repo: modified.repo, storyPath: modified.story(['scripts/hooks/x.js']), baseRef: modified.base });
  assert.equal(r1.known, true);
  assert.equal(touches(r1.files, PUBLICATION), true, 'el archivo modificado bajo la carpeta cuenta');

  // 🔴 rojo si: `git diff` sin `ls-files --others` → un archivo NUEVO sin agregar al índice no se ve.
  const untracked = lab();
  untracked.write('scripts/lab-pub/nuevo.js', 'module.exports = 3;\n');
  const r2 = touchedFiles({ repo: untracked.repo, storyPath: untracked.story(['scripts/hooks/x.js']), baseRef: untracked.base });
  assert.equal(r2.known, true);
  assert.equal(touches(r2.files, PUBLICATION), true, 'el archivo sin trackear bajo la carpeta cuenta');
});

test('T3 TouchedFiles_NothingUnderPrefix_DoesNotTouch — fuera de la carpeta, y lo de otro repo no confunde', () => {
  // 🔴 rojo si: un patrón que compara por substring (`includes('lab-pub')`) → `scripts/lab-pub-old/`
  //    o una entrada `(agent-skills) …/lab-pub/…` de OTRO repo harían correr la suite de más.
  const { touchedFiles, touches } = require(LIB);
  const L = lab();
  L.write('scripts/hooks/x.js', 'module.exports = 9;\n');
  L.write('scripts/lab-pub-old/y.js', 'y\n');
  const r = touchedFiles({ repo: L.repo,
    storyPath: L.story(['scripts/hooks/x.js', '(agent-skills) skills/tycon-pipeline/scripts/lab-pub/z.js']), baseRef: L.base });
  assert.equal(r.known, true);
  assert.ok(!r.files.some((f) => f.startsWith('(')), 'las entradas de otro repo no entran a la lista');
  assert.equal(touches(r.files, PUBLICATION), false);
});

test('T4 TouchedFiles_NoStoryNoGit_Unknown — sin story y sin git, no se sabe (nunca «no toca»)', () => {
  // 🔴 rojo si: devolver `{ known: true, files: [] }` cuando no hay de dónde mirar → el gate
  //    difiere exportador-real sin haber mirado nada.
  const { touchedFiles } = require(LIB);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-files-nogit-'));
  const r = touchedFiles({ repo: dir, storyPath: '', baseRef: null });
  assert.equal(r.known, false);
  assert.ok(r.reason && r.reason.length > 0, 'dice por qué no sabe');
});

test('T5 TouchedFiles_GitFails_Unknown — git que falla es «no sé», con el error de git', () => {
  // 🔴 rojo si: reusar `changedFiles` de test-scope.js, que traga el error y devuelve [] → «git falló»
  //    se lee igual que «no hay cambios».
  const { touchedFiles } = require(LIB);
  const L = lab();
  const r = touchedFiles({ repo: L.repo, storyPath: L.story(['scripts/hooks/x.js']), baseRef: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' });
  assert.equal(r.known, false);
  assert.match(r.reason, /git/i, 'el motivo nombra a git');
});

test('T5 — el CLI imprime el mismo JSON (lo consume test-gate.sh)', () => {
  // 🔴 rojo si: CLI que imprime texto o sale ≠ 0 cuando no sabe → test-gate no puede distinguir.
  const L = lab();
  L.write('scripts/lab-pub/lab-tool.js', 'module.exports = 5;\n');
  const r = spawnSync(process.execPath, [LIB, L.repo, L.story([]), L.base], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.known, true);
  assert.ok(j.files.includes('scripts/lab-pub/lab-tool.js'));
});

// ── Tres falsos «no toca» que el código tiene que evitar ─────────────────────────────────────────

test('T24 TouchedFiles_RenameOutOfFolder_Touches —mover un archivo FUERA de la carpeta también la toca', () => {
  // 🔴 rojo si: `git diff --name-only` colapsa el renombre a la ruta destino → la de origen (bajo
  //    scripts/lab-pub/) desaparece y exportador-real se difiere aunque la carpeta perdió un archivo.
  const { touchedFiles, touches } = require(LIB);
  const L = lab();
  fs.mkdirSync(path.join(L.repo, 'scripts', 'otrolugar'), { recursive: true });
  git(L.repo, 'mv', 'scripts/lab-pub/lab-tool.js', 'scripts/otrolugar/lab-tool.js');
  git(L.repo, 'commit', '-q', '-m', 'mover');
  const r = touchedFiles({ repo: L.repo, storyPath: L.story([]), baseRef: L.base, baseSource: 'marcador' });
  assert.equal(r.known, true);
  assert.ok(r.files.includes('scripts/lab-pub/lab-tool.js'), `la ruta de origen tiene que estar: ${JSON.stringify(r.files)}`);
  assert.equal(touches(r.files, PUBLICATION), true);
});

test('T25 TouchedFiles_BaseFallbackToHead_Unknown —si la base cayó a HEAD por defecto, no se sabe', () => {
  // 🔴 rojo si: con la base = HEAD (sin marcador ni TYCON_COVERAGE_BASE: test-gate corrido a mano sobre
  //    un commit hecho) el diff no ve lo commiteado → known:true, «no toca», y se difiere con la carpeta tocada.
  const { touchedFiles } = require(LIB);
  const L = lab();
  L.write('scripts/lab-pub/lab-tool.js', 'module.exports = 7;\n');
  git(L.repo, 'commit', '-q', '-am', 'toca lab-pub');
  const head = git(L.repo, 'rev-parse', 'HEAD');
  const r = touchedFiles({ repo: L.repo, storyPath: L.story(['scripts/hooks/x.js']), baseRef: head, baseSource: 'HEAD' });
  assert.equal(r.known, false, 'base por defecto = no se sabe qué se commiteó');
  assert.match(r.reason, /HEAD/);
});

test('T26 Touches_DoubleSlashOrDotSegments_Invalid — una barra doble, un «.» o un «..» no son «<carpeta>/**»', () => {
  // 🔴 rojo si: la clase del segmento repetido no excluía «/» → «scripts//lab-pub/**» pasaba como válido,
  //    nunca calzaba con nada y la suite quedaba diferida SIEMPRE, sin el aviso de campo mal formado.
  const { isValidPattern } = require(LIB);
  for (const p of ['scripts//lab-pub/**', '//scripts/**', 'scripts/./lab-pub/**', '../scripts/**', 'scripts/../x/**']) {
    assert.equal(isValidPattern(p), false, `«${p}» no es válido`);
  }
  assert.equal(isValidPattern('scripts/lab-pub/**'), true);
  assert.equal(isValidPattern('a.b/c-d_e/**'), true, 'un punto dentro del nombre sí vale');
});

test('touches — sólo entiende «<carpeta>/**»; otra forma no se interpreta', () => {
  // 🔴 rojo si: tratar «scripts/lab-pub» (sin /**) como prefijo de texto → también calza
  //    «scripts/lab-pub-old/x.js».
  const { touches, isValidPattern } = require(LIB);
  assert.equal(isValidPattern('scripts/lab-pub/**'), true);
  assert.equal(isValidPattern('scripts/lab-pub'), false);
  assert.equal(isValidPattern('scripts/*.js'), false);
  assert.equal(isValidPattern('/abs/**'), false);
  assert.equal(touches(['scripts/lab-pub-old/x.js'], ['scripts/lab-pub']), false);
  assert.equal(touches(['scripts/lab-pub/a/b.js'], ['scripts/lab-pub/**']), true);
});

test('T27 TouchedFiles_EmptyWithBranchCommits_Unknown — nada tocado desde la base, pero la rama ya trae commits propios: no se sabe', () => {
  // 🔴 rojo si: con la base del marcador en la punta y lo de la story ya commiteado, el diff sale vacío y se lee como
  //    «conocido y vacío» → el portón acotado sale verde sin correr ninguna suite.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'lo de la story');
  const head = git(L.repo, 'rev-parse', 'HEAD');
  const r = touchedFiles({ repo: L.repo, storyPath: L.story(['scripts/hooks/x.js']), baseRef: head, baseSource: 'marker' });
  assert.equal(r.known, false, `vacío con commits propios de la rama = no se sabe: ${JSON.stringify(r)}`);
  assert.match(r.reason, /1 commit/);
});

test('T28 TouchedFiles_EmptyOnMain_Known — nada tocado y nada propio de la rama: se sabe que no hay nada', () => {
  // 🔴 rojo si: tratar todo vacío como «no sé» → una corrida sin cambios corre la suite entera.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker' });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, []);
});

test('T29 TouchedFiles_EmptyWithoutMainBranch_Unknown — vacío y sin rama principal contra la que contar: no se sabe', () => {
  // 🔴 rojo si: sin main ni master el conteo de commits propios falla y se sigue como «conocido y vacío».
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'trabajo');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker' });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /rama principal/);
});

test('T30 TouchedFiles_TipBaseWithBranchCommitsAndStrayFiles_Unknown — base en la punta y commits propios: un archivo suelto o un .md cambiado no lo vuelven «conocido»', () => {
  // 🔴 rojo si: los commits propios se miran sólo cuando lo tocado sale vacío → un archivo sin seguimiento o un .md
  //    cambiado dan una lista que ninguna suite lee y el portón acotado sale verde sin correr nada.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'lo de la story');
  const head = git(L.repo, 'rev-parse', 'HEAD');
  L.write('notas.txt');
  let r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: head, baseSource: 'marker' });
  assert.equal(r.known, false, `archivo sin seguimiento: ${JSON.stringify(r)}`);
  assert.match(r.reason, /1 commit/);
  fs.rmSync(path.join(L.repo, 'notas.txt'));
  L.write('LEAME.md');
  git(L.repo, 'add', 'LEAME.md');
  git(L.repo, 'commit', '-q', '-m', 'un documento');
  const punta = git(L.repo, 'rev-parse', 'HEAD');
  L.write('LEAME.md', 'cambiado\n');
  r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: punta, baseSource: 'marker' });
  assert.equal(r.known, false, `.md cambiado: ${JSON.stringify(r)}`);
});

test('T31 TouchedFiles_BaseBehindTipWithStrayFile_Known — con la base atrás de la punta, el diff ya ve lo commiteado: se sabe', () => {
  // 🔴 rojo si: tratar todo commit propio como «no sé» aunque la base lo cubra → cada corrida acotada corre la suite entera.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'lo de la story');
  L.write('notas.txt');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker' });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual([...r.files].sort(), ['notas.txt', 'scripts/hooks/x.js']);
});

test('T32 TouchedFiles_BaseBehindTipByDocsCommit_Unknown — la base un commit detrás de la punta, y ese commit sólo trae documentación: no se sabe', () => {
  // 🔴 rojo si: el «no se sabe» depende de que la base esté justo en la punta → la story commiteada antes de la base y
  //    un commit de sólo .md encima dejan el diff con el .md y el portón acotado sale verde sin correr nada.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'lo de la story');
  const desde = git(L.repo, 'rev-parse', 'HEAD');
  L.write('LEAME.md');
  git(L.repo, 'add', 'LEAME.md');
  git(L.repo, 'commit', '-q', '-m', 'un documento');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: desde, baseSource: 'marker' });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /2 commit/);
});

test('T33 TouchedFiles_LaterBatchWithCodeChange_Known — una tanda posterior que cambia código con seguimiento: se sabe', () => {
  // 🔴 rojo si: los commits propios de una tanda anterior vuelven «no sé» toda corrida con la base en la punta → desde la
  //    segunda tanda el portón acotado corre la suite entera aunque el diff vea el cambio real.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'la tanda anterior');
  const head = git(L.repo, 'rev-parse', 'HEAD');
  L.write('scripts/hooks/x.js', 'module.exports = 3;\n');
  L.write('LEAME.md');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: head, baseSource: 'marker' });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual([...r.files].sort(), ['LEAME.md', 'scripts/hooks/x.js']);
});

test('T34 TouchedFiles_LaterBatchOnlyNewFiles_Unknown — con commits propios, una tanda que sólo crea archivos nuevos corre todo (frena de más, aceptado)', () => {
  // 🔴 rojo si: un archivo sin seguimiento cuenta como cambio real con commits propios → un archivo suelto deja el
  //    portón acotado verde sin correr la story ya commiteada.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'commit', '-q', '-am', 'la tanda anterior');
  const head = git(L.repo, 'rev-parse', 'HEAD');
  L.write('scripts/hooks/nuevo.js', 'module.exports = 1;\n');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: head, baseSource: 'marker' });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /1 commit/);
});

// ── La opción del árbol armado del privado ────────────────────────────────────────────────────────────────────────────
function labConRama() {
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  return L;
}
function commitear(L, rel, cuerpo = 'x\n') {
  L.write(rel, cuerpo);
  git(L.repo, 'add', rel);
  git(L.repo, 'commit', '-q', '-m', `toca ${rel}`);
}

test('T15 Touched_TreeOption_CommitsAfterBase_Known @story-8.279 @ac-27 — todos los commits de la rama están después de la base: se sabe, y hay que medir', () => {
  // 🔴 rojo si: la opción sigue contando `main..HEAD` → las ramas con sus papeles commiteados siguen en «no sé»; o si no
  //    marca `must_measure` → un cambio que ninguna suite nombra cierra en verde sin correr nada.
  const { touchedFiles } = require(LIB);
  const opts = (L) => ({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  const L = labConRama();
  commitear(L, 'LEAME.md');
  let r = touchedFiles(opts(L));
  assert.equal(r.known, true, JSON.stringify(r));
  assert.equal(r.must_measure, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['LEAME.md']);
  git(L.repo, 'checkout', '-q', 'main');
  L.write('scripts/hooks/en-main.js');
  git(L.repo, 'add', '-A');
  git(L.repo, 'commit', '-q', '-m', 'main avanza');
  git(L.repo, 'checkout', '-q', 'story');
  r = touchedFiles(opts(L));
  assert.equal(r.known, true, `main avanzó: ${JSON.stringify(r)}`);
  assert.equal(r.must_measure, true, JSON.stringify(r));
  const Y = labConRama();
  commitear(Y, 'specs/estado.yaml');
  r = touchedFiles(opts(Y));
  assert.equal(r.known, true, `un .yaml commiteado: ${JSON.stringify(r)}`);
  assert.equal(r.must_measure, true, `un .yaml commiteado también hay que medirlo: ${JSON.stringify(r)}`);
  assert.deepEqual(r.files, ['specs/estado.yaml']);
});

test('T16 Touched_TreeOption_CommitsBeforeBase_StaysUnknown @story-8.279 @ac-28 — commits antes de la base, o una base que no es un commit: no se sabe', () => {
  // 🔴 rojo si: la opción deja de mirar lo anterior a la base → lo de una tanda anterior queda sin medir; o si cuenta sin
  //    comprobar la base: `git rev-list main..<árbol vacío>` sale 0 sin error y daría «se sabe».
  const { touchedFiles } = require(LIB);
  const L = labConRama();
  commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  const desde = git(L.repo, 'rev-parse', 'HEAD');
  commitear(L, 'LEAME.md');
  let r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: desde, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /1 commit/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-files-'));
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'A.md'), 'a\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'story');
  fs.writeFileSync(path.join(root, 'B.md'), 'b\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'un documento');
  const vacio = execFileSync('git', ['-C', root, 'hash-object', '-t', 'tree', '--stdin'], { input: '', encoding: 'utf8' }).trim();
  r = touchedFiles({ repo: root, storyPath: '', baseRef: vacio, baseSource: 'arbol-vacio', onlyCommitsBeforeBase: true });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /no es un commit/);
  // sin rama principal: sin código a la vista no se sabe; con código se sabe, pero hay que medirlo
  const S = lab();
  git(S.repo, 'branch', '-M', 'trabajo');
  const opts = { repo: S.repo, storyPath: '', baseRef: S.base, baseSource: 'marker', onlyCommitsBeforeBase: true };
  r = touchedFiles(opts);
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /rama principal/);
  S.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  r = touchedFiles(opts);
  assert.equal(r.known, true, JSON.stringify(r));
  assert.equal(r.must_measure, true, JSON.stringify(r));
});

test('T16b Touched_TreeOption_NoMainBranch_StaysUnknown @story-8.279 @ac-28 — sin rama principal contra la que contar, una rama con sus papeles commiteados sigue sin saberse, como hoy', () => {
  // 🔴 rojo si: con la opción, «no hay rama principal» pasa a «se sabe, hay que medir» cuando el diff trae algo (T16 lo
  //    mira sólo con lo tocado vacío) → sin poder contar los commits anteriores a la base, lo de una tanda anterior queda
  //    fuera de lo tocado.
  const { touchedFiles } = require(LIB);
  const opts = (L, extra = {}) => ({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', ...extra });
  // el mismo caso con rama principal se sabe (AC 27): lo que cambia es sólo que no hay contra qué contar
  const conMain = labConRama();
  commitear(conMain, 'LEAME.md');
  const sabido = touchedFiles(opts(conMain, { onlyCommitsBeforeBase: true }));
  assert.equal(sabido.known, true, JSON.stringify(sabido));
  const L = lab();
  git(L.repo, 'branch', '-M', 'trabajo');
  commitear(L, 'LEAME.md');
  const con = touchedFiles(opts(L, { onlyCommitsBeforeBase: true }));
  assert.equal(con.known, false, JSON.stringify(con));
  assert.match(con.reason, /no hay rama principal/, JSON.stringify(con));
  assert.equal(con.must_measure, undefined, JSON.stringify(con));
  const sin = touchedFiles(opts(L));
  assert.equal(sin.known, false, `sin la opción, como hoy: ${JSON.stringify(sin)}`);
  assert.match(sin.reason, /no hay rama principal/, JSON.stringify(sin));
});

test('T20 Touched_TreeOption_GateRecordIsNotCode @story-8.279 @ac-28 @ac-30 — la constancia que reescribe el portón no es código: la respuesta no cambia entre corridas', () => {
  // 🔴 rojo si: la constancia cuenta como código a la vista → la segunda corrida se saltea los commits anteriores a la base.
  const { touchedFiles } = require(LIB);
  const CONSTANCIA = '.advisors/dod-runtime/9.36-tests-result.json';
  const L = labConRama();
  commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  commitear(L, CONSTANCIA, '{"corrida":1}\n');
  const desde = git(L.repo, 'rev-parse', 'HEAD');
  L.write(CONSTANCIA, '{"corrida":2}\n');
  const conOpcion = touchedFiles({ repo: L.repo, storyPath: '', baseRef: desde, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(conOpcion.known, false, JSON.stringify(conOpcion));
  assert.match(conOpcion.reason, /2 commit/);
  const sinOpcion = touchedFiles({ repo: L.repo, storyPath: '', baseRef: desde, baseSource: 'marker' });
  assert.equal(sinOpcion.known, true, `sin la opción, como hoy: ${JSON.stringify(sinOpcion)}`);
  assert.deepEqual(sinOpcion.files, [CONSTANCIA]);
});

test('T18 Touched_WithoutOption_AsToday @story-8.279 @ac-30 — sin la opción, una rama con commits propios y sólo documentación sigue en «no sé»', () => {
  // 🔴 rojo si: la regla nueva vale para todos → los repos que acotan pasan de correr todo a correr sólo lo que nombra un .md.
  const { touchedFiles } = require(LIB);
  const L = labConRama();
  commitear(L, 'LEAME.md');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker' });
  assert.equal(r.known, false, JSON.stringify(r));
  assert.match(r.reason, /1 commit/);
  assert.equal(r.must_measure, undefined, JSON.stringify(r));
  // con código con seguimiento a la vista, o con la bifurcación como base, se sabe y no se pide medir
  const conBifurcacion = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'bifurcacion' });
  assert.equal(conBifurcacion.known, true, JSON.stringify(conBifurcacion));
  assert.equal(conBifurcacion.must_measure, undefined, JSON.stringify(conBifurcacion));
  L.write('scripts/hooks/x.js', 'module.exports = 2;\n');
  const conCodigo = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker' });
  assert.equal(conCodigo.known, true, JSON.stringify(conCodigo));
  assert.equal(conCodigo.must_measure, undefined, JSON.stringify(conCodigo));
});

// ── Lo que llegó sólo por main ───────────────────────────────────────────────────────────────────────────────────────
/** Rama `story` con un commit propio después de la base; `main` avanza con `ajeno` (y `compartido`, que la rama también
 *  cambia) y `origin/main` apunta a esa punta. La rama todavía no trajo main. */
// Main avanza en otra copia, como en la plataforma: lo que se commitea ahí no queda en el registro de ésta (lo que esta
// copia commitea es de la corrida). `hacer(otra, escribir)` trabaja sobre `main` de la otra copia; al volver, `main` y
// `origin/main` de ésta apuntan a esa punta.
function enOtraCopia(L, hacer) {
  const otra = fs.mkdtempSync(path.join(L.root, 'otra-'));
  git(L.root, 'clone', '-q', L.repo, otra);
  git(otra, 'checkout', '-q', 'main');
  hacer(otra, (rel, cuerpo) => {
    fs.mkdirSync(path.dirname(path.join(otra, rel)), { recursive: true });
    fs.writeFileSync(path.join(otra, rel), cuerpo);
  });
  git(L.repo, 'fetch', '-q', otra, 'main');
  git(L.repo, 'update-ref', 'refs/heads/main', 'FETCH_HEAD');
  git(L.repo, 'update-ref', 'refs/remotes/origin/main', 'FETCH_HEAD');
}

/** Rama `story` con un commit propio después de la base; `main` avanza con `ajeno` (y `compartido`, que la rama también
 *  cambia) y `origin/main` apunta a esa punta. La rama todavía no trajo main. */
function labConMainTraido({ ajeno = 'scripts/hooks/de-main.js', compartido = null } = {}) {
  const L = labConRama();
  commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  enOtraCopia(L, (otra, escribir) => {
    escribir(ajeno, 'module.exports = "main";\n');
    if (compartido) escribir(compartido, 'module.exports = "main";\n');
    git(otra, 'add', '-A');
    git(otra, 'commit', '-q', '-m', 'main avanza');
  });
  if (compartido) commitear(L, compartido, 'module.exports = "historia";\n');
  return L;
}

test('T24 Touched_TreeOption_MainBroughtIn_NotCounted @story-8.279 @ac-36 @ac-37 — con la opción, lo que llegó sólo por main no cuenta y la marca sigue; sin origin/main cuenta todo', () => {
  // 🔴 rojo si: lo que trajo main cuenta como tocado → el portón corre las suites de main (de 50 a 104 el 18/11); o si,
  //    sin origin/main, se saca algo igual → ante la duda corren suites de menos.
  const { touchedFiles } = require(LIB);
  const L = labConMainTraido();
  git(L.repo, 'merge', '-q', '--no-edit', 'main');
  const opts = { repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true };
  let r = touchedFiles(opts);
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['scripts/hooks/x.js'], `lo de main no cuenta: ${JSON.stringify(r)}`);
  assert.equal(r.must_measure, true, JSON.stringify(r));
  // sin la opción, como hoy: el diff cuenta lo traído
  const sinOpcion = touchedFiles({ ...opts, onlyCommitsBeforeBase: false });
  assert.deepEqual([...sinOpcion.files].sort(), ['scripts/hooks/de-main.js', 'scripts/hooks/x.js'], JSON.stringify(sinOpcion));
  // lo traído y después cambiado en el disco (sin commitear) es de la historia
  L.write('scripts/hooks/de-main.js', 'module.exports = "editado";\n');
  r = touchedFiles(opts);
  assert.deepEqual([...r.files].sort(), ['scripts/hooks/de-main.js', 'scripts/hooks/x.js'], `editado después: ${JSON.stringify(r)}`);
  // sin origin/main no se puede saber qué llegó por main: cuenta todo
  L.write('scripts/hooks/de-main.js', 'module.exports = "main";\n');
  git(L.repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  r = touchedFiles(opts);
  assert.deepEqual([...r.files].sort(), ['scripts/hooks/de-main.js', 'scripts/hooks/x.js'], `sin origin/main: ${JSON.stringify(r)}`);
});

test('T24 Touched_TreeOption_MainAndStorySameFile_Counts @story-8.279 @ac-37 — un archivo que cambiaron la historia y main cuenta, también si quedó igual a main', () => {
  // 🔴 rojo si: un archivo igual al de main se saca aunque un commit propio de la rama lo tocó → la suite que lo lee no corre.
  const { touchedFiles } = require(LIB);
  const L = labConMainTraido({ compartido: 'scripts/hooks/comun.js' });
  // el choque se resuelve tomando la versión de main: el archivo queda igual a main, pero la historia lo tocó
  spawnSync('git', ['-C', L.repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.hooksPath=/dev/null', 'merge', '-q', '--no-edit', 'main'], { encoding: 'utf8' });
  git(L.repo, 'checkout', 'main', '--', 'scripts/hooks/comun.js');
  git(L.repo, 'commit', '-q', '--no-edit', '-a');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.ok(r.files.includes('scripts/hooks/comun.js'), `el compartido cuenta: ${JSON.stringify(r)}`);
  assert.ok(!r.files.includes('scripts/hooks/de-main.js'), `el ajeno no: ${JSON.stringify(r)}`);
});

test('T24 Touched_TreeOption_RunCommittedOnTrunk_Counts @A381 — la corrida commitea sobre la rama que se usa de troncal y empuja: lo suyo sigue contando como tocado', () => {
  // 🔴 rojo si: lo propio sale sólo de la topología (fuera de la línea de primeros padres de la troncal) → los commits de
  //    una corrida que trabaja sobre la troncal quedan como «sólo de main» y no corre ninguna suite de lo que cambió.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'branch', '-M', 'main');
  commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  git(L.repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['scripts/hooks/x.js'], `lo commiteado por la corrida cuenta: ${JSON.stringify(r)}`);
  assert.equal(r.must_measure, true, `con commits propios hay que medir: ${JSON.stringify(r)}`);
});

test('T24 Touched_TreeOption_StoryCommitMergedIntoMain_Counts @story-8.279 @ac-36 — un commit de la corrida que ya entró a main por un merge sigue contando como tocado', () => {
  // 🔴 rojo si: los commits propios salen sólo de `origin/main..HEAD` → el pedido de la tanda mezclado y main traído de
  //    vuelta dejan lo que editó la corrida como «sólo de main», y sus suites no corren (pase adversarial, 21/11).
  const { touchedFiles } = require(LIB);
  const L = labConRama();
  commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  enOtraCopia(L, (otra, escribir) => {
    git(otra, 'merge', '-q', '--no-ff', '--no-edit', 'origin/story');
    escribir('scripts/hooks/de-main.js', 'module.exports = "main";\n');
    git(otra, 'add', '-A');
    git(otra, 'commit', '-q', '-m', 'main avanza');
  });
  git(L.repo, 'merge', '-q', '--ff-only', 'main');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['scripts/hooks/x.js'], `lo de la corrida cuenta y lo de main no: ${JSON.stringify(r)}`);
});

// ── La rama troncal del repo (historia 1.8) ──────────────────────────────────────────────────────────────────────────
/** Repo que declara `staging` como troncal (commiteado), sin `origin/main` ni rama local con nombre de principal. La
 *  rama `story` sale de la base; `origin/staging` avanza con `de-staging.js`. La rama todavía no trajo la troncal. */
function labConTroncal({ commitPropio = true, declarar = true } = {}) {
  const L = lab();
  git(L.repo, 'branch', '-M', 'troncal-local');
  if (declarar) {
    L.write('.tycon/advisors.yaml', 'trunk_branch: staging\n');
    git(L.repo, 'add', '-A');
    git(L.repo, 'commit', '-q', '-m', 'declara la troncal');
  }
  L.base = git(L.repo, 'rev-parse', 'HEAD');
  git(L.repo, 'checkout', '-q', '-b', 'story');
  if (commitPropio) commitear(L, 'scripts/hooks/x.js', 'module.exports = 2;\n');
  // staging avanza en otra copia (lo que se commitea en la de la corrida es de la corrida)
  const otra = fs.mkdtempSync(path.join(L.root, 'otra-'));
  git(L.root, 'clone', '-q', L.repo, otra);
  git(otra, 'checkout', '-q', 'troncal-local');
  fs.mkdirSync(path.join(otra, 'scripts', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(otra, 'scripts', 'hooks', 'de-staging.js'), 'module.exports = "staging";\n');
  git(otra, 'add', '-A');
  git(otra, 'commit', '-q', '-m', 'staging avanza');
  git(L.repo, 'fetch', '-q', otra, 'troncal-local');
  git(L.repo, 'update-ref', 'refs/remotes/origin/staging', 'FETCH_HEAD');
  git(L.repo, 'branch', '-D', '-q', 'troncal-local');
  return L;
}

test('1.8-T5 Tocados_LeenLaTroncal @story-1.8 @ac-5 — con staging declarada y sin origin/main, lo que llegó sólo por staging queda en from_main y fuera de la lista', () => {
  // 🔴 rojo si: lo que llegó sólo por la troncal se busca contra origin/main fijo → en un repo sin esa rama cuenta como
  //    tocado todo lo que trajo staging, y corren (y se revisan) los archivos de otros.
  const { touchedFiles } = require(LIB);
  const L = labConTroncal();
  git(L.repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/staging');
  const opts = { repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true };
  let r = touchedFiles(opts);
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['scripts/hooks/x.js'], `lo de staging no cuenta: ${JSON.stringify(r)}`);
  assert.deepEqual(r.sources.from_main, ['scripts/hooks/de-staging.js'], JSON.stringify(r));
  assert.equal(r.must_measure, true, JSON.stringify(r));
  // lo traído y después cambiado en el disco es de la historia
  L.write('scripts/hooks/de-staging.js', 'module.exports = "editado";\n');
  r = touchedFiles(opts);
  assert.deepEqual([...r.files].sort(), ['scripts/hooks/de-staging.js', 'scripts/hooks/x.js'], `editado después: ${JSON.stringify(r)}`);
  // sin la troncal en el remoto no se puede saber qué llegó por ella: cuenta todo
  L.write('scripts/hooks/de-staging.js', 'module.exports = "staging";\n');
  git(L.repo, 'update-ref', '-d', 'refs/remotes/origin/staging');
  r = touchedFiles(opts);
  assert.deepEqual([...r.files].sort(), ['scripts/hooks/de-staging.js', 'scripts/hooks/x.js'], `sin origin/staging: ${JSON.stringify(r)}`);
});

test('Tocados_TodoLlegoPorLaTroncal_SeSabe @story-1.8 @ac-5 — la rama sólo trajo staging: los commits propios se cuentan contra la troncal declarada y la lista sale vacía, no «no sé»', () => {
  // 🔴 rojo si: los commits propios se cuentan sólo contra origin/main, origin/master, main o master → en un repo sin
  //    ninguna de esas no hay rama principal y, con todo el diff llegado por la troncal, la respuesta es «no sé».
  const { touchedFiles } = require(LIB);
  const L = labConTroncal({ commitPropio: false });
  git(L.repo, 'merge', '-q', '--ff-only', 'refs/remotes/origin/staging');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, [], JSON.stringify(r));
  assert.deepEqual(r.sources.from_main, ['scripts/hooks/de-staging.js'], JSON.stringify(r));
  assert.equal(r.must_measure, undefined, `sin commits propios no hay nada que medir: ${JSON.stringify(r)}`);
});

test('Tocados_SinDeclarar_SiguenContraMain @story-1.8 @ac-3 @ac-5 — sin declaración, una rama origin/staging no se toma como troncal', () => {
  // 🔴 rojo si: el control adivina la troncal por las ramas que existen en vez de leer la declarada.
  const { touchedFiles } = require(LIB);
  const L = labConTroncal({ declarar: false });
  git(L.repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/staging');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.ok(r.files.includes('scripts/hooks/de-staging.js'), `sin declarar, lo de staging cuenta: ${JSON.stringify(r)}`);
  assert.equal(r.sources.from_main, undefined, JSON.stringify(r));
});

test('Tocados_CommitsPropiosContraLaTroncalDeLaBase (A382) @story-1.8 @ac-3 — los commits propios de la rama se cuentan contra la troncal que declara la base, no la de la punta', () => {
  // 🔴 rojo si: branchCommits lee la troncal de la punta → la corrida declara `trunk_branch: staging`, staging ya trae
  //    ese commit y la rama no tiene commits propios contra ella: el control deja de medir. Las pruebas de trunk-branch.js
  //    miran la lectura desde la base, pero no que quien la usa le pase la base.
  const { touchedFiles } = require(LIB);
  const L = lab();
  git(L.repo, 'update-ref', 'refs/remotes/origin/main', L.base);
  git(L.repo, 'checkout', '-q', '-b', 'story');
  L.write('.tycon/advisors.yaml', 'trunk_branch: staging\n');
  git(L.repo, 'add', '-A');
  git(L.repo, 'commit', '-q', '-m', 'la corrida declara la troncal');
  // staging ya tiene la punta de la rama: contra ella, la rama no trae nada propio
  git(L.repo, 'update-ref', 'refs/remotes/origin/staging', 'HEAD');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.equal(r.must_measure, true, `contra origin/main (la troncal de la base) la rama trae un commit propio: hay que medir. ${JSON.stringify(r)}`);
});

test('Tocados_LlaveAgregadaEnLaCorrida_NoDescuenta @story-1.8 @ac-3 @ac-5 — declarar la troncal en un commit de la misma corrida no le afloja el control: lo de staging sigue contando', () => {
  // 🔴 rojo si: la llave se lee de la punta → la corrida commitea `trunk_branch: staging` y lo traído de staging sale de
  //    la lista de tocados en esa misma corrida.
  const { touchedFiles } = require(LIB);
  const L = labConTroncal({ declarar: false });
  git(L.repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/staging');
  L.write('.tycon/advisors.yaml', 'trunk_branch: staging\n');
  git(L.repo, 'add', '-A');
  git(L.repo, 'commit', '-q', '-m', 'la corrida declara la troncal');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marker', onlyCommitsBeforeBase: true });
  assert.ok(r.files.includes('scripts/hooks/de-staging.js'), `declarada en la corrida, lo de staging cuenta: ${JSON.stringify(r)}`);
  assert.equal(r.sources.from_main, undefined, JSON.stringify(r));
});

test('T-556 Tocados_BaseDelMarcador_LoQueTrajoMainNoCuenta @T-556 — con la base del marcador, lo que llegó sólo por main al traerlo no es de la corrida', () => {
  // 🔴 rojo si: con la base vieja del marcador y main traído a la rama, todo lo que cambió main desde esa base sale
  //    como tocado, y el portón corre (o difiere) las suites de los archivos de otros.
  const { touchedFiles } = require(LIB);
  const L = labConRama();
  commitear(L, 'scripts/hooks/x.js', 'module.exports = "de la corrida";\n');
  // main avanza en otra copia y llega por un fetch, como en la realidad: no es un commit de esta copia
  const otra = path.join(L.root, 'otra');
  execFileSync('git', ['clone', '-q', '-b', 'main', L.repo, otra], { stdio: 'ignore' });
  fs.mkdirSync(path.join(otra, 'scripts', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(otra, 'scripts', 'hooks', 'de-main.js'), 'module.exports = "de main";\n');
  git(otra, 'add', '-A');
  git(otra, 'commit', '-q', '-m', 'de main');
  git(L.repo, 'fetch', '-q', otra, 'main:refs/remotes/origin/main');
  git(L.repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  const r = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marcador' });
  assert.equal(r.known, true, JSON.stringify(r));
  assert.deepEqual(r.files, ['scripts/hooks/x.js'], `lo de main no cuenta: ${JSON.stringify(r)}`);
  assert.deepEqual(r.sources.from_main, ['scripts/hooks/de-main.js'], JSON.stringify(r));
  // lo traído de main y después cambiado en la rama sí es de la corrida
  L.write('scripts/hooks/de-main.js', 'module.exports = "editado";\n');
  const editado = touchedFiles({ repo: L.repo, storyPath: '', baseRef: L.base, baseSource: 'marcador' });
  assert.deepEqual([...editado.files].sort(), ['scripts/hooks/de-main.js', 'scripts/hooks/x.js'], JSON.stringify(editado));
});
