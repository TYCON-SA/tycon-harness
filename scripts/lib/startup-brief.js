'use strict';
/**
 * startup-brief.js — el parte corto del arranque: cada aviso de SessionStart del arnés dice una línea por aviso, y el
 * texto entero queda en un archivo de la sesión.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────────
 * Los avisos de arranque sumaban ~22 KB. Con ese volumen, los modelos chicos pasaban por alto los que importan: en el
 * laboratorio commitearon donde había otra sesión y abrieron una rama desde `dev` atrasada. Con el mismo contenido en
 * ~1 KB, una línea por aviso, los vieron; el modelo grande gastó menos. Decisión del dueño (T-467): parte corto para
 * todos los modelos, con la vuelta atrás por modelo como un ajuste, sin tocar código.
 *
 * ── QUÉ HACE ──────────────────────────────────────────────────────────────────────────────────────────────────────
 * Cada aviso llama a `begin(__filename)` al arrancar, sólo cuando corre como gancho (`require.main === module`).
 * `begin` lee la entrada del evento y la deja disponible para el guion, que la lee como siempre (`fs.readFileSync(0)`).
 * Si el evento es SessionStart y el parte corto rige para el modelo, junta lo que el guion imprime y, al salir:
 *   · escribe el texto entero en `<estado>/startup-brief/<sesión>.md`, una sección por aviso;
 *   · imprime una línea por aviso: los renglones que empiezan en la columna 0, recortados a MAX_LINE caracteres, con
 *     los rojos primero y los verdes al final; los renglones con sangría son detalle y van sólo al archivo;
 *   · si algo quedó sólo en el archivo, la última línea dice dónde está.
 * Una salida JSON (la forma estructurada de un gancho) pasa entera: no es un aviso de texto.
 *
 * ── CUÁNDO RIGE ───────────────────────────────────────────────────────────────────────────────────────────────────
 * Sólo con SessionStart y con el modelo conocido: el de la entrada del evento o, si no vino (después de /clear la
 * herramienta puede omitirlo), el último que se vio en esta máquina en las últimas 24 h. Sin modelo conocido, el aviso
 * sale entero, como antes: así nunca se pierde nada por no saber.
 *
 * ── LA VUELTA ATRÁS, POR MODELO ───────────────────────────────────────────────────────────────────────────────────
 * `TYCON_STARTUP_BRIEF_FULL`: los modelos que reciben el texto entero, separados por coma; cada uno es un pedazo del
 * nombre, sin distinguir mayúsculas («haiku», «gpt-5», «qwen»). `all` vuelve atrás para todos. Se pone en el bloque
 * `env` de la configuración de la herramienta o en el ambiente de la máquina.
 *
 * Nunca frena ni cambia la salida del guion: cualquier error deja el aviso entero.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_LINE = 220;
const KEEP_DAYS = 7;
const MODEL_FRESH_MS = 24 * 3600 * 1000;
// el orden en que salen los renglones de un mismo aviso: lo que frena o pide acción primero, lo que está bien al final
const SEVERITY = [['🔴', 0], ['⛔', 0], ['❌', 0], ['⚠️', 1], ['⚠', 1], ['🟠', 1], ['🔔', 1], ['🟡', 2], ['ℹ️', 4], ['✅', 5]];

/** ¿Recibe este modelo el texto entero? `full` es el valor de TYCON_STARTUP_BRIEF_FULL. */
function wantsFull(model, full) {
  const list = String(full || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list.includes('all')) return true;
  const m = String(model || '').toLowerCase();
  return Boolean(m) && list.some((piece) => m.includes(piece));
}

function severity(line) {
  for (const [mark, rank] of SEVERITY) if (line.startsWith(mark)) return rank;
  return 3;
}

// una frase dirigida al agente: no queda sólo en el archivo, ni con sangría ni al final de un renglón recortado
const TO_AGENT = /^(Decile|Para el agente|Ofrecele|No lo arregles|No lo hagas|No cambies|No commitees|No lances)\b/i;
const keepers = new Set();

/** Un guion marca un renglón de su detalle que tiene que salir igual en el parte (el consejo de qué hacer). */
function keep(...lines) { for (const l of lines) if (l) keepers.add(String(l).trim()); }

/**
 * Recorta un renglón a `max` caracteres, en un espacio si hay uno cerca. Si lo cortado trae una frase para el agente,
 * va al final del recorte.
 */
function cut(line, max = MAX_LINE) {
  if (line.length <= max) return { text: line, cut: false };
  const head = line.slice(0, max);
  const space = head.lastIndexOf(' ');
  const kept = space > max * 0.6 ? head.slice(0, space) : head;
  const tail = line.slice(kept.length).split(/(?<=[.;])\s+/).map((s) => s.trim()).filter((s) => TO_AGENT.test(s));
  return { text: `${kept.replace(/[\s·,;:—-]+$/, '')}…${tail.length ? ` ${tail.join(' ')}` : ''}`, cut: true };
}

/**
 * La línea de un aviso que termina en «:»: el detalle que lo sigue va en la misma línea (qué repo, qué sesión) mientras
 * entre en MAX_LINE; lo que no entra se cuenta.
 */
function inline(g) {
  if (!g.details.length || !/:$/.test(g.text)) return g.text;
  let line = g.text;
  let n = 0;
  for (const d of g.details) {
    const next = `${line}${n ? ' · ' : ' '}${d}`;
    if (next.length > MAX_LINE) break;
    line = next;
    n += 1;
  }
  return n === g.details.length ? line : `${line}${n ? ' ·' : ''} ${g.details.length - n} más en el detalle`;
}

/**
 * El parte de un aviso: `{ lines, dropped }`. Una línea por renglón de la columna 0 (sin repetir), recortada, en orden
 * de gravedad; si termina en «:», con el detalle que entra en la misma línea (`inline`). Debajo, los renglones
 * del detalle que son para el agente o que el guion marcó con `keep`. `dropped`: si algo quedó sólo en el texto entero.
 */
function brief(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const groups = [];
  let dropped = false;
  for (const l of raw) {
    if (!l.trim()) continue;
    // las etiquetas de un recordatorio no son avisos
    if (/^<\/?system-reminder>$/.test(l.trim())) continue;
    const g = groups[groups.length - 1];
    // el detalle: con sangría, o la flecha de una continuación
    if (/^\s/.test(l) || /^↳/.test(l)) {
      const t = l.trim();
      if (g && (keepers.has(t) || TO_AGENT.test(t))) { const c = cut(t); if (c.cut) dropped = true; g.extras.push(c.text); continue; }
      dropped = true;
      if (g) g.details.push(t.replace(/^[·\-↳*]\s*/, ''));
      continue;
    }
    const c = cut(l.trimEnd());
    if (c.cut) dropped = true;
    if (groups.some((h) => h.text === c.text)) continue;
    groups.push({ text: c.text, rank: severity(c.text), i: groups.length, extras: [], details: [] });
  }
  groups.sort((a, b) => a.rank - b.rank || a.i - b.i);
  const lines = [];
  for (const g of groups) {
    lines.push(inline(g));
    lines.push(...g.extras);
  }
  return { lines, dropped };
}

function isJson(text) {
  const t = String(text || '').trim();
  if (!t.startsWith('{')) return false;
  try { JSON.parse(t); return true; } catch (_) { return false; }
}

function stateDir(env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  try { return require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch (_) { return null; }
}

/** La ruta como la lee una persona: con «~» en vez de la carpeta del usuario. */
function shown(p, env) {
  const home = env.HOME || env.USERPROFILE || '';
  return home && p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

/** El modelo de la sesión: el del evento, o el último visto en esta máquina hace menos de 24 h. Anota el que vino. */
function modelOf(event, dir, now) {
  const file = dir ? path.join(dir, 'startup-brief', 'last-model.json') : null;
  const m = event && typeof event.model === 'string' ? event.model.trim() : '';
  if (m) {
    if (file) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ model: m, at: new Date(now).toISOString() }));
      } catch (_) { /* sin anotar: la próxima sin modelo sale entera */ }
    }
    return m;
  }
  if (!file) return '';
  try {
    const last = JSON.parse(fs.readFileSync(file, 'utf8'));
    const at = Date.parse(last.at);
    return Number.isFinite(at) && now - at >= 0 && now - at < MODEL_FRESH_MS && typeof last.model === 'string' ? last.model : '';
  } catch (_) { return ''; }
}

/** Borra los partes de más de KEEP_DAYS días. Una vez por arranque, barato: una carpeta chica. */
function prune(dir, now) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md')) continue;
      const p = path.join(dir, f);
      if (now - fs.statSync(p).mtimeMs > KEEP_DAYS * 86400 * 1000) fs.unlinkSync(p);
    }
  } catch (_) { /* nada que barrer */ }
}

/** La sesión como nombre de archivo: sólo letras, números, guiones y puntos. */
function sessionFile(event) {
  const s = String((event && event.session_id) || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  return `${s || 'sin-sesion'}.md`;
}

/**
 * Lo que ya está en la entrada, sin esperar: para el guion que no la lee, donde una lectura que espera colgaría a quien
 * lo lanzó sin cerrarla. La herramienta escribe el evento antes de que el guion arranque. Sin `/dev/stdin` (Windows) o
 * si no hay nada todavía, null: el aviso sale entero.
 */
function peekStdin() {
  let fd = null;
  try {
    fd = fs.openSync('/dev/stdin', fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const parts = [];
    const buf = Buffer.alloc(65536);
    for (let i = 0; i < 64; i++) {
      let n;
      try { n = fs.readSync(fd, buf, 0, buf.length, null); } catch (e) { if (e && e.code === 'EAGAIN') break; throw e; }
      if (!n) break;
      parts.push(Buffer.from(buf.subarray(0, n)));
    }
    return parts.length ? Buffer.concat(parts) : null;
  } catch (_) {
    return null;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* nada */ } }
  }
}

/**
 * Lee la entrada del evento una vez y se la devuelve al guion igual que antes, en cada `fs.readFileSync(0)`. `peek`: el
 * guion no lee la entrada, así que se mira sin esperar.
 */
function captureStdin(peek) {
  if (process.stdin.isTTY) return null;
  let raw;
  if (peek) {
    raw = peekStdin();
    return raw ? raw.toString('utf8') : null;
  }
  try { raw = fs.readFileSync(0); } catch (_) { return null; }
  const original = fs.readFileSync;
  fs.readFileSync = function readFileSync(file, ...rest) {
    if (file === 0 || file === '/dev/stdin') {
      const opt = rest[0];
      const enc = typeof opt === 'string' ? opt : opt && opt.encoding;
      return enc ? raw.toString(enc) : Buffer.from(raw);
    }
    return original.call(fs, file, ...rest);
  };
  return raw.toString('utf8');
}

/**
 * Lo llama cada aviso al arrancar como gancho. Devuelve true si el parte corto quedó armado para este proceso.
 * `opts.peek`: el guion no lee la entrada del evento (se mira sin esperar). `opts.env` y `opts.now`, para las pruebas.
 */
function begin(file, opts = {}) {
  const env = opts.env || process.env;
  const now = opts.now || Date.now();
  let event = {};
  try {
    const raw = captureStdin(Boolean(opts.peek));
    event = raw && raw.trim() ? JSON.parse(raw) : {};
  } catch (_) { return false; }
  if (!event || event.hook_event_name !== 'SessionStart') return false;
  const dir = stateDir(env);
  const model = modelOf(event, dir, now);
  if (!model || wantsFull(model, env.TYCON_STARTUP_BRIEF_FULL)) return false;
  if (!dir) return false;

  const name = path.basename(String(file || 'aviso')).replace(/\.[cm]?js$/, '');
  const out = path.join(dir, 'startup-brief', sessionFile(event));
  const chunks = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = function captured(chunk, enc, cb) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') process.nextTick(done);
    return true;
  };
  let flushed = false;
  const flush = () => {
    if (flushed) return;
    flushed = true;
    process.stdout.write = write;
    const text = chunks.join('');
    if (!text.trim()) return;
    if (isJson(text)) { try { fs.writeSync(1, text); } catch (_) { /* sin salida */ } return; }
    let lines;
    let dropped;
    try { ({ lines, dropped } = brief(text)); } catch (_) { lines = null; }
    let saved = false;
    try {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (!fs.existsSync(out)) prune(path.dirname(out), now);
      fs.appendFileSync(out, `## ${name}\n\n${text.trimEnd()}\n\n`);
      saved = true;
    } catch (_) { /* sin archivo: el aviso sale entero */ }
    if (!lines || !lines.length || (dropped && !saved)) { try { fs.writeSync(1, text); } catch (_) { /* sin salida */ } return; }
    if (dropped) lines[0] += ` · detalle: ${shown(out, env)}`;
    try { fs.writeSync(1, `${lines.join('\n')}\n`); } catch (_) { /* sin salida */ }
  };
  process.on('exit', flush);
  // un tope de tiempo de la herramienta corta con SIGTERM: lo juntado sale igual
  process.once('SIGTERM', () => { flush(); process.exit(143); });
  return true;
}

module.exports = { begin, brief, keep, wantsFull, cut, modelOf, sessionFile, MAX_LINE };
