'use strict';
/**
 * account-home-stub.js — en las pruebas que lanzan un guion por subproceso, la casa de la cuenta es la casa de prueba.
 *
 * El registro del modo de trabajo (scripts/lib/work-mode-choice.js) comprueba el click del dev en el registro de
 * aprobaciones de la casa de la CUENTA (`os.userInfo().homedir`, scripts/lib/real-home.js), no en la de `HOME`: así
 * un agente con un `HOME` falso no fabrica aprobaciones. Una prueba que escribe el registro con su casa de prueba y
 * después lanza marker.js o pipeline.js necesita que el guion lea esa misma casa. Se carga con
 * `NODE_OPTIONS=--require <este archivo>` y `TYCON_TEST_ACCOUNT_HOME=<casa de prueba>` (los hijos lo heredan).
 *
 * Sólo con una casa de prueba: la carpeta tiene que estar dentro de la carpeta temporal del sistema; si no, no cambia
 * nada. Ningún guion fuera de las carpetas de pruebas lo nombra.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const casa = process.env.TYCON_TEST_ACCOUNT_HOME;
const temporal = real(os.tmpdir());
if (casa && path.isAbsolute(casa) && real(casa).startsWith(temporal + path.sep)) {
  const original = os.userInfo;
  os.userInfo = function userInfo(...args) { return { ...original.apply(os, args), homedir: casa }; };
}
