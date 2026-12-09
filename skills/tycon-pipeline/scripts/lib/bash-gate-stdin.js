'use strict';
// La lectura de la entrada estándar del freno de escrituras. Vive aparte para que on-bash-write-gate.js quede debajo
// del tope de tamaño; el freno la carga como una parte suya: si falta, frena y la nombra.
const fs = require('fs');

const ESPERA_SIN_DATOS_MS = 10;
/**
 * La entrada estándar hasta su cierre, o hasta que ya trae un objeto JSON entero: en macOS, una lectura bloqueante de
 * un socket unix a veces no se despierta cuando el que escribe cierra su lado, con todo el texto ya leído, y el freno
 * quedaba dormido hasta el corte del reloj. Claude Code y Codex mandan un solo objeto: con él entero, no hay más que
 * esperar, y lo que viniera después no se lee. Lo leído se sigue byte a byte (cadenas, escapes, llaves y corchetes) y
 * se prueba armarlo sólo cuando el primer valor se cierra fuera de una cadena: una vez por entrada. Los bytes de un
 * carácter de varios bytes son todos mayores que 0x7f y no se confunden con esos signos. Una entrada no bloqueante sin
 * datos todavía se espera de a poco: el reloj pone el tope.
 */
function leerEntradaEstandar(fd = 0) {
  const tramos = [];
  let total = 0;
  let profundidad = 0;
  let enCadena = false;
  let escape = false;
  const buf = Buffer.allocUnsafe(64 * 1024);
  for (;;) {
    let n;
    try { n = fs.readSync(fd, buf, 0, buf.length, null); } catch (e) {
      if (e && e.code === 'EOF') break;
      if (e && e.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ESPERA_SIN_DATOS_MS); continue; }
      throw e;
    }
    if (n === 0) break;
    tramos.push(Buffer.from(buf.subarray(0, n)));
    total += n;
    let cerro = false;
    for (let i = 0; i < n && !cerro; i++) {
      const b = buf[i];
      if (enCadena) {
        if (escape) escape = false;
        else if (b === 0x5c) escape = true;
        else if (b === 0x22) enCadena = false;
      } else if (b === 0x22) enCadena = true;
      else if (b === 0x7b || b === 0x5b) profundidad++;
      else if (b === 0x7d || b === 0x5d) { profundidad -= 1; cerro = profundidad === 0; }
    }
    if (!cerro) continue;
    const texto = Buffer.concat(tramos, total).toString('utf8');
    try { JSON.parse(texto); return texto; } catch { /* no es un objeto bien formado: se lee hasta el cierre */ }
    profundidad = Number.NEGATIVE_INFINITY;
  }
  return Buffer.concat(tramos, total).toString('utf8');
}

module.exports = { leerEntradaEstandar, ESPERA_SIN_DATOS_MS };
