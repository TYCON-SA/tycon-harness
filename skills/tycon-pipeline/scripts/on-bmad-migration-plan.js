#!/usr/bin/env node
'use strict';

/**
 * on-bmad-migration-plan.js — el portón de escrituras niega el plan de la migración de BMAD 6 a 7 en un repo con
 * historias nuestras.
 *
 * La migración de la 7 (`migration-1.toml` del módulo de método) no tiene un guion único: la sigue el agente, y lo
 * primero que escribe es su plan, `migration-v6-v7/migration-v6-v7.md`, que la persona aprueba antes de que se mueva
 * nada. En un repo con historias nuestras esa migración reordena la carpeta de planificación y deja a
 * `tycon-create-story` sin sus historias; la puesta a punto de cada repo la hace el arnés, que nunca migra. Sin el plan,
 * la migración no avanza.
 *
 * Corre en la cadena de antes de editar del despachador (`dispatch.js`), en cualquier paso. Un repo «nuestro» lo decide
 * scripts/lib/bmad-guard.js (`.tycon/` o al menos una historia); si no se pudo mirar, frena. En otro repo, pasa.
 * Límite: una escritura del plan por consola no pasa por acá; el agente de BMAD lo escribe con su herramienta de
 * archivos. La limpieza de BMAD 6 la frena el freno de comandos (BMAD-C1).
 *
 * Casos: skills/tycon-pipeline/scripts/tests/bmad-migration-plan.test.js
 */

const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'bmad-guard.js');

const esPlan = (p) => /(^|\/)migration-v6-v7\/migration-v6-v7\.md$/i.test(p);

/** La carpeta más cercana que existe, subiendo desde la del archivo (el plan suele crear su carpeta). */
function carpetaExistente(archivo) {
  let d = path.dirname(archivo);
  for (let i = 0; i < 64; i++) {
    try { if (fs.statSync(d).isDirectory()) return d; } catch (_) { /* no existe: se sube */ }
    const p = path.dirname(d);
    if (p === d) return null;
    d = p;
  }
  return null;
}

/** Para el despachador: `{ block }` si el archivo es el plan de la migración en un repo nuestro; null si no. */
function handle(event) {
  const ti = (event && event.tool_input) || {};
  const crudo = ti.file_path || ti.notebook_path;
  if (!crudo) return null;
  const file = require('./lib/path-resolver.js').slashPath(String(crudo));
  if (!esPlan(file)) return null;
  const abs = path.isAbsolute(file) ? file : path.resolve(String((event && event.cwd) || process.cwd()), file);
  const carpeta = carpetaExistente(abs);
  const nuestro = carpeta ? require(LIB).repoEsNuestro(carpeta) : false;
  if (nuestro === false) return null;
  const por = nuestro === null ? 'y no pude mirar si este repo tiene historias nuestras' : 'en un repo con historias nuestras';
  return {
    block: `🛑 Plan de la migración de BMAD 6 a 7 (${file}) ${por}. La migración reordena la carpeta de planificación y `
      + 'deja a tycon-create-story sin sus historias; la puesta a punto de cada repo la hace el arnés, sin migrar.\n'
      + 'Salida: si la persona decide migrar este repo, escribe ella el plan; antes, las historias tienen que quedar '
      + 'donde tycon-create-story las encuentra.',
  };
}

module.exports = { handle, esPlan };
