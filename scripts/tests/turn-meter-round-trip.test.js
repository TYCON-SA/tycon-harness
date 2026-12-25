'use strict';
// Medición del #3397, sólo en la rama -medir (no entra a main): con el mecanismo de instalación de verdad, instalar la
// versión publicada, actualizar a este árbol, volver atrás y volver adelante, con una sesión abierta en cada paso, en
// Claude Code y en Codex.
//
// Las dos versiones las sirve el «GitHub» de juguete de las suites del mecanismo (scripts/tests/fixtures/
// toy-release-server.js) sobre un repo bare del laboratorio: la publicada es el árbol de su etiqueta, y «la tuya» es este
// árbol con una etiqueta más nueva. Cada paso es el comando de una persona: `harness.js install --version latest`,
// `update --yes`, `rollback` y `rollback` otra vez (la vuelta de la vuelta va adelante). Corren en una casa de prueba,
// sin la máquina.
//
// La sesión abierta sigue con los comandos que tenía antes del paso; la nueva lee los de después. Las dos corren un turno
// (el cierre y el mensaje siguiente) con cada comando. Lo que se espera:
//   · cada comando del mecanismo sale 0 y deja instalada la versión que corresponde;
//   · después de cada paso, ningún comando registrado apunta a un archivo que no está;
//   · con este árbol, ninguno de los nueve ganchos retirados queda registrado y el medidor del turno está en el cierre y
//     en el mensaje siguiente;
//   · la sesión abierta y la nueva corren el turno sin errores, salvo una: la que quedó abierta al volver atrás sigue
//     llamando al medidor del turno, que la versión de antes no tiene, hasta que la reinician. Esa se cuenta y se dice.
// Sin la etiqueta de una versión publicada en la historia, o si el servidor de juguete no arranca, no mide y lo dice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const ON_WINDOWS = process.platform === 'win32';
// el tar del sistema: en Windows el de System32 (el de Git toma «C:» por otra máquina), como el paquete
const { tarCmd } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'npx.js'));
const RETIRED = /(response-style|blocking|large-read)-(meter|notice)\.js|(failed-query|missing-path|push-phantom-ref)-notice\.js/;
const ORG = 'TYCON-SA';
const NAME = 'tycon-harness';

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1e9, windowsHide: true, ...opts });
const git = (cwd, ...args) => run('git', ['-c', 'user.name=lab', '-c', 'user.email=lab@lab.invalid', '-c', 'core.autocrlf=false', ...args], { cwd });
// el repo del autor de juguete, sin la configuración ni los ganchos de git de la máquina
const authorGit = (cwd, ...args) => run('git', ['-c', 'user.name=lab', '-c', 'user.email=lab@lab.invalid', '-c', 'core.autocrlf=false', '-c', `core.hooksPath=${path.join(cwd, '..', 'no-hooks')}`, '-c', 'maintenance.auto=false', ...args],
  { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(cwd, '..', 'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-12-25T18:00:00Z', GIT_COMMITTER_DATE: '2026-12-25T18:00:00Z' } });
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function publishedTag() {
  const r = git(ROOT, 'tag', '--merged', 'HEAD', '--sort=-creatordate', '--list', 'v*');
  return r.status === 0 ? (r.stdout.split('\n').find(Boolean) || null) : null;
}

// el árbol de una ref, en una carpeta (vacía o la del autor, sin tocar su .git)
function exportTree(ref, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const archive = spawnSync('git', ['archive', '--format=tar', ref], { cwd: ROOT, maxBuffer: 2e9, windowsHide: true });
  if (archive.status !== 0) throw new Error(`git archive ${ref}: ${archive.stderr}`);
  const untar = spawnSync(tarCmd(), ['-x', '-f', '-', '-C', dir], { input: archive.stdout, maxBuffer: 1e8, windowsHide: true });
  if (untar.status !== 0) throw new Error(`tar: ${untar.stderr}`);
}

function publish(author, ref, tag) {
  for (const entry of fs.readdirSync(author)) if (entry !== '.git') fs.rmSync(path.join(author, entry), { recursive: true, force: true });
  exportTree(ref, author);
  for (const step of [['add', '-A'], ['commit', '-q', '-m', `versión ${tag}`], ['tag', tag], ['push', '-q', 'origin', 'main', tag]]) {
    const r = authorGit(author, ...step);
    if (r.status !== 0) throw new Error(`git ${step.join(' ')}: ${r.stderr}`);
  }
}

test('RoundTrip_RealInstallUpdateRollback_OpenSessionsAndRegistrations @T-2222-medir', { timeout: 3000000 }, (t) => {
  const tag = publishedTag();
  if (!tag) { t.skip('NO MEDIDO: la historia no trae la etiqueta de una versión publicada'); return; }
  const parts = tag.slice(1).split('.');
  const mineTag = `v${parts.slice(0, 3).join('.')}.${Number(parts[3]) + 1000}`;
  const work = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'round-trip-'));
  let server = null;
  t.after(() => { if (server) server.kill(); fs.rmSync(work, { recursive: true, force: true }); });

  // el remoto con las dos versiones
  const remote = path.join(work, 'remote.git');
  const author = path.join(work, 'author');
  assert.strictEqual(run('git', ['init', '-q', '--bare', '-b', 'main', remote]).status, 0);
  assert.strictEqual(run('git', ['init', '-q', '-b', 'main', author]).status, 0);
  fs.mkdirSync(path.join(work, 'no-hooks'));
  fs.writeFileSync(path.join(work, 'empty.gitconfig'), '');
  assert.strictEqual(authorGit(author, 'remote', 'add', 'origin', remote).status, 0);
  publish(author, tag, tag);

  // el servidor de juguete
  const serverDir = path.join(work, 'server');
  fs.mkdirSync(serverDir);
  const portFile = path.join(serverDir, 'ports.env');
  fs.writeFileSync(path.join(serverDir, 'control.json'), '{ "auth": "none" }\n');
  const serverOut = fs.openSync(path.join(serverDir, 'server.out'), 'a');
  server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'fixtures', 'toy-release-server.js'), '--repo', remote, '--org', ORG, '--name', NAME,
    '--control', path.join(serverDir, 'control.json'), '--log', path.join(serverDir, 'requests.log'), '--port-file', portFile], { stdio: ['ignore', serverOut, serverOut], windowsHide: true });
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) pause(100);
  if (!fs.existsSync(portFile)) { t.skip(`NO MEDIDO: el servidor de versiones de juguete no arrancó (${fs.readFileSync(path.join(serverDir, 'server.out'), 'utf8').slice(-400)})`); return; }
  const ports = Object.fromEntries(fs.readFileSync(portFile, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

  // la casa de prueba
  const home = path.join(work, 'home');
  const harness = path.join(home, '.tycon', 'harness');
  const bin = path.join(work, 'bin');
  const toolsBin = path.join(work, 'tools-bin');
  for (const d of [path.join(home, '.claude'), path.join(home, '.codex'), path.join(home, 'tmp'), bin, toolsBin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{\n  "hooks": {}\n}\n');
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '');
  for (const tool of ['claude', 'codex']) {
    fs.writeFileSync(path.join(toolsBin, tool), `#!/bin/sh\necho "${tool} 0.0.0-lab"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(toolsBin, `${tool}.cmd`), `@echo ${tool} 0.0.0-lab\r\n`);
  }
  if (!ON_WINDOWS) {
    fs.writeFileSync(path.join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/sh\necho "sudo de mentira (laboratorio)" >&2\nexit 1\n', { mode: 0o755 });
  }
  const profile = path.join(work, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({ install: { profile: 'full' } }));
  // el ambiente de la máquina (en Windows hace falta el del sistema para la consola), sin nada del arnés, de Codex ni de git
  const machine = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TYCON_|CODEX_|CLAUDE|GIT_)/i.test(k)));
  const pathKey = Object.keys(machine).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const env = {
    ...machine,
    [pathKey]: `${bin}${path.delimiter}${machine[pathKey] || ''}`,
    ...fakeHomeEnv(home), CODEX_HOME: path.join(home, '.codex'),
    TMPDIR: path.join(home, 'tmp'), TEMP: path.join(home, 'tmp'), TMP: path.join(home, 'tmp'), TYCON_PROFILE: profile,
    TYCON_SETTINGS_PATH: path.join(home, '.claude', 'settings.json'), CLAUDE_MD_PATH: path.join(home, '.claude', 'CLAUDE.md'),
    TYCON_GIT_HOOKS_DIR: path.join(home, '.git-hooks'), LAUNCHCTL_BIN: path.join(bin, 'launchctl'),
    TYCON_TOOLS_DETECT_PATH: toolsBin,
    TYCON_RELEASE_API: ports.API, TYCON_RELEASE_GIT: ports.GIT, TYCON_RELEASE_RAW: ports.RAW, TYCON_RELEASE_ARCHIVE: ports.CODELOAD,
    TYCON_NO_NIGHTLY_EXAM: '1', TYCON_NO_GUI_ENV: '1', TYCON_BENCH_DAILY: '0', TYCON_STAGE_METRICS: '0', TYCON_NO_MODS: '1',
    TYCON_STARTUP_DETACH: '0', TYCON_UPDATE_NETWORK_BUDGET_S: '180', TYCON_HARNESS_NODE: '0', TYCON_GUARD_AUTO_UPDATE: '0',
    TYCON_UPDATE_APPLY: 'auto', TYCON_UPDATE_CHANNEL: 'latest', TYCON_THIRD_PARTY: '0',
    TYCON_NO_AZ_PROJECTS_REFRESH: '1', TYCON_NO_ENGRAM_PROJECT_CHECK: '1', TYCON_NO_ENGRAM_VERSION_CHECK: '1',
    TYCON_NO_SQLITE_CHECK: '1', TYCON_NO_UPLOAD_RUNS: '1', TYCON_NO_DOWNLOAD_RUNS: '1', TYCON_NO_COLLECT_FINDINGS: '1',
    TYCON_MAILBOX_URL_BASE: 'http://127.0.0.1:9',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0',
  };

  const mechanism = (program, args) => {
    const r = run(process.execPath, [program, ...args], { env, cwd: home, input: '', timeout: 900000 });
    return { status: r.status, tail: r.status === 0 ? '' : String(r.stdout || '').slice(-600) + String(r.stderr || r.error || '').slice(-600) };
  };
  const installed = () => path.join(harness, 'scripts', 'setup', 'harness.js');
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return {}; } };
  const versionOf = (dir) => readJson(path.join(dir, '.tycon-release.json')).version || null;
  function commands(tool) {
    const j = readJson(tool === 'claude' ? path.join(home, '.claude', 'settings.json') : path.join(home, '.codex', 'hooks.json'));
    const out = [];
    for (const [event, groups] of Object.entries(j.hooks || {})) {
      if (event !== 'Stop' && event !== 'UserPromptSubmit') continue;
      for (const g of groups) for (const h of g.hooks || []) out.push({ event, command: String(h.command) });
    }
    return out;
  }
  // el último archivo .js o .sh del comando, con o sin comillas
  const scriptOf = (command) => {
    const found = command.match(/"[^"]+\.(?:js|sh)"|[^\s"']+\.(?:js|sh)(?=\s|$)/g);
    return found ? found[found.length - 1].replace(/"/g, '').replace(/^~(?=[\\/])/, home) : null;
  };
  const transcript = path.join(work, 'turn.jsonl');
  fs.writeFileSync(transcript, [
    { type: 'user', message: { role: 'user', content: 'cómo vas?' }, timestamp: '2026-12-25T18:00:00.000Z' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Bien.' }] }, timestamp: '2026-12-25T18:00:05.000Z' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  function runTurn(list, session) {
    const failed = [];
    for (const c of list) {
      const base = { session_id: session, transcript_path: transcript, cwd: work, hook_event_name: c.event };
      const input = JSON.stringify(c.event === 'Stop' ? { ...base, last_assistant_message: 'Bien.' } : { ...base, prompt: 'seguí' });
      const r = spawnSync(c.command, { shell: true, env, input, encoding: 'utf8', timeout: 120000, maxBuffer: 1e8, windowsHide: true });
      const file = scriptOf(c.command);
      if (r.status !== 0 || /Cannot find module|MODULE_NOT_FOUND/.test(r.stderr || '')) {
        failed.push({ event: c.event, script: file ? path.basename(file) : c.command.slice(0, 120), status: r.status, missing: Boolean(file && !fs.existsSync(file)), stderr: String(r.stderr || '').slice(0, 240) });
      }
    }
    return { ran: list.length, failed };
  }
  function registrations() {
    const res = {};
    for (const tool of ['claude', 'codex']) {
      const list = commands(tool);
      res[tool] = {
        stop: list.filter((c) => c.event === 'Stop').length,
        prompt: list.filter((c) => c.event === 'UserPromptSubmit').length,
        turnMeter: list.filter((c) => /turn-meter\.js/.test(c.command)).map((c) => c.event).sort(),
        retired: list.filter((c) => RETIRED.test(c.command)).map((c) => `${c.event} ${path.basename(scriptOf(c.command) || '')}`),
        missing: [...new Set(list.map((c) => scriptOf(c.command)).filter((f) => f && !fs.existsSync(f)).map((f) => path.relative(home, f)))],
      };
    }
    return res;
  }

  const steps = [];
  function step(name, expected, change) {
    const open = { claude: commands('claude'), codex: commands('codex') };
    const command = change();
    const n = steps.length;
    steps.push({
      name, expected, installed: versionOf(harness), previous: versionOf(path.join(home, '.tycon', 'previous')), command, ...registrations(),
      openSession: { claude: runTurn(open.claude, `open-${n}`), codex: runTurn(open.codex, `open-codex-${n}`) },
      newSession: { claude: runTurn(commands('claude'), `new-${n}`), codex: runTurn(commands('codex'), `new-codex-${n}`) },
    });
  }
  const publishedTree = path.join(work, 'published');
  exportTree(tag, publishedTree);
  step(`instalar la publicada (${tag})`, tag.slice(1), () => mechanism(path.join(publishedTree, 'scripts', 'setup', 'harness.js'), ['install', '--version', 'latest', '--yes']));
  step(`actualizar a este árbol (${mineTag})`, mineTag.slice(1), () => { publish(author, 'HEAD', mineTag); return mechanism(installed(), ['update', '--yes']); });
  step('volver atrás (rollback)', tag.slice(1), () => mechanism(installed(), ['rollback']));
  step('volver adelante (rollback otra vez)', mineTag.slice(1), () => mechanism(installed(), ['rollback']));

  console.log(`medición ida, vuelta e ida con el mecanismo (${process.platform}, desde ${tag}):\n${JSON.stringify(steps, null, 1)}`);

  for (const s of steps) {
    assert.strictEqual(s.command.status, 0, `${s.name}: el comando sale 0 (${s.command.tail})`);
    assert.strictEqual(s.installed, s.expected, `${s.name}: queda instalada ${s.expected}`);
    const mine = s.expected === mineTag.slice(1);
    for (const tool of ['claude', 'codex']) {
      assert.deepStrictEqual(s[tool].missing, [], `${s.name} · ${tool}: ningún registro apunta a un archivo que no está`);
      assert.deepStrictEqual(s.newSession[tool].failed, [], `${s.name} · ${tool}: una sesión nueva corre el turno sin errores`);
      if (mine) {
        assert.deepStrictEqual(s[tool].retired, [], `${s.name} · ${tool}: no queda registrado ninguno de los nueve retirados`);
        assert.deepStrictEqual(s[tool].turnMeter, ['Stop', 'UserPromptSubmit'], `${s.name} · ${tool}: el medidor del turno, una vez en cada evento`);
      }
      // la sesión que quedó abierta al volver atrás llama al medidor del turno hasta que la reinician: es lo único aceptado
      const open = s.openSession[tool].failed.filter((f) => !(s.name.startsWith('volver atrás') && f.script === 'turn-meter.js' && f.missing));
      assert.deepStrictEqual(open, [], `${s.name} · ${tool}: la sesión abierta corre el turno sin errores`);
    }
  }
  // Una suite en verde no deja su salida en el registro de la CI: la medición termina en rojo a propósito, con los números
  // en el mensaje, para que se lean. Llegar acá es que todas las comprobaciones de arriba pasaron.
  const line = (s) => `${s.name}: sale ${s.command.status}, instalada ${s.installed}; ` + ['claude', 'codex'].map((tool) =>
    `${tool} medidor ${s[tool].turnMeter.join('+') || 'no'}, retirados ${s[tool].retired.length}, sin archivo ${s[tool].missing.length}, abierta ${s.openSession[tool].failed.length}/${s.openSession[tool].ran} con error, nueva ${s.newSession[tool].failed.length}/${s.newSession[tool].ran}`).join('; ');
  assert.fail(`MEDIDO, TODO EN ORDEN (${process.platform}, desde ${tag}) — ${steps.map(line).join(' | ')}`);
});
