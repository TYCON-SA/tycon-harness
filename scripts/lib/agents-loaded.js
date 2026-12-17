'use strict';
/**
 * agents-loaded.js — qué agentes cargó de verdad una sesión de Claude Code, leído de su conversación.
 *
 * Claude Code arma la lista de agentes al arrancar el proceso de la sesión y la deja en la conversación como un adjunto
 * `agent_listing_delta` (`addedTypes`, `removedTypes`, `isInitial`). Con la máquina cargada, una sesión puede arrancar con
 * la lista a medias: el 17/12 una cargó 10 de los 34 agentes instalados, sin el revisor de seguridad ni el del pase, y no
 * pudo lanzar su tanda de revisores. La lista no se completa sola: se arregla parando y relanzando la sesión, y el proceso
 * nuevo anota lo que faltaba en otro adjunto.
 *
 * Acá se suman esos adjuntos, del primero al último, y se compara con lo instalado en `<carpeta de Claude>/agents`. Ese
 * adjunto no es una interfaz documentada: sin ninguno en la conversación la respuesta es «no medido», nunca «le faltan
 * todos». La conversación se lee de a tramos desde donde quedó la lectura anterior (`from`), y de cada renglón se mira
 * sólo si es ese adjunto: nada más de la conversación se lee ni se guarda.
 */
const fs = require('fs');
const path = require('path');

const MARK = '"agent_listing_delta"';
const CHUNK_BYTES = 1024 * 1024;
// lo más que se lee de una conversación en una llamada: lo que falte queda para la siguiente
const MAX_BYTES_PER_CALL = 16 * CHUNK_BYTES;
const SAFE_SID = /^[A-Za-z0-9_-]+$/;
const cleanName = (v) => (typeof v === 'string' && /^[\w.-]{1,80}$/.test(v) ? v : null);

/** Los agentes instalados para toda sesión: el `name:` del encabezado de cada `.md` legible de la carpeta, o su nombre de archivo. */
function installedAgents(claudeDir) {
  let names;
  try { names = fs.readdirSync(path.join(claudeDir, 'agents')); } catch { return []; }
  const out = new Set();
  for (const file of names.filter((n) => n.endsWith('.md'))) {
    let head;
    try { head = fs.readFileSync(path.join(claudeDir, 'agents', file), 'utf8').slice(0, 4096); } catch { continue; }
    const m = /^---\r?\n[\s\S]*?^name:[ \t]*["']?([\w.-]+)["']?[ \t]*\r?$/m.exec(head);
    const name = cleanName(m ? m[1] : file.slice(0, -3));
    if (name) out.add(name);
  }
  return [...out].sort();
}

/** La conversación de la sesión: en la carpeta de su `cwd`, o en la de otra carpeta si la sesión cambió de copia. null si no está. */
function transcriptOf(projectsDir, cwd, sid) {
  if (!SAFE_SID.test(String(sid))) return null;
  const file = `${sid}.jsonl`;
  if (typeof cwd === 'string' && cwd) {
    const direct = path.join(projectsDir, cwd.replace(/[^A-Za-z0-9-]/g, '-'), file);
    if (fs.existsSync(direct)) return direct;
  }
  let dirs;
  try { dirs = fs.readdirSync(projectsDir); } catch { return null; }
  for (const d of dirs) {
    const candidate = path.join(projectsDir, d, file);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Suma a `prev` (`{ offset, types, seen }`, o nada) los adjuntos de la lista de agentes que la conversación `file` trae
 * desde `prev.offset`: `{ offset, types, seen }`. `seen` dice si alguna vez hubo un adjunto. Un archivo más corto que la
 * lectura anterior (otra conversación con el mismo nombre) se lee de nuevo desde el principio. Sólo cuenta renglones
 * enteros: el que quedó a medio escribir se lee en la llamada siguiente. Lee `maxBytes` como mucho; si no llegó al final
 * del archivo, `behind: true`: lo que falta puede traer otro adjunto. Un renglón más largo que todo lo leído (una imagen
 * pegada) se saltea, para no releerlo en cada llamada.
 */
function foldListing(file, prev = null, maxBytes = MAX_BYTES_PER_CALL) {
  let state = { offset: 0, types: [], seen: false, ...(prev && typeof prev === 'object' ? prev : {}) };
  const types = new Set(Array.isArray(state.types) ? state.types.map(cleanName).filter(Boolean) : []);
  let seen = state.seen === true;
  let offset = Number.isInteger(state.offset) && state.offset > 0 ? state.offset : 0;
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    if (size < offset) { offset = 0; types.clear(); seen = false; }
    const until = Math.min(size, offset + Math.max(0, maxBytes));
    let carry = Buffer.alloc(0);
    let at = offset;
    while (at < until) {
      const buf = Buffer.alloc(Math.min(CHUNK_BYTES, until - at));
      const got = fs.readSync(fd, buf, 0, buf.length, at);
      if (got <= 0) break;
      at += got;
      const data = Buffer.concat([carry, buf.subarray(0, got)]);
      const lastBreak = data.lastIndexOf(0x0a);
      if (lastBreak < 0) { carry = data; continue; }
      carry = data.subarray(lastBreak + 1);
      const whole = data.subarray(0, lastBreak);
      if (whole.indexOf(MARK) >= 0) {
        for (const line of whole.toString('utf8').split('\n')) {
          if (!line.includes(MARK)) continue;
          let a;
          try { a = JSON.parse(line).attachment; } catch { continue; }
          if (!a || a.type !== 'agent_listing_delta') continue;
          if (a.isInitial === true) types.clear();
          for (const t of Array.isArray(a.addedTypes) ? a.addedTypes : []) { const n = cleanName(t); if (n) types.add(n); }
          for (const t of Array.isArray(a.removedTypes) ? a.removedTypes : []) types.delete(t);
          seen = true;
        }
      }
      offset = at - carry.length;
    }
    // sin un solo fin de renglón en todo el tramo: el renglón no entra en una llamada, y se saltea
    if (at > offset && carry.length === at - offset && carry.length >= MAX_BYTES_PER_CALL) offset = at;
    state = { offset, types: [...types].sort(), seen, behind: until < size };
  } finally { fs.closeSync(fd); }
  return state;
}

/**
 * Los agentes instalados que la sesión no cargó: `{ measured, why, missing, installed, state }`. `state` es lo que quien
 * llama guarda para la lectura siguiente. Sin conversación, sin adjunto, sin poder leer o con la lectura sin terminar
 * (`maxBytes` por llamada), `measured: false` con `why`.
 * `installed` se pasa cuando se mira más de una sesión, para leer la carpeta una sola vez.
 */
function missingAgents({ claudeDir, cwd, sid, prev = null, installed = installedAgents(claudeDir), maxBytes = MAX_BYTES_PER_CALL } = {}) {
  const none = (why) => ({ measured: false, why, missing: [], installed: installed.length, state: prev });
  if (!installed.length) return none('no hay agentes instalados');
  const file = transcriptOf(path.join(claudeDir, 'projects'), cwd, sid);
  if (!file) return none('no encontré su conversación');
  let state;
  try { state = foldListing(file, prev && prev.file === file ? prev : null, maxBytes); } catch (e) { return none(`no pude leer su conversación (${e.code || e.message})`); }
  state.file = file;
  if (!state.seen) return { ...none('su conversación no trae la lista de agentes'), state };
  // con la lectura a medio camino, lo que falta puede traer los agentes que el proceso relanzado sumó: todavía no se sabe
  if (state.behind) return { ...none('todavía no terminé de leer su conversación'), state };
  const loaded = new Set(state.types);
  return { measured: true, why: null, missing: installed.filter((n) => !loaded.has(n)), installed: installed.length, state };
}

module.exports = { installedAgents, transcriptOf, foldListing, missingAgents, MAX_BYTES_PER_CALL };
