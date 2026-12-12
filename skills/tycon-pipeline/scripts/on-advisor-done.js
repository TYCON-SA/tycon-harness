#!/usr/bin/env node
/**
 * tycon-pipeline SubagentStop hook — anota los críticos que reportó un revisor, apenas termina.
 *
 * `on-advisor-run.js` anota el LANZAMIENTO de cada revisor (antes de la herramienta). Lo que contestó lo leía sólo el
 * agente, que después arma findings.json: podía omitir un crítico o rebajarlo. Este gancho lee la respuesta del revisor
 * cuando termina, sin pasar por el agente, y la anota en el registro de críticos reportados (lib/reported-criticals.js).
 *
 * Por qué `SubagentStop` y no el gancho de después de la herramienta de agentes: el pipeline lanza los revisores en
 * segundo plano, y en ese caso la herramienta vuelve al lanzar, sin el reporte. `SubagentStop` trae `agent_type`,
 * `agent_transcript_path` y `last_assistant_message`. Los revisores no escriben archivos (sólo leen): el detalle que el
 * orquestador deja en la carpeta de la corrida lo escribe él, y no sirve. Se leen las palabras del revisor, de su
 * transcripción (con lo que haya entregado con la herramienta de entrega, `SubagentHandback`) y `last_assistant_message`.
 *
 * Sólo anota un revisor del set de la vuelta: uno que tiene su lanzamiento en el registro sin reporte, o el mismo agente
 * (`agent_id`) que contesta otra vez —por ejemplo con el detalle que le pidieron—, cuyos críticos se suman. Los demás
 * agentes no le interesan. Una transcripción que no pudo leer la anota como ilegible, con el motivo. Si no puede leer el
 * registro, no sabe de qué salida es la respuesta: no anota nada y lo dice en la salida de errores; el cierre ve la salida
 * sin reporte y frena.
 *
 * El renglón de veredicto, pedido una vez: un revisor del set que cerró sin él (o sin texto, sin que fallara la lectura)
 * recibe `{ decision: 'block', reason }` con el pedido de ese renglón, y sigue en su mismo contexto (probado: el mismo
 * agente sigue y el gancho vuelve a correr con `stop_hook_active`). Lo que dice después se anota en la misma vuelta. Una
 * vez por agente: con su `verdict-retry` anotado o con `stop_hook_active`, no se pide de nuevo. Sale 0 siempre, y
 * cualquier falla al decidir el pedido sale sin `decision`: nunca deja a un subagente sin poder terminar por un error suyo.
 */

if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');

/** El tipo de agente: el del evento o, sin él, el del `.meta.json` de su transcripción. */
function agentTypeOf(event) {
  if (event && typeof event.agent_type === 'string' && event.agent_type) return event.agent_type;
  const t = event && event.agent_transcript_path;
  if (!t) return null;
  try { return JSON.parse(fs.readFileSync(String(t).replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || null; } catch { return null; }
}

/**
 * Lo que dijo el revisor, de su transcripción: todos los mensajes del asistente (son del revisor; los del usuario son el
 * pedido del orquestador), con lo que haya entregado con la herramienta de entrega. Si después le pidieron el detalle,
 * su respuesta está en la misma transcripción y se suma. `{ text, error? }`.
 */
function reportFromTranscript(file) {
  if (!file) return { text: '', error: 'el evento no trae la transcripción del revisor' };
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return { text: '', error: `no pude leer la transcripción del revisor (${e.code || e.message})` }; }
  const partes = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    const m = d && d.message;
    if (!m || m.role !== 'assistant') continue;
    const content = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }];
    for (const c of content) {
      if (c && c.type === 'text' && c.text) partes.push(c.text);
      if (c && c.type === 'tool_use' && c.name === 'SubagentHandback' && c.input && c.input.message) partes.push(String(c.input.message));
    }
  }
  return { text: partes.join('\n') };
}

function main() {
  let event;
  try { event = JSON.parse(fs.readFileSync(0, 'utf8') || 'null'); } catch { return; }
  if (!event) return;
  const advisor = agentTypeOf(event);
  if (!advisor) return;
  const { stateDir } = require('./lib/state-dir.js');
  const { sessionIdFileKey } = require('./lib/session-id.js');
  const rc = require('./lib/reported-criticals.js');
  const dir = stateDir(os.homedir());
  const sessionKey = sessionIdFileKey(event.session_id);
  const agentId = typeof event.agent_id === 'string' && event.agent_id ? event.agent_id : null;
  let lines;
  try { lines = rc.readSessionStrict(dir, sessionKey); } catch (e) {
    process.stderr.write(`on-advisor-done: no pude leer el registro de críticos (${(e && (e.code || e.message)) || e}); el reporte de ${advisor} no quedó anotado y el cierre lo va a pedir\n`);
    return;
  }
  const launch = rc.launchFor(lines, advisor, agentId);
  if (!launch) return;
  const fromTranscript = reportFromTranscript(event.agent_transcript_path);
  const lastMessage = typeof event.last_assistant_message === 'string' ? event.last_assistant_message : '';
  const text = [fromTranscript.text, lastMessage].filter(Boolean).join('\n');
  const rep = rc.recordReport({
    stateDir: dir, sessionKey, advisor, agentId, iter: launch.iter, story: launch.story, run: launch.run, source: 'subagent-stop',
    text, error: text ? null : (fromTranscript.error || 'el revisor terminó sin texto'),
  });
  const aviso = veredictoSinCambios({ rc, lines, rep, advisor, agentId, dir, sessionKey, launch });
  const pedido = pedirElRenglon({ rc, event, rep, lines, launch, advisor, agentId, dir, sessionKey, transcriptError: fromTranscript.error });
  return aviso ? { ...(pedido || {}), systemMessage: aviso } : pedido;
}

/**
 * El mismo agente que contesta otra vez con otro veredicto sin que haya cambiado el código desde su respuesta anterior
 * (5.8 del reporte de fricción de un dev): un veredicto que se mueve sin cambios no es una comprobación. Se compara la
 * cuenta de críticos por regla de su último reporte legible con la del nuevo; si cambió, suba o baje, y el marcador no
 * anota ninguna edición después del reporte anterior, queda un renglón `verdict-changed` en el registro y el aviso.
 * Null si no aplica, o si no se pudo mirar (sin marcador no se sabe si cambió el código: no se avisa).
 */
function veredictoSinCambios({ rc, lines, rep, advisor, agentId, dir, sessionKey, launch }) {
  try {
    if (!rep || !rep.readable || !agentId) return null;
    const previos = (lines || []).filter((l) => l && l.kind === 'report' && l.advisor === advisor && l.agent_id === agentId && l.readable);
    const prev = previos[previos.length - 1];
    if (!prev) return null;
    // el veredicto de cada respuesta sola (`ultimo`): `criticals` es el mayor de toda la transcripción, que acumula
    if (!Array.isArray(prev.ultimo) || !Array.isArray(rep.ultimo)) return null;
    const cuenta = (lista) => lista.map((c) => `${c.rule}×${c.count}${c.preexistente ? ' (preexistente)' : ''}`).sort();
    const antes = cuenta(prev.ultimo);
    const ahora = cuenta(rep.ultimo);
    if (antes.join(',') === ahora.join(',')) return null;
    const m = require('./lib/repo-attrib.js').readMarkerFile(sessionKey);
    if (!m) return null;
    const desde = Date.parse(prev.ts);
    if (!Number.isFinite(desde)) return null;
    // una edición de código anotada después de la respuesta anterior: el veredicto pudo cambiar con razón. Las de otros
    // archivos (`code: false`) no cuentan
    const editado = (m.fileEvents || []).some((e) => e && e.code !== false && Number.isFinite(Date.parse(e.ts)) && Date.parse(e.ts) > desde);
    if (editado) return null;
    const total = (lista) => lista.reduce((n, x) => n + (/preexistente/.test(x) ? 0 : Number(String(x.split('×')[1]).split(' ')[0] || 0)), 0);
    const direccion = total(ahora) < total(antes) ? 'baja' : (total(ahora) > total(antes) ? 'sube' : 'cambia');
    const decir = (lista) => (lista.length ? lista.join(', ') : 'limpio');
    rc.recordVerdictChanged({ stateDir: dir, sessionKey, advisor, agentId, iter: launch.iter, story: launch.story, run: launch.run, antes, ahora, direccion });
    // la persona lo ve ahora; el orquestador, en el cierre de Hallazgos (reported-criticals.avisosDeVeredicto)
    return `⚠️ ${advisor} cambió su veredicto sin que cambiara el código (sin ediciones de código anotadas desde su respuesta anterior; antes: ${decir(antes)}; ahora: ${decir(ahora)}). `
      + 'Un veredicto que se mueve sin cambios no comprueba nada: quedó anotado en el registro de críticos, y lo que cuenta es una vuelta pedida con pipeline.js smart-reloop.';
  } catch (e) {
    try { process.stderr.write(`on-advisor-done: no pude comparar el veredicto de ${advisor} con el anterior (${(e && e.message) || e})\n`); } catch { /* nada */ }
    return null;
  }
}

/**
 * El pedido del renglón de veredicto, o null. Sólo a un agente del set, con su reporte ilegible por falta del renglón (o
 * sin texto) y no por un error de lectura, y una sola vez. Un error al decidir no pide nada.
 */
function pedirElRenglon({ rc, event, rep, lines, launch, advisor, agentId, dir, sessionKey, transcriptError }) {
  try {
    if (!rep || rep.readable || !agentId || transcriptError) return null;
    if (event.stop_hook_active === true) return null;
    if (rc.yaSePidio(lines, { advisor, agentId })) return null;
    rc.recordVerdictRetry({ stateDir: dir, sessionKey, advisor, agentId, iter: launch.iter, story: launch.story, run: launch.run });
    return { decision: 'block', reason: rc.VERDICT_REQUEST };
  } catch (e) {
    process.stderr.write(`on-advisor-done: no pude decidir el pedido del renglón de veredicto (${(e && e.message) || e}); el revisor termina como siempre\n`);
    return null;
  }
}

if (require.main === module) {
  try {
    const pedido = main();
    if (pedido) process.stdout.write(JSON.stringify(pedido));
  } catch (e) {
    // nunca frena el fin de un subagente; lo que falló queda dicho en la salida de errores
    try { process.stderr.write(`on-advisor-done: no pude anotar el reporte (${(e && e.message) || e})\n`); } catch { /* nada */ }
  }
  process.exit(0);
}

module.exports = { agentTypeOf, reportFromTranscript };
