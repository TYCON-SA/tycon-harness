#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * temp-sweep.js — las carpetas temporales que nadie usa se borran solas, de a poco y con la máquina prendida.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Las pruebas y las sesiones del arnés crean carpetas en la carpeta temporal del usuario, y no todas las borran. Se
 * juntan de a miles, y el sistema las vacía al arrancar la máquina: en macOS esa limpieza corre antes de mostrar el
 * escritorio y, con días de pruebas acumuladas, el ingreso tarda minutos.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Al arrancar sesión (SessionStart), como mucho una vez por día y con un tope de tiempo: mira el PRIMER NIVEL de las
 * carpetas temporales y borra las entradas que cumplen todo esto:
 *   · el nombre termina en el sufijo al azar de mkdtemp (`algo-AbC123`), en el de `mktemp -d algo.XXXXXX`
 *     (`probe.aB3dEf`, `tycon-lab.Ab12cD`: los laboratorios del pase) o es el de mktemp (`tmp.Ab3dEfGh1j`);
 *   · es una carpeta o un archivo común, y es del usuario;
 *   · ni ella ni nada de adentro cambió en el plazo (24 horas): mira la fecha de modificación y la de cambio;
 *   · no tiene sockets adentro;
 *   · ningún proceso vivo del usuario la tiene de carpeta de trabajo, ni tiene abierto algo de adentro.
 * Dice una línea si borró algo, si algo no se dejó borrar, si no pudo mirar o si el tope lo cortó. Silencio si no
 * hay nada. Si el tope lo corta, lo que quedó sigue de fondo, con el tope largo (600 s): la sesión no espera. Si la
 * continuación tampoco llega, vuelve a pasar en la próxima sesión que arranque después de una hora.
 * Un barrido a la vez: el primero toma un candado (`temp-sweep.lock`, junto al sello) y los arranques que llegan mientras
 * tanto se callan. El candado vence a los 15 minutos, por si quien lo tenía murió.
 *
 * ── LO QUE NUNCA TOCA ────────────────────────────────────────────────────────────────────────────────────────────
 *   · un nombre sin sufijo al azar. Con punto, el prefijo no lleva otro punto (`archivo.tar.Ab12cD` no), el sufijo
 *     son seis caracteres, como con guion, y salvo en `tycon-lab.` y `probe.` mezcla minúsculas y mayúsculas: una
 *     extensión de seis (`checksums.sha256`, `bundle.es2015`) no las mezcla. El sufijo tiene que mezclar al menos dos de minúsculas, mayúsculas y dígitos,
 *     con dos letras o más, y no ser una palabra con mayúscula inicial: `mi-server`, `log-261117`, `x-Backup` y
 *     `rel-v12345` también terminan en seis caracteres, y de los sufijos al azar menos de dos en cien quedan afuera.
 *     El nombre de mktemp tiene que traer las tres clases: `tmp.screenshot` y `tmp.2024backup` tienen su misma forma;
 *   · lo de otras aplicaciones y lo de las sesiones del asistente: `com.*`, `mcp-*`, `vscode*`, `claude*`, `cc-*`,
 *     `engram-*`, y todo nombre que empieza con punto. De `claude-<uid>` sólo se miran las carpetas de sesión (abajo);
 *   · un enlace simbólico del primer nivel, y lo que está del otro lado de un enlace de adentro;
 *   · una entrada que otro usuario puede alcanzar (con permisos para el grupo o para otros) si adentro tiene algo
 *     que no es del usuario o una carpeta donde otro puede escribir: ahí otro podría cambiar una carpeta por un
 *     enlace mientras se borra;
 *   · una entrada con otro disco montado adentro;
 *   · una carpeta de adentro que no se deja leer y sí atravesar: no se sabe qué tiene. A una sin permiso de paso
 *     para nadie no se entra por ruta: lo de adentro no cambió desde que quedó así, y se borra sin mirarlo;
 *   · nada, si no puede saber qué usan los procesos vivos: sin esa lista no borra, y prueba de nuevo al otro día.
 *
 * ── LAS CARPETAS DE LAS SESIONES DEL AGENTE ──────────────────────────────────────────────────────────────────────
 * Claude Code guarda lo temporal de cada sesión en `/tmp/claude-<uid>/<proyecto>/<sesión>/` (`agentTempDir`) y no lo
 * borra al cerrarla. La carpeta de una sesión se borra cuando cumple todo esto:
 *   · se llama como una sesión (un identificador al azar), y ella, la de su proyecto y la de `claude-<uid>` son
 *     carpetas del usuario donde nadie más escribe, no enlaces;
 *   · la sesión no tiene rastro de vida: ningún archivo suyo en la carpeta de sesiones de Claude Code con el proceso
 *     vivo, y ningún marcador del arnés abierto o estacionado. Claude Code borra ese archivo al cerrar la sesión, así
 *     que «sin archivo» es lo normal de una que terminó;
 *   · lo más nuevo de adentro es más viejo que `maintenance.temp_days` días (2 si el perfil no dice otra cosa);
 *   · lo mismo que en el primer nivel: sin sockets, ningún proceso vivo la usa, nadie más la alcanza;
 *   · ningún repo de git de adentro (un `.git` hasta 3 niveles abajo) tiene cambios sin commitear, commits sin subir
 *     o una rama sin remoto. Si lo tiene, queda y la línea del arranque la nombra; si no se pudo mirar, queda.
 * Si no puede leer las sesiones o los marcadores, no borra ninguna carpeta de sesión y lo dice: «no pude leer» no es
 * «sin rastro». Sin la carpeta de sesiones (una máquina sólo con Codex) tampoco. En Windows no se sabe dónde guarda
 * Claude Code lo de cada sesión: ahí esta parte no corre.
 *
 * ── LAS COPIAS DE LAS SESIONES DE FONDO ──────────────────────────────────────────────────────────────────────────
 * Las copias de repos que arma una sesión de fondo quedan en `<carpeta de Claude Code>/jobs/<id>/tmp`, en los tres sistemas,
 * y nadie las borra hasta que se cierra la sesión. De las de sesiones terminadas hace más de 48 horas (o de
 * `maintenance.temp_days`, si es más) se borra lo que ya está guardado en un servidor, archivo por archivo; lo demás
 * queda en su lugar y se nombra. Las reglas, en scripts/lib/session-copies.js.
 * Mirar cientos de copias lleva minutos: el arranque sólo pregunta si hay algo para mirar, y lo mira la continuación de
 * fondo. Lo que pasó de fondo se dice una vez, en el próximo arranque de la coordinadora (o de cualquier sesión, si no hay).
 *
 * ── DÓNDE MIRA ───────────────────────────────────────────────────────────────────────────────────────────────────
 *   · macOS: la carpeta temporal del usuario, la que da `getconf`, y `/private/tmp`;
 *   · Linux: `/tmp`;
 *   · Windows: `AppData\Local\Temp`, en la carpeta del usuario.
 * No usa la variable TMPDIR: quien lanza la sesión la puede apuntar a cualquier carpeta, y este guion borra.
 * `TYCON_TEMP_SWEEP_ROOTS` (rutas separadas como en el PATH) sólo sirve para mirar MENOS: cada ruta tiene que estar
 * dentro de una de esas carpetas (en Windows, también dentro de la que dice el sistema); otra se saltea y se dice.
 * Una carpeta donde cualquiera puede escribir y que no protege lo de cada uno (sin «sticky») tampoco se mira.
 *
 * ── CÓMO SABE QUE ALGO ESTÁ EN USO ───────────────────────────────────────────────────────────────────────────────
 *   · Linux: las carpetas de trabajo y los archivos abiertos de los procesos del usuario, de `/proc`;
 *   · macOS: lo mismo, de `lsof`;
 *   · Windows: le cambia el nombre y se lo devuelve antes de borrar. El sistema se niega si un proceso está parado
 *     en la carpeta, y entonces la deja. Un archivo de adentro abierto por otro proceso puede no frenarlo.
 * Límites conocidos: no ve los procesos de otro usuario ni los del administrador, ni la carpeta de trabajo de un
 * proceso propio que no la deja leer (los de un navegador en su encierro); y no distingue un montaje que comparte
 * disco con la carpeta temporal (un «bind» de Linux, que sólo arma el administrador).
 *
 * Mac, Linux y Windows: sólo Node; en macOS, además, `getconf` y `lsof`, que vienen con el sistema.
 *
 * Apagar: TYCON_TEMP_SWEEP=0. Sin la continuación de fondo (lo cortado espera una hora): TYCON_TEMP_SWEEP_BACKGROUND=0. Plazo en horas, de 1 para arriba: TYCON_TEMP_SWEEP_HOURS (24). Forzar la pasada de
 * hoy: --force. Probar sin borrar: --dry-run. Otro tope de tiempo, hasta 600 segundos, para una primera pasada con
 * mucho acumulado: --budget-seconds <n>. Con menos de 10 GB libres, la pasada no espera al día siguiente: vuelve a la hora. Para las pruebas, la fecha contra la que se mide el plazo:
 * TYCON_TEMP_SWEEP_NOW. Fail-open: un hook de arranque nunca frena ni tira; si no pudo barrer, lo dice.
 *
 * Uso:
 *   node scripts/hooks/temp-sweep.js                                   ← el hook de arranque
 *   node scripts/hooks/temp-sweep.js --force [--dry-run] [--json] [--budget-seconds <n>]
 *   node scripts/hooks/temp-sweep.js --copies [--json] [--budget-seconds <n>]   ← sólo lista qué se sacaría de las copias, y
 *                                                                                contra qué commit lo comprobó; nunca borra
 *
 * Casos: scripts/tests/temp-sweep.test.js y, las copias, scripts/tests/session-copies.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const STAMP_NAME = 'temp-sweep-last-run';
// el candado: una carpeta (mkdir es atómico) que toma un barrido a la vez. Vence pasado el tope más largo, por si su
// dueño murió sin soltarlo
const LOCK_NAME = 'temp-sweep.lock';
const LOCK_STALE_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const EVERY_MS = 24 * HOUR_MS;
const RETRY_MS = HOUR_MS;
const BUDGET_MS = 20 * 1000;
const MAX_BUDGET_MS = 600 * 1000;
const DEFAULT_HOURS = 24;
const LSOF_TIMEOUT_MS = 5 * 1000;
// sin `-n` y `-P`, lsof traduce cada dirección y cada puerto de red a un nombre: en una máquina con muchas conexiones
// tarda decenas de segundos (medido: 26 s contra medio segundo) y se pasa del tope, y entonces no se barre nada
const LSOF_ARGS = ['-n', '-P', '-u', String(process.getuid ? process.getuid() : ''), '-Fn'];
// el borrado de una entrada no se puede cortar: no se empieza si no queda varias veces lo que tardó en mirarse
const REMOVE_COST = 4;
const MAX_NAMES = 5;
const PROBE_SUFFIX = '.tycon-sweep';
const WIN = process.platform === 'win32';

const MKDTEMP_SUFFIX = /-([A-Za-z0-9]{6})$/;
// `mktemp -d algo.XXXXXX`: un prefijo sin puntos, un punto y seis al azar. Los laboratorios del pase (`tycon-lab.`) y los
// de los cazadores (`probe.`) con la regla de siempre; otro prefijo, además, con minúsculas y mayúsculas: una extensión
// de seis caracteres (`checksums.sha256`, `bundle.es2015`, `Dockerfile.node18`) no las mezcla
const MKTEMP_DIR_SUFFIX = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9]{6})$/;
const KNOWN_LABS = new Set(['tycon-lab', 'probe']);
const MKTEMP_NAME = /^tmp\.([A-Za-z0-9]{10})$/;
const FOREIGN = /^(\.|com\.|mcp-|vscode|claude|cc-|engram-)/i;
// la carpeta de una sesión del agente se llama como la sesión: un identificador al azar
const SESSION_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULT_DAYS = 2;
const DAY_MS = 24 * HOUR_MS;
// un `.git` hasta tres niveles abajo de la carpeta de una sesión: `scratchpad/<clon>/.git`
const GIT_DEPTH = 3;
const GIT_TIMEOUT_MS = 5 * 1000;
// con menos que esto libre, la pasada se repite cada hora
const LOW_DISK_BYTES = 10 * 1024 * 1024 * 1024;
// lo que dejó dicho la última pasada de fondo, en la carpeta del estado
const BACKGROUND_NAME = 'temp-sweep-background';
// por qué sesión sigue la próxima pasada de las copias, si la última no llegó al final
const COPIES_NAME = 'temp-sweep-copies';
// el listado a mano puede esperar más que una pasada: no tiene candado ni borra
const MAX_LIST_MS = 3600 * 1000;
const MAX_KEPT_FILES = 3;

function kinds(text) { return [/[a-z]/, /[A-Z]/, /[0-9]/].filter((re) => re.test(text)).length; }

/** ¿Los seis caracteres parecen sacados al azar, y no una palabra, una fecha o una versión? */
function mixed(suffix) {
  if (kinds(suffix) < 2) return false;
  if ((suffix.match(/[A-Za-z]/g) || []).length < 2) return false;
  return !/^[A-Z][a-z]+$/.test(suffix);
}

/** ¿El nombre es de los que arman mkdtemp o mktemp, y no es de otra aplicación? */
function looksRandom(name) {
  if (FOREIGN.test(name)) return false;
  // en diez caracteres al azar casi siempre hay minúsculas, mayúsculas y dígitos; en un nombre escrito a mano, no
  const whole = MKTEMP_NAME.exec(name);
  if (whole) return kinds(whole[1]) === 3;
  const m = MKDTEMP_SUFFIX.exec(name);
  if (m) return mixed(m[1]);
  const d = MKTEMP_DIR_SUFFIX.exec(name);
  if (!d || !mixed(d[2])) return false;
  return KNOWN_LABS.has(d[1]) || (/[a-z]/.test(d[2]) && /[A-Z]/.test(d[2]));
}

function real(p) { try { return fs.realpathSync.native(p); } catch (_) { return null; } }
function same(a, b) { return WIN ? a.toLowerCase() === b.toLowerCase() : a === b; }
function under(p, parent) { return same(p, parent) || (WIN ? p.toLowerCase().startsWith(parent.toLowerCase() + path.sep) : p.startsWith(parent + path.sep)); }

/** Las carpetas temporales de esta máquina, sin pasar por TMPDIR. */
function defaultRoots() {
  if (WIN) return [path.join(os.homedir(), 'AppData', 'Local', 'Temp')];
  if (process.platform !== 'darwin') return ['/tmp'];
  // el nombre que pide getconf empieza con el de la plataforma, en mayúsculas
  const r = spawnSync('/usr/bin/getconf', [`${process.platform.toUpperCase()}_USER_TEMP_DIR`], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
  const user = r.status === 0 ? (r.stdout || '').trim() : '';
  return [...(user ? [user] : []), '/private/tmp'];
}

/** De las rutas pedidas, las que están dentro de una carpeta temporal conocida y las que no. */
function allowedRoots(asked, known) {
  const bases = known.map(real).filter(Boolean);
  const inside = [], outside = [];
  for (const p of asked) {
    const r = real(p);
    if (r && bases.some((b) => under(r, b))) inside.push(p); else outside.push(p);
  }
  return { inside, outside };
}

/**
 * La raíz por su ruta real, con su disco, o null si no sirve: no es una carpeta, o cualquiera puede escribir en ella
 * y no protege lo de cada uno (ahí otro podría cambiar una entrada por un enlace entre que se mira y se borra). Con
 * «sticky» vale si es del usuario o del administrador: al dueño de la carpeta el «sticky» no lo frena.
 */
function usableRoot(p, uid) {
  const r = real(p);
  if (!r) return null;
  let st;
  try { st = fs.statSync(r); } catch (_) { return null; }
  if (!st.isDirectory()) return null;
  if (uid !== null) {
    const sticky = (st.mode & 0o1000) !== 0;
    if (sticky ? (st.uid !== uid && st.uid !== 0) : (st.uid !== uid || (st.mode & 0o022) !== 0)) return null;
  }
  return { path: r, dev: st.dev };
}

function fromProc(raiz = '/proc') {
  let pids;
  try { pids = fs.readdirSync(raiz).filter((n) => /^\d+$/.test(n)); } catch (_) { return null; }
  const out = new Set();
  for (const pid of pids) {
    const base = path.join(raiz, pid);
    // el de otro usuario no se deja leer, y uno que terminó ya no está: ninguno de los dos cuenta
    try { out.add(fs.readlinkSync(path.join(base, 'cwd'))); } catch (_) { continue; }
    // el ejecutable y las librerías cargadas también están en uso, aunque no haya un archivo abierto ahí
    try { const t = fs.readlinkSync(path.join(base, 'exe')); if (t.startsWith('/')) out.add(t.replace(/ \(deleted\)$/, '')); } catch (_) { /* un proceso del núcleo no tiene */ }
    try {
      for (const linea of fs.readFileSync(path.join(base, 'maps'), 'utf8').split('\n')) {
        // la sexta columna es la ruta, desde su «/» hasta el final del renglón (puede traer espacios); las anónimas no
        // la traen y las del núcleo van entre corchetes
        const m = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(\/.*)$/.exec(linea);
        if (m) out.add(m[1].replace(/ \(deleted\)$/, ''));
      }
    } catch (_) { /* terminó mientras se leía */ }
    let fds;
    try { fds = fs.readdirSync(path.join(base, 'fd')); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ESRCH') continue;
      // un proceso propio que no deja ver sus archivos abiertos: la lista quedaría incompleta
      return null;
    }
    for (const fd of fds) {
      try { const t = fs.readlinkSync(path.join(base, 'fd', fd)); if (t.startsWith('/')) out.add(t); } catch (_) { /* se cerró */ }
    }
  }
  return out;
}

function fromLsof() {
  // por su ruta del sistema: uno encontrado en el PATH podría ser otro programa
  const bin = ['/usr/sbin/lsof', '/usr/bin/lsof'].find((p) => fs.existsSync(p));
  if (!bin) return null;
  const r = spawnSync(bin, LSOF_ARGS, { windowsHide: true, encoding: 'utf8', timeout: LSOF_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
  // lsof sale 1 cuando no pudo leer algún proceso y la lista sirve igual; cortado por una señal, queda por la mitad
  if (r.error || r.signal || (r.status !== 0 && r.status !== 1) || !r.stdout) return null;
  const out = new Set();
  for (const line of r.stdout.split('\n')) if (line.startsWith('n/')) out.add(line.slice(1));
  return out;
}

/** La lista se cree sólo si trae la carpeta de este mismo proceso: con una lista recortada se borraría algo en uso. */
function trusted(found, own) { return found && own && found.has(own) ? [...found] : null; }

/**
 * Las rutas que usan los procesos vivos del usuario: su carpeta de trabajo y sus archivos abiertos. `null` si no se
 * pudo saber. En Windows devuelve una lista vacía: ahí lo dice el cambio de nombre, al borrar.
 */
function livePaths({ win = WIN } = {}) {
  if (win) return [];
  let found = process.platform === 'linux' ? fromProc() : null;
  if (!found) found = fromLsof();
  return trusted(found, real(process.cwd()));
}

/**
 * ¿Otro usuario puede escribir ahí? En Linux cada usuario suele tener un grupo propio, con su mismo número, donde no hay
 * nadie más: que ese grupo pueda escribir, como lo deja la configuración de fábrica de Ubuntu, no abre la puerta a otro.
 */
function othersWrite(st, uid) { return (st.mode & 0o002) !== 0 || ((st.mode & 0o020) !== 0 && st.gid !== uid); }

/**
 * Qué se puede decir de una entrada, mirándola entera y sin seguir enlaces:
 *   'stale'    ni ella ni nada de adentro cambió después de `cutoff`, y no hay sockets;
 *   'in-use'   algo cambió, hay un socket, o desapareció mientras se miraba;
 *   'unsafe'   otro usuario puede alcanzarla y adentro hay algo ajeno o una carpeta donde otro escribe, o tiene otro
 *              disco montado adentro;
 *   'unknown'  algo de adentro no se pudo leer;
 *   'timeout'  se acabó el tiempo antes de saberlo.
 */
function inspect(entry, { cutoff, deadline, uid, dev }) {
  const stack = [entry];
  let top = true;
  let shared = false;
  while (stack.length) {
    if (Date.now() >= deadline) return 'timeout';
    const cur = stack.pop();
    let st;
    try { st = fs.lstatSync(cur); } catch (e) { return e.code === 'ENOENT' ? 'in-use' : 'unknown'; }
    if (st.isSocket()) return 'in-use';
    // la fecha de cambio también: lo que se desempaqueta conserva fechas de modificación viejas
    if (Math.max(st.mtimeMs, st.ctimeMs) > cutoff) return 'in-use';
    if (st.dev !== dev) return 'unsafe';
    if (uid !== null) {
      // una entrada sin permisos para el grupo ni para otros no la alcanza nadie más: lo de adentro no hace falta mirarlo
      if (top) shared = (st.mode & 0o077) !== 0;
      if (shared && (st.uid !== uid || (st.isDirectory() && othersWrite(st, uid)))) return 'unsafe';
    }
    top = false;
    if (!st.isDirectory()) continue;
    // sin permiso de paso para nadie no se entra por ruta, tampoco este guion: lo de adentro no cambió desde que la
    // carpeta quedó así, y eso ya lo dijo su fecha de cambio. Con permiso de paso sólo para otros sigue de largo y,
    // si no la puede leer, queda sin saber. Al administrador los permisos no lo frenan: él sí mira adentro
    if (uid !== null && uid !== 0 && (st.mode & 0o111) === 0) continue;
    let kids;
    try { kids = fs.readdirSync(cur); } catch (e) { return e.code === 'ENOENT' ? 'in-use' : 'unknown'; }
    for (const k of kids) stack.push(path.join(cur, k));
  }
  return 'stale';
}

function gone(p) { try { fs.lstatSync(p); return false; } catch (e) { return e.code === 'ENOENT'; } }

/**
 * Devuelve el permiso a las carpetas de adentro: una prueba puede dejarlas sin permiso de escritura. Cambia el
 * permiso sobre la carpeta ya abierta, sin seguir enlaces. Una que no se deja abrir (sin permiso de lectura) sólo
 * admite el cambio por su ruta, que sí seguiría un enlace puesto en ese instante: por eso corre sólo sobre una
 * entrada que `inspect` dio por segura, donde nadie más que el usuario puede poner ese enlace.
 */
function unlock(dir) {
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let st;
    try { st = fs.lstatSync(cur); } catch (_) { continue; }
    if (!st.isDirectory()) continue;
    let fd = null;
    try {
      fd = fs.openSync(cur, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_DIRECTORY || 0));
      fs.fchmodSync(fd, 0o700);
    } catch (_) {
      try { fs.chmodSync(cur, 0o700); } catch (__) { /* no es nuestra: el borrado lo dirá */ }
    } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya estaba cerrada */ } } }
    try { for (const k of fs.readdirSync(cur)) stack.push(path.join(cur, k)); } catch (_) { /* sigue sin leerse */ }
  }
}

/** En Windows, le cambia el nombre a la entrada y se lo devuelve: null si nadie la tiene, o por qué no se puede borrar. */
function heldOnWindows(entry) {
  const probe = entry + PROBE_SUFFIX;
  // el cambio de nombre pisaría sin avisar algo que ya se llame así
  if (!gone(probe)) return 'failed';
  try { fs.renameSync(entry, probe); } catch (e) { return ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? 'in-use' : 'failed'; }
  try { fs.renameSync(probe, entry); } catch (_) { return 'stranded'; }
  return null;
}

/**
 * Borra la entrada: 'removed'; 'gone' si otro la borró antes; 'in-use' (Windows: un proceso la tiene abierta);
 * 'stranded' (Windows: quedó con el nombre de paso); 'failed'.
 */
function remove(entry, { win = WIN } = {}) {
  if (gone(entry)) return 'gone';
  const held = win ? heldOnWindows(entry) : null;
  if (held) return held;
  const rm = () => { try { fs.rmSync(entry, { recursive: true, force: true }); } catch (_) { /* lo dice gone() */ } };
  rm();
  if (!gone(entry)) { unlock(entry); rm(); }
  return gone(entry) ? 'removed' : 'failed';
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
}

/**
 * La carpeta temporal de las sesiones de Claude Code: `/tmp/claude-<uid>`, con una carpeta por proyecto y, adentro,
 * una por sesión. null sin número de usuario (Windows), donde no se sabe cuál es.
 */
function agentTempDir(uid = typeof process.getuid === 'function' ? process.getuid() : null) {
  return uid === null || uid === undefined ? null : path.join('/tmp', `claude-${uid}`);
}

/**
 * Los rastros de vida de las sesiones del agente: `{ alive, jobs, open, error }`. `alive`: las sesiones con un archivo en la
 * carpeta de sesiones de Claude Code cuyo proceso vive; `jobs`: el id de fondo de esas sesiones; `open`: las que tienen un marcador del arnés abierto o
 * estacionado. `error` dice qué no se pudo leer, y con un error no se borra ninguna carpeta de sesión.
 */
function lifeSigns(home) {
  const { claudeDir, stateDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const out = { alive: new Set(), jobs: new Set(), open: new Set(), error: null };
  const sdir = path.join(claudeDir(home), 'sessions');
  try {
    for (const f of fs.readdirSync(sdir).filter((n) => n.endsWith('.json'))) {
      let s;
      try { s = JSON.parse(fs.readFileSync(path.join(sdir, f), 'utf8')); } catch (e) {
        // la sesión cerró en el medio y Claude Code borró su archivo: no es uno ilegible
        if (e && e.code === 'ENOENT') continue;
        throw new Error(`${f} no se puede leer`);
      }
      const pid = Number(s && s.pid);
      if (!s || typeof s.sessionId !== 'string' || !Number.isInteger(pid) || pid <= 0) throw new Error(`${f} no dice su sesión o su proceso`);
      if (pidAlive(pid)) { out.alive.add(s.sessionId); if (s.jobId) out.jobs.add(String(s.jobId)); }
    }
  } catch (e) {
    out.error = `no pude leer las sesiones (${(e && (e.code || e.message)) || 'error'})`;
    return out;
  }
  for (const sub of ['active', 'parked']) {
    try {
      for (const f of fs.readdirSync(path.join(stateDir(home), sub))) if (f.endsWith('.json')) out.open.add(f.slice(0, -5));
    } catch (e) {
      // sin la carpeta no hubo ejecuciones: eso sí se sabe
      if (e && e.code === 'ENOENT') continue;
      out.error = `no pude leer los marcadores (${(e && e.code) || 'error'})`;
      return out;
    }
  }
  return out;
}

/** Las carpetas con un `.git` hasta GIT_DEPTH niveles abajo de `dir`, sin seguir enlaces; null si alguna no se pudo leer. */
function gitRepos(dir) {
  const out = [];
  const stack = [[dir, 0]];
  while (stack.length) {
    const [cur, depth] = stack.pop();
    let kids;
    try { kids = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { return null; }
    if (kids.some((k) => k.name === '.git')) out.push(cur);
    if (depth + 1 < GIT_DEPTH) for (const k of kids) if (k.isDirectory() && k.name !== '.git') stack.push([path.join(cur, k.name), depth + 1]);
  }
  return out;
}

/** git en `repo`, sin escribir el índice ni buscar un repo más arriba: `{ ok, out }`, `{ ok: false }` o `{ timeout }`. */
function gitIn(repo, args, deadline) {
  const left = deadline - Date.now();
  if (left <= 0) return { timeout: true };
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CEILING_DIRECTORIES: path.dirname(repo) };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const r = require('../lib/clean-git-env.js').spawnGit(repo, ['-c', 'core.fsmonitor=false', ...args], { timeout: Math.min(left, GIT_TIMEOUT_MS), maxBuffer: 1024 * 1024, env });
  if (r.error && r.error.code === 'ETIMEDOUT' && left <= GIT_TIMEOUT_MS) return { timeout: true };
  return r.status === 0 ? { ok: true, out: r.stdout || '' } : { ok: false };
}

/**
 * ¿Hay trabajo de git sin guardar en la carpeta? `{ state: 'clean' }`; `{ state: 'dirty', why }` con cambios sin
 * commitear, una rama sin remoto o commits sin subir; `'unknown'` si no se pudo mirar; `'timeout'` si se acabó el tiempo.
 */
function unsavedWork(dir, deadline) {
  const repos = gitRepos(dir);
  if (!repos) return { state: 'unknown' };
  for (const repo of repos) {
    const where = path.relative(dir, repo) || '.';
    const status = gitIn(repo, ['status', '--porcelain'], deadline);
    const branches = status.ok ? gitIn(repo, ['for-each-ref', '--format=%(upstream)', 'refs/heads'], deadline) : status;
    // las etiquetas no son trabajo propio: un clon trae las del remoto
    const ahead = branches.ok ? gitIn(repo, ['rev-list', '--count', '--exclude=refs/tags/*', '--all', '--not', '--remotes'], deadline) : branches;
    if (ahead.timeout) return { state: 'timeout' };
    if (!ahead.ok) return { state: 'unknown' };
    if (status.out.trim()) return { state: 'dirty', why: `cambios sin commitear en ${where}` };
    // una línea por rama, vacía si la rama no sigue a ninguna remota
    const upstreams = branches.out ? branches.out.replace(/\n$/, '').split('\n') : [];
    if (upstreams.some((u) => !u)) return { state: 'dirty', why: `una rama sin remoto en ${where}` };
    if (Number(ahead.out.trim()) > 0) return { state: 'dirty', why: `commits sin subir en ${where}` };
  }
  return { state: 'clean' };
}

/**
 * Las carpetas de sesión dentro de `top` (`claude-<uid>`): borra la de una sesión sin rastro de vida, sin tocar en el
 * plazo y sin trabajo de git sin guardar, con los mismos cuidados que el primer nivel. Cuenta en `s` (res.sessions).
 */
function sweepSessions(top, { s, uid, dev, deadline, cutoff, life, busy, dryRun, win }) {
  if (life.error) { s.blocked = life.error; return; }
  // ni un enlace ni una carpeta donde otro escribe en el camino: otro podría cambiarla por un enlace mientras se borra
  const own = (p) => {
    try { const st = fs.lstatSync(p); return st.isDirectory() && (uid === null || (st.uid === uid && (st.mode & 0o022) === 0)); } catch (_) { return false; }
  };
  const list = (p) => { try { return fs.readdirSync(p).sort(); } catch (_) { s.checked++; s.unknown++; return []; } };
  if (!own(top)) return;
  for (const project of list(top)) {
    const pdir = path.join(top, project);
    if (!own(pdir)) continue;
    for (const id of list(pdir)) {
      const entry = path.join(pdir, id);
      if (!SESSION_NAME.test(id) || !own(entry)) continue;
      s.checked++;
      if (life.alive.has(id) || life.open.has(id)) { s.inUse++; continue; }
      if (Date.now() >= deadline) { s.pending++; continue; }
      const began = Date.now();
      const verdict = inspect(entry, { cutoff, deadline, uid, dev });
      if (verdict === 'timeout') { s.pending++; continue; }
      if (verdict === 'in-use') { s.inUse++; continue; }
      if (verdict === 'unsafe') { s.unsafe++; continue; }
      if (verdict !== 'stale' || !busy) { s.unknown++; continue; }
      if (busy.some((p) => under(p, entry))) { s.inUse++; continue; }
      const work = unsavedWork(entry, deadline);
      if (work.state === 'timeout') { s.pending++; continue; }
      if (work.state === 'unknown') { s.unknown++; continue; }
      if (work.state === 'dirty') { s.unsaved.push({ path: entry, why: work.why }); continue; }
      const took = Date.now() - began;
      if (dryRun) { s.removed.push(entry); continue; }
      if (deadline - Date.now() < took * REMOVE_COST) { s.pending++; continue; }
      const did = remove(entry, { win });
      if (did === 'removed') s.removed.push(entry);
      else if (did === 'in-use') s.inUse++;
      else if (did === 'gone') s.gone++;
      else s.failed.push(entry);
    }
  }
}

/**
 * Mira el primer nivel de cada raíz y borra lo viejo que nadie usa (o lo cuenta, con `dryRun`).
 * Devuelve { removed: [nombres], failed: [nombres], inUse, unsafe, unknown, pending, gone, checked, skippedRoots: [rutas] }.
 * Cada entrada mirada (`checked`) cae en uno solo de los demás: `unknown` son las que quedaron porque no se supo qué
 * usan los procesos vivos o no se pudieron leer; `pending`, las que el tope de tiempo no dejó mirar o borrar; `gone`,
 * las que otro borró antes (otra sesión que arrancó a la vez).
 * `live`: las rutas en uso (por defecto, las de los procesos vivos); `null` es «no se sabe».
 * `agent`: `{ name, days, life }` para mirar las carpetas de sesión dentro de la entrada `name` (`claude-<uid>`), con
 * el plazo en días y los rastros de vida de `lifeSigns`. Lo que pasó con ellas va en `sessions`, con los mismos
 * casilleros (las rutas enteras), más `unsaved` (las que tienen trabajo de git sin guardar, con su motivo) y `blocked`
 * (por qué no se miró ninguna).
 */
function sweep(opts) {
  const { roots, hours = DEFAULT_HOURS, now = Date.now(), budgetMs = BUDGET_MS, dryRun = false, win = WIN, agent = null } = opts;
  const uid = 'uid' in opts ? opts.uid : (process.getuid ? process.getuid() : null);
  const res = { removed: [], failed: [], inUse: 0, unsafe: 0, unknown: 0, pending: 0, gone: 0, checked: 0, skippedRoots: [] };
  res.sessions = { removed: [], failed: [], unsaved: [], inUse: 0, unsafe: 0, unknown: 0, pending: 0, gone: 0, checked: 0, blocked: null };
  const deadline = Date.now() + budgetMs;
  const cutoff = now - hours * HOUR_MS;
  const dirs = [];
  for (const p of roots) {
    const root = usableRoot(p, uid);
    if (!root) res.skippedRoots.push(p);
    else if (!dirs.some((d) => same(d.path, root.path))) dirs.push(root);
  }
  const live = 'live' in opts ? opts.live : livePaths({ win });
  const busy = live ? live.filter((p) => dirs.some((d) => under(p, d.path))) : null;
  // las carpetas de sesión primero: son pocas, y en una carpeta temporal con decenas de miles de entradas el tope de
  // tiempo se acaba antes de llegar a ellas (medido: 65 000 entradas en la del usuario, y el agente usa /tmp)
  if (agent) {
    for (const root of dirs) {
      const top = path.join(root.path, agent.name);
      if (fs.existsSync(top)) sweepSessions(top, { s: res.sessions, uid, dev: root.dev, deadline, cutoff: now - agent.days * DAY_MS, life: agent.life, busy, dryRun, win });
    }
  }
  for (const root of dirs) {
    let names;
    try { names = fs.readdirSync(root.path).sort(); } catch (_) { res.skippedRoots.push(root.path); continue; }
    for (const name of names) {
      if (!looksRandom(name)) continue;
      const entry = path.join(root.path, name);
      let st;
      try { st = fs.lstatSync(entry); } catch (e) {
        if (e.code !== 'ENOENT') { res.checked++; res.unknown++; }
        continue;
      }
      if (!st.isDirectory() && !st.isFile()) continue;
      if (uid !== null && st.uid !== uid) continue;
      res.checked++;
      if (Date.now() >= deadline) { res.pending++; continue; }
      const began = Date.now();
      const verdict = inspect(entry, { cutoff, deadline, uid, dev: root.dev });
      const took = Date.now() - began;
      if (verdict === 'timeout') { res.pending++; continue; }
      if (verdict === 'in-use') { res.inUse++; continue; }
      if (verdict === 'unsafe') { res.unsafe++; continue; }
      if (verdict !== 'stale' || !busy) { res.unknown++; continue; }
      if (busy.some((p) => under(p, entry))) { res.inUse++; continue; }
      if (dryRun) { res.removed.push(name); continue; }
      if (deadline - Date.now() < took * REMOVE_COST) { res.pending++; continue; }
      const did = remove(entry, { win });
      if (did === 'removed') res.removed.push(name);
      else if (did === 'in-use') res.inUse++;
      else if (did === 'gone') res.gone++;
      else res.failed.push(did === 'stranded' ? name + PROBE_SUFFIX : name);
    }
  }
  return res;
}

function names(list) {
  const shown = list.slice(0, MAX_NAMES).join(', ');
  return list.length > MAX_NAMES ? `${shown} y ${list.length - MAX_NAMES} más` : shown;
}

/** Una copia de la que queda algo: qué archivos, si le quedan las dependencias y por qué quedó su `.git`. */
function keptText(k) {
  // las dependencias bajadas son miles de archivos: se nombran como una sola cosa
  const own = k.files.filter((f) => !/(^|[\\/])node_modules[\\/]/.test(f));
  const files = own.length ? [`${own.length} ${own.length === 1 ? 'archivo' : 'archivos'}: ${own.slice(0, MAX_KEPT_FILES).join(', ')}${own.length > MAX_KEPT_FILES ? '…' : ''}`] : [];
  return `${k.path} (${[...files, ...(own.length < k.files.length ? ['sus node_modules'] : []), ...k.why].join('; ')})`;
}

/** Lo que se dice de las copias de las sesiones de fondo (`sweepCopies`); `erased`, si se borró o sólo se miró. */
function copiesParts(c, erased) {
  const { size } = require('./disk-notice.js');
  const parts = [];
  if (c.cleared.length) parts.push(`copias de prueba de sesiones terminadas: ${erased ? 'saqué' : 'se pueden sacar'} ${size(c.cleared.reduce((n, x) => n + x.bytes, 0))} que ya están en un servidor, de ${c.cleared.length}`);
  if (c.kept.length) parts.push(`de ${c.kept.length} queda lo que no está en ningún servidor: ${names(c.kept.map(keptText))}`);
  if (c.unknown.length) parts.push(`copias de prueba que dejé como estaban: ${names(c.unknown.map((u) => `${u.path} (${u.why})`))}`);
  if (c.blocked) parts.push(`copias de prueba de las sesiones: no toqué ninguna, ${c.blocked}`);
  return parts;
}

/**
 * La línea del arranque; null si no hay nada que decir. `notes`: lo que no se pudo usar tal como se pidió.
 * `sessionDays`: el plazo de las carpetas de sesión. `copies`: lo que pasó con las copias de las sesiones de fondo.
 */
function startupLine(res, { dryRun = false, hours = DEFAULT_HOURS, notes = [], sessionDays = DEFAULT_DAYS, background = false, copies = null } = {}) {
  const parts = [];
  const s = res.sessions || { removed: [], failed: [], unsaved: [], unknown: 0, pending: 0, blocked: null };
  if (res.removed.length) parts.push(`${dryRun ? 'borraría' : 'borré'} ${res.removed.length} que nadie usa hace ${hours} h`);
  if (res.failed.length) parts.push(`${res.failed.length} no se dejaron borrar (${names(res.failed)})`);
  if (res.unknown) parts.push(`dejé ${res.unknown}: no pude saber si están en uso`);
  if (s.removed.length) parts.push(`sesiones del agente que ya no viven: ${dryRun ? 'borraría' : 'borré'} ${s.removed.length} sin tocar hace ${sessionDays} ${sessionDays === 1 ? 'día' : 'días'}`);
  if (s.unsaved.length) parts.push(`sesiones del agente con trabajo sin guardar, quedan: ${names(s.unsaved.map((u) => `${u.path} (${u.why})`))}`);
  if (s.failed.length) parts.push(`carpetas de sesión que no se dejaron borrar: ${names(s.failed)}`);
  if (s.unknown) parts.push(`carpetas de sesión que dejé sin saber si están en uso o tienen trabajo: ${s.unknown}`);
  if (s.blocked) parts.push(`sesiones del agente: no borré ninguna, ${s.blocked}`);
  if (copies) parts.push(...copiesParts(copies, !dryRun));
  const pending = res.pending + s.pending + (copies ? copies.pending : 0);
  const after = background ? ': sigo de fondo, sin que la sesión espere' : ': vuelvo a pasar en la próxima sesión que arranque después de una hora';
  if (pending) parts.push(`${pending} quedaron sin mirar por el tope de tiempo${dryRun ? '' : after}`);
  if (res.skippedRoots.length) parts.push(`no miré ${names(res.skippedRoots)}: no es una carpeta que se pueda barrer`);
  parts.push(...notes);
  return parts.length ? `temporales viejos: ${parts.join(' · ')}. Apagar: TYCON_TEMP_SWEEP=0` : null;
}

/** Lanza de fondo la pasada que sigue, suelta de la sesión; false si no se pudo lanzar. */
function continueInBackground() {
  try {
    const child = spawn(process.execPath, [__filename, '--force', '--continuation', '--budget-seconds', String(MAX_BUDGET_MS / 1000)],
      { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { /* sin continuación: el sello ya quedó a una hora */ });
    child.unref();
    return true;
  } catch (_) { return false; }
}

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }

/** El plazo de las carpetas de sesión: `maintenance.temp_days` del perfil; sin el lector, o si falla, el de fábrica. */
function sessionDays() {
  const lib = path.join(__dirname, '..', 'lib', 'tycon-config.js');
  try {
    if (fs.existsSync(lib)) {
      const tc = require(lib);
      const r = tc.leerParaHook({});
      if (r.ok) return tc.mantenimiento(r.config).temp_days.value;
    }
  } catch (_) { /* fail-open: el de fábrica */ }
  return DEFAULT_DAYS;
}

/** ¿Cada cuánto toca una pasada? Cada día, o cada hora con el disco casi lleno. */
function period() {
  try { const disk = require('./disk-notice.js').diskOf(os.homedir()); if (disk && disk.free < LOW_DISK_BYTES) return RETRY_MS; } catch (_) { /* sin saber lo libre, cada día */ }
  return EVERY_MS;
}

/** ¿Ya hubo una pasada en este plazo? Un sello con fecha futura (el reloj se corrigió para atrás) cuenta como vencido. */
function recent(stamp, every) {
  try { const age = Date.now() - fs.statSync(stamp).mtimeMs; return age >= 0 && age < every; } catch (_) { return false; }
}

/**
 * La carpeta de las sesiones de fondo de Claude Code, por su ruta real, o null si no hay que mirarla: no está, se pidió
 * mirar sólo unas carpetas (TYCON_TEMP_SWEEP_ROOTS) o, con una casa de prueba, está fuera de ella.
 */
function jobsFolder(home, sandbox) {
  if (process.env.TYCON_TEMP_SWEEP_ROOTS && !sandbox) return null;
  const { claudeDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const dir = real(path.join(claudeDir(home), 'jobs'));
  return dir && (!sandbox || under(dir, real(home) || home)) ? dir : null;
}

/** Con una casa de prueba (una HOME que no es la de la cuenta) no se sale de ella. Ver scripts/lib/sandbox-home.js */
function sandboxHome() {
  try { return require(path.join(__dirname, '..', 'lib', 'sandbox-home.js')).isSandboxHome(); } catch (_) { return false; }
}

/** Las copias de las sesiones de fondo: lo que dice `sweepCopies`, que borra sólo con `erase: true`. */
function copiesPass(jobsDir, { now, days, life, budgetMs, sandbox, erase, from = null }) {
  const { sweepCopies } = require(path.join(__dirname, '..', 'lib', 'session-copies.js'));
  return sweepCopies({
    jobsDir, now, idleMs: days * DAY_MS, deadline: Date.now() + budgetMs, from, uid: process.getuid ? process.getuid() : null, life, live: livePaths, erase,
    win: WIN, inspect, remove, othersWrite, free: (p) => !WIN || heldOnWindows(p) === null,
    // un clon en una carpeta temporal es de un laboratorio; en una casa de prueba, todo lo es
    untrusted: sandbox ? [] : defaultRoots().map((p) => real(p) || p),
  });
}

/** `--copies`: qué se sacaría de las copias de las sesiones terminadas. Sólo lee: nunca pasa la marca de borrar. */
function listCopies(json) {
  const home = os.homedir();
  const sandbox = sandboxHome();
  const jobsDir = jobsFolder(home, sandbox);
  const none = { checked: 0, cleared: [], kept: [], unknown: [], inUse: 0, unsafe: 0, pending: 0, blocked: null };
  // la fecha pedida para las pruebas sólo vale en una casa de prueba
  const now = (sandbox && Date.parse(process.env.TYCON_TEMP_SWEEP_NOW || '')) || Date.now();
  const budgetMs = Math.min(Number(arg('--budget-seconds')) * 1000 || MAX_BUDGET_MS, MAX_LIST_MS);
  const c = jobsDir ? copiesPass(jobsDir, { now, days: sessionDays(), life: lifeSigns(home), budgetMs, sandbox, erase: false }) : none;
  if (json) { process.stdout.write(JSON.stringify(c, null, 2) + '\n'); return 0; }
  const { size } = require('./disk-notice.js');
  const sum = (l) => size(l.reduce((n, x) => n + x.bytes, 0));
  const out = [
    'Sólo miré: no borré nada.',
    `Copias y paquetes de 5 MB o más, de sesiones terminadas hace más de ${Math.max(2, sessionDays())} días: ${c.checked}.`,
    `Se pueden sacar ${c.cleared.length ? sum(c.cleared) : '0 MB'}, de ${c.cleared.length}: ya están en un servidor.`,
    `En ${c.kept.length} queda algo que no está en ningún servidor.`,
    `En uso o con cambios de hace poco: ${c.inUse}. De otro usuario: ${c.unsafe}. Sin terminar de mirar: ${c.pending}. Sin poder saber: ${c.unknown.length}.`,
    ...(c.blocked ? [`No miré ninguna: ${c.blocked}.`] : []),
    ...c.cleared.map((x) => `· sale: ${x.path}, ${size(x.bytes)}. Comprobado contra ${x.against.join(' y ')}`),
    ...c.kept.map((k) => `· queda: ${keptText(k)}`),
    ...c.unknown.map((u) => `· como está: ${u.path} (${u.why})`),
  ];
  process.stdout.write(out.join('\n') + '\n');
  return 0;
}

/** Lo que dejó dicho la última pasada de fondo, una sola vez. Es de la máquina: con coordinadora viva, sólo a ella. */
function sayBackground(state) {
  try {
    const { snapshot } = require(path.join(__dirname, '..', 'lib', 'deferred-notice.js'));
    const last = snapshot.leerFoto(state, BACKGROUND_NAME);
    if (!last || !last.line || last.said) return;
    const audience = require(path.join(__dirname, '..', 'lib', 'startup-audience.js'));
    if (audience.realSession() && !audience.machineAudience({ sessionId: audience.sessionOf() }).machine) return;
    if (snapshot.guardarFoto(state, BACKGROUND_NAME, { ...last, said: true })) process.stdout.write(`${last.line}\n`);
  } catch (_) { /* sin la pieza, no hay pasada de fondo que contar */ }
}

function main() {
  if (process.argv.includes('--copies')) return listCopies(process.argv.includes('--json'));
  if (process.env.TYCON_TEMP_SWEEP === '0' || process.env.TYCON_EVAL_SANDBOX === '1') return 0;
  const dryRun = process.argv.includes('--dry-run');
  const json = process.argv.includes('--json');
  const notes = [];
  // la carpeta del estado la sabe tycon-home.js; sin él no hay dónde sellar el día, y sin sello no se barre
  const { stateDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const stamp = path.join(stateDir(os.homedir()), STAMP_NAME);
  const every = period();
  if (!process.argv.includes('--force')) {
    sayBackground(path.dirname(stamp));
    if (recent(stamp, every)) return 0;
  }

  // un barrido a la vez: dos sesiones que arrancan juntas (la coordinadora abre varias) ven el sello vencido y, sin el
  // candado, barren las dos y lanzan dos continuaciones. Sin el candado se calla: el otro barrido dice lo suyo
  const lock = path.join(path.dirname(stamp), LOCK_NAME);
  if (!dryRun && !takeLock(lock)) return 0;
  // se suelta una sola vez: después de soltarlo para la continuación, el candado ya puede ser de ella
  const held = { lock, held: !dryRun };
  try {
    return sweepWithLock({ stamp, every, held, dryRun, json, notes });
  } finally {
    releaseLock(held);
  }
}

/** Toma el candado; uno vencido se suelta y se toma. false si otro barrido lo tiene. */
function takeLock(lock) {
  for (let i = 0; i < 2; i++) {
    try {
      fs.mkdirSync(path.dirname(lock), { recursive: true });
      if (require(path.join(__dirname, '..', 'setup', 'harness', 'lock.js')).mkdirExclusive(lock)) return true;
    } catch (e) {
      // sin poder usar el candado (falta el permiso, o lock.js en una copia suelta) se barre igual: no se deja de limpiar
      if (!e || e.code !== 'EEXIST') return true;
    }
    let edad = 0;
    try { edad = Date.now() - fs.statSync(lock).mtimeMs; } catch (_) { continue; }
    if (edad < LOCK_STALE_MS) return false;
    try { fs.rmdirSync(lock); } catch (_) { return false; }
  }
  return false;
}
function releaseLock(held) {
  if (!held.held) return;
  held.held = false;
  try { fs.rmdirSync(held.lock); } catch (_) { /* ya no estaba */ }
}

function sweepWithLock({ stamp, every, held, dryRun, json, notes }) {
  // con el candado, el sello se mira de nuevo: otra sesión pudo barrer entre la primera mirada y el candado
  if (!process.argv.includes('--force') && recent(stamp, every)) return 0;
  // el sello va antes de todo: si el barrido muere a mitad de camino no se repite en cada sesión, y otra sesión que
  // arranca a la vez ya lo encuentra
  let stamped = false;
  if (!dryRun) {
    try {
      fs.mkdirSync(path.dirname(stamp), { recursive: true });
      fs.writeFileSync(stamp, new Date().toISOString() + '\n');
      stamped = true;
    } catch (_) { notes.push('no pude sellar el día: vuelvo a pasar en la próxima sesión'); }
  }

  let hours = DEFAULT_HOURS;
  const askedHours = process.env.TYCON_TEMP_SWEEP_HOURS;
  if (askedHours) {
    if (Number.isFinite(Number(askedHours)) && Number(askedHours) >= 1) hours = Number(askedHours);
    else notes.push(`TYCON_TEMP_SWEEP_HOURS «${askedHours}» no vale (un número de 1 para arriba): uso ${DEFAULT_HOURS}`);
  }
  let budgetMs = BUDGET_MS;
  if (process.argv.includes('--budget-seconds')) {
    const asked = arg('--budget-seconds');
    if (asked !== null && asked !== undefined && Number.isFinite(Number(asked)) && Number(asked) >= 0) budgetMs = Math.min(Number(asked) * 1000, MAX_BUDGET_MS);
    else notes.push(`--budget-seconds «${asked}» no vale (segundos, de 0 a ${MAX_BUDGET_MS / 1000}): uso ${BUDGET_MS / 1000}`);
  }
  let now = Date.now();
  const askedNow = process.env.TYCON_TEMP_SWEEP_NOW;
  if (askedNow) {
    const at = /^\d+$/.test(askedNow) ? Number(askedNow) : Date.parse(askedNow);
    if (Number.isFinite(at)) now = at;
    else notes.push(`TYCON_TEMP_SWEEP_NOW «${askedNow}» no es una fecha: uso la de ahora`);
  }

  const known = defaultRoots();
  if (process.platform === 'darwin' && known.length < 2) notes.push('no pude saber la carpeta temporal del usuario (getconf): sólo miro /private/tmp');
  let roots = known;
  if (process.env.TYCON_TEMP_SWEEP_ROOTS) {
    const split = allowedRoots(process.env.TYCON_TEMP_SWEEP_ROOTS.split(path.delimiter).filter(Boolean), WIN ? [...known, os.tmpdir()] : known);
    roots = split.inside;
    if (split.outside.length) notes.push(`TYCON_TEMP_SWEEP_ROOTS: ${names(split.outside)} no está dentro de una carpeta temporal y no se mira`);
  }

  // con una casa de prueba (una HOME que no es la de la cuenta) no se sale de ella: las carpetas temporales de la máquina
  // y las sesiones del agente son de la máquina, y desde la casa no se ven los rastros de vida de las sesiones reales.
  // Las carpetas pedidas se miran sólo si están dentro de una temporal de la máquina sin ser ella entera, y fuera de la
  // carpeta de sesiones del agente. Ver scripts/lib/sandbox-home.js
  const sandbox = sandboxHome();
  if (sandbox) {
    const bases = known.map(real).filter(Boolean);
    const sessions = agentTempDir() && real(agentTempDir());
    const kept = process.env.TYCON_TEMP_SWEEP_ROOTS ? roots.filter((p) => {
      const r = real(p);
      return r && !bases.some((b) => same(r, b)) && !(sessions && under(r, sessions));
    }) : [];
    // sin línea al arrancar: una máquina limpia (un contenedor, donde la HOME no es la de la cuenta) espera silencio
    // cuando no hay nada que contar; la salida en JSON lo dice con `sandbox`
    roots = kept;
  }

  const agentDir = sandbox && !process.env.TYCON_TEMP_SWEEP_ROOTS ? null : agentTempDir();
  const days = sessionDays();
  const jobsDir = jobsFolder(os.homedir(), sandbox);
  const life = agentDir || jobsDir ? lifeSigns(os.homedir()) : null;
  const continues = !process.argv.includes('--continuation') && process.env.TYCON_TEMP_SWEEP_BACKGROUND !== '0';
  // las copias: en el arranque de cada día sólo se pregunta si hay algo, y lo mira la continuación. Van antes que lo demás
  // y con la mitad del tope: son lo que más pesa
  const began = Date.now();
  const later = Boolean(jobsDir) && stamped && continues && !process.argv.includes('--force');
  // la fecha pedida para las pruebas sólo vale en una casa de prueba: con la de la cuenta, el plazo es el de verdad
  const today = sandbox ? now : Date.now();
  let copies = null;
  if (jobsDir && !later) {
    const { snapshot } = require(path.join(__dirname, '..', 'lib', 'deferred-notice.js'));
    const last = snapshot.leerFoto(path.dirname(stamp), COPIES_NAME);
    copies = copiesPass(jobsDir, { now: today, days, life, budgetMs: budgetMs / 2, sandbox, erase: !dryRun, from: last && last.next });
    if (!dryRun) snapshot.guardarFoto(path.dirname(stamp), COPIES_NAME, { next: copies.next });
  }
  const moreCopies = later && require(path.join(__dirname, '..', 'lib', 'session-copies.js')).hasWork(jobsDir, { now: today, idleMs: days * DAY_MS, uid: process.getuid ? process.getuid() : null, othersWrite, life });
  const agent = agentDir ? { name: path.basename(agentDir), days, life } : null;
  const res = sweep({ roots, hours, now, budgetMs: Math.max(0, budgetMs - (Date.now() - began)), dryRun, agent });
  const cut = res.pending || res.sessions.pending || (copies && copies.pending);
  let background = false;
  if (stamped && cut && every === EVERY_MS) {
    // cortado por el tope: el sello se atrasa para que la próxima pasada sea en una hora y no mañana. Con el disco casi
    // lleno ya vuelve a la hora
    try { const at = new Date(Date.now() - (EVERY_MS - RETRY_MS)); fs.utimesSync(stamp, at, at); } catch (_) { notes.push('no pude atrasar el sello: lo que quedó sin mirar espera a mañana'); }
  }
  if (stamped && continues && (cut || moreCopies)) {
    // y lo que quedó sigue de fondo, con el tope largo: con miles de entradas viejas, cada hora un arranque esperaba el
    // tope entero. La continuación sella el día al empezar y no lanza otra: si tampoco llega, el sello vuelve a una hora
    // la continuación toma el candado ella misma: éste se suelta antes de lanzarla
    releaseLock(held);
    background = continueInBackground();
  }
  const line = startupLine(res, { dryRun, hours, notes, sessionDays: days, background, copies });
  if (process.argv.includes('--continuation')) {
    // de fondo no hay a quién decírselo: queda para el próximo arranque
    try { require(path.join(__dirname, '..', 'lib', 'deferred-notice.js')).snapshot.guardarFoto(path.dirname(stamp), BACKGROUND_NAME, { line, said: false }); } catch (_) { /* sin la pieza, no se dice */ }
  }
  if (json) process.stdout.write(JSON.stringify({ dryRun, hours, sessionDays: days, roots, sandbox, notes, ...res, copies }, null, 2) + '\n');
  else if (line) process.stdout.write(line + '\n');
  return 0;
}

if (require.main === module) {
  // un hook de arranque nunca frena una sesión; si el barrido falló, lo dice en una línea (con --json, en JSON)
  try { main(); } catch (e) {
    const why = String((e && e.message) || e).split('\n')[0];
    try {
      process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify({ error: why })}\n` : `temporales viejos: el barrido falló (${why}). Apagar: TYCON_TEMP_SWEEP=0\n`);
    } catch (_) { /* sin salida no hay a quién decírselo */ }
  }
  process.exit(0);
}

module.exports = { LSOF_ARGS, sweep, looksRandom, defaultRoots, allowedRoots, livePaths, trusted, othersWrite, inspect, remove, startupLine, lifeSigns, unsavedWork, agentTempDir, fromProc, takeLock };
