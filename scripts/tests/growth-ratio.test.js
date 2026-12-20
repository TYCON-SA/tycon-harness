'use strict';
/**
 * growth-ratio.test.js — la medida de crecimiento de scripts/tests/lib/growth-ratio.js, con medidas armadas a mano: sin
 * reloj, así cada caso dice exactamente qué carga le tocó a cada medida.
 *
 * QUÉ CUIDA: que un rato de carga no ponga en rojo una prueba de crecimiento con el código sano, y que lo cuadrático
 * siga dando rojo. El caso de fondo: un arranque medido en un momento cargado, más alto que lo chico medido después,
 * deja el divisor en el piso y la razón en más de mil veces.
 *
 * stable-data: no hay reloj; cada medida sale de una lista fija.
 * Correr: node --test scripts/tests/growth-ratio.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { crecimientoEstable, mediana } = require(path.join(__dirname, 'lib', 'growth-ratio.js'));

/** Una medida que devuelve, para cada tamaño, sus valores en orden; anota qué midió. */
function guion(valores) {
  const pedidas = [];
  const usados = {};
  const medir = (tam) => {
    pedidas.push(tam);
    usados[tam] = (usados[tam] || 0) + 1;
    const lista = valores[tam];
    return lista[Math.min(usados[tam] - 1, lista.length - 1)];
  };
  return { medir, pedidas };
}

test('Mediana_DeImparYDePar', () => {
  assert.strictEqual(mediana([5, 1, 3]), 3);
  assert.strictEqual(mediana([4, 1, 3, 2]), 2.5);
  assert.strictEqual(mediana([7]), 7);
});

// 🔴 Falla con (T-1822): restar un arranque medido una sola vez (o la menor de dos medidas seguidas) en un momento
// cargado. El arranque cargado (300) queda encima de lo chico (302) y la razón da más de mil veces.
test('ArranqueCargadoEnUnaVuelta_NoAchicaElDivisor', () => {
  // freno sano: arranca en 100 ms, lo chico trabaja 200 y lo grande 1600 (8 veces)
  const { medir } = guion({ 1: [300, 300, 100, 100, 100], 8: [302, 300, 300], 64: [1700, 1700, 1700] });
  const r = crecimientoEstable({ medir, arranque: 1, chico: 8, grande: 64, tope: 15.6 });
  assert.strictEqual(r.arranque, 100, 'vale la menor medida del arranque');
  assert.strictEqual(r.chico, 200);
  assert.strictEqual(r.grande, 1600);
  assert.ok(r.veces <= 15.6, `sale lineal: ${r.veces}`);
});

// 🔴 Falla con: tomar la menor medida de lo chico. Un solo rato libre en lo chico (en un núcleo rápido) contra lo grande
// cargado en todas sus vueltas pasaba el tope con el código lineal.
test('UnRatoLibreEnLoChico_NoLoAchica', () => {
  const { medir } = guion({ 8: [100, 250, 260], 64: [2000, 2050, 2100] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 15.6 });
  assert.strictEqual(r.chico, 250, 'vale la mediana de lo chico');
  assert.ok(r.veces <= 15.6, `${r.veces}`);
});

// 🔴 Falla con: una medida que deja pasar lo cuadrático. Con la misma carga suelta que los casos de arriba, 64 veces
// sigue pasando el tope, también después de las vueltas de más.
test('LoCuadratico_SigueDandoRojoDespuesDeLasVueltasDeMas', () => {
  const { medir, pedidas } = guion({ 1: [300, 100], 8: [150, 140, 400], 64: [6500, 6400, 6600] });
  const r = crecimientoEstable({ medir, arranque: 1, chico: 8, grande: 64, tope: 15.6 });
  assert.ok(r.veces > 15.6, `pasa el tope: ${JSON.stringify(r)}`);
  assert.strictEqual(r.vueltas, 7, 'midió las tres vueltas y las cuatro de más antes de darlo por malo');
  assert.strictEqual(pedidas.length, 21);
});

// 🔴 Falla con: dar por malo lo que pasó el tope en una vuelta suelta. La vuelta cargada en lo grande se compensa con las
// de más, y la mediana vuelve a lo lineal.
test('UnaVueltaCargadaEnLoGrande_SeCompensaConVueltasDeMas', () => {
  const { medir } = guion({ 8: [100], 64: [5000, 800, 800] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r.vueltas, 3, 'sumó dos vueltas, para una mediana de una cantidad impar');
  assert.strictEqual(r.grande, 800);
  assert.ok(r.veces <= 15.6, `${r.veces}`);
});

// Lo sano no paga vueltas de más: debajo del tope, mide sólo las de entrada.
test('DebajoDelTope_NoMideDeMas', () => {
  const { medir, pedidas } = guion({ 1: [50], 8: [150], 64: [850] });
  const r = crecimientoEstable({ medir, arranque: 1, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r.vueltas, 1);
  assert.strictEqual(pedidas.length, 3);
  assert.strictEqual(r.veces, 8);
});

// Las medidas que la prueba ya tomó para elegir el largo cuentan como la primera vuelta, y el orden se invierte de una
// vuelta a la otra: un rato cargado toca a lo chico y a lo grande, no a uno solo.
test('MedidasPrevias_CuentanYElOrdenSeInvierte', () => {
  const { medir, pedidas } = guion({ 1: [100], 8: [300], 64: [1700] });
  const r = crecimientoEstable({ medir, arranque: 1, chico: 8, grande: 64, tope: 15.6, vueltas: 0, previas: { arranque: [100], chico: [300], grande: [1700] } });
  assert.strictEqual(pedidas.length, 0, 'con las previas no mide nada más');
  assert.strictEqual(r.veces, 8);
  const otra = guion({ 1: [100], 8: [300], 64: [1700] });
  crecimientoEstable({ medir: otra.medir, arranque: 1, chico: 8, grande: 64, tope: 15.6, vueltas: 2 });
  assert.deepStrictEqual(otra.pedidas, [1, 8, 64, 64, 8, 1]);
});

// 🔴 Falla con: un arranque que no se midió (el reloj anotó 0, o no terminó) tomado como la menor medida: con 0 no se
// resta nada, y la razón se achica a favor de pasar.
test('ArranqueSinMedir_NoCuentaParaLaResta', () => {
  const { medir } = guion({ 1: [0, 100, Infinity], 8: [300], 64: [1700] });
  const r = crecimientoEstable({ medir, arranque: 1, chico: 8, grande: 64, tope: 15.6, vueltas: 3 });
  assert.strictEqual(r.arranque, 100);
  assert.strictEqual(r.veces, 8);
});

// Lo grande que no terminó a tiempo dos veces seguidas ya dice que no escala: no se suman vueltas que sólo esperarían el
// reloj otra vez.
test('LoGrandeSinTerminarDosVeces_NoSumaMasVueltas', () => {
  const { medir, pedidas } = guion({ 8: [100], 64: [Infinity] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r.veces, Infinity);
  assert.strictEqual(r.vueltas, 2, 'una vuelta de más, y corta al segundo reloj vencido');
  assert.strictEqual(pedidas.length, 4);
});

// 🔴 Falla con: dejar de medir al primer reloj vencido. Un proceso colgado una sola vez (un git que no volvió) daba un
// rojo con el código sano; se mide de nuevo y la mediana lo deja afuera.
test('UnCuelgueSuelto_SeMideDeNuevo', () => {
  const { medir } = guion({ 8: [100], 64: [Infinity, 800, 800] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r.vueltas, 3);
  assert.strictEqual(r.veces, 8);
  // y también cuando el cuelgue cae en la primera vuelta de más
  const otra = guion({ 8: [100], 64: [5000, Infinity, 800] });
  const r2 = crecimientoEstable({ medir: otra.medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r2.vueltas, 5);
  assert.strictEqual(r2.veces, 8);
});

// 🔴 Falla con: un cuelgue en lo chico tomado como medida. Con lo chico en Infinity la razón da 0 y pasa sin medir; con
// los dos en Infinity da NaN, que no es «más que el tope», y queda en rojo sin volver a medir.
test('CuelgueEnLoChico_NoDaVerdeYSeMideDeNuevo', () => {
  const { medir } = guion({ 8: [Infinity, 100, 100], 64: [800] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r.vueltas, 3, 'midió otra vez en vez de dar verde');
  assert.strictEqual(r.veces, 8);
  const siempre = guion({ 8: [Infinity], 64: [800] });
  const r2 = crecimientoEstable({ medir: siempre.medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r2.veces, Infinity, 'lo chico que nunca termina no pasa');
  assert.strictEqual(r2.vueltas, 2);
  const ambos = guion({ 8: [Infinity, 100, 100], 64: [Infinity, 800, 800] });
  const r3 = crecimientoEstable({ medir: ambos.medir, chico: 8, grande: 64, tope: 15.6, vueltas: 1 });
  assert.strictEqual(r3.veces, 8, 'los dos colgados en la misma vuelta se miden de nuevo');
});

// Un reloj que da cero para lo chico no dice nada: el divisor tiene un piso.
test('RelojEnCero_UsaElPiso', () => {
  const { medir } = guion({ 8: [0], 64: [5] });
  const r = crecimientoEstable({ medir, chico: 8, grande: 64, tope: 100, vueltas: 1, piso: 2 });
  assert.strictEqual(r.chico, 2);
  assert.strictEqual(r.veces, 2.5);
});
