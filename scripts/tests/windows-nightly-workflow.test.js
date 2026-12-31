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
 *   · T8 — la parte corre de fondo con sus fotos al lado, y su rojo sigue siendo rojo.
 *   · T9 y T10 — qué lleva una foto (suites, memoria y conteos, nada más), y que nunca cambia el color.
 *   · T11 — el modo de la foto no cambia lo que corre la CI de los pedidos.
 *
 * Correr: node --test scripts/tests/windows-nightly-workflow.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const YML = path.join(ROOT, '.github', 'workflows', 'windows-nightly.yml');
const WF = require(path.join(ROOT, 'scripts', 'ci', 'check-public-workflow.js'));
const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
const R = require(path.join(ROOT, 'scripts', 'ci', 'windows-rehearsal.js'));
// ENSAYO (T-2730), no va en el pedido: las pruebas miran el flujo sin lo que suma el commit de prueba
const text = () => fs.readFileSync(YML, 'utf8').replace(/ {6}# ENSAYO \(T-2730\).*\n {6}ensayo:\n(?: {8}.*\n)+/, '').replace('${{ inputs.ensayo }}\n', '\n')
  .replace(/ {6}# ENSAYO \(T-2730\), no van[\s\S]*?(?= {6}- name: Las suites nombradas\n)/, '')
  .replace("${{ inputs.ensayo == 'corte' && 8 || 50 }}", '50').replace("${{ inputs.ensayo == 'subida' && ':' || '' }}", '');
// en rojo a propósito, sólo en Windows: la corrida que nombra esta suite no puede salir verde
test('ENSAYO rojo a propósito', { skip: process.platform !== 'win32' }, () => assert.fail('roja a propósito (T-2730)'));
const broken = (from, to) => {
  const t = text();
  assert.ok(t.includes(from), `el workflow trae «${from}» (la prueba lo altera)`);
  return WF.check(t.replace(from, to), { nightly: true }).map((b) => b.rule);
};

// la llamada que saca una foto, y el paso que espera a la parte y toma su color
const PHOTO_RUN = 'node scripts/ci/windows-pr.js --snapshot 5 --work "$env:WORK"';
const VERDICT_STEP = '      - name: El veredicto de la parte\n        wait: parte\n';
const clean = (t) => t.replace(/^\s*#.*\n/gm, '');
/** Los pasos de un trabajo, cada uno con su texto y sin comentarios. */
const stepsOf = (t, id) => clean(t).split(/^(?= {2}[\w-]+:\n)/m).find((j) => j.startsWith(`  ${id}:\n`)).split(/^(?= {6}- )/m).slice(1);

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
  // la foto es la única que no: una que falla no cambia el color de la parte
  assert.deepStrictEqual(lines.filter((l, k) => /^node (?:scripts\/ci\/windows-|--test )/.test(l) && lines[k + 1] !== (l === PHOTO_RUN ? 'exit 0' : 'exit $LASTEXITCODE')), [], 'cada llamada sale con el código del guion');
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
  // a mano se eligen las suites y nada más: ninguna entrada cambia qué hace la noche
  const inputs = /^ {4}inputs:\n((?: {6}.*\n)+)/m.exec(clean(t));
  assert.deepStrictEqual([...inputs[1].matchAll(/^ {6}([\w-]+):/gm)].map((m) => m[1]), ['suites']);
  // lo escrito a mano va por variable: en ningún renglón de un `run:`
  assert.deepStrictEqual(t.split('\n').filter((l) => /inputs\.suites/.test(l) && !/^(run-name:| {2}group:| {4}if:| {10}SUITES: \$\{\{ inputs\.suites \}\}$)/.test(l)), []);
  assert.match(t, /^run-name: .*PARCIAL, no cuenta como noche/m);
  // los tres trabajos de la noche se saltean en una parcial
  assert.strictEqual((t.match(/^ {4}if: \$\{\{ !inputs\.suites \}\}$/gm) || []).length, 3);
});

// 🔴 Falla con: una parte que se traba en la limpieza del checkout y se lleva el nombre de la prueba roja (el registro sale
// recién cuando el trabajo cierra); subir más que el resumen; o una subida que falla y pone roja una parte sana
test('T7 WindowsNightly_Summary_UploadedBeforeCleanup', () => {
  // con las pruebas en rojo también sube; en `scenarios`, sólo las suites: el resumen de brakes-by-shell trae de más
  for (const [id, runs, when] of [['scenarios', 'Un escenario de Windows', "!cancelled() && startsWith(matrix.scenario, 'suites-')"], ['named', 'Las suites nombradas', '!cancelled()']]) {
    const steps = stepsOf(text(), id);
    // pegado al paso que espera a las pruebas y el último: lo que sigue ya es la limpieza
    assert.strictEqual(steps.indexOf(VERDICT_STEP), steps.length - 2, `${id}: el resumen va justo después del veredicto de la parte`);
    const tests = steps.find((s) => s.startsWith(`      - name: ${runs}\n`));
    const up = steps[steps.length - 1];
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

/** Lo que le falta a un trabajo para que la parte corra de fondo, con sus fotos al lado, y su rojo siga siendo rojo. */
function watchProblems(t, id, runs, photos, when) {
  const steps = stepsOf(t, id);
  const at = steps.findIndex((s) => s.startsWith(`      - name: ${runs}\n`));
  const out = [];
  // la parte, entera: corre su escenario de fondo y sale con su código. Con un `if:` o con otra salida saldría verde sin correr nada
  const named = id === 'named';
  const lint = 'npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint';
  if (steps[at] !== [`      - name: ${runs}`, '        id: parte', '        background: true', '        env:', '          SCENARIO: ${{ matrix.scenario }}',
    ...(named ? ['          SUITES: ${{ inputs.suites }}'] : []), '          WORK: ${{ runner.temp }}\\windows-pr', '        run: |',
    named ? `          ${lint}` : `          if ("$env:SCENARIO" -like 'suites-*') { ${lint} }`,
    `          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block${named ? ' --suites "$env:SUITES"' : ''}`,
    '          exit $LASTEXITCODE', ''].join('\n')) out.push('la parte no corre de fondo su escenario');
  if (steps.filter((s) => /^ {8}(?:wait|wait-all|cancel|parallel):|^ {6}- (?:wait|cancel|parallel)/m.test(s)).join('') !== VERDICT_STEP) out.push('el veredicto no es el de la parte');
  // entre la parte y su veredicto van las fotos y nada más, enteras: un `path` más ancho subiría lo que nadie revisó
  const between = steps.slice(at + 1, steps.indexOf(VERDICT_STEP)).map((s) => s.replace(/@[0-9a-f]{40} # v[\d.]+$/m, '@<sha>'));
  const expected = Array.from({ length: photos }, (_, k) => k + 1).flatMap((k) => [
    [`      - name: Foto ${k} de lo que corre`, `        id: foto-${k}`, ...(when ? [`        if: ${when}`] : []), '        env:', '          WORK: ${{ runner.temp }}\\windows-pr',
      '        run: |', `          ${PHOTO_RUN}`, '          exit 0', ''].join('\n'),
    [`      - name: Subir la foto ${k}`, `        if: \${{ !cancelled() && steps.foto-${k}.outputs.live == 'yes' }}`, '        continue-on-error: true', '        timeout-minutes: 2',
      '        uses: actions/upload-artifact@<sha>', '        with:', `          name: windows-\${{ matrix.scenario }}-\${{ github.run_attempt }}-foto-${k}`,
      '          path: ${{ runner.temp }}/windows-pr-photo/snapshot.json', '          if-no-files-found: warn', '          retention-days: 7', ''].join('\n'),
  ]);
  if (between.join('') !== expected.join('')) out.push('las fotos no son las esperadas');
  return out;
}

// 🔴 Falla con: la parte de fondo sin nadie que espere su resultado (una noche roja saldría verde, y con ella una versión); un
// paso de más que tape el rojo; o una foto que sube otra cosa
test('T8 WindowsNightly_PartInBackground_ItsRedStaysRed', () => {
  const JOBS = [['scenarios', 'Un escenario de Windows', 8, "startsWith(matrix.scenario, 'suites-')"], ['named', 'Las suites nombradas', 2, null]];
  for (const [id, runs, photos, when] of JOBS) {
    const problems = (t) => watchProblems(t, id, runs, photos, when);
    assert.deepStrictEqual(problems(text()), [], id);
    // cada forma de perder el rojo, sobre el trabajo de verdad
    const own = stepsOf(text(), id);
    const change = (from, to) => { const t = clean(text()); const start = t.indexOf(`\n  ${id}:\n`); assert.ok(t.indexOf(from, start) > 0, from); return t.slice(0, start) + t.slice(start).replace(from, () => to); };
    assert.notDeepStrictEqual(problems(change('        background: true\n', '')), [], `${id}: sin el fondo`);
    for (const bad of ['', VERDICT_STEP.replace('wait: parte', 'wait: foto-1'), VERDICT_STEP.replace('wait: parte', 'cancel: parte'), `${VERDICT_STEP}        continue-on-error: true\n`]) {
      assert.notDeepStrictEqual(problems(change(VERDICT_STEP, bad)), [], `${id}: ${JSON.stringify(bad)}`);
    }
    const part = own.find((s) => s.startsWith(`      - name: ${runs}\n`));
    const swapped = part.replace(/ {10}node scripts\/ci\/windows-pr\.js .*\n {10}exit .*\n$/, () => `          ${PHOTO_RUN}\n          exit 0\n`);
    assert.ok(swapped !== part && swapped.includes(PHOTO_RUN));
    // una foto en su lugar, una condición que la saltea o una salida antes de su guion: verde sin correr nada
    for (const bad of [swapped, part.replace('        background: true\n', '        background: true\n        if: false\n'), part.replace('        run: |\n', '        run: |\n          exit 0\n')]) {
      assert.ok(bad !== part);
      assert.notDeepStrictEqual(problems(change(part, bad)), [], `${id}: ${bad}`);
    }
    const photo = own.find((s) => s.startsWith('      - name: Subir la foto 1\n'));
    assert.notDeepStrictEqual(problems(change(photo, photo.replace('/windows-pr-photo/snapshot.json', ''))), [], `${id}: sube más que la foto`);
  }
  // el control del flujo no deja que el veredicto tape su rojo
  assert.deepStrictEqual(broken(VERDICT_STEP, `${VERDICT_STEP}        continue-on-error: true\n`), ['aggregate-job']);
});

const photoLab = (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-photo-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return path.join(base, 'windows-pr');
};
const readPhoto = (work) => JSON.parse(fs.readFileSync(path.join(`${work}-photo`, 'snapshot.json'), 'utf8'));
const TASKS = ['"node.exe","12","Services","0","9 K"', '"Node.exe","13","Services","0","9 K"', '"C:\\Users\\alguien\\raro.exe","14","Services","0","1 K"', ''].join('\r\n');
const QUICK = { sleep: async () => {}, processes: async () => TASKS, output: null };

// 🔴 Falla con: una foto que lleva una ruta, un usuario o una variable (queda en un repo público), o que pierde qué suite corría
test('T9 WindowsNightly_Photo_OnlySuitesMemoryAndCounts', async (t) => {
  const work = photoLab(t);
  fs.mkdirSync(path.join(work, 'suites-out'), { recursive: true });
  fs.writeFileSync(path.join(work, 'suites-out', 'running.txt'), '3 de 57 · corren: tests/a.test.js (12s), C:\\Users\\alguien\\b.test.sh (400s), tests/dod-hook-smoke-test.sh (7s), CLAVE=xyz (3s)\n');
  const output = path.join(path.dirname(work), 'output');
  assert.strictEqual(await W.snapshot(work, 0, { ...QUICK, output }), 0);
  const photo = readPhoto(work);
  assert.deepStrictEqual(Object.keys(photo), ['at', 'finished', 'total', 'suites', 'free_mb', 'total_mb', 'programs']);
  assert.deepStrictEqual([photo.finished, photo.total, photo.suites], [3, 57, [{ suite: 'a.test.js', s: 12 }, { suite: 'b.test.sh', s: 400 }, { suite: 'dod-hook-smoke-test.sh', s: 7 }]], 'también una suite que no termina en .test');
  assert.deepStrictEqual(photo.programs, { 'node.exe': 2 });
  assert.ok(photo.free_mb > 0 && photo.total_mb >= photo.free_mb);
  assert.doesNotMatch(JSON.stringify(photo), /alguien|CLAVE|xyz|Users/);
  assert.strictEqual(fs.readFileSync(output, 'utf8'), 'live=yes\n');
});

// 🔴 Falla con: una foto que falla y pone roja una parte sana, que sigue sacándose con la parte terminada, o que ocupa la
// carpeta de la parte antes de que arranque (la parte la pide vacía)
test('T10 WindowsNightly_Photo_NeverChangesTheColor', async (t) => {
  const done = photoLab(t);
  fs.mkdirSync(done);
  fs.writeFileSync(path.join(done, 'windows-pr.json'), '{}');
  let clock = 0;
  const ticking = { ...QUICK, now: () => clock, sleep: async (ms) => { clock += ms; } };
  assert.strictEqual(await W.snapshot(done, 5, ticking), 0);
  assert.ok(clock === 0 && !fs.existsSync(`${done}-photo`), 'la parte terminó: no espera y no hay foto');
  const early = photoLab(t);
  assert.strictEqual(await W.snapshot(early, 0, QUICK), 0);
  assert.ok(!fs.existsSync(early), 'no crea la carpeta de la parte');
  assert.deepStrictEqual(readPhoto(early).suites, []);
  const blockedLab = photoLab(t);
  fs.writeFileSync(`${blockedLab}-photo`, 'ocupado');
  assert.strictEqual(await W.snapshot(blockedLab, 0, QUICK), 0, 'no puede escribir');
  const noList = photoLab(t);
  assert.strictEqual(await W.snapshot(noList, 0, { ...QUICK, processes: async () => null }), 0);
  assert.strictEqual(readPhoto(noList).programs, null, 'sin la lista de procesos, la foto sale igual');
  // espera los minutos que le piden, y ni uno más
  const waits = photoLab(t);
  clock = 0;
  assert.strictEqual(await W.snapshot(waits, 5, ticking), 0);
  assert.ok(clock >= 300000 && clock < 310000, `esperó ${clock} ms`);
  // la parte termina mientras espera: suelta enseguida, y la parte no se alarga por sus fotos
  const ends = photoLab(t);
  clock = 0;
  const finish = async (ms) => { clock += ms; fs.mkdirSync(ends, { recursive: true }); fs.writeFileSync(path.join(ends, 'windows-pr.json'), '{}'); };
  assert.strictEqual(await W.snapshot(ends, 5, { ...ticking, sleep: finish }), 0);
  assert.ok(clock < 10000 && !fs.existsSync(`${ends}-photo`), `esperó ${clock} ms con la parte terminada`);
});

// 🔴 Falla con: el modo de la foto cambiando lo que usa la CI de los pedidos
test('T11 WindowsPr_PhotoMode_Apart_FromWhatPullRequestsRun', (t) => {
  const script = path.join(ROOT, 'scripts', 'ci', 'windows-pr.js');
  const call = (...args) => { const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' }); return [r.status, r.stdout, r.stderr.split('\n')[0]]; };
  // la llamada del flujo saca la foto y dice que hay una para subir: si no, su `exit 0` taparía que nunca sale ninguna
  const work = photoLab(t);
  const output = path.join(path.dirname(work), 'output');
  const shot = spawnSync(process.execPath, [script, '--snapshot', '0', '--work', work], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output } });
  assert.strictEqual(shot.status, 0, shot.stderr);
  assert.deepStrictEqual(readPhoto(work).suites, []);
  assert.strictEqual(fs.readFileSync(output, 'utf8'), 'live=yes\n');
  const [code, out, usage] = call();
  assert.deepStrictEqual([code, out], [2, '']);
  assert.match(usage, /^uso: node scripts\/ci\/windows-pr\.js --scenario <install-pwsh\|install-gitbash\|update-published\|edges\|brakes-by-shell\|brake-suites-1-of-4\|/);
  assert.deepStrictEqual(call('--scenario', 'snapshot', '--work', 'x', '--mode', 'block'), [2, '', usage], 'la foto no es un escenario');
  // con un escenario, la opción de la foto no manda: la parte nunca sale verde sin correr
  assert.deepStrictEqual(call('--scenario', 'ninguno', '--snapshot', '0', '--work', 'x', '--mode', 'block'), [2, '', usage]);
  assert.deepStrictEqual(call('--snapshot', 'cinco', '--work', 'x'), [2, '', usage], 'los minutos son un número');
  assert.deepStrictEqual(call('--snapshot', '0'), [2, '', usage], 'falta la carpeta');
  // el flujo de los pedidos no la usa
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'), /--snapshot/);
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
