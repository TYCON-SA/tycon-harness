'use strict';
/**
 * claude-retired.js — las sesiones de fondo que Claude Code cerró solo, leídas de su registro de fondo.
 *
 * Claude Code retira una sesión de fondo quieta cuando la máquina se queda sin memoria, y lo anota en
 * `<carpeta de Claude>/daemon.log`:
 *
 *   [2026-11-04T02:20:54.928Z] [bg] bg retire aaaabbbb: idle-prompt, idle 27m [low memory]
 *   [2026-11-04T21:57:58.601Z] [bg] bg retire ef549cad: idle-prompt, idle 2h [low memory]   ← quieta hace horas
 *   [2026-12-17T07:57:11.203Z] [bg] bg retire aaaabbbb: idle-prompt, idle 8h, worker 2.1.348   ← desde Claude Code 2.1.348
 *   [2026-11-04T02:38:09.586Z] [bg] bg claimed-spare aaaabbbb (fleet)          ← se levantó (claude respawn)
 *
 * El id corto es el comienzo del id de la sesión; el nombre y el id entero están en `jobs/<id corto>/state.json`, que
 * queda después del retiro. Ese registro no es una interfaz documentada: lo que no se entiende es «no medido», nunca
 * «ninguna». Detrás de «idle …» puede venir más de un dato separado por comas (la versión del proceso, «worker 2.1.348»):
 * el retiro se cuenta igual, con el motivo y el tiempo quieta de siempre. Un motivo entre corchetes que no conoce se cuenta igual y se dice tal cual. Lee sólo el final del archivo y los renglones de las últimas 12 horas. No levanta ninguna sesión.
 */
const fs = require('fs');
const path = require('path');

const TAIL_BYTES = 256 * 1024;
const WINDOW_MS = 12 * 3600000;
const LINE = /^\[(\d{4}-\d\d-\d\dT[\d:.]+Z)\] \[bg\] bg (retire|claimed-spare) ([0-9a-f]{8})\b(.*)$/;
// detrás del tiempo quieta, los datos de más: «, <palabra> <valor>», cada uno corto y sin corchetes ni comas
const RETIRE_TAIL = /^: ([\w-]+), idle ((?:\d+[dhms])+)((?:, [a-z][\w-]{0,30}(?: [\w.+-]{1,40}){0,3})*)(?: \[([^\]]+)\])?$/;
const REASONS = { 'low memory': 'falta de memoria' };
// sin motivo entre corchetes: el retiro de siempre de Claude Code. `idle-prompt` es el de la sesión quieta esperando un
// mensaje; sin falta de memoria, la cierra a las 8 h, aunque haya anotado que espera su turno (T-1254)
const BARE_REASONS = { 'idle-prompt': 'llevar horas quieta' };
const UNIT_MIN = { d: 1440, h: 60, m: 1, s: 1 / 60 };

// «2h», «27m», «1h5m»: los minutos enteros
const idleMinutes = (s) => Math.floor([...s.matchAll(/(\d+)([dhms])/g)].reduce((acc, [, n, u]) => acc + Number(n) * UNIT_MIN[u], 0));

// un trozo de un renglón del registro, para decir qué no se entendió: en una línea, sin caracteres de control y acotado
const piece = (s) => String(s).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

const claudeDirOf = (home) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).claudeDir(home);

/** El final del archivo, desde el primer renglón entero: `{ text, bytes }`. */
function tail(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    let text = buf.toString('utf8');
    if (len < size) text = text.slice(text.indexOf('\n') + 1);
    return { text, bytes: len };
  } finally { fs.closeSync(fd); }
}

/** El nombre y el id entero de una sesión por su id corto, o null. */
function jobOf(claudeDir, short) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(claudeDir, 'jobs', short, 'state.json'), 'utf8'));
    const sid = typeof j.sessionId === 'string' && j.sessionId.startsWith(short) ? j.sessionId : null;
    const name = typeof j.name === 'string' && j.name.trim() ? j.name.trim().replace(/[\p{Cc}\p{Cf}<>]/gu, '').slice(0, 40) : null;
    return { sid, name };
  } catch { return null; }
}

// un texto anotado por la sesión, en una línea, tapado y acotado: lo lee la persona en la coordinación y en la oficina
function shownWait(s) {
  let t = String(s).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  try { t = require(path.join(__dirname, '..', 'hooks', 'wait-notice.js')).redact(t); } catch (_) { /* sin el tapador, el texto acotado */ }
  return t.slice(0, 160);
}

/**
 * Qué esperaba la sesión cuando la cerraron, de lo que anotó el arnés: su nota de espera (`marker.js doing
 * --waiting-for`, de las últimas 24 h) o la espera abierta de su pipeline (hooks/wait-notice.js), con la historia y el
 * paso. null si no anotó nada o no se puede leer: la línea dice «sin anotar qué esperaba».
 */
function waitedFor(home, sid, now) {
  if (!sid) return null;
  let state;
  try { state = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch (_) { return null; }
  try {
    const turn = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js')).waitingTurn(state, sid, now);
    if (turn && turn.waitingFor) return shownWait(turn.waitingFor);
  } catch (_) { /* sin la nota, la espera del pipeline */ }
  try {
    const w = JSON.parse(fs.readFileSync(path.join(state, 'wait-notice', 'waits', `${String(sid).replace(/[^A-Za-z0-9._-]/g, '_')}.json`), 'utf8'));
    const where = [w.story ? `la ${w.story}` : null, w.stepName || w.step || null].filter(Boolean).join(', ');
    const what = w.waiting ? shownWait(w.waiting) : '';
    if (where || what) return shownWait(`${where}${where && what ? ': ' : ''}${what}`);
  } catch (_) { /* sin espera abierta */ }
  return null;
}

/**
 * Las sesiones retiradas que no se volvieron a levantar: `{ measured, why, bytesRead, retired: [{ session, sid, short, at,
 * reason, idleMin, waited? }] }`. `waited`, sólo si la sesión anotó qué esperaba. `measured: false` con `why` cuando no
 * hay registro, no se puede leer o trae un retiro con otra forma.
 */
function retiredSessions({ home, now = Date.now(), claudeDir } = {}) {
  const dir = claudeDir || claudeDirOf(home);
  const file = path.join(dir, 'daemon.log');
  let read;
  try { read = tail(file); } catch (e) {
    return { measured: false, why: e.code === 'ENOENT' ? 'no hay registro de fondo de Claude Code' : `el registro de fondo de Claude Code no se pudo leer (${e.code || e.message})`, bytesRead: 0, retired: [] };
  }
  const last = new Map();
  for (const raw of read.text.split('\n')) {
    const line = raw.trim();
    if (!line.includes('] [bg] bg retire ') && !line.includes('] [bg] bg claimed-spare ')) continue;
    const m = LINE.exec(line);
    const at = m ? Date.parse(m[1]) : NaN;
    if (!m || !Number.isFinite(at)) return { measured: false, why: `no entiendo un renglón del registro de fondo de Claude Code: ${piece(line)}`, bytesRead: read.bytes, retired: [] };
    if (now - at > WINDOW_MS) continue;
    const [, , kind, short, rest] = m;
    if (kind === 'claimed-spare') { last.set(short, null); continue; }
    const r = RETIRE_TAIL.exec(rest);
    if (!r) return { measured: false, why: `no entiendo un retiro del registro de fondo de Claude Code: ${piece(line)}`, bytesRead: read.bytes, retired: [] };
    const reason = !r[4] ? BARE_REASONS[r[1]] || r[1] : REASONS[r[4]] || `un motivo que no conozco: ${piece(r[4])}`;
    last.set(short, { short, at, reason, idleMin: idleMinutes(r[2]) });
  }
  const retired = [];
  for (const x of last.values()) {
    if (!x) continue;
    const job = jobOf(dir, x.short);
    const sid = (job && job.sid) || null;
    const waited = waitedFor(home, sid, now);
    retired.push({ session: (job && job.name) || x.short, sid, short: x.short, at: x.at, reason: x.reason, idleMin: x.idleMin, ...(waited ? { waited } : {}) });
  }
  return { measured: true, why: null, bytesRead: read.bytes, retired };
}

// El nombre, la carpeta, la conversación y la hora de creación de la sesión de fondo `short`, tal como los guardó Claude
// Code en su archivo de trabajo: `{ name, cwd, sessionId, createdAt }` (cada uno null si no está; la hora en
// milisegundos), o null si el archivo no se lee o `short` no es un nombre de carpeta. La hora de creación no cambia
// cuando Claude Code relanza el trabajo.
function jobInfo({ home, claudeDir, short } = {}) {
  if (!/^[\w-]+$/.test(String(short))) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(claudeDir || claudeDirOf(home), 'jobs', String(short), 'state.json'), 'utf8'));
    const createdAt = typeof j.createdAt === 'string' ? Date.parse(j.createdAt) : NaN;
    return { name: typeof j.name === 'string' && j.name.trim() ? j.name.trim() : null, cwd: typeof j.cwd === 'string' && j.cwd ? j.cwd : null, sessionId: typeof j.sessionId === 'string' && j.sessionId.startsWith(String(short)) && /^[\w-]+$/.test(j.sessionId) ? j.sessionId : null, createdAt: Number.isFinite(createdAt) ? createdAt : null };
  } catch { return null; }
}

// ── Lo que la coordinación hace con las cerradas ──────────────────────────────────────────────────────────────────────
// Lo usa sólo la herramienta de la coordinación, y sus ayudantes (el registro de las lanzadas, el motivo de las quietas,
// quién puede tocar otra sesión) los toma de ella al llamarla: cargar esta pieza no la carga.
const once = (f) => { let m = null; return () => m || (m = f()); };
const co = once(() => require(path.join(__dirname, '..', 'tools', 'coordination.js')));
const wip = once(() => require(path.join(__dirname, '..', 'tools', 'work-in-progress.js')));
const stateDirOf = (home) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);

// qué esperaba, si lo anotó: sin eso nadie sabe qué hay que darle al levantarla; y desde cuándo, de su nota de espera
const retiredWaited = (x) => (x.waited ? `, esperando ${co().label(x.waited, 160)}${x.waitingSince == null ? '' : ` desde las ${co().hhmm(x.waitingSince)}`}` : ', sin anotar qué esperaba');
const retiredLine = (x) => `${x.session}: la cerró Claude Code a las ${co().hhmm(x.at)} por ${co().label(x.reason, 160)}, quieta ${x.idleMin} min${retiredWaited(x)}. Para levantarla: coordination.js relaunch --id ${x.short}`;

// Un registro de fondo que existe y no se entiende deja sin aviso a toda sesión que Claude Code cierre (T-1517): el renglón
// que lo dice, una vez por motivo, y otra cuando vuelve a leerse; null si no hay nada nuevo. Anota lo dicho en `a`; lo
// guarda quien llama.
function unreadRetiredLine(s, a) {
  const why = s.retiredMeasured === false && !/^no hay registro/.test(String(s.retiredWhy)) ? co().oneLine(s.retiredWhy).slice(0, 160) : null;
  if ((a.retirosSinLeer || null) === why) return null;
  a.retirosSinLeer = why;
  return why
    ? `no puedo leer qué sesiones cerró Claude Code (${why}): si cierra una, no te voy a avisar. Mirá vos la lista de sesiones de fondo, y anotá la falla del arnés.`
    : 'ya puedo leer de nuevo qué sesiones cerró Claude Code.';
}

// Las cerradas partidas por el registro de las lanzadas (`open` y `relaunch`): `{ mine, others, jobs }` por id corto, con
// la ficha de cada una; suya es la de mismo nombre y misma carpeta. Sin el registro, o sin poder leerlo, `unknown`: el
// anuncio las dice todas (callar una de la coordinación sería peor) y el freno no cuenta ninguna, porque las que abrió el
// dueño no son suyas. Sin ficha de fondo no está en ninguna.
function retiredSplit(home, retired) {
  const out = { mine: new Set(), others: new Set(), jobs: new Map() };
  if (!retired.length) return out;
  const C = co();
  if (!fs.existsSync(C.launchedFile(home))) return { ...out, unknown: true };
  let rows;
  try { rows = C.readLaunched(home); } catch (e) { return { ...out, unknown: true, problem: `las sesiones que abrió la coordinación (${e.code || e.message})` }; }
  const { listedName } = wip();
  const { realDir } = co();
  for (const x of retired) {
    const j = jobInfo({ home, short: x.short });
    // una ficha que está y no se lee no cuenta, y se dice
    if (!j && !out.problem && fs.existsSync(path.join(claudeDirOf(home), 'jobs', String(x.short), 'state.json'))) out.problem = `la ficha de fondo de ${x.short}`;
    if (!j || !j.name || !j.cwd) continue;
    out.jobs.set(String(x.short), j);
    const mine = rows.some((r) => r && typeof r.name === 'string' && r.cwd && listedName(r.name) === listedName(j.name) && realDir(r.cwd) === realDir(j.cwd));
    (mine ? out.mine : out.others).add(String(x.short));
  }
  return out;
}

// Las caídas sin decidir (T-2191): las suyas según `retiredSplit` que no volvieron, ni con su número (`retiredOf` ya
// las saca) ni retomadas con otro (resumed.jsonl, o viva con su nombre en su carpeta desde después de caer).
function retiredUndecided(home, retired, problems = [], r = retiredSplit(home, retired)) {
  if (r.problem) problems.push(r.problem);
  if (r.unknown || !r.mine.size) return [];
  const filas = require('./resumed-sessions.js').leer(stateDirOf(home));
  if (filas.problema) problems.push(filas.problema);
  const unreadable = [];
  const { sessionsBySid, listedName } = wip();
  const { realDir } = co();
  const vivas = [...sessionsBySid(path.join(claudeDirOf(home), 'sessions'), unreadable, null).values()].filter((s) => s.alive && s.name && s.cwd);
  // sin leer todas las sesiones no se sabe si una ya volvió con otro número: ninguna cuenta, y se dice
  if (unreadable.length) { problems.push(`las sesiones vivas (${unreadable[0]})`); return []; }
  return retired.filter((x) => {
    const j = r.jobs.get(String(x.short));
    if (!r.mine.has(String(x.short)) || (x.sid && filas.some((f) => f.de === String(x.sid)))) return false;
    return !vivas.some((s) => s.name === listedName(j.name) && realDir(s.cwd) === realDir(j.cwd) && Number(s.startedAt) > x.at);
  });
}

// Lo más que espera una caída con su motivo anotado (T-2191); al vencer, owner-wait la vuelve a decir y el freno vuelve
const RETIRED_WAIT_MAX_MS = 4 * 3600000;
const RETIRED_REPEAT_MS = 30 * 60000;
const retiredHint = (x, now) => ` Sigue sin decidir (cayó hace ${Math.max(0, Math.round((now - x.at) / 60000))} min): relanzala, cerrala con coordination.js close --id ${x.short}, o anotá por qué espera: keep-idle --reason "<por qué>" --until HH:MM (hasta 4 h).`;
// `--until HH:MM` en milisegundos, la próxima vez que llega esa hora desde `now`; null si no tiene esa forma
const untilMs = (text, now) => { const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text).trim()); if (!m) return null; const d = new Date(now).setHours(Number(m[1]), Number(m[2]), 0, 0); return d <= now ? d + 24 * 3600000 : d; };
// Hasta cuándo espera la caída `short` según el motivo `rec`: su hora anotada (`retiredSids`, `retiredUntil`) o, si sólo la
// nombra el motivo, su vencimiento; 0 si no la cubre. Un motivo viejo sin `retiredSids` cubre con `sids`.
function retiredCover(rec, short) {
  if (!rec) return 0;
  const has = (l) => Array.isArray(l) && l.includes(String(short));
  if (rec.retiredUntil && has(rec.retiredSids || rec.sids)) return Number(rec.retiredUntil) || 0;
  return has(rec.sids) ? Number(rec.expiresAt) || 0 : 0;
}

// Las cerradas que se anuncian ahora (owner-wait y el aviso del turno, con lo anunciado en `a.retired`): una vez, menos
// las que no son de la coordinación; las suyas sin decidir, otra vez cada RETIRED_REPEAT_MS o al vencer la espera
// anotada que las cubre (T-2191)
function retiredToSay(home, retired, a, now) {
  let sp;
  let undecided;
  // sin poder partirlas (una pieza que falla), se dicen todas una vez, como antes: callar una caída sería peor
  try {
    sp = retiredSplit(home, retired);
    undecided = new Set(retiredUndecided(home, retired, [], sp).map((x) => String(x.short)));
  } catch { sp = { unknown: true, others: new Set() }; undecided = new Set(); }
  let rec = null;
  // un motivo ilegible no cubre a nadie: la caída se vuelve a decir, y el freno del cierre dice que no lo pudo leer
  try { rec = co().readJson(co().idleReasonFile(home), null); } catch { rec = null; }
  const until = (x) => retiredCover(rec, x.short);
  const out = [];
  for (const x of retired) {
    if (!sp.unknown && sp.others.has(String(x.short))) continue;
    const key = `${x.short}@${x.at}`;
    const prev = a.retired[key];
    const again = undecided.has(String(x.short));
    if (prev && !(again && now >= Math.max(Number(prev.next) || 0, until(x)))) continue;
    out.push(prev ? `${retiredLine(x)}${retiredHint(x, now)}` : retiredLine(x));
    a.retired[key] = again ? { next: Math.max(now + RETIRED_REPEAT_MS, until(x)) } : true;
  }
  return out;
}

// ¿Este renglón de la conversación lo escribió la persona (true), otra sesión o una tarea de fondo (false), o no lo dice
// (null: un resultado, un recordatorio, el aviso de un freno)? En un turno de la persona no frena una caída (T-2191).
function sentByPerson(r) {
  const q = r.attachment && r.attachment.type === 'queued_command' ? r.attachment : null;
  if (q) return q.commandMode === 'prompt' && !(q.origin && q.origin.kind === 'peer') && !/^\s*<(cross-session-message|task-notification)/.test(String(q.prompt));
  if (r.type !== 'user' || !r.message) return null;
  const c = r.message.content;
  if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) return null;
  if (Array.isArray(c) && c.some((x) => x && typeof x === 'object' && x.type !== 'text')) return true;
  const real = co().withoutReminders(typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => String((x && x.text) || '')).join('') : '').trim();
  if (/^(Another Claude session|<cross-session-message|<task-notification>)/.test(real)) return false;
  if (r.isMeta || !real || co().MID_TURN_TEXT.test(real)) return null;
  return true;
}

// ¿El turno que cierra la coordinadora lo empezó la persona? Sí si algo de este turno lo escribió ella, aunque después
// llegue otra sesión o una tarea de fondo. El turno anterior termina en el resumen de un cierre que nadie frenó: uno
// frenado, por stdout o por la salida de error, deja su motivo en `hookErrors` (medido en la conversación de una
// coordinadora, 22 de 22). Un turno cortado con Esc no deja resumen: el siguiente cuenta como de la persona, el lado que
// no frena. `lines`: los renglones de su conversación.
function personTurn(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    let r;
    try { r = lines[i] ? JSON.parse(lines[i]) : null; } catch { continue; }
    if (!r) continue;
    if (r.type === 'system' && (r.subtype === 'turn_duration' || (r.subtype === 'stop_hook_summary' && !(Array.isArray(r.hookErrors) && r.hookErrors.length)))) return false;
    if (!r.isSidechain && sentByPerson(r) === true) return true;
  }
  return false;
}

// Un motivo nuevo sin hora no borra la espera anotada de las caídas del anterior: la hereda hasta que vence. Un motivo
// anterior ilegible no deja espera que heredar: la caída vuelve a los 30 min, el lado seguro. Devuelve `rec`.
function inheritWait(home, rec) {
  if (rec.retiredUntil) return rec;
  let prev = null;
  try { prev = co().readJson(co().idleReasonFile(home), null); } catch { prev = null; }
  if (prev && Number(prev.retiredUntil) > rec.at) Object.assign(rec, { retiredUntil: Number(prev.retiredUntil), retiredSids: prev.retiredSids || prev.sids || [] });
  return rec;
}

// La sesión de `close --id` (T-2191): la del archivo de sesión con ese id de fondo, o la caída, que Claude Code cerró y
// ya no lo tiene, armada de su ficha de fondo como la lee `relaunch`. `{ error }` o lo de namedSession, con `name`.
function fallenSession(opts, w) {
  const C = co();
  const home = opts.home || require('os').homedir();
  const id = String(opts.id || '');
  const nada = `no ${w.hecho} nada.`;
  if (!C.RELAUNCH_ID_RE.test(id)) return { error: `${w.cmd} --id va con el id de fondo, de 8 caracteres: ${nada}` };
  const { error, caller } = C.mayTouch(opts, w);
  if (error) return { error };
  const unreadable = [];
  const sessions = wip().sessionsBySid(path.join(claudeDirOf(home), 'sessions'), unreadable, path.join(claudeDirOf(home), 'projects'));
  if (unreadable.length) return { error: `No pude leer todas las sesiones (${unreadable[0]}): ${nada}` };
  const con = [...sessions.entries()].filter(([, x]) => x.jobId === id);
  if (con.length > 1) return { error: `Hay más de una sesión con el id de fondo ${id}: ${nada}` };
  const j = con.length ? null : jobInfo({ home, short: id });
  if (!con.length && !j && fs.existsSync(path.join(claudeDirOf(home), 'jobs', id, 'state.json'))) return { error: `No pude leer la ficha de fondo de ${id} (está rota): ${nada}` };
  if (!con.length && !j) return { error: `No encuentro la sesión de fondo ${id}: no tiene ficha (si ya la cerraron, no queda nada que cerrar): ${nada}` };
  const [sid, s] = con.length ? con[0] : [j.sessionId || id, { name: j.name ? C.label(j.name) : id, cwd: j.cwd, kind: 'bg', alive: false, jobId: id, status: null, ...(Number.isFinite(j.createdAt) ? { startedAt: j.createdAt } : {}) }];
  if (sid === caller) return { error: `Una sesión no ${w.reflexivo} a sí misma: ${nada}` };
  const full = con.length ? C.fullSessionName(home, sid, opts) : null;
  return { home, sid, s, sessions, name: typeof full === 'string' ? full : s.name || id };
}

// Las fichas de las caídas que el registro de fondo nombra hoy, con nombre y carpeta: el registro de las lanzadas guarda
// su renglón mientras tanto (T-2191). null si el registro está y no se entiende; tira si no se puede leer.
function fallenJobs({ home, now }) {
  const r = retiredSessions({ home, now });
  if (!r.measured && !/^no hay registro/.test(String(r.why))) return null;
  return r.retired.map((x) => jobInfo({ home, short: x.short })).filter((j) => j && j.name && j.cwd);
}

module.exports = { retiredSessions, jobInfo, TAIL_BYTES, WINDOW_MS, retiredLine, unreadRetiredLine, retiredUndecided, retiredToSay, retiredCover, untilMs, RETIRED_WAIT_MAX_MS, fallenSession, fallenJobs, personTurn, inheritWait };
