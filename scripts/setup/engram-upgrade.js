#!/usr/bin/env node
/**
 * engram-upgrade.js — cambia engram de versión en esta máquina sin perder memoria, y vuelve atrás si hace falta.
 *
 * Qué hace, en este orden (para en el primer problema, antes de tocar nada que no se pueda volver):
 *   1. Mira que se pueda: engram y `sqlite3` instalados, la base en su lugar, ningún proceso de engram andando (una
 *      sesión de Claude Code o de Codex abierta tiene el suyo; con `--stop-server` los cierra). En Windows, sqlite3
 *      también se busca fuera del PATH de este proceso: en el PATH del usuario y de la máquina del registro y en las
 *      carpetas de winget (un proceso abierto antes de instalarlo no lo ve).
 *   2. Cuenta la memoria: observaciones vivas, sesiones y proyectos.
 *   3. Dice qué parte ya está a salvo en los `.engram/` de los repos y qué parte vive sólo en esta máquina.
 *   4. Respalda en `<carpeta del estado>/engram-backups/<fecha>-<versión>/`, donde ninguna actualización de engram,
 *      de Homebrew ni de Claude Code escribe: la base (con `.backup` de sqlite3, la forma segura aunque haya diario),
 *      el ejecutable, el plugin de Claude Code y la sección de Codex. Comprueba la copia: si no da los mismos números o
 *      no pasa el chequeo de integridad, no instala.
 *   5. Instala EL NÚMERO EXACTO, según cómo está instalado hoy: Homebrew, `go install` o el archivo publicado (con su
 *      huella de `checksums.txt`). A Homebrew se le pregunta antes qué número trae su fórmula: si no es el pedido, o pide
 *      `brew trust`, no se fuerza y se pasa al archivo publicado en `~/.local/bin` (que tiene que ganar en el PATH).
 *   6. Abre la base con la versión nueva (ahí se migra) y vuelve a contar. Si cualquiera de los tres números baja,
 *      lo dice en rojo, sale 3 y muestra cómo volver.
 *
 * Por qué. La memoria que no está en ningún repo vive sólo en la base de cada máquina: si una actualización la rompe,
 * no hay de dónde sacarla. La regla del equipo es que no se pierde nada en ninguna máquina, y que nadie dependa de
 * acordarse del respaldo: lo hace este guion. El chequeo del arranque (check-engram-version.sh y .ps1) no lo corre: al
 * arrancar una sesión su servidor de engram está levantando y no se migra la base con alguien escribiéndola. Lo corre
 * solo el cierre de una sesión (scripts/hooks/engram-auto-upgrade.js), de fondo, cuando no queda ningún proceso de engram;
 * el arranque da este comando para hacerlo antes.
 *
 * Uso (corre igual en Mac, Linux y Windows):
 *   node scripts/setup/engram-upgrade.js --to 3.7.0            actualiza (sin --to: el número de `engram-version`)
 *   node scripts/setup/engram-upgrade.js --status              sólo mira: cuenta, qué está a salvo, qué haría
 *   node scripts/setup/engram-upgrade.js --restore [carpeta]   vuelve al respaldo. Sin carpeta, el último, y sólo si es el de la
 *                                                              actualización que dejó la versión instalada y la base no
 *                                                              tiene memoria que él no tenga (si no, se niega y da la carpeta)
 *   node scripts/setup/engram-upgrade.js --acknowledge                 da por revisada la alarma de una actualización que
 *                                                              perdió memoria (ver abajo)
 *   --stop-server   cierra los procesos de engram que encuentre (las sesiones que los usan pierden la memoria hasta
 *                   reiniciarlas)
 * La alarma. Queda `engram-upgrade-alarm.json` en la carpeta del estado desde que se respalda hasta el ✓: si la ejecución
 * se corta, queda puesta. También si la memoria contada baja, la versión nueva no puede abrir la base, después de migrar
 * no se puede contar, aparecen procesos de engram mientras instala, o un ⛔ deja el ejecutable cambiado. El chequeo del
 * arranque (check-engram-version) la muestra en CADA sesión, y este guion no actualiza nada mientras esté, hasta que se
 * vuelve con --restore o una persona que la revisó la da por revisada con --acknowledge. Si después de un --acknowledge
 * la cuenta quedó sin hacer, la próxima ejecución la termina contra el respaldo en vez de decir «✓ ya está». La excepción:
 * la alarma de una ejecución que se cortó antes de cambiar nada (sin candado vivo, el mismo ejecutable con su número) la
 * saca la ejecución siguiente sola, y --restore dice que no hay nada que volver. --status nunca la saca: sólo mira.
 * Salida: 0 bien · 1 no se pudo (no se perdió nada; dice dónde quedó, y si el ejecutable cambió, deja la alarma) ·
 *         2 opción mal escrita, configuración rota, o
 *         --restore que se niega porque perdería algo de vista (da el comando con la carpeta, para pedirlo a conciencia) ·
 *         3 la memoria contada después es MENOS que antes, o después de migrar no se pudo contar (queda la alarma).
 * Windows: los casos de la prueba corren en Mac y Linux; en Windows se mide en el laboratorio (no en cada cambio).
 *
 * Se lanza desde cualquier carpeta: engram corre siempre desde una carpeta vacía propia (desde una con varios repos
 * adentro, como la personal, engram 3 no sabe de qué proyecto es y no abre la base).
 * Con engram apagado en el arnés (integrations.engram) no actualiza ni mira: si engram está instalado, lo dice y da el
 * comando con TYCON_ENGRAM=1 (sale 1; con --status, 0). --restore y --acknowledge corren igual.
 *
 * Variables: ENGRAM_DATA_DIR (la carpeta de la base, como la lee engram) · TYCON_ENGRAM_RELEASES_URL (de dónde se bajan
 * los archivos publicados; para un espejo o para las pruebas: la huella se lee del mismo lugar, así que sólo se acepta
 * https, o http a esta misma máquina).
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const DATA_DIR = (process.env.ENGRAM_DATA_DIR || '').trim() || path.join(HOME, '.engram');
const DB = path.join(DATA_DIR, 'engram.db');
// Dónde vive engram: el paquete de Go que declara check-engram-version.sh (`GOPKG="<host>/<dueño>/engram/cmd/engram"`),
// que es el lugar donde el arnés lo nombra. De ahí salen el paquete para `go install` y la página de las versiones
// publicadas: la dirección no se escribe dos veces. Sin esa línea, el guion no sabe de dónde bajar y lo dice.
const GO_REPO = (() => {
  try {
    const m = /^GOPKG="([^"]+)\/cmd\/engram"$/m.exec(fs.readFileSync(path.join(__dirname, 'check-engram-version.sh'), 'utf8'));
    return m ? m[1] : null;
  } catch (_) { return null; }
})();
const RELEASES = (process.env.TYCON_ENGRAM_RELEASES_URL || (GO_REPO ? `https://${GO_REPO}/releases/download` : '')).replace(/\/+$/, '');
const BREW_FORMULA = 'gentleman-programming/tap/engram';

// la carpeta del estado la sabe tycon-home.js; copiado suelto, sin ella, la casa propia del arnés
const STATE = (() => {
  const lib = path.join(__dirname, 'harness', 'tycon-home.js');
  return fs.existsSync(lib) ? require(lib).stateDir(HOME) : path.join(HOME, '.tycon', 'state');
})();
const BACKUPS = path.join(STATE, 'engram-backups');
const ALARM = path.join(STATE, 'engram-upgrade-alarm.json');

class Stop extends Error { constructor(msg, code) { super(msg); this.code = code || 1; } }
const say = (s) => console.log(s);

// ── opciones ──────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { to: null, status: false, restore: false, restoreDir: null, stopServer: false, ack: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--to') {
      const v = argv[++i];
      if (!v || !/^\d+\.\d+\.\d+$/.test(v)) throw new Stop(`--to necesita un número como 3.7.0 (vino: ${v || 'nada'})`, 2);
      o.to = v;
    } else if (a === '--status' || a === '--dry-run') o.status = true;
    else if (a === '--restore') {
      o.restore = true;
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) o.restoreDir = argv[++i];
    } else if (a === '--stop-server') o.stopServer = true;
    else if (a === '--acknowledge') o.ack = true;
    else throw new Stop(`opción que no conozco: ${a} (ver la cabecera de este guion)`, 2);
  }
  if (o.restore && (o.status || o.to)) throw new Stop('--restore no va con --status ni con --to', 2);
  if (o.ack && (o.restore || o.status || o.to)) throw new Stop('--acknowledge va solo', 2);
  return o;
}

// ── utilidades ────────────────────────────────────────────────────────────────────────────────
function run(cmd, args, opts = {}) {
  // en Windows un .cmd (claude.cmd) no se lanza sin shell; los argumentos que se le pasan son palabras fijas, sin
  // espacios ni datos de afuera, y van en la misma línea (pasarlos aparte con shell es una forma que Node desaconseja)
  // sin el tope de fábrica de 1 MB de salida: la lista de huellas de una base grande lo pasa
  const opciones = { encoding: 'utf8', windowsHide: true, timeout: opts.timeout || 120000, env: opts.env || process.env, cwd: opts.cwd, maxBuffer: 1024 * 1024 * 1024 };
  const r = IS_WIN && /\.(cmd|bat)$/i.test(cmd)
    ? spawnSync(`"${cmd}" ${args.join(' ')}`, { ...opciones, shell: true, windowsHide: true })
    : spawnSync(cmd, args, { ...opciones, windowsHide: true });
  return { status: r.error ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}
function which(name) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, name + ext.toLowerCase());
      try { if (fs.statSync(p).isFile()) return p; } catch (_) { /* no está acá */ }
    }
  }
  return null;
}

// ── sqlite3 ───────────────────────────────────────────────────────────────────────────────────
// En Windows, winget deja sqlite3 en su carpeta de paquetes (o un enlace en Links) y suma esa carpeta sólo al PATH del
// usuario, que vive en el registro: un proceso abierto antes de instalarlo (VS Code, y los ganchos que lanza Claude Code
// desde ahí) no lo ve hasta reiniciarse. Por eso, si el PATH de este proceso no trae uno que arranque, se busca también en
// el PATH del usuario y de la máquina leídos del registro y en las carpetas de winget. Sólo sirve un binario que arranca
// (`-version` sale 0 y dice un número): un archivo con ese nombre que no corre para este usuario es como ninguno.

/** Las carpetas de varias líneas de PATH (una por línea, separadas por «;»). */
function parsePathLines(out) {
  return String(out || '').split(/\r?\n/).flatMap((l) => l.split(';')).map((d) => d.trim()).filter(Boolean);
}
/** Las carpetas de la línea `Path` de la salida de `reg query <clave> /v Path`, tal cual (sin expandir). */
function parseRegPath(out) {
  const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im.exec(String(out || ''));
  return m ? m[1].split(';').map((d) => d.trim()).filter(Boolean) : [];
}
/**
 * El PATH del usuario y el de la máquina, como los guarda el registro: lo que verá un proceso abierto ahora, o null si
 * no se pudo leer (el de la máquina nunca está vacío). Los lee el PowerShell de Windows y los escribe en UTF-8: `reg
 * query` sale en la página de códigos de la consola, y una carpeta con tilde no se leería. Si PowerShell no puede (una
 * máquina que lo restringe, un tope vencido), `reg query`: las carpetas sin tildes se leen igual. Los dos por su ruta
 * completa: lanzado por nombre, Windows mira antes la carpeta actual. `runFn` se pasa en las pruebas.
 */
function registryPathDirs({ runFn = run, systemRoot = process.env.SystemRoot || 'C:\\Windows' } = {}) {
  const ps = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const leer = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path', 'User'); [Environment]::GetEnvironmentVariable('Path', 'Machine')";
  const r = runFn(ps, ['-NoProfile', '-NonInteractive', '-Command', leer], { timeout: 30000 });
  const dirs = r.status === 0 ? parsePathLines(r.stdout) : [];
  if (dirs.length) return dirs;
  const reg = path.join(systemRoot, 'System32', 'reg.exe');
  const claves = ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'];
  const porReg = [];
  for (const k of claves) {
    const q = runFn(reg, ['query', k, '/v', 'Path'], { timeout: 10000 });
    if (q.status === 0) porReg.push(...parseRegPath(q.stdout));
  }
  return porReg.length ? porReg : null;
}
/** `%VARIABLE%` con su valor (sin mirar mayúsculas, como Windows); la que no existe queda escrita. */
function expandVars(s, env) {
  return s.replace(/%([^%;]+)%/g, (todo, n) => {
    const k = Object.keys(env).find((x) => x.toLowerCase() === n.toLowerCase());
    return k !== undefined && env[k] ? env[k] : todo;
  });
}
const listDir = (d) => { try { return fs.readdirSync(d); } catch (_) { return []; } };
/** ¿Arranca? `-version` sale 0 y empieza con un número. */
function sqliteWorks(bin) {
  try { if (!fs.statSync(bin).isFile()) return false; } catch (_) { return false; }
  const r = run(bin, ['-version'], { timeout: 15000 });
  return r.status === 0 && /^\s*\d+\.\d+/.test(r.stdout);
}
/**
 * Donde puede estar sqlite3 en Windows fuera del PATH de este proceso, en el orden en que se prueba: `{ bin, registry }`
 * (registry: su carpeta está en el PATH del registro, y una ventana abierta después lo ve).
 */
function sqliteCandidates(env, regDirs) {
  const exe = 'sqlite3.exe';
  const out = [];
  const add = (dir, registry = false) => {
    const d = expandVars(String(dir || '').trim().replace(/^"(.*)"$/, '$1'), env);
    if (d && !d.includes('%')) out.push({ bin: path.join(d, exe), registry });
  };
  for (const d of regDirs) add(d, true);
  const paquetes = (raiz) => {
    const pk = path.join(raiz, 'WinGet', 'Packages');
    for (const n of listDir(pk).filter((x) => /^SQLite\.SQLite_/i.test(x)).sort()) {
      add(path.join(pk, n));
      for (const sub of listDir(path.join(pk, n)).sort()) add(path.join(pk, n, sub));
    }
  };
  if (env.LOCALAPPDATA) { add(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')); paquetes(path.join(env.LOCALAPPDATA, 'Microsoft')); }
  for (const pf of [env.ProgramFiles, env['ProgramFiles(x86)']]) if (pf) { add(path.join(pf, 'WinGet', 'Links')); paquetes(pf); }
  const vistas = new Set();
  return out.filter((c) => { const k = c.bin.toLowerCase(); if (vistas.has(k)) return false; vistas.add(k); return true; });
}
/**
 * El sqlite3 que usa este guion: `{ bin, outside, registry }` (outside: lo encontró fuera del PATH de este proceso;
 * registry: su carpeta está en el PATH del registro, o null si no se lo pudo leer), o null. Fuera de Windows, sólo el del PATH. Las opciones reemplazan
 * en las pruebas lo que toca la máquina.
 */
function findSqlite({ isWin = IS_WIN, env = process.env, whichFn = which, regDirs = registryPathDirs, works = sqliteWorks } = {}) {
  // en Windows sólo el .exe: un sqlite3.cmd del PATH se lanzaría por la consola, que parte el SQL en los espacios y toma
  // «>» y «|» como redirecciones
  const enPath = whichFn(isWin ? 'sqlite3.exe' : 'sqlite3');
  if (enPath && works(enPath)) return { bin: enPath, outside: false, registry: true };
  if (!isWin) return null;
  let reg = null;
  try { reg = regDirs(); } catch (_) { /* sin registro: quedan las carpetas de winget */ }
  for (const c of sqliteCandidates(env, reg || [])) if (works(c.bin)) return { bin: c.bin, outside: true, registry: reg ? c.registry : null };
  return null;
}
let sqliteFound;
/** El de findSqlite, buscado una vez por ejecución; la primera vez que sale de afuera, lo dice. */
function sqliteBin() {
  if (sqliteFound === undefined) {
    sqliteFound = findSqlite();
    if (sqliteFound && sqliteFound.outside) {
      const r = sqliteFound.registry;
      say(r === true
        ? `   ℹ uso sqlite3 de ${sqliteFound.bin}, que no está en el PATH de este proceso (está en el PATH del usuario o de la máquina: las ventanas abiertas antes, como VS Code, lo ven al reiniciarse).`
        : r === false
          ? `   ⚠ uso sqlite3 de ${sqliteFound.bin}, que no está en ningún PATH (ni el de este proceso ni el del usuario): reiniciar no alcanza, y los chequeos de la memoria no lo ven. scripts/setup/ensure-sqlite3.ps1 dice cómo sumar la carpeta.`
          : `   ℹ uso sqlite3 de ${sqliteFound.bin}, que no está en el PATH de este proceso (no pude leer el PATH del usuario: si después de reiniciar VS Code sigue sin verlo, scripts/setup/ensure-sqlite3.ps1 dice cómo sumar la carpeta).`);
    }
  }
  return sqliteFound ? sqliteFound.bin : null;
}
const SQLITE_MISSING = 'falta sqlite3';
const sqliteHint = IS_WIN
  ? 'Windows: lo busqué en el PATH, en el PATH del usuario y de la máquina y en las carpetas de winget; instalalo con scripts/setup/ensure-sqlite3.ps1'
  : 'Mac: viene con el sistema · Linux: sudo apt install -y sqlite3';

// engram mira la carpeta desde donde se lo llama para saber de qué proyecto es: lanzado desde una carpeta con varios
// repos adentro (la carpeta personal), engram 3 contesta «ambiguous project» y no abre la base. Por eso toda llamada a
// engram corre desde una carpeta vacía propia, nunca desde la de quien lanza el guion. Se borra al salir.
let neutral = null;
function neutralDir() {
  if (!neutral) {
    neutral = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-upgrade-cwd-'));
    process.on('exit', () => { try { fs.rmSync(neutral, { recursive: true, force: true }); } catch (_) { /* se limpia sola con el temporal */ } });
  }
  return neutral;
}
const runEngram = (bin, args, opts = {}) => run(bin, args, { ...opts, cwd: neutralDir() });
const semver = (t) => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(t || ''); return m ? m.slice(1).map(Number) : null; };
const cmpVer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
const fmt = (v) => v.join('.');
function engramVersion(bin) {
  // stdout trae `engram X.Y.Z`; el aviso de versión nueva va por stderr y trae otro número
  const r = runEngram(bin, ['version'], { timeout: 20000 });
  return semver(r.stdout);
}
function pinVersion() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, 'engram-version'), 'utf8').split('\n')) {
      const l = line.split('#')[0].trim();
      if (l) return semver(l);
    }
  } catch (_) { /* sin archivo */ }
  return null;
}
// una ruta con sus enlaces resueltos (si no existe, tal cual): /tmp y /private/tmp, o un prefijo de Homebrew enlazado,
// son el mismo lugar
const realPath = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
// ¿son el mismo archivo? Resuelve los enlaces de la carpeta (el archivo puede no existir) y en Windows no mira mayúsculas
function samePath(a, b) {
  const norm = (p) => { const x = path.join(realPath(path.dirname(path.resolve(p))), path.basename(p)); return IS_WIN ? x.toLowerCase() : x; };
  return norm(a) === norm(b);
}
// el tar de Windows (bsdtar) abre el .zip; el de Git Bash, que puede ganar en el PATH, no
const TAR = IS_WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');

// ── la base ───────────────────────────────────────────────────────────────────────────────────
// Leer sin escribir. engram deja su base en modo WAL (el diario aparte, `-wal` y `-shm`): una copia hecha con `.backup`
// hereda el modo y nace sin esos archivos, y el sqlite3 de macOS no la abre con `-readonly`. Sin `-wal` al lado (una
// copia, o la base con engram cerrado) se abre como inmutable, que no necesita el diario ni deja archivos; con `-wal`,
// nunca: no leería lo que está en el diario.
function readTarget(db) {
  if (fs.existsSync(`${db}-wal`)) return db;
  let p = path.resolve(db).split(path.sep).join('/');
  if (/^[A-Za-z]:/.test(p)) p = `/${p}`;
  return `file:${p.replace(/%/g, '%25').replace(/\?/g, '%3f').replace(/#/g, '%23')}?immutable=1`;
}
function sqlite(db, sql, { readonly = true } = {}) {
  const bin = sqliteBin();
  if (!bin) throw new Stop(`${SQLITE_MISSING}: no pude leer ${db}. ${sqliteHint}`);
  const r = run(bin, readonly ? ['-readonly', readTarget(db), sql] : [db, sql], { timeout: 300000 });
  if (r.error && r.error.code === 'ENOBUFS') throw new Stop(`la salida de sqlite3 sobre ${db} pasó el tope de este guion: no pude leerla entera`);
  if (r.status !== 0) throw new Stop(`sqlite3 no pudo leer ${db}: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return r.stdout;
}
// La misma consulta en la versión vieja y en la nueva: las columnas existen igual en las dos (1.20 y 3.7).
function counts(db) {
  const out = sqlite(db, "SELECT (SELECT count(*) FROM observations WHERE deleted_at IS NULL) || '|' || (SELECT count(*) FROM sessions) || '|' || (SELECT count(DISTINCT project) FROM observations WHERE deleted_at IS NULL) || '|' || (SELECT count(*) FROM user_prompts);").trim();
  const [obs, sesiones, proyectos, pedidos] = out.split('|').map(Number);
  if (![obs, sesiones, proyectos, pedidos].every(Number.isFinite)) throw new Stop(`no entendí lo que contó sqlite3: «${out}»`);
  return { observaciones: obs, sesiones, proyectos, pedidos };
}
const showCounts = (c) => `${c.observaciones} memorias vivas, ${c.sesiones} sesiones, ${c.proyectos} proyectos, ${c.pedidos} pedidos guardados`;
// Los totales pueden coincidir con memoria perdida (se suman filas por un lado y se pierden por otro): además se exige
// que cada huella viva de antes siga viva después.
// Una base del paquete viejo de Homebrew no tiene la columna de la huella: entre ésa y otra se compara por el número de
// fila (id), que la migración conserva.
const hasSyncId = (db) => sqlite(db, "SELECT count(*) FROM pragma_table_info('observations') WHERE name='sync_id';").trim() === '1';
function liveKeys(db, key) {
  const sql = key === 'sync_id' ? 'SELECT sync_id FROM observations WHERE deleted_at IS NULL AND sync_id IS NOT NULL;' : 'SELECT id FROM observations WHERE deleted_at IS NULL;';
  return new Set(sqlite(db, sql).split('\n').map((l) => l.trim()).filter(Boolean));
}
function missingIds(beforeDb, afterDb) {
  const key = hasSyncId(beforeDb) && hasSyncId(afterDb) ? 'sync_id' : 'id';
  const despues = liveKeys(afterDb, key);
  return [...liveKeys(beforeDb, key)].filter((id) => !despues.has(id)).map((id) => (key === 'id' ? `fila ${id}` : id));
}
function dropped(before, after) {
  return Object.keys(before).filter((k) => after[k] < before[k]).map((k) => `${k}: ${before[k]} → ${after[k]}`);
}

// Qué está a salvo: las memorias cuya huella (sync_id) aparece en un paquete de `.engram/chunks/` de algún repo. Lo
// demás vive sólo en esta base. Los repos los encuentra la auditoría del arnés; sin ella o sin raíz, «no medido».
function safety(db) {
  let audit = null;
  try { audit = require(path.join(ROOT, 'scripts', 'lib', 'harness-audit.js')); } catch (_) { /* copia suelta */ }
  if (!audit || typeof audit.scanEngramRepos !== 'function') return { error: 'sin la auditoría del arnés al lado: no medido' };
  const scan = audit.scanEngramRepos();
  if (scan.error && !scan.pinned.length && !scan.unpinned.length) return { error: scan.error };
  const enRepos = new Set();
  const vistos = new Set();
  let paquetes = 0;
  for (const fila of scan.pinned.concat(scan.unpinned)) {
    const d = path.join(fila.dir, '.engram', 'chunks');
    let real; try { real = fs.realpathSync(d); } catch (_) { continue; }
    if (vistos.has(real)) continue;
    vistos.add(real);
    for (const f of fs.readdirSync(real)) {
      if (!f.endsWith('.jsonl.gz')) continue;
      let txt; try { txt = zlib.gunzipSync(fs.readFileSync(path.join(real, f))).toString('utf8'); } catch (_) { continue; }
      paquetes++;
      for (const linea of txt.split('\n')) {
        if (!linea.trim()) continue;
        let o; try { o = JSON.parse(linea); } catch (_) { continue; }
        for (const x of (o.observations || [])) if (x && x.sync_id) enRepos.add(x.sync_id);
      }
    }
  }
  const filas = sqlite(db, "SELECT ifnull(sync_id,'') || '|' || ifnull(project,'') FROM observations WHERE deleted_at IS NULL;").split('\n').filter(Boolean);
  let aSalvo = 0; const soloAca = new Map();
  for (const l of filas) {
    const i = l.indexOf('|'); const sid = l.slice(0, i); const proyecto = l.slice(i + 1) || '(sin proyecto)';
    if (sid && enRepos.has(sid)) aSalvo++;
    else soloAca.set(proyecto, (soloAca.get(proyecto) || 0) + 1);
  }
  const total = filas.length;
  return { total, aSalvo, soloAca: total - aSalvo, porProyecto: [...soloAca.entries()].sort((a, b) => b[1] - a[1]), repos: vistos.size, paquetes, aviso: scan.error || null };
}
function showSafety(s) {
  if (s.error) { say(`   qué está a salvo: NO MEDIDO (${s.error}). El respaldo local cubre todo igual.`); return; }
  say(`   a salvo en los .engram/ de ${s.repos} repo(s): ${s.aSalvo} de ${s.total} (viajan cuando se commitea y se empuja)`);
  say(`   sólo en esta máquina: ${s.soloAca} — esto lo protege únicamente el respaldo`);
  for (const [p, n] of s.porProyecto.slice(0, 5)) say(`      · ${p}: ${n}`);
  if (s.porProyecto.length > 5) say(`      · y ${s.porProyecto.length - 5} proyecto(s) más`);
  if (s.aviso) say(`   (${s.aviso})`);
}

// ── procesos ──────────────────────────────────────────────────────────────────────────────────
// Sólo el número de proceso y el nombre del ejecutable: nunca la línea de comando, que puede traer credenciales.
function engramProcesses() {
  if (IS_WIN) {
    const r = run('tasklist', ['/FI', 'IMAGENAME eq engram.exe', '/FO', 'CSV', '/NH']);
    if (r.status !== 0) return null;
    return r.stdout.split('\n').map((l) => /^"engram\.exe","(\d+)"/i.exec(l.trim())).filter(Boolean).map((m) => Number(m[1]));
  }
  const r = run('ps', ['-A', '-o', 'pid=', '-o', 'comm=']);
  if (r.status !== 0) return null;
  return r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(.+?)\s*$/.exec(l)).filter((m) => m && path.basename(m[2]) === 'engram')
    .map((m) => Number(m[1])).filter((pid) => pid !== process.pid);
}
function stopProcesses(pids) {
  for (const pid of pids) {
    if (IS_WIN) run('taskkill', ['/PID', String(pid), '/F']);
    else { try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ya no está */ } }
  }
  const hasta = Date.now() + 8000;
  while (Date.now() < hasta) {
    const vivos = engramProcesses();
    if (vivos && vivos.length === 0) return;
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},200)'], { windowsHide: true });
  }
  if (!IS_WIN) for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
}
function ensureNoProcesses(opts) {
  const pids = engramProcesses();
  if (pids === null) throw new Stop('no pude ver qué procesos andan (ps / tasklist): sin eso no sé si alguien está escribiendo en la base. No toqué nada.');
  if (!pids.length) return;
  if (!opts.stopServer) {
    throw new Stop(`hay ${pids.length} proceso(s) de engram andando (las sesiones de Claude Code o de Codex abiertas tienen el suyo). `
      + 'Cerrá las sesiones y volvé a correrlo (lo corre la persona, en una terminal). --stop-server los cierra a la fuerza: corta la memoria de '
      + 'todas las sesiones abiertas, así que no lo usa un agente desde una sesión. No toqué nada.');
  }
  say(`   cerrando ${pids.length} proceso(s) de engram…`);
  stopProcesses(pids);
  const quedan = engramProcesses();
  if (quedan && quedan.length) throw new Stop(`quedaron ${quedan.length} proceso(s) de engram que no pude cerrar. No toqué nada.`);
}

// ── cómo está instalado ───────────────────────────────────────────────────────────────────────
// Homebrew de la fórmula (Cellar), el paquete viejo de Homebrew (cask, abandonado y sin versiones nuevas), Go o el archivo publicado.
// El ejecutable y los prefijos se comparan con los enlaces resueltos: un prefijo enlazado no esconde a Homebrew.
function detectMethod(bin) {
  const real = realPath(bin);
  const brew = which('brew');
  if (brew) {
    const pre = run(brew, ['--prefix'], { timeout: 30000 }).stdout.trim();
    if (pre) {
      const raiz = realPath(pre);
      if (real.startsWith(path.join(raiz, 'Cellar') + path.sep)) return { method: 'brew', real, brew };
      if (real.startsWith(path.join(raiz, 'Caskroom') + path.sep)) return { method: 'cask', real, brew };
    }
  }
  const go = which('go');
  if (go) {
    const gp = run(go, ['env', 'GOPATH'], { timeout: 30000 }).stdout.trim();
    if (gp && samePath(real, path.join(gp, 'bin', 'engram' + EXE))) return { method: 'go', real, go };
  }
  return { method: 'archivo', real };
}
function assetName(version) {
  const sys = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[process.platform];
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  if (!sys || !arch) throw new Stop(`engram no publica un archivo para ${process.platform}/${process.arch}`);
  return `engram_${version}_${sys}_${arch}.${IS_WIN ? 'zip' : 'tar.gz'}`;
}

async function fetchBuffer(url) {
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) {
    throw new Stop(`no bajo nada de ${url}: sólo https (o http a esta misma máquina, para las pruebas)`);
  }
  let r;
  try { r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) }); } catch (e) { throw new Stop(`no pude bajar ${url}: ${e.message}`); }
  if (!r.ok) throw new Stop(`no pude bajar ${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
// Baja el archivo publicado del número exacto, comprueba su huella y deja el ejecutable en `destDir`.
async function installFromArchive(version, destDir) {
  if (!RELEASES) throw new Stop('no sé de dónde bajar engram: falta la línea GOPKG de check-engram-version.sh al lado de este guion');
  const name = assetName(version);
  const base = `${RELEASES}/v${version}`;
  const sums = (await fetchBuffer(`${base}/checksums.txt`)).toString('utf8');
  const linea = sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === name || p[1] === `*${name}`);
  if (!linea || !/^[0-9a-f]{64}$/i.test(linea[0])) throw new Stop(`checksums.txt de la ${version} no trae la huella de ${name}: no instalo algo que no puedo comprobar`);
  const buf = await fetchBuffer(`${base}/${name}`);
  const huella = crypto.createHash('sha256').update(buf).digest('hex');
  if (huella.toLowerCase() !== linea[0].toLowerCase()) throw new Stop(`la huella de ${name} no coincide con checksums.txt: no lo instalo (bajado: ${huella})`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-upgrade-'));
  try {
    const arch = path.join(tmp, name);
    fs.writeFileSync(arch, buf);
    const x = run(TAR, [IS_WIN ? '-xf' : '-xzf', arch, '-C', tmp]);
    if (x.status !== 0) throw new Stop(`no pude abrir ${name}: ${(x.stderr || '').trim()}`);
    const nuevo = path.join(tmp, 'engram' + EXE);
    if (!fs.existsSync(nuevo)) throw new Stop(`${name} no trae el ejecutable engram${EXE}`);
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, 'engram' + EXE);
    replaceFile(nuevo, dest);
    return dest;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function install(version, how) {
  const v = semver(version);
  if (how.method === 'go') {
    if (!GO_REPO) throw new Stop('no sé qué paquete de Go instalar: falta la línea GOPKG de check-engram-version.sh al lado de este guion');
    const mod = v[0] >= 2 ? `${GO_REPO}/v${v[0]}` : GO_REPO;   // con versión mayor 2 o más, el paquete lleva /v2, /v3…
    say(`   go install ${mod}/cmd/engram@v${version}`);
    const r = run(how.go, ['install', `${mod}/cmd/engram@v${version}`], { timeout: 600000 });
    if (r.status !== 0) throw new Stop(`go install falló: ${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ')}`);
    return how.real;
  }
  if (how.method === 'brew' || how.method === 'cask') {
    // Homebrew pone siempre la última de su fórmula, que casi nunca es la del equipo: se mira qué número trae ANTES de
    // `brew upgrade`, y sólo se actualiza por Homebrew si es el pedido. Si no, ni se toca: va el archivo publicado. El
    // paquete viejo (cask) no sube nunca de versión: va directo al archivo publicado, sin instalar la última.
    let motivo;
    if (how.method === 'cask') motivo = 'engram viene del paquete viejo de Homebrew (cask), que no se actualiza';
    else {
      say('   brew update (tarda un par de minutos)…');
      run(how.brew, ['update'], { timeout: 600000 });
      const trae = brewStable(how.brew);
      if (trae === version) {
        say('   brew upgrade…');
        const r = run(how.brew, ['upgrade', BREW_FORMULA], { timeout: 600000 });
        const texto = `${r.stdout}\n${r.stderr}`;
        const viaBrew = which('engram');
        const quedo = viaBrew ? engramVersion(viaBrew) : null;
        // vale el número que quedó, no el código de salida: brew puede fallar en un paso posterior a instalar
        if (quedo && fmt(quedo) === version) return viaBrew;
        if (quedo && fmt(quedo) !== how.from) {
          throw new Stop(`brew upgrade dejó la ${fmt(quedo)} y no la ${version}: no sigo.`);
        }
        motivo = /untrusted|brew trust/i.test(texto) ? 'Homebrew pide `brew trust` (no se autoriza)' : `brew upgrade falló: ${texto.trim().split('\n').slice(-1)[0]}`;
      } else motivo = trae ? `Homebrew trae la ${trae}, no la ${version}` : 'Homebrew no dice qué versión trae su fórmula';
    }
    const local = path.join(HOME, '.local', 'bin');
    // el plugin y las sesiones llaman a `engram` por el PATH: si ~/.local/bin no gana, sacar el de Homebrew las deja sin
    // engram, y dejarlo las deja con otra versión sobre la base migrada. Se frena antes de instalar nada.
    if (!localWins(local)) {
      throw new Stop(`${motivo}, y para usar el archivo publicado ${local} tiene que estar en el PATH antes que Homebrew. `
        + 'Agregá  export PATH="$HOME/.local/bin:$PATH"  al final de tu ~/.zshrc (o ~/.bashrc), abrí otra terminal y volvé a correrlo. '
        + 'No se instaló nada.');
    }
    say(`   ${motivo}: paso al archivo publicado en ${local}`);
    // primero el nuevo y comprobado; recién después se saca el de Homebrew: si algo falla en el medio, la máquina
    // nunca queda sin engram
    const dest = await installFromArchive(version, local);
    const v2 = engramVersion(dest);
    if (!v2 || fmt(v2) !== version) throw new Stop(`el archivo publicado quedó en ${dest} pero dice ${v2 ? fmt(v2) : 'nada'}: no saco el de Homebrew`);
    run(how.brew, how.method === 'cask' ? ['uninstall', '--cask', 'engram'] : ['uninstall', BREW_FORMULA], { timeout: 300000 });
    return dest;
  }
  return installFromArchive(version, path.dirname(how.real));
}

// La versión estable que trae la fórmula de Homebrew (sin instalar nada), o null si no se puede saber.
function brewStable(brew) {
  const r = run(brew, ['info', '--json=v2', BREW_FORMULA], { timeout: 120000 });
  if (r.status !== 0) return null;
  try { const v = JSON.parse(r.stdout).formulae[0].versions.stable; return /^\d+\.\d+\.\d+$/.test(v) ? v : null; } catch (_) { return null; }
}
// ¿`dir` gana en el PATH sobre el engram que se encuentra hoy (el de Homebrew)?
function localWins(dir) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.resolve(d));
  const iLocal = dirs.indexOf(path.resolve(dir));
  const otro = which('engram');
  const iOtro = otro && path.resolve(path.dirname(otro)) !== path.resolve(dir) ? dirs.indexOf(path.resolve(path.dirname(otro))) : -1;
  return iLocal >= 0 && (iOtro < 0 || iLocal < iOtro);
}

// Pone `src` en `dest` de un solo paso: se copia al lado y se renombra encima (en Windows, rename reemplaza si nadie lo
// tiene abierto, y ya se comprobó que no hay procesos de engram). Nunca hay un momento sin ejecutable en `dest`.
function replaceFile(src, dest) {
  const tmp = `${dest}.nuevo-${process.pid}`;
  fs.copyFileSync(src, tmp);
  if (!IS_WIN) fs.chmodSync(tmp, 0o755);
  try { fs.renameSync(tmp, dest); } catch (e) { fs.rmSync(tmp, { force: true }); throw new Stop(`no pude poner ${dest} (${e.code || e.message}): quedó el que estaba`); }
}

// ── el respaldo ───────────────────────────────────────────────────────────────────────────────
function backup(from, how, before) {
  const dir = path.join(BACKUPS, `${stamp()}-${fmt(from)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const meta = { creado: new Date().toISOString(), desde: fmt(from), metodo: how.method, ejecutable: how.real, base: DB, conteo_antes: before, plugin: false, codex: false };
  if (before) {
    // entre comillas simples el shell de sqlite3 toma la ruta tal cual; entre dobles leería «\\» como escape y una ruta de
    // Windows (C:\\Users\\…) caería en otro lado
    if (dir.includes("'")) throw new Stop(`la ruta del respaldo (${dir}) trae un apóstrofo: sqlite3 no la toma. No toqué nada.`);
    const copia = path.join(dir, 'engram.db');
    sqlite(DB, `.backup '${copia}'`, { readonly: false });
    if (!fs.existsSync(copia)) throw new Stop(`sqlite3 dijo que respaldó, pero ${copia} no está. No instalé nada.`);
    const integ = sqlite(copia, 'PRAGMA integrity_check;').trim();
    if (integ !== 'ok') throw new Stop(`la copia de la base no pasa el chequeo de integridad (${integ.split('\n')[0]}). No instalé nada; la copia quedó en ${dir}`);
    const enCopia = counts(copia);
    if (dropped(before, enCopia).length || dropped(enCopia, before).length) throw new Stop(`la copia no da los mismos números que la base (${showCounts(enCopia)} contra ${showCounts(before)}). No instalé nada.`);
  }
  fs.copyFileSync(how.real, path.join(dir, 'engram' + EXE));
  if (!IS_WIN) fs.chmodSync(path.join(dir, 'engram' + EXE), 0o755);
  const cache = path.join(HOME, '.claude', 'plugins', 'cache', 'engram');
  const instalados = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
  if (fs.existsSync(cache)) { fs.cpSync(cache, path.join(dir, 'claude-plugin', 'cache-engram'), { recursive: true }); meta.plugin = true; }
  if (fs.existsSync(instalados)) { fs.mkdirSync(path.join(dir, 'claude-plugin'), { recursive: true }); fs.copyFileSync(instalados, path.join(dir, 'claude-plugin', 'installed_plugins.json')); meta.plugin = true; }
  // el registro de los servidores MCP de Claude Code: `engram setup claude-code` le suma uno, y la vuelta atrás tiene que
  // saber si estaba antes
  // saber si estaba: sólo eso. El archivo entero trae los demás servidores, con sus credenciales, y no va al respaldo.
  const claudeJson = path.join(HOME, '.claude.json');
  if (fs.existsSync(claudeJson)) {
    try { meta.mcp_engram_estaba = Boolean((JSON.parse(fs.readFileSync(claudeJson, 'utf8')).mcpServers || {}).engram); } catch (_) { meta.mcp_engram_estaba = null; }
  } else meta.mcp_engram_estaba = false;
  // de Codex, sólo la sección de engram (el resto del archivo puede traer credenciales de otros servidores)
  const codex = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'config.toml');
  if (fs.existsSync(codex)) {
    const seccion = codexEngramSection(fs.readFileSync(codex, 'utf8'));
    if (seccion) { fs.writeFileSync(path.join(dir, 'codex-engram.toml'), seccion, { mode: 0o600 }); meta.codex = true; }
  }
  writeMeta(dir, meta);
  return { dir, meta };
}
// Las tablas `[mcp_servers.engram]` y `[mcp_servers.engram.<algo>]` de un config.toml de Codex, tal cual.
function codexEngramSection(txt) {
  const out = []; let dentro = false;
  for (const linea of txt.split('\n')) {
    const h = /^\s*\[\[?\s*([^\]]+?)\s*\]/.exec(linea);
    if (h) dentro = /^mcp_servers\.("engram"|engram)(\.|$)/.test(h[1]);
    if (dentro) out.push(linea);
  }
  return out.length ? out.join('\n').trimEnd() + '\n' : '';
}
// Cada respaldo guarda la base entera y nada los poda: con tres o más, se dice cuántos hay y cuánto ocupan.
function countBackups() {
  let dirs = [];
  try { dirs = fs.readdirSync(BACKUPS).filter((d) => fs.existsSync(path.join(BACKUPS, d, 'backup.json'))); } catch (_) { return; }
  if (dirs.length < 3) return;
  let bytes = 0;
  const sumar = (p) => { let st; try { st = fs.lstatSync(p); } catch (_) { return; } if (st.isDirectory()) for (const f of fs.readdirSync(p)) sumar(path.join(p, f)); else bytes += st.size; };
  for (const d of dirs) sumar(path.join(BACKUPS, d));
  // uno que pasó por una vuelta atrás guarda en replaced-* la base apartada: puede ser la única copia de lo guardado
  // después de actualizar
  const conApartada = dirs.filter((d) => { try { return fs.readdirSync(path.join(BACKUPS, d)).some((f) => f.startsWith('replaced-')); } catch (_) { return false; } });
  say(`   ℹ hay ${dirs.length} respaldos en ${BACKUPS} (${Math.round(bytes / 1048576)} MB): los que ya no hagan falta se borran a mano; el más nuevo, nunca`
    + (conApartada.length ? `. ${conApartada.length} de ellos guardan una base apartada por una vuelta atrás (replaced-*): ésos no se borran sin mirar` : ''));
}
function writeMeta(dir, meta) { fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 }); }

// ── los tres comandos ─────────────────────────────────────────────────────────────────────────
function preconditions() {
  const bin = which('engram');
  if (!bin) throw new Stop('engram no está instalado (o no está en el PATH): no hay nada que actualizar.');
  if (!sqliteBin()) throw new Stop(`${SQLITE_MISSING}: sin él no puedo respaldar la base ni contar la memoria, y sin contar no sé si se perdió algo. No toqué nada. ${sqliteHint}`);
  const from = engramVersion(bin);
  if (!from) throw new Stop(`no pude leer la versión de ${bin}`);
  return { bin, from, hayBase: fs.existsSync(DB) };
}

async function upgrade(opts) {
  // una actualización anterior quedó sin terminar o perdió memoria: ni «✓ ya está» ni otra actualización encima. Se mira
  // antes que nada: también sin engram en el PATH (el antivirus que borra el ejecutable recién puesto)
  if (fs.existsSync(ALARM) && cutBeforeChange({ escribir: !opts.status })) {
    if (opts.status) say('   la ejecución anterior se cortó antes de cambiar nada: al correrlo sin --status, sigue sola');
    else {
      say('   la ejecución anterior se cortó antes de cambiar nada (el ejecutable y la base son los de antes): sigo');
      fs.rmSync(ALARM, { force: true });
    }
  }
  if (fs.existsSync(ALARM) && !(opts.status && cutBeforeChange({ escribir: false }))) {
    let a = {}; try { a = JSON.parse(fs.readFileSync(ALARM, 'utf8')); } catch (_) { /* se dice igual */ }
    say(`🛑 esta máquina tiene la alarma de una actualización anterior: ${a.motivo || ALARM}`);
    say(`   Para volver: ${a.respaldo ? `node "${__filename}" --restore "${a.respaldo}"` : a.volver || '(ver la alarma)'}`);
    say(`   Si una persona ya la revisó y no se perdió nada: node "${__filename}" --acknowledge`);
    return 3;
  }
  const { bin, from, hayBase } = preconditions();
  const target = opts.to ? semver(opts.to) : pinVersion();
  if (!target) throw new Stop('no sé a qué versión ir: pasá --to X.Y.Z o poné el número en engram-version', 2);
  say(`engram ${fmt(from)} → ${fmt(target)}  (${bin})`);
  const how = detectMethod(bin);
  say(`   instalado con: ${how.method}`);
  // se cuenta con los procesos cerrados: con uno andando, la cuenta de antes podría no ser la que se respalda
  if (!opts.status && cmpVer(from, target) < 0) ensureNoProcesses(opts);
  const before = hayBase ? counts(DB) : null;
  say(before ? `   antes: ${showCounts(before)}` : `   sin base en ${DB}: no hay memoria que perder`);
  if (before) { let sf; try { sf = safety(DB); } catch (e) { sf = { error: e.message }; } showSafety(sf); }
  if (cmpVer(from, target) === 0) {
    // ya está en ese número, pero la actualización que lo puso quizá no llegó a contar (se cortó, o su alarma se dio
    // por revisada): entonces se termina, contra su respaldo
    const pend = before ? pendingCount(target) : null;
    if (!pend) { say(`✓ ya está en la ${fmt(target)}: no hay nada que hacer`); return 0; }
    if (opts.status) { say(`🛑 la actualización a la ${fmt(target)} no terminó de contar (respaldo: ${pend.dir}): corrélo sin --status para terminarla`); return 3; }
    say(`   la actualización a la ${fmt(target)} no terminó de contar: la termino contra el respaldo ${pend.dir}`);
    ensureNoProcesses(opts);
    pend.meta.hasta = fmt(target); pend.meta.instalado = bin;
    writeMeta(pend.dir, pend.meta);
    return finishCount(pend.dir, pend.meta, pend.meta.conteo_antes, bin, target);
  }
  if (cmpVer(from, target) > 0) throw new Stop(`la versión instalada (${fmt(from)}) es más nueva que la pedida: para bajar se usa --restore con su respaldo, no una instalación`);
  if (opts.status) { say(`   haría: respaldo en ${BACKUPS}/, instalar la ${fmt(target)} con ${how.method}, contar de nuevo`); return 0; }

  how.from = fmt(from);
  const { dir, meta } = backup(from, how, before);
  say(`   respaldo: ${dir}`);
  countBackups();
  // desde acá hasta el ✓ la máquina no está terminada: si la ejecución se corta (Ctrl-C, la terminal que se cierra), la
  // alarma queda y el arranque la muestra. Se saca en el ✓ y cuando no cambió nada.
  meta.intento = fmt(target);
  writeMeta(dir, meta);
  writeAlarm(dir, `la actualización a la ${fmt(target)} no terminó (se cortó, o falló antes de contar)`, 'instalando');
  let nuevo;
  try { nuevo = await install(fmt(target), how); } catch (e) {
    // la vuelta atrás sólo si el ejecutable cambió: si no, no hay nada que volver y --restore no hace falta
    const ahora = which('engram');
    const vAhora = ahora ? engramVersion(ahora) : null;
    const cambio = !vAhora || cmpVer(vAhora, from) !== 0 || !fs.existsSync(how.real);
    if (cambio) writeAlarm(dir, `la instalación no terminó (${e.message.split('\n')[0]}) y el ejecutable quedó cambiado; la base no se abrió con otra versión`);
    else { fs.rmSync(ALARM, { force: true }); delete meta.intento; writeMeta(dir, meta); }
    throw new Stop(`${e.message}\n   La base no se abrió con otra versión. `
      + (cambio ? `El ejecutable cambió: para volver, node "${__filename}" --restore "${dir}"` : `No cambió nada (sigue la ${fmt(from)}). El respaldo quedó en ${dir}`), e instanceof Stop ? e.code : 1);
  }
  const quedo = engramVersion(nuevo);
  if (!quedo || cmpVer(quedo, target) !== 0) {
    writeAlarm(dir, `después de instalar, ${nuevo} dice ${quedo ? fmt(quedo) : 'nada'} y no la ${fmt(target)}; la base no se abrió con esa versión`);
    throw new Stop(`después de instalar, ${nuevo} dice ${quedo ? fmt(quedo) : 'nada'} y no la ${fmt(target)}. La base no se abrió con esa versión. El ejecutable cambió: para volver, node "${__filename}" --restore "${dir}"`);
  }
  const enPath = which('engram');
  if (!enPath || realPath(enPath) !== realPath(nuevo)) say(`   ⚠ el engram que encuentra el PATH (${enPath || 'ninguno'}) no es el instalado (${nuevo}): poné ${path.dirname(nuevo)} primero en el PATH`);
  meta.hasta = fmt(target); meta.instalado = nuevo;
  writeMeta(dir, meta);
  return finishCount(dir, meta, before, nuevo, target);
}

// ¿La alarma es la de una ejecución que se cortó antes de cambiar nada? Su respaldo no llegó a instalar (sin `hasta`) y el
// engram del PATH es el mismo ejecutable de antes, con su número: no hay nada que volver ni que contar. Devuelve el
// respaldo (y le saca el intento, para que no quede como cuenta pendiente), o null.
function cutBeforeChange({ escribir = true } = {}) {
  let a, meta;
  try { a = JSON.parse(fs.readFileSync(ALARM, 'utf8')); } catch (_) { return null; }
  if (!a || a.fase !== 'instalando' || !a.respaldo) return null;
  // si el candado es de otro proceso vivo, esa ejecución no se cortó: está instalando
  try {
    const pid = Number(fs.readFileSync(path.join(BACKUPS, '.lock'), 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) { process.kill(pid, 0); return null; }
  } catch (_) { /* sin candado, o de un proceso que ya no está */ }
  try { meta = JSON.parse(fs.readFileSync(path.join(a.respaldo, 'backup.json'), 'utf8')); } catch (_) { return null; }
  if (meta.hasta || !meta.desde || !meta.ejecutable) return null;
  const bin = which('engram');
  const v = bin ? engramVersion(bin) : null;
  if (!v || fmt(v) !== meta.desde || realPath(bin) !== realPath(meta.ejecutable)) return null;
  if (escribir) { delete meta.intento; writeMeta(a.respaldo, meta); }
  return { dir: a.respaldo, meta };
}

// El último respaldo de esta base que llevó (o intentó llevar) a `target` y no llegó a contar después: el de una
// actualización cortada o con su alarma dada por revisada. null si no hay.
function pendingCount(target) {
  const dir = latestBackup();
  if (!dir) return null;
  let meta; try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')); } catch (_) { return null; }
  if (!meta.conteo_antes || meta.conteo_despues || meta.vuelto_atras || !meta.base || !samePath(meta.base, DB)) return null;
  return (meta.hasta || meta.intento) === fmt(target) && fs.existsSync(path.join(dir, 'engram.db')) ? { dir, meta } : null;
}

// Abre la base con la versión nueva (ahí la migra), cuenta contra lo de antes y termina en ✓ o en 🛑.
function finishCount(dir, meta, before, nuevo, target) {
  if (before) {
    // con Homebrew pasan minutos desde el respaldo: si en el medio se abrió una sesión, su engram puede estar escribiendo
    // o migrando la base. No se abre con la versión nueva.
    const vivos = engramProcesses();
    if (vivos === null || vivos.length) {
      writeMeta(dir, meta);
      return alarm(dir, `aparecieron procesos de engram mientras se instalaba (${vivos === null ? 'no pude verlos' : vivos.length}): la base no se abrió con la versión nueva, pero una sesión abierta puede migrarla sin contar`);
    }
    // la versión nueva abre la base (ahí la migra) y se cuenta con la misma consulta de antes
    const abre = runEngram(nuevo, ['stats'], { timeout: 300000 });
    if (abre.status !== 0) {
      meta.error_al_abrir = (abre.stderr || abre.stdout).trim().split('\n').slice(-3).join(' ');
      writeMeta(dir, meta);
      return alarm(dir, `la versión nueva no pudo abrir la base: ${meta.error_al_abrir}`);
    }
    let after, faltan;
    try { after = counts(DB); faltan = missingIds(path.join(dir, 'engram.db'), DB); } catch (e) {
      meta.error_al_contar = e.message;
      writeMeta(dir, meta);
      return alarm(dir, `no se pudo contar después de migrar (${e.message.split('\n')[0]})`);
    }
    meta.conteo_despues = after;
    meta.huellas_que_faltan = faltan.length;
    writeMeta(dir, meta);
    say(`   después: ${showCounts(after)}`);
    const bajo = dropped(before, after);
    if (faltan.length) bajo.push(`${faltan.length} memoria(s) del respaldo ya no están vivas (${faltan.slice(0, 3).join(', ')}${faltan.length > 3 ? '…' : ''})`);
    if (bajo.length) return alarm(dir, `BAJÓ LA MEMORIA CONTADA (${bajo.join(' · ')})`);
  }
  const doc = runEngram(nuevo, ['doctor'], { timeout: 120000 });
  if (doc.stdout.trim()) say('   engram doctor:\n' + doc.stdout.trim().split('\n').slice(-6).map((l) => '     ' + l).join('\n'));
  fs.rmSync(ALARM, { force: true });
  say(before ? `✓ engram ${fmt(target)} instalado, con la memoria contada completa. Respaldo: ${dir}`
    : `✓ engram ${fmt(target)} instalado. No había base: no había memoria que contar. Respaldo (el ejecutable): ${dir}`);
  // engram conectado a Claude Code (jq y `engram setup claude-code`, con un claude que arranque: también el de la extensión
  // de VS Code). Lo hace ensure-engram-claude.js, que no pregunta nada; si no puede, dice el paso exacto
  const conectar = path.join(__dirname, 'ensure-engram-claude.js');
  let conectado = null;
  // con una casa que no es la de la persona (un laboratorio, las pruebas) no se corre: se dice el paso
  if (fs.existsSync(conectar)) {
    try { const EC = require(conectar); if (EC.isRealHome(HOME)) conectado = EC.ensure({ home: HOME, stateDir: STATE, log: (m) => say(`   ${m}`), warn: (m) => say(`   ${m}`) }).state; } catch (e) { say(`   ⚠ no pude conectar engram a Claude Code (${String(e && e.message).split('\n')[0]}): node "${conectar}"`); }
  }
  if (conectado === null || conectado === 'off') say('   Reiniciá las sesiones de Codex para que tomen la versión nueva; para Claude Code, en una terminal: engram setup claude-code (necesita jq).');
  else if (conectado === 'no-claude-plugged') say('   Reiniciá las sesiones de Codex para que tomen la versión nueva.');
  else say('   Reiniciá las sesiones de Claude Code y de Codex para que tomen la versión nueva.');
  return 0;
}

// Deja la alarma que el arranque muestra en cada sesión, y el aviso de ahora.
function writeAlarm(dir, motivo, fase) {
  const volver = `node "${__filename}" --restore "${dir}"`;
  try {
    fs.mkdirSync(STATE, { recursive: true });
    fs.writeFileSync(ALARM, JSON.stringify({ fecha: new Date().toISOString(), respaldo: dir, motivo, volver, ...(fase ? { fase } : {}) }, null, 2) + '\n');
  } catch (_) { /* la alarma no frena el aviso de ahora */ }
  return volver;
}
function alarm(dir, motivo) {
  const volver = writeAlarm(dir, motivo);
  say(`🛑 ${motivo}. Esta máquina NO está terminada: no la uses con engram hasta revisarlo.`);
  say(`   Para volver: ${volver}`);
  return 3;
}

// Un candado: dos ejecuciones a la vez podrían respaldar una base que la otra ya migró.
function lock() {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const f = path.join(BACKUPS, '.lock');
  for (let intento = 0; intento < 2; intento++) {
    try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return () => fs.rmSync(f, { force: true }); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(f, 'utf8').trim());
      // vacío (disco lleno al escribirlo) o con basura: no es de nadie; process.kill(0) miraría a este mismo grupo
      let vivo = false; if (Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (_) { /* ya no está */ } }
      if (vivo) throw new Stop(`este guion ya se está ejecutando en otra terminal (proceso ${pid}). No toqué nada.`);
      fs.rmSync(f, { force: true });
    }
  }
  throw new Stop('no pude tomar el candado de los respaldos. No toqué nada.');
}

// Mueve sin depender de que origen y destino estén en el mismo disco (renombrar entre discos falla con EXDEV).
function moveAside(src, dest) {
  try { fs.renameSync(src, dest); return; } catch (e) { if (e.code !== 'EXDEV') throw e; }
  fs.cpSync(src, dest, { recursive: true });
  fs.rmSync(src, { recursive: true, force: true });
}

function latestBackup() {
  let dirs = [];
  try { dirs = fs.readdirSync(BACKUPS).filter((d) => fs.existsSync(path.join(BACKUPS, d, 'backup.json'))).sort(); } catch (_) { /* sin respaldos */ }
  return dirs.length ? path.join(BACKUPS, dirs[dirs.length - 1]) : null;
}

function restore(opts) {
  // el «Para volver» de una ejecución que se cortó antes de cambiar nada: no hay nada que volver, y volver apartaría la
  // memoria guardada desde el corte
  if (fs.existsSync(ALARM)) {
    const cortada = cutBeforeChange({ escribir: false });
    if (cortada && (!opts.restoreDir || samePath(path.join(path.resolve(opts.restoreDir), 'backup.json'), path.join(cortada.dir, 'backup.json')))) {
      cutBeforeChange();   // ahora sí: le saca el intento al respaldo
      fs.rmSync(ALARM, { force: true });
      say(`la ejecución anterior se cortó antes de cambiar nada: el ejecutable y la base son los de antes, así que no hay nada que volver. Saqué la alarma; para actualizar, corré de nuevo: node "${__filename}"`);
      return 0;
    }
  }
  const dir = opts.restoreDir ? path.resolve(opts.restoreDir) : latestBackup();
  if (!dir || !fs.existsSync(path.join(dir, 'backup.json'))) throw new Stop(`no encontré un respaldo${opts.restoreDir ? ` en ${opts.restoreDir}` : ` en ${BACKUPS}`}`);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  const conCarpeta = `node "${__filename}" --restore "${dir}"`;
  const guardada = path.join(dir, 'engram.db');
  const homebrew = meta.metodo === 'brew' || meta.metodo === 'cask';
  // un respaldo de otra base (otro ENGRAM_DATA_DIR) no se pone en ésta: mezclaría la memoria de otra carpeta
  if (meta.base && !samePath(meta.base, DB)) throw new Stop(`el respaldo ${dir} es de otra base (${meta.base}), no de ${DB}: no lo pongo acá. No toqué nada.`, 2);
  if (!sqliteBin()) throw new Stop(`${SQLITE_MISSING}: sin él no puedo comprobar que la base vuelta atrás tenga la memoria. No toqué nada. ${sqliteHint}`);
  // sin carpeta, el último respaldo sólo si es el de la actualización que dejó la versión instalada y si la base no tiene
  // nada que el respaldo no tenga: si no, volver atrás perdería algo de vista, y eso se pide a conciencia
  if (!opts.restoreDir) {
    const bin = which('engram');
    const instalada = bin ? engramVersion(bin) : null;
    if (!meta.hasta || !instalada || fmt(instalada) !== meta.hasta) {
      throw new Stop(`el último respaldo (${dir}) no es de la versión instalada (${instalada ? fmt(instalada) : 'ninguna'}; el respaldo llevó a la ${meta.hasta || 'ninguna'}). No toqué nada. Si es el que querés: ${conCarpeta}`, 2);
    }
    if (meta.conteo_antes && fs.existsSync(DB)) {
      let nuevas, ahora;
      try { nuevas = missingIds(DB, guardada); ahora = counts(DB); } catch (e) {
        throw new Stop(`no pude contar la base de ahora (${e.message.split('\n')[0]}): sin eso no sé si volver atrás perdería algo. No toqué nada. Si igual querés volver: ${conCarpeta}`, 2);
      }
      if (nuevas.length) throw new Stop(`la base de ahora tiene ${nuevas.length} memoria(s) que el respaldo no tiene: volver atrás las dejaría aparte. No toqué nada. Si igual querés volver: ${conCarpeta}`, 2);
      // también lo que no tiene huella: sesiones, pedidos guardados, memorias sin sync_id, contra lo contado al actualizar
      const ref = meta.conteo_despues || meta.conteo_antes;
      const mas = Object.keys(ref).filter((k) => ahora[k] > ref[k]).map((k) => `${k}: ${ref[k]} → ${ahora[k]}`);
      if (mas.length) throw new Stop(`la base de ahora tiene más que cuando se actualizó (${mas.join(' · ')}): volver atrás lo dejaría aparte. No toqué nada. Si igual querés volver: ${conCarpeta}`, 2);
    }
    if (!meta.conteo_antes && fs.existsSync(DB)) {
      throw new Stop(`al actualizar no había base, y la de ahora la creó la versión nueva: volver atrás la dejaría aparte. No toqué nada. Si igual querés volver: ${conCarpeta}`, 2);
    }
  }
  // de Homebrew, el viejo vuelve a ~/.local/bin: si ahí no gana en el PATH, la base no se toca (quedaría la versión de
  // Homebrew sobre la base del respaldo, o la máquina sin engram)
  if (homebrew && !localWins(path.join(HOME, '.local', 'bin'))) {
    throw new Stop(`${path.join(HOME, '.local', 'bin')} no está en el PATH antes que Homebrew, y ahí vuelve el engram del respaldo. No toqué nada. `
      + 'Agregá  export PATH="$HOME/.local/bin:$PATH"  al final de tu ~/.zshrc (o ~/.bashrc), abrí otra terminal y corré de nuevo: '
      + conCarpeta);
  }
  // el ejecutable del respaldo y su lugar, ANTES de tocar la base: si no se pueden poner, la base no cambia
  const viejo = path.join(dir, 'engram' + EXE);
  const destino = homebrew ? path.join(HOME, '.local', 'bin', 'engram' + EXE) : meta.ejecutable;
  const reponer = `Para seguir: bajá engram ${meta.desde} de su archivo publicado (${RELEASES || 'las versiones publicadas de engram'}/v${meta.desde}/, comprobado con su checksums.txt), poné su ejecutable en ${viejo} y corré de nuevo: ${conCarpeta}`;
  if (!fs.existsSync(viejo)) throw new Stop(`el respaldo ${dir} no trae el ejecutable (engram${EXE}): no toqué nada. ${reponer}`);
  const vViejo = engramVersion(viejo);
  if (!vViejo || fmt(vViejo) !== meta.desde) throw new Stop(`el ejecutable del respaldo dice ${vViejo ? fmt(vViejo) : 'nada'} y no la ${meta.desde} (¿el antivirus lo tocó?): no toqué nada. ${reponer}`);
  try { fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.accessSync(path.dirname(destino), fs.constants.W_OK); } catch (e) {
    throw new Stop(`no puedo escribir en ${path.dirname(destino)}, donde vuelve el ejecutable (${e.code || e.message}): no toqué nada.`);
  }
  say(`volviendo al respaldo ${dir} (engram ${meta.desde})`);
  ensureNoProcesses(opts);
  const aparte = path.join(dir, `replaced-${stamp()}`);
  // lo que se apartó de la base activa, y si la del respaldo ya está puesta: para devolverla si el ejecutable falla
  const apartados = [];
  let puesta = false;

  // la base primero: si algo falla después, queda la versión nueva con la base vieja (que vuelve a migrar), nunca la
  // vieja con la base migrada. La actual queda aparte y nunca se borra. La del respaldo se copia al lado y se comprueba
  // (integridad y los números que anotó el respaldo) ANTES de apartar la activa: si no sirve, la activa sigue en su lugar.
  if (meta.conteo_antes) {
    if (!fs.existsSync(guardada)) throw new Stop(`el respaldo ${dir} no trae la base (engram.db): no toqué nada.`);
    fs.mkdirSync(path.dirname(DB), { recursive: true });
    const lista = `${DB}.restore-${process.pid}`;
    const descartar = () => fs.rmSync(lista, { force: true });
    try { fs.copyFileSync(guardada, lista); } catch (e) {
      descartar();
      throw new Stop(`no pude copiar la base del respaldo al lado de la activa (${e.code || e.message}; ¿falta lugar en el disco?). No toqué nada.`);
    }
    let enLista;
    try {
      const integ = sqlite(lista, 'PRAGMA integrity_check;').trim();
      if (integ !== 'ok') throw new Error(`no pasa el chequeo de integridad (${integ.split('\n')[0]})`);
      enLista = counts(lista);
    } catch (e) { descartar(); throw new Stop(`la base del respaldo no sirve: ${e.message}. No toqué nada.`); }
    if (dropped(meta.conteo_antes, enLista).length || dropped(enLista, meta.conteo_antes).length) {
      descartar();
      throw new Stop(`la base del respaldo no da los números que anotó al respaldar (${showCounts(enLista)} contra ${showCounts(meta.conteo_antes)}). No toqué nada.`);
    }
    fs.mkdirSync(aparte, { recursive: true });
    try {
      for (const suf of ['', '-wal', '-shm']) if (fs.existsSync(DB + suf)) { moveAside(DB + suf, path.join(aparte, 'engram.db' + suf)); apartados.push(suf); }
      fs.renameSync(lista, DB);
      puesta = true;
    } catch (e) {
      const sinVolver = [];
      for (const suf of apartados) { try { moveAside(path.join(aparte, 'engram.db' + suf), DB + suf); } catch (_) { sinVolver.push('engram.db' + suf); } }
      descartar();
      if (!sinVolver.length) {
        try { fs.rmdirSync(aparte); } catch (_) { /* no estaba vacía: queda */ }
        throw new Stop(`no pude poner la base del respaldo (${e.code || e.message}): la de antes volvió a su lugar. No cambió nada.`);
      }
      throw new Stop(`no pude poner la base del respaldo (${e.code || e.message}), y tampoco devolver la de antes: quedó en ${aparte} (${sinVolver.join(', ')}). `
        + `${path.dirname(DB)} quedó sin base: antes de abrir engram, copiá ${path.join(aparte, 'engram.db')} a ${DB}. El ejecutable no cambió.`);
    }
    say(`   base: ${showCounts(enLista)} (los del respaldo)`);
    const apartada = path.join(aparte, 'engram.db');
    if (fs.existsSync(apartada)) {
      try {
        const nuevas = missingIds(apartada, DB);
        if (nuevas.length) say(`   ⚠ la base apartada tiene ${nuevas.length} memoria(s) que el respaldo no tiene (las guardadas después del respaldo). Si ya se exportaron, vuelven con engram sync --import en su repo; si no, están en ${apartada}`);
        const enApartada = counts(apartada);
        const mas = Object.keys(enLista).filter((k) => enApartada[k] > enLista[k]).map((k) => `${k}: ${enLista[k]} → ${enApartada[k]}`);
        if (mas.length) say(`   ⚠ la base apartada tiene más que el respaldo (${mas.join(' · ')}): sesiones, pedidos o memorias guardados después del respaldo. Están en ${apartada}`);
      } catch (e) { say(`   ⚠ no pude contar lo nuevo de la base apartada (${e.message}): está en ${apartada}`); }
    }
  } else if (fs.existsSync(DB)) {
    // al respaldar no había base: la de ahora la creó la versión nueva, y la vieja no se deja encima de ella
    fs.mkdirSync(aparte, { recursive: true });
    for (const suf of ['', '-wal', '-shm']) if (fs.existsSync(DB + suf)) { moveAside(DB + suf, path.join(aparte, 'engram.db' + suf)); apartados.push(suf); }
    say(`   la base que creó la versión nueva quedó aparte, en ${path.join(aparte, 'engram.db')} (al respaldar no había base)`);
  }

  fs.mkdirSync(aparte, { recursive: true });
  // el ejecutable: a su lugar, salvo que viviera en Homebrew (que ya lo borró): ahí, a ~/.local/bin, que gana en el PATH
  // (se miró arriba, antes de tocar la base). Si no se puede poner, la base vuelve a como estaba: la versión nueva sobre
  // la base de antes de migrar la volvería a migrar sin contar.
  try {
    if (fs.existsSync(destino)) fs.copyFileSync(destino, path.join(aparte, 'engram' + EXE));
    replaceFile(viejo, destino);
  } catch (e) {
    const motivo = e instanceof Stop ? e.message : `${e.code || e.message}`;
    const sinVolver = [];
    if (puesta) fs.rmSync(DB, { force: true });   // es una copia del respaldo, que sigue en su carpeta
    for (const suf of apartados) { try { moveAside(path.join(aparte, 'engram.db' + suf), DB + suf); } catch (_) { sinVolver.push('engram.db' + suf); } }
    if (!sinVolver.length) throw new Stop(`no pude poner el ejecutable del respaldo (${motivo}): la base volvió a como estaba. No cambió nada.`);
    throw new Stop(`no pude poner el ejecutable del respaldo (${motivo}), y la base de antes no volvió a su lugar: quedó en ${aparte} (${sinVolver.join(', ')}). `
      + `Antes de abrir engram, copiá ${path.join(aparte, 'engram.db')} a ${DB}.`);
  }
  const v = engramVersion(destino);
  if (!v || fmt(v) !== meta.desde) throw new Stop(`el ejecutable del respaldo, puesto en ${destino}, dice ${v ? fmt(v) : 'nada'} y no la ${meta.desde}. La base ya es la del respaldo.`);
  say(`   ejecutable: ${destino} (${fmt(v)})`);
  // el de Homebrew (la versión nueva) se saca recién con el viejo ya en su lugar y respondiendo
  if (meta.metodo === 'brew') {
    const brew = which('brew');
    if (brew && run(brew, ['list', '--formula', 'engram']).status === 0) run(brew, ['uninstall', BREW_FORMULA], { timeout: 300000 });
  }

  // el plugin de Claude Code, y el servidor MCP `engram` sólo si lo sumó la versión nueva
  if (meta.plugin) {
    const claude = which('claude');
    let estaba = meta.mcp_engram_estaba;
    // respaldos de antes guardaban el registro entero
    if (estaba === undefined) { try { estaba = Boolean((JSON.parse(fs.readFileSync(path.join(dir, 'claude.json'), 'utf8')).mcpServers || {}).engram); } catch (_) { estaba = false; } }
    // null: no se supo si estaba; entonces no se saca
    if (claude && estaba === false) run(claude, ['mcp', 'remove', 'engram', '-s', 'user'], { timeout: 60000 });
    const cache = path.join(HOME, '.claude', 'plugins', 'cache', 'engram');
    const guardado = path.join(dir, 'claude-plugin', 'cache-engram');
    if (fs.existsSync(guardado)) {
      if (fs.existsSync(cache)) moveAside(cache, path.join(aparte, 'cache-engram'));
      fs.cpSync(guardado, cache, { recursive: true });
    }
    const inst = path.join(dir, 'claude-plugin', 'installed_plugins.json');
    const dest = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
    if (fs.existsSync(inst)) {
      if (fs.existsSync(dest)) fs.copyFileSync(dest, path.join(aparte, 'installed_plugins.json'));
      fs.writeFileSync(dest, restoreEngramPlugins(inst, dest));
    }
    say('   plugin de Claude Code: vuelto al del respaldo');
  }
  if (meta.codex) say(`   Codex: esta actualización no cambia su configuración; la sección de engram de antes está en ${path.join(dir, 'codex-engram.toml')}`);
  say(`   lo reemplazado quedó en ${aparte} (no se borró nada)`);
  fs.rmSync(ALARM, { force: true });
  meta.vuelto_atras = new Date().toISOString();
  writeMeta(dir, meta);
  say(`✓ vuelto a engram ${meta.desde}. Reiniciá las sesiones.`);
  return 0;
}

// installed_plugins.json con las entradas de engram del respaldo y las demás como están hoy: volver atrás engram no
// vuelve atrás los otros plugins. Si alguno de los dos no se entiende, el del respaldo entero, como antes.
function restoreEngramPlugins(respaldado, actual) {
  const texto = fs.readFileSync(respaldado, 'utf8');
  let viejo, hoy;
  try { viejo = JSON.parse(texto); hoy = JSON.parse(fs.readFileSync(actual, 'utf8')); } catch (_) { return texto; }
  if (!viejo || !hoy || typeof viejo.plugins !== 'object' || typeof hoy.plugins !== 'object' || !hoy.plugins) return texto;
  const esEngram = (k) => /^engram@/.test(k);
  for (const k of Object.keys(hoy.plugins)) if (esEngram(k)) delete hoy.plugins[k];
  for (const [k, val] of Object.entries(viejo.plugins || {})) if (esEngram(k)) hoy.plugins[k] = val;
  return JSON.stringify(hoy, null, 2) + '\n';
}

function integrationOff() {
  const cfg = path.join(ROOT, 'scripts', 'lib', 'tycon-config.js');
  if (!fs.existsSync(cfg)) return false;
  const r = run(process.execPath, [cfg, 'key', 'engram']);
  if (r.status === 2) throw new Stop((r.stderr || r.stdout).trim(), 2);
  return r.status === 3;
}

// Con la integración apagada no se actualiza: es la decisión de la máquina. Pero si engram está instalado o tiene su
// base, «no hay nada que actualizar» sería falso: se dice que está apagado en el arnés y el comando para hacerlo igual.
// Una actualización pedida que no se hizo sale 1; --status sólo mira y sale 0.
function offNotice(argv, opts) {
  if (!which('engram') && !fs.existsSync(DB)) {
    say('engram no está instalado en esta máquina y el arnés lo tiene apagado: no hay nada que actualizar');
    return 0;
  }
  const resto = argv.map((a) => (/^[\w.-]+$/.test(a) ? a : `"${a}"`)).join(' ');
  const cmd = IS_WIN
    ? `$env:TYCON_ENGRAM='1'; node "${__filename}"${resto ? ` ${resto}` : ''}`
    : `TYCON_ENGRAM=1 node "${__filename}"${resto ? ` ${resto}` : ''}`;
  say(`${opts.status ? '⚠' : '⛔'} engram está instalado pero el arnés lo tiene apagado en esta máquina (integrations.engram): no ${opts.status ? 'miro' : 'actualicé'} nada.`);
  say(`   Para hacerlo igual: ${cmd}`);
  return opts.status ? 0 : 1;
}

async function main(argv) {
  try {
    const opts = parseArgs(argv);
    if (!opts.restore && !opts.ack && integrationOff()) return offNotice(argv, opts);
    if (opts.ack) {
      if (!fs.existsSync(ALARM)) { say('no hay ninguna alarma de engram en esta máquina'); return 0; }
      const a = JSON.parse(fs.readFileSync(ALARM, 'utf8'));
      if (cutBeforeChange()) {
        fs.rmSync(ALARM, { force: true });
        say('alarma sacada: la ejecución se había cortado antes de cambiar nada, así que no hay nada que contar ni que volver');
        return 0;
      }
      fs.rmSync(ALARM, { force: true });
      say(`alarma dada por revisada: ${a.motivo} (respaldo: ${a.respaldo}, que queda donde está)`);
      let m = null; try { m = JSON.parse(fs.readFileSync(path.join(a.respaldo, 'backup.json'), 'utf8')); } catch (_) { /* sin respaldo legible */ }
      if (m && m.conteo_antes && !m.conteo_despues && !m.vuelto_atras && (m.hasta || m.intento)) {
        say(`   ⚠ la cuenta quedó sin hacer: antes de abrir una sesión, corré de nuevo node "${__filename}" (termina de contar contra ese respaldo)`);
      }
      return 0;
    }
    if (opts.status) return await upgrade(opts);
    const soltar = lock();
    try { return opts.restore ? restore(opts) : await upgrade(opts); } finally { soltar(); }
  } catch (e) {
    if (e instanceof Stop) { console.error(`⛔ ${e.message}`); return e.code; }
    console.error(`⛔ se cortó: ${e && e.stack || e}`);
    return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c));
// lo que usa además la actualización automática (scripts/hooks/engram-auto-upgrade.js): el mismo criterio, una sola vez
module.exports = { parseArgs, assetName, counts, dropped, safety, main, GO_REPO, RELEASES, which, engramVersion, pinVersion, engramProcesses, cmpVer, fmt,
  findSqlite, parsePathLines, parseRegPath, registryPathDirs, SQLITE_MISSING };
