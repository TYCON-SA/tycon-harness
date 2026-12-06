#!/usr/bin/env node
'use strict';
/**
 * lcov-to-cobertura.js — convierte un reporte lcov (el que emite `node --test --experimental-test-coverage
 * --test-reporter=lcov`, Node puro, sin dependencias) a Cobertura XML, el formato que consume la cobertura de
 * código de este repo.
 *
 * POR QUÉ ASÍ: lcov ya trae, por línea y por rama, la cuenta de ejecuciones (`DA:`, `BRDA:`); esto es un
 * REMAPEO de campos a otro formato, no una reconstrucción a partir de un agregado. No agrega ninguna
 * dependencia de npm: el arnés entero es Node puro.
 *
 * ENTRADA (stdin o el primer argumento): un archivo lcov, posiblemente con más de un bloque `SF:`/`end_of_record`
 * para el mismo archivo (una corrida por tanda de pruebas): los bloques del mismo `SF:` se SUMAN línea por línea
 * y rama por rama antes de escribir el XML.
 *
 * SALIDA (stdout o --out <archivo>): Cobertura XML con <packages>/<classes>/<lines>/<line hits="N"
 * [branch="true" condition-coverage="…"]>.
 *
 * USO:  node scripts/ci/lcov-to-cobertura.js <entrada.lcov> --out <salida.xml>
 *       node scripts/ci/lcov-to-cobertura.js --out <salida.xml> < entrada.lcov
 *
 * Casos: scripts/tests/lcov-to-cobertura.test.js
 */

const fs = require('fs');

function parseLcov(text) {
  // archivo -> { lines: Map<n, hits>, branches: Map<"n,blk,branch", hits> }
  const archivos = new Map();
  let actual = null;
  for (const linea of text.split('\n')) {
    const l = linea.trim();
    if (!l) continue;
    if (l.startsWith('SF:')) {
      const ruta = l.slice(3);
      if (!archivos.has(ruta)) archivos.set(ruta, { lines: new Map(), branches: new Map() });
      actual = archivos.get(ruta);
      continue;
    }
    if (l === 'end_of_record') { actual = null; continue; }
    if (!actual) continue;
    if (l.startsWith('DA:')) {
      const [n, hits] = l.slice(3).split(',');
      const num = Number(n);
      const h = Number(hits) || 0;
      actual.lines.set(num, (actual.lines.get(num) || 0) + h);
      continue;
    }
    if (l.startsWith('BRDA:')) {
      const [n, bloque, rama, hits] = l.slice(5).split(',');
      const clave = `${n},${bloque},${rama}`;
      const h = hits === '-' ? 0 : Number(hits) || 0;
      const linea_n = Number(n);
      actual.branches.set(clave, { linea: linea_n, hits: (actual.branches.get(clave)?.hits || 0) + h });
      continue;
    }
  }
  return archivos;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function nombreClase(ruta) {
  return ruta.replace(/\//g, '.');
}

function paquete(ruta) {
  const partes = ruta.split('/');
  partes.pop();
  return partes.join('.');
}

function toCobertura(archivos) {
  let lineasValidas = 0;
  let lineasCubiertas = 0;
  let ramasValidas = 0;
  let ramasCubiertas = 0;

  const porPaquete = new Map();
  for (const [ruta, datos] of archivos) {
    const pkg = paquete(ruta) || '(root)';
    if (!porPaquete.has(pkg)) porPaquete.set(pkg, []);
    porPaquete.get(pkg).push({ ruta, datos });
  }

  const xmlPaquetes = [];
  for (const [pkg, clases] of porPaquete) {
    const xmlClases = [];
    let pkgLineasValidas = 0;
    let pkgLineasCubiertas = 0;
    let pkgRamasValidas = 0;
    let pkgRamasCubiertas = 0;

    for (const { ruta, datos } of clases) {
      // ramas por línea, para el atributo condition-coverage de cada <line>
      const ramasPorLinea = new Map();
      for (const { linea, hits } of datos.branches.values()) {
        if (!ramasPorLinea.has(linea)) ramasPorLinea.set(linea, []);
        ramasPorLinea.get(linea).push(hits);
        ramasValidas++;
        pkgRamasValidas++;
        if (hits > 0) { ramasCubiertas++; pkgRamasCubiertas++; }
      }

      const numerosDeLinea = [...datos.lines.keys()].sort((a, b) => a - b);
      const xmlLineas = [];
      for (const n of numerosDeLinea) {
        const hits = datos.lines.get(n);
        lineasValidas++;
        pkgLineasValidas++;
        if (hits > 0) { lineasCubiertas++; pkgLineasCubiertas++; }
        const ramas = ramasPorLinea.get(n);
        if (ramas && ramas.length) {
          const cubiertas = ramas.filter((h) => h > 0).length;
          const pct = Math.round((cubiertas / ramas.length) * 100);
          xmlLineas.push(
            `        <line number="${n}" hits="${hits}" branch="true" condition-coverage="${pct}% (${cubiertas}/${ramas.length})"/>`
          );
        } else {
          xmlLineas.push(`        <line number="${n}" hits="${hits}" branch="false"/>`);
        }
      }

      const lr = numerosDeLinea.length ? lineasRate(datos.lines) : 0;
      const br = ramaRate(datos.branches);
      xmlClases.push(
        `      <class name="${esc(nombreClase(ruta))}" filename="${esc(ruta)}" line-rate="${lr}" branch-rate="${br}" complexity="0">\n` +
          `        <methods/>\n` +
          `        <lines>\n${xmlLineas.join('\n')}\n        </lines>\n` +
          `      </class>`
      );
    }

    const pkgLr = pkgLineasValidas ? pkgLineasCubiertas / pkgLineasValidas : 0;
    const pkgBr = pkgRamasValidas ? pkgRamasCubiertas / pkgRamasValidas : 0;
    xmlPaquetes.push(
      `    <package name="${esc(pkg)}" line-rate="${pkgLr}" branch-rate="${pkgBr}" complexity="0">\n` +
        `      <classes>\n${xmlClases.join('\n')}\n      </classes>\n` +
        `    </package>`
    );
  }

  const lineRate = lineasValidas ? lineasCubiertas / lineasValidas : 0;
  const branchRate = ramasValidas ? ramasCubiertas / ramasValidas : 0;
  const ahora = Math.floor(Date.now() / 1000);

  return (
    `<?xml version="1.0" ?>\n` +
    `<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">\n` +
    `<coverage line-rate="${lineRate}" branch-rate="${branchRate}" lines-covered="${lineasCubiertas}" lines-valid="${lineasValidas}" branches-covered="${ramasCubiertas}" branches-valid="${ramasValidas}" complexity="0" version="0.1" timestamp="${ahora}">\n` +
    `  <sources>\n    <source>.</source>\n  </sources>\n` +
    `  <packages>\n${xmlPaquetes.join('\n')}\n  </packages>\n` +
    `</coverage>\n`
  );
}

function lineasRate(lines) {
  const total = lines.size;
  if (!total) return 0;
  let cubiertas = 0;
  for (const h of lines.values()) if (h > 0) cubiertas++;
  return cubiertas / total;
}

function ramaRate(branches) {
  const total = branches.size;
  if (!total) return 0;
  let cubiertas = 0;
  for (const { hits } of branches.values()) if (hits > 0) cubiertas++;
  return cubiertas / total;
}

function main(argv) {
  const args = argv.slice(2);
  let entrada = null;
  let salida = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') { salida = args[++i]; continue; }
    if (!entrada && !args[i].startsWith('--')) entrada = args[i];
  }
  const texto = entrada ? fs.readFileSync(entrada, 'utf8') : fs.readFileSync(0, 'utf8');
  const archivos = parseLcov(texto);
  const xml = toCobertura(archivos);
  if (salida) fs.writeFileSync(salida, xml);
  else process.stdout.write(xml);
}

if (require.main === module) main(process.argv);

module.exports = { parseLcov, toCobertura };
