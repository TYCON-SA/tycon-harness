'use strict';

/**
 * worktree-sweep.test.js — las carpetas de trabajo ya mergeadas se borran solas, y las que tienen trabajo no se tocan
 * (scripts/hooks/worktree-sweep.js).
 *
 * Los dos caminos:
 *   · el arranque (una vez por día): borra las limpias y con su HEAD en origin/main, nombra las que tienen cambios o
 *     commits sin mergear, no toca el checkout principal, ni una carpeta usada hace poco, ni una recién creada, ni una
 *     bloqueada, ni la del cwd; sella el día y calla al segundo arranque; se apaga con TYCON_WORKTREE_SWEEP=0;
 *   · el cierre de la story (`--story`): sólo las carpetas cuya rama nombra la story, después de traer origin.
 *
 * Con git de verdad: un remoto desnudo, su clon y carpetas de trabajo, todo en una carpeta temporal; un HOME de prueba
 * por caso (el sello va a su carpeta de estado) y TYCON_REPOS_ROOT apuntado a la carpeta de los repos. Sin red.
 *
 * Correr: node --test scripts/tests/worktree-sweep.test.js
 *
 * stable-data: el reloj se lee para esperar la pasada de fondo y para fechar archivos y candados contra el mismo reloj
 * que lee el barrido (horas de quietud, edad del candado, el sello semanal); ninguna aserción depende de la fecha del día.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const REPO = path.resolve(__dirname, '..', '..');
const HOOK = path.join(REPO, 'scripts', 'hooks', 'worktree-sweep.js');
const { stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { branchNamesStory, trashIfEntered } = require(HOOK);
const { trashDir } = require(path.join(REPO, 'scripts', 'lib', 'trash-folder.js'));

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-sweep-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@ejemplo.test',
  GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@ejemplo.test',
  GIT_AUTHOR_DATE: '2026-10-16T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-16T12:00:00Z',
  GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
};

let serial = 0;

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV, HOME: path.join(tmp, 'git-home') } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.error || `salió ${r.status}`}`);
  return r.stdout.trim();
}

/** Un repo con su remoto desnudo y un commit en main; `declara` son los repos hermanos que nombra su configuración. */
function clonar(base, root, nombre, declara = []) {
  const bare = path.join(base, `${nombre}.git`);
  git(base, 'init', '-q', '--bare', '-b', 'main', bare);
  const repo = path.join(root, nombre);
  git(base, 'clone', '-q', bare, repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\n');
  if (declara.length) {
    fs.mkdirSync(path.join(repo, '.tycon'));
    fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n${declara.map((d) => `    - ${d}\n`).join('')}`);
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'primero');
  git(repo, 'push', '-q', 'origin', 'HEAD:main');
  git(repo, 'fetch', '-q', 'origin');
  return repo;
}

/** Un lugar nuevo: { root (la carpeta de los repos), repo (clon con origin), home }. */
function lugar() {
  const base = path.join(tmp, `lugar-${++serial}`);
  const root = path.join(base, 'repos');
  const home = path.join(base, 'home');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(tmp, 'git-home'), { recursive: true });
  const repo = clonar(base, root, 'producto');
  return { base, root, repo, home };
}

/** Una carpeta de trabajo con su rama y un commit propio. */
function carpeta(L, nombre, rama) {
  const wt = path.join(L.root, nombre);
  git(L.repo, 'worktree', 'add', '-q', '-b', rama, wt, 'origin/main');
  fs.writeFileSync(path.join(wt, `${nombre}.txt`), `${nombre}\n`);
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', `trabajo de ${nombre}`);
  return wt;
}

/** Mergea la rama a main en el remoto (merge commit) y trae origin: la carpeta queda «ya mergeada». */
function mergear(L, rama) {
  git(L.repo, 'merge', '-q', '--no-ff', '-m', `merge ${rama}`, rama);
  git(L.repo, 'push', '-q', 'origin', 'HEAD:main');
  git(L.repo, 'fetch', '-q', 'origin');
}

// La carpeta de la cuenta, según el sistema, es la casa de juguete: así el barrido la trata como la casa de una máquina
// de verdad. Sin esto la casa de juguete es una casa de prueba, y el arranque y la pasada de fondo no barren nada. La
// precarga va por NODE_OPTIONS para que llegue también a la pasada de fondo que lanza el arranque.
const PRECARGA = path.join(tmp, 'cuenta.js');
fs.writeFileSync(PRECARGA, "const os = require('os'); const h = process.env.TEST_ACCOUNT_HOME; if (h) { const o = os.userInfo; os.userInfo = (...a) => ({ ...o(...a), homedir: h }); }\n");
const comoLaCuenta = (home) => ({ TEST_ACCOUNT_HOME: home, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(PRECARGA.replace(/\\/g, '/'))}`.trim() });

function correr(L, args = [], env = {}, cwd = L.base, { cuenta = true } = {}) {
  const r = spawnSync(process.execPath, [HOOK, ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, HOME: L.home, USERPROFILE: L.home, XDG_DATA_HOME: path.join(L.home, '.local', 'share'), TYCON_REPOS_ROOT: L.root, TYCON_WORKTREE_SWEEP_IDLE_HOURS: '0', TYCON_WORKTREE_SWEEP: '', TYCON_EVAL_SANDBOX: '', ...(cuenta ? comoLaCuenta(L.home) : {}), ...env },
  });
  return { rc: r.status, out: r.stdout, err: r.stderr };
}

const ramas = (L) => git(L.repo, 'branch', '--format=%(refname:short)').split('\n');
// la Papelera de la casa de prueba, la misma que usa el barrido en este sistema
const papelera = (L) => trashDir({ home: L.home, env: { XDG_DATA_HOME: path.join(L.home, '.local', 'share') }, stateDir: stateDir(L.home) }).files;

test('Arranque_MergedClean_RemovesFolderAndBranch', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0);
  assert.match(r.out, /borré 1 ya mergeada\(s\) \(producto-wt-a\)/);
  assert.ok(!fs.existsSync(wt), 'la carpeta mergeada sigue');
  assert.ok(!ramas(L).includes('feat/a'), 'la rama mergeada sigue');
  assert.ok(fs.existsSync(path.join(L.repo, '.git')), 'tocó el checkout principal');
});

test('Arranque_WithChanges_KeepsAndNamesIt', () => {
  const L = lugar();
  const sucia = carpeta(L, 'producto-wt-sucia', 'feat/sucia');
  const nueva = carpeta(L, 'producto-wt-nueva', 'feat/nueva');
  mergear(L, 'feat/sucia');
  mergear(L, 'feat/nueva');
  fs.writeFileSync(path.join(sucia, 'a.txt'), 'cambiado\n');           // archivo modificado
  fs.writeFileSync(path.join(nueva, 'sin-seguimiento.txt'), 'x\n');    // archivo sin seguimiento
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0);
  assert.match(r.out, /no toqué 2 con trabajo/);
  assert.match(r.out, /producto-wt-sucia \(tiene 1 archivo\(s\) con cambios\)/);
  assert.match(r.out, /producto-wt-nueva \(tiene 1 archivo\(s\) con cambios\)/);
  assert.ok(fs.existsSync(path.join(sucia, 'a.txt')) && fs.readFileSync(path.join(sucia, 'a.txt'), 'utf8') === 'cambiado\n');
  assert.ok(fs.existsSync(path.join(nueva, 'sin-seguimiento.txt')));
  assert.ok(ramas(L).includes('feat/sucia') && ramas(L).includes('feat/nueva'));
});

test('Arranque_UnmergedCommits_KeepsAndNamesIt', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-viva', 'feat/viva');
  const r = correr(L, ['--force']);
  assert.match(r.out, /producto-wt-viva \(commits sin mergear a origin\/main\)/);
  assert.ok(fs.existsSync(wt));
});

test('Arranque_RecentlyUsed_KeepsSilently', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-reciente', 'feat/reciente');
  mergear(L, 'feat/reciente');
  const r = correr(L, ['--force'], { TYCON_WORKTREE_SWEEP_IDLE_HOURS: '4' });
  assert.strictEqual(r.out, '', 'una carpeta usada hace minutos puede ser de otra sesión viva');
  assert.ok(fs.existsSync(wt));
});

test('Arranque_FreshFromMain_Locked_OrSessionCwd_KeepsThem', () => {
  const L = lugar();
  const fresca = path.join(L.root, 'producto-wt-fresca');
  git(L.repo, 'worktree', 'add', '-q', '-b', 'feat/fresca', fresca, 'origin/main');   // sin trabajo propio todavía
  const bloqueada = carpeta(L, 'producto-wt-bloqueada', 'feat/bloqueada');
  const propia = carpeta(L, 'producto-wt-propia', 'feat/propia');
  mergear(L, 'feat/bloqueada');
  mergear(L, 'feat/propia');
  git(L.repo, 'worktree', 'lock', bloqueada);
  // HEAD de la fresca vuelve a ser la punta: la avanzamos con main para que siga siendo «recién creada»
  git(fresca, 'merge', '-q', '--ff-only', 'origin/main');
  const r = correr(L, ['--force'], {}, path.join(propia));
  assert.ok(fs.existsSync(fresca), 'borró una carpeta recién creada');
  assert.ok(fs.existsSync(bloqueada), 'borró una carpeta bloqueada');
  assert.ok(fs.existsSync(propia), 'borró la carpeta de esta sesión');
  assert.match(r.out, /producto-wt-propia \(es la carpeta de esta sesión\)/);
});

test('Arranque_OffSwitch_DoesNothing', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  const r = correr(L, ['--force'], { TYCON_WORKTREE_SWEEP: '0' });
  assert.strictEqual(r.rc, 0);
  assert.strictEqual(r.out, '');
  assert.ok(fs.existsSync(wt));
  assert.ok(!fs.existsSync(path.join(stateDir(L.home), 'worktree-sweep-last-run')));
});

test('Arranque_DryRun_TouchesNothing', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  const r = correr(L, ['--dry-run']);
  assert.match(r.out, /borraría 1 ya mergeada\(s\)/);
  assert.ok(fs.existsSync(wt));
});

test('Close_Story_RemovesOnlyThatStoryFolders_KeepsDirtyOne', () => {
  const L = lugar();
  const a = carpeta(L, 'producto-wt-841a', 'feat/8.41-a-paquete');
  const b = carpeta(L, 'producto-wt-841b', 'feat/8.41-b-sitio');
  const otra = carpeta(L, 'producto-wt-otra', 'feat/2.30-otra');
  for (const r of ['feat/8.41-a-paquete', 'feat/8.41-b-sitio', 'feat/2.30-otra']) mergear(L, r);
  fs.writeFileSync(path.join(b, 'a.txt'), 'a medias\n');
  const r = correr(L, ['--story', '8.41'], { TYCON_WORKTREE_SWEEP_IDLE_HOURS: '4' });
  assert.strictEqual(r.rc, 0);
  assert.match(r.out, /borrada: producto-wt-841a/);
  assert.match(r.out, /no la toqué: producto-wt-841b — tiene 1 archivo\(s\) con cambios/);
  assert.ok(!fs.existsSync(a), 'la carpeta mergeada de la story sigue (el cierre no espera horas de uso)');
  assert.ok(fs.existsSync(b) && fs.existsSync(otra), 'tocó una carpeta con cambios o de otra story');
  assert.ok(!ramas(L).includes('feat/8.41-a-paquete'));
});

test('Close_Story_FetchesOrigin_BeforeJudging', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-9', 'feat/9.1-x');
  // el merge entra al remoto desde otro clon: el clon local no lo sabe hasta traer origin
  const otro = path.join(L.base, 'otro-clon');
  git(L.base, 'clone', '-q', path.join(L.base, 'producto.git'), otro);
  git(L.repo, 'push', '-q', 'origin', 'feat/9.1-x');
  git(otro, 'fetch', '-q', 'origin');
  git(otro, 'merge', '-q', '--no-ff', '-m', 'merge', 'origin/feat/9.1-x');
  git(otro, 'push', '-q', 'origin', 'HEAD:main');
  const r = correr(L, ['--story', '9.1']);
  assert.match(r.out, /borrada: producto-wt-9/);
  assert.ok(!fs.existsSync(wt));
});

test('Close_Story_NoFolders_SaysSo', () => {
  const L = lugar();
  const r = correr(L, ['--story', '7.7']);
  assert.match(r.out, /carpetas de trabajo de la story 7\.7: ninguna/);
});

test('BranchNamesStory_MatchesTokenNotPrefix', () => {
  assert.ok(branchNamesStory('feat/8.41-a-paquete', '8.41'));
  assert.ok(branchNamesStory('story/8-41', '8.41'));
  assert.ok(!branchNamesStory('feat/18.41-x', '8.41'));
  assert.ok(!branchNamesStory('feat/8.410-x', '8.41'));
  assert.ok(!branchNamesStory(null, '8.41'));
});

test('BranchNamesStory_StoryWithRegexCharacters_IsLiteral', () => {
  // la story llega por `--story`: sus caracteres se leen tal cual, no como una expresión
  assert.ok(branchNamesStory('feat/8.1+-x', '8.1+'));
  assert.ok(!branchNamesStory('feat/8.11-x', '8.1+'));
  assert.ok(!branchNamesStory('feat/x', '8.1|x'));
});

// ── una carpeta con una ejecución abierta no se borra (@story-8.318) ─────────────────────────────────────────────────

const openRuns = require(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js'));

/** Abre una ejecución con su carpeta dentro de `wt` (la apertura en el gates.log de la casa del lugar). */
function abrirEn(L, wt, sid, story = '9.9') {
  // la carpeta de las ejecuciones va ignorada, como en los repos de verdad: su copia no ensucia la carpeta
  fs.appendFileSync(path.join(L.repo, '.git', 'info', 'exclude'), '.advisors/\n');
  return openRuns.abrir({ sid, story, repo: wt, runDir: path.join(wt, '.advisors', 'pipeline-runs', `${story}-${sid}`), home: L.home });
}

test('T19 WorktreeSweep_NoBorraCarpetaConEjecucionAbierta @story-8.318 @ac-16 — a mitad o terminada, no la borra y la nombra con la historia y la sesión', () => {
  const L = lugar();
  const mitad = carpeta(L, 'producto-wt-mitad', 'feat/mitad');
  const fin = carpeta(L, 'producto-wt-fin', 'feat/fin');
  mergear(L, 'feat/mitad');
  mergear(L, 'feat/fin');
  abrirEn(L, mitad, 's-mitad', '9.1');
  abrirEn(L, fin, 's-fin', '9.2');
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(mitad) && fs.existsSync(fin), 'borró una carpeta con una ejecución abierta');
  assert.match(r.out, /producto-wt-mitad \(tiene una ejecución abierta \(story 9\.1, sesión s-mitad\)\)/);
  assert.match(r.out, /producto-wt-fin \(tiene una ejecución abierta \(story 9\.2, sesión s-fin\)\)/);
});

test('T20 WorktreeSweep_SinEjecucionAbierta_BorraComoHoy @story-8.318 @ac-15 @ac-16 — sin ejecución, y con una copia vieja sin apertura vigente, la borra', () => {
  const L = lugar();
  const sin = carpeta(L, 'producto-wt-sin', 'feat/sin');
  const vieja = carpeta(L, 'producto-wt-vieja', 'feat/vieja');
  mergear(L, 'feat/sin');
  mergear(L, 'feat/vieja');
  // la ejecución de la vieja ya se cerró: su copia quedó (de antes del registro, o restaurada por git)
  const a = abrirEn(L, vieja, 's-vieja');
  openRuns.cerrar({ sid: 's-vieja', sesion: 's-vieja', home: L.home, motivo: 'prueba' });
  fs.mkdirSync(a.runDir, { recursive: true });
  fs.writeFileSync(path.join(a.runDir, 'run-open.json'), JSON.stringify({ sesion: 's-vieja', story: '9.9', runDir: a.runDir, ts: a.ts }));
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /borré 2 ya mergeada\(s\)/, r.out);
  assert.ok(!fs.existsSync(sin) && !fs.existsSync(vieja));
});

test('T21 WorktreeSweep_RegistroIlegible_NoBorraNinguna @story-8.318 @ac-17 — sin poder leer gates.log no borra y lo dice', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'los permisos de lectura no se niegan igual en Windows ni como root' }, () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-x', 'feat/x');
  mergear(L, 'feat/x');
  abrirEn(L, path.join(L.base, 'otra'), 's-otra');
  const log = path.join(stateDir(L.home), 'gates.log');
  fs.chmodSync(log, 0o000);
  try {
    const r = correr(L, ['--force']);
    assert.strictEqual(r.rc, 0, r.err);
    assert.ok(fs.existsSync(wt), 'borró sin poder ver');
    assert.match(r.out, /producto-wt-x \(no pude ver si tiene una ejecución abierta/);
  } finally { fs.chmodSync(log, 0o644); }
});

// ── la copia de código de una corrida abierta en otro repo (@ficha-T-2055) ───────────────────────────────────────────
// Una historia de varios repos tiene su corrida abierta en la copia de documentos; su copia de código, limpia y atrasada,
// se ve igual que una ya mergeada.

/** La corrida `sid` de `story`, abierta en una copia del repo `documentos` (que declara a `producto`) en la rama `rama`. */
function corridaEnDocumentos(L, { rama, story = '7.2', sid = 's-docs', en = 'documentos-wt' }) {
  const D = { ...L, repo: clonar(L.base, L.root, 'documentos', ['producto']) };
  const wt = path.join(L.root, en);
  git(D.repo, 'worktree', 'add', '-q', '-b', rama, wt, 'origin/main');
  return { wt, ...abrirEn(D, wt, sid, story) };
}

/** Una copia limpia y sin commits propios, atrasada: main avanzó después de crearla. */
function atrasada(L, nombre, rama) {
  const wt = path.join(L.root, nombre);
  git(L.repo, 'worktree', 'add', '-q', '-b', rama, wt, 'origin/main');
  git(L.repo, 'commit', '-q', '--allow-empty', '-m', `main avanza después de ${nombre}`);
  git(L.repo, 'push', '-q', 'origin', 'HEAD:main');
  git(L.repo, 'fetch', '-q', 'origin');
  return wt;
}

test('T-2055 Barrido_CopiaDeUnaCorridaDeOtroRepo_Queda @ficha-T-2055 — la de la misma rama en un repo hermano y la que nombra la historia quedan con su rama; la ajena se borra; con la corrida cerrada, todas', () => {
  const L = lugar();
  const misma = atrasada(L, 'producto-wt-misma', 'feat/turnos');
  const nombra = atrasada(L, 'producto-wt-nombra', 'story/7-2-api');
  const carpetaNombra = atrasada(L, 'producto-wt-7.2', 'feat/pantalla');
  const ajena = atrasada(L, 'producto-wt-ajena', 'feat/17.2-otra');
  corridaEnDocumentos(L, { rama: 'feat/turnos' });
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  for (const wt of [misma, nombra, carpetaNombra]) assert.ok(fs.existsSync(wt), `borró ${path.basename(wt)}: ${r.out}`);
  assert.ok(ramas(L).includes('feat/turnos') && ramas(L).includes('story/7-2-api'), 'borró la rama');
  assert.match(r.out, /producto-wt-misma \(es de una ejecución abierta en documentos-wt: su misma rama \(story 7\.2, sesión s-docs\)\)/);
  assert.match(r.out, /producto-wt-nombra \(es de una ejecución abierta en documentos-wt: nombra su historia \(story 7\.2, sesión s-docs\)\)/);
  assert.ok(!fs.existsSync(ajena), `la que nadie nombra quedó: ${r.out}`);
  // el cierre de la historia, con la corrida todavía abierta: el mismo criterio
  assert.match(correr(L, ['--story', '7.2']).out, /no la toqué: producto-wt-nombra — es de una ejecución abierta en documentos-wt/);
  assert.ok(fs.existsSync(nombra));
  // una corrida cerrada no protege más: la misma regla de gates.log que protege la carpeta de la corrida
  openRuns.cerrar({ sid: 's-docs', sesion: 's-docs', home: L.home, motivo: 'prueba' });
  correr(L, ['--force']);
  for (const wt of [misma, nombra, carpetaNombra]) assert.ok(!fs.existsSync(wt), `la corrida cerrada sigue protegiendo ${path.basename(wt)}`);
});

test('T-2055 Barrido_MismaRamaEnUnRepoQueNoEsHermano_SeBorra @ficha-T-2055 — el mismo nombre de rama en un repo que nadie declaró no protege', () => {
  const L = lugar();
  const T = { ...L, repo: clonar(L.base, L.root, 'tercero') };
  const wt = atrasada(T, 'tercero-wt-misma', 'feat/turnos');
  corridaEnDocumentos(L, { rama: 'feat/turnos' });
  const r = correr(L, ['--force']);
  assert.ok(!fs.existsSync(wt), r.out);
});

test('T-2055 Barrido_HermanoDeclaradoQueNoSeUbica_Queda @ficha-T-2055 — con la corrida en una copia adentro de su repo y dos repos con el nombre del hermano, la copia de la misma rama queda', () => {
  const L = lugar();
  const wt = atrasada(L, 'producto-wt-misma', 'feat/turnos');
  const ajena = atrasada(L, 'producto-wt-ajena', 'feat/otra');
  fs.mkdirSync(path.join(L.root, 'cliente'));
  clonar(path.join(L.root, 'cliente'), path.join(L.root, 'cliente'), 'producto');
  corridaEnDocumentos(L, { rama: 'feat/turnos', en: path.join('documentos', '.claude', 'worktrees', 'turnos') });
  const r = correr(L, ['--force']);
  assert.ok(fs.existsSync(wt), r.out);
  assert.match(r.out, /producto-wt-misma \(es de una ejecución abierta en turnos: su misma rama/);
  assert.ok(!fs.existsSync(ajena), r.out);
});

test('T-2055 Barrido_DosCopiasConSuCorridaTerminada_SeBorran @ficha-T-2055 — dos copias de la misma historia, cada una con su corrida terminada, no se protegen entre sí', () => {
  const L = lugar();
  const copias = ['a', 'b'].map((n) => atrasada(L, `producto-wt-${n}`, `story/7-2-${n}`));
  copias.forEach((wt, i) => { marcador(L, `s-${i}`, wt); abrirEn(L, wt, `s-${i}`, '7.2'); });
  correr(L, ['--force']);   // cierra los marcadores
  const r = correr(L, ['--force']);
  for (const wt of copias) assert.ok(!fs.existsSync(wt), r.out);
});

test('T-2055 Barrido_CorridaTerminadaCuyaCarpetaQueda_Protege @ficha-T-2055 — terminada y sin cerrar, con commits sin mergear en su copia: el barrido no la cierra, y sus copias de código quedan', () => {
  const L = lugar();
  const misma = atrasada(L, 'producto-wt-misma', 'feat/turnos');
  const nombra = atrasada(L, 'producto-wt-nombra', 'story/7-2-api');
  const { wt } = corridaEnDocumentos(L, { rama: 'feat/turnos' });
  marcador(L, 's-docs', wt);
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'historia sin mergear');
  const r = correr(L, ['--force']);
  assert.ok(fs.existsSync(misma) && fs.existsSync(nombra), r.out);
});

test('T-2055 UnaCarpeta_CopiaDeUnaCorridaDeOtroRepo_NoVaALaPapelera @ficha-T-2055 — el cierre de una sesión y el cuidador la dejan y dicen por qué', () => {
  const L = lugar();
  const wt = atrasada(L, 'producto-wt-misma', 'feat/turnos');
  corridaEnDocumentos(L, { rama: 'feat/turnos' });
  const r = aLaPapelera(L, wt);
  assert.strictEqual(r.trashed, false);
  assert.match(r.why, /es de una ejecución abierta en documentos-wt/);
  assert.ok(fs.existsSync(wt));
});

test('T-2055 Barrido_CorridaQueNoSePuedeLeer_NoBorra @ficha-T-2055 — sin saber la rama o los hermanos de una corrida abierta no borra ninguna y lo dice', () => {
  const casos = {
    // git on Windows marks `.git` hidden, and a plain write (create-always) of a hidden file is EPERM: truncate in place
    'git no lee su carpeta': (c) => { const f = path.join(c.wt, '.git'); fs.truncateSync(f, 0); fs.writeFileSync(f, 'roto\n', { flag: 'r+' }); },
    'su apertura no dice dónde está': (c, L) => fs.appendFileSync(path.join(stateDir(L.home), 'gates.log'), `${JSON.stringify({ name: 'run-open', sesion: 's-docs', story: '7.2' })}\n`),
  };
  for (const [caso, romper] of Object.entries(casos)) {
    const L = lugar();
    const wt = atrasada(L, 'producto-wt-x', 'feat/x');
    romper(corridaEnDocumentos(L, { rama: 'feat/turnos' }), L);
    const r = correr(L, ['--force']);
    assert.strictEqual(r.rc, 0, r.err);
    assert.ok(fs.existsSync(wt), `${caso}: borró sin saber`);
    assert.match(r.out, /producto-wt-x \(no pude ver si es de una ejecución abierta \(story 7\.2, sesión s-docs\): .+marker\.js clear-session s-docs/, caso);
  }
});

test('T-2055 Barrido_CorridaSinSuCarpeta_SoloProtegeLoQueNombraSuHistoria @ficha-T-2055 — una corrida cuya copia ya no está no apaga el barrido de las demás', () => {
  const L = lugar();
  const nombra = atrasada(L, 'producto-wt-nombra', 'story/7-2-api');
  const ajena = atrasada(L, 'producto-wt-ajena', 'feat/otra');
  fs.rmSync(corridaEnDocumentos(L, { rama: 'feat/turnos' }).wt, { recursive: true });
  const r = correr(L, ['--force']);
  assert.ok(fs.existsSync(nombra), r.out);
  assert.ok(!fs.existsSync(ajena), r.out);
});

test('T-2055 Barrido_MarcadorTerminadoEnUnaCopiaProtegida_NoSeCierra @ficha-T-2055 — la copia queda con su marcador; y la corrida terminada de la propia carpeta no la protege de sí misma', () => {
  const L = lugar();
  const protegida = atrasada(L, 'producto-wt-nombra', 'story/7-2-api');
  const propia = atrasada(L, 'producto-wt-propia', 'story/8-1-api');
  const m = marcador(L, 's-protegida', protegida);
  marcador(L, 's-propia', propia);
  abrirEn(L, propia, 's-propia', '8.1');
  corridaEnDocumentos(L, { rama: 'feat/turnos' });
  // la primera pasada cierra el marcador de la propia y la segunda la borra
  const r = correr(L, ['--force']);
  assert.ok(fs.existsSync(protegida) && fs.existsSync(m), r.out);
  const otra = correr(L, ['--force']);
  assert.ok(fs.existsSync(protegida) && fs.existsSync(m), otra.out);
  assert.ok(!fs.existsSync(propia), otra.out);
});

// ── la máquina se limpia sola: el barrido en cada arranque, de fondo (@story-8.164) ──────────────────────────────────
// El arranque sólo dice lo que dejó la pasada anterior y lanza la suya, desprendida; la pasada sigue desde su cursor,
// con un candado de una sola por máquina, cierra el marcador de una ejecución terminada antes de borrar su carpeta, y
// una vez por semana cuenta las ramas remotas ya entradas.

const saveOk = require(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-ok.js'));
const esperar = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const resultado = (L) => { try { return JSON.parse(fs.readFileSync(path.join(stateDir(L.home), 'worktree-sweep-result.json'), 'utf8')); } catch (_) { return null; } };
const candado = (L) => path.join(stateDir(L.home), 'worktree-sweep.lock');

/** El arranque (el hook sin opciones) y la espera de la pasada que lanzó de fondo. */
function arranque(L, args = [], env = {}) {
  const antes = resultado(L);
  const t0 = Date.now();
  const r = correr(L, args, env);
  const ms = Date.now() - t0;
  const hasta = Date.now() + 60000;
  while (Date.now() < hasta) {
    const ahora = resultado(L);
    if (ahora && (!antes || ahora.at !== antes.at) && !fs.existsSync(candado(L))) break;
    esperar(100);
  }
  return { ...r, ms };
}

/** Un marcador activo de la sesión `sid` con su ejecución en `wt`; `terminada` le da el ok de guardar vigente. */
function marcador(L, sid, wt, { terminada = true, extra = {} } = {}) {
  const dir = path.join(stateDir(L.home), 'active');
  fs.mkdirSync(dir, { recursive: true });
  const m = { storyId: '9.164', storyPath: path.join(wt, 'specs', 's.md'), repoPath: wt, sessionId: sid, startedAt: '2026-11-01T10:00:00.000Z',
    stepsPending: [], stepsCompleted: [], checks: {}, ...(terminada ? { saveOk: { huellas: [saveOk.huella(wt)] } } : {}), ...extra };
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify(m));
  return path.join(dir, `${sid}.json`);
}

test('T4 8.164-CadaArranque_DeFondoConCursor @story-8.164 @ac-4 — el arranque no espera; entre las pasadas se miran todas; una sola pasada viva; el candado muerto se pisa', () => {
  const L = lugar();
  const nombres = ['a', 'b', 'c', 'd', 'e'].map((n) => `producto-wt-${n}`);
  const wts = nombres.map((n, i) => { const w = carpeta(L, n, `feat/${i}`); mergear(L, `feat/${i}`); return w; });
  const primero = arranque(L, ['--max', '2']);
  assert.strictEqual(primero.rc, 0, primero.err);
  assert.strictEqual(primero.out, '', 'el primer arranque no tiene pasada anterior que contar');
  assert.ok(primero.ms < 3000, `el arranque esperó la pasada (${primero.ms} ms)`);
  assert.strictEqual(wts.filter((w) => !fs.existsSync(w)).length, 2, 'la primera pasada mira dos');
  const segundo = arranque(L, ['--max', '2']);
  assert.match(segundo.out, /borré 2 ya mergeada\(s\)/, 'el arranque dice lo que dejó la pasada anterior');
  arranque(L, ['--max', '2']);
  assert.ok(wts.every((w) => !fs.existsSync(w)), 'entre las tres pasadas se miraron todas');
  // una pasada viva tiene el candado: la segunda sale sin hacer nada
  const otra = carpeta(L, 'producto-wt-f', 'feat/f');
  mergear(L, 'feat/f');
  fs.mkdirSync(path.dirname(candado(L)), { recursive: true });
  fs.writeFileSync(candado(L), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const ocupada = correr(L, ['--pass']);
  assert.strictEqual(ocupada.rc, 0, ocupada.err);
  assert.ok(fs.existsSync(otra), 'corrió con otra pasada viva');
  // el candado de un proceso muerto se pisa
  const muerto = String(deadPid());
  fs.writeFileSync(candado(L), JSON.stringify({ pid: Number(muerto), at: new Date().toISOString() }));
  const pisa = correr(L, ['--pass']);
  assert.strictEqual(pisa.rc, 0, pisa.err);
  assert.ok(!fs.existsSync(otra), 'el candado de un proceso muerto la frenó');
  assert.ok(!fs.existsSync(candado(L)), 'la pasada no soltó el candado');
});

test('T18 8.164-HorasDesdeElPerfil @story-8.164 @ac-4 — las horas de quietud salen de maintenance.worktree_idle_hours; la variable las pisa', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-quieta', 'feat/quieta');
  mergear(L, 'feat/quieta');
  // quieta hace 5 horas: su índice, su HEAD, su historial y la carpeta
  const hace5 = (Date.now() - 5 * 3600 * 1000) / 1000;
  const gitDir = git(wt, 'rev-parse', '--path-format=absolute', '--git-dir');
  for (const f of [wt, path.join(gitDir, 'index'), path.join(gitDir, 'HEAD'), path.join(gitDir, 'logs', 'HEAD')]) fs.utimesSync(f, hace5, hace5);
  const perfil = path.join(L.base, 'team-profile.json');
  fs.writeFileSync(perfil, JSON.stringify({ maintenance: { worktree_idle_hours: 6 } }));
  const conPerfil = correr(L, ['--pass'], { TYCON_PROFILE: perfil, TYCON_WORKTREE_SWEEP_IDLE_HOURS: '' });
  assert.strictEqual(conPerfil.rc, 0, conPerfil.err);
  assert.ok(fs.existsSync(wt), 'con 6 horas en el perfil, una carpeta quieta hace 5 se borró');
  const conVariable = correr(L, ['--pass'], { TYCON_PROFILE: perfil, TYCON_WORKTREE_SWEEP_IDLE_HOURS: '4' });
  assert.strictEqual(conVariable.rc, 0, conVariable.err);
  assert.ok(!fs.existsSync(wt), 'la variable de la máquina no pisó al perfil');
});

test('T5 8.164-CierraElMarcador @story-8.164 @ac-5 — sólo la ejecución terminada: cierra su marcador y borra; las demás quedan y se nombran con sus sesiones', () => {
  const L = lugar();
  const casos = ['terminada', 'pasos', 'sin-ok', 'estacionada', 'dos', 'firma', 'viva'];
  const wt = {};
  for (const c of casos) { wt[c] = carpeta(L, `producto-wt-${c}`, `feat/${c}`); mergear(L, `feat/${c}`); }
  const m = marcador(L, 's-terminada', wt.terminada);
  marcador(L, 's-pasos', wt.pasos, { extra: { stepsPending: ['implement', 'run-tests', 'prepare-commit'] } });
  marcador(L, 's-sin-ok', wt['sin-ok'], { terminada: false });
  marcador(L, 's-estacionada', wt.estacionada);
  fs.mkdirSync(path.join(stateDir(L.home), 'parked'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(L.home), 'parked', 's-estacionada.json'), JSON.stringify({ story: '9.164', kind: 'queue', at: '2026-11-02T10:00:00.000Z', by: 'x' }));
  marcador(L, 's-dos-a', wt.dos);
  marcador(L, 's-dos-b', wt.dos);
  marcador(L, 's-firma', wt.firma);
  fs.mkdirSync(path.join(stateDir(L.home), 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(L.home), 'coordination', 'signatures.json'),
    JSON.stringify([{ tipo: 'firma', id: 'f1', key: 'k1', firma: 'save', sesion: 'coord', destino: 'otra', comando: 'x', cwd: path.join(wt.firma, 'specs'), title: 't', at: Date.now() }]));
  const sesiones = path.join(L.home, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: 's-viva', pid: process.pid, cwd: path.join(wt.viva, 'docs'), name: 'Viva' }));
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(!fs.existsSync(wt.terminada), `la terminada no se borró\n${r.out}`);
  assert.ok(!fs.existsSync(m), 'su marcador no se cerró');
  for (const c of casos.slice(1)) assert.ok(fs.existsSync(wt[c]), `borró la carpeta «${c}»\n${r.out}`);
  assert.match(r.out, /producto-wt-pasos \([^)]*s-pasos/, r.out);
  assert.match(r.out, /producto-wt-sin-ok \([^)]*s-sin-ok/, r.out);
  assert.match(r.out, /producto-wt-estacionada \([^)]*s-estacionada/, r.out);
  assert.match(r.out, /producto-wt-dos \([^)]*s-dos-a[^)]*s-dos-b/, r.out);
  assert.match(r.out, /producto-wt-firma \([^)]*firma pendiente/, r.out);
  assert.match(r.out, /producto-wt-viva \([^)]*sesión viva[^)]*Viva/, r.out);
  // un marcador que no se puede leer: esa pasada no borra ninguna
  const L2 = lugar();
  const otra = carpeta(L2, 'producto-wt-otra', 'feat/otra');
  mergear(L2, 'feat/otra');
  fs.mkdirSync(path.join(stateDir(L2.home), 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(L2.home), 'active', 's-rota.json'), '{ roto');
  const r2 = correr(L2, ['--force']);
  assert.ok(fs.existsSync(otra), 'borró sin poder leer un marcador');
  assert.match(r2.out, /producto-wt-otra \([^)]*no pude leer el marcador s-rota/, r2.out);
});

// 🔴 Falla con: la carpeta entrada que sólo guarda evidencia ignorada en .advisors quedaba en el disco para siempre (T-1905:
// 61 carpetas así en la MacBook, y la oficina las recorría con git). Ahora va a la Papelera, con su evidencia.
test('T6 8.164-ConCambios_NuncaSeBorra @story-8.164 @ac-6 @ficha-T-1905 — sin seguimiento: queda y el aviso la nombra una vez por día; con evidencia ignorada: va a la Papelera con su evidencia', () => {
  const L = lugar();
  const suelta = carpeta(L, 'producto-wt-suelta', 'feat/suelta');
  const evidencia = carpeta(L, 'producto-wt-evidencia', 'feat/evidencia');
  mergear(L, 'feat/suelta');
  mergear(L, 'feat/evidencia');
  fs.writeFileSync(path.join(suelta, 'nuevo.txt'), 'x\n');
  fs.appendFileSync(path.join(L.repo, '.git', 'info', 'exclude'), '.advisors/\n');
  fs.mkdirSync(path.join(evidencia, '.advisors', 'dod-runtime'), { recursive: true });
  fs.writeFileSync(path.join(evidencia, '.advisors', 'dod-runtime', 'x.md'), 'evidencia\n');
  fs.writeFileSync(path.join(evidencia, '.advisors', 'dod-runtime', 'y.md'), 'evidencia\n');
  arranque(L);
  const primero = arranque(L);
  assert.ok(fs.existsSync(suelta), 'borró una carpeta con trabajo');
  assert.match(primero.out, /producto-wt-suelta \(tiene 1 archivo\(s\) con cambios\)/, primero.out);
  assert.ok(!fs.existsSync(evidencia), `la carpeta entrada con sólo evidencia ignorada quedó en el disco\n${primero.out}`);
  const guardada = path.join(papelera(L), 'producto-wt-evidencia');
  assert.ok(fs.existsSync(path.join(guardada, '.advisors', 'dod-runtime', 'x.md')), 'la evidencia no está en la Papelera: se perdió');
  assert.match(primero.out, /a la Papelera 1 ya mergeada\(s\) con archivos que git no guarda \(producto-wt-evidencia\)/, primero.out);
  assert.ok(!git(L.repo, 'worktree', 'list').includes('producto-wt-evidencia'), 'el repo sigue anotando la carpeta que se fue a la Papelera');
  assert.ok(!ramas(L).includes('feat/evidencia'), 'la rama ya entrada no se soltó');
  assert.ok(fs.existsSync(path.join(stateDir(L.home), 'worktree-sweep-notice-last')), 'no anotó el día del aviso');
  const segundo = arranque(L);
  assert.doesNotMatch(segundo.out, /producto-wt-suelta|producto-wt-evidencia/, 'el mismo día las volvió a nombrar');
});

test('T7 8.164-PuestoFijo_NoSeToca @story-8.164 @ac-7 — un puesto bloqueado, limpio y entrado, con un marcador terminado: queda, y su marcador también', () => {
  const L = lugar();
  const puesto = carpeta(L, 'producto--slot-1', 'feat/puesto');
  mergear(L, 'feat/puesto');
  git(L.repo, 'worktree', 'lock', puesto);
  const m = marcador(L, 's-puesto', puesto);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(puesto), 'borró un puesto fijo');
  assert.ok(fs.existsSync(m), 'cerró el marcador de un puesto fijo');
});

test('T17 8.164-ConteoSemanal_DeRamas @story-8.164 @ac-17 — una vez por semana cuenta las ramas remotas ya entradas, después de traerlas con fetch --prune', () => {
  const L = lugar();
  for (const rama of ['feat/x', 'feat/y', 'feat/z']) {
    git(L.repo, 'branch', rama, 'HEAD');
    git(L.repo, 'push', '-q', 'origin', rama);
  }
  git(L.repo, 'fetch', '-q', 'origin');
  // el servidor ya borró feat/z: el clon todavía la ve
  git(path.join(L.base, 'producto.git'), 'branch', '-D', 'feat/z');
  arranque(L);
  const primero = arranque(L);
  assert.match(primero.out, /2 rama\(s\) remota\(s\) ya entrada\(s\) a main/, primero.out);
  assert.match(primero.out, /push origin --delete/, 'no da el comando para borrarlas');
  assert.ok(!git(L.repo, 'branch', '-r').includes('origin/feat/z'), 'contó sin traer las ramas del servidor');
  const segundo = arranque(L);
  assert.doesNotMatch(segundo.out, /rama\(s\) remota/, 'la misma semana volvió a contar');
  const sello = path.join(stateDir(L.home), 'branch-count-last');
  const hace8 = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
  fs.utimesSync(sello, hace8, hace8);
  arranque(L);
  const semana = arranque(L);
  assert.match(semana.out, /2 rama\(s\) remota\(s\) ya entrada\(s\) a main/, 'la semana siguiente no volvió a contar');
});

// ── lo que encontró el pase adversarial: rutas por otro nombre, marcadores raros, el candado y la prueba sin borrar ──

test('T5b 8.164-OtroNombreDeLaMismaRuta_NoBorra @story-8.164 @ac-5 — la sesión viva o el marcador por un enlace o con otras mayúsculas protegen igual', () => {
  const L = lugar();
  const viva = carpeta(L, 'producto-wt-viva', 'feat/viva');
  const abierta = carpeta(L, 'producto-wt-abierta', 'feat/abierta');
  mergear(L, 'feat/viva');
  mergear(L, 'feat/abierta');
  const enlace = path.join(L.base, 'enlace-a-repos');
  fs.symlinkSync(L.root, enlace);
  const sesiones = path.join(L.home, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: 's-viva', pid: process.pid, cwd: path.join(enlace, 'producto-wt-viva') }));
  marcador(L, 's-abierta', path.join(enlace, 'producto-wt-abierta'), { extra: { stepsPending: ['implement', 'run-tests', 'prepare-commit'] } });
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(viva), `borró la carpeta de una sesión viva nombrada por un enlace\n${r.out}`);
  assert.ok(fs.existsSync(abierta), `borró la carpeta de una ejecución sin terminar nombrada por un enlace\n${r.out}`);
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const L2 = lugar();
    const wt = carpeta(L2, 'producto-wt-mayus', 'feat/mayus');
    mergear(L2, 'feat/mayus');
    const s2 = path.join(L2.home, '.claude', 'sessions');
    fs.mkdirSync(s2, { recursive: true });
    fs.writeFileSync(path.join(s2, '1.json'), JSON.stringify({ sessionId: 's-m', pid: process.pid, cwd: path.join(L2.root, 'Producto-WT-Mayus') }));
    correr(L2, ['--force']);
    assert.ok(fs.existsSync(wt), 'borró la carpeta de una sesión viva nombrada con otras mayúsculas');
  }
});

test('T5c 8.164-MarcadorConTiposRaros_NoTrabaLaPasada @story-8.164 @ac-5 — un marcador con una ruta que no es texto deja su carpeta y la pasada sigue', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  fs.mkdirSync(path.join(stateDir(L.home), 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(L.home), 'active', 's-rara.json'), JSON.stringify({ storyId: '9.1', repoPath: 123, storyPath: { x: 1 } }));
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  const res = resultado(L);
  assert.ok(res, 'la pasada no dejó resultado');
  assert.ok(!fs.existsSync(wt) || res.kept.some((k) => k.name === 'producto-wt-a'), 'la carpeta ni se borró ni se nombró: la pasada se cortó');
});

test('T4b 8.164-CandadoQueEsCarpeta_SePisa @story-8.164 @ac-4 — un candado que no es un archivo no frena las pasadas para siempre', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  fs.mkdirSync(candado(L), { recursive: true });
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(!fs.existsSync(wt), 'un candado que es carpeta frenó la pasada');
});

test('T4c 8.164-PasadaDeFondoEnPrueba_NoBorra @story-8.164 @ac-4 — con --dry-run, también --pass prueba sin borrar', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-a', 'feat/a');
  mergear(L, 'feat/a');
  const r = correr(L, ['--pass', '--dry-run']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(wt), '--pass --dry-run borró');
});

test('T4d 8.164-DosPasadasSinMostrar_SeSuman @story-8.164 @ac-4 — lo que borró una pasada que nadie mostró se suma a la siguiente', () => {
  const L = lugar();
  const wts = ['a', 'b'].map((n) => { const w = carpeta(L, `producto-wt-${n}`, `feat/${n}`); mergear(L, `feat/${n}`); return w; });
  correr(L, ['--pass', '--max', '1']);
  correr(L, ['--pass', '--max', '1']);
  assert.ok(wts.every((w) => !fs.existsSync(w)));
  const r = arranque(L);
  assert.match(r.out, /borré 2 ya mergeada\(s\)/, r.out);
});

test('T5d 8.164-MarcadorDeSesionViva_NoSeCierra @story-8.164 @ac-5 — una sesión viva que arrancó en otra carpeta y entró a ésta: su marcador terminado no se cierra y la carpeta queda', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-entro', 'feat/entro');
  mergear(L, 'feat/entro');
  const m = marcador(L, 's-entro', wt);
  const sesiones = path.join(L.home, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: 's-entro', pid: process.pid, cwd: L.base }));
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(wt), `borró la carpeta de una sesión viva\n${r.out}`);
  assert.ok(fs.existsSync(m), 'cerró el marcador de una sesión viva');
  assert.match(r.out, /producto-wt-entro \([^)]*sesión viva[^)]*s-entro/, r.out);
});

test('T5e 8.164-EjecucionAbiertaDeOtra_NoCierraElMarcador @story-8.164 @ac-5 — con una ejecución abierta de otra sesión adentro, el marcador terminado no se cierra', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-compartida', 'feat/compartida');
  mergear(L, 'feat/compartida');
  const m = marcador(L, 's-terminada', wt);
  abrirEn(L, wt, 's-otra', '9.3');
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(wt), r.out);
  assert.ok(fs.existsSync(m), 'cerró el marcador aunque la carpeta no se podía borrar');
  assert.match(r.out, /producto-wt-compartida \(tiene una ejecución abierta \(story 9\.3, sesión s-otra\)\)/, r.out);
});

test('T5f 8.164-SesionVivaSinCarpeta_NoBorra @story-8.164 @ac-5 — una sesión viva cuyo archivo no dice su carpeta no deja borrar ninguna', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-dudosa', 'feat/dudosa');
  mergear(L, 'feat/dudosa');
  const sesiones = path.join(L.home, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: 's-rara', pid: process.pid, cwd: 7 }));
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(wt), `borró sin saber dónde trabaja una sesión viva\n${r.out}`);
  assert.match(r.out, /producto-wt-dudosa \([^)]*no dice su carpeta/, r.out);
});

test('T6b 8.164-IgnoradosQueSePierden_Quedan @story-8.164 @ac-6 @ficha-T-1905 — lo que git ignora y no se vuelve a armar manda la carpeta a la Papelera; las dependencias se borran', () => {
  const L = lugar();
  const notas = carpeta(L, 'producto-wt-notas', 'feat/notas');
  const deps = carpeta(L, 'producto-wt-deps', 'feat/deps');
  mergear(L, 'feat/notas');
  mergear(L, 'feat/deps');
  fs.appendFileSync(path.join(L.repo, '.git', 'info', 'exclude'), 'scratchpad/\nnode_modules/\n.env.local\n');
  fs.mkdirSync(path.join(notas, 'scratchpad'), { recursive: true });
  fs.writeFileSync(path.join(notas, 'scratchpad', 'notas.md'), 'lo que no está en git\n');
  fs.writeFileSync(path.join(notas, '.env.local'), 'CLAVE=x\n');
  fs.mkdirSync(path.join(deps, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(deps, 'node_modules', 'x', 'index.js'), '\n');
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(!fs.existsSync(notas), `la carpeta entrada con notas que git ignora quedó en el disco\n${r.out}`);
  assert.strictEqual(fs.readFileSync(path.join(papelera(L), 'producto-wt-notas', '.env.local'), 'utf8'), 'CLAVE=x\n', 'el .env no llegó entero a la Papelera');
  assert.ok(fs.existsSync(path.join(papelera(L), 'producto-wt-notas', 'scratchpad', 'notas.md')), 'las notas no llegaron a la Papelera');
  assert.ok(!fs.existsSync(deps), `node_modules se vuelve a armar: la carpeta tenía que borrarse\n${r.out}`);
  assert.ok(!fs.existsSync(path.join(papelera(L), 'producto-wt-deps')), 'la que se podía borrar fue a la Papelera: la llena de más');
});

// La ficha de fondo de una sesión como la deja Claude Code (`<claude>/jobs/<id>/state.json`).
function ficha(L, id, { state = 'stopped', cwd, name = id, horas = 1 }) {
  const dir = path.join(L.home, '.claude', 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - horas * 3600000).toISOString();
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ state, template: 'bg', name, cwd, respawnFlags: ['-n', name], createdAt: at, updatedAt: at }));
}

// 🔴 Falla con (T-1380): el barrido protegía sólo la carpeta de una sesión VIVA. Una parada (stop, o la que cerró Claude
// Code) no deja archivo de sesión, y su copia se borraba aunque la coordinadora la ofreciera para relaunch --id.
test('T-1380 Barrido_SesionParada_NoBorraSuCopia — la copia de una parada o retirada por Claude Code que se puede retomar queda; la de una parada hace días o en marcha sin sesión, no', () => {
  const L = lugar();
  const parada = carpeta(L, 'producto-wt-parada', 'wt/parada');
  const vieja = carpeta(L, 'producto-wt-vieja', 'wt/vieja');
  const hecha = carpeta(L, 'producto-wt-hecha', 'wt/hecha');
  for (const r of ['wt/parada', 'wt/vieja', 'wt/hecha']) mergear(L, r);
  ficha(L, 'aaaa0001', { cwd: parada, name: 'Parada' });
  ficha(L, 'aaaa0002', { cwd: vieja, name: 'Vieja', horas: 24 * 30 });
  ficha(L, 'aaaa0003', { cwd: hecha, name: 'Hecha', state: 'done', horas: 24 * 30 });
  // la que retiró Claude Code por quieta queda `done`: se retoma igual
  const retirada = carpeta(L, 'producto-wt-retirada', 'wt/retirada');
  mergear(L, 'wt/retirada');
  ficha(L, 'aaaa0005', { cwd: retirada, name: 'Retirada', state: 'done' });
  // una ficha rota no frena el barrido de las demás
  fs.mkdirSync(path.join(L.home, '.claude', 'jobs', 'aaaa0004'), { recursive: true });
  fs.writeFileSync(path.join(L.home, '.claude', 'jobs', 'aaaa0004', 'state.json'), '{ roto');
  const r = correr(L, ['--force']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fs.existsSync(parada), `borró la copia de una sesión parada que se puede retomar\n${r.out}`);
  assert.match(r.out, /producto-wt-parada \([^)]*sesión parada[^)]*Parada[^)]*aaaa0001/, r.out);
  assert.ok(ramas(L).includes('wt/parada'), 'borró la rama de la parada');
  assert.ok(!fs.existsSync(vieja), `la parada hace un mes no se retoma: su copia tenía que borrarse\n${r.out}`);
  assert.ok(!fs.existsSync(hecha), `la retirada hace un mes no se retoma: su copia tenía que borrarse\n${r.out}`);
  assert.ok(fs.existsSync(retirada), `borró la copia de una sesión que retiró Claude Code\n${r.out}`);
});

// ── T-2176: las referencias origin/* de ramas que el servidor ya no tiene se sacan en la pasada semanal ──
// En una máquina quedaron 2.580 referencias contra 168 ramas del servidor, y `git remote prune` fallaba entero en macOS
// con dos ramas que sólo difieren en una mayúscula.

const remotas = (L) => git(L.repo, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin').split('\n').filter(Boolean);
const listasDir = (L) => path.join(stateDir(L.home), 'remote-refs-pruned');
const listas = (L) => { try { return fs.readdirSync(listasDir(L)).map((f) => path.join(listasDir(L), f)); } catch (_) { return []; } };
const selloSemanal = (L) => path.join(stateDir(L.home), 'branch-count-last');

/** Sube cada rama al servidor y la trae; con `borrar`, el servidor después la borra (el clon todavía la ve). */
function ramasEnServidor(L, subir, borrar = []) {
  for (const rama of subir) git(L.repo, 'push', '-q', 'origin', `HEAD:refs/heads/${rama}`);
  git(L.repo, 'fetch', '-q', 'origin');
  for (const rama of borrar) git(path.join(L.base, 'producto.git'), 'update-ref', '-d', `refs/heads/${rama}`);
}

/**
 * El par de mayúsculas como queda en una Mac: la vieja en minúscula en packed-refs y la viva en mayúscula como archivo
 * suelto, con el mismo commit (en el disco de macOS sacar la vieja suelta se llevaba la viva); y un par entero de viejas,
 * que en una misma tanda se trababa.
 */
function parDeMayusculas(L) {
  // wt/Vieja7 nunca está en el servidor: si se trajera, su archivo suelto y el de wt/vieja7 serían uno solo en macOS
  ramasEnServidor(L, ['wt/Fila159']);
  const sha = git(L.repo, 'rev-parse', 'HEAD');
  git(L.repo, 'update-ref', '-d', 'refs/remotes/origin/wt/Fila159');
  git(L.repo, 'update-ref', 'refs/remotes/origin/wt/fila159', sha);
  git(L.repo, 'update-ref', 'refs/remotes/origin/wt/vieja7', sha);
  git(L.repo, 'pack-refs', '--all');
  git(L.repo, 'fetch', '-q', 'origin');
  git(L.repo, 'update-ref', 'refs/remotes/origin/wt/Vieja7', sha);
  assert.deepStrictEqual(remotas(L).sort(), ['HEAD', 'main', 'wt/Fila159', 'wt/Vieja7', 'wt/fila159', 'wt/vieja7']);
  return sha;
}

test('T-2176 Ramas_LasQueElServidorYaNoTiene_SeSacan', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/viva', 'feat/vieja', 'wt/otra-vieja'], ['feat/vieja', 'wt/otra-vieja']);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L).sort(), ['HEAD', 'feat/viva', 'main'], 'no sacó las que el servidor ya no tiene, o sacó de más');
  assert.strictEqual(resultado(L).branches.pruned, 2, JSON.stringify(resultado(L).branches));
  assert.ok(fs.existsSync(selloSemanal(L)), 'no selló la semana');
});

test('T-2176 Ramas_LaVivaLaQueSigueUnaRamaLocalYLaDeUnaCopia_NoSeTocan', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/viva', 'feat/sigue', 'feat/copia', 'feat/suelta'], ['feat/sigue', 'feat/copia', 'feat/suelta']);
  git(L.repo, 'branch', '-q', '--track', 'feat/sigue', 'origin/feat/sigue');
  git(L.repo, 'worktree', 'add', '-q', '-b', 'feat/copia', path.join(L.root, 'producto-wt-copia'), 'origin/main');
  git(L.repo, 'branch', '-q', 'feat/local', 'HEAD');
  const locales = ramas(L).sort();
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L).sort(), ['HEAD', 'feat/copia', 'feat/sigue', 'feat/viva', 'main'], 'tocó una que no debía, o dejó la suelta');
  assert.deepStrictEqual(ramas(L).sort(), locales, 'tocó una rama local');
});

test('T-2176 Ramas_DosQueSoloDifierenEnUnaMayuscula_AndaIgual', () => {
  const L = lugar();
  const sha = parDeMayusculas(L);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L).sort(), ['HEAD', 'main', 'wt/Fila159'], JSON.stringify(resultado(L).branches));
  assert.strictEqual(git(L.repo, 'rev-parse', 'refs/remotes/origin/wt/Fila159'), sha, 'la viva cambió');
  assert.deepStrictEqual(resultado(L).branches.pruneErrors, []);
});

test('T-2176 Ramas_OtraSesionTieneElCandado_NoSacaNadaYQuedaParaLaVueltaSiguiente', () => {
  const L = lugar();
  parDeMayusculas(L);
  const candadoGit = path.join(L.repo, '.git', 'packed-refs.lock');
  fs.writeFileSync(candadoGit, '');
  const antes = remotas(L);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L), antes, 'con el candado de otra sesión sacó referencias');
  assert.deepStrictEqual(resultado(L).branches.pruneErrors, [], 'el candado de otra sesión no es un error');
  assert.ok(!fs.existsSync(selloSemanal(L)), 'selló la semana con la limpieza pendiente');
  fs.rmSync(candadoGit);
  const otra = correr(L, ['--pass']);
  assert.strictEqual(otra.rc, 0, otra.err);
  assert.deepStrictEqual(remotas(L).sort(), ['HEAD', 'main', 'wt/Fila159'], 'la vuelta siguiente no las sacó');
});

test('T-2176 Ramas_SinRed_NoCambiaNada', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/vieja'], ['feat/vieja']);
  fs.renameSync(path.join(L.base, 'producto.git'), path.join(L.base, 'remoto-apagado.git'));
  const antes = remotas(L);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L), antes, 'sin red sacó referencias');
  assert.deepStrictEqual(listas(L), [], 'sin red guardó una lista');
  assert.ok(!fs.existsSync(selloSemanal(L)), 'sin red selló la semana');
});

test('T-2176 Ramas_SinPoderEscribirLaLista_NoSacaNadaYLoAnota', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/vieja'], ['feat/vieja']);
  fs.mkdirSync(stateDir(L.home), { recursive: true });
  fs.writeFileSync(listasDir(L), 'un archivo donde va la carpeta\n');
  const antes = remotas(L);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(remotas(L), antes, 'sacó referencias sin la lista escrita');
  assert.match(resultado(L).branches.pruneErrors.join(' '), /producto: no pude guardar la lista/);
});

test('T-2176 Ramas_LaListaQuedaGuardada_YLasDeMasDe30DiasSeBorran', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/vieja'], ['feat/vieja']);
  const sha = git(L.repo, 'rev-parse', 'refs/remotes/origin/feat/vieja');
  fs.mkdirSync(listasDir(L), { recursive: true });
  const fechar = (nombre, dias) => { const f = path.join(listasDir(L), nombre); fs.writeFileSync(f, 'x\n'); const t = (Date.now() - dias * 24 * 3600 * 1000) / 1000; fs.utimesSync(f, t, t); return f; };
  const vieja = fechar('vieja.txt', 31);
  const reciente = fechar('reciente.txt', 10);
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(!fs.existsSync(vieja), 'no borró la lista de hace más de 30 días');
  assert.ok(fs.existsSync(reciente), 'borró una lista de hace 10 días');
  const nueva = listas(L).filter((f) => f !== reciente);
  assert.strictEqual(nueva.length, 1, nueva.join(', '));
  assert.match(path.basename(nueva[0]), /^\d{4}-\d{2}-\d{2}T.*-producto-[0-9a-f]{8}\.txt$/);
  const renglones = fs.readFileSync(nueva[0], 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepStrictEqual(renglones, [`${sha} feat/vieja`]);
});

test('T-2176 Ramas_DosReposConElMismoNombre_CadaUnoGuardaSuLista', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/vieja-uno'], ['feat/vieja-uno']);
  // otro repo que también se llama producto, en otra carpeta de la raíz de repos, con su propio servidor
  const bare = path.join(L.base, 'otro-remoto.git');
  git(L.base, 'init', '-q', '--bare', '-b', 'main', bare);
  const otro = path.join(L.root, 'otra-carpeta', 'producto');
  git(L.base, 'clone', '-q', bare, otro);
  git(otro, 'commit', '-q', '--allow-empty', '-m', 'primero');
  git(otro, 'push', '-q', 'origin', 'HEAD:main', 'HEAD:refs/heads/feat/vieja-dos');
  git(otro, 'fetch', '-q', 'origin');
  git(bare, 'update-ref', '-d', 'refs/heads/feat/vieja-dos');
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  const textos = listas(L).map((f) => fs.readFileSync(f, 'utf8')).sort();
  assert.strictEqual(textos.length, 2, `una lista pisó a la otra\n${textos.join('\n')}`);
  assert.match(textos.join('\n'), / feat\/vieja-uno\n/);
  assert.match(textos.join('\n'), / feat\/vieja-dos\n/);
});

test('T-2176 Ramas_ElConteoSemanal_NoCuentaLaQueElServidorYaBorro', () => {
  const L = lugar();
  ramasEnServidor(L, ['feat/x', 'feat/sigue'], ['feat/sigue']);
  git(L.repo, 'branch', '-q', '--track', 'feat/sigue', 'origin/feat/sigue');
  const r = correr(L, ['--pass']);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(remotas(L).includes('feat/sigue'), 'sacó la que sigue una rama local');
  assert.strictEqual(resultado(L).branches.total, 1, 'contó como «el servidor no borró» una que el servidor ya borró');
});

// ── Una casa de prueba no barre las carpetas de la máquina ─────────────────────────────────────────────────────────

const { accountHome } = require(path.join(REPO, 'scripts', 'lib', 'sandbox-home.js'));
const sinCuenta = () => (accountHome() ? false : 'el sistema no dice la carpeta de la cuenta');

// 🔴 Falla con: un laboratorio que simulaba el arranque con otra HOME barría las carpetas de trabajo de la máquina.
test('T-CASA-1 CasaDePrueba_NoBarre — con una HOME que no es la de la cuenta, ni el arranque ni la pasada de fondo tocan una carpeta ya mergeada', { skip: sinCuenta() }, () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-casa', 'feat/casa');
  mergear(L, 'feat/casa');
  const pasada = correr(L, ['--pass'], {}, L.base, { cuenta: false });
  assert.strictEqual(pasada.rc, 0, pasada.err);
  assert.ok(fs.existsSync(wt), 'la pasada de fondo barrió desde una casa de prueba');
  const inicio = correr(L, [], {}, L.base, { cuenta: false });
  assert.strictEqual(inicio.rc, 0, inicio.err);
  assert.strictEqual(inicio.out, '');
  // el arranque no lanza la pasada: tras un rato sigue sin resultado, sin candado y con la carpeta en su lugar
  for (let i = 0; i < 30 && !resultado(L); i++) esperar(100);
  assert.strictEqual(resultado(L), null, 'el arranque lanzó una pasada desde una casa de prueba');
  assert.ok(!fs.existsSync(candado(L)));
  assert.ok(fs.existsSync(wt));
  assert.ok(ramas(L).includes('feat/casa'), 'borró la rama');
});

test('T-CASA-2 CasaDeLaCuenta_BarreComoSiempre — con la HOME de la cuenta, la misma carpeta mergeada se borra', { skip: sinCuenta() }, () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-cuenta', 'feat/cuenta');
  mergear(L, 'feat/cuenta');
  const r = arranque(L);
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(resultado(L), 'el arranque no lanzó la pasada');
  assert.ok(!fs.existsSync(wt), 'con la casa de la cuenta no barrió');
  assert.ok(!ramas(L).includes('feat/cuenta'));
});

// ── Una sola carpeta, al cerrar su sesión o al entrar su pedido (T-1905) ───────────────────────────────────────────

/** trashIfEntered con la casa de prueba y git apuntado a su HOME de git, como en el resto de los casos. */
function aLaPapelera(L, dir, opts = {}) {
  const prev = { HOME: process.env.HOME, SWEEP: process.env.TYCON_WORKTREE_SWEEP };
  process.env.HOME = path.join(tmp, 'git-home');
  delete process.env.TYCON_WORKTREE_SWEEP;
  try { return trashIfEntered(dir, { home: L.home, cwd: L.base, ...opts }); } finally {
    for (const [k, v] of [['HOME', prev.HOME], ['TYCON_WORKTREE_SWEEP', prev.SWEEP]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
/** La Papelera que usa este mismo proceso, con su ambiente: adonde manda trashIfEntered. */
const papeleraDelProceso = (L) => trashDir({ home: L.home, stateDir: stateDir(L.home) }).files;

// 🔴 Falla con: cerrar una sesión dejaba su carpeta en el disco aunque su trabajo hubiera entrado (T-1905).
test('T-1905 UnaCarpeta_EntradaYLimpia_VaALaPapelera @ficha-T-1905 — recién usada y entrada: va a la Papelera con lo que git ignora, el repo la olvida y su rama se suelta', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-sesion', 'wt/sesion');
  git(wt, 'push', '-q', 'origin', 'wt/sesion');
  mergear(L, 'wt/sesion');
  fs.appendFileSync(path.join(L.repo, '.git', 'info', 'exclude'), '.advisors/\n');
  fs.mkdirSync(path.join(wt, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.advisors', 'evidencia.md'), 'e\n');
  const r = aLaPapelera(L, wt);
  assert.strictEqual(r.trashed, true, JSON.stringify(r));
  assert.ok(!fs.existsSync(wt), 'la carpeta sigue en su lugar');
  assert.ok(fs.existsSync(path.join(r.dest, '.advisors', 'evidencia.md')), 'la evidencia no llegó a la Papelera');
  assert.ok(r.dest.startsWith(papeleraDelProceso(L)), `fue a otro lado: ${r.dest}`);
  assert.ok(!git(L.repo, 'worktree', 'list').includes('producto-wt-sesion'), 'el repo sigue anotando la carpeta');
  assert.ok(!ramas(L).includes('wt/sesion'), 'la rama ya entrada no se soltó');
});

// 🔴 Falla con: `git worktree prune` después de mover (de todo el repo: olvidaba también la carpeta de un disco desmontado,
// y la de la Papelera ya no se podía volver a enganchar).
test('T-1905 UnaCarpeta_SuRegistroViajaConElla_YLasOtrasNoSeOlvidan @ficha-T-1905 — devolverla la deja andando; la de un disco que no está sigue anotada', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-vuelve', 'wt/vuelve');
  const ausente = carpeta(L, 'producto-wt-ausente', 'wt/ausente');
  git(wt, 'push', '-q', 'origin', 'wt/vuelve');
  mergear(L, 'wt/vuelve');
  // la otra carpeta, en un disco desmontado: no está, pero el repo la sigue anotando
  const lejos = `${ausente}-desmontada`;
  fs.renameSync(ausente, lejos);
  const r = aLaPapelera(L, wt);
  assert.strictEqual(r.trashed, true, JSON.stringify(r));
  assert.ok(fs.existsSync(path.join(r.dest, '.git-worktree-entry')), 'su registro no viajó con ella');
  const lista = git(L.repo, 'worktree', 'list', '--porcelain');
  assert.ok(!lista.includes('producto-wt-vuelve'), 'el repo sigue anotando la que fue a la Papelera');
  assert.ok(lista.includes('producto-wt-ausente'), 'el repo olvidó la carpeta del disco desmontado');
  // devolver las dos cosas a su lugar la deja como estaba
  fs.renameSync(r.dest, wt);
  fs.renameSync(path.join(wt, '.git-worktree-entry'), path.join(L.repo, '.git', 'worktrees', path.basename(wt)));
  assert.ok(git(L.repo, 'worktree', 'list').includes('producto-wt-vuelve'), 'devuelta, el repo no la reconoce');
  // git escribe las rutas con `/`, también en Windows
  assert.ok(git(wt, 'rev-parse', '--git-dir').includes('.git/worktrees'), 'devuelta, git no anda en ella');
  fs.renameSync(lejos, ausente);
});

// 🔴 Falla con: un puesto fijo sin `git worktree lock` (`<principal>--slot-<n>`) se iba a la Papelera al cerrar la
// sesión que lo usó, y la próxima que lo tomaba no lo encontraba.
test('T-1905 UnaCarpeta_PuestoFijoSinBloquear_Queda @ficha-T-1905 — su rama entró, pero el puesto se reusa: no se mueve', () => {
  const L = lugar();
  const puesto = carpeta(L, 'producto--slot-2', 'wt/puesto');
  git(puesto, 'push', '-q', 'origin', 'wt/puesto');
  mergear(L, 'wt/puesto');
  const r = aLaPapelera(L, puesto);
  assert.strictEqual(r.trashed, false, JSON.stringify(r));
  assert.ok(fs.existsSync(puesto), 'el puesto se fue a la Papelera');
});

test('T-1905 UnaCarpeta_ConSubmodulos_Queda @ficha-T-1905 — sus commits viven en el registro de git: no se mueve a medias', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-sub', 'wt/sub');
  git(wt, 'push', '-q', 'origin', 'wt/sub');
  mergear(L, 'wt/sub');
  fs.appendFileSync(path.join(L.repo, '.git', 'info', 'exclude'), '.gitmodules\n');
  fs.writeFileSync(path.join(wt, '.gitmodules'), '[submodule "x"]\n');
  const r = aLaPapelera(L, wt);
  assert.strictEqual(r.trashed, false, JSON.stringify(r));
  assert.match(r.why, /submódulos/);
  assert.ok(fs.existsSync(wt));
});

test('T-1905 UnaCarpeta_ConTrabajoSinEntrar_Queda @ficha-T-1905 — con commits fuera de main, o con cambios sin guardar: queda y dice por qué', () => {
  const L = lugar();
  const sinEntrar = carpeta(L, 'producto-wt-sin-entrar', 'wt/sin-entrar');
  const conCambios = carpeta(L, 'producto-wt-cambios', 'wt/cambios');
  mergear(L, 'wt/cambios');
  fs.writeFileSync(path.join(conCambios, 'a.txt'), 'cambiado\n');
  const a = aLaPapelera(L, sinEntrar);
  assert.strictEqual(a.trashed, false);
  assert.match(a.why, /commits sin mergear a origin\/main/);
  assert.ok(fs.existsSync(sinEntrar));
  const b = aLaPapelera(L, conCambios);
  assert.strictEqual(b.trashed, false);
  assert.match(b.why, /archivo\(s\) con cambios/);
  assert.ok(fs.existsSync(conCambios));
});

test('T-1905 UnaCarpeta_PuestoOPrincipal_NoSeToca @ficha-T-1905 — un puesto fijo (bloqueado) y el checkout principal quedan sin decir nada', () => {
  const L = lugar();
  const puesto = path.join(L.root, 'producto--slot-1');
  git(L.repo, 'worktree', 'add', '-q', '--detach', puesto, 'origin/main');
  git(L.repo, 'worktree', 'lock', puesto);
  const a = aLaPapelera(L, puesto);
  assert.deepStrictEqual(a, { trashed: false });
  assert.ok(fs.existsSync(puesto));
  const b = aLaPapelera(L, L.repo);
  assert.deepStrictEqual(b, { trashed: false });
  assert.ok(fs.existsSync(L.repo));
});

test('T-1905 UnaCarpeta_OtraSesionViva_Queda_LaQueSeCierraNo @ficha-T-1905 — otra sesión viva adentro la deja; la que se está cerrando (salvoSesion) no', () => {
  const L = lugar();
  const wt = carpeta(L, 'producto-wt-viva', 'wt/viva');
  mergear(L, 'wt/viva');
  const sesiones = path.join(L.home, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'sid-viva', name: 'Viva', cwd: wt }));
  const a = aLaPapelera(L, wt);
  assert.strictEqual(a.trashed, false);
  assert.match(a.why, /es la carpeta de una sesión viva: Viva \(sid-viva\)/);
  const b = aLaPapelera(L, wt, { salvoSesion: 'sid-viva' });
  assert.strictEqual(b.trashed, true, JSON.stringify(b));
  assert.ok(!fs.existsSync(wt));
});
