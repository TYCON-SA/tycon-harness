'use strict';
/**
 * empty-git-config.js — una configuración global de git propia de las pruebas, para que una no lea la de quien la corre.
 *
 * Las pruebas aíslan git con `GIT_CONFIG_GLOBAL`. Apuntarla a `os.devNull` no anda en Windows: ahí es `\\.\nul`, y git
 * de Windows no lo abre como archivo de configuración (sale con 128: «unable to access»). Un archivo en una carpeta
 * temporal anda igual en los tres sistemas. Se crea la primera vez que se pide, uno por proceso, y se borra al salir.
 * Nadie escribe en él: una prueba que necesita una configuración con algo adentro arma la suya.
 *
 * Trae un solo ajuste, el mantenimiento automático apagado: prendido, sigue de fondo después de cada commit y borra su
 * candado de `.git` mientras la prueba borra la carpeta, y `fs.rmSync` puede dejarla a medias sin dar error.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

let configFile = null;

/** La ruta del archivo; lo crea la primera vez. */
function emptyGitConfig() {
  if (configFile && fs.existsSync(configFile)) return configFile;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-config-vacia-'));
  configFile = path.join(dir, 'gitconfig');
  // en un renglón: una prueba lo usa también como lista de ignorados, y `[maintenance]` solo taparía un archivo «a»
  fs.writeFileSync(configFile, '[maintenance] auto = false\n');
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* la limpia el sistema */ } });
  return configFile;
}

module.exports = { emptyGitConfig };
