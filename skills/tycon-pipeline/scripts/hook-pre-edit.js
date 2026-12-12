#!/usr/bin/env node
// tycon hook entry — PreToolUse matcher Edit|Write.
// Path único para que el installer lo registre como hook plano (sin args).
// Corre los controles de antes de editar en UN solo proceso node. Ver dispatch.js.
// Si el despachador no carga o tira, la edición no pasa: con el despachador roto no corrió ningún control, y antes de
// editar es la única barrera de varios de ellos. Sin dispatch.js no hay de dónde sacar la carpeta del registro: sólo
// stderr.
const unaLinea = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

// El reloj común (lib/gate-clock.js): los controles corren en un hilo y, si no alcanzan a decidir en su tope (50 s,
// TYCON_PRE_EDIT_TIMEOUT_S, de 1 a 50), la edición no pasa. Sin el reloj, la herramienta los cortaría a los 600 s y la
// edición pasaría sin mirar. Si el hilo se cae sin decidir, la red de abajo (`modo: 'net'`) frena la edición, como frena
// un despachador que tira. Si la biblioteca del reloj no carga, decide como antes, sin reloj.
const { isMainThread, workerData } = require('worker_threads');
if (isMainThread) {
  let reloj = null;
  try { reloj = require('./lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_PRE_EDIT_TIMEOUT_S, 50),
      nombre: 'hook-pre-edit', que: 'los controles de antes de editar' });
    return;
  }
} else if (workerData && workerData.modo === 'net') {
  try { require('./dispatch.js').logDispatchFailure(null, 'closed', workerData.falla); } catch { /* el registro es ayuda, no la decisión */ }
  try {
    require('fs').writeSync(2, `⛔ los controles de antes de editar se cayeron sin decidir (${unaLinea(workerData.falla)}): esta edición no pasa. Reparalo: /tycon-harness dice si el arnés quedó bien instalado\nCómo seguir: hacé ese arreglo y volvé a intentar la edición.\n`);
  } catch { /* sin dónde decirlo, frena igual */ }
  process.exit(2);
}

let d;
try {
  d = require('./dispatch.js');
} catch (e) {
  process.stderr.write(`⛔ el despachador de ediciones no carga (${unaLinea(e)}): esta edición no pasa. Reparalo: /tycon-harness\nCómo seguir: hacé ese arreglo y volvé a intentar la edición.\n`);
  process.exit(2);
}
try {
  d.dispatch('pre-edit');
} catch (e) {
  try { d.cerrarConsumos({ paso: false }); } catch { /* las firmas reservadas quedan como estén */ }
  try { d.logDispatchFailure(null, 'closed', e); } catch { /* el registro es ayuda, no la decisión */ }
  process.stderr.write(`⛔ el despachador de ediciones tiró (${unaLinea(e)}): esta edición no pasa. Reparalo: /tycon-harness dice si el arnés quedó bien instalado\nCómo seguir: hacé ese arreglo y volvé a intentar la edición.\n`);
  process.exit(2);
}
