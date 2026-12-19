'use strict';
/**
 * Los avisos para la persona que el freno de escrituras (on-bash-write-gate.js) arma cuando el comando pasa: el plan, el
 * crítico, los criterios, el criterio exceptuado, la oferta de la prueba con navegador, y lo que el freno no miró o el
 * aviso del código deprecado. Cada uno, si falla, se anota y se dice, y los demás siguen. Viven aparte para que el freno
 * quede debajo de su tope de tamaño (historia 10.32); no deciden nada: el comando ya pasó.
 */
const { resolveSessionId } = require('./session-id.js');

/** Los avisos, en orden: `[{ systemMessage, anotar() }]`. `logHookError` es el registro de fallas del freno. */
function avisosParaLaPersona(r, sinMirar, event, logHookError) {
  const avisos = [];
  // el código deprecado que se escribe por la terminal con `deprecated.edit: warn`
  if (r && r.aviso) avisos.push({ systemMessage: r.aviso, anotar() {} });
  if (sinMirar) avisos.push({ systemMessage: sinMirar, anotar() {} });
  let pedido;
  try {
    pedido = {
      command: event && event.tool_input && event.tool_input.command,
      sessionId: resolveSessionId(event && event.session_id), stateDir: require('./story-gate-io.js').DEFAULT_STATE_DIR,
    };
  } catch (e) {
    logHookError(e); process.stderr.write(`⚠️  no pude armar los avisos para mostrarlos (${e.message})\n`);
    return avisos;
  }
  try { const pd = require('./plan-display.js').planParaMostrar(pedido); if (pd) avisos.push(pd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el plan para mostrarlo (${e.message})\n`); }
  try { const cd = require('./critical-display.js').paraMostrar(pedido); if (cd) avisos.push(cd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el crítico para mostrarlo (${e.message})\n`); }
  try { const mc = require('./manual-checks.js').paraMostrar(pedido); if (mc) avisos.push(mc); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar los criterios para mostrarlos (${e.message})\n`); }
  try { const wd = require('./waiver-display.js').paraMostrar(pedido); if (wd) avisos.push(wd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el criterio para mostrarlo (${e.message})\n`); }
  try { const of = require('./browser-test.js').offerToShow(pedido); if (of) avisos.push(of); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude decidir si va la oferta de la prueba con navegador (${e.message})\n`); }
  return avisos;
}

module.exports = { avisosParaLaPersona };
