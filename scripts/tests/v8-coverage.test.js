'use strict';
/**
 * v8-coverage.test.js — el lector de la cobertura de V8 (scripts/ci/v8-coverage.js): lo que deja Node con
 * NODE_V8_COVERAGE, sumado por línea y escrito como lcov (T-588).
 *
 *   T1 Lineas_CuentaDelRangoMasDeAdentro — una línea toma la cuenta del último rango que la contiene entera; las vacías y
 *      las de comentario no cuentan
 *   T2 Archivos_SoloLosDelRepo_SinPruebas — lo de Node, lo de afuera, las pruebas y node_modules no entran; dos procesos
 *      que miden el mismo archivo suman
 *   T3 Medicion_DeVerdad — un proceso de Node de verdad con NODE_V8_COVERAGE: la rama que no corrió da 0 y la que corrió, 1
 *   T4 Guion_UsoYCarpetaQueNoEsta — una carpeta que no está no frena; sin --out o con una opción desconocida sale 2
 *
 * Portable (`requiere: []`). Correr: node --test scripts/tests/v8-coverage.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'ci', 'v8-coverage.js');
const v8 = require(GUION);

function repoDePrueba(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'v8-coverage-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}
const escribir = (raiz, rel, texto) => { fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true }); fs.writeFileSync(path.join(raiz, rel), texto); };
const medicion = (carpeta, nombre, result) => { fs.mkdirSync(carpeta, { recursive: true }); fs.writeFileSync(path.join(carpeta, nombre), JSON.stringify({ result })); };

test('T1 Lineas_CuentaDelRangoMasDeAdentro', (t) => {
  const raiz = repoDePrueba(t);
  const fuente = 'const a = 1;\n\n// un comentario\nif (a) {\n  hecho();\n}\n';
  escribir(raiz, 'lib/x.js', fuente);
  const dentro = fuente.indexOf('  hecho();');
  medicion(path.join(raiz, 'raw'), 'p1.json', [{ url: pathToFileURL(path.join(raiz, 'lib/x.js')).href, functions: [
    { ranges: [{ startOffset: 0, endOffset: fuente.length, count: 1 }, { startOffset: dentro, endOffset: dentro + 11, count: 0 }] },
  ] }]);
  const acumulado = new Map();
  const r = v8.acumular(path.join(raiz, 'raw'), acumulado, { raiz });
  assert.strictEqual(r.procesos, 1);
  assert.deepStrictEqual([...acumulado.get('lib/x.js').entries()], [[1, 1], [4, 1], [5, 0], [6, 1]]);
  assert.match(v8.aLcov(acumulado), /^TN:\nSF:lib\/x\.js\nDA:1,1\nDA:4,1\nDA:5,0\nDA:6,1\nLF:4\nLH:3\nend_of_record\n$/);
  assert.deepStrictEqual(v8.lineasDe('a\n  \n * doc\n/* x */\n  b;').map((l) => l !== null), [true, false, false, false, true]);
});

test('T2 Archivos_SoloLosDelRepo_SinPruebas', (t) => {
  const raiz = repoDePrueba(t);
  for (const rel of ['lib/y.js', 'scripts/tests/z.test.js', 'tests/w.js', 'node_modules/m/i.js']) escribir(raiz, rel, 'uno();\n');
  const entera = (rel, count) => ({ url: pathToFileURL(path.join(raiz, rel)).href, functions: [{ ranges: [{ startOffset: 0, endOffset: 7, count }] }] });
  const raw = path.join(raiz, 'raw');
  medicion(raw, 'p1.json', [entera('lib/y.js', 2), entera('scripts/tests/z.test.js', 1), entera('tests/w.js', 1), entera('node_modules/m/i.js', 1),
    { url: 'node:internal/modules/cjs/loader', functions: [] }, { url: pathToFileURL(path.join(os.tmpdir(), 'afuera.js')).href, functions: [] }]);
  medicion(raw, 'p2.json', [entera('lib/y.js', 3)]);
  fs.writeFileSync(path.join(raw, 'roto.json'), '{');
  const acumulado = new Map();
  const r = v8.acumular(raw, acumulado, { raiz });
  assert.deepStrictEqual([...acumulado.keys()], ['lib/y.js']);
  assert.strictEqual(acumulado.get('lib/y.js').get(1), 5);
  assert.deepStrictEqual(r, { procesos: 2, ilegibles: 1 });
  for (const [rel, si] of [['scripts/ci/a.js', true], ['scripts/tests/a.js', false], ['x/a.test.js', false], ['../a.js', false], ['node_modules/a.js', false]]) {
    assert.strictEqual(v8.entra(rel), si, rel);
  }
});

test('T3 Medicion_DeVerdad', (t) => {
  const raiz = repoDePrueba(t);
  escribir(raiz, 'lib/rama.js', "'use strict';\nif (process.argv[2] === 'si') {\n  console.log('corrió');\n} else {\n  console.log('no');\n}\n");
  const raw = path.join(raiz, 'raw');
  const r = spawnSync(process.execPath, [path.join(raiz, 'lib/rama.js'), 'no'], { env: { ...process.env, NODE_V8_COVERAGE: raw }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const acumulado = new Map();
  v8.acumular(raw, acumulado, { raiz });
  const lineas = acumulado.get('lib/rama.js');
  assert.ok(lineas, `sin medición: ${[...acumulado.keys()]}`);
  assert.strictEqual(lineas.get(3), 0, 'la rama que no corrió');
  assert.strictEqual(lineas.get(5), 1, 'la rama que corrió');
});

test('T4 Guion_UsoYCarpetaQueNoEsta', (t) => {
  const raiz = repoDePrueba(t);
  const out = path.join(raiz, 'c.lcov');
  let r = spawnSync(process.execPath, [GUION, path.join(raiz, 'no-esta'), '--out', out, '--root', raiz], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), '');
  assert.match(r.stdout, /0 proceso\(s\), 0 archivo\(s\)/);
  for (const args of [[raiz], ['--out'], [raiz, '--out', out, '--unknown-flag']]) {
    r = spawnSync(process.execPath, [GUION, ...args], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
  }
});
