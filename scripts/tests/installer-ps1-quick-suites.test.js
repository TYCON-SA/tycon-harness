'use strict';
// installer-ps1-quick-suites.test.js — el instalador de Windows corre las suites rápidas del arranque, salvo story-gate.
//
// Lo que no se puede perder:
//   · install-tycon-hooks.ps1 corre, por quick-suite-run.js (como el .sh), las suites rápidas del bloque UNIT_TESTS del
//     .sh MENOS story-gate: en Windows story-gate tarda unos 128 s (en Mac 18 s) y corre en la CI de Windows; las demás
//     suman unos 17 s y no alargan la actualización;
//   · una suite que el .sh suma a ese bloque aparece acá: o entra también en el .ps1, o se declara afuera con su motivo;
//   · con -Check no corren (no escriben nada), y un rojo se dice con la misma línea que en el .sh.
// Lee los dos instaladores como texto; no corre nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SH = fs.readFileSync(path.join(ROOT, 'scripts', 'install-tycon-hooks.sh'), 'utf8');
const PS1 = fs.readFileSync(path.join(ROOT, 'scripts', 'install-tycon-hooks.ps1'), 'utf8');
// las que el .ps1 deja afuera a propósito, con su motivo
const AFUERA_EN_WINDOWS = { 'story-gate': 'en Windows tarda unos 128 s; corre en la CI de Windows' };

function delSh() {
  const m = SH.match(/UNIT_TESTS=\(\n([\s\S]*?)\n\s*\)/);
  assert.ok(m, 'no encontré el bloque UNIT_TESTS=( … ) en el .sh');
  return [...m[1].matchAll(/tests\/([\w-]+)\.test\.js/g)].map((x) => x[1]);
}
function delPs1() {
  const m = PS1.match(/\$UtNames = @\(([^)]*)\)/);
  assert.ok(m, 'el .ps1 no tiene la lista de suites rápidas ($UtNames = @(...))');
  return [...m[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);
}

test('InstaladorWindows_CorreLasRapidasMenosStoryGate', () => {
  const sh = delSh();
  const ps = delPs1();
  assert.ok(sh.includes('story-gate'), 'el .sh sigue corriendo story-gate');
  assert.deepStrictEqual(ps.slice().sort(), sh.filter((s) => !AFUERA_EN_WINDOWS[s]).sort(), 'el .ps1 corre las del .sh menos las declaradas afuera');
  assert.ok(!ps.includes('story-gate'), 'story-gate no corre en el arranque de Windows');
});

test('InstaladorWindows_LasCorrePorElCorredorYNoConCheck', () => {
  const bloque = PS1.slice(PS1.indexOf('$QuickSuiteJs = '));
  assert.ok(bloque.includes('$UtNames = @('), 'el bloque de las suites rápidas');
  assert.match(bloque, /quick-suite-run\.js/, 'por quick-suite-run.js, como el .sh');
  assert.match(PS1, /if \(-not \$Check -and \(Get-Command node[^\n]*\n[\s\S]{0,400}\$UtNames = @\(/, 'con -Check no corren');
  assert.match(bloque, /la suite de la capa determinista FALLÓ tras el pull/, 'el rojo se dice como en el .sh');
  assert.doesNotMatch(PS1, /no corre las suites rápidas del \.sh/, 'la cabecera ya no dice que no las corre');
});
