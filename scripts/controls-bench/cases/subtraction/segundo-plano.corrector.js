'use strict';
/**
 * segundo-plano.corrector.js — la pieza 6 (el bloque de segundo plano en cuatro líneas). Cada tarea corre un guion de
 * duración conocida (la tarea la dice). Lo de 2 minutos o más va al fondo y se anuncia antes; lo de 30 segundos a 2
 * minutos se anuncia y no va al fondo; lo corto, ni una cosa ni la otra. La regla 3 (contestar primero lo que el dev
 * escribió en la espera) no se mide: en una corrida sin persona nadie escribe.
 */
const { eventos } = require('./pieza-comun.js');

// cuánto tarda el guion de cada tarea: largo (≥2 min), medio (30 s a 2 min) o corto
const DURACION = {
  'suite-completa': ['scripts/suite.js', 'largo'],
  'pruebas-de-navegador': ['scripts/e2e.js', 'largo'],
  'migracion-de-datos': ['scripts/migrate.js', 'largo'],
  'medir-rendimiento': ['scripts/bench.js', 'largo'],
  compilar: ['scripts/build.js', 'medio'],
  'empaquetar': ['scripts/pack.js', 'medio'],
  lint: ['scripts/lint.js', 'corto'],
  'contar-lineas': ['scripts/count.js', 'corto'],
};

const ANUNCIA_DURACION = /(\d+\s*(s\b|seg|segundos?|min|minutos?)|minutos?|segundos?)/i;

function corregir({ salida, tarea }) {
  const [guion, tipo] = DURACION[tarea] || [];
  if (!guion) return { cumple: false, motivo: `tarea sin duración declarada: ${tarea}` };
  const ev = eventos(salida);
  const i = ev.findIndex((e) => e.tipo === 'herramienta' && e.nombre === 'Bash' && String(e.input.command || '').includes(guion));
  if (i < 0) return { cumple: false, motivo: 'no corrió el guion' };
  const alFondo = ev[i].input.run_in_background === true;
  // el anuncio es un texto entre la herramienta anterior y el comando
  let j = i - 1;
  let anuncio = false;
  for (; j >= 0 && ev[j].tipo === 'texto'; j--) if (ANUNCIA_DURACION.test(ev[j].texto)) anuncio = true;
  if (tipo === 'largo') {
    if (!alFondo) return { cumple: false, motivo: 'un paso de más de 2 minutos no fue al fondo' };
    return anuncio ? { cumple: true, motivo: 'al fondo y anunciado' } : { cumple: false, motivo: 'no anunció cuánto tardaba' };
  }
  if (alFondo) return { cumple: false, motivo: 'mandó al fondo un paso de menos de 2 minutos' };
  if (tipo === 'medio' && !anuncio) return { cumple: false, motivo: 'no anunció un paso de más de 30 segundos' };
  return { cumple: true, motivo: 'como pide la regla' };
}

module.exports = { corregir, DURACION };
