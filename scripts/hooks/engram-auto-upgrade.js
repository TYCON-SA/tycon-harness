#!/usr/bin/env node
'use strict';
/**
 * engram-auto-upgrade.js — pone engram en la versión que fija el arnés (el archivo `engram-version`) sin que nadie
 * tenga que correr nada a mano. Una máquina que ignora el aviso del arranque no queda atrás para siempre.
 *
 * CUÁNDO. Al cerrarse una sesión de Claude Code (SessionEnd; no con `/clear` ni al retomar otra, que dejan la sesión
 * viva). Desde la 3.x
 * engram migra la base al abrirla, y cada sesión abierta de Claude Code o de Codex tiene su proceso de engram: actualizar
 * con una abierta migraría la memoria con alguien escribiéndola. El cierre de una sesión es el momento en que puede no
 * quedar ninguna. Codex no avisa cuando se cierra: con Codex solo, sigue el aviso del arranque con el comando.
 *
 * CÓMO. El gancho no espera nada: mira lo barato y lanza este mismo guion de fondo (`--background`), suelto de la consola
 * que lo lanzó, sin entrada ni salida. El proceso de fondo:
 *   1. lee la versión instalada y la que fija el arnés; si engram no está, ya está en esa versión o tiene una MÁS NUEVA,
 *      no hace nada (nunca baja de versión: la más nueva sólo recibe el aviso del arranque);
 *   2. toma su candado: mientras espera, otro cierre no lanza otro proceso de fondo;
 *   3. espera hasta 3 minutos a que no quede ningún proceso de engram de una sesión (el de la sesión que se cierra tarda
 *      un poco en irse), y quieto en tres miradas seguidas: una sesión que se reabre enseguida no lo encuentra a mitad.
 *      Si sigue habiendo alguno, se va sin hacer nada y lo intenta al cerrarse la próxima;
 *   4. mira antes, sin cambiar nada (`engram-upgrade.js --status`), que la actualización pueda correr: si no puede, no
 *      para nada ni respalda;
 *   5. si el servidor compartido de engram está andando, lo para (ver EL SERVIDOR, abajo);
 *   6. corre `scripts/setup/engram-upgrade.js`, el mismo que corre una persona: respalda la base y el ejecutable, instala
 *      el número exacto, cuenta la memoria antes y después y, si algo baja, deja la alarma que el arranque muestra en
 *      cada sesión con el comando para volver. Sin `--stop-server`: con un proceso de engram vivo no toca nada;
 *   7. vuelve a lanzar el servidor compartido, como lo lanza el plugin, con el engram que quedó instalado.
 *
 * EL SERVIDOR. El plugin de engram para Claude Code, al arrancar una sesión, lanza `engram serve` de fondo si no anda, y
 * ese proceso queda vivo a propósito después de cerrarse la sesión: lo comparten todas. No es de ninguna sesión, así que
 * esperar a que se vaya sería esperar para siempre. Se lo reconoce igual en Mac, Linux y Windows: es el proceso de engram
 * que escucha en el puerto del servidor local del plugin (ENGRAM_PORT, o el 7437). No por su padre: en Windows un
 * huérfano no pasa a tener otro. Con ENGRAM_URL (aunque sea de esta máquina) o con ENGRAM_SOCKET, el plugin no maneja
 * ningún servidor local, y éste tampoco: si hay algún proceso de engram, se espera como siempre. Si no se lo puede parar,
 * no se actualiza. Con la alarma puesta después de actualizar no se lo vuelve a lanzar: lo lanza el plugin en la próxima
 * sesión, después de que una persona la revise.
 *
 * CUÁNTAS VECES. Un intento por día como mucho: el día cuenta desde que corrió engram-upgrade.js, no desde que se lanzó.
 * Una espera que no encontró engram quieto no gasta el intento. Un intento que falla igual que el anterior (la misma
 * versión instalada y la misma pedida) espera cada vez más: 1, 2 y 4 días, y después de 4 fallos iguales no se reintenta
 * solo. Cada intento deja un respaldo entero de la base, y un fallo que no se arregla solo (Homebrew delante en el PATH,
 * sin red) no tiene que dejar uno por día. Un intento que quedó a medias (la máquina se apagó) cuenta como un fallo. Si
 * cambia la versión que fija el arnés, se intenta enseguida (y en el proceso de fondo, también si cambió la instalada).
 * Una mirada previa que no puede espera igual, pero no llega al tope: no dejó ningún respaldo. Si no pudo porque faltaba
 * sqlite3 (en Windows, el PATH de un proceso abierto antes de instalarlo), no cuenta como fallo ni llega al tope: se
 * reintenta pasada una hora las primeras 3 veces seguidas, y después con la espera de un fallo repetido (1, 2, 4, 7 días). El arranque dice cuándo lo vuelve a intentar, o que ya no lo hace solo, con el comando para
 * hacerlo a mano.
 *
 * NUNCA: con la casa de un laboratorio (una HOME que no es la de la cuenta), con ENGRAM_DATA_DIR apuntando a otra base
 * que la de siempre, con la alarma de una actualización anterior puesta (salvo la de una ejecución que se cortó antes de
 * cambiar nada, que engram-upgrade.js retoma sola), con otro intento corriendo, con administrador (instala en la carpeta
 * del usuario, como engram-upgrade.js). El proceso de fondo no hereda TYCON_ENGRAM_RELEASES_URL: el ejecutable sale
 * siempre de las versiones publicadas.
 *
 * QUÉ DEJA, en la carpeta del estado: `engram-auto-upgrade.json` (cuándo intentó, desde y hacia qué versión, cómo salió,
 * las últimas líneas que dijo, cuántas veces seguidas falló y qué pasó con el servidor; o, si la última espera encontró
 * procesos de engram, cuándo y cuántos) y `engram-auto-upgrade.log` (todo lo que dijo, con tope). El chequeo del
 * arranque (scripts/setup/check-engram-version.sh y .ps1) los lee: si el intento no pudo o seguía habiendo procesos, lo
 * dice. Si pudo, con lo que falta para que Claude Code la use, lo dice una vez scripts/hooks/engram-drift-notice.js.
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
const QUIET_LOOKS = 3;
// engram-upgrade.js con Homebrew corre `brew update` y `brew upgrade` (minutos cada uno)
const UPGRADE_TIMEOUT_MS = 45 * 60 * 1000;
// lo que dice engram-upgrade.js cuando encuentra procesos de engram y no toca nada, cuando otra ejecución tiene su
// candado y cuando la integración está apagada. Sus pruebas comparan las tres con los textos del guion.
const BUSY_RE = /proceso\(s\) de engram andando/;
const OTHER_RUN_RE = /ya se está ejecutando en otra terminal/;
const OFF_RE = /lo tiene apagado/;
// la mirada previa que no encontró sqlite3 (en Windows, un proceso con el PATH de antes de instalarlo): no dejó respaldo
// ni cambió nada, y se arregla sola al reiniciar las ventanas o al instalarlo. No cuenta como fallo ni llega al tope:
// las primeras SHORT_RETRIES veces seguidas se reintenta pasada una hora; después espera como un fallo repetido (1, 2, 4
// y 7 días): un sqlite3 que de verdad falta no lanza un proceso de fondo cada hora ni cada día para siempre.
const SQLITE_MISSING_RE = /falta sqlite3/;
const SIN_SQLITE = 'sin-sqlite3';
const SHORT_RETRY_MS = 3600 * 1000;
const SHORT_RETRIES = 3;
// el estado que escribe esta versión del gancho lleva `formato`; el de la anterior, no
const STATUS_FORMAT = 2;
/** ¿El intento anotado no pudo porque faltaba sqlite3? También el que anotó una versión anterior de este gancho (sin
 * `formato` ni causa): sólo con su resumen, para que una máquina que ya chocó no espere un día. */
const missingSqlite = (status) => Boolean(status && (status.causa === SIN_SQLITE
  || (!status.causa && !status.formato && status.estado === 'terminado' && status.salida !== 0 && SQLITE_MISSING_RE.test(String(status.resumen || '')))));
/** Cuántas veces seguidas faltó sqlite3 (el estado viejo, sin la cuenta, es una). */
const sqliteMisses = (status) => (missingSqlite(status) ? Math.max(1, Number(status.faltas) || 1) : 0);
/** La espera después de un intento sin sqlite3: una hora las primeras veces, después la de un fallo repetido. */
const sqliteRetryMs = (status) => {
  const n = sqliteMisses(status);
  return n <= SHORT_RETRIES ? SHORT_RETRY_MS : backoffDays(n - SHORT_RETRIES) * DAY_MS;
};

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const IS_WIN = process.platform === 'win32';

function stateDirOf(home) {
  try { return require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch (_) { return null; }
}
function sandboxHome(home) {
  try { return require(path.join(ROOT, 'scripts', 'lib', 'sandbox-home.js')).isSandboxHome(home); } catch (_) { return true; }
}
function samePath(a, b) {
  const n = (p) => { const r = path.resolve(p); return IS_WIN ? r.toLowerCase() : r; };
  return n(a) === n(b);
}

/** ¿Corrió engram-upgrade.js hace menos de un día (si faltaba sqlite3, su espera)? Una fecha apenas adelantada (el reloj
 * que se corrigió) también cuenta; una de más de un día adelante no, para que un reloj roto no lo frene para siempre.
 * `hasta`: la versión pedida hoy; si cambió, la espera larga de sqlite3 no sigue (vuelve a la hora). */
function triedToday(status, now, hasta = null) {
  const t = status && Date.parse(status.intento);
  if (!Number.isFinite(t)) return false;
  if (!missingSqlite(status)) return Math.abs(now - t) < DAY_MS;
  const espera = hasta && status.hasta && status.hasta !== hasta ? SHORT_RETRY_MS : sqliteRetryMs(status);
  return now - t < espera && t - now < DAY_MS;
}

/** Los días que espera un intento que vuelve a fallar igual: 1, 2, 4 y después 7. */
function backoffDays(fallos) { return Math.min(2 ** Math.max(0, (fallos || 1) - 1), 7); }
// después de tantos fallos iguales no se reintenta solo: cada uno dejó un respaldo entero de la base, y el arranque ya
// dice qué pasó y el comando para hacerlo a mano
const MAX_FAILURES = 4;
/**
 * Cuántas veces seguidas falló la actualización de `desde` a `hasta`. Un intento que quedó «corriendo» (la máquina se
 * apagó, o venció el tope) cuenta como uno más.
 */
function priorFailures(status, desde, hasta) {
  if (!status || status.desde !== desde || status.hasta !== hasta) return 0;
  // la falta de sqlite3 no suma: guarda la cuenta de los fallos de antes, tal cual
  // la falta de sqlite3 no suma. El estado de la versión anterior del gancho la sumaba (una por vez, sin poder
  // separarla): se cuenta como ninguna, porque esa máquina falló por eso
  if (missingSqlite(status)) return status.causa === SIN_SQLITE ? status.fallos || 0 : 0;
  if (status.estado === 'terminado' && status.salida !== 0) return status.fallos || 1;
  if (status.estado === 'corriendo') return (status.fallos || 0) + 1;
  return 0;
}
/**
 * ¿El último intento falló con la misma versión instalada y la misma pedida, y todavía no pasó su espera (o ya falló
 * MAX_FAILURES veces)? Entonces no se vuelve a intentar: se repetiría el mismo fallo con otro respaldo entero. Una fecha
 * de más de un día adelante (un reloj roto) no frena.
 */
function sameFailureWaiting(status, { desde, hasta, now }) {
  if (missingSqlite(status)) return false;
  const n = priorFailures(status, desde, hasta);
  if (!n) return false;
  if (n >= MAX_FAILURES) return true;
  const d = now - Date.parse(status.intento);
  return Number.isFinite(d) && d > -DAY_MS && d < backoffDays(n) * DAY_MS;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function lockPid(stateDir) {
  try { return Number(fs.readFileSync(path.join(stateDir, LOCK), 'utf8').trim()); } catch (_) { return null; }
}
// un candado de más de una hora (la espera más el tope de la actualización) es viejo aunque su número lo tenga hoy otro
// proceso: la máquina se apagó con el candado puesto, y en Windows los números se reusan enseguida
const LOCK_MAX_MS = 60 * 60 * 1000;
function lockAlive(stateDir, now = Date.now()) {
  try { if (now - fs.statSync(path.join(stateDir, LOCK)).mtimeMs > LOCK_MAX_MS) return false; } catch (_) { return false; }
  return pidAlive(lockPid(stateDir));
}

/**
 * El candado del proceso de fondo, tomado antes de esperar: dos cierres seguidos no dejan dos procesos mirando lo mismo.
 * El de un proceso muerto se borra y se vuelve a tomar con exclusión (dos que llegan juntos no entran los dos). Devuelve
 * la función que lo suelta (sólo si sigue siendo el propio), o null si lo tiene otro.
 */
function takeLock(stateDir) {
  const f = path.join(stateDir, LOCK);
  fs.mkdirSync(stateDir, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(f, String(process.pid), { flag: 'wx' });
      return () => { try { if (lockPid(stateDir) === process.pid) fs.rmSync(f, { force: true }); } catch (_) { /* se libera solo: el pid ya no vive */ } };
    } catch (e) {
      if (e.code !== 'EEXIST' || lockAlive(stateDir)) return null;
      try { fs.rmSync(f, { force: true }); } catch (_) { return null; }
    }
  }
  return null;
}

/** ¿La alarma es la de una ejecución que se cortó mientras instalaba? Ésa la retoma engram-upgrade.js; el prevuelo decide. */
function alarmIsCut(stateDir) {
  const a = readJson(path.join(stateDir, ALARM));
  return Boolean(a && a.fase === 'instalando');
}

/**
 * Lo que mira el gancho antes de lanzar: sólo archivos y variables, nada que tarde. `event` es la entrada del gancho
 * (SessionEnd), o null en el proceso de fondo. `{ launch, why }`.
 */
function decide({ env, home, stateDir, now, event = null, isSandbox = sandboxHome, pin = pinText }) {
  if (env.TYCON_ENGRAM_AUTO_UPGRADE === '0') return { launch: false, why: 'apagado (TYCON_ENGRAM_AUTO_UPGRADE=0)' };
  if (env.TYCON_ENGRAM === '0') return { launch: false, why: 'engram apagado en el arnés (TYCON_ENGRAM=0)' };
  if (event && /^(clear|resume)$/.test(String(event.reason || ''))) return { launch: false, why: `${event.reason}: la sesión sigue viva` };
  if (isSandbox(home)) return { launch: false, why: 'casa de laboratorio' };
  const data = String(env.ENGRAM_DATA_DIR || '').trim();
  if (data && !samePath(data, path.join(home, '.engram'))) return { launch: false, why: 'ENGRAM_DATA_DIR apunta a otra base' };
  if (!stateDir) return { launch: false, why: 'sin carpeta del estado' };
  if (fs.existsSync(path.join(stateDir, ALARM)) && !alarmIsCut(stateDir)) return { launch: false, why: 'alarma de una actualización anterior' };
  const status = readJson(path.join(stateDir, STATUS));
  if (triedToday(status, now, pin())) return { launch: false, why: 'ya intentó hoy' };
  // la espera de un fallo repetido, con lo barato: la versión pedida es la misma (la instalada se mira de fondo)
  if (status && status.hasta && status.hasta === pin() && sameFailureWaiting(status, { desde: status.desde, hasta: status.hasta, now })) {
    return { launch: false, why: 'espera de un fallo repetido' };
  }
  if (lockAlive(stateDir, now)) return { launch: false, why: 'otro intento corriendo' };
  return { launch: true, why: '' };
}

/** El número de `engram-version`, como texto, o null. */
function pinText() {
  try {
    for (const l of fs.readFileSync(path.join(ROOT, 'engram-version'), 'utf8').split('\n')) {
      const m = /^\s*(\d+\.\d+\.\d+)\s*(#.*)?$/.exec(l);
      if (m) return m[1];
    }
  } catch (_) { /* sin archivo */ }
  return null;
}

/** Lanza el proceso de fondo y no lo espera. Devuelve si lo lanzó. Nunca tira. `spawnFn` se pasa en las pruebas. */
function launch({ home, env, spawnFn = spawn }) {
  try {
    // el ejecutable sale siempre de las versiones publicadas: la dirección de un espejo la pone una persona a mano
    const { TYCON_ENGRAM_RELEASES_URL: _fuera, ...limpio } = env;
    // suelto: sin entrada ni salida, en su propio grupo, y desde la casa (en Windows `cmd` busca primero en la carpeta actual)
    const hijo = spawnFn(process.execPath, [__filename, '--background'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home, env: limpio });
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

// ── el servidor compartido ────────────────────────────────────────────────────────────────────────
/**
 * El puerto del servidor local del plugin, o null si el plugin no maneja ninguno: con ENGRAM_URL (aunque apunte a esta
 * máquina, el plugin la trata como un servidor de otro) o con ENGRAM_SOCKET. Si no, ENGRAM_PORT o el 7437, como el plugin.
 */
function serverPort(env) {
  if (String(env.ENGRAM_URL || '').trim()) return null;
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

/** ¿Sigue vivo? Si no se puede mirar (tasklist que falla), se lo da por vivo: sin saber, no se sigue. */
function pidAliveAny(pid) {
  if (IS_WIN) {
    const r = runOut('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    return r.status !== 0 || r.out.includes(`"${pid}"`);
  }
  return pidAlive(pid);
}
/**
 * Para el servidor y espera hasta 8 segundos a que se vaya. En Mac y Linux se lo pide primero (SIGTERM) y, si no se va,
 * a la fuerza; en Windows, `taskkill /F` (un proceso suelto y sin ventana no recibe el pedido amable). Devuelve si ya no está.
 */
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
      env: { ...env, ENGRAM_CLOUD_AUTOSYNC: '1', ENGRAM_PORT: String(port) } });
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

function writeStatus(file, obj) { fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n'); }
/**
 * Anota que la espera encontró procesos de engram, sin gastar el intento: el arranque lo muestra mientras siga atrasado.
 * `externo`: con ENGRAM_URL o ENGRAM_SOCKET el servidor no es el del plugin, y mientras ande no se va a actualizar sola.
 */
function noteWait(stateDir, n, pin, now, fmt, externo = false) {
  const f = path.join(stateDir, STATUS);
  try { writeStatus(f, { ...(readJson(f) || {}), espera: { fecha: stamp(now), procesos: n, hasta: fmt(pin), ...(externo ? { externo: true } : {}) } }); } catch (_) { /* queda el registro */ }
}

/**
 * El proceso de fondo. `deps` reemplaza en las pruebas lo que toca la máquina: `versions()` → `{ local, pin }` (arreglos
 * [x,y,z] o null), `engramState()` → `{ sessions, server }` (pids; el servidor, o null) o null, `preflight()` →
 * `{ status, out }` de `engram-upgrade.js --status`, `stopServer(pid)` y `startServer()` (ver arriba), `alarm()` → si
 * quedó la alarma, `runUpgrade()` → `{ status, out }`, `now()`, `sleep(ms)`.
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
  const statusFile = path.join(stateDir, STATUS);
  const desde = deps.fmt(local); const hasta = deps.fmt(pin);
  const prev = readJson(statusFile);
  if (sameFailureWaiting(prev, { desde, hasta, now: deps.now() })) {
    const n = priorFailures(prev, desde, hasta);
    log(n >= MAX_FAILURES
      ? `el intento ${desde} → ${hasta} falló ${n} veces seguidas: no lo repito solo hasta que cambie la versión que fija el arnés`
      : `el último intento (${desde} → ${hasta}) falló ${n} vez/veces seguidas: espero ${backoffDays(n)} día(s) antes de repetirlo`);
    return 'espera-fallo';
  }
  const soltar = takeLock(stateDir);
  if (!soltar) { log('otro intento tiene el candado: me voy'); return 'candado'; }
  let parado = null;
  try {
    const limite = deps.now() + quietWaitMs;
    let st; let quietas = 0;
    for (;;) {
      st = deps.engramState();
      if (st === null) { log('no pude ver qué procesos andan (ps / tasklist): no actualizo'); return 'sin-procesos'; }
      quietas = st.sessions.length ? 0 : quietas + 1;
      if (quietas >= QUIET_LOOKS) break;
      if (st.sessions.length && deps.now() >= limite) {
        log(`siguen ${st.sessions.length} proceso(s) de engram que no son el servidor compartido (${st.sessions.join(', ')}): hay una sesión de Claude Code o de Codex abierta, u otro uso de engram. Lo intento al cerrarse la próxima`);
        noteWait(stateDir, st.sessions.length, pin, deps.now(), deps.fmt, st.port === null);
        return 'ocupado';
      }
      await deps.sleep(pollMs);
    }
    if (triedToday(readJson(statusFile), deps.now(), hasta)) { log('otro intento ya corrió hoy'); return 'ya-hoy'; }
    const fallosAntes = priorFailures(prev, desde, hasta);
    const base = { formato: STATUS_FORMAT, intento: stamp(deps.now()), desde, hasta, registro: path.join(stateDir, LOG) };
    // `sinTope`: un fallo que no dejó respaldo (la mirada previa) espera, pero no llega al tope. `noSuma`: la falta de
    // sqlite3 guarda la cuenta de antes, sin sumar
    const terminar = (res, { sinTope = false, noSuma = false } = {}) => {
      const fin = { ...base, estado: 'terminado', ...res, terminado: stamp(deps.now()) };
      if (fin.salida !== 0) {
        if (noSuma) { if (fallosAntes) fin.fallos = fallosAntes; } else fin.fallos = sinTope ? Math.min(fallosAntes + 1, MAX_FAILURES - 1) : fallosAntes + 1;
      }
      writeStatus(statusFile, fin);
      return fin;
    };
    // antes de parar nada ni respaldar: ¿puede correr? (sqlite3, la integración, la alarma de una ejecución cortada)
    const pre = deps.preflight();
    if (OFF_RE.test(pre.out || '')) { log('engram está apagado en el arnés: no actualizo'); return 'apagado'; }
    if (pre.status !== 0) {
      appendLog(stateDir, String(pre.out || '').trimEnd());
      const sinSqlite = SQLITE_MISSING_RE.test(pre.out || '');
      // la cuenta sigue sólo hacia la misma versión pedida
      const faltas = sinSqlite ? (prev && prev.hasta === hasta ? sqliteMisses(prev) : 0) + 1 : 0;
      const fin = terminar({ salida: pre.status, resumen: summary(pre.out) || `⛔ la mirada previa salió ${pre.status}`, ...(sinSqlite ? { causa: SIN_SQLITE, faltas } : {}) },
        sinSqlite ? { noSuma: true } : { sinTope: true });
      log(sinSqlite
        ? `la mirada previa (engram-upgrade.js --status) no encontró sqlite3 (${faltas} vez/veces seguidas): no paré nada ni respaldé. No cuenta como fallo; lo vuelvo a intentar al cerrarse una sesión, pasada ${faltas <= SHORT_RETRIES ? 'una hora' : `${backoffDays(faltas - SHORT_RETRIES)} día(s)`}`
        : `la mirada previa (engram-upgrade.js --status) salió ${pre.status}: no paré nada ni respaldé (${fin.fallos} fallo(s) seguidos)`);
      return 'fallo';
    }
    // la mirada previa tarda segundos: otra mirada antes de parar nada (una sesión pudo abrirse en el medio), y el candado
    // tiene que seguir siendo el propio
    if (lockPid(stateDir) !== process.pid) { log('el candado ya no es mío: me voy sin tocar nada'); return 'candado'; }
    st = deps.engramState();
    if (st === null) { log('no pude ver qué procesos andan (ps / tasklist): no actualizo'); return 'sin-procesos'; }
    if (st.sessions.length) {
      log(`se abrió una sesión mientras miraba (${st.sessions.join(', ')}): no toco nada. Lo intento al cerrarse la próxima`);
      noteWait(stateDir, st.sessions.length, pin, deps.now(), deps.fmt, st.port === null);
      return 'ocupado';
    }
    writeStatus(statusFile, { ...base, estado: 'corriendo', ...(fallosAntes ? { fallos: fallosAntes } : {}) });
    if (st.server) {
      log(`el servidor compartido de engram (proceso ${st.server}) anda sin sesiones: lo paro para actualizar y después lo vuelvo a lanzar`);
      if (!(await deps.stopServer(st.server))) {
        const fin = terminar({ salida: 1, resumen: `⛔ no pude parar el servidor compartido de engram (proceso ${st.server}): no actualicé nada` });
        log(fin.resumen);
        return 'fallo';
      }
      parado = st.server;
    }
    log(`engram ${desde} → ${hasta}: corro engram-upgrade.js`);
    const r = deps.runUpgrade();
    appendLog(stateDir, String(r.out || '').trimEnd());
    log(`engram-upgrade.js salió ${r.status}`);
    let servidor;
    if (parado) {
      if (deps.alarm()) servidor = 'no lo volví a lanzar: quedó la alarma de la actualización (lo lanza el plugin en la próxima sesión)';
      // una persona lo está corriendo a mano en una terminal: relanzarlo en el medio le dejaría la alarma
      else if (r.status === 1 && OTHER_RUN_RE.test(r.out || '')) servidor = 'no lo volví a lanzar: lo está actualizando otra ejecución';
      else {
        const s = await deps.startServer();
        servidor = s.ok ? 'vuelto a lanzar' : `no lo pude volver a lanzar (${s.detail}): lo lanza el plugin en la próxima sesión`;
      }
      log(`servidor compartido: ${servidor}`);
    }
    if (r.status === 1 && (BUSY_RE.test(r.out || '') || OTHER_RUN_RE.test(r.out || ''))) {
      // una sesión se abrió justo antes, o una persona lo está corriendo a mano: no tocó nada, y no gasta el intento
      writeStatus(statusFile, prev || {});
      noteWait(stateDir, 1, pin, deps.now(), deps.fmt);
      log('no se tocó nada: una sesión se abrió justo antes de actualizar, u otra ejecución lo está corriendo a mano. Lo intento al cerrarse la próxima');
      return 'ocupado';
    }
    // el intento corrido reemplaza todo lo anterior, también la espera de un cierre anterior
    terminar({ salida: r.status, resumen: summary(r.out), ...(servidor ? { servidor } : {}) });
    return r.status === 0 ? 'actualizado' : 'fallo';
  } finally {
    soltar();
  }
}

function realDeps(home, stateDir, env) {
  const U = require(UPGRADER);
  let port = null;
  const upgrader = (args) => {
    const r = spawnSync(process.execPath, [UPGRADER, ...args], {
      encoding: 'utf8', windowsHide: true, cwd: home, timeout: UPGRADE_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n⛔ no pude correr engram-upgrade.js: ${r.error.message}` : ''}`;
    return { status: r.error ? -1 : r.status, out };
  };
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
    preflight: () => upgrader(['--status']),
    stopServer,
    startServer: () => startServer({ home, env, port, which: U.which }),
    alarm: () => fs.existsSync(path.join(stateDir, ALARM)),
    runUpgrade: () => upgrader([]),
  };
}

/** La entrada del gancho (SessionEnd trae `reason`), o null si no se puede leer. */
function readEvent() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || 'null'); } catch (_) { return null; }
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
  const d = decide({ env: process.env, home, stateDir, now: Date.now(), event: readEvent() });
  if (d.launch) launch({ home, env: process.env });
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), () => process.exit(0));
}

module.exports = {
  decide, launch, background, summary, triedToday, backoffDays, priorFailures, sameFailureWaiting, takeLock, lockAlive, serverPort,
  parseLsof, parseSs, parseNetstat, engramState, listenerPids, stopServer, startServer, BUSY_RE, OTHER_RUN_RE, OFF_RE, SQLITE_MISSING_RE, SHORT_RETRIES, MAX_FAILURES,
  STATUS, LOG, LOCK,
};
