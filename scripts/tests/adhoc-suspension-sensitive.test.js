'use strict';
/**
 * adhoc-suspension-sensitive.test.js — con el modo suspendido, un camino corto cuya lista nombra un archivo sensible
 * (firmas y frenos) no lo abre la coordinadora por delegación: va al dueño con su texto (T-1414).
 *
 * El caso: la suspensión cubría el riesgo alto de los controles y el carril de un freno se abría por delegación; después
 * el freno de edición del carril delegado negaba escribir ese archivo («lo firma una persona»), y la firma del dueño
 * nunca llegaba a su lista. La suspensión sigue cubriendo los controles que no son sensibles.
 *
 * Todo en proceso: la suspensión del perfil se reemplaza por una vigente en todos lados; las rutas son las de este repo.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SUSPENSION = require.resolve(path.join(ROOT, 'scripts', 'lib', 'suspension.js'));
require.cache[SUSPENSION] = {
  id: SUSPENSION, filename: SUSPENSION, loaded: true,
  exports: { cubreElRiesgo: () => true, delPerfil: () => ({ activa: true, hasta: '2026-12-22' }), rigeEn: () => true },
};
const list = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-list.js'));
const RISK = { regla: 'controles' };
const at = (rel) => path.join(ROOT, rel);

// T1 ListaConUnArchivoSensible_LaSuspensionNoLaCubre
// 🔴 Falla con: abrir por delegación el carril de un freno que el freno de edición del carril delegado no deja escribir.
test('T1 ListaConUnArchivoSensible_LaSuspensionNoLaCubre', () => {
  for (const files of [
    ['skills/tycon-pipeline/scripts/lib/marker-command.js', 'scripts/tests/owner-window-text-args.test.js'],
    ['scripts/lib/owner-window.js'],
    ['skills/tycon-pipeline/scripts/lib/story-gate.js', 'skills/tycon-pipeline/scripts/lib/adhoc-list.js'],
  ]) assert.strictEqual(list.suspensionCubreLaLista(files.map(at), RISK), null, files.join(', '));
});

// T2 ListaSinSensibles_LaSuspensionLaSigueCubriendo
// 🔴 Falla con: sacar de la suspensión también los controles que el carril delegado sí puede escribir.
test('T2 ListaSinSensibles_LaSuspensionLaSigueCubriendo', () => {
  const files = ['skills/tycon-pipeline/scripts/lib/adhoc-list.js', 'scripts/tests/adhoc-suspension-sensitive.test.js'];
  assert.deepStrictEqual(list.suspensionCubreLaLista(files.map(at), RISK), { hasta: '2026-12-22' });
});

// T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo
// 🔴 Falla con: mandar al dueño lo sensible del instalador, que con la suspensión los frenos del carril delegado dejan
//    escribir y guardar (story-gate-io.js `sinElInstalador`).
test('T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo', () => {
  for (const rel of ['scripts/setup/hooks-list.json', 'scripts/setup/harness/managed.js', 'scripts/ci/tycon-ci-gate.js']) {
    assert.deepStrictEqual(list.suspensionCubreLaLista([at(rel)], { regla: 'porton-instalador-migracion' }), { hasta: '2026-12-22' }, rel);
  }
});
