#!/usr/bin/env node
/**
 * production-notice-root.test.js — el aviso de arranque del freno de producción nombra la raíz de repos sólo a una
 * sesión que corre dentro de ella.
 *
 * El caso: un modelo arrancó en una copia de laboratorio de un producto, leyó en el aviso de arranque «raíz de repos:
 * <la carpeta de los repos reales>» y fue a leer y escribir ahí, con rutas absolutas, en vez de en su copia.
 *
 * Correr: node --test scripts/tests/production-notice-root.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');

const { pieDeRaiz } = require(path.join(__dirname, '..', 'hooks', 'production-notice.js'));
// rutas de juguete armadas al correr, dentro de la carpeta temporal
const BASE = path.join(os.tmpdir(), 'acme');
const RAIZ = path.join(BASE, 'repos');
const LAB = path.join(BASE, 'laboratorio');
const INDICE = { raiz: RAIZ, fuente: 'sesiones', catalogos: [{}, {}] };
const nombra = (pie) => pie.includes(RAIZ);

test('T1 PieDeRaiz_SesionDentro_NombraLaRaiz', () => {
  const pie = pieDeRaiz(INDICE, 3, path.join(RAIZ, 'backend'), false);
  assert.ok(nombra(pie), pie);
  assert.ok(pie.endsWith(`${RAIZ} (sesiones) · catálogos: 2 · servidores de producción conocidos: 3`), pie);
  assert.ok(nombra(pieDeRaiz(INDICE, 3, RAIZ, false)));
});

test('T2 PieDeRaiz_SesionFuera_NoNombraLaRaiz: una copia de laboratorio no recibe la ruta de los repos reales', () => {
  const pie = pieDeRaiz(INDICE, 3, LAB, false);
  assert.ok(!nombra(pie), pie);
  assert.match(pie, /fuera de la de esta sesión · catálogos: 2/);
  // una carpeta que sólo empieza con el mismo nombre no está dentro
  assert.ok(!nombra(pieDeRaiz(INDICE, 3, `${RAIZ}-viejos`, false)));
});

test('T3 PieDeRaiz_ConReporte_LaNombraIgual: la persona que pide el reporte la ve', () => {
  assert.ok(nombra(pieDeRaiz(INDICE, 3, LAB, true)));
});

// 🔴 Falla con el pie de antes: sin raíz de repos (el índice dice `sin-raiz`), `path.relative(null, …)` tiraba y el aviso
// entero se caía con «no pude chequear el freno de producción (The "from" argument must be of type string…)», en vez de
// decir lo que sí vio. Visto el 3/12 (A490) con una casa de prueba sin raíz y el freno instalado.
test('T4 PieDeRaiz_SinRaiz_LoDiceSinCaerse: una máquina sin raíz de repos recibe el pie, no un error', () => {
  const sinRaiz = { raiz: null, fuente: 'sin-raiz', catalogos: [] };
  const pie = pieDeRaiz(sinRaiz, 0, LAB, false);
  assert.match(pie, /raíz de repos: ninguna \(sin-raiz\) · catálogos: 0 · servidores de producción conocidos: 0/);
  assert.match(pieDeRaiz(sinRaiz, 0, LAB, true), /ninguna \(sin-raiz\)/);
});
