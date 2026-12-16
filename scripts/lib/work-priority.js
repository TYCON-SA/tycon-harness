'use strict';
/**
 * work-priority.js — la prioridad de un modo de trabajo: qué sesión, qué pedido o qué tarea sin abrir va primero.
 *
 * La prioridad sale de dos fichas en el estado de la máquina, dentro de la carpeta que ya protege el freno de escrituras
 * (`<estado>/work-mode-choices/`):
 *   - `vigentes/<huella>.json`: una por cambio y tanda. La escribe `record` de work-mode-choice.js cuando escribe el
 *     registro del modo, con `writeChange`. Un registro nuevo del mismo cambio y tanda la reemplaza.
 *   - `tareas/<id>.json`: una por tarea que la coordinadora propuso y el dev contestó, antes de que tenga sesión. La
 *     escribe el gancho del cuadro (owner-approval-record.js) con `writeTask`, y `coordination.js open` la borra cuando
 *     la sesión arrancó (`dropTask`).
 *
 * Lo que se lee: `ofSession` (una sesión viva cuya carpeta del cambio sigue en la rama), `ofChange` (un pedido, por su
 * repo y su rama) y `waitingTasks` (las tareas que esperan sesión). Las tres valen 12 horas desde la elección, y cada una
 * devuelve `{ prioridad, modo, nombre, desde }`, con `desde` = la hora de la elección. `order` pone primero las que
 * tienen prioridad, la más vieja primero, y deja las demás en el orden que tenían.
 *
 * Sin fichas no cambia nada: mientras los modos estén apagados (`LIVE` de work-mode-choice.js) nadie las escribe.
 * Este módulo no lanza git ni sale a la red: la rama de una carpeta sale de leer su `HEAD`.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const VERSION = 1;
const VIGENCIA_MS = 12 * 60 * 60000;
const CLAVES_CAMBIO = Object.freeze(['version', 'origen', 'cambio', 'tanda', 'sesion', 'modo', 'nombre', 'prioridad', 'en', 'registro', 'carpeta']);
const CLAVES_TAREA = Object.freeze(['version', 'id', 'encargo', 'modo', 'nombre', 'prioridad', 'desde', 'coordinadora']);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const stateDir = (casa) => require(path.join(LIB, 'state-dir.js')).stateDir(casa);
const claudeDir = (casa) => require(path.join(LIB, 'state-dir.js')).claudeDir(casa);
const carpeta = (casa) => path.join(stateDir(casa), 'work-mode-choices');
const vigentesDir = (casa) => path.join(carpeta(casa), 'vigentes');
const tareasDir = (casa) => path.join(carpeta(casa), 'tareas');
const propuestasDir = (casa) => path.join(carpeta(casa), 'proposals');
const casaDe = (o) => (o && (o.casa || o.home)) || require('./real-home.js').casaDeLaCuenta();
const ahoraDe = (o) => (o && o.now != null ? Number(o.now) : Date.now());
const vigente = (desde, now) => Number.isFinite(desde) && now - desde >= 0 && now - desde <= VIGENCIA_MS;
const NADA = Object.freeze({ prioridad: false, modo: null, nombre: null, desde: null });

// --- la clave del repo -----------------------------------------------------------------------------------------------

/**
 * La clave de un repo: `<servidor>/<ruta>`, en minúsculas y sin usuario ni clave, como la arma el lector de direcciones
 * del núcleo (`identidadRemoto` de harness-repo.js): las formas https y ssh de un mismo repo dan la misma clave. Acepta la
 * dirección de `origin` o el repo declarado (`{ platform, org, project?, repo }`): si trae las claves que pide la forma
 * de su conector (`repoShape` de team-repos.js), se lleva a su dirección con su `url`. Lo que no se puede leer da
 * null: un repo sin
 * `origin`, o uno declarado al que le falta una parte, no tiene prioridad en los pedidos. Si no se puede cargar
 * team-repos.js, lanza: quien llama lo dice, en lugar de tomarlo por un repo sin prioridad.
 */
function originOf(x) {
  if (x && typeof x === 'object') {
    const TR = require('./team-repos.js');
    // las claves que la forma del conector pide, sin espacios al borde y no vacías; los nombres no pasan por el patrón
    // del archivo del equipo: la plataforma admite signos (paréntesis, «&»…) que ese patrón no, y la dirección de
    // `origin` los trae igual. Una «/» sólo vale donde la forma separa partes con ella: en otro nombre partiría la ruta
    // y daría la clave de otro repo. Sin los valores por defecto de la forma: en un pedido leído de un comando, una
    // clave que falta (un servidor con valor por defecto) quiere decir «no lo sé», y suponerla daría la clave de otro repo
    const forma = TR.PLATFORMS.includes(x.platform) ? TR.repoShape(x.platform) : null;
    if (!forma) return null;
    const y = { platform: x.platform };
    for (const k of [...forma.keys, ...forma.optional]) {
      const v = x[k];
      if (v === undefined && !forma.keys.includes(k)) continue;
      if (typeof v !== 'string' || !v.trim()) return null;
      const limpio = v.trim();
      const partes = forma.rules[k] && forma.rules[k].parts === '/';
      if (partes ? limpio.split('/').some((p) => !p.trim()) : limpio.includes('/')) return null;
      y[k] = limpio;
    }
    const u = TR.url(y);
    return u ? originOf(u) : null;
  }
  if (typeof x !== 'string' || !x.trim()) return null;
  const id = require('./harness-repo.js').identidadRemoto(x.trim());
  return id && id.host && id.ruta ? `${id.host}/${id.ruta}` : null;
}

// --- escribir --------------------------------------------------------------------------------------------------------

/** Escribe `obj` entero y de una: archivo temporal al lado y renombre. */
function escribirEntero(destino, obj) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(obj)}\n`, { mode: 0o600 });
  try { fs.renameSync(tmp, destino); } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch (_) { /* nada más que limpiar */ } throw e; }
  return destino;
}

/**
 * Borra de `dir` las fichas vencidas: las de `campo` (la hora de la elección) más de 12 horas antes de `hasta`, la hora de
 * la ficha que se acaba de escribir. Un archivo que no se puede leer y lleva más de 12 horas sin tocarse también se va:
 * si quedara, cada lectura lo diría para siempre. Sin esto la carpeta crece con cada cambio y cada lectura se hace lenta.
 * Lo que no puede borrar lo deja: se intenta otra vez en la próxima escritura.
 */
function podar(dir, campo, hasta) {
  let nombres;
  try { nombres = fs.readdirSync(dir); } catch (_) { return; }
  const ahora = Date.now();
  for (const n of nombres) {
    const f = path.join(dir, n);
    let vencida = null;
    if (n.endsWith('.json')) {
      try {
        const x = JSON.parse(fs.readFileSync(f, 'utf8'));
        const t = Date.parse(x && x[campo]);
        if (Number.isFinite(t) && Number.isFinite(hasta)) vencida = hasta - t > VIGENCIA_MS;
      } catch (_) { /* ilegible: decide la hora del archivo */ }
    } else if (!n.endsWith('.tmp')) continue;
    if (vencida === null) { try { vencida = ahora - fs.statSync(f).mtimeMs > VIGENCIA_MS; } catch (_) { continue; } }
    if (vencida) { try { fs.rmSync(f, { force: true }); } catch (_) { /* en la próxima */ } }
  }
}

/** La huella de un cambio y su tanda: con `origen`, o con la carpeta si el repo no tiene `origin`. */
function huella(origen, carpetaDelCambio, cambio, tanda) {
  return sha(`${origen == null ? `carpeta:${carpetaDelCambio}` : origen}\n${cambio}\n${tanda == null ? '' : tanda}`).slice(0, 16);
}

/**
 * La ficha del cambio, después de que `record` escribió su registro. `reg` es el registro; `registro`, el nombre de su
 * archivo; `sesion`, la que trabaja el cambio; `carpeta`, la del repo. Devuelve la ruta; un error sale como excepción.
 */
function writeChange(casa, { origen, carpeta: dir, sesion, reg, registro }) {
  const ficha = {
    version: VERSION, origen: origen || null, cambio: reg.cambio, tanda: reg.tanda == null ? null : String(reg.tanda),
    sesion: sesion || null, modo: reg.modo, nombre: reg.nombre, prioridad: Boolean(reg.copia && reg.copia.priority === true),
    en: reg.en, registro, carpeta: dir,
  };
  const ruta = escribirEntero(path.join(vigentesDir(casa), `${huella(ficha.origen, dir, ficha.cambio, ficha.tanda)}.json`), ficha);
  podar(vigentesDir(casa), 'en', Date.parse(ficha.en));
  return ruta;
}

/** La ficha de una tarea propuesta que el dev contestó (todavía sin sesión). */
function writeTask(casa, { id, encargo, modo, nombre, prioridad, desde, coordinadora }) {
  if (!/^[0-9a-f]{12}$/.test(String(id || ''))) throw new Error(`id de tarea inválido: ${id}`);
  const ficha = { version: VERSION, id, encargo: String(encargo || ''), modo, nombre, prioridad: prioridad === true, desde, coordinadora: coordinadora || null };
  const ruta = escribirEntero(path.join(tareasDir(casa), `${id}.json`), ficha);
  podar(tareasDir(casa), 'desde', Date.parse(ficha.desde));
  return ruta;
}

/** Borra la ficha de una tarea (abierta o descartada). `true` si estaba. */
function dropTask(casa, id) {
  if (!/^[0-9a-f]{12}$/.test(String(id || ''))) return false;
  const f = path.join(tareasDir(casa), `${id}.json`);
  if (!fs.existsSync(f)) return false;
  fs.rmSync(f, { force: true });
  return true;
}

// --- leer ------------------------------------------------------------------------------------------------------------

/** Las fichas de una carpeta: `{ fichas, problemas }`. Una carpeta que no está no es un problema. */
function leerCarpeta(dir, claves) {
  let nombres;
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch (e) {
    return { fichas: [], problemas: e.code === 'ENOENT' ? [] : [`${dir}: ${e.code || e.message}`] };
  }
  const fichas = [];
  const problemas = [];
  for (const n of nombres) {
    let f;
    try { f = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (e) { problemas.push(`${n}: ${e.code || 'no es JSON'}`); continue; }
    if (!f || typeof f !== 'object' || f.version !== VERSION || claves.some((k) => !(k in f))) { problemas.push(`${n}: no es una ficha`); continue; }
    fichas.push({ ...f, archivo: n });
  }
  return { fichas, problemas };
}

/**
 * La rama en que está la carpeta hoy, leída de su `HEAD` (sigue el `.git` de un worktree), o null. La carpeta puede ser
 * una subcarpeta del repo: se sube hasta encontrar su `.git`.
 */
function ramaDeCarpeta(dir) {
  if (!dir) return null;
  try {
    let raiz = path.resolve(dir);
    while (!fs.existsSync(path.join(raiz, '.git'))) {
      const arriba = path.dirname(raiz);
      if (arriba === raiz) return null;
      raiz = arriba;
    }
    let git = path.join(raiz, '.git');
    const st = fs.statSync(git);
    if (st.isFile()) {
      const m = fs.readFileSync(git, 'utf8').match(/^gitdir:\s*(.+)\s*$/m);
      if (!m) return null;
      git = path.resolve(raiz, m[1].trim());
    }
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    const r = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    return r ? r[1] : null;
  } catch (_) { return null; }
}

/**
 * ¿La sesión está viva? Una de Claude Code está en `sessions/<pid>.json` con su `sessionId` y un `pid` vivo; una de
 * Codex, en la base de Codex con actividad dentro de la ventana con que la coordinadora la cuenta viva
 * (`codexThreads` y `CODEX_IDLE_MS` de coordination.js, que se cargan sólo si la de Claude Code no aparece).
 */
function sesionViva(casa, sid, problemas = null) {
  const dir = path.join(claudeDir(casa), 'sessions');
  let nombres = [];
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (_) { nombres = []; }
  for (const n of nombres) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { continue; }
    if (!s || s.sessionId !== sid) continue;
    const pid = Number(s.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'EPERM') return true; }
  }
  // lo que no se pudo leer de Codex va a `problemas`: «no sé si vive» no es «terminó»
  const ps = [];
  let viva = false;
  try {
    const C = require(path.join(__dirname, '..', 'tools', 'coordination.js'));
    const ahora = Date.now();
    viva = C.codexThreads(path.join(casa, '.codex'), ps).some((c) => c.id === String(sid) && c.last && ahora - c.last < C.CODEX_IDLE_MS);
  } catch (e) { ps.push(`no pude mirar las sesiones de Codex (${e.code || 'error'})`); }
  if (!viva && ps.length && problemas) problemas.push(...ps);
  return viva;
}

const resultado = (f, desde, extra = {}) => ({ prioridad: f.prioridad === true, modo: f.modo, nombre: f.nombre, desde, ...extra });
const masNueva = (xs, de) => xs.slice().sort((a, b) => de(b) - de(a))[0] || null;

/**
 * La prioridad de una sesión viva: la ficha más reciente con esa `sesion`, de menos de 12 horas, cuya carpeta sigue en
 * la rama del cambio; con `origen`, la de un cambio de ese repo. `problema` dice lo que no se pudo leer (no cuenta, no
 * frena).
 */
function ofSession(o = {}) {
  const casa = casaDe(o);
  const now = ahoraDe(o);
  const sid = o.sid;
  const { fichas, problemas } = leerCarpeta(vigentesDir(casa), CLAVES_CAMBIO);
  // el mismo texto para cualquier sesión o pedido: quien junta los problemas dice cada archivo roto una sola vez
  const problema = problemas.length ? `no pude leer fichas de prioridad (${problemas.join('; ')})` : null;
  if (!sid) return { ...NADA, problema };
  // con `origen`, sólo los cambios de ese repo: una sesión con cambios en dos repos tiene prioridad en los dos
  const suyas = fichas.filter((f) => f.sesion === sid && vigente(Date.parse(f.en), now) && (o.origen === undefined || f.origen === o.origen));
  if (!suyas.length) return { ...NADA, problema };
  const pv = [];
  if (!sesionViva(casa, sid, pv)) {
    // sin poder saber si vive, no cuenta y se dice: quien la lee no la toma por terminada (el freno no borra su espera)
    const noSe = pv.length ? `no sé si la sesión ${sid} sigue viva (${pv.join('; ')})` : null;
    return { ...NADA, problema: [problema, noSe].filter(Boolean).join('; ') || null };
  }
  const enRama = suyas.filter((f) => ramaDeCarpeta(f.carpeta) === f.cambio);
  const f = masNueva(enRama, (x) => Date.parse(x.en));
  return f ? { ...resultado(f, Date.parse(f.en)), cambio: f.cambio, origen: f.origen, problema } : { ...NADA, problema };
}

/** La prioridad de un pedido, por su repo (`originOf`) y su rama: la ficha de `en` más reciente, de menos de 12 horas. */
function ofChange(o = {}) {
  const casa = casaDe(o);
  const now = ahoraDe(o);
  const { fichas, problemas } = leerCarpeta(vigentesDir(casa), CLAVES_CAMBIO);
  const problema = problemas.length ? `no pude leer fichas de prioridad (${problemas.join('; ')})` : null;
  if (!o.origen || !o.rama) return { ...NADA, problema };
  const f = masNueva(fichas.filter((x) => x.origen === o.origen && x.cambio === o.rama && vigente(Date.parse(x.en), now)), (x) => Date.parse(x.en));
  return f ? { ...resultado(f, Date.parse(f.en)), sesion: f.sesion, problema } : { ...NADA, problema };
}

/**
 * Las tareas que esperan sesión: las fichas de `tareas/` de menos de 12 horas, cada una con `huerfana` (por qué no la
 * puede abrir esta coordinadora: no hay designada, o ya no tiene su propuesta) o null. La tarea sigue al relevo (T-1403):
 * la que el dueño eligió en la pestaña de otra coordinadora es de la designada de ahora, `coordinadora`; su campo
 * `coordinadora` dice sólo en qué pestaña se eligió.
 */
function waitingTasks(o = {}) {
  const casa = casaDe(o);
  const now = ahoraDe(o);
  const { fichas } = leerCarpeta(tareasDir(casa), CLAVES_TAREA);
  return fichas.filter((f) => vigente(Date.parse(f.desde), now)).map((f) => {
    let huerfana = null;
    // `coordinadora: null` es «no hay designada»: ninguna tarea se puede abrir
    if ('coordinadora' in o && !o.coordinadora) huerfana = 'no hay una coordinadora designada';
    else if (!fs.existsSync(path.join(propuestasDir(casa), `${f.id}.json`))) huerfana = 'ya no tiene su propuesta';
    return { id: f.id, encargo: f.encargo, ...resultado(f, Date.parse(f.desde)), coordinadora: f.coordinadora, huerfana };
  });
}

/** Lo que `waitingTasks` no puede leer: `{ problemas }`. */
function taskProblems(o = {}) { return leerCarpeta(tareasDir(casaDe(o)), CLAVES_TAREA).problemas; }

/**
 * ¿Hay alguna ficha con prioridad vigente? Evita armar el estado de la máquina cuando no hay ninguna. Si una carpeta o
 * una ficha no se pudo leer, contesta que sí: quien pregunta sigue de largo y los lectores dicen lo que no pudieron leer,
 * en lugar de tomarlo como «no hay prioridad» callado.
 */
function anyPriority(o = {}) {
  const casa = casaDe(o);
  const now = ahoraDe(o);
  const cambios = leerCarpeta(vigentesDir(casa), CLAVES_CAMBIO);
  if (cambios.problemas.length || cambios.fichas.some((f) => f.prioridad === true && vigente(Date.parse(f.en), now))) return true;
  const tareas = leerCarpeta(tareasDir(casa), CLAVES_TAREA);
  return tareas.problemas.length > 0 || tareas.fichas.some((f) => f.prioridad === true && vigente(Date.parse(f.desde), now));
}

/** La tarea con prioridad más vieja que esta coordinadora puede abrir, o null. */
function waitingTaskFirst(o = {}) {
  return order(waitingTasks(o).filter((t) => t.prioridad && !t.huerfana), (t) => t)[0] || null;
}

/**
 * Primero las que tienen prioridad, por `desde` (la más vieja primero); después las demás, en el orden que tenían.
 * `prioOf(x)` devuelve `{ prioridad, desde }` o null.
 */
function order(xs, prioOf) {
  const con = [];
  const sin = [];
  (xs || []).forEach((x, i) => {
    const p = prioOf(x);
    if (p && p.prioridad === true) con.push({ x, i, desde: Number.isFinite(p.desde) ? p.desde : Infinity });
    else sin.push(x);
  });
  con.sort((a, b) => a.desde - b.desde || a.i - b.i);
  return [...con.map((c) => c.x), ...sin];
}

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

module.exports = {
  VIGENCIA_MS, CLAVES_CAMBIO, CLAVES_TAREA, originOf, huella, writeChange, writeTask, dropTask, ofSession, ofChange,
  waitingTasks, waitingTaskFirst, taskProblems, anyPriority, order, ramaDeCarpeta, sesionViva, hhmm, tareasDir, vigentesDir,
};
