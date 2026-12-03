'use strict';
/**
 * closure-blocks.test.js — lo que frena el cierre además de la firma que se ofrece (lib/closure-blocks.js).
 *
 * QUÉ MIDE. El conteo de revisores: en rojo se nombra; un rojo esperado de la matriz no; un verde por una lista dada a
 * mano sí; y un verde de una vuelta anterior (la última vuelta tomó su foto después del conteo) también.
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/closure-blocks.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const cb = require(path.join(__dirname, '..', 'lib', 'closure-blocks.js'));
const frenos = (marker) => cb.otrosFrenos({ marker, rd: null }).join('\n');

test('T1 el conteo de revisores, según su estado', () => {
  assert.match(frenos({ checks: { advisors: 'red' } }), /no está en verde \(checks\.advisors=red\)/);
  assert.equal(frenos({ checks: { advisors: 'rojo-esperado:exit=1' } }), '', 'un rojo esperado de la matriz no frena');
  assert.match(frenos({ checks: { advisors: 'green' }, checksProvenance: { advisors: 'trust-ran' } }), /lista dada a mano/);
  assert.equal(frenos({ checks: { advisors: 'green' }, checksProvenance: { advisors: 'run-check' } }), '');
});

test('T2 un verde de una vuelta anterior se nombra', () => {
  // 🔴 mutación: mirar sólo el estado (el verde de la vuelta 1 tapaba la vuelta 2 sin contar)
  const m = { checks: { advisors: 'green' }, checksProvenance: { advisors: 'run-check' }, checksAt: { advisors: '2026-12-03T10:00:00Z' },
    iterations: { 1: { ts: '2026-12-03T09:50:00Z' }, 2: { ts: '2026-12-03T10:30:00Z' } } };
  assert.match(frenos(m), /es de una vuelta anterior/);
  const alDia = { ...m, checksAt: { advisors: '2026-12-03T10:40:00Z' } };
  assert.equal(frenos(alDia), '');
});
