'use strict';
/**
 * `coordination.js open --mode-choice | --proposal`: la elección pendiente que deja la apertura vale sólo para la
 * sesión que se abre. Si el lanzamiento falla, se borra: si no, la tomaría la próxima sesión que entre en esa carpeta.
 *
 * `propose-modes` y esas dos aperturas miran si los modos ya están prendidos en el repo de la tarea, no en el del arnés.
 *
 * stable-data: las fechas de los modos se fijan dentro del proceso; los repos son temporales y sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const ML_FILE = path.join(ROOT, 'scripts', 'lib', 'modes-launch.js');
const ML = require(ML_FILE);
const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const WP = require(path.join(ROOT, 'scripts', 'lib', 'work-priority.js'));
const HARNESS_URL = require(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json')).remotes[0];

const NOW = Date.parse('2026-10-25T14:00:00.000Z');
const SID = 'coord-sid';
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function toy() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coord-mc-')));
  temps.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(stateDir(home), 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), '{}');
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  // la sesión que llama, en bypass, como la deja Claude Code
  const dir = path.join(claudeDir(home), 'projects', root.replace(/[^A-Za-z0-9-]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), `${JSON.stringify({ type: 'user', permissionMode: 'bypassPermissions', message: { content: 'hola' } })}\n`);
  return { root, opts: { home, arnes, now: NOW, env: { TYCON_REPOS_ROOT: repos, CLAUDE_CODE_SESSION_ID: SID } } };
}

// un lanzador de juguete que contesta como se le pide
function launcher(t, behavior = 'ok') {
  const script = path.join(t.root, 'launcher.js');
  fs.writeFileSync(script, `
const b = ${JSON.stringify(behavior)};
if (b === 'untrusted') { process.stderr.write('Error: Workspace not trusted. Open it once to trust it.\\n'); process.exit(1); }
if (b === 'error') { process.stderr.write('boom\\n'); process.exit(4); }
`);
  return { bin: process.execPath, prefix: [script] };
}

// el módulo de los modos, de juguete: prendido, y la apertura deja su pendiente en un archivo
function modos(pend) {
  const escribe = () => { fs.writeFileSync(pend, '{}'); return { ok: true, pendiente: pend }; };
  return { LIVE: true, openRefusal: () => null, openChoice: escribe, openProposal: escribe };
}

// con las fechas de los modos fijadas: las de fábrica vuelven al terminar
const FACTORY = { MODES_FROM_HARNESS: ML.MODES_FROM_HARNESS, MODES_FROM_PRODUCTS: ML.MODES_FROM_PRODUCTS };
const ONLY_HARNESS = { MODES_FROM_HARNESS: '2026-01-01', MODES_FROM_PRODUCTS: null };
const BOTH = { MODES_FROM_HARNESS: '2026-01-01', MODES_FROM_PRODUCTS: '2026-01-05' };
function withDates(dates, fn) {
  Object.assign(ML, dates);
  try { return fn(); } finally { Object.assign(ML, FACTORY); }
}
/** Un repo `name` con ese `origin` y un commit en main: del `origin` sale si es del arnés o un producto. */
function repo(t, name, url) {
  const dir = path.join(t.root, name);
  fs.mkdirSync(dir);
  const commit = ['-c', 'user.name=Dev Uno', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'base'];
  for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', url], commit]) {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...sinGitDelPadre(), GIT_CONFIG_NOSYSTEM: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  return dir;
}
/**
 * La máquina de prueba con un producto (`shop`) y un repo del arnés, y los cuatro modos de fábrica. El del arnés tiene de
 * `origin` a otro repo local que apunta al arnés: `open --repo` trae main sin salir a la red. Se llama como el de verdad
 * porque en un árbol sin `origin` (un laboratorio) el arnés se reconoce por el nombre de la carpeta.
 */
function twoRepos() {
  const t = toy();
  const tree = path.join(t.root, 'perfil');
  fs.mkdirSync(tree);
  return { ...t, tree, shop: repo(t, 'shop', 'https://git.example/acme/shop.git'), harness: repo(t, 'tycon-harness', repo(t, 'origen', HARNESS_URL)) };
}
const cardsIn = (t, kind) => { try { return fs.readdirSync(path.join(stateDir(t.opts.home), 'work-mode-choices', kind)); } catch { return []; } };
const urgent = (task, where) => ({ task, mode: 'urgent', why: 'está caído', ...(where ? { repo: where } : {}) });

test('T26 Open_LaunchFails_DropsPendingModeChoice @story-9.5 @ac-6 @ac-8: si el lanzamiento falla, la elección pendiente se borra; si abre, queda', () => {
  for (const [flag, behavior] of [[{ proposal: 'small-change', why: 'chico' }, 'error'], [{ modeChoice: 'abc123' }, 'untrusted'], [{ modeChoice: 'abc123' }, 'error']]) {
    const t = toy();
    const pend = path.join(t.root, 'pendiente.json');
    const r = C.open({ ...t.opts, cwd: t.root, name: 'n1', task: 'algo', launcher: launcher(t, behavior), wmc: modos(pend), ...flag });
    assert.strictEqual(r.ok, false, r.message);
    assert.strictEqual(fs.existsSync(pend), false, `la pendiente se borró (${behavior})`);
  }
  const t = toy();
  const pend = path.join(t.root, 'pendiente.json');
  const r = C.open({ ...t.opts, cwd: t.root, name: 'n1', task: 'algo', launcher: launcher(t), wmc: modos(pend), proposal: 'small-change', why: 'chico' });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(fs.existsSync(pend), true, 'abrió: la pendiente queda para la primera entrada de la sesión nueva');
});

test('T27 ProposeModes_ProductStillOff_ProposesNothing: decide la fecha del repo de la tarea; en un producto apagado no propone ni anota', () => {
  const t = twoRepos();
  const propose = (...tasks) => C.proposeModes({ ...t.opts, tree: t.tree, tasks });
  const off = 'En «shop» los modos de trabajo todavía no están prendidos: no propongo nada ni anoto la tarea. Abrila sin --mode-choice.';
  withDates(ONLY_HARNESS, () => {
    assert.deepStrictEqual(propose(urgent('arreglar el carrito', t.shop)), { ok: false, motivo: off });
    // una tanda mezclada tampoco deja a medias la que sí podía
    assert.deepStrictEqual(propose(urgent('arreglar el freno', t.harness), urgent('arreglar el carrito', t.shop)), { ok: false, motivo: off });
    // sin saber el repo no se supone que es del arnés
    assert.deepStrictEqual(propose(urgent('arreglar el carrito')), { ok: false, motivo: 'Falta --repo en «arreglar el carrito»: sin saber en qué repo va no sé si ahí los modos están prendidos. No propongo nada.' });
    // una ruta mal escrita no se toma por un repo apagado
    assert.match(propose(urgent('arreglar el freno', path.join(t.root, 'tycon-harnes'))).motivo, /^No encuentro la carpeta de --repo «.*tycon-harnes»: no propongo nada\.$/);
    assert.deepStrictEqual(cardsIn(t, 'proposals'), [], 'ninguna propuesta quedó escrita');
  });
  // la fecha de los productos que todavía no llegó no prende nada
  withDates({ ...ONLY_HARNESS, MODES_FROM_PRODUCTS: '2999-01-01' }, () => assert.strictEqual(propose(urgent('arreglar el carrito', t.shop)).motivo, off));
});

test('T28 ProposeModes_RepoAlreadyOn_ProposesAsBefore: en un repo prendido propone y deja su propuesta; con los productos prendidos no hace falta --repo', () => {
  const t = twoRepos();
  const propose = (...tasks) => C.proposeModes({ ...t.opts, tree: t.tree, tasks });
  withDates(ONLY_HARNESS, () => {
    const p = propose(urgent('arreglar el freno', t.harness));
    assert.strictEqual(p.ok, true, p.motivo);
    assert.match(p.cuadros[0].questions[0].question, /^¿Con qué modo de trabajo va «arreglar el freno»\?/);
    assert.deepStrictEqual(cardsIn(t, 'proposals'), [`${p.tareas[0].id}.json`]);
  });
  withDates(BOTH, () => {
    for (const task of [urgent('arreglar el carrito', t.shop), urgent('arreglar el carrito')]) assert.strictEqual(propose(task).ok, true);
  });
  withDates({ MODES_FROM_HARNESS: null, MODES_FROM_PRODUCTS: null }, () => {
    assert.match(propose(urgent('arreglar el freno', t.harness)).motivo, /^los modos de trabajo todavía están apagados/);
  });
});

test('T29 Open_ModeInProductStillOff_DoesNotOpen: --mode-choice y --proposal no abren en un producto apagado, y en un repo prendido abren', () => {
  const t = twoRepos();
  const pend = path.join(t.root, 'pendiente.json');
  const wmc = { ...modos(pend), openRefusal: WMC.openRefusal };
  const flags = [['--mode-choice', { modeChoice: '0123456789ab' }], ['--proposal', { proposal: 'urgent', why: 'está caído' }]];
  const run = (name, where, flag) => C.open({ ...t.opts, name, task: 'algo', launcher: launcher(t), wmc, ...where, ...flag });
  withDates(ONLY_HARNESS, () => {
    for (const [flag, extra] of flags) for (const where of [{ cwd: t.shop }, { repo: t.shop }]) {
      const r = run('n1', where, extra);
      assert.deepStrictEqual(r, { ok: false, message: `${flag}: en «shop» los modos de trabajo todavía no están prendidos: no la abrí. Abrila sin ${flag}.` });
      assert.strictEqual(fs.existsSync(pend), false, 'no quedó una elección pendiente');
    }
    // una carpeta que no existe se dice como tal
    assert.match(run('n1', { cwd: path.join(t.root, 'no-esta') }, flags[0][1]).message, /no existe: no la abrí/);
    // con la carpeta, y con --repo, que abre en una copia nueva
    for (const [name, where, folder] of [['n2', { cwd: t.harness }, 'tycon-harness'], ['n4', { repo: t.harness }, 'tycon-harness--wt-n4']]) {
      fs.rmSync(pend, { force: true });
      const r = run(name, where, flags[0][1]);
      assert.strictEqual(r.ok, true, r.message);
      assert.ok(r.message.startsWith(`Abrí «${name}» en ${path.join(t.root, folder)}.`), r.message);
      assert.strictEqual(fs.existsSync(pend), true, 'la elección pendiente queda para la sesión nueva');
    }
  });
  withDates(BOTH, () => {
    const r = run('n3', { cwd: t.shop }, flags[1][1]);
    assert.strictEqual(r.ok, true, r.message);
  });
});

test('T30 Open_CardLeftForProductStillOff_SaysHowToDrop: una tarea ya anotada no deja a la coordinadora sin salida', () => {
  const t = twoRepos();
  const id = '0123456789ab';
  WP.writeTask(t.opts.home, { id, encargo: 'arreglar el carrito', modo: 'urgent', nombre: 'Urgencia', prioridad: true, desde: new Date(NOW - 60000).toISOString(), coordinadora: SID });
  const r = withDates(ONLY_HARNESS, () => C.open({ ...t.opts, cwd: t.shop, name: 'n1', task: 'algo', launcher: launcher(t), wmc: { ...modos(path.join(t.root, 'p.json')), openRefusal: WMC.openRefusal }, modeChoice: id }));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Abrila sin --mode-choice\. Si su tarea es de «shop», descartala antes: coordination\.js drop-mode-task 0123456789ab --why "…"\.$/);
});

// 🔴 Falla con: una sesión que se abre con un modo que en este lado no se ofrece.
test('OfferedIn_ProposeAndOpen_RefuseModeOfTheOtherPlace: la coordinadora no propone ni abre con un modo que acá no se ofrece', () => {
  const t = twoRepos();
  const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
  const marked = { ...JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'urgent'))), offered_in: ['cloud'] };
  fs.writeFileSync(path.join(t.tree, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'github', org: 'acme', repo: 'team-profile' }, operations: { platform: 'github', org: 'acme', repo: 'team-operations' }, work_modes: { urgent: marked } }));
  const SAYS = '«Urgencia» no se ofrece en una computadora: tu organización lo marcó sólo para la nube. Valen «Funcionalidad nueva», «Mejora» y «Cambio chico»';
  const platform = WM.PLATFORM;
  WM.PLATFORM = 'darwin';
  try {
    withDates(ONLY_HARNESS, () => {
      assert.deepStrictEqual(C.proposeModes({ ...t.opts, tree: t.tree, tasks: [urgent('el login', t.harness)] }), { ok: false, motivo: SAYS });
      assert.deepStrictEqual(cardsIn(t, 'proposals'), []);
      require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: stateDir(t.opts.home), quien: 'coord', frase: 'me voy', ahora: NOW - 60000 });
      // `open` lee el perfil de este arnés: la prueba le pasa el suyo
      const wmc = { LIVE: true, openRefusal: WMC.openRefusal, openProposal: (o) => WMC.openProposal({ ...o, tree: t.tree }) };
      const r = C.open({ ...t.opts, name: 'n1', task: 'algo', launcher: launcher(t), wmc, cwd: t.harness, proposal: 'urgent', why: 'está caído' });
      assert.deepStrictEqual(r, { ok: false, message: `--proposal: ${SAYS}: no la abrí.` });
      assert.deepStrictEqual(cardsIn(t, 'pending'), []);
    });
  } finally { WM.PLATFORM = platform; }
});

test('T31 Cli_ProposeModes_ReadsRepoOfEachTask: --repo va con la tarea que lo precede', () => {
  const t = twoRepos();
  // el programa de verdad, con las fechas fijadas antes de que arranque
  const dates = path.join(t.root, 'fechas.js');
  fs.writeFileSync(dates, `Object.assign(require(${JSON.stringify(ML_FILE)}), ${JSON.stringify(ONLY_HARNESS)});\n`);
  const cli = (...args) => spawnSync(process.execPath, ['-r', dates, path.join(ROOT, 'scripts', 'tools', 'coordination.js'), 'propose-modes', ...args], {
    cwd: t.root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...fakeHomeEnv(t.opts.home), CLAUDE_CODE_SESSION_ID: SID },
  });
  const task = (text, where) => ['--task', text, '--repo', where, '--mode', 'improvement', '--why', 'chico'];
  const ok = cli(...task('uno', t.harness), ...task('dos', t.harness));
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout).tareas.map((x) => x.task), ['uno', 'dos']);
  const mixed = cli(...task('uno', t.harness), ...task('dos', t.shop));
  assert.strictEqual(mixed.status, 1);
  assert.strictEqual(mixed.stdout, '');
  assert.match(mixed.stderr, /^coordination\.js: En «shop» los modos de trabajo todavía no están prendidos: /);
});
