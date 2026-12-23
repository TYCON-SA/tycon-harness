'use strict';
// path-resolver.test.js — la tabla de casos del resolvedor de ruta, repo y copia de trabajo
// (skills/tycon-pipeline/scripts/lib/path-resolver.js), una fila por falla que el resolvedor evita, con su entrada y la
// respuesta correcta; y que las piezas que le reenvían contestan lo mismo.
//
// Las fallas venían de que cada pieza contestaba a su manera «¿son la misma ruta?» y «¿a qué repo y copia pertenece
// este archivo?»: atar la evidencia por el nombre corto del archivo (T-843 en la matriz, T-865 en el riesgo de la tanda),
// una mayúscula o un acento escrito en otra forma (T-839, T-837), la carpeta escrita con otra barra (T-389), la copia
// de trabajo de la historia (T-792, T-793, T-847, T-925, T-919) y el carril en otra copia (T-836, T-851, T-932), el
// archivo de un repo hermano o de otro repo de la ejecución (T-765, T-483) y el arnés leído desde una copia (T-943).
// T-482 (la ruta de la historia leída como su número) y T-795 (la base de un repo en el árbol armado) no son preguntas
// de ruta: su arreglo sigue en su pieza y no están en la tabla.
//
// Las filas sin disco inyectan el sistema (`platform`): corren igual en Mac, Linux y Windows. Las de git arman repos
// en una carpeta de laboratorio (labHouse), con la carpeta personal de juguete de las suites (fakeHomeEnv).
//
// Uso: node --test scripts/tests/path-resolver.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const R = require(path.join(LIB, 'path-resolver.js'));
const { labHouse } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

// «cañón» con el acento en sus dos formas: la que guarda Mac (NFD) y la que escribe una persona (NFC)
const NFC = 'ca\u00f1\u00f3n';
const NFD = NFC.normalize('NFD');

// La tabla sin disco: [ficha, pregunta, entrada, respuesta correcta].
const TABLE = [
  ['T-843', 'una ruta escrita con carpetas nombra esa ruta, no otro archivo con el mismo nombre',
    () => R.writtenNamesPath('scripts/lib/work-rules.js', 'scripts/site/tabs/work-rules.js'), false],
  ['T-843', 'una cola de la ruta declarada la nombra',
    () => R.writtenNamesPath('tabs/work-rules.js', 'scripts/site/tabs/work-rules.js'), true],
  ['T-843', 'la ruta desde la carpeta de arriba la nombra',
    () => R.writtenNamesPath('../site/tabs/work-rules.js', 'scripts/site/tabs/work-rules.js'), true],
  ['T-865', 'otra ruta relativa con el mismo nombre es otro archivo',
    () => R.writtenNamesPath('lib/x.js', 'src/x.js'), false],
  ['T-865', 'el nombre a secas nombra',
    () => R.writtenNamesPath('x.js', 'src/x.js'), true],
  ['T-865', 'una ruta absoluta nombra como el nombre a secas (la copia instalada)',
    () => R.writtenNamesPath('/opt/app/lib/x.js', 'src/x.js'), true],
  ['T-865', 'una ruta desde la casa nombra como el nombre a secas',
    () => R.writtenNamesPath('~/app/lib/x.js', 'src/x.js'), true],
  ['T-865', 'la ruta escrita sin distinguir mayúsculas',
    () => R.writtenNamesPath('Tabs/Work-Rules.js', 'scripts/site/tabs/work-rules.js'), true],
  ['T-839', 'la ruta escrita con el acento en otra forma',
    () => R.writtenNamesPath(`${NFD}/x.js`, `src/${NFC}/x.js`), true],
  ['T-839', 'el nombre de un repo sin importar mayúsculas',
    () => R.sameName('Backend', 'backend'), true],
  ['T-839', 'el nombre de un repo sin importar la forma del acento',
    () => R.sameName(`Repo-${NFD}`, `repo-${NFC}`), true],
  ['T-839', 'otro nombre es otro repo',
    () => R.sameName('Backend', 'Backends'), false],
  ['T-837', 'el hermano nombrado con cualquier mayúscula es el mismo',
    () => R.nameKey('BACKEND') === R.nameKey('Backend'), true],
  ['T-839', 'en Mac, la misma carpeta con otra mayúscula y otro acento',
    () => R.samePath(`/Users/a/Repos/${NFD}`, `/users/a/repos/${NFC}`, 'darwin'), true],
  ['T-839', 'en Linux, otra mayúscula es otra carpeta',
    () => R.samePath('/home/a/Repo', '/home/a/repo', 'linux'), false],
  ['T-839', 'en Linux, el acento en otra forma es la misma carpeta',
    () => R.samePath(`/home/a/${NFD}`, `/home/a/${NFC}`, 'linux'), true],
  ['T-389', 'en Windows, la carpeta con la otra barra',
    () => R.samePath('C:\\lab\\t389\\th', 'C:/lab/t389/th', 'win32'), true],
  ['T-389', 'en Windows, otra mayúscula y la barra final',
    () => R.samePath('c:/LAB/t389/th/', 'C:\\lab\\t389\\th', 'win32'), true],
  ['T-389', 'en Windows, otra carpeta sigue siendo otra',
    () => R.samePath('C:\\lab\\t389\\th', 'C:\\lab\\t389\\otro', 'win32'), false],
  ['T-389', 'la barra final no cambia la carpeta',
    () => R.samePath('/a/b/', '/a/b', 'linux'), true],
  ['T-839', 'en Mac, el archivo de un repo escrito con otra mayúscula está adentro',
    () => R.relativeInside('/Users/A/Repo', '/users/a/repo/src/X.js', 'darwin'), 'src/X.js'],
  ['T-839', 'en Linux, con otra mayúscula está afuera',
    () => R.relativeInside('/home/A/Repo', '/home/a/repo/src/X.js', 'linux'), null],
  ['T-836', 'una carpeta con el nombre de la raíz más algo no está adentro',
    () => R.isInside('/r/Repo--wt-a/x.js', '/r/Repo', 'linux'), false],
  // las tres formas de Windows: nativa, con barras comunes y la de Git Bash
  ['T-1664', 'en Windows, la carpeta escrita como en Git Bash es la misma',
    () => ['C:/lab/repo', '/c/lab/repo', '/cygdrive/c/lab/repo/', '\\\\?\\C:\\lab\\repo'].map((p) => R.samePath(p, 'C:\\lab\\repo', 'win32')), [true, true, true, true]],
  ['T-1664', 'en Windows, un archivo está adentro con la raíz o el archivo en cualquier forma',
    () => [R.relativeInside('/c/lab/repo', 'C:\\lab\\repo\\src\\X.js', 'win32'), R.relativeInside('C:\\lab\\repo', '/c/lab/repo/src/X.js', 'win32')], ['src/X.js', 'src/X.js']],
  ['T-1664', 'fuera de Windows, /c/lab es una carpeta, no una unidad',
    () => [R.samePath('/c/lab', 'C:/lab', 'linux'), R.samePath('/c/lab', '/c/lab', 'darwin')], [false, true]],
  ['T-1664', 'una carpeta cuyo nombre empieza con «..» está adentro',
    () => R.relativeInside('/r/repo', '/r/repo/..notas/a.md', 'linux'), '..notas/a.md'],
  ['T-1664', 'un «..» que sale de la raíz está afuera, también escrito en el medio',
    () => [R.isInside('/r/repo/../otro/a.md', '/r/repo', 'linux'), R.isInside('/r/otro/../repo/a.md', '/r/repo', 'linux')], [false, true]],
  ['T-1664', 'fuera de Windows, una barra invertida es parte del nombre',
    () => R.isInside('/r/repo\\src\\a.js', '/r/repo', 'linux'), false],
  ['T-1664', 'insideOf: la raíz ya preparada contesta como isInside',
    () => ['/c/lab/repo/a.js', 'C:/lab/repo', 'C:\\lab\\repo-otro\\a.js', ''].map(R.insideOf('C:\\lab\\repo', { platform: 'win32' })), [true, true, false, false]],
  ['T-1664', 'insideOf con strict: adentro, pero no la raíz misma',
    () => ['/r/repo/a.js', '/r/repo', '/r/repo/'].map(R.insideOf('/r/repo', { platform: 'linux', strict: true })), [true, false, false]],
  ['T-1664', 'insideOf con ignoreCase: en un Linux sobre un disco de Windows, otra mayúscula es la misma carpeta',
    () => [R.insideOf('/mnt/c/Repo', { platform: 'linux', ignoreCase: true })('/mnt/c/repo/A.js'), R.insideOf('/mnt/c/Repo', { platform: 'linux' })('/mnt/c/repo/A.js')], [true, false]],
  ['T-1664', 'insideOf sin una raíz no tiene nada adentro',
    () => [R.insideOf('')('/a'), R.insideOf(null)('/a')], [false, false]],
  ['T-843', 'la ruta escrita en la historia, en la forma en que se compara',
    () => R.writtenPath('(Backend) ./src\\db\\  # la carpeta'), 'src/db'],
  ['T-843', 'una carpeta entre paréntesis es parte de la ruta',
    () => R.writtenPath('(app)/page.tsx'), '(app)/page.tsx'],
];

for (const [ficha, pregunta, entrada, respuesta] of TABLE) {
  test(`${ficha}: ${pregunta}`, () => assert.deepEqual(entrada(), respuesta));
}

// ── Las filas con disco y git ───────────────────────────────────────────────────────────────────────────────────────

const LAB = labHouse('path-resolver');
const BASE = path.join(fs.realpathSync.native(LAB), 'repos');
const PERSONAL = path.join(LAB, 'casa');
fs.mkdirSync(BASE);
fs.mkdirSync(PERSONAL);
// commits con fecha fija y sin el mantenimiento automático de git: el mismo repo en cada corrida
const FECHA = '2026-01-01T00:00:00Z';
const ENV = { ...R.gitEnv(), ...fakeHomeEnv(PERSONAL), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };

function gitIn(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=prueba', '-c', 'user.email=prueba', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args],
    { windowsHide: true, encoding: 'utf8', env: ENV });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function newRepo(name) {
  const dir = path.join(BASE, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  gitIn(dir, 'init', '-q');
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'inicio');
  return dir;
}

const REPO = newRepo('Repo');
const SIBLING = newRepo('Hermano');
const COPY = path.join(BASE, 'Repo--wt-a');
gitIn(REPO, 'worktree', 'add', '-q', '-b', 'feat/1-2-algo', COPY);
const LINK = path.join(BASE, 'enlace-al-repo');
let withLink = true;
try { fs.symlinkSync(REPO, LINK, 'dir'); } catch (_) { withLink = false; }

test.after(() => fs.rmSync(LAB, { recursive: true, force: true }));

test('T-792: la copia de la historia es otra copia del mismo repo', () => {
  assert.equal(R.sameRepo(REPO, COPY), true);
  assert.equal(R.sameCopy(REPO, COPY), false);
});

test('T-793: la copia de un archivo es la raíz de git de su carpeta, no el checkout principal', () => {
  assert.equal(R.gitIdentity(path.join(COPY, 'src')).root, COPY);
  assert.equal(R.gitIdentity(path.join(REPO, 'src')).root, REPO);
});

test('T-847: el checkout principal de una copia es el clon que tiene .git', () => {
  assert.equal(R.mainCheckout(COPY), REPO);
  assert.equal(R.mainCheckout(REPO), REPO);
});

test('T-925: la carpeta de git compartida es la misma desde el clon y desde la copia', () => {
  assert.equal(R.gitCommonDir(COPY), R.gitCommonDir(REPO));
  assert.equal(R.gitIdentity(COPY).common, R.gitIdentity(REPO).common);
});

test('T-919: el nombre del repo es el mismo en el clon y en la copia', () => {
  assert.equal(R.repoName(COPY), 'Repo');
  assert.equal(R.repoName(REPO), 'Repo');
});

test('T-851: un archivo de la copia es de la copia, no del clon', () => {
  const o = R.ownerOf(path.join(COPY, 'src', 'a.js'), REPO);
  assert.equal(o.root, COPY);
  assert.equal(o.rel, 'src/a.js');
  assert.equal(o.propio, false);
});

test('T-765: un archivo de un repo hermano es del hermano; uno propio, propio', () => {
  const ajeno = R.ownerOf(path.join(SIBLING, 'src', 'a.js'), REPO);
  assert.deepEqual([ajeno.root, ajeno.rel, ajeno.propio], [SIBLING, 'src/a.js', false]);
  const propio = R.ownerOf('src/nuevo.js', REPO);
  assert.deepEqual([propio.root, propio.rel, propio.propio], [REPO, 'src/nuevo.js', true]);
});

test('T-483: entre los repos de la ejecución, el archivo es del que lo contiene', () => {
  const abs = path.join(SIBLING, 'scripts', 'humo.sh');
  const roots = [REPO, SIBLING].filter((r) => R.isInside(R.realPath(abs), r));
  assert.deepEqual(roots, [SIBLING]);
});

test('T-932: el camino corto abierto en otra copia del mismo repo reemplaza al de la anterior', () => {
  const A = require(path.join(LIB, 'adhoc-base.js'));
  const anterior = { allowedFiles: [path.join(REPO, 'src', 'a.js')] };
  assert.deepEqual(A.copiasQueSeReemplazan(anterior, [path.join(COPY, 'src', 'a.js')]), [REPO]);
  assert.equal(A.copiasQueSeReemplazan(anterior, [path.join(REPO, 'src', 'b.js')]), null);
});

test('T-836: la misma copia por un enlace es la misma', { skip: !withLink && 'el sistema no deja crear enlaces' }, () => {
  assert.equal(R.sameFile(LINK, REPO), true);
  assert.equal(R.sameCopy(LINK, REPO), true);
});

test('T-943: desde una copia de trabajo, el clon principal sale de la carpeta de git compartida', () => {
  assert.equal(R.mainCheckout(path.join(COPY, 'src')), REPO);
  assert.equal(R.nearestGitFolder(path.join(COPY, 'src', 'a.js')), COPY);
});

test('T-839: la ruta real de un archivo que todavía no existe sale de su carpeta más cercana', () => {
  assert.equal(R.realPath(path.join(REPO, 'src', 'nuevo', 'b.js')), path.join(REPO, 'src', 'nuevo', 'b.js'));
  if (process.platform === 'darwin') assert.equal(R.realPath('/tmp/no-existe-path-resolver/x'), '/private/tmp/no-existe-path-resolver/x');
});

test('T-839: en Mac, la ruta real da las mayúsculas del disco', { skip: process.platform !== 'darwin' && 'sólo en Mac' }, () => {
  assert.equal(R.realPath(path.join(BASE, 'repo', 'SRC')), path.join(REPO, 'src'));
  assert.equal(R.sameFile(path.join(BASE, 'REPO'), REPO), true);
});

test('una carpeta fuera de git no es de ningún repo, y se sabe', () => {
  const fuera = fs.mkdtempSync(path.join(os.tmpdir(), 'path-resolver-fuera-'));
  try {
    assert.deepEqual(R.gitAnswer(fuera), { identity: null, known: true });
    assert.equal(R.mainCheckout(fuera), null);
    assert.equal(R.ownerOf(path.join(fuera, 'x.js'), REPO).root, null);
  } finally { fs.rmSync(fuera, { recursive: true, force: true }); }
});

// ── Las piezas que reenvían contestan lo mismo ──────────────────────────────────────────────────────────────────────

test('Reenvio: companion-repos contesta lo de antes', () => {
  const C = require(path.join(LIB, 'companion-repos.js'));
  assert.equal(C.real(path.join(REPO, 'src', 'nuevo', 'b.js')), path.join(REPO, 'src', 'nuevo', 'b.js'));
  if (process.platform === 'darwin') assert.equal(C.real('/tmp/no-existe-path-resolver/x'), '/private/tmp/no-existe-path-resolver/x');
  assert.equal(C.checkoutPrincipal(COPY), REPO);
  assert.equal(C.nombreDelRepo(COPY), 'Repo');
  assert.equal(C.gitRootOf(path.join(COPY, 'src', 'a.js')), COPY);
  const o = C.ownerOf(path.join(COPY, 'src', 'a.js'), REPO);
  assert.deepEqual([o.root, o.rel, o.propio], [COPY, 'src/a.js', false]);
});

test('Reenvio: repo-group compara nombres y busca el clon principal, también desde adentro de .git', () => {
  const G = require(path.join(LIB, 'repo-group.js'));
  assert.equal(G.clave(`Repo-${NFD}`), `repo-${NFC}`);
  assert.equal(G.checkoutPrincipal(COPY), REPO);
  assert.equal(G.checkoutPrincipal(path.join(REPO, '.git')), REPO);
});

test('Reenvio: el camino corto compara copias por su ruta real', () => {
  const A = require(path.join(LIB, 'adhoc-base.js'));
  assert.equal(A.mismoRepo(REPO, COPY), false);
  assert.equal(A.mismoRepo(path.join(REPO, 'src', '..'), REPO), true);
  assert.equal(A.raizDe(path.join(COPY, 'src', 'a.js')), COPY);
});

test('Reenvio: la tanda escribe y ata las rutas como antes', () => {
  const B = require(path.join(LIB, 'batch-scope.js'));
  assert.equal(B.normRuta('(Backend) ./src\\db\\  # nota'), 'src/db');
  assert.equal(B.normRuta('"(app)/page.tsx"'), '(app)/page.tsx');
  const historia = [
    '---', 'files_to_create:', '  - scripts/site/tabs/work-rules.js', '---',
    '| T1 | escribe scripts/lib/work-rules.js |', '| T2 | escribe tabs/work-rules.js |', '| T3 | lee /opt/app/work-rules.js |'].join('\n');
  assert.deepEqual(B.filasQueNombran(historia, 'scripts/site/tabs/work-rules.js'), ['T2', 'T3']);
});

test('Reenvio: la ruta canónica del arnés compara con el resolvedor', () => {
  const CP = require(path.join(ROOT, 'scripts', 'lib', 'canonical-path.js'));
  assert.equal(CP.samePath('/a/b/', '/a/b'), true);
  assert.equal(CP.samePath('/a/b', '/a/c'), false);
  assert.equal(CP.samePath('', ''), false);
  if (process.platform === 'darwin') assert.equal(CP.samePath(`/Users/X/${NFD}`, `/users/x/${NFC}`), true);
});

test('Reenvio: sin la skill del pipeline, la ruta canónica del arnés compara con la regla de antes', () => {
  // un árbol con scripts/lib/ suelta, como el laboratorio del instalador: sin skills/
  const arbol = path.join(LAB, 'arbol-sin-skill');
  fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(arbol, 'scripts', 'lib'), { recursive: true });
  const CP = require(path.join(arbol, 'scripts', 'lib', 'canonical-path.js'));
  assert.equal(CP.samePath('/a/b', '/a/b'), true);
  assert.equal(CP.samePath('/a/b', '/a/c'), false);
  if (process.platform === 'darwin') assert.equal(CP.samePath('/Users/X', '/users/x'), true);
});

test('Reenvio T-839: la tanda ata la ruta escrita con el acento en otra forma', () => {
  const B = require(path.join(LIB, 'batch-scope.js'));
  const historia = ['---', 'files_to_create:', `  - src/${NFC}/x.js`, '---', `| T1 | cambia ${NFD}/x.js |`].join('\n');
  assert.deepEqual(B.filasQueNombran(historia, `src/${NFC}/x.js`), ['T1']);
});

test('Reenvio T-839: en Mac, el camino corto reconoce la copia escrita con otra mayúscula', { skip: process.platform !== 'darwin' && 'sólo en Mac' }, () => {
  const A = require(path.join(LIB, 'adhoc-base.js'));
  assert.equal(A.mismoRepo(path.join(BASE, 'REPO'), REPO), true);
});

test('Reenvio T-839: la tanda ata el archivo con acento en su nombre, escrito en la otra forma', () => {
  const B = require(path.join(LIB, 'batch-scope.js'));
  const nombre = `${NFC}.js`;
  const escrito = `${NFD}.js`;
  const historia = ['---', 'files_to_create:', `  - src/${nombre}`, '---', `| T1 | cambia ${escrito} |`].join('\n');
  assert.deepEqual(B.filasQueNombran(historia, `src/${nombre}`), ['T1']);
  const alReves = ['---', 'files_to_create:', `  - src/${escrito}`, '---', `| T1 | cambia src/${nombre} |`].join('\n');
  assert.deepEqual(B.filasQueNombran(alReves, `src/${escrito}`), ['T1']);
});

test('Reenvio T-839: el comentario «# tanda» del renglón ata el archivo con el acento en la otra forma', () => {
  const B = require(path.join(LIB, 'batch-scope.js'));
  const historia = (ruta) => ['---', 'files_to_create:', `  - ${ruta}  # tanda B`, 'pipelines:', '  - name: A', '    status: open',
    '  - name: B', '    status: open', '---', '# cuerpo'].join('\n');
  const nombres = (ruta, rel) => B.tandasQueNombran(historia(ruta), rel).map((t) => t.name);
  assert.deepEqual(nombres(`src/${NFD}.js`, `src/${NFC}.js`), ['B']);
  assert.deepEqual(nombres(`src/${NFC}.js`, `src/${NFD}.js`), ['B']);
});

test('T-1987: la función única de git se pide acá, y contesta lo mismo que la de scripts/lib', () => {
  const G = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
  const rama = ['rev-parse', '--abbrev-ref', 'HEAD'];
  assert.equal(R.gitOut(COPY, rama), 'feat/1-2-algo');
  assert.equal(R.gitOrThrow(COPY, rama), G.gitOrThrow(COPY, rama));
  assert.deepEqual(R.runGit(COPY, ['rev-parse', '--verify', '--quiet', 'no-existe']), G.runGit(COPY, ['rev-parse', '--verify', '--quiet', 'no-existe']));
  assert.throws(() => R.gitOrThrow(COPY, ['rev-parse', '--verify', '--quiet', 'no-existe']));
});

test('T-1987: sin scripts/lib al lado, path-resolver.js carga y contesta de rutas; las de git tiran', () => {
  const solo = path.join(LAB, 'solo-skills', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  fs.mkdirSync(solo, { recursive: true });
  for (const f of ['path-resolver.js', 'path-shape.js']) fs.copyFileSync(path.join(LIB, f), path.join(solo, f));
  const S = require(path.join(solo, 'path-resolver.js'));
  assert.equal(S.isInside(path.join(REPO, 'src'), REPO), true);
  assert.equal(S.gitCommonDir(COPY), R.gitCommonDir(COPY));
  for (const f of ['runGit', 'gitOut', 'gitOrThrow']) assert.throws(() => S[f](COPY, ['--version']), { code: 'MODULE_NOT_FOUND' }, f);
});
