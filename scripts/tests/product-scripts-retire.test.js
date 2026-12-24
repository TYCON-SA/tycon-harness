'use strict';
// product-scripts-retire.test.js — los guiones de los pipelines de productos salen del núcleo con fecha: hasta el día del
// retiro siguen enteros y avisan en cada corrida de Azure; desde ese día, si queda uno, esta prueba frena.
// stable-data: T5 lee el reloj a propósito: es el plazo. El día del retiro da rojo mientras quede un guion de la lista.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const retire = require(path.join(ROOT, 'scripts', 'ci', 'product-scripts-retire.js'));

const lab = () => fs.mkdtempSync(path.join(os.tmpdir(), 'retiro-'));
const copyScripts = (dir, names) => {
  fs.mkdirSync(path.join(dir, 'scripts', 'ci'), { recursive: true });
  for (const n of names) fs.copyFileSync(path.join(ROOT, 'scripts', 'ci', n), path.join(dir, 'scripts', 'ci', n));
};

test('T1 Lista_LaFechaYLosGuiones @A492 — el retiro es el 15/1/2027 y la lista nombra los 15 guiones, todos en scripts/ci', () => {
  assert.strictEqual(retire.PRODUCT_SCRIPTS_RETIRE_FROM, '2027-01-15');
  assert.strictEqual(retire.SCRIPTS.length, 15);
  for (const n of retire.SCRIPTS) assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'ci', n)), n);
  // release-notes.sh y run-base.sh los usan sólo los pipelines de productos: se van con los otros
  for (const n of ['release-notes.sh', 'run-base.sh']) assert.ok(retire.SCRIPTS.includes(n), `${n} se va con los otros`);
  assert.ok(!retire.ON_RETIRE.some((x) => /se quedan.*(release-notes|run-base)\.sh/.test(x)), 'y no figuran entre los ayudantes que se quedan');
  assert.ok(!retire.SCRIPTS.includes('check-plugin-manifests.js'), 'check-plugin-manifests.js lo corre un paquete como control en la máquina de cada dev: se queda');
  assert.ok(!fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'check-plugin-manifests.js'), 'utf8').includes('product-script-retiring'), 'y no avisa que se va');
  assert.ok(retire.ON_RETIRE.length >= 5, 'lo que el día del retiro hay que tocar además está escrito');
});

test('T2 AntesDelRetiro_TodosAvisan @A492 — antes del día, cada guion tiene su aviso (menos el de las notas de versión) y no falta nada', () => {
  assert.deepStrictEqual(retire.problems({ root: ROOT, today: '2026-12-04' }), []);
  for (const n of retire.SCRIPTS.filter((s) => s !== retire.SILENT)) assert.ok(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', n), 'utf8').includes(retire.blockFor(n)), `${n} trae el aviso tal cual`);
  // un guion sin su aviso se nombra
  const dir = lab();
  copyScripts(dir, retire.SCRIPTS);
  const f = path.join(dir, 'scripts', 'ci', 'smoke-forms.sh');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(retire.blockFor('smoke-forms.sh'), ''));
  const ps = retire.problems({ root: dir, today: '2026-12-04' });
  assert.strictEqual(ps.length, 1, ps.join('\n'));
  assert.match(ps[0], /smoke-forms\.sh/);
  assert.match(ps[0], /no avisa/);
});

test('T3 DesdeElRetiro_FrenaSiQuedaUno @A492 — desde el 15/1/2027 cada guion que sigue es un problema; sin ninguno, nada', () => {
  const dir = lab();
  copyScripts(dir, ['smoke-forms.sh', 'affected-forms.js']);
  for (const today of ['2027-01-15', '2027-03-01']) {
    const ps = retire.problems({ root: dir, today });
    assert.strictEqual(ps.length, 2, ps.join('\n'));
    assert.match(ps.join('\n'), /smoke-forms\.sh[^\n]*se retiraba el 2027-01-15/);
  }
  // el día anterior, los que faltan no son problema: ya salieron antes
  assert.deepStrictEqual(retire.problems({ root: lab(), today: '2027-01-14' }), []);
  assert.deepStrictEqual(retire.problems({ root: lab(), today: '2027-01-15' }), []);
});

test('T4 Aviso_SoloEnAzureYSinLaMarcaDelPerfil @A492 — corre en Azure: avisa por la salida de error; con la marca del perfil al lado, calla', () => {
  const dir = lab();
  copyScripts(dir, ['smoke-forms.sh', 'affected-forms.js', 'typecheck-forms.js', 'legacy-options.js', 'legacy-files.js']);
  const ci = path.join(dir, 'scripts', 'ci');
  const run = (file, env) => {
    const cmd = file.endsWith('.js') ? process.execPath : 'bash';
    return spawnSync(cmd, [path.join(ci, file)], { encoding: 'utf8', env: { ...process.env, HOME: dir, TF_BUILD: '', ...env }, cwd: dir, timeout: 30000, windowsHide: true });
  };
  for (const file of ['smoke-forms.sh', 'affected-forms.js']) {
    const azure = run(file, { TF_BUILD: 'True' });
    assert.match(azure.stderr, new RegExp(`##vso\\[task\\.logissue type=warning\\]${file.replace('.', '\\.')} sale del arnés público el 15/1/2027`), `${file}: ${azure.stderr}`);
    assert.doesNotMatch(azure.stdout, /sale del arnés público/, `${file}: el aviso no va por la salida normal`);
    assert.doesNotMatch(run(file, {}).stderr, /sale del arnés público/, `${file}: fuera de Azure no avisa`);
  }
  // un .js que requiere a otro de la lista avisa una sola vez: el suyo
  const both = run('typecheck-forms.js', { TF_BUILD: 'True' }).stderr;
  assert.strictEqual((both.match(/sale del arnés público/g) || []).length, 1, both);
  assert.match(both, /typecheck-forms\.js sale del arnés público/);
  fs.writeFileSync(path.join(ci, '.from-team-profile'), '');
  for (const file of ['smoke-forms.sh', 'affected-forms.js']) assert.doesNotMatch(run(file, { TF_BUILD: 'True' }).stderr, /sale del arnés público/, `${file}: con la marca no avisa`);
});

test('T5 Plazo_ConElRelojDeVerdad @A492 — hoy no falta nada: el día del retiro esta prueba frena hasta que salgan del núcleo', () => {
  const today = retire.localDay(new Date());
  const ps = retire.problems({ root: ROOT, today });
  assert.deepStrictEqual(ps, [], `${ps.join('\n')}\n→ sacalos de scripts/ci (sus copias viven en el paquete de productos del perfil), sacá esta lista y resolvé lo que nombra ON_RETIRE:\n${retire.ON_RETIRE.join('\n')}`);
});

test('T6 Insert_PoneArreglaYNoRepite @A492 — sin aviso lo pone, con uno viejo lo cambia en su lugar, y la segunda vez no toca nada', () => {
  const dir = lab();
  copyScripts(dir, retire.SCRIPTS);
  const ci = path.join(dir, 'scripts', 'ci');
  const original = Object.fromEntries(retire.SCRIPTS.map((n) => [n, fs.readFileSync(path.join(ci, n), 'utf8')]));
  // sin aviso
  fs.writeFileSync(path.join(ci, 'smoke-forms.sh'), original['smoke-forms.sh'].replace(`${retire.blockFor('smoke-forms.sh')}\n`, ''));
  // con un aviso viejo (otra fecha)
  fs.writeFileSync(path.join(ci, 'affected-forms.js'), original['affected-forms.js'].replace(retire.blockFor('affected-forms.js'), retire.blockFor('affected-forms.js').replace('15/1/2027', '1/1/2027')));
  assert.deepStrictEqual(retire.insert(dir).sort(), ['affected-forms.js', 'smoke-forms.sh']);
  for (const n of retire.SCRIPTS) assert.strictEqual(fs.readFileSync(path.join(ci, n), 'utf8'), original[n], `${n} queda igual que el del repo`);
  assert.deepStrictEqual(retire.insert(dir), [], 'la segunda vez no toca nada');
  assert.deepStrictEqual(retire.problems({ root: dir, today: '2026-12-04' }), []);
});

test('T8 NotaDeVersion_SinElAvisoInterno — en Azure, la nota armada juntando las dos salidas no trae el aviso del retiro', () => {
  const dir = lab();
  try {
    copyScripts(dir, ['release-notes.sh', 'legacy-options.sh']);
    // así la arma el pipeline de un backend: las dos salidas juntas, sin los renglones que empiezan con [release-notes]
    const r = spawnSync('bash', ['-c', "bash scripts/ci/release-notes.sh --local Demo 2>&1 | grep -v '^\\[release-notes\\]'"], {
      encoding: 'utf8', env: { ...process.env, HOME: dir, TF_BUILD: 'True' }, cwd: dir, timeout: 30000, windowsHide: true,
    });
    assert.match(r.stdout, /^Últimos cambios/, `el primer renglón es el de la nota: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /##vso|sale del arnés público/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Las suites de los 15 guiones prueban la plantilla del perfil, no la copia del núcleo: viven en el repo privado que corre
// la validación de la organización, con el perfil a mano. Acá no queda ninguna, ni en el árbol ni en la lista de suites,
// ni el servidor de juguete que usaban las dos de despliegue.
const PRODUCT_SUITES = Object.freeze([
  'affected-forms.test.sh', 'backend-to-version.test.sh', 'deploy-plugin.test.sh', 'deploy-plugin-config.test.sh',
  'deploy-record.test.sh', 'forms-to-version.test.sh', 'label-prs.test.sh', 'publish-bump.test.sh',
  'recompute-zip-notes.test.sh', 'release-notes.test.sh', 'release-notes-parity.test.sh', 'rollback-guard.test.sh',
  'smoke.test.sh', 'smoke-forms-reason.test.sh', 'typecheck-forms.test.js',
]);

test('T7 SuitesDeLosGuiones_FueraDelNucleo — las 15 suites de los guiones de productos no están en el árbol ni en la lista', () => {
  const inTree = PRODUCT_SUITES.filter((s) => fs.existsSync(path.join(ROOT, 'scripts', 'tests', s)));
  if (fs.existsSync(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-plugin-host.sh'))) inTree.push('lib/fake-plugin-host.sh');
  assert.deepStrictEqual(inTree, [], `siguen en scripts/tests (sus pruebas viven en el repo privado, contra la plantilla del perfil): ${inTree.join(', ')}`);
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const listed = [...(reg.diarias || []), ...(reg.semanales || [])].map((e) => e.ruta).filter((r) => PRODUCT_SUITES.some((s) => r === `tests/${s}`));
  assert.deepStrictEqual(listed, [], `siguen en scripts/tests/suites.json: ${listed.join(', ')}`);
  assert.ok(!retire.ON_RETIRE.some((x) => /^las suites propias/.test(x)), 'ON_RETIRE ya no pide decidir dónde corren las suites');
});
