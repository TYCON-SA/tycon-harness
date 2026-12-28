/**
 * El freno de guardar nombra la regla que pide los revisores y el pase.
 *
 * Cuando un camino corto toca algo de riesgo alto, el freno pide revisores y pase como hoy. Su texto dice la regla, con el
 * nombre que ve la corrida (rule-check.js), y el archivo, en lugar de «ruta de riesgo alto».
 *
 * 🔴 Falla con: el texto vuelve a decir «ruta de riesgo alto» o el id del riesgo de hoy; o una regla que no se puede
 *    nombrar deja al freno sin texto.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/save-brake-rules.test.js
 */
'use strict';

const path = require('path');

const LAB = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('save-brake-rules');
for (const k of Object.keys(process.env)) if (!(k in LAB.env)) delete process.env[k];
Object.assign(process.env, LAB.env);

const test = require('node:test');
const assert = require('node:assert/strict');

const SCRIPTS = path.join(__dirname, '..');
const SB = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));

test.after(() => LAB.limpiar());

test('T20 SaveBrake_CaminoCorto_NombraLaReglaYElArchivo @story-9.9 @ac-20', () => {
  const casos = [
    // la migración del portón: la regla de la base de datos
    { regla: 'porton-instalador-migracion', archivo: '/r/database/migrations/0042.sql', nombre: '«Base de datos»' },
    { regla: 'produccion', archivo: '/r/scripts/hooks/install-guard.sh', nombre: '«Producción»' },
    { regla: 'controles', archivo: '/r/scripts/ci/run-base-controls.sh', nombre: '«Controles del arnés»' },
  ];
  for (const { regla, archivo, nombre } of casos) {
    for (const harness of [true, false]) {
      const t = SB.textoFaltanRevisoresYPase({ harness, regla, archivo });
      assert.match(t, /faltan los revisores y el pase/, t);
      assert.ok(t.includes(`Los pide la regla ${nombre}, por ${archivo}.`), t);
      assert.doesNotMatch(t, /ruta de riesgo alto/, t);
      assert.doesNotMatch(t, new RegExp(`\\(regla: ${regla}\\)`), t);
    }
  }
});

test('T46 SaveBrake_ElChoqueTambienNombraLaRegla @story-9.9 @ac-20', () => {
  const t = SB.textoFaltanRevisoresYPase({ harness: true, regla: 'produccion', archivo: '/r/scripts/hooks/install-guard.sh',
    choques: [{ repo: '/r', f: 'scripts/hooks/install-guard.sh', renglones: [{ desde: 3, hasta: 5 }] }] });
  assert.match(t, /falta revisar el choque con main resuelto a mano/, t);
  assert.ok(t.includes('toca lo que pide la regla «Producción», por /r/scripts/hooks/install-guard.sh.'), t);
  assert.doesNotMatch(t, /ruta de riesgo alto/, t);
});

test('T47 SaveBrake_ReglaSinNombre_FrenaIgualConElId @story-9.9 @ac-20', () => {
  // un riesgo que rule-check no sabe nombrar: el freno sale igual, con el id de hoy
  const t = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'una-regla-nueva', archivo: '/r/x.js' });
  assert.ok(t.includes('Los pide la regla «una-regla-nueva», por /r/x.js.'), t);
});
