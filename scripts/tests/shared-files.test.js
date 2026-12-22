'use strict';

/**
 * shared-files.test.js — dos trabajos vivos de esta máquina que declaran el mismo archivo: un renglón de aviso.
 *
 * Lo que declara cada trabajo: una corrida del pipeline, los archivos de su historia (`files_to_modify` y
 * `files_to_create`, relativos al repo de la historia o con el nombre de un repo hermano adelante); un arreglo rápido
 * (ad-hoc), su lista cerrada (`allowedFiles`, rutas absolutas). El aviso no frena ni ordena: lo dicen `/wip`, el aviso
 * de cada turno de la coordinadora y `coordination.js status`. Lo que sostienen estas pruebas:
 *   T1 · dos corridas cuyas historias declaran el mismo archivo: un renglón con las dos y el archivo;
 *   T2 · una corrida y un arreglo rápido que nombran el mismo archivo: también;
 *   T3 · un archivo que casi todo trabajo toca (la lista de suites, el estado del sprint): no avisa;
 *   T4 · una sesión que no está viva no cuenta;
 *   T5 · la forma «<Repo hermano>/ruta» y la ruta del repo de la historia se resuelven al mismo archivo;
 *   T6 · en Windows, mayúsculas y barras no separan el mismo archivo;
 *   T7 · la misma sesión con una corrida y un arreglo rápido no choca consigo misma; sin choques, callado;
 *   T8 · /wip trae el renglón al pie, y en --json;
 *   T9 · el aviso de cada turno de la coordinadora y `status` traen el mismo renglón.
 *   T10 · dos copias de trabajo (worktrees) del mismo repo: el mismo archivo coincide; un renglón por juego de trabajos;
 *   T11 · rutas dinámicas de Next.js (corchetes), rutas con espacios y la lista entre corchetes del frontmatter;
 *   T12 · un marcador raro no apaga a los demás; una corrida terminada ya no declara;
 *   T13 · en Mac no se distinguen mayúsculas;
 *   T14 · una ruta sin prefijo que sólo existe en un repo hermano es de ése; si existe en el propio, del propio.
 *   T15 · la copia de un repo hermano no es otro hermano; una carpeta del repo con el nombre del repo no es su prefijo;
 *   T16 · el principal contra una copia, un `gitdir` relativo, un archivo que todavía no existe, copias sin `commondir`
 *         y las de un principal «bare»;
 *   T17 · un archivo a crear no se manda al hermano; una ruta con espacios coincide consigo misma; el nombre de una
 *         sesión que no se lee no apaga a las demás;
 *   T18 · el archivo de un submódulo coincide entre el principal y una copia.
 * Lo de afuera (T-2097):
 *   T19 · una sesión de la otra máquina, de lo leído del sitio, con el mismo archivo: el renglón dice la sesión y la
 *         máquina; con `others: false` (la foto) no cuenta;
 *   T20 · lo leído hace más de 15 minutos no cuenta; dos sesiones de afuera sin ninguna de acá, tampoco;
 *   T21 · el camino corto con el sitio caído dice «no pude mirar la otra máquina» y avisa lo de acá igual; la sesión que
 *         pide no choca consigo misma;
 *   T22 · el camino corto nombra la sesión y la máquina que ya tiene el archivo;
 *   T23 · `refreshOthers` pregunta por el pedido firmado del tablero y guarda lo que contesta; sin la clave aprobada no
 *         pregunta;
 *   T24 · con el sitio caído o de una versión anterior: el motivo, y no guarda nada;
 *   T25 · una rama empujada que no entró a main con el mismo archivo avisa (git de verdad); la propia, una de más de 7
 *         días y una ya en main, no;
 *   T26 · las líneas de base y el censo de crecimiento no avisan, tampoco con la otra máquina;
 *   T27 · lo que viaja en la foto: el nombre de la sesión y rutas del repo, nada de fuera de un repo ni de otras máquinas;
 *   T28 · en un repo cuya rama principal es master, las ramas empujadas se comparan contra ella y avisan igual.
 *
 * 🔴 Sin `scripts/lib/shared-files.js` todo falla.
 * 🔴 Nada acá toca la HOME real: las carpetas de estado, de sesiones y de repos son de mkdtemp.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const lib = () => require(path.join(ROOT, 'scripts', 'lib', 'shared-files.js'));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

/** Una máquina de juguete: el estado del pipeline, dos repos hermanos con git y sus archivos. */
function maquina() {
  const root = tmp('shared-files-');
  const state = path.join(root, 'state');
  for (const d of ['active', 'adhoc']) fs.mkdirSync(path.join(state, d), { recursive: true });
  const repos = path.join(root, 'repos');
  for (const r of ['Backend', 'FrontEnd']) {
    fs.mkdirSync(path.join(repos, r, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repos, r, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repos, r, 'src', 'app.js'), '//\n');
  }
  return { root, state, repos, backend: path.join(repos, 'Backend'), frontend: path.join(repos, 'FrontEnd') };
}
function historia(m, id, archivos) {
  const p = path.join(m.root, `story-${id}.md`);
  fs.writeFileSync(p, `---\nstory: "${id}"\ntitle: "Historia ${id}"\nfiles_to_modify:\n${archivos.map((a) => `  - ${a}`).join('\n')}\n---\n# Historia\n`);
  return p;
}
const marcador = (m, sid, campos) => fs.writeFileSync(path.join(m.state, 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, ...campos }));
const adhoc = (m, sid, campos) => fs.writeFileSync(path.join(m.state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arreglo', ...campos }));
const nombres = { 'aaaa1111-1': 'Pepe', 'bbbb2222-2': 'Lola', 'cccc3333-3': 'Tito' };
const avisos = (m, { vivas = Object.keys(nombres), platform } = {}) => lib().overlapLines(lib().collect({ stateDir: m.state, isLive: (sid) => vivas.includes(sid), labelOf: (sid) => nombres[sid] || sid }), { platform });

// T1 SharedFiles_TwoRunsSameFile_OneLine
test('T1 SharedFiles_TwoRunsSameFile_OneLine', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyId: '9.1', storyPath: historia(m, '9.1', ['src/app.js', 'src/solo-a.js']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyId: '9.2', storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.backend });
  const l = avisos(m);
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /Pepe.*Lola|Lola.*Pepe/);
  assert.match(l[0], /Backend[\\/]src[\\/]app\.js/);
  assert.doesNotMatch(l[0], /solo-a/);
  assert.match(l[0], /no frena/, 'dice que es sólo un aviso');
});

// T2 SharedFiles_RunAndAdhoc_SameFile
test('T2 SharedFiles_RunAndAdhoc_SameFile', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyId: '9.1', storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  assert.match(avisos(m).join('\n'), /Pepe.*Lola.*app\.js/s);
});

// T3 SharedFiles_FilesEverybodyTouches_NoLine
test('T3 SharedFiles_FilesEverybodyTouches_NoLine', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['scripts/tests/suites.json', 'specs/sprint-status.yaml']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['scripts/tests/suites.json', 'specs/sprint-status.yaml']), repoPath: m.backend });
  assert.deepEqual(avisos(m), []);
});

// T4 SharedFiles_DeadSession_DoesNotCount
test('T4 SharedFiles_DeadSession_DoesNotCount', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.backend });
  assert.deepEqual(avisos(m, { vivas: ['aaaa1111-1'] }), []);
});

// T5 SharedFiles_SiblingRepoPrefix_SameFile
test('T5 SharedFiles_SiblingRepoPrefix_SameFile', () => {
  const m = maquina();
  // la historia vive en Backend y nombra un archivo del repo hermano con su nombre adelante
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['FrontEnd/src/app.js']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.frontend });
  marcador(m, 'cccc3333-3', { storyPath: historia(m, '9.3', ['Backend/src/app.js']), repoPath: m.backend });
  const l = avisos(m);
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /FrontEnd[\\/]src[\\/]app\.js/);
  assert.doesNotMatch(l[0], /Tito/, 'Backend/src/app.js es otro archivo: el de Backend');
});

// T6 SharedFiles_Windows_CaseAndSlashes
test('T6 SharedFiles_Windows_CaseAndSlashes', () => {
  const m = maquina();
  adhoc(m, 'aaaa1111-1', { allowedFiles: ['C:\\Repos\\Backend\\src\\App.js'] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: ['c:/repos/backend/src/app.js'] });
  assert.equal(avisos(m, { platform: 'win32' }).length, 1);
  assert.equal(avisos(m, { platform: 'linux' }).length, 0, 'en Linux son dos archivos distintos');
});

// T7 SharedFiles_SameSession_NoSelfOverlap_QuietWithout
test('T7 SharedFiles_SameSession_NoSelfOverlap_QuietWithout', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend });
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  assert.deepEqual(avisos(m), []);
  fs.writeFileSync(path.join(m.state, 'active', 'roto.json'), '{ no es json');
  assert.deepEqual(avisos(m), [], 'un marcador ilegible no tira');
});

// T8 Wip_OverlapLineAtTheFoot_AndInJson
test('T8 Wip_OverlapLineAtTheFoot_AndInJson', () => {
  const m = maquina();
  const sessions = path.join(m.root, 'sessions');
  const home = path.join(m.root, 'home');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(m.state, 'timing-history'), { recursive: true });
  const NOW = '2026-10-18T14:00:00.000Z';
  for (const [sid, name] of [['aaaa1111-1', 'Pepe'], ['bbbb2222-2', 'Lola']]) {
    fs.writeFileSync(path.join(sessions, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'idle', statusUpdatedAt: Date.parse(NOW) - 20 * 60000 }));
  }
  marcador(m, 'aaaa1111-1', { storyId: '9.1', storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend, stepsCompleted: [0], stepsPending: [1, 2] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  const WIP = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  const r = WIP.buildWip({ home, stateDir: m.state, sessionsDir: sessions, now: NOW, repoBudgetMs: 0 });
  assert.match(r.text, /Mismo archivo.*Pepe.*Lola.*app\.js/s, r.text);
  assert.equal(r.overlaps.length, 1);
  assert.deepEqual(WIP.jsonOf(r).overlaps, r.overlaps, 'en --json, con los choques');
  assert.ok(!('overlaps' in WIP.jsonOf({ ...r, overlaps: [] })), 'sin choques, --json queda con su forma de siempre');
});

// T9 Coordinator_TurnNoticeAndStatus_SameLine
// 🔴 Falla con: la coordinadora sin ver el choque antes de repartir (el aviso de cada turno y `status` no lo dicen), o el
// aviso repetido en cada turno aunque nada cambió.
test('T9 Coordinator_TurnNoticeAndStatus_SameLine', () => {
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
  const NOW = Date.parse('2026-10-27T14:00:00.000Z');
  const root = fs.realpathSync.native(tmp('shared-files-coord-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOW).toISOString(), name: 'relay-designation', status: 'ok', sesion: 'coord-1', rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const repos = path.join(root, 'repos');
  fs.mkdirSync(path.join(repos, 'Backend', '.git'), { recursive: true });
  for (const [sid, name] of [['coord-1', 'Coordinadora'], ['aaaa1111-1', 'Pepe'], ['bbbb2222-2', 'Lola']]) {
    fs.writeFileSync(path.join(home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: NOW - 20 * 60000, cwd: root }));
  }
  const m = { root, state };
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: path.join(repos, 'Backend'), stepsPending: [4], lastTouch: new Date(NOW).toISOString() });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(repos, 'Backend', 'src', 'app.js')] });
  const opts = { home, arnes, env: { TYCON_REPOS_ROOT: path.join(root, 'vacio') }, now: NOW, sessionId: 'coord-1' };
  fs.mkdirSync(path.join(root, 'vacio'));
  const n = C.capNotice(opts) || '';
  assert.match(n, /Mismo archivo.*Pepe.*Lola.*app\.js/s, n);
  assert.doesNotMatch(C.capNotice(opts) || '', /Mismo archivo/, 'el mismo choque no se repite en cada turno');
  fs.unlinkSync(path.join(state, 'adhoc', 'bbbb2222-2.json'));
  assert.doesNotMatch(C.capNotice(opts) || '', /Mismo archivo/, 'sin choque, nada');
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(repos, 'Backend', 'src', 'app.js')] });
  assert.match(C.capNotice(opts) || '', /Mismo archivo/, 'si vuelve, se avisa de nuevo');
  assert.match(C.statusText(C.status(opts)), /Mismo archivo.*Pepe.*Lola/s, '`status` lo dice siempre');
});

/** Una copia de trabajo (worktree) de `principal`, como la deja git: `.git` es un archivo que apunta a su carpeta. */
function copia(principal, nombre) {
  const wt = path.join(path.dirname(principal), nombre);
  const gitdir = path.join(principal, '.git', 'worktrees', nombre);
  fs.mkdirSync(gitdir, { recursive: true });
  fs.writeFileSync(path.join(gitdir, 'commondir'), '../..\n');
  fs.mkdirSync(path.join(wt, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitdir}\n`);
  fs.writeFileSync(path.join(wt, 'src', 'app.js'), '//\n');
  return wt;
}

// T10 SharedFiles_Worktrees_SameRepoSameFile
// 🔴 Falla con: la ruta absoluta como clave: cada sesión trabaja en su copia del repo y el mismo archivo nunca coincide
// (un renglón por cada juego de trabajos, con todos los que lo declaran).
test('T10 SharedFiles_Worktrees_SameRepoSameFile', () => {
  const m = maquina();
  const a = copia(m.backend, 'Backend--wt-A');
  const b = copia(m.backend, 'Backend--wt-B');
  const c = copia(m.backend, 'Backend--wt-C');
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: a });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['Backend/src/app.js']), repoPath: b });
  adhoc(m, 'cccc3333-3', { allowedFiles: [path.join(c, 'src', 'app.js')] });
  const l = avisos(m);
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /Backend\/src\/app\.js/, 'se muestra con el nombre del repo, no el de la copia');
  for (const n of ['Pepe', 'Lola', 'Tito']) assert.match(l[0], new RegExp(n));
});

// T11 SharedFiles_PathShapes_BracketsSpacesInline
test('T11 SharedFiles_PathShapes_BracketsSpacesInline', () => {
  let m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['app/users/[id]/page.tsx']), repoPath: m.backend });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'app', 'users', '[id]', 'page.tsx')] });
  assert.equal(avisos(m).length, 1, 'una ruta dinámica de Next.js es un archivo, no un comodín');
  m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['"docs/Guia de uso.md"']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['"docs/Guia de instalacion.md"']), repoPath: m.backend });
  assert.deepEqual(avisos(m), [], 'dos archivos con espacios no son el mismo');
  m = maquina();
  const p = path.join(m.root, 'story-9.3.md');
  fs.writeFileSync(p, '---\nstory: "9.3"\nfiles_to_modify: [src/app.js, src/otro.js]\n---\n');
  marcador(m, 'aaaa1111-1', { storyPath: p, repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.4', ['src/otro.js']), repoPath: m.backend });
  assert.match(avisos(m).join('\n'), /otro\.js/, 'la lista entre corchetes también cuenta');
});

// T12 SharedFiles_OddMarkerOrFinishedRun_OthersStillSaid
test('T12 SharedFiles_OddMarkerOrFinishedRun_OthersStillSaid', () => {
  const m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.backend });
  marcador(m, 'cccc3333-3', { storyPath: historia(m, '9.3', ['src/app.js']), repoPath: 42 });
  let l = avisos(m);
  assert.equal(l.length, 1, 'un marcador raro no apaga a los demás');
  assert.doesNotMatch(l[0], /Tito/);
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.backend, stepsPending: [] });
  l = avisos(m);
  assert.deepEqual(l, [], 'una corrida terminada ya no declara');
});

// T13 SharedFiles_Mac_CaseInsensitive
test('T13 SharedFiles_Mac_CaseInsensitive', () => {
  const m = maquina();
  adhoc(m, 'aaaa1111-1', { allowedFiles: ['/Repos/Backend/src/App.js'] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: ['/repos/backend/src/app.js'] });
  assert.equal(avisos(m, { platform: 'darwin' }).length, 1);
});

// T14 SharedFiles_SiblingWithoutPrefix_OwnFirst
test('T14 SharedFiles_SiblingWithoutPrefix_OwnFirst', () => {
  const m = maquina();
  fs.mkdirSync(path.join(m.frontend, 'src', 'components'), { recursive: true });
  fs.writeFileSync(path.join(m.frontend, 'src', 'components', 'X.tsx'), '//\n');
  // la historia vive en Backend y nombra, sin prefijo, un archivo que sólo existe en el hermano FrontEnd
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/components/X.tsx']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/components/X.tsx']), repoPath: m.frontend });
  assert.match(avisos(m).join('\n'), /FrontEnd\/src\/components\/X\.tsx/);
  // una ruta que existe en el propio repo es del propio, aunque también exista en un hermano
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/app.js']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/app.js']), repoPath: m.frontend });
  assert.deepEqual(avisos(m), []);
});

// T15 SharedFiles_SiblingsAreRepos_NotCopies_AndOwnFolderFirst
// 🔴 Falla con: la copia de un repo hermano contada como otro hermano (el archivo «existe en dos» y vuelve al propio), o el
// nombre del repo adelante quitado aunque el repo tenga una carpeta con ese nombre.
test('T15 SharedFiles_SiblingsAreRepos_NotCopies_AndOwnFolderFirst', () => {
  let m = maquina();
  copia(m.frontend, 'FrontEnd--wt-B');
  fs.mkdirSync(path.join(m.frontend, 'src', 'components'), { recursive: true });
  fs.writeFileSync(path.join(m.frontend, 'src', 'components', 'X.tsx'), '//\n');
  fs.mkdirSync(path.join(m.repos, 'FrontEnd--wt-B', 'src', 'components'), { recursive: true });
  fs.writeFileSync(path.join(m.repos, 'FrontEnd--wt-B', 'src', 'components', 'X.tsx'), '//\n');
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/components/X.tsx']), repoPath: m.backend });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/components/X.tsx']), repoPath: m.frontend });
  assert.match(avisos(m).join('\n'), /FrontEnd\/src\/components\/X\.tsx/, 'una copia del hermano no es otro hermano');
  // un repo «Backend» con una carpeta «Backend/» adentro: Backend/Program.cs es esa carpeta, no el prefijo del repo
  m = maquina();
  fs.mkdirSync(path.join(m.backend, 'Backend'), { recursive: true });
  fs.writeFileSync(path.join(m.backend, 'Backend', 'Program.cs'), '//\n');
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['Backend/Program.cs']), repoPath: m.backend });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'Backend', 'Program.cs')] });
  assert.match(avisos(m).join('\n'), /Backend\/Backend\/Program\.cs/);
});

// T16 SharedFiles_CopyShapes_MainVsCopy_RelativeGitdir_NotCreatedYet_Bare
test('T16 SharedFiles_CopyShapes_MainVsCopy_RelativeGitdir_NotCreatedYet_Bare', () => {
  let m = maquina();
  const a = copia(m.backend, 'Backend--wt-A');
  // gitdir relativo, como lo escribe git con worktree.useRelativePaths
  fs.writeFileSync(path.join(a, '.git'), `gitdir: ${path.relative(a, path.join(m.backend, '.git', 'worktrees', 'Backend--wt-A'))}\n`);
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['src/nuevo.js']), repoPath: a });
  marcador(m, 'bbbb2222-2', { storyPath: historia(m, '9.2', ['src/nuevo.js']), repoPath: m.backend });
  assert.match(avisos(m).join('\n'), /Backend\/src\/nuevo\.js/, 'el principal contra una copia, con un archivo que todavía no existe');
  // sin commondir: el gitdir dice igual de qué repo es
  m = maquina();
  const b = copia(m.backend, 'Backend--wt-B');
  const c = copia(m.backend, 'Backend--wt-C');
  for (const n of ['Backend--wt-B', 'Backend--wt-C']) fs.unlinkSync(path.join(m.backend, '.git', 'worktrees', n, 'commondir'));
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(b, 'src', 'app.js')] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(c, 'src', 'app.js')] });
  assert.equal(avisos(m).length, 1, 'dos copias sin commondir');
  // un principal «bare» (Backend.git) con dos copias
  m = maquina();
  const bare = path.join(m.repos, 'Otro.git');
  const wt = (n) => {
    const d = path.join(m.repos, n);
    const g = path.join(bare, 'worktrees', n);
    fs.mkdirSync(g, { recursive: true });
    fs.writeFileSync(path.join(g, 'commondir'), '../..\n');
    fs.mkdirSync(path.join(d, 'src'), { recursive: true });
    fs.writeFileSync(path.join(d, '.git'), `gitdir: ${g}\n`);
    return d;
  };
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(wt('otro-a'), 'src', 'x.js')] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(wt('otro-b'), 'src', 'x.js')] });
  assert.match(avisos(m).join('\n'), /Otro\/src\/x\.js/, 'dos copias de un repo bare');
});

// T17 SharedFiles_CreatedFile_NotSentToSibling_SpacesMatch_OneLabelThrows
test('T17 SharedFiles_CreatedFile_NotSentToSibling_SpacesMatch_OneLabelThrows', () => {
  let m = maquina();
  fs.writeFileSync(path.join(m.frontend, 'Dockerfile'), 'FROM x\n');
  // Backend crea su Dockerfile: es suyo, aunque FrontEnd ya tenga uno
  const p = path.join(m.root, 'story-9.1.md');
  fs.writeFileSync(p, '---\nstory: "9.1"\nfiles_to_create:\n  - Dockerfile\n---\n');
  marcador(m, 'aaaa1111-1', { storyPath: p, repoPath: m.backend });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.frontend, 'Dockerfile')] });
  assert.deepEqual(avisos(m), [], 'un archivo a crear no se manda al hermano');
  m = maquina();
  marcador(m, 'aaaa1111-1', { storyPath: historia(m, '9.1', ['"docs/Guia de uso.md"']), repoPath: m.backend });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'docs', 'Guia de uso.md')] });
  assert.match(avisos(m).join('\n'), /Guia de uso\.md/, 'una ruta con espacios coincide consigo misma');
  // el nombre de una sesión que no se puede leer no apaga a las demás
  m = maquina();
  for (const sid of ['aaaa1111-1', 'bbbb2222-2', 'cccc3333-3']) adhoc(m, sid, { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  const w = lib().collect({ stateDir: m.state, isLive: () => true, labelOf: (sid) => { if (sid === 'cccc3333-3') throw new Error('roto'); return nombres[sid]; } });
  assert.match(lib().overlapLines(w).join('\n'), /Pepe.*Lola/);
});

// T18 SharedFiles_Submodule_MainVsCopy
test('T18 SharedFiles_Submodule_MainVsCopy', () => {
  const m = maquina();
  const a = copia(m.backend, 'Backend--wt-A');
  // el submódulo «sub» en el principal y en la copia: su .git apunta a la carpeta de módulos del repo de arriba
  for (const [root, g] of [[m.backend, path.join(m.backend, '.git', 'modules', 'sub')], [a, path.join(m.backend, '.git', 'worktrees', 'Backend--wt-A', 'modules', 'sub')]]) {
    fs.mkdirSync(g, { recursive: true });
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'sub', '.git'), `gitdir: ${g}\n`);
    fs.writeFileSync(path.join(root, 'sub', 'lib.js'), '//\n');
  }
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(m.backend, 'sub', 'lib.js')] });
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(a, 'sub', 'lib.js')] });
  assert.match(avisos(m).join('\n'), /Backend\/sub\/lib\.js/);
});

// ── Lo de afuera (T-2097): la otra máquina y las ramas empujadas ──────────────────────────────────────────────────────

const AHORA = Date.parse('2026-12-22T15:00:00Z');
/** Lo último que esta máquina leyó del sitio: lo que declaran las sesiones de las otras. */
function leidoDelSitio(m, maquinas, at = AHORA - 60 * 1000) {
  fs.mkdirSync(path.join(m.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(m.state, 'coordination', 'archivos-otras.json'), JSON.stringify({ at, maquinas }));
}
const conAfuera = (m, opciones = {}) => lib().overlapLines(lib().collect({ stateDir: m.state, isLive: (sid) => Object.keys(nombres).includes(sid), labelOf: (sid) => nombres[sid] || sid, now: AHORA, ...opciones }));

// T19 SharedFiles_OtherMachine_SameFile_NamesSessionAndMachine
test('T19 SharedFiles_OtherMachine_SameFile_NamesSessionAndMachine', () => {
  const m = maquina();
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  leidoDelSitio(m, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js', 'Backend/src/otro.js'] }] }]);
  const l = conAfuera(m);
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /Pepe y Kiko \(máquina maquina-b\) declaran Backend\/src\/app\.js\./);
  assert.doesNotMatch(l[0], /otro\.js/);
  // con `others: false` (la foto de la oficina) lo de afuera no cuenta
  assert.deepEqual(conAfuera(m, { others: false }), []);
});

// T20 SharedFiles_OtherMachine_OldReadOrOnlyOthers_NoLine
test('T20 SharedFiles_OtherMachine_OldReadOrOnlyOthers_NoLine', () => {
  const m = maquina();
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  leidoDelSitio(m, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] }], AHORA - 16 * 60 * 1000);
  assert.deepEqual(conAfuera(m), [], 'lo leído hace más de 15 minutos ya no dice qué tiene la otra máquina');
  // dos sesiones de otras máquinas con el mismo archivo y ninguna de acá: no es asunto de esta máquina
  const n = maquina();
  adhoc(n, 'aaaa1111-1', { allowedFiles: [path.join(n.backend, 'src', 'solo-aca.js')] });
  leidoDelSitio(n, [
    { maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] },
    { maquina: 'maquina-c', sesiones: [{ sesion: 'Lalo', archivos: ['Backend/src/app.js'] }] },
  ]);
  assert.deepEqual(conAfuera(n), []);
});

// T21 SharedFiles_ListNotice_SiteDown_SaysAndContinues
test('T21 SharedFiles_ListNotice_SiteDown_SaysAndContinues', () => {
  const m = maquina();
  adhoc(m, 'bbbb2222-2', { allowedFiles: [path.join(m.backend, 'src', 'app.js')] });
  const casa = tmp('shared-files-casa-');
  const sesiones = path.join(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).claudeDir(casa), 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  // la sesión de Lola, viva (el proceso de esta prueba)
  fs.writeFileSync(path.join(sesiones, 'lola.json'), JSON.stringify({ sessionId: 'bbbb2222-2', pid: process.pid, name: 'Lola' }));
  const l = lib().listNotice([path.join(m.backend, 'src', 'app.js')], { stateDir: m.state, session: 'aaaa1111-1', home: casa, now: AHORA, ask: true, askOthers: () => ({ problem: 'sin conexión con el sitio (ECONNREFUSED)' }), fetch: () => null });
  assert.match(l.join('\n'), /no pude mirar la otra máquina \(sin conexión con el sitio \(ECONNREFUSED\)\): sigo sin ella/);
  assert.match(l.join('\n'), /Mismo archivo: Lola y esta lista declaran Backend\/src\/app\.js/, 'lo de esta máquina se avisa igual');
  // la sesión que pide la lista no choca consigo misma, y sin nada que mirar afuera no se dice nada de más
  const propia = lib().listNotice([path.join(m.backend, 'src', 'app.js')], { stateDir: m.state, session: 'bbbb2222-2', home: casa, now: AHORA, ask: true, askOthers: () => ({ skipped: true }), fetch: () => null });
  assert.deepEqual(propia, []);
});

// T22 SharedFiles_ListNotice_OtherMachine_NamesWho
test('T22 SharedFiles_ListNotice_OtherMachine_NamesWho', () => {
  const m = maquina();
  const casa = tmp('shared-files-casa-');
  const l = lib().listNotice([path.join(m.backend, 'src', 'app.js')], {
    stateDir: m.state, session: 'aaaa1111-1', home: casa, now: AHORA, ask: true, fetch: () => null,
    // lo que trae el sitio queda guardado, como en `refreshOthers`
    askOthers: () => { leidoDelSitio(m, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] }]); return { ok: true }; },
  });
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /esta lista y Kiko \(máquina maquina-b\) declaran Backend\/src\/app\.js/);
});

/** Un sitio de mentira para `refreshOthers`: contesta el pedido firmado del tablero con su encabezado. */
async function sitioDePrueba(contestar) {
  const http = require('http');
  const { SITE_HEADER, BOARD_HEADERS } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'));
  const pedidos = [];
  const server = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      pedidos.push({ url: req.url, cuerpo: JSON.parse(cuerpo), firmado: Boolean(req.headers[BOARD_HEADERS.signature] && req.headers[BOARD_HEADERS.key]) });
      const [status, doc] = contestar();
      res.writeHead(status, { 'content-type': 'application/json', [SITE_HEADER]: '1' });
      res.end(JSON.stringify(doc));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, pedidos, cerrar: () => new Promise((r) => server.close(r)) };
}
function maquinaAprobada() {
  const m = maquina();
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  SL.ensureKey(m.state);
  SL.writeLinkState(m.state, 'aprobada');
  return m;
}

// T23 SharedFiles_RefreshOthers_SignedAskAndSaved
test('T23 SharedFiles_RefreshOthers_SignedAskAndSaved', async () => {
  const m = maquinaAprobada();
  const sitio = await sitioDePrueba(() => [200, { ok: true, value: [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] }] }]);
  try {
    const r = await lib().refreshOthers(m.state, { site: sitio.url, now: AHORA });
    assert.equal(r.problem, undefined, JSON.stringify(r));
    assert.equal(sitio.pedidos.length, 1);
    assert.equal(sitio.pedidos[0].url, '/live/board');
    assert.deepEqual(sitio.pedidos[0].cuerpo, { comando: 'archivos' });
    assert.ok(sitio.pedidos[0].firmado, 'va firmado con la clave de la máquina');
    const guardado = JSON.parse(fs.readFileSync(path.join(m.state, 'coordination', 'archivos-otras.json'), 'utf8'));
    assert.equal(guardado.at, AHORA);
    assert.equal(guardado.maquinas[0].sesiones[0].sesion, 'Kiko');
  } finally { await sitio.cerrar(); }
  // sin la clave aprobada no pregunta: no hay otra máquina que mirar
  const sinAlta = maquina();
  assert.deepEqual(await lib().refreshOthers(sinAlta.state, { site: 'http://127.0.0.1:9' }), { skipped: true });
});

// T24 SharedFiles_RefreshOthers_SiteDownOrOld_Problem
test('T24 SharedFiles_RefreshOthers_SiteDownOrOld_Problem', async () => {
  const m = maquinaAprobada();
  // un sitio que no contesta: el puerto de un servidor ya cerrado
  const caido = await sitioDePrueba(() => [200, {}]);
  await caido.cerrar();
  const r = await lib().refreshOthers(m.state, { site: caido.url, now: AHORA, timeoutMs: 1500 });
  assert.match(String(r.problem), /sin conexión con el sitio|no contestó a tiempo/);
  assert.equal(fs.existsSync(path.join(m.state, 'coordination', 'archivos-otras.json')), false, 'no guarda nada');
  // un sitio de antes de T-2097: el tablero no conoce el comando
  const viejo = await sitioDePrueba(() => [422, { ok: false, codigo: 'regla', motivo: 'el cambio rompe una regla del tablero', reglas: ['no conozco el comando «archivos»: van read, add'] }]);
  try {
    const v = await lib().refreshOthers(m.state, { site: viejo.url, now: AHORA });
    assert.equal(v.problem, 'el sitio es de una versión que todavía no los da');
  } finally { await viejo.cerrar(); }
});

/** Un repo de verdad con su «origin»: git con una casa propia y fechas fijas, sin la configuración de la persona. */
function repoConOrigen(principal = 'main') {
  const { spawnSync } = require('child_process');
  // la casa de prueba del arnés: git sin la configuración de la máquina ni la identidad de quien corre
  const casa = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js')).casaDePrueba('shared-files-git');
  const raiz = fs.realpathSync(casa.dir);
  const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-12-20T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-20T10:00:00Z' };
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=prueba', '-c', 'user.email=prueba@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const origen = path.join(raiz, 'origen.git');
  git(raiz, 'init', '-q', '--bare', '-b', principal, origen);
  const repo = path.join(raiz, 'Backend');
  git(raiz, 'clone', '-q', origen, repo);
  git(repo, 'checkout', '-q', '-b', principal);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  for (const a of ['app.js', 'otro.js', 'mio.js']) fs.writeFileSync(path.join(repo, 'src', a), '//\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'push', '-q', 'origin', principal);
  const rama = (nombre, archivo) => {
    git(repo, 'checkout', '-q', '-b', nombre, principal);
    fs.writeFileSync(path.join(repo, 'src', archivo), `// ${nombre}\n`);
    git(repo, 'commit', '-q', '-am', nombre);
    git(repo, 'push', '-q', 'origin', `${nombre}:wt/${nombre}`);
    git(repo, 'checkout', '-q', principal);
  };
  rama('otra', 'app.js');
  rama('mia', 'mio.js');
  // la copia de trabajo de la rama propia, como la de una sesión
  const copiaMia = path.join(raiz, 'Backend--mia');
  git(repo, 'worktree', 'add', '-q', copiaMia, 'mia');
  git(repo, 'fetch', '-q', 'origin');
  return { raiz, repo, copiaMia, git };
}

// T25 SharedFiles_PushedBranch_SameFile_Warns_OwnAndOldDoNot
test('T25 SharedFiles_PushedBranch_SameFile_Warns_OwnAndOldDoNot', () => {
  const g = repoConOrigen();
  const state = path.join(g.raiz, 'state');
  for (const d of ['active', 'adhoc']) fs.mkdirSync(path.join(state, d), { recursive: true });
  const casa = tmp('shared-files-casa-');
  const cuando = Date.parse('2026-12-22T10:00:00Z');
  const lista = [path.join(g.copiaMia, 'src', 'app.js'), path.join(g.copiaMia, 'src', 'mio.js')];
  const l = lib().listNotice(lista, { stateDir: state, session: 'aaaa1111-1', home: casa, now: cuando, ask: false });
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /esta lista y la rama wt\/otra \(empujada, sin entrar a main\) declaran Backend\/src\/app\.js\./);
  assert.doesNotMatch(l[0], /wt\/mia|mio\.js/, 'la rama cuya punta ya está en la copia es la del propio trabajo');
  // lo medido de cada punta queda guardado: la segunda vez no vuelve a medir y dice lo mismo
  assert.ok(fs.existsSync(path.join(state, 'coordination', 'archivos-ramas.json')));
  assert.deepEqual(lib().listNotice(lista, { stateDir: state, session: 'aaaa1111-1', home: casa, now: cuando, ask: false }), l);
  // una rama sin commits en 7 días no cuenta
  assert.deepEqual(lib().listNotice(lista, { stateDir: state, session: 'aaaa1111-1', home: casa, now: Date.parse('2027-01-05T10:00:00Z'), ask: false }), []);
  // con la rama ya en main, tampoco
  g.git(g.repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/wt/otra');
  g.git(g.repo, 'push', '-q', 'origin', 'main');
  g.git(g.repo, 'fetch', '-q', 'origin');
  assert.deepEqual(lib().listNotice(lista, { stateDir: state, session: 'aaaa1111-1', home: casa, now: cuando, ask: false }), []);
});

// T28 SharedFiles_PushedBranch_PrincipalNotMain_StillWarns
test('T28 SharedFiles_PushedBranch_PrincipalNotMain_StillWarns', () => {
  // un repo cuya rama principal es master: las ramas se comparan contra ella, sin decir que no se pudieron leer
  const g = repoConOrigen('master');
  const state = path.join(g.raiz, 'state');
  for (const d of ['active', 'adhoc']) fs.mkdirSync(path.join(state, d), { recursive: true });
  const lista = [path.join(g.copiaMia, 'src', 'app.js'), path.join(g.copiaMia, 'src', 'mio.js')];
  const l = lib().listNotice(lista, { stateDir: state, session: 'aaaa1111-1', home: tmp('shared-files-casa-'), now: Date.parse('2026-12-22T10:00:00Z'), ask: false });
  assert.equal(l.length, 1, l.join('\n'));
  assert.match(l[0], /la rama wt\/otra .* declaran Backend\/src\/app\.js\./);
});

// T26 SharedFiles_BaselinesAndCensus_NoLine
test('T26 SharedFiles_BaselinesAndCensus_NoLine', () => {
  const m = maquina();
  const todos = ['scripts/tests/fixtures/leftover-tmp-baseline.json', 'scripts/ci/baseline.json', 'scripts/tests/growth-census.json'];
  adhoc(m, 'aaaa1111-1', { allowedFiles: todos.map((f) => path.join(m.backend, f)) });
  adhoc(m, 'bbbb2222-2', { allowedFiles: todos.map((f) => path.join(m.backend, f)) });
  assert.deepEqual(avisos(m), []);
  leidoDelSitio(m, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: todos.map((f) => `Backend/${f}`) }] }]);
  assert.deepEqual(conAfuera(m), [], 'tampoco con la otra máquina');
});

// T27 SharedFiles_ForPhoto_OnlyRepoPaths
test('T27 SharedFiles_ForPhoto_OnlyRepoPaths', () => {
  const m = maquina();
  const fuera = path.join(m.root, 'fuera-de-un-repo.txt');
  adhoc(m, 'aaaa1111-1', { allowedFiles: [path.join(m.backend, 'src', 'app.js'), fuera] });
  leidoDelSitio(m, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] }]);
  const foto = lib().forPhoto(lib().collect({ stateDir: m.state, isLive: () => true, labelOf: (sid) => nombres[sid], now: AHORA }));
  assert.deepEqual(foto, [{ sesion: 'Pepe', archivos: ['Backend/src/app.js'] }], 'sin la ruta de fuera de un repo ni lo leído de otras máquinas');
  assert.doesNotMatch(JSON.stringify(foto), new RegExp(m.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'ninguna ruta de la máquina');
});
