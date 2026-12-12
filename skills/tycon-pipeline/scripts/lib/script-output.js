'use strict';
/**
 * script-output.js (lado skills) — la salida entera del arnés, vista desde las skills.
 *
 * La pieza vive en `scripts/lib/script-output.js` del árbol del arnés: deja la salida y los errores bloqueantes, y un
 * guion que escribe y sale en el acto no pierde lo que no salió todavía. Las skills están en ese mismo árbol (la forma de
 * hoy) o en un clon aparte: se busca primero al lado y después donde está el arnés, con el lector de la skill
 * (harness-path.js). Sin el árbol, la salida queda como estaba. Sintaxis que Node 12 lee, como el piso.
 */

var path = require('path');
var fs = require('fs');

function buscar() {
  var alLado = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'script-output.js');
  if (fs.existsSync(alLado)) return require(alLado);
  // harness-path.js también la carga al arrancar: si esto corre dentro de esa carga, sus funciones todavía no están
  try { return require('./harness-path.js').lib('scripts/lib/script-output.js'); } catch (e) { return null; }
}

module.exports = buscar() || {
  salidaEntera: function () {},
  canoCerrado: function (e) { return !!e && (e.code === 'EPIPE' || (process.platform === 'win32' && e.code === 'EOF')); },
};
