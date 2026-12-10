'use strict';
// Los nombres de constancia adentro de una carpeta. Vive aparte para que bash-gate-expansions.js, que lo exporta,
// quede debajo del tope de tamaño.
const fs = require('fs');
const path = require('path');

/** Lo que se llama como una constancia adentro de una carpeta, en rutas relativas; null si no se pudo revisar entera. */
function nombresDeConstancia(dir, tope = 20000) {
  const out = [];
  const pendientes = [''];
  let vistos = 0;
  while (pendientes.length) {
    const rel = pendientes.shift();
    let entradas;
    try { entradas = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (_) { return null; }
    for (const e of entradas) {
      if (++vistos > tope) return null;
      const r = path.join(rel, e.name);
      if (/^control-changes|^exemptions\.jsonl$/i.test(e.name)) out.push(r);
      let carpeta = e.isDirectory();
      // un enlace a una carpeta se sigue (`cp -L`, `rsync -L`); el tope corta un enlace que vuelve sobre sí
      if (e.isSymbolicLink()) { try { carpeta = fs.statSync(path.join(dir, r)).isDirectory(); } catch (_) { carpeta = false; } }
      if (carpeta && e.name !== '.git') pendientes.push(r);
    }
  }
  return out;
}

module.exports = { nombresDeConstancia };
