'use strict';
/*
 * board-core.js — las reglas del tablero de la oficina, que usan la máquina (board.js) y el sitio
 * (scripts/site/shared-board.js). No carga nada de la máquina que el sitio no lleve en su imagen: las sesiones vivas, que
 * sólo tiene la máquina, las pone board.js con `useLiveSessions`; sin ellas, el guardado no avisa por sesiones.
 * La línea de comandos es board.js; lo que sigue la describe.
 *
 * board.js — la única forma de escribir el tablero de la oficina (`<estado>/coordination/tablero.json`).
 *
 * Cada guardado valida todas las filas y no escribe nada si alguna rompe una regla. A cada fila sin `id` le da su número,
 * `T-<n>`, que no cambia nunca ni se reusa: el contador vive aparte (`tablero-numeros.json`), con el título de cada número
 * dado, así una fila que perdió su `id` lo recupera por su título. Escribe en un archivo aparte y lo renombra, con un
 * candado: otra escritura al mismo tiempo espera o falla con su motivo. Si el tablero cambió entre la lectura y el
 * renombre (también una edición a mano), no escribe. Anota la huella de lo que escribió (`tablero-huella.json`): la
 * oficina avisa si el archivo cambió sin el comando.
 *
 * `sync` mueve las filas con los hechos de la foto de la oficina (una sesión que arranca su historia, que espera al
 * dueño, un pedido que entra a main, uno que entra sin declarar su fila con «Cierra: T-n» —la deja en riesgo, no la
 * cierra—, uno abandonado, una ejecución cortada, y otro pedido abierto que declara una fila que cerraron sus pedidos: la
 * reabre, con «reabierta: pedido N» en la nota). Aplica cada hecho una vez: su clave queda en
 * la fila (`ultimoHecho`), y una corrección a mano no se pisa hasta que llega otro. Nunca borra una fila, nunca cambia su
 * título ni su hora prometida, y una fila hecha no vuelve atrás salvo con `reabierta`. Con una lectura incompleta no
 * aplica lo que sale de no ver algo. Sobre un tablero sin números o con una regla rota no escribe y avisa.
 *
 * Cada línea de `meta.teToca` tiene su fecha en `meta.teTocaDesde`, que escribe sólo este comando. A las 24 horas vence y
 * la oficina deja de mostrarla. Volver a guardarla no la renueva, porque `save` trae el archivo aparte entero: la renueva
 * `due confirm`.
 *
 * `save --from` guarda el archivo aparte que trajo `export --to`: ese archivo lleva en `meta.base` la huella del tablero
 * que se leyó. Si el tablero cambió desde entonces (un `add`, `set` o `sync` de otra sesión), `save --from` no escribe:
 * se pisaría ese cambio. Un archivo sin base se guarda sólo con `--force`; uno con la base vieja, nunca. La base no queda
 * en el tablero.
 *
 * `save` y `restore` copian antes el tablero que reemplazan (`coordination/board-backups/`, las 30 más nuevas); si no
 * pueden copiarlo, no escriben. `save` no achica un tablero de 10 filas o más a menos de la mitad sin `--allow-shrink`.
 * Con `TYCON_TEST_RUN=1` (una prueba, la marca que pone smoke-run.sh) ningún comando escribe el tablero real de la
 * máquina: sólo uno de juguete, con `--state-dir` o `TYCON_HOME` (historia 8.314).
 *
 * Uso:
 *   board.js export --to <archivo>                 el tablero en un archivo aparte nuevo, con su base (meta.base)
 *   board.js save --from <archivo> [--allow-shrink] [--force]
 *                                                  el tablero entero, desde ese archivo; --force guarda uno sin base
 *   board.js backups                               las copias, con sus filas y cuántas siguen abiertas
 *   board.js restore <copia>                       vuelve el tablero a esa copia, con sus números y sus fechas
 *   board.js add titulo=… corto=… [campo=valor…]   una fila nueva; corto, el pendiente en llano (hasta 70 letras), va siempre
 *   board.js set <T-n> campo=valor…                cambia una fila
 *   board.js close <T-n> [--real AAAA-MM-DDTHH:MM] la cierra: hecho, con la hora de ahora o la dada
 *   board.js check                                 valida sin escribir
 *   board.js table                                 la tabla del dueño, siempre igual (T-731): # · Ficha · Pendiente · Estado ·
 *                                                  Qué falta · Cuándo termina, en markdown, sin escribir nada
 *   board.js photo                                 anota la foto del día de cuántas quedan (también la anota cada guardado)
 *   board.js sync --facts <archivo> [--complete]   aplica hechos (lo llama la oficina)
 *   board.js due                                   lista las líneas de «Te toca», con su edad y su estado
 *   board.js due confirm <id>                      la línea vuelve a contar desde ahora
 *   board.js due drop <id>                         saca la línea
 *   board.js set-meta pronosticoDesde <AAAA-MM-DD> desde qué día cuenta el pronóstico de pendientes (historia 8.339)
 *   [--state-dir <carpeta>]                      otra carpeta de estado (pruebas)
 * Sale 0 si escribió (o si `check` no encontró nada), 2 si no escribió por una regla, un candado o un cambio.
 *
 * Para pronosticar cuánto queda, cada fila lleva su fecha de alta (`alta`, AAAA-MM-DD): la pone `add` y `sync`, y una
 * fila vieja sin ella toma la primera fecha `dd/mm` de su nota. Una tarjeta agrupada cuenta un pendiente por renglón de
 * su nota (`taskCount`). Cada guardado, y la oficina en cada lectura (`photo`), anotan la foto del día con cuántas filas y
 * cuántos pendientes quedan (`tablero-fotos.json`).
 *
 * Casos: scripts/tests/office-task-numbers.test.js, scripts/tests/office-board-forecast.test.js
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { stateDir } = require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js'));
const LOCK = require(path.join(__dirname, '..', '..', 'setup', 'harness', 'lock.js'));
const { isHeld } = require(path.join(__dirname, '..', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'held-file.js'));
const { mkdirExclusive } = LOCK;

const ESTADOS = ['hecho', 'curso', 'firma', 'riesgo', 'entrando', 'sin-empezar', 'espera'];
const GROUPS = ['Hoy', 'Esta semana', 'La semana que viene', 'Más adelante'];
const ID = /^T-([1-9]\d*)$/;
const LOCAL_HOUR = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
// La zona (`tz`, un nombre IANA) es opcional en todas las horas: sin ella, la del proceso, como en la máquina. El sitio
// pasa la de la máquina que pidió el cambio: una hora del día no sale de la zona del servidor.
const ZONE_MAX = 64;
const zoneFormats = new Map();
function zoneParts(ms, tz) {
  let f = zoneFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    zoneFormats.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: Number(o.year), mo: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute) };
}
/** Si `Intl` acepta la zona. */
function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > ZONE_MAX) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
// cuánto le suma la zona a la hora universal en `ms`
function zoneOffset(ms, tz) {
  const p = zoneParts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(ms / 60000) * 60000;
}
// la forma y además una hora que existe: «2026-02-30T25:99» tiene la forma, pero la oficina la correría a otro día
function validLocalHour(s, tz = null) {
  if (!LOCAL_HOUR.test(s)) return false;
  if (tz) return localIso(localMs(s, tz), tz) === s;
  const [y, mo, d, h, mi] = s.split(/[-T:]/).map(Number);
  const t = new Date(y, mo - 1, d, h, mi);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d && t.getHours() === h && t.getMinutes() === mi;
}
function localMs(s, tz = null) {
  const [y, mo, d, h, mi] = s.split(/[-T:]/).map(Number);
  if (!tz) return new Date(y, mo - 1, d, h, mi).getTime();
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  return guess - zoneOffset(guess - zoneOffset(guess, tz), tz);
}
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30 * 1000;
const FACTS_KEPT = 500;
// una línea de «Te toca» vence a las 24 horas de su fecha; fuera de la lista, la fecha se recuerda 30 días
const TOCA_EXPIRES_MS = 24 * 3600 * 1000;
const TOCA_KEEP_MS = 30 * 24 * 3600 * 1000;
const TOCA_USAGE = 'uso: board.js due [confirm <id> | drop <id>]';
// los campos que `set` y `add` aceptan; `ultimoHecho` lo escribe sólo `sync`
const FIELDS = ['titulo', 'corto', 'falta', 'estado', 'grupo', 'orden', 'quien', 'nota', 'pronosticoIso', 'termina', 'realIso', 'historia', 'tema', 'pedido', 'alta'];
// `corto`: el pendiente en castellano llano, el que lee el dueño en su tabla; lo pide toda fila nueva (T-731). `falta`: la
// próxima acción, en una línea («tu sí al pedido 7603»). Los dos, de un renglón; las filas de antes pueden no tenerlos.
const CORTO_MAX = 70;
const FALTA_MAX = 200;
const NEW_FIELDS = ['corto', 'falta'];
// la fecha de alta de una fila (`alta`): un día que exista
const DAY_FORM = /^\d{4}-\d\d-\d\d$/;
// al mediodía: con el cambio de hora a medianoche, ese día no tiene 00:00 y sigue siendo un día
const validDay = (s) => DAY_FORM.test(s) && validLocalHour(`${s}T12:00`);
// las fotos diarias de cuántas quedan: las de los últimos dos años
const PHOTOS_KEPT = 730;

const pad = (n) => String(n).padStart(2, '0');
function localIso(ms, tz = null) {
  if (tz) { const p = zoneParts(ms, tz); return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`; }
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const hhmm = (ms, tz = null) => localIso(ms, tz).slice(11);
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const numOf = (id) => { const m = ID.exec(String(id || '')); return m ? Number(m[1]) : null; };

function paths(sdir) {
  const dir = path.join(sdir, 'coordination');
  return { dir, board: path.join(dir, 'tablero.json'), numbers: path.join(dir, 'tablero-numeros.json'), print: path.join(dir, 'tablero-huella.json'), facts: path.join(dir, 'tablero-hechos.json'), lock: path.join(dir, 'tablero.lock'), photos: path.join(dir, 'tablero-fotos.json') };
}

const localDay = (ms, tz = null) => localIso(ms, tz).slice(0, 10);

/**
 * La fecha de alta de una fila vieja, de la primera fecha de su nota que exista y ya haya llegado: `dd/mm/aaaa` o
 * `dd/mm/aa` con su año; `dd/mm`, del año de `now` o del anterior si todavía no llegó. Lo que no es un día (`50/50`,
 * `31/11`) se saltea. Sin ninguna, null: no se inventa.
 */
function altaFromNote(nota, now, tz = null) {
  const today = localDay(now, tz);
  const year = Number(today.slice(0, 4));
  for (const m of str(nota).matchAll(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g)) {
    const years = m[3] ? [m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])] : [year, year - 1];
    for (const y of years) {
      const day = `${y}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
      if (validDay(day) && day <= today) return day;
    }
  }
  return null;
}

/** Cuántos pendientes cuenta una fila: una hecha, ninguno; una tarjeta agrupada, uno por renglón de su nota; si no, uno. */
function taskCount(r) {
  if (!r || r.estado === 'hecho') return 0;
  return Math.max(1, str(r.nota).split('\n').filter((l) => l.trim()).length);
}

/** La cuenta de lo que queda en estas filas: `{ filas, tareas }`. */
function leftOf(rows) {
  const open = rows.filter((r) => r && typeof r === 'object' && r.estado !== 'hecho');
  return { filas: open.length, tareas: open.reduce((n, r) => n + taskCount(r), 0) };
}

// los cuatro números de la foto: si ninguno cambió, la del día no se reescribe
const PHOTO_COUNTS = ['filas', 'tareas', 'altas', 'cierres'];

/** Las filas dadas de alta ese día (`alta`) y las cerradas ese día (`hecho` con `realIso` de ese día). */
function movesOf(rows, day) {
  const ok = rows.filter((r) => r && typeof r === 'object');
  return {
    altas: ok.filter((r) => r.alta === day).length,
    cierres: ok.filter((r) => r.estado === 'hecho' && typeof r.realIso === 'string' && r.realIso.slice(0, 10) === day).length,
  };
}

/**
 * Las fotos de esta máquina (`tablero-fotos.json`) para leer: `{ fotos }` con el mapa entero, `{ fotos: {} }` sin
 * archivo, o `{ error }` con el motivo si no se puede leer o no es un mapa. Es la única vía por la que la oficina lee
 * las fotos (historia 8.339): la que trae las del sitio la cambia a ésta, no suma otra.
 */
function photos(sdir) {
  let value;
  try { ({ value } = readJson(paths(sdir).photos, {})); } catch (e) { return { error: `no pude leer las fotos del tablero: ${e.message}` }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'no pude leer las fotos del tablero: tablero-fotos.json no es un mapa por día' };
  return { fotos: value };
}

/**
 * Las fotos con la del día puesta, o null si la del día ya tenía esa cuenta. `value`: `{ "AAAA-MM-DD": { filas, tareas,
 * altas, cierres, hora } }` (una foto vieja sin `altas` ni `cierres` sigue valiendo). Sin disco: la usan la máquina y el sitio.
 */
function photoOf(value, rows, now, { tz = null } = {}) {
  const photos = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  const day = localDay(now, tz);
  // las altas y los cierres del día de la foto, con su misma zona (historia 8.339): el detalle del pronóstico los muestra
  const left = { ...leftOf(rows), ...movesOf(rows, day) };
  const prev = photos[day];
  if (prev && PHOTO_COUNTS.every((k) => prev[k] === left[k])) return null;
  photos[day] = { ...left, hora: localIso(now, tz) };
  const kept = Object.keys(photos).filter((d) => DAY_FORM.test(d)).sort().slice(-PHOTOS_KEPT);
  return Object.fromEntries(kept.map((d) => [d, photos[d]]));
}

/**
 * Anota la foto del día con lo que queda en `rows` (`tablero-fotos.json`). La del día queda con la última cuenta; la misma
 * cuenta no se reescribe. Devuelve si escribió.
 */
function keepPhoto(sdir, rows, now) {
  const { value } = readJson(paths(sdir).photos, {});
  const next = photoOf(value, rows, now);
  if (!next) return false;
  writeAtomic(paths(sdir).photos, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

/**
 * La foto del día aunque el tablero no cambie: la pide la oficina en cada lectura, así un día sin guardados también
 * queda. Con el tablero ilegible no anota nada (una foto en cero sería falsa) y dice por qué.
 */
function photo(sdir, { now = Date.now() } = {}) {
  const prueba = require(path.join(__dirname, '..', '..', 'lib', 'lab-home.js')).pruebaSobreLoReal(sdir);
  if (prueba) return { written: false, aviso: `${prueba}: no anoté la foto del tablero` };
  // con el candado del tablero: un guardado entre la lectura y la foto no queda pisado por una cuenta vieja
  let res;
  try {
    res = withLock(sdir, () => {
      let current;
      try { current = readBoardRaw(sdir); } catch (e) { return { written: false, aviso: `no anoté la foto del tablero: ${e.message}` }; }
      if (current.text == null) return { written: false };
      return { written: keepPhoto(sdir, current.raw.pendientes, now) };
    });
  } catch (e) { return { written: false, aviso: `no anoté la foto del tablero (${e.message})` }; }
  if (res.code === 2) return { written: false, aviso: `no anoté la foto del tablero: ${res.lines.join(' ').replace(/^⛔\s*/, '')}` };
  return res;
}

/** Normaliza lo que se escribe para nombrar una fila: `41`, `T-41` o `t-41` es `T-41`; otra cosa, null. */
function taskId(v) {
  const m = /^(?:t-)?([1-9]\d*)$/i.exec(String(v || '').trim());
  return m ? `T-${m[1]}` : null;
}

/** Las filas en el orden en que la oficina las muestra: los grupos de la semana, los demás después; adentro, por `orden`. */
function orderRows(rows) {
  const others = [];
  for (const p of rows) { const g = str(p.grupo); if (!GROUPS.includes(g) && !others.includes(g)) others.push(g); }
  const place = (p) => { const g = str(p.grupo); const i = GROUPS.indexOf(g); return i < 0 ? GROUPS.length + others.indexOf(g) : i; };
  const ord = (p) => (Number.isFinite(p.orden) ? p.orden : Infinity);
  return rows.map((p, i) => ({ p, i })).sort((a, b) => place(a.p) - place(b.p) || ord(a.p) - ord(b.p) || a.i - b.i).map((x) => x.p);
}

function readJson(file, empty) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { value: empty, text: null }; throw new Error(`${path.basename(file)} no se pudo leer (${e.code || e.message})`); }
  try { return { value: JSON.parse(raw), text: raw }; } catch (e) { throw new Error(`${path.basename(file)} está roto (${e.message})`); }
}

// En Windows, renombrar encima de un archivo que otro proceso tiene abierto (la oficina leyendo el tablero) falla un
// momento con EPERM, EBUSY o EACCES aunque el permiso esté: se reintenta sólo eso, con la misma espera y el mismo tope
// que el candado (lock.js, `mkdirExclusive`). Si sigue fallando, sale el error de siempre; fuera de Windows no se reintenta
function renameRetrying(from, to) {
  const t = LOCK.forTests;
  const deadline = t.now() + LOCK.WIN_EPERM_RETRY_MS;
  for (;;) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (!(isHeld(e, t.platform()) && t.now() < deadline)) throw e;
      t.nap(20);
    }
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  try { renameRetrying(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } throw e; }
}

/** El contador: `{ ultimo, dados: { "T-7": "<título>" } }`. Sin archivo, en cero. */
function readNumbers(sdir) {
  const { value } = readJson(paths(sdir).numbers, null);
  if (!value || typeof value !== 'object') return { ultimo: 0, dados: {} };
  return { ultimo: Number.isInteger(value.ultimo) && value.ultimo >= 0 ? value.ultimo : 0, dados: value.dados && typeof value.dados === 'object' ? value.dados : {} };
}

/** El tablero crudo y su texto; sin archivo, uno vacío. Tira si no se puede leer o no tiene la forma. */
function readBoardRaw(sdir) {
  const { value, text } = readJson(paths(sdir).board, null);
  if (value === null) return { raw: { pendientes: [] }, text: null };
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('el tablero no es un objeto');
  if (value.pendientes != null && !Array.isArray(value.pendientes)) throw new Error('«pendientes» no es una lista');
  return { raw: { ...value, pendientes: value.pendientes || [] }, text };
}

// Corre `fn` con el candado del tablero, con `mkdir`: una escritura a la vez en la máquina. Uno viejo se saca.
function withLock(sdir, fn) {
  const lock = paths(sdir).lock;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    if (mkdirExclusive(lock)) break;
    let old = false;
    try { old = Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS; } catch { /* se soltó recién, o no se deja mirar */ }
    // sólo si lo sacó vuelve a pedirlo en el acto: uno viejo que no se deja borrar se espera con el mismo plazo
    if (old) { try { fs.rmdirSync(lock); continue; } catch { /* otro lo sacó, o no se puede */ } }
    if (Date.now() >= until) return { code: 2, lines: ['⛔ el tablero lo está escribiendo otro proceso desde hace más de 5 s: volvé a correrlo'] };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch { /* ya no está */ } }
}

const nameOf = (r) => (r.id ? `${r.id} «${str(r.titulo)}»` : `«${str(r.titulo) || 'sin título'}»`);

/** Lo que rompe cada fila: `[{ fila, regla }]`. `ultimo`: el número más alto dado. */
function rowProblems(rows, { ultimo }) {
  const out = [];
  const seen = new Map();
  for (const r of rows) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) { out.push({ fila: '(una fila)', regla: 'no es un objeto' }); continue; }
    const fila = nameOf(r);
    // la oficina no dibuja una fila sin título: quedaría con su número y sin verse
    if (!str(r.titulo)) out.push({ fila, regla: 'una fila lleva título' });
    if (r.id != null) {
      const n = numOf(r.id);
      if (n == null) out.push({ fila, regla: `su número «${r.id}» no tiene la forma T-<número>` });
      else if (n > ultimo) out.push({ fila, regla: `su número ${r.id} es más alto que el último dado (T-${ultimo})` });
      else seen.set(r.id, [...(seen.get(r.id) || []), fila]);
    }
    if (r.pedido != null && !(r.pedido && typeof r.pedido === 'object' && str(r.pedido.repo) && Number.isInteger(r.pedido.numero) && r.pedido.numero > 0)) out.push({ fila, regla: 'el pedido va como { repo: texto, numero: entero }' });
    if (!ESTADOS.includes(r.estado)) out.push({ fila, regla: `el estado «${r.estado == null ? '' : r.estado}» no es uno de ${ESTADOS.join(', ')}` });
    if (r.estado === 'hecho' && !validLocalHour(str(r.realIso))) out.push({ fila, regla: 'una fila hecha lleva realIso (AAAA-MM-DDTHH:MM, una hora que exista)' });
    if (r.estimadaIso != null) out.push({ fila, regla: 'estimadaIso no va: la hora es pronosticoIso o termina' });
    if (r.alta != null && !validDay(str(r.alta))) out.push({ fila, regla: 'la fecha de alta va como AAAA-MM-DD, un día que exista' });
    // la forma, si lo tiene: lo pide `add` (toda alta); un guardado entero no, y la tabla del dueño lista las que no lo tienen
    const corto = cortoProblem(r.corto);
    if (corto) out.push({ fila, regla: corto });
    if (r.falta != null && (typeof r.falta !== 'string' || /[\r\n]/.test(r.falta) || r.falta.trim().length > FALTA_MAX)) out.push({ fila, regla: `qué falta (falta) va en un renglón de hasta ${FALTA_MAX} letras` });
  }
  for (const [id, filas] of seen) if (filas.length > 1) out.push({ fila: filas.join(' y '), regla: `el número ${id} está repetido` });
  return out;
}
/**
 * Lo que está mal en el título corto de una fila, o null. Con `nueva` (un alta: `add`, la puerta de los pendientes, el
 * sitio) lo lleva siempre; una fila de antes puede no tenerlo. Si lo tiene: un renglón, no vacío, de hasta 70 letras.
 */
function cortoProblem(v, { nueva = false } = {}) {
  if (v == null) return nueva ? `una fila nueva lleva corto=… (el pendiente en castellano llano, hasta ${CORTO_MAX} letras)` : null;
  if (typeof v !== 'string' || !v.trim() || /[\r\n]/.test(v)) return 'el título corto (corto) va en un renglón, no vacío';
  if (Array.from(v.trim()).length > CORTO_MAX) return `el título corto (corto) pasa de ${CORTO_MAX} letras: «${v.trim()}»`;
  return null;
}
const problemLines = (ps) => ps.map((p) => `   · ${p.fila}: ${p.regla}`);

// el largo de un texto de una fila o de un hecho que llega de afuera
const TEXT_MAX = 2000;
const ROW_KEYS = new Set([...FIELDS, 'id', 'ultimoHecho']);
const LAST_FACT_KEYS = { clave: true, at: true, maquina: false };

/**
 * La forma de una fila que llega de afuera (el sitio): sólo las claves conocidas, texto donde va texto y de hasta 2 000
 * caracteres, `orden` un número, `pedido` `{ repo, numero }` y `ultimoHecho` `{ clave, at, maquina? }`. `[{ fila, regla }]`.
 * No reemplaza a `rowProblems`: mira lo que ésa no mira.
 */
function rowShape(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return [{ fila: '(una fila)', regla: 'no es un objeto' }];
  const fila = typeof r.titulo === 'string' ? nameOf(r) : `${typeof r.id === 'string' ? r.id : '(una fila)'}`;
  const out = [];
  const text = (k, v) => {
    if (typeof v !== 'string') out.push({ fila, regla: `${k} va como texto` });
    else if (v.length > TEXT_MAX) out.push({ fila, regla: `${k} pasa de ${TEXT_MAX} caracteres` });
  };
  for (const [k, v] of Object.entries(r)) {
    if (!ROW_KEYS.has(k)) { out.push({ fila, regla: `no conozco el campo «${k}»` }); continue; }
    if (v == null) continue;
    if (k === 'orden') { if (typeof v !== 'number' || !Number.isFinite(v)) out.push({ fila, regla: 'el orden es un número' }); } else if (k === 'pedido') {
      if (!(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((x) => x === 'repo' || x === 'numero') && typeof v.repo === 'string' && v.repo.length <= TEXT_MAX && Number.isInteger(v.numero))) out.push({ fila, regla: 'el pedido va como { repo: texto, numero: entero }' });
    } else if (k === 'ultimoHecho') {
      const ok = typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((x) => x in LAST_FACT_KEYS)
        && Object.entries(LAST_FACT_KEYS).every(([x, need]) => (v[x] == null ? !need : typeof v[x] === 'string' && v[x].length <= TEXT_MAX));
      if (!ok) out.push({ fila, regla: 'ultimoHecho va como { clave, at, maquina? }, en texto' });
    } else text(k, v);
  }
  return out;
}

/**
 * Numera las filas sin `id`, en el orden de la oficina. Una sin `id` cuyo título es el de un número dado que no está en
 * estas filas lo recupera, salvo con `recuperar: false` (el sitio: un número sacado no vuelve). Devuelve las filas, el
 * contador nuevo y lo que hizo.
 */
function numberRows(rows, numbers, { recuperar = true } = {}) {
  const present = new Set(rows.map((r) => r.id).filter(Boolean));
  const free = new Map();
  for (const [id, titulo] of recuperar ? Object.entries(numbers.dados) : []) {
    if (present.has(id) || numOf(id) == null) continue;
    const k = str(titulo);
    // con dos números del mismo título, el último que se dio
    if (!free.has(k) || numOf(id) > numOf(free.get(k))) free.set(k, id);
  }
  let ultimo = numbers.ultimo;
  const dados = { ...numbers.dados };
  const numeradas = [];
  const recuperadas = [];
  for (const r of orderRows(rows)) {
    if (r.id) { dados[r.id] = str(r.titulo); continue; }
    const back = free.get(str(r.titulo));
    if (back) { r.id = back; free.delete(str(r.titulo)); recuperadas.push(r.id); } else { ultimo += 1; r.id = `T-${ultimo}`; numeradas.push(r.id); }
    dados[r.id] = str(r.titulo);
  }
  return { numbers: { ultimo, dados }, numeradas, recuperadas };
}

// Las sesiones vivas de la máquina, `(home, sdir) => [{ nombre, texto }]`: las pone board.js. Sin ellas (el sitio), vacía.
let liveSessions = () => [];
function useLiveSessions(fn) { liveSessions = typeof fn === 'function' ? fn : () => []; }

/**
 * ¿`texto` dice el número `id` como palabra entera, sin mayúsculas? Antes no va una letra, un número, `_` ni `-`; después,
 * ni letra, ni número ni `_` («T-5-bis» lo dice). Se busca tal cual: el número nunca arma una expresión regular.
 */
function diceElNumero(texto, id) {
  const t = String(texto || '').toLowerCase();
  const n = String(id || '').toLowerCase();
  if (!n) return false;
  for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) {
    const antes = i > 0 ? t[i - 1] : '';
    const despues = t[i + n.length] || '';
    if (!/[\w-]/.test(antes) && !/\w/.test(despues)) return true;
  }
  return false;
}

/**
 * La sesión de un `quien`: «Carpincho (macbook)», como lo deja `pending.js take`, es de la sesión Carpincho. Un nombre sin
 * máquina va tal cual.
 */
function sessionOfQuien(q) {
  return str(q).replace(/\s*\([^()]*\)\s*$/, '').trim();
}
const sameSession = (a, b) => !!str(a) && !!str(b) && sessionOfQuien(a).toLowerCase() === sessionOfQuien(b).toLowerCase();

// Una fila en curso, firma o entrando cuyo `quien` es una sesión viva que no dice su número en lo que hace.
function quienWarnings(rows, live) {
  const out = [];
  for (const r of rows) {
    if (!['curso', 'firma', 'entrando'].includes(r.estado) || !str(r.quien) || !r.id) continue;
    const s = live.find((x) => sameSession(x.nombre, r.quien));
    if (s && !diceElNumero(s.texto, r.id)) out.push(`⚠️  ${s.nombre} no dice ${r.id} en lo que hace: encargáselo con el número, o la fila se ve en Sin sesión`);
  }
  return out;
}

// ── Las líneas de «Te toca» ─────────────────────────────────────────────────────────────────────────────────────────

const metaOf = (raw) => (raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta) ? raw.meta : null);
const tocaId = (key) => sha(key).slice(0, 6);
const usableFileHour = (at, now) => (Number.isFinite(at) && at <= now ? at : null);

/** La clave de cada línea de `meta.teToca`: su texto entero, sin los espacios de los bordes. Lo que no es texto no cuenta. */
function tocaKeys(raw) {
  const meta = metaOf(raw);
  return meta && Array.isArray(meta.teToca) ? meta.teToca.map(str).filter(Boolean) : [];
}

/** Las fechas de `meta.teTocaDesde` que valen, por clave: una hora que existe y no es posterior a `now`. */
function tocaDates(raw, now, tz = null) {
  const meta = metaOf(raw);
  const all = meta && meta.teTocaDesde;
  if (!all || typeof all !== 'object' || Array.isArray(all)) return new Map();
  return new Map(Object.entries(all).filter(([, v]) => typeof v === 'string' && validLocalHour(v, tz) && localMs(v, tz) <= now));
}

/** La hora del archivo del tablero; `null` si no está o no se puede leer. */
function boardWrittenAt(sdir) {
  try { return fs.statSync(paths(sdir).board).mtimeMs; } catch { return null; }
}

/**
 * Cada línea con su edad y si venció: `{ lineas: [{ clave, id, edadMs, vencida }], vigentes, vencidas }`. Sin fecha válida
 * la edad se cuenta desde `writtenAt`, y sin esa hora la línea no vence: no se sabe cuánto tiene.
 */
function tocaState(raw, { now = Date.now(), writtenAt = null, tz = null } = {}) {
  const dates = tocaDates(raw, now, tz);
  const fileHour = usableFileHour(writtenAt, now);
  const lineas = tocaKeys(raw).map((clave) => {
    const since = dates.has(clave) ? localMs(dates.get(clave), tz) : fileHour;
    const edadMs = since == null ? null : now - since;
    return { clave, id: tocaId(clave), edadMs, vencida: edadMs != null && edadMs >= TOCA_EXPIRES_MS };
  });
  return { lineas, vigentes: lineas.filter((l) => !l.vencida).map((l) => l.clave), vencidas: lineas.filter((l) => l.vencida).map((l) => l.clave) };
}

function tocaWarning(raw, opts) {
  const n = tocaState(raw, opts).vencidas.length;
  return n ? [`⚠️ «Te toca» tiene ${n} línea(s) vencida(s): board.js due las lista`] : [];
}

/**
 * Pone en `raw` las fechas de sus líneas. Salen de lo que había en disco (`before`), nunca de lo que trae `raw`: el archivo
 * aparte no puede renovar una línea. Una que ya estaba sin fecha toma la hora que tenía el archivo, y `renew` son las
 * claves que pasan a la hora de ahora. Un `meta` de otra forma queda como vino.
 */
function stampToca(raw, before, renew, now, tz = null) {
  const meta = metaOf(raw);
  if (raw.meta != null && !meta) return;
  const stamp = localIso(now, tz);
  const fileHour = usableFileHour(before.writtenAt, now);
  const known = fileHour == null ? stamp : localIso(fileHour, tz);
  const dates = new Map();
  for (const key of tocaKeys(raw)) dates.set(key, renew.includes(key) ? stamp : before.dates.get(key) || (before.keys.has(key) ? known : stamp));
  for (const [key, at] of before.dates) if (!dates.has(key) && now - localMs(at, tz) < TOCA_KEEP_MS) dates.set(key, at);
  const { teTocaDesde: _ignored, ...rest } = meta || {};
  if (meta || dates.size) raw.meta = dates.size ? { ...rest, teTocaDesde: Object.fromEntries(dates) } : rest;
}

/**
 * Escribe el tablero que devuelve `change(raw)` con el candado. `change` recibe el tablero crudo leído adentro del candado
 * y devuelve `{ raw, lines, renew }` o `{ code, lines }` para no escribir; `renew` son las líneas de «Te toca» que vuelven
 * a contar desde ahora. Valida, numera, escribe aparte y renombra.
 */
// ── Las copias del tablero (historia 8.314) ──
// Antes de reemplazar el tablero, `save` y `restore` lo copian a `coordination/board-backups/`: así un tablero pisado
// (el 18/11 una prueba lo reemplazó con una fila) se recupera con `restore`. Se guardan las 30 más nuevas.
const BACKUPS_KEPT = 30;
const BACKUP_NAME = /^tablero-[\w.-]+\.json$/;
// el tope de `save`: de un tablero de 10 filas o más, uno con menos de la mitad no se guarda sin --allow-shrink
const SHRINK_MIN_ROWS = 10;
const backupsDir = (sdir) => path.join(paths(sdir).dir, 'board-backups');

/** Copia el texto del tablero actual. Devuelve el nombre de la copia; tira si no pudo. */
function backUp(sdir, text, now) {
  const dir = backupsDir(sdir);
  fs.mkdirSync(dir, { recursive: true });
  const base = `tablero-${new Date(now).toISOString().replace(/[:.]/g, '-')}`;
  let name = null;
  for (let i = 1; i < 1000 && !name; i++) {
    const candidate = `${base}${i === 1 ? '' : `-${i}`}.json`;
    try { fs.writeFileSync(path.join(dir, candidate), text, { flag: 'wx' }); name = candidate; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  if (!name) throw new Error('no encontré un nombre libre para la copia');
  const all = fs.readdirSync(dir).filter((f) => BACKUP_NAME.test(f)).sort((a, b) => fs.statSync(path.join(dir, a)).mtimeMs - fs.statSync(path.join(dir, b)).mtimeMs || a.localeCompare(b));
  for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) { try { fs.unlinkSync(path.join(dir, old)); } catch { /* la saca la próxima */ } }
  return name;
}

/**
 * Lo que `write` hace con el tablero leído, sin candado ni disco: aplica `change`, pone la fecha de alta que sale de la
 * nota, el tope de achicar, las reglas de las filas, los números y las fechas de «Te toca». Devuelve `{ code, lines,
 * problems? }` para no escribir, o `{ res, rows, saved, text, numbers }`. `current`: `{ raw, text }` del tablero;
 * `writtenAt`: la hora de su archivo; `recuperar`: si una fila nueva recupera por título un número sacado (el sitio no);
 * `tz`: la zona de las horas (sin ella, la del proceso).
 */
function prepare(current, numbers, change, { now = Date.now(), writtenAt = null, recuperar = true, tz = null, tope = false, allowShrink = false } = {}) {
  // antes de `change`, que puede cambiar el tablero leído
  const before = { keys: new Set(tocaKeys(current.raw)), dates: tocaDates(current.raw, now, tz), writtenAt };
  const antes = current.raw.pendientes.length;
  const res = change(current.raw, numbers, current.text);
  if (res.code != null) return res;
  const raw = res.raw;
  const rows = raw.pendientes;
  // una fila vieja sin fecha de alta toma la de su nota, si la tiene
  for (const r of rows) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || r.alta != null) continue;
    const alta = altaFromNote(r.nota, now, tz);
    if (alta) r.alta = alta;
  }
  if (tope && !allowShrink && antes >= SHRINK_MIN_ROWS && rows.length * 2 < antes) {
    return { code: 2, lines: [`⛔ no escribí nada: el tablero tiene ${antes} filas y el nuevo ${rows.length}, menos de la mitad. Si es a propósito, volvé a correrlo con --allow-shrink`] };
  }
  const problems = rowProblems(rows, numbers);
  if (problems.length) return { code: 2, lines: ['⛔ no escribí nada: estas filas rompen una regla', ...problemLines(problems)], problems };
  const n = numberRows(rows, numbers, { recuperar });
  // `restore` trae las fechas de «Te toca» de la copia: no se recalculan
  if (!res.keepDates) stampToca(raw, before, res.renew || [], now, tz);
  const saved = { ...raw, pendientes: rows };
  return { res, rows, saved, text: `${JSON.stringify(saved, null, 2)}\n`, numbers: n };
}

function write(sdir, change, { now = Date.now(), live = null, home = os.homedir(), beforeRename = null, afterRename = null, tope = false, allowShrink = false, respaldo = false } = {}) {
  // una prueba (TYCON_TEST_RUN=1) no escribe el tablero real de la máquina: lo pisó una el 18/11
  const prueba = require(path.join(__dirname, '..', '..', 'lib', 'lab-home.js')).pruebaSobreLoReal(sdir);
  if (prueba) return { code: 2, lines: [`⛔ ${prueba}: no escribí nada`] };
  return withLock(sdir, () => {
    let current;
    let numbers;
    let numbersText;
    try { current = readBoardRaw(sdir); numbers = readNumbers(sdir); numbersText = readJson(paths(sdir).numbers, null).text; } catch (e) { return { code: 2, lines: [`⛔ ${e.message}: no escribí nada`] }; }
    const ready = prepare(current, numbers, change, { now, writtenAt: boardWrittenAt(sdir), tope, allowShrink });
    if (ready.code != null) return ready;
    const { res, rows, saved, text, numbers: n } = ready;
    let copia = null;
    if (respaldo && current.text != null) {
      try { copia = backUp(sdir, current.text, now); } catch (e) { return { code: 2, lines: [`⛔ no pude copiar el tablero antes de reemplazarlo (${e.code || e.message}): no escribí nada`] }; }
    }
    const p = paths(sdir);
    // el contador va antes que el tablero: un tablero con números que el contador no tiene los daría otra vez. Si el
    // tablero no se escribe, el contador vuelve a como estaba y esos números no se gastan
    const undoNumbers = () => { try { if (numbersText == null) fs.unlinkSync(p.numbers); else writeAtomic(p.numbers, numbersText); } catch { /* el próximo guardado lo recupera por título */ } };
    writeAtomic(p.numbers, `${JSON.stringify(n.numbers, null, 2)}\n`);
    const tmp = `${p.board}.${process.pid}.tmp`;
    let again = null;
    try {
      fs.writeFileSync(tmp, text);
      if (beforeRename) beforeRename();
      try { again = fs.readFileSync(p.board, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (again !== current.text) { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } undoNumbers(); return { code: 2, lines: ['⛔ el tablero cambió mientras guardaba: volvé a correrlo'] }; }
      renameRetrying(tmp, p.board);
    } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } undoNumbers(); throw e; }
    writeAtomic(p.print, `${JSON.stringify({ sha: sha(text), at: new Date(now).toISOString() })}\n`);
    const lines = [...(res.lines || [])];
    if (copia) lines.push(`copié el tablero anterior: ${copia} (board.js restore ${copia} lo vuelve)`);
    if (afterRename) lines.push(...afterRename(rows));
    // la foto del día con lo que queda; si no se puede anotar, el tablero ya quedó guardado
    try { keepPhoto(sdir, rows, now); } catch (e) { lines.push(`⚠️ no anoté la foto del día (${e.message})`); }
    if (n.numeradas.length) lines.push(`numeré ${n.numeradas.length}: ${n.numeradas.join(', ')}`);
    if (n.recuperadas.length) lines.push(`recuperé por su título: ${n.recuperadas.join(', ')}`);
    lines.push(...quienWarnings(rows, live || liveSessions(home, sdir)));
    lines.push(...tocaWarning(saved, { now, writtenAt: now }));
    return { code: 0, lines: [`✅ tablero guardado (${rows.length} filas)`, ...lines] };
  });
}

// la huella de lo que se leyó del tablero; sin tablero, la de un texto vacío
const baseOf = (text) => sha(text == null ? '' : text);
const BASE_FORM = /^[0-9a-f]{64}$/;

/** El tablero en un archivo aparte nuevo, con la huella de lo que se leyó en `meta.base`. No pisa un archivo. */
function exportTo(sdir, to) {
  const file = path.resolve(String(to || ''));
  if (!to) return { code: 2, lines: ['⛔ export va con --to <archivo aparte>'] };
  if (file === path.resolve(paths(sdir).board)) return { code: 2, lines: ['⛔ el archivo aparte no es el tablero: elegí otro, fuera de la carpeta de estado'] };
  if (fs.existsSync(file)) return { code: 2, lines: [`⛔ ${file} ya existe: no lo piso. Exportá a otro archivo`] };
  let current;
  try { current = readBoardRaw(sdir); } catch (e) { return { code: 2, lines: [`⛔ ${e.message}: no exporté nada`] }; }
  const meta = metaOf(current.raw) || {};
  const out = { ...current.raw, meta: { ...meta, base: baseOf(current.text) } };
  try { writeAtomic(file, `${JSON.stringify(out, null, 2)}\n`); } catch (e) { return { code: 2, lines: [`⛔ no pude escribir ${file} (${e.code || e.message})`] }; }
  return { code: 0, lines: [`✅ exporté el tablero (${current.raw.pendientes.length} filas) a ${file}: cambialo y guardalo con board.js save --from ${file}`] };
}

/**
 * El tablero entero, desde lo que armó la coordinadora. Con `checkBase` (lo pide `save --from`), el archivo tiene que
 * traer en `meta.base` la huella del tablero de ahora, comparada adentro del candado; sin base, sólo con `force`. La base
 * se saca antes de guardar.
 */
function save(sdir, raw, opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw.pendientes != null && !Array.isArray(raw.pendientes))) return { code: 2, lines: ['⛔ el archivo no es un tablero: un objeto con «pendientes», una lista'] };
  const { checkBase = false, force = false, ...rest } = opts;
  const meta = metaOf(raw);
  const hasBase = !!meta && Object.prototype.hasOwnProperty.call(meta, 'base');
  let clean = { ...raw };
  if (hasBase) {
    const { base: _base, ...others } = meta;
    clean = { ...raw, meta: others };
    if (!Object.keys(others).length) delete clean.meta;
  }
  return write(sdir, (current, _numbers, text) => {
    if (checkBase) {
      if (!hasBase && !force) return { code: 2, lines: ['⛔ no escribí nada: el archivo viene sin la base de lo que leíste (meta.base), y podría pisar lo que otra sesión agregó. Sacalo con board.js export --to <archivo>; si es a propósito, --force'] };
      if (hasBase && (typeof meta.base !== 'string' || !BASE_FORM.test(meta.base))) return { code: 2, lines: ['⛔ no escribí nada: la base del archivo (meta.base) no es una huella. Sacá uno nuevo con board.js export --to <archivo>'] };
      if (hasBase && meta.base !== baseOf(text)) return { code: 2, lines: ['⛔ no escribí nada: el tablero cambió desde que lo exportaste (otra sesión agregó o cambió una fila) y tu archivo lo pisaría. Sacá el de ahora con board.js export --to <otro archivo> y pasale tus cambios'] };
    }
    return { raw: { ...clean, pendientes: (clean.pendientes || []).map((r) => (r && typeof r === 'object' ? { ...r } : r)) } };
  }, { ...rest, tope: true, respaldo: true });
}

/** Las copias del tablero, de la más nueva a la más vieja, con sus filas y cuántas siguen abiertas. */
function backups(sdir) {
  let names;
  try { names = fs.readdirSync(backupsDir(sdir)).filter((f) => BACKUP_NAME.test(f)); } catch (e) {
    if (e.code === 'ENOENT') return { code: 0, lines: ['no hay copias del tablero'] };
    return { code: 2, lines: [`⛔ no pude leer las copias (${e.code || e.message})`] };
  }
  if (!names.length) return { code: 0, lines: ['no hay copias del tablero'] };
  const rows = names.map((name) => {
    const file = path.join(backupsDir(sdir), name);
    let st = null;
    let v = null;
    try { st = fs.statSync(file); v = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* se lista como ilegible */ }
    return { name, at: st ? st.mtimeMs : 0, pend: v && Array.isArray(v.pendientes) ? v.pendientes : null };
  }).sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
  return { code: 0, lines: rows.map((r) => (r.pend ? `${r.name} — ${r.pend.length} filas, ${r.pend.filter((p) => p && p.estado !== 'hecho').length} abiertas, de las ${localIso(r.at).replace('T', ' ')}` : `${r.name} — no se puede leer`)) };
}

/** Vuelve el tablero a una copia, con sus números y las fechas de «Te toca». Antes copia el actual. */
function restore(sdir, name, opts = {}) {
  const n = String(name || '');
  if (!BACKUP_NAME.test(n) || path.basename(n) !== n) return { code: 2, lines: [`⛔ «${n}» no es el nombre de una copia (board.js backups las lista): no escribí nada`] };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(backupsDir(sdir), n), 'utf8')); } catch (e) { return { code: 2, lines: [`⛔ la copia ${n} no se pudo leer (${e.code || e.message}): no escribí nada`] }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.pendientes)) return { code: 2, lines: [`⛔ la copia ${n} no es un tablero: no escribí nada`] };
  return write(sdir, () => ({ raw, keepDates: true, lines: [`volví el tablero a la copia ${n}`] }), { ...opts, respaldo: true });
}

/**
 * Los campos a una fila, desde `[[campo, valor], …]`. Un valor vacío (o null) saca el campo; `pedido` en texto es
 * `repo#12` (en objeto, `{ repo, numero }`, como lo manda el sitio); `orden` es un número.
 */
function applyValues(r, entries) {
  for (const [k, v] of entries) {
    if (!FIELDS.includes(k)) return `no conozco el campo «${k}»: van ${FIELDS.join(', ')}`;
    if (v === '' || v == null) { delete r[k]; continue; }
    if (k === 'pedido' && typeof v === 'string') {
      const m = /^(.+)#(\d+)$/.exec(v);
      if (!m) return 'el pedido va como repo#número';
      r.pedido = { repo: m[1].trim(), numero: Number(m[2]) };
    } else if (k === 'orden') {
      if (typeof v === 'boolean' || !Number.isFinite(Number(v))) return 'el orden es un número';
      r.orden = Number(v);
    } else r[k] = v;
  }
  return null;
}

// `campo=valor` a una fila. `pedido=repo#12` es `{ repo, numero }`; `orden` es un número; `campo=` lo saca.
function applyFields(r, pairs) {
  return applyValues(r, pairs.map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)]; }));
}
// los campos como los da la línea de comandos (`campo=valor`) o como los manda el sitio (un objeto)
const entriesOf = (campos) => (Array.isArray(campos) ? null : Object.entries(campos && typeof campos === 'object' ? campos : {}));
const applyCampos = (r, campos) => (Array.isArray(campos) ? applyFields(r, campos) : applyValues(r, entriesOf(campos)));

function findRow(raw, id) {
  const want = taskId(id);
  return want ? raw.pendientes.find((r) => r && r.id === want) : null;
}
const noRow = (id) => ({ code: 2, lines: [`⛔ no hay una fila ${taskId(id) || id} en el tablero`] });

/**
 * Las deudas que acompañan a una fila de trabajo (las filas `pendiente/deuda` cuya nota empieza por «enlazada a <id>»,
 * como las deja la puerta de los pendientes) se cierran con ella, en el mismo cambio. Devuelve cuántas cerró.
 */
/** ¿La fila `d` es una deuda que nace enlazada a una fila de trabajo que ya está hecha? */
function enlazadaAHecha(rows, d) {
  const e = d && d.tema === 'pendiente/deuda' && typeof d.nota === 'string' ? d.nota.match(/^enlazada a (T-\d+)(?![\w-])/) : null;
  return !!(e && rows.some((x) => x && x.id === e[1] && x.estado === 'hecho'));
}

function cerrarEnlazadas(rows, id, realIso) {
  if (!id) return 0;
  const marca = new RegExp(`^enlazada a ${String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  let n = 0;
  for (const d of rows) {
    if (!d || d.estado === 'hecho' || d.tema !== 'pendiente/deuda' || typeof d.nota !== 'string' || !marca.test(d.nota)) continue;
    d.estado = 'hecho';
    d.realIso = realIso;
    n++;
  }
  return n;
}

/**
 * Los cambios del tablero sin disco: reciben el tablero crudo y devuelven `{ raw, … }` o `{ code, lines }` para no
 * escribir. Los usan los comandos de la máquina (dentro de `write`) y el tablero del sitio. `campos`: `campo=valor` o un
 * objeto. `tz`: la zona de las horas.
 */
const changes = {
  // `pideCorto`: la máquina pide el título corto en cada alta (T-731); el sitio no, así una máquina con el arnés de antes
  // no queda sin poder sumar filas cuando el sitio se actualiza primero
  add(raw, campos, { now = Date.now(), tz = null, pideCorto = true } = {}) {
    const r = {};
    const bad = applyCampos(r, campos);
    if (bad) return { code: 2, lines: [`⛔ ${bad}`] };
    if (!str(r.titulo)) return { code: 2, lines: ['⛔ una fila nueva lleva titulo=…'] };
    const corto = cortoProblem(r.corto, { nueva: pideCorto });
    if (corto) return { code: 2, lines: [`⛔ ${corto}`] };
    if (r.alta == null) r.alta = localDay(now, tz);
    // una sola fila abierta por historia: si ya hay, se cambia esa
    const same = r.historia ? raw.pendientes.find((x) => x && x.historia === r.historia && x.estado !== 'hecho') : null;
    if (same) return { code: 2, lines: [`⛔ ya hay una fila abierta de la historia ${r.historia}: ${nameOf(same)}. Cambiala con set ${same.id || ''}`.trim()] };
    // una deuda enlazada a una fila de trabajo que ya terminó nace cerrada, como si se hubiera cerrado con ella
    if (r.estado !== 'hecho' && enlazadaAHecha(raw.pendientes, r)) { r.estado = 'hecho'; r.realIso = localIso(now, tz); }
    return { raw: { ...raw, pendientes: [...raw.pendientes, r] }, row: r };
  },
  set(raw, id, campos) {
    const r = findRow(raw, id);
    if (!r) return noRow(id);
    const antes = r.estado;
    const bad = applyCampos(r, campos);
    if (bad) return { code: 2, lines: [`⛔ ${bad}`] };
    // pasar una fila de trabajo a hecho a mano cierra sus deudas enlazadas, igual que close
    const n = antes !== 'hecho' && r.estado === 'hecho' ? cerrarEnlazadas(raw.pendientes, r.id, r.realIso || localIso(Date.now())) : 0;
    return { raw, row: r, ...(n ? { lines: [`cerré también ${n} deuda(s) enlazada(s) a ${r.id}`] } : {}) };
  },
  close(raw, id, { real = null, now = Date.now(), tz = null } = {}) {
    const r = findRow(raw, id);
    if (!r) return noRow(id);
    r.estado = 'hecho';
    r.realIso = real || localIso(now, tz);
    const n = cerrarEnlazadas(raw.pendientes, r.id, r.realIso);
    return { raw, row: r, ...(n ? { lines: [`cerré también ${n} deuda(s) enlazada(s) a ${r.id}`] } : {}) };
  },
  drop(raw, id) {
    const r = findRow(raw, id);
    if (!r) return noRow(id);
    if (r.historia) return { code: 2, lines: [`⛔ ${r.id} es de la historia ${r.historia}: se cierra con close. Sacada con drop, sync la volvería a crear mientras su sesión siga trabajando`] };
    return { raw: { ...raw, pendientes: raw.pendientes.filter((x) => x !== r) }, row: r, lines: [`saqué ${nameOf(r)} sin darla por terminada: sacala también de tu archivo aparte, o el próximo save --from la devuelve`] };
  },
  dueConfirm(raw, id) {
    const key = tocaKeyOf(raw, id);
    return key ? { raw, renew: [key], lines: [`confirmé ${id}: vuelve a contar desde ahora`] } : tocaUnknown(id);
  },
  dueDrop(raw, id) {
    const key = tocaKeyOf(raw, id);
    if (!key) return tocaUnknown(id);
    const meta = metaOf(raw);
    return { raw: { ...raw, meta: { ...meta, teToca: meta.teToca.filter((line) => str(line) !== key) } }, lines: [`saqué ${id}: sacala también de tu archivo aparte, o el próximo save --from la devuelve con su fecha`] };
  },
  // la fecha de arranque del pronóstico de pendientes (historia 8.339): una fecha rota lo dejaría en «sin dato» para siempre
  setMeta(raw, key, value) {
    const problem = metaProblem(key, value);
    if (problem) return { code: 2, lines: [`⛔ ${problem}: no escribí nada`] };
    return { raw: { ...raw, meta: { ...(metaOf(raw) || {}), [key]: value } }, lines: [`anoté ${key} = ${value}`] };
  },
};

// las claves de `meta` que se escriben con set-meta, y cómo tiene que ser su valor
const META_KEYS = ['pronosticoDesde'];
const SET_META_USAGE = 'uso: board.js set-meta pronosticoDesde <AAAA-MM-DD>';
function metaProblem(key, value) {
  if (!META_KEYS.includes(key)) return `set-meta no acepta la clave «${key == null ? '' : key}» (sólo ${META_KEYS.join(', ')}). ${SET_META_USAGE}`;
  if (typeof value !== 'string' || !DAY_FORM.test(value)) return `«${value == null ? '' : value}» no es una fecha AAAA-MM-DD. ${SET_META_USAGE}`;
  if (!validDay(value)) return `la fecha ${value} no existe`;
  return null;
}

function setMeta(sdir, key, value, { extra = 0, ...opts } = {}) {
  if (extra > 0) return { code: 2, lines: [`⛔ ${SET_META_USAGE}`] };
  // antes del candado: un pedido mal escrito no toca el tablero
  const problem = metaProblem(key, value);
  if (problem) return { code: 2, lines: [`⛔ ${problem}: no escribí nada`] };
  return write(sdir, (raw) => changes.setMeta(raw, key, value), opts);
}

function add(sdir, pairs, opts = {}) {
  return write(sdir, (raw) => changes.add(raw, pairs, { now: opts.now || Date.now() }), opts);
}

function set(sdir, id, pairs, opts = {}) {
  return write(sdir, (raw) => changes.set(raw, id, pairs), opts);
}

function close(sdir, id, { real = null, ...opts } = {}) {
  if (real != null && !validLocalHour(real)) return { code: 2, lines: ['⛔ --real va como AAAA-MM-DDTHH:MM, con una hora que exista'] };
  return write(sdir, (raw) => changes.close(raw, id, { real, now: opts.now || Date.now() }), opts);
}

/**
 * Saca una fila sin darla por terminada: no pasa por «hecho», así que no aparece en «Terminados hoy» ni en «Hechos». Sirve
 * para una fila que no debía estar (la escribió una prueba, por ejemplo); quien la saca da el motivo, que queda en el
 * registro de hechos. Una fila con `historia` no se saca así: `sync` la volvería a crear mientras su sesión trabaje, y se
 * cierra con `close`. El contador de números no se toca: el mismo título recupera su número, como cualquier fila sin `id`.
 */
function drop(sdir, id, motivo, opts = {}) {
  const why = str(motivo);
  if (!why) return { code: 2, lines: ['⛔ drop va con --reason "<por qué sale>": no escribí nada'] };
  let gone = null;
  let logAviso = null;
  const now = opts.now || Date.now();
  const res = write(sdir, (raw) => {
    const out = changes.drop(raw, id);
    if (out.code == null) gone = out.row;
    return out;
  }, {
    ...opts,
    afterRename: () => {
      const a = appendFacts(sdir, [{ id: gone.id, tipo: 'descartada', clave: `descartada:${gone.id}`, titulo: str(gone.titulo), motivo: why, hora: localIso(now), anotado: new Date(now).toISOString() }]);
      logAviso = a.aviso;
      return a.lines;
    },
  });
  return logAviso ? { ...res, lines: [...res.lines, `⚠️ ${logAviso}`] } : res;
}

/** Valida el tablero que hay, sin escribir. */
function check(sdir, { now = Date.now() } = {}) {
  let current;
  let numbers;
  try { current = readBoardRaw(sdir); numbers = readNumbers(sdir); } catch (e) { return { code: 2, lines: [`⛔ ${e.message}`] }; }
  const ps = rowProblems(current.raw.pendientes, numbers);
  const sin = current.raw.pendientes.filter((r) => r && !r.id);
  if (sin.length) ps.push({ fila: sin.map(nameOf).join(', '), regla: 'sin número: sacalo con board.js export --to <archivo aparte> y guardalo una vez con board.js save --from <ese archivo>' });
  const warning = tocaWarning(current.raw, { now, writtenAt: boardWrittenAt(sdir) });
  return ps.length ? { code: 2, lines: ['⛔ el tablero tiene filas que rompen una regla', ...problemLines(ps), ...warning] } : { code: 0, lines: [`✅ el tablero está sano (${current.raw.pendientes.length} filas)`, ...warning] };
}

function ageText(ms) {
  if (ms == null) return 'sin fecha conocida';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `hace ${hours} h` : `hace ${Math.floor(hours / 24)} d`;
}

/** Lista las líneas de «Te toca», sin escribir. */
function toca(sdir, { now = Date.now() } = {}) {
  let current;
  try { current = readBoardRaw(sdir); } catch (e) { return { code: 2, lines: [`⛔ ${e.message}`] }; }
  const { lineas } = tocaState(current.raw, { now, writtenAt: boardWrittenAt(sdir) });
  if (!lineas.length) return { code: 0, lines: ['no hay líneas en «Te toca»'] };
  return { code: 0, lines: lineas.map((l) => `${l.id} · ${ageText(l.edadMs)} · ${l.vencida ? 'vencida' : 'vigente'} · ${l.clave}`) };
}

const tocaKeyOf = (raw, id) => tocaKeys(raw).find((key) => tocaId(key) === id) || null;
const tocaUnknown = (id) => ({ code: 2, lines: [`⛔ no hay una línea ${id} en «Te toca»`, TOCA_USAGE] });

function tocaConfirm(sdir, id, opts = {}) {
  return write(sdir, (raw) => changes.dueConfirm(raw, id), opts);
}

function tocaDrop(sdir, id, opts = {}) {
  return write(sdir, (raw) => changes.dueDrop(raw, id), opts);
}

// Lo que está mal en los argumentos de `due`; null si se puede correr.
function tocaArgsProblem([sub, id, ...extra]) {
  if (sub == null) return null;
  if (sub !== 'confirm' && sub !== 'drop') return `«due» no tiene el subcomando «${sub}»`;
  if (!id) return `«due ${sub}» va con el identificador de la línea`;
  return extra.length ? `sobran argumentos: ${extra.join(' ')}` : null;
}

// ── Los hechos ───────────────────────────────────────────────────────────────────────────────────────────────────────

const samePr = (a, b) => a && b && str(a.repo).toLowerCase() === str(b.repo).toLowerCase() && Number(a.numero) === Number(b.numero);
const openRow = (r) => r && r.estado !== 'hecho';
// lo que sale de no ver algo: con una lectura incompleta no se aplica
const fromAbsence = (f, r) => f.tipo === 'abandonado' || f.tipo === 'cortada' || (f.tipo === 'curso' && r && r.estado === 'firma');

/**
 * Los hechos de merge de cada trabajo: `[{ historia?, tarea?, pedidos: [{ repo, numero, state, mergedAt }] }]`. Sale un
 * hecho sólo cuando entraron todos sus pedidos y no queda ninguno abierto, con la hora del último.
 */
function mergeFacts(works) {
  const out = [];
  for (const w of works) {
    const ps = (w.pedidos || []).filter((p) => p && p.state);
    if (!ps.length || ps.some((p) => p.state !== 'merged')) continue;
    const last = ps.reduce((a, b) => (b.mergedAt > a.mergedAt ? b : a));
    out.push({ tipo: 'merge', clave: `merge:${ps.map((p) => `${str(p.repo).toLowerCase()}#${p.numero}`).sort().join(',')}`, ...(w.historia ? { historia: w.historia } : {}), ...(w.tarea ? { tarea: w.tarea } : {}), pedido: { repo: last.repo, numero: last.numero }, at: last.mergedAt });
  }
  return out;
}

// La fila de un hecho: por su número, por su pedido, o la abierta más vieja de su historia. `nueva`: no hay ninguna fila
// de esa historia y el hecho dice que arrancó.
function rowOfFact(rows, f) {
  if (f.tarea) return { row: rows.find((r) => r.id === f.tarea) || null };
  if (f.pedido) { const r = rows.find((x) => samePr(x.pedido, f.pedido)); if (r) return { row: r }; }
  if (!f.historia) return { row: null };
  const ofStory = rows.filter((r) => r.historia === f.historia);
  const open = ofStory.filter(openRow).sort((a, b) => (numOf(a.id) || Infinity) - (numOf(b.id) || Infinity));
  if (open.length) return { row: open[0] };
  return { row: null, nueva: !ofStory.length && f.tipo === 'curso' };
}

// el peso de cada hecho cuando varios caen en la misma fila: lo que la cierra, después lo que la frena, después la espera
// del dueño y por último el trabajo
// `reabierta` (T-731): una fila cerrada por sus pedidos vuelve a «curso» cuando aparece otro pedido abierto que la declara
// `sin-declarar` (T-941): entró el pedido de la fila y no la declara con «Cierra: T-n»; la frena, no la cierra
const FACT_WEIGHT = { reabierta: 7, merge: 6, 'sin-declarar': 5, abandonado: 4, cortada: 3, firma: 2, curso: 1 };

// los pedidos de la clave del merge que cerró la fila: «merge:repo-a#901,repo-b#77»
const closingPrs = (r) => { const c = r && r.ultimoHecho && typeof r.ultimoHecho.clave === 'string' ? r.ultimoHecho.clave : ''; return c.startsWith('merge:') ? c.slice(6).split(',') : null; };
/** ¿El hecho `reabierta` vale para esta fila? Sólo una hecha por un merge, y con un pedido que no es de los que la cerraron. */
function reopens(r, f) {
  const prs = closingPrs(r);
  if (!prs || r.estado !== 'hecho' || !f.pedido || r.pedido) return false;
  return !prs.includes(`${str(f.pedido.repo).toLowerCase()}#${f.pedido.numero}`);
}

/**
 * ¿El hecho puede mover esta fila? Una ficha de la puerta de los pendientes es de una sesión sólo si la tomó (pending.js
 * take): nombrarla en lo que hace (una ficha que cita al pasar) no se la da, ni se la saca a la que la tiene. La mueve su
 * dueña, o la sesión que la dejó al pararse («Sin sesión: se paró <nombre>.», de freeRows) y la retoma. Las demás filas,
 * cualquier hecho.
 */
function doorAdmits(row, f) {
  if (!str(row.tema).startsWith('pendiente/') || (f.tipo !== 'curso' && f.tipo !== 'firma')) return true;
  if (sameSession(row.quien, f.quien)) return true;
  const name = sessionOfQuien(f.quien).toLowerCase();
  return !!name && /^sin sesión$/i.test(str(row.quien)) && str(row.falta).toLowerCase().startsWith(`sin sesión: se paró ${name}.`);
}

// la historia de una ficha de la puerta de los pendientes: el último renglón «historia <id>» de su nota, que la puerta
// escribe al final
const DOOR_STORY = /^historia (\S+)$/;
// una nota de la oficina en una ficha de la puerta, como la escribe doorNote
const OFFICE_NOTE = /^\[nota \d\d\/\d\d \d\d:\d\d, oficina\] /;

// los pedidos de la clave de un «sin-declarar»: «sin-declarar:repo-a#901,repo-b#77»; null si la clave es de otro hecho
const UNDECLARED = 'sin-declarar:';
const undeclaredPrs = (clave) => (typeof clave === 'string' && clave.startsWith(UNDECLARED) ? clave.slice(UNDECLARED.length).split(',').filter(Boolean) : null);
/**
 * ¿La fila ya sabe de este «sin-declarar»? Cada máquina arma la clave con los pedidos que ella recuerda de la fila, así
 * que el mismo hecho llega al sitio con claves distintas («#3003» de una, «#3001,#3003» de otra). Comparadas enteras, cada
 * foto de una máquina deshacía la de la otra y la fila se reescribía sin fin (T-1633). Lo ya dicho son los pedidos del
 * último «sin-declarar» de la fila: un hecho que no trae ninguno nuevo no la mueve.
 */
function alreadyUndeclared(r, f) {
  const antes = undeclaredPrs(r.ultimoHecho && r.ultimoHecho.clave);
  const ahora = f.tipo === 'sin-declarar' ? undeclaredPrs(f.clave) : null;
  return !!antes && !!ahora && ahora.every((p) => antes.includes(p));
}
/** La clave que queda en la fila: la del hecho, y en un «sin-declarar» que sigue a otro, los pedidos de los dos. */
function factKey(r, f) {
  const antes = undeclaredPrs(r.ultimoHecho && r.ultimoHecho.clave);
  const ahora = f.tipo === 'sin-declarar' ? undeclaredPrs(f.clave) : null;
  return antes && ahora ? `${UNDECLARED}${[...new Set([...antes, ...ahora])].sort().join(',')}` : f.clave;
}
/**
 * La nota de una ficha de la puerta de los pendientes con el aviso de un hecho como una nota más, firmada por la oficina,
 * antes de la historia: el detalle, las notas de antes y la historia siguen (T-1616). Pisar la nota desataba la ficha
 * de su historia y borraba su detalle. Si no entra en el tope, se acorta el final de lo de antes: el principio
 * («enlazada a T-n») y la historia quedan.
 */
function doorNote(antes, texto, at, tz) {
  const partes = (typeof antes === 'string' ? antes : '').split(' · ');
  let i = partes.length - 1;
  while (i >= 0 && !DOOR_STORY.test(partes[i])) i--;
  const cola = i >= 0 ? ` · ${partes[i]}` : '';
  const resto = i >= 0 ? [...partes.slice(0, i), ...partes.slice(i + 1)] : partes;
  // el mismo aviso de la oficina ya está en la nota: decirlo otra vez sólo le saca lugar al detalle
  if (resto.some((x) => OFFICE_NOTE.test(x) && x.slice(x.indexOf('] ') + 2) === texto)) return typeof antes === 'string' ? antes : '';
  const cuerpo = Array.from(resto.join(' · '));
  const iso = localIso(at, tz);
  const linea = `[nota ${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11)}, oficina] ${texto}`;
  const sobra = cuerpo.length + 3 + Array.from(linea).length + cola.length - TEXT_MAX;
  const base = sobra > 0 ? (cuerpo.length - sobra - 1 > 0 ? `${cuerpo.slice(0, cuerpo.length - sobra - 1).join('')}…` : '') : cuerpo.join('');
  return `${base.trim() ? `${base} · ` : ''}${linea}${cola}`;
}

function applyFact(r, f, { tz = null, maquina = null } = {}) {
  // una sesión retomó la fila: lo que dejó freeRows («Sin sesión: …») ya no es lo que falta
  if ((f.tipo === 'curso' || f.tipo === 'firma') && /^Sin sesión:/.test(str(r.falta))) delete r.falta;
  // la misma sesión con su máquina («Carpincho (macbook)», de pending.js take) no pierde la máquina
  const quien = f.quien && !sameSession(r.quien, f.quien) ? f.quien : null;
  // en una ficha de la puerta el aviso es una nota más; en una fila de trabajo, la nota
  const door = str(r.tema).startsWith('pendiente/');
  const clave = factKey(r, f);
  const avisar = (texto) => { r.nota = door ? doorNote(r.nota, texto, f.at, tz) : texto; };
  if (f.tipo === 'curso') { r.estado = 'curso'; if (quien) r.quien = quien; } else if (f.tipo === 'firma') { r.estado = 'firma'; if (quien) r.quien = quien; } else if (f.tipo === 'merge') { r.estado = 'hecho'; r.realIso = localIso(f.at, tz); } else if (f.tipo === 'sin-declarar') { r.estado = 'riesgo'; avisar(`entró #${f.pedido.numero} sin declararla: cerrala o seguila`); } else if (f.tipo === 'abandonado') { r.estado = 'riesgo'; avisar(`pedido abandonado a las ${hhmm(f.at, tz)}`); } else if (f.tipo === 'cortada') { r.estado = 'riesgo'; avisar(`la ejecución se cortó a las ${hhmm(f.at, tz)}`); } else if (f.tipo === 'reabierta') {
    r.estado = 'curso';
    delete r.realIso;
    const marca = `reabierta: pedido ${f.pedido.numero}`;
    const antes = str(r.nota);
    if (door) r.nota = doorNote(r.nota, marca, f.at, tz);
    else if (!antes.startsWith(marca)) r.nota = Array.from(`${marca}${antes ? ` · ${antes}` : ''}`).slice(0, TEXT_MAX).join('');
  } else return false;
  r.ultimoHecho = { clave, at: localIso(f.at, tz), ...(maquina ? { maquina } : {}) };
  return true;
}

/**
 * Los hechos de una foto aplicados al tablero crudo, sin disco: `{ raw, applied, lines }`, o `{ code: 0, lines }` si no
 * movió nada. Sin `maquina` (la máquina sola) es lo de siempre. Con `maquina` (el sitio, la de la clave que mandó la foto)
 * cada fila movida anota esa máquina, y lo que sale de no ver algo (ausencia) mueve sólo una fila de esa misma máquina,
 * con la lectura completa o no: una máquina no ve las sesiones de otra.
 */
function factsChange(raw, usable, { complete = false, maquina = null, now = Date.now(), tz = null } = {}) {
  const rows = raw.pendientes;
  const applied = [];
  // un solo hecho por fila en cada foto, el de más peso, en cualquier orden: dos sesiones sobre la misma fila no la
  // hacen ir y venir entre fotos
  const best = new Map();
  for (const f of usable) {
    const { row, nueva } = rowOfFact(rows, f);
    // antes de competir por la fila: el hecho de una sesión ajena no le gana al de la dueña
    if (row && !doorAdmits(row, f)) continue;
    const target = row || (nueva ? `nueva:${f.historia}` : null);
    if (!target) continue;
    const prev = best.get(target);
    if (!prev || FACT_WEIGHT[f.tipo] > FACT_WEIGHT[prev.tipo] || (FACT_WEIGHT[f.tipo] === FACT_WEIGHT[prev.tipo] && f.clave < prev.clave)) best.set(target, f);
  }
  for (const [target, f] of best) {
    if (typeof target === 'string') {
      const r = { titulo: str(f.titulo) || `Historia ${f.historia}`, corto: `Historia ${f.historia}`, historia: f.historia, estado: 'curso', grupo: 'Hoy', alta: localDay(now, tz), ...(f.quien ? { quien: f.quien } : {}), ultimoHecho: { clave: f.clave, at: localIso(f.at, tz), ...(maquina ? { maquina } : {}) } };
      rows.push(r);
      applied.push({ r, f });
      continue;
    }
    const row = target;
    if (row.ultimoHecho && row.ultimoHecho.clave === f.clave) continue;
    if (alreadyUndeclared(row, f)) continue;
    if (f.tipo === 'reabierta' ? !reopens(row, f) : row.estado === 'hecho') continue;
    // ya está como ese hecho la deja: no se reescribe
    if ((f.tipo === 'curso' || f.tipo === 'firma') && row.estado === f.tipo && (!f.quien || sameSession(row.quien, f.quien))) continue;
    if (fromAbsence(f, row) && (maquina ? !(row.ultimoHecho && row.ultimoHecho.maquina === maquina) : !complete)) continue;
    if (applyFact(row, f, { tz, maquina })) {
      applied.push({ r: row, f });
      if (row.estado === 'hecho') cerrarEnlazadas(rows, row.id, row.realIso);
    }
  }
  if (!applied.length) return { code: 0, lines: ['sin hechos nuevos'] };
  return { raw, applied, lines: [`moví ${applied.length} fila(s) con los hechos`] };
}

function readFacts(sdir) {
  try { const v = JSON.parse(fs.readFileSync(paths(sdir).facts, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; }
}

/**
 * Suma entradas al registro de hechos, con el candado tomado. Uno roto no se pisa: se aparta en `.bak` y se empieza otro.
 * Devuelve `{ lines, aviso }`: lo que pasó con el registro, si no fue lo normal.
 */
function appendFacts(sdir, entries) {
  const file = paths(sdir).facts;
  const lines = [];
  let log = [];
  let raw = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return { lines, aviso: `el registro de hechos no se pudo leer (${e.code || e.message})` }; }
  if (raw != null) {
    let v;
    try { v = JSON.parse(raw); } catch { v = null; }
    if (Array.isArray(v)) log = v;
    else {
      try { fs.renameSync(file, `${file}.bak`); } catch (e) { return { lines, aviso: `el registro de hechos estaba roto y no se pudo apartar (${e.code || e.message})` }; }
      lines.push(`el registro de hechos estaba roto: lo dejé en ${path.basename(file)}.bak y empecé otro`);
    }
  }
  try { writeAtomic(file, `${JSON.stringify([...log, ...entries].slice(-FACTS_KEPT), null, 2)}\n`); } catch (e) { return { lines, aviso: `el registro de hechos no se pudo escribir (${e.code || e.message})` }; }
  return { lines, aviso: null };
}

/** El último hecho que movió una fila, en una línea; null si no hay. */
function lastFactLine(sdir, id) {
  const e = [...readFacts(sdir)].reverse().find((x) => x.id === id);
  // la hora local se anota entera (AAAA-MM-DDTHH:MM): a la persona le basta la hora
  const hora = /^\d{4}-\d\d-\d\dT(\d\d:\d\d)/.exec(String(e && e.hora));
  return e ? `último hecho: ${e.clave} (${e.tipo}) a las ${hora ? hora[1] : e.hora}` : null;
}

/**
 * Aplica los hechos de la foto. `{ code, written, lines, aviso }`: `aviso` es lo que la oficina dice una vez cuando no
 * pudo escribir (un tablero sin números o roto, el candado).
 */
function sync(sdir, facts, { complete = false, now = Date.now(), ...opts } = {}) {
  const checked = check(sdir, { now });
  if (checked.code !== 0) return { code: 2, written: false, lines: checked.lines, aviso: 'el tablero no se movió solo: tiene filas sin número o que rompen una regla; corré board.js check' };
  const usable = (facts || []).filter((f) => f && f.clave && Number.isFinite(f.at));
  // sin hechos no se toma el candado: la oficina vigila la carpeta y cada foto pediría otra
  if (!usable.length) return { code: 0, written: false, lines: ['sin hechos nuevos'] };
  let applied = [];
  let logAviso = null;
  const res = write(sdir, (raw) => {
    const out = factsChange(raw, usable, { complete, now });
    if (out.applied) applied = out.applied;
    return out;
  }, {
    now,
    ...opts,
    live: opts.live || [],
    // el registro, con el mismo candado: dos que mueven el tablero a la vez no se pisan las entradas
    afterRename: () => {
      const r = appendFacts(sdir, applied.map(({ r: fila, f }) => ({ id: fila.id, tipo: f.tipo, clave: f.clave, hora: localIso(f.at), anotado: new Date(now).toISOString() })));
      logAviso = r.aviso;
      return r.lines;
    },
  });
  const written = res.code === 0 && applied.length > 0 && !/sin hechos nuevos/.test(res.lines[0]);
  if (res.code !== 0) return { ...res, written, aviso: `el tablero no se movió solo: ${res.lines.join(' ').replace(/^⛔\s*/, '')}` };
  return { ...res, written, ...(logAviso ? { aviso: logAviso } : {}) };
}

/**
 * La huella anotada y la del archivo: `{ cambiado, at }`. Sin huella anotada (nunca se escribió con el comando), null.
 * Una huella o un tablero que no se pueden leer no son «sin huella»: `{ ilegible: true, motivo }`.
 */
function printCheck(sdir) {
  const p = paths(sdir);
  let print;
  try { print = JSON.parse(fs.readFileSync(p.print, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    return { ilegible: true, motivo: `la huella (${e.code || 'rota'})` };
  }
  if (!print || typeof print.sha !== 'string') return { ilegible: true, motivo: 'la huella (sin sha)' };
  let text;
  let mtime;
  try { text = fs.readFileSync(p.board, 'utf8'); mtime = fs.statSync(p.board).mtimeMs; } catch (e) { return { ilegible: true, motivo: `el tablero (${e.code || e.message})` }; }
  return sha(text) === print.sha ? { cambiado: false } : { cambiado: true, at: mtime };
}

// ── La línea de comandos ────────────────────────────────────────────────────────────────────────────────────────────

// ── La tabla del dueño (T-731) ─────────────────────────────────────────────────────────────────────────────────────────

// el estado de una fila, en llano: lo que el dueño tiene que hacer va como «Te toca»
const ESTADO_LLANO = { firma: 'Te toca', curso: 'En curso', entrando: 'Entrando', espera: 'En espera', riesgo: 'Trabada', 'sin-empezar': 'Sin empezar' };
const DIA_MS = 24 * 3600 * 1000;
const ddmm = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

// el lunes de la semana de un día AAAA-MM-DD, al mediodía (un cambio de hora no lo corre de día)
function mondayOf(day) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(y, m - 1, d, 12);
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}

/**
 * Cuándo termina una fila, para la tabla: `{ texto, clave }`; la clave ordena. Manda la hora pronosticada (`pronosticoIso`)
 * si la hay: hoy, esta semana, la semana de su lunes, o atrasada si ya pasó. Sin ella, su grupo; «La semana que viene» dice
 * qué lunes. Sin nada, «Sin fecha», al final.
 */
function whenOf(r, now, tz = null) {
  const today = localDay(now, tz);
  const thisMonday = mondayOf(today);
  const iso = str(r.pronosticoIso);
  if (validLocalHour(iso)) {
    const day = iso.slice(0, 10);
    if (day < today) return { texto: `Atrasada (${ddmm(day)})`, clave: `0-${day}` };
    if (day === today) return { texto: 'Hoy', clave: `1-${day}` };
    const monday = mondayOf(day);
    if (monday === thisMonday) return { texto: 'Esta semana', clave: `2-${monday}` };
    return { texto: `Semana del ${ddmm(monday)}`, clave: `3-${monday}` };
  }
  const g = str(r.grupo);
  if (g === 'Hoy') return { texto: 'Hoy', clave: `1-${today}` };
  if (g === 'Esta semana') return { texto: 'Esta semana', clave: `2-${thisMonday}` };
  if (g === 'La semana que viene') {
    const next = mondayOf(localDay(localMs(`${thisMonday}T12:00`, tz) + 7 * DIA_MS, tz));
    return { texto: `Semana del ${ddmm(next)}`, clave: `3-${next}` };
  }
  if (g === 'Más adelante') return { texto: 'Más adelante', clave: '4' };
  return { texto: 'Sin fecha', clave: '5' };
}

// una celda de la tabla: un renglón, sin la barra que la cortaría
const cell = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().replace(/\|/g, '/') || '—';
// la fila perdió su sesión: nadie la tiene y su «qué falta» lo dice
const sinSesion = (r) => { const q = str(r.quien).toLowerCase(); return (!q || q === 'sin sesión') && /^Sin sesión:/.test(str(r.falta)); };

/**
 * La tabla del dueño, siempre igual: un renglón con cuántas quedan y cuántas se cerraron hoy, y la tabla
 * `# · Ficha · Pendiente · Estado · Qué falta · Cuándo termina`. Orden: por cuándo termina y, dentro de cada fecha, primero
 * lo que le toca al dueño, después el orden del tablero y el número. «Pendiente» es el título corto; una fila de antes sin
 * él muestra su título, recortado, y al pie se dice cuáles no lo tienen. Devuelve los renglones (markdown).
 */
function ownerTable(rows, { now = Date.now(), tz = null } = {}) {
  const ok = (rows || []).filter((r) => r && typeof r === 'object' && !Array.isArray(r));
  const open = ok.filter((r) => r.estado !== 'hecho');
  const today = localDay(now, tz);
  const closed = ok.filter((r) => r.estado === 'hecho' && str(r.realIso).slice(0, 10) === today).length;
  const ord = (r) => (Number.isFinite(r.orden) ? r.orden : Infinity);
  const sorted = open.map((r) => ({ r, w: whenOf(r, now, tz) })).sort((a, b) => (a.w.clave < b.w.clave ? -1 : a.w.clave > b.w.clave ? 1 : 0)
    || (a.r.estado === 'firma' ? 0 : 1) - (b.r.estado === 'firma' ? 0 : 1) || ord(a.r) - ord(b.r) || (numOf(a.r.id) || Infinity) - (numOf(b.r.id) || Infinity));
  const sinCorto = [];
  const lines = [
    `Quedan ${open.length} ${open.length === 1 ? 'ficha abierta' : 'fichas abiertas'}. Hoy se ${closed === 1 ? 'cerró 1' : `cerraron ${closed}`}.`,
    '',
    '| # | Ficha | Pendiente | Estado | Qué falta | Cuándo termina |',
    '|---|---|---|---|---|---|',
  ];
  sorted.forEach(({ r, w }, i) => {
    let pendiente = str(r.corto);
    if (!pendiente) {
      sinCorto.push(r.id || nameOf(r));
      const t = Array.from(str(r.titulo));
      pendiente = t.length > CORTO_MAX ? `${t.slice(0, CORTO_MAX - 1).join('').replace(/\s+\S*$/, '')}…` : t.join('');
    }
    const estado = sinSesion(r) ? 'Sin sesión' : (ESTADO_LLANO[r.estado] || r.estado);
    lines.push(`| ${i + 1} | ${cell(r.id || 'sin número')} | ${cell(pendiente)} | ${cell(estado)} | ${cell(r.falta)} | ${cell(w.texto)} |`);
  });
  if (sinCorto.length) lines.push('', `Sin título corto (${sinCorto.length}): ${sinCorto.join(', ')}. Se pone con board.js set <T-n> corto="…".`);
  return lines;
}

function main(argv, { home = os.homedir(), out = (t) => process.stdout.write(`${t}\n`), err = (t) => process.stderr.write(`${t}\n`) } = {}) {
  const args = [...argv];
  const take = (flag, withValue = true) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = withValue ? args[i + 1] : true;
    args.splice(i, withValue ? 2 : 1);
    return v;
  };
  const sdir = take('--state-dir') || stateDir(home);
  const from = take('--from');
  const real = take('--real');
  const reason = take('--reason');
  const factsFile = take('--facts');
  const complete = take('--complete', false) === true;
  const allowShrink = take('--allow-shrink', false) === true;
  const force = take('--force', false) === true;
  const to = take('--to');
  const [cmd, ...rest] = args;
  let res;
  if (cmd === 'save') {
    if (!from) res = { code: 2, lines: ['⛔ save va con --from <tu archivo aparte>'] };
    else {
      let raw;
      try { raw = JSON.parse(fs.readFileSync(from, 'utf8')); } catch (e) { res = { code: 2, lines: [`⛔ ${from} no se pudo leer (${e.code || e.message})`] }; }
      if (!res) res = save(sdir, raw, { home, allowShrink, checkBase: true, force });
    }
  } else if (cmd === 'export') res = exportTo(sdir, to);
  else if (cmd === 'backups') res = backups(sdir);
  else if (cmd === 'restore') res = rest.length !== 1 ? { code: 2, lines: ['⛔ uso: restore <copia> (board.js backups las lista)'] } : restore(sdir, rest[0], { home });
  else if (cmd === 'add') res = add(sdir, rest, { home });
  else if (cmd === 'set') res = rest.length < 2 ? { code: 2, lines: ['⛔ uso: set <T-n> campo=valor…'] } : set(sdir, rest[0], rest.slice(1), { home });
  else if (cmd === 'close') res = rest.length !== 1 ? { code: 2, lines: ['⛔ uso: close <T-n> [--real AAAA-MM-DDTHH:MM]'] } : close(sdir, rest[0], { real, home });
  else if (cmd === 'drop') res = rest.length !== 1 ? { code: 2, lines: ['⛔ uso: drop <T-n> --reason "<por qué sale>"'] } : drop(sdir, rest[0], reason, { home });
  else if (cmd === 'set-meta') res = setMeta(sdir, rest[0], rest[1], { extra: rest.length - 2, home });
  else if (cmd === 'check') res = check(sdir);
  else if (cmd === 'table') {
    try {
      const read = readBoardRaw(sdir);
      // sin archivo no hay tablero: «quedan 0» diría que está todo hecho
      res = read.text === null ? { code: 2, lines: ['⛔ no hay tablero en esta máquina: no hay nada que mostrar'] } : { code: 0, lines: ownerTable(read.raw.pendientes) };
    } catch (e) { res = { code: 2, lines: [`⛔ ${e.message}`] }; }
  } else if (cmd === 'photo') { const p = photo(sdir); res = p.aviso ? { code: 2, lines: [`⛔ ${p.aviso}`] } : { code: 0, lines: [p.written ? 'anoté la foto del día' : 'la foto del día ya estaba'] }; }
  else if (cmd === 'sync') {
    let facts = [];
    try { facts = factsFile ? JSON.parse(fs.readFileSync(factsFile, 'utf8')) : []; } catch (e) { res = { code: 2, lines: [`⛔ ${factsFile} no se pudo leer (${e.message})`] }; }
    if (!res) res = sync(sdir, facts, { complete, home });
  } else if (cmd === 'due') {
    const problem = tocaArgsProblem(rest);
    if (problem) res = { code: 2, lines: [`⛔ ${problem}`, TOCA_USAGE] };
    else if (!rest.length) res = toca(sdir);
    else res = (rest[0] === 'confirm' ? tocaConfirm : tocaDrop)(sdir, rest[1], { home });
  } else res = { code: 2, lines: ['uso: board.js export --to <archivo> | save --from <archivo> [--allow-shrink] [--force] | backups | restore <copia> | add titulo=… [campo=valor…] | set <T-n> campo=valor… | close <T-n> [--real AAAA-MM-DDTHH:MM] | drop <T-n> --reason "<por qué sale>" | check | table | photo | set-meta pronosticoDesde <AAAA-MM-DD> | sync --facts <archivo> [--complete] | due [confirm <id> | drop <id>]'] };
  for (const l of res.lines) (res.code === 0 ? out : err)(l);
  return res.code;
}

module.exports = {
  paths, taskId, metaProblem, cortoProblem, ownerTable, whenOf, CORTO_MAX, FALTA_MAX, NEW_FIELDS, taskCount, leftOf, photo, orderRows, readNumbers, readBoardRaw, rowProblems, numberRows, quienWarnings, sessionOfQuien, sameSession, exportTo, save, backups, restore, add, set, close, drop, check, sync, tocaState, toca, tocaConfirm, tocaDrop, mergeFacts, readFacts, lastFactLine, printCheck, ESTADOS, ID, main,
  // el pronóstico de pendientes (historia 8.339): el lector de las fotos y la fecha de arranque
  photos, setMeta, movesOf,
  // lo que comparte con el tablero del sitio (historia 8.340)
  rowShape, prepare, changes, factsChange, photoOf, validZone, validLocalHour, localIso, localDay, tocaId, tocaKeys, metaOf, baseOf, problemLines, FIELDS, FACT_WEIGHT, TEXT_MAX, BACKUP_NAME, BACKUPS_KEPT, SHRINK_MIN_ROWS,
  useLiveSessions,
  // la escritura aparte y con renombre, que usa también board-remote.js (historia 8.341)
  writeAtomic,
};
