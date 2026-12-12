'use strict';
/**
 * test-scope-common-reader.test.js — lo que el freno de pruebas sin alcance necesita del lector común antes de leer con
 * él (U1c, pedido b, 12/12).
 *
 * El freno cuenta como acotada la suite de un proyecto con su propio `package.json`, y sabe en qué carpeta corre por el
 * `cwd` y por un `cd`. Hoy un `cd x` cambia la carpeta sólo si lo sigue un `&&`: con `;` el `cd` puede fallar y el
 * comando corre en la de antes, y con `||` el comando corre justamente porque el `cd` falló. Si el freno toma la carpeta
 * del lector común y el lector dice «x» en esos casos, una suite entera de la raíz pasa como si fuera la del proyecto.
 *
 * ROJO a propósito hasta que el lector común (shell-parse.js, `leerComando`) lo arregle: lo pidió la coordinadora para
 * la rama de U1b. Los mismos comandos frenan hoy en la tabla de test-scope-guard.test.sh (LaRaizSigueFrenando).
 *
 * Correr:   node --test scripts/tests/test-scope-common-reader.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const sp = require('../lib/shell-parse.js');

const CWD = '/repo';
const PROYECTO = '/repo/forms/Alta';

/** La carpeta en la que el lector dice que corre el `npm test` del comando. */
function carpetaDeLaSuite(cmd) {
  const r = sp.leerComando(cmd, { cwd: CWD, home: '/casa' });
  const npm = r.comandos.filter((c) => c.programa === 'npm');
  assert.strictEqual(npm.length, 1, `${cmd}: esperaba un solo npm, hubo ${npm.length}`);
  return npm[0].carpeta;
}

test('CarpetaDelCd_ConY_EsLaDelCd — el caso que sí cambia la carpeta', () => {
  assert.strictEqual(carpetaDeLaSuite('cd forms/Alta && npm test'), PROYECTO);
});

test('CarpetaDelCd_ConOYConPuntoYComa_NoEsLaDelCd @U1c — el cd pudo fallar o no correr', () => {
  for (const cmd of [
    'cd forms/Alta || npm test',            // npm corre sólo si el cd falló
    'cd forms/Alta; npm test',               // si el cd falla, npm corre igual, en la de antes
    'true || cd forms/Alta && npm test',     // el cd no corre
  ]) {
    assert.notStrictEqual(carpetaDeLaSuite(cmd), PROYECTO, `${cmd}: el lector dice que corre en el proyecto`);
  }
});
