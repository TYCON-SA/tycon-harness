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
 * Sólo con una casa de prueba: la carpeta tiene que estar dentro de la carpeta temporal del proceso, o ser la que arma
 * lab-home.js para la suite (`.casa-de-la-cuenta`) con la temporal del proceso adentro de la de esa suite, como cuando la
 * prueba se hace la suya ahí (own-tmp.js). Si recibe otra, el proceso que pregunta por la cuenta lo dice y termina con 98,
 * antes de leer la de la máquina. Termina, y no tira un error, porque varios lectores lo
 * atrapan y siguen con otra casa. El que no pregunta sigue igual.
 *
 * El que no recibe ninguna lee una vacía, adentro de su carpeta temporal: muchas pruebas limpian las `TYCON_` de su
 * ambiente, y con la pieza cargada la cuenta nunca es la de la máquina. Ningún guion fuera de las carpetas de pruebas lo
 * nombra.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const MARCA = Symbol.for('tycon.account-home-stub');
const REAL_HOME = /[\\/]scripts[\\/]lib[\\/]real-home\.js$/;
/** La ruta real; de una que todavía no existe, la de la carpeta que sí, con lo que falta. */
function real(p) {
  try { return fs.realpathSync(p); } catch (_) { /* sube un tramo */ }
  const parent = path.dirname(path.resolve(p));
  return parent === path.resolve(p) ? parent : path.join(real(parent), path.basename(p));
}
const casa = process.env.TYCON_TEST_ACCOUNT_HOME;
const temporal = real(os.tmpdir());
// la base de usuarios como estaba al cargar esta pieza: si después es otra, la cambió la prueba
const userInfoAlCargar = os.userInfo;
// la que lee quien no recibe ninguna: no se crea, y va adentro de la de la suite, que no cuenta como algo que dejó
const EMPTY_ACCOUNT = path.join(temporal, '.casa-de-la-cuenta', 'vacia');
const isInside = (p, base) => p === base || p.startsWith(base + path.sep);
/** ¿Es una cuenta de prueba de este proceso? La de la máquina no tiene ese nombre: nunca entra por la segunda. */
function isTestAccount(account) {
  if (!account || !path.isAbsolute(account)) return false;
  const a = real(account);
  return a.startsWith(temporal + path.sep) || (path.basename(a) === '.casa-de-la-cuenta' && isInside(temporal, path.dirname(a)));
}
const accepted = isTestAccount(casa);

/**
 * La cuenta de prueba; si la que llegó no se toma, lo dice y termina el proceso. La marca va sólo con una tomada: si otra
 * pieza carga ésta de nuevo con una que sí vale (el reloj adelantado de grace-deadlines.js), gana esa.
 */
function testAccount() {
  if (accepted) return casa;
  if (!casa) return EMPTY_ACCOUNT;
  fs.writeSync(2, `account-home-stub: no tomo la cuenta de prueba (TYCON_TEST_ACCOUNT_HOME=${casa}): no está adentro de la carpeta temporal de este proceso (${temporal}), ni es la de una suite que la contiene. Sin ella leería la cuenta de la máquina, así que termino acá. La prueba que cambia la carpeta temporal la arma adentro de la de la suite, o lleva la cuenta con ella.\n`);
  return process.exit(98);
}

/** Cambia la respuesta de un real-home.js ya cargado; una vez por copia. */
function envolver(e) {
  if (!e || typeof e.casaDeLaCuenta !== 'function' || e.casaDeLaCuenta[MARCA]) return;
  const verdadera = e.casaDeLaCuenta;
  e.casaDeLaCuenta = function casaDeLaCuenta(o) { return (o && o.userInfo) || os.userInfo !== userInfoAlCargar ? verdadera(o) : testAccount(); };
  e.casaDeLaCuenta[MARCA] = accepted;
}

if (!Module.prototype._compile[MARCA]) {
  // el que ya cargó otra pieza de NODE_OPTIONS antes que ésta (la ventana de las pruebas, window-passed.js), y los que
  // se carguen después
  for (const [archivo, m] of Object.entries(require.cache)) if (REAL_HOME.test(archivo)) envolver(m.exports);
  const compilar = Module.prototype._compile;
  Module.prototype._compile = function (contenido, archivo, ...resto) {
    const r = compilar.call(this, contenido, archivo, ...resto);
    if (REAL_HOME.test(archivo)) envolver(this.exports);
    return r;
  };
  Module.prototype._compile[MARCA] = accepted;
}

module.exports = { MARCA };
