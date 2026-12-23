'use strict';
// SÓLO PARA MEDIR, en una rama sin pedido: cuánto espera una sesión al abrir con los avisos de a uno y con el arranque
// único. Dos casas nuevas con el instalador de verdad, en la misma máquina, y N arranques intercalados de cada una.
// Tiempo de reloj hasta que termina el último gancho, y procesos que se abrieron (el registro de Windows, evento 4688).
// stable-data: mide cuánto tarda; el reloj es lo medido y no se compara con nada guardado
// reloj: mide cuánto tarda, y sólo lo informa: ningún tiempo pone la prueba en rojo
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = process.env.MEASURE_ROOT || path.resolve(__dirname, '..', '..');
const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
const WIN = process.platform === 'win32';
const N = Number(process.env.MEASURE_ROUNDS || 5);
const T0 = Date.now();
const LAST_ROUND_MS = 11.5 * 60000;   // el corredor corta la suite a los 15 min: después de esto no empieza otra vuelta
const SETTLE_MS = 5000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const sec = (ms) => (ms / 1000).toFixed(1);

const bash = WIN ? require(path.join(ROOT, 'scripts', 'lib', 'git-bash.js')).findGitBash({}).path : '/bin/bash';

async function startServer(work, bare) {
  const url = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8')).remotes[0];
  const [, org, name] = /^https:\/\/[^/]+\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  const dir = path.join(work, 'server');
  fs.mkdirSync(dir, { recursive: true });
  const control = path.join(dir, 'control.json');
  const ports = path.join(dir, 'ports.txt');
  fs.writeFileSync(control, '{ "auth": "none" }\n');
  const out = fs.openSync(path.join(dir, 'server.out'), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'fixtures', 'toy-release-server.js'), '--repo', bare, '--org', org, '--name', name,
    '--control', control, '--log', path.join(dir, 'requests.log'), '--port-file', ports], { stdio: ['ignore', out, out], windowsHide: true });
  fs.closeSync(out);
  for (let i = 0; i < 200 && !fs.existsSync(ports); i++) await sleep(100);
  assert.ok(fs.existsSync(ports), 'el servidor de juguete no arrancó');
  const p = Object.fromEntries(fs.readFileSync(ports, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { stop: () => child.kill(), env: { TYCON_RELEASE_API: p.API, TYCON_RELEASE_GIT: p.GIT, TYCON_RELEASE_RAW: p.RAW, TYCON_RELEASE_ARCHIVE: p.CODELOAD } };
}

function homeEnv(home, extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TYCON_|CLAUDE_|CLAUDECODE|CODEX_|NODE_TEST_CONTEXT|NODE_V8_COVERAGE)/i.test(k)));
  Object.assign(env, { TYCON_TEMP_SWEEP: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_UPDATE: '0', TYCON_OFFICE_LINK: '0', TYCON_TEAM_REFRESH: '0',
    TYCON_NO_NIGHTLY_EXAM: '1', TYCON_BENCH_DAILY: '0', TYCON_NO_GUI_ENV: '1', LAUNCHCTL_BIN: '/usr/bin/true', TYCON_EXAM_LAUNCHAGENTS: path.join(home, 'LaunchAgents'), TYCON_CODEX: '0',
    TYCON_PROFILE: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, extra, { HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), CODEX_HOME: path.join(home, '.codex') });
  if (WIN) {
    env.HOMEDRIVE = path.parse(home).root.replace(/\\$/, '');
    env.HOMEPATH = home.slice(env.HOMEDRIVE.length);
    env.APPDATA = path.join(home, 'AppData', 'Roaming');
    env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
    for (const d of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  }
  return env;
}

/** Un programa con su salida a un archivo (lo que deje de fondo no retiene la espera): `{ code, ms, out }`. */
function exec(cmd, args, { env, cwd, log, capMs }) {
  return new Promise((resolve) => {
    const t = Date.now();
    const fd = fs.openSync(log, 'w');
    const c = spawn(cmd, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true });
    fs.closeSync(fd);
    const k = setTimeout(() => c.kill(), capMs);
    const end = (code) => { clearTimeout(k); resolve({ code, ms: Date.now() - t, out: fs.readFileSync(log, 'utf8') }); };
    c.on('error', (e) => { fs.appendFileSync(log, e.message); end(null); });
    c.on('exit', end);
  });
}

/** Un gancho, como lo lanza Claude Code: el bash de Git con `-c` y el evento por la entrada. */
function fire(command, { env, cwd, payload }) {
  return new Promise((resolve) => {
    const t = Date.now();
    let out = '';
    const c = spawn(bash, ['-c', command], { cwd, env, windowsHide: true });
    const k = setTimeout(() => c.kill(), 90000);
    c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', () => {});
    c.on('error', () => { clearTimeout(k); resolve({ ms: Date.now() - t, code: null, out }); });
    // un momento para que llegue lo escrito; el tiempo es el de la salida
    c.on('exit', (code) => { clearTimeout(k); const ms = Date.now() - t; setTimeout(() => { c.stdout.destroy(); c.stderr.destroy(); resolve({ ms, code, out }); }, 200); });
    c.stdin.on('error', () => {});
    c.stdin.end(JSON.stringify(payload));
  });
}
const pwsh = (script) => spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 1 << 28 });

/** Los procesos abiertos desde `since`: `[{ at, pid, parent, name }]`, o null si Windows no los dio. */
let why = '';
function processLog(since) {
  const r = pwsh(`$ErrorActionPreference='Stop'; Get-WinEvent -FilterHashtable @{LogName='Security';Id=4688;StartTime=[DateTimeOffset]::FromUnixTimeMilliseconds(${since}).LocalDateTime} | ForEach-Object { $x=([xml]$_.ToXml()).Event.EventData.Data; $h=@{}; foreach($d in $x){$h[$d.Name]=$d.'#text'}; '{0}|{1}|{2}|{3}' -f ([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds(),$h['NewProcessId'],$h['ProcessId'],$h['NewProcessName'] }`);
  if (r.status !== 0) { why = String(r.stderr || r.error || r.signal).replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').slice(0, 150); return null; }
  return r.stdout.split(/\r?\n/).filter(Boolean).reverse().map((l) => { const [at, pid, parent, name] = l.split('|'); return { at: Number(at), pid: Number(pid), parent: Number(parent), name: path.win32.basename(name || '').toLowerCase() }; }).sort((a, b) => a.at - b.at);
}
/** De esos, los que bajan de este proceso entre `from` y `to`. */
function descendants(log, from, to) {
  const mine = new Set([process.pid]);
  return log.filter((e) => e.at >= from - 50 && e.at <= to && mine.has(e.parent) && mine.add(e.pid));
}

test('Medicion_AbrirUnaSesion_DeAUnoContraElUnico', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'm-'));
  W.logsIn(path.join(work, 'logs'));
  const head = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const server = await startServer(work, W.makeBare(work, { head }));
  try {
    const sides = {};
    await Promise.all([['uno', { TYCON_STARTUP_DISPATCH: '0' }], ['juntos', {}]].map(async ([id, extra]) => {
      const home = path.join(work, id);
      fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(home, '.claude.json'), '{}\n');
      const env = homeEnv(home, { ...server.env, ...extra });
      const args = ['--profile', 'full', '--integrations', 'none', '--packs', 'all', '--yes'];
      const r = WIN
        ? await exec('pwsh', ['-NoProfile', '-File', path.join(ROOT, 'scripts', 'setup', 'get-harness.ps1'), '--', ...args], { cwd: work, env, log: path.join(work, `install-${id}.log`), capMs: 480000 })
        : await exec(bash, [path.join(ROOT, 'scripts', 'setup', 'get-harness.sh'), '--', ...args], { cwd: work, env, log: path.join(work, `install-${id}.log`), capMs: 480000 });
      assert.strictEqual(r.code, 0, `la instalación «${id}» salió ${r.code} a los ${sec(r.ms)} s:\n${r.out.slice(-1500)}`);
      const repo = path.join(work, `repo-${id}`);
      const c = spawnSync('git', ['clone', '-q', '--shared', ROOT, repo], { env, encoding: 'utf8' });
      assert.strictEqual(c.status, 0, c.stderr);
      sides[id] = { id, home, env: { ...env, CLAUDE_PROJECT_DIR: repo }, repo, installMs: r.ms, runs: [] };
    }));
    // el mismo filtro que Claude Code: los de «startup»; afuera, los vigías que quedan abiertos toda la sesión
    const commands = (s) => JSON.parse(fs.readFileSync(path.join(s.home, '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')).hooks.SessionStart
      .filter((g) => !g.matcher || g.matcher.split('|').includes('startup')).flatMap((g) => g.hooks.map((h) => h.command)).filter((c) => !/office-inbox-watch|coordination-tasks-watch/.test(c));
    const one = async (s, i) => {
      const payload = { session_id: `m-${s.id}-${i}`, transcript_path: path.join(work, 't.jsonl'), cwd: s.repo, hook_event_name: 'SessionStart', source: 'startup', permission_mode: 'default' };
      const cmds = commands(s);
      const from = Date.now();
      const rs = await Promise.all(cmds.map((c) => fire(c, { env: s.env, cwd: s.repo, payload }).then((r) => ({ name: W.hookName(c), ...r }))));
      const wall = Math.max(...rs.map((r) => r.ms));
      await sleep(SETTLE_MS);
      return { i, from, wall, count: cmds.length, rs, boot: Math.max(0, ...rs.filter((r) => /bootstrap/.test(r.name)).map((r) => r.ms)), notices: Math.max(0, ...rs.filter((r) => !/bootstrap/.test(r.name)).map((r) => r.ms)),
        late: rs.filter((r) => /startup-notices/.test(r.name) && /siguen corriendo|con tu próximo mensaje/.test(r.out)).length, bad: rs.filter((r) => r.code !== 0).map((r) => `${r.name}:${r.code}`) };
    };
    const { uno, juntos } = sides;
    assert.ok(!commands(uno).some((c) => /startup-notices/.test(c)), 'la casa «de a uno» quedó con el gancho único');
    assert.ok(commands(juntos).some((c) => /startup-notices/.test(c)), 'la casa «juntos» quedó sin el gancho único');
    let defender = 'no aplica';
    if (WIN) {
      const a = pwsh("auditpol /set '/subcategory:Process Creation' /success:enable | Out-Null; $a = $LASTEXITCODE; $s = Get-MpComputerStatus; \"antivirus en tiempo real: $($s.RealTimeProtectionEnabled), auditoría $a\"");
      defender = (a.stdout || a.stderr || 'no lo pude leer').trim().split(/\r?\n/).pop();
    }
    // la primera de cada casa calienta el disco y no cuenta
    await one(uno, 'calienta'); await one(juntos, 'calienta');
    const since = Date.now();
    for (let i = 0; i < N && Date.now() - T0 < LAST_ROUND_MS; i++) {
      for (const s of i % 2 ? [juntos, uno] : [uno, juntos]) s.runs.push(await one(s, i));
    }
    assert.ok(uno.runs.length, 'no hubo tiempo para ninguna vuelta');
    const log = WIN ? processLog(since) : null;
    const procs = (s) => (log && log.length ? s.runs.map((r) => [descendants(log, r.from, r.from + r.wall).length, descendants(log, r.from, r.from + r.wall + SETTLE_MS).length]) : null);
    const list = (s, k) => s.runs.map((r) => sec(r[k])).join(' ');
    const names = (s) => { const r = s.runs.slice().sort((x, y) => x.wall - y.wall)[s.runs.length >> 1]; return r.rs.slice().sort((x, y) => y.ms - x.ms).slice(0, 2).map((x) => `${x.name} ${sec(x.ms)}`).join(', '); };
    t.diagnostic(`${os.cpus().length} núcleos, ${defender}; ganchos ${uno.runs[0].count} → ${juntos.runs[0].count}; instalar ${sec(uno.installMs)}/${sec(juntos.installMs)} s; fallaron ${[...uno.runs, ...juntos.runs].flatMap((r) => r.bad).join(',') || 'ninguno'}; tarde ${juntos.runs.filter((r) => r.late).length}`);
    t.diagnostic(`espera s · de a uno ${sec(med(uno.runs.map((r) => r.wall)))} (${list(uno, 'wall')}) · juntos ${sec(med(juntos.runs.map((r) => r.wall)))} (${list(juntos, 'wall')})`);
    t.diagnostic(`sólo avisos s · de a uno ${sec(med(uno.runs.map((r) => r.notices)))} (${list(uno, 'notices')}) · juntos ${sec(med(juntos.runs.map((r) => r.notices)))} (${list(juntos, 'notices')})`);
    t.diagnostic(`reaplicar s · de a uno ${sec(med(uno.runs.map((r) => r.boot)))} (${list(uno, 'boot')}) · juntos ${sec(med(juntos.runs.map((r) => r.boot)))} (${list(juntos, 'boot')}) · lentos: ${names(uno)} / ${names(juntos)}`);
    const a = procs(uno); const b = procs(juntos);
    t.diagnostic(a ? `procesos en la espera · de a uno ${med(a.map((x) => x[0]))} (${a.map((x) => x[0]).join(' ')}) · juntos ${med(b.map((x) => x[0]))} (${b.map((x) => x[0]).join(' ')}) · con los de fondo ${med(a.map((x) => x[1]))} / ${med(b.map((x) => x[1]))}` : `procesos: Windows no los dio · ${why || 'registro vacío'}`);
  } finally { server.stop(); await sleep(1000); try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (_) { /* la máquina se borra */ } }
});
