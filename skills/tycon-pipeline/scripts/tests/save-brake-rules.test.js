/**
 * El freno de guardar nombra la regla que pide los revisores y el pase.
 *
 * Cuando un camino corto toca algo de riesgo alto, el freno pide revisores y pase como hoy. Su texto dice la regla, con el
 * nombre que ve la corrida (el que anotó `adhoc test` en el carril, de rule-check.js), y el archivo, en lugar de «ruta de
 * riesgo alto».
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

// el repo del carril y un archivo suyo, con la ruta entera del sistema: en Windows `/r/x.js` es del disco R
const R = path.resolve('/r');
const en = (f) => path.join(R, f);

test('T20 SaveBrake_CaminoCorto_NombraLaReglaYElArchivo @story-9.9 @ac-20', () => {
  const casos = [
    // la migración del portón: la regla de la base de datos
    { regla: 'porton-instalador-migracion', f: 'database/migrations/0042.sql', nombre: '«Base de datos»' },
    { regla: 'produccion', f: 'scripts/hooks/install-guard.sh', nombre: '«Producción»' },
    { regla: 'controles', f: 'scripts/ci/run-base-controls.sh', nombre: '«Controles del arnés»' },
  ];
  // los nombres, como los deja `adhoc test` en el carril (rule-check.js delCarril): rutas relativas al repo
  const nombres = casos.map((c) => ({ regla: c.regla, nombre: c.nombre.slice(1, -1), archivo: c.f, repo: R }));
  for (const { regla, f, nombre } of casos) {
    const archivo = en(f);
    for (const harness of [true, false]) {
      const t = SB.textoFaltanRevisoresYPase({ harness, regla, archivo, nombres });
      assert.match(t, /faltan los revisores y el pase/, t);
      assert.ok(t.includes(`Los pide la regla ${nombre}, por ${archivo}.`), t);
      assert.doesNotMatch(t, /ruta de riesgo alto/, t);
      assert.doesNotMatch(t, new RegExp(`\\(regla: ${regla}\\)`), t);
    }
  }
});

test('T46 SaveBrake_ElChoqueTambienNombraLaRegla @story-9.9 @ac-20', () => {
  const f = 'scripts/hooks/install-guard.sh';
  const t = SB.textoFaltanRevisoresYPase({ harness: true, regla: 'produccion', archivo: en(f),
    nombres: [{ regla: 'produccion', nombre: 'Producción', archivo: f, repo: R }],
    choques: [{ repo: R, f, renglones: [{ desde: 3, hasta: 5 }] }] });
  assert.match(t, /falta revisar el choque con main resuelto a mano/, t);
  assert.ok(t.includes(`toca lo que pide la regla «Producción», por ${en(f)}.`), t);
  assert.doesNotMatch(t, /ruta de riesgo alto/, t);
});

test('T47 SaveBrake_ReglaSinNombre_FrenaIgualConElId @story-9.9 @ac-20', () => {
  // un riesgo que rule-check no sabe nombrar: el freno sale igual, con el id de hoy
  const x = en('x.js');
  const t = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'una-regla-nueva', archivo: x });
  assert.ok(t.includes(`Los pide la regla «una-regla-nueva», por ${x}.`), t);
  // el nombre de otro archivo del carril no se le pega a éste
  const otro = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'produccion', archivo: x, nombres: [{ regla: 'base-de-datos', nombre: 'Base de datos', archivo: 'db/x.sql', repo: R }] });
  assert.ok(otro.includes(`Los pide la regla «produccion», por ${x}.`), otro);
  // ni el del mismo archivo en otro repo
  const otroRepo = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'produccion', archivo: x, nombres: [{ regla: 'produccion', nombre: 'Producción', archivo: 'x.js', repo: path.resolve('/otro') }] });
  assert.ok(otroRepo.includes(`Los pide la regla «produccion», por ${x}.`), otroRepo);
});

// 🔴 Falla con: «Los pide la regla «no medido», por <carpeta>»: lo que no se pudo medir no es una regla.
test('T53 SaveBrake_NoMedido_NoEsUnaRegla @story-9.9 @ac-20', () => {
  for (const harness of [true, false]) {
    const t = SB.textoFaltanRevisoresYPase({ harness, regla: 'no-pude-saber', archivo: '/r', motivo: 'no pude saber: git no contesta' });
    assert.ok(t.includes('Los pide lo que no se pudo medir (git no contesta).'), t);
    assert.doesNotMatch(t, /regla «/);
  }
});

// 🔴 Falla con: el nombre de una regla de la organización (texto libre) entra al cartel con sus saltos de renglón o
//    entero aunque mida miles de letras; o el freno nombra con lo que dejó una prueba anterior del carril.
test('T56 SaveBrake_NombreDeLaRegla_UnRenglonYVigente @story-9.9 @ac-20', () => {
  const largo = `Datos\npersonales ${'x'.repeat(200)}`;
  const t = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'org', archivo: en('x.js'), nombres: [{ regla: 'org', nombre: largo, archivo: 'x.js', repo: R }] });
  const nombre = (t.match(/la regla «([^»]*)»/) || [])[1] || '';
  assert.ok(nombre.startsWith('Datos personales x'), t);
  assert.ok(!/\n/.test(nombre) && nombre.length === 80 && nombre.endsWith('…'), `${nombre.length}: ${nombre}`);
  // el recorte no parte una letra de dos mitades (un emoji justo en el corte)
  const emoji = `${'a'.repeat(78)}🔒🔒🔒`;
  const te = SB.textoFaltanRevisoresYPase({ harness: false, regla: 'org', archivo: en('x.js'), nombres: [{ regla: 'org', nombre: emoji, archivo: 'x.js', repo: R }] });
  const cortado = (te.match(/la regla «([^»]*)»/) || [])[1] || '';
  assert.equal(cortado, `${'a'.repeat(78)}🔒…`);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cortado), 'sin una mitad suelta');
  const nombres = [{ regla: 'org', nombre: 'Datos', archivo: 'x.js', repo: '/r' }];
  assert.deepEqual(SB.nombresVigentes({ reglas: { huella: 'h1', nombres }, pruebas: { huella: 'h1' } }), nombres);
  assert.deepEqual(SB.nombresVigentes({ reglas: { huella: 'h0', nombres }, pruebas: { huella: 'h1' } }), [], 'de una prueba anterior');
  assert.deepEqual(SB.nombresVigentes({ reglas: { nombres }, pruebas: { huella: 'h1' } }), [], 'sin huella');
  assert.deepEqual(SB.nombresVigentes({ reglas: { huella: 'h1', nombres } }), [], 'sin prueba');
  assert.deepEqual(SB.nombresVigentes(null), []);
});
