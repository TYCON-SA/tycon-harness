#!/usr/bin/env node
'use strict';
/*
 * server.js — el proceso local de la oficina viva (el comando /office): vigila las carpetas del arnés y le empuja cada
 * cambio a la página por WebSocket. Lo arranca `office.js --open`, aparte de la terminal, y uno solo por máquina.
 *
 *   node server.js            (lo lanza office.js; no se corre a mano)
 *
 * Escucha sólo en 127.0.0.1, en un puerto que elige el sistema, y todo pedido lleva el token del candado
 * `<estado>/office/server.json` ({pid, port, token, startedAt}, permiso 0600 en una carpeta 0700): el token es la única
 * barrera contra otro usuario de la máquina, porque `Host` y `Origin` los fija cualquier programa que no sea un
 * navegador. El WebSocket de `/live` revisa además `Origin`, así otra página abierta en el mismo navegador no se conecta.
 *
 * Una lectura al arrancar y después sólo cuando cambia algo en las carpetas vigiladas (`fs.watch`): los cambios de 250 ms
 * se juntan, se recalcula la foto y se manda sólo si cambió. Los pedidos de git, Azure
 * DevOps y GitHub se preguntan a lo sumo una vez por minuto. La lectura de los pedidos abiertos, que deja
 * stuck-pr-notice.js, se renueva cada 3 minutos si nadie lo hizo antes, y sólo con una página conectada: son cinco listados
 * en unos 3 s. Con el cuidador de pedidos vivo en la máquina no la renueva: la deja él. El canal de vuelta está cerrado: un mensaje de la página
 * cierra esa conexión sin leerlo. Cada 5 s repasa los nombres, fechas y tamaños de lo vigilado, sin abrir archivos ni armar
 * una foto: con la máquina cargada el aviso del sistema llega tarde o no llega, y el cambio que quedó sin aviso se sirve
 * desde ahí (T-1461). Se apaga solo a los 2 min sin páginas (el reloj arranca con el proceso) y a las 8 h.
 *
 * `/conversacion?s=<nombre>` contesta los últimos mensajes de una persona de la oficina, y se lee sólo cuando alguien la
 * toca. Ese texto no entra en la foto: lo que se conecte a la foto no lo recibe.
 *
 * La foto se arma en un hilo aparte, porque lanza git y lee muchos archivos sin soltar el hilo: acá adentro, la página y los
 * vigilantes siguen contestando mientras tanto. Ese hilo recuerda de una foto a la otra lo que no cambió (`createMemory`).
 * Los archivos sin guardar de «A medio camino» se leen al abrir la oficina, al cerrarse una sesión y cada 15 minutos con una
 * página abierta; con la página cerrada, nunca.
 *
 * Quien cambia el estado de una sesión (el marcador del pipeline, la ventana del dueño) lo avisa por `POST /event`
 * (scripts/lib/office-event.js), con el mismo token: la foto se recalcula enseguida y una vez más al segundo, porque la
 * ventana del dueño avisa antes de que la herramienta escriba el estado de la sesión. La vigilancia queda de respaldo
 * para lo que no avisa o se escribe más tarde.
 *
 * La foto, la vigilancia y la conexión de la página son tres partes separadas. Con `site.url` en el perfil, cada foto nueva
 * sale también al sitio de la organización (office/site-link.js), y el proceso vive con las sesiones: se apaga tras 10 min
 * sin sesiones vivas ni páginas, con un tope de 12 h. Una sesión que muere sin avisar se ve en un repaso cada 30 s, que
 * existe sólo en este modo. La dirección se relee con el aviso de una sesión nueva (`session`) o de la capa del equipo nueva
 * (`config`): el proceso vivo se enlaza, cambia de sitio o se desenlaza sin reiniciarse. Con un sitio que la entiende, la
 * conversación de cada sesión sale también, en su propio mensaje (`forSite` decide qué sale).
 *
 * Hay uno por máquina. Al arrancar, si el candado es de otro proceso que contesta, éste se va sin escuchar ni tocarlo. Y un
 * proceso que ve otro candado encima del suyo (quedó congelado más que el plazo del que arrancaba) se apaga.
 */
if (require.main === module) try { require('../../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const WebSocket = require('./vendor/ws');
const { createLink, linkedSite, lockOwner, appendLog, OWNER_WAIT_MS } = require('./site-link.js');
const { officeMessages } = require('./messages.js');
const topics = require('./topics.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { whileHeld } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'held-file.js'));

const DEBOUNCE_MS = 250;
const QUERY_TTL_MS = 60 * 1000;
const PR_PHOTO_MS = 3 * 60 * 1000;
// con el cuidador vivo, la foto de pedidos que deja él vale hasta esto; más vieja, la oficina la renueva (T-600)
const KEEPER_PHOTO_MAX_MS = 12 * 60 * 1000;
// la carga de la máquina se pone al día sola en los racks: a lo sumo una foto cada medio minuto por ella
const MACHINE_PHOTO_MS = 30 * 1000;
const TOPICS_MS = 60 * 1000;
const HALFWAY_MS = 15 * 60 * 1000;
// las historias de los proyectos de la persona se leen de fondo, a lo sumo una vez cada media hora
const PROJECTS_MS = 30 * 60 * 1000;
// y cada minuto se mira si la rama principal de algún proyecto se movió: si sí, se relee sin esperar la media hora
const PROJECTS_CHECK_MS = 60 * 1000;
const HALFWAY_OPEN_FRESH_MS = 60 * 1000;
const MAX_PAYLOAD = 1024;
const MAX_EVENT_BYTES = 256;
const EVENT_TYPES = ['changed', 'session', 'config'];
const SESSION_CHECK_MS = 30 * 1000;
const EVENT_SETTLE_MS = 1000;
// lo que el apagado le espera a una foto en curso antes de terminar el proceso sin ella
const EXIT_PHOTO_WAIT_MS = 1000;
const BACK_CHANNEL = 'la página mandó un mensaje: el canal de vuelta está cerrado';

const { waitTime } = require(path.join(ROOT, 'scripts', 'lib', 'wait-times.js'));
const officeDirOf = (sdir) => path.join(sdir, 'office');
const lockPathOf = (sdir) => path.join(officeDirOf(sdir), 'server.json');
/** Cuánto vive el proceso: con el sitio, lo que duran las sesiones; sin él, lo que dura la página abierta. */
const lifeLimits = (linked) => (linked ? { idleMs: 10 * 60 * 1000, capMs: 12 * 3600 * 1000 } : { idleMs: 2 * 60 * 1000, capMs: 8 * 3600 * 1000 });

/**
 * La consulta de pedidos con un recuerdo de `ttlMs` por repo: entre medio se contesta con lo último leído.
 * `readAt()` dice cuándo se preguntó de verdad por última vez (null si nunca).
 */
function cachedQuery(query, { ttlMs = QUERY_TTL_MS, clock = Date.now } = {}) {
  const seen = new Map();
  let lastRead = null;
  const ask = async (wanted) => {
    const now = clock();
    const missing = wanted.filter((q) => !seen.has(q.root) || now - seen.get(q.root).at >= ttlMs);
    if (missing.length) {
      const answers = await query(missing);
      missing.forEach((q, i) => seen.set(q.root, { answer: answers[i], at: now }));
      lastRead = now;
    }
    return wanted.map((q) => seen.get(q.root).answer);
  };
  ask.readAt = () => lastRead;
  return ask;
}

/**
 * Lo que cambia cuando cambia una sesión: sus carpetas, las de sus carriles (las pide al almacén del camino corto: con
 * un segundo carril aparece una carpeta más), las firmas pendientes (`coordination/`) y quién coordina (`gates.log`).
 */
function watchedDirs(home, sdir) {
  const carriles = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js')).carpetasQueVigilar(sdir);
  return [path.join(sdir, 'active'), ...carriles, path.join(sdir, 'doing'), path.join(sdir, 'parked'), path.join(claudeDir(home), 'sessions'), path.join(sdir, 'sessions'),
    path.join(sdir, 'coordination'), path.join(sdir, 'gates.log')];
}

/**
 * Vigila `watchedDirs` y, en cada cambio, vuelve a pedir la lista: si aparece o se va la carpeta de los carriles de una
 * sesión (`adhoc/trabajos/<sesión>`), vigila la lista nueva. Devuelve una función que deja de vigilar.
 */
function watchSessionDirs(home, sdir, onChange, notes, opts) {
  let dirs = watchedDirs(home, sdir);
  let stop = null;
  const changed = () => {
    let now = dirs;
    try { now = watchedDirs(home, sdir); } catch (e) { notes.push(`no pude volver a pedir las carpetas de los carriles: ${e.message}`); }
    if (now.join('\n') !== dirs.join('\n')) {
      dirs = now;
      stop();
      stop = watchAll(dirs, changed, notes, opts);
    }
    onChange();
  };
  stop = watchAll(dirs, changed, notes, opts);
  return () => stop();
}

// Lo que board.js escribe para sí mismo (el candado, el contador, el registro, la huella, los temporales) no es una
// novedad: cada foto lo toca, y si disparara otra foto la oficina no pararía nunca
// (con el tablero en el sitio, también el candado de la cola y los nombres de los pendientes; la copia y la cola sí son
// novedad: cambian lo que se dibuja)
const BOARD_OWN = /^(tablero\.lock|tablero-cola\.lock|tablero-(numeros|hechos|huella|cola-nombres)\.json(\.bak)?)$|\.tmp$/;
// cada cuánto el proceso de la oficina intenta mandar la cola del tablero sin red (historia 8.341)
const BOARD_QUEUE_MS = 60 * 1000;
// Lo que la coordinadora anota para sí misma en `coordination/` en cada turno y en cada vuelta de owner-wait (lo que ya
// dijo, su latido, sus cuentas guardadas) tampoco es novedad: la foto no lo lee, y con quince sesiones abiertas disparaba
// una foto tras otra (T-1503: el proceso al 75 % de CPU sin nadie mirando)
const COORDINATOR_OWN = /^([a-z]+-)+notice-[\w-]+\.json$|^owner-wait(-woke)?\.(json|pid)$|^(close-hold|designation-memo|second-turn-dip)\.json$/;
const ignoredChange = (name) => name != null && (BOARD_OWN.test(String(name)) || COORDINATOR_OWN.test(String(name)));
// Sin ninguna página abierta la foto va sólo al sitio: entre una y la siguiente se descansa QUIET_REST veces lo que tardó
// la anterior, hasta QUIET_GAP_MAX_MS. Así el proceso no pasa de una quinta parte del tiempo armando fotos que nadie
// mira en esta máquina, por más que las carpetas se muevan (T-1503). Con una página abierta, como siempre.
const QUIET_REST = 4;
const QUIET_GAP_MAX_MS = 30 * 1000;
/** Cuánto esperar desde el fin de la última foto para armar otra: `{ pageOpen, lastPhotoMs }` → milisegundos. */
function photoGap({ pageOpen, lastPhotoMs }) {
  if (pageOpen || !(lastPhotoMs > 0)) return DEBOUNCE_MS;
  return Math.max(DEBOUNCE_MS, Math.min(QUIET_GAP_MAX_MS, Math.round(lastPhotoMs * QUIET_REST)));
}

// Lo que decide si una foto es nueva sin mirar la carga de la máquina (`meta.maquina`), que cambia en cada lectura.
const photoKey = (d) => JSON.stringify(d && d.meta && d.meta.maquina ? { ...d, meta: { ...d.meta, maquina: undefined } } : d);
const loadOf = (d) => JSON.stringify((d && d.meta && d.meta.maquina) || null);
/**
 * ¿Sale esta foto? Sale si cambió algo de la oficina. Si sólo cambió la carga de la máquina, sale cuando pasaron
 * `everyMs` desde la última foto mandada: los racks se ponen al día solos sin mandar una foto por cada lectura. Una
 * foto igual, carga incluida, no sale nunca. Las dos horas son las del comienzo de cada lectura, y hay un margen de un
 * décimo del intervalo (un segundo como mucho): una lectura que tarda menos que la anterior no pierde su turno y deja
 * los racks un intervalo más sin moverse.
 */
function photoDue({ json, lastJson, data, last, now, lastSentAt, everyMs }) {
  if (json !== lastJson) return true;
  return loadOf(data) !== loadOf(last) && now - lastSentAt >= everyMs - Math.min(1000, everyMs / 10);
}

// cada cuánto se repasa lo vigilado por si el aviso del sistema no llegó (T-1461)
const WATCH_PROBE_MS = 5000;
// cuánto se le espera a un aviso atrasado de un cambio que el repaso ya vio
const LATE_NOTICE_MS = 60 * 1000;

/**
 * Cómo está lo vigilado, sin abrir ningún archivo: de una carpeta, cada nombre con su fecha y su tamaño (sin lo que
 * board.js escribe para sí mismo, que no es novedad); de un archivo, lo mismo de él. Lo que cambia adentro de una
 * subcarpeta no es un cambio de ésta, como para el aviso del sistema. `{ print, newest, names, own }`: `newest` es la
 * fecha del último cambio de un nombre de ahí (la de su cambio de lugar cuenta: una escritura que termina en un renombre
 * deja la del contenido atrás), y `own` la de la carpeta misma, que es lo único que cambia cuando un nombre se borra. La
 * de la carpeta no entra en `newest`: también la mueve lo que board.js escribe para sí mismo.
 */
function folderState(target) {
  let st;
  try { st = fs.statSync(target); } catch { return { print: 'no está', newest: 0, names: [], own: 0 }; }
  const own = Math.max(st.mtimeMs, st.ctimeMs);
  if (!st.isDirectory()) return { print: `${st.ino}:${st.mtimeMs}:${st.size}`, newest: own, names: [], own };
  let listed;
  try { listed = fs.readdirSync(target); } catch (e) { return { print: `no se lee (${e.code || e.message})`, newest: own, names: [], own }; }
  const parts = [String(st.ino)];
  const names = [];
  let newest = 0;
  for (const name of listed.sort()) {
    if (ignoredChange(name)) continue;
    try {
      const s = fs.lstatSync(path.join(target, name));
      parts.push(s.isDirectory() ? `${name}:${s.ino}` : `${name}:${s.ino}:${s.mtimeMs}:${s.size}`);
      names.push(name);
      newest = Math.max(newest, s.ctimeMs, s.isDirectory() ? 0 : s.mtimeMs);
    } catch { /* se fue entre el listado y la lectura: el repaso que sigue lo ve */ }
  }
  return { print: parts.join('\n'), newest, names, own };
}
const folderPrint = (target) => folderState(target).print;

/**
 * Vigila cada carpeta; la que todavía no existe se espera desde la de arriba, y la que no se puede vigilar se anota en
 * `notes`. Una ruta que se borra o se reemplaza por renombre (la escritura atómica de `gates.log`) deja al vigilante
 * sobre lo que ya no está, sin error: ante un `rename` que cambió lo que hay en la ruta, se la vuelve a vigilar, o se la
 * espera desde la de arriba. Devuelve una función que deja de vigilar.
 *
 * El repaso (T-1461): con la máquina cargada, el servicio del sistema que avisa los cambios se satura y un aviso llega
 * muchos segundos tarde o no llega. Cada `probeMs` se mira cómo está cada ruta (`folderState`); si cambió y lo último
 * que cambió ahí es posterior al último aviso de esa ruta, se avisa acá y se cuenta en `stats.rescues`. Con el aviso
 * llegado, el repaso no hace nada: no hay dos lecturas por un cambio. El aviso atrasado de un cambio que el repaso ya sirvió tampoco dispara otra. `probeMs` en 0 lo apaga.
 */
function watchAll(dirs, onChange, notes, { probeMs = 0, stats = null, onRescue = null } = {}) {
  const watchers = new Set();
  let stopped = false;
  // cuándo llegó el último aviso de cada ruta, y las que el repaso sirvió sin aviso (con cómo estaban y cuándo)
  const heard = new Map();
  const served = new Map();
  const waiting = new Map();
  // el aviso de una ruta: si es el atrasado de un cambio que el repaso ya sirvió, no es novedad
  const told = (dir) => {
    heard.set(dir, Date.now());
    const s = served.get(dir);
    if (!s) return true;
    if (Date.now() - s.at < LATE_NOTICE_MS && folderPrint(dir) === s.print) return false;
    served.delete(dir);
    return true;
  };
  const failOn = process.env.TYCON_OFFICE_TEST === '1' ? process.env.TYCON_OFFICE_WATCH_FAIL : null;
  const note = (dir, e) => notes.push(`no se vigila ${dir}: ${e.message || e}; los cambios ahí llegan al reabrir`);
  const inodeOf = (p) => { try { return fs.statSync(p).ino; } catch { return null; } };
  const drop = (w) => { watchers.delete(w); try { w.close(); } catch { /* ya cerrado */ } };
  const watchDir = (dir) => {
    try {
      if (failOn && path.basename(dir) === failOn) throw new Error('falla de prueba');
      const ino = inodeOf(dir);
      const w = fs.watch(dir, (ev, name) => {
        if (ev === 'rename' && inodeOf(dir) !== ino) {
          drop(w);
          if (!stopped) arm(dir);
          heard.set(dir, Date.now());
          served.delete(dir);
          onChange();
          return;
        }
        if (!ignoredChange(name) && told(dir)) onChange();
      });
      w.on('error', (e) => { note(dir, e); drop(w); onChange(); });
      watchers.add(w);
    } catch (e) { note(dir, e); }
  };
  function arm(dir) {
    if (fs.existsSync(dir)) { watchDir(dir); return; }
    const parent = path.dirname(dir);
    try {
      const w = fs.watch(parent, (ev, name) => {
        if (name && name !== path.basename(dir)) return;
        if (!fs.existsSync(dir)) return;
        drop(w);
        waiting.delete(dir);
        watchDir(dir);
        heard.set(dir, Date.now());
        onChange();
      });
      w.on('error', (e) => { note(dir, e); onChange(); });
      watchers.add(w);
      waiting.set(dir, w);
    } catch (e) { note(dir, e); }
  }
  for (const dir of dirs) arm(dir);
  let probe = null;
  if (probeMs > 0) {
    const states = new Map(dirs.map((dir) => [dir, folderState(dir)]));
    let lastLook = Date.now();
    const look = () => {
      if (stopped) return;
      if (stats) stats.probes = (stats.probes || 0) + 1;
      let rescued = false;
      for (const dir of dirs) {
        const now = folderState(dir);
        const before = states.get(dir);
        const { print } = now;
        // la carpeta que se esperaba apareció sin que el aviso llegara: se la empieza a vigilar
        const w = waiting.get(dir);
        if (w && fs.existsSync(dir)) { drop(w); waiting.delete(dir); watchDir(dir); }
        if (print === before.print) continue;
        states.set(dir, now);
        // un nombre que se borró no deja fecha propia: vale la de la carpeta
        const gone = before.names.some((n) => !now.names.includes(n));
        const newest = gone ? Math.max(now.newest, now.own) : now.newest;
        // el aviso llegó después de lo último que cambió: ya se sirvió (la fecha del archivo trae fracciones de
        // milisegundo y el reloj del aviso no). Una ruta que se fue no tiene fecha: vale el aviso que llegó desde el
        // repaso anterior
        if (heard.has(dir) && (newest ? Math.floor(newest) <= heard.get(dir) : heard.get(dir) >= lastLook)) continue;
        served.set(dir, { print, at: Date.now() });
        rescued = true;
      }
      lastLook = Date.now();
      if (rescued) {
        if (stats) stats.rescues = (stats.rescues || 0) + 1;
        if (onRescue) onRescue();
        onChange();
      }
      probe = setTimeout(look, probeMs);
      probe.unref();
    };
    probe = setTimeout(look, probeMs);
    probe.unref();
  }
  return () => { stopped = true; clearTimeout(probe); for (const w of watchers) { try { w.close(); } catch { /* ya cerrado */ } } watchers.clear(); };
}

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** Lo que dice el candado; null sin candado o con uno ilegible. */
function readLockFile(lockFile) {
  try { return JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { return null; }
}

/**
 * Lo que de la conversación de una sesión sale al sitio: lo que muestra la oficina local, sin los mensajes escritos desde
 * la oficina ni el estado del destinatario (`oficina`). Escribirle a una sesión es sólo de la oficina local.
 */
function forSite(conversation) {
  if (!conversation || typeof conversation !== 'object' || Array.isArray(conversation)) return conversation;
  const { oficina, ...out } = conversation;
  if (Array.isArray(out.conVos)) out.conVos = out.conVos.filter((m) => !(m && m.oficina));
  return out;
}

/**
 * Las conversaciones que cambiaron desde la última vez, por el nombre de su sesión: sólo de las que su archivo creció, y a
 * lo sumo una lectura por minuto por sesión, porque la de la coordinadora lee hasta 64 MB. Se olvida de las que se fueron.
 * Una lectura que falla no cuenta como hecha: se reintenta en la foto siguiente, y su motivo va a `failed`. La que creció
 * antes del minuto espera, y `later.at` dice cuándo le toca: sin otra foto después, se perdería su último cambio.
 */
function changedTalks(office, envelopes, talked, now = Date.now(), failed = [], later = {}) {
  const { CHARLA_EVERY_MS } = require('./fields.js');
  const out = {};
  for (const name of talked.keys()) if (!envelopes.files.has(name)) talked.delete(name);
  for (const [name, e] of envelopes.files) {
    let size;
    try { size = fs.statSync(e.file).size; } catch { continue; }
    const seen = talked.get(name);
    if (seen && seen.size === size) continue;
    if (seen && now - seen.at < CHARLA_EVERY_MS) {
      const due = seen.at + CHARLA_EVERY_MS;
      if (later.at == null || due < later.at) later.at = due;
      continue;
    }
    let said = null;
    try { said = office.conversationOf(envelopes, name); } catch (err) { failed.push(`no se pudo leer la conversación de una sesión (${err.code || err.message}): se reintenta`); continue; }
    if (!said) continue;
    talked.set(name, { size, at: now });
    out[name] = forSite(said);
  }
  return out;
}

// El hilo de la foto: arma una por cada mensaje y contesta con ella, con lo que el proceso necesita para leer una
// conversación y con cuánto consultó. Lo que recuerda de una foto a la otra vive sólo acá.
function photoThread() {
  const office = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
  const { queryAll, readPrs, createMemory, reviseHalfway } = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  const home = os.homedir();
  const counted = { queries: 0, intervals: 0 };
  if (process.env.TYCON_OFFICE_TEST === '1') {
    const every = global.setInterval;
    global.setInterval = (...a) => { counted.intervals += 1; return every(...a); };
  }
  const query = cachedQuery(async (wanted) => { counted.queries += 1; return queryAll(wanted); });
  // los pedidos que nombra el tablero, con el mismo recuerdo de un minuto y, debajo, la lectura guardada de la máquina
  // (work-in-progress.js `readPrs`, T-600): la comparte con `office.js --owner-waits` de cada turno de la coordinadora
  const queryPrs = cachedQuery(async (wanted) => { counted.queries += 1; return readPrs(wanted, { cacheFile: path.join(stateDir(home), 'office', 'pr-reads.json') }); });
  const memory = createMemory();
  // hasta dónde se leyó cada conversación y a quién corresponde cada nombre
  const envelopes = office.createEnvelopes();
  // la dirección del sitio y el umbral de la sesión callada se leen una vez, y otra vez cuando el proceso relee la dirección
  let once = null;
  // de cada conversación, hasta dónde creció cuando se leyó y a qué hora: una que no creció, o leída hace menos de un minuto, no se lee
  const talked = new Map();
  parentPort.on('message', async ({ revise, pageOpen, reread, charlas }) => {
    try {
      memory.pageOpen = pageOpen;
      if (revise) reviseHalfway(memory);
      if (!once || reread) once = { site: office.readSiteUrl(), quiet: office.readQuietMinutes() };
      // con otro sitio, todas las conversaciones salen de nuevo: el sitio nuevo no recibió ninguna
      if (reread) talked.clear();
      // este proceso tiene el candado de la oficina de la máquina: él mueve el tablero con los hechos de cada foto
      const data = await office.collect({ home, queryAll: query, queryPrs, siteUrl: async () => once.site, quietMinutes: async () => once.quiet, envelopes, memory, syncBoard: true });
      const charlaFailures = [];
      const later = {};
      const said = charlas ? changedTalks(office, envelopes, talked, Date.now(), charlaFailures, later) : null;
      parentPort.postMessage({ data, files: [...envelopes.files], recipients: [...(envelopes.recipients || [])], coordinator: envelopes.coordinator, readAt: query.readAt(), halfwayReadAt: memory.halfwayReadAt, counted, charlas: said, charlaFailures, charlaNextAt: later.at == null ? null : later.at });
    } catch (e) {
      parentPort.postMessage({ error: e && e.message ? e.message : String(e), stack: e && e.stack });
    }
  });
}

// Le pide una foto al hilo. Si el hilo se cae, esa foto falla y la próxima arranca otro, sin lo que recordaba.
function photoAsker() {
  let worker = null;
  let waiting = null;
  const settle = (fn, value) => { const w = waiting; waiting = null; if (w) w[fn](value); };
  const start = () => {
    const w = new Worker(__filename, { workerData: { officePhoto: true } });
    const gone = (e) => { if (worker === w) worker = null; settle('reject', e); };
    w.on('message', (m) => {
      if (!m.error) { settle('resolve', m); return; }
      settle('reject', Object.assign(new Error(m.error), m.stack ? { stack: m.stack } : {}));
    });
    w.on('error', gone);
    w.on('exit', () => gone(new Error('el hilo de la foto se cerró')));
    return w;
  };
  return (request) => new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    if (!worker) worker = start();
    worker.postMessage(request);
  });
}

async function serve() {
  const home = os.homedir();
  const sdir = stateDir(home);
  const dir = officeDirOf(sdir);
  const lockFile = lockPathOf(sdir);
  const holder = readLockFile(lockFile);
  if (holder && holder.pid !== process.pid && await lockOwner(holder, waitTime('office.owner_wait_ms', OWNER_WAIT_MS)) === 'office') {
    process.stderr.write(`${new Date().toISOString()} otra oficina está viva (pid ${holder.pid}): este proceso se va sin tocar el candado\n`);
    releaseStarting();
    return;
  }
  const office = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
  const { sessionsBySid } = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  const testing = process.env.TYCON_OFFICE_TEST === '1';
  const token = crypto.randomBytes(16).toString('hex');
  const counters = { reads: 0, sends: 0, intervals: 0, prRefreshes: 0, topicRuns: 0, projectReads: 0, assignedReads: 0, probes: 0, rescues: 0 };
  // cada cuánto se repasa lo vigilado por si el aviso del sistema no llegó; office.watch_probe_ms lo cambia, y 0 lo apaga
  const probeMs = waitTime('office.watch_probe_ms', WATCH_PROBE_MS, { allowZero: true });
  // en las pruebas, cada reloj que repite queda contado: el proceso no consulta cada tanto
  if (testing) {
    const every = global.setInterval;
    global.setInterval = (...a) => { counters.intervals += 1; return every(...a); };
  }
  const notes = [];
  const askPhoto = photoAsker();
  // «A medio camino» se revisa al abrir la oficina, al cerrarse una sesión (lo ve el hilo) y cada tanto con la página abierta
  let reviseNext = false;
  let halfwayReadAt = null;
  // a quién corresponde cada nombre, según la última foto: vive sólo en este proceso
  const envelopes = { files: new Map(), recipients: new Map(), coordinator: null };
  let threadCounted = { queries: 0, intervals: 0 };
  // el enlace al sitio se decide al arrancar, y otra vez con el aviso de una sesión nueva o de la capa del equipo nueva
  // (`relink`, más abajo): la dirección puede llegar o cambiar con el proceso vivo
  const startedAt = Date.now();
  let siteAddress = linkedSite(office.readSiteUrl());
  // con un sitio que entiende la conversación, la próxima foto la lee: si no, esperaría al próximo cambio
  const charlaReady = () => schedule();
  let link = siteAddress ? createLink({ site: siteAddress, sdir, home, onCharlaReady: charlaReady }) : null;
  let limits = lifeLimits(Boolean(link));
  let rereadNext = false;
  // cuántas veces cambió el enlace: una foto pedida antes de un cambio leyó la dirección vieja y no sale
  let linkTurn = 0;
  let pendingCharlas = null;
  let charlaTimer = null;
  const deliverCharlas = () => {
    const charlas = pendingCharlas;
    pendingCharlas = null;
    if (charlas && link) for (const [name, said] of Object.entries(charlas)) link.charla(name, said);
  };
  // las mismas sesiones que cuenta /wip: vivas, sin los agentes internos de otras sesiones
  const liveSessions = () => [...sessionsBySid(path.join(claudeDir(home), 'sessions'), [], path.join(claudeDir(home), 'projects'))]
    .filter(([, s]) => s.alive && !s.internal).map(([sid]) => sid).sort();

  // la foto: lo mismo que la foto fija, más lo que este proceso no pudo hacer
  const snapshot = async () => {
    counters.reads += 1;
    const request = { revise: reviseNext, pageOpen: clients.size > 0, reread: rereadNext, charlas: Boolean(link && link.takesCharla()) };
    reviseNext = false;
    rereadNext = false;
    const { data, files, recipients, coordinator, readAt, halfwayReadAt: halfwayAt, counted, charlas, charlaFailures, charlaNextAt } = await askPhoto(request);
    // salen después de la foto (`deliverCharlas`): el sitio no guarda la conversación de una sesión que su foto no nombra
    pendingCharlas = charlas;
    // una conversación que creció antes de su minuto se lee cuando le toca, aunque no cambie nada más
    clearTimeout(charlaTimer);
    charlaTimer = charlaNextAt == null ? null : setTimeout(() => { charlaTimer = null; if (!done) schedule(); }, Math.max(0, charlaNextAt - Date.now()) + 50);
    // el reloj no mantiene vivo al proceso: su vida la deciden las sesiones y el tope
    if (charlaTimer && charlaTimer.unref) charlaTimer.unref();
    if (link) link.keepTalks(files.map(([name]) => name));
    for (const failure of new Set(charlaFailures || [])) appendLog(sdir, failure);
    halfwayReadAt = halfwayAt;
    envelopes.files = new Map(files);
    envelopes.recipients = new Map(recipients || []);
    envelopes.coordinator = coordinator;
    threadCounted = counted;
    data.unreadable.push(...notes);
    if (readAt != null) data.meta.pedidosLeidos = hhmm(readAt);
    return data;
  };
  // la primera foto se arma después de escuchar y vigilar: el proceso contesta enseguida, y un cambio que llega
  // mientras se arma no se pierde. La página y el WebSocket la esperan.
  let last = null;
  let lastJson = null;
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });

  const clients = new Set();
  let idle = null;
  let cap = null;
  let done = false;
  // cuándo se mandó la última foto (la primera también cuenta): la mide `photoDue`, contra la hora de decidir la próxima.
  // Si se midiera desde la lectura, una lectura lenta seguida de una rápida mandaría dos fotos más juntas que el intervalo
  let lastSentAt = 0;
  const broadcast = (readAt = Date.now()) => {
    // en las pruebas, la hora en que empezó a leerse: el intervalo de la carga se mide ahí, no a la llegada, que corre
    // con lo que tardó cada lectura
    const sentAt = Date.now();
    const msg = JSON.stringify({ type: 'foto', data: last, ...(testing ? { leidaEn: readAt, enviadaEn: sentAt } : {}) });
    for (const c of clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
    if (link) link.update(last);
    counters.sends += 1;
    lastSentAt = sentAt;
  };
  // en las pruebas, una carga que cambia en cada lectura: la de verdad, en números enteros, puede quedar igual
  let testLoad = 0;
  const withTestLoad = (d) => {
    if (!testing || process.env.TYCON_OFFICE_TEST_LOAD !== 'changes' || !d || !d.meta) return d;
    testLoad += 1;
    return { ...d, meta: { ...d.meta, maquina: { memoria: testLoad % 100, procesador: 50 } } };
  };
  // en las pruebas, una de cada dos fotos tarda más en leerse: las lecturas desparejas de una máquina cargada
  const testSlowRead = async () => {
    const ms = testing ? waitTime('office.test_slow_read_ms', 0) : 0;
    // lenta la lectura que sigue a una foto mandada en número par: dos fotos seguidas, una lenta y otra rápida
    if (ms > 0 && counters.sends % 2 === 0) await new Promise((r) => setTimeout(r, ms));
  };
  let pending = null;
  let running = false;
  let again = false;
  // lo que tardó la última foto y cuándo terminó: de ahí sale el descanso sin páginas (photoGap)
  let lastPhotoMs = 0;
  let lastPhotoEndedAt = 0;
  // hay una foto pedida que espera ese descanso: la primera página que se abre la adelanta
  let resting = false;
  const machineEveryMs = waitTime('office.machine_photo_ms', MACHINE_PHOTO_MS);
  const recompute = async () => {
    if (running) { again = true; return; }
    running = true;
    resting = false;
    const startedPhotoAt = Date.now();
    try {
      const turn = linkTurn;
      const readAt = Date.now();
      const data = withTestLoad(await snapshot());
      noteStories();
      await testSlowRead();
      // el enlace cambió mientras se armaba: esta foto nombra el sitio de antes; se arma otra con la dirección nueva
      if (turn !== linkTurn) { pendingCharlas = null; again = true; return; }
      const json = photoKey(data);
      if (photoDue({ json, lastJson, data, last, now: Date.now(), lastSentAt, everyMs: machineEveryMs })) { last = data; lastJson = json; broadcast(readAt); }
      deliverCharlas();
    } catch (e) {
      // la página se entera con la foto que tiene, más el aviso (uno solo); la próxima foto buena lo saca
      const failed = 'la foto no se pudo recalcular';
      // queda también en el registro del proceso: sin páginas abiertas, nadie más se entera
      process.stderr.write(`${new Date().toISOString()} ${failed}: ${e && e.stack ? e.stack : e}\n`);
      if (last) {
        const shown = { ...last, unreadable: [...(last.unreadable || []).filter((u) => !u.startsWith(failed)), `${failed}: ${e.message}`] };
        const json = photoKey(shown);
        if (json !== lastJson) { last = shown; lastJson = json; broadcast(); }
      }
    } finally {
      running = false;
      lastPhotoEndedAt = Date.now();
      lastPhotoMs = lastPhotoEndedAt - startedPhotoAt;
      if (lockLost()) shutdown();
      if (again && !done) { again = false; schedule(); }
      if (link && !done) reviewLife();
    }
  };
  const schedule = () => {
    clearTimeout(pending);
    const rest = lastPhotoEndedAt + photoGap({ pageOpen: clients.size > 0, lastPhotoMs }) - Date.now();
    resting = rest > DEBOUNCE_MS;
    pending = setTimeout(recompute, Math.max(DEBOUNCE_MS, rest));
  };
  const noteOnce = (text) => { if (!notes.includes(text)) notes.push(text); schedule(); };

  // la lectura de los pedidos abiertos, al día mientras alguien mira: en las pruebas sólo corre el guion que ellas le den
  const prRefresher = testing ? process.env.TYCON_OFFICE_PR_REFRESH : path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js');
  const prEveryMs = waitTime('office.pr_photo_ms', PR_PHOTO_MS);
  let prTimer = null;
  let prRunning = false;
  const prPhotoAge = () => { try { return Date.now() - fs.statSync(path.join(sdir, 'stuck-prs-photo.json')).mtimeMs; } catch { return Infinity; } };
  // con el cuidador de pedidos vivo en la máquina (scripts/tools/pr-keeper.js), la lectura es suya: deja la misma foto en
  // cada vuelta, y la oficina la lee sin salir a la red (T-600: una lectura son unas 15 consultas a la plataforma). Con una
  // foto de más de KEEPER_PHOTO_MAX_MS la renueva igual: el cuidador cuenta como vivo hasta dos vueltas sin latir
  const keeperAlive = () => { try { return prPhotoAge() < KEEPER_PHOTO_MAX_MS && Boolean(require(path.join(__dirname, '..', 'pr-keeper.js')).alive({ home })); } catch { return false; } };
  const refreshPrPhoto = () => {
    if (prRunning || !prRefresher || process.env.TYCON_STUCK_PR_NOTICE === '0' || keeperAlive()) return;
    prRunning = true;
    counters.prRefreshes += 1;
    const child = spawn(process.execPath, [prRefresher, '--refresh', require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).teamTree({ env: process.env })], { stdio: 'ignore', windowsHide: true, timeout: 2 * 60 * 1000 });
    child.on('error', (e) => { prRunning = false; noteOnce(`los pedidos abiertos no se pudieron leer: ${e.message}`); });
    child.on('exit', () => { prRunning = false; schedule(); });
    child.unref();
  };
  // la carga de la máquina, al día aunque la oficina no tenga novedades: una foto nueva cada `machineEveryMs` mientras
  // alguien mira (una página, o el sitio con sesiones vivas). Sale sólo si la carga cambió (photoDue)
  let machineTimer = null;
  const machineTick = () => {
    if (done || !(clients.size || (link && liveSessions().length))) { machineTimer = null; return; }
    schedule();
    machineTimer = setTimeout(machineTick, machineEveryMs);
    machineTimer.unref();
  };
  const startMachineTicks = () => { if (!machineTimer && !done) { machineTimer = setTimeout(machineTick, machineEveryMs); machineTimer.unref(); } };
  const prTick = () => {
    if (!clients.size) { prTimer = null; return; }
    const age = prPhotoAge();
    if (age >= prEveryMs) refreshPrPhoto();
    prTimer = setTimeout(prTick, age >= prEveryMs ? prEveryMs : prEveryMs - age);
    prTimer.unref();
  };

  // las historias de los proyectos de la persona, de fondo, sólo mientras alguien mira y a lo sumo cada media hora: la foto no
  // la espera, lee lo que dejó la última. En las pruebas sólo corre el guion que ellas le den
  const projectsReader = testing ? process.env.TYCON_OFFICE_PROJECTS_READ : path.join(__dirname, 'project-stories.js');
  const projectsEveryMs = waitTime('office.projects_ms', PROJECTS_MS);
  let projectsTimer = null;
  let projectsRunning = false;
  const projectsAge = () => { try { return Date.now() - fs.statSync(path.join(sdir, 'office', 'project-stories.json')).mtimeMs; } catch { return Infinity; } };
  // `mode`: la lectura entera de cada media hora (`--refresh`) o el control de cada minuto (`--refresh-if-moved`); las dos
  // comparten `projectsRunning`, así que nunca corren a la vez, y el mismo aviso si se caen
  const readProjects = (mode = '--refresh') => {
    if (projectsRunning || !projectsReader) return;
    projectsRunning = true;
    counters.projectReads += 1;
    const child = spawn(process.execPath, [projectsReader, mode], { stdio: 'ignore', windowsHide: true, timeout: 5 * 60 * 1000 });
    child.on('error', (e) => { projectsRunning = false; noteOnce(`las historias de tus proyectos no se pudieron leer: ${e.message}`); });
    // un lector que se cae, o al que corta el tope, se dice: si no, la oficina mostraría la lectura vieja sin motivo
    child.on('exit', (code, signal) => {
      projectsRunning = false;
      if (code !== 0) noteOnce(`las historias de tus proyectos no se pudieron leer: el proceso terminó con ${signal || `el código ${code}`}`);
      schedule();
    });
    child.unref();
  };
  const projectsTick = () => {
    if (!clients.size) { projectsTimer = null; return; }
    const age = projectsAge();
    if (age >= projectsEveryMs) readProjects();
    projectsTimer = setTimeout(projectsTick, age >= projectsEveryMs ? projectsEveryMs : projectsEveryMs - age);
    projectsTimer.unref();
  };
  // el control de cada minuto: sólo con alguien mirando, y sin lanzar otro si hay una lectura en curso
  const projectsCheckMs = waitTime('office.projects_check_ms', PROJECTS_CHECK_MS);
  let projectsCheckTimer = null;
  const projectsCheckTick = () => {
    if (!clients.size) { projectsCheckTimer = null; return; }
    readProjects('--refresh-if-moved');
    projectsCheckTimer = setTimeout(projectsCheckTick, projectsCheckMs);
    projectsCheckTimer.unref();
  };

  // lo asignado a la persona de esta máquina, leído con su propio token (my-assigned.js), de fondo y uno por vez. Cada
  // `assigned.every_minutes` mientras alguien mira (la misma condición que la carga de la máquina), y enseguida al
  // arrancar, con una sesión nueva, con la primera página y cuando una ejecución toma o suelta una historia. Nunca dos en
  // menos de un minuto (lo pedido antes corre al terminar el plazo) y, tras una falla, la espera crece (nextWait): una
  // plataforma que limita pedidos no recibe más. Apagado (my-assigned.liveSwitch), no se lanza nada. En las pruebas
  // sólo corre el guion que ellas le den
  const MY = require('./my-assigned.js');
  const assignedReader = testing ? process.env.TYCON_OFFICE_ASSIGNED_READ : path.join(__dirname, 'my-assigned.js');
  const assignedTimings = () => { try { return MY.timings(process.env, MY.everyMinutes()); } catch { return MY.timings(process.env, MY.DEFAULT_MINUTES); } };
  let assignedEvery = assignedTimings();
  const assigned = { running: false, startedAt: null, failed: false, waitMs: null, pending: false, hold: null, periodic: null };
  const assignedOn = () => { try { return MY.liveSwitch().on; } catch { return false; } };
  const someoneWatches = () => clients.size > 0 || Boolean(link && liveSessions().length);
  // la última medición, al sitio: el enlace la manda si el sitio la anuncia, al conectar y cuando cambia
  const sendAssigned = () => {
    if (!link || !assignedOn()) return;
    const datos = MY.forSite(MY.readFile(sdir));
    if (datos) link.asignados(datos);
  };
  const armAssignedPeriodic = () => {
    clearTimeout(assigned.periodic);
    assigned.periodic = null;
    if (done || assigned.startedAt == null || !someoneWatches()) return;
    const due = assigned.startedAt + (assigned.failed ? assigned.waitMs : assignedEvery.everyMs);
    assigned.periodic = setTimeout(() => { assigned.periodic = null; if (someoneWatches()) readAssigned(); }, Math.max(0, due - Date.now()));
    assigned.periodic.unref();
  };
  function readAssigned() {
    if (done || !assignedReader || !assignedOn()) return;
    if (assigned.running) { assigned.pending = true; return; }
    const now = Date.now();
    const notBefore = assigned.startedAt == null ? 0 : assigned.startedAt + (assigned.failed ? assigned.waitMs : assignedEvery.gapMs);
    if (now < notBefore) {
      assigned.pending = true;
      if (!assigned.hold) {
        assigned.hold = setTimeout(() => { assigned.hold = null; if (assigned.pending) { assigned.pending = false; readAssigned(); } }, notBefore - now);
        assigned.hold.unref();
      }
      return;
    }
    assigned.running = true;
    assigned.pending = false;
    assigned.startedAt = now;
    counters.assignedReads += 1;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      assigned.running = false;
      const prev = assigned.failed ? assigned.waitMs : null;
      assigned.failed = !ok;
      assigned.waitMs = MY.schedule.nextWait({ everyMs: assignedEvery.everyMs, prevWaitMs: prev, ok });
      sendAssigned();
      // la oficina local relee la lista («asignada a vos» en las historias)
      schedule();
      armAssignedPeriodic();
      if (assigned.pending) { assigned.pending = false; readAssigned(); }
    };
    const child = spawn(process.execPath, [assignedReader, '--refresh'], { stdio: 'ignore', windowsHide: true, timeout: 5 * 60 * 1000 });
    child.on('error', (e) => { noteOnce(`lo asignado no se pudo leer: ${e.message}`); finish(false); });
    child.on('exit', (code) => finish(code === 0));
    child.unref();
  }
  // las historias que tienen las ejecuciones de la máquina: una que entra o sale es una que se toma o se suelta. Salen de
  // los marcadores de las ejecuciones (`<estado>/active`), que es de donde la foto saca la historia de cada sesión: el
  // campo `historia` de la foto lo llevan sólo algunas tarjetas
  const storiesKey = () => {
    let names = [];
    try { names = fs.readdirSync(path.join(sdir, 'active')).filter((f) => f.endsWith('.json')); } catch { return ''; }
    const ids = new Set();
    for (const f of names) {
      try { const j = JSON.parse(fs.readFileSync(path.join(sdir, 'active', f), 'utf8')); if (j && j.storyId != null) ids.add(String(j.storyId)); } catch { /* uno a medio escribir: la foto siguiente lo lee */ }
    }
    return [...ids].sort().join('\n');
  };
  let lastStories = null;
  const noteStories = () => {
    const k = storiesKey();
    if (lastStories !== null && k !== lastStories) readAssigned();
    lastStories = k;
  };

  // el tema de los trabajos nuevos, de fondo y a lo sumo una vez por minuto: armar la foto no espera al modelo. Sólo con una
  // página conectada, trabajos por clasificar y pasado el plazo que dejó la última vez. En las pruebas sólo corre el guion que le den
  const topicsRunner = testing ? process.env.TYCON_OFFICE_TOPICS_RUN : path.join(__dirname, 'topics.js');
  const topicsEveryMs = waitTime('office.topics_ms', TOPICS_MS);
  let topicsTimer = null;
  let topicsRunning = false;
  let topicsHoldUntil = 0;
  // un proceso caído no dejó su plazo: sin esta espera se relanzaría cada minuto, y puede haber gastado modelo antes de caerse
  const topicsFailed = (why) => {
    topicsRunning = false;
    topicsHoldUntil = Date.now() + topics.BACKOFF_MS;
    noteOnce(`los temas no se pudieron clasificar: ${why}`);
  };
  const topicsDue = () => {
    if (Date.now() < topicsHoldUntil) return false;
    const { temas } = topics.readTopics(sdir);
    const { nextAt, sinModelo } = topics.readState(sdir).state;
    // sin nada que clasificar sólo hace falta mirar si el modelo volvió
    if (!sinModelo && !topics.readPending(sdir).some((w) => w && w.clave && !temas[w.clave])) return false;
    return !(Number.isFinite(nextAt) && Date.now() < nextAt);
  };
  const runTopics = () => {
    if (topicsRunning || !topicsRunner || !topicsDue()) return;
    topicsRunning = true;
    counters.topicRuns += 1;
    const child = spawn(process.execPath, [topicsRunner, '--classify'], { stdio: 'ignore', windowsHide: true, timeout: 2 * 60 * 1000 });
    child.on('error', (e) => topicsFailed(e.message));
    child.on('exit', (code, signal) => {
      if (code !== 0) { topicsFailed(`el proceso terminó con ${signal || `el código ${code}`}`); return; }
      topicsRunning = false;
      schedule();
    });
    child.unref();
  };
  const topicsTick = () => {
    if (!clients.size) { topicsTimer = null; return; }
    runTopics();
    topicsTimer = setTimeout(topicsTick, topicsEveryMs);
    topicsTimer.unref();
  };

  const halfwayEveryMs = waitTime('office.halfway_ms', HALFWAY_MS);
  let halfwayTimer = null;
  const reviseHalfwaySoon = () => { reviseNext = true; schedule(); };
  const halfwayTick = () => {
    reviseHalfwaySoon();
    halfwayTimer = setTimeout(halfwayTick, halfwayEveryMs);
    halfwayTimer.unref();
  };
  // la primera página de un proceso que recién leyó no vuelve a pedir lo mismo
  const halfwayOnOpen = () => {
    if (halfwayTimer) return;
    if (halfwayReadAt != null && Date.now() - halfwayReadAt >= waitTime('office.halfway_fresh_ms', HALFWAY_OPEN_FRESH_MS)) reviseHalfwaySoon();
    halfwayTimer = setTimeout(halfwayTick, halfwayEveryMs);
    halfwayTimer.unref();
  };

  const okHost = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  const okOrigin = (o) => o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}`;
  const tokenOf = (url) => url.searchParams.get('t') || '';
  const okToken = (url) => {
    const t = Buffer.from(tokenOf(url));
    const want = Buffer.from(token);
    return t.length === want.length && crypto.timingSafeEqual(t, want);
  };
  const urlOf = (req) => { try { return new URL(req.url, 'http://127.0.0.1'); } catch { return null; } };
  const deny = (res) => { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end('403'); };

  // el aviso de quien cambió algo: sólo dispara un recálculo, nada de lo que trae se usa
  let settle = null;
  const onEvent = (req, res) => {
    const answer = (code) => { res.writeHead(code, { 'cache-control': 'no-store' }); res.end(); };
    if (req.method !== 'POST') { req.resume(); answer(405); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size <= MAX_EVENT_BYTES) chunks.push(d); });
    req.on('error', () => { /* el que avisó cortó */ });
    req.on('end', () => {
      if (size > MAX_EVENT_BYTES) { answer(413); return; }
      let type = null;
      try { ({ type } = JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { /* abajo: sin tipo */ }
      if (!EVENT_TYPES.includes(type)) { answer(400); return; }
      answer(204);
      if (type === 'session' || type === 'config') relink(type);
      // una sesión nueva lee lo asignado enseguida; la capa del equipo nueva puede traer otro intervalo
      if (type === 'session') readAssigned();
      if (type === 'config') assignedEvery = assignedTimings();
      schedule();
      clearTimeout(settle);
      settle = setTimeout(schedule, EVENT_SETTLE_MS);
    });
  };

  // «Quitar» una sesión cerrada: como un mensaje, desde la ventana de la oficina y nada más; el proceso vuelve a mirar
  // antes de borrar (office.removeClosed) y la foto siguiente ya no la tiene
  const onRemove = (req, res) => {
    const answer = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(body ? JSON.stringify(body) : undefined); };
    if (req.method !== 'POST') { req.resume(); answer(405); return; }
    if (!okOrigin(req.headers.origin) || req.headers['sec-fetch-site'] !== 'same-origin') { req.resume(); answer(403); return; }
    if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) { req.resume(); answer(415); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size <= MAX_EVENT_BYTES) chunks.push(d); });
    req.on('error', () => { /* la ventana cortó */ });
    req.on('end', () => {
      if (size > MAX_EVENT_BYTES) { answer(413); return; }
      let id = null;
      try { ({ id } = JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { /* abajo: sin id */ }
      const closedIds = ((last && last.cerradas) || []).map((c) => c.id).filter(Boolean);
      const r = office.removeClosed(sdir, id, closedIds);
      answer(r.status, r.motivo ? { motivo: r.motivo } : null);
      if (r.status === 204) schedule();
    });
  };

  const messages = officeMessages({ sdir, envelopes, okOrigin, log: (l) => appendLog(sdir, l), notify: (m) => { for (const c of clients) if (c.readyState === WebSocket.OPEN) c.send(JSON.stringify({ type: 'mensaje', ...m })); } });

  const server = http.createServer((req, res) => {
    const url = urlOf(req);
    if (!url || !okHost(req.headers.host) || !okToken(url)) { deny(res); return; }
    const send = (type, body) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (url.pathname === '/event') { onEvent(req, res); return; }
    if (url.pathname === '/quitar') { onRemove(req, res); return; }
    if (url.pathname === '/mensaje') { ready.then(() => messages.onPost(req, res), () => { req.resume(); res.writeHead(503, { 'cache-control': 'no-store' }); res.end(); }); return; }
    if (url.pathname === '/') {
      ready.then(() => send('text/html; charset=utf-8', office.page(last, { live: { token } }))).catch((e) => {
        noteOnce(`la página no se pudo armar: ${e.message}`);
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('la página no se pudo armar');
      });
      return;
    }
    if (url.pathname === '/page.js') { send('text/javascript; charset=utf-8', fs.readFileSync(path.join(__dirname, 'page.js'))); return; }
    if (url.pathname === '/health') { send('application/json', JSON.stringify({ pid: process.pid, address: server.address().address })); return; }
    if (url.pathname.startsWith('/modules/')) {
      let key = null;
      try { key = decodeURIComponent(url.pathname.slice('/modules/'.length)); } catch { /* un % roto no es ningún módulo: 404 abajo */ }
      // sólo las claves propias de la lista: `constructor` o `toString` no son módulos
      const rel = key != null && Object.prototype.hasOwnProperty.call(office.MODULES, key) ? office.MODULES[key] : null;
      if (!rel) { res.writeHead(404); res.end(); return; }
      send('text/javascript; charset=utf-8', office.moduleSource(key, rel));
      return;
    }
    // sólo se lee al tocar a una persona, y sólo una que está en la oficina: el nombre es una clave, nunca una ruta
    if (url.pathname === '/conversacion') {
      ready.then(() => {
        const name = url.searchParams.get('s') || '';
        const said = office.conversationOf(envelopes, name);
        // una sesión de Codex no tiene su conversación acá, y la ventana dice por qué no se le puede escribir
        const codex = said ? null : messages.stateOf(name);
        if (codex && codex.recibe === 'codex') { send('application/json; charset=utf-8', JSON.stringify({ sinConversacion: true, oficina: codex })); return; }
        if (!said) { res.writeHead(404, { 'cache-control': 'no-store' }); res.end(); return; }
        send('application/json; charset=utf-8', JSON.stringify({ ...said, oficina: messages.stateOf(name) }));
      }).catch((e) => {
        process.stderr.write(`${new Date().toISOString()} la conversación no se pudo leer: ${e && e.code ? e.code : 'error'}\n`);
        if (!res.headersSent) res.writeHead(500, { 'cache-control': 'no-store' });
        res.end();
      });
      return;
    }
    if (testing && url.pathname === '/debug/counters') { send('application/json', JSON.stringify({ ...counters, queries: threadCounted.queries, intervals: counters.intervals + threadCounted.intervals, linked: { site: siteAddress, idleMs: limits.idleMs, capMs: limits.capMs } })); return; }
    res.writeHead(404); res.end();
  });

  const wss = new WebSocket.WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  server.on('upgrade', (req, socket, head) => {
    const url = urlOf(req);
    if (!url || url.pathname !== '/live' || !okHost(req.headers.host) || !okOrigin(req.headers.origin) || !okToken(url)) {
      // tras el upgrade el socket ya no tiene el manejador de errores del servidor: un corte de golpe del otro lado
      // tiraría el proceso. Se le pone uno y se cierra del todo
      socket.on('error', () => { /* el que pidió cortó: no hay nada que contestarle */ });
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroySoon();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // una conexión que termina de llegar durante el apagado se cierra igual que las demás
      if (done) { ws.close(1001, 'la oficina se cerró'); return; }
      clients.add(ws);
      // una foto que esperaba el descanso sin páginas sale ya: ahora hay quien la mire
      if (clients.size === 1 && resting) schedule();
      // la oficina se abre: lo asignado se lee enseguida
      if (clients.size === 1) readAssigned();
      reviewLife();
      if (!prTimer) prTick();
      startMachineTicks();
      if (!projectsTimer) projectsTick();
      // el primer control, a su intervalo: al abrir ya corre la lectura de cada media hora si hace falta
      if (!projectsCheckTimer) { projectsCheckTimer = setTimeout(projectsCheckTick, projectsCheckMs); projectsCheckTimer.unref(); }
      if (!topicsTimer) topicsTick();
      halfwayOnOpen();
      // el canal de vuelta está cerrado: un mensaje cierra la conexión sin leerse
      ws.on('message', () => { ws.close(1008, 'el canal de vuelta está cerrado'); noteOnce(BACK_CHANNEL); });
      // un mensaje de más de 1 KB lo corta la librería sola, con 1009, antes de leerlo
      // sólo el corte por tamaño es un mensaje de la página; un corte de red no lo es (lo dice el `close`)
      ws.on('error', (e) => { if (e && e.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') noteOnce(BACK_CHANNEL); });
      ws.on('close', () => { clients.delete(ws); reviewLife(); if (!clients.size) { clearTimeout(prTimer); prTimer = null; clearTimeout(projectsTimer); projectsTimer = null; clearTimeout(projectsCheckTimer); projectsCheckTimer = null; clearTimeout(topicsTimer); topicsTimer = null; clearTimeout(halfwayTimer); halfwayTimer = null; } });
      ready.then(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'foto', data: last })); })
        .catch((e) => { noteOnce(`una página no recibió la foto: ${e.message}`); try { ws.close(1011, 'sin foto'); } catch { /* ya cerrada */ } });
    });
  });

  let port = 0;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;

  // el candado: carpeta y archivo sólo para su dueño; se escribe entero y después se renombra
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tmp = `${lockFile}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, port, token, startedAt: new Date().toISOString() }));
  fs.closeSync(fd);
  whileHeld(() => fs.renameSync(tmp, lockFile));
  releaseStarting();
  if (testing) fs.appendFileSync(path.join(dir, 'starts.log'), `${process.pid}\n`);
  // lo que quedó vencido en el buzón mientras la oficina estaba cerrada no se entrega
  messages.sweep();

  // el repaso de lo vigilado (T-1461): la primera vez que sirve un cambio sin aviso del sistema queda dicho en el registro
  let rescueSaid = false;
  const onRescue = () => {
    if (rescueSaid) return;
    rescueSaid = true;
    appendLog(sdir, `un cambio en las carpetas vigiladas llegó sin el aviso del sistema (con la máquina cargada llega tarde o no llega): lo vio el repaso de cada ${Math.round(probeMs / 1000)} s`);
  };
  const unwatch = testing && process.env.TYCON_OFFICE_NO_WATCH === '1' ? () => {} : watchSessionDirs(home, sdir, schedule, notes, { probeMs, stats: counters, onRescue });

  // el apagado, los dos relojes y las señales se arman antes de la primera foto: una foto que se cuelga no deja el
  // proceso vivo para siempre, y una señal mientras se arma borra el candado igual
  let sessionCheck = null;
  // la cola del tablero sin red sale sola (historia 8.341, AC 8): un reloj propio de 60 s, que no depende del enlace con
  // el sitio. Se reprograma al terminar cada vuelta, así nunca hay dos a la vez; sin el tablero en el sitio o sin nada
  // pendiente en la cola no consulta nada
  let boardQueue = null;
  const boardQueueTurn = () => {
    boardQueue = setTimeout(() => {
      Promise.resolve().then(() => require('./board-remote.js').vaciarCola(sdir))
        .catch((e) => process.stderr.write(`${new Date().toISOString()} la cola del tablero no salió: ${e.message}\n`))
        .finally(() => { if (!done) boardQueueTurn(); });
    }, BOARD_QUEUE_MS);
    boardQueue.unref();
  };
  boardQueueTurn();
  function shutdown() {
    if (done) return;
    done = true;
    clearTimeout(idle); clearTimeout(cap); clearTimeout(pending); clearTimeout(settle); clearTimeout(prTimer); clearTimeout(machineTimer); clearTimeout(topicsTimer); clearTimeout(halfwayTimer); clearInterval(sessionCheck); clearTimeout(boardQueue);
    clearTimeout(assigned.hold); clearTimeout(assigned.periodic);
    unwatch();
    messages.stop();
    if (link) link.stop();
    for (const c of clients) { try { c.close(1001, 'la oficina se cerró'); } catch { /* ya cerrada */ } }
    try {
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (lock && lock.pid === process.pid) fs.unlinkSync(lockFile);
    } catch { /* sin candado o de otro: no se toca */ }
    server.close();
    // process.exit espera al hilo de la foto, y un hilo trabado en un proceso hijo lo deja vivo. La foto en curso tiene
    // un rato para terminar (puede estar guardando el tablero); si no termina, el proceso se termina sin esperarla
    const leaveBy = Date.now() + 150 + EXIT_PHOTO_WAIT_MS;
    const leave = () => {
      if (!running) process.exit(0);
      else if (Date.now() >= leaveBy) process.kill(process.pid, 'SIGKILL');
      else setTimeout(leave, 50).unref();
    };
    setTimeout(leave, 150).unref();
  }
  // otro proceso escribió su candado encima: sigue uno solo, y es el otro
  function lockLost() {
    const lock = readLockFile(lockFile);
    return Boolean(lock) && lock.pid !== process.pid;
  }
  // con páginas (o, con el sitio, con sesiones vivas) no corre el reloj de apagado; sin nada, arranca una sola vez
  function reviewLife() {
    if (clients.size || (link && liveSessions().length)) { clearTimeout(idle); idle = null; return; }
    if (idle == null) idle = setTimeout(shutdown, waitTime('office.idle_ms', limits.idleMs));
  }
  // con el sitio, una sesión que muere no toca ninguna carpeta: el repaso la ve
  function watchSessions() {
    let seen = liveSessions().join('\n');
    sessionCheck = setInterval(() => {
      if (lockLost()) { shutdown(); return; }
      const now = liveSessions().join('\n');
      if (now !== seen) { seen = now; schedule(); }
      reviewLife();
      // el reloj de la carga se paró si se fueron todas las sesiones: vuelve con la primera que aparece; el de lo asignado, igual
      if (now) startMachineTicks();
      if (now && !assigned.periodic && !assigned.running) armAssignedPeriodic();
    }, waitTime('office.session_check_ms', SESSION_CHECK_MS));
  }
  // el tope cuenta desde que arrancó el proceso, con los límites del enlace de ahora
  const armCap = () => { clearTimeout(cap); cap = setTimeout(shutdown, Math.max(0, waitTime('office.max_ms', limits.capMs) - (Date.now() - startedAt))); };
  /**
   * Vuelve a decidir el enlace con la dirección de ahora: aparecida, se enlaza y vive con las sesiones; cambiada, corta el
   * enlace viejo (aunque esté a mitad del saludo) y abre otro; ida, corta y vuelve a la vida de la oficina local. Con la
   * configuración ilegible el enlace queda como estaba.
   */
  function relink(type) {
    const read = office.readSiteUrl();
    if (read.code !== 0 && read.code !== 3) {
      appendLog(sdir, `no se pudo leer la dirección del sitio (${String(read.out || '').trim().split('\n')[0].slice(0, 160) || `salió ${read.code}`}): el enlace queda como estaba`);
      return;
    }
    const next = linkedSite(read);
    if (next === siteAddress) { if (type === 'session' && link) link.wake(); return; }
    if (link) link.stop();
    siteAddress = next;
    link = next ? createLink({ site: next, sdir, home, onCharlaReady: charlaReady }) : null;
    // el enlace nuevo arranca con la última medición de lo asignado: la manda al conectar, si el sitio la anuncia
    sendAssigned();
    limits = lifeLimits(Boolean(link));
    appendLog(sdir, link ? `el proceso de la oficina se enlazó con ${next}, sin reiniciarse` : 'el proceso de la oficina dejó el sitio: vuelve a vivir con la página local');
    if (link && !sessionCheck) watchSessions();
    if (!link && sessionCheck) { clearInterval(sessionCheck); sessionCheck = null; }
    clearTimeout(idle); idle = null;
    armCap();
    reviewLife();
    // la foto que sigue relee la dirección (`meta.sitio`) y sale entera, aunque lo demás no haya cambiado: el sitio nuevo
    // no recibe la vieja, que nombra al otro. Antes de la primera foto, el enlace lo arranca el arranque
    rereadNext = true;
    linkTurn += 1;
    lastJson = null;
    if (link && last) { link.start(); startMachineTicks(); }
  }
  reviewLife();
  armCap();
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, shutdown);
  if (link) watchSessions();

  // mientras se arma la primera foto, un cambio deja pedida otra (`again`): se calcula apenas termina
  running = true;
  try {
    last = withTestLoad(await snapshot());
    lastStories = storiesKey();
    lastJson = photoKey(last);
    lastSentAt = Date.now();
  } catch (e) {
    unwatch();
    // el candado se borra sólo si es el de este proceso: otro arranque pudo haberlo escrito encima
    if (!lockLost()) { try { fs.unlinkSync(lockFile); } catch { /* sin candado: no se toca */ } }
    throw e;
  } finally {
    running = false;
  }
  markReady();
  if (lockLost()) { shutdown(); return; }
  if (link) { sendAssigned(); link.update(last); link.start(); startMachineTicks(); }
  if (again) { again = false; schedule(); }
  // el proceso arranca: lo asignado se lee enseguida
  readAssigned();
}

/** Suelta el candado de arranque si lo tomó quien lanzó este proceso sin esperarlo (el gancho de la sesión). */
function releaseStarting() {
  if (process.env.TYCON_OFFICE_RELEASE_STARTING !== '1') return;
  try { fs.rmSync(path.join(officeDirOf(stateDir(os.homedir())), 'server.starting'), { force: true }); } catch { /* vence solo */ }
}

if (!isMainThread && workerData && workerData.officePhoto) photoThread();
else if (require.main === module) {
  serve().catch((e) => {
    releaseStarting();
    process.stderr.write(`no arrancó: ${e && e.message ? e.message : e}\n`);
    process.exit(1);
  });
}

module.exports = { photoGap, QUIET_GAP_MAX_MS, photoDue, MACHINE_PHOTO_MS, ignoredChange, cachedQuery, watchedDirs, watchSessionDirs, watchAll, lockPathOf, officeDirOf, lifeLimits, forSite, changedTalks };
