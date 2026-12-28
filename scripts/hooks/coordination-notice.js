#!/usr/bin/env node
/**
 * coordination-notice.js — hook `UserPromptSubmit`: el aviso del tope de sesiones y de las firmas viejas, sólo para la
 * coordinadora, y el de la lista de firmas. Hook `SessionStart`: después de compactar o de limpiar la conversación, le
 * pide a la coordinadora que lea sus reglas otra vez; si limpiarla le quitó la designación, le dice cómo recuperarla.
 * En cualquier sesión, un mensaje tipeado por la persona borra la marca del dueño ausente (lib/owner-away.js), aun con el
 * aviso apagado.
 *
 * En cada turno de la sesión designada como coordinadora (guides/coordination.md) cuenta las sesiones que trabajan.
 * En el tope dice quiénes son; pasado el tope, por cuánto y cuál trabaja hace menos. Debajo del tope, nada. Las firmas
 * por la terminal que esperan hace más de un día salen en una línea, una vez por día. Sin suite completa en curso y con
 * sesiones que anotaron que esperan su turno (de suite, de portón), nombra a la que espera hace más para que arranque. Con
 * la lista de firmas encendida, si escribió la persona y hay renglones sin avisar, pide pasarlos de a uno: a la
 * coordinadora viva o, sin ella, a la sesión destino de cada uno. Con coordinadora confirmada y viva, lo que la persona
 * tipea en otra sesión se anota para ella (sólo el mensaje de la persona, nunca uno envuelto ni el encargo de una sesión de
 * fondo), y en su turno le llega, con las sesiones que le preguntaron algo a la persona en su pestaña. Cualquier otra
 * sesión no ve nada. A la coordinadora viva también le avisa si en su turno anterior le pasó al dueño un comando de firma
 * por terminal, o si una sesión le mandó uno (lib/terminal-offer.js). Cada renglón del turno sale una vez por hecho y
 * vuelve sólo si cambia; después de compactar o limpiar, otra vez (T-1028). Sin coordinadora
 * designada, o en otra sesión, el hook calla. El
 * tope no abre conversaciones; la lista mira la de esta sesión, sólo en una de fondo, para no contar su encargo como la persona.
 * En Windows, al arrancar, compactar o limpiar, toda sesión recibe un renglón: antes de una firma de la persona, el
 * cuadro se pide con `owner-decisions.js show -- <comando>` (sin la negativa del freno primero); con la lista de firmas
 * prendida y la coordinadora viva, no sale.
 * Un error propio nunca frena el turno. Opt-out: TYCON_COORDINATION_NOTICE=0
 */

'use strict';

try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const path = require('path');
const fs = require('fs');

let event = {};
let leido = true;
try {
  const stdin = fs.readFileSync(0, 'utf8');
  event = stdin ? JSON.parse(stdin) : {};
} catch {
  leido = false;
}

/**
 * La marca del dueño ausente se borra cuando escribe la persona. Va antes del opt-out: apagar el aviso, o la caja del
 * banco, no deja la marca puesta con el dueño de vuelta. Sólo la tipeada en esta sesión, nunca un mensaje envuelto ni el
 * encargo de una sesión de fondo. El gancho corre antes de que la conversación anote quién escribió el mensaje: lo anota
 * pendiente (owner-away.js `noteTyped`) y la marca se borra cuando la conversación confirma que lo tipeó la persona
 * (owner-away.js `get`, acá mismo si ya lo anotó, o en la próxima consulta). Un turno programado (el despertador de un
 * `/loop`, un cron) no la borra.
 */
function borrarLaMarcaSiEscribioLaPersona() {
  if (!leido || event.hook_event_name !== 'UserPromptSubmit' || event.turn_id) return;
  const sid = event.session_id || event.sessionId;
  if (!sid) return;
  const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
  const marca = require(path.join(__dirname, '..', 'lib', 'owner-away.js'));
  const g = marca.get({ home });
  if (g.problem) process.stderr.write(`coordination-notice: la marca de ausente: ${g.problem}\n`);
  // una marca que no se pudo confirmar contra el registro también se borra: que escribió la persona no depende de él
  if (!g.mark && !g.unconfirmed) return;
  const lista = require(path.join(__dirname, '..', 'lib', 'signature-list.js'));
  const s = lista.sesiones(home).mapa.get(sid);
  const kind = s ? s.kind || 'interactive' : null;
  // en la app de escritorio, lo que escribe la persona puede llegar con un aviso de la app adelante: para la marca cuenta
  // lo que sigue, y queda pendiente hasta que la conversación lo confirme. Nunca en una sesión de fondo
  const propio = kind && kind !== 'bg' && kind !== 'background' ? require(path.join(__dirname, '..', 'lib', 'owner-approvals.js')).textoTrasElAvisoDeLaApp(event.prompt) : null;
  if (!lista.esDeLaPersona({ prompt: propio === null ? event.prompt : propio, kind, transcript: event.transcript_path })) return;
  marca.noteTyped({ home, sesion: sid, prompt: String(event.prompt), transcript: event.transcript_path });
  const r = marca.get({ home });
  if (r.problem && r.problem !== g.problem) process.stderr.write(`coordination-notice: la marca de ausente: ${r.problem}\n`);
}
try { borrarLaMarcaSiEscribioLaPersona(); } catch (e) {
  try { process.stderr.write(`coordination-notice: la marca de ausente: ${String((e && e.message) || e).split('\n')[0]}\n`); } catch { /* nada */ }
}

// Las corridas del banco lanzan `claude -p`: un aviso acá se leería como parte del caso.
if (process.env.TYCON_EVAL_SANDBOX === '1' || process.env.TYCON_COORDINATION_NOTICE === '0') process.exit(0);

function main() {
  // Sin el evento no se sabe qué sesión es, y el aviso es sólo para la coordinadora: no hay a quién decírselo.
  if (!leido) return;
  const sessionId = event.session_id || event.sessionId || null;
  if (!sessionId) return;
  const { capNotice, guideNotice, listNotice, recordOwnerReply, forgetSaidLines } = require(path.join(__dirname, '..', 'tools', 'coordination.js'));
  const notices = [];
  if (event.hook_event_name === 'SessionStart') {
    // lo dicho antes de compactar o limpiar ya no está en la conversación: el próximo turno lo dice otra vez (T-1028)
    if ((event.source === 'compact' || event.source === 'clear') && typeof forgetSaidLines === 'function') forgetSaidLines({ sessionId, env: process.env });
    notices.push(guideNotice({ sessionId, env: process.env, source: event.source, title: event.session_title, transcript: event.transcript_path }));
    // en Windows, en toda sesión: antes de una firma de la persona, `show -- <comando>` da el cuadro sin la negativa del
    // freno. Sale también después de compactar o limpiar; con la lista y la coordinadora viva, no (owner-decisions.js)
    try {
      const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
      notices.push(require(path.join(__dirname, '..', 'lib', 'owner-decisions.js')).renglonDeArranque({ casa: home }));
    } catch (e) { process.stderr.write(`coordination-notice: el renglón del cuadro en Windows: ${String((e && e.message) || e).split('\n')[0]}\n`); }
  } else {
    // lo que la persona le escribe a esta sesión le llega a la coordinadora en su turno; esta sesión no ve nada. Codex no:
    // su mensaje no se puede confirmar en una conversación de Claude. Un error propio no frena el mensaje
    if (event.hook_event_name === 'UserPromptSubmit') {
      try { recordOwnerReply({ sessionId, env: process.env, prompt: event.prompt, transcript: event.transcript_path, turnId: event.turn_id }); } catch (e) {
        process.stderr.write(`coordination-notice: no pude anotar el mensaje para la coordinadora: ${String((e && e.message) || e).split('\n')[0]}\n`);
      }
    }
    // el modo de permisos de este turno, como lo da Claude Code: el aviso de las sesiones en otro modo lo compara (T-719)
    notices.push(capNotice({ sessionId, env: process.env, permissionMode: event.permission_mode }));
    // Codex firma por terminal: no entra a la lista
    if (!event.turn_id) notices.push(listNotice({ sessionId, env: process.env, prompt: event.prompt, transcript: event.transcript_path }));
    // un comando de firma por terminal que la coordinadora le pasó al dueño, o que una sesión le mandó para él (T-453).
    // Sólo en la coordinadora viva, y no en Codex, donde la terminal es la vía
    if (!event.turn_id && event.hook_event_name === 'UserPromptSubmit') {
      try {
        const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
        if (require(path.join(__dirname, '..', 'lib', 'signature-list.js')).coordinadoraViva(home) === sessionId) {
          notices.push(require(path.join(__dirname, '..', 'lib', 'terminal-offer.js')).aviso({ transcript: event.transcript_path, prompt: event.prompt }));
        }
      } catch (e) { process.stderr.write(`coordination-notice: no pude mirar los comandos de terminal: ${String((e && e.message) || e).split('\n')[0]}\n`); }
    }
  }
  const notice = notices.filter(Boolean).join('\n');
  if (notice) process.stdout.write(`<system-reminder>\n${notice}\n</system-reminder>\n`);
}

try { main(); } catch (e) {
  // Sólo la coordinadora llega hasta acá con algo que decir; un error inesperado va a stderr, que el turno no lee.
  try { process.stderr.write(`coordination-notice: ${String((e && e.message) || e).split('\n')[0]}\n`); } catch { /* nada */ }
}
process.exit(0);
