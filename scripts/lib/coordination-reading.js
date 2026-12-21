'use strict';
/**
 * coordination-reading.js — ¿sigue siendo esta sesión la coordinadora confirmada? La lectura que usa owner-wait
 * (scripts/tools/coordination.js) para decidir si deja de esperar.
 *
 * Una lectura que no se pudo hacer no es «no hay ninguna»: el registro de las designaciones que no se lee, o el archivo
 * de la sesión de la coordinadora a medio escribir (una carga alta, una sesión que se compacta), son «no sé». owner-wait
 * deja de esperar sólo con dos lecturas buenas seguidas que dicen que no, o cuando lleva demasiado sin una que diga que sí
 * (T-1745).
 *
 *   · `coordinatorReading(home)` → `{ sid }` (null si no hay ninguna confirmada viva) y `unknown` con el motivo si algo
 *     no se pudo leer.
 *   · `coordinatorAtStart(home, me)` → si owner-wait arranca a esperar.
 *   · `coordinatorGone(home, me, opts)` → null si `me` sigue siéndolo; `{ lines: [], unsure: true, why }` si todavía no
 *     se sabe; `{ lines: [], stop: true, why }` si deja de esperar.
 */
const path = require('path');

const SKILL_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { claudeDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
const { sessionsBySid } = require(path.join(__dirname, '..', 'tools', 'work-in-progress.js'));

// cuánto separa las dos lecturas que dicen que la sesión ya no es la coordinadora antes de dejar de esperar, y cuánto
// aguanta sin una lectura que diga que sí
const OWNER_WAIT_GONE_MS = 30 * 1000;
const OWNER_WAIT_UNSURE_MAX_MS = 10 * 60 * 1000;

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const corto = (s) => oneLine(s).slice(0, 160);

/**
 * La coordinadora confirmada y viva: `{ sid }` y, si algo no se pudo leer, `unknown` con el motivo. No poder leer el
 * registro de las designaciones, o un archivo de la carpeta de las sesiones que puede ser el suyo a medio escribir, no es
 * «no hay ninguna». Un archivo que se lee entero sin sesión o sin pid es de otro: no demora el retiro.
 */
function coordinatorReading(home) {
  const sid = require(path.join(__dirname, 'owner-approvals.js')).coordinadoraConfirmada(home);
  if (!sid) {
    const motivo = designationUnreadable(home);
    return motivo ? { sid: null, unknown: motivo } : { sid: null };
  }
  const unread = [];
  const s = sessionsBySid(path.join(claudeDir(home), 'sessions'), unread, null).get(sid);
  if (s) return { sid: s.alive ? sid : null };
  const dudosos = unread.filter((u) => !/: (?:sin sessionId|pid ilegible)$/.test(String(u)));
  return dudosos.length ? { sid: null, unknown: `no pude leer las sesiones de Claude Code (${corto(dudosos[0])})` } : { sid: null };
}

// Por qué no se pudo leer el registro de las designaciones, o null si se leyó (haya o no una confirmada).
function designationUnreadable(home) {
  try {
    const dir = require(path.join(__dirname, 'who-signs.js')).delegacion.accountPaths(home).state;
    const W = require(path.join(SKILL_LIB, 'critical-waivers.js'));
    const e = [W.designacionVigente({ dir }), W.designacionConfirmada({ dir })].find((x) => x && x.error);
    return e ? `no pude leer las designaciones (${corto(String(e.error))})` : null;
  } catch (e) {
    return `no pude leer las designaciones (${corto(String((e && e.message) || e))})`;
  }
}

/**
 * ¿owner-wait deja de esperar porque `me` ya no es la coordinadora? Una sola lectura que dice que no, o una que no se pudo
 * hacer, no alcanza: termina con dos lecturas buenas seguidas que dicen que no, separadas por `OWNER_WAIT_GONE_MS`
 * (`opts.goneMs` lo cambia, para las pruebas). Un solo reloj desde la última lectura que dijo que sí la termina igual
 * pasados `OWNER_WAIT_UNSURE_MAX_MS`, con el motivo, aunque las lecturas se alternen entre «no» y «no se pudo».
 * `opts.reads` guarda las lecturas entre vueltas (el bucle de owner-wait lo pasa); sin él, cada vuelta arranca de cero.
 */
function coordinatorGone(home, me, opts = {}) {
  const r = coordinatorReading(home);
  const reads = opts.reads && typeof opts.reads === 'object' ? opts.reads : {};
  const now = opts.now == null ? Date.now() : Number(opts.now);
  const goneMs = Number.isInteger(opts.goneMs) && opts.goneMs >= 0 ? opts.goneMs : OWNER_WAIT_GONE_MS;
  if (r.sid === me) { delete reads.noSince; delete reads.unsureSince; return null; }
  const why = r.unknown ? null : `esta sesión ya no es la coordinadora confirmada (${r.sid ? `ahora es ${r.sid}` : 'no hay ninguna confirmada viva'}): dejo de esperar`;
  // desde la última lectura que dijo que sí, sea cual sea la mezcla de las que siguieron
  if (!Number.isFinite(reads.unsureSince)) reads.unsureSince = now;
  if (now - reads.unsureSince >= OWNER_WAIT_UNSURE_MAX_MS) {
    return { lines: [], stop: true, why: why || `no pude saber si esta sesión sigue siendo la coordinadora en ${Math.round(OWNER_WAIT_UNSURE_MAX_MS / 60000)} minutos (${r.unknown}): dejo de esperar` };
  }
  if (r.unknown) {
    // una lectura que no se pudo hacer no confirma ni desmiente la anterior: corta la seguidilla de las que dicen que no
    delete reads.noSince;
    return { lines: [], unsure: true, why: r.unknown };
  }
  if (!Number.isFinite(reads.noSince)) { reads.noSince = now; return { lines: [], unsure: true, why }; }
  return now - reads.noSince >= goneMs ? { lines: [], stop: true, why } : { lines: [], unsure: true, why };
}

// ¿owner-wait arranca? Sí si `me` es la coordinadora, y también si la lectura no se pudo hacer: no es «no hay», y el
// bucle la repite (coordinatorGone).
function coordinatorAtStart(home, me) {
  const r = coordinatorReading(home);
  return r.sid === me || !!r.unknown;
}

module.exports = { coordinatorReading, coordinatorGone, coordinatorAtStart, OWNER_WAIT_GONE_MS, OWNER_WAIT_UNSURE_MAX_MS };
