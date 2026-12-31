#!/usr/bin/env node
/**
 * turn-meter.js — mide el turno que cierra y lo cobra en el siguiente. Va en dos eventos:
 *
 *   · `Stop`: hace las tres medidas de METERS, anota cada una en su registro y, si algo se pasó, deja el veredicto
 *     pendiente. Nunca frena el cierre: frenar obligaría a un segundo mensaje después del que la persona ya leyó.
 *   · `UserPromptSubmit`: dice lo pendiente una sola vez (lo borra al leerlo) y, si hace falta, que la sesión anote a qué
 *     hora termina (scripts/lib/hour-notice.js).
 *
 * Las tres medidas, cada una con su carpeta en la de los registros sueltos (scripts/lib/loose-logs.js):
 *   · style (`response-style/`): el largo del mensaje final y si salió en otro idioma que el esperado.
 *   · blocking (`blocking-meter/`): la herramienta que más tiempo dejó esperando a la persona, y sus mensajes encolados.
 *   · reads (`lectura-grande/`): cuánto se trajo de un solo archivo sin pedir un rango. Anota y no avisa, a propósito:
 *     empujar a leer por rango hace que los revisores encuentren menos (medido con el banco de revisores).
 *
 * Una medida que falla no corta a las otras, y ninguna falla sale distinto de 0.
 *
 * A mano:  node turn-meter.js --report [style|blocking|reads] [--all]    el cumplimiento; --all, turno por turno
 *
 * Se apaga cada una por separado: TYCON_RESPONSE_METER=0, TYCON_BLOCKING_METER=0 y TYCON_READ_METER=0 en la máquina, o
 * `switches.response_meter` y `switches.blocking_meter` en "off" en el perfil (la variable gana).
 * Topes: TYCON_RESPONSE_MAX_PROSE_CHARS (sin ella, `response.max_chars` de la configuración, y 1300 si no se puede leer) ·
 * TYCON_RESPONSE_MAX_LINES (15) · TYCON_RESPONSE_MAX_HEADERS (1) · TYCON_RESPONSE_MAX_SENTENCE_WORDS (35) ·
 * TYCON_BLOCKING_MAX_MS (120000) · TYCON_READ_MAX_CHARS (8000).
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

// null en un árbol sin tycon-home.js: no se sabe dónde anotar, y no se mide
const LOOSE_DIR = (() => { try { return require('../lib/loose-logs.js').looseLogsDir(); } catch { return null; } })();

const MAX_LINES = Number(process.env.TYCON_RESPONSE_MAX_LINES || 15);
const MAX_HEADERS = Number(process.env.TYCON_RESPONSE_MAX_HEADERS || 1);
// se le pide ~20 al que escribe y se cobra desde 35: con 25, uno de cada dos mensajes tendría aviso
const MAX_SENTENCE_WORDS = Number(process.env.TYCON_RESPONSE_MAX_SENTENCE_WORDS || 35);
const MAX_MS = Number(process.env.TYCON_BLOCKING_MAX_MS || 120000);
const LONG_MS = 60000;
// lo que vale, como mucho, la elección de un modo: la de una tarea que espera sesión
const MODE_LIST_MS = 12 * 3600000;
// su demora es la de la persona, y no se pueden mandar de fondo
const WAITS_ON_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode', 'mcp__spokenly__ask_user_dictation']);

// el corte separa las lecturas enteras (mediana 11.567 caracteres) de las acotadas (747), medido sobre sesiones reales
const maxReadChars = () => Number(process.env.TYCON_READ_MAX_CHARS || 8000);

const attempt = (fn) => { try { return fn(); } catch { return null; } };
const PIPELINE = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts');
const harnessState = () => require(path.join(PIPELINE, 'lib', 'state-dir.js')).stateDir(os.homedir());
const warn = (text) => process.stderr.write(`${text}\n`);

// Sin lector, o con la configuración rota, la medida sigue encendida: una clave que no se puede leer no la apaga.
function switchedOn(name) {
  try { return require('../lib/tycon-config.js').switchOn(name, { warn }); } catch { return true; }
}

// ── la conversación ──
const parseLines = (raw) => String(raw).split(/\r?\n/).filter(Boolean).map((l) => attempt(() => JSON.parse(l))).filter(Boolean);
const textOf = (blocks, glue) => blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join(glue);

/** ¿Lo escribió la persona? Ni el resultado de una herramienta ni un registro sintético. */
function isPersonPrompt(rec) {
  const msg = rec.message || rec;
  if ((msg.role || rec.role || rec.type) !== 'user' || rec.isMeta === true) return false;
  if (typeof msg.content === 'string') return msg.content.trim().length > 0;
  if (!Array.isArray(msg.content) || msg.content.some((b) => b && b.type === 'tool_result')) return false;
  return textOf(msg.content, '').trim().length > 0;
}

/**
 * Las llamadas a herramientas del turno, cada una con su resultado, y cuántos mensajes de la persona quedaron encolados.
 * `lines` son los registros desde el cierre anterior: el primer mensaje de la persona abrió el turno, y cualquier otro
 * llegó durante la espera. No se distinguen por contenido, sólo por posición. Sin ninguno, null.
 */
function turnCalls(lines) {
  const start = lines.findIndex(isPersonPrompt);
  if (start === -1) return null;
  const open = new Map();
  const calls = [];
  let queued = 0;
  for (const rec of lines.slice(start + 1)) {
    if (isPersonPrompt(rec)) { queued++; continue; }
    const msg = rec.message || rec;
    if (!Array.isArray(msg.content)) continue;
    const at = Date.parse(rec.timestamp || rec.ts || msg.timestamp);
    const fromAgent = (msg.role || rec.role || rec.type) === 'assistant';
    for (const b of msg.content) {
      if (fromAgent && b && b.type === 'tool_use') open.set(b.id, { name: b.name, input: b.input || {}, at });
      if (fromAgent || !b || b.type !== 'tool_result' || !open.has(b.tool_use_id)) continue;
      const use = open.get(b.tool_use_id);
      open.delete(b.tool_use_id);
      const output = Array.isArray(b.content) ? b.content.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('') : b.content;
      calls.push({ name: use.name, input: use.input, ms: at - use.at, chars: typeof output === 'string' ? output.length : null });
    }
  }
  return { calls, queued };
}

// ── style: el mensaje final ──
/** El tope de prosa y el idioma esperado. Con la configuración rota se mide con el tope de siempre, y se dice. */
function styleLimits() {
  const own = process.env.TYCON_RESPONSE_MAX_PROSE_CHARS;
  const used = own ? `el tope de TYCON_RESPONSE_MAX_PROSE_CHARS, ${own}` : 'el tope de siempre, 1300';
  let answer = {};
  try {
    const C = require('../lib/tycon-config.js');
    const r = C.sinAnotar(() => C.leerParaHook());
    if (r.ok) answer = C.respuesta(r.config);
    else warn(`⚠️ tycon: la configuración del arnés está rota (node scripts/lib/tycon-config.js validate dice qué): el medidor de estilo usa ${used}, hasta que se arregle`);
  } catch (e) {
    warn(`⚠️ tycon: el medidor de estilo no pudo leer la configuración (${(e && e.message) || e}): usa ${used}`);
  }
  return { maxChars: Number(own || answer.max_chars || 1300), language: answer.language || 'auto' };
}

/** Las oraciones de una línea, con sus palabras. El código en línea y los enlaces cuentan como lo que ve el lector. */
function sentencesOf(line) {
  const clean = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^([-*+]|\d+[.)])\s+/, '')
    .replace(/`[^`]*`/g, 'X')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'X')
    .replace(/\*\*/g, '');
  return clean.split(/(?<=[.!?:;])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"(])/)
    .map((text) => ({ text: text.trim(), words: (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-./]*/gu) || []).length }))
    .filter((x) => x.words > 0);
}

/**
 * La prosa del mensaje. El código y las tablas no cuentan: un guion que la persona pidió no es verbosidad. Se cobra por
 * caracteres y no por líneas porque un párrafo sin cortes es una línea y muchos renglones en pantalla.
 */
function proseOf(text) {
  const m = { prose: 0, proseChars: 0, wrapped: 0, headers: 0, fenced: 0, table: 0, longest: { words: 0, text: '' } };
  let inFence = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const fence = /^(```|~~~)/.test(line);
    if (fence) inFence = !inFence;
    if (fence || inFence) { m.fenced++; continue; }
    if (!line) continue;
    if (/^\|.*\|$/.test(line)) { m.table++; continue; }
    if (/^#{2,6}\s/.test(line)) m.headers++;
    m.prose++;
    m.proseChars += line.length;
    for (const x of sentencesOf(line)) if (x.words > m.longest.words) m.longest = x;
  }
  m.wrapped = Math.ceil(m.proseChars / 100);   // renglones en una terminal de unas 100 columnas
  return m;
}

/** El mensaje final: el que trae el evento, o el último texto del asistente en la conversación. */
function finalMessage(event, transcript) {
  const said = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? textOf(v, '\n') : '');
  for (const key of ['last_assistant_message', 'lastAssistantMessage', 'final_message']) {
    if (said(event[key]).trim()) return { text: said(event[key]), source: 'event' };
  }
  for (const rec of (transcript() || []).slice().reverse()) {
    const msg = rec.message || rec;
    if ((msg.role || rec.role || rec.type) === 'assistant' && said(msg.content).trim()) return { text: said(msg.content), source: 'transcript' };
  }
  return { text: null, source: 'none' };
}

/**
 * El mensaje sin los renglones de las listas de modos de trabajo que el arnés guardó para esta sesión en las últimas 12
 * horas: el agente las escribe porque el arnés se lo pide («Ver los demás», scripts/lib/work-mode-choice.js). Sale sólo el
 * renglón igual a uno guardado; una lista que no se puede leer no saca nada.
 */
function withoutModeLists(text, sessionId) {
  const dir = path.join(harnessState(), 'work-mode-choices', 'lists');
  const listed = new Set();
  const read = (file) => {
    if (Date.now() - fs.statSync(file).mtimeMs > MODE_LIST_MS) return;
    const { pregunta, texto } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (require('../lib/owner-approvals.js').selloDeModo(pregunta).sesion !== sessionId) return;
    for (const line of texto.split('\n')) if (line.trim()) listed.add(line.trim());
  };
  for (const name of fs.readdirSync(dir)) attempt(() => read(path.join(dir, name)));
  return text.split('\n').filter((line) => !listed.has(line.trim())).join('\n');
}

/** En qué se pasó la prosa medida, una frase por tope. */
function excessOf(m, maxChars) {
  const sentence = m.longest.text.length > 200 ? `${m.longest.text.slice(0, 200)}…` : m.longest.text;
  const reasons = [];
  if (m.proseChars > maxChars) reasons.push(`${m.proseChars} caracteres de prosa ≈ ${m.wrapped} renglones en pantalla (tope ${maxChars} ≈ ${Math.ceil(maxChars / 100)})`);
  if (m.prose > MAX_LINES) reasons.push(`${m.prose} líneas de prosa (tope ${MAX_LINES})`);
  if (m.headers > MAX_HEADERS) reasons.push(`${m.headers} títulos de sección (tope ${MAX_HEADERS})`);
  if (m.longest.words > MAX_SENTENCE_WORDS) reasons.push(`una oración de ${m.longest.words} palabras (tope ${MAX_SENTENCE_WORDS}; objetivo ~20): «${sentence}»`);
  return reasons;
}

function measureStyle({ event, at, transcript, prepare }) {
  const { maxChars, language } = styleLimits();
  const { text, source } = finalMessage(event, transcript);
  const dir = prepare({ textSource: source }, 'long');
  if (!text) return null;

  let m = proseOf(text);
  // la carpeta de las listas se lee sólo si el mensaje se pasó: esto corre en cada cierre
  if (excessOf(m, maxChars).length) m = proseOf(attempt(() => withoutModeLists(text, sessionOf(event))) ?? text);
  const reasons = excessOf(m, maxChars);
  const over = reasons.length > 0;
  const idioma = attempt(() => require('../lib/message-language.js').idiomaCambiado(text, language, event.transcript_path || event.transcriptPath));
  // el texto largo queda archivado: el aviso da la ruta en vez de pedir que se escriba de nuevo
  const savedTo = !over ? null : attempt(() => {
    const file = path.join(dir, 'long', `${at.replace(/[:.]/g, '-')}.md`);
    fs.writeFileSync(file, text);
    return file;
  });

  const size = { prose: m.prose, proseChars: m.proseChars, wrapped: m.wrapped, headers: m.headers };
  return {
    pending: (over || idioma) && {
      ...size, longestSentence: m.longest.words, reasons, maxLines: MAX_LINES, maxHeaders: MAX_HEADERS,
      maxProseChars: maxChars, maxSentenceWords: MAX_SENTENCE_WORDS, savedTo, idioma,
    },
    log: { source, ...size, fenced: m.fenced, table: m.table, chars: text.length, longestSentence: m.longest.words, over, reasons, savedTo, idioma },
  };
}

/** El aviso del idioma, en el idioma que se espera. */
function languageNotice(idioma) {
  if (!idioma) return null;
  // sin la biblioteca se pierde sólo este aviso: el del largo sale igual
  const names = attempt(() => require('../lib/message-language.js').NOMBRES);
  const cameOut = names && names[idioma.esperado] && names[idioma.esperado][idioma.salio];
  if (!cameOut) return null;
  const byPerson = idioma.origen === 'persona';
  if (idioma.esperado === 'en') {
    return `response language — your final message of the previous turn came out in ${cameOut}, but ${byPerson ? 'the person writes in English' : 'the configuration asks for English (response.language: en)'}. Answer in English from this turn on; commands, code and names stay as they are.`;
  }
  return `idioma de la respuesta — tu mensaje final del turno anterior salió en ${cameOut}, y ${byPerson ? 'la persona escribe en castellano' : 'la configuración pide castellano (response.language: es)'}. Desde este turno contestá en castellano; los comandos, el código y los nombres quedan como son.`;
}

function styleNotice(p) {
  const language = languageNotice(p.idioma);
  if (!Array.isArray(p.reasons) || !p.reasons.length) return language;
  const max = p.maxProseChars || 1300;
  return `${language ? `${language}\n\n` : ''}estilo de respuesta — tu mensaje final del turno anterior se pasó de largo: ${p.reasons.join(' · ')}.

La regla es el bloque «REGLA ESTILO DE RESPUESTA» de tus instrucciones, con el estilo que eligió tu organización. El tope medido es ${max} caracteres de prosa (≈ ${Math.ceil(max / 100)} renglones en pantalla) y ${p.maxHeaders} título(s) de sección — las tablas y los bloques de código NO cuentan (un artefacto que el user pidió no es verbosidad). 🔴 Ojo: se mide por CARACTERES, no por líneas — un párrafo largo sin cortes es 1 línea pero muchos renglones para el lector, así que "pocos párrafos" no equivale a "corto". Cada oración: ~20 palabras y una sola idea; el medidor cobra la que pasa de ${p.maxSentenceWords || 35}.
${p.savedTo ? `\nEl texto completo quedó guardado en ${p.savedTo} — si algo de eso hace falta, citá la ruta en vez de volver a pegarlo.\n` : ''}
En este turno aplicá ese bloque tal como está.

Excepciones legítimas (no fuerces el recorte si aplica alguna): algo bloqueante o roto donde el error crudo es necesario para actuar · una decisión del user donde el detalle es el insumo · un mensaje de commit o artefacto que tiene que leer entero para aprobar · el user pidió el detalle explícitamente.

Esto es una medición automática, no un reto del user — no le pidas perdón ni lo comentes en la respuesta salvo que él lo saque.`;
}

function reportStyle(rows, { ok, pct, all }) {
  const { maxChars } = styleLimits();
  const size = (r) => (r.proseChars != null ? r.proseChars : r.prose * 80);
  const lines = (n) => Math.ceil(n / 100);
  const median = rows.map(size).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const withSentence = rows.filter((r) => r.longestSentence != null);
  const long = withSentence.filter((r) => r.longestSentence > MAX_SENTENCE_WORDS).length;
  const worst = worstBy(rows, size);
  console.log(`Mensajes finales medidos: ${rows.length}`);
  console.log(`Dentro de los topes (${maxChars} caracteres de prosa ≈ ${lines(maxChars)} renglones; oraciones de hasta ${MAX_SENTENCE_WORDS} palabras): ${ok} (${pct}%)`);
  console.log(`Pasados de largo: ${rows.length - ok}`);
  console.log(`Mediana: ${median} caracteres de prosa (≈ ${lines(median)} renglones)`);
  if (withSentence.length) console.log(`Con alguna oración de más de ${MAX_SENTENCE_WORDS} palabras: ${long} de ${withSentence.length} (${Math.round(100 * long / withSentence.length)}%)`);
  console.log(`El más largo: ${size(worst)} caracteres ≈ ${lines(size(worst))} renglones — ${worst.at}${worst.savedTo ? ` → ${worst.savedTo}` : ''}`);
  if (!all) return;
  console.log('\nDetalle:');
  for (const r of rows) console.log(`  ${r.at}  prosaChars=${String(size(r)).padStart(5)} (≈${String(lines(size(r))).padStart(2)} rengl.)  líneas=${String(r.prose).padStart(3)}  títulos=${r.headers}  ${r.over ? `✗ ${r.reasons.join('; ')}` : '✓'}`);
}

// ── blocking: la espera más larga ──
const duration = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} min` : `${Math.round(ms / 1000)}s`);

function measureBlocking({ turn }) {
  const spans = turn.calls.filter((c) => Number.isFinite(c.ms) && c.input.run_in_background !== true && c.name !== 'Workflow' && !WAITS_ON_PERSON.has(c.name));
  if (!spans.length) return null;
  const worst = worstBy(spans, (c) => c.ms);
  const over = worst.ms > MAX_MS;
  const reasons = !over ? [] : [`una tool call bloqueante de ${duration(worst.ms)} (${worst.name}; tope ${duration(MAX_MS)})`];
  if (over && turn.queued > 0) reasons.push(`${turn.queued} mensaje(s) del dev quedaron encolados durante la espera`);
  const longCalls = spans.filter((c) => c.ms >= LONG_MS).length;
  return {
    pending: over && { worstMs: worst.ms, worstTool: worst.name, longCalls, userMsgs: turn.queued, maxMs: MAX_MS, reasons },
    log: { worstMs: worst.ms, worstTool: worst.name, calls: spans.length, longCalls, userMsgs: turn.queued, over, reasons },
  };
}

function blockingNotice(p) {
  const queued = p.userMsgs > 0
    ? `\n🔴 Y lo que más duele: ${p.userMsgs} mensaje(s) del dev quedaron ESPERANDO durante esa llamada — al retomar tras una espera, contestarle es LO PRIMERO, antes de encadenar el paso siguiente.\n`
    : '\n';
  return `ejecución en segundo plano — el turno anterior quedó bloqueado ${duration(p.worstMs)} en una sola tool call (${p.worstTool}; tope ${duration(p.maxMs)}).
${queued}
La regla es la del bloque «REGLA EJECUCIÓN EN SEGUNDO PLANO» de tus instrucciones; aplicala en este turno.

Excepciones legítimas (no fuerces el fondo si aplica alguna): un gate mecánico que exige el exit code real en el paso siguiente (run-check/test-gate) · una espera deliberada única sobre trabajo ya de fondo (TaskOutput del cierre) cuando no queda nada más que hacer.

Esto es una medición automática, no un reto del user — no lo comentes en la respuesta salvo que él lo saque. Simplemente lanzá de fondo lo que sea largo.`;
}

function reportBlocking(rows, { ok, pct, all }) {
  const worst = worstBy(rows, (r) => r.worstMs || 0);
  console.log(`Turnos medidos (con tools): ${rows.length}`);
  console.log(`Dentro del tope (${duration(MAX_MS)} de bloqueo máximo): ${ok} (${pct}%)`);
  console.log(`Pasados: ${rows.length - ok} · con mensajes del dev encolados: ${rows.filter((r) => r.over && r.userMsgs > 0).length}`);
  if (worst.worstMs) console.log(`El peor: ${duration(worst.worstMs)} en ${worst.worstTool} — ${worst.at}`);
  if (all) for (const r of rows) console.log(`  ${r.at}  peor=${duration(r.worstMs || 0).padStart(7)} (${r.worstTool || '—'})  llamadas≥1min=${r.longCalls}  msgsEncolados=${r.userMsgs}  ${r.over ? '✗' : '✓'}`);
}

// ── reads: lo que se trajo de un solo archivo ──
const WHOLE_READER = /(^|[\s(])(cat|bat|nl)\s/;
const BOUNDED_READER = /(^|[\s(;])(sed\s+-n|head|tail|grep|rg|ag|awk|wc|jq|cut|sort|uniq|diff|python3?|node|perl)(\s|$)/;
// sin el comentario del final ni la salida de error redirigida: ninguno cambia lo que volvió
const bareCommand = (cmd) => cmd.split(/\s+#/)[0].replace(/\s2>>?\s*\S+/g, '');

/**
 * El archivo que un comando de terminal se trajo entero, o null. Sólo cobra lo inequívoco: un `cat`, `bat` o `nl` suelto
 * con un argumento. Ante cualquier composición (tubería, encadenado, redirección, comillas, varias líneas) devuelve null:
 * entender comandos con patrones falla, y un medidor que acusa en falso pierde su autoridad. Tampoco cobra el que lleva
 * escrito `lectura-entera-ok: <razón>`: la razón queda en la conversación.
 */
function wholeFileOfCommand(cmd) {
  const text = String(cmd || '');
  if (/lectura-entera-ok\s*:/i.test(text) || text.includes('\n')) return null;
  const bare = bareCommand(text);
  if (/[|&;<>`$()'"]/.test(bare)) return null;
  const [program = '', ...args] = bare.trim().split(/\s+/);
  if (!/^(cat|bat|nl)$/.test(program.replace(/^\\/, '').split('/').pop())) return null;
  const files = args.filter((x) => !x.startsWith('-'));
  return files.length === 1 ? files[0] : null;
}

/** El archivo que la herramienta de lectura se trajo entero, o null. `offset: 0` no acota: lee desde el principio. */
function wholeFileOfRead(input) {
  if (input.limit != null || (input.offset != null && Number(input.offset) !== 0)) return null;
  return input.file_path || input.filePath || null;
}

/**
 * ¿El comando leyó una parte? Un `cat` compuesto y sin tubería da false: es una lectura entera que no se cobra por no
 * acusar en falso, y contarla como cumplida ensuciaría el número.
 */
function isBoundedRead(cmd) {
  const text = String(cmd || '');
  if (text.includes('<<')) return false;   // un texto embebido escribe, no lee
  const bare = ` ${bareCommand(text)}`;
  return BOUNDED_READER.test(bare) || (WHOLE_READER.test(bare) && bare.includes('|'));
}

function measureReads({ turn }) {
  const whole = [];
  let acotadas = 0;
  let sinClasificar = 0;
  for (const { name, input, chars } of turn.calls) {
    if ((name !== 'Read' && name !== 'Bash') || chars === null) continue;
    const archivo = name === 'Read' ? wholeFileOfRead(input) : wholeFileOfCommand(input.command);
    // el comando no se guarda: puede traer una credencial escrita en la línea
    if (archivo) whole.push({ archivo, chars, canal: name === 'Read' ? 'read' : 'bash' });
    else if (name === 'Read' || isBoundedRead(input.command)) acotadas++;
    else if (WHOLE_READER.test(` ${input.command || ''}`)) sinClasificar++;
  }
  if (!whole.length && !acotadas && !sinClasificar) return null;
  const peor = whole.length ? worstBy(whole, (r) => r.chars) : null;
  const umbral = maxReadChars();
  const size = (n) => (n >= 1000 ? `${Math.round(n / 1000)} mil caracteres` : `${n} caracteres`);
  const over = Boolean(peor) && peor.chars >= umbral;
  const reasons = !over ? [] : [`se trajo ${size(peor.chars)} de ${peor.archivo} por ${peor.canal === 'read' ? 'la herramienta de lectura, sin rango' : 'un comando de terminal'} (tope ${size(umbral)})`];
  const counts = { enteras: whole.length, acotadas, sinClasificar, umbral };
  return {
    pending: over && { peor, ...counts, reasons },
    log: { peorChars: peor ? peor.chars : 0, peorArchivo: peor && peor.archivo, peorCanal: peor && peor.canal, ...counts, over, reasons },
  };
}

function reportReads(rows, { ok, pct, all }) {
  const total = (key) => rows.reduce((sum, r) => sum + (r[key] || 0), 0);
  const worst = worstBy(rows, (r) => r.peorChars || 0);
  console.log(`Ventana declarada: umbral ${maxReadChars()} caracteres de un solo archivo, por los dos canales (terminal y herramienta de lectura).`);
  console.log(`Turnos medidos (con lecturas): ${rows.length}`);
  console.log(`Cumplieron: ${ok} (${pct}%) · No cumplieron: ${rows.length - ok}`);
  console.log(`Lecturas enteras: ${total('enteras')} · acotadas: ${total('acotadas')} · sin clasificar: ${total('sinClasificar')}`);
  if (total('sinClasificar')) console.log('  («sin clasificar» = parecía una lectura pero el comando era compuesto: no se cobra NI se cuenta como cumplimiento.)');
  if (worst.peorChars) console.log(`La peor: ${worst.peorChars} caracteres de ${worst.peorArchivo} (${worst.peorCanal}) — ${worst.at}`);
  if (all) for (const r of rows) console.log(`  ${r.at}  peor=${String(r.peorChars || 0).padStart(7)} (${r.peorArchivo || '—'}, ${r.peorCanal || '—'})  enteras=${r.enteras}  acotadas=${r.acotadas}  s/c=${r.sinClasificar || 0}  ${r.over ? '✗' : '✓'}`);
}

// ── lo común: medir, anotar, cobrar ──
const worstBy = (rows, value) => rows.reduce((a, b) => (value(b) > value(a) ? b : a));

// `calls`: mide las llamadas del turno y no el mensaje final. Sin `notice`, anota y no avisa.
const METERS = {
  style: { dir: path.join(LOOSE_DIR || '', 'response-style'), on: () => process.env.TYCON_RESPONSE_METER !== '0' && switchedOn('response_meter'), measure: measureStyle, notice: styleNotice, report: reportStyle },
  blocking: { dir: path.join(LOOSE_DIR || '', 'blocking-meter'), on: () => process.env.TYCON_BLOCKING_METER !== '0' && switchedOn('blocking_meter'), calls: true, measure: measureBlocking, notice: blockingNotice, report: reportBlocking },
  reads: { dir: path.join(LOOSE_DIR || '', 'lectura-grande'), on: () => process.env.TYCON_READ_METER !== '0', calls: true, measure: measureReads, report: reportReads },
};
// el nombre de la sesión va en nombres de archivo: sin barras no sale de la carpeta de su medidor (como en hour-notice.js)
const sessionOf = (event) => String(event.session_id || event.sessionId || '_nosession').replace(/[/\\]/g, '_');
const pendingFile = (meter, sessionId) => path.join(meter.dir, 'pending', `${sessionId}.json`);

function measureTurn(meter, event, at, transcript) {
  if (!meter.on()) return;
  const { dir } = meter;
  const sessionId = sessionOf(event);
  // las carpetas, y una sola vez los campos que trae el evento en esta versión de la herramienta
  const prepare = (extra, ...folders) => {
    for (const d of ['pending', ...folders]) attempt(() => fs.mkdirSync(path.join(dir, d), { recursive: true }));
    attempt(() => fs.writeFileSync(path.join(dir, 'input-shape.json'), `${JSON.stringify({ recordedAt: at, topLevelKeys: Object.keys(event).sort(), ...extra }, null, 2)}\n`, { flag: 'wx' }));
    return dir;
  };

  let result = null;
  if (meter.calls) {
    const lines = transcript();
    if (!lines) return;
    prepare({});
    // el turno es lo que hay entre dos cierres: cada medida recuerda hasta dónde leyó
    const cursorFile = path.join(dir, `cursor-${sessionId}.json`);
    const seen = attempt(() => JSON.parse(fs.readFileSync(cursorFile, 'utf8')).lines) || 0;
    const turn = turnCalls(lines.slice(seen > lines.length ? 0 : seen));
    result = turn && meter.measure({ turn });
    attempt(() => fs.writeFileSync(cursorFile, `${JSON.stringify({ lines: lines.length })}\n`));
  } else {
    result = meter.measure({ event, at, transcript, prepare });
  }
  if (!result) return;
  if (result.pending) attempt(() => fs.writeFileSync(pendingFile(meter, sessionId), `${JSON.stringify({ at, sessionId, ...result.pending }, null, 2)}\n`));
  attempt(() => fs.appendFileSync(path.join(dir, 'log.jsonl'), `${JSON.stringify({ at, sessionId, cwd: event.cwd || process.cwd(), ...result.log })}\n`));
}

const remind = (text) => { if (text) process.stdout.write(`<system-reminder>\n${text}\n</system-reminder>\n`); };

function charge(meter, sessionId) {
  if (!LOOSE_DIR || !meter.on()) return;
  const file = pendingFile(meter, sessionId);
  if (!fs.existsSync(file)) return;
  const p = attempt(() => JSON.parse(fs.readFileSync(file, 'utf8')));
  // también se borra el que no se puede leer: si no, quedaría para siempre
  attempt(() => fs.unlinkSync(file));
  if (p) remind(meter.notice(p));
}

function remindHour(sessionId) {
  remind(require('../lib/hour-notice.js').hourNotice({ stateDir: harnessState(), sessionId, markerJs: path.join(PIPELINE, 'marker.js') }));
}

function report(args) {
  if (!LOOSE_DIR) { console.log('No sé dónde están las mediciones: falta scripts/setup/harness/tycon-home.js en este árbol.'); return; }
  const asked = Object.keys(METERS).filter((name) => args.includes(name));
  for (const meter of (asked.length ? asked : Object.keys(METERS)).map((name) => METERS[name])) {
    const file = path.join(meter.dir, 'log.jsonl');
    if (!fs.existsSync(file)) { console.log('Sin mediciones todavía. El hook escribe a', file); continue; }
    const rows = parseLines(fs.readFileSync(file, 'utf8'));
    if (!rows.length) { console.log('Log vacío.'); continue; }
    const ok = rows.filter((r) => !r.over).length;
    meter.report(rows, { ok, pct: Math.round((ok / rows.length) * 100), all: args.includes('--all') });
  }
}

function main() {
  const args = process.argv.slice(2);
  attempt(() => require('../lib/script-output.js').salidaEntera());
  if (args.includes('--report')) { report(args); return; }
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  // sin el nombre del evento se decide como los ganchos de antes, que no lo miraban: con el mensaje de la persona es el
  // aviso, y sin él, el cierre
  const name = event.hook_event_name || (typeof event.prompt === 'string' ? 'UserPromptSubmit' : 'Stop');

  if (name === 'Stop' && event.stop_hook_active !== true && LOOSE_DIR) {
    const at = new Date().toISOString();
    let lines;   // la conversación se lee una vez, y sólo si alguna medida la necesita
    const transcript = () => {
      if (lines === undefined) lines = attempt(() => parseLines(fs.readFileSync(event.transcript_path || event.transcriptPath, 'utf8')));
      return lines;
    };
    for (const meter of Object.values(METERS)) attempt(() => measureTurn(meter, event, at, transcript));
  }
  // el banco de revisores corre sesiones simuladas: un aviso en su mensaje sesgaría lo que mide
  if (name === 'UserPromptSubmit' && process.env.TYCON_EVAL_SANDBOX !== '1') {
    const sessionId = sessionOf(event);
    attempt(() => charge(METERS.style, sessionId));
    attempt(() => remindHour(sessionId));
    attempt(() => charge(METERS.blocking, sessionId));
  }
}

if (require.main === module) {
  attempt(main);
  process.exit(0);
}

module.exports = { WAITS_ON_PERSON, wholeFileOfCommand, wholeFileOfRead, isBoundedRead };
