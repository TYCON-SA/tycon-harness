#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * ensure-engram-claude.js — deja engram conectado a Claude Code en esta máquina, con la integración engram prendida.
 *
 * POR QUÉ EXISTE. Tener engram instalado no alcanza: Claude Code lo usa recién después de `engram setup claude-code`,
 * que registra el servidor de engram en Claude Code y pone su plugin, y los guiones de ese plugin usan `jq`. Medido en
 * Windows (T-706, T-708): el instalador dejaba engram actualizado y desconectado, en silencio. Y el setup llama a
 * `claude plugin …`: quien trabaja sólo con la extensión de VS Code no tiene `claude` de consola, y en Windows
 * `npm install -g @anthropic-ai/claude-code` lo deja roto (npm bloquea su paso de instalación, o no puede escribir en
 * Program Files) aunque diga que salió bien.
 *
 * QUÉ HACE. Si engram ya está conectado y `jq` está, no dice nada. Si no:
 *   · `jq`, sin pedir administrador: winget o scoop (Windows), Homebrew (Mac, y Linux con Homebrew). Un gestor que pide
 *     `sudo` no se corre: se dice el comando.
 *   · Busca un `claude` que arranque (`claude --version` sale bien): el de la consola, el del instalador nativo
 *     (`~/.local/bin`) o el de la extensión de VS Code (`resources/native-binary`), la versión más nueva. Uno que está y
 *     no arranca se dice, con el instalador nativo como remedio.
 *   · Corre `engram setup claude-code --allow-memory-writes` con la carpeta de ese `claude` primera en el PATH. La opción
 *     contesta la única pregunta del setup: suma las herramientas de escritura de la memoria a las permitidas de Claude
 *     Code (no las de borrar ni las de fundir proyectos). Sin ella el setup lee la respuesta de la entrada, toma «No», y
 *     Claude Code pide permiso en cada recuerdo que guarda, que el protocolo de engram pide guardar solo. La entrada va
 *     vacía y con tope: nunca queda esperando a alguien. Un engram que no conoce la opción se reintenta sin ella.
 *   · Mide el resultado en el registro de Claude Code (`mcpServers.engram` de `~/.claude.json`), no en la salida.
 *   · Deja la pausa del recordatorio de guardar memoria del gancho de engram en una hora (`ENGRAM_NUDGE_COOLDOWN_SECS`
 *     en `env` de settings.json; engram trae 15 minutos y salía 1.024 veces por semana en una máquina, T-1033). No pisa
 *     un valor de la persona, no crea un settings.json que no existe y no toca uno ilegible. Anota en la carpeta del
 *     estado que la puso él, y `harness.js uninstall` la quita con esa marca si sigue con su valor (T-1056).
 * Nunca hace fallar la instalación: lo que no pudo lo dice con el paso exacto.
 *
 * CUÁNDO. `harness.js install` lo corre y muestra lo que dice (`forInstall`). El arranque de cada sesión, una vez por día,
 * mira si falta y lo lanza de fondo (`launchIfNeeded`): así una máquina que ya tenía el arnés se arregla con la
 * actualización. `engram-upgrade.js` lo corre al terminar de cambiar de versión. `harness.js doctor` muestra el estado
 * (`doctorItems`). Nunca corre con una carpeta de usuario que no es la de la persona: es un laboratorio de prueba.
 *
 * Apagar: TYCON_ENGRAM_CLAUDE_SETUP=0 (todo) · TYCON_ENGRAM_NUDGE_SPACING=0 (sólo la pausa del recordatorio).
 *
 * A mano: node scripts/setup/ensure-engram-claude.js  (sale 0 si quedó conectado, 1 si no)
 * De fondo: node scripts/setup/ensure-engram-claude.js --background --state-dir <carpeta>
 * Casos: scripts/tests/ensure-engram-claude.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DAY_MS = 24 * 60 * 60 * 1000;
// winget y el setup (que baja el plugin) pueden tardar; nunca indefinido
const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const SETUP_TIMEOUT_MS = 5 * 60 * 1000;
// un claude.exe sano contesta en un par de segundos; en Windows con el antivirus mirando, algo más
const VERSION_TIMEOUT_MS = 20 * 1000;
const STAMP = { setup: 'engram-claude-setup-last-try', jq: 'jq-install-last-try', check: 'engram-claude-last-check' };
const LOG_FILE = 'engram-claude-setup.log';
const LOG_MAX = 64 * 1024;
const VSCODE_DIRS = ['.vscode', '.vscode-insiders'];
// la carpeta de la extensión de Anthropic con su versión (el punto del id, como clase: no es una ruta de Claude Code)
const EXTENSION_RX = /^anthropic[.]claude-code-(\d+)\.(\d+)\.(\d+)(?:-.*)?$/;

// en dos pasos, bajarlo y correrlo, para poder mirarlo antes: nunca bajado directo a un intérprete (el freno de mano lo niega)
const NATIVE_INSTALL = {
  win32: 'en PowerShell, sin administrador (bajalo, miralo y corrélo):  Invoke-WebRequest https://claude.ai/install.ps1 -OutFile "$env:TEMP\\install-claude.ps1"  y después  & "$env:TEMP\\install-claude.ps1"',
  other: 'en una terminal (bajalo, miralo y corrélo):  curl -fsSL https://claude.ai/install.sh -o /tmp/install-claude.sh  y después  bash /tmp/install-claude.sh',
};
const nativeInstall = (platform) => (platform === 'win32' ? NATIVE_INSTALL.win32 : NATIVE_INSTALL.other);
// con la integración prendida y sin engram, Claude Code queda sin memoria: se dice siempre, con dónde está el paso
const NO_ENGRAM_TEXT = 'engram no está en el PATH: no hay nada que conectar a Claude Code, que con la integración engram prendida queda sin memoria entre sesiones. Instalalo como dice la guía de tu sistema (getting-started, parte 2, engram)';
const SOURCE_NAMES = { console: 'la consola', native: 'el instalador nativo', vscode: 'la extensión de VS Code' };

/** ¿Esta carpeta de usuario es la de la persona? Un laboratorio de prueba pone otra en HOME; el sistema no la cambia. */
function isRealHome(home, { platform = process.platform, real = () => os.userInfo().homedir } = {}) {
  const norm = (d) => { let r = path.resolve(d); try { r = fs.realpathSync(r); } catch (_) { /* no existe: tal cual */ } return platform === 'win32' ? r.toLowerCase() : r; };
  try { return Boolean(home) && norm(home) === norm(real()); } catch (_) { return false; }
}

const pathKey = (env) => Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';

/** Un `which` que no lanza nada: recorre el PATH (y PATHEXT en Windows). Devuelve la ruta o null. */
function whichIn(env, platform) {
  return (name) => {
    const exts = platform === 'win32' ? String(env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase()).concat(['']) : [''];
    for (const dir of String(env[pathKey(env)] || '').split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of exts) {
        const p = path.join(dir, name + ext);
        try { if (fs.statSync(p).isFile()) return p; } catch (_) {
          // en Windows, `winget` es un alias de ejecución de WindowsApps (un punto de reanálisis): `statSync` falla sobre
          // él aunque se ejecute. Cuenta lo que existe y no es una carpeta, como en harness/tools.js
          if (platform === 'win32') { try { if (!fs.lstatSync(p).isDirectory()) return p; } catch (_e) { /* no está acá */ } }
        }
      }
    }
    return null;
  };
}

/** Corre un comando. En Windows un `.cmd` sólo arranca con shell: el comando va entero en un texto, con rutas entre comillas. */
function runReal(cmd, args, { env = process.env, timeout = 60000, input, cwd } = {}) {
  const opts = { encoding: 'utf8', windowsHide: true, env, timeout, cwd, input: input === undefined ? undefined : input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] };
  const r = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd)
    ? spawnSync(`"${cmd}" ${args.join(' ')}`, { ...opts, shell: true, windowsHide: true })
    : spawnSync(cmd, args, { ...opts, windowsHide: true });
  return { status: r.error ? null : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null };
}

/** ¿Arranca este claude? `{ ok, version, reason }`. Corre desde la casa: en Windows `cmd` busca primero en la carpeta actual. */
function claudeStarts(bin, { env, platform, run, home }) {
  const e = platform === 'win32' ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : env;
  let r;
  try { r = run(bin, ['--version'], { env: e, timeout: VERSION_TIMEOUT_MS, cwd: home }); } catch (err) { r = { status: null, error: err }; }
  const out = String((r && r.stdout) || '');
  const m = /(\d+\.\d+\.\d+)/.exec(out);
  if (r && r.status === 0 && m) return { ok: true, version: m[1], reason: null };
  const why = r && r.error && r.error.code === 'ETIMEDOUT' ? 'no contestó a tiempo'
    : r && r.status === 0 ? 'salió bien pero no dijo su versión'
      : `salió con ${r && r.status !== undefined && r.status !== null ? r.status : 'error'}`;
  return { ok: false, version: null, reason: why };
}

/**
 * En Windows, el rastro de npm que dejó `claude` roto: el `claude.cmd` de npm sin el `claude.exe` que su paso de
 * instalación tenía que copiar. Devuelve el texto que lo explica, o ''.
 */
function npmBrokenHint(bin, platform) {
  if (platform !== 'win32' || !/\.(cmd|ps1)$/i.test(bin)) return '';
  const pkg = path.join(path.dirname(bin), 'node_modules', '@anthropic-ai', 'claude-code');
  try { if (!fs.existsSync(pkg) || fs.existsSync(path.join(pkg, 'bin', 'claude.exe'))) return ''; } catch (_) { return ''; }
  return ': es la instalación por npm y le falta su claude.exe (npm la deja así, diciendo que salió bien, cuando bloquea su paso de instalación o no puede escribir en su carpeta)';
}

/**
 * Cómo sacar el claude de npm. En Windows, un `claude.cmd` fuera de la casa es de la instalación de Node para toda la
 * máquina (`C:\\Program Files\\nodejs`, cuando npm corrió como administrador): `npm uninstall -g` de la persona apunta a
 * su propia carpeta y no lo saca. Ahí va el comando con esa carpeta, desde una consola de administrador.
 */
function npmRemoval(bin, platform, home = os.homedir()) {
  const plain = 'npm uninstall -g @anthropic-ai/claude-code';
  if (platform !== 'win32' || !bin) return plain;
  const win = path.win32;
  const dir = win.dirname(String(bin));
  const rel = win.relative(win.resolve(String(home)), win.resolve(dir));
  const inHome = rel === '' || (!rel.startsWith('..') && !win.isAbsolute(rel));
  if (inHome) return plain;
  // `C:\` termina en barra y se comería la comilla de cierre: `C:\.` es la misma carpeta
  const quoted = /\\$/.test(dir) ? `${dir}.` : dir;
  // fuera de la casa puede ser la carpeta de Node de toda la máquina (pide administrador) o la de otro usuario: se dicen
  // las dos, sin adivinar cuál es
  return `está fuera de tu carpeta de usuario, en ${dir}: npm uninstall -g --prefix "${quoted}" @anthropic-ai/claude-code (si es la carpeta de Node de toda la máquina, desde una consola de administrador; si es la de otro usuario, con ese usuario)`;
}

/** Los claude de la extensión de VS Code de esta casa, del más nuevo al más viejo. */
function extensionBinaries(home, platform) {
  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  const found = [];
  for (const d of VSCODE_DIRS) {
    const dir = path.join(home, d, 'extensions');
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch (_) { continue; }
    for (const n of entries) {
      const m = EXTENSION_RX.exec(n);
      if (!m) continue;
      const bin = path.join(dir, n, 'resources', 'native-binary', name);
      if (fs.existsSync(bin)) found.push({ bin, v: [Number(m[1]), Number(m[2]), Number(m[3])] });
    }
  }
  found.sort((a, b) => (b.v[0] - a.v[0]) || (b.v[1] - a.v[1]) || (b.v[2] - a.v[2]));
  return found.map((f) => f.bin);
}

/**
 * Un claude que arranca: `{ ok: { path, source, version } | null, broken: [{ path, source, reason }] }`. En orden: la
 * consola (el del PATH), el instalador nativo, la extensión de VS Code.
 */
function findClaude({ home, env, platform, run, which }) {
  const candidates = [];
  const consoleBin = which('claude');
  if (consoleBin) candidates.push({ path: consoleBin, source: 'console' });
  const native = path.join(home, '.local', 'bin', platform === 'win32' ? 'claude.exe' : 'claude');
  if (fs.existsSync(native) && native !== consoleBin) candidates.push({ path: native, source: 'native' });
  for (const bin of extensionBinaries(home, platform)) candidates.push({ path: bin, source: 'vscode' });
  const broken = [];
  for (const c of candidates) {
    const s = claudeStarts(c.path, { env, platform, run, home });
    if (s.ok) return { ok: { ...c, version: s.version }, broken };
    broken.push({ ...c, reason: s.reason + npmBrokenHint(c.path, platform) });
  }
  return { ok: null, broken };
}

/** El registro de Claude Code: `~/.claude.json`, o el de CLAUDE_CONFIG_DIR. */
function claudeJsonPath(home, env) {
  return env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json');
}

/**
 * ¿Claude Code tiene registrado el servidor de engram, y su ejecutable está? true · false · null (no se pudo leer un
 * registro que existe). El registro guarda la ruta del engram de cuando se corrió el setup: si después engram se movió
 * (otra forma de instalarlo), el registro apunta a nada y cuenta como no conectado. `find` busca un nombre sin ruta.
 */
function engramRegistered(home, env, find = null) {
  const file = claudeJsonPath(home, env);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? false : null; }
  let entry;
  try { const j = JSON.parse(raw); entry = j && j.mcpServers && j.mcpServers.engram; } catch (_) { return null; }
  if (!entry) return false;
  const cmd = typeof entry.command === 'string' ? entry.command : '';
  if (!cmd) return true;
  if (path.isAbsolute(cmd) || /[\\/]/.test(cmd)) { try { return fs.statSync(cmd).isFile(); } catch (_) { return false; } }
  return find ? Boolean(find(cmd.replace(/\.exe$/i, ''))) : true;
}

/**
 * ¿Esta máquina enchufa Claude Code al arnés? Lo dice el estado del arnés (`harness/tools.js`), como en doctor: sin
 * estado, o con uno de antes de las herramientas, Claude Code. En una máquina sólo de Codex no se toca nada de Claude.
 */
function claudePlugged(home, env) {
  try {
    const st = require(path.join(__dirname, 'harness', 'state.js')).read(home);
    return require(path.join(__dirname, 'harness', 'tools.js')).plugged(st && st.state, { home, env }).includes('claude');
  } catch (_) { return true; }
}

// El gancho de engram, en cada mensaje, recuerda guardar memoria si pasaron 15 minutos del último guardado, y se calla
// `ENGRAM_NUDGE_COOLDOWN_SECS` segundos (900 por defecto) después de cada recordatorio. Medido (T-1033): 1.024
// recordatorios en 70 sesiones de una semana, uno cada 21 minutos de mediana. Con una hora quedan unos 400.
const NUDGE_KEY = 'ENGRAM_NUDGE_COOLDOWN_SECS';
const NUDGE_SECS = '3600';
// la marca de que la pausa la escribió el arnés, en la carpeta del estado: `harness.js uninstall` la quita sólo con ella y si
// sigue con este valor (T-1056). El nombre es el de NUDGE_MARK en harness/uninstall.js
const NUDGE_MARK = 'engram-nudge-spacing.json';

function settingsPath(home, env) {
  return path.join(env.CLAUDE_CONFIG_DIR || require(path.join(__dirname, 'harness', 'tycon-home.js')).claudeDir(home), 'settings.json');
}

/** El settings.json de Claude Code leído, o null si no existe o no se puede leer: ninguno de los dos se toca. */
function readSettings(home, env) {
  try {
    // un BOM al principio (Windows) no lo hace ilegible, como en apply-hooks.js; se escribe de vuelta sin él
    const s = JSON.parse(fs.readFileSync(settingsPath(home, env), 'utf8').replace(/^\uFEFF/, ''));
    return s && typeof s === 'object' && !Array.isArray(s) ? s : null;
  } catch (_) { return null; }
}

/** ¿Falta la pausa del recordatorio? Sólo si hay un settings.json legible y su `env` no la tiene. */
function nudgeSpacingMissing(home, env) {
  // apagado, o la variable ya puesta en el entorno de la persona: el `env` de settings.json le ganaría y la pisaría
  if (env.TYCON_ENGRAM_NUDGE_SPACING === '0' || env[NUDGE_KEY] !== undefined) return false;
  const s = readSettings(home, env);
  if (!s || (s.env !== undefined && (typeof s.env !== 'object' || s.env === null || Array.isArray(s.env)))) return false;
  return !(s.env && NUDGE_KEY in s.env);
}

/**
 * Deja la pausa del recordatorio de guardar memoria en una hora, en `env` del settings.json de Claude Code (de ahí la
 * heredan los ganchos de los plugins). Un valor que la persona ya puso no se toca; un settings.json que no existe no se
 * crea (lo crea el instalador de los ganchos); uno ilegible no se pisa. Escribe por un temporal con los permisos del
 * archivo. Devuelve si escribió. Nunca tira.
 */
function ensureNudgeSpacing(home, env, log, stateDir = null) {
  try {
    if (!nudgeSpacingMissing(home, env)) return false;
    // un settings.json que es un enlace (dotfiles) se escribe en su destino: el enlace queda
    const file = fs.realpathSync(settingsPath(home, env));
    const s = readSettings(home, env);
    s.env = { ...(s.env || {}), [NUDGE_KEY]: NUDGE_SECS };
    const mode = fs.statSync(file).mode & 0o777;
    const tmp = path.join(path.dirname(file), `.settings.${process.pid}.${Date.now()}.tmp`);
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode });
      fs.chmodSync(tmp, mode);
      fs.renameSync(tmp, file);
    } catch (e) { try { fs.unlinkSync(tmp); } catch (_) { /* no quedó */ } throw e; }
    markNudgeSpacing(home, env, stateDir);
    log(`▸ tycon: el recordatorio de guardar memoria de engram sale como mucho una vez por hora (${NUDGE_KEY}=${NUDGE_SECS} en ${file}); lo toman las sesiones nuevas. Otro valor tuyo en esa variable no se toca`);
    return true;
  } catch (e) {
    log(`⚠️  tycon: no pude espaciar el recordatorio de guardar memoria de engram (${String(e && e.message).split('\n')[0]}); se reintenta al arrancar, una vez por día`);
    return false;
  }
}

/**
 * Anota en la carpeta del estado que la pausa la puso el arnés, para que desinstalar la quite. Sin carpeta, o si no se
 * puede escribir, la pausa queda igual y desinstalar la deja (como un valor de la persona). Nunca tira.
 */
function markNudgeSpacing(home, env, stateDir) {
  if (!stateDir) return;
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const mark = path.join(stateDir, NUDGE_MARK);
    // una por cada settings.json en que la escribió (con y sin CLAUDE_CONFIG_DIR): la marca suma, no pisa
    let files = [];
    try { const m = JSON.parse(fs.readFileSync(mark, 'utf8')); if (m && Array.isArray(m.files)) files = m.files.filter((f) => typeof f === 'string'); } catch (_) { /* la primera */ }
    const file = settingsPath(home, env);
    if (!files.includes(file)) files.push(file);
    fs.writeFileSync(mark, `${JSON.stringify({ key: NUDGE_KEY, value: NUDGE_SECS, files, at: new Date().toISOString() })}\n`);
  } catch (_) { /* sin marca: desinstalar deja la clave */ }
}

/** El comando que instala jq sin administrador, o null; y el que se le dice a la persona. */
function jqInstaller(platform, which) {
  if (platform === 'win32') {
    const winget = which('winget');
    const scoop = which('scoop');
    if (winget) return { cmd: winget, args: ['install', '--id', 'jqlang.jq', '-e', '--source', 'winget', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'], text: 'winget install --id jqlang.jq -e' };
    if (scoop) return { cmd: scoop, args: ['install', 'jq'], text: 'scoop install jq' };
    // sin winget (viene con el «Instalador de aplicaciones» de la Microsoft Store, y puede faltar) no hay cómo traerlo solo
    return { cmd: null, text: 'no hay winget en esta máquina (viene con el «Instalador de aplicaciones» de la Microsoft Store): instalá ese, y después  winget install --id jqlang.jq -e ; o bajá el de Windows desde https://jqlang.org/download , renombralo a jq.exe y ponelo en una carpeta del PATH' };
  }
  const brew = which('brew');
  if (brew) return { cmd: brew, args: ['install', 'jq'], text: 'brew install jq' };
  return { cmd: null, text: platform === 'darwin' ? 'brew install jq' : 'sudo apt install jq  (o el gestor de tu distribución)' };
}

/** Las carpetas donde queda jq recién instalado y que el PATH de este proceso todavía no ve. */
function newJqDirs(platform, env, home) {
  if (platform === 'win32') {
    const winget = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet');
    let pkgs = [];
    try { pkgs = fs.readdirSync(path.join(winget, 'Packages')).filter((n) => /^jqlang\.jq_/i.test(n)).map((n) => path.join(winget, 'Packages', n)); } catch (_) { /* sin carpeta */ }
    return [path.join(winget, 'Links'), ...pkgs, path.join(home, 'scoop', 'shims')];
  }
  return ['/opt/homebrew/bin', '/usr/local/bin', ...(env.HOMEBREW_PREFIX ? [path.join(env.HOMEBREW_PREFIX, 'bin')] : [])];
}

/** El entorno con `first` delante del PATH y `last` al final (sin repetir). */
function withPath(env, first = [], last = []) {
  const key = pathKey(env);
  const cur = String(env[key] || '').split(path.delimiter).filter(Boolean);
  const head = first.filter(Boolean);
  const tail = last.filter((d) => d && !cur.includes(d) && !head.includes(d));
  return { ...env, [key]: [...head, ...cur.filter((d) => !head.includes(d)), ...tail].join(path.delimiter) };
}

function recent(file, now) {
  if (!file) return false;
  try { const t = Number(fs.readFileSync(file, 'utf8').trim()); return Number.isFinite(t) && now - t < DAY_MS; } catch (_) { return false; }
}
function stamp(file, now) {
  if (!file) return;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${now}\n`); } catch (_) { /* sin sello: no se espacia */ }
}

const lastLines = (r) => String(`${(r && r.stderr) || ''}\n${(r && r.stdout) || ''}`).trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(-2).join(' · ').slice(0, 300);

function brokenText(b, platform, home) {
  return `⚠️  tycon: el claude de ${SOURCE_NAMES[b.source]} (${b.path}) está pero no arranca (${b.reason}). Para tener claude de consola, usá el instalador nativo ${nativeInstall(platform)}${b.source === 'console' ? ` — si vino por npm, sacalo antes: ${npmRemoval(b.path, platform, home)}` : ''}`;
}

/**
 * `{ home, env, platform, run, which, stateDir, now, log, warn, background, claudeInUse }` → `{ state, claude, jq }`.
 * state: 'off' · 'no-engram' · 'no-claude-plugged' (máquina sólo de Codex: no toca nada) · 'ready' (ya estaba) ·
 * 'connected' · 'no-claude' · 'warning' (algo quedó sin hacer y se avisó).
 * `run`, `which` y `claudeInUse` se pasan en las pruebas. `background`: un intento de setup y uno de jq por día como mucho.
 */
function ensure({ home = os.homedir(), env = process.env, platform = process.platform, run = runReal, which = null, stateDir = null, now = Date.now, log = (m) => process.stdout.write(`${m}\n`), warn = (m) => process.stderr.write(`${m}\n`), background = false, claudeInUse = claudePlugged } = {}) {
  if (env.TYCON_ENGRAM_CLAUDE_SETUP === '0') return { state: 'off', claude: null, jq: null };
  const find = which || whichIn(env, platform);
  const engram = find('engram');
  if (!claudeInUse(home, env)) return { state: 'no-claude-plugged', claude: null, jq: null };
  if (!engram) { warn(`⚠️  tycon: ${NO_ENGRAM_TEXT}; con engram instalado, el arnés lo conecta solo en el próximo arranque de Claude Code`); return { state: 'no-engram', claude: null, jq: null }; }
  const t = now();
  const stampOf = (k) => (stateDir ? path.join(stateDir, STAMP[k]) : null);
  let problems = 0;

  // 0. la pausa del recordatorio de guardar memoria (no depende de lo que sigue)
  ensureNudgeSpacing(home, env, log, stateDir);

  // 1. jq
  let jqDirs = [];
  let jq = Boolean(find('jq'));
  if (!jq) {
    const inst = jqInstaller(platform, find);
    // ya instalado en una carpeta que este proceso no ve (VS Code abierto desde antes de instalarlo): no se corre el
    // gestor, que sale distinto de 0 con «ya instalado» y daría un aviso falso
    const seenAfter = which || whichIn(withPath(env, [], newJqDirs(platform, env, home)), platform);
    if (seenAfter('jq')) { jq = true; jqDirs = newJqDirs(platform, env, home); log('  jq ya está instalado, pero esta terminal todavía no lo ve: abrí una terminal nueva (en VS Code, cerralo entero y abrilo) para que lo vean las sesiones.'); }
    if (!jq && inst.cmd && !(background && recent(stampOf('jq'), t))) {
      if (background) stamp(stampOf('jq'), t);
      log(`▸ tycon: falta jq (lo usan los guiones del plugin de engram). Instalando con: ${inst.text}`);
      const r = run(inst.cmd, inst.args, { env: { ...env, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }, timeout: INSTALL_TIMEOUT_MS, cwd: home });
      jqDirs = newJqDirs(platform, env, home);
      const findAfter = which || whichIn(withPath(env, [], jqDirs), platform);
      jq = Boolean(r && r.status === 0 && findAfter('jq'));
      if (jq) log('  ✓ jq instalado. Las sesiones que ya estaban abiertas lo ven recién al reabrirlas.');
    }
    if (!jq) { problems += 1; warn(`⚠️  tycon: falta jq y no lo pude instalar solo: sin él, los guiones del plugin de engram no corren. Instalalo: ${inst.text}`); }
  }

  // 2. ¿ya conectado? Un registro que no se puede leer no se toca: el setup lo reescribiría, y eso lo decide una persona
  const registered = engramRegistered(home, env, find);
  if (registered === true) return { state: problems ? 'warning' : 'ready', claude: null, jq };
  if (registered === null) {
    warn(`⚠️  tycon: no pude leer el registro de Claude Code (${claudeJsonPath(home, env)}), así que no conecté engram: el arnés no lo toca así. Avisá a quien mantiene el arnés.`);
    return { state: 'warning', claude: null, jq };
  }

  // 3. un claude que arranque
  const c = findClaude({ home, env, platform, run, which: find });
  for (const b of c.broken) if (b.source === 'console' || !c.ok) warn(brokenText(b, platform, home));
  if (!c.ok) {
    warn(`⚠️  tycon: engram NO quedó conectado a Claude Code: \`engram setup claude-code\` necesita un claude que arranque, y no encontré ninguno (ni de consola, ni del instalador nativo, ni de la extensión de VS Code). Instalá el claude nativo ${nativeInstall(platform)}; después el arnés lo conecta solo al arrancar Claude Code (una vez por día)`);
    return { state: 'no-claude', claude: null, jq };
  }

  // 4. el setup
  if (background && recent(stampOf('setup'), t)) return { state: 'warning', claude: c.ok, jq };
  if (background) stamp(stampOf('setup'), t);
  const setupEnv = withPath(env, [path.dirname(c.ok.path)], jqDirs);
  let cwd = null;
  try { cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-setup-')); } catch (_) { cwd = home; }
  log(`▸ tycon: conectando engram a Claude Code (engram setup claude-code, con el claude ${c.ok.version} de ${SOURCE_NAMES[c.ok.source]})`);
  const setup = (args) => run(engram, ['setup', 'claude-code', ...args], { env: setupEnv, timeout: SETUP_TIMEOUT_MS, input: '', cwd });
  let r;
  let withoutPermissions = false;
  try {
    r = setup(['--allow-memory-writes']);
    if (r && r.status !== 0 && /allow-memory-writes/.test(`${r.stderr || ''}${r.stdout || ''}`)) { withoutPermissions = true; r = setup([]); }
  } finally { if (cwd && cwd !== home) { try { fs.rmSync(cwd, { recursive: true, force: true }); } catch (_) { /* queda en el temporal */ } } }
  if (r && r.status === 0 && engramRegistered(home, env, find) === true) {
    log('  ✓ engram quedó conectado a Claude Code. Reiniciá las sesiones de Claude Code (en VS Code, cerralo entero y abrilo) para que tomen la memoria.');
    // un engram que no conoce la opción: conectado, pero sin las herramientas de guardar memoria entre las permitidas
    if (withoutPermissions) { warn(`⚠️  tycon: este engram (${engram}) no permite sumar sus herramientas a las permitidas sin preguntar: Claude Code va a pedir permiso en cada recuerdo que guarde. Con la versión de engram que fija el arnés, corré en una terminal: engram setup claude-code --allow-memory-writes`); return { state: 'warning', claude: c.ok, jq }; }
    return { state: problems ? 'warning' : 'connected', claude: c.ok, jq };
  }
  // registrado aunque el setup terminó mal (el plugin, por ejemplo): el arranque no lo relanza, porque ya está registrado
  if (engramRegistered(home, env, find) === true) {
    warn(`⚠️  tycon: engram quedó registrado en Claude Code, pero engram setup claude-code terminó con error (${r && r.error && r.error.code === 'ETIMEDOUT' ? 'se pasó de 5 minutos' : lastLines(r) || `salió con ${r && r.status !== null ? r.status : 'error'}`}): la memoria puede andar a medias, y el arnés no lo reintenta solo porque ya figura conectado. Avisá a quien mantiene el arnés.`);
    return { state: 'warning', claude: c.ok, jq };
  }
  const why = r && r.error && r.error.code === 'ETIMEDOUT' ? 'se pasó de 5 minutos' : r && r.status === 0 ? 'salió bien pero Claude Code no tiene registrado el servidor de engram' : `salió con ${r && r.status !== null ? r.status : 'error'}: ${lastLines(r)}`;
  warn(`⚠️  tycon: engram NO quedó conectado a Claude Code (engram setup claude-code ${why}). El arnés lo vuelve a intentar solo al arrancar Claude Code (una vez por día)`);
  return { state: 'warning', claude: c.ok, jq };
}

/**
 * Para `harness.js install`: corre el paso y devuelve lo que dijo, en renglones. Con una casa que no es la de la persona
 * (un laboratorio) no hace nada. Nunca tira.
 */
function forInstall({ home, env = process.env, stateDir = null, run = undefined, which = undefined, platform = undefined, isRealHome: realHome = isRealHome } = {}) {
  if (!realHome(home)) return [];
  const lines = [];
  const push = (m) => lines.push(...String(m).split('\n'));
  try { ensure({ home, env, stateDir, run, which, platform, log: push, warn: push }); } catch (e) { lines.push(`⚠️  tycon: no pude conectar engram a Claude Code (${String(e && e.message).split('\n')[0]}); el resto del arnés se instaló igual, y el arnés lo vuelve a intentar solo al arrancar Claude Code (una vez por día)`); }
  return lines;
}

/** Una línea en el registro de lo que corrió de fondo, con su hora. Pasado el tope, quedan las líneas más nuevas. */
function appendLog(stateDir, line, now = Date.now) {
  const file = path.join(stateDir, LOG_FILE);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    try {
      if (fs.statSync(file).size > LOG_MAX) {
        const tail = fs.readFileSync(file).subarray(-LOG_MAX / 2);
        const cut = tail.indexOf(10);
        fs.writeFileSync(file, cut >= 0 ? tail.subarray(cut + 1) : Buffer.alloc(0));
      }
    } catch (_) { /* sin registro todavía */ }
    fs.appendFileSync(file, `[${new Date(now()).toISOString()}] ${line}\n`);
  } catch (_) { /* sin registro: doctor lo sigue diciendo */ }
}

/**
 * Para el arranque de cada sesión: una vez por día mira si engram está instalado y sin conectar (o sin jq) y, si falta
 * algo, lanza este guion de fondo y no lo espera. Devuelve si lo lanzó. Nunca tira. `spawn`, `which` e `isRealHome` se pasan
 * en las pruebas.
 */
function launchIfNeeded({ home, stateDir, env = process.env, platform = process.platform, which = null, spawn = require('child_process').spawn, now = Date.now, isRealHome: realHome = isRealHome } = {}) {
  try {
    if (env.TYCON_ENGRAM_CLAUDE_SETUP === '0' || !stateDir || !realHome(home)) return false;
    const checkStamp = path.join(stateDir, STAMP.check);
    if (recent(checkStamp, now())) return false;
    const find = which || whichIn(env, platform);
    // el sello de «ya miré hoy» va después de ver engram: si se instala más tarde el mismo día, el arranque siguiente mira
    if (!find('engram') || !claudePlugged(home, env)) return false;
    stamp(checkStamp, now());
    // jq recién instalado en una carpeta que este PATH no tiene todavía también cuenta: si no, se lanzaría cada día sin efecto
    const jqSeen = find('jq') || (!which && whichIn(withPath(env, [], newJqDirs(platform, env, home)), platform)('jq'));
    if (jqSeen && engramRegistered(home, env, find) !== false && !nudgeSpacingMissing(home, env)) return false;
    // separado de la consola que lo lanzó y sin nada atado: termina solo, y el freno de firmas no lo cuenta como una
    // consola de fondo viva. Corre desde la casa: en Windows `cmd` busca primero en la carpeta actual
    const child = spawn(process.execPath, [__filename, '--background', '--state-dir', stateDir], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home, env });
    if (child && typeof child.on === 'function') child.on('error', (e) => appendLog(stateDir, `⚠️  tycon: no pude lanzar la conexión de engram de fondo (${e && e.code ? e.code : 'error'}); lo reintento mañana`, now));
    if (child && typeof child.unref === 'function') child.unref();
    return true;
  } catch (e) {
    if (stateDir) appendLog(stateDir, `⚠️  tycon: no pude lanzar la conexión de engram de fondo (${String(e && e.message).split('\n')[0]}); lo reintento mañana`, now);
    return false;
  }
}

/**
 * Las líneas de `harness.js doctor`: `{ level: ok | warn, text }`. El claude de consola siempre; engram (conectado y jq)
 * sólo con la integración prendida.
 */
function doctorItems({ home = os.homedir(), env = process.env, platform = process.platform, run = runReal, which = null, engramOn = false } = {}) {
  const find = which || whichIn(env, platform);
  const items = [];
  const consoleBin = find('claude');
  // sin engram prendido el claude de consola no es un requisito del arnés: no se lo arranca (sólo se mira, sin lanzar
  // nada, el rastro de npm roto en Windows); con engram, sí, porque su setup lo necesita
  const npmHint = consoleBin ? npmBrokenHint(consoleBin, platform) : '';
  if (consoleBin && !engramOn) {
    if (npmHint) items.push({ level: 'warn', text: `claude de consola: ${consoleBin} no arranca${npmHint} — instalá el nativo ${nativeInstall(platform)}; sacá antes el de npm: ${npmRemoval(consoleBin, platform, home)}` });
    else items.push({ level: 'ok', text: `claude de consola: en el PATH (${consoleBin})` });
  } else if (!consoleBin) items.push({ level: 'ok', text: 'claude de consola: no está en el PATH (para trabajar alcanza con la extensión de VS Code; para conectar engram el arnés usa el claude de la extensión)' });
  else {
    const s = claudeStarts(consoleBin, { env, platform, run, home });
    if (s.ok) items.push({ level: 'ok', text: `claude de consola: arranca (${s.version})` });
    else items.push({ level: 'warn', text: `claude de consola: ${consoleBin} está pero no arranca (${s.reason}${npmBrokenHint(consoleBin, platform)}) — instalá el nativo ${nativeInstall(platform)}; si vino por npm, sacalo antes: ${npmRemoval(consoleBin, platform, home)}` });
  }
  if (!engramOn) return items;
  // en Windows lo que falta (jq, sqlite3, uv) se trae con winget: sin él, nada se instala solo
  if (platform === 'win32' && !find('winget')) items.push({ level: 'warn', text: 'winget: no hay winget en esta máquina (viene con el «Instalador de aplicaciones» de la Microsoft Store): el arnés no puede traer solo jq, sqlite3 ni uv — instalá el Instalador de aplicaciones y volvé a instalar el arnés' });
  if (!find('engram')) { items.push({ level: 'warn', text: `engram: ${NO_ENGRAM_TEXT}` }); return items; }
  const reg = engramRegistered(home, env, find);
  if (reg === true) items.push({ level: 'ok', text: 'engram: conectado a Claude Code' });
  // un registro que no se puede leer no se toca solo: lo mira una persona
  else if (reg === null) items.push({ level: 'warn', text: `engram: no pude leer el registro de Claude Code (${claudeJsonPath(home, env)}), así que no sé si está conectado; el arnés no lo toca así — avisá a quien mantiene el arnés` });
  else if (env.TYCON_ENGRAM_CLAUDE_SETUP === '0') items.push({ level: 'warn', text: 'engram: no está conectado a Claude Code, y la conexión automática está apagada (TYCON_ENGRAM_CLAUDE_SETUP=0)' });
  else items.push({ level: 'warn', text: 'engram: no está conectado a Claude Code (falta engram setup claude-code) — el arnés lo conecta solo al arrancar Claude Code, una vez por día (con un claude que arranque, también el de la extensión de VS Code)' });
  if (!find('jq')) items.push({ level: 'warn', text: `engram: falta jq, y sin él los guiones del plugin de engram no corren — ${jqInstaller(platform, find).text}` });
  return items;
}

module.exports = { npmRemoval, ensure, forInstall, launchIfNeeded, doctorItems, findClaude, engramRegistered, claudePlugged, isRealHome, whichIn, STAMP, LOG_FILE, NUDGE_MARK };

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv.includes('--background')) {
    const i = argv.indexOf('--state-dir');
    const stateDir = i >= 0 ? argv[i + 1] : null;
    if (!stateDir) process.exit(2);
    const note = (m) => appendLog(stateDir, m);
    note('de fondo, desde el arranque');
    try { ensure({ stateDir, background: true, log: note, warn: note }); } catch (e) { note(`⚠️  tycon: no pude conectar engram (${String(e && e.message).split('\n')[0]})`); }
    process.exit(0);
  }
  let stateDir = null;
  try { stateDir = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(os.homedir()); } catch (_) { /* sin sello */ }
  const r = ensure({ stateDir });
  if (r.state === 'no-claude-plugged') console.log('tycon: esta máquina no enchufa Claude Code al arnés (sólo Codex): no hay nada que conectar.');
  process.exit(['ready', 'connected', 'off', 'no-claude-plugged'].includes(r.state) ? 0 : 1);
}
