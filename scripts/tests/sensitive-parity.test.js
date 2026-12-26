'use strict';
// sensitive-parity.test.js — lo sensible es una sola lista, y el freno local (skills/tycon-pipeline/scripts/lib/save-ok.js)
// la lee de scripts/lib/sensitive-paths.json: por la ruta y por lo que carga un archivo. La CI no la lee.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LISTA = path.join(ROOT, 'scripts', 'lib', 'sensitive-paths.json');
const saveOk = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-ok.js'));

test('T1 SensitivePaths_DatoUnico_SignaturesLoLee @story-8.347 @ac-1: signatures.js da las dos listas del JSON, congeladas', () => {
  const j = JSON.parse(fs.readFileSync(LISTA, 'utf8'));
  const sig = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  assert.ok(Array.isArray(j.sensitive) && j.sensitive.every((g) => typeof g.why === 'string' && g.why && Array.isArray(g.paths) && g.paths.length), 'cada grupo trae su motivo y sus rutas');
  assert.deepStrictEqual([...sig.SENSITIVE], j.sensitive.flatMap((g) => g.paths));
  assert.deepStrictEqual([...sig.REQUIERE_SENSIBLE], j.requires_sensitive);
  assert.ok(Object.isFrozen(sig.SENSITIVE) && Object.isFrozen(sig.REQUIERE_SENSIBLE));
});

test('T10 Inventory_SensitivePaths_SignOnChange @story-8.347 @ac-6: el inventario real pide la constancia en cada cambio de la lista', () => {
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const bc = inv.controls.find((c) => c.name === 'base-controls');
  assert.ok(bc, 'el control base-controls está en el inventario');
  const regla = bc.rules.find((r) => (typeof r === 'string' ? r : r.path) === 'scripts/lib/sensitive-paths.json');
  assert.ok(regla && regla.sign_on_change === true, 'scripts/lib/sensitive-paths.json es regla de base-controls con sign_on_change');
});

test('T11 SensitivePaths_ScriptsCi_EsSensible @T-574: todo lo de scripts/ci es sensible', () => {
  assert.ok(saveOk.esSensible('scripts/ci/tycon-ci-gate.js'), 'el portón de la CI es sensible');
  assert.ok(saveOk.esSensible('scripts/ci/uno-nuevo.js'), 'un guion nuevo de scripts/ci es sensible');
  assert.ok(saveOk.esSensible('scripts/ci/lib/algo.sh'), 'también lo de sus subcarpetas');
  assert.ok(!saveOk.esSensible('scripts/cio/otro.js'), 'el nombre parecido no cuenta');
});

test('T11b SensitivePaths_AtajoDelConector_EsSensible @T-737: el guion del atajo de la CI, que vive en el conector, es sensible; el resto del conector no', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'integrations', 'github', 'scripts', 'ci-fast-path.js')), 'el atajo de la CI vive en esa ruta: si se muda, la lista tiene que mudarse con él');
  assert.ok(saveOk.esSensible('integrations/github/scripts/ci-fast-path.js'), 'el atajo de la CI del conector es sensible');
  assert.ok(saveOk.esSensible('integrations/github/scripts/pr-quality-gate.js'), 'el freno de calidad del pedido (T-862) también');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/repos.js'), 'otro guion del conector no lo es');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/ci-queue.js'), 'ni otro guion de la CI del conector: va el archivo, no un patrón');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/ci-fast-path.js.bak'), 'un nombre que empieza igual no cuenta');
});

test('T13 SensitivePaths_TablaDeLosPasos_EsSensible @T-2235: la tabla de los pasos es sensible: de ahí sale qué pasos no se apagan', () => {
  assert.ok(saveOk.esSensible('skills/tycon-pipeline/scripts/lib/steps.json'), 'la tabla de los pasos es sensible');
  assert.ok(!saveOk.esSensible('skills/tycon-pipeline/scripts/lib/steps.md'), 'otro archivo con el mismo nombre no cuenta');
});

test('T14 SensitivePaths_ImportYMayusculas: un `import … from` de un archivo de firmas o de avisos cuenta, y la ruta vale con otras mayúsculas', () => {
  assert.strictEqual(saveOk.requiereSensible("import x from './notify.js';"), true, 'import con .js');
  assert.strictEqual(saveOk.requiereSensible('import y from `../lib/owner-window`;'), true, 'import sin .js y con acento grave');
  assert.strictEqual(saveOk.requiereSensible("import z from './otra.js';"), false, 'el import de otro archivo no cuenta');
  assert.ok(saveOk.esSensible('Skills/TYCON-Pipeline/Scripts/Marker.js'), 'la misma ruta con otras mayúsculas es sensible');
});

test('T12 RequiereSensible_RutaArmada_PathJoin @T-574: cargar un archivo de firmas armando la ruta con path.join o path.resolve también cuenta', () => {
  const si = [
    "const a = require(path.join(skills, 'tycon-pipeline', 'scripts', 'lib', 'approvals.js'));",
    'const a = require(path.join(__dirname, "..", "lib", "signatures"));',
    "const a = require( path.resolve(os.homedir(), 'x', 'notify.js') );",
    "const a = require(path.join(process.env.D || '', '..', 'lib', 'owner-window.js'));",
    "const a = require(join(RAIZ, 'scripts/lib/delegated-signing.js'));",
    "const a = await import(path.join(RAIZ, 'lib', 'approvals.js'));",
    // el pase adversarial: la coma final de prettier en varias líneas, y dos niveles de llamadas en los argumentos
    "const a = require(path.join(\n  RAIZ,\n  'lib',\n  'approvals.js',\n));",
    "const a = require(path.join(path.dirname(path.resolve(R)), 'lib', 'signatures.js'));",
  ];
  const no = [
    "const a = require(path.join(RAIZ, 'lib', 'approvals-viejas.js'));",
    "const a = path.join(RAIZ, 'lib', 'approvals.js');",
    "const a = require(path.join(RAIZ, 'lib', 'otra.js')); const b = 'approvals.js';",
  ];
  for (const t of si) assert.strictEqual(saveOk.requiereSensible(t), true, `cuenta: ${t}`);
  for (const t of no) assert.strictEqual(saveOk.requiereSensible(t), false, `no cuenta: ${t}`);
});
