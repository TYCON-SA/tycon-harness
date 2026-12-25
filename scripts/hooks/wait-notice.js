#!/usr/bin/env node
/**
 * wait-notice.js — la ejecución avisa por los canales de la organización cuando queda esperando a una persona.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * La espera por una persona es buena parte del reloj de una corrida y sin aviso nadie se entera: quien deja
 * corriendo una story descubre una hora después que había una pregunta sin contestar.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Abre una ESPERA por sesión cuando una corrida del pipeline queda parada esperando a la persona, y la cierra cuando
 * vuelve. Si en el plazo (5 minutos; `wait_notice.minutes` de team-repos.json; `TYCON_WAIT_NOTICE_MS` en la máquina)
 * nadie se movió, manda UN mensaje por cada canal con el id de la story, el paso por su nombre llano y qué se espera.
 * Los canales los elige la organización en el perfil (`integrations.notify.channels`); sin la lista, Telegram.
 * Con una coordinadora designada y viva (y que no sea la sesión que espera), al plazo la espera le llega a ella, una
 * línea en su próximo turno (scripts/hooks/coordination-notice.js), y a los canales recién al plazo del dueño
 * (30 minutos desde la apertura; `wait_notice.owner_minutes`; `TYCON_WAIT_NOTICE_OWNER_MS`), si sigue sin resolver.
 * Si el turno terminó con un mensaje a otra sesión (un turno pedido a la coordinadora), la espera es de esa sesión y no
 * de la persona: con coordinadora viva, al dueño recién a su propio plazo (120 minutos; `wait_notice.peer_owner_minutes`;
 * `TYCON_WAIT_NOTICE_PEER_OWNER_MS`). Sin coordinadora, como cualquier otra espera. Lo mismo si la sesión anotó qué espera
 * (`marker.js doing --waiting-for`, un turno): esa nota es la línea, también sobre la razón del freno del cierre.
 * Con coordinadora confirmada, la espera de un permiso no le llega a ella por acá: se la avisa al instante
 * `coordination.js owner-wait`.
 *
 *   Stop (también con stop_hook_active) · PreToolUse de las tres herramientas que esperan a la persona ·
 *   Notification con permission_prompt                                        → abre la espera
 *   UserPromptSubmit · PostToolUse de esas herramientas                         → la cierra: answered
 *   SessionEnd                                                                  → la cierra: session-ended
 *   --timer <sesión> <apertura>  (el proceso desprendido, uno por sesión)      → al cumplirse el plazo, decide
 *
 * «Siguió» se decide contando los registros DE VERDAD del hilo (prompts genuinos de la persona, mensajes del agente
 * con texto o con una herramienta), nunca por el tamaño del archivo: el hilo recibe registros que no son de nadie.
 *
 * Lo que NO hace, a propósito: sin ningún canal por donde avisar no hace NADA (ni archivos ni procesos); no
 * frena nada (todo error sale 0 sin salida); no tiene cliente de ningún canal (la única salida a la red es
 * scripts/lib/notify.js, con las credenciales del dev); no reintenta; no manda más que el id de la story, el nombre del paso y una
 * línea de 200 caracteres con las credenciales tapadas; no anota el chat ni el permiso del bot.
 *
 * Estado (en la carpeta de estado del arnés, `stateDir` de tycon-home.js): wait-notice/waits/<sesión>.json (la espera
 * abierta) · wait-notice/last-message.json (el último aviso y las sesiones que lista) · wait-notice/log.jsonl (una
 * línea por espera cerrada: story, paso, inicio, si avisó, resultado, vuelta).
 * Nace apagado: TYCON_WAIT_NOTICE=1 lo prende (el instalador lo registra sólo así). Red: scripts/tests/wait-notice.test.js y controls-bench/cases/hooks/58-wait-notice.json.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SKILL_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const NOTIFY = path.join(ROOT, 'scripts', 'lib', 'notify.js');
const DEFAULT_MINUTES = 5;
const DEFAULT_OWNER_MINUTES = 30;
const DEFAULT_PEER_OWNER_MINUTES = 120;
const STALE_MS = 12 * 3600 * 1000;
const ALIVE_MARGIN_MS = 2 * 60 * 1000;
const LINE_MAX = 200;
// Las herramientas que esperan a la persona, las mismas que WAITS_ON_PERSON del medidor del turno: T16 compara las
// dos listas.
const WAIT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', 'mcp__spokenly__ask_user_dictation']);
// La cabecera `Authorization: Bearer|Basic <valor>`: se tapa el valor y quedan la cabecera y la palabra. Con la cabecera
// (también en JSON o con la comilla escapada), el valor hasta el primer espacio, comilla o barra invertida, salvo que
// empiece con `$`: una variable no se tapa. Sueltas, sólo un valor de 8 o más caracteres de token con un dígito, un
// símbolo entre caracteres o una mayúscula después del primero, para no tapar prosa («Bearer authentication»). La palabra
// suelta se escribe letra por letra y no con /i, que haría pasar por mayúscula a cualquier letra. La barra junto a
// espacios es la continuación de línea de un comando juntado en una línea. Los espacios entre las partes tienen tope: sin
// él, una mirada hacia atrás sobre miles de espacios tarda segundos.
const TOKEN_CHARS = 'A-Za-z0-9._~+\\/-';
const AUTH_GAP = '\\s{1,8}(?:\\\\\\s{1,8})?';
const AUTH_HEADER = new RegExp(`(?<=\\bAuthorization\\\\?["']?\\s{0,8}:\\s{0,8}\\\\?["']?\\s{0,8}(?:Bearer|Basic)${AUTH_GAP})(?!\\$)[^\\s"'\`\\\\]+`, 'gi');
const AUTH_LOOSE = new RegExp(`(?<=(?<![A-Za-z0-9])(?:[Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc])${AUTH_GAP})`
  + `(?=[${TOKEN_CHARS}]{8})(?=[${TOKEN_CHARS}]*?(?:[0-9]|[._~+\\/=-](?=[${TOKEN_CHARS}=])|(?<=[${TOKEN_CHARS}])[A-Z]))`
  + `[${TOKEN_CHARS}]+=*`, 'g');
// Las formas de una credencial: la cabecera, propia del aviso, y las de FORMAS_EN_COMENTARIO de scripts/lib/tycon-config.js
// (no se exportan). La cabecera va primero: tapa el valor y deja la palabra, también delante de un JWT.
const SECRET_SHAPES = [
  AUTH_HEADER,
  AUTH_LOOSE,
  /\d{6,}:[A-Za-z0-9_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:pass(?:word|wd)?|pwd|secret|secreto|token|api[_-]?key|chat_?id)\s*[=:]\s*(?=[^\s,;)\]}»"'`]*[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s,;)\]}»"'`])[^\s,;)\]}»"'`]{4,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];

// la carpeta del estado la sabe tycon-home.js; si este archivo viaja suelto (al banco, a un laboratorio), la ruta de siempre
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const home = () => os.homedir();
const dirs = (h) => {
  const sd = stateDirOf(h || home());
  const base = path.join(sd, 'wait-notice');
  return { active: path.join(sd, 'active'), base, waits: path.join(base, 'waits'), log: path.join(base, 'log.jsonl'), shared: path.join(base, 'last-message.json') };
};
const safeSid = (sid) => String(sid || '_nosession').replace(/[^A-Za-z0-9._-]/g, '_');

// ── la tabla de pasos ────────────────────────────────────────────────────────────────────────────────────────────
let STEPS_LIB;
function stepsLib() {
  if (STEPS_LIB !== undefined) return STEPS_LIB;
  try { STEPS_LIB = require(path.join(SKILL_LIB, 'steps.js')); } catch { STEPS_LIB = null; }
  return STEPS_LIB;
}
/** El nombre llano de un paso (nombre de máquina, o id del marcador viejo); con uno que la tabla no conoce, el id tal cual y `unknown`. */
function stepLabel(id) {
  const lib = stepsLib();
  const name = lib ? lib.stepName(id) : null;
  return name ? { id: String(id), name, unknown: false } : { id: String(id), name: String(id), unknown: true };
}

/** El paso en que quedó la corrida: el primero de la secuencia sin cerrar. `null` si la corrida terminó. */
function currentStep(marker) {
  const pend = (Array.isArray(marker.stepsPending) ? marker.stepsPending : []).map(String);
  if (!pend.length) return null;
  const lib = stepsLib();
  // un marcador que la tabla no sabe leer: el primer pendiente tal cual, marcado como desconocido
  if (!lib || lib.schemeOf(marker) === null) return stepLabel(pend[0]);
  const enSecuencia = lib.pendingSteps(marker).filter((id) => id !== lib.CLOSE_STEP.id);
  // los pasos de bandera cuentan como pendientes mientras quede CUALQUIER paso, también el cierre en ADO: si sólo quedan
  // ellos, la secuencia terminó
  const conLista = enSecuencia.filter((id) => !(lib.STEPS.find((s) => s.id === id) || {}).flag);
  return conLista.length ? stepLabel(enSecuencia[0]) : null;   // sólo queda el cierre en ADO: terminó
}

function readMarker(sid) {
  try { return JSON.parse(fs.readFileSync(path.join(dirs().active, `${safeSid(sid)}.json`), 'utf8')); } catch { return null; }
}

// ── el hilo de la sesión ─────────────────────────────────────────────────────────────────────────────────────────
// Dos formatos: el de Claude Code ({type, message:{role, content}}) y el de Codex ({type:'response_item', payload:{type,
// role, content:[{type:'input_text'|'output_text'}]}}). Sin el segundo, del lado Codex (sólo Stop) el plazo nunca veía
// que la persona contestó y avisaría igual.
// Lo que Codex inyecta como mensaje de la persona y no lo escribió nadie: las instrucciones y el contexto del entorno.
const CODEX_INJECTED = /^\s*(?:#\s*AGENTS\.md instructions|<(?:environment_context|user_instructions|INSTRUCTIONS|permissions instructions|turn_aborted)\b)/;
function codexItem(rec) { return rec && rec.type === 'response_item' && rec.payload && typeof rec.payload === 'object' ? rec.payload : null; }
function codexTexts(p) { return Array.isArray(p.content) ? p.content.filter((b) => b && typeof b.text === 'string').map((b) => b.text) : []; }

// Un mensaje que escribió la persona: ni el resultado de una herramienta ni un registro sintético, y en Codex, ni el
// texto que inyecta la herramienta.
function isGenuineUserPrompt(rec) {
  const p = codexItem(rec);
  if (p) return p.type === 'message' && p.role === 'user' && codexTexts(p).some((t) => t.trim() && !CODEX_INJECTED.test(t));
  const msg = rec.message || rec;
  const role = msg.role || rec.role || rec.type;
  if (role !== 'user') return false;
  if (rec.isMeta === true) return false;
  const c = msg.content;
  if (typeof c === 'string') return c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return c.some((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.trim());
}
function isAgentMessage(rec) {
  const p = codexItem(rec);
  if (p) {
    if (/^(?:function_call|local_shell_call|custom_tool_call)$/.test(String(p.type))) return true;
    return p.type === 'message' && p.role === 'assistant' && codexTexts(p).some((t) => t.trim());
  }
  const msg = rec.message || rec;
  if ((msg.role || rec.type) !== 'assistant') return false;
  const c = msg.content;
  if (typeof c === 'string') return c.trim().length > 0;
  return Array.isArray(c) && c.some((b) => b && ((b.type === 'text' && String(b.text || '').trim()) || b.type === 'tool_use'));
}
function readRecords(tp) {
  if (!tp) return [];
  let text = '';
  try { text = fs.readFileSync(tp, 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* línea a medias */ } }
  return out;
}
/** Cuántos registros de verdad tiene el hilo, y cuántos de ésos son prompts de la persona. */
function countRecords(tp) {
  let records = 0, prompts = 0;
  for (const r of readRecords(tp)) {
    if (isGenuineUserPrompt(r)) { records++; prompts++; } else if (isAgentMessage(r)) records++;
  }
  return { records, prompts };
}
const usefulLines = (s) => String(s || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('```'));
/** La última línea con texto del último mensaje del agente. */
function lastAgentLine(tp) {
  const recs = readRecords(tp);
  for (let i = recs.length - 1; i >= 0; i--) {
    const p = codexItem(recs[i]);
    if (p) {
      if (p.type !== 'message' || p.role !== 'assistant') continue;
      const lines = usefulLines(codexTexts(p).join('\n'));
      if (lines.length) return lines[lines.length - 1];
      continue;
    }
    const msg = recs[i].message || recs[i];
    if ((msg.role || recs[i].type) !== 'assistant') continue;
    const c = msg.content;
    const texts = typeof c === 'string' ? [c] : (Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text) : []);
    const lines = usefulLines(texts.join('\n'));
    if (lines.length) return lines[lines.length - 1];
  }
  return '';
}

/**
 * ¿Quedó una tarea de fondo sin terminar? Un cierre de turno con una tarea de fondo corriendo es el agente esperando su
 * tarea, no a la persona: cuando termina, el arnés lo despierta. Se lanza → su resultado
 * dice «Command running in background with ID: X» / «agentId: X» / «Task ID: X»; termina → llega «<task-id>X</task-id>».
 */
function backgroundPending(tp) {
  const launched = new Set();
  const done = new Set();
  for (const r of readRecords(tp)) {
    const s = JSON.stringify(r.message || r.payload || r);
    // sólo lo que se lanzó DE FONDO: un subagente en primer plano también imprime su agentId en el informe (revisor de
    // fallas silenciosas, vuelta 2; verificado en transcripciones reales)
    for (const m of s.matchAll(/running in background with ID:\s*([A-Za-z0-9_-]{4,})/g)) launched.add(m[1]);
    for (const m of s.matchAll(/Async agent launched[^]*?agentId:\s*([A-Za-z0-9_-]{4,})/g)) launched.add(m[1]);
    for (const m of s.matchAll(/Workflow launched in background[^]*?Task ID:\s*([A-Za-z0-9_-]{4,})/g)) launched.add(m[1]);
    for (const m of s.matchAll(/<task-id>\s*([A-Za-z0-9_-]{4,})\s*<\/task-id>/g)) done.add(m[1]);
  }
  return [...launched].some((id) => !done.has(id));
}

/**
 * `{ to, line }` si el turno terminó esperando a otra sesión: la última herramienta del agente desde el último prompt
 * de la persona es un mensaje a otra sesión. Si después usó otra herramienta, siguió trabajando; null.
 */
function peerWait(tp) {
  const recs = readRecords(tp);
  let last = null;
  for (let i = recs.length - 1; i >= 0; i--) {
    if (isGenuineUserPrompt(recs[i])) break;
    const msg = recs[i].message || recs[i];
    if ((msg.role || recs[i].type) !== 'assistant' || !Array.isArray(msg.content)) continue;
    const uses = msg.content.filter((b) => b && b.type === 'tool_use');
    if (uses.length) { last = uses[uses.length - 1]; break; }
  }
  if (!last || last.name !== 'SendMessage' || !last.input || !String(last.input.to || '').trim()) return null;
  const to = String(last.input.to).trim();
  const first = usefulLines(last.input.message)[0];
  return { to, line: `la respuesta de ${to}${first ? `: ${first}` : ''}` };
}

// ── el plazo ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** `{ data, problem }`: la sección `wait_notice` de `team-repos.json` de la organización, o `data: null` si no hay. Un
 *  problema de la sección se devuelve con `data: null`: quien pregunta sigue con lo de fábrica, y lo dice. */
function orgWaitNotice({ env = process.env, tree, homeDir } = {}) {
  const none = { data: null, problem: null };
  try {
    let dir = tree;
    if (!dir) {
      const hp = path.join(SKILL_LIB, 'harness-path.js');
      dir = fs.existsSync(hp) ? require(hp).rutaArnesHook({ env, home: homeDir || home() }).dir : null;
    }
    if (!dir) return none;
    let text;
    try { text = fs.readFileSync(path.join(dir, 'team-repos.json'), 'utf8'); } catch { return none; }
    const r = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js')).parse(String(text).replace(/^\uFEFF/, ''));
    const sec = r.sectionProblems && r.sectionProblems.wait_notice;
    if (sec && sec.length) return { data: null, problem: `${sec[0].path}: ${sec[0].message}` };
    return { data: (r.ok && r.data && r.data.wait_notice) || null, problem: null };
  } catch { return none; }
}

/** `{ ms, problem }`: la variable de la máquina, si no `wait_notice.minutes` de la organización, si no 5 minutos. */
function thresholdMs({ env = process.env, tree, homeDir } = {}) {
  const def = { ms: DEFAULT_MINUTES * 60000, problem: null };
  const v = env.TYCON_WAIT_NOTICE_MS;
  if (v !== undefined && /^\d+$/.test(String(v)) && Number(v) > 0) return { ms: Number(v), problem: null };
  const envProblem = v !== undefined && String(v) !== '' ? `TYCON_WAIT_NOTICE_MS: tiene que ser un número de milisegundos (es ${JSON.stringify(String(v)).slice(0, 40)})` : null;
  if (envProblem) return { ms: def.ms, problem: envProblem };
  const org = orgWaitNotice({ env, tree, homeDir });
  if (org.problem) return { ms: def.ms, problem: org.problem };
  const m = org.data && org.data.minutes;
  return Number.isInteger(m) ? { ms: m * 60000, problem: null } : def;
}

/** `{ ms, problem }`: un plazo del dueño desde la apertura: la variable de la máquina, si no la clave de la organización,
 *  si no los minutos de fábrica. */
function ownerDeadlineMs({ env, tree, homeDir, variable, key, minutes }) {
  const def = { ms: minutes * 60000, problem: null };
  const v = env[variable];
  if (v !== undefined && /^\d+$/.test(String(v)) && Number(v) > 0) return { ms: Number(v), problem: null };
  if (v !== undefined && String(v) !== '') return { ms: def.ms, problem: `${variable}: tiene que ser un número de milisegundos (es ${JSON.stringify(String(v)).slice(0, 40)})` };
  const org = orgWaitNotice({ env, tree, homeDir });
  if (org.problem) return { ms: def.ms, problem: org.problem };
  const m = org.data && org.data[key];
  return Number.isInteger(m) ? { ms: m * 60000, problem: null } : def;
}

/** `{ ms, problem }`: el plazo del dueño cuando la espera ya le llegó a la coordinadora, contado desde la apertura. La
 *  variable de la máquina, si no `wait_notice.owner_minutes` de la organización, si no 30 minutos. */
function ownerThresholdMs({ env = process.env, tree, homeDir } = {}) {
  return ownerDeadlineMs({ env, tree, homeDir, variable: 'TYCON_WAIT_NOTICE_OWNER_MS', key: 'owner_minutes', minutes: DEFAULT_OWNER_MINUTES });
}

/** `{ ms, problem }`: lo mismo cuando la sesión espera a otra sesión: `TYCON_WAIT_NOTICE_PEER_OWNER_MS`, si no
 *  `wait_notice.peer_owner_minutes`, si no 120 minutos. */
function peerOwnerThresholdMs({ env = process.env, tree, homeDir } = {}) {
  return ownerDeadlineMs({ env, tree, homeDir, variable: 'TYCON_WAIT_NOTICE_PEER_OWNER_MS', key: 'peer_owner_minutes', minutes: DEFAULT_PEER_OWNER_MINUTES });
}

/** `{ on, problem }`: si el aviso corre en esta máquina. La variable TYCON_WAIT_NOTICE, si está puesta, gana (`0` lo
 *  apaga, otro valor lo deja); si no, `wait_notice.enabled` de la organización; si no, encendido. Una sección que no se
 *  puede leer no lo apaga: queda encendido y se dice. */
function noticeEnabled({ env = process.env, tree, homeDir } = {}) {
  const v = env.TYCON_WAIT_NOTICE;
  if (v !== undefined && v !== '') return { on: v !== '0', problem: null };
  const org = orgWaitNotice({ env, tree, homeDir });
  if (org.problem) return { on: true, problem: org.problem };
  return { on: !(org.data && org.data.enabled === false), problem: null };
}

// ── el mensaje ───────────────────────────────────────────────────────────────────────────────────────────────────
function redact(s, botToken) {
  let t = String(s || '');
  if (botToken && botToken.length >= 8) t = t.split(botToken).join('<token>');
  for (const re of SECRET_SHAPES) t = t.replace(re, '<tapado>');
  return t;
}
function oneLine(s, botToken) {
  // primero se tapa y después se corta: cortada, una credencial deja de tener su forma y el pedazo se escapaba
  const first = redact(usefulLines(s)[0] || '', botToken);
  return first.length > LINE_MAX ? `${first.slice(0, LINE_MAX - 1)}…` : first;
}
/** El texto del aviso: por cada espera, el id de la story, el nombre llano del paso y una línea. Nada más. */
function buildMessage(entries, { botToken } = {}) {
  const lines = entries.map((e) => `· Story ${e.story} — ${stepLabel(e.step).name}: ${oneLine(e.waiting, botToken) || 'esperando tu respuesta'}`);
  const head = entries.length === 1 ? '⏳ Una ejecución te espera hace rato:' : `⏳ ${entries.length} ejecuciones te esperan:`;
  return [head, ...lines].join('\n');
}

// ── el estado en disco ───────────────────────────────────────────────────────────────────────────────────────────
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
/**
 * Guarda un estado con la escritura común del arnés, que reintenta si otro proceso tiene el archivo abierto (en Windows,
 * con sólo leerlo). Si igual no puede, tira, y además deja la falla en `hook-errors.log`, que el arranque muestra: este
 * gancho sale 0 pase lo que pase, y sin esa línea nadie se entera.
 */
function writeJsonAtomic(p, obj) {
  try { require('../setup/harness/state.js').writeAtomic(p, JSON.stringify(obj)); } catch (e) {
    const why = (e && e.code) || oneLine(String((e && e.message) || e));
    try { fs.appendFileSync(path.join(stateDirOf(home()), 'hook-errors.log'), `[${new Date().toISOString()}] wait-notice FAILED OPEN: no pude guardar ${path.basename(p)} (${why})\n`); } catch { /* sin registro */ }
    throw e;
  }
}
const waitPath = (sid) => path.join(dirs().waits, `${safeSid(sid)}.json`);
const readWait = (sid) => readJson(waitPath(sid));
function logLine(obj) {
  fs.mkdirSync(dirs().base, { recursive: true });
  fs.appendFileSync(dirs().log, JSON.stringify({ ts: new Date().toISOString(), ...obj }) + '\n');
}
function readShared() {
  const s = readJson(dirs().shared);
  return s && Array.isArray(s.sessions) ? s : { messageId: null, sessions: [] };
}
function dropFromShared(sid) {
  const s = readShared();
  if (!s.sessions.includes(sid)) return;
  writeJsonAtomic(dirs().shared, { ...s, sessions: s.sessions.filter((x) => x !== sid) });
}
/**
 * El archivo compartido se lee, se manda y se escribe con un candado (una carpeta, que se crea de forma atómica): dos
 * plazos casi juntos leían los dos el mismo estado y el segundo pisaba al primero. Un
 * candado de más de 2 minutos es de un proceso que murió y se saca. Sin candado en 90 s, se sigue igual: avisar mal
 * ordenado es mejor que no avisar.
 */
const LOCK_STALE_MS = 2 * 60 * 1000;
function withSharedLock(fn) {
  const lock = path.join(dirs().base, 'shared.lock');
  fs.mkdirSync(dirs().base, { recursive: true });
  const t0 = Date.now();
  let mine = false;
  let code; // el error que no es «lo tiene otro»: sin candado avisa igual, y el registro dice por qué
  while (Date.now() - t0 < 90000) {
    // se carga acá: otros programas toman de este archivo sólo sus textos
    try { mine = require('../setup/harness/lock.js').mkdirExclusive(lock); } catch (e) { code = (e && e.code) || String(e); break; }
    if (mine) break;
    try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmdirSync(lock); continue; } } catch { /* lo sacó otro */ }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  if (!mine) try { logLine({ event: 'lock-timeout', code }); } catch { /* sin registro */ }
  try { return fn(); } finally { if (mine) try { fs.rmdirSync(lock); } catch { /* ya no está */ } }
}
function killPid(pid) {
  if (!pid || pid === process.pid) return;
  try { process.kill(pid); } catch { /* ya no está */ }
}

/** Cierra la espera de una sesión: una línea en el registro, fuera de la lista, y su proceso del plazo, muerto. */
function closeWait(sid, result, extra = {}) {
  const w = readWait(sid);
  if (!w) return false;
  // avisada, su proceso ya terminó: el pid puede ser de otro. Mandando, no se lo corta: el aviso saldría sin anotar
  // (el proceso, al terminar, ve la espera cerrada y deja la línea notified-after-close)
  if (!w.notified && !w.sending) killPid(w.pid);
  // la línea primero: si lo que sigue falla, la espera igual quedó anotada; y si la línea no se puede escribir, la
  // espera se cierra igual (si no, la siguiente de la sesión ni se abría)
  try {
    logLine({
      session: sid, story: w.story, step: w.stepName, startedAt: w.openedAt, notified: !!w.notified,
      ...(w.notifiedAt ? { notifiedAt: w.notifiedAt } : {}),
      ...(w.coordinatorAt ? { coordinator: w.coordinator, coordinatorAt: w.coordinatorAt } : {}), result,
      ...(result === 'answered' ? { returnedAt: new Date().toISOString() } : {}), ...extra,
    });
  } catch { /* el registro no se pudo escribir: se sigue */ }
  try { fs.unlinkSync(waitPath(sid)); } catch { /* ya no está */ }
  if (w.notified) withSharedLock(() => dropFromShared(sid));
  return true;
}

/** Las esperas de más de 12 horas salen con `stale`. */
function sweepStale() {
  let names = [];
  try { names = fs.readdirSync(dirs().waits).filter((n) => n.endsWith('.json')); } catch { return; }
  for (const n of names) {
    const w = readJson(path.join(dirs().waits, n));
    if (!w || !w.session) continue;
    const t = Date.parse(w.openedAt);
    if (Number.isFinite(t) && Date.now() - t > STALE_MS) closeWait(w.session, 'stale');
  }
}

function timerSpawnOptions({ env = process.env } = {}) {
  // como `detach` de scripts/hooks/harness-startup.js: sin windowsHide, en Windows cada lanzamiento abre una ventana
  return { detached: true, stdio: 'ignore', env, windowsHide: true };
}

/**
 * De qué es la espera y qué línea lleva: `{ kind, line }`. Al cerrar el turno (`stop` o `peer`), si la sesión anotó qué
 * espera (`marker.js doing --waiting-for`), es una espera de turno (`turn`): espera a otra sesión, no a la persona, y su
 * nota gana también sobre la razón del freno del cierre. Si no, la razón del freno, si escaló, o la línea de siempre.
 */
function waitOf({ sid, marker, last, home: h }) {
  if (last.kind === 'stop' || last.kind === 'peer') {
    // el mismo lector que las podas, con su tope de 24 h: una nota de espera olvidada no apaga el aviso al dueño
    let turn = null;
    try { turn = require(path.join(SKILL_LIB, 'story-gate-io.js')).waitingTurn(stateDirOf(h || home()), sid); } catch (e) {
      // sin el lector, la espera sigue como siempre (al dueño a los 30 min), y queda en el registro
      turn = null;
      try { logLine({ session: sid, event: 'turn-wait-unreadable', reason: String((e && e.message) || e).slice(0, 200) }); } catch { /* sin registro */ }
    }
    if (turn) return { kind: 'turn', line: `espera ${turn.waitingFor.replace(/\s+/g, ' ')}` };
  }
  const line = marker && marker.needs_human && marker.escalation_reason ? String(marker.escalation_reason) : last.line;
  return { kind: last.kind, line };
}

/** El plazo del dueño según la espera: la de otra sesión (un mensaje o un turno) tiene el suyo, más largo. */
function ownerDeadlineFor(kind, opts = {}) {
  return kind === 'peer' || kind === 'turn' ? peerOwnerThresholdMs(opts) : ownerThresholdMs(opts);
}

/** Abre (o reemplaza) la espera de la sesión y lanza su proceso del plazo. */
function openWait(sid, tp, kindIn, waiting) {
  const marker = readMarker(sid);
  if (!marker || !marker.storyId) return;
  const step = currentStep(marker);
  if (!step) return;
  sweepStale();
  if (readWait(sid)) closeWait(sid, 'kept-working');   // un cierre nuevo de la misma sesión: el agente siguió
  if (step.unknown) logLine({ session: sid, event: 'unknown-step', step: step.id });
  const plazo = thresholdMs({});
  if (plazo.problem) logLine({ session: sid, event: 'config-problem', problem: plazo.problem });   // usa 5 min, y lo dice
  const { kind, line: linea } = waitOf({ sid, marker, last: { kind: kindIn, line: waiting } });
  const { records, prompts } = countRecords(tp);
  const wait = {
    session: sid, story: String(marker.storyId), step: step.id, stepName: step.name, kind, waiting: String(linea || '').slice(0, 2000),
    openedAt: new Date().toISOString(), records, prompts, transcript: tp || null, pid: null, notified: false,
  };
  writeJsonAtomic(waitPath(sid), wait);
  const child = spawn(process.execPath, [__filename, '--timer', sid, wait.openedAt], { windowsHide: true, ...timerSpawnOptions({}) });
  child.unref();
  writeJsonAtomic(waitPath(sid), { ...wait, pid: child.pid });
}

/**
 * Por dónde avisa esta máquina: `{ ok, channels, mail, chat }`. Los canales que eligió la organización en el perfil; sin
 * la lista, Telegram si está prendido en la máquina (lo de siempre). `ok: false` es una configuración que no se lee.
 */
function channels() {
  const N = require(NOTIFY);
  const s = N.canalesDeLaSesion({ env: process.env, home: home() });
  if (s.problema) return { ok: false, channels: [] };
  if (s.origen === 'antes') {
    const tg = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js')).integracionParaHook('telegram', { env: process.env, home: home() });
    if (!tg.ok) return { ok: false, channels: [] };
    if (!tg.prendida) return { ok: true, channels: [] };
  }
  return { ok: true, channels: s.canales, mail: s.mail, chat: s.chat };
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** La espera, si sigue igual a los `elapsedMs` de abierta; si no, la cierra con lo que pasó y devuelve null. */
function stillWaiting(sid, openedAt, elapsedMs) {
  const w = readWait(sid);
  if (!w || w.openedAt !== openedAt) return null;     // ya se cerró o la reemplazó otra
  const now = countRecords(w.transcript);
  if (now.prompts > w.prompts) { closeWait(sid, 'answered'); return null; }
  if (now.records > w.records) { closeWait(sid, 'kept-working'); return null; }
  let mtime = 0;
  try { mtime = fs.statSync(w.transcript).mtimeMs; } catch { mtime = 0; }
  if (!mtime || Date.now() - mtime > elapsedMs + ALIVE_MARGIN_MS) { closeWait(sid, 'session-ended'); return null; }
  if (backgroundPending(w.transcript)) { closeWait(sid, 'kept-working', { reason: 'background-task' }); return null; }
  return w;
}

/** La coordinadora designada y viva que recibe primero la espera de otra sesión, o null (scripts/tools/coordination.js). */
function coordinatorFor(sid) {
  try { return require(path.join(ROOT, 'scripts', 'tools', 'coordination.js')).liveCoordinator({}, sid); } catch { return null; }
}

/**
 * Las esperas que le tocan a la coordinadora y todavía no vio: una línea por espera (qué sesión, qué espera, desde qué
 * hora y cuándo pasa al dueño). Cada una sale una sola vez: queda marcada como vista.
 */
function coordinatorLines({ home: h, coordinatorSid } = {}) {
  const d = dirs(h);
  let names = [];
  try { names = fs.readdirSync(d.waits).filter((n) => n.endsWith('.json')); } catch { return []; }
  const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
  // con coordinadora confirmada, un permiso se lo avisa al instante `coordination.js owner-wait`: acá saldría dos veces
  let confirmed = null;
  try { confirmed = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js')).coordinadoraConfirmada(h || home()); } catch { confirmed = null; }
  const out = [];
  for (const n of names) {
    const p = path.join(d.waits, n);
    const w = readJson(p);
    if (!w || !coordinatorSid || w.coordinatorSid !== coordinatorSid || w.coordinatorShownAt || w.notified) continue;
    if (w.kind === 'permission' && confirmed) continue;
    out.push(`Espera: ${w.waitingName || w.session} espera ${oneLine(w.waiting, botToken) || 'una respuesta'} (la ${w.story}, ${stepLabel(w.step).name}) desde las ${clock(w.openedAt)}; si sigue a las ${clock(w.ownerAt)}, el aviso va al dueño.`);
    try { writeJsonAtomic(p, { ...w, coordinatorShownAt: new Date().toISOString() }); } catch { /* sale de nuevo en el turno siguiente */ }
  }
  return out;
}
const clock = (iso) => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? '?' : `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };

/**
 * El proceso del plazo: duerme, mira si la espera sigue igual y, si corresponde, avisa. Con una coordinadora designada y
 * viva (y que no sea la sesión que espera), al primer plazo la espera le llega a ella y al dueño recién a su plazo,
 * si sigue sin resolver. Sin coordinadora, al dueño al primer plazo.
 */
function timer(sid, openedAt) {
  const { ms } = thresholdMs({});
  sleepMs(ms);
  let w = stillWaiting(sid, openedAt, ms);
  if (!w) return;
  const coord = coordinatorFor(sid);
  if (coord) {
    const owner = ownerDeadlineFor(w.kind);
    if (owner.problem) logLine({ session: sid, event: 'config-problem', problem: owner.problem });   // usa el de fábrica, y lo dice
    const opened = Date.parse(openedAt);
    const coordinatorAt = new Date().toISOString();
    const cur = readWait(sid);
    if (!cur || cur.openedAt !== openedAt) return;
    writeJsonAtomic(waitPath(sid), {
      ...cur, coordinator: coord.name, coordinatorSid: coord.sid, waitingName: coord.waitingName, coordinatorAt,
      ownerAt: new Date((Number.isFinite(opened) ? opened : Date.now()) + owner.ms).toISOString(),
    });
    logLine({ session: sid, story: w.story, step: w.stepName, event: 'coordinator-notified', coordinator: coord.name, coordinatorAt });
    const left = (Number.isFinite(opened) ? opened : Date.now()) + owner.ms - Date.now();
    if (left > 0) sleepMs(left);
    w = stillWaiting(sid, openedAt, Math.max(ms, owner.ms));
    if (!w) return;
  }

  const via = channels();
  if (!via.ok) { closeWait(sid, 'config-error'); return; }
  if (!via.channels.length) { closeWait(sid, 'no-channel'); return; }
  const N = require(NOTIFY);
  const send = { lado: 'sesion', mail: via.mail, chat: via.chat };
  const botToken = process.env.TELEGRAM_BOT_TOKEN || '';

  const why = (motivos) => oneLine(motivos.join(' · ') || 'sin motivo', botToken);
  let after = null;   // lo que hay que cerrar, fuera del candado (closeWait también lo toma)
  withSharedLock(() => {
    const shared = readShared();
    const others = shared.sessions.filter((s) => s !== sid).map((s) => readWait(s)).filter((x) => x && x.notified);
    const entries = [...others, w].map((x) => ({ story: x.story, step: x.step, waiting: x.waiting }));
    const text = buildMessage(entries, { botToken });

    // el ensayo de cada canal: los que no pueden mandar (sin bot, sin credencial) no se intentan
    const dry = via.channels.map((canal) => ({ canal, e: N.ensayo({ canal, texto: text, ...send }) }));
    const ready = dry.filter((x) => x.e.codigo === 0).map((x) => x.canal);
    if (!ready.length) { after = ['no-channel', { reason: why(dry.map((x) => `${x.canal}: ${x.e.error}`)) }]; return; }
    const pre = readWait(sid);
    if (pre && pre.openedAt === openedAt) writeJsonAtomic(waitPath(sid), { ...pre, sending: true });   // que nadie lo corte mandando
    // un intento por canal: este aviso no reintenta (la espera puede cerrarse mientras tanto)
    const real = N.avisar({ canales: ready, texto: text, ...send, reintentar: false });
    const failed = real.resultados.filter((x) => !x.entregado).map((x) => `${x.canal}: ${x.motivo}`);
    if (!real.resultados.some((x) => x.entregado)) {
      const cur0 = readWait(sid);
      if (cur0 && cur0.openedAt === openedAt) writeJsonAtomic(waitPath(sid), { ...cur0, sending: false });
      after = ['failed', { reason: why(failed) }];
      return;
    }
    if (failed.length) logLine({ session: sid, event: 'channel-failed', reason: why(failed) });
    const tgResult = real.resultados.find((x) => x.canal === 'telegram' && x.entregado) || null;
    const notifiedAt = new Date().toISOString();
    try { afterSend(); } catch (e) {
      // el aviso salió: que quede anotado aunque lo que sigue falle
      try { logLine({ session: sid, story: w.story, step: w.stepName, event: 'post-send-error', notifiedAt, reason: oneLine(String((e && e.message) || e), botToken) }); } catch { /* sin registro */ }
    }
    return;
    function afterSend() {
    // sólo Telegram edita: el aviso anterior se reescribe para que no queden dos con las mismas esperas
    const messageId = tgResult && tgResult.message_id !== null ? String(tgResult.message_id) : '';
    if (tgResult && !/^\d+$/.test(messageId)) logLine({ session: sid, event: 'message-id-unknown' });

    if (tgResult && shared.messageId && others.length) {
      const ed = N.entregar({ canal: 'telegram', texto: '⏳ Esperas actualizadas: ver el mensaje siguiente.', editarId: String(shared.messageId), ...send, reintentar: false, nuevoSiNoEdita: false });
      if (!ed.entregado) logLine({ session: sid, event: 'edit-failed', reason: why([ed.motivo]) });
    }
    writeJsonAtomic(dirs().shared, { messageId: /^\d+$/.test(messageId) ? Number(messageId) : null, sessions: [...others.map((x) => x.session), sid] });
    const cur = readWait(sid);
    // el proceso del plazo termina acá: su pid ya no se guarda (otro proceso puede reusarlo)
    if (cur && cur.openedAt === openedAt) writeJsonAtomic(waitPath(sid), { ...cur, notified: true, notifiedAt, pid: null, sending: false });
    else logLine({ session: sid, story: w.story, step: w.stepName, event: 'notified-after-close', notifiedAt });
    }
  });
  if (after) closeWait(sid, ...after);
}

// ── las entradas ─────────────────────────────────────────────────────────────────────────────────────────────────
function questionLine(toolName, input = {}) {
  if (toolName === 'AskUserQuestion') {
    const q = Array.isArray(input.questions) && input.questions[0];
    return (q && q.question) || 'una pregunta de opciones';
  }
  if (toolName === 'ExitPlanMode') return `aprobar el plan${usefulLines(input.plan)[0] ? `: ${usefulLines(input.plan)[0]}` : ''}`;
  return input.question || input.prompt || input.message || input.text || 'una pregunta por voz';
}

function handle(d) {
  const sid = d.session_id;
  if (!sid) return;
  const ev = d.hook_event_name;
  const tp = d.transcript_path;
  if (ev === 'Stop') {
    const peer = peerWait(tp);
    return peer ? openWait(sid, tp, 'peer', peer.line) : openWait(sid, tp, 'stop', lastAgentLine(tp));
  }
  if (ev === 'PreToolUse' && WAIT_TOOLS.has(d.tool_name)) return openWait(sid, tp, 'question', questionLine(d.tool_name, d.tool_input || {}));
  if (ev === 'Notification') {
    if (d.notification_type && d.notification_type !== 'permission_prompt') return;
    const m = /permission to use ([\w.:-]+)/i.exec(String(d.message || ''));
    return openWait(sid, tp, 'permission', `permiso para ${m ? m[1] : 'una herramienta'}`);
  }
  if (ev === 'UserPromptSubmit') return closeWait(sid, 'answered');
  if (ev === 'PostToolUse' && WAIT_TOOLS.has(d.tool_name)) return closeWait(sid, 'answered');
  if (ev === 'SessionEnd') return closeWait(sid, 'session-ended');
}

/**
 * La pregunta a la persona con «Hallazgos» abierto es el arranque de su espera, y su respuesta el fin: se anotan en el
 * marcador de la ejecución, con o sin Telegram. Es una medición del tiempo de la ejecución, no un aviso; el cartel lee
 * el fin para dejar de decir «te espera».
 */
function noteFindingsWait(sid, which = 'noteFindingsWait') {
  const m = readMarker(sid);
  if (!m) return false;
  let steps;
  // sin la tabla, o sin poder escribir el marcador, la espera queda sin medir: se dice en el registro, sin frenar
  try { steps = require(path.join(SKILL_LIB, 'steps.js')); } catch (e) {
    try { logLine({ session: sid, event: 'findings-wait-not-noted', reason: `lib/steps.js no carga (${e.code || e.name || 'error'})` }); } catch { /* sin registro tampoco */ }
    return false;
  }
  if (!steps[which](m, new Date().toISOString())) return false;
  const file = path.join(dirs().active, `${safeSid(sid)}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(m, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    try { logLine({ session: sid, event: 'findings-wait-not-noted', reason: `no pude escribir el marcador (${e.code || 'error'})` }); } catch { /* sin registro tampoco */ }
    return false;
  }
  return true;
}

module.exports = { WAIT_TOOLS, SECRET_SHAPES, redact, oneLine, waitOf, ownerDeadlineFor, stepLabel, currentStep, buildMessage, thresholdMs, ownerThresholdMs, peerOwnerThresholdMs, peerWait, coordinatorLines, noticeEnabled, orgWaitNotice, timerSpawnOptions, countRecords, isGenuineUserPrompt, backgroundPending, noteFindingsWait, withSharedLock };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    let d = null;
    if (args[0] !== '--timer') {
      let payload = '';
      try { payload = fs.readFileSync(0, 'utf8'); } catch { process.exit(0); }
      d = JSON.parse(payload || '{}');
      if (d.hook_event_name === 'PreToolUse' && WAIT_TOOLS.has(d.tool_name) && d.session_id) {
        try { noteFindingsWait(d.session_id); } catch { /* la medición no frena la pregunta */ }
      }
      const answer = d.hook_event_name === 'UserPromptSubmit' || (d.hook_event_name === 'PostToolUse' && WAIT_TOOLS.has(d.tool_name));
      if (answer && d.session_id) {
        try { noteFindingsWait(d.session_id, 'noteFindingsAnswer'); } catch { /* la medición no frena la respuesta */ }
      }
    }
    if (process.env.TYCON_WAIT_NOTICE === '0') process.exit(0);
    // la organización lo puede apagar desde el sitio (`wait_notice.enabled: false`); la variable de la máquina gana
    const enabled = noticeEnabled({});
    if (!enabled.on) process.exit(0);
    // sin ningún canal por donde avisar, nada: ni archivos ni procesos
    const tg = channels();
    if (args[0] === '--timer') {
      timer(args[1], args[2]);
    } else {
      if (!tg.ok) { if (d.hook_event_name === 'Stop' && readMarker(d.session_id)) logLine({ session: d.session_id, result: 'config-error' }); process.exit(0); }
      if (!tg.channels.length) process.exit(0);
      handle(d);
    }
  } catch { /* fail-open: nunca rompe un cierre ni una pregunta */ }
  process.exit(0);
}
