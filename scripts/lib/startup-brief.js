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
 * `begin` no lee la entrada del evento por su cuenta en el guion que la lee: mira su primer `fs.readFileSync(0)`, que
 * espera como siempre, y recién ahí decide (leerla antes, con varios ganchos a la vez, le hacía perder el evento al
 * guion). El guion que no la lee la mira sin esperar (`peek`). Si el evento es SessionStart y el parte corto rige para el
 * modelo, junta lo que el guion imprime y, al salir:
 *   · escribe el texto entero en `<estado>/startup-brief/<sesión>/<aviso>.md`, con su hora (cada arranque lo reescribe);
 *   · imprime una línea por aviso (`brief`): el título, recortado a MAX_LINE caracteres, con el detalle que entra; los
 *     avisos rojos primero y los verdes al final, cada uno con su párrafo debajo;
 *   · si algo quedó sólo en el archivo, la primera línea dice dónde está.
 * Una salida JSON (la forma estructurada de un gancho) pasa entera: no es un aviso de texto.
 *
 * ── CUÁNDO RIGE ───────────────────────────────────────────────────────────────────────────────────────────────────
 * Sólo con SessionStart y con el modelo conocido: el de la entrada del evento o, si no vino (después de /clear la
 * herramienta puede omitirlo), el último que se vio en la misma carpeta en las últimas 24 h. Sin modelo conocido, el aviso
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

// una frase que pide hacer algo: al agente («Decile a la persona…», «No lo encoles…», «Corré…») o con el comando para
// hacerlo. No queda sólo en el archivo: ni con sangría, ni al final de un renglón recortado
const ACTION_START = /^(Decile|Decí|Para el agente|Ofrec[eé]|Ofrecele|Lanz[aá]|Corr[eé]|Correr:|Corrélo|Reparalo|Instalalo|Actualizalo|Reinstalalo|Revis[aá]|Volver:|A mano:|Encolalo|Cambialo|Cambialos|Pedí|No lo|No la|No los|No cambies|No commitees|No lances|No toques|No uses|No sigas|Antes de)/i;
const ACTION_ANY = /(a la persona|con la persona|para el agente|`[^`]+`|\bgh (pr|api)\b|(^|\s)\/tycon-[a-z-]+(?=[\s.,;:)]|$)|\bsudo\b)/i;
const isAction = (sentence) => ACTION_START.test(sentence) || ACTION_ANY.test(sentence);
const keepers = new Set();

/** Un guion marca un renglón de su detalle que tiene que salir igual en el parte (el consejo de qué hacer). */
function keep(...lines) { for (const l of lines) if (l) keepers.add(String(l).trim()); }

/**
 * Las frases de un renglón, con dónde empieza y termina cada una. Una frase termina en «.» o «;» seguido de un espacio
 * o del final: el punto de `retro-heartbeat.js` no corta un comando.
 */
function sentences(line) {
  const out = [];
  const rx = /(?:[^.;]|[.;](?!\s|$))+(?:[.;]+(?=\s|$))?\s*/g;
  let m;
  while ((m = rx.exec(line)) !== null) {
    if (!m[0]) break;
    out.push({ text: m[0].trim(), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * Recorta un renglón a `max` caracteres por frases enteras; si la primera frase sola no entra, en un espacio. Las
 * frases que piden hacer algo (`isAction`) van siempre enteras: si el recorte las alcanzaría, se suman al final, y si
 * es la primera, el renglón no se corta en el medio de ella.
 */
function cut(line, max = MAX_LINE) {
  if (line.length <= max) return { text: line, cut: false };
  const fr = sentences(line);
  let kept = '';
  let i = 0;
  for (; i < fr.length; i++) {
    const next = line.slice(0, fr[i].end).trimEnd();
    if (next.length > max) break;
    kept = next;
  }
  if (!kept) {
    if (fr.length && isAction(fr[0].text)) { kept = fr[0].text; i = 1; } else {
      const head = line.slice(0, max);
      const space = head.lastIndexOf(' ');
      kept = space > max * 0.6 ? head.slice(0, space) : head;
      i = fr.findIndex((f) => f.end > kept.length);
      if (i < 0) i = fr.length;
      // la frase que el recorte parte: si pide algo, va entera al final
      if (i < fr.length && fr[i].start < kept.length && !isAction(fr[i].text)) i += 1;
    }
  }
  const tail = fr.slice(i).filter((f) => isAction(f.text)).map((f) => f.text).join(' ');
  const rest = fr.slice(i).some((f) => !isAction(f.text)) || kept.length < (fr[i - 1] ? fr[i - 1].end : 0) - 1;
  return { text: `${kept.replace(/[\s·,;:—-]+$/, '')}${rest ? '…' : ''}${tail ? ` ${tail}` : ''}`, cut: true };
}

/**
 * La línea de un aviso que termina en «:»: el detalle que lo sigue va en la misma línea (qué repo, qué sesión), lo más
 * grave primero, mientras entre en MAX_LINE; lo que no entra se cuenta.
 */
function inline(g) {
  if (!g.details.length || !/:$/.test(g.text)) return g.text;
  const details = g.details.map((d, i) => ({ d, i })).sort((x, y) => severity(x.d) - severity(y.d) || x.i - y.i).map((x) => x.d);
  let line = g.text;
  let n = 0;
  for (const d of details) {
    const next = `${line}${n ? ' · ' : ' '}${d}`;
    if (next.length > MAX_LINE) break;
    line = next;
    n += 1;
  }
  return n === details.length ? line : `${line}${n ? ' ·' : ''} ${details.length - n} más en el detalle`;
}

// el título de un aviso: arranca con un símbolo (un emoji, una marca), no con una letra o un número
const TITLE = /^[^\p{L}\p{N}\s"'«(`]/u;

/**
 * El parte de un aviso: `{ lines, dropped }`. Cada aviso es un título (un renglón de la columna 0 que arranca con un
 * símbolo, o el primero) con lo que lo sigue: su párrafo en la columna 0 va entero debajo, en su orden; su detalle con
 * sangría entra en la línea del título si termina en «:» (`inline`) y si no, al archivo, salvo los renglones que piden
 * hacer algo (`isAction`) y lo que el guion marcó con `keep`, que salen siempre. Los avisos van en orden de gravedad,
 * contando la de su detalle, cada uno con lo suyo. `dropped`: si algo quedó sólo en el texto entero.
 */
function brief(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const groups = [];
  let g = null;
  let dropped = false;
  for (const l of raw) {
    if (!l.trim()) continue;
    // las etiquetas de un recordatorio no son avisos
    if (/^<\/?system-reminder>$/.test(l.trim())) continue;
    // el detalle: con sangría, o la flecha de una continuación
    if (/^\s/.test(l) || /^↳/.test(l)) {
      const t = l.trim().replace(/^[·\-↳*]\s*/, '');
      if (g) g.rank = Math.min(g.rank, severity(t));
      if (g && (keepers.has(l.trim()) || sentences(t).some((f) => isAction(f.text)))) {
        const c = cut(t);
        if (c.cut) dropped = true;
        g.extras.push(c.text);
        continue;
      }
      dropped = true;
      if (g) g.details.push(t);
      continue;
    }
    const c = cut(l.trimEnd());
    if (c.cut) dropped = true;
    // un párrafo en la columna 0 sigue a su título
    if (g && !TITLE.test(l)) { g.extras.push(c.text); continue; }
    // un título repetido: lo que sigue es suyo, no del de al lado
    const same = groups.find((h) => h.text === c.text);
    if (same) { g = same; continue; }
    g = { text: c.text, rank: severity(c.text), i: groups.length, extras: [], details: [] };
    groups.push(g);
  }
  groups.sort((x, y) => x.rank - y.rank || x.i - y.i);
  const lines = [];
  for (const h of groups) {
    lines.push(inline(h));
    lines.push(...h.extras);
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

/** La carpeta como clave: el modelo de una sesión vale para la que se abre después en la misma carpeta. */
function cwdKey(event) { return String((event && event.cwd) || process.cwd() || ''); }

/**
 * El modelo de la sesión: el del evento, o el último visto en la misma carpeta hace menos de 24 h (después de /clear la
 * herramienta puede no mandarlo). Anota el que vino, por carpeta.
 */
function modelOf(event, dir, now) {
  const file = dir ? path.join(dir, 'startup-brief', 'last-model.json') : null;
  const key = cwdKey(event);
  let seen = {};
  if (file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) seen = j; } catch (_) { seen = {}; } }
  const m = event && typeof event.model === 'string' ? event.model.trim() : '';
  if (m) {
    if (file) {
      try {
        // sólo las carpetas de las últimas 24 h: el archivo no crece
        const keepSeen = {};
        for (const [k, v] of Object.entries(seen)) if (v && now - Date.parse(v.at) < MODEL_FRESH_MS) keepSeen[k] = v;
        keepSeen[key] = { model: m, at: new Date(now).toISOString() };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(keepSeen));
      } catch (_) { /* sin anotar: la próxima sin modelo sale entera */ }
    }
    return m;
  }
  const last = seen[key];
  if (!last || typeof last.model !== 'string') return '';
  const at = Date.parse(last.at);
  return Number.isFinite(at) && now - at >= 0 && now - at < MODEL_FRESH_MS ? last.model : '';
}

/** Borra las carpetas de sesión de más de KEEP_DAYS días, menos la de esta sesión. Barato: una carpeta chica. */
function prune(dir, now, except) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (f === except || f === 'last-model.json') continue;
      const p = path.join(dir, f);
      if (now - fs.statSync(p).mtimeMs > KEEP_DAYS * 86400 * 1000) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch (_) { /* nada que barrer */ }
}

/** La sesión como nombre de carpeta: sólo letras, números, guiones y puntos. */
function sessionFile(event) {
  const s = String((event && event.session_id) || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  return s || 'sin-sesion';
}

/**
 * Lo que ya está en la entrada, sin esperar: sólo para el guion que no la lee, donde una lectura que espera colgaría a
 * quien lo lanzó sin cerrarla. La herramienta escribe el evento antes de que el guion arranque. Sin `/dev/stdin`
 * (Windows) o si no hay nada todavía, null: el aviso sale entero.
 */
function peekStdin() {
  // sin espera no se puede mirar la entrada en Windows: ahí el aviso sale entero
  if (process.platform === 'win32') return null;
  // a propósito por `process.stdin`: abrirlo deja el descriptor 0 sin espera (tubería o socket), y así la lectura de
  // abajo vuelve enseguida aunque no haya nada. Sirve sólo porque este guion no lee la entrada después: el que la lee
  // nunca pasa por acá
  if (process.stdin.isTTY) return null;
  const parts = [];
  try {
    const buf = Buffer.alloc(65536);
    for (let i = 0; i < 64; i++) {
      let n;
      try { n = fs.readSync(0, buf, 0, buf.length, null); } catch (e) { if (e && e.code === 'EAGAIN') break; throw e; }
      if (!n) break;
      parts.push(Buffer.from(buf.subarray(0, n)));
    }
  } catch (_) {
    return null;
  }
  return parts.length ? Buffer.concat(parts).toString('utf8') : null;
}

/** Escribe todo en la salida, aunque la tubería acepte de a pedazos o pida esperar. */
function writeAll(text) {
  const buf = Buffer.from(text, 'utf8');
  let off = 0;
  let tries = 0;
  while (off < buf.length && tries < 10000) {
    try { off += fs.writeSync(1, buf, off, buf.length - off); tries = 0; } catch (e) {
      if (!e || e.code !== 'EAGAIN') return;
      tries += 1;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
  }
}

/** Arma el parte corto para el evento ya leído: junta la salida del guion y la devuelve corta al salir. */
function arm(file, event, env, now) {
  if (!event || event.hook_event_name !== 'SessionStart') return false;
  const dir = stateDir(env);
  if (!dir) return false;
  const model = modelOf(event, dir, now);
  if (!model || wantsFull(model, env.TYCON_STARTUP_BRIEF_FULL)) return false;

  const name = path.basename(String(file || 'aviso')).replace(/\.[cm]?js$/, '');
  // un archivo por aviso y por sesión, que cada arranque reescribe: el detalle es siempre el de este arranque, y los
  // avisos que corren a la vez no escriben el mismo archivo
  const base = sessionFile(event);
  const out = path.join(dir, 'startup-brief', base, `${name}.md`);
  const chunks = [];
  const write = process.stdout.write;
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
    if (isJson(text)) { writeAll(text); return; }
    let lines;
    let dropped;
    try { ({ lines, dropped } = brief(text)); } catch (_) { lines = null; }
    let saved = false;
    try {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      prune(path.join(dir, 'startup-brief'), now, base);
      fs.writeFileSync(out, `## ${name} · ${new Date(now).toISOString()}\n\n${text.trimEnd()}\n`);
      saved = true;
    } catch (_) { /* sin archivo: el aviso sale entero */ }
    if (!lines || !lines.length || (dropped && !saved)) { writeAll(text); return; }
    if (dropped) lines[0] += ` · detalle: ${shown(out, env)}`;
    writeAll(`${lines.join('\n')}\n`);
  };
  // sin manejar señales: un aviso cortado por la herramienta muere como antes, sin esperar
  process.on('exit', flush);
  return true;
}

/**
 * Lo llama cada aviso al arrancar como gancho. Nunca lee la entrada por su cuenta en el guion que la lee: mira lo que el
 * guion lee (su primer `fs.readFileSync(0)`, que espera como siempre) y recién ahí decide. Lo impreso antes de esa
 * lectura sale como siempre. `opts.peek`: el guion no lee la entrada, así que se mira sin esperar. `opts.env` y
 * `opts.now`, para las pruebas. Devuelve true si el parte quedó armado (con `peek`) o a la espera de la lectura.
 */
function begin(file, opts = {}) {
  const env = opts.env || process.env;
  const now = opts.now || Date.now();
  if (opts.peek) {
    let event = null;
    try { const raw = peekStdin(); event = raw && raw.trim() ? JSON.parse(raw) : null; } catch (_) { event = null; }
    return arm(file, event, env, now);
  }
  const original = fs.readFileSync;
  fs.readFileSync = function readFileSync(target, ...rest) {
    const result = original.call(fs, target, ...rest);
    if (target === 0 || target === '/dev/stdin') {
      fs.readFileSync = original;
      try {
        const raw = Buffer.isBuffer(result) ? result.toString('utf8') : String(result);
        if (raw.trim()) arm(file, JSON.parse(raw), env, now);
      } catch (_) { /* un evento que no se lee: el aviso sale entero */ }
    }
    return result;
  };
  return true;
}

module.exports = { begin, brief, keep, wantsFull, cut, modelOf, sessionFile, MAX_LINE };
