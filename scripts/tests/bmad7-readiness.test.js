'use strict';
/**
 * bmad7-readiness.test.js — el reporte diario de cada máquina dice qué BMAD tiene y si puede correr la 7 (uv y un Python
 * 3.11 o más), y el informe del buzón lo junta por máquina. Así se sabe a quién le falta algo antes de pasar a todo el
 * equipo a la 7.
 *
 * stable-data: árboles de juguete en la carpeta temporal; la comprobación de uv se pasa armada (no corre el uv de la
 * máquina).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const UP = () => require(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'));
const DOWN = () => require(path.join(ROOT, 'scripts', 'metrics', 'download-runs.js'));
const MANIFIESTO = path.join(ROOT, 'scripts', 'publishing', 'third-party-skills.json');

/** Un árbol instalado de juguete con el manifiesto de terceros; `siete`: con las carpetas que sólo trae la 7. */
function arbol(t, { siete = false, manifiesto = true } = {}) {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'bmad7-arbol-'));
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tree, 'scripts', 'publishing'), { recursive: true });
  if (manifiesto) fs.copyFileSync(MANIFIESTO, path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'));
  fs.mkdirSync(path.join(tree, 'skills', 'bmad-advanced-elicitation'), { recursive: true });
  if (siete) fs.mkdirSync(path.join(tree, 'skills', 'bmad-facilitate'), { recursive: true });
  return tree;
}
const LISTA = () => ({ ok: true, falta: null, version: '0.5.11' });
const SIN_PYTHON = () => ({ ok: false, falta: 'python', version: '0.5.11' });
const SIN_UV = () => ({ ok: false, falta: 'uv', version: null });
const VERSION_7 = require(MANIFIESTO).bmad7.version;

test('Bmad7_ReporteDeLaMaquina_VarianteUvYPython — lo que sube cada máquina', (t) => {
  assert.deepStrictEqual(UP().bmadFacts({ tree: arbol(t, { siete: true }), check: LISTA }),
    { variant: '7', version: VERSION_7, uv: '0.5.11', python311: true });
  assert.deepStrictEqual(UP().bmadFacts({ tree: arbol(t), check: SIN_PYTHON }),
    { variant: '6', version: null, uv: '0.5.11', python311: false });
  // sin uv no se sabe si hay Python: no se afirma que falta
  assert.deepStrictEqual(UP().bmadFacts({ tree: arbol(t), check: SIN_UV }),
    { variant: '6', version: null, uv: null, python311: null });
  // sin el manifiesto, o con la comprobación que falla, «no se sabe» (null), nunca un «no»
  assert.deepStrictEqual(UP().bmadFacts({ tree: arbol(t, { manifiesto: false }), check: () => { throw new Error('x'); } }),
    { variant: null, version: null, uv: null, python311: null });
  assert.strictEqual(UP().bmadFacts({ tree: null, check: LISTA }).variant, null);
});

test('Bmad7_InformeDelBuzon_PorMaquina — lista para la 7, qué le falta, o no medido', () => {
  const fila = (bmad) => DOWN().filaBmad7({ day: '2026-12-05', install: { version: '2026.12.05.4' }, ...(bmad === undefined ? {} : { bmad }) });
  assert.deepStrictEqual(fila({ variant: '6', version: null, uv: '0.5.11', python311: true }),
    { variante: '6', uv: '0.5.11', python311: true, lista: 'sí', falta: null });
  assert.deepStrictEqual(fila({ variant: '7', version: VERSION_7, uv: '0.5.11', python311: true }),
    { variante: '7', uv: '0.5.11', python311: true, lista: 'sí', falta: null });
  assert.strictEqual(fila({ variant: '6', version: null, uv: null, python311: null }).falta, 'uv');
  assert.strictEqual(fila({ variant: '6', version: null, uv: null, python311: null }).lista, 'no');
  assert.strictEqual(fila({ variant: '6', version: null, uv: '0.5.11', python311: false }).falta, 'Python 3.11');
  // una versión que todavía no lo sube, o un valor con otra forma: no medido
  assert.strictEqual(fila(undefined).lista, 'no medido');
  assert.strictEqual(fila({ variant: 'rm -rf', uv: 3 }).lista, 'no medido');
});

test('Bmad7_TiposDelBuzon_TodosConCuenta @T-598 — cada tipo de archivo del buzón tiene su cuenta en los informes (el de «en-curso/» los hacía caer)', () => {
  const { tipoDelBlob, TIPOS_DE_BLOB } = DOWN();
  const archivos = ['registros/place.json', 'instincts/2026-12-06.json', 'jornadas/2026-12-06.json', 'office-keys/k.json', 'en-curso/run.json', 'r.hilo.jsonl.gz', 'r.cambio.json.gz', 'r.json.gz'];
  for (const archivo of archivos) assert.ok(TIPOS_DE_BLOB.includes(tipoDelBlob({ archivo })), `${archivo} → ${tipoDelBlob({ archivo })} no tiene cuenta`);
  assert.ok(TIPOS_DE_BLOB.includes(tipoDelBlob(null)));
});
