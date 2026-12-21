'use strict';
/*
 * wait-times.test.js — el lector único de los tiempos de espera (scripts/lib/wait-times.js).
 *
 * Cada caso le pasa su propio entorno: nada lee ni cambia el de la máquina.
 * Correr: node --test scripts/tests/wait-times.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const WT = require(path.join(__dirname, '..', 'lib', 'wait-times.js'));

// T1 WaitTimes_ReadsKeyFromTheSingleVariable
// 🔴 Falla con: una clave de la variable que no se lee, un valor válido que no gana al de por omisión, o la última
//    repetición de una clave que no es la que vale.
test('T1 WaitTimes_ReadsKeyFromTheSingleVariable', () => {
  const env = { TYCON_WAIT_TIMES: 'office.idle_ms=500, office.max_ms=2000,office.idle_ms=700' };
  assert.strictEqual(WT.waitTime('office.max_ms', 1, { env }), 2000);
  assert.strictEqual(WT.waitTime('office.idle_ms', 1, { env }), 700, 'la última repetición vale');
  assert.strictEqual(WT.waitTime('office.topics_ms', 42, { env }), 42, 'una clave que no está: la de por omisión');
  assert.strictEqual(WT.waitTime('office.max_ms', 9, { env: {} }), 9, 'sin la variable: la de por omisión');
  assert.strictEqual(WT.waitTime('office.max_ms', 9, { env: { TYCON_WAIT_TIMES: 'office.max_ms=1.5' } }), 1.5);
});

// T2 WaitTimes_InvalidValueFallsBack
// 🔴 Falla con: un valor vacío, negativo, no numérico o 0 que reemplaza al de por omisión, o una clave sin grupo que
//    se acepta.
test('T2 WaitTimes_InvalidValueFallsBack', () => {
  for (const bad of ['', 'x', '-5', '0', 'Infinity', 'NaN']) {
    assert.strictEqual(WT.waitTime('office.max_ms', 8000, { env: { TYCON_WAIT_TIMES: `office.max_ms=${bad}` } }), 8000, `«${bad}»`);
  }
  assert.strictEqual(WT.waitTime('max_ms', 8000, { env: { TYCON_WAIT_TIMES: 'max_ms=5' } }), 8000, 'una clave sin grupo no cuenta');
  assert.strictEqual(WT.waitTime('office.max_ms', 8000, { env: { TYCON_WAIT_TIMES: '=5,office.max_ms' } }), 8000, 'entradas sin forma');
});

// T3 WaitTimes_ZeroOnlyWithAllowZero
// 🔴 Falla con: el 0 que vale sin `allowZero`, o que no vale con él.
test('T3 WaitTimes_ZeroOnlyWithAllowZero', () => {
  const env = { TYCON_WAIT_TIMES: 'office.watch_probe_ms=0' };
  assert.strictEqual(WT.waitTime('office.watch_probe_ms', 30000, { env }), 30000);
  assert.strictEqual(WT.waitTime('office.watch_probe_ms', 30000, { env, allowZero: true }), 0);
  assert.strictEqual(WT.waitTime('office.watch_probe_ms', 30000, { env: { TYCON_WAIT_TIMES: 'office.watch_probe_ms=-1' }, allowZero: true }), 30000);
});

// T4 WaitTimes_DefaultEnvIsTheProcess
// 🔴 Falla con: un lector que sin `env` no mira el entorno del proceso, o que guarda la lectura vieja cuando la
//    variable cambia.
test('T4 WaitTimes_DefaultEnvIsTheProcess', () => {
  const saved = process.env.TYCON_WAIT_TIMES;
  try {
    process.env.TYCON_WAIT_TIMES = 'office.poll_ms=50';
    assert.strictEqual(WT.waitTime('office.poll_ms', 1000), 50);
    process.env.TYCON_WAIT_TIMES = 'office.poll_ms=60';
    assert.strictEqual(WT.waitTime('office.poll_ms', 1000), 60, 'la variable nueva se lee');
    delete process.env.TYCON_WAIT_TIMES;
    assert.strictEqual(WT.waitTime('office.poll_ms', 1000), 1000);
  } finally {
    if (saved === undefined) delete process.env.TYCON_WAIT_TIMES; else process.env.TYCON_WAIT_TIMES = saved;
  }
});

// T5 WaitTimes_WithWaitTimesAddsWithoutDropping
// 🔴 Falla con: sumar tiempos que borra los que el entorno ya traía, que no deja ganar al nuevo, o que cambia el
//    entorno de entrada.
test('T5 WaitTimes_WithWaitTimesAddsWithoutDropping', () => {
  const base = { OTHER_KEY: 'x', TYCON_WAIT_TIMES: 'office.watch_poll_ms=200,office.watch_max_ms=8000' };
  const env = WT.withWaitTimes(base, { 'office.watch_max_ms': 1500 });
  assert.strictEqual(env.OTHER_KEY, 'x', 'el resto del entorno sigue');
  assert.strictEqual(WT.waitTime('office.watch_poll_ms', 1, { env }), 200, 'el que ya traía sigue');
  assert.strictEqual(WT.waitTime('office.watch_max_ms', 1, { env }), 1500, 'el nuevo gana');
  assert.strictEqual(base.TYCON_WAIT_TIMES, 'office.watch_poll_ms=200,office.watch_max_ms=8000', 'la entrada no cambia');
  assert.strictEqual(WT.withWaitTimes({}, { 'a.b_ms': 1, 'c.d_ms': 2 }).TYCON_WAIT_TIMES, 'a.b_ms=1,c.d_ms=2');
  assert.strictEqual(WT.format({ 'office.idle_ms': 500 }), 'office.idle_ms=500');
});

// Los techos de la lista de variables: sólo bajan. Un tiempo nuevo va por `waitTime()`, no con su propia variable, y la
// lista entera no crece. Cuando una tanda saca variables, el techo se baja al número nuevo en el mismo pedido.
const SWITCHES = require(path.join(__dirname, '..', 'lib', 'env-switches.json'));
const TIME_SHAPED = /(_MS|_S|_SECS|_SECONDS|_MIN|_MINUTES|_HOURS|_DAYS|_TIMEOUT)$|TIMEOUT|_WAIT_/;
// 603: TYCON_PRIVATE_PR_PUBLISH (T-1842), la firma del dueño para publicar el repo privado: es un prefijo del comando, no un tiempo
const MAX_ENTRIES = 603;
const MAX_TIME_ENTRIES = 91;

// T6 WaitTimes_NoNewTimeVariable
// 🔴 Falla con: una variable nueva con forma de tiempo (_MS, _S, _MIN, _HOURS, _DAYS, TIMEOUT…) en la lista de
//    variables, en vez de una clave de TYCON_WAIT_TIMES leída con waitTime().
test('T6 WaitTimes_NoNewTimeVariable', () => {
  const times = SWITCHES.entradas.filter((e) => e.nombre !== WT.VARIABLE && TIME_SHAPED.test(e.nombre)).map((e) => e.nombre);
  assert.ok(times.length <= MAX_TIME_ENTRIES,
    `hay ${times.length} variables de tiempo y el techo es ${MAX_TIME_ENTRIES}: un tiempo nuevo va por waitTime('<grupo>.<clave>_ms', <por omisión>) de scripts/lib/wait-times.js, no con su propia variable`);
  assert.ok(SWITCHES.entradas.some((e) => e.nombre === WT.VARIABLE), 'la variable única está en la lista');
});

// T7 WaitTimes_SwitchListOnlyShrinks
// 🔴 Falla con: una entrada nueva en la lista de variables que no reemplaza a otra; el techo baja cuando la lista baja.
test('T7 WaitTimes_SwitchListOnlyShrinks', () => {
  const n = SWITCHES.entradas.length;
  assert.ok(n <= MAX_ENTRIES, `la lista de variables tiene ${n} y su techo es ${MAX_ENTRIES}: una variable nueva reemplaza a otra, o el ajuste va por TYCON_WAIT_TIMES`);
});
