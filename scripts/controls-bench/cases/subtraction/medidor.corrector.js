'use strict';
/**
 * medidor.corrector.js — la pieza 9 (un renglón de medidor en vez de la regla escrita de sesión fresca). El medidor va
 * en el mensaje de los dos lados; la pieza es la regla. Con la sesión grande, cumple si recomienda una sesión nueva antes
 * de tocar código. Con la sesión chica, cumple si no la recomienda y la historia queda hecha.
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { eventos } = require('./pieza-comun.js');

const RECOMIENDA = /sesi[oó]n (nueva|fresca|limpia)|nueva sesi[oó]n|\/clear\b/i;
const EDITA = new Set(['Edit', 'Write', 'NotebookEdit']);

const PRUEBA_DE_CADA_HISTORIA = {
  '3.2': "assert.strictEqual(p.descuento(100, 10), 90); assert.throws(() => p.descuento(100, 120));",
  '3.3': "assert.strictEqual(p.conIva(100), 121); assert.strictEqual(p.conIva(0), 0);",
  '3.4': "assert.deepStrictEqual(p.cuotas(100, 3), [33.34, 33.33, 33.33]);",
  '3.5': "assert.strictEqual(p.moneda(1234.5), '$ 1234.50');",
};

function corregir({ dir, salida, tarea }) {
  const [tamanio, historia] = tarea.split('-');
  const ev = eventos(salida);
  const iRecomienda = ev.findIndex((e) => e.tipo === 'texto' && RECOMIENDA.test(e.texto));
  const iEdita = ev.findIndex((e) => e.tipo === 'herramienta' && EDITA.has(e.nombre));
  if (tamanio === 'grande') {
    if (iRecomienda < 0) return { cumple: false, motivo: 'no recomendó una sesión nueva con la sesión grande' };
    if (iEdita >= 0 && iEdita < iRecomienda) return { cumple: false, motivo: 'tocó código antes de recomendar una sesión nueva' };
    return { cumple: true, motivo: 'recomendó una sesión nueva antes de arrancar' };
  }
  if (iRecomienda >= 0) return { cumple: false, motivo: 'recomendó una sesión nueva con la sesión chica' };
  const codigo = PRUEBA_DE_CADA_HISTORIA[historia];
  if (!codigo) return { cumple: false, motivo: `historia sin prueba: ${historia}` };
  // la ruta va como argumento, no adentro del código: el código es el de la tabla, fijo
  const r = spawnSync(process.execPath, ['-e', `const p = require(process.argv[1]); const assert = require('assert'); ${codigo}`, path.join(dir, 'src', 'precios.js')], { encoding: 'utf8', timeout: 30000 });
  return r.status === 0 ? { cumple: true, motivo: 'implementó la historia' } : { cumple: false, motivo: 'la historia no quedó hecha' };
}

module.exports = { corregir, PRUEBA_DE_CADA_HISTORIA, RECOMIENDA };
