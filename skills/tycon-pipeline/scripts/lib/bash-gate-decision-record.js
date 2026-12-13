'use strict';
/**
 * bash-gate-decision-record.js — cada decisión del freno de escrituras por consola, en el registro común de los frenos
 * (`frenos.jsonl`, scripts/lib/guard-record.js), como los demás (T-1027).
 *
 * Qué se anota: cada freno, con la regla que lo explica (por el título del cartel); cada aviso de una carpeta que no
 * se miró; y cada paso de un comando con una forma de escribir a la vista. Los comandos que sólo leen no se anotan:
 * corren a cada rato y no hay nada que decidir. El denominador es «comandos que escriben».
 *
 * Sólo viaja la huella del comando (su sha256), nunca su texto: la guarda la lib común. Va por el mismo camino que los
 * frenos del cierre (closing-record.js): nunca tira, nunca escribe a la salida, nunca cambia lo que el freno decide. Sin
 * el arnés en la máquina no anota nada.
 */

const FRENO = 'on-bash-write-gate';

/** La regla de un freno, por el título de su cartel. Lo que no se reconoce es `otra`. */
function decisionDelBloqueo(cartel) {
  const t = String(cartel || '');
  if (/HISTORIA ESCRITA POR CONSOLA/.test(t)) return { freno: FRENO, regla: 'historia-por-consola', veredicto: 'bloqueo' };
  if (/ESTADO DEL PIPELINE|EJECUCIÓN PERDIDA|CERRÁ LA EJECUCIÓN/.test(t)) return { freno: FRENO, regla: 'estado-del-pipeline', veredicto: 'bloqueo' };
  if (/CONSTANCIA|constancia|FIRMA|firma|exención|fotos de lo protegido|acciones extra/.test(t)) return { freno: FRENO, regla: 'constancia', veredicto: 'bloqueo' };
  if (/CÓDIGO SIN CARRIL|CÓDIGO FUERA DEL GRUPO|CÓDIGO ANTES DEL PLAN|FUERA DE LA PARTE|ACCIÓN EXTRA ANTES/.test(t)) return { freno: FRENO, regla: 'carril', veredicto: 'bloqueo' };
  if (/GUARDAR/.test(t)) return { freno: FRENO, regla: 'guardar', veredicto: 'bloqueo' };
  return { freno: FRENO, regla: 'otra', veredicto: 'bloqueo' };
}

/**
 * La decisión que va al registro, o null si no hay nada que anotar. `r`: lo que devolvió el freno; `escribe`: si el
 * comando tiene una forma de escribir a la vista.
 */
function decisionDe(r, { escribe = false } = {}) {
  if (r && r.block) return decisionDelBloqueo(r.block);
  if (r && r.carpetasSinMirar) return { freno: FRENO, regla: 'carpeta-sin-resolver', veredicto: 'aviso' };
  if (escribe) return { freno: FRENO, regla: 'escritura', veredicto: 'paso' };
  return null;
}

/** Anota la decisión. Devuelve lo que devolvió la lib (para pruebas), o `{ escrito: false }`. */
function anotarDecision(r, { cmd, sesion, escribe } = {}) {
  try {
    const d = decisionDe(r, { escribe });
    if (!d) return { escrito: false, motivo: 'sin-decision' };
    return require('./closing-record.js').anotarCierre({ ...d, huella: typeof cmd === 'string' ? cmd : undefined, sesion });
  } catch {
    return { escrito: false, motivo: 'no-pudo' };
  }
}

/**
 * Lo que el gancho hace al decidir: anota la decisión y devuelve el aviso de las carpetas que no se miraron, o null.
 * Con un freno no hay aviso: el comando no corre.
 */
function alDecidir(r, event) {
  try {
    const U = require('./bash-gate-unresolved.js');
    const cmd = event && event.tool_input && event.tool_input.command;
    const sinMirar = r && r.block ? [] : U.sinMirar();
    anotarDecision(sinMirar.length ? { carpetasSinMirar: sinMirar } : r, { cmd, sesion: event && event.session_id, escribe: U.formaDeEscribir(cmd) });
    return sinMirar.length ? U.mensajeDelAviso(sinMirar) : null;
  } catch {
    return null;
  }
}

module.exports = { FRENO, decisionDe, decisionDelBloqueo, anotarDecision, alDecidir };
