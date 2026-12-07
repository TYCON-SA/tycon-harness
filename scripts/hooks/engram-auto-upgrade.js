#!/usr/bin/env node
'use strict';
/**
 * engram-auto-upgrade.js — pone engram en la versión que fija el arnés (el archivo `engram-version`) sin que nadie
 * tenga que correr nada a mano. Una máquina que ignora el aviso del arranque no queda atrás para siempre.
 *
 * CUÁNDO. Al cerrarse una sesión de Claude Code (SessionEnd). Desde la 3.x engram migra la base al abrirla, y cada sesión
 * abierta de Claude Code o de Codex tiene su proceso de engram: actualizar con una abierta migraría la memoria con alguien
 * escribiéndola. El cierre de una sesión es el momento en que puede no quedar ninguna. Codex no avisa cuando se cierra:
 * con Codex solo, sigue el aviso del arranque con el comando.
 *
 * CÓMO. El gancho no espera nada: mira lo barato y lanza este mismo guion de fondo (`--background`), suelto de la consola
 * que lo lanzó, sin entrada ni salida. El proceso de fondo:
 *   1. lee la versión instalada y la que fija el arnés; si engram no está, ya está en esa versión o tiene una MÁS NUEVA,
 *      no hace nada (nunca baja de versión: la más nueva sólo recibe el aviso del arranque);
 *   2. espera hasta 3 minutos a que no quede ningún proceso de engram de una sesión (el de la sesión que se cierra tarda
 *      un poco en irse). Si sigue habiendo alguno, hay otra sesión abierta: se va sin hacer nada y lo intenta al cerrarse
 *      la próxima;
 *   3. si el servidor compartido de engram está andando, lo para (ver EL SERVIDOR, abajo);
 *   4. corre `scripts/setup/engram-upgrade.js`, el mismo que corre una persona: respalda la base y el ejecutable, instala
 *      el número exacto, cuenta la memoria antes y después y, si algo baja, deja la alarma que el arranque muestra en
 *      cada sesión con el comando para volver. Sin `--stop-server`: con un proceso de engram vivo no toca nada;
 *   5. vuelve a lanzar el servidor compartido, como lo lanza el plugin, con el engram que quedó instalado.
 *
 * EL SERVIDOR. El plugin de engram para Claude Code, al arrancar una sesión, lanza `engram serve` de fondo si no anda, y
 * ese proceso queda vivo a propósito después de cerrarse la sesión: lo comparten todas. No es de ninguna sesión, así que
 * esperar a que se vaya sería esperar para siempre. Se lo reconoce igual en Mac, Linux y Windows: es el proceso de engram
 * que escucha en el puerto del servidor local (ENGRAM_PORT, o el de ENGRAM_URL si apunta a esta máquina, o el 7437 del
 * plugin). No por su padre: en Windows un huérfano no pasa a tener otro. Con ENGRAM_URL a otra máquina o con
 * ENGRAM_SOCKET el servidor no es el local del plugin: no se toca, y si hay algún proceso de engram, se espera como
 * siempre. Si no se lo puede parar, no se actualiza. Con la alarma puesta después de actualizar no se lo vuelve a
 * lanzar: lo lanza el plugin en la próxima sesión, después de que una persona la revise.
 *
 * CUÁNTAS VECES. Un intento por día como mucho: el día cuenta desde que corrió engram-upgrade.js, no desde que se lanzó.
 * Una espera que no encontró engram quieto no gasta el intento del día.
 *
 * NUNCA: con la casa de un laboratorio (una HOME que no es la de la cuenta), con la alarma de una actualización anterior
 * puesta, con otro intento corriendo, con administrador (instala en la carpeta del usuario, como engram-upgrade.js).
 *
 * QUÉ DEJA, en la carpeta del estado: `engram-auto-upgrade.json` (cuándo intentó, desde y hacia qué versión, cómo salió,
 * las últimas líneas que dijo y qué pasó con el servidor; o, si la última espera encontró sesiones abiertas, cuándo y
 * cuántas) y `engram-auto-upgrade.log` (todo lo que dijo, con tope). El chequeo del arranque
 * (scripts/setup/check-engram-version.sh y .ps1) los lee: si el intento no pudo o seguía habiendo sesiones, lo dice; si
 * pudo, lo dice una vez.
 *
 * Apagado: TYCON_ENGRAM_AUTO_UPGRADE=0 (sigue el aviso del arranque con el comando). Nunca frena: todo sale 0.
 * Casos: scripts/tests/engram-auto-upgrade.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const UPGRADER = path.join(ROOT, 'scripts', 'setup', 'engram-upgrade.js');
const STATUS = 'engram-auto-upgrade.json';
const LOG = 'engram-auto-upgrade.log';
const LOCK = 'engram-auto-upgrade.lock';
const ALARM = 'engram-upgrade-alarm.json';
const LOG_MAX = 64 * 1024;
const DAY_MS = 24 * 3600 * 1000;
const QUIET_WAIT_MS = 3 * 60 * 1000;
const POLL_MS = 5000;
// engram-upgrade.js con Homebrew corre `brew update` y `brew upgrade` (minutos cada uno)
const UPGRADE_TIMEOUT_MS = 45 * 60 * 1000;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };

function stateDirOf(home) {
  try { return require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch (_) { return null; }
}
function sandboxHome(home) {
  try { return require(path.join(ROOT, 'scripts', 'lib', 'sandbox-home.js')).isSandboxHome(home); } catch (_) { return true; }
}

/** ¿Corrió engram-upgrade.js hace menos de un día? Una fecha apenas adelantada (el reloj que se corrigió) también
 * cuenta; una de más de un día adelante no, para que un reloj roto no lo frene para siempre. */
function triedToday(status, now) {
  const t = status && Date.parse(status.intento);
  return Number.isFinite(t) && Math.abs(now - t) < DAY_MS;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function lockAlive(stateDir) {
  try { return pidAlive(Number(fs.readFileSync(path.join(stateDir, LOCK), 'utf8').trim())); } catch (_) { return false; }
}

/**
 * Lo que mira el gancho antes de lanzar: sólo archivos y variables, nada que tarde. `{ launch, why }`.
 */
function decide({ env, home, stateDir, now, isSandbox = sandboxHome }) {
  if (env.TYCON_ENGRAM_AUTO_UPGRADE === '0') return { launch: false, why: 'apagado (TYCON_ENGRAM_AUTO_UPGRADE=0)' };
  if (isSandbox(home)) return { launch: false, why: 'casa de laboratorio' };
  if (!stateDir) return { launch: false, why: 'sin carpeta del estado' };
  if (fs.existsSync(path.join(stateDir, ALARM))) return { launch: false, why: 'alarma de una actualización anterior' };
  if (triedToday(readJson(path.join(stateDir, STATUS)), now)) return { launch: false, why: 'ya intentó hoy' };
  if (lockAlive(stateDir)) return { launch: false, why: 'otro intento corriendo' };
  return { launch: true, why: '' };
}

/** Lanza el proceso de fondo y no lo espera. Devuelve si lo lanzó. Nunca tira. `spawnFn` se pasa en las pruebas. */
function launch({ home, env, spawnFn = spawn }) {
  try {
    // suelto: sin entrada ni salida, en su propio grupo, y desde la casa (en Windows `cmd` busca primero en la carpeta actual)
    const hijo = spawnFn(process.execPath, [__filename, '--background'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home, env });
    if (hijo && typeof hijo.on === 'function') hijo.on('error', () => { /* se dice en el próximo intento */ });
    if (hijo && typeof hijo.unref === 'function') hijo.unref();
    return true;
  } catch (_) { return false; }
}

function appendLog(stateDir, text) {
  const f = path.join(stateDir, LOG);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(f, text.endsWith('\n') ? text : `${text}\n`);
    const st = fs.statSync(f);
    if (st.size > LOG_MAX) {
      // con tope: pasado, queda la mitad más nueva, desde un renglón entero
      const buf = fs.readFileSync(f);
      const resto = buf.subarray(buf.length - Math.floor(LOG_MAX / 2));
      const corte = resto.indexOf(10);
      fs.writeFileSync(f, corte >= 0 ? resto.subarray(corte + 1) : resto);
    }
  } catch (_) { /* sin registro: el estado igual queda */ }
}
const stamp = (now) => new Date(now).toISOString();

/** Las líneas que importan de lo que dijo engram-upgrade.js: el ✓, el ⛔ o el 🛑, con lo que sigue. */
function summary(out) {
  const lines = String(out || '').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  const i = lines.findIndex((l) => /^(✓|⛔|🛑)/.test(l.trim()));
  return (i >= 0 ? lines.slice(i, i + 3) : lines.slice(-3)).join('\n');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IS_WIN = process.platform === 'win32';

// ── el servidor compartido ────────────────────────────────────────────────────────────────────────
/**
 * El puerto del servidor local de engram, o null si el servidor no es el local del plugin (ENGRAM_URL a otra máquina,
 * ENGRAM_SOCKET). La misma regla que el plugin: ENGRAM_URL manda, después ENGRAM_SOCKET, después ENGRAM_PORT, y si no
 * el 7437.
 */
function serverPort(env) {
  const url = String(env.ENGRAM_URL || '').trim();
  if (url) {
    let u; try { u = new URL(url); } catch (_) { return null; }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) return null;
    const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    return p > 0 && p < 65536 ? p : null;
  }
  if (String(env.ENGRAM_SOCKET || '').trim()) return null;
  const p = String(env.ENGRAM_PORT || '').trim();
  return /^\d+$/.test(p) && Number(p) > 0 && Number(p) < 65536 ? Number(p) : 7437;
}

/** Los procesos que escuchan en ese puerto, de la salida de `lsof -t`, de `ss -ltnpH` o de `netstat -ano`. */
function parseLsof(out) {
  return new Set(String(out || '').split(/\s+/).filter((x) => /^\d+$/.test(x)).map(Number));
}
function parseSs(out, port) {
  const pids = new Set();
  for (const line of String(out || '').split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4 || !cols.some((c) => c.endsWith(`:${port}`))) continue;
    for (const m of line.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]));
  }
  return pids;
}
function parseNetstat(out, port) {
  const pids = new Set();
  for (const line of String(out || '').split('\n')) {
    const c = line.trim().split(/\s+/);
    // TCP  127.0.0.1:7437  0.0.0.0:0  LISTENING  6374. El estado sale traducido en un Windows en otro idioma: se mira
    // que la dirección de afuera sea la de nadie, que es lo que tiene un puerto que escucha.
    if (c.length >= 5 && /^TCP$/i.test(c[0]) && c[1].endsWith(`:${port}`) && /^(0\.0\.0\.0|\[::\]):0$/.test(c[2]) && /^\d+$/.test(c[4])) pids.add(Number(c[4]));
  }
  return pids;
}
function runOut(cmd, args, timeout = 20000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout, stdio: ['ignore', 'pipe', 'ignore'] });
  return { status: r.error ? -1 : r.status, out: r.stdout || '' };
}
/** Los pids que escuchan en el puerto, o null si no hay con qué mirarlo. */
function listenerPids(port) {
  if (IS_WIN) {
    const r = runOut('netstat', ['-ano', '-p', 'TCP']);
    return r.status === 0 ? parseNetstat(r.out, port) : null;
  }
  const l = runOut('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
  // lsof sale 1 cuando nadie escucha
  if (l.status === 0 || (l.status === 1 && !l.out.trim())) return parseLsof(l.out);
  const s = runOut('ss', ['-ltnpH', `sport = :${port}`]);
  return s.status === 0 ? parseSs(s.out, port) : null;
}

/** Los procesos de engram, separados en el servidor compartido (o null) y los de las sesiones. null si no se pueden ver. */
function engramState({ env, processes, listeners = listenerPids }) {
  const pids = processes();
  if (pids === null) return null;
  const port = serverPort(env);
  let server = null;
  if (port && pids.length) {
    const l = listeners(port);
    if (l) server = pids.find((p) => l.has(p)) || null;
  }
  return { sessions: pids.filter((p) => p !== server), server, port };
}

function pidAliveAny(pid) {
  if (IS_WIN) return runOut('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).out.includes(`"${pid}"`);
  return pidAlive(pid);
}
/** Para el servidor: primero pidiéndoselo, y si no se va en 8 segundos, a la fuerza. Devuelve si ya no está. */
async function stopServer(pid) {
  if (IS_WIN) runOut('taskkill', ['/PID', String(pid), '/F']);
  else { try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ya no está */ } }
  for (let i = 0; i < 40 && pidAliveAny(pid); i++) await sleep(200);
  if (!IS_WIN && pidAliveAny(pid)) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } await sleep(500); }
  return !pidAliveAny(pid);
}
/**
 * Lo vuelve a lanzar como lo lanza el plugin (`ENGRAM_CLOUD_AUTOSYNC=1 engram serve`, sin salida, los errores a
 * `<datos de engram>/serve.err.log`), suelto, con el engram del PATH (el recién instalado), y espera hasta 5 segundos a
 * que escuche. `{ ok, detail }`.
 */
async function startServer({ home, env, port, which }) {
  const bin = which('engram');
  if (!bin) return { ok: false, detail: 'engram no está en el PATH' };
  const dataDir = String(env.ENGRAM_DATA_DIR || '').trim() || path.join(home, '.engram');
  let err = 'ignore';
  try { fs.mkdirSync(dataDir, { recursive: true }); err = fs.openSync(path.join(dataDir, 'serve.err.log'), 'a'); } catch (_) { /* sin registro de errores */ }
  try {
    const hijo = spawn(bin, ['serve'], { detached: true, stdio: ['ignore', 'ignore', err], windowsHide: true, cwd: home,
      env: { ...env, ENGRAM_CLOUD_AUTOSYNC: '1', ...(env.ENGRAM_URL ? {} : { ENGRAM_PORT: String(port) }) } });
    hijo.on('error', () => { /* se ve abajo: no escucha */ });
    hijo.unref();
  } catch (e) { return { ok: false, detail: `no se pudo lanzar: ${e.message}` }; } finally { if (typeof err === 'number') fs.closeSync(err); }
  for (let i = 0; i < 25; i++) {
    const l = listenerPids(port);
    if (l && l.size) return { ok: true, detail: '' };
    await sleep(200);
  }
  return { ok: false, detail: `se lanzó, pero no escucha en el puerto ${port}` };
}

/**
 * El proceso de fondo. `deps` reemplaza en las pruebas lo que toca la máquina: `versions()` → `{ local, pin }` (arreglos
 * [x,y,z] o null), `engramState()` → `{ sessions, server }` (pids; el servidor, o null) o null, `stopServer(pid)` y
 * `startServer()` (ver arriba), `alarm()` → si quedó la alarma, `runUpgrade()` → `{ status, out }`, `now()`, `sleep(ms)`.
 * Devuelve qué hizo, en una palabra, para las pruebas.
 */
async function background({ stateDir, deps, quietWaitMs = QUIET_WAIT_MS, pollMs = POLL_MS }) {
  const log = (msg) => appendLog(stateDir, `${stamp(deps.now())} ${msg}`);
  const { local, pin } = deps.versions();
  if (!pin) { log('sin la versión que fija el arnés (engram-version): nada que hacer'); return 'sin-pin'; }
  if (!local) { log('engram no está instalado o no dice su versión: nada que hacer'); return 'sin-engram'; }
  const cmp = deps.cmp(local, pin);
  if (cmp >= 0) {
    if (cmp > 0) log(`engram ${deps.fmt(local)} es más nueva que la ${deps.fmt(pin)} que fija el arnés: no se baja de versión`);
    return cmp > 0 ? 'adelantada' : 'al-dia';
  }
  const hasta = deps.now() + quietWaitMs;
  let st;
  for (;;) {
    st = deps.engramState();
    if (st === null) { log('no pude ver qué procesos andan (ps / tasklist): no actualizo'); return 'sin-procesos'; }
    if (!st.sessions.length) break;
    if (deps.now() >= hasta) {
      log(`siguen ${st.sessions.length} proceso(s) de engram de sesiones: hay una sesión de Claude Code o de Codex abierta. Lo intento al cerrarse la próxima`);
      // no gasta el intento del día, pero queda dicho: el arranque lo muestra mientras siga atrasado
      const statusFile = path.join(stateDir, STATUS);
      try {
        fs.mkdirSync(stateDir, { recursive: true });
        const prev = readJson(statusFile) || {};
        fs.writeFileSync(statusFile, JSON.stringify({ ...prev, espera: { fecha: stamp(deps.now()), procesos: st.sessions.length, hasta: deps.fmt(pin) } }, null, 2) + '\n');
      } catch (_) { /* queda el registro */ }
      return 'ocupado';
    }
    await deps.sleep(pollMs);
  }
  // el candado: dos sesiones que se cierran juntas lanzan dos procesos de fondo
  const lockFile = path.join(stateDir, LOCK);
  try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' }); } catch (e) {
    if (e.code !== 'EEXIST' || lockAlive(stateDir)) { log('otro intento tiene el candado: me voy'); return 'candado'; }
    try { fs.writeFileSync(lockFile, String(process.pid)); } catch (_) { return 'candado'; }
  }
  try {
    const statusFile = path.join(stateDir, STATUS);
    if (triedToday(readJson(statusFile), deps.now())) { log('otro intento ya corrió hoy'); return 'ya-hoy'; }
    const base = { intento: stamp(deps.now()), desde: deps.fmt(local), hasta: deps.fmt(pin), registro: path.join(stateDir, LOG) };
    fs.writeFileSync(statusFile, JSON.stringify({ ...base, estado: 'corriendo' }, null, 2) + '\n');
    if (st.server) {
      log(`el servidor compartido de engram (proceso ${st.server}) anda sin sesiones: lo paro para actualizar y después lo vuelvo a lanzar`);
      if (!(await deps.stopServer(st.server))) {
        const res = { ...base, estado: 'terminado', salida: 1, resumen: `⛔ no pude parar el servidor compartido de engram (proceso ${st.server}): no actualicé nada`, terminado: stamp(deps.now()) };
        fs.writeFileSync(statusFile, JSON.stringify(res, null, 2) + '\n');
        log(res.resumen);
        return 'fallo';
      }
    }
    log(`engram ${base.desde} → ${base.hasta}: corro engram-upgrade.js`);
    const r = deps.runUpgrade();
    appendLog(stateDir, String(r.out || '').trimEnd());
    log(`engram-upgrade.js salió ${r.status}`);
    // el intento corrido reemplaza todo lo anterior, también la espera de un cierre anterior
    const res = { ...base, estado: 'terminado', salida: r.status, resumen: summary(r.out), terminado: stamp(deps.now()) };
    if (st.server) {
      if (deps.alarm()) res.servidor = 'no lo volví a lanzar: quedó la alarma de la actualización (lo lanza el plugin en la próxima sesión)';
      else {
        const s = await deps.startServer();
        res.servidor = s.ok ? 'vuelto a lanzar' : `no lo pude volver a lanzar (${s.detail}): lo lanza el plugin en la próxima sesión`;
      }
      log(`servidor compartido: ${res.servidor}`);
    }
    fs.writeFileSync(statusFile, JSON.stringify(res, null, 2) + '\n');
    return r.status === 0 ? 'actualizado' : 'fallo';
  } finally {
    try { fs.rmSync(lockFile, { force: true }); } catch (_) { /* se libera solo: el pid ya no vive */ }
  }
}

function realDeps(home, stateDir, env) {
  const U = require(UPGRADER);
  let port = null;
  return {
    now: () => Date.now(),
    sleep,
    cmp: U.cmpVer,
    fmt: U.fmt,
    versions: () => {
      const bin = U.which('engram');
      return { local: bin ? U.engramVersion(bin) : null, pin: U.pinVersion() };
    },
    engramState: () => {
      const st = engramState({ env, processes: () => U.engramProcesses() });
      if (st) port = st.port;
      return st;
    },
    stopServer,
    startServer: () => startServer({ home, env, port, which: U.which }),
    alarm: () => fs.existsSync(path.join(stateDir, ALARM)),
    runUpgrade: () => {
      const r = spawnSync(process.execPath, [UPGRADER], {
        encoding: 'utf8', windowsHide: true, cwd: home, timeout: UPGRADE_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n⛔ no pude correr engram-upgrade.js: ${r.error.message}` : ''}`;
      return { status: r.error ? -1 : r.status, out };
    },
  };
}

async function main(argv) {
  const home = os.homedir();
  const stateDir = stateDirOf(home);
  if (argv[0] === '--background') {
    // lanzado por el gancho: vuelve a mirar todo, por si cambió entre el lanzamiento y ahora
    const d = decide({ env: process.env, home, stateDir, now: Date.now() });
    if (!d.launch) return 0;
    await background({ stateDir, deps: realDeps(home, stateDir, process.env) });
    return 0;
  }
  // el gancho: el evento que llega por la entrada no hace falta
  const d = decide({ env: process.env, home, stateDir, now: Date.now() });
  if (d.launch) launch({ home, env: process.env });
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), () => process.exit(0));
}

module.exports = { decide, launch, background, summary, triedToday, serverPort, parseLsof, parseSs, parseNetstat, engramState, listenerPids, stopServer, startServer, STATUS, LOG, LOCK };
