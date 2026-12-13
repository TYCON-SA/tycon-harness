'use strict';
/**
 * ensure-engram-claude.test.js — con engram prendido, la instalación deja engram conectado a Claude Code: asegura `jq`
 * (lo usan los guiones del plugin de engram) y corre `engram setup claude-code` con un `claude` que arranca: el de la
 * consola, el del instalador nativo o, si no hay ninguno sano, el `claude.exe` de la extensión de VS Code. Un `claude`
 * de consola que está pero no arranca (npm con allowScripts, o sin administrador en Windows) se dice con el remedio
 * (T-706, T-708).
 *
 * stable-data: `run` y `which` armados (no corre ningún claude, engram ni gestor de la máquina); la casa, en una carpeta
 * temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODULE = () => require(path.join(__dirname, '..', 'setup', 'ensure-engram-claude.js'));

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-claude-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function touch(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  return file;
}

function extensionBinary(home, version, platform = 'win32') {
  const suffix = platform === 'win32' ? 'win32-x64' : 'darwin-arm64';
  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  return touch(path.join(home, '.vscode', 'extensions', `anthropic.claude-code-${version}-${suffix}`, 'resources', 'native-binary', name));
}

function registerEngram(home) {
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: 'engram', args: ['mcp'] } } }));
}

/**
 * Una máquina de juguete. `bins`: nombre → ruta en el PATH. `healthy`: rutas de claude que arrancan. `setupWorks`: el
 * setup registra el servidor de engram. `jqInstalls`: el gestor deja jq.
 */
function machine(home, { bins = {}, healthy = [], setupWorks = true, jqInstalls = true, setupOut = '', rejectFlag = false } = {}) {
  const state = { bins: { ...bins }, calls: [], setupEnv: null };
  const which = (name) => state.bins[name] || null;
  const run = (cmd, args, opts = {}) => {
    state.calls.push([cmd, ...args].join(' '));
    if (args[0] === '--version' && /claude/.test(path.basename(cmd))) {
      return healthy.includes(cmd) ? { status: 0, stdout: '2.1.339 (Claude Code)\n', stderr: '' } : { status: 1, stdout: '', stderr: 'Error: Cannot find module claude.exe' };
    }
    if (cmd === state.bins.engram && args[0] === 'setup') {
      state.setupEnv = opts.env;
      if (rejectFlag && args.includes('--allow-memory-writes')) return { status: 2, stdout: '', stderr: 'unknown flag --allow-memory-writes' };
      if (setupWorks) registerEngram(home);
      return { status: setupWorks ? 0 : 1, stdout: setupOut, stderr: setupWorks ? '' : 'claude plugin marketplace add failed' };
    }
    if (['winget', 'brew'].includes(path.basename(cmd))) {
      if (jqInstalls) state.bins.jq = '/fake/bin/jq';
      return { status: jqInstalls ? 0 : 1, stdout: '', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: '' };
  };
  return { state, which, run };
}

function runEnsure(t, home, m, extra = {}) {
  const stateDir = path.join(home, 'state');
  const out = { log: [], warn: [] };
  const r = MODULE().ensure(Object.assign({
    home, env: { PATH: '/usr/bin', HOME: home }, platform: 'win32', run: m.run, which: m.which, stateDir,
    log: (x) => out.log.push(x), warn: (x) => out.warn.push(x),
  }, extra));
  return { r, out, stateDir };
}

test('EngramClaude_SinEngram_NoCorreNadaYLoDiceConLaGuia', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'no-engram');
  assert.deepStrictEqual(m.state.calls, []);
  assert.ok(out.warn.some((l) => /engram no está/.test(l) && /guía/.test(l) && /próximo arranque/.test(l) && !/node "/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_Apagado_NoHaceNada', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r } = runEnsure(t, home, m, { env: { PATH: '/usr/bin', TYCON_ENGRAM_CLAUDE_SETUP: '0' } });
  assert.strictEqual(r.state, 'off');
  assert.deepStrictEqual(m.state.calls, []);
});

test('EngramClaude_YaConectadoYConJq_Callado', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'ready');
  assert.deepStrictEqual(out, { log: [], warn: [] });
  assert.ok(!m.state.calls.some((c) => / setup /.test(` ${c} `)), 'no corre el setup de nuevo');
});

test('EngramClaude_WindowsSinJq_LoInstalaConWingetYCorreElSetup', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude', winget: '/bin/winget' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.ok(m.state.calls.some((c) => /^\/bin\/winget install --id jqlang\.jq -e .*--silent/.test(c)), m.state.calls.join('\n'));
  assert.ok(m.state.calls.some((c) => c === '/bin/engram setup claude-code --allow-memory-writes'), m.state.calls.join('\n'));
  assert.strictEqual(r.state, 'connected');
  assert.ok(out.log.some((l) => /engram quedó conectado a Claude Code/.test(l)), out.log.join('\n'));
});

test('EngramClaude_ConsolaRota_UsaElClaudeDeLaExtensionDeVSCode', (t) => {
  const home = tempHome(t);
  const ext = extensionBinary(home, '2.1.339');
  extensionBinary(home, '2.1.330');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/npm/claude.cmd' }, healthy: [ext] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'connected');
  assert.strictEqual(r.claude.source, 'vscode');
  assert.strictEqual(r.claude.path, ext, 'la versión más nueva de la extensión');
  // el setup ve primero la carpeta del claude que arranca, antes que la del roto
  const pathKey = Object.keys(m.state.setupEnv).find((k) => k.toUpperCase() === 'PATH');
  assert.strictEqual(String(m.state.setupEnv[pathKey]).split(path.delimiter)[0], path.dirname(ext));
  assert.ok(out.warn.some((l) => /no arranca/.test(l) && /instalador nativo/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_SinClaudeDeConsola_UsaLaExtension', (t) => {
  const home = tempHome(t);
  const ext = extensionBinary(home, '2.1.339');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq' }, healthy: [ext] });
  const { r } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'connected');
  assert.strictEqual(r.claude.source, 'vscode');
});

test('EngramClaude_ExtensionQueNoArranca_NoSeUsa', (t) => {
  const home = tempHome(t);
  extensionBinary(home, '2.1.339');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/npm/claude.cmd' }, healthy: [] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'no-claude');
  assert.ok(!m.state.calls.some((c) => / setup /.test(` ${c} `)), 'sin claude sano no corre el setup');
  assert.ok(out.warn.some((l) => /instalador nativo/.test(l) && /install\.ps1/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_SetupFalla_AvisaConElMotivoYQueLoReintentaSolo', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'], setupWorks: false });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'warning');
  assert.ok(out.warn.some((l) => /marketplace add failed/.test(l)), out.warn.join('\n'));
  assert.ok(out.warn.some((l) => /lo vuelve a intentar solo/.test(l) && !/node "/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_SetupSaleBienSinRegistrar_NoDiceConectado', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  // un setup que sale 0 sin registrar nada: el resultado se mide en el registro de Claude Code, no en la salida
  const run = (cmd, args, opts) => (args[0] === 'setup' ? { status: 0, stdout: '', stderr: '' } : m.run(cmd, args, opts));
  const { r } = runEnsure(t, home, { which: m.which, run });
  assert.strictEqual(r.state, 'warning');
});

test('EngramClaude_EngramViejoSinLaOpcion_ReintentaSinEllaYAvisaQueVaAPedirPermiso', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'], rejectFlag: true });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'warning');
  assert.ok(m.state.calls.includes('/bin/engram setup claude-code'), m.state.calls.join('\n'));
  assert.ok(out.warn.some((l) => /pedir permiso/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_JqNoSeInstala_SigueConElSetupYAvisa', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude', winget: '/bin/winget' }, healthy: ['/bin/claude'], jqInstalls: false });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'warning');
  assert.ok(out.warn.some((l) => /jq/.test(l) && /winget install --id jqlang\.jq/.test(l)), out.warn.join('\n'));
  assert.ok(fs.existsSync(path.join(home, '.claude.json')), 'el setup corrió igual');
});

test('EngramClaude_MacSinJq_UsaHomebrew', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude', brew: '/bin/brew' }, healthy: ['/bin/claude'] });
  const { r } = runEnsure(t, home, m, { platform: 'darwin' });
  assert.ok(m.state.calls.includes('/bin/brew install jq'), m.state.calls.join('\n'));
  assert.strictEqual(r.state, 'connected');
});

test('EngramClaude_LinuxSinGestorSinSudo_DaElComando', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m, { platform: 'linux' });
  assert.strictEqual(r.state, 'warning');
  assert.ok(out.warn.some((l) => /sudo apt install jq/.test(l)), out.warn.join('\n'));
  assert.ok(!m.state.calls.some((c) => /^sudo/.test(c)), 'nunca corre sudo');
});

test('EngramClaude_DeFondo_UnIntentoPorDia', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'], setupWorks: false });
  const now = () => 1_000_000_000_000;
  runEnsure(t, home, m, { background: true, now });
  const setups = () => m.state.calls.filter((c) => / setup /.test(` ${c} `)).length;
  assert.strictEqual(setups(), 1);
  const { r } = runEnsure(t, home, m, { background: true, now });
  assert.strictEqual(setups(), 1, 'el segundo intento del mismo día no corre');
  assert.strictEqual(r.state, 'warning');
});

test('EngramClaude_PreguntaDelSetup_NoQuedaEsperando', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const seen = [];
  const run = (cmd, args, opts) => { if (args[0] === 'setup') seen.push(opts); return m.run(cmd, args, opts); };
  runEnsure(t, home, { which: m.which, run });
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].input, '', 'la entrada va vacía: nadie contesta');
  assert.ok(seen[0].timeout > 0 && seen[0].timeout <= 10 * 60 * 1000);
});

test('EngramClaude_Doctor_ConsolaRotaEnWindows_DiceQueNoArrancaYElRemedio', (t) => {
  const home = tempHome(t);
  const npmDir = path.join(home, 'npm');
  const cmd = touch(path.join(npmDir, 'claude.cmd'));
  touch(path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe.old.1765'));
  const m = machine(home, { bins: { claude: cmd } });
  const items = MODULE().doctorItems({ home, env: { PATH: npmDir }, platform: 'win32', run: m.run, which: m.which, engramOn: false });
  const bad = items.find((i) => i.level === 'warn' && /no arranca/.test(i.text));
  assert.ok(bad, JSON.stringify(items));
  assert.match(bad.text, /npm/);
  assert.match(bad.text, /install\.ps1/);
  // dentro de la casa, el remedio de siempre: sin --prefix
  assert.match(bad.text, /npm uninstall -g @anthropic-ai\/claude-code/);
  assert.doesNotMatch(bad.text, /--prefix/, bad.text);
});

// El remedio con rutas de Windows: la casa con otras mayúsculas o barras es la casa; fuera de ella, la carpeta va con
// --prefix y entre comillas que no se rompen (una carpeta con espacio, o la raíz de la unidad).
test('EngramClaude_NpmRemoval_WindowsPaths_PrefixOnlyOutsideHome', () => {
  const { npmRemoval } = MODULE();
  const home = 'C:\\Users\\Ana Paz';
  const plain = 'npm uninstall -g @anthropic-ai/claude-code';
  assert.strictEqual(npmRemoval('C:\\Users\\Ana Paz\\AppData\\Roaming\\npm\\claude.cmd', 'win32', home), plain);
  assert.strictEqual(npmRemoval('c:/users/ana paz/AppData/Roaming/npm/claude.cmd', 'win32', home), plain, 'otras mayúsculas y barras: la misma casa');
  const machine = npmRemoval('C:\\Program Files\\nodejs\\claude.cmd', 'win32', home);
  assert.ok(machine.includes('--prefix "C:\\Program Files\\nodejs"'), machine);
  assert.match(machine, /consola de administrador/);
  assert.ok(npmRemoval('C:\\claude.cmd', 'win32', home).includes('--prefix "C:\\."'), 'la raíz no se come la comilla');
  assert.strictEqual(npmRemoval('/usr/local/bin/claude', 'darwin', '/Users/ana'), plain, 'Mac y Linux, sin cambios');
});

// El claude de npm de toda la máquina (`C:\\Program Files\\nodejs`, cuando npm corrió como administrador) no se saca con
// el `npm uninstall -g` de la persona, que apunta a su propia carpeta: el remedio nombra esa carpeta y pide una consola de
// administrador. Un usuario recién creado hereda ese claude roto de quien lo instaló antes en la máquina.
// 🔴 Atrapa: el remedio que no saca nada.
test('EngramClaude_Doctor_ConsolaRotaDeTodaLaMaquina_ElRemedioNombraSuCarpeta', (t) => {
  const home = tempHome(t);
  const machineDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodejs-maquina-'));
  t.after(() => fs.rmSync(machineDir, { recursive: true, force: true }));
  const cmd = touch(path.join(machineDir, 'claude.cmd'));
  touch(path.join(machineDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe.old.1796'));
  const m = machine(home, { bins: { claude: cmd } });
  const items = MODULE().doctorItems({ home, env: { PATH: machineDir }, platform: 'win32', run: m.run, which: m.which, engramOn: false });
  const bad = items.find((i) => i.level === 'warn' && /no arranca/.test(i.text));
  assert.ok(bad, JSON.stringify(items));
  assert.match(bad.text, /fuera de tu carpeta de usuario/);
  assert.match(bad.text, /consola de administrador/);
  assert.ok(bad.text.includes(`--prefix "${path.win32.dirname(cmd)}"`), bad.text);
});

test('EngramClaude_Doctor_ConsolaSana_Ok', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'darwin', run: m.run, which: m.which, engramOn: false });
  assert.ok(items.every((i) => i.level === 'ok'), JSON.stringify(items));
});

test('EngramClaude_Doctor_EngramSinConectarYSinJq_DiceQueLoConectaSolo', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'win32', run: m.run, which: m.which, engramOn: true });
  assert.ok(items.some((i) => i.level === 'warn' && /no está conectado a Claude Code/.test(i.text) && /lo conecta solo/.test(i.text) && !/node "/.test(i.text)), JSON.stringify(items));
  assert.ok(items.some((i) => i.level === 'warn' && /jq/.test(i.text)), JSON.stringify(items));
});

test('EngramClaude_ParaInstalar_CasaDeLaboratorio_NoHaceNada', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const lines = MODULE().forInstall({ home, env: { PATH: '/bin' }, run: m.run, which: m.which });
  assert.deepStrictEqual(lines, []);
  assert.deepStrictEqual(m.state.calls, []);
});

function fakeSpawn() {
  const calls = [];
  const spawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
  return { calls, spawn };
}

test('EngramClaude_Arranque_SinConectar_LanzaDeFondoUnaVezPorDia', (t) => {
  const home = tempHome(t);
  const stateDir = path.join(home, 'state');
  const s = fakeSpawn();
  const which = (n) => ({ engram: '/bin/engram', jq: '/bin/jq' })[n] || null;
  const now = () => 2_000_000_000_000;
  const launch = () => MODULE().launchIfNeeded({ home, stateDir, env: { PATH: '/bin' }, which, spawn: s.spawn, now, isRealHome: () => true });
  assert.strictEqual(launch(), true);
  assert.strictEqual(s.calls.length, 1);
  assert.ok(s.calls[0].args.includes('--background'));
  assert.strictEqual(s.calls[0].opts.detached, true);
  assert.strictEqual(launch(), false, 'el mismo día no vuelve a mirar');
  assert.strictEqual(s.calls.length, 1);
});

test('EngramClaude_Arranque_YaConectadoConJq_NoLanza', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const s = fakeSpawn();
  const which = (n) => ({ engram: '/bin/engram', jq: '/bin/jq' })[n] || null;
  const r = MODULE().launchIfNeeded({ home, stateDir: path.join(home, 'state'), env: { PATH: '/bin' }, which, spawn: s.spawn, isRealHome: () => true });
  assert.strictEqual(r, false);
  assert.strictEqual(s.calls.length, 0);
});

test('EngramClaude_Arranque_CasaDeLaboratorio_NoLanza', (t) => {
  const home = tempHome(t);
  const s = fakeSpawn();
  const which = (n) => ({ engram: '/bin/engram' })[n] || null;
  const r = MODULE().launchIfNeeded({ home, stateDir: path.join(home, 'state'), env: { PATH: '/bin' }, which, spawn: s.spawn });
  assert.strictEqual(r, false);
  assert.strictEqual(s.calls.length, 0);
});

test('EngramClaude_SoloCodex_NoTocaNadaDeClaude', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude', winget: '/bin/winget' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m, { claudeInUse: () => false });
  assert.strictEqual(r.state, 'no-claude-plugged');
  assert.deepStrictEqual(m.state.calls, []);
  assert.deepStrictEqual(out, { log: [], warn: [] });
});

test('EngramClaude_RegistroConEngramQueYaNoEsta_CorreElSetupDeNuevo', (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: path.join(home, 'brew', 'engram'), args: ['mcp'] } } }));
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r } = runEnsure(t, home, m);
  assert.ok(m.state.calls.some((c) => / setup /.test(` ${c} `)), m.state.calls.join('\n'));
  assert.strictEqual(r.state, 'connected');
});

test('EngramClaude_WindowsJqYaInstaladoFueraDelPath_NoCorreElGestor', (t) => {
  const home = tempHome(t);
  const bin = path.join(home, 'bin');
  const engram = touch(path.join(bin, 'engram.exe'));
  touch(path.join(bin, 'winget.exe'));
  touch(path.join(home, 'la', 'Microsoft', 'WinGet', 'Links', 'jq.exe'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: engram } } }));
  const calls = [];
  const out = { log: [], warn: [] };
  const r = MODULE().ensure({ home, env: { PATH: bin, LOCALAPPDATA: path.join(home, 'la') }, platform: 'win32', run: (c, a) => { calls.push([c, ...a].join(' ')); return { status: 1 }; }, log: (x) => out.log.push(x), warn: (x) => out.warn.push(x) });
  assert.deepStrictEqual(calls, [], 'ni el gestor ni el setup');
  assert.strictEqual(r.state, 'ready');
  assert.deepStrictEqual(out.warn, []);
});

test('EngramClaude_WindowsAliasDeWindowsApps_CuentaComoEncontrado', (t) => {
  const home = tempHome(t);
  const apps = path.join(home, 'WindowsApps');
  fs.mkdirSync(apps);
  // un enlace que no resuelve hace lo mismo que el alias de ejecución: statSync falla y lstatSync no
  fs.symlinkSync(path.join(home, 'no-existe'), path.join(apps, 'winget.exe'));
  const which = MODULE().whichIn({ PATH: apps }, 'win32');
  assert.strictEqual(which('winget'), path.join(apps, 'winget.exe'));
  assert.strictEqual(MODULE().whichIn({ PATH: apps }, 'darwin')('winget.exe'), null, 'fuera de Windows, no');
});

test('EngramClaude_WindowsSinWinget_ElAvisoDeJqNoMandaAWinget', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const m = machine(home, { bins: { engram: '/bin/engram', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'warning');
  const jqLine = out.warn.find((l) => /jq/.test(l)) || '';
  assert.match(jqLine, /no hay winget/);
  assert.match(jqLine, /jqlang\.org\/download/);
});

test('EngramClaude_Doctor_IntegracionPrendidaSinEngram_Avisa', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'win32', run: m.run, which: m.which, engramOn: true });
  assert.ok(items.some((i) => i.level === 'warn' && /engram no está/.test(i.text) && /guía/.test(i.text)), JSON.stringify(items));
});

test('EngramClaude_Doctor_WindowsSinWinget_LoDice', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'win32', run: m.run, which: m.which, engramOn: true });
  assert.ok(items.some((i) => i.level === 'warn' && /no hay winget/.test(i.text)), JSON.stringify(items));
  const mac = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'darwin', run: m.run, which: m.which, engramOn: true });
  assert.ok(!mac.some((i) => /winget/.test(i.text)), 'fuera de Windows no se habla de winget');
});

test('EngramClaude_Doctor_SinEngramPrendido_NoLanzaClaude', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'darwin', run: m.run, which: m.which, engramOn: false });
  assert.deepStrictEqual(m.state.calls, [], 'una máquina que no usa engram no tiene por qué arrancar claude');
  assert.ok(items.every((i) => i.level === 'ok'), JSON.stringify(items));
});

test('EngramClaude_Arranque_EngramInstaladoMasTardeElMismoDia_IgualMira', (t) => {
  const home = tempHome(t);
  const stateDir = path.join(home, 'state');
  const s = fakeSpawn();
  const bins = {};
  const which = (n) => bins[n] || null;
  const now = () => 3_000_000_000_000;
  const launch = () => MODULE().launchIfNeeded({ home, stateDir, env: { PATH: '/bin' }, which, spawn: s.spawn, now, isRealHome: () => true });
  assert.strictEqual(launch(), false, 'sin engram no hay nada que conectar');
  bins.engram = '/bin/engram';
  assert.strictEqual(launch(), true, 'con engram recién instalado, el mismo día, lanza la conexión');
});

test('EngramClaude_SinClaudeQueArranque_NoPideComandos', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq' }, healthy: [] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'no-claude');
  const line = out.warn.find((l) => /NO quedó conectado/.test(l)) || '';
  assert.match(line, /lo conecta solo al arrancar/);
  assert.doesNotMatch(line, /node "/);
});

test('EngramClaude_SetupFallaPeroQuedoRegistrado_NoPrometeReintento', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  // registra el servidor y después falla (el plugin, por ejemplo): el arranque no lo relanza porque ya está registrado
  const run = (cmd, args, opts) => { if (args[0] === 'setup') { registerEngram(home); return { status: 1, stdout: '', stderr: 'plugin install failed' }; } return m.run(cmd, args, opts); };
  const { r, out } = runEnsure(t, home, { which: m.which, run });
  assert.strictEqual(r.state, 'warning');
  const line = out.warn.find((l) => /plugin install failed/.test(l)) || '';
  assert.match(line, /quedó registrado/);
  assert.doesNotMatch(line, /lo vuelve a intentar solo/);
});

test('EngramClaude_Doctor_RegistroIlegible_NoPrometeConectarSolo', (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, '.claude.json'), '{ esto no es json');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin' }, platform: 'darwin', run: m.run, which: m.which, engramOn: true });
  const it = items.find((i) => /registro de Claude Code/.test(i.text));
  assert.ok(it && it.level === 'warn', JSON.stringify(items));
  assert.doesNotMatch(it.text, /lo conecta solo/);
});

test('EngramClaude_Doctor_ConexionApagada_NoPrometeConectarSolo', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const items = MODULE().doctorItems({ home, env: { PATH: '/bin', TYCON_ENGRAM_CLAUDE_SETUP: '0' }, platform: 'darwin', run: m.run, which: m.which, engramOn: true });
  const it = items.find((i) => /no está conectado a Claude Code/.test(i.text));
  assert.ok(it, JSON.stringify(items));
  assert.match(it.text, /TYCON_ENGRAM_CLAUDE_SETUP=0/);
  assert.doesNotMatch(it.text, /lo conecta solo/);
});

test('EngramClaude_ParaInstalar_FallaInterna_NoPideComandos', (t) => {
  const home = tempHome(t);
  const boom = () => { throw new Error('se rompió'); };
  const lines = MODULE().forInstall({ home, env: { PATH: '/bin' }, which: boom, run: boom, isRealHome: () => true });
  const line = lines.find((l) => /se rompió/.test(l)) || '';
  assert.match(line, /lo vuelve a intentar solo/);
  assert.doesNotMatch(line, /node "/);
});

test('EngramClaude_VersionBajada_LaInstalacionYElArranqueLoLlaman', () => {
  // la instalación que usan los devs (versión bajada, release.js) no pasa por el install del clon: tiene que llamar al
  // paso en la instalación y en el arranque, con los ayudantes que le pasa harness.js
  const rel = fs.readFileSync(path.join(__dirname, '..', 'setup', 'harness', 'release.js'), 'utf8');
  const har = fs.readFileSync(path.join(__dirname, '..', 'setup', 'harness.js'), 'utf8');
  assert.match(rel, /H\.engramClaudeInstall\(ctx, tree\)/, 'release.js install');
  // después de guardar el estado y cerrar la copia: si la persona corta el paso (puede tardar minutos), la instalación ya
  // quedó sana y cerrada, como en el clon
  const call = rel.indexOf('H.engramClaudeInstall(ctx, tree)');
  const closed = rel.indexOf('R.clearUpdateFailure(ctx.home);', rel.indexOf('H.finishSnapshot(ctx, snap, log, { rewroteAll: true'));
  assert.ok(closed > 0 && call > closed, 'el paso corre después de cerrar la instalación');
  assert.match(rel, /H\.engramClaudeLaunch\(ctx, own\.harness\)/, 'release.js startup');
  const helpers = /function releaseHelpers\(ctx\) \{[\s\S]*?\n\}/.exec(har);
  assert.ok(helpers && /engramClaudeInstall/.test(helpers[0]) && /engramClaudeLaunch/.test(helpers[0]), 'releaseHelpers los pasa');
});

test('EngramClaude_RegistroIlegible_NoCorreElSetup', (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, '.claude.json'), '{ esto no es json');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'warning');
  assert.ok(!m.state.calls.some((c) => / setup /.test(` ${c} `)), 'con el registro ilegible no se corre el setup');
  assert.ok(out.warn.some((l) => /no pude leer el registro de Claude Code/.test(l) && !/lo vuelve a intentar solo/.test(l)), out.warn.join('\n'));
});

test('EngramClaude_SetupSePasaDeTiempoYQuedoRegistrado_DiceElTope', (t) => {
  const home = tempHome(t);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const run = (cmd, args, opts) => { if (args[0] === 'setup') { registerEngram(home); return { status: null, error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }), stdout: '', stderr: '' }; } return m.run(cmd, args, opts); };
  const { out } = runEnsure(t, home, { which: m.which, run });
  const line = out.warn.find((l) => /quedó registrado/.test(l)) || '';
  assert.match(line, /5 minutos/);
  assert.doesNotMatch(line, /null/);
});

// ── el recordatorio de guardar memoria, espaciado (T-1033) ──────────────────────────────────────────────────────
// El gancho de engram recuerda guardar memoria cada 15 minutos (`ENGRAM_NUDGE_COOLDOWN_SECS`, 900 por defecto): medido,
// 1.024 recordatorios en 70 sesiones de una semana. El arnés deja la pausa en una hora en `env` de settings.json, sin
// pisar un valor que la persona ya eligió y sin crear un settings.json que no existe.

function writeSettings(home, obj) {
  const file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof obj === 'string' ? obj : `${JSON.stringify(obj, null, 2)}\n`);
  return file;
}
const readSettings = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('EngramClaude_PausaDelRecordatorio_SinValor_LaDejaEnUnaHoraYConservaElResto', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const file = writeSettings(home, { env: { OTRA: '1' }, hooks: { Stop: [] } });
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { r, out } = runEnsure(t, home, m);
  assert.strictEqual(r.state, 'ready');
  const s = readSettings(file);
  assert.strictEqual(s.env.ENGRAM_NUDGE_COOLDOWN_SECS, '3600');
  assert.strictEqual(s.env.OTRA, '1');
  assert.deepStrictEqual(s.hooks, { Stop: [] });
  assert.ok(out.log.some((l) => /recordatorio de guardar memoria/.test(l) && /por hora/.test(l)), out.log.join('\n'));
});

test('EngramClaude_PausaDelRecordatorio_ValorDeLaPersona_NoSeToca', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const file = writeSettings(home, { env: { ENGRAM_NUDGE_COOLDOWN_SECS: '900' } });
  const before = fs.readFileSync(file, 'utf8');
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  const { out } = runEnsure(t, home, m);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.deepStrictEqual(out, { log: [], warn: [] });
});

test('EngramClaude_PausaDelRecordatorio_SinSettingsOIlegible_NoCreaNiPisa', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  runEnsure(t, home, m);
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'settings.json')), 'no crea un settings.json');
  const file = writeSettings(home, '{ roto');
  runEnsure(t, home, m);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ roto');
});

test('EngramClaude_PausaDelRecordatorio_Apagado_NoSeToca', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const file = writeSettings(home, { env: {} });
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  runEnsure(t, home, m, { env: { PATH: '/usr/bin', TYCON_ENGRAM_NUDGE_SPACING: '0' } });
  assert.deepStrictEqual(readSettings(file).env, {});
});

test('EngramClaude_Arranque_ConectadoPeroSinPausa_LanzaDeFondo', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  writeSettings(home, { env: {} });
  const s = fakeSpawn();
  const which = (n) => ({ engram: '/bin/engram', jq: '/bin/jq' })[n] || null;
  const r = MODULE().launchIfNeeded({ home, stateDir: path.join(home, 'state'), env: { PATH: '/bin' }, which, spawn: s.spawn, isRealHome: () => true });
  assert.strictEqual(r, true);
  assert.strictEqual(s.calls.length, 1);
});

test('EngramClaude_PausaDelRecordatorio_YaEnElEntorno_NoSeEscribe', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const file = writeSettings(home, { env: {} });
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  runEnsure(t, home, m, { env: { PATH: '/usr/bin', ENGRAM_NUDGE_COOLDOWN_SECS: '7200' } });
  assert.deepStrictEqual(readSettings(file).env, {});
});

test('EngramClaude_PausaDelRecordatorio_ConBOM_LaEscribeSinBOM', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const file = writeSettings(home, `\uFEFF${JSON.stringify({ env: { OTRA: '1' } })}`);
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  runEnsure(t, home, m);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.startsWith('\uFEFF'));
  assert.deepStrictEqual(JSON.parse(raw).env, { OTRA: '1', ENGRAM_NUDGE_COOLDOWN_SECS: '3600' });
});

test('EngramClaude_PausaDelRecordatorio_SettingsEsUnEnlace_EscribeElDestinoYElEnlaceQueda', (t) => {
  const home = tempHome(t);
  registerEngram(home);
  const real = path.join(home, 'dotfiles', 'settings.json');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '{"env":{}}');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const link = path.join(home, '.claude', 'settings.json');
  try { fs.symlinkSync(real, link); } catch (_) { t.skip('sin enlaces en este sistema'); return; }
  const m = machine(home, { bins: { engram: '/bin/engram', jq: '/bin/jq', claude: '/bin/claude' }, healthy: ['/bin/claude'] });
  runEnsure(t, home, m);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'el enlace sigue siendo enlace');
  assert.strictEqual(readSettings(real).env.ENGRAM_NUDGE_COOLDOWN_SECS, '3600');
});
