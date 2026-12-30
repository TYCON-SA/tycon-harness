'use strict';
/**
 * held-file — en Windows, «todavía no»: un archivo o una carpeta que otro proceso está soltando, tiene abierto, o que mira
 * el antivirus, contesta EPERM, EACCES o EBUSY aunque el permiso esté. Con el disco cargado, tomar un candado que otro
 * acaba de soltar da eso y no EEXIST: quien espera sólo EEXIST abandona. En Mac y Linux esos códigos quieren decir que el
 * permiso falta de verdad, y se dicen en el acto.
 *
 * La usan los candados y los cambios de archivo del estado: las firmas, el tablero, la oficina, los tiempos, la espera de
 * la CI. El candado del instalador (scripts/setup/harness/lock.js) tiene el suyo: decide aunque falte el resto del árbol.
 */

const HELD_CODES = Object.freeze(['EPERM', 'EACCES', 'EBUSY']);
// lo que se espera si no se dice otra cosa: el tope del candado del instalador (lock.js, WIN_EPERM_RETRY_MS)
const HELD_WAIT_MS = 1000;
const NAP_MS = 20;

// las pruebas cambian la plataforma: la espera de Windows se mide en los tres sistemas
const forTests = { platform: () => process.platform };

/** ¿El error dice «todavía no»? Fuera de Windows, nunca. */
const isHeld = (e, platform = forTests.platform()) => platform === 'win32' && Boolean(e) && HELD_CODES.includes(e.code);

/** Corre `fn` y devuelve lo suyo. En Windows, con el archivo tomado, espera y reintenta hasta `waitMs`; después tira ese error. */
function whileHeld(fn, { waitMs = HELD_WAIT_MS, platform = forTests.platform() } = {}) {
  const t0 = Date.now();
  for (;;) {
    try { return fn(); } catch (e) { if (!isHeld(e, platform) || Date.now() - t0 >= waitMs) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, NAP_MS);
  }
}

module.exports = { HELD_CODES, HELD_WAIT_MS, forTests, isHeld, whileHeld };
