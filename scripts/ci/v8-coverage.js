#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * v8-coverage.js — la cobertura de código que deja Node con `NODE_V8_COVERAGE=<carpeta>` (un JSON por proceso, también
 * de cada proceso hijo), sumada por línea y escrita como lcov, para lcov-to-xml.js (T-588).
 *
 * POR QUÉ ASÍ: las portables corren cada suite como `node <archivo>` o `bash <archivo>`, y muchas lanzan otros procesos
 * de Node. Con la variable, Node mide cada proceso sin cambiar cómo corre la suite: no hay que volver a correr las
 * pruebas para medir, y lo que lanza una suite (un guion, un gancho) también cuenta. Node puro, sin dependencias.
 *
 * CÓMO CUENTA UNA LÍNEA: V8 da, por función, rangos de posiciones con cuántas veces corrió cada uno; el primero es la
 * función entera y los siguientes, bloques de adentro. Una línea toma la cuenta del último rango que la contiene entera
 * (el más de adentro). Las líneas vacías y las que son sólo comentario no cuentan. Un archivo medido por varios
 * procesos suma sus cuentas.
 *
 * QUÉ ARCHIVOS: los del repo (`--root`), sin las pruebas (`tests/`, `*.test.js`) ni `node_modules/`; lo de Node y de
 * afuera del repo no entra.
 *
 * USO:  node scripts/ci/v8-coverage.js <carpeta de NODE_V8_COVERAGE>… --out <salida.lcov> [--root <repo>]
 * Sale 0 aunque una carpeta no exista (una suite que no lanzó Node); 2 con un uso equivocado.
 *
 * Casos: scripts/tests/v8-coverage.test.js
 */

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

/** ¿Entra `rel` (relativa a la raíz, con `/`) en la cobertura? Las pruebas y lo instalado de npm, no. */
function entra(rel) {
  return !(!rel || rel.startsWith('..') || /(^|\/)(tests?|node_modules)\//.test(rel) || /\.test\.(c?js|mjs)$/.test(rel));
}

/** Las líneas del texto: `[{ inicio, fin }]` de lo que no es espacio, o null si es vacía o sólo comentario. */
function lineasDe(texto) {
  const out = [];
  let desde = 0;
  for (const renglon of texto.split('\n')) {
    const i = renglon.search(/\S/);
    const t = renglon.trim();
    const cuenta = i >= 0 && !/^(\/\/|\/\*|\*)/.test(t);
    out.push(cuenta ? { inicio: desde + i, fin: desde + renglon.replace(/\s+$/, '').length } : null);
    desde += renglon.length + 1;
  }
  return out;
}

/**
 * Suma a `acumulado` (ruta relativa → Map<número de línea, veces>) lo que miden los JSON de `carpeta`. `fuentes` guarda
 * el texto de cada archivo ya leído. Un JSON que no se puede leer se cuenta en `ilegibles` y no frena el resto.
 */
function acumular(carpeta, acumulado, { raiz, fuentes = new Map() } = {}) {
  const base = path.resolve(raiz || process.cwd());
  const res = { procesos: 0, ilegibles: 0 };
  let nombres;
  try { nombres = fs.readdirSync(carpeta).filter((n) => n.endsWith('.json')); } catch (_) { return res; }
  for (const nombre of nombres) {
    let datos;
    try { datos = JSON.parse(fs.readFileSync(path.join(carpeta, nombre), 'utf8')); } catch (_) { res.ilegibles++; continue; }
    res.procesos++;
    for (const script of (datos && Array.isArray(datos.result) ? datos.result : [])) {
      if (!script || typeof script.url !== 'string' || !script.url.startsWith('file:')) continue;
      let abs;
      try { abs = fileURLToPath(script.url); } catch (_) { continue; }
      const rel = path.relative(base, abs).split(path.sep).join('/');
      if (path.isAbsolute(rel) || !entra(rel)) continue;
      if (!fuentes.has(abs)) {
        let texto = null;
        try { texto = fs.readFileSync(abs, 'utf8'); } catch (_) { /* un archivo que ya no está no se mide */ }
        fuentes.set(abs, texto === null ? null : lineasDe(texto));
      }
      const lineas = fuentes.get(abs);
      if (!lineas) continue;
      const cuentas = new Array(lineas.length).fill(null);
      const conCodigo = lineas.map((l, n) => (l ? n : -1)).filter((n) => n >= 0);
      for (const fn of script.functions || []) {
        for (const r of fn.ranges || []) {
          // la primera línea con código que arranca dentro del rango (búsqueda binaria), y de ahí mientras arranquen adentro
          let lo = 0; let hi = conCodigo.length;
          while (lo < hi) { const m = (lo + hi) >> 1; if (lineas[conCodigo[m]].inicio < r.startOffset) lo = m + 1; else hi = m; }
          for (let k = lo; k < conCodigo.length && lineas[conCodigo[k]].inicio < r.endOffset; k++) {
            if (lineas[conCodigo[k]].fin <= r.endOffset) cuentas[conCodigo[k]] = r.count;
          }
        }
      }
      if (!acumulado.has(rel)) acumulado.set(rel, new Map());
      const delArchivo = acumulado.get(rel);
      cuentas.forEach((c, n) => { if (c !== null) delArchivo.set(n + 1, (delArchivo.get(n + 1) || 0) + c); });
    }
  }
  return res;
}

/** El lcov de `acumulado`: un bloque por archivo, en orden, con su `DA:` por línea. */
function aLcov(acumulado) {
  const out = [];
  for (const rel of [...acumulado.keys()].sort()) {
    const lineas = acumulado.get(rel);
    out.push('TN:', `SF:${rel}`);
    const numeros = [...lineas.keys()].sort((a, b) => a - b);
    for (const n of numeros) out.push(`DA:${n},${lineas.get(n)}`);
    out.push(`LF:${numeros.length}`, `LH:${numeros.filter((n) => lineas.get(n) > 0).length}`, 'end_of_record');
  }
  return out.length ? `${out.join('\n')}\n` : '';
}

function principal(argv) {
  const args = argv.slice(2);
  const carpetas = []; let salida = null; let raiz = process.cwd();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' || args[i] === '--root') {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) { process.stderr.write(`v8-coverage: ${args[i]} pide un valor\n`); return 2; }
      if (args[i] === '--out') salida = v; else raiz = v;
      i++;
      continue;
    }
    if (args[i].startsWith('--')) { process.stderr.write(`v8-coverage: no conozco ${args[i]}\n`); return 2; }
    carpetas.push(args[i]);
  }
  if (!salida || !carpetas.length) { process.stderr.write('uso: node scripts/ci/v8-coverage.js <carpeta>… --out <salida.lcov> [--root <repo>]\n'); return 2; }
  const acumulado = new Map();
  const fuentes = new Map();
  let procesos = 0; let ilegibles = 0;
  for (const c of carpetas) { const r = acumular(c, acumulado, { raiz, fuentes }); procesos += r.procesos; ilegibles += r.ilegibles; }
  fs.writeFileSync(salida, aLcov(acumulado));
  process.stdout.write(`v8-coverage: ${procesos} proceso(s), ${acumulado.size} archivo(s) del repo${ilegibles ? `, ${ilegibles} JSON ilegible(s)` : ''} → ${salida}\n`);
  return 0;
}

if (require.main === module) process.exitCode = principal(process.argv);

module.exports = { entra, lineasDe, acumular, aLcov, principal };
