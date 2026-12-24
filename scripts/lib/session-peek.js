'use strict';
/**
 * session-peek.js — T-526: en qué está una sesión, sin escribirle. Lo usa `coordination.js peek <sesión>` para que la
 * coordinadora o el dueño la consulten sin cortarle el turno: un mensaje (SendMessage, o el buzón de la oficina que vigila
 * scripts/hooks/office-inbox-watch.js) la despierta o le llega al terminar el paso, y la saca de lo que hacía.
 *
 * No junta nada nuevo: lee lo que ya anotan otros. Lo que la sesión declaró (su nota de «en qué estoy» en
 * `<estado>/doing/<sesión>.json`, de `marker.js doing`) y lo que anotan sus ganchos en `<estado>/sessions/<sesión>.json`
 * (scripts/lib/session-state.js: si espera un permiso o una respuesta, desde cuándo trabaja). Y lo que dice su conversación
 * (scripts/lib/session-transcript.js): el encargo, la primera oración de su último mensaje y sus últimos pasos, con el que
 * todavía no tiene resultado marcado como «corriendo». La oficina muestra lo mismo en su página; esto lo da en texto.
 *
 * Lo anotado puede quedar viejo: si la nota tiene más de `STALE_MS` y la sesión dio un paso después, se dice.
 *
 * Nunca escribe: ni en el buzón, ni en el estado, ni en la conversación.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SS = require('./session-state.js');
const T = require('./session-transcript.js');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const STALE_MS = 30 * 60 * 1000;
const SID_PREFIX_MIN = 6;

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const ago = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

/**
 * La sesión por su nombre (sin distinguir mayúsculas) o por el principio de su id: `{ state }` o `{ problem }`. El
 * nombre puede ser el anotado en su estado o el que muestra `coordination.js status` (`listados`: el del archivo de
 * sesión de la herramienta o el título de su conversación), que pueden diferir: cualquiera de los dos la encuentra.
 */
function find(sdir, query, listados = new Map()) {
  const q = String(query || '').trim();
  if (!q) return { problem: 'falta la sesión: su nombre o el principio de su id' };
  const { states } = SS.readAll(sdir);
  const nombre = (s) => s.name || (listados.get(String(s.session)) || {}).name || '';
  const nombres = (s) => [s.name, (listados.get(String(s.session)) || {}).name].filter(Boolean).map((n) => String(n).toLowerCase());
  const byName = states.filter((s) => nombres(s).includes(q.toLowerCase()));
  const bySid = q.length >= SID_PREFIX_MIN ? states.filter((s) => String(s.session).startsWith(q)) : [];
  const hits = byName.length ? byName : bySid;
  if (hits.length === 1) return { state: hits[0] };
  const names = states.map((s) => nombre(s) || String(s.session).slice(0, 8)).sort();
  if (hits.length > 1) return { problem: `«${q}» nombra a ${hits.length} sesiones: usá el principio de su id (${hits.map((s) => String(s.session).slice(0, 8)).join(', ')})` };
  return { problem: `no hay una sesión «${q}» en esta máquina. Las que hay: ${names.join(', ') || 'ninguna'}` };
}

function readNote(sdir, sid) {
  try {
    const n = JSON.parse(fs.readFileSync(path.join(sdir, 'doing', `${String(sid).replace(/[/\\]/g, '_')}.json`), 'utf8'));
    return n && typeof n.text === 'string' ? n : null;
  } catch { return null; }
}

/** Lo que se sabe de una sesión sin escribirle. `{ problem }` si no se la encuentra. */
function peek({ home, query, now = Date.now(), projectsDir } = {}) {
  const sdir = stateDir(home);
  // sin la lista de la herramienta, busca sólo por lo anotado y lo dice: el nombre que muestra `status` no la encuentra
  let listados = new Map();
  let sinLista = null;
  try {
    listados = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js')).sessionsBySid(path.join(claudeDir(home), 'sessions'), [], projectsDir || path.join(claudeDir(home), 'projects'));
  } catch (e) {
    sinLista = `no pude leer la lista de sesiones de la herramienta (${e && e.message ? e.message : e}): busqué sólo por el nombre anotado`;
  }
  const f = find(sdir, query, listados);
  if (f.problem) return { problem: sinLista ? `${f.problem}. Ojo: ${sinLista}` : f.problem };
  const s = f.state;
  const sid = String(s.session);
  const problems = sinLista ? [sinLista] : [];
  let file = null;
  if (s.tool === 'codex') file = T.codexTranscript(path.join(home, '.codex'), sid, { now });
  else file = require(path.join(ROOT, 'scripts', 'tools', 'office.js')).transcriptOf(projectsDir || path.join(claudeDir(home), 'projects'), sid, null);
  const said = file ? T.readTranscript(file) : { encargo: null, haciendoAhora: null, fondoPendiente: 0 };
  if (said.problem) problems.push(`su conversación: ${said.problem}`);
  if (!file) problems.push('no encontré su conversación');
  const pasos = file && s.tool !== 'codex' ? T.recentSteps(file) : [];
  const note = readNote(sdir, sid);
  const lastStepAt = pasos.reduce((m, p) => (Number.isFinite(p.at) && p.at > m ? p.at : m), -Infinity);
  const noteAt = note ? ms(note.at) : null;
  const anotado = note ? {
    text: note.text, at: noteAt, endAt: ms(note.endAt), waitingFor: note.waitingFor || null,
    viejo: noteAt != null && now - noteAt > STALE_MS && lastStepAt > noteAt,
  } : null;
  let espera = null;
  if (s.permission) espera = `un permiso${s.permission.tool ? ` (${s.permission.tool})` : ''}`;
  else if (s.waitingForOwner) espera = 'una respuesta del dueño';
  else if (s.waitingFor) espera = String(s.waitingFor);
  return {
    sid, name: s.name || (listados.get(sid) || {}).name || sid.slice(0, 8), tool: s.tool, now,
    paso: s.step || null, espera, trabajaDesde: ms(s.workingSince), ultimoMovimiento: ms(s.lastEventAt),
    anotado, encargo: said.encargo || null, dijo: said.haciendoAhora || null, pasos,
    fondoPendiente: said.fondoPendiente || 0, problems,
  };
}

/** La consulta en llano, para la terminal. */
function peekText(r) {
  if (r.problem) return r.problem;
  const out = [`${r.name} (${r.sid.slice(0, 8)}) — consultada sin escribirle`];
  if (r.espera) out.push(`  Espera: ${r.espera}`);
  if (r.paso) out.push(`  Paso de su ejecución: ${r.paso}`);
  if (r.anotado) {
    const fin = Number.isFinite(r.anotado.endAt) ? `, termina ${hhmm(r.anotado.endAt)}` : '';
    const edad = Number.isFinite(r.anotado.at) ? ` (anotado hace ${ago(r.now - r.anotado.at)}${fin})` : '';
    out.push(`  Anotó: ${r.anotado.text}${edad}`);
    if (r.anotado.viejo) out.push('  Ojo: lo anotado es más viejo que lo que viene haciendo; mirá sus pasos.');
  } else out.push('  Anotó: nada (sin nota de «en qué estoy»)');
  if (r.encargo) out.push(`  Encargo: ${r.encargo}`);
  if (r.dijo) out.push(`  Lo último que dijo: ${r.dijo}`);
  if (r.pasos.length) {
    out.push('  Últimos pasos:');
    for (const p of r.pasos) out.push(`    · ${Number.isFinite(p.at) ? `${hhmm(p.at)} ` : ''}${p.texto}${p.corriendo ? ` — corriendo${Number.isFinite(p.at) ? ` hace ${ago(r.now - p.at)}` : ''}` : ''}`);
  }
  if (r.fondoPendiente) out.push(`  Tareas de fondo sin terminar: ${r.fondoPendiente}`);
  if (Number.isFinite(r.ultimoMovimiento)) out.push(`  Último movimiento: ${hhmm(r.ultimoMovimiento)} (hace ${ago(r.now - r.ultimoMovimiento)})`);
  for (const p of r.problems) out.push(`  No se pudo saber: ${p}`);
  return out.join('\n');
}

module.exports = { peek, peekText, find, STALE_MS };
