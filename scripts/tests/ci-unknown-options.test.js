'use strict';
// ci-unknown-options.test.js — una opción que un guion de scripts/ci (o del conector de Azure DevOps) no conoce sale en
// rojo y se nombra. Ninguno la toma por ausente, por un archivo o por una ruta. Cada caso pasa una opción con un nombre
// de antes de octubre: ya no hay quien la traduzca, y el pipeline que todavía la use tiene que enterarse en el acto.
//
// Las llaves TYCON_REVIEW_A_DONE y TYCON_ROSTER_NAMES del portón frenan sólo con `block`: el valor de antes ya no frena.
//
// 🔴 mutación: sacar el rechazo de cualquiera de los guiones de check-product-parity, check-trigger-without-docs,
// check-unreplaced-placeholders, stub-pipeline-steps, pr-verdict o suites-report lo deja seguir como si la opción no
// estuviera, y su caso sale rojo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const CI = path.join(ROOT, 'scripts', 'ci');
const ADO = path.join(ROOT, 'integrations', 'azure-devops', 'scripts');

// los nombres de antes van por partes: escritos enteros, esta prueba sería una mención vieja del repo
const OLD = {
  type: ['ti', 'po'].join(''),
  pairs: ['pa', 'res'].join(''),
  root: ['ra', 'iz'].join(''),
  file: ['archi', 'vo'].join(''),
  exclude: ['exclu', 'ir'].join(''),
  queue: ['co', 'la'].join(''),
  currentBench: ['banco', 'actual'].join('-'),
  fail: ['fa', 'llar'].join(''),
  runs: ['corri', 'das'].join(''),
  project: ['proyec', 'to'].join(''),
  blockValue: ['fre', 'no'].join(''),
};

const KEPT_TYCON = new Set(['TYCON_TEST_RUN', 'TYCON_REPOS_ROOT']);

/** La casa de prueba y una carpeta de trabajo vacía adentro: ningún guion escribe en la casa real ni en el repo. */
function lab(t) {
  const house = casaDePrueba('ci-unknown-options');
  t.after(() => house.limpiar());
  const work = path.join(house.dir, 'work');
  fs.mkdirSync(work);
  // sin las llaves del arnés de la sesión ni la marca de Azure: cada guion lee sólo lo que le pasa la prueba
  const env = {};
  for (const [k, v] of Object.entries(house.env)) if ((!k.startsWith('TYCON_') || KEPT_TYCON.has(k)) && k !== 'TF_BUILD') env[k] = v;
  return { work, env };
}

function run(t, program, args) {
  const { work, env } = lab(t);
  const isShell = program.endsWith('.sh');
  const result = spawnSync(isShell ? 'bash' : process.execPath, [program, ...args.map((a) => a.replace('<work>', work))], {
    cwd: work, env, encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  return { status: result.status, out: `${result.stdout || ''}${result.stderr || ''}`, error: result.error };
}

const CASES = [
  { name: 'audit-dependencies.js', program: path.join(CI, 'audit-dependencies.js'), option: `--${OLD.type}`, args: ['x'] },
  { name: 'check-plugin-manifests.js', program: path.join(CI, 'check-plugin-manifests.js'), option: `--${OLD.pairs}`, args: ['x'] },
  { name: 'check-product-parity.js', program: path.join(CI, 'check-product-parity.js'), option: `--${OLD.root}`, args: ['<work>'] },
  { name: 'check-trigger-without-docs.js', program: path.join(CI, 'check-trigger-without-docs.js'), option: `--${OLD.file}`, args: ['x.yml'] },
  { name: 'check-unreplaced-placeholders.js', program: path.join(CI, 'check-unreplaced-placeholders.js'), option: `--${OLD.exclude}`, args: ['<work>', '<work>'] },
  { name: 'open-pr-per-finding.sh', program: path.join(CI, 'open-pr-per-finding.sh'), option: `--${OLD.queue}`, args: ['x'] },
  { name: 'pr-verdict.js', program: path.join(CI, 'pr-verdict.js'), option: `--${OLD.currentBench}`, args: ['x.json'] },
  { name: 'stub-pipeline-steps.js', program: path.join(CI, 'stub-pipeline-steps.js'), before: ['azure-pipelines.yml'], option: `--${OLD.fail}`, args: ['x'] },
  { name: 'suites-report.js', program: path.join(CI, 'suites-report.js'), option: `--${OLD.runs}`, args: ['2'] },
  { name: 'grant-new-product-permissions.js', program: path.join(ADO, 'grant-new-product-permissions.js'), option: `--${OLD.project}`, args: ['x'] },
  { name: 'validate-pipeline-in-ado.sh', program: path.join(ADO, 'validate-pipeline-in-ado.sh'), option: `--${OLD.project}`, args: ['x'] },
];

for (const c of CASES) {
  test(`OpcionDesconocida_SaleRojaYSeNombra — ${c.name}`, (t) => {
    const r = run(t, c.program, [...(c.before || []), c.option, ...c.args]);
    assert.ifError(r.error);
    assert.strictEqual(r.status, 2, `${c.name} ${c.option}: sale 2, no sigue como si no estuviera (rc ${r.status})\n${r.out}`);
    assert.ok(r.out.includes(c.option), `${c.name}: el mensaje nombra la opción ${c.option}\n${r.out}`);
    assert.match(r.out, /desconocid/, `${c.name}: dice que no la conoce\n${r.out}`);
  });
}

test('LlaveDelPorton_FrenaSoloConBlock — el valor de antes ya no frena', () => {
  const { llaveFrena } = require(path.join(CI, 'tycon-ci-gate.js'));
  assert.strictEqual(llaveFrena('block'), true);
  assert.strictEqual(llaveFrena(OLD.blockValue), false);
  assert.strictEqual(llaveFrena(undefined), false);
  assert.strictEqual(llaveFrena(''), false);
});
