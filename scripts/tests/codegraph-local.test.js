'use strict';
// codegraph-local.test.js — CodeGraph leaves nothing to commit in a shared repo and says what it leaves on: the index goes
// to git's local exclude (never to .gitignore), the pipeline's hint names the harness installer, --no-auto removes the
// session hook, and the closing text and the plan line say what the automatic mode does. A worktree builds no index of its
// own, the registration carries no path, and opening and closing a session in a worktree stays under a disk cap.
// Nothing reads the real HOME: homes, repos and binaries are toys.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const H = require(path.join(ROOT, 'scripts', 'setup', 'harness.js'));
const P = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'));
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'codegraph-session-hook.sh');
const INSTALLER = path.join(ROOT, 'scripts', 'setup', 'install-codegraph.sh');

const onWindows = process.platform === 'win32' ? 'los binarios falsos y los guiones son de sh' : false;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// A repo with one commit and a shared .gitignore.
function repo(gitignore = 'node_modules/\n') {
  const dir = tmp('cgl-repo-');
  execFileSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(dir, '.gitignore'), gitignore);
  fs.writeFileSync(path.join(dir, 'a.js'), 'export const a = 1;\n');
  const id = ['-c', 'user.name=t', '-c', `user.email=t${'@'}acme.example`, '-c', 'maintenance.auto=false'];
  execFileSync('git', ['-C', dir, ...id, 'add', '-A']);
  execFileSync('git', ['-C', dir, ...id, 'commit', '-qm', 'x'], { env: { ...process.env, GIT_AUTHOR_DATE: '2026-10-20T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-20T12:00:00Z' } });
  return dir;
}
const excludeOf = (dir) => {
  const p = execFileSync('git', ['-C', dir, 'rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8' }).trim();
  const abs = path.isAbsolute(p) ? p : path.join(dir, p);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
};
// Fake codegraph (init makes .codegraph/), claude and npm first in the PATH; the real node, python3 and git after.
function fakeBin() {
  const bin = tmp('cgl-bin-');
  fs.writeFileSync(path.join(bin, 'codegraph'), '#!/bin/sh\ncase "$1" in init) mkdir -p "${3:-$PWD}/.codegraph" ;; --version) echo 1.6.2 ;; esac\nexit 0\n', { mode: 0o755 });
  for (const n of ['claude', 'npm']) fs.writeFileSync(path.join(bin, n), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return bin;
}
const envWith = (bin, home) => ({ HOME: home, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) });
const runHook = (cwd, bin, home) => spawnSync('bash', [HOOK], { cwd, env: envWith(bin, home), encoding: 'utf8', input: '' });
const runInstaller = (args, cwd, bin, home) => spawnSync('bash', [INSTALLER, ...args], { cwd, env: envWith(bin, home), encoding: 'utf8', input: '' });

test('T1 Hook_ExcludeYNoGitignore @story-8.75.1 @ac-1: el gancho deja .codegraph/ en el exclude local y no toca el .gitignore', { skip: onWindows }, () => {
  for (const gi of ['node_modules/\n', 'node_modules/\n.codegraph/\n']) {
    const dir = repo(gi);
    runHook(dir, fakeBin(), tmp('cgl-home-'));
    assert.strictEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), gi, 'el .gitignore queda como estaba');
    assert.match(excludeOf(dir), /^\.codegraph\/$/m);
    assert.strictEqual(execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }), '', 'nada para subir');
  }
});

// A worktree of `main`, beside it.
function worktreeOf(main, name = 'otra') {
  const wt = path.join(tmp('cgl-wt-'), 'wt');
  execFileSync('git', ['-C', main, 'worktree', 'add', '-q', '-b', name, wt]);
  return wt;
}

test('T2 Hook_WorktreeYUnaVez @story-8.75.1 @ac-1: en un worktree con índice propio va al exclude que git usa, una sola vez', { skip: onWindows }, () => {
  const wt = worktreeOf(repo());
  const bin = fakeBin();
  const home = tmp('cgl-home-');
  fs.mkdirSync(path.join(wt, '.codegraph'));
  runHook(wt, bin, home);
  fs.rmSync(path.join(wt, '.codegraph', '.tycon-setup-done'));
  runHook(wt, bin, home);
  assert.strictEqual((excludeOf(wt).match(/^\.codegraph\/$/gm) || []).length, 1, excludeOf(wt));
  assert.strictEqual(execFileSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8' }), '');
});

test('T3 Instalador_ExcludeYSinRepo @story-8.75.1 @ac-1 @ac-2: el instalador usa el exclude; sin repo no escribe nada y lo dice', { skip: onWindows }, () => {
  const dir = repo();
  const r = runInstaller(['--repo', '--no-auto', dir], dir, fakeBin(), tmp('cgl-home-'));
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'node_modules/\n');
  assert.match(excludeOf(dir), /^\.codegraph\/$/m);
  // a folder that is not a repo: nothing written, one line that says so
  const loose = tmp('cgl-suelta-');
  fs.writeFileSync(path.join(loose, 'package.json'), '{}\n');
  fs.writeFileSync(path.join(loose, '.gitignore'), 'x/\n');
  const s = runInstaller(['--repo', '--no-auto', loose], loose, fakeBin(), tmp('cgl-home-'));
  assert.strictEqual(s.status, 0, s.stdout + s.stderr);
  assert.strictEqual(fs.readFileSync(path.join(loose, '.gitignore'), 'utf8'), 'x/\n');
  assert.match(s.stdout + s.stderr, /no es un repo de git: no anoté \.codegraph\//);
  // a project folder inside a repo: the index lives in that repo, so it goes to that repo's exclude and nothing is left to commit
  const outer = repo();
  const inner = path.join(outer, 'plugins', 'uno');
  fs.mkdirSync(inner, { recursive: true });
  fs.writeFileSync(path.join(inner, 'package.json'), '{}\n');
  execFileSync('git', ['-C', outer, '-c', 'user.name=t', '-c', `user.email=t${'@'}acme.example`, 'add', '-A']);
  execFileSync('git', ['-C', outer, '-c', 'user.name=t', '-c', `user.email=t${'@'}acme.example`, 'commit', '-qm', 'y']);
  const n = runInstaller(['--repo', '--no-auto', inner], inner, fakeBin(), tmp('cgl-home-'));
  assert.strictEqual(n.status, 0, n.stdout + n.stderr);
  assert.match(excludeOf(outer), /^\.codegraph\/$/m);
  assert.strictEqual(fs.readFileSync(path.join(outer, '.gitignore'), 'utf8'), 'node_modules/\n');
  assert.strictEqual(execFileSync('git', ['-C', outer, 'status', '--porcelain'], { encoding: 'utf8' }), '');
});

test('T4 Pipeline_AvisoNombraElInstalador @story-8.75.1 @ac-3: el aviso de herramientas faltantes nombra el instalador del arnés', () => {
  // the binary is there but the session has no server: the hint says how to wire it
  const out = P.computeToolingExpected(tmp('cgl-r-'), { integrations: { codegraph: true }, exec: () => '/usr/local/bin/codegraph\n', skillsDir: tmp('cgl-s-') });
  const cg = (out.expected || out).find((e) => e.name === 'codegraph');
  assert.ok(cg, JSON.stringify(out));
  const text = JSON.stringify(cg);
  assert.match(text, /install-codegraph/);
  assert.doesNotMatch(text, /`codegraph install`/);
});

test('T5 NoAuto_SacaElGancho @story-8.75.1 @ac-4: --no-auto saca el gancho de arranque y deja los demás', { skip: onWindows }, () => {
  const home = tmp('cgl-home-');
  fs.mkdirSync(path.join(home, '.claude'));
  const settings = path.join(home, '.claude', 'settings.json');
  const other = { type: 'command', command: 'node otro.js' };
  fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [other] }, { hooks: [{ type: 'command', command: 'bash "/x/codegraph-session-hook.sh"', async: true }] }] }, model: 'opus' }));
  const r = runInstaller(['--tool-only', '--no-auto'], tmp('cgl-cwd-'), fakeBin(), home);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepStrictEqual(after.hooks.SessionStart, [{ hooks: [other] }]);
  assert.strictEqual(after.model, 'opus');
  assert.match(r.stdout, /saqué el modo automático/);
});

test('T6 Cierre_DiceModoSacarYReiniciar @story-8.75.1 @ac-5: al cerrar dice qué hace el modo automático, cómo sacarlo y que hay que reiniciar', { skip: onWindows }, () => {
  const r = runInstaller(['--tool-only'], tmp('cgl-cwd-'), fakeBin(), tmp('cgl-home-'));
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  for (const words of ['al abrir una sesión en un repo', 'lo indexa y lo registra', 'no corre en cada mensaje', '--no-auto', 'reiniciá Claude Code', 'aprobá el servidor']) {
    assert.ok(r.stdout.includes(words), `${words}\n${r.stdout}`);
  }
});

test('T7 Plan_DiceModoAutomatico y Ps1_MismoTexto @story-8.75.1 @ac-1 @ac-5 @ac-6: el renglón del plan, la nota del arnés y los .ps1', { skip: onWindows }, () => {
  // the real plan, with the team profile on and no binary
  const prof = tmp('cgl-prof-');
  fs.writeFileSync(path.join(prof, 'team-profile.json'), JSON.stringify({ integrations: { codegraph: true } }));
  const env = { HOME: tmp('cgl-home-'), PATH: [tmp('cgl-empty-'), '/usr/bin', '/bin'].join(path.delimiter), TYCON_PROFILE: path.join(prof, 'team-profile.json') };
  const out = H.installQuestions({ home: env.HOME, env, opts: { profile: 'minimal' }, tree: ROOT }, ROOT, null);
  assert.ok((out.head || []).some((l) => /CodeGraph: tu organización lo usa.*modo automático.*al abrir una sesión en un repo/.test(l)), JSON.stringify(out.head));
  // the note after a successful install
  const tree = tmp('cgl-tree-');
  fs.mkdirSync(path.join(tree, 'scripts', 'setup'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'scripts', 'setup', 'install-codegraph.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.match(H.codegraphInstall({ tree, env: { PATH: process.env.PATH, HOME: tmp('cgl-home-') } }).note, /reiniciá Claude Code y aprobá el servidor.*--no-auto/);
  for (const f of ['scripts/setup/install-codegraph.ps1', 'scripts/hooks/codegraph-session-hook.ps1']) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(t, /--git-path['" ,]+info\/exclude/, f);
    assert.doesNotMatch(t, /Add-Content -LiteralPath \$Gi/, f);
  }
  const ps1 = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'install-codegraph.ps1'), 'utf8');
  for (const words of ['al abrir una sesión en un repo', 'no corre en cada mensaje', '-NoAuto', 'reiniciá Claude Code', 'saqué el modo automático']) assert.ok(ps1.includes(words), words);
});

// A bin folder whose fake `claude` ends `mcp add` with the given code; without `claude` when claudeExit is null.
function binWithClaude(claudeExit) {
  const bin = fakeBin();
  fs.rmSync(path.join(bin, 'claude'));
  if (claudeExit !== null) fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n[ "$2" = add ] && exit ${claudeExit}\nexit 0\n`, { mode: 0o755 });
  return bin;
}
const marker = (dir) => fs.existsSync(path.join(dir, '.codegraph', '.tycon-setup-done'));
// Only the toy bin and the system folders: a real `claude` installed next to node must not leak into these cases.
const closedEnv = (bin, home) => ({ HOME: home, PATH: [bin, '/usr/bin', '/bin'].join(path.delimiter) });
const runHookClosed = (cwd, bin, home) => spawnSync('bash', [HOOK], { cwd, env: closedEnv(bin, home), encoding: 'utf8', input: '' });

test('T8 Hook_MarcaSoloTrasRegistrar: la marca de listo se escribe sólo si el registro del servidor salió bien, y se reintenta', { skip: onWindows }, () => {
  const dir = repo();
  const home = tmp('cgl-home-');
  runHookClosed(dir, binWithClaude(1), home);
  assert.ok(fs.existsSync(path.join(dir, '.codegraph')), 'indexa aunque el registro falle');
  assert.strictEqual(marker(dir), false, 'registro fallido: sin marca, la próxima sesión lo reintenta');
  runHookClosed(dir, binWithClaude(0), home);
  assert.strictEqual(marker(dir), true, 'registro bueno: queda la marca');
  // without the claude CLI the index is the whole job: it indexes and marks
  const solo = repo();
  runHookClosed(solo, binWithClaude(null), home);
  assert.ok(fs.existsSync(path.join(solo, '.codegraph')), 'sin claude indexa igual');
  assert.strictEqual(marker(solo), true, 'sin claude, con el índice hecho, queda la marca');
});

const PWSH_BIN = spawnSync('sh', ['-c', 'command -v pwsh'], { encoding: 'utf8' }).stdout.trim();
const HOOK_PS1 = path.join(ROOT, 'scripts', 'hooks', 'codegraph-session-hook.ps1');
const runHookPs1 = (cwd, bin, home) => spawnSync(PWSH_BIN, ['-NoProfile', '-NonInteractive', '-File', HOOK_PS1], { cwd, env: closedEnv(bin, home), encoding: 'utf8', input: '' });

test('T9 HookPs1_IndexaSinClaudeYMarcaSoloTrasRegistrar: el gancho de Windows indexa sin claude y marca sólo tras registrar', { skip: onWindows || (!PWSH_BIN && 'sin pwsh') }, () => {
  const home = tmp('cgl-home-');
  const solo = repo();
  runHookPs1(solo, binWithClaude(null), home);
  assert.ok(fs.existsSync(path.join(solo, '.codegraph')), 'sin claude indexa igual');
  assert.strictEqual(marker(solo), true, 'sin claude, con el índice hecho, queda la marca');
  const dir = repo();
  runHookPs1(dir, binWithClaude(1), home);
  assert.ok(fs.existsSync(path.join(dir, '.codegraph')));
  assert.strictEqual(marker(dir), false, 'registro fallido: sin marca');
  runHookPs1(dir, binWithClaude(0), home);
  assert.strictEqual(marker(dir), true, 'registro bueno: queda la marca');
});

// ── T-721: el instalador de Windows encuentra codegraph en la carpeta de globales de npm ──────────────────────────────
// En un usuario nuevo de Windows, `npm install -g` deja codegraph en %APPDATA%\npm, que el instalador de Node sumó al PATH
// sólo del usuario que lo instaló (y una ventana abierta antes tampoco la ve): el instalador salía con «codegraph no quedó
// en PATH» y había que preguntarle a la persona. Ahora lo busca en `npm config get prefix` y lo suma a la sesión. Con
// pwsh en Mac y Linux la carpeta es <prefijo>/bin, como en npm; en Windows, el prefijo mismo.
const INSTALLER_PS1 = path.join(ROOT, 'scripts', 'setup', 'install-codegraph.ps1');
test('T10 InstallerPs1_FindsCodegraphInNpmPrefix: codegraph instalado fuera del PATH de la sesión se encuentra en la carpeta de globales de npm', { skip: onWindows || (!PWSH_BIN && 'sin pwsh') }, () => {
  const home = tmp('cgl-home-');
  const prefix = tmp('cgl-npm-prefix-');
  const bin = tmp('cgl-bin-');
  // npm de prueba: `config get prefix` dice el prefijo; `install -g` deja codegraph en <prefijo>/bin (fuera del PATH)
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh
case "$1" in
  config) echo "${prefix}" ;;
  install) mkdir -p "${prefix}/bin"; printf '#!/bin/sh\\n[ "$1" = --version ] && echo 1.6.2\\nexit 0\\n' > "${prefix}/bin/codegraph"; chmod +x "${prefix}/bin/codegraph" ;;
esac
exit 0
`, { mode: 0o755 });
  // sin `claude` de consola: quien usa sólo la extensión de VS Code no lo tiene, y -ToolOnly no lo usa
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const r = spawnSync(PWSH_BIN, ['-NoProfile', '-NonInteractive', '-File', INSTALLER_PS1, '-ToolOnly', '-NoAuto'],
    { cwd: home, env: closedEnv(bin, home), encoding: 'utf8', input: '' });
  const out = `${r.stdout}${r.stderr}`;
  assert.strictEqual(r.status, 0, out);
  assert.doesNotMatch(out, /no quedo en PATH/);
  assert.ok(out.includes(path.join(prefix, 'bin', 'codegraph')), `dice la ruta donde lo encontró:\n${out}`);
});

test('T11 HarnessNote_SaysThePathWasAdded: si el instalador de Windows sumó la carpeta de npm al PATH, la nota del arnés lo dice y pide reabrir VS Code', { skip: onWindows || (!PWSH_BIN && 'sin pwsh') }, () => {
  // 🔴 rojo si: con salida 0 la nota es fija y el aviso se pierde; la persona reinicia Claude Code en la misma ventana,
  // el gancho no ve codegraph y sale callado
  const tree = tmp('cgl-tree-');
  fs.mkdirSync(path.join(tree, 'scripts', 'setup'), { recursive: true });
  const said = 'sume C:\\Users\\nuevo\\AppData\\Roaming\\npm (los programas globales de npm) al PATH del usuario: las ventanas abiertas antes lo ven al reabrirse.';
  fs.writeFileSync(path.join(tree, 'scripts', 'setup', 'install-codegraph.ps1'), `Write-Host "   ${said}"\nexit 0\n`);
  const env = { PATH: [path.dirname(PWSH_BIN), '/usr/bin', '/bin'].join(path.delimiter), HOME: tmp('cgl-home-') };
  const r = H.codegraphInstall({ tree, env, platform: 'win32' });
  assert.strictEqual(r.ok, true, r.note);
  assert.ok(r.note.includes(said), r.note);
  assert.match(r.note, /reabrí VS Code/i);
  // la carpeta ya estaba en el PATH del usuario, pero la ventana es de antes: también pide reabrir
  const already = 'sume C:\\Users\\nuevo\\AppData\\Roaming\\npm (los programas globales de npm) a esta sesion: ya estaba en el PATH del usuario, y las ventanas abiertas antes lo ven al reabrirse.';
  fs.writeFileSync(path.join(tree, 'scripts', 'setup', 'install-codegraph.ps1'), `Write-Host "   ${already}"\nexit 0\n`);
  assert.match(H.codegraphInstall({ tree, env, platform: 'win32' }).note, /a esta sesion.*reabrí VS Code/i);
  // si el aviso a Windows no salió, reabrir VS Code no alcanza: pide cerrar la sesión de Windows
  const noBroadcast = `${said} (no pude avisarle a Windows: las ventanas nuevas lo ven despues de cerrar sesion)`;
  fs.writeFileSync(path.join(tree, 'scripts', 'setup', 'install-codegraph.ps1'), `Write-Host "   ${noBroadcast}"\nexit 0\n`);
  const closed = H.codegraphInstall({ tree, env, platform: 'win32' }).note;
  assert.match(closed, /Cerrá la sesión de Windows/);
  assert.doesNotMatch(closed, /Reabrí VS Code/);
  // sin ese renglón, la nota de siempre
  fs.writeFileSync(path.join(tree, 'scripts', 'setup', 'install-codegraph.ps1'), 'exit 0\n');
  assert.doesNotMatch(H.codegraphInstall({ tree, env, platform: 'win32' }).note, /PATH del usuario/);
});

test('T12 InstallerSh_ToolOnlyWithoutConsoleCli: con --tool-only, el instalador de Mac y Linux no exige el CLI de consola', { skip: onWindows }, () => {
  // 🔴 rojo si: --tool-only (lo que corre la instalación del arnés) sale 1 sin el CLI de consola, que sólo hace falta
  // para registrar repos: quien usa sólo la extensión de VS Code se queda sin CodeGraph
  const home = tmp('cgl-home-');
  // una carpeta con node, npm y codegraph de prueba y sin el CLI: la de node de la máquina puede traerlo, así que no va
  const bin = binWithClaude(null);
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const r = spawnSync('bash', [INSTALLER, '--tool-only', '--no-auto'], { cwd: home, env: closedEnv(bin, home), encoding: 'utf8', input: '' });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /no esta en PATH/);
});

// ── worktrees: no index of their own, and one registration that serves every worktree of the repo ────────────────────
// The toy codegraph writes a 5 MB index (a real one takes about 500 MB) and both programs log how they were called.
const INDEX_BYTES = 5 * 1024 * 1024;
function loggingBin() {
  const bin = tmp('cgl-bin-');
  const log = path.join(bin, 'calls.txt');
  fs.writeFileSync(log, '');
  fs.writeFileSync(path.join(bin, 'codegraph'), `#!/bin/sh\necho "codegraph $*" >> "${log}"\n[ "$1" = init ] && mkdir -p "$3/.codegraph" && head -c ${INDEX_BYTES} /dev/zero > "$3/.codegraph/codegraph.db"\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
  const calls = () => { const t = fs.readFileSync(log, 'utf8'); fs.writeFileSync(log, ''); return t; };
  return { bin, calls };
}
const hasIndex = (dir) => fs.existsSync(path.join(dir, '.codegraph'));
const VARIANTS = [['sh', runHookClosed, false], ['ps1', runHookPs1, !PWSH_BIN && 'sin pwsh']];

for (const [name, run, skip] of VARIANTS) {
  test(`T13 Hook_WorktreeNoArmaIndice (${name}): una copia de trabajo no arma su índice, y el registro no lleva la ruta de ninguna`, { skip: onWindows || skip }, () => {
    // 🔴 rojo si: cada copia arma el suyo (500 MB cada una), o el registro, que Claude Code comparte entre las copias de un
    // repo, lleva la ruta de una: las demás contestan con el código de otra rama
    const home = tmp('cgl-home-');
    const { bin, calls } = loggingBin();
    const main = repo();
    const wt = worktreeOf(main);
    const nested = path.join(main, '.claude', 'worktrees', 'adentro');
    execFileSync('git', ['-C', main, 'worktree', 'add', '-q', '-b', 'adentro', nested]);
    run(wt, bin, home);
    assert.strictEqual(hasIndex(wt), false, 'la copia queda sin índice');
    const first = calls();
    assert.match(first, /claude mcp add codegraph -- \S+ serve --mcp\n/);
    assert.doesNotMatch(first, /--path|codegraph init/);
    run(wt, bin, home);
    run(nested, bin, home);
    assert.strictEqual(hasIndex(nested), false, 'tampoco la que vive adentro del clon');
    assert.strictEqual(calls(), '', 'ya registrado: las demás copias salen al instante');
    // the main checkout keeps its own index
    run(main, bin, home);
    assert.ok(marker(main), 'el clon principal arma el suyo');
    assert.match(calls(), /codegraph init/);
    // a worktree whose person ran `codegraph init` keeps using its own
    fs.mkdirSync(path.join(wt, '.codegraph'));
    run(wt, bin, home);
    assert.ok(marker(wt), 'la que tiene el suyo, armado por la persona, lo conserva');
    assert.doesNotMatch(calls(), /--path|codegraph init/);
  });

  test(`T14 Hook_RegistroViejoSeCorrige (${name}): un repo ya preparado, con el registro de antes, se registra una vez sin ruta y sin volver a indexar`, { skip: onWindows || skip }, () => {
    const home = tmp('cgl-home-');
    const { bin, calls } = loggingBin();
    const main = repo();
    fs.mkdirSync(path.join(main, '.codegraph'));
    fs.writeFileSync(path.join(main, '.codegraph', '.tycon-setup-done'), '');
    // a session without the claude CLI (Codex) registers nothing, so the correction stays pending
    run(main, binWithClaude(null), home);
    run(main, bin, home);
    const once = calls();
    assert.match(once, /claude mcp add codegraph -- \S+ serve --mcp\n/);
    assert.doesNotMatch(once, /--path|codegraph init/);
    run(main, bin, home);
    assert.strictEqual(calls(), '', 'la segunda vez, nada');
    assert.strictEqual(execFileSync('git', ['-C', main, 'status', '--porcelain'], { encoding: 'utf8' }), '', 'nada para subir');
  });
}

for (const [name, launch, flag, skip] of [
  ['sh', ['bash', INSTALLER, '--no-auto'], { repo: '--repo', container: '--container' }, false],
  ['ps1', [PWSH_BIN, '-NoProfile', '-NonInteractive', '-File', INSTALLER_PS1, '-NoAuto'], { repo: '-Repo', container: '-Container' }, !PWSH_BIN && 'sin pwsh'],
]) {
  test(`T15 Instalador_RegistroSinRuta (${name}): el instalador registra un repo suelto sin ruta; los de un contenedor la llevan`, { skip: onWindows || skip }, () => {
    const { bin, calls } = loggingBin();
    fs.symlinkSync(process.execPath, path.join(bin, 'node'));
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const install = (mode, dir) => {
      const r = spawnSync(launch[0], [...launch.slice(1), flag[mode], dir], { cwd: dir, env: closedEnv(bin, tmp('cgl-home-')), encoding: 'utf8', input: '' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return calls();
    };
    assert.match(install('repo', repo()), /claude mcp add codegraph -- \S+ serve --mcp\n/);
    const container = tmp('cgl-cont-');
    fs.mkdirSync(path.join(container, 'uno'));
    fs.writeFileSync(path.join(container, 'uno', 'package.json'), '{}\n');
    assert.match(install('container', container), /claude mcp add codegraph-uno -- \S+ serve --mcp --path \S+uno\n/);
  });
}

// What a session leaves on disk: the start and end hooks of the harness list, plus the CodeGraph one, in a toy worktree.
const SESSION_CAP = 1024 * 1024;
const sizeOf = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile())
  .reduce((n, e) => { try { return n + fs.statSync(path.join(e.parentPath, e.name)).size; } catch (_) { return n; } }, 0);

test('T16 Sesion_NoLlenaElDisco: abrir y cerrar una sesión en una copia de trabajo deja menos de 1 MB', { skip: onWindows }, () => {
  // 🔴 rojo si: un gancho de arranque o de cierre deja en la copia, en el repo o en la casa algo que crece con cada sesión
  const home = tmp('cgl-home-');
  const { bin } = loggingBin();
  const main = repo();
  const wt = worktreeOf(main);
  const total = () => sizeOf(home) + sizeOf(main) + sizeOf(wt);
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8')).hooks
    .filter((h) => !h.asyncRewake && /^@tcg:.+\.js$/.test(h.spec));
  const before = total();
  const grew = {};
  const measure = (label, fn) => { const was = total(); fn(); const n = total() - was; if (n > 0) grew[label] = n; };
  const fire = (event) => {
    const list = hooks.filter((h) => h.event === event);
    assert.ok(list.length, `la lista trae ganchos de ${event}`);
    for (const h of list) {
      measure(h.spec, () => {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hooks', h.spec.slice('@tcg:'.length))], { cwd: wt, env: { ...closedEnv(bin, home), USERPROFILE: home }, encoding: 'utf8', timeout: 60000, input: JSON.stringify({ session_id: 'cgl-1', cwd: wt, hook_event_name: event, source: 'startup' }) });
        assert.strictEqual(r.status, 0, `${h.spec}: ${r.stderr}`);
      });
    }
  };
  fire('SessionStart');
  measure('codegraph-session-hook.sh', () => runHookClosed(wt, bin, home));
  const opened = total() - before;
  assert.ok(opened < SESSION_CAP, `al abrir quedaron ${opened} bytes: ${JSON.stringify(grew)}`);
  fire('SessionEnd');
  const closed = total() - before;
  assert.ok(closed < SESSION_CAP, `al cerrar quedaron ${closed} bytes: ${JSON.stringify(grew)}`);
  // the measure sees an index when there is one: the main checkout builds its own and goes over the cap
  runHookClosed(main, bin, home);
  assert.ok(total() - before > SESSION_CAP, 'la medición ve los 5 MB del índice del clon principal');
});
