'use strict';
// trust-folder.test.js — el dueño aprueba un repo para las sesiones de fondo con un click, y el arnés escribe UNA clave
// en ~/.claude.json, con la forma que lee la terminal. Siempre con una casa de prueba, nunca la real.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// la clave de la terminal es la ruta con /: en Windows node la arma con \
const { slashPath } = require('./lib/path-forms.js');

const ROOT = path.join(__dirname, '..', '..');
const TF = require(path.join(ROOT, 'scripts', 'tools', 'trust-folder.js'));
const realOa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));

const FIXED_NOW = Date.parse('2026-12-09T19:00:00Z');
const SESSION = 'sesion-de-prueba-1';
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: '2026-12-09T19:00:00Z', GIT_COMMITTER_DATE: '2026-12-09T19:00:00Z' };
const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: gitEnv });

function lab(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'trust-folder-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-q'], repo);
  git(['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '--allow-empty', '-m', 'x'], repo);
  return { base, home, repo, config: path.join(home, '.claude.json') };
}

const writeConfig = (file, data, mode = 0o600) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode });
const readConfig = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// el proceso de la herramienta y las aprobaciones, de juguete: lo demás (el cuadro) es el de verdad
const tree = { procesos: [] };
const fakeOw = { padres: () => [{ pid: 4242, inicio: 'x' }], esHerramienta: () => true };
function fakeOa({ found = true, consumed = true } = {}) {
  const calls = { returned: 0, consumed: 0 };
  return {
    calls,
    oa: {
      ...realOa,
      coordinadoraConfirmada: () => null,
      buscar: () => (found ? { ok: true, aprobacion: { id: 'a1', ts: new Date(FIXED_NOW).toISOString() } } : { ok: false, motivo: 'no hay un click del dueño en el cuadro' }),
      consumir: () => { calls.consumed += 1; return consumed ? { ok: true } : { ok: false, motivo: 'esa aprobación ya la usó otra firma' }; },
      devolver: () => { calls.returned += 1; },
    },
  };
}
const approve = (l, extra = {}) => TF.aprobar({ casa: l.home, env: {}, carpeta: l.repo, sesion: SESSION, ahora: FIXED_NOW, arbol: tree, ow: fakeOw, ...extra });

test('TrustFolder_TerminalKey_WindowsUppercaseDriveAndForwardSlashes_PosixUnchanged', () => {
  assert.strictEqual(TF.claveDeTerminal('c:\\Users\\dev\\repo', 'win32'), 'C:/Users/dev/repo');
  assert.strictEqual(TF.claveDeTerminal('C:/Users/dev/repo', 'win32'), 'C:/Users/dev/repo');
  assert.strictEqual(TF.claveDeTerminal('/Users/dev/repo', 'darwin'), '/Users/dev/repo');
});

test('TrustFolder_Status_CopyUsesTheMainFolder_ParentDoesNotCount', (t) => {
  const l = lab(t);
  const copy = path.join(l.base, 'repo--wt-copia');
  git(['worktree', 'add', '-q', '-b', 'wt/copia', copy], l.repo);
  // una carpeta de más arriba aprobada no cuenta: la clave es la carpeta principal del repo
  writeConfig(l.config, { projects: { [slashPath(l.base)]: { hasTrustDialogAccepted: true } } });
  const s = TF.estado({ casa: l.home, env: {}, carpeta: copy });
  assert.strictEqual(s.principal, l.repo, 'la copia apunta a la carpeta principal');
  assert.strictEqual(s.aprobada, false);
  writeConfig(l.config, { projects: { [slashPath(l.repo)]: { hasTrustDialogAccepted: true } } });
  assert.strictEqual(TF.estado({ casa: l.home, env: {}, carpeta: copy }).aprobada, true, 'la principal aprobada vale para la copia');
});

test('TrustFolder_Status_WindowsLowercaseKeyFromTheExtension_IsNotApproved', (t) => {
  const l = lab(t);
  // la respuesta de git (sin bare, la carpeta de trabajo, el .git común) y una ruta real de Windows, en minúscula
  const winGit = (args) => (args.includes('--is-bare-repository') ? { status: 0, stdout: 'false\n' } : { status: 0, stdout: 'c:/Users/dev/repo\nc:/Users/dev/repo/.git\n' });
  const winReal = (p) => (p === l.repo ? 'c:\\Users\\dev\\repo' : p.replace(/\//g, '\\'));
  writeConfig(l.config, { projects: { 'c:/Users/dev/repo': { hasTrustDialogAccepted: true } } });
  const s = TF.estado({ casa: l.home, env: {}, carpeta: l.repo, platform: 'win32', git: winGit, real: winReal });
  assert.strictEqual(s.clave, 'C:/Users/dev/repo');
  assert.deepStrictEqual([s.aprobada, s.enLaExtension], [false, true], 'la de la extensión, en minúscula, no la lee la terminal');
  writeConfig(l.config, { projects: { 'C:/Users/dev/repo': { hasTrustDialogAccepted: true } } });
  assert.strictEqual(TF.estado({ casa: l.home, env: {}, carpeta: l.repo, platform: 'win32', git: winGit, real: winReal }).aprobada, true);
});

test('TrustFolder_Approve_WithoutClick_WritesNothingAndShowsTheBox', (t) => {
  const l = lab(t);
  writeConfig(l.config, { other: 1, projects: {} });
  const before = fs.readFileSync(l.config, 'utf8');
  const { oa, calls } = fakeOa({ found: false });
  const r = approve(l, { oa });
  assert.strictEqual(r.codigo, 1);
  assert.match(r.texto, /AskUserQuestion/);
  assert.match(r.texto, /firma trust-folder · sesión sesion-de-prueba-1 · código [0-9a-f]{12}/);
  assert.strictEqual(fs.readFileSync(l.config, 'utf8'), before, 'sin el click no escribe nada');
  assert.strictEqual(calls.consumed, 0);
});

test('TrustFolder_Approve_WithClick_WritesOneKeyKeepsTheRestBacksUpAndKeepsMode', (t) => {
  const l = lab(t);
  const original = { numStartups: 7, projects: { '/otra/carpeta': { hasTrustDialogAccepted: true, allowedTools: ['x'] }, [slashPath(l.repo)]: { history: ['h'] } } };
  // permisos distintos de los de fábrica (0600): así se ve que se conservan
  writeConfig(l.config, original, 0o640);
  if (process.platform !== 'win32') fs.chmodSync(l.config, 0o640);
  const before = fs.readFileSync(l.config, 'utf8');
  const { oa, calls } = fakeOa();
  const r = approve(l, { oa });
  assert.strictEqual(r.codigo, 0, r.texto);
  assert.strictEqual(calls.consumed, 1, 'el click se usa una vez');
  const after = readConfig(l.config);
  assert.deepStrictEqual(after, { ...original, projects: { ...original.projects, [slashPath(l.repo)]: { history: ['h'], hasTrustDialogAccepted: true } } }, 'sólo cambia esa clave');
  const backups = fs.readdirSync(l.home).filter((n) => /^\.claude\.json\.tycon-trust-.*\.bak$/.test(n));
  assert.strictEqual(backups.length, 1);
  assert.strictEqual(fs.readFileSync(path.join(l.home, backups[0]), 'utf8'), before, 'la copia es el archivo de antes');
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(l.config).mode & 0o777, 0o640, 'conserva los permisos');
  // ya aprobada: no pide otro click ni escribe
  const second = approve(l, { oa: fakeOa({ found: false }).oa });
  assert.strictEqual(second.codigo, 0);
  assert.match(second.texto, /ya está aprobada/);
});

test('TrustFolder_Approve_NotARepo_OrUnreadableConfig_WritesNothing', (t) => {
  const l = lab(t);
  const plain = path.join(l.base, 'sin-repo');
  fs.mkdirSync(plain);
  const { oa, calls } = fakeOa();
  const r = approve(l, { oa, carpeta: plain });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.texto, /no es un repo de git/);
  assert.ok(!fs.existsSync(l.config), 'no crea el archivo');
  fs.writeFileSync(l.config, '{ roto');
  const broken = approve(l, { oa });
  assert.strictEqual(broken.codigo, 2);
  assert.strictEqual(fs.readFileSync(l.config, 'utf8'), '{ roto', 'un archivo que no es JSON no se toca');
  assert.strictEqual(calls.consumed, 0);
});

test('TrustFolder_Approve_ClickAlreadyUsed_OrNoSession_WritesNothing', (t) => {
  const l = lab(t);
  writeConfig(l.config, { projects: {} });
  const before = fs.readFileSync(l.config, 'utf8');
  assert.strictEqual(approve(l, { oa: fakeOa({ consumed: false }).oa }).codigo, 1);
  assert.strictEqual(approve(l, { oa: fakeOa().oa, sesion: '' }).codigo, 2);
  assert.strictEqual(fs.readFileSync(l.config, 'utf8'), before);
});

test('TrustFolder_WriteApproved_ChangedWhileWriting_RetriesFromTheNewText', (t) => {
  const l = lab(t);
  writeConfig(l.config, { projects: {} });
  // Claude Code reescribe el archivo entre la lectura y el reemplazo: la escritura se rearma sobre lo nuevo
  const realRename = fs.renameSync;
  let first = true;
  const realWrite = fs.writeFileSync;
  t.after(() => { fs.writeFileSync = realWrite; fs.renameSync = realRename; });
  fs.writeFileSync = function patched(file, ...rest) {
    const out = realWrite.call(fs, file, ...rest);
    if (first && /\.tmp$/.test(String(file))) { first = false; realWrite.call(fs, l.config, `${JSON.stringify({ projects: {}, addedMeanwhile: true }, null, 2)}\n`); }
    return out;
  };
  const w = TF.anotarAprobada(l.config, l.repo, { ahora: FIXED_NOW });
  assert.strictEqual(w.ok, true, w.motivo);
  const after = readConfig(l.config);
  assert.strictEqual(after.addedMeanwhile, true, 'lo que escribió Claude Code entre medio queda');
  assert.strictEqual(after.projects[l.repo].hasTrustDialogAccepted, true);
});

test('TrustFolder_MainFolder_RefusesASubfolderABareRepoAndAPlainFolder', (t) => {
  const l = lab(t);
  const sub = path.join(l.repo, 'adentro');
  fs.mkdirSync(sub);
  assert.match(TF.carpetaPrincipal(sub).problema, /subcarpeta del repo/, 'una subcarpeta no aprueba el repo entero');
  const bare = path.join(l.base, 'pelado');
  git(['init', '-q', '--bare', bare], l.base);
  assert.match(TF.carpetaPrincipal(bare).problema, /sin carpeta de trabajo/);
  assert.strictEqual(TF.carpetaPrincipal(l.repo).principal, l.repo);
  // un submódulo: se aprueba el repo de arriba
  const other = path.join(l.base, 'otro');
  fs.mkdirSync(other);
  git(['init', '-q'], other);
  git(['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '--allow-empty', '-m', 'x'], other);
  git(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', other, 'modulo'], l.repo);
  assert.match(TF.carpetaPrincipal(path.join(l.repo, 'modulo')).problema, /submódulo/);
});

test('TrustFolder_WriteApproved_SymlinkedConfig_KeepsTheLinkAndUpdatesItsTarget', (t) => {
  if (process.platform === 'win32') { t.skip('un enlace de archivo en Windows pide modo desarrollador'); return; }
  const l = lab(t);
  const target = path.join(l.base, 'config-de-verdad.json');
  writeConfig(target, { projects: {} });
  fs.symlinkSync(target, l.config);
  const w = TF.anotarAprobada(l.config, l.repo, { ahora: FIXED_NOW });
  assert.strictEqual(w.ok, true, w.motivo);
  assert.ok(fs.lstatSync(l.config).isSymbolicLink(), 'el enlace queda como estaba');
  assert.strictEqual(readConfig(target).projects[l.repo].hasTrustDialogAccepted, true, 'se escribe el destino');
});

test('TrustFolder_DefaultHome_IsTheAccountHome_NotTheEnvironment', (t) => {
  const before = process.env.HOME;
  t.after(() => { if (before === undefined) delete process.env.HOME; else process.env.HOME = before; });
  process.env.HOME = path.join(os.tmpdir(), 'casa-falsa-del-agente');
  // la casa de la cuenta es la que responde real-home.js: en una suite, el cambio de casa de las pruebas la cambia por la
  // de prueba, pero nunca sigue a HOME
  const cuenta = require(path.join(ROOT, 'scripts', 'lib', 'real-home.js')).casaDeLaCuenta();
  assert.strictEqual(TF.casaPorDefecto(), cuenta, 'el click se busca en la casa de la cuenta, aunque cambie HOME');
  assert.notStrictEqual(TF.casaPorDefecto(), process.env.HOME, 'no sigue a HOME');
});
