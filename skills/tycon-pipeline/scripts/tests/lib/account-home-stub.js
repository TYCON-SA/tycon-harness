'use strict';
/**
 * account-home-stub.js — en las pruebas, la casa de la cuenta que busca el código es la casa de prueba.
 *
 * El código que busca el estado de la cuenta (el registro del modo de trabajo, las firmas, la ventana del dueño) le
 * pregunta a scripts/lib/real-home.js `casaDeLaCuenta()`, que mira la base de usuarios del sistema y no `HOME`: así un
 * agente con un `HOME` falso no fabrica aprobaciones. Una prueba que escribe el registro con su casa de prueba y
 * después lanza marker.js o pipeline.js necesita que el guion lea esa misma casa. Se carga con
 * `NODE_OPTIONS=--require <este archivo>` y `TYCON_TEST_ACCOUNT_HOME=<casa de prueba>` (los hijos lo heredan). El
 * entorno de cada suite (`entornoDeSuite` de scripts/lib/lab-home.js) lo carga con una casa nueva, donde la persona no
 * está, si la suite no trae la suya: así ninguna prueba lee ni escribe la casa de la cuenta de quien la corre.
 *
 * Cambia sólo esa respuesta, y sólo cuando se pregunta sin decir a quién (`casaDeLaCuenta()` sin `userInfo`).
 * `os.userInfo()` queda como está: las redes que frenan a una prueba que escribe la casa real lo miran a él, o le
 * preguntan a real-home.js con `{ userInfo: os.userInfo }`, y ven la casa verdadera.
 *
 * La prueba que arma su propia cuenta cambiando `os.userInfo` después de esta pieza (un `-r` o un `--require` que va
 * detrás en NODE_OPTIONS) gana: la respuesta vuelve a ser la de real-home.js, que mira ese cambio. Si no, la casa de
 * la suite le pisaría la suya, y en un mismo proceso habría dos casas de la cuenta: la que lee real-home.js y la que
 * lee quien mira `os.userInfo`. Lo cambiado antes de esta pieza es la base de usuarios del sistema, y no cuenta.
 *
 * Sólo con una casa de prueba: la carpeta tiene que estar dentro de la carpeta temporal del sistema; si no, no cambia
 * nada. Ningún guion fuera de las carpetas de pruebas lo nombra.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const MARCA = Symbol.for('tycon.account-home-stub');
const REAL_HOME = /[\\/]scripts[\\/]lib[\\/]real-home\.js$/;
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const casa = process.env.TYCON_TEST_ACCOUNT_HOME;
const temporal = real(os.tmpdir());
// la base de usuarios como estaba al cargar esta pieza: si después es otra, la cambió la prueba
const userInfoAlCargar = os.userInfo;

/** Cambia la respuesta de un real-home.js ya cargado; una vez por copia. */
function envolver(e) {
  if (!e || typeof e.casaDeLaCuenta !== 'function' || e.casaDeLaCuenta[MARCA]) return;
  const verdadera = e.casaDeLaCuenta;
  e.casaDeLaCuenta = function casaDeLaCuenta(o) { return (o && o.userInfo) || os.userInfo !== userInfoAlCargar ? verdadera(o) : casa; };
  e.casaDeLaCuenta[MARCA] = true;
}

if (casa && path.isAbsolute(casa) && real(casa).startsWith(temporal + path.sep) && !Module.prototype._compile[MARCA]) {
  // el que ya cargó otra pieza de NODE_OPTIONS antes que ésta (la ventana de las pruebas, window-passed.js), y los que
  // se carguen después
  for (const [archivo, m] of Object.entries(require.cache)) if (REAL_HOME.test(archivo)) envolver(m.exports);
  const compilar = Module.prototype._compile;
  Module.prototype._compile = function (contenido, archivo, ...resto) {
    const r = compilar.call(this, contenido, archivo, ...resto);
    if (REAL_HOME.test(archivo)) envolver(this.exports);
    return r;
  };
  Module.prototype._compile[MARCA] = true;
}

module.exports = { MARCA };
