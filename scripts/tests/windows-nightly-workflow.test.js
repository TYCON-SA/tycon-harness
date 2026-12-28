'use strict';

/**
 * windows-nightly-workflow.test.js — todo Windows, cada noche.
 *
 * En los pedidos y en la cola corre una parte de Windows. Entero corre de noche, en
 * `.github/workflows/windows-nightly.yml`, una máquina por escenario de scripts/ci/windows-pr.js y de windows-rehearsal.js. Corre en el repo PÚBLICO: se lee por texto con
 * `check-public-workflow.js --windows-nightly`, como los otros workflows públicos.
 *   · T1 — el archivo real cumple, por la función y por la consola.
 *   · T2 — corre a la hora fija y a mano, y en nada más (nunca en un pedido).
 *   · T3 — sólo lee: `contents: read` y nada más, sin secretos y con el checkout sin la credencial guardada.
 *   · T4 — corre todos los escenarios de los dos guiones, una vez cada uno, y una falla nueva pone roja la noche.
 *   · T6 — las lanzadas a mano: su fila, su tope de máquinas y las suites sueltas, que no cuentan como noche.
 *   · T5 — las formas de evasión conocidas, y la firma del dueño al cambiarlo.
 *   · T7 — el resumen de cada parte se sube antes de la limpieza: sólo el resumen, y sin cambiar el color de la parte.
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
  assert.match(text(), /^ {2}schedule:\n {4}- cron: '17 0 \* \* \*'\n {2}workflow_dispatch:\n {4}inputs:\n {6}suites:$/m);
  assert.ok(broken('  workflow_dispatch:\n', '  pull_request:\n  workflow_dispatch:\n').includes('triggers'), 'en un pedido: rojo');
  assert.ok(broken('  workflow_dispatch:\n', '  push:\n  workflow_dispatch:\n').includes('triggers'), 'en un push: rojo');
  assert.ok(broken("    - cron: '17 0 * * *'\n", '').includes('triggers'), 'sin la hora fija: rojo');
  assert.ok(broken('jobs:\n', '  pull_request_target:\njobs:\n').includes('pull-request-target'));
});

// 🔴 Falla con: un permiso de más, un secreto, o la credencial del checkout guardada en la copia.
test('T3 WindowsNightly_ReadOnly @fix-T-1101', () => {
  assert.match(text(), /^permissions:\n {2}contents: read\njobs:$/m);
  assert.ok(broken('  contents: read\n', '  contents: write\n').includes('permissions'), 'escribir el repo: rojo');
  assert.ok(broken('  contents: read\n', '  contents: read\n  actions: write\n').includes('permissions'), 'un permiso de más: rojo');
  assert.ok(broken('    runs-on: windows-latest\n', '    runs-on: windows-latest\n    permissions:\n      contents: write\n').includes('permissions'), 'permisos por job: rojo');
  assert.ok(broken('          persist-credentials: false\n', '').includes('permissions'), 'la credencial guardada: rojo');
  assert.ok(broken('          SCENARIO: ${{ matrix.scenario }}\n', '          SCENARIO: ${{ matrix.scenario }}\n          T: ${{ secrets.GITHUB_TOKEN }}\n').includes('secrets'), 'un secreto: rojo');
  const co = /^ {6}- uses: actions\/checkout@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/m.exec(text());
  assert.ok(co, 'el checkout fijado por sha, con el tag');
  assert.ok(broken(co[0], '      - uses: actions/checkout@v7\n').includes('uses-by-sha'));
});

// 🔴 Falla con: un escenario que falta (no corre nunca en Windows), las partes de otro reparto, o una noche que no se pone
// roja con una falla nueva: la versión del día sale según ella.
test('T4 WindowsNightly_EverythingRuns_BlockMode @fix-T-1101', () => {
  const scenarios = [...text().matchAll(/^ {8}scenario: \[(.+)\]$/gm)].map((m) => m[1].split(', '));
  assert.strictEqual(scenarios.length, 4, 'cuatro matrices: los escenarios, el ensayo del instalador, el banco (T31) y las suites sueltas');
  assert.deepStrictEqual(scenarios[3], [...W.NAMED_SCENARIOS]);
  // las `brake-suites` del pedido son suites que ya están en las partes; todo lo demás, va
  assert.deepStrictEqual([...scenarios[0]].sort(), W.ALL_SCENARIOS.filter((x) => !W.BRAKE_SCENARIOS.includes(x) && !W.BENCH_SCENARIOS.includes(x) && !W.NAMED_SCENARIOS.includes(x)).sort());
  assert.deepStrictEqual(scenarios[1], R.SCENARIOS, 'los del ensayo del instalador');
  // cada guion pone roja la noche con su código de salida, y el del ensayo del instalador es el suyo
  assert.strictEqual((text().match(/--mode (?:block|warn)/g) || []).filter((m) => m !== '--mode block').length, 0, 'ninguno avisa sin ponerse rojo');
  const lines = text().split('\n').map((l) => l.trim());
  assert.deepStrictEqual(lines.filter((l, k) => /^node (?:scripts\/ci\/windows-|--test )/.test(l) && lines[k + 1] !== 'exit $LASTEXITCODE'), [], 'cada llamada sale con el código del guion');
  assert.ok(text().includes('node scripts/ci/windows-rehearsal.js --scenario'));
  // sumar o sacar una parte, o cambiar la hora, no toca el control de seguridad
  assert.deepStrictEqual(broken(', edges,', ','), []);
  assert.deepStrictEqual(broken("- cron: '17 0 * * *'", "- cron: '17 3 * * *'"), []);
});

// 🔴 Falla con: una forma de evasión conocida, o un cambio del workflow sin la firma del dueño.
test('T5 WindowsNightly_Shape_Evasions_SignOnChange @fix-T-1101', () => {
  const evasiones = [
    ['    timeout-minutes: 50\n', '    timeout-minutes: 50\n    continue-on-error: true\n'],
    ['    timeout-minutes: 50\n', '    timeout-minutes: 50\n    env:\n      SHELLOPTS: noexec\n'],
    ['name: windows-nightly\n', 'name: windows-nightly\r# esconde una línea\n'],
  ];
  for (const [from, to] of evasiones) assert.ok(broken(from, to).includes('plain-form'), `no la frena la forma: ${JSON.stringify(to)}`);
  // un paso que tapa su rojo: la noche saldría verde sin serlo, y con ella una versión
  for (const step of ['Un escenario de Windows', 'El ensayo de Windows de este escenario', 'Una parte del banco de controles en Windows', 'Las suites nombradas']) {
    assert.deepStrictEqual(broken(`      - name: ${step}\n`, `      - name: ${step}\n        continue-on-error: true\n`), ['aggregate-job'], `«${step}» no puede tapar su rojo`);
  }
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const forma = inv.controls.find((c) => c.name === 'workflow-shape');
  assert.ok(forma.rules.some((r) => r.path === '.github/workflows/windows-nightly.yml' && r.sign_on_change), 'cambiar el workflow de la noche pide la firma del dueño');
});

// 🔴 Falla con: las corridas a mano de una rama frenando a las de otra o a la programada; sin tope de máquinas; o una corrida
// de suites sueltas que se toma por una noche, o que pega en un comando lo que alguien escribió
test('T6 WindowsNightly_ManualRuns_OwnQueue_Capped_PartialSaysSo', () => {
  const t = text();
  assert.match(t, /^ {2}group: windows-nightly-\$\{\{ github\.event_name \}\}-\$\{\{ github\.ref \}\}\$\{\{ inputs\.suites && '-suites' \|\| '' \}\}$/m);
  // la programada corre todo a la vez; las de a mano, 24 entre los tres trabajos
  const caps = [...t.matchAll(/^ {6}max-parallel: \$\{\{ github\.event_name == 'schedule' && (\d+) \|\| (\d+) \}\}\n {6}matrix:\n {8}scenario: \[(.+)\]$/gm)];
  assert.strictEqual(caps.length, 3);
  for (const [, full, , list] of caps) assert.strictEqual(Number(full), list.split(', ').length, 'la programada, sin tope');
  assert.strictEqual(caps.reduce((n, c) => n + Number(c[2]), 0), 24);
  // lo escrito a mano va por variable: en ningún renglón de un `run:`
  assert.deepStrictEqual(t.split('\n').filter((l) => /inputs\.suites/.test(l) && !/^(run-name:| {2}group:| {4}if:| {10}SUITES: \$\{\{ inputs\.suites \}\}$)/.test(l)), []);
  assert.match(t, /^run-name: .*PARCIAL, no cuenta como noche/m);
  // los tres trabajos de la noche se saltean en una parcial
  assert.strictEqual((t.match(/^ {4}if: \$\{\{ !inputs\.suites \}\}$/gm) || []).length, 3);
});

// 🔴 Falla con: una parte que se traba en la limpieza del checkout y se lleva el nombre de la prueba roja (el registro sale
// recién cuando el trabajo cierra); subir más que el resumen; o una subida que falla y pone roja una parte sana
test('T7 WindowsNightly_Summary_UploadedBeforeCleanup', () => {
  const jobs = text().split(/^(?= {2}[\w-]+:\n)/m);
  // con las pruebas en rojo también sube; en `scenarios`, sólo las suites: el resumen de brakes-by-shell trae de más
  for (const [id, runs, when] of [['scenarios', 'Un escenario de Windows', "!cancelled() && startsWith(matrix.scenario, 'suites-')"], ['named', 'Las suites nombradas', '!cancelled()']]) {
    const job = jobs.find((j) => j.startsWith(`  ${id}:\n`)).replace(/^\s*#.*\n/gm, '');
    const steps = job.split(/^(?= {6}- )/m).slice(1);
    // pegado al paso que corre las pruebas y el último: lo que sigue ya es la limpieza
    assert.strictEqual(steps.findIndex((s) => s.startsWith(`      - name: ${runs}\n`)), steps.length - 2, `${id}: el resumen va justo después de las pruebas`);
    const [tests, up] = steps.slice(-2);
    // la carpeta es la del --work de las pruebas
    assert.match(tests, /^ {10}WORK: \$\{\{ runner\.temp \}\}\\windows-pr$/m, id);
    // entero, y no renglón por renglón: un `path` más ancho escrito de otra forma subiría lo que nadie revisó. Una subida que
    // falla o se cuelga no cambia el color; el nombre lleva el intento, para que repetir una parte no pise lo del anterior
    assert.strictEqual(up.trimEnd().replace(/@[0-9a-f]{40} # v[\d.]+$/m, '@<sha>'), [
      '      - name: El resumen de esta parte, antes de la limpieza',
      `        if: \${{ ${when} }}`,
      '        continue-on-error: true',
      '        timeout-minutes: 3',
      '        uses: actions/upload-artifact@<sha>',
      '        with:',
      '          name: windows-${{ matrix.scenario }}-${{ github.run_attempt }}',
      '          path: ${{ runner.temp }}/windows-pr/windows-pr.json',
      '          if-no-files-found: warn',
      '          retention-days: 7',
    ].join('\n'), id);
  }
});

// 🔴 Falla con: el nocturno sin el banco de controles. El banco de Windows corría sólo en la cola, y lo que cambia sin un
// pedido (la máquina de Windows de la nube, el bash de Git, una fecha que vence) no se veía hasta el próximo pedido que tocara un freno
test('T31 NocturnoWindows_CorreElBancoDeFrenos @story-10.25 @ac-32', () => {
  // el real cumple, con el banco en todas las partes de windows-pr.js, y una falla nueva pone roja la noche: la versión del día sale según ella
  assert.deepStrictEqual(WF.check(text(), { nightly: true }), []);
  const bench = /^ {2}bench:\n[\s\S]*?^ {8}scenario: \[(.+)\]$/m.exec(text());
  assert.ok(bench, 'el trabajo del banco, con su matriz');
  assert.deepStrictEqual(bench[1].split(', '), W.BENCH_SCENARIOS, 'todas las partes del banco de windows-pr.js, en orden');
  for (const sc of W.BENCH_SCENARIOS) assert.ok(W.benchPart(sc), `${sc} es una parte del banco que el guion corre`);
  const job = text().slice(text().indexOf('\n  bench:\n'));
  assert.match(job, /--work "\$env:WORK" --mode block\n/, 'una falla nueva del banco pone roja la noche');
});

// 🔴 Falla con: una parte del banco de la noche que no corrió ningún caso saliendo verde (el modo warn no la tapa)
test('T32 NocturnoBanco_NoMidio_NoEsVerde @story-10.25 @ac-32', () => {
  const rep = { ran: 0, failed: 0, skipped: 0, skippedOs: 0, nomedido: 0, results: {} };
  for (const [code, r] of [[0, rep], [2, null], [0, { ...rep, ran: 3, nomedido: 3 }]]) {
    const o = W.benchOutcome({ code, rep: r, out: '🟡 NO MEDIDO: falta Git for Windows', what: 'el banco' });
    assert.strictEqual(o.status, 'not_measured', `salió ${code}`);
    if (!r || !r.ran) assert.match(o.detail, /no corrió ningún caso|no midió/);
    const report = W.newReport(W.BENCH_SCENARIOS[0], W.modeFor(W.BENCH_SCENARIOS[0], 'warn'));
    W.step(report, 'bench', o.status, o.detail);
    // en Windows, una parte que no midió es roja aunque la noche avise: nunca verde
    assert.strictEqual(W.verdict(report, { isWin: true }).code, 1);
  }
  // y la que midió cuenta los salteados por sistema en su resumen
  const ok = W.benchOutcome({ code: 0, rep: { ...rep, ran: 10, skippedOs: 4 }, out: '', what: 'el banco' });
  assert.deepStrictEqual([ok.status, /4 salteados por sistema/.test(ok.detail)], ['ok', true]);
});
