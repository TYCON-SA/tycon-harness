#!/usr/bin/env node
'use strict';
/**
 * fallback-twins.test.js — los dos respaldos de la copia fija (bootstrap-fallback.sh y bootstrap-fallback.ps1) son
 * gemelos escritos a mano, uno en shell y otro en PowerShell. Un arreglo que entra en uno y no en el otro deja la
 * máquina del otro sistema con el defecto: T-1535 puso el candado del arnés en el .sh y el .ps1 siguió reparando sin
 * mirarlo (T-1557).
 *
 * QUÉ CUIDA:
 *   T1 · los archivos de estado que nombra cada uno (`*.json`, `*.lock`, fuera de los comentarios) son los mismos; lo que
 *        tiene uno solo, a propósito, está en ONLY_ONE con su motivo. Un archivo nuevo en un gemelo pone esto en rojo
 *        hasta que el otro lo mire o se declare por qué no.
 *   T2 · la regla del candado: los dos lo miran antes de reparar cada diario, con los mismos plazos (2 h para el dueño
 *        vivo de esta máquina, 10 minutos para uno de otra máquina o ilegible) que bootstrap.js → acquireLock.
 *
 * Correr: node --test scripts/tests/fallback-twins.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'setup', 'harness');
const SH = fs.readFileSync(path.join(DIR, 'bootstrap-fallback.sh'), 'utf8');
const PS1 = fs.readFileSync(path.join(DIR, 'bootstrap-fallback.ps1'), 'utf8').replace(/^﻿/, '');

// lo que nombra un gemelo solo, a propósito
const ONLY_ONE = {
  sh: {},
  ps1: {
    'link-swap.json': 'el diario de la forma con enlaces: esa forma es sólo de Windows (story 8.33)',
    'places.json': 'los lugares del instalador: el .sh los lee de places.sh, la misma información escrita en shell',
  },
};

/** Los archivos de estado que nombra el código (sin las líneas de comentario). */
function stateNames(text) {
  const code = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
  return [...new Set(code.match(/[A-Za-z0-9_-]+\.(?:json|lock)\b/g) || [])].sort();
}

test('T1 Gemelos_MismosArchivosDeEstado — un archivo de estado que mira un respaldo lo mira el otro, o se declara', () => {
  const sh = stateNames(SH), ps1 = stateNames(PS1);
  const missingInPs1 = sh.filter((n) => !ps1.includes(n) && !ONLY_ONE.sh[n]);
  const missingInSh = ps1.filter((n) => !sh.includes(n) && !ONLY_ONE.ps1[n]);
  assert.deepStrictEqual(missingInPs1, [], `el .sh mira ${missingInPs1.join(', ')} y el .ps1 no: llevá la regla al gemelo o declarala en ONLY_ONE.sh con su motivo`);
  assert.deepStrictEqual(missingInSh, [], `el .ps1 mira ${missingInSh.join(', ')} y el .sh no: llevá la regla al gemelo o declarala en ONLY_ONE.ps1 con su motivo`);
  // una declaración que ya no hace falta se saca: si no, taparía la próxima vez que un gemelo se quede atrás
  for (const [twin, declared] of Object.entries(ONLY_ONE)) {
    for (const n of Object.keys(declared)) {
      const other = twin === 'sh' ? ps1 : sh;
      const mine = twin === 'sh' ? sh : ps1;
      assert.ok(mine.includes(n) && !other.includes(n), `ONLY_ONE.${twin} declara ${n}, y ya no es de uno solo: sacalo de la lista`);
    }
  }
});

test('T2 Gemelos_CandadoAntesDeReparar — los dos miran harness.lock antes de cada diario, con 2 h y 10 minutos', () => {
  // el .sh: la regla en lock_live, y el diario se repara sólo con el candado libre
  assert.match(SH, /^lock_live\(\) \{$/m, 'el .sh no tiene lock_live');
  assert.match(SH, /-mmin -120\b/, 'el .sh: 2 h para el dueño vivo de esta máquina');
  assert.match(SH, /-mmin -10\b/, 'el .sh: 10 minutos para uno de otra máquina o ilegible');
  assert.match(SH, /^if \[ -f "\$OWN\/swap\.json" \] && lock_live; then$/m, 'el .sh mira el candado antes de reparar swap.json');
  // el .ps1: la misma regla en Test-LockLive, delante de sus dos diarios
  assert.match(PS1, /^function Test-LockLive \{$/m, 'el .ps1 no tiene Test-LockLive');
  assert.match(PS1, /\$Age -lt 120\b/, 'el .ps1: 2 h para el dueño vivo de esta máquina');
  assert.match(PS1, /\$Age -lt 10\)/, 'el .ps1: 10 minutos para uno de otra máquina o ilegible');
  assert.match(PS1, /^if \(\(Test-Path \$LinkJournal\) -and \$LockLive\)/m, 'el .ps1 mira el candado antes de reparar link-swap.json');
  assert.match(PS1, /^if \(\(Test-Path \$Journal\) -and \$LockLive\)/m, 'el .ps1 mira el candado antes de reparar swap.json');
  // y lo mira antes del primer diario: la cuenta se hace una vez, arriba de los dos
  assert.ok(PS1.indexOf('$LockLive = Test-LockLive') < PS1.indexOf("$LinkJournal = Join-Path $Own 'link-swap.json'"), 'el .ps1 decide el candado antes del primer diario');
});
