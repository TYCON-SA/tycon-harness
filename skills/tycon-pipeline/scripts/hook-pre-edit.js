#!/usr/bin/env node
// tycon hook entry — PreToolUse matcher Edit|Write.
// Path único para que el installer lo registre como hook plano (sin args).
// Corre los controles de antes de editar en UN solo proceso node. Ver dispatch.js.
// Si el despachador no carga o tira, la edición no pasa: con el despachador roto no corrió ningún control, y antes de
// editar es la única barrera de varios de ellos. Sin dispatch.js no hay de dónde sacar la carpeta del registro: sólo
// stderr.
const unaLinea = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

// Todo git de los controles, en el hilo y en los procesos que lancen, lee los objetos de verdad: sin reemplazos
// (`git replace`) ni injertos, que muestran otro commit que el de verdad (T-1889). Sin la biblioteca común (las skills en
// un clon aparte), al menos sin los reemplazos.
try { require(require('path').join(__dirname, '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).useRealObjects(); } catch { process.env.GIT_NO_REPLACE_OBJECTS = '1'; }

// El reloj común (lib/gate-clock.js): los controles corren en un hilo y, si no alcanzan a decidir en su tope (50 s,
// TYCON_PRE_EDIT_TIMEOUT_S, de 1 a 50), la edición no pasa. Sin el reloj, la herramienta los cortaría a los 600 s y la
// edición pasaría sin mirar. Si el hilo se cae sin decidir, la red de abajo (`modo: 'net'`) frena la edición, como frena
// un despachador que tira. Si la biblioteca del reloj no carga, decide como antes, sin reloj.
// Al vencer, las firmas del dueño que un control reservó y el despachador no alcanzó a cerrar vuelven a su lugar: la
// edición no pasó, y sin esto la firma quedaría perdida (el hilo avisa cada una al reservarla, owner-window.js).
const { isMainThread, workerData } = require('worker_threads');
if (isMainThread) {
  try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
  let reloj = null;
  try { reloj = require('./lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    const devolverFirmas = (motivo, notas) => {
      const lista = (notas || []).map((n) => n && n.reserva).filter((r) => r && require('fs').existsSync(r.reservado));
      if (!lista.length) return null;
      try {
        const ow = require(require('path').join(__dirname, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
        // ENOENT: el despachador la cerró justo antes de parar; no hay qué devolver
        for (const { f, error } of ow.confirmarConsumos(lista, { paso: false })) if (error !== 'ENOENT') require('fs').writeSync(2, `⚠ la firma ${require('path').basename(f)} no se pudo devolver (${error}): queda reservada, no se reusa\n`);
      } catch (e) { try { require('fs').writeSync(2, `⚠ las firmas reservadas no se pudieron devolver (${unaLinea(e)}): quedan reservadas\n`); } catch { /* sin dónde decirlo */ } }
      return null;
    };
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_PRE_EDIT_TIMEOUT_S, 50),
      nombre: 'hook-pre-edit', que: 'los controles de antes de editar', alVencer: devolverFirmas });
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
