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

test('T1 Lista_LaFechaYLosGuiones @A492 — el retiro es el 15/1/2027 y la lista nombra los 14 guiones, todos en scripts/ci', () => {
  assert.strictEqual(retire.PRODUCT_SCRIPTS_RETIRE_FROM, '2027-01-15');
  assert.strictEqual(retire.SCRIPTS.length, 14);
  for (const n of retire.SCRIPTS) assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'ci', n)), n);
  assert.ok(!retire.SCRIPTS.includes('release-notes.sh'), 'release-notes.sh lo usa también el arnés: se queda');
});

test('T2 AntesDelRetiro_TodosAvisan @A492 — antes del día, cada guion tiene su aviso y no falta nada', () => {
  assert.deepStrictEqual(retire.problems({ root: ROOT, today: '2026-12-04' }), []);
  for (const n of retire.SCRIPTS) assert.ok(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', n), 'utf8').includes(retire.blockFor(n)), `${n} trae el aviso tal cual`);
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
  copyScripts(dir, ['smoke-forms.sh', 'check-plugin-manifests.js', 'legacy-options.js', 'legacy-files.js']);
  const ci = path.join(dir, 'scripts', 'ci');
  const run = (file, env) => {
    const cmd = file.endsWith('.js') ? process.execPath : 'bash';
    return spawnSync(cmd, [path.join(ci, file)], { encoding: 'utf8', env: { ...process.env, HOME: dir, TF_BUILD: '', ...env }, cwd: dir, timeout: 30000, windowsHide: true });
  };
  for (const file of ['smoke-forms.sh', 'check-plugin-manifests.js']) {
    const azure = run(file, { TF_BUILD: 'True' });
    assert.match(azure.stderr, new RegExp(`##vso\\[task\\.logissue type=warning\\]${file.replace('.', '\\.')} sale del arnés público el 15/1/2027`), `${file}: ${azure.stderr}`);
    assert.doesNotMatch(azure.stdout, /sale del arnés público/, `${file}: el aviso no va por la salida normal`);
    assert.doesNotMatch(run(file, {}).stderr, /sale del arnés público/, `${file}: fuera de Azure no avisa`);
  }
  fs.writeFileSync(path.join(ci, '.from-team-profile'), '');
  for (const file of ['smoke-forms.sh', 'check-plugin-manifests.js']) assert.doesNotMatch(run(file, { TF_BUILD: 'True' }).stderr, /sale del arnés público/, `${file}: con la marca no avisa`);
});

test('T5 Plazo_ConElRelojDeVerdad @A492 — hoy no falta nada: el día del retiro esta prueba frena hasta que salgan del núcleo', () => {
  const today = new Date().toISOString().slice(0, 10);
  const ps = retire.problems({ root: ROOT, today });
  assert.deepStrictEqual(ps, [], `${ps.join('\n')}\n→ sacalos de scripts/ci (sus copias viven en el paquete de productos del perfil) y sacá esta lista`);
});
