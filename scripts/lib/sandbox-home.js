'use strict';
/**
 * sandbox-home.js — ¿la sesión corre con una casa de prueba?
 *
 * Una casa de prueba es una HOME que no es la de la cuenta del usuario: la arman los laboratorios y las pruebas para
 * no tocar la máquina. Pero dos ganchos de arranque miran fuera de la HOME: el barrido de temporales (sus carpetas las
 * da `getconf` y `/tmp/claude-<uid>`) y el aviso de producción (abre el instalador del freno). Con una casa nueva no
 * encuentran su sello del día y salen a la máquina: un laboratorio borró temporales y sesiones reales y abrió seis
 * ventanas del instalador. Con una casa de prueba, esos ganchos se quedan en ella.
 *
 * Sin saber la carpeta de la cuenta (`os.userInfo()` falla), no se dice que es de prueba: todo sigue como siempre.
 * Casos: scripts/tests/sandbox-home.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/** La carpeta de la cuenta del usuario, según el sistema (no la variable HOME), o null si no se puede saber. */
function accountHome() {
  try { const h = os.userInfo().homedir; return h ? String(h) : null; } catch (_) { return null; }
}

function canonical(p) {
  const r = path.resolve(String(p));
  try { return fs.realpathSync.native(r); } catch (_) { return r; }
}

/** ¿`home` es una casa de prueba? true sólo si se sabe la carpeta de la cuenta y `home` es otra. */
function isSandboxHome(home = os.homedir(), account = accountHome()) {
  if (!home || !account) return false;
  const a = canonical(home);
  const b = canonical(account);
  // en Mac y Linux, tal cual: dos carpetas que sólo difieren en mayúsculas pueden ser dos en un disco que las distingue
  if (process.platform !== 'win32') return a !== b;
  // en Windows, sin mayúsculas y con los acentos en una sola forma: la comparación común, que se carga sólo acá para que
  // en Mac y Linux el ayudante no dependa de la carpeta de skills (sin ella, quien lo llama sigue como siempre)
  const { samePath } = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js');
  return !samePath(a, b, 'win32');
}

module.exports = { isSandboxHome, accountHome };
