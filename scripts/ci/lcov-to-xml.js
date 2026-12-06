#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * lcov-to-xml.js — convierte un reporte lcov (el que emite `node --test --experimental-test-coverage
 * --test-reporter=lcov`, Node puro, sin dependencias) a Cobertura XML, el formato que pide la subida de la cobertura de
 * código de la plataforma (actions/upload-code-coverage, que rechaza un lcov).
 *
 * POR QUÉ ASÍ: lcov ya trae, por línea y por rama, la cuenta de ejecuciones (`DA:`, `BRDA:`); esto es un REMAPEO de
 * campos a otro formato, no una reconstrucción a partir de un agregado. No agrega ninguna dependencia de npm: el arnés
 * entero es Node puro.
 *
 * ENTRADA (el primer argumento, o la entrada estándar): un archivo lcov, posiblemente con más de un bloque
 * `SF:`/`end_of_record` para el mismo archivo (una ejecución por tanda de pruebas): los bloques del mismo `SF:` se SUMAN
 * línea por línea y rama por rama antes de escribir el XML.
 *
 * RUTAS: la plataforma ubica cada archivo por su ruta relativa a la raíz del repo. Con `--root <carpeta>` (sin él, la carpeta
 * actual) cada `SF:` absoluto se escribe relativo a esa raíz, con `/`; uno que queda afuera (una biblioteca de Node, otra
 * copia) no entra.
 *
 * SALIDA (--out <archivo>, o la salida estándar): Cobertura XML con <packages>/<classes>/<lines>/<line hits="N"
 * [branch="true" condition-coverage="…"]>. Sale 2 con un uso equivocado o una entrada que no se puede leer.
 *
 * USO:  node scripts/ci/lcov-to-xml.js <entrada.lcov> --out <salida.xml> [--root <carpeta>]
 *       node scripts/ci/lcov-to-xml.js --out <salida.xml> < entrada.lcov
 *
 * Casos: scripts/tests/lcov-to-xml.test.js
 */

const fs = require('fs');
const path = require('path');

/** El texto lcov leído: archivo → { lineas: Map<n, ejecuciones>, ramas: Map<"n,bloque,rama", { linea, ejecuciones }> }. */
function leerLcov(texto) {
  const archivos = new Map();
  let actual = null;
  for (const renglon of String(texto).split('\n')) {
    const l = renglon.trim();
    if (!l) continue;
    if (l.startsWith('SF:')) {
      const ruta = l.slice(3);
      if (!archivos.has(ruta)) archivos.set(ruta, { lineas: new Map(), ramas: new Map() });
      actual = archivos.get(ruta);
      continue;
    }
    if (l === 'end_of_record') { actual = null; continue; }
    if (!actual) continue;
    if (l.startsWith('DA:')) {
      const [n, veces] = l.slice(3).split(',');
      const num = Number(n);
      if (!Number.isInteger(num)) continue;
      actual.lineas.set(num, (actual.lineas.get(num) || 0) + (Number(veces) || 0));
      continue;
    }
    if (l.startsWith('BRDA:')) {
      const [n, bloque, rama, veces] = l.slice(5).split(',');
      const num = Number(n);
      if (!Number.isInteger(num)) continue;
      const clave = `${num},${bloque},${rama}`;
      const antes = actual.ramas.get(clave);
      actual.ramas.set(clave, { linea: num, ejecuciones: (antes ? antes.ejecuciones : 0) + (veces === '-' ? 0 : Number(veces) || 0) });
    }
  }
  return archivos;
}

/**
 * Las rutas de `archivos` relativas a `raiz`, con `/`: una absoluta que cae afuera de la raíz no entra; una que ya es
 * relativa queda como está. Si dos rutas dan la misma relativa, sus cuentas se suman.
 */
function relativasA(archivos, raiz) {
  const base = path.resolve(raiz);
  const out = new Map();
  for (const [ruta, datos] of archivos) {
    let rel = ruta;
    if (path.isAbsolute(ruta)) {
      rel = path.relative(base, ruta);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    }
    rel = rel.split(path.sep).join('/');
    const ya = out.get(rel);
    if (!ya) { out.set(rel, datos); continue; }
    for (const [n, v] of datos.lineas) ya.lineas.set(n, (ya.lineas.get(n) || 0) + v);
    for (const [k, r] of datos.ramas) {
      const antes = ya.ramas.get(k);
      ya.ramas.set(k, { linea: r.linea, ejecuciones: (antes ? antes.ejecuciones : 0) + r.ejecuciones });
    }
  }
  return out;
}

const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const proporcion = (cubiertas, total) => (total ? cubiertas / total : 0);

/** El Cobertura XML de `archivos` (como los da `leerLcov`). `ahora` (segundos) fija la marca de tiempo en las pruebas. */
function aCobertura(archivos, { ahora = Math.floor(Date.now() / 1000) } = {}) {
  const total = { lineas: 0, cubiertas: 0, ramas: 0, ramasCubiertas: 0 };
  const porPaquete = new Map();
  for (const ruta of [...archivos.keys()].sort()) {
    const partes = ruta.split('/');
    partes.pop();
    const paquete = partes.join('.') || '(raiz)';
    if (!porPaquete.has(paquete)) porPaquete.set(paquete, []);
    porPaquete.get(paquete).push(ruta);
  }
  const xmlPaquetes = [];
  for (const [paquete, rutas] of porPaquete) {
    const delPaquete = { lineas: 0, cubiertas: 0, ramas: 0, ramasCubiertas: 0 };
    const xmlClases = [];
    for (const ruta of rutas) {
      const datos = archivos.get(ruta);
      const ramasPorLinea = new Map();
      let ramasCubiertas = 0;
      for (const { linea, ejecuciones } of datos.ramas.values()) {
        if (!ramasPorLinea.has(linea)) ramasPorLinea.set(linea, []);
        ramasPorLinea.get(linea).push(ejecuciones);
        if (ejecuciones > 0) ramasCubiertas++;
      }
      const numeros = [...datos.lineas.keys()].sort((a, b) => a - b);
      let cubiertas = 0;
      const xmlLineas = numeros.map((n) => {
        const veces = datos.lineas.get(n);
        if (veces > 0) cubiertas++;
        const ramas = ramasPorLinea.get(n);
        if (!ramas || !ramas.length) return `        <line number="${n}" hits="${veces}" branch="false"/>`;
        const conVeces = ramas.filter((h) => h > 0).length;
        return `        <line number="${n}" hits="${veces}" branch="true" condition-coverage="${Math.round((conVeces / ramas.length) * 100)}% (${conVeces}/${ramas.length})"/>`;
      });
      delPaquete.lineas += numeros.length; delPaquete.cubiertas += cubiertas;
      delPaquete.ramas += datos.ramas.size; delPaquete.ramasCubiertas += ramasCubiertas;
      xmlClases.push(
        `      <class name="${escapar(ruta.replace(/\//g, '.'))}" filename="${escapar(ruta)}" line-rate="${proporcion(cubiertas, numeros.length)}" branch-rate="${proporcion(ramasCubiertas, datos.ramas.size)}" complexity="0">\n`
        + '        <methods/>\n'
        + `        <lines>\n${xmlLineas.join('\n')}${xmlLineas.length ? '\n' : ''}        </lines>\n`
        + '      </class>',
      );
    }
    for (const k of Object.keys(total)) total[k] += delPaquete[k];
    xmlPaquetes.push(
      `    <package name="${escapar(paquete)}" line-rate="${proporcion(delPaquete.cubiertas, delPaquete.lineas)}" branch-rate="${proporcion(delPaquete.ramasCubiertas, delPaquete.ramas)}" complexity="0">\n`
      + `      <classes>\n${xmlClases.join('\n')}\n      </classes>\n`
      + '    </package>',
    );
  }
  return '<?xml version="1.0" ?>\n'
    + '<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">\n'
    + `<coverage line-rate="${proporcion(total.cubiertas, total.lineas)}" branch-rate="${proporcion(total.ramasCubiertas, total.ramas)}" lines-covered="${total.cubiertas}" lines-valid="${total.lineas}" branches-covered="${total.ramasCubiertas}" branches-valid="${total.ramas}" complexity="0" version="0.1" timestamp="${ahora}">\n`
    + '  <sources>\n    <source>.</source>\n  </sources>\n'
    + `  <packages>\n${xmlPaquetes.join('\n')}${xmlPaquetes.length ? '\n' : ''}  </packages>\n`
    + '</coverage>\n';
}

function principal(argv) {
  const args = argv.slice(2);
  let entrada = null; let salida = null; let raiz = process.cwd();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' || args[i] === '--root') {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) { process.stderr.write(`lcov-to-xml: ${args[i]} pide un valor\n`); return 2; }
      if (args[i] === '--out') salida = v; else raiz = v;
      i++;
      continue;
    }
    if (args[i].startsWith('--')) { process.stderr.write(`lcov-to-xml: no conozco ${args[i]}\n`); return 2; }
    if (entrada) { process.stderr.write('lcov-to-xml: una sola entrada\n'); return 2; }
    entrada = args[i];
  }
  let texto;
  try { texto = fs.readFileSync(entrada === null ? 0 : entrada, 'utf8'); } catch (e) {
    process.stderr.write(`lcov-to-xml: no pude leer ${entrada === null ? 'la entrada estándar' : entrada} (${e.code || e.message})\n`);
    return 2;
  }
  const xml = aCobertura(relativasA(leerLcov(texto), raiz));
  if (salida) fs.writeFileSync(salida, xml); else process.stdout.write(xml);
  return 0;
}

if (require.main === module) process.exitCode = principal(process.argv);

module.exports = { leerLcov, relativasA, aCobertura, principal };
