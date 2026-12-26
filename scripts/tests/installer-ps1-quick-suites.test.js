'use strict';
// installer-ps1-quick-suites.test.js — los dos instaladores corren las mismas suites rápidas del arranque, y story-gate
// no está en ninguno.
//
// Lo que no se puede perder:
//   · install-tycon-hooks.ps1 corre, por quick-suite-run.js (como el .sh), las mismas suites rápidas del bloque
//     UNIT_TESTS del .sh: una suite que el .sh suma a ese bloque aparece acá, y o entra también en el .ps1, o se declara
//     afuera con su motivo;
//   · story-gate no corre en el arranque, ni en Windows ni en Mac o Linux: trae los casos del freno de escrituras de
//     consola, que le preguntan a git en cada uno. En Windows tardaba unos 128 s; en una Mac, de 32 s con la máquina
//     tranquila a 90 s con carga, y el arranque la esperaba entera. La corre la CI en cada pedido;
//   · con -Check no corren (no escriben nada), y un rojo se dice con la misma línea que en el .sh.
// Lee los dos instaladores y la lista de suites como texto; no corre nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SH = fs.readFileSync(path.join(ROOT, 'scripts', 'install-tycon-hooks.sh'), 'utf8');
const PS1 = fs.readFileSync(path.join(ROOT, 'scripts', 'install-tycon-hooks.ps1'), 'utf8');
// las que el .ps1 deja afuera a propósito y el .sh corre, con su motivo
const AFUERA_EN_WINDOWS = {};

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

test('InstaladorWindows_CorreLasMismasRapidasQueElSh', () => {
  const sh = delSh();
  const ps = delPs1();
  assert.ok(sh.length > 0, 'el .sh corre alguna suite rápida');
  assert.deepStrictEqual(ps.slice().sort(), sh.filter((s) => !AFUERA_EN_WINDOWS[s]).sort(), 'el .ps1 corre las del .sh menos las declaradas afuera');
});

test('StoryGate_NoCorreEnNingunArranque_LaCorreLaCI', () => {
  assert.ok(!delSh().includes('story-gate'), 'story-gate no corre en el arranque de Mac y Linux');
  assert.ok(!delPs1().includes('story-gate'), 'story-gate no corre en el arranque de Windows');
  const suites = fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8');
  assert.match(suites, /"ruta": "tycon-pipeline\/scripts\/tests\/story-gate\.test\.js"/, 'la CI la sigue corriendo');
});

test('InstaladorWindows_LasCorrePorElCorredorYNoConCheck', () => {
  const bloque = PS1.slice(PS1.indexOf('$QuickSuiteJs = '));
  assert.ok(bloque.includes('$UtNames = @('), 'el bloque de las suites rápidas');
  assert.match(bloque, /quick-suite-run\.js/, 'por quick-suite-run.js, como el .sh');
  assert.match(PS1, /if \(-not \$Check -and \(Get-Command node[^\n]*\n[\s\S]{0,400}\$UtNames = @\(/, 'con -Check no corren');
  assert.match(bloque, /la suite de la capa determinista FALLÓ tras el pull/, 'el rojo se dice como en el .sh');
  // como en el .sh: el rojo nombra la suite y la prueba, y el diagnóstico repite la corrida del arranque
  assert.match(bloque, /-like 'rojas: \*'/, 'el rojo no dice qué suite ni qué prueba');
  assert.match(bloque, /if \(-not \$qsRojas\) \{ \$qsRojas = \$qsOut \| Where-Object \{ "\$_"\.Trim\(\) \} \| Select-Object -Last 1 \}/, 'sin el renglón «rojas:» el aviso no dice la causa');
  assert.match(bloque, /Diagnóstico: & `"\$\(\$script:NodeProgram\)`" `"\$QuickSuiteJs`"/, 'el diagnóstico no repite la corrida del arranque');
  assert.doesNotMatch(bloque, /Diagnóstico: node --test/, 'el diagnóstico sigue proponiendo un node --test suelto');
  assert.doesNotMatch(PS1, /no corre las suites rápidas del \.sh/, 'la cabecera ya no dice que no las corre');
});
