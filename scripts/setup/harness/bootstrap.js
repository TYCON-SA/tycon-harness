#!/usr/bin/env node
'use strict';
// bootstrap.js — la COPIA FIJA de arranque del arnés. Vive en la carpeta harness/ del estado (stateDir de tycon-home.js),
// FUERA del árbol que actualiza; la línea de arranque de cada sesión llama a esta copia, no al árbol.
//
// Por qué: una máquina puede quedar muchos commits atrás durante días con el instalador diciendo «todo bien» si el
// arnés se bloquea a sí mismo. Doctrina: lo durable no puede viajar por el camino roto. Si el `harness.js` del árbol está roto, el enlace colgado o la versión no arranca, esta copia sale ≠ 0 y
// la línea de arranque cae al respaldo en shell (`bootstrap-fallback.sh` / `.ps1`): el `git pull --ff-only --autostash`
// de siempre en los dos repos y el aplicador. Nada deja una máquina quieta, y `rollback` siempre tiene desde dónde correr.
//
// Qué hace, en orden:
//   1. El piso de Node (20): no alcanza → una línea y sale 2, antes de nada.
//   2. Lee el estado (`harness-state.json`) sin validarlo del todo. Si está en `developer` y el árbol del dev desapareció
//      (un clon descartable que se borró al reiniciar), VUELVE SOLO a `managed` sobre `tree_before`: re-apunta el enlace
//      con `canonical-path.js --ensure-link --clone <tree_before> --link <tree_before>` de ese árbol, escribe el estado
//      bajo el mismo candado por `mkdir` del programa (`harness/harness.lock`) y deja el aviso en `notice`.
//   3. Resuelve el lugar del arnés (placePath de tycon-home.js) y, si no resuelve, el nombre viejo (legacyPlacePath);
//      ninguno → sale 1. Comprueba que exista <tree>/scripts/setup/harness.js (si no → sale 1).
//      Los dos nombres van ESCRITOS acá (copia declarada en scripts/tests/fixtures/harness-place-names.json): esta copia
//      no depende del árbol, tampoco de scripts/setup/harness/place.js.
//   4. Lanza `node <tree>/scripts/setup/harness.js <argv, o startup>` con el mismo PATH y devuelve su exit code.
//   `rollback` y `uninstall` van ANTES de todo esto por `program/harness.js` de esta misma carpeta —la copia
//   del programa que pasó la salud—: no dependen de que el árbol arranque ni de que exista.
//   Cualquier fallo → exit ≠ 0 (y una línea en startup.log con el motivo), para que la línea caiga al respaldo.
//
// 🔴 AUTÓNOMO: cero `require` del árbol — sólo módulos de Node. Es lo que sobrevive al árbol roto. De al lado toma sólo
// tycon-home.js y el `mkdir` del candado de lock.js, si están y cargan; sin ellos, lo suyo. Se refresca desde el
// árbol sólo cuando un `update` pasó la comprobación de salud o en `install`; `doctor` compara su sha256 con el estado.

const NODE_FLOOR = 20;
{
  const major = parseInt(String(process.versions.node).split('.')[0], 10);
  if (!(major >= NODE_FLOOR)) {
    process.stderr.write(`bootstrap.js: Node ${process.versions.node} < ${NODE_FLOOR} — la copia fija no arranca harness.js; corre el respaldo en shell (instalá Node ${NODE_FLOOR}+)\n`);
    process.exit(2);
  }
}

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOME = os.homedir();
// Dónde vive el estado: una máquina sin Claude Code vive entera en la casa propia del arnés, y su
// estado es `~/.tycon/state` (o `TYCON_HOME/state`). La regla es la de scripts/setup/harness/tycon-home.js —si esa
// carpeta existe, es ésa; si no, la de siempre—, ESCRITA acá: esta copia no depende del árbol.
const OWN_HOME = process.env.TYCON_HOME && path.isAbsolute(process.env.TYCON_HOME) ? process.env.TYCON_HOME : path.join(HOME, '.tycon');
const OWN_STATE = path.join(OWN_HOME, 'state');
const livesInOwnHome = (() => { try { return fs.statSync(OWN_STATE).isDirectory(); } catch (_) { return false; } })();
// Las rutas de la carpeta de Claude Code (la del estado de siempre, el lugar y su nombre viejo) se las pide primero a
// tycon-home.js de la copia fija del programa que vive con ésta (program/harness/: la de la misma versión, que pasó la
// salud; no es el árbol) o, corrida desde el árbol, al que tiene al lado. Sin él, a places.json, que el instalador
// escribe al lado con lo que da tycon-home.js (copyBootstrap de harness.js), y sólo si su `state_dir` es la carpeta de
// arriba de esta copia: un archivo de otra casa o de otra regla no manda. Sin ninguno de los dos, las deduce de dónde
// vive: <estado de siempre>/harness/bootstrap.js. Nunca se arman a mano.
const realOr = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
const PLACES = (() => {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(__dirname, 'places.json'), 'utf8'));
    if (!p || typeof p !== 'object' || typeof p.state_dir !== 'string' || realOr(p.state_dir) !== realOr(path.dirname(__dirname))) return {};
    return p;
  } catch (_) { return {}; }
})();
const TH_FIXED = (() => {
  for (const p of [path.join(__dirname, 'program', 'harness', 'tycon-home.js'), path.join(__dirname, 'tycon-home.js')]) {
    try { if (fs.existsSync(p)) { const m = require(p); if (m && typeof m.claudeDir === 'function' && typeof m.legacyStateDir === 'function') return m; } } catch (_) { /* rota: la que sigue */ }
  }
  return null;
})();
const absOrNull = (v) => (typeof v === 'string' && path.isAbsolute(v) ? v : null);
const fromTh = (fn) => { try { return TH_FIXED ? absOrNull(TH_FIXED[fn](HOME)) : null; } catch (_) { return null; } };
// la deducción sólo vale si esta copia está de verdad en el estado de siempre (<…>/.tycon-pipeline/harness/)
const DEDUCED_PIPE = path.basename(__dirname) === 'harness' && path.basename(path.dirname(__dirname)) === '.tycon-pipeline' ? path.dirname(__dirname) : null;
const LEGACY_PIPE = fromTh('legacyStateDir') || absOrNull(PLACES.legacy_state_dir) || DEDUCED_PIPE;
if (!livesInOwnHome && !LEGACY_PIPE) {
  process.stderr.write(`bootstrap.js: no sé dónde está el estado (no hay places.json al lado y esta copia no vive en <estado>/harness: ${__dirname}) — corre el respaldo en shell\n`);
  process.exit(1);
}
const PIPE_DIR = livesInOwnHome ? OWN_STATE : LEGACY_PIPE;
// la carpeta de Claude Code: la del archivo, o la de arriba del estado de siempre (sólo cuando el estado es ése)
const CLAUDE_DIR = fromTh('claudeDir') || absOrNull(PLACES.claude_dir) || (livesInOwnHome || !DEDUCED_PIPE ? null : path.dirname(DEDUCED_PIPE));
const HARNESS_DIR = path.join(PIPE_DIR, 'harness');
const STATE_FILE = path.join(PIPE_DIR, 'harness-state.json');
const LOCK_DIR = path.join(HARNESS_DIR, 'harness.lock');
const LOG_FILE = path.join(HARNESS_DIR, 'startup.log');
const PLACE_NAME = 'tycon-harness';
const LEGACY_PLACE_NAME = 'tycon-claude-guides';
// sin la carpeta de Claude Code (casa propia y sin places.json) no hay lugar que mirar: el árbol sale del estado
const LINK = fromTh('placePath') || absOrNull(PLACES.place) || (CLAUDE_DIR ? path.join(CLAUDE_DIR, PLACE_NAME) : null);
const LEGACY_LINK = fromTh('legacyPlacePath') || absOrNull(PLACES.legacy_place) || (CLAUDE_DIR ? path.join(CLAUDE_DIR, LEGACY_PLACE_NAME) : null);
// La regla del candado es la de lock.js, escrita acá: sin lock.js al lado el lanzador decide igual. Una prueba compara
// las dos y sus constantes.
const STALE_MS = 10 * 60 * 1000;            // dueño de otra máquina o ilegible: la edad de siempre
const HARD_STALE_MS = 2 * 60 * 60 * 1000;   // dueño que parece vivo: el tope para un pid reusado sin reinicio
const BOOT_MARGIN_MS = 5 * 60 * 1000;       // el margen sobre la hora de arranque de la máquina

function log(line) {
  try {
    fs.mkdirSync(HARNESS_DIR, { recursive: true });
    // rota una sola sesión, la que crea el candado (el mismo de report.js); con el candado puesto se agrega y sigue
    try {
      if (fs.statSync(LOG_FILE).size > 1024 * 1024) {
        fs.mkdirSync(LOG_FILE + '.rotating');
        try { if (fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.1'); } finally { fs.rmdirSync(LOG_FILE + '.rotating'); }
      }
    } catch (_) { /* no hay registro todavía, u otra sesión está rotando */ }
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} bootstrap: ${line}\n`);
  } catch (_) { /* el registro nunca frena el arranque */ }
}
function fail(code, line) { process.stderr.write(`bootstrap.js: ${line}\n`); log(line); return code; }
function realDir(p) { try { const r = fs.realpathSync(p); return fs.statSync(r).isDirectory() ? r : null; } catch (_) { return null; } }
function readState() {
  try { const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); return s && typeof s === 'object' ? s : null; } catch (_) { return null; }
}
function writeStateAtomic(state) {
  const tmp = path.join(PIPE_DIR, `.harness-state.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  let last = null;
  for (let i = 0; i < 3; i++) { try { fs.renameSync(tmp, STATE_FILE); return; } catch (e) { last = e; if (e.code !== 'EPERM') break; } }
  try { fs.unlinkSync(tmp); } catch (_) { /* nada */ }
  throw last;
}

/** El dueño del candado: `{ pid, host, token }` (`host` y `token` null en los formatos viejos) o null. */
function lockOwner() {
  try {
    const [p, h, t] = fs.readFileSync(path.join(LOCK_DIR, 'pid'), 'utf8').split('\n').map((s) => s.trim());
    const pid = parseInt(p, 10);
    return Number.isFinite(pid) ? { pid, host: h || null, token: t || null } : null;
  } catch (_) { return null; }
}
/**
 * ¿El dueño del candado ya no existe? El mismo criterio que lock.js, escrito acá porque esta copia no
 * depende del árbol: sólo en esta máquina (el formato sin máquina es de ésta) y sólo con `ESRCH`.
 */
function lockOwnerDead() {
  const o = lockOwner();
  if (!o || (o.host && o.host !== os.hostname())) return false;
  try { process.kill(o.pid, 0); return false; } catch (e) { return !!e && e.code === 'ESRCH'; }
}
function olderThan(p, ms) { try { return Date.now() - fs.statSync(p).mtimeMs > ms; } catch (_) { return false; } }
function mtimeOf(p) { try { return fs.statSync(p).mtimeMs; } catch (_) { return null; } }
function ownMkdirExclusive(p) { try { fs.mkdirSync(p); return true; } catch (e) { if (e && e.code === 'EEXIST') return false; throw e; } }
/**
 * El `mkdir` del candado: el de lock.js, que reintenta el EPERM pasajero de Windows, buscado como tycon-home.js (en la
 * copia fija del programa o al lado) la primera vez que se toma el candado. Cargarlo no escribe nada: la guarda que le
 * pone a state.js sólo actúa dentro de su `withLock`, que acá no corre. Sin lock.js, si no carga o si no trae la
 * función (una copia fija de antes), el propio, sin reintento. Devuelve `{ from: 'lock.js' | 'propia', fn }`.
 */
let lockMkdirChoice = null;
function lockMkdir() {
  if (lockMkdirChoice) return lockMkdirChoice;
  // la que falta, no carga o no trae la función: la que sigue
  let why = null;
  // el motivo, en un renglón corto (el primero con letras): va al registro tal cual
  const reasonOf = (e) => (String((e && e.message) || e || '').split(/[\r\n]+/).find((l) => l.trim()) || 'sin motivo').slice(0, 200);
  const from = (load) => { try { const m = load(); if (m && typeof m.mkdirExclusive === 'function') return m.mkdirExclusive; why = 'no trae mkdirExclusive'; } catch (e) { why = reasonOf(e); } return null; };
  const fromProgram = from(() => require(path.join(__dirname, 'program', 'harness', 'lock.js')));
  const programWhy = why;
  const fn = fromProgram || from(() => require(path.join(__dirname, 'lock.js')));
  // el lock.js del programa está y no sirve: que el registro lo diga, porque sin él no se reintenta el EPERM
  if (!fromProgram && fs.existsSync(path.join(__dirname, 'program', 'harness', 'lock.js'))) log(`el lock.js de la copia fija del programa no sirve (${programWhy}): el candado se toma con ${fn ? 'el lock.js de al lado' : 'el mkdir propio, sin reintento'}`);
  return (lockMkdirChoice = fn ? { from: 'lock.js', fn } : { from: 'propia', fn: ownMkdirExclusive });
}
function mkdirExclusive(p) { return lockMkdir().fn(p); }
/**
 * Por qué se pisa un candado cuyo dueño no murió: null, 'boot', 'hard-cap' o 'age'. La misma función que
 * `orphanReason` de lock.js: con el dueño vivo en esta máquina la edad de 10 minutos no cuenta; lo liberan el arranque
 * de la máquina (con su margen) o el tope de 2 h. De otra máquina o ilegible, la edad de siempre.
 */
function orphanReason({ owner, mtimeMs: m, now, bootMs, hostname = os.hostname(), staleMs = STALE_MS, hardStaleMs = HARD_STALE_MS }) {
  if (m === null || m === undefined) return null;
  const here = owner && (!owner.host || owner.host === hostname);
  if (!here) return now - m > staleMs ? 'age' : null;
  if (m < bootMs - BOOT_MARGIN_MS) return 'boot';
  return now - m > hardStaleMs ? 'hard-cap' : null;
}
/** ¿El candado quedó huérfano? Con su dueño muerto en esta máquina, o por `orphanReason`. Devuelve el motivo o null. */
function lockOrphan() {
  if (lockOwnerDead()) return 'dead';
  const now = Date.now();
  return orphanReason({ owner: lockOwner(), mtimeMs: mtimeOf(LOCK_DIR), now, bootMs: now - os.uptime() * 1000 });
}
/**
 * El candado del programa, por `mkdir` (el método del aplicador): tomado y vivo → false; huérfano → se pisa con el mismo
 * mutex de takeover que lock.js, re-verificando ADENTRO: sin el mutex, dos
 * arranques que ven el mismo dueño muerto se quedarían los dos con el candado. Cada toma lleva su token, como en
 * lock.js: `releaseLock` no suelta un candado que otro tomó mientras éste estaba detenido.
 */
function acquireLock() {
  if (process.env.TYCON_HARNESS_LOCK_HELD === '1') return { ok: true, held: true };
  const busy = { ok: false, reason: 'otra sesión está actualizando (harness.lock tomado)' };
  const take = () => {
    const token = require('crypto').randomBytes(16).toString('hex');
    try { fs.writeFileSync(path.join(LOCK_DIR, 'pid'), `${process.pid}\n${os.hostname()}\n${token}\n`); } catch (_) { /* sin dueño escrito: manda la edad */ }
    return { ok: true, held: false, token };
  };
  try {
    fs.mkdirSync(HARNESS_DIR, { recursive: true });
    if (mkdirExclusive(LOCK_DIR)) return take();
    if (!lockOrphan()) return busy;
    const takeover = `${LOCK_DIR}.takeover`;
    if (!mkdirExclusive(takeover)) {
      // el mutex vive un minuto como mucho: uno más viejo quedó de un proceso muerto
      if (!olderThan(takeover, 60 * 1000)) return busy;
      try { fs.rmdirSync(takeover); } catch (_) { return busy; }
      if (!mkdirExclusive(takeover)) return busy;
    }
    try {
      const why = lockOrphan();   // adentro del mutex: el que llegó tarde ve el candado del que ganó
      if (!why) return busy;
      const o = lockOwner();
      const pid = o ? o.pid : '?';
      log(why === 'dead' ? `el candado era del pid ${pid}, que ya no existe: lo piso`
        : why === 'boot' ? `el candado era del pid ${pid}, tomado antes del último arranque de la máquina (ese número ya es de otro proceso): lo piso`
          : why === 'hard-cap' ? `el pid ${pid} parece vivo pero pasó el tope de 2 h: lo piso`
            : `el candado tenía más de 10 min y su dueño no se puede consultar (${o ? `pid ${pid} de ${o.host}` : 'no se puede leer'}): lo piso`);
      try { fs.rmSync(LOCK_DIR, { recursive: true, force: true }); } catch (_) { /* se intenta el mkdir igual */ }
      return mkdirExclusive(LOCK_DIR) ? take() : busy;
    } finally {
      try { fs.rmdirSync(takeover); } catch (_) { /* ya no está */ }
    }
  } catch (e) {
    return { ok: false, reason: `no pude tomar harness.lock: ${e.message}` };
  }
}
/** Suelta el candado, sólo si sigue siendo de esta toma: si otro lo pisó mientras éste estaba detenido, no lo toca. */
function releaseLock(l) {
  if (!l || !l.ok || l.held) return;
  const o = lockOwner();
  if (l.token && o && o.token && o.token !== l.token) { log('el candado ya no es mío: no lo suelto (otro lo tomó mientras éste estaba detenido)'); return; }
  try { fs.rmSync(LOCK_DIR, { recursive: true, force: true }); } catch (_) { /* nada */ }
}

/** `developer` con el árbol borrado: vuelve a `managed` sobre `tree_before`. Devuelve { ok, reason, tree }. */
function recoverDeveloper(state) {
  const gone = state.tree;
  const before = typeof state.tree_before === 'string' ? state.tree_before : null;
  if (!before || !realDir(before) || !fs.existsSync(path.join(before, 'scripts', 'setup', 'harness.js'))) {
    return { ok: false, reason: `modo desarrollador y el árbol ${gone} desapareció; no hay tree_before al que volver — corré harness.js install desde un clon` };
  }
  const canonical = path.join(before, 'scripts', 'lib', 'canonical-path.js');
  if (!fs.existsSync(canonical)) return { ok: false, reason: `modo desarrollador y el árbol ${gone} desapareció; ${canonical} no existe para re-apuntar el enlace` };
  const lock = acquireLock();
  if (!lock.ok) return { ok: false, reason: `modo desarrollador y el árbol ${gone} desapareció; no vuelvo a managed ahora: ${lock.reason}` };
  try {
    const r = spawnSync(process.execPath, [canonical, '--ensure-link', '--clone', before, '--link', before], { windowsHide: true, encoding: 'utf8', env: process.env, timeout: 30000 });
    if (r.status !== 0) return { ok: false, reason: `modo desarrollador y el árbol ${gone} desapareció; no pude re-apuntar el enlace a ${before}: ${(r.stdout || '') + (r.stderr || '')}`.trim() };
    const fresh = readState() || state;   // releído adentro del candado
    fresh.mode = 'managed';
    fresh.tree = before;
    fresh.tree_before = null;
    // la fuente harness vuelve al árbol también (como `link --managed`): si quedara apuntando al clon borrado, update la
    // daría por «origin cambiado» en cada arranque y la máquina no se actualizaría nunca más
    if (Array.isArray(fresh.sources)) for (const s of fresh.sources) if (s && s.name === 'harness') s.dir = before;
    fresh.notice = `el árbol del modo desarrollador (${gone}) desapareció: el arranque volvió solo a managed sobre ${before} y re-apuntó el enlace. Si querés seguir en modo desarrollador: harness.js link --local <clon>`;
    writeStateAtomic(fresh);
    log(`developer → managed: el árbol ${gone} desapareció; enlace re-apuntado a ${before}`);
    return { ok: true, tree: before };
  } catch (e) {
    return { ok: false, reason: `modo desarrollador y el árbol ${gone} desapareció; no pude escribir el estado: ${e.message}` };
  } finally { releaseLock(lock); }
}

/**
 * `rollback` y `uninstall` corren el PROGRAMA de la copia fija (`program/harness.js` y `program/harness/*.js`, la última
 * versión que pasó la comprobación de salud): son los que tienen que andar con el árbol
 * roto (una actualización que no arranca) o sin árbol (el dev borró el clon). Sin esa copia (una máquina anterior a
 * ella), el `harness.js` del árbol. Devuelve el exit code, o null si no hay copia del programa.
 */
const PROGRAM = path.join(HARNESS_DIR, 'program', 'harness.js');
const FROM_FIXED_COPY = new Set(['rollback', 'uninstall']);
function runFixedProgram(args) {
  if (!FROM_FIXED_COPY.has(args[0]) || !fs.existsSync(PROGRAM)) return null;
  const r = spawnSync(process.execPath, [PROGRAM, ...args], { windowsHide: true, stdio: 'inherit', env: process.env });
  if (r.error) return fail(1, `no pude lanzar la copia fija ${PROGRAM}: ${r.error.message}`);
  if (r.status === null) return fail(1, `${PROGRAM} murió por señal ${r.signal}`);
  if (r.status !== 0) log(`copia fija: harness.js ${args.join(' ')} salió ${r.status}`);
  return r.status;
}

/**
 * La versión bajada: un cambio de versión cortado a mitad (entre los dos `rename`) se
 * repara desde su diario (`~/.tycon/swap.json`) ANTES de resolver el lugar —sin reparar, el lugar no resuelve—. Lo
 * hace `release.js` de la copia fija del programa; sin esa copia no hay nada que reparar.
 * En la forma con enlaces (Windows) el diario es `~/.tycon/link-swap.json`: un corte puede dejar `harness`
 * sin enlace, y sin repararlo el lugar tampoco resuelve.
 * Con el candado del arnés: quien lo tiene es un cambio de versión EN CURSO, y el diario es suyo. Sin el candado, esta
 * reparación movía `incoming/` o volvía los enlaces a la versión de antes en medio del cambio, y la actualización
 * terminaba trabada o con la versión sana anotada como fallida (T-1535). Tomado, no se repara: un cambio cortado lo
 * repara el arranque siguiente (el dueño muerto deja el candado huérfano, y acquireLock lo pisa).
 */
function repairRelease() {
  const own = process.env.TYCON_HOME && path.isAbsolute(process.env.TYCON_HOME) ? process.env.TYCON_HOME : path.join(HOME, '.tycon');
  const journal = ['swap.json', 'link-swap.json'].map((n) => path.join(own, n)).find((f) => fs.existsSync(f));
  if (!journal) return;
  const release = path.join(HARNESS_DIR, 'program', 'harness', 'release.js');
  if (!fs.existsSync(release)) { log(`hay un cambio de versión a medias (${journal}) y la copia fija no trae release.js para repararlo`); return; }
  const lock = acquireLock();
  if (!lock.ok) { log(`hay un cambio de versión a medias (${journal}) y no lo reparo ahora: ${lock.reason}; si se cortó, lo repara el arranque siguiente`); return; }
  try {
    const r = require(release).repair({ home: HOME, env: process.env }, { log: (l) => log(l) });
    if (!r.repaired) log(`el cambio de versión a medias no se pudo reparar: ${r.lines.join(' · ')}`);
  } catch (e) { log(`la reparación del cambio de versión falló: ${e.message}`); } finally { releaseLock(lock); }
}

/**
 * El Node con que se lanza harness.js: el propio del arnés, `<casa>/node/current`, sólo si
 * `--version` contesta `v<n>` con n ≥ 20 en menos de 5 s; si no (no está, no arranca, se cuelga), el que corre esta copia. Un `current` roto nunca hace caer la línea al respaldo, que volvería atrás una versión sana. La ruta es la
 * regla de scripts/setup/harness/tycon-home.js#harnessNode ESCRITA acá (esta copia no depende del árbol; copia
 * declarada en scripts/tests/fixtures/harness-node-copies.json). TYCON_HARNESS_NODE=0 lo apaga.
 */
function harnessNodeOr(fallback) {
  if (process.env.TYCON_HARNESS_NODE === '0') return fallback;
  const bin = process.platform === 'win32' ? path.join(OWN_HOME, 'node', 'current', 'node.exe') : path.join(OWN_HOME, 'node', 'current', 'bin', 'node');
  if (!fs.existsSync(bin)) return fallback;
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const m = /^v(\d+)\./.exec(String(r.stdout || '').trim());
  if (r.error || r.status !== 0 || !m || Number(m[1]) < NODE_FLOOR) { log(`el Node del arnés (${bin}) no contesta bien: lanzo harness.js con ${fallback}`); return fallback; }
  return bin;
}

function main(argv) {
  repairRelease();
  const fixed = runFixedProgram(argv);
  if (fixed !== null) return fixed;
  const state = readState();
  if (state && state.mode === 'developer' && typeof state.tree === 'string' && !fs.existsSync(path.join(state.tree, 'scripts', 'setup', 'harness.js'))) {
    const r = recoverDeveloper(state);
    if (!r.ok) return fail(1, r.reason);
  }
  // primero el lugar, después el nombre viejo: el primero que resuelve a un árbol con el programa
  const named = [LINK, LEGACY_LINK].map(realDir).filter(Boolean);
  let tree = named.find((d) => fs.existsSync(path.join(d, 'scripts', 'setup', 'harness.js'))) || named[0] || null;
  // una máquina que NO enchufa a Claude Code corre el árbol de su estado ANTES que lo que haya en la carpeta de
  // Claude Code: un clon viejo que quedó ahí no es el programa de esta máquina
  if (state && Array.isArray(state.tools) && !state.tools.includes('claude') && typeof state.tree === 'string') {
    const own = realDir(state.tree);
    if (own && fs.existsSync(path.join(own, 'scripts', 'setup', 'harness.js'))) tree = own;
  }
  // una versión bajada en una máquina SIN Claude Code no tiene el lugar (es un enlace en la carpeta
  // de Claude Code): su árbol es el que nombra el estado, la casa propia del arnés
  if (!tree && state && Array.isArray(state.sources) && state.sources.some((s) => s && s.kind === 'release') && typeof state.tree === 'string') {
    const own = realDir(state.tree);
    if (own && fs.existsSync(path.join(own, 'scripts', 'setup', 'harness.js'))) tree = own;
  }
  if (!tree) {
    const legacyThere = (() => { try { fs.lstatSync(LEGACY_LINK); return true; } catch (_) { return false; } })();
    if (!LINK) return fail(1, 'no sé dónde está el lugar del arnés (sin tycon-home.js en la copia del programa, sin places.json y fuera del estado de siempre) y el estado no nombra un árbol: corre el respaldo en shell');
    return fail(1, `el lugar ${LINK} no resuelve (colgado o ausente)${legacyThere ? `, ni el nombre viejo ${LEGACY_LINK}` : ''}: corre el respaldo en shell`);
  }
  const harness = path.join(tree, 'scripts', 'setup', 'harness.js');
  if (!fs.existsSync(harness)) return fail(1, `no existe ${harness}: corre el respaldo en shell`);
  const args = argv.length ? argv : ['startup'];
  const r = spawnSync(harnessNodeOr(process.execPath), [harness, ...args], { windowsHide: true, stdio: 'inherit', env: process.env });
  if (r.error) return fail(1, `no pude lanzar ${harness}: ${r.error.message}`);
  if (r.status === null) return fail(1, `${harness} murió por señal ${r.signal}`);
  if (r.status !== 0) log(`harness.js ${args.join(' ')} salió ${r.status}${args[0] === 'startup' ? ': corre el respaldo en shell' : ''}`);
  return r.status;
}

if (require.main === module) {
  let code;
  try { code = main(process.argv.slice(2)); } catch (e) { code = fail(1, `error inesperado: ${e && e.message}`); }
  process.exitCode = code;
}

module.exports = { main, recoverDeveloper, NODE_FLOOR, acquireLock, releaseLock, lockMkdir, orphanReason, STALE_MS, HARD_STALE_MS, BOOT_MARGIN_MS };
