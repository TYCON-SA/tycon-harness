#!/usr/bin/env node
'use strict';
/**
 * command-vars-real-shells.test.js — el lector de variables del freno de escrituras contra bash y zsh de verdad.
 *
 * QUÉ CUIDA: que el lector propio (`expandirRuta` de lib/command-vars.js), que decide, dé el valor que imprime bash o
 * «no sé», nunca otro valor; y «no sé» donde bash y zsh imprimen distinto o el shell aborta. La lectura con el lector
 * común (`leerComando`) se mide igual y sus contraejemplos se imprimen sin dar rojo: son el dato para decidir cuándo el
 * lector común pasa a decidir.
 *
 * La referencia son zsh y el /bin/bash 3.2 de las Mac del equipo (scripts/tests/lib/reference-shells.js): fuera de ella
 * la comparación se saltea diciéndolo, y en ella, sin bash o sin zsh, esa mitad dice «no medido» y no cuenta como verde.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/command-vars-real-shells.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ_ARNES = path.resolve(SCRIPTS, '..', '..', '..');
const REF = require(path.join(RAIZ_ARNES, 'scripts', 'tests', 'lib', 'reference-shells.js'));

// 🔴 Falla con: una comparación que sale verde porque falta un shell, o que corre contra un bash que no es la referencia.
test('CommandVars_SinZsh_NoMedido @story-10.32 @ac-16', () => {
  // sin zsh en el PATH, en la plataforma de referencia: esa mitad dice «no medido», y no es verde
  const shells = REF.shellsDeReferencia({ ...process.env, PATH: '/sin-shells-aca' });
  const estado = REF.estadoDeLaMedicion(shells, { plataforma: 'darwin', versionBash: '3.2' });
  assert.strictEqual(estado.medir, true);
  assert.ok(estado.noMedido.some((n) => /zsh/.test(n)), JSON.stringify(estado));
  assert.notStrictEqual(estado.verde, true, 'sin zsh no hay verde');
  // con otro bash, o fuera de las Mac, se saltea diciéndolo
  const otroBash = REF.enReferencia({ plataforma: 'darwin', versionBash: '5.2' });
  assert.strictEqual(otroBash.ok, false);
  assert.match(otroBash.motivo, /5\.2/);
  assert.strictEqual(REF.enReferencia({ plataforma: 'linux', versionBash: '3.2' }).ok, false);
  assert.strictEqual(REF.enReferencia({ plataforma: 'darwin', versionBash: '3.2' }).ok, true);
  // la prueba de las llaves usa el mismo módulo
  const expand = fs.readFileSync(path.join(RAIZ_ARNES, 'scripts', 'tests', 'shell-parse-expand.test.js'), 'utf8');
  assert.match(expand, /require\([^)]*reference-shells\.js/);
  assert.doesNotMatch(expand, /^function shellsDeReferencia/m, 'la función vive en el módulo compartido');
});
