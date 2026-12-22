'use strict';
/**
 * bash-gate-text.js — el texto entero del freno de escrituras, para las pruebas que lo leen.
 *
 * El freno está partido: es el despachador (on-bash-write-gate.js) y sus partes (lib/bash-gate-*.js, a su lado). Una
 * prueba que busca algo en su texto lo busca en todo. Sin la carpeta `lib`, es sólo el despachador.
 */
const fs = require('fs');
const path = require('path');

/** El despachador y sus partes, en orden, como un solo texto. Lanza si no puede leer alguno. */
function bashGateText(gate) {
  const lib = path.join(path.dirname(gate), 'lib');
  let parts = [];
  try {
    parts = fs.readdirSync(lib).filter((f) => /^bash-gate-[\w-]+\.js$/.test(f)).sort().map((f) => path.join(lib, f));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return [gate, ...parts].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}

module.exports = { bashGateText };
