/**
 * story-skill-gate-io.js — la capa con I/O del freno de story-a-mano (lógica pura y porqué en
 * `story-skill-gate.js`). La comparten el handler de Edit|Write (`on-story-skill-gate.js`), el guard
 * de Bash (`on-bash-write-gate.js`) y el escritor de la marca de la skill (`on-skill-invoke.js`): UN solo
 * cálculo para todas las puertas. La constancia que abre el freno es la del validador, leída de la conversación
 * (`validator-record.js`); la marca de la skill ya no lo abre, y la sigue usando el cierre del turno.
 *
 * Estado (bajo ~/.tycon/state/):
 *   skill-marks/<sid>.json   { skill, at, sessionId, cwd, reason? } — la escribe on-skill-invoke.js
 *                            (PostToolUse Skill).
 *   gates.log                cada bloqueo (status: blocked; con `request` y `textHash` si no pudo ver el pedido, para
 *                            cuando se repita), cada borrador que pasó con la constancia (validated) y cada "no se
 *                            frena pero se mide" (unknown).
 *   bypass.log               cada vez que la frase de la persona abrió el freno (kind: STORY_SKILL_BYPASS_USED).
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const gate = require('./story-skill-gate.js');
const io = require('./story-gate-io.js');
const { nativeRecord } = require('./path-resolver.js');

const DEFAULT_STATE_DIR = io.DEFAULT_STATE_DIR;
const MARKS_DIR = 'skill-marks';
// los resultados de la revisión adversaria que la dan por hecha (`pendiente` espera una respuesta; `no-medido` no cuenta;
// `revalidada` la escribe la vuelta del plan que aprobó un cambio técnico de la historia, story-revalidation.js)
const REVISADA = new Set(['limpio', 'corregido', 'preguntado', 'saltado', 'revalidada']);
const MARK_PURGE_MS = 24 * 3600 * 1000; // marcas de más de un día se borran al escribir una nueva
// lo que se lee del final de gates.log para encontrar la negativa que se repite, que es de hace instantes
const LOG_TAIL_BYTES = 4 * 1024 * 1024;

function safeSid(sessionId) {
  return String(sessionId || '_nosession').replace(/[/\\]/g, '_');
}
function markPath(stateDir, sessionId) {
  return path.join(stateDir, MARKS_DIR, `${safeSid(sessionId)}.json`);
}
function readMark(stateDir, sessionId) {
  try { return JSON.parse(fs.readFileSync(markPath(stateDir, sessionId), 'utf8')); } catch { return null; }
}

/**
 * Escribe la marca (tmp + rename), purga las de otras sesiones con más de un día, y deja constancia
 * en gates.log (`mark-written`, con `via`: hook | slash | bypass). La línea del log existe porque la
 * marca SÍ se puede fabricar (hallazgo F6 del pase adversarial: `echo '{…Skill…}' | node
 * on-skill-invoke.js` la escribe sin invocar nada) — el freno es anti-olvido, no anti-evasión, y lo
 * mínimo es que toda marca sea auditable después.
 */
function writeMark(stateDir, sessionId, obj) {
  const file = markPath(stateDir, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  purgeStaleMarks(path.dirname(file), Date.now());
  io.appendLog(stateDir, 'gates.log', sessionId, { repoPath: null, name: 'story-skill-gate', status: 'mark-written', skill: obj.skill, via: obj.via || (obj.skill === 'bypass' ? 'bypass' : 'hook'), cwd: obj.cwd || null });
  return obj;
}

/** Línea `unknown` suelta (para veredictos que decide el llamador, p.ej. rename por Bash). */
function logUnknown({ absPath, sessionId, via, stateDir = DEFAULT_STATE_DIR, kind, reason }) {
  io.appendLog(stateDir, 'gates.log', sessionId, { repoPath: null, name: 'story-skill-gate', status: 'unknown', file: String(absPath), via: via || null, kind, reason });
}

function purgeStaleMarks(dir, nowMs) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const p = path.join(dir, f);
    let at;
    try { at = Date.parse(JSON.parse(fs.readFileSync(p, 'utf8')).at); } catch { at = NaN; }
    if (!Number.isFinite(at) || nowMs - at > MARK_PURGE_MS) { try { fs.unlinkSync(p); } catch { /* noop */ } }
  }
}

/** ¿La herramienta que corre este hook es Codex? (payload con turn_id, o el env nativo sin el de Claude) */
function isCodexEvent(event, env = process.env) {
  if (event && typeof event.turn_id === 'string') return true;
  return !!env.CODEX_SESSION_ID && !env.CLAUDE_CODE_SESSION_ID;
}

/** El texto que queda después de un Edit: el reemplazo aplicado sobre el disco (null si no se puede calcular). */
function afterEdit(disk, edit) {
  if (typeof disk !== 'string' || !edit || typeof edit.old_string !== 'string' || typeof edit.new_string !== 'string') return null;
  if (!edit.old_string) return null;
  return edit.replace_all ? disk.split(edit.old_string).join(edit.new_string) : disk.replace(edit.old_string, () => edit.new_string);
}

const textHash = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);

/**
 * El pedido que este freno ya negó por no poder comprobarlo, si es de esta sesión, de esta historia y de este mismo texto
 * en disco: `{ request }`, su número (el `tool_use_id` que le pasó la herramienta), o `{}`. Lo anotó en gates.log, donde el
 * agente no escribe. Sin registro no hay negativa anterior y el freno niega como la primera vez; si el registro está y no
 * se puede leer, `{ problem }` lo dice: ahí repetir el cambio no alcanza.
 */
function previousRequest({ stateDir, sessionId, file, hash }) {
  let lines;
  let fd = null;
  try {
    fd = fs.openSync(path.join(stateDir, 'gates.log'), 'r');
    const stat = fs.fstatSync(fd);
    // en Windows una carpeta se abre y mide cero: leerla no falla y parecería un registro vacío
    if (!stat.isFile()) return { problem: 'no pude leer gates.log (no es un archivo)' };
    const { size } = stat;
    const tail = Buffer.alloc(Math.min(size, LOG_TAIL_BYTES));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    lines = tail.toString('utf8').split('\n').reverse();
  } catch (e) {
    return e.code === 'ENOENT' ? {} : { problem: `no pude leer gates.log (${e.code || e.message})` };
  } finally { if (fd !== null) fs.closeSync(fd); }
  for (const l of lines) {
    if (!l.includes('"textHash"')) continue;
    let e;
    try { e = nativeRecord(JSON.parse(l)); } catch { continue; } // el primero de la cola puede venir cortado
    if (e.name === 'story-skill-gate' && e.sessionId === sessionId && e.file === file && e.textHash === hash && e.request) return { request: e.request };
  }
  return {};
}

/**
 * La constancia del validador para el pedido que se juzga (`validator-record.js`), también cuando ese pedido no se puede
 * ver. En una sesión con pantalla o de fondo, Claude Code lo escribe en la conversación recién cuando el freno ya
 * contestó: esperarlo no alcanza. El que el freno negó antes, en cambio, ya está escrito. Por eso, al repetir el cambio
 * con la historia sin tocar, cuenta la validación que se ve de las dos formas: desde aquel pedido, donde lo agregado al
 * archivo por fuera no entra, y desde lo último escrito, donde una escritura posterior la deja vieja. Una validación que
 * terminó diciendo que algo bloquea no abre por ninguno de los dos lados.
 *
 * Con `requestMissing`, lo que se ve desde lo último escrito elige el cartel y no abre nada: `seen` (hay una validación que
 * no bloquea) o `bloquea`, con sus `reglas`. Y trae lo que hay que anotar para la repetición (`request`, `textHash`).
 */
function validatorRecordFor({ event, sessionId, file, repoRoot, stateDir, text }) {
  const request = event && event.tool_use_id;
  const ask = (extra) => require('./validator-record.js').constancia({ sesion: (event && event.session_id) || sessionId, ruta: file, repoRoot, ...extra });
  // el pedido de un subagente se escribe en su propia conversación, no en la de la sesión: ni esperarlo ni repetirlo sirve
  if (event && event.agent_id) return ask({ pedido: request, waitMs: 0 });
  const hash = request && typeof text === 'string' ? textHash(text) : null;
  const passes = (r) => r.hay && !r.bloquea;
  const previous = hash ? previousRequest({ stateDir, sessionId, file, hash }) : {};
  if (previous.request && passes(ask({ pedido: previous.request, waitMs: 0 }))) {
    const latest = ask({});
    if (passes(latest)) return latest;
  }
  const rec = ask({ pedido: request });
  if (!rec.requestMissing) return rec;
  const latest = ask({});
  return { ...rec, seen: passes(latest), bloquea: latest.bloquea, reglas: latest.reglas, ...(hash ? { request, textHash: hash, problem: previous.problem } : {}) };
}

/**
 * Decide sobre UN archivo que un tool call quiere escribir.
 *
 * @param {object} p
 * @param {string}      p.absPath        destino, absoluto
 * @param {string|null} p.content        el texto que se va a escribir (Write.content / cuerpo del heredoc), o null si no se tiene
 * @param {object}      [p.edit]         (Edit) { old_string, new_string, replace_all }: el texto nuevo sale de aplicarlo al disco
 * @param {boolean}     [p.nameHint]     (puerta Bash, sin content) el nombre/carpeta sugiere story
 * @param {string}      p.sessionId
 * @param {string}      [p.via]          'Write' | 'Bash: <cmd recortado>' — mensaje/log
 * @param {object}      [p.event]        el evento crudo (detección de Codex; sesión y pedido para leer la conversación)
 * @param {string}      [p.stateDir]
 * @returns {{ verdict:{action,kind,reason}, message:string|null }}
 */
function evaluate({ absPath, content, edit, nameHint = false, sessionId, via, event, stateDir = DEFAULT_STATE_DIR, casa }) {
  const abs = String(absPath);
  const quiet = { verdict: { action: 'pass', kind: 'not-story', reason: 'no es .md' }, message: null };
  if (!/\.md$/i.test(abs)) return quiet;

  let discovery = null;
  try { discovery = require('./story-discovery.js'); } catch { discovery = null; }
  const declares = (t) => (discovery ? discovery.declaresStoryIdentity(t) : /^---[\s\S]*?^\s*story\s*:/m.test(t));

  // Camino barato: existe y no es un borrador → editar, no crear. Antes que cualquier lectura de repo.
  let existsOnDisk = false;
  try { existsOnDisk = fs.existsSync(abs); } catch { existsOnDisk = false; }
  let prevStatus = null;
  let declaredId = null;
  let isStoryCandidate = false;
  let status = null;
  let disk = null;
  if (existsOnDisk) {
    try { disk = fs.readFileSync(abs, 'utf8'); } catch (e) {
      // no se pudo leer: no se frena (el freno no traba por lo que no puede mirar), pero queda medido
      logUnknown({ absPath: abs, sessionId, via, stateDir, kind: 'unknown-unreadable', reason: `no pude leer el archivo (${e.code || e.message})` });
      return { verdict: { action: 'pass', kind: 'unknown-unreadable', reason: 'no pude leer el archivo' }, message: null };
    }
    prevStatus = declares(disk.replace(/^﻿/, '')) ? gate.statusOf(disk) : null;
    if (!gate.isDraftStatus(prevStatus)) return { verdict: { action: 'pass', kind: 'exists', reason: 'la story ya existe y no está en borrador — editar no es crear' }, message: null };
    isStoryCandidate = true;
    declaredId = discovery ? discovery.declaredStoryId(disk) : null;
    const after = typeof content === 'string' ? content : afterEdit(disk, edit);
    status = after == null ? null : gate.statusOf(after);
  } else if (typeof content === 'string' && content.length) {
    // ¿Declara identidad de story? Por contenido (canónico); por nombre sólo si no hay contenido
    // (puerta Bash con `cp`/`printf` opaco) y el llamador lo pidió.
    isStoryCandidate = declares(content);
    declaredId = discovery && isStoryCandidate ? discovery.declaredStoryId(content) : null;
    status = gate.statusOf(content);
  } else if (nameHint) {
    isStoryCandidate = true;
  }
  if (!isStoryCandidate) return quiet;

  const isHarness = io.isHarnessRepo(abs) || require('./path-resolver.js').isInside(abs, require('./state-dir.js').claudeDir());
  let repo = { repoRoot: null, repoHasTycon: false, repoHasStories: false };
  let repoUnderHarness = null;
  let idIsWork = null;
  let gateEnabled = true;
  if (!isHarness) {
    repo = io.repoContext(abs);
    repoUnderHarness = !!(repo.repoRoot && (repo.repoHasTycon || repo.repoHasStories));
    if (repo.repoRoot && discovery && declaredId) {
      let pattern = null;
      try { pattern = discovery.storiesConfigForGate(repo.repoRoot).idPattern; } catch { pattern = null; }
      idIsWork = discovery.isWorkStoryId(declaredId, pattern);
    }
    if (repoUnderHarness) gateEnabled = io.gateEnabledForRepo(repo.repoRoot, 'story_skill_gate');
  }

  const isCodex = isCodexEvent(event);
  // La revisión adversaria de la historia: vigente (el mismo texto) y terminada. Una que espera respuesta no cuenta.
  // Un revisor que se cayó (`no-medido`) cuenta como intento: la skill sigue y el primer paso del pipeline la relanza.
  // El modo primera vez no corre la revisión (8.84): una historia con su constancia de primera vez no la pide.
  let review = false;
  if (existsOnDisk) {
    try {
      const casaReal = casa || os.homedir();
      const leida = require('./story-review-record.js').readRecord(casaReal, abs);
      review = (leida.estado === 'current' && REVISADA.has(leida.record.resultado)) || leida.estado === 'unmeasured'
        || (!!declaredId && require('./first-time-record.js').isRecorded(casaReal, abs, declaredId));
    } catch { review = false; }
  }
  const args = { filePath: abs, existsOnDisk, prevStatus, status, isStoryCandidate, isHarness, repoUnderHarness, idIsWork, gateEnabled, isCodex, review };
  let verdict = gate.computeStorySkillGate(args);
  // La constancia del validador se busca sólo cuando hace falta: leer la conversación cuesta.
  let recordNote = null;
  let toRepeat = null;
  let rec = null;
  if (verdict.action === 'block' && !isCodex) {
    const fromSubagent = !!(event && event.agent_id);
    try {
      rec = validatorRecordFor({ event, sessionId, file: abs, repoRoot: repo.repoRoot, stateDir, text: disk });
    } catch (e) { recordNote = `no pude leer la constancia del validador (${e.message})`; }
    if (rec && rec.hay && !rec.bloquea) {
      verdict = gate.computeStorySkillGate({ ...args, record: true });
      // corrió y no se le pudo leer si algo bloquea: cuenta, y queda anotado
      if (rec.bloquea === null) recordNote = `no pude leer si la validación bloquea (veredicto: ${rec.veredicto}); cuenta porque corrió`;
    } else if (rec && !rec.legible) recordNote = `no pude leer la conversación (${rec.motivo})`;
    // sin el pedido en la conversación no se sabe si el validador corrió: frena igual, y el cartel dice cómo seguir. Si
    // tampoco se ve una validación en lo último escrito, o no hay qué anotar para repetirlo (una historia que no está en
    // disco), repetirlo no alcanza: queda el cartel de la historia sin validar
    if (rec && rec.bloquea && existsOnDisk) verdict = { ...verdict, kind: `${verdict.kind}-validation-blocks`, reason: `la última validación de ${path.basename(abs)} terminó diciendo que algo bloquea` };
    else if (rec && rec.requestMissing && (fromSubagent || (rec.seen && rec.textHash))) verdict = { ...verdict, kind: `${verdict.kind}-request-missing${fromSubagent ? '-subagent' : ''}` };
    if (rec && rec.textHash) toRepeat = { request: rec.request, textHash: rec.textHash };
  }

  // Veredicto por NOMBRE (sin contenido legible): se distingue en el log —para poder medir cuánto
  // ruido mete— y en el mensaje, que no puede afirmar "ES una story" cuando sólo lo parece (F3).
  const byName = !existsOnDisk && !(typeof content === 'string' && content.length) && nameHint;
  // Escribirla sin la skill lo decide la persona: su firma en la ventana sobre este archivo (`marker.js sign-file
  // story-skill-bypass <archivo>`, scripts/lib/owner-window.js) la deja pasar una vez, sólo por Edit o Write: por la
  // consola no se sabe con certeza a qué archivo escribe el comando.
  let firma = null;
  if (verdict.action === 'block' && !isCodex) {
    const porEdicion = !!event && ['Edit', 'Write', 'MultiEdit'].includes(event.tool_name);
    // las dos formas salen de owner-window.js, con la sesión del evento: story-skill-gate.js sólo las imprime
    const sesionDelEvento = (event && event.session_id) || sessionId;
    let ow = null;
    try { ow = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'owner-window.js')); } catch (e) {
      firma = { ok: false, motivo: `no pude consultar la ventana (${e.message})`, comando: null, comandoTerminal: null,
        renglones: [`la firma de archivo story-skill-bypass sobre ${abs}, en la ventana de permiso (no pude armar el comando: ${e.message})`] };
    }
    if (ow) {
      const formas = ow.formasDeFirmar('story-skill-bypass', abs, sesionDelEvento);
      try {
        firma = porEdicion ? ow.consumirArchivo({ firma: 'story-skill-bypass', sesion: event.session_id, archivo: abs, cwd: event.cwd, casa })
          : { ok: false, motivo: 'por la consola no vale: escribila con Edit o Write' };
      } catch (e) { firma = { ok: false, motivo: `no pude consultar la ventana (${e.message})` }; }
      Object.assign(firma, { comando: formas.ventana, comandoTerminal: formas.terminal, renglones: formas.renglones });
    }
    if (firma.ok) {
      io.appendLog(stateDir, 'bypass.log', sessionId, { repoPath: repo.repoRoot || null, kind: 'STORY_SKILL_BYPASS_USED', file: abs, via: firma.constancia.via });
      return { verdict: { action: 'pass', kind: 'persona', reason: `la persona la firmó sin la skill (${firma.constancia.via})` }, message: null };
    }
  }
  if (verdict.action === 'block' && byName) verdict = { ...verdict, kind: `${verdict.kind}-by-name` };
  const line = { repoPath: repo.repoRoot || null, name: 'story-skill-gate', file: abs, via: via || null, kind: verdict.kind, reason: verdict.reason, storyId: declaredId };
  if (verdict.action === 'block') {
    io.appendLog(stateDir, 'gates.log', sessionId, { ...line, status: 'blocked', ...(recordNote ? { record: recordNote } : {}), ...toRepeat });
    return { verdict, message: gate.blockMessage(verdict, { filePath: abs, via, byName, firma, reglas: rec && rec.reglas, problem: rec && rec.problem }) };
  }
  // "No se frena pero se mide" (trampa 5 del handoff: ante la duda no bloquear, y dejar el caso
  // registrado para poder decidir después si valía la pena).
  if (verdict.kind.startsWith('unknown')) io.appendLog(stateDir, 'gates.log', sessionId, { ...line, status: 'unknown' });
  // El paso de un borrador a otro estado con la constancia queda anotado: es lo que mide si la regla se cumple.
  if (verdict.kind === 'validated') io.appendLog(stateDir, 'gates.log', sessionId, { ...line, status: 'validated', ...(recordNote ? { record: recordNote } : {}) });
  return { verdict, message: null };
}

module.exports = { DEFAULT_STATE_DIR, MARKS_DIR, markPath, readMark, writeMark, purgeStaleMarks, logUnknown, isCodexEvent, afterEdit, evaluate };
