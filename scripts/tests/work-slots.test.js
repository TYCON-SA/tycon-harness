'use strict';
// work-slots.test.js — the fixed work slots of a repo: as many as the session cap, locked, taken by one job at a time
// and left clean on main when it ends; and the list of slots Claude Code still has to trust. Every case builds its own
// HOME, profile and toy repo with its origin: nothing here reads the real HOME.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process'); // spawn: dos procesos que piden el mismo puesto a la vez (T-986)

const ROOT = path.join(__dirname, '..', '..');
const SLOTS = path.join(ROOT, 'scripts', 'tools', 'work-slots.js');
const S = require(SLOTS);
// the key Claude Code writes for a folder in its configuration: on Windows it is not the native path
const { claveDeTerminal: keyOf } = require(path.join(ROOT, 'scripts', 'tools', 'trust-folder.js'));

// Pinned dates and no background maintenance: the toy commits are the same on every run.
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
function g(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

// A toy machine: HOME, a profile with the cap, and a repo cloned from its own origin, with one commit on main.
function toy({ cap = 2 } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slots-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify(cap == null ? {} : { coordination: { max_working: cap } }));
  // the command line reads the profile of the harness it lives in: the cap also goes in this machine's layer
  if (cap != null) fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ coordination: { max_working: cap } }));
  const origin = path.join(root, 'origin.git');
  g(root, 'init', '--bare', origin);
  const repo = path.join(root, 'src', 'proyecto');
  fs.mkdirSync(path.dirname(repo), { recursive: true });
  g(root, 'clone', '-q', origin, repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\n');
  g(repo, 'add', 'a.txt');
  g(repo, 'commit', '-q', '-m', 'uno');
  g(repo, 'push', '-q', 'origin', 'HEAD:main');
  const opts = { home, arnes, env: {}, repo };
  return { root, home, arnes, repo, origin, opts };
}
const slot = (t, n) => path.join(path.dirname(t.repo), `proyecto--slot-${n}`);
const branchOf = (dir) => spawnSync('git', ['-C', dir, 'symbolic-ref', '-q', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const lockedPaths = (t) => g(t.repo, 'worktree', 'list', '--porcelain').split('\n\n')
  .filter((b) => /^locked/m.test(b)).map((b) => fs.realpathSync(b.match(/^worktree (.+)$/m)[1]));
const run = (t, ...args) => spawnSync(process.execPath, [SLOTS, ...args], { cwd: t.repo, encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_HARNESS_DIR: t.arnes } });

test('S1 Ensure_CreatesAsManyAsTheCap_LockedAndOnMain: crea tantos puestos como el tope, bloqueados y sobre main sin rama', () => {
  const t = toy({ cap: 2 });
  const r = S.ensure(t.opts);
  assert.strictEqual(r.ok, true, r.message);
  assert.deepStrictEqual(r.slots.map((s) => s.path), [slot(t, 1), slot(t, 2)]);
  const main = g(t.repo, 'rev-parse', 'origin/main');
  for (const n of [1, 2]) {
    assert.strictEqual(g(slot(t, n), 'rev-parse', 'HEAD'), main, `el puesto ${n} está sobre main`);
    assert.strictEqual(branchOf(slot(t, n)), '', `el puesto ${n} no tiene rama`);
  }
  assert.deepStrictEqual(lockedPaths(t).sort(), [slot(t, 1), slot(t, 2)], 'bloqueados: el barrido de worktrees no los borra');
  assert.ok(S.list(t.opts).slots.every((s) => s.free), 'recién creados, están libres');
});

test('S2 Ensure_CapRises_CreatesTheMissing_NeverRemoves: si el tope sube crea los que faltan; si baja no borra ninguno y lo dice', () => {
  const t = toy({ cap: 2 });
  S.ensure(t.opts);
  const up = S.ensure({ ...t.opts, count: 3 });
  assert.strictEqual(up.slots.length, 3);
  assert.match(up.message, /cre[eé] 1/i);
  const down = S.ensure({ ...t.opts, count: 1 });
  assert.strictEqual(down.ok, true);
  assert.strictEqual(down.slots.length, 3, 'no borra puestos');
  assert.match(down.message, /tope es 1/);
  assert.ok(fs.existsSync(slot(t, 3)));
});

test('S3 Ensure_CapFromTheConfig: sin cantidad, la saca de coordination.max_working; sin valor, 3', () => {
  assert.strictEqual(S.ensure(toy({ cap: 4 }).opts).slots.length, 4);
  assert.strictEqual(S.ensure(toy({ cap: null }).opts).slots.length, 3);
});

test('S4 Take_FreeSlot_SwitchesToTheJobBranch: toma el primer puesto libre y cambia ahí a la rama; sin libres no toma ninguno', () => {
  const t = toy({ cap: 2 });
  const a = S.take({ ...t.opts, branch: 'feat/a' });
  assert.strictEqual(a.ok, true, a.message);
  assert.strictEqual(a.path, slot(t, 1));
  assert.strictEqual(a.created, true);
  assert.strictEqual(branchOf(slot(t, 1)), 'feat/a');
  const b = S.take({ ...t.opts, branch: 'feat/b' });
  assert.strictEqual(b.path, slot(t, 2));
  const c = S.take({ ...t.opts, branch: 'feat/c' });
  assert.strictEqual(c.ok, false);
  assert.match(c.message, /no hay puesto libre/);
  assert.match(c.message, /2 de 2/);
  assert.strictEqual(g(t.repo, 'branch', '--list', 'feat/c'), '', 'no creó la rama');
});

test('S5 Take_ExistingBranch_ChecksItOut: una rama que ya existe se usa tal cual, sin crearla', () => {
  const t = toy({ cap: 1 });
  g(t.repo, 'branch', 'feat/ya');
  const r = S.take({ ...t.opts, branch: 'feat/ya' });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(r.created, false);
  assert.strictEqual(branchOf(r.path), 'feat/ya');
});

test('S6 Take_BadBranch_Refuses: una rama inválida o tomada en otra carpeta no deja el puesto a medias', () => {
  const t = toy({ cap: 2 });
  for (const bad of ['-x', 'a b', '']) {
    const r = S.take({ ...t.opts, branch: bad });
    assert.strictEqual(r.ok, false, `«${bad}»`);
  }
  g(t.repo, 'switch', '-q', '-c', 'feat/aca');
  const r = S.take({ ...t.opts, branch: 'feat/aca' });
  assert.strictEqual(r.ok, false);
  assert.ok(S.list(t.opts).slots.every((s) => s.free), 'los puestos siguen libres');
});

test('S7 Release_LeavesItCleanOnMain_AndFree: al terminar vuelve a main sin rama, la rama queda; con cambios sin commitear no lo suelta', () => {
  const t = toy({ cap: 1 });
  const a = S.take({ ...t.opts, branch: 'feat/a' });
  fs.writeFileSync(path.join(a.path, 'b.txt'), 'dos\n');
  const dirty = S.release({ ...t.opts, slot: a.path });
  assert.strictEqual(dirty.ok, false);
  assert.match(dirty.message, /sin commitear/);
  g(a.path, 'add', 'b.txt');
  g(a.path, 'commit', '-q', '-m', 'dos');
  const r = S.release({ ...t.opts, slot: a.path });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(branchOf(a.path), '');
  assert.strictEqual(g(a.path, 'rev-parse', 'HEAD'), g(t.repo, 'rev-parse', 'origin/main'));
  assert.strictEqual(S.list(t.opts).slots[0].free, true);
  assert.notStrictEqual(g(t.repo, 'branch', '--list', 'feat/a'), '', 'la rama del trabajo queda');
});

test('S8 Release_NotASlot_Refuses: una carpeta que no es un puesto no se toca', () => {
  const t = toy({ cap: 1 });
  const r = S.release({ ...t.opts, slot: t.repo });
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /no es un puesto/);
});

test('S9 PendingTrust_ListsTheUntrusted_WithTheirCd: lista los puestos que Claude Code no tiene aprobados, cada uno con su cd', () => {
  const t = toy({ cap: 3 });
  S.ensure(t.opts);
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ oauthAccount: { secreto: 'no-se-imprime' }, projects: { [keyOf(slot(t, 2))]: { hasTrustDialogAccepted: true } } }));
  const r = S.pendingTrust(t.opts);
  assert.strictEqual(r.ok, true, r.message);
  assert.deepStrictEqual(r.pending, [slot(t, 1), slot(t, 3)]);
  const cli = run(t, 'pending-trust');
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.ok(cli.stdout.includes(`cd "${slot(t, 1)}" && claude`), cli.stdout);
  assert.ok(!cli.stdout.includes(slot(t, 2)), 'el aprobado no se lista');
  assert.doesNotMatch(cli.stdout, /no-se-imprime/);
});

test('S10 PendingTrust_AllTrusted_OrUnreadable: todos aprobados lo dice; una configuración que no se lee es «no sé», no «todos aprobados»', () => {
  const t = toy({ cap: 1 });
  S.ensure(t.opts);
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ projects: { [keyOf(slot(t, 1))]: { hasTrustDialogAccepted: true } } }));
  const all = S.pendingTrust(t.opts);
  assert.deepStrictEqual(all.pending, []);
  assert.match(all.message, /aprobados/);
  fs.writeFileSync(path.join(t.home, '.claude.json'), '{roto');
  const bad = S.pendingTrust(t.opts);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.message, /no pude leer/i);
});

test('S11 PendingTrust_AllKnownRepos: sin repo, lista los puestos de todos los repos que ya los tienen', () => {
  const t = toy({ cap: 1 });
  const u = toy({ cap: 1 });
  S.ensure(t.opts);
  S.ensure({ ...u.opts, home: t.home });
  const r = S.pendingTrust({ home: t.home, arnes: t.arnes, env: {} });
  assert.deepStrictEqual([...r.pending].sort(), [slot(t, 1), slot(u, 1)].sort());
});

test('8.187 T12 PendingTrust_PrincipalAprobada_NoAlcanza @story-8.187 @ac-11: con la carpeta principal aprobada y sin entrada propia, sus puestos salen como «no sé», nunca como aprobados', () => {
  // fila 159: con Claude Code 2.1.330 la sesión de fondo pide aprobar cada puesto aunque la principal esté aprobada, y
  // no anota esa aprobación en ~/.claude.json; la regla de 2.1.312 (heredar la de la principal) decía «todos aprobados»
  const t = toy({ cap: 2 });
  S.ensure(t.opts);
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ projects: { [keyOf(t.repo)]: { hasTrustDialogAccepted: true } } }));
  const r = S.pendingTrust(t.opts);
  assert.strictEqual(r.ok, true, r.message);
  assert.deepStrictEqual(r.pending, [slot(t, 1), slot(t, 2)], 'la principal aprobada no prueba nada de sus puestos');
  assert.match(r.message, /no sé/);
  assert.doesNotMatch(r.message, /todos aprobados|están aprobados/);
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ projects: { [keyOf(t.repo)]: { hasTrustDialogAccepted: false } } }));
  assert.deepStrictEqual(S.pendingTrust(t.opts).pending, [slot(t, 1), slot(t, 2)]);
});

test('F159 T1 PendingTrust_SoloLaEntradaPropiaCuenta: un puesto con su propia aprobación anotada no sale; uno sin ella sale como «no sé», con su cd; sin configuración, ninguno se da por aprobado', () => {
  const t = toy({ cap: 2 });
  S.ensure(t.opts);
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ projects: { [keyOf(t.repo)]: { hasTrustDialogAccepted: true }, [keyOf(slot(t, 1))]: { hasTrustDialogAccepted: true } } }));
  const r = S.pendingTrust(t.opts);
  assert.deepStrictEqual(r.pending, [slot(t, 2)]);
  assert.match(r.message, /no sé/);
  assert.match(r.message, /abrí claude una vez/);
  assert.doesNotMatch(r.message, /todos aprobados|están aprobados/);
  const cli = run(t, 'pending-trust');
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.ok(cli.stdout.includes(`cd "${slot(t, 2)}" && claude`), cli.stdout);
  assert.ok(!cli.stdout.includes(`"${slot(t, 1)}"`), cli.stdout);
  assert.doesNotMatch(cli.stdout, /todos aprobados|están aprobados/);
  // sin ~/.claude.json no hay evidencia de ninguno
  fs.rmSync(path.join(t.home, '.claude.json'));
  const none = S.pendingTrust(t.opts);
  assert.deepStrictEqual(none.pending, [slot(t, 1), slot(t, 2)]);
  assert.doesNotMatch(none.message, /todos aprobados|están aprobados/);
});

test('F159 T10 PendingTrust_CuentaDondeYaAbrióUnaSesión: un puesto donde una sesión de fondo ya abrió cuenta como aprobado aunque Claude Code no lo anote; si después dijo que no, vuelve a la lista; un registro roto no aprueba nada', () => {
  const t = toy({ cap: 2 });
  S.ensure(t.opts);
  S.noteAccepted({ home: t.home, folder: slot(t, 2) });
  assert.deepStrictEqual(S.pendingTrust(t.opts).pending, [slot(t, 1)]);
  S.noteAccepted({ home: t.home, folder: slot(t, 2), accepted: false });
  assert.deepStrictEqual(S.pendingTrust(t.opts).pending, [slot(t, 1), slot(t, 2)]);
  S.noteAccepted({ home: t.home, folder: slot(t, 1) });
  S.noteAccepted({ home: t.home, folder: slot(t, 2) });
  assert.match(S.pendingTrust(t.opts).message, /aprobados/);
  fs.writeFileSync(S.acceptedFile(t.home), '{roto');
  assert.deepStrictEqual(S.pendingTrust(t.opts).pending, [slot(t, 1), slot(t, 2)]);
});

test('T-1999 T1 TrustCheck_WindowsKey: en Windows, un puesto anotado por Claude Code con barras normales y la unidad en mayúscula cuenta como aprobado; uno sin aprobar, uno rechazado o uno anotado sólo con la forma de la extensión, no', () => {
  const t = toy({ cap: 1 });
  const projects = {
    'C:/src/proyecto--slot-1': { hasTrustDialogAccepted: true },
    'C:/src/proyecto--slot-3': { hasTrustDialogAccepted: false },
    'c:/src/proyecto--slot-4': { hasTrustDialogAccepted: true },
  };
  fs.writeFileSync(path.join(t.home, '.claude.json'), JSON.stringify({ projects }));
  const win = S.trustCheck({ home: t.home, env: {}, platform: 'win32' });
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-1'), true, 'aprobado, con la ruta nativa');
  assert.strictEqual(win.trusted('c:\\src\\proyecto--slot-1'), true, 'la misma carpeta con la unidad en minúscula');
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-2'), false, 'sin entrada');
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-3'), false, 'con la aprobación en falso');
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-4'), false, 'la terminal no lee la forma de la extensión');
  // fuera de Windows la barra invertida es un carácter más del nombre: no se convierte
  const mac = S.trustCheck({ home: t.home, env: {}, platform: 'darwin' });
  assert.strictEqual(mac.trusted('C:\\src\\proyecto--slot-1'), false);
});

test('T-1999 T2 AcceptedFolders_WindowsForms: en Windows, una carpeta donde ya abrió una sesión se reconoce con cualquiera de las dos formas de su ruta, no se anota dos veces y se saca con cualquiera; otra carpeta no cuenta', () => {
  const t = toy({ cap: 1 });
  const file = S.acceptedFile(t.home);
  const folders = () => JSON.parse(fs.readFileSync(file, 'utf8')).folders;
  const write = (list) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ folders: list })); };
  write(['C:\\src\\proyecto--slot-1', 'c:/src/proyecto--slot-2']);
  const win = S.trustCheck({ home: t.home, env: {}, platform: 'win32' });
  assert.strictEqual(win.trusted('C:/src/proyecto--slot-1'), true);
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-1'), true);
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-2'), true);
  assert.strictEqual(win.trusted('C:\\src\\proyecto--slot-3'), false);
  // la misma carpeta real, anotada antes con la otra forma de barras
  const real = t.repo;
  const other = real.includes('\\') ? real.replace(/\\/g, '/') : real.replace(/\//g, '\\');
  write([other]);
  S.noteAccepted({ home: t.home, folder: real, platform: 'win32' });
  assert.deepStrictEqual(folders(), [other], 'ya estaba: no se anota de nuevo');
  S.noteAccepted({ home: t.home, folder: real, accepted: false, platform: 'win32' });
  assert.deepStrictEqual(folders(), [], 'se saca aunque esté con la otra forma');
  S.noteAccepted({ home: t.home, folder: real, platform: 'win32' });
  assert.deepStrictEqual(folders(), [real], 'se anota la ruta nativa');
});

test('F159 T11 Take_SoloUnoYaAceptado: con trusted toma el primer puesto libre ya aceptado; no crea puestos, no toma uno sin aceptar y, sin ninguno, dice none', () => {
  const t = toy({ cap: 2 });
  const sinPuestos = S.take({ ...t.opts, branch: 'wt/x', trusted: () => true });
  assert.strictEqual(sinPuestos.ok, false);
  assert.strictEqual(sinPuestos.none, true);
  assert.strictEqual(fs.existsSync(slot(t, 1)), false, 'no crea puestos');
  S.ensure(t.opts);
  const r = S.take({ ...t.opts, branch: 'wt/x', trusted: (p) => p === slot(t, 2) });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(r.path, slot(t, 2));
  assert.strictEqual(branchOf(slot(t, 1)), '', 'el que no se sabe si está aprobado sigue libre');
  const otra = S.take({ ...t.opts, branch: 'wt/y', trusted: (p) => p === slot(t, 2) });
  assert.strictEqual(otra.none, true, 'el aceptado ya está tomado');
  assert.strictEqual(branchOf(slot(t, 1)), '');
});

test('S12 AgentSkills_Refused: el clon de las skills no lleva puestos (su freno mira la ruta literal)', () => {
  const t = toy({ cap: 1 });
  const skills = path.join(t.root, 'home', '.claude', 'agent-skills');
  fs.mkdirSync(path.dirname(skills), { recursive: true });
  g(t.root, 'clone', '-q', t.origin, skills);
  const r = S.ensure({ ...t.opts, repo: skills });
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /agent-skills/);
});

test('S13 Cli_TakeListRelease: la línea de comandos toma, lista con su cd y suelta', () => {
  const t = toy({ cap: 1 });
  const take = run(t, 'take', '--branch', 'feat/cli');
  assert.strictEqual(take.status, 0, take.stderr + take.stdout);
  assert.ok(take.stdout.includes(`cd "${slot(t, 1)}"`), take.stdout);
  const list = run(t, 'list');
  assert.match(list.stdout, /feat\/cli/);
  const rel = spawnSync(process.execPath, [SLOTS, 'release'], { cwd: slot(t, 1), encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, TYCON_HARNESS_DIR: t.arnes } });
  assert.strictEqual(rel.status, 0, rel.stderr + rel.stdout);
  assert.strictEqual(run(t, 'take', '--branch', '-mal').status, 1);
});

test('S14 TyconWorktree_SlotDelegates: tycon-worktree.sh slot es un atajo al mismo guion', { skip: process.platform === 'win32' }, () => {
  const t = toy({ cap: 1 });
  const sh = path.join(ROOT, 'scripts', 'tools', 'tycon-worktree.sh');
  const r = spawnSync('bash', [sh, 'slot', 'ensure'], { cwd: t.repo, encoding: 'utf8', env: { ...process.env, HOME: t.home, TYCON_HARNESS_DIR: t.arnes } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(slot(t, 1)), r.stdout);
});

// A session transcript in `cwd`, as Claude Code leaves it: `~/.claude/projects/<cwd with - for />/<id>.jsonl`.
function sessionIn(t, cwd, id, { ageMs = 0 } = {}) {
  const dir = path.join(t.home, '.claude', 'projects', cwd.replace(/[/\\:]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'trabajo' } })}\n`);
  // stable-data: la ventana de vida del freno se mide contra la hora real, y el archivo tiene que ser de ahora
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(file, when, when);
}

// 🔴 Falla con: dar por libre un puesto sobre main sin cambios donde otra sesión sigue viva (la que lo soltó y sigue
// ahí, o una que trabaja en él): el freno de git de esa copia frena el commit de quien lo tomó. La señal de vida es la
// del freno (live-sessions.js), con su ventana, no un tiempo propio.
test('T-560 T1 Take_SkipsSlotWithLiveSession: un puesto libre con otra sesión viva adentro no se toma; la propia y una quieta no cuentan', () => {
  const t = toy({ cap: 2 });
  assert.strictEqual(S.ensure(t.opts).ok, true);
  sessionIn(t, slot(t, 1), 'otra-sesion');
  const a = S.take({ ...t.opts, branch: 'feat/a', sessionId: 'la-mia' });
  assert.strictEqual(a.ok, true, a.message);
  assert.strictEqual(a.path, slot(t, 2), 'tomó el puesto donde vive otra sesión');
  assert.strictEqual(branchOf(slot(t, 1)), '', 'cambió de rama el puesto de la otra sesión');
  // el único libre que queda tiene una sesión viva: no se toma, y el mensaje dice por qué
  const b = S.take({ ...t.opts, branch: 'feat/b', sessionId: 'la-mia' });
  assert.strictEqual(b.ok, false);
  assert.match(b.message, /otra sesión viva/);
  assert.match(b.message, /otra-sesion/);
  assert.strictEqual(g(t.repo, 'branch', '--list', 'feat/b'), '', 'no creó la rama');
  // la sesión que toma no se cuenta a sí misma
  const propia = S.take({ ...t.opts, branch: 'feat/c', sessionId: 'otra-sesion' });
  assert.strictEqual(propia.path, slot(t, 1), propia.message);
  // una sesión quieta más que la ventana del freno ya no ocupa el puesto
  const u = toy({ cap: 1 });
  assert.strictEqual(S.ensure(u.opts).ok, true);
  sessionIn(u, slot(u, 1), 'vieja', { ageMs: 60 * 60 * 1000 });
  assert.strictEqual(S.take({ ...u.opts, branch: 'feat/d', sessionId: 'la-mia' }).path, slot(u, 1));
});

test('S20 SlotLog_SessionFromAnyHarnessVariable @fix-T-595: el registro anota la sesión con la misma lectura que usa take', () => {
  // 🔴 mutación: anotar sólo CLAUDE_CODE_SESSION_ID: una sesión del arnés o de Codex suelta con session null y el freno
  // la sigue contando en el puesto que dejó
  const t = toy({ cap: 2 });
  for (const [variable, sid] of [['TYCON_SESSION_ID', 'ses-arnes'], ['CODEX_SESSION_ID', 'ses-codex']]) {
    const env = { [variable]: sid };
    const a = S.take({ ...t.opts, env, branch: `feat/${sid}` });
    assert.strictEqual(a.ok, true, a.message);
    assert.strictEqual(S.release({ ...t.opts, env, slot: a.path }).ok, true);
  }
  const renglones = fs.readFileSync(S.slotLogFile(t.home), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(renglones.map((r) => `${r.action} ${r.session}`), ['take ses-arnes', 'release ses-arnes', 'take ses-codex', 'release ses-codex']);
});

// ── T-986: un puesto anotado como tomado no se da, aunque esté sobre main y sin cambios ─────────────────────────────

const logRows = (t) => { try { return fs.readFileSync(S.slotLogFile(t.home), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// 🔴 Falla con: dar por libre un puesto sobre main y sin cambios cuyo último renglón del registro es una toma. La sesión
// que lo soltó, se cerró y se relanzó ahí (el «traer main» de una cayó sobre la rama de la otra en slot-3) lo vuelve a
// tomar con `claim`, y la señal de vida del freno no alcanza: una sesión quieta más que su ventana no cuenta.
test('T-986 T1 Claim_ReleasedSlot_NotGivenUntilReleased: un puesto vuelto a tomar no se da a otra sesión hasta que se suelte', () => {
  const t = toy({ cap: 1 });
  const a = S.take({ ...t.opts, branch: 'wt/hornero', owner: { name: 'Hornero' } });
  assert.strictEqual(a.ok, true, a.message);
  assert.strictEqual(S.release({ ...t.opts, slot: a.path, owner: { name: 'Hornero' } }).ok, true);
  const c = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' } });
  assert.strictEqual(c.ok, true, c.message);
  assert.strictEqual(c.claimed, true);
  assert.strictEqual(c.n, 1);
  const l = S.list(t.opts).slots[0];
  assert.strictEqual(l.free, false, 'sobre main y sin cambios, pero tomado en el registro');
  assert.strictEqual(l.holder && l.holder.name, 'Hornero');
  const otra = S.take({ ...t.opts, branch: 'wt/halcon', owner: { name: 'Halcon' } });
  assert.strictEqual(otra.ok, false, 'le dio el puesto de Hornero a otra sesión');
  assert.match(otra.message, /no hay puesto libre/);
  assert.match(otra.message, /Hornero/);
  assert.match(otra.message, /release/, 'dice cómo soltarlo si ya no se usa');
  assert.strictEqual(branchOf(a.path), '');
  assert.strictEqual(g(t.repo, 'branch', '--list', 'wt/halcon'), '', 'no creó la rama');
  // la línea de comandos lo muestra ocupado, con quién lo tiene
  const cli = run(t, 'list');
  assert.match(cli.stdout, /ocupado {2}sin rama, tomado por Hornero/);
  // suelto, se da
  assert.strictEqual(S.release({ ...t.opts, slot: a.path, owner: { name: 'Hornero' } }).ok, true);
  assert.strictEqual(S.take({ ...t.opts, branch: 'wt/halcon', owner: { name: 'Halcon' } }).path, a.path);
});

test('T-986 T2 Claim_WhatItRefusesAndWhatItSkips: el puesto de otra no se vuelve a tomar; el propio no se anota dos veces; una carpeta que no es un puesto no se toca; deshacer lo deja libre', () => {
  const t = toy({ cap: 1 });
  const a = S.take({ ...t.opts, branch: 'wt/hornero', owner: { name: 'Hornero' } });
  S.release({ ...t.opts, slot: a.path, owner: { name: 'Hornero' } });
  assert.strictEqual(S.take({ ...t.opts, branch: 'wt/halcon', owner: { name: 'Halcon' } }).ok, true);
  const antes = logRows(t).length;
  const otra = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' } });
  assert.strictEqual(otra.ok, false);
  assert.strictEqual(otra.taken, true);
  assert.match(otra.message, /Halcon/);
  assert.match(otra.message, /wt\/halcon/);
  assert.strictEqual(logRows(t).length, antes, 'no anotó nada');
  // el propio: ya es suyo, no lo anota otra vez (por nombre o con la predicada del que llama)
  const suyo = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Halcon' } });
  assert.strictEqual(suyo.ok, true, suyo.message);
  assert.strictEqual(suyo.claimed, false);
  assert.strictEqual(suyo.already, true);
  assert.strictEqual(S.claim({ ...t.opts, folder: a.path, owner: { name: 'Halcon' }, mine: (e) => e.branch === 'wt/halcon' }).already, true);
  assert.strictEqual(logRows(t).length, antes);
  // una carpeta que no es un puesto: nada que tomar
  const fuera = S.claim({ ...t.opts, folder: t.repo, owner: { name: 'Hornero' } });
  assert.strictEqual(fuera.ok, true);
  assert.strictEqual(fuera.slot, null);
  assert.strictEqual(S.claim({ ...t.opts, folder: path.join(t.root, 'no-existe'), owner: { name: 'Hornero' } }).slot, null);
  // deshacer una toma que no se usó: libre otra vez, sin tocar git
  g(a.path, 'switch', '-q', '--detach');
  S.release({ ...t.opts, slot: a.path, owner: { name: 'Halcon' } });
  const c = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' } });
  assert.strictEqual(c.claimed, true, c.message);
  const head = g(a.path, 'rev-parse', 'HEAD');
  assert.strictEqual(S.unclaim({ ...t.opts, slot: c.slot, owner: { name: 'Hornero' } }).ok, true);
  assert.strictEqual(S.list(t.opts).slots[0].free, true);
  assert.strictEqual(g(a.path, 'rev-parse', 'HEAD'), head, 'deshacer no mueve el puesto');
});

test('T-986 T3 Claim_LockBusyOrLogUnreadable_DoesNotGuess: con el candado tomado espera y, si no se suelta, no anota; sin poder leer el registro ni toma ni da', () => {
  const t = toy({ cap: 1 });
  const a = S.take({ ...t.opts, branch: 'wt/hornero', owner: { name: 'Hornero' } });
  S.release({ ...t.opts, slot: a.path, owner: { name: 'Hornero' } });
  const lock = path.join(g(t.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'tycon-slots.lock');
  fs.mkdirSync(lock);
  const antes = logRows(t).length;
  const ocupado = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' }, waitMs: 300 });
  assert.strictEqual(ocupado.ok, false);
  assert.match(ocupado.message, /Otra sesión está tomando un puesto/);
  assert.strictEqual(logRows(t).length, antes);
  fs.rmdirSync(lock);
  // un registro que no se lee: no se sabe quién tiene el puesto
  const file = S.slotLogFile(t.home);
  fs.rmSync(file);
  fs.mkdirSync(file);
  const ciego = S.take({ ...t.opts, branch: 'wt/halcon', owner: { name: 'Halcon' } });
  assert.strictEqual(ciego.ok, false);
  assert.match(ciego.message, /registro de puestos/);
  assert.strictEqual(branchOf(a.path), '');
  const sinVer = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' } });
  assert.strictEqual(sinVer.ok, false);
  assert.match(sinVer.message, /registro de puestos/);
});

// 🔴 Falla con: tomar el puesto sin el candado, o volver a tomarlo sin mirar lo anotado bajo el mismo candado: dos
// procesos a la vez (una relanzada que vuelve a tomar su puesto y otra sesión que pide uno) se quedan los dos con él.
test('T-986 T4 Claim_RaceWithTake_OnlyOneGetsTheSlot: volver a tomar y tomar a la vez nunca dejan el puesto a las dos', async () => {
  for (let ronda = 0; ronda < 4; ronda += 1) {
    const t = toy({ cap: 1 });
    const a = S.take({ ...t.opts, branch: 'wt/hornero', owner: { name: 'Hornero' } });
    S.release({ ...t.opts, slot: a.path, owner: { name: 'Hornero' } });
    const go = path.join(t.root, 'go');
    const runner = path.join(t.root, 'runner.js');
    fs.writeFileSync(runner, [
      "const fs = require('fs');",
      `const S = require(${JSON.stringify(SLOTS)});`,
      'const [verb, json, go] = process.argv.slice(2);',
      'while (!fs.existsSync(go)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);',
      'const o = JSON.parse(json);',
      "const r = verb === 'claim' ? S.claim(o) : S.take(o);",
      'process.stdout.write(JSON.stringify({ ok: r.ok, path: r.path || r.slot || null, claimed: r.claimed, message: r.message }));',
    ].join('\n'));
    const correr = (verb, o) => new Promise((resolve) => {
      const p = spawn(process.execPath, [runner, verb, JSON.stringify(o), go], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { err += d; });
      p.on('close', () => resolve(out ? JSON.parse(out) : { ok: false, message: err }));
    });
    const vuelve = correr('claim', { ...t.opts, folder: a.path, owner: { name: 'Hornero' }, waitMs: 10000 });
    const pide = correr('take', { ...t.opts, branch: 'wt/halcon', owner: { name: 'Halcon' } });
    fs.writeFileSync(go, '');
    const [c, k] = await Promise.all([vuelve, pide]);
    const dela = k.ok && k.path === a.path;
    assert.ok(!(c.ok && c.claimed && dela), `ronda ${ronda}: las dos se quedaron con el puesto: ${c.message} / ${k.message}`);
    assert.ok(c.ok || dela, `ronda ${ronda}: ninguna lo tiene: ${c.message} / ${k.message}`);
    if (c.ok) assert.strictEqual(branchOf(a.path), '', `ronda ${ronda}: lo cambió de rama la otra`);
  }
});

// ── T-987: pedir un puesto para una rama que ya está en un puesto ───────────────────────────────────────────────────

// 🔴 Falla con: elegir otro puesto libre para una rama que ya está en un puesto: `git switch` falla porque la rama ya
// está en otra copia, y la apertura no anda sin --reuse.
test('T-987 T1 Take_BranchAlreadyInASlot_ReusesThatSlot: la rama que ya está en un puesto se toma ahí; con una sesión viva adentro, o en una copia que no es puesto, no se toma ninguno', () => {
  const t = toy({ cap: 2 });
  const a = S.take({ ...t.opts, branch: 'wt/x', owner: { name: 'primera' } });
  assert.strictEqual(a.path, slot(t, 1));
  const r = S.take({ ...t.opts, branch: 'wt/x', owner: { name: 'segunda' } });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(r.path, slot(t, 1), 'eligió otro puesto para una rama que ya está en el 1');
  assert.strictEqual(r.reused, true);
  assert.strictEqual(r.created, false);
  assert.match(r.message, /ya estaba en el puesto 1/);
  assert.strictEqual(branchOf(slot(t, 2)), '', 'el otro sigue libre');
  assert.strictEqual(S.list(t.opts).slots[1].free, true);
  const ultima = logRows(t).pop();
  assert.deepStrictEqual([ultima.action, ultima.name, ultima.branch], ['take', 'segunda', 'wt/x'], 'anotado a nombre de la que lo toma ahora');
  // con la sesión de antes viva adentro, no se lo saca
  sessionIn(t, slot(t, 1), 'la-de-antes');
  const viva = S.take({ ...t.opts, branch: 'wt/x', sessionId: 'la-mia' });
  assert.strictEqual(viva.ok, false);
  assert.match(viva.message, /puesto 1/);
  assert.match(viva.message, /la-de-antes/);
  assert.strictEqual(branchOf(slot(t, 2)), '');
  // con trusted, el puesto con la rama tiene que estar aceptado: si no, ninguno
  assert.strictEqual(S.take({ ...t.opts, branch: 'wt/x', sessionId: 'la-de-antes', trusted: (p) => p === slot(t, 2) }).none, true);
  // la rama en una copia que no es un puesto: no la cambia de carpeta ni toma otro puesto, y dice dónde está
  g(t.repo, 'switch', '-q', '-c', 'feat/aca');
  const fuera = S.take({ ...t.opts, branch: 'feat/aca' });
  assert.strictEqual(fuera.ok, false);
  assert.match(fuera.message, /ya está en .*proyecto, que no es un puesto/);
  assert.strictEqual(branchOf(slot(t, 2)), '');
});

// ── Una sesión sin proceso no ocupa un puesto ───────────────────────────────────────────────────────────────────────

// El archivo de sesión de Claude Code (`sessions/<pid>.json`) de la sesión `id`, con ese pid.
function sessionFile(t, id, pid) {
  const dir = path.join(t.home, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: t.repo, kind: 'bg' }));
}

// 🔴 Falla con: contar como «viva adentro» una sesión parada con `claude stop`: su transcripción se movió hace poco,
// pero ya no tiene proceso (en la MacBook, el puesto 5 no se daba por una sesión que ya no figuraba en `claude agents`).
test('T-986 T9 Take_StoppedSessionWithoutProcess_DoesNotHoldTheSlot: una sesión sin proceso no ocupa un puesto; con proceso, o sin poder saberlo, sí', () => {
  const muerto = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
  // parada: su archivo de sesión con un pid que ya no existe
  const t = toy({ cap: 1 });
  assert.strictEqual(S.ensure(t.opts).ok, true);
  sessionIn(t, slot(t, 1), 'parada');
  sessionFile(t, 'parada', muerto);
  const a = S.take({ ...t.opts, branch: 'feat/a', sessionId: 'la-mia' });
  assert.strictEqual(a.ok, true, `la sesión parada ocupa el puesto: ${a.message}`);
  assert.strictEqual(a.path, slot(t, 1));
  // parada y sin archivo de sesión, con los de otras sesiones a la vista
  const u = toy({ cap: 1 });
  assert.strictEqual(S.ensure(u.opts).ok, true);
  sessionIn(u, slot(u, 1), 'sin-archivo');
  sessionFile(u, 'otra-cualquiera', process.pid);
  assert.strictEqual(S.take({ ...u.opts, branch: 'feat/b', sessionId: 'la-mia' }).path, slot(u, 1));
  // con su proceso vivo, sigue ocupándolo
  const v = toy({ cap: 1 });
  assert.strictEqual(S.ensure(v.opts).ok, true);
  sessionIn(v, slot(v, 1), 'viva');
  sessionFile(v, 'viva', process.pid);
  const ocupado = S.take({ ...v.opts, branch: 'feat/c', sessionId: 'la-mia' });
  assert.strictEqual(ocupado.ok, false);
  assert.match(ocupado.message, /otra sesión viva/);
  // un archivo de sesión que no se lee puede ser el de la viva: sigue contando
  fs.writeFileSync(path.join(v.home, '.claude', 'sessions', '1.json'), '{ roto');
  fs.rmSync(path.join(v.home, '.claude', 'sessions', `${process.pid}.json`));
  assert.strictEqual(S.take({ ...v.opts, branch: 'feat/c', sessionId: 'la-mia' }).ok, false);
});

// 🔴 Falla con: reusar el puesto con la rama, o dar uno libre, mirando sólo la transcripción: una sesión con su proceso
// vivo en el puesto, quieta más que la ventana del freno (espera una firma), queda con otra en la misma carpeta.
test('T-986 T10 Take_QuietSessionWithItsProcessInTheSlot_HoldsIt: una sesión con proceso vivo en el puesto lo ocupa aunque su transcripción esté quieta', () => {
  const t = toy({ cap: 2 });
  const a = S.take({ ...t.opts, branch: 'wt/x', owner: { name: 'primera' } });
  const dir = path.join(t.home, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'quieta', cwd: a.path, kind: 'bg' }));
  sessionIn(t, a.path, 'quieta', { ageMs: 60 * 60 * 1000 });
  const r = S.take({ ...t.opts, branch: 'wt/x', sessionId: 'la-mia' });
  assert.strictEqual(r.ok, false, `se la sacó a una sesión con proceso: ${r.message}`);
  assert.match(r.message, /quieta/);
  // ella misma sí lo retoma
  assert.strictEqual(S.take({ ...t.opts, branch: 'wt/x', sessionId: 'quieta' }).path, a.path);
});

test('T-986 T11 Claim_SameSessionOtherIdentity_NotesItAgain: un puesto suyo anotado con su conversación de antes se anota de nuevo con su nombre', () => {
  const t = toy({ cap: 1 });
  const a = S.take({ ...t.opts, branch: 'wt/h', owner: { session: 'conversacion-vieja' } });
  const c = S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' }, mine: (e) => e.session === 'conversacion-vieja' || e.name === 'Hornero' });
  assert.strictEqual(c.already, true, c.message);
  const ultima = logRows(t).pop();
  assert.deepStrictEqual([ultima.action, ultima.name, ultima.branch], ['take', 'Hornero', 'wt/h']);
  // la próxima vez la reconoce por su nombre, aunque ya no tenga la conversación de antes
  assert.strictEqual(S.claim({ ...t.opts, folder: a.path, owner: { name: 'Hornero' } }).already, true);
});
