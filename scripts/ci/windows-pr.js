#!/usr/bin/env node
'use strict';
/**
 * windows-pr.js — lo que se rompió en un Windows de verdad, ensayado en cada pedido (T-712), en un trabajo windows-latest
 * de la CI pública (.github/workflows/ci.yml, el job `windows-pr`). Un escenario por trabajo, todos a la vez.
 *
 * POR QUÉ EXISTE. La CI del público corre en Linux, y el ensayo de Windows de siempre (`windows-rehearsal.js`) corre
 * sólo en la cola de merge y nunca pone rojo lo que encuentra. El 8/12 una VM con Windows encontró en una tarde fallas que
 * ninguna prueba veía: la instalación desde las dos consolas, la actualización de una máquina con el estado en el lugar
 * de siempre (T-710), sqlite3 fuera del PATH (#2478), la firma con la carpeta escrita de otra forma (#2474) y arranques de
 * 7 a 21 s por gancho (T-714). Esto los corre sobre el árbol del pedido, antes de que entre.
 *
 * LOS ESCENARIOS (`--scenario`)
 *   install-pwsh      la instalación de cero con `get-harness.ps1` desde PowerShell 7, con los comandos de la página;
 *                     después `harness.js doctor` y los ganchos de arranque con su tiempo
 *   install-gitbash   lo mismo con `get-harness.sh` desde el bash de Git
 *   update-published  una máquina con la versión anterior (el primer padre del commit que se prueba: lo que hoy está
 *                     publicado), con el estado en el lugar de siempre (`~/.claude/.tycon-pipeline`) y el piloto de
 *                     BMAD 7 en `all`, que se actualiza a este árbol con el actualizador DE LA VERSIÓN VIEJA; después
 *                     doctor y los ganchos de arranque
 *   edges             sqlite3 de verdad fuera del PATH del proceso (lo tiene que encontrar engram-upgrade.js) y las
 *                     pruebas de la firma con `C:\…` firmada como `C:/…` (`@fix-T-389-T`), en Windows
 * Las versiones salen de un GitHub de juguete (scripts/tests/fixtures/toy-release-server.js) que sirve un repo bare con
 * los commits que se ensayan, con el nombre del repo público: el instalador no sabe que no habla con GitHub. Cada
 * escenario usa su propia carpeta de usuario (`USERPROFILE`, `HOME`) dentro de `--work`: nunca la de la máquina.
 *
 * EL VEREDICTO, en tres colores:
 *   · NO PUDE ENSAYAR (rojo siempre): no se armó el repo de juguete, el servidor no arrancó, no hay PowerShell 7 o el
 *     bash de Git, no se pudo conseguir sqlite3, o las pruebas filtradas no corrieron ninguna. Un ensayo que no midió
 *     no prueba nada.
 *   · HALLAZGO: lo que el ensayo encuentra (la instalación sale con error, doctor con rojos, un gancho de arranque que
 *     falla o se pasa de su tope, una prueba en rojo). Con `--mode block` es rojo; con `--mode warn` es un aviso en la
 *     corrida y el trabajo queda verde. El modo lo fija el ci.yml (`TYCON_WINDOWS_PR_MODE`), y lo decide el dueño.
 *   · El TIEMPO de cada gancho de arranque es un dato (para T-714), no un hallazgo: sólo cuenta si se pasa del tope.
 * El reporte va a la salida, al resumen de la corrida en GitHub y a `<work>/windows-pr.json`.
 *
 * FUERA DE WINDOWS corre igual (así se prueba en una Mac o en Linux): lo que sólo existe en Windows (PowerShell 7 si
 * no está, la carpeta de paquetes de winget) sale «no medido» y no es rojo; en Windows, el mismo «no medido» es rojo.
 *
 * Uso: node scripts/ci/windows-pr.js --scenario <escenario> --work <carpeta> [--mode warn|block]
 * SALIDAS: 0 ensayó (y con `block`, sin hallazgos) · 1 no pudo ensayar, o hallazgos con `block` · 2 uso.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCENARIOS = Object.freeze(['install-pwsh', 'install-gitbash', 'update-published', 'edges']);
const MODES = Object.freeze(['warn', 'block']);
const IS_WIN = process.platform === 'win32';
// los topes, en segundos: cada paso el suyo, y juntos debajo del tope del trabajo (30 minutos en el ci.yml)
const CAP = Object.freeze({ git: 120, install: 600, update: 600, doctor: 180, hook: 60, hooksAll: 240, sqlite: 300, tests: 300 });
// los comandos de instalar de la página pública (getting-started/windows.md), sin el --dry-run
const INSTALL_ARGS = Object.freeze(['--profile', 'full', '--integrations', 'none', '--packs', 'all', '--yes']);
// la versión anterior y la nueva, con números que cualquier árbol acepta (más altos que el piso de version.json)
const OLD_TAG = 'v2099.01.01.1';
const NEW_TAG = 'v2099.01.01.2';
const T389 = '@fix-T-389-T';

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

/** Corre un programa con su tope: `{ code, out, ms, timedOut, error }`. Nunca tira. */
function run(cmd, args, { cwd = ROOT, env = process.env, capS = 120, input = null } = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: capS * 1000, maxBuffer: 64 * 1024 * 1024 });
  const timedOut = Boolean(r.error && r.error.code === 'ETIMEDOUT');
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, ms: Date.now() - t0, timedOut, error: r.error && !timedOut ? r.error.message : null };
}
const tail = (s, n = 12) => String(s || '').replace(/\r/g, '').trim().split('\n').slice(-n).join('\n');

/** El reporte del escenario: lo que se anota mientras corre y el veredicto al final. */
function newReport(scenario, mode) {
  return { scenario, mode, platform: process.platform, node: process.versions.node, started: new Date().toISOString(), blocked: null, steps: [], hooks: null };
}
// un paso: `ok` | `finding` (lo que el ensayo encontró) | `not_measured` (sin lo que hace falta para medir)
function step(report, id, status, detail, ms = null) { report.steps.push({ id, status, detail: String(detail || '').trim(), ms }); }
// no se pudo ensayar: el primer motivo queda, los pasos que siguen no corren
function blocked(report, why) { if (!report.blocked) report.blocked = why; }

/**
 * El veredicto: `{ code, findings, notMeasured }`. Rojo (1) si no se pudo ensayar, si en Windows un paso no midió, o si
 * hay hallazgos con `block`. Fuera de Windows, «no medido» es lo esperado.
 */
function verdict(report, { isWin = IS_WIN, known = [] } = {}) {
  const knownFor = (s) => known.find((k) => k.scenario === report.scenario && k.step === s.id) || null;
  const all = report.steps.filter((s) => s.status === 'finding');
  // lo que hoy ya falla en main y está anotado con su tarea avisa y no frena; lo nuevo frena (con `block`)
  const findings = all.filter((s) => !knownFor(s));
  const knownFindings = all.filter((s) => knownFor(s)).map((s) => Object.assign({ task: knownFor(s).task }, s));
  // una falla anotada que ya no falla: la anotación sobra (se dice; no frena)
  const stale = known.filter((k) => k.scenario === report.scenario && report.steps.some((s) => s.id === k.step && s.status === 'ok'));
  const notMeasured = report.steps.filter((s) => s.status === 'not_measured');
  const measured = report.steps.filter((s) => s.status === 'ok' || s.status === 'finding');
  let code = 0;
  if (report.blocked) code = 1;
  else if (!measured.length) code = 1;
  else if (isWin && notMeasured.length) code = 1;
  else if (findings.length && report.mode === 'block') code = 1;
  return { code, findings, knownFindings, stale, notMeasured };
}

/**
 * Las fallas que hoy ya da main, cada una con su tarea (`windows-pr-known.json`): `{ known }` o `{ problem }`. Una
 * entrada sin tarea, de un escenario o un paso que no existen, o repetida, es un archivo roto: no se ensaya a medias.
 */
const KNOWN_FILE = path.join(__dirname, 'windows-pr-known.json');
const STEP_IDS = Object.freeze({
  'install-pwsh': ['install-pwsh', 'doctor-pwsh', 'startup-hooks-pwsh'],
  'install-gitbash': ['install-gitbash', 'doctor-gitbash', 'startup-hooks-gitbash'],
  'update-published': ['install-published', 'startup-hooks-published', 'update', 'doctor-updated', 'startup-hooks-updated'],
  edges: ['sqlite3-outside-path', 'waiver-key'],
});
function readKnown(file = KNOWN_FILE) {
  let d = null;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { problem: `no pude leer ${path.basename(file)}: ${e.code || e.message}` }; }
  if (!d || !Array.isArray(d.known)) return { problem: `${path.basename(file)} no trae la lista \`known\`` };
  const seen = new Set();
  for (const k of d.known) {
    const where = JSON.stringify(k);
    if (!k || !STEP_IDS[k.scenario] || !STEP_IDS[k.scenario].includes(k.step)) return { problem: `${path.basename(file)}: ${where} no nombra un escenario y un paso que existan` };
    if (!/^T-\d+$/.test(String(k.task || ''))) return { problem: `${path.basename(file)}: ${where} no trae su tarea (\`task\`: T-<número>)` };
    if (!String(k.why || '').trim()) return { problem: `${path.basename(file)}: ${where} no dice qué falla (\`why\`)` };
    const key = `${k.scenario}/${k.step}`;
    if (seen.has(key)) return { problem: `${path.basename(file)}: ${key} está dos veces` };
    seen.add(key);
  }
  return { known: d.known };
}

// ── el GitHub de juguete ──────────────────────────────────────────────────────────────────────────────────────

/** El nombre del repo público, del árbol: el instalador sólo acepta los remotos declarados. */
function publicRepo() {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8'));
  const m = /github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(String(r.remotes && r.remotes[0]));
  if (!m) throw new Error('scripts/setup/public-remotes.json no declara un repo de GitHub');
  return { org: m[1], name: m[2] };
}

/**
 * El repo bare de juguete: `main` en `head` con la etiqueta `NEW_TAG`; con `old`, además `OLD_TAG` en ese commit (lo
 * que hoy está publicado). Devuelve la ruta, o tira con el motivo.
 */
function makeBare(work, { head, old = null }) {
  const bare = path.join(work, 'remote.git');
  const git = (...a) => {
    const r = run('git', a, { capS: CAP.git });
    if (r.code !== 0) throw new Error(`git ${a.slice(0, 3).join(' ')}: ${tail(r.out, 3) || r.error || 'sin salida'}`);
    return r.out.trim();
  };
  git('clone', '-q', '--bare', '--no-tags', ROOT, bare);
  git('-C', bare, 'update-ref', 'refs/heads/main', head);
  git('-C', bare, 'tag', NEW_TAG, head);
  if (old) git('-C', bare, 'tag', OLD_TAG, old);
  return bare;
}

/** Arranca el servidor de juguete sobre el bare: `{ env, stop }` con las variables que apuntan el cliente a él. */
async function startServer(work, bare) {
  const { org, name } = publicRepo();
  const dir = path.join(work, 'server');
  fs.mkdirSync(dir, { recursive: true });
  const control = path.join(dir, 'control.json');
  const ports = path.join(dir, 'ports.txt');
  fs.writeFileSync(control, '{ "auth": "none" }\n');
  const out = fs.openSync(path.join(dir, 'server.out'), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'fixtures', 'toy-release-server.js'), '--repo', bare, '--org', org, '--name', name,
    '--control', control, '--log', path.join(dir, 'requests.log'), '--port-file', ports], { stdio: ['ignore', out, out], windowsHide: true });
  const stop = () => { try { child.kill(); } catch (_) { /* ya no está */ } };
  for (let i = 0; i < 150 && !fs.existsSync(ports); i++) await new Promise((r) => setTimeout(r, 100));
  if (!fs.existsSync(ports)) { stop(); throw new Error(`el GitHub de juguete no arrancó: ${tail(fs.readFileSync(path.join(dir, 'server.out'), 'utf8'), 3)}`); }
  const p = Object.fromEntries(fs.readFileSync(ports, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { stop, env: { TYCON_RELEASE_API: p.API, TYCON_RELEASE_GIT: p.GIT, TYCON_RELEASE_RAW: p.RAW, TYCON_RELEASE_ARCHIVE: p.CODELOAD }, repo: `${org}/${name}` };
}

/** Una carpeta de usuario nueva, con Claude Code «instalado» (su `~/.claude.json`, que el arnés nunca crea). */
function makeHome(work, id) {
  const home = path.join(work, 'users', id);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude.json'), '{}\n');
  return home;
}
/** El ambiente de esa carpeta de usuario: la de la máquina no se ve. */
function homeEnv(home, extra = {}) {
  // nada del arnés ni de las herramientas de quien lanza (una llave TYCON_*, otra casa de Claude Code o de Codex): sólo
  // lo que el escenario pone
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TYCON_|CLAUDE_|CLAUDECODE|CODEX_)/i.test(k)));
  Object.assign(env, extra, { HOME: home, USERPROFILE: home });
  if (IS_WIN) {
    env.HOMEDRIVE = path.parse(home).root.replace(/\\$/, '');
    env.HOMEPATH = home.slice(env.HOMEDRIVE.length);
    // las carpetas de la aplicación también son de esa persona, como en una cuenta nueva
    env.APPDATA = path.join(home, 'AppData', 'Roaming');
    env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
    for (const d of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  }
  return env;
}
const installedHarness = (home) => path.join(home, '.tycon', 'harness', 'scripts', 'setup', 'harness.js');

/** El bash de Git (en Windows, nunca el lanzador de WSL), o null. */
function gitBash() {
  const r = require(path.join(ROOT, 'scripts', 'lib', 'git-bash.js')).findGitBash({});
  return r && r.path ? r.path : null;
}
function hasPwsh() { return run('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { capS: 60 }).code === 0; }

// ── los pasos ──────────────────────────────────────────────────────────────────────────────────────────────

/** La instalación de cero con el guion de entrada de la consola pedida. */
function stepInstall(report, { shell, work, home, server }) {
  const id = `install-${shell}`;
  const env = homeEnv(home, server.env);
  let r;
  if (shell === 'pwsh') {
    if (!hasPwsh()) return step(report, id, 'not_measured', 'no hay PowerShell 7 (pwsh) en esta máquina');
    r = run('pwsh', ['-NoProfile', '-File', path.join(ROOT, 'scripts', 'setup', 'get-harness.ps1'), '--', ...INSTALL_ARGS], { cwd: work, env, capS: CAP.install });
  } else {
    const bash = gitBash();
    if (!bash) return step(report, id, 'not_measured', 'no encontré el bash de Git');
    r = run(bash, [path.join(ROOT, 'scripts', 'setup', 'get-harness.sh').replace(/\\/g, '/'), '--', ...INSTALL_ARGS], { cwd: work, env, capS: CAP.install });
  }
  fs.writeFileSync(path.join(work, `${id}.log`), r.out);
  if (r.timedOut) return step(report, id, 'finding', `no terminó en ${CAP.install} s`, r.ms);
  if (r.code !== 0 || !fs.existsSync(installedHarness(home))) return step(report, id, 'finding', `salió ${r.code}${r.error ? ` (${r.error})` : ''}:\n${tail(r.out)}`, r.ms);
  return step(report, id, 'ok', `instalado en ${Math.round(r.ms / 1000)} s`, r.ms);
}

/** `harness.js doctor --json` del arnés instalado: sin rojos (`fail` vacío). */
function stepDoctor(report, { home, label }) {
  const id = `doctor-${label}`;
  const hj = installedHarness(home);
  if (!fs.existsSync(hj)) return step(report, id, 'finding', 'no hay arnés instalado para diagnosticar');
  const r = run(process.execPath, [hj, 'doctor', '--json'], { env: homeEnv(home), capS: CAP.doctor, cwd: home });
  let d = null;
  try { d = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch (_) { d = null; }
  if (r.timedOut) return step(report, id, 'finding', `doctor no terminó en ${CAP.doctor} s`, r.ms);
  if (!d || !Array.isArray(d.fail)) return step(report, id, 'finding', `doctor no respondió (salió ${r.code}):\n${tail(r.out, 6)}`, r.ms);
  if (d.fail.length) return step(report, id, 'finding', `doctor con ${d.fail.length} rojo(s):\n${d.fail.map((f) => `- ${typeof f === 'string' ? f : JSON.stringify(f)}`).join('\n')}`, r.ms);
  return step(report, id, 'ok', 'doctor sin rojos', r.ms);
}

/** Los `command` de SessionStart de settings.json, en orden. */
function startupCommands(home) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (_) { return null; }
  const out = [];
  for (const b of (s && s.hooks && Array.isArray(s.hooks.SessionStart) ? s.hooks.SessionStart : [])) {
    for (const h of (b && Array.isArray(b.hooks) ? b.hooks : [])) if (h && typeof h.command === 'string') out.push(h.command);
  }
  return out;
}

/** Un gancho, como lo lanza Claude Code: el bash de Git con `-c`, la entrada del evento por stdin. Promesa de `{ ms, code, out, timedOut }`. */
function fireHook(bash, command, { env, cwd, payload }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let out = '';
    let timedOut = false;
    const child = spawn(bash, ['-c', command], { cwd, env, windowsHide: true });
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (_) { /* ya terminó */ } }, CAP.hook * 1000);
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ms: Date.now() - t0, code: null, out: e.message, timedOut }); });
    // 'exit' y no 'close': un trabajo que el gancho deja de fondo hereda su salida y la retiene; 'close' no llegaría
    child.on('exit', (code) => {
      clearTimeout(timer);
      for (const st of [child.stdout, child.stderr]) { try { st.destroy(); } catch (_) { /* ya cerrada */ } }
      resolve({ ms: Date.now() - t0, code, out, timedOut });
    });
    child.stdin.on('error', () => { /* el gancho no leyó la entrada */ });
    child.stdin.end(JSON.stringify(payload));
  });
}
// el nombre corto de un gancho para el reporte: el archivo que corre
function hookName(command) {
  const m = String(command).replace(/\\/g, '/').match(/([A-Za-z0-9._-]+\.(?:js|sh|ps1|cjs|mjs))(?=["'\s]|$)/g);
  return m ? m[m.length - 1] : String(command).slice(0, 60);
}

/**
 * Los ganchos de arranque, todos a la vez (como los lanza Claude Code), cada uno con su tiempo. Un gancho que sale
 * distinto de 0 o se pasa del tope es un hallazgo; el tiempo es un dato.
 */
async function stepHooks(report, { home, label, work, extra = {} }) {
  const id = `startup-hooks-${label}`;
  const bash = gitBash();
  if (!bash) return step(report, id, 'not_measured', 'no encontré el bash de Git para lanzar los ganchos');
  const cmds = startupCommands(home);
  if (!cmds) return step(report, id, 'finding', 'no pude leer ~/.claude/settings.json');
  if (!cmds.length) return step(report, id, 'finding', 'settings.json no tiene ganchos de arranque: la instalación no dejó la línea de arranque');
  const repo = path.join(work, `repo-${label}`);
  fs.mkdirSync(repo, { recursive: true });
  run('git', ['init', '-q', repo], { capS: CAP.git });
  const transcript = path.join(work, `transcript-${label}.jsonl`);
  fs.writeFileSync(transcript, '');
  const payload = { session_id: `windows-pr-${label}`, transcript_path: transcript, cwd: repo, hook_event_name: 'SessionStart', source: 'startup', permission_mode: 'default' };
  const env = homeEnv(home, Object.assign({ CLAUDE_PROJECT_DIR: repo }, extra));
  const t0 = Date.now();
  const results = await Promise.all(cmds.map((c) => fireHook(bash, c, { env, cwd: repo, payload }).then((r) => Object.assign({ name: hookName(c) }, r))));
  const wall = Date.now() - t0;
  report.hooks = report.hooks || {};
  report.hooks[label] = { wall_ms: wall, count: results.length, each: results.map((r) => ({ name: r.name, ms: r.ms, code: r.code, timed_out: r.timedOut })) };
  const bad = results.filter((r) => r.timedOut || r.code !== 0);
  if (bad.length) return step(report, id, 'finding', `${bad.length} de ${results.length} ganchos de arranque fallaron:\n${bad.map((r) => `- ${r.name}: ${r.timedOut ? `no terminó en ${CAP.hook} s` : `salió ${r.code}`} · ${tail(r.out, 2).replace(/\n/g, ' ')}`).join('\n')}`, wall);
  return step(report, id, 'ok', `${results.length} ganchos de arranque en ${(wall / 1000).toFixed(1)} s (a la vez)`, wall);
}

// ── los escenarios ──────────────────────────────────────────────────────────────────────────────────────────

/** El commit que se prueba y el que hoy está publicado (su primer padre). */
function commits() {
  const head = run('git', ['rev-parse', 'HEAD'], { capS: CAP.git });
  const old = run('git', ['rev-parse', 'HEAD^1'], { capS: CAP.git });
  if (head.code !== 0) throw new Error(`no pude leer el commit que se prueba: ${tail(head.out, 2)}`);
  if (old.code !== 0) throw new Error(`no pude leer la versión anterior (el primer padre del commit que se prueba): ${tail(old.out, 2)}. El checkout tiene que traer la historia (fetch-depth: 0)`);
  return { head: head.out.trim(), old: old.out.trim() };
}

async function scenarioInstall(report, work, shell) {
  const { head } = commits();
  const server = await startServer(work, makeBare(work, { head }));
  try {
    const home = makeHome(work, shell);
    stepInstall(report, { shell, work, home, server });
    // sin instalación, doctor y los ganchos sólo repetirían que no hay nada
    if (report.steps.some((s) => s.status !== 'ok')) return;
    stepDoctor(report, { home, label: shell });
    await stepHooks(report, { home, label: shell, work, extra: server.env });
  } finally { server.stop(); }
}

/**
 * La máquina del caso T-710: la versión publicada, con el estado en `~/.claude/.tycon-pipeline` (se crea antes de
 * instalar: así queda una máquina instalada de antes de la casa propia) y el piloto de BMAD 7 en `all` en el árbol en
 * uso (lo que trae la capa del equipo). Una sesión que arranca con ella, y después el actualizador de esa versión, con la
 * política del equipo (`auto`), hacia este árbol.
 */
async function scenarioUpdate(report, work) {
  const { head, old } = commits();
  const server = await startServer(work, makeBare(work, { head: old }));
  const home = makeHome(work, 'update');
  const old_pipeline = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(old_pipeline, { recursive: true });
  const env = homeEnv(home, Object.assign({}, server.env, { TYCON_UPDATE_CHANNEL: 'stable', TYCON_UPDATE_APPLY: 'auto' }));
  try {
    const bash = gitBash();
    if (!bash) return step(report, 'install-published', 'not_measured', 'no encontré el bash de Git');
    const r = run(bash, [path.join(ROOT, 'scripts', 'setup', 'get-harness.sh').replace(/\\/g, '/'), '--', ...INSTALL_ARGS], { cwd: work, env, capS: CAP.install });
    fs.writeFileSync(path.join(work, 'install-published.log'), r.out);
    if (r.code !== 0 || !fs.existsSync(installedHarness(home))) {
      // la versión publicada no se pudo instalar: sin ella no hay actualización que ensayar
      return blocked(report, `no pude instalar la versión publicada (${old.slice(0, 12)}): salió ${r.code}${r.timedOut ? ' (tope)' : ''}\n${tail(r.out, 8)}`);
    }
    step(report, 'install-published', 'ok', `la versión publicada (${old.slice(0, 12)}) instalada en ${Math.round(r.ms / 1000)} s`, r.ms);
    const tree = path.join(home, '.tycon', 'harness');
    fs.writeFileSync(path.join(tree, 'bmad-pilot.json'), `${JSON.stringify({ version: bmadVersion(tree), machines: 'all' })}\n`);
    await stepHooks(report, { home, label: 'published', work, extra: Object.assign({ TYCON_UPDATE_CHANNEL: 'stable' }, server.env) });
  } finally { server.stop(); }
  // la versión nueva: el mismo servidor con main en este árbol
  fs.rmSync(path.join(work, 'remote.git'), { recursive: true, force: true });
  fs.rmSync(path.join(work, 'server'), { recursive: true, force: true });
  const next = await startServer(work, makeBare(work, { head, old }));
  try {
    const envNext = homeEnv(home, Object.assign({}, next.env, { TYCON_UPDATE_CHANNEL: 'stable', TYCON_UPDATE_APPLY: 'auto' }));
    const r = run(process.execPath, [installedHarness(home), 'update', '--yes'], { cwd: home, env: envNext, capS: CAP.update, input: '' });
    fs.writeFileSync(path.join(work, 'update.log'), r.out);
    const now = installedVersion(home);
    if (r.timedOut) step(report, 'update', 'finding', `el actualizador de la versión vieja no terminó en ${CAP.update} s`, r.ms);
    else if (r.code !== 0 || now !== NEW_TAG.slice(1)) step(report, 'update', 'finding', `el actualizador de la versión vieja salió ${r.code} y la máquina quedó en ${now || 'una versión que no se lee'} (se esperaba ${NEW_TAG.slice(1)}):\n${tail(r.out)}`, r.ms);
    else step(report, 'update', 'ok', `actualizada a este árbol en ${Math.round(r.ms / 1000)} s`, r.ms);
    stepDoctor(report, { home, label: 'updated' });
    await stepHooks(report, { home, label: 'updated', work, extra: Object.assign({ TYCON_UPDATE_CHANNEL: 'stable' }, next.env) });
  } finally { next.stop(); }
}
// la versión de BMAD 7 que trae el árbol (la del piloto tiene que ser ésa), o la de la liberación
function bmadVersion(tree) {
  try { return JSON.parse(fs.readFileSync(path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'), 'utf8')).bmad7.version || '7.1.0'; } catch (_) { return '7.1.0'; }
}
function installedVersion(home) {
  try { return JSON.parse(fs.readFileSync(path.join(home, '.tycon', 'harness', 'version.json'), 'utf8')).version || null; } catch (_) { return null; }
}

/** sqlite3.exe de verdad: el del PATH, o el de Chocolatey (lo instala si hace falta). null si no hay forma. */
function realSqlite() {
  const where = run('where.exe', ['sqlite3.exe'], { capS: 30 });
  if (where.code === 0) return where.out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  const choco = run('choco', ['install', 'sqlite', '-y', '--no-progress'], { capS: CAP.sqlite });
  if (choco.code !== 0) return null;
  // la carpeta de instalación por defecto de Chocolatey (la de los agentes de GitHub)
  const lib = path.join(process.env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'lib', 'SQLite', 'tools');
  const found = (function walk(d) {
    for (const e of (() => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return []; } })()) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name.toLowerCase() === 'sqlite3.exe') return p;
      if (e.isDirectory()) { const f = walk(p); if (f) return f; }
    }
    return null;
  }(lib));
  return found;
}

/**
 * sqlite3 en la carpeta de paquetes de winget de una carpeta de usuario de laboratorio, y un PATH sin ninguna carpeta que
 * lo traiga: `engram-upgrade.js` tiene que encontrarlo afuera (el caso del #2478).
 */
function stepSqlite(report, work) {
  if (!IS_WIN) return step(report, 'sqlite3-outside-path', 'not_measured', 'la carpeta de paquetes de winget es de Windows');
  const real = realSqlite();
  if (!real) return blocked(report, 'no pude conseguir un sqlite3.exe (ni en el PATH ni con Chocolatey): sin él no hay nada que buscar');
  const local = path.join(work, 'localappdata');
  const pkg = path.join(local, 'Microsoft', 'WinGet', 'Packages', 'SQLite.SQLite_Microsoft.Winget.Source_8wekyb3d8bbwe');
  fs.mkdirSync(pkg, { recursive: true });
  fs.copyFileSync(real, path.join(pkg, 'sqlite3.exe'));
  // el PATH del proceso sin ninguna carpeta con sqlite3 (las de la máquina siguen en el PATH del registro, como en la VM)
  const dirs = String(process.env.Path || process.env.PATH || '').split(';').filter((d) => d && !fs.existsSync(path.join(d, 'sqlite3.exe')));
  const env = Object.assign({}, process.env, { LOCALAPPDATA: local });
  delete env.PATH;
  env.Path = dirs.join(';');
  const probe = `const u=require(${JSON.stringify(path.join(ROOT, 'scripts', 'setup', 'engram-upgrade.js'))});process.stdout.write(JSON.stringify(u.findSqlite()))`;
  const r = run(process.execPath, ['-e', probe], { env, capS: 60 });
  let f = null;
  try { f = JSON.parse(r.out.trim().split(/\r?\n/).pop()); } catch (_) { f = null; }
  if (!f) return step(report, 'sqlite3-outside-path', 'finding', `engram-upgrade.js no encontró sqlite3 fuera del PATH del proceso (salió ${r.code}):\n${tail(r.out, 4)}`, r.ms);
  if (!f.outside) return step(report, 'sqlite3-outside-path', 'finding', `encontró ${f.bin} como si estuviera en el PATH del proceso, que no lo tiene`, r.ms);
  return step(report, 'sqlite3-outside-path', 'ok', `lo encontró fuera del PATH: ${f.bin}`, r.ms);
}

/** Las pruebas de la firma con la carpeta escrita de otra forma, en Windows: alguna tiene que correr, ninguna saltearse. */
function stepWaiverKey(report) {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', T389, path.join('scripts', 'tests', 'signature-list.test.js')], { capS: CAP.tests });
  const n = (k) => { const m = new RegExp(`^# ${k} (\\d+)`, 'm').exec(r.out); return m ? Number(m[1]) : 0; };
  const pass = n('pass');
  const fail = n('fail');
  const skip = n('skipped') + n('skip') + n('todo');
  if (r.timedOut) return step(report, 'waiver-key', 'finding', `las pruebas no terminaron en ${CAP.tests} s`, r.ms);
  if (!pass && !fail) return blocked(report, `las pruebas ${T389} no corrieron ninguna (salió ${r.code}): el filtro no encontró nada que medir\n${tail(r.out, 4)}`);
  if (fail || r.code !== 0) return step(report, 'waiver-key', 'finding', `${fail} prueba(s) en rojo de ${pass + fail}:\n${tail(r.out)}`, r.ms);
  if (skip) return step(report, 'waiver-key', 'not_measured', `${skip} prueba(s) salteadas: en Windows tienen que correr`, r.ms);
  return step(report, 'waiver-key', 'ok', `${pass} prueba(s) en verde`, r.ms);
}

// ── el reporte ──────────────────────────────────────────────────────────────────────────────────────────────

const ICON = { ok: '✅', finding: '🔴', not_measured: '⚪' };
function renderMarkdown(report, v) {
  const head = report.blocked ? '❌ NO PUDE ENSAYAR'
    : v.code ? `❌ ${v.findings.length ? `${v.findings.length} hallazgo(s) nuevo(s), modo block` : 'no midió'}`
      : v.findings.length ? `⚠️ ${v.findings.length} hallazgo(s) — modo warn: avisa y no frena`
        : v.knownFindings.length ? `⚠️ sólo fallas que main ya tiene, anotadas con su tarea (${v.knownFindings.map((k) => k.task).join(', ')})` : '✅ sin hallazgos';
  const out = [`## Windows en cada pedido · ${report.scenario}`, '', `${head} · ${report.platform} · Node ${report.node}`, ''];
  if (report.blocked) out.push(`**No pude ensayar:** ${report.blocked}`, '');
  const taskOf = (s) => (v.knownFindings.find((k) => k.id === s.id) || {}).task;
  for (const s of report.steps) {
    out.push(`- ${taskOf(s) ? '🟠' : ICON[s.status] || '·'} **${s.id}**${taskOf(s) ? ` (ya falla en main: ${taskOf(s)})` : ''}${s.ms !== null ? ` (${(s.ms / 1000).toFixed(1)} s)` : ''}: ${s.detail.split('\n')[0]}`);
    for (const l of s.detail.split('\n').slice(1)) out.push(`  ${l}`);
  }
  for (const k of v.stale) out.push('', `ℹ️ ${k.scenario}/${k.step} ya no falla: sacá su anotación de scripts/ci/windows-pr-known.json (${k.task}).`);
  for (const [label, h] of Object.entries(report.hooks || {})) {
    out.push('', `### Ganchos de arranque · ${label}: ${h.count}, ${(h.wall_ms / 1000).toFixed(1)} s a la vez`, '', '| gancho | s | salida |', '|---|---|---|');
    for (const e of [...h.each].sort((a, b) => b.ms - a.ms)) out.push(`| ${e.name} | ${(e.ms / 1000).toFixed(1)} | ${e.timed_out ? 'tope' : e.code} |`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * La carpeta de trabajo: nueva o vacía (nada de lo que ya hay se pisa ni se borra), y nunca la carpeta de usuario, el
 * árbol que se prueba ni una que los contenga. El motivo, o null.
 */
function workProblem(dir, { home = os.homedir(), root = path.resolve(ROOT) } = {}) {
  const inside = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : `${b}${path.sep}`);
  if (inside(home, dir) || inside(root, dir) || inside(dir, root)) return `la carpeta de trabajo (${dir}) no puede ser ni contener la carpeta de usuario o el árbol que se prueba`;
  let entries = null;
  try { entries = fs.readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') return `no pude leer la carpeta de trabajo (${dir}): ${e.code || e.message}`; }
  if (entries && entries.length) return `la carpeta de trabajo (${dir}) ya tiene cosas: tiene que ser nueva o estar vacía`;
  return null;
}

async function main(argv) {
  const scenario = opt(argv, '--scenario');
  const work = opt(argv, '--work');
  const mode = opt(argv, '--mode') || 'warn';
  if (!SCENARIOS.includes(scenario) || !work || !MODES.includes(mode)) {
    console.error(`uso: node scripts/ci/windows-pr.js --scenario <${SCENARIOS.join('|')}> --work <carpeta> [--mode ${MODES.join('|')}]`);
    return 2;
  }
  const dir = path.resolve(work);
  const problem = workProblem(dir);
  if (problem) { console.error(`windows-pr: ${problem}`); return 2; }
  fs.mkdirSync(dir, { recursive: true });
  const report = newReport(scenario, mode);
  const list = readKnown();
  if (list.problem) blocked(report, list.problem);
  // sin la lista de lo conocido no se sabe qué frena: no se ensaya
  try {
    if (report.blocked) return finish(report, dir, list);
    if (scenario === 'install-pwsh') await scenarioInstall(report, dir, 'pwsh');
    else if (scenario === 'install-gitbash') await scenarioInstall(report, dir, 'gitbash');
    else if (scenario === 'update-published') await scenarioUpdate(report, dir);
    else { stepSqlite(report, dir); if (!report.blocked) stepWaiverKey(report); }
  } catch (e) {
    blocked(report, e && e.message ? e.message : String(e));
  }
  return finish(report, dir, list);
}

/** El reporte a la salida, al archivo y al resumen de la corrida; devuelve el código de salida. */
function finish(report, dir, list) {
  const scenario = report.scenario;
  const v = verdict(report, { known: list.known || [] });
  const md = renderMarkdown(report, v);
  console.log(md);
  try { fs.writeFileSync(path.join(dir, 'windows-pr.json'), `${JSON.stringify(Object.assign({}, report, { exit: v.code }), null, 2)}\n`); } catch (_) { /* el reporte ya salió */ }
  if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md); } catch (_) { /* el reporte ya salió arriba */ } }
  for (const f of v.findings) console.log(`::${v.code ? 'error' : 'warning'}::${scenario} · ${f.id}: ${f.detail.split('\n')[0]}`);
  for (const f of v.knownFindings) console.log(`::warning::${scenario} · ${f.id} (ya falla en main, ${f.task}): ${f.detail.split('\n')[0]}`);
  if (report.blocked) console.log(`::error::${scenario}: no pude ensayar — ${report.blocked.split('\n')[0]}`);
  return v.code;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
module.exports = { SCENARIOS, MODES, CAP, STEP_IDS, verdict, readKnown, newReport, step, blocked, hookName, renderMarkdown, startupCommands, workProblem, main };
