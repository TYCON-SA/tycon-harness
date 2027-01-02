'use strict';

/**
 * tooling-portable.test.js — las herramientas del pipeline se buscan y se lanzan igual en los tres sistemas (T72).
 *
 * LO QUE CUBRE.
 *   · `pipeline.js tooling-expected` busca cada herramienta con `where` en Windows y con `which` (por el PATH, sin
 *     ruta fija) en Mac y Linux. Con la ruta fija `/usr/bin/which`, que en Windows no existe, todas saldrían «no
 *     está», también las instaladas, y el pipeline mandaría a instalar lo que ya está.
 *   · `marker.js run-check <check> -- bash …` no lanza `bash` por su nombre. En Windows el primero del PATH puede ser
 *     el lanzador de WSL (abre una distribución de Linux que no ve una ruta `C:/…`, o no está instalada). Un
 *     `bash` en Windows se lanza con el que devuelve `findGitBash()` del arnés (`scripts/lib/git-bash.js`); si no hay,
 *     el check sale rojo con el motivo, nunca con otro bash.
 *   · En Windows `npx` es un `.cmd` que Node no lanza sin shell (va por el bash de
 *     Git, y `canLaunch()` —lo que mira test-gate.sh antes de la salida 5— lo ve igual); una ruta absoluta sin `.exe`
 *     tiene que probar las extensiones, o saldría «no está»; y estas pruebas tienen que estar en scripts/tests/suites.json.
 *
 * La plataforma se inyecta: se mide la lógica, no el sistema (lo que sólo se ve en Windows lo mide el agente).
 * 🔴 Nada acá toca el HOME real: el caso de la línea de comandos corre con un HOME propio.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/tooling-portable.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const HARNESS = path.resolve(SCRIPTS, '..', '..', '..');
const portable = require(path.join(SCRIPTS, 'lib', 'portable-tools.js'));
const { computeToolingExpected } = require(path.join(SCRIPTS, 'pipeline.js'));

/** Un `execFileSync` de mentira: anota cada llamada y contesta según la herramienta pedida. */
function fakeExec(answers) {
  const calls = [];
  const exec = (file, args) => {
    calls.push([file, ...args]);
    const a = answers[args[0]];
    if (a === undefined) { const e = new Error('no está'); e.status = 1; throw e; }
    return a;
  };
  return { exec, calls };
}

test('Tooling_FindsToolsOnEveryPlatform_RunCheckUsesGitBash', async (t) => {
  await t.test('tooling-expected: where en Windows, which en Mac y Linux, sin ruta fija', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tooling-portable-'));
    try {
      fs.mkdirSync(path.join(repo, '.codegraph'));
      const cases = [
        { platform: 'win32', finder: 'where', out: 'C:\\tools\\codegraph.exe\r\nC:\\tools\\codegraph.cmd\r\n', found: 'C:\\tools\\codegraph.exe' },
        { platform: 'darwin', finder: 'which', out: '/opt/homebrew/bin/codegraph\n', found: '/opt/homebrew/bin/codegraph' },
        { platform: 'linux', finder: 'which', out: '/usr/local/bin/codegraph\n', found: '/usr/local/bin/codegraph' },
      ];
      for (const c of cases) {
        const { exec, calls } = fakeExec({ codegraph: c.out });
        const r = computeToolingExpected(repo, { integrations: null, platform: c.platform, exec });
        const cg = r.expected.find((e) => e.name === 'codegraph');
        assert.strictEqual(cg.binary_found, c.found, `${c.platform}: la primera ubicación que dio ${c.finder}`);
        const engram = r.expected.find((e) => e.name === 'engram');
        assert.strictEqual(engram.binary_found, null, `${c.platform}: la que no está, null`);
        assert.ok(calls.length >= 2, `${c.platform}: buscó las herramientas (${calls.length} llamadas)`);
        for (const call of calls) assert.strictEqual(call[0], c.finder, `${c.platform}: buscó con ${call[0]}, no con ${c.finder}`);
      }
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
    assert.ok(!require('./lib/pipeline-source.js')(SCRIPTS).includes('/usr/bin/which'), 'pipeline.js (con sus partes) no nombra /usr/bin/which');
  });

  await t.test('findBinary: una ruta absoluta se mira en el disco; la salida vacía es «no está»', () => {
    assert.strictEqual(portable.whichCommand('win32'), 'where');
    assert.strictEqual(portable.whichCommand('darwin'), 'which');
    assert.strictEqual(portable.whichCommand('linux'), 'which');
    const { exec, calls } = fakeExec({ vacia: '\r\n' });
    assert.strictEqual(portable.findBinary('vacia', { platform: 'win32', exec }), null);
    assert.strictEqual(portable.findBinary('C:\\x\\tool.exe', { platform: 'win32', exec, exists: (p) => p === 'C:\\x\\tool.exe' }), 'C:\\x\\tool.exe');
    assert.strictEqual(portable.findBinary('/no/such/tool', { platform: 'linux', exec, exists: () => false }), null);
    assert.strictEqual(portable.findBinary('', { platform: 'linux', exec }), null);
    assert.strictEqual(calls.length, 1, 'una ruta absoluta no se busca en el PATH');
  });

  await t.test('run-check en Windows: bash es el de findGitBash()', () => {
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    const found = () => ({ path: gitBash, source: 'default', reason: null });
    for (const name of ['bash', 'bash.exe', 'BASH.EXE']) {
      const l = portable.runCheckLaunch([name, 'scripts/e2e.sh', 'web', '1.1'], { platform: 'win32', findGitBash: found });
      assert.deepStrictEqual([l.file, l.args, l.error], [gitBash, ['scripts/e2e.sh', 'web', '1.1'], null], `«${name}» se lanza con el bash de Git`);
    }
    // otro programa, o bash fuera de Windows: tal cual
    assert.deepStrictEqual(portable.runCheckLaunch(['node', 'x.js'], { platform: 'win32', findGitBash: found }), { file: 'node', args: ['x.js'], error: null });
    assert.deepStrictEqual(portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'linux', findGitBash: () => { throw new Error('no se pregunta'); } }), { file: 'bash', args: ['x.sh'], error: null });
    assert.deepStrictEqual(portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'darwin' }), { file: 'bash', args: ['x.sh'], error: null });
    // sin bash de Git: no se lanza ningún otro bash; el motivo llega al check
    const none = portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'win32', findGitBash: () => ({ path: null, reason: 'falta Git for Windows: no hay git en el PATH' }) });
    assert.strictEqual(none.file, null, 'sin bash de Git no se lanza el lanzador de WSL');
    assert.match(none.error, /bash de Git for Windows/);
    assert.match(none.error, /falta Git for Windows: no hay git en el PATH/, 'el motivo de findGitBash() llega entero');
  });

  await t.test('run-check en Windows: la búsqueda es la del arnés (scripts/lib/git-bash.js)', () => {
    const want = 'C:\\Program Files\\Git\\bin\\bash.exe';
    const l = portable.runCheckLaunch(['bash', 'x.sh'], {
      platform: 'win32', harnessDir: HARNESS,
      env: { PATH: 'C:\\Windows\\System32', ProgramFiles: 'C:\\Program Files' },
      exists: (p) => p === want || p === 'C:\\Windows\\System32\\bash.exe',
    });
    assert.deepStrictEqual([l.file, l.error], [want, null], 'el de Git, no el lanzador de WSL de System32');
    const lost = portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'win32', harnessDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sin-arnes-')) });
    assert.strictEqual(lost.file, null);
    assert.match(lost.error, /git-bash\.js/, 'un arnés que no trae la búsqueda lo dice');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-enlace-'));
    const winEnv = { PATH: 'C:\\Windows\\System32', ProgramFiles: 'C:\\Program Files', TYCON_GUIDES_DIR: path.join(home, 'no-existe') };
    const own = portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'win32', env: winEnv, home, ownClone: HARNESS, exists: (p) => p === want });
    assert.deepStrictEqual([own.file, own.error], [want, null], 'sin variable válida ni enlace, la búsqueda del mismo clon');
    const none = portable.runCheckLaunch(['bash', 'x.sh'], { platform: 'win32', env: winEnv, home, ownClone: home, exists: (p) => p === want });
    assert.strictEqual(none.file, null);
    assert.match(none.error, /no encuentro el arnés/, 'sin clon propio con la búsqueda, el motivo es el de siempre');
    const marker = require(path.join(SCRIPTS, 'tests', 'lib', 'marker-source.js'))(SCRIPTS);
    assert.match(marker, /runCheckLaunch\(/, 'marker.js run-check lanza por runCheckLaunch()');
  });

  await t.test('run-check en esta máquina: el código de salida del comando, como siempre', (t2) => {
    if (process.platform === 'win32') { t2.skip('en Windows lo mide el agente'); return; }
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tooling-portable-home-'));
    try {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'run-check', 'build', '--', 'bash', '-c', 'echo hola; exit 3'], {
        encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CLAUDE_CODE_SESSION_ID: 'tooling-portable' },
      });
      assert.strictEqual(r.status, 3, `salió ${r.status}: ${r.stderr}`);
      assert.match(r.stdout, /hola/);
      assert.match(r.stdout, /check build: red:exit=3/);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});

// ── Caso: en Windows `npx` es `npx.cmd`, y Node no lanza un `.cmd` sin
// shell. run-check lo lanzaría tal cual: vitest y jest nunca correrían y el gate daría un rojo con totales vacíos. ──
test('Tooling_WindowsCmdShim_LaunchedThroughGitBash_AndCanLaunchSeesIt', async (t) => {
  const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
  const found = () => ({ path: gitBash, source: 'default', reason: null });
  // El Node del instalador oficial: `npx.cmd` y el guion `npx` sin extensión (el que ve Git Bash); ningún `npx.exe`.
  const nodeDir = 'C:\\Program Files\\nodejs';
  const disco = new Set([`${nodeDir}\\npx.cmd`, `${nodeDir}\\npx`, `${nodeDir}\\node.exe`, 'C:\\tools\\solo.bat', 'C:\\tools\\dotnet.exe']);
  const exists = (p) => disco.has(p);
  const env = { Path: `C:\\Windows\\System32;${nodeDir};C:\\tools`, PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS' };
  const ctx = { platform: 'win32', findGitBash: found, env, exists };

  await t.test('npx (sólo .cmd): se lanza por el bash de Git, con cada argumento tal cual', () => {
    const l = portable.runCheckLaunch(['npx', 'vitest', 'run', '--outputFile', 'C:/r & x/%TEMP%/v.json'], ctx);
    assert.strictEqual(l.error, null);
    assert.strictEqual(l.file, gitBash, 'no se lanza npx sin shell (ENOENT en Windows)');
    // el guion sin extensión que deja npm al lado del .cmd: un sh que llama a node, sin pasar por cmd.exe
    assert.deepStrictEqual(l.args, ['-c', 'exec "$0" "$@"', 'C:/Program Files/nodejs/npx', 'vitest', 'run', '--outputFile', 'C:/r & x/%TEMP%/v.json']);
  });

  await t.test('un .cmd o .bat sin guion al lado, o nombrado con su extensión: también por el bash de Git', () => {
    const solo = portable.runCheckLaunch(['solo', 'a'], ctx);
    assert.deepStrictEqual([solo.file, solo.args], [gitBash, ['-c', 'exec "$0" "$@"', 'C:/tools/solo.bat', 'a']]);
    const explicito = portable.runCheckLaunch(['npx.cmd', 'jest'], ctx);
    assert.deepStrictEqual([explicito.file, explicito.args], [gitBash, ['-c', 'exec "$0" "$@"', 'C:/Program Files/nodejs/npx', 'jest']]);
  });

  // 🔴 Falla con: el `./` perdido en el camino (bash busca `gradlew` en el PATH y sale 127), o con la ruta relativa: el bash de
  // Git le pasa al guion un `$0` en su forma (`/tmp/…`), y el node que lanza no encuentra el archivo de al lado.
  await t.test('un .cmd o .bat de la carpeta de trabajo, por su ruta relativa: va con la ruta entera de Windows @fix-T-1952', () => {
    const propios = { ...ctx, cwd: 'D:\\un repo', exists: (p) => ['gradlew.bat', 'gradlew', 'solo.cmd', 'bin\\x.cmd'].includes(p) };
    for (const [nombre, destino] of [['./gradlew', 'D:/un repo/gradlew'], ['.\\gradlew', 'D:/un repo/gradlew'], ['./solo.cmd', 'D:/un repo/solo.cmd'], ['bin/x', 'D:/un repo/bin/x.cmd']]) {
      const l = portable.runCheckLaunch([nombre, 'test'], propios);
      assert.deepStrictEqual([l.file, l.args], [gitBash, ['-c', 'exec "$0" "$@"', destino, 'test']], nombre);
    }
  });

  await t.test('un .exe del PATH se lanza tal cual, como siempre', () => {
    assert.deepStrictEqual(portable.runCheckLaunch(['dotnet', 'test'], ctx), { file: 'dotnet', args: ['test'], error: null });
    assert.deepStrictEqual(portable.runCheckLaunch(['node', 'x.js'], ctx), { file: 'node', args: ['x.js'], error: null });
  });

  await t.test('un .cmd sin bash de Git: no se lanza, y el motivo lo dice', () => {
    const l = portable.runCheckLaunch(['npx', 'vitest'], { ...ctx, findGitBash: () => ({ path: null, reason: 'falta Git for Windows' }) });
    assert.strictEqual(l.file, null);
    assert.match(l.error, /npx/);
    assert.match(l.error, /falta Git for Windows/);
  });

  await t.test('canLaunch: lo que test-gate.sh mira antes de la salida 5 es lo mismo que lanza run-check', () => {
    assert.deepStrictEqual(portable.canLaunch('npx', ctx), { ok: true, reason: null }, 'npx.cmd con bash de Git: se puede');
    assert.deepStrictEqual(portable.canLaunch('dotnet', ctx), { ok: true, reason: null });
    const sinBash = portable.canLaunch('npx', { ...ctx, findGitBash: () => ({ path: null, reason: 'falta Git for Windows' }) });
    assert.strictEqual(sinBash.ok, false, 'npx.cmd sin bash de Git: run-check no lo lanzaría');
    assert.match(sinBash.reason, /falta Git for Windows/);
    const nada = portable.canLaunch('npx', { ...ctx, exists: () => false });
    assert.strictEqual(nada.ok, false, 'sin .exe ni .cmd en el PATH');
    assert.match(nada.reason, /npx/);
    // fuera de Windows: un archivo del PATH que no se puede ejecutar no cuenta (bash `command -v` sí lo cuenta)
    const posix = { platform: 'linux', env: { PATH: '/x/bin:/usr/bin' }, exists: (p) => p === '/x/bin/npx', executable: () => false };
    assert.strictEqual(portable.canLaunch('npx', posix).ok, false);
    assert.strictEqual(portable.canLaunch('npx', { ...posix, executable: (p) => p === '/x/bin/npx' }).ok, true);
  });

  await t.test('por la línea de comandos: can-launch sale 0 si se puede lanzar y 1 con el motivo si no', () => {
    const lib = path.join(SCRIPTS, 'lib', 'portable-tools.js');
    const si = spawnSync(process.execPath, [lib, 'can-launch', 'node'], { encoding: 'utf8' });
    assert.strictEqual(si.status, 0, si.stderr);
    const no = spawnSync(process.execPath, [lib, 'can-launch', 'acme-no-existe-xyz'], { encoding: 'utf8' });
    assert.strictEqual(no.status, 1);
    assert.match(no.stderr, /acme-no-existe-xyz/);
  });
});

// ── Esta prueba (T72) y la de tmp-path.js (T71) tienen que estar en
// scripts/tests/suites.json, si no, ni el nocturno ni el portón del PR las corren. ──
test('Tooling_W6Suites_RegisteredInSuitesJson', (t) => {
  const suites = path.join(HARNESS, 'scripts', 'tests', 'suites.json');
  if (!fs.existsSync(suites)) { t.skip(`NO MEDIDO — no está ${suites} (la skill corre fuera del repo del arnés)`); return; }
  const cfg = JSON.parse(fs.readFileSync(suites, 'utf8'));
  const reg = new Set([].concat(cfg.diarias || [], cfg.semanales || []).filter((e) => e && e.raiz === 'agent-skills').map((e) => e.ruta));
  for (const f of ['tooling-portable.test.js', 'tmp-path.test.js', 'test-gate-report.test.js']) {
    const ruta = `tycon-pipeline/scripts/tests/${f}`;
    assert.ok(fs.existsSync(path.join(HARNESS, 'skills', ruta)), `${ruta} no existe`);
    assert.ok(reg.has(ruta), `${ruta} no está en scripts/tests/suites.json: nadie la corre`);
  }
});

// ── Una ruta absoluta en Windows tiene que probar las extensiones. El
// `codebase-memory-mcp` del arnés se declara por su ruta sin `.exe`, y en Windows saldría «no está» aunque estuviera. ──
test('Tooling_AbsolutePathOnWindows_TriesExecutableExtensions', async (t) => {
  await t.test('findBinary: la ruta sin extensión encuentra el .exe (y los de PATHEXT)', () => {
    const files = new Set(['C:/Users/x/.local/bin/codebase-memory-mcp.exe', 'C:/Users/x/bin/acme.cmd']);
    const exists = (f) => files.has(f.replace(/\\/g, '/'));
    const exec = () => { throw new Error('una ruta absoluta no se busca en el PATH'); };
    assert.strictEqual(portable.findBinary('C:/Users/x/.local/bin/codebase-memory-mcp', { platform: 'win32', exists, exec }), 'C:/Users/x/.local/bin/codebase-memory-mcp.exe');
    assert.strictEqual(portable.findBinary('C:/Users/x/bin/acme', { platform: 'win32', exists, exec, env: { PATHEXT: '.COM;.EXE;.BAT;.CMD' } }), 'C:/Users/x/bin/acme.cmd');
    assert.strictEqual(portable.findBinary('C:/Users/x/.local/bin/codebase-memory-mcp.exe', { platform: 'win32', exists, exec }), 'C:/Users/x/.local/bin/codebase-memory-mcp.exe');
    assert.strictEqual(portable.findBinary('C:/Users/x/bin/otro', { platform: 'win32', exists, exec }), null);
    // una extensión escrita que no está en PATHEXT (un .ps1) se busca igual: existe, entonces no es «no está»
    const ps1 = (f) => f.replace(/\\/g, '/') === 'C:/Users/x/bin/tool.ps1';
    assert.strictEqual(portable.findBinary('C:/Users/x/bin/tool.ps1', { platform: 'win32', exists: ps1, exec, env: { PATHEXT: '.COM;.EXE;.BAT;.CMD' } }), 'C:/Users/x/bin/tool.ps1');
    // fuera de Windows no se inventan extensiones
    assert.strictEqual(portable.findBinary('/u/x/.local/bin/codebase-memory-mcp', { platform: 'linux', exists: (f) => f.endsWith('.exe'), exec }), null);
  });

  // En Windows `os.homedir()` lee USERPROFILE y no HOME: la prueba no toca HOME (en Windows no movería nada) y le pasa
  // la carpeta del usuario a la función, como la recibe el arranque.
  await t.test('tooling-expected en Windows: codebase_memory instalado con .exe sale encontrado', () => {
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'tooling-portable-cbm-'));
    try {
      const home = path.join(lab, 'home');
      const repo = path.join(lab, 'repo');
      fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(home, '.local', 'bin', 'codebase-memory-mcp.exe'), '');
      fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { codebase_memory: { command: 'codebase-memory-mcp.exe' } } }));
      const r = computeToolingExpected(repo, { platform: 'win32', home, integrations: { engram: false }, exec: () => { throw new Error('no está'); } });
      const e = r.expected.find((x) => x.name === 'codebase_memory');
      assert.ok(e, 'codebase_memory no aparece como esperado');
      assert.strictEqual(e.binary_found, path.join(home, '.local', 'bin', 'codebase-memory-mcp.exe'), e.raise_it);
      assert.doesNotMatch(e.raise_it, /NO está en esta máquina/);
    } finally {
      fs.rmSync(lab, { recursive: true, force: true });
    }
  });
});

// ── az, claude y codex por su nombre (T-1118), rutas que se copian (T-1116) y el número del portón (T-1119) ─────────
// Las marcadas @windows-launch miden en un Windows de verdad lo que acá se inyecta: fuera de Windows, la del .cmd se
// saltea con «NO MEDIDO fuera de Windows», y las otras corren igual con el bash del sistema.

const GIT_BASH = require(path.join(HARNESS, 'scripts', 'lib', 'git-bash.js'));
/** El bash con que se prueba un command copiado: en Windows el de Git (el primero del PATH puede ser el de WSL). */
function machineBash() {
  if (process.platform !== 'win32') return 'bash';
  const b = GIT_BASH.findGitBash();
  return b && b.path;
}
const tempDir = (t, prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

// 🔴 Falla con: en Windows `az`/`claude`/`codex` (un .cmd) se lanzan por su nombre y Node no los encuentra o sale EINVAL.
test('Tooling_SpawnTool_CmdOnWindowsGoesThroughGitBash @fix-T-1118', () => {
  const win = (files, bash = 'C:\\Git\\bin\\bash.exe') => ({
    platform: 'win32', env: { PATH: 'C:\\tools', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    exists: (p) => files.includes(p), findGitBash: () => (bash ? { path: bash } : { path: null, reason: 'no hay bash de Git' }),
  });
  // az.cmd: por el bash de Git, cada argumento como parámetro
  assert.deepStrictEqual(portable.toolLaunch('az', ['repos', 'pr', 'list'], win(['C:\\tools\\az.cmd'])),
    { file: 'C:\\Git\\bin\\bash.exe', args: ['-c', 'exec "$0" "$@"', 'C:/tools/az.cmd', 'repos', 'pr', 'list'], error: null });
  // claude de npm: el guion sin extensión que deja al lado del .cmd, sin pasar por cmd.exe
  assert.deepStrictEqual(portable.toolLaunch('claude', ['--version'], win(['C:\\tools\\claude.cmd', 'C:\\tools\\claude'])).args,
    ['-c', 'exec "$0" "$@"', 'C:/tools/claude', '--version']);
  // un .exe y lo que no está, tal cual (lo que no está lo dice el error de spawn)
  assert.deepStrictEqual(portable.toolLaunch('codex', ['exec'], win(['C:\\tools\\codex.exe'])), { file: 'codex', args: ['exec'], error: null });
  assert.deepStrictEqual(portable.toolLaunch('az', [], win([])), { file: 'az', args: [], error: null });
  // el doble .js de las pruebas, con Node, en cualquier sistema
  assert.deepStrictEqual(portable.toolLaunch('/x/az-doble.js', ['a'], { platform: 'darwin' }), { file: process.execPath, args: ['/x/az-doble.js', 'a'], error: null });
  // fuera de Windows, tal cual
  assert.deepStrictEqual(portable.toolLaunch('az', ['a'], { platform: 'linux' }), { file: 'az', args: ['a'], error: null });
  // sin bash de Git no se lanza: el motivo vuelve como error de spawn, y execTool lo tira
  const noBash = win(['C:\\tools\\az.cmd'], null);
  const r = portable.spawnTool('az', ['account', 'show'], { encoding: 'utf8' }, noBash);
  assert.strictEqual(r.status, null);
  assert.strictEqual(r.error.code, 'ENOLAUNCH');
  assert.match(r.error.message, /az\.cmd.*no hay bash de Git/);
  assert.strictEqual(r.stdout, '');
  assert.throws(() => portable.execTool('az', ['account', 'show'], { encoding: 'utf8' }, noBash), (e) => e.code === 'ENOLAUNCH');
  // se busca en el PATH del proceso que se lanza (opts.env) y se lanza lo que dice la búsqueda, escondido
  const seen = [];
  const spawnSync = (file, args, opts) => { seen.push({ file, args, opts }); return { status: 0, stdout: '[]', stderr: '' }; };
  const ctx = { platform: 'win32', exists: (p) => p === 'D:\\az\\az.cmd', findGitBash: () => ({ path: 'B:\\bash.exe' }), spawnSync };
  assert.strictEqual(portable.execTool('az', ['x'], { encoding: 'utf8', env: { Path: 'D:\\az' } }, ctx), '[]');
  assert.deepStrictEqual(seen[0].args, ['-c', 'exec "$0" "$@"', 'D:/az/az.cmd', 'x']);
  assert.strictEqual(seen[0].file, 'B:\\bash.exe');
  assert.strictEqual(seen[0].opts.windowsHide, true);
  // por el bash de Git, sin convertir los argumentos que empiezan con «/» (el `--scope /subscriptions/…` del sitio)
  assert.strictEqual(seen[0].opts.env.MSYS_NO_PATHCONV, '1');
  assert.strictEqual(seen[0].opts.env.MSYS2_ARG_CONV_EXCL, '*');
  assert.strictEqual(seen[0].opts.env.Path, 'D:\\az');
  // execTool: una salida distinta de 0 tira, con la salida a mano
  const failing = { ...ctx, spawnSync: () => ({ status: 3, stdout: 'o', stderr: 'e' }) };
  assert.throws(() => portable.execTool('az', ['x'], { encoding: 'utf8', env: { Path: 'D:\\az' } }, failing), (e) => e.status === 3 && e.stderr === 'e');
});

// 🔴 Falla con: un lugar del producto vuelve a lanzar az, claude o codex por su nombre, sin el ayudante.
test('Tooling_AzClaudeCodexCallers_UseTheHelper @fix-T-1118', () => {
  const callers = {
    'scripts/nightly/deployments/azure.js': /spawnTool\(cmd,/,
    'scripts/nightly/open-prs/open-prs.js': /spawnTool\(cmd,/,
    'scripts/nightly/assigned/assigned-items.js': /spawnTool\(cmd,/,
    'scripts/nightly/main-entries/main-entries.js': /spawnTool\(cmd,/,
    'scripts/site/deploy/azure-container-apps.js': /spawnTool\(AZ\(\),/,
    'scripts/instincts/instinct-observer.js': /spawnTool\(bin, \['--version'\][\s\S]*spawnTool\('claude',[\s\S]*spawnTool\('codex',/,
  };
  // (el `bin` de la vuelta a lo de siempre, en una copia suelta sin la skill, no cuenta: lo nombran las de arriba)
  const direct = /(spawnSync|execFileSync|spawn)\(\s*('az'|'claude'|'codex'|cmd\b|AZ\(\))/;
  for (const [relPath, uses] of Object.entries(callers)) {
    const source = fs.readFileSync(path.join(HARNESS, relPath), 'utf8');
    assert.match(source, uses, `${relPath} no lanza por el ayudante`);
    assert.doesNotMatch(source, direct, `${relPath} lanza una herramienta por su nombre sin el ayudante`);
  }
});

// 🔴 Falla con: en Windows el .cmd de verdad no corre por el ayudante (lo que las pruebas con un doble .exe no ven).
test('Tooling_SpawnTool_RealCmdRuns @windows-launch @fix-T-1118', (t) => {
  if (process.platform !== 'win32') return t.skip('NO MEDIDO fuera de Windows: un .cmd de verdad sólo se lanza en Windows');
  const dir = tempDir(t, 'herramienta-cmd-');
  fs.writeFileSync(path.join(dir, 'herramienta-solo.cmd'), '@echo off\r\necho cmd-ok %*\r\n');
  fs.writeFileSync(path.join(dir, 'herramienta-npm.cmd'), '@echo off\r\necho cmd-no-tenia-que-correr\r\n');
  fs.writeFileSync(path.join(dir, 'herramienta-npm'), '#!/bin/sh\necho "guion-ok $*"\n');
  const env = { ...process.env };
  const k = Object.keys(env).find((x) => x.toLowerCase() === 'path') || 'PATH';
  env[k] = `${dir};${env[k] || ''}`;
  const onlyCmd = portable.spawnTool('herramienta-solo', ['uno', 'dos'], { encoding: 'utf8', env, timeout: 60000 });
  assert.strictEqual(onlyCmd.error, undefined, String(onlyCmd.error));
  assert.strictEqual(onlyCmd.status, 0, onlyCmd.stderr);
  assert.match(onlyCmd.stdout, /cmd-ok uno dos/);
  // un argumento que empieza con «/» llega tal cual, sin que el bash de Git lo convierta en una ruta de Windows
  const scope = portable.spawnTool('herramienta-solo', ['--scope', '/subscriptions/abc/resourceGroups/rg'], { encoding: 'utf8', env, timeout: 60000 });
  assert.match(scope.stdout, /--scope \/subscriptions\/abc\/resourceGroups\/rg/, scope.stdout);
  const npmShim = portable.spawnTool('herramienta-npm', ['tres', 'cuatro cinco'], { encoding: 'utf8', env, timeout: 60000 });
  assert.strictEqual(npmShim.status, 0, `${npmShim.stderr} ${npmShim.error || ''}`);
  assert.match(npmShim.stdout, /guion-ok tres cuatro cinco/);
  // por su nombre, sin el ayudante, Node no lo lanza: lo que pasaba antes
  const before = spawnSync('herramienta-solo', ['uno'], { encoding: 'utf8', env, windowsHide: true });
  assert.ok(before.error || before.status !== 0, 'sin el ayudante el .cmd corrió: la prueba no mide nada');
});

// 🔴 Falla con: el guion va en la línea de comando del bash de Git, que en Windows la vuelve a leer: `d'a` llega `da` y `*`,
// la lista de archivos; o la variable con los argumentos queda en el entorno del guion y de lo que lanza.
test('Tooling_ScriptLaunch_ArgumentsArriveWhole_AndLeaveNoVariable @windows-launch', (t) => {
  const bash = machineBash();
  assert.ok(bash, 'no encontré el bash de Git: en Windows esta prueba tiene que correr');
  const win = { platform: 'win32', findGitBash: () => ({ path: bash }) };
  const dir = path.join(tempDir(t, 'guion-entero-'), "con espacio y d'a");
  fs.mkdirSync(dir);
  const script = path.join(dir, 'eco.sh');
  const seen = path.join(dir, 'llego');
  // del entorno sale sólo lo que se busca, nunca entero: si la prueba falla, su salida queda en el registro de la CI
  fs.writeFileSync(script, 'printf \'%s\\0\' "$@" > "$SEEN"\nenv | grep -oE \'^SEEN=|BASH_SCRIPT_CALL|clave-9f3\'\nexit 7\n');
  const args = ['con espacio', 'com"illa', "d'a", '$HOME', '*', '?co.sh', '{a,b}', '~', '; echo no', '`id`', '', 'a\nb', '\\\\srv\\x', 'fin b\\', '/api/x', 'ñ', 'clave-9f3'];
  const l = portable.scriptLaunch(script, args, win);
  assert.strictEqual(l.error, null);
  assert.ok(!l.args.join(' ').includes('clave-9f3'), 'los argumentos no van en la línea de comando');
  const r = spawnSync(l.file, l.args, { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 60000, env: { ...process.env, SEEN: seen, ...l.env } });
  assert.strictEqual(r.status, 7, `${r.stderr} ${r.error || ''}`);
  assert.deepStrictEqual(fs.readFileSync(seen, 'utf8').split('\0').slice(0, -1), args);
  assert.strictEqual(r.stdout.trim(), 'SEEN=', 'el entorno del guion se leyó y no trae los argumentos');
  // lo que no entra no se lanza, ni con menos; sin bash de Git, tampoco
  const long = portable.scriptLaunch(script, ['x'.repeat(33000)], win);
  assert.strictEqual(long.file, null);
  assert.match(long.error, /los argumentos ocupan \d+ caracteres y en Windows entran 32000/);
  const none = portable.scriptLaunch(script, args, { platform: 'win32', findGitBash: () => ({ path: null, reason: 'no está' }) });
  assert.deepStrictEqual([none.file, none.env], [null, {}]);
  assert.match(none.error, /hace falta el bash de Git for Windows \(no está\)/);
  // fuera de Windows, el guion mismo y nada en el entorno
  assert.deepStrictEqual(portable.scriptLaunch('/x/eco.sh', args, { platform: 'darwin' }), { file: '/x/eco.sh', args, env: {}, error: null });
});

// 🔴 Falla con: el aviso da «node D:\a\…\marker.js …» y en el bash de Git la ruta se deshace (cada `\` es un escape).
test('Tooling_ConsolePath_CopiedCommandRunsInBash @windows-launch @fix-T-1116', (t) => {
  assert.strictEqual(portable.consolePath('D:\\a\\tycon\\marker.js', 'win32'), 'D:/a/tycon/marker.js');
  assert.strictEqual(portable.consolePath('C:\\Program Files\\tycon\\marker.js', 'win32'), '"C:/Program Files/tycon/marker.js"');
  assert.strictEqual(portable.consolePath('/opt/arnes/marker.js', 'darwin'), '/opt/arnes/marker.js');
  assert.strictEqual(portable.consolePath('/opt/mi arnes/marker.js', 'darwin'), '"/opt/mi arnes/marker.js"');
  assert.strictEqual(portable.consolePath("/tmp/a$b/o'c.js", 'linux'), "'/tmp/a$b/o'\\''c.js'");
  assert.strictEqual(portable.consolePath('C:\\100%\\x.js', 'win32'), "'C:/100%/x.js'");
  // el comando entero, copiado en bash, corre: con la ruta del repo (en la CI de Windows, D:\a\…) y con una con espacios
  const bash = machineBash();
  assert.ok(bash, 'no encontré el bash de Git: en Windows esta prueba tiene que correr');
  const runInBash = (command) => spawnSync(bash, ['-c', command], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const sessionCut = require(path.join(SCRIPTS, 'lib', 'session-cut.js'));
  const fromNotice = runInBash(sessionCut.comandoDe('lib/portable-tools.js', 'can-launch node'));
  assert.strictEqual(fromNotice.status, 0, `${sessionCut.comandoDe('lib/portable-tools.js', 'can-launch node')}: ${fromNotice.stderr}`);
  const dir = path.join(tempDir(t, 'ruta-copiada-'), 'con espacio');
  fs.mkdirSync(dir);
  const script = path.join(dir, 'eco.js');
  fs.writeFileSync(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
  const r = runInBash(`node ${portable.consolePath(script)} uno dos`);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), ['uno', 'dos']);
});

// 🔴 Falla con: el portón le pasa al corredor el número de bash de MSYS; Windows no lo conoce, el corredor lo da por
// muerto a los 2 s y corta las suites (salida 143). El número lo da una función del portón, que también usa el tope de
// pruebas de un producto (historia 9.29) para su lugar del turno.
test('Tooling_TestGatePid_IsOneNodeCanSee @windows-launch @fix-T-1119', async (t) => {
  const source = fs.readFileSync(path.join(SCRIPTS, 'test-gate.sh'), 'utf8');
  const m = /\n(tg_numero_del_porton\(\) \{\n[\s\S]*?\n\})\n/.exec(source);
  assert.ok(m, 'test-gate.sh no arma el número del portón');
  assert.match(source, /\n[ \t]*TG_GATE_PID="\$\(tg_numero_del_porton\)"\n/, 'el corredor no recibe el número del portón');
  assert.match(source, /--process "\$n"/, 'el tope de pruebas no toma el lugar con el número del portón');
  assert.doesNotMatch(source, /TYCON_GATE_PROCESS=\$\$/, 'test-gate.sh sigue pasando $$');
  assert.strictEqual((source.match(/TYCON_GATE_PROCESS=\$TG_GATE_PID /g) || []).length, 2);
  const bash = machineBash();
  assert.ok(bash, 'no encontré el bash de Git: en Windows esta prueba tiene que correr');
  // la misma función del portón, en un bash que queda vivo mientras Node mira el número
  const child = require('child_process').spawn(bash, ['-c', `${m[1]}\nTG_GATE_PID="$(tg_numero_del_porton)"\necho "$TG_GATE_PID"\nsleep 20`], { windowsHide: true });
  t.after(() => { try { child.kill(); } catch { /* ya terminó */ } });
  const pid = await new Promise((resolve, reject) => {
    let buffered = '';
    child.stdout.on('data', (d) => { buffered += d; if (buffered.includes('\n')) resolve(Number(buffered.trim())); });
    child.on('error', reject);
    child.on('exit', (c) => reject(new Error(`bash salió ${c} sin decir el número`)));
  });
  assert.ok(Number.isInteger(pid) && pid > 1, String(pid));
  assert.doesNotThrow(() => process.kill(pid, 0), `Node no ve el proceso ${pid} que dio el portón`);
});
