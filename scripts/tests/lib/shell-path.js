'use strict';
/**
 * shell-path.js — una ruta de Windows dentro del texto de un comando de consola, en la forma que la lee la consola.
 *
 * Bash lee cada `\` sin comillas como un escape: `C:\Users\x` le llega como `C:Usersx`. Ni bash ni el freno que lo
 * imita ven esa carpeta, y la prueba mide un comando que ningún agente escribe. Un agente en Windows escribe la ruta con
 * `/` (`C:/Users/x`), que bash y node leen igual. En Mac y Linux nada cambia: la ruta queda como está.
 *
 *   const { sh, shellPath } = require('<raíz>/scripts/tests/lib/shell-path.js');
 *   sh`mv ${origen} ${destino}/`     // cada ruta absoluta de Windows del medio va con `/`
 *   shellPath(ruta)                   // una sola ruta
 *
 * Sólo cambia las rutas absolutas de Windows (`C:\…`); el resto del comando y los demás valores quedan como están.
 */

require('./loose-tmp.js'); // corrida suelta, la prueba borra su carpeta temporal al salir
const WIN = process.platform === 'win32';
const WINDOWS_ABSOLUTE = /^[A-Za-z]:\\/;

/** La ruta en la forma que lee la consola: en Windows, con `/` si es absoluta; en Mac y Linux, igual. */
function shellPath(p, platform = process.platform) {
  if (platform !== 'win32' || typeof p !== 'string' || !WINDOWS_ABSOLUTE.test(p)) return p;
  return p.replace(/\\/g, '/');
}

/** Plantilla de un comando: cada valor del medio pasa por `shellPath`. */
function sh(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += String(shellPath(values[i])) + strings[i + 1];
  return out;
}

module.exports = { WIN, shellPath, sh };
