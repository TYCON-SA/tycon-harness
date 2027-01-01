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
 *
 * Y otra lectura, la de `open` y `relaunch`: ¿la cuenta de Claude de la consola, con la que corren las sesiones de fondo,
 * es la de la aplicación? (`withAccountNotice`, T-2735.)
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { claudeDir, stateDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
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

// cuánto se espera a que Claude Code diga la cuenta de la consola
const ACCOUNT_TIMEOUT_MS = 5000;
// la cuenta de la aplicación, que la consulta no hereda: sin una cuenta anotada en la consola, Claude Code contesta con la
// de estas variables, y se compararía la aplicación consigo misma
const APP_ACCOUNT = ['CLAUDE_CODE_USER_EMAIL', 'CLAUDE_CODE_ACCOUNT_UUID', 'CLAUDE_CODE_ORGANIZATION_UUID'];
// cuántas sesiones que ya vieron el «no medido» se recuerdan
const UNMEASURED_KEPT = 20;
const sameForm = (mail) => (typeof mail === 'string' ? mail.trim().toLowerCase() : '');

/** El correo de la cuenta de la consola, `{ mail }`, o `{ why }` si no se pudo saber. Nunca devuelve lo que dijo el comando. */
function consoleAccount({ bin, prefix = [] }, { env: whole, timeout }) {
  const env = Object.fromEntries(Object.entries(whole).filter(([k]) => !APP_ACCOUNT.includes(k.toUpperCase())));
  // SIGKILL: con el corte de fábrica, uno que no hace caso se espera hasta que termine, y el tope no sería un tope
  const r = spawnSync(bin, [...prefix, 'auth', 'status'], { encoding: 'utf8', timeout, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env });
  if (r.error) return { why: r.error.code === 'ETIMEDOUT' ? `Claude Code no contestó en ${timeout / 1000} s` : `no pude lanzar Claude Code (${r.error.code || 'sin código'})` };
  let said = null;
  try { said = JSON.parse(r.stdout); } catch { /* no es el JSON esperado: abajo */ }
  const mail = sameForm(said && said.email);
  if (mail) return { mail };
  return { why: said || r.status === 0 ? 'la consola no dice su cuenta' : 'claude auth status falló' };
}

/**
 * Corre `launch(opts)` (`open` o `relaunch`) y suma a su mensaje un renglón si la cuenta de la consola no es la de la
 * aplicación: las sesiones de fondo usan la de la consola, y se frenan por el tope de esa cuenta sin que se vea en la
 * aplicación. Avisa, no frena: el resultado queda igual. Mira después del lanzamiento, con el candado de las aperturas
 * suelto, y sólo si `launch` anotó en `opts.used.launcher` el Claude Code que eligió. Sólo desde la aplicación de
 * escritorio: una sesión de fondo hereda la variable del correo y puede tenerla vieja. Sin uno de los dos correos dice «no
 * medido» una vez por sesión que llama. Ningún correo va al mensaje ni al disco.
 */
function withAccountNotice(opts, launch, launchEnv) {
  const env = opts.env || process.env;
  if (env.CLAUDE_CODE_ENTRYPOINT !== 'claude-desktop') return launch(opts);
  const used = {};
  const r = launch({ ...opts, used });
  if (!used.launcher || used.launcher.error) return r;
  const app = sameForm(env.CLAUDE_CODE_USER_EMAIL);
  const its = app ? consoleAccount(used.launcher, { env: launchEnv(), timeout: opts.accountTimeoutMs || ACCOUNT_TIMEOUT_MS }) : { why: 'la aplicación no dice la suya' };
  if (its.mail === app) return r;
  const add = (line) => ({ ...r, message: `${r.message.replace(/([^.!?])$/, '$1.')} ${line}` });
  if (its.mail) return add('Ojo: la cuenta de Claude de la consola no es la de la aplicación, y las sesiones de fondo usan la de la consola: se pueden frenar por el tope de esa cuenta. Para igualarlas, con el sí de la persona, corré claude auth login: ella sólo autoriza en el navegador.');
  // la marca lleva los números de las sesiones que ya lo vieron; sin poder leerla o escribirla, el renglón se repite
  const mark = path.join(stateDir(opts.home || require('os').homedir()), 'coordination', 'account-unmeasured.json');
  const sid = String(opts.sessionId || env.CLAUDE_CODE_SESSION_ID || '');
  let sids = [];
  try { sids = JSON.parse(fs.readFileSync(mark, 'utf8')).sids.map(String); } catch { /* todavía no se dijo */ }
  if (sid && sids.includes(sid)) return r;
  try { fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, `${JSON.stringify({ sids: [...sids, sid].slice(-UNMEASURED_KEPT) })}\n`); } catch { /* se repite */ }
  return add(`La cuenta de la consola: no medido (${its.why}), así que no sé si es la de la aplicación. No lo repito en esta sesión.`);
}

module.exports = { withAccountNotice, coordinatorReading, coordinatorGone, coordinatorAtStart, OWNER_WAIT_GONE_MS, OWNER_WAIT_UNSURE_MAX_MS };
