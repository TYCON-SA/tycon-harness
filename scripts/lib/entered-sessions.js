'use strict';
/**
 * entered-sessions.js — las sesiones cerradas cuyo trabajo la oficina ya vio entrar a main, recordadas entre lecturas.
 *
 * POR QUÉ. La oficina (scripts/tools/work-in-progress.js, «A medio camino») mira con git las carpetas de cada sesión
 * cerrada para saber si su trabajo entró. Una sesión cerrada no cambia más: si ya entró, entró. Pero cada lectura
 * empezaba de cero —la de la coordinadora (`office.js --owner-waits`) es un proceso nuevo cada vez— y con decenas de
 * sesiones cerradas y la máquina cargada la lectura pasaba de 30 s (T-1905). Con esto, lo que ya se vio entrar no se
 * vuelve a preguntar.
 *
 * QUÉ GUARDA. `<estado>/office/entered-sessions.json`: `{ "<sid>": { "firma": "<huella>", "at": <ms> } }`. La huella
 * resume lo que se miró (los archivos de la sesión y la hora del último que tocó): si la sesión vuelve a trabajar
 * (retomada) o su lista cambia, la huella cambia y se vuelve a mirar. Se olvida lo de más de `KEEP_MS`, y nunca guarda
 * más de `MAX` sesiones.
 *
 * Si el archivo no se lee, no recuerda nada (se mira todo, como antes); si no se puede escribir, sigue sin recordar.
 * Dos procesos que escriben a la vez pueden perder un renglón: esa sesión se vuelve a mirar en la próxima lectura.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX = 1000;
const fileOf = (sdir) => path.join(sdir, 'office', 'entered-sessions.json');

/** La huella de lo que se miró de una sesión: sus archivos (sin orden) y la hora del último tocado. */
function signature(paths, newest) {
  const list = [...new Set((paths || []).filter((p) => typeof p === 'string'))].sort();
  return crypto.createHash('sha1').update(JSON.stringify([list, Number.isFinite(newest) ? newest : null])).digest('hex').slice(0, 16);
}

/** Lo recordado: `{ sid: { firma, at } }`; vacío si no hay archivo o no se lee. */
function read(sdir) {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(sdir), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** ¿Ya se vio entrar esta sesión con esta misma huella? */
function seen(memo, sid, firma) {
  const e = memo && sid != null ? memo[String(sid)] : null;
  return Boolean(e && typeof e === 'object' && e.firma === firma);
}

/** Recuerda que el trabajo de `sid` entró. Devuelve el registro nuevo, o null si no se pudo escribir. */
function remember(sdir, sid, firma, now = Date.now(), memo = null) {
  if (sid == null || !firma) return null;
  const cur = { ...(memo || read(sdir)) };
  cur[String(sid)] = { firma, at: now };
  const kept = Object.entries(cur)
    .filter(([, e]) => e && typeof e === 'object' && Number.isFinite(e.at) && now - e.at <= KEEP_MS)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX);
  const out = Object.fromEntries(kept);
  const file = fileOf(sdir);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(out)}\n`);
    fs.renameSync(tmp, file);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nada */ }
    return null;
  }
  if (memo) { for (const k of Object.keys(memo)) delete memo[k]; Object.assign(memo, out); }
  return out;
}

module.exports = { signature, read, seen, remember, fileOf, KEEP_MS, MAX };
