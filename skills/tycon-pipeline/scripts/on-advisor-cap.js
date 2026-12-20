#!/usr/bin/env node
'use strict';
/**
 * on-advisor-cap.js — PreToolUse (Task | Agent; en Codex collaborationspawn_agent): el tope de vueltas de revisores
 * también vale para un revisor lanzado a mano.
 *
 * Responsabilidad: al tope de vueltas de una corrida, negar el lanzamiento de un revisor del set que no es de la vuelta
 * abierta (o que ya se lanzó en ella): lanzarlo con la herramienta de agentes sacaba una vuelta más sin pasar por el
 * guion, sin foto y sin la firma del dueño. Sale 2 con el cartel del tope; en todo lo demás, 0.
 *
 * Es un freno: va sólo en el perfil completo. El que anota los lanzamientos (on-advisor-run.js, en los dos perfiles) no
 * anota el que este gancho niega, así que sin el freno ese revisor corre pero no cuenta como revisado. La regla vive en
 * on-advisor-run.js (`frenoDelTope`), una sola vez para los dos. Un fallo propio deja pasar: el gancho no rompe un
 * lanzamiento por un error suyo.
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
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

// El reloj común (lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir en su tope (50 s,
// TYCON_ADVISOR_CAP_TIMEOUT_S, de 1 a 50), el revisor no se lanza. Sin el reloj, la herramienta lo cortaría a los 600 s
// y el revisor se lanzaría sin mirar el tope. Si la biblioteca del reloj no carga, decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('./lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_ADVISOR_CAP_TIMEOUT_S, 50),
      nombre: 'on-advisor-cap', que: 'el freno del tope de revisores', siCae: 'pasa' });
    return;
  }
}
const fs = require('fs');
const { frenoDelTope, advisorDelEvento } = require('./on-advisor-run.js');

function main() {
  let event;
  try {
    const stdin = fs.readFileSync(0, 'utf8');
    event = stdin ? require('./lib/path-resolver.js').nativeEvent(JSON.parse(stdin)) : null;
  } catch { return null; }
  if (!event || (event.hook_event_name && event.hook_event_name !== 'PreToolUse')) return null;
  const advisor = advisorDelEvento(event);
  if (!advisor) return null;
  return frenoDelTope({ sessionId: event.session_id, advisor, toolUseId: typeof event.tool_use_id === 'string' ? event.tool_use_id : null });
}

module.exports = { main };

if (require.main === module) {
  let negado = null;
  try { negado = main(); } catch { /* fail-safe */ }
  if (negado) {
    process.stderr.write(negado);
    process.exit(2);
  }
  process.exit(0);
}
