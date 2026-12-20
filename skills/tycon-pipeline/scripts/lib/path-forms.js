'use strict';
/**
 * path-forms.js — las decisiones del pipeline que dependen de la forma de una ruta.
 *
 * En Windows una ruta llega con `\` (la herramienta), con `/` (git), con letra de unidad o en otra caja, y el mismo
 * archivo puede escribirse de varias formas. Una decisión que compara texto, o que usa una expresión que sólo entiende
 * `/`, da otra respuesta según quién escribió la ruta, y a veces esa respuesta es «nada»: un aviso que no sale, una
 * selección vacía. Comparan con `path-resolver.js` y `path-shape.js`. Cada función recibe el módulo `path` (por omisión,
 * el de la plataforma) para que la prueba la mida con `path.win32` desde cualquier sistema. Ante la duda, la respuesta es
 * la que hace avisar o correr más.
 */

const path = require('path');
const R = require('./path-resolver.js');
const { nativePath, slashPath } = require('./path-resolver.js');

const platformOf = (p) => (p === path ? process.platform : p.sep === '\\' ? 'win32' : 'linux');

/** ¿Es un archivo de pruebas de navegador? Con las carpetas y terminaciones de code-files.js, la única lista. */
function isE2eSpecPath(file) {
  return require('./code-files.js').isE2eSpec(slashPath(file));
}

/**
 * La ruta de `file` relativa a `root`, con `/`, o `null` si queda fuera del repo (también en otra unidad de Windows).
 * La raíz misma no es un archivo del repo.
 */
function relativeInsideRepo(root, file, p = path) {
  return R.relativeInside(root, file, platformOf(p)) || null;
}

/** La ruta de `file` relativa a `root`, escrita con `/` como las demás rutas relativas al repo. */
function posixRelative(root, file, p = path) {
  const platform = platformOf(p);
  return slashPath(p.relative(nativePath(root, platform), nativePath(file, platform)), platform);
}

/**
 * ¿`file` está dentro de `root`, sin ser `root`? Sin distinguir mayúsculas en ningún sistema: Windows y la Mac las
 * ignoran por defecto, y encontrar de más hace avisar más, nunca menos.
 */
function isInsideRepo(file, root, p = path) {
  return R.insideOf(root, { platform: platformOf(p), strict: true, ignoreCase: true })(file);
}

module.exports = { isE2eSpecPath, relativeInsideRepo, posixRelative, isInsideRepo };
