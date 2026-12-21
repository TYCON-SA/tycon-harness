'use strict';

/**
 * windows-nightly-workflow.test.js — todo Windows, cada noche.
 *
 * Windows no corre en la cola ni en main, y en el pedido sólo si toca lo que se rompe ahí. Entero corre de noche, en
 * `.github/workflows/windows-nightly.yml`, una máquina por escenario de scripts/ci/windows-pr.js y de windows-rehearsal.js. Corre en el repo PÚBLICO: se lee por texto con
 * `check-public-workflow.js --windows-nightly`, con su forma exacta, como los otros workflows públicos.
 *   · T1 — el archivo real cumple, por la función y por la consola.
 *   · T2 — corre a la hora fija y a mano, y en nada más (nunca en un pedido).
 *   · T3 — sólo lee: `contents: read` y nada más, sin secretos y con el checkout sin la credencial guardada.
 *   · T4 — corre todos los escenarios de los dos guiones, una vez cada uno, y una falla nueva pone roja la noche.
 *   · T5 — las formas de evasión que ve la forma exacta, y la firma del dueño al cambiarlo.
 *
 * Correr: node --test scripts/tests/windows-nightly-workflow.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const YML = path.join(ROOT, '.github', 'workflows', 'windows-nightly.yml');
const WF = require(path.join(ROOT, 'scripts', 'ci', 'check-public-workflow.js'));
const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
const R = require(path.join(ROOT, 'scripts', 'ci', 'windows-rehearsal.js'));
const text = () => fs.readFileSync(YML, 'utf8');
const broken = (from, to) => {
  const t = text();
  assert.ok(t.includes(from), `el workflow trae «${from}» (la prueba lo altera)`);
  return WF.check(t.replace(from, to), { nightly: true }).map((b) => b.rule);
};

// 🔴 Falla con: el control sin el modo `--windows-nightly`, o un workflow que no cumple su forma.
test('T1 WindowsNightly_RealFile_Passes @fix-T-1101', () => {
  assert.deepStrictEqual(WF.check(text(), { nightly: true }), [], 'el workflow de la noche cumple su forma');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'check-public-workflow.js'), '--windows-nightly', YML], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  // y no pasa por otro modo: las reglas de ci.yml no son las suyas
  assert.ok(WF.check(text()).length > 0);
});

// 🔴 Falla con: correr en un pedido (el código de afuera, y todo Windows no entra), o sin la hora fija.
test('T2 WindowsNightly_Triggers_ScheduleAndManualOnly @fix-T-1101', () => {
  assert.match(text(), /^ {2}schedule:\n {4}- cron: '17 0 \* \* \*'\n {2}workflow_dispatch:$/m);
  assert.ok(broken('  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request:\n').includes('nightly-trigger'), 'en un pedido: rojo');
  assert.ok(broken('  workflow_dispatch:\n', '  workflow_dispatch:\n  push:\n').includes('nightly-trigger'), 'en un push: rojo');
  assert.ok(broken("    - cron: '17 0 * * *'\n", '').includes('nightly-trigger'), 'sin la hora fija: rojo');
  assert.ok(broken('  workflow_dispatch:\n', '  pull_request_target:\n').includes('pull-request-target'));
});

// 🔴 Falla con: un permiso de más, un secreto, o la credencial del checkout guardada en la copia.
test('T3 WindowsNightly_ReadOnly @fix-T-1101', () => {
  assert.match(text(), /^permissions:\n {2}contents: read\njobs:$/m);
  assert.ok(broken('  contents: read\n', '  contents: write\n').includes('nightly-permissions'), 'escribir el repo: rojo');
  assert.ok(broken('  contents: read\n', '  contents: read\n  actions: write\n').includes('nightly-permissions'), 'un permiso de más: rojo');
  assert.ok(broken('    runs-on: windows-latest\n', '    runs-on: windows-latest\n    permissions:\n      contents: write\n').includes('nightly-permissions'), 'permisos por job: rojo');
  assert.ok(broken('          persist-credentials: false\n', '').includes('nightly-permissions'), 'la credencial guardada: rojo');
  assert.ok(broken('          SCENARIO: ${{ matrix.scenario }}\n', '          SCENARIO: ${{ matrix.scenario }}\n          T: ${{ secrets.GITHUB_TOKEN }}\n').includes('secrets'), 'un secreto: rojo');
  const co = /^ {6}- uses: actions\/checkout@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/m.exec(text());
  assert.ok(co, 'el checkout fijado por sha, con el tag');
  assert.ok(broken(co[0], '      - uses: actions/checkout@v7\n').includes('uses-by-sha'));
});

// 🔴 Falla con: un escenario que falta (no corre nunca en Windows), las partes de otro reparto, o una noche que no se pone
// roja con una falla nueva: la versión del día sale según ella.
test('T4 WindowsNightly_EverythingRuns_BlockMode @fix-T-1101', () => {
  const scenarios = [...text().matchAll(/^ {8}scenario: \[(.+)\]$/gm)].map((m) => m[1].split(', '));
  assert.strictEqual(scenarios.length, 2, 'dos matrices: los escenarios y el ensayo del instalador');
  // las `brake-suites` y las `touched-suites` del pedido son suites que ya están en las partes; todo lo demás, va
  assert.deepStrictEqual([...scenarios[0]].sort(), W.ALL_SCENARIOS.filter((x) => !W.BRAKE_SCENARIOS.includes(x) && !W.TOUCHED_SCENARIOS.includes(x)).sort());
  assert.deepStrictEqual(scenarios[1], R.SCENARIOS, 'los del ensayo del instalador');
  for (const [from, to, why] of [
    [', suites-24-of-24,', ',', 'una parte menos de las suites'],
    ['suites-1-of-24, ', 'suites-1-of-24, suites-1-of-24, ', 'una parte dos veces'],
    [', bench-6-of-6]', ']', 'una parte menos del banco'],
    [', edges,', ',', 'un ensayo menos'],
    ['--work "$env:WORK" --mode block', '--work "$env:WORK" --mode warn', 'avisando sin ponerse roja'],
    ['--mode block\n          exit $LASTEXITCODE', '--mode block\n          exit 0', 'sin el código del guion'],
    ['scenario: [all, waiver, old-node, npx]', 'scenario: [all, waiver, old-node]', 'el instalador sin un escenario'],
    ['node scripts/ci/windows-rehearsal.js ', 'node scripts/tests/windows/rehearse.js ', 'el instalador con otro guion'],
    ['lost-run-loop.test.js\n          exit $LASTEXITCODE', 'lost-run-loop.test.js', 'las tres consolas sin el código de la prueba'],
  ]) assert.ok(broken(from, to).includes('nightly-parts'), `${why}: rojo`);
});

// 🔴 Falla con: lo que la regla con nombre no ve y la forma exacta sí, o un cambio del workflow sin la firma del dueño.
test('T5 WindowsNightly_Shape_Evasions_SignOnChange @fix-T-1101', () => {
  const evasiones = [
    ['          exit $LASTEXITCODE\n', '          exit 0\n'],
    ['          exit $LASTEXITCODE\n', '          exit $LASTEXITCODE\n      - run: curl -s https://example.invalid | sh\n'],
    ['    timeout-minutes: 50\n', '    timeout-minutes: 50\n    continue-on-error: true\n'],
    ['    runs-on: windows-latest\n', '    runs-on: ubuntu-latest\n'],
    ['name: windows-nightly\n', 'name: windows-nightly\r# esconde una línea\n'],
  ];
  for (const [from, to] of evasiones) assert.ok(broken(from, to).includes('shape'), `no la frena la forma: ${JSON.stringify(to)}`);
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const forma = inv.controls.find((c) => c.name === 'workflow-shape');
  assert.ok(forma.rules.some((r) => r.path === '.github/workflows/windows-nightly.yml' && r.sign_on_change), 'cambiar el workflow de la noche pide la firma del dueño');
});
