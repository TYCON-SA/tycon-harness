'use strict';
/**
 * tasks-watch.js — el archivo de tareas de la coordinadora de esta máquina.
 *
 * Las tareas que la coordinadora de otra máquina le deja a ésta viajan por un archivo de una carpeta compartida, y
 * escribirlo no despierta a nadie: quieta, la coordinadora sólo despierta con un mensaje de otra sesión de la misma
 * máquina, el aviso del final de turno o la persona (caso del 29/11: cinco horas sin ver tres tandas). La coordinadora
 * declara acá qué archivo es (`coordination.js watch-tasks <ruta>`), y el gancho coordination-tasks-watch.js la
 * despierta cuando cambia.
 *
 * La declaración es de la máquina, no de una sesión: vale para la coordinadora designada que esté en pie, también la
 * próxima. Vive en `<estado>/coordination/tasks-watch.json`: `{ pattern, by, at, seen }`, con `seen` = lo último que
 * se le avisó (nombre → «mtime:tamaño»), así un cambio que llegó mientras la sesión trabajaba se avisa al cerrar el turno.
 *
 * La ruta es absoluta. El nombre del archivo, y sólo él, puede llevar `*` (`/carpeta/tandas-otra-*.md`): el archivo de
 * cada día tiene su fecha en el nombre. Casos: scripts/tests/coordination-tasks-watch.test.js
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// una carpeta con más archivos que éstos que coinciden se mira igual, pero sólo los primeros en orden alfabético
const MAX_FILES = 500;

const stateFile = (sdir) => path.join(sdir, 'coordination', 'tasks-watch.json');
const escapeRe = (s) => s.replace(/[.+^${}()|[\]\\?]/g, '\\$&');

/** `{ dir, base, re }` o `{ error }`. */
function parsePattern(p) {
  const s = String(p == null ? '' : p).trim();
  if (!s) return { error: 'falta la ruta del archivo de tareas' };
  if (/[\p{Cc}]/u.test(s)) return { error: 'la ruta trae caracteres de control' };
  if (!path.isAbsolute(s)) return { error: `«${s}» no es una ruta absoluta` };
  const dir = path.dirname(s);
  const base = path.basename(s);
  if (/[*?[\]{}]/.test(dir)) return { error: 'el comodín va sólo en el nombre del archivo, no en la carpeta' };
  if (/[?[\]{}]/.test(base)) return { error: 'en el nombre sólo vale «*» como comodín' };
  return { dir, base, re: new RegExp(`^${base.split('*').map(escapeRe).join('.*')}$`) };
}

/** Los archivos que coinciden, `{ files: { nombre: 'mtime:tamaño' } }`, o `{ error }` si la carpeta no se lee. */
function snapshot(pattern) {
  const p = parsePattern(pattern);
  if (p.error) return { error: p.error };
  let names;
  try { names = fs.readdirSync(p.dir); } catch (e) { return { error: `no pude leer ${p.dir} (${e.code || e.message})` }; }
  const files = {};
  for (const n of names.filter((x) => p.re.test(x)).sort().slice(0, MAX_FILES)) {
    try {
      const st = fs.statSync(path.join(p.dir, n));
      if (st.isFile()) files[n] = `${Math.floor(st.mtimeMs)}:${st.size}`;
    } catch { /* se borró entre la lista y la mirada */ }
  }
  return { files };
}

/** Los nombres nuevos o cambiados respecto de lo ya avisado. Un archivo borrado no es una tarea nueva. */
function changed(seen, files) {
  const before = seen && typeof seen === 'object' ? seen : {};
  return Object.keys(files).filter((n) => before[n] !== files[n]);
}

/** La declaración, null sin declarar, o `{ error }` si el archivo no se lee. */
function read(sdir) {
  let raw;
  try { raw = fs.readFileSync(stateFile(sdir), 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : { error: `no pude leer ${stateFile(sdir)} (${e.code || e.message})` }; }
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d.pattern !== 'string' || parsePattern(d.pattern).error) return { error: `${stateFile(sdir)} no trae una ruta válida` };
    return { pattern: d.pattern, by: d.by || null, at: d.at || null, seen: d.seen && typeof d.seen === 'object' ? d.seen : {} };
  } catch { return { error: `${stateFile(sdir)} no es JSON` }; }
}

function write(sdir, value) {
  const file = stateFile(sdir);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Declara el archivo de tareas. Lo que ya está en la carpeta cuenta como visto: avisa lo que cambie desde ahora.
 * `{ ok, files }` o `{ error }`.
 */
function declare(sdir, { pattern, by, now = Date.now() }) {
  const s = snapshot(pattern);
  if (s.error) return { error: s.error };
  write(sdir, { pattern: String(pattern).trim(), by: by || null, at: new Date(now).toISOString(), seen: s.files });
  return { ok: true, files: Object.keys(s.files) };
}

function clear(sdir) {
  try { fs.unlinkSync(stateFile(sdir)); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

/** Anota como avisado lo que se ve ahora, si la declaración sigue siendo la misma ruta. */
function markSeen(sdir, pattern, files) {
  const d = read(sdir);
  if (!d || d.error || d.pattern !== pattern) return false;
  write(sdir, { ...d, seen: files });
  return true;
}

module.exports = { MAX_FILES, stateFile, parsePattern, snapshot, changed, read, declare, clear, markSeen };
