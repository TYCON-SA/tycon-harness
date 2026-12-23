#!/usr/bin/env node
'use strict';
/**
 * session-collision-guard.js — avisa al abrir una sesión donde ya hay otra viva sobre el MISMO checkout.
 *
 * ── EL CASO QUE CUBRE ────────────────────────────────────────────────────────────────
 * Dos sesiones de chat trabajan en el mismo clon. Una hace `git add <sus archivos>` + `git commit`, y el commit se
 * lleva una DELECIÓN que la otra dejó en el índice. Si la otra ya commiteó encima, un `--amend` cae sobre el commit
 * ajeno. Si la otra cambia de rama (`checkout -b story/...`), el siguiente commit de la primera cae en ESA rama, no
 * en main. Nada da error: git hace exactamente lo que se le pide, sobre un estado que otra sesión está cambiando.
 *
 * ── QUÉ HACE ────────────────────────────────────────────────────────────────────────────────────
 * Ninguna sesión sabe de la otra: cada chat arranca sin historia de los demás. Al abrir, este gancho (SessionStart) mira
 * el DISCO y nombra a la otra: quién, por qué cuenta como viva y qué pidió su último prompt. Ve también a la sesión con
 * un subagente en vuelo o con su corrida abierta, y le pide al agente que se lo diga a la persona (el texto de un
 * SessionStart le llega al agente, no a la persona). Avisa, no frena. Con cualquier otro evento sale sin hacer nada.
 *
 * Ventana: TYCON_SESSION_GUARD_MIN (3 minutos). Off: TYCON_SESSION_GUARD=0. Ante lo que no pueda leer, deja pasar.
 */
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.env.TYCON_SESSION_GUARD === '0') process.exit(0);

let raw = '';
try { raw = fs.readFileSync(0, 'utf8'); } catch { process.exit(0); }
// La regla de rutas del pipeline, si está: este hook viaja suelto, y sin ella el evento queda como viene, como antes de
// usarla. Sólo la pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla al cargar, sigue saliendo.
function nativeEvent(evento) {
  let formas = null;
  try { formas = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
  }
  return formas ? formas.nativeEvent(evento) : evento;
}
let entrada;
try { entrada = JSON.parse(raw); } catch { process.exit(0); }
const payload = nativeEvent(entrada);
if (!payload || typeof payload !== 'object') process.exit(0);

const evento = payload.hook_event_name;
if (evento !== 'SessionStart') process.exit(0);
const cwd = payload.cwd || process.cwd();
const sessionId = String(payload.session_id || '');
const transcriptPath = payload.transcript_path ? String(payload.transcript_path) : '';

// ── dónde están las otras sesiones ───────────────────────────────────────────────────────────────
// El criterio vive en scripts/lib/live-sessions.js: las transcripciones, sus subagentes y los marcadores del pipeline.
const live = require(path.join(__dirname, '..', 'lib', 'live-sessions.js'));
// por qué cuenta como viva (su transcripción, un subagente suyo o su corrida abierta), con la hora o la historia de
// respaldo si la sesión no trae el motivo
const porQue = (v) => [v.why || (v.min != null ? `hace ${v.min} min` : ''),
  v.story && !(v.why || '').includes(`historia ${v.story}`) ? `historia ${v.story}` : ''].filter(Boolean).join(' — ');
const lista = (vivas) => vivas.map((v) => `   · sesión ${v.id.slice(0, 8)}${porQue(v) ? ` — ${porQue(v)}` : ''}${v.lastPrompt ? ` — último pedido: «${v.lastPrompt}»` : ''}`).join('\n');

const raiz = live.raizDelRepo(cwd);
if (!raiz) process.exit(0);
// `extras`: el cwd tal como lo ve la sesión (/var/… en macOS); `raizDelRepo` devuelve la ruta real (/private/var/…)
const r = live.others({ root: raiz, selfSessionId: sessionId, selfTranscript: transcriptPath, now: Date.now(), home: os.homedir(), extras: [cwd], sources: {} });
if (!r.sessions.length) {
  // no poder mirar no es «no hay nadie»: se dice en una línea, sin frenar la apertura
  if (!r.seen.transcripts && !r.seen.markers) console.log(`⚠️ session-guard: no pude ver si hay otra sesión en este checkout: ${r.problems.join('; ')}`);
  process.exit(0);
}
const consejo = live.noOwnCopy(raiz)
  ? `En ${path.basename(raiz)} no se crea una copia propia (guides/git-worktrees.md §1): acá UNA sola sesión toca git a la vez. Coordiná con la otra (o esperala).`
  : 'Si arrancás una historia, `pipeline.js start` la lleva a su propia copia de trabajo. Si no, coordiná con esa sesión antes de tocar git.';
console.log(`⚠️ session-guard: ya hay ${r.sessions.length} otra(s) sesión(es) viva(s) sobre este mismo checkout (${raiz}):\n${lista(r.sessions)}\n   ${consejo}\n   Decile a la persona en una línea que hay otra sesión en este checkout.`);
