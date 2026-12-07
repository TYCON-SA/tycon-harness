'use strict';
/**
 * lcov-to-xml.test.js — el conversor de la cobertura de código (scripts/ci/lcov-to-xml.js): un lcov de
 * `node --test --experimental-test-coverage` pasa a Cobertura XML, el formato que pide la subida de GitHub.
 *
 *   T1 Lcov_LineasYRamas_SeRemapean — cada línea con sus ejecuciones y cada rama con su condition-coverage
 *   T2 Lcov_MismoArchivoDosVeces_SeSuman — dos bloques del mismo archivo (dos tandas de pruebas) suman sus cuentas
 *   T3 Rutas_RelativasALaRaiz_LasDeAfueraNoEntran — un SF absoluto se escribe relativo a --root; uno de afuera no entra
 *   T4 Xml_Totales_YEscapado — los totales del <coverage> cuadran y una ruta con & o < sale escapada
 *   T5 Guion_EntradaYSalida_YUsoEquivocado — por archivo y por la entrada estándar; una opción sin valor, una opción
 *      desconocida o una entrada que no está salen 2
 *
 * Portable (`requiere: []`). Correr: node --test scripts/tests/lcov-to-xml.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'ci', 'lcov-to-xml.js');
const c = require(GUION);

const LCOV = [
  'TN:',
  'SF:/repo/scripts/lib/a.js',
  'DA:1,3',
  'DA:2,0',
  'DA:5,1',
  'BRDA:5,0,0,1',
  'BRDA:5,0,1,0',
  'end_of_record',
  '',
].join('\n');

test('T1 Lcov_LineasYRamas_SeRemapean', () => {
  const xml = c.aCobertura(c.relativasA(c.leerLcov(LCOV), '/repo'), { ahora: 1 });
  assert.match(xml, /<class name="scripts\.lib\.a\.js" filename="scripts\/lib\/a\.js"/);
  assert.match(xml, /<line number="1" hits="3" branch="false"\/>/);
  assert.match(xml, /<line number="2" hits="0" branch="false"\/>/);
  assert.match(xml, /<line number="5" hits="1" branch="true" condition-coverage="50% \(1\/2\)"\/>/);
  assert.match(xml, /<package name="scripts\.lib"/);
});

test('T2 Lcov_MismoArchivoDosVeces_SeSuman', () => {
  const dos = `${LCOV}SF:/repo/scripts/lib/a.js\nDA:2,4\nBRDA:5,0,1,2\nend_of_record\n`;
  const xml = c.aCobertura(c.relativasA(c.leerLcov(dos), '/repo'), { ahora: 1 });
  assert.match(xml, /<line number="2" hits="4" branch="false"\/>/);
  assert.match(xml, /condition-coverage="100% \(2\/2\)"/);
  // un «-» en las ejecuciones de una rama es cero, y un renglón roto no rompe la lectura
  const raro = c.leerLcov('SF:x.js\nDA:no,1\nBRDA:3,0,0,-\nend_of_record\n');
  assert.strictEqual(raro.get('x.js').lineas.size, 0);
  assert.strictEqual(raro.get('x.js').ramas.get('3,0,0').ejecuciones, 0);
});

test('T3 Rutas_RelativasALaRaiz_LasDeAfueraNoEntran', () => {
  const lcov = 'SF:/repo/scripts/b.js\nDA:1,1\nend_of_record\nSF:/otra/node_modules/c.js\nDA:1,1\nend_of_record\nSF:relativa/d.js\nDA:1,0\nend_of_record\n';
  const r = c.relativasA(c.leerLcov(lcov), '/repo');
  assert.deepStrictEqual([...r.keys()].sort(), ['relativa/d.js', 'scripts/b.js']);
  // la misma ruta por dos caminos (absoluta y relativa) suma sus cuentas
  const igual = c.relativasA(c.leerLcov('SF:/repo/x.js\nDA:1,1\nend_of_record\nSF:x.js\nDA:1,2\nend_of_record\n'), '/repo');
  assert.strictEqual(igual.get('x.js').lineas.get(1), 3);
});

test('T4 Xml_Totales_YEscapado', () => {
  const lcov = 'SF:/repo/a&b/<c>.js\nDA:1,1\nDA:2,0\nend_of_record\nSF:/repo/z.js\nDA:1,1\nend_of_record\n';
  const xml = c.aCobertura(c.relativasA(c.leerLcov(lcov), '/repo'), { ahora: 7 });
  assert.match(xml, /lines-covered="2" lines-valid="3"/);
  assert.match(xml, /timestamp="7"/);
  assert.match(xml, /filename="a&amp;b\/&lt;c&gt;\.js"/);
  assert.doesNotMatch(xml, /filename="a&b/);
  assert.match(xml, /<package name="\(raiz\)"/);
  // sin archivos, un XML válido con totales en cero
  assert.match(c.aCobertura(new Map(), { ahora: 1 }), /lines-covered="0" lines-valid="0"/);
});

test('T5 Guion_EntradaYSalida_YUsoEquivocado', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcov-a-cobertura-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entrada = path.join(dir, 'cov.lcov');
  fs.writeFileSync(entrada, LCOV);
  const salida = path.join(dir, 'cov.xml');
  const corre = (args, opciones = {}) => spawnSync(process.execPath, [GUION, ...args], { encoding: 'utf8', ...opciones });
  let r = corre([entrada, '--out', salida, '--root', '/repo']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(salida, 'utf8'), /filename="scripts\/lib\/a\.js"/);
  r = corre(['--root', '/repo'], { input: LCOV });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /<coverage /);
  for (const args of [['--out'], ['--unknown-flag'], [path.join(dir, 'no-esta.lcov')], [entrada, entrada]]) {
    r = corre(args, { input: '' });
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /lcov-to-xml: /);
  }
});
