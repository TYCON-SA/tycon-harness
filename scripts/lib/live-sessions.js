#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * live-sessions.js — quién más vive en un checkout. Una sola pieza para el aviso de llegada y el freno de git
 * (scripts/hooks/session-collision-guard.js), el arranque de una historia (pipeline.js start) y el freno del stash ajeno
 * (skills/tycon-pipeline/scripts/lib/stash-guard.js): nadie repite el criterio.
 *
 * ── LAS DOS FUENTES ───────────────────────────────────────────────────────────────────────────────────────────────
 * 1. La transcripción: cada sesión de Claude Code deja `~/.claude/projects/<carpeta-del-cwd>/<sesión>.jsonl`, y su fecha
 *    dice si se movió hace poco. Cuenta también cualquier archivo bajo `<carpeta>/<sesión>/subagents/` (los de un
 *    Workflow van más adentro, en `subagents/workflows/<wf>/`): una sesión con un pase o un revisor largo en vuelo no
 *    toca su transcripción principal y parecería muerta. Los subagentes se miran sólo si la principal se movió en las
 *    últimas 24 h (`SUBAGENTS_HORIZON_MS`): lanzarlos escribe en ella. «De este checkout» lo dice el cwd que anotó la transcripción
 *    (la raíz o debajo), no el nombre de la carpeta: la de una copia `…/repo--wt-X` empieza igual que la de `…/repo`.
 * 2. El marcador del pipeline (`<estado>/active/<sesión>.json`) con `repoPath` en este checkout, aunque su transcripción
 *    esté quieta: una sesión que espera a la persona tampoco escribe.
 * En un checkout que es un puesto de trabajo (work-slots.js), la transcripción de la sesión que lo soltó y tiene otro
 * puesto tomado no cuenta: su cwd sigue siendo la carpeta donde arrancó, pero trabaja en el otro (`soltaronElPuesto`).
 *
 * ── VIVO POR MARCADOR ─────────────────────────────────────────────────────────────────────────────────────────────
 * El corte de `pruneStale` de marker.js (que corre `list-all` antes de listar), sin podar: `lastTouch` de menos de
 * 24 h, o una de las excepciones que se leen del disco (la corrida dejada a propósito, la historia en pausa, la espera
 * de turno anotada). Las otras excepciones de `pruneStale` (perdida, firmada después del corte, terminada con cambios
 * sin guardar) piden piezas de skills/, que esta lib no carga: pasadas las 24 h esa sesión no cuenta como viva.
 * «De quién es un archivo» es otra pregunta (`claims`): ahí cuenta todo marcador presente, con cualquier edad. Para
 * dejar afuera de los controles del commit lo de otra ejecución (`claimedByOthers`) cuenta sólo el marcador vivo.
 *
 * ── SIN PROCESO ───────────────────────────────────────────────────────────────────────────────────────────────────
 * Una sesión parada (`claude stop`, `coordination.js stop`) deja su transcripción movida hace poco, y por la fecha sola
 * cuenta viva hasta que pasa su ventana. Con `sources.stopped: false` no cuenta la sesión de Claude Code que ya no tiene
 * proceso: Claude Code anota cada una en `sessions/<pid>.json`, y la parada no deja el suyo (`procesos`). Si esa carpeta
 * no se puede leer, cuentan todas, como antes: no saber no es «está parada».
 *
 * Esta lib no carga nada de skills/ (la llaman ganchos de cada comando, y el banco la copia suelta con place.js y
 * tycon-home.js al lado). No poda ni escribe nada. Lo que no puede leer va a `problems`: no cuenta como vivo ni como
 * muerto en silencio. No lista procesos: la señal es el disco (y, para un pid anotado ahí, si sigue vivo).
 *
 * CLI: `node live-sessions.js --root <repo> [--self <sesión>] [--repo-wide] [--json]`. Sin `--self`, la propia sale del
 * entorno (como `resolveSessionId`). Sale 0 siempre que pudo mirar; imprime las otras sesiones.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnGit } = require('./clean-git-env.js');
const H = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
const PLACE = require(path.join(__dirname, '..', 'setup', 'harness', 'place.js'));
// La regla de rutas del pipeline, si está: esta biblioteca viaja con frenos sueltos, y sin ella las rutas se comparan
// como antes de usarla (en Windows sin mayúsculas y con «/»; en el resto, letra por letra). Sólo la pieza que falta lleva
// a eso: un módulo que falta adentro de ella, u otra falla, sigue saliendo.
const claveWindows = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const SIN_REGLA_DE_RUTAS = {
  pathKey: (p, plataforma = process.platform) => (plataforma === 'win32' ? claveWindows(p) : String(p)),
  samePath: (a, b, plataforma = process.platform) => (plataforma === 'win32' ? claveWindows(a) === claveWindows(b) : a === b),
  insideOf: (root, { strict = false } = {}) => (p) => String(p).startsWith(root + path.sep) || (!strict && p === root),
};
function rutas() {
  try { return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js')); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return SIN_REGLA_DE_RUTAS;
  }
}

const VENTANA_MIN_DEFAULT = 3;
const MARKER_STALE_MS = 24 * 3600 * 1000;      // STALE_HOURS de marker.js
const WAIT_TURN_MAX_MS = 24 * 3600 * 1000;      // WAIT_TURN_MAX_MS de story-gate-io.js
const SUBAGENTS_MAX_DEPTH = 4;
// los subagentes se miran sólo si la principal se movió en este plazo: lanzar un subagente escribe en la principal, y
// recorrer los de miles de transcripciones viejas demoraba el arranque varios segundos. El mismo corte que el marcador.
const SUBAGENTS_HORIZON_MS = 24 * 3600 * 1000;
const ABSENT = ['ENOENT', 'ENOTDIR'];

const ventanaMs = (env = process.env) => (Number(env.TYCON_SESSION_GUARD_MIN) || VENTANA_MIN_DEFAULT) * 60 * 1000;
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const sinBarras = (sid) => String(sid || '').replace(/[/\\]/g, '_');
// Claude Code nombra la carpeta con la ruta del cwd cambiando por `-` todo lo que no sea letra o número (`_`, espacios,
// `~`, acentos); se prueban también las formas con sólo los separadores, y con los puntos, para no depender de ese
// detalle. Dos rutas que dan la misma carpeta se separan después por el cwd de cada transcripción.
const encode = (p) => [p.replace(/[^a-zA-Z0-9]/g, '-'), p.replace(/[/\\:]/g, '-'), p.replace(/[/\\:.]/g, '-')];

// los plazos de git: el de siempre y el del segundo intento. Los segundos intentos de un mismo proceso suman como mucho
// `reintentos` ms (el aviso de arranque y los frenos preguntan varias veces); agotado, un solo intento como antes.
// `PLAZOS_GIT` se cambia en las pruebas
const PLAZOS_GIT = { corto: 5000, largo: 7000, reintentos: 7000, gastado: 0 };
function git(dir, args) {
  // si vence el plazo (en Windows, al arrancar, decenas de ganchos a la vez con el antivirus revisando cada git.exe), un
  // segundo intento más largo antes de leer la falla como «no es un repo», que deja sin mirar a las otras sesiones
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const correr = (ms) => spawnGit(String(dir), args, { timeout: ms, maxBuffer: 1024 * 1024 });
  let r = correr(PLAZOS_GIT.corto);
  const queda = PLAZOS_GIT.reintentos - PLAZOS_GIT.gastado;
  if (r.error && r.error.code === 'ETIMEDOUT' && queda > 0) {
    const desde = process.hrtime.bigint();
    r = correr(Math.min(PLAZOS_GIT.largo, queda));
    PLAZOS_GIT.gastado += Number((process.hrtime.bigint() - desde) / 1000000n);
  }
  return { code: r.status, out: (r.stdout || '').trim(), err: ((r.stderr || '').trim().split('\n')[0]) || (r.error && r.error.code) || '' };
}
function raizDelRepo(dir) {
  const r = git(dir, ['rev-parse', '--show-toplevel']);
  return r.code === 0 && r.out ? r.out : null;
}

/**
 * Las formas de una raíz: tal cual, su ruta real y, por cada carpeta de `extras` (lo que escribió quien llama, que
 * resolvió a este repo), esa carpeta y la raíz «tal como se escribió». La carpeta de transcripciones lleva el cwd como
 * lo ve la sesión (/var/… en macOS) y `rev-parse` devuelve la ruta real (/private/var/…).
 */
function rutasDe(raiz, extras = []) {
  const out = [raiz, real(raiz)];
  for (const d of extras) {
    if (!d) continue;
    out.push(d, real(d));
    const rd = real(d), rr = real(raiz);
    if (rd.startsWith(rr) && rd.length > rr.length) out.push(d.slice(0, d.length - (rd.length - rr.length)));
  }
  return [...new Set(out)];
}

/** Las carpetas de transcripciones de un repo (y de sus subcarpetas). `{ dirs, problem }`. */
function carpetasDeSesiones(raiz, extras, home, selfTranscript) {
  const base = path.join(H.claudeDir(home), 'projects');
  const claves = new Set(rutasDe(raiz, extras).flatMap(encode));
  let entries;
  try { entries = fs.readdirSync(base); } catch (e) {
    if (ABSENT.includes(e.code)) return { dirs: [], problem: null };
    return { dirs: [], problem: `no pude leer las transcripciones (${base}): ${e.code || e.message}` };
  }
  const dirs = [];
  for (const d of entries) {
    for (const k of claves) if (d === k || d.startsWith(k + '-')) { dirs.push(path.join(base, d)); break; }
  }
  // Codex y otras herramientas no ordenan por cwd: la carpeta de la PROPIA transcripción es la pista, y se filtra por
  // cwd leyendo cada archivo (mejor esfuerzo).
  if (selfTranscript && !rutas().insideOf(base, { strict: true })(selfTranscript)) dirs.push(path.dirname(selfTranscript));
  return { dirs: [...new Set(dirs)], problem: null };
}

function cola(archivo, max = 256 * 1024) {
  const st = fs.statSync(archivo);
  const fd = fs.openSync(archivo, 'r');
  try {
    const len = Math.min(st.size, max);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    return { texto: buf.toString('utf8'), entero: st.size <= len };
  } finally { fs.closeSync(fd); }
}

function ultimoPedido(archivo) {
  try {
    const lineas = cola(archivo).texto.split('\n');
    for (let i = lineas.length - 1; i >= 0; i--) {
      let d; try { d = JSON.parse(lineas[i]); } catch { continue; }
      if (d.type !== 'user') continue;
      const c = d.message && d.message.content;
      const textos = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text) : [];
      const t = textos.find((x) => typeof x === 'string' && x.trim() && !x.trim().startsWith('<'));
      if (t) return t.trim().replace(/\s+/g, ' ').slice(0, 90);
    }
  } catch { /* sin pedido legible */ }
  return null;
}

// Claude Code anota el `cwd` en cada línea; Codex, en el `payload` de la primera (`session_meta`).
function cwdDeLinea(linea) {
  let d; try { d = JSON.parse(linea); } catch { return null; }
  return d && (typeof d.cwd === 'string' && d.cwd ? d.cwd : d.payload && typeof d.payload.cwd === 'string' && d.payload.cwd ? d.payload.cwd : null);
}

/**
 * Dónde trabaja ahora la sesión: el último `cwd` de su transcripción (la cola), o el del arranque si la cola no trae
 * ninguno; null si no hay uno legible. El último y no el primero: una sesión que se mudó a una copia toca git ahí.
 */
function cwdDe(archivo) {
  try {
    const c = cola(archivo);
    const lineas = c.texto.split('\n');
    for (let i = lineas.length - 1; i >= 0; i--) { const x = cwdDeLinea(lineas[i]); if (x) return x; }
    if (c.entero) return null;
    const fd = fs.openSync(archivo, 'r');
    try {
      const cab = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, cab, 0, cab.length, 0);
      for (const l of cab.toString('utf8', 0, n).split('\n')) { const x = cwdDeLinea(l); if (x) return x; }
    } finally { fs.closeSync(fd); }
  } catch { /* ilegible: no se sabe */ }
  return null;
}

/**
 * ¿La transcripción es de este repo? Su cwd es la raíz o está debajo. Sin cwd legible no se sabe de dónde es y cuenta:
 * callarla sería no avisar nunca de esa sesión.
 */
function esDeEsteRepo(archivo, rutas) {
  const c = cwdDe(archivo);
  if (c == null) return true;
  return rutas.some((r) => c === r || c.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
}

/** La fecha más nueva de un archivo bajo `dir`, hasta `depth` niveles; 0 si no hay ninguno. */
function masNuevoBajo(dir, depth) {
  let max = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) max = Math.max(max, masNuevoBajo(p, depth - 1)); continue; }
    try { max = Math.max(max, fs.statSync(p).mtimeMs); } catch { /* se fue */ }
  }
  return max;
}

/** Las sesiones vivas por transcripción. `subagents: false` mira sólo la principal (el criterio del freno de git). */
/**
 * Las sesiones de Claude Code con proceso, de sus archivos de sesión (`sessions/<pid>.json`, con su `sessionId` y su
 * carpeta): `{ conProceso: Set<id>, enCarpeta: Map<carpeta real, [id]> }`. Una parada con `claude stop` no deja su
 * archivo; una que se cayó lo deja con un pid que ya no vive. Sin la carpeta, o con un archivo que no se lee (puede ser
 * el de la viva), null: no se sabe. Lo usan el freno de git (con `sources.stopped: false`) y los puestos (work-slots.js).
 */
function procesos(home) {
  const dir = path.join(H.claudeDir(home), 'sessions');
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return null; }
  const conProceso = new Set();
  const enCarpeta = new Map();
  for (const f of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
    const pid = Number(s && s.pid);
    if (!s || typeof s.sessionId !== 'string' || !Number.isInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') continue; }
    conProceso.add(s.sessionId);
    if (typeof s.cwd === 'string' && s.cwd) {
      // una carpeta que no se deja resolver (sin permiso, o borrada en el medio) no tira: queda escrita como vino
      let cwd; try { cwd = fs.realpathSync(s.cwd); } catch { cwd = path.resolve(s.cwd); }
      enCarpeta.set(cwd, [...(enCarpeta.get(cwd) || []), s.sessionId]);
    }
  }
  return { conProceso, enCarpeta };
}

function porTranscripcion({ raiz, extras, home, now, windowMs, selfSessionId, selfTranscript, subagents, problems, conProceso = null }) {
  const { dirs, problem } = carpetasDeSesiones(raiz, extras, home, selfTranscript);
  // las de Claude Code son las de su carpeta de transcripciones: las de Codex no se anotan en `sessions/` y siempre cuentan
  const deClaude = path.join(H.claudeDir(home), 'projects') + path.sep;
  if (problem) problems.push(problem);
  const rutas = rutasDe(raiz, extras);
  const out = [];
  for (const dir of dirs) {
    let files;
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch (e) {
      if (!ABSENT.includes(e.code)) problems.push(`no pude leer las transcripciones (${dir}): ${e.code || e.message}`);
      continue;
    }
    for (const f of files) {
      const p = path.join(dir, f);
      const id = f.replace(/\.jsonl$/, '');
      if (id === selfSessionId || (selfTranscript && real(p) === real(selfTranscript))) continue;
      let st; try { st = fs.statSync(p); } catch { continue; }
      let ultima = st.mtimeMs;
      let porSub = false;
      if (subagents && now - ultima <= Math.max(windowMs, SUBAGENTS_HORIZON_MS)) {
        const sub = masNuevoBajo(path.join(dir, id, 'subagents'), SUBAGENTS_MAX_DEPTH);
        if (sub > ultima) { ultima = sub; porSub = true; }
      }
      const edadMs = now - ultima;
      if (edadMs > windowMs) continue;
      if (!esDeEsteRepo(p, rutas)) continue;
      if (conProceso && p.startsWith(deClaude) && !conProceso.has(id)) continue;   // parada: sin proceso no trabaja
      const min = Math.max(0, Math.round(edadMs / 60000));
      out.push({ id, min, lastPrompt: ultimoPedido(p), why: porSub ? `un subagente suyo escribió hace ${min} min` : `su transcripción se movió hace ${min} min` });
    }
  }
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Todos los marcadores de `active/`, sin mirar la edad: `{ list: [{ sid, m }], problem }`. */
function marcadores(home, problems) {
  const dir = path.join(H.stateDir(home), 'active');
  let files;
  try { files = fs.readdirSync(dir); } catch (e) {
    if (ABSENT.includes(e.code)) return { list: [], seen: true };
    problems.push(`no pude leer los marcadores (${dir}): ${e.code || e.message}`);
    return { list: [], seen: false };
  }
  const list = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    let m;
    try { m = readJson(path.join(dir, f)); } catch (e) { problems.push(`no pude leer el marcador ${path.join(dir, f)}: ${e.code || e.message}`); continue; }
    if (!m || typeof m !== 'object' || !m.storyId) continue;
    list.push({ sid: String(m.sessionId || f.replace(/\.json$/, '')), m });
  }
  return { list, seen: true };
}

/**
 * La fecha de `paused_until:` de una historia, o null. Una historia que no se puede leer no dice que no está en pausa:
 * el motivo queda en `unreadable`, si viene. (La usa también scripts/tools/work-in-progress.js.)
 */
function storyPausedUntil(storyPath, unreadable) {
  if (typeof storyPath !== 'string' || !storyPath) return null;
  try {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(storyPath, 'utf8'));
    const line = fm && /^paused_until:[ \t]*["']?(\d{4}-\d\d-\d\d)/m.exec(fm[1]);
    return line ? line[1] : null;
  } catch (e) {
    if (unreadable && !ABSENT.includes(e && e.code)) unreadable.push(`${storyPath}: no pude ver si está en pausa (${(e && e.code) || (e && e.message)})`);
    return null;
  }
}

/** ¿El marcador sigue vivo según el corte de `pruneStale`, sin podar? */
function marcadorVivo(sid, m, { home, now, problems }) {
  const t = Date.parse(m.lastTouch);
  if (!Number.isFinite(t) || now - t <= MARKER_STALE_MS) return true;   // sin fecha legible, ante la duda, vivo
  const state = H.stateDir(home);
  // la corrida dejada a propósito: su marca, de la misma historia, no anterior al arranque (marcaDe de marker.js)
  try {
    const mark = readJson(path.join(state, 'parked', `${sinBarras(sid)}.json`));
    const started = Date.parse(m.startedAt);
    if (mark && String(mark.story) === String(m.storyId) && !(Number.isFinite(started) && Date.parse(mark.at) < started)) return true;
  } catch (e) {
    if (!ABSENT.includes(e.code)) return true;   // ilegible cuenta como marcada
  }
  if (storyPausedUntil(m.storyPath, problems)) return true;
  // la espera de turno anotada (waitingTurn de story-gate-io.js)
  try {
    const n = readJson(path.join(state, 'doing', `${sinBarras(sid)}.json`));
    const what = n && typeof n.waitingFor === 'string' ? n.waitingFor.trim() : '';
    const since = Number.isFinite(Number(n && n.waitingSince)) ? Number(n.waitingSince) : Date.parse(n && n.waitingSince);
    if (what && Number.isFinite(since) && now - since <= WAIT_TURN_MAX_MS) return true;
  } catch { /* sin nota */ }
  return false;
}

/** Las raíces de todas las copias de trabajo del repo (la pila de stash es común a todas). */
function copiasDelRepo(raiz) {
  const r = git(raiz, ['worktree', 'list', '--porcelain']);
  if (r.code !== 0) return [raiz];
  const out = r.out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  return out.length ? out : [raiz];
}

/**
 * Las otras sesiones vivas de un checkout: `{ sessions: [{ id, why, story, lastPrompt, min }], problems, seen }`.
 * `seen.transcripts` / `seen.markers` dicen si se pudo mirar cada fuente. `scope: 'repo'` une todas las copias del repo.
 * `sources: { subagents, markers, stopped }` (default los tres en true); el freno de git usa sólo la transcripción principal
 * y deja afuera las paradas (`stopped: false`, ver «SIN PROCESO»).
 */
// la misma carpeta, escrita como la anota git en Windows (C:/x) o como la devuelve realpath (C:\x), con otras mayúsculas
const mismaCarpeta = (a, b, plataforma = process.platform) => rutas().samePath(a, b, plataforma);

/**
 * Las sesiones que soltaron el puesto `raiz` (work-slots.js release, en `<estado>/coordination/slot-log.jsonl`), no lo
 * volvieron a tomar y TIENEN AHORA otro puesto tomado. Su transcripción sigue anotando la carpeta donde arrancaron, pero
 * trabajan en el otro puesto: no están en éste, y contarlas frenaría los commits de quien lo recibió. La que soltó y no
 * tiene otro (no tomó ninguno, o ya lo soltó) puede seguir en su carpeta: ésa sigue contando. El dueño de un puesto es
 * la sesión de su último `take`; un `release` de ese puesto o un `take` de otra (también por nombre) lo deja sin ella.
 * Si una que se fue vuelve a tocar git acá, la frena la sesión nueva, que sí está. Sin registro, ninguna; ilegible,
 * ninguna y se dice.
 */
function soltaronElPuesto(raiz, home, problems, plataforma = process.platform) {
  let texto;
  try { texto = fs.readFileSync(path.join(H.stateDir(home), 'coordination', 'slot-log.jsonl'), 'utf8'); } catch (e) {
    if (!ABSENT.includes(e.code)) problems.push(`no pude leer el registro de puestos: ${e.code || e.message}`);
    return new Set();
  }
  const aca = real(raiz);
  const reales = new Map();
  const esAca = (slot) => {
    if (!reales.has(slot)) reales.set(slot, mismaCarpeta(real(slot), aca, plataforma) || mismaCarpeta(slot, aca, plataforma));
    return reales.get(slot);
  };
  // en el orden del registro: lo último que hizo cada sesión con este puesto, y quién tiene cada uno de los otros
  const clave = (slot) => rutas().pathKey(slot, plataforma);
  const ultima = new Map();
  const duenoDe = new Map();
  for (const l of texto.split('\n')) {
    let r;
    try { r = l.trim() ? JSON.parse(l) : null; } catch { r = null; }
    if (!r || typeof r.slot !== 'string' || !['take', 'release'].includes(r.action)) continue;
    const sesion = typeof r.session === 'string' && r.session ? r.session : null;
    if (esAca(r.slot)) { if (sesion) ultima.set(sesion, r.action); continue; }
    // otro puesto: lo tiene la sesión de su último take; uno por nombre, o soltado, no es de ninguna sesión conocida
    duenoDe.set(clave(r.slot), r.action === 'take' ? sesion : null);
  }
  const conOtro = new Set([...duenoDe.values()].filter(Boolean));
  return new Set([...ultima].filter(([s, a]) => a === 'release' && conOtro.has(s)).map(([s]) => s));
}

function others({ root, selfSessionId = '', selfTranscript = '', now = Date.now(), home = os.homedir(), extras = [], scope = 'checkout', sources = {}, env = process.env, plataforma = process.platform } = {}) {
  const problems = [];
  const seen = { transcripts: true, markers: true };
  // la propia: por su id o por el nombre de su transcripción (que es su id)
  const propias = new Set([selfSessionId, selfTranscript ? path.basename(selfTranscript, '.jsonl') : ''].filter(Boolean));
  const subagents = sources.subagents !== false;
  const conMarcadores = sources.markers !== false;
  const conProceso = sources.stopped === false ? (procesos(home) || { conProceso: null }).conProceso : null;
  const raiz = raizDelRepo(root) || root;
  const raices = scope === 'repo' ? copiasDelRepo(raiz) : [raiz];
  const byId = new Map();
  for (const r of raices) {
    const antes = problems.length;
    const vivas = porTranscripcion({ raiz: r, extras: r === raiz ? extras : [], home, now, windowMs: ventanaMs(env), selfSessionId, selfTranscript, subagents, problems, conProceso });
    if (problems.slice(antes).some((p) => /no pude leer las transcripciones/.test(p))) seen.transcripts = false;
    // en un checkout, la que soltó este puesto ya no está acá aunque su transcripción lo diga; en todo el repo sigue viva
    const soltaron = scope === 'repo' || !vivas.length ? new Set() : soltaronElPuesto(r, home, problems, plataforma);
    for (const v of vivas) if (!byId.has(v.id) && !soltaron.has(v.id)) byId.set(v.id, { id: v.id, why: v.why, story: null, lastPrompt: v.lastPrompt, min: v.min });
  }
  if (conMarcadores) {
    const ms = marcadores(home, problems);
    if (!ms.seen) seen.markers = false;
    const reales = new Set(raices.map(real));
    for (const { sid, m } of ms.list) {
      if (propias.has(sid) || !m.repoPath || !reales.has(real(m.repoPath))) continue;
      if (!marcadorVivo(sid, m, { home, now, problems })) continue;
      const ya = byId.get(sid);
      if (ya) { ya.story = String(m.storyId); continue; }
      byId.set(sid, { id: sid, why: `tiene abierta la ejecución de la historia ${m.storyId}`, story: String(m.storyId), lastPrompt: null, min: null });
    }
  }
  const sessions = [...byId.values()].sort((a, b) => (a.min == null ? 1e9 : a.min) - (b.min == null ? 1e9 : b.min));
  return { sessions, problems, seen };
}

/**
 * De quién es cada archivo: todos los marcadores en `active/` (con cualquier edad) cuyo `repoPath` es una copia del
 * repo de `root`, con sus `filesTouched` y su `runDir` por ruta real. `{ markers: [{ sessionId, storyId, files, runDir,
 * repoPath }], problems }`.
 */
function claims({ root, home = os.homedir() } = {}) {
  const problems = [];
  const raiz = raizDelRepo(root) || root;
  const reales = new Set(copiasDelRepo(raiz).map(real));
  const out = [];
  for (const { sid, m } of marcadores(home, problems).list) {
    if (!m.repoPath || !reales.has(real(m.repoPath))) continue;
    const files = new Set((Array.isArray(m.filesTouched) ? m.filesTouched : []).filter((f) => typeof f === 'string').map(real));
    out.push({ sessionId: sid, storyId: String(m.storyId), files, runDir: typeof m.runDir === 'string' && m.runDir ? real(m.runDir) : null, repoPath: real(m.repoPath) });
  }
  return { markers: out, problems };
}

/**
 * Los archivos que declaran como suyos las OTRAS sesiones vivas (con el corte de vida de `others`): los `filesTouched`
 * de su marcador y su historia (`storyPath`, relativa al `repoPath` si no es absoluta), por ruta real, de cualquier repo.
 * Lo que declara también la propia (`selfSessionId`) no sale: lo propio se revisa entero. Un marcador sin `lastTouch`
 * legible no cuenta como vivo (en `others`, sí). Los controles del commit
 * dejan afuera estos archivos (save-ok.js `controlesDelCommit`, T-870). `{ sessions: [{ sessionId, storyId, files }],
 * files: Set, problems }`; un marcador ilegible va a `problems` y no declara nada.
 */
function claimedByOthers({ selfSessionId = '', home = os.homedir(), now = Date.now() } = {}) {
  const problems = [];
  const propia = sinBarras(selfSessionId);
  const deCadaUna = (m) => {
    const out = new Set((Array.isArray(m.filesTouched) ? m.filesTouched : []).filter((f) => typeof f === 'string' && path.isAbsolute(f)).map(real));
    if (typeof m.storyPath === 'string' && m.storyPath) {
      const sp = path.isAbsolute(m.storyPath) ? m.storyPath : typeof m.repoPath === 'string' && m.repoPath ? path.join(m.repoPath, m.storyPath) : null;
      if (sp) out.add(real(sp));
    }
    return out;
  };
  const lista = marcadores(home, problems).list;
  const propios = new Set();
  const sessions = [];
  for (const { sid, m } of lista) {
    if (propia && sinBarras(sid) === propia) { for (const f of deCadaUna(m)) propios.add(f); continue; }
    // sin una fecha legible no se sabe si vive: para aflojar un control, la duda no cuenta como viva
    if (!Number.isFinite(Date.parse(m.lastTouch)) || !marcadorVivo(sid, m, { home, now, problems })) continue;
    sessions.push({ sessionId: sid, storyId: String(m.storyId), files: deCadaUna(m) });
  }
  for (const s of sessions) for (const f of propios) s.files.delete(f);
  const files = new Set(sessions.flatMap((s) => [...s.files]));
  return { sessions: sessions.filter((s) => s.files.size), files, problems };
}

// Los repos donde una copia está prohibida a propósito (guides/git-worktrees.md §1): los dos nombres del lugar del arnés
// y agent-skills, como cualquier tramo de la ruta (también `<nombre>--wt-<x>`). Reconocedor declarado en
// scripts/tests/fixtures/harness-place-names.json.
const NOMBRES_SIN_COPIA = [PLACE.PLACE_NAME, PLACE.LEGACY_PLACE_NAME, 'agent-skills'];
const tramoSinCopia = (p) => String(p).split(/[/\\]+/).some((s) => NOMBRES_SIN_COPIA.some((n) => s === n || s.startsWith(`${n}--wt-`)));
/**
 * ¿En este repo no se crea una copia? Se mira la raíz, la carpeta principal del repo (la de su `.git` común: una copia
 * `tycon-harness--wt-X` tiene la principal `tycon-harness`) y, si `origin` es una ruta local (un clon descartable), la
 * principal de ese origen.
 */
function noOwnCopy(root) {
  const raiz = raizDelRepo(root) || root;
  const candidatas = [raiz];
  const comun = git(raiz, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (comun.code === 0 && comun.out) candidatas.push(path.basename(comun.out) === '.git' ? path.dirname(comun.out) : comun.out);
  const origin = git(raiz, ['remote', 'get-url', 'origin']);
  const url = origin.code === 0 ? origin.out : '';
  // una ruta local o `file://`; una URL (`https://…`) o la forma `usuario@host:ruta` no es una carpeta
  const local = /^file:\/\//.test(url) ? url.slice(7) : url && !/^[\w+.-]+:\/\//.test(url) && !/^[^/\\]+@[^:]+:/.test(url) ? url : null;
  if (local) {
    const ruta = path.isAbsolute(local) ? local : path.resolve(raiz, local);
    if (fs.existsSync(ruta)) {
      candidatas.push(ruta);
      const c2 = git(ruta, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      if (c2.code === 0 && c2.out) candidatas.push(path.basename(c2.out) === '.git' ? path.dirname(c2.out) : c2.out);
    }
  }
  return candidatas.some((c) => tramoSinCopia(c) || tramoSinCopia(real(c)));
}

/** La sesión propia desde el entorno, en el orden de resolveSessionId (skills/tycon-pipeline/scripts/lib/session-id.js). */
const selfFromEnv = (env = process.env) => env.CLAUDE_CODE_SESSION_ID || env.TYCON_SESSION_ID || env.CODEX_SESSION_ID || '';

module.exports = { PLAZOS_GIT, others, procesos, soltaronElPuesto, mismaCarpeta, claims, claimedByOthers, noOwnCopy, storyPausedUntil, selfFromEnv, ventanaMs, rutasDe, raizDelRepo, copiasDelRepo, NOMBRES_SIN_COPIA };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const root = opt('--root') || process.cwd();
  const r = others({ root: path.resolve(root), selfSessionId: opt('--self') || selfFromEnv(), scope: argv.includes('--repo-wide') ? 'repo' : 'checkout' });
  if (argv.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else if (!r.sessions.length) process.stdout.write(r.seen.transcripts || r.seen.markers ? 'ninguna otra sesión viva en este checkout\n' : `no pude ver si hay otra sesión: ${r.problems.join('; ')}\n`);
  else for (const s of r.sessions) process.stdout.write(`otra sesión viva: ${s.id.slice(0, 8)} — ${s.why}${s.lastPrompt ? ` — último pedido: «${s.lastPrompt}»` : ''}\n`);
  process.exit(0);
}
