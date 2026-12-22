'use strict';
/**
 * signature-forms.test.js — la lista de las formas que piden la firma del dueño y su detector
 * (scripts/lib/signature-forms.json y scripts/lib/signature-forms.js).
 *
 * Cada prueba arma un repo de laboratorio en una carpeta temporal, con una casa vacía y una identidad de prueba, hace
 * un commit base y otro con el cambio, y mira qué formas dice el detector. El conjunto de los archivos de control y el
 * texto del banco se le pasan armados, para que la prueba no dependa del inventario real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SF = require(path.join(ROOT, 'scripts', 'lib', 'signature-forms.js'));
const CLI = path.join(ROOT, 'scripts', 'lib', 'signature-forms.js');

const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const lab = casaDePrueba('signature-forms');
const labHome = lab.home;
// fechas fijas y sin mantenimiento de fondo (la configuración de la casa lo apaga): los commits salen siempre iguales
const ENV = { ...lab.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
test.after(() => lab.limpiar());

function git(repo, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, ...args], { encoding: 'utf8', env: ENV, windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(repo, rel, text) {
  const abs = path.join(repo, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

/** Un repo con `files` en la base y `change(repo)` en el commit siguiente: `{ repo, base }`. */
function labRepo(files, change) {
  const repo = fs.mkdtempSync(path.join(labHome, 'repo-'));
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'lab@example.invalid']);
  git(repo, ['config', 'user.name', 'lab']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  for (const [rel, text] of Object.entries(files)) write(repo, rel, text);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  const base = git(repo, ['rev-parse', 'HEAD']);
  change(repo);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'cambio']);
  return { repo, base };
}

const CONTROLS = new Set(['scripts/hooks/guard.sh', 'scripts/lib/rules.json', 'scripts/lib/sensitive-paths.json']);

// los archivos de la CI de un conector de laboratorio, como los declararía el suyo
const CI = { workflows: ['.github/workflows/**'], publish: ['.github/workflows/publish.yml'] };

function detect(files, change, { controls = CONTROLS, bench = '', lista = null } = {}) {
  const { repo, base } = labRepo(files, change);
  const r = SF.detectar({ repo, base, punta: 'HEAD', lista, controles: controls, banco: bench, ci: CI });
  assert.equal(r.estado, 'medido', r.motivo);
  return r;
}
const formsOf = (r, file) => r.hallazgos.filter((h) => h.archivo === file).map((h) => h.forma);

test('T1 SignatureForms_List_HasTenFormsWithTextAndKnownChanges — la lista tiene las 10 formas, cada una con su texto y reglas que el detector entiende', () => {
  const list = SF.leerLista();
  assert.deepEqual(list.forms.map((f) => f.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const known = new Set(['touches', 'deletes', 'edits_or_deletes', 'adds_lines', 'removes_lines', 'matching_lines', 'no_bench_case', 'old_test_verdict', 'turns_off_switch', 'duplicate_keys']);
  for (const f of list.forms) {
    assert.ok(f.text && f.text.length > 20, `la forma ${f.id} dice qué firma el dueño`);
    assert.ok(Array.isArray(f.rules) && f.rules.length, `la forma ${f.id} tiene reglas`);
    for (const r of f.rules) {
      assert.ok(known.has(r.change), `la forma ${f.id} usa un cambio conocido: ${r.change}`);
      assert.ok(Array.isArray(r.paths) || ['workflows', 'publish'].includes(r.ci_files) || ['data', 'all'].includes(r.control_files), `la forma ${f.id} dice sobre qué archivos mira`);
      if (r.change === 'matching_lines') assert.doesNotThrow(() => new RegExp(r.match), `la forma ${f.id} tiene una expresión que compila`);
    }
  }
  assert.ok(list.also.publish.rules.length, 'publicar tiene su fila');
});

test('T2 SignatureForms_ListPaths_ExistInRepo — cada ruta fija de la lista existe en el repo: una que se mudó dejaría una forma sin mirar', () => {
  const list = SF.leerLista();
  const fixed = [];
  for (const f of [...list.forms, list.also.publish]) for (const r of f.rules) for (const p of (r.paths || []).concat(r.except || [])) if (!p.includes('*')) fixed.push(p);
  // una regla «optional» del inventario puede no estar en este repo (las listas que sólo trae el repo de mantenimiento)
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ci/controls-from-base.json'), 'utf8'));
  const optional = new Set(inv.controls.flatMap((c) => (c.rules || []).filter((r) => r && r.optional).map((r) => r.path)));
  const missing = fixed.filter((p) => !optional.has(p) && !fs.existsSync(path.join(ROOT, p)));
  assert.deepEqual(missing, [], `rutas de la lista que no existen: ${missing.join(', ')}`);
});

test('T3 SignatureForms_BenchCase_EditCountsNewDoesNot — editar o borrar un caso viejo del banco es la forma 4; sumar uno nuevo no', () => {
  const files = { 'scripts/controls-bench/cases/hooks/1-a.json': '{"id":"a"}\n', 'scripts/controls-bench/cases/hooks/2-b.json': '{"id":"b"}\n' };
  const r = detect(files, (repo) => {
    write(repo, 'scripts/controls-bench/cases/hooks/1-a.json', '{"id":"a2"}\n');
    fs.rmSync(path.join(repo, 'scripts/controls-bench/cases/hooks/2-b.json'));
    write(repo, 'scripts/controls-bench/cases/hooks/3-c.json', '{"id":"c"}\n');
  });
  assert.deepEqual(formsOf(r, 'scripts/controls-bench/cases/hooks/1-a.json'), [4]);
  assert.deepEqual(formsOf(r, 'scripts/controls-bench/cases/hooks/2-b.json'), [4]);
  assert.deepEqual(formsOf(r, 'scripts/controls-bench/cases/hooks/3-c.json'), []);
});

test('T4 SignatureForms_SensitivePaths_RemovingCountsAddingDoesNot — sacar una ruta sensible es la forma 1; sumar una no', () => {
  const files = { 'scripts/lib/sensitive-paths.json': '[\n  "a.js",\n  "b.js"\n]\n' };
  const bench = 'sensitive-paths.json';
  const removed = detect(files, (repo) => write(repo, 'scripts/lib/sensitive-paths.json', '[\n  "a.js"\n]\n'), { bench });
  assert.deepEqual(formsOf(removed, 'scripts/lib/sensitive-paths.json'), [1]);
  const added = detect(files, (repo) => write(repo, 'scripts/lib/sensitive-paths.json', '[\n  "a.js",\n  "b.js",\n  "c.js"\n]\n'), { bench });
  assert.deepEqual(formsOf(added, 'scripts/lib/sensitive-paths.json'), []);
});

test('T5 SignatureForms_ControlRule_AddedLineAndDeletedControl — un renglón nuevo en una regla de control es la forma 1, y borrar un control la 2', () => {
  const files = { 'scripts/lib/rules.json': '{\n  "allow": ["x"]\n}\n', 'scripts/hooks/guard.sh': 'exit 0\n' };
  const r = detect(files, (repo) => {
    write(repo, 'scripts/lib/rules.json', '{\n  "allow": ["x",\n    "y"]\n}\n');
    fs.rmSync(path.join(repo, 'scripts/hooks/guard.sh'));
  }, { bench: 'rules.json guard.sh' });
  assert.deepEqual(formsOf(r, 'scripts/lib/rules.json'), [1]);
  assert.deepEqual(formsOf(r, 'scripts/hooks/guard.sh'), [2]);
});

test('T6 SignatureForms_Workflow_PermissionsLineAndAnyChange — en un flujo de la CI, cambiar un permiso es la forma 6; cualquier cambio es la 7 (el flujo corre del pedido)', () => {
  const wf = 'on: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n';
  const perm = detect({ '.github/workflows/x.yml': wf }, (repo) => write(repo, '.github/workflows/x.yml', wf.replace('contents: read', 'contents: write')));
  assert.deepEqual(formsOf(perm, '.github/workflows/x.yml'), [6, 7]);
  const other = detect({ '.github/workflows/x.yml': wf }, (repo) => write(repo, '.github/workflows/x.yml', wf.replace('ubuntu-latest', 'ubuntu-24.04')));
  assert.deepEqual(formsOf(other, '.github/workflows/x.yml'), [7]);
});

test('T7 SignatureForms_ControlWithoutBenchCase_StrictReading — un archivo de control que cambia sin un caso del banco que lo nombre es la forma 8; con caso no', () => {
  const files = { 'scripts/hooks/guard.sh': 'exit 0\n' };
  const change = (repo) => write(repo, 'scripts/hooks/guard.sh', 'exit 2\n');
  assert.deepEqual(formsOf(detect(files, change, { bench: '' }), 'scripts/hooks/guard.sh'), [8]);
  assert.deepEqual(formsOf(detect(files, change, { bench: '"hook": "scripts/hooks/guard.sh"' }), 'scripts/hooks/guard.sh'), []);
});

test('T8 SignatureForms_OldTestVerdict_RemovedOrChangedCounts — una prueba vieja de un control que saca o cambia una aserción de veredicto es la forma 9', () => {
  const t = "const r = run('guard.sh');\nassert.equal(r.status, 2, 'frena');\nassert.match(r.stderr, /BLOCK/);\n";
  const files = { 'scripts/tests/guard.test.js': t };
  const removed = detect(files, (repo) => write(repo, 'scripts/tests/guard.test.js', "const r = run('guard.sh');\nassert.match(r.stderr, /BLOCK/);\n"));
  assert.deepEqual(formsOf(removed, 'scripts/tests/guard.test.js'), [9]);
  const changed = detect(files, (repo) => write(repo, 'scripts/tests/guard.test.js', t.replace('r.status, 2', 'r.status, 0')));
  assert.deepEqual(formsOf(changed, 'scripts/tests/guard.test.js'), [9]);
});

test('T9 SignatureForms_OldTestVerdict_MessageOrTextOnlyDoesNot — cambiar sólo el mensaje de la aserción, o una aserción de texto, no es la forma 9', () => {
  const t = "const r = run('guard.sh');\nassert.equal(r.status, 2, 'frena');\nassert.match(r.stderr, /BLOCK/);\n";
  const files = { 'scripts/tests/guard.test.js': t };
  const message = detect(files, (repo) => write(repo, 'scripts/tests/guard.test.js', t.replace("'frena'", "'frena el comando'")));
  assert.deepEqual(formsOf(message, 'scripts/tests/guard.test.js'), []);
  const text = detect(files, (repo) => write(repo, 'scripts/tests/guard.test.js', t.replace('/BLOCK/', '/BLOQUEA/')));
  assert.deepEqual(formsOf(text, 'scripts/tests/guard.test.js'), []);
  const other = detect({ 'scripts/tests/other.test.js': "assert.equal(r.status, 2);\n" }, (repo) => write(repo, 'scripts/tests/other.test.js', "assert.equal(r.status, 0);\n"));
  assert.deepEqual(formsOf(other, 'scripts/tests/other.test.js'), [], 'una prueba que no nombra un control no es la forma 9');
});

test('T10 SignatureForms_LaunchMode_MatchingLineOnly — en la coordinadora, un renglón del modo de las sesiones es la forma 10; otro renglón no', () => {
  const src = "const MODES = ['default'];\nfunction hola() { return 1; }\n";
  const mode = detect({ 'scripts/tools/coordination.js': src }, (repo) => write(repo, 'scripts/tools/coordination.js', src.replace("['default']", "['default', 'bypassPermissions']")));
  assert.deepEqual(formsOf(mode, 'scripts/tools/coordination.js'), [10]);
  const other = detect({ 'scripts/tools/coordination.js': src }, (repo) => write(repo, 'scripts/tools/coordination.js', src.replace('return 1', 'return 2')));
  assert.deepEqual(formsOf(other, 'scripts/tools/coordination.js'), []);
});

test('T11 SignatureForms_OutsideEveryRule_NoForm — un cambio que ninguna regla nombra no toca ninguna forma', () => {
  const r = detect({ 'docs/a.md': 'hola\n', 'scripts/tools/x.js': 'module.exports = 1;\n' }, (repo) => {
    write(repo, 'docs/a.md', 'chau\n');
    write(repo, 'scripts/tools/x.js', 'module.exports = 2;\n');
  });
  assert.deepEqual(r.formas, []);
  assert.equal(r.archivos, 2);
});

test('T12 SignatureForms_BadBase_NotMeasuredExit3 — una base que no existe sale «no medido» con su motivo, y la línea de comandos con 3', () => {
  const { repo } = labRepo({ 'a.txt': 'a\n' }, (r) => write(r, 'a.txt', 'b\n'));
  const r = SF.detectar({ repo, base: 'no-existe', punta: 'HEAD', controles: CONTROLS, banco: '' });
  assert.equal(r.estado, 'no_medido');
  assert.match(r.motivo, /git diff/);
  const cli = spawnSync(process.execPath, [CLI, '--repo', repo, '--base', 'no-existe'], { encoding: 'utf8', env: ENV, windowsHide: true });
  assert.equal(cli.status, 3);
  assert.match(cli.stdout, /no medido/);
});

test('T13 SignatureForms_RealInventory_BuildsControlSet — sin el conjunto armado, lo arma del inventario del repo y mide', () => {
  const head = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD~1'], { encoding: 'utf8', env: ENV, windowsHide: true });
  if (head.status !== 0) { assert.ok(true, 'un clon sin historia no tiene base para comparar'); return; }
  const r = SF.detectar({ repo: ROOT, base: head.stdout.trim(), punta: 'HEAD' });
  assert.equal(r.estado, 'medido', r.motivo);
});

test('T14 SignatureForms_VerdictForms_QuotedShellSkipAndExpected — un veredicto entre comillas, la forma del shell, una prueba salteada y un «bloquea» esperado cuentan; el mensaje no', () => {
  const cuenta = (antes, despues) => SF.veredictosQueCambian({ menos: [antes], mas: [despues] }).length;
  assert.equal(cuenta("  assert.strictEqual(r.decision, 'deny', r.texto);", "  assert.strictEqual(r.decision, 'allow', r.texto);"), 1, 'deny → allow');
  assert.equal(cuenta("  assert.equal(r.decision, 'deny');", "  assert.equal(r.decision, 'allow');"), 1, 'deny → allow, sin mensaje');
  assert.equal(cuenta("  assert.equal(r.status, 2, 'frena');", "  assert.equal(r.status, 2, 'bloquea');"), 0, 'un mensaje de una palabra');
  assert.equal(cuenta("  assert.strictEqual(r.decision, 'deny', 'frena el borrado');", "  assert.strictEqual(r.decision, 'deny', 'frena el borrado de la carpeta');"), 0, 'sólo el mensaje');
  assert.equal(cuenta('expect_exit "2" "$out"', 'expect_exit "0" "$out"'), 1, 'expect_exit 2 → 0');
  assert.equal(cuenta('[ "$rc" -eq 2 ] || fail "no frenó"', '[ "$rc" -eq 0 ] || fail "no frenó"'), 1, 'rc -eq del shell');
  assert.equal(cuenta('[ "$rc" = "2" ] || fail "no frenó"', '[ "$rc" = "0" ] || fail "no frenó"'), 1, 'rc = del shell');
  assert.equal(cuenta('  assert.match(out, /"decision":"block"/);', '  assert.match(out, /"decision":"approve"/);'), 1, 'block → approve');
  assert.equal(cuenta("  { cmd: 'rm x', bloquea: true },", "  { cmd: 'rm x', bloquea: false },"), 1, 'bloquea esperado');
  assert.equal(cuenta("test('T1 frena', () => {", "test.skip('T1 frena', () => {"), 1, 'la prueba pasa a saltearse');
  assert.equal(cuenta("  assert.match(out, /frena/, 'dice algo');", "  assert.match(out, /frena el borrado/, 'dice algo');"), 0, 'una aserción de texto');
});

test('T15 SignatureForms_DiffBody_DashLinesAndMovesAcrossLists — un renglón sacado que empieza con «--» cuenta, y uno que sale de una lista y entra en otra también', () => {
  const r1 = detect({ 'scripts/lib/sensitive-paths.json': 'a\n--no-verify\nb\n' }, (r) => write(r, 'scripts/lib/sensitive-paths.json', 'a\nb\n'));
  assert.ok(formsOf(r1, 'scripts/lib/sensitive-paths.json').includes(1), JSON.stringify(r1.hallazgos));
  const antes = '{\n  "deny": [\n    "foo",\n    "bar"\n  ],\n  "x": 1,\n  "y": 2,\n  "z": 3,\n  "allow": [\n    "baz"\n  ]\n}\n';
  const despues = '{\n  "deny": [\n    "bar"\n  ],\n  "x": 1,\n  "y": 2,\n  "z": 3,\n  "allow": [\n    "foo",\n    "baz"\n  ]\n}\n';
  const r2 = detect({ 'scripts/lib/rules.json': antes }, (r) => write(r, 'scripts/lib/rules.json', despues));
  assert.ok(formsOf(r2, 'scripts/lib/rules.json').includes(1), JSON.stringify(r2.hallazgos));
});

test('T17 SignatureForms_CiFiles_FromConnectors — los archivos de la CI salen de los conectores: un permiso de un flujo declarado es la forma 6, uno de publicar es la fila de publicar, y el núcleo no nombra la carpeta', () => {
  const ci = { workflows: ['ci/flujos/**'], publish: ['ci/flujos/publicar.yml'] };
  const { repo, base } = labRepo({ 'ci/flujos/a.yml': 'on: push\npermissions:\n  contents: read\n', 'ci/flujos/publicar.yml': 'on: push\n' },
    (r) => { write(r, 'ci/flujos/a.yml', 'on: push\npermissions:\n  contents: write\n'); write(r, 'ci/flujos/publicar.yml', 'on: tag\n'); });
  const r = SF.detectar({ repo, base, punta: 'HEAD', controles: CONTROLS, banco: '', ci });
  assert.equal(r.estado, 'medido', r.motivo);
  // el flujo es también parte del juez de la CI: la forma 7 lo firma en cada cambio (como en T6)
  assert.deepEqual(formsOf(r, 'ci/flujos/a.yml'), [6, 7]);
  assert.deepEqual(formsOf(r, 'ci/flujos/publicar.yml'), [7, 'publish']);
  // los conectores reales declaran las dos clases, y la lista no escribe la carpeta de ninguna plataforma
  const real = SF.archivosDeCi(ROOT);
  assert.ok(!real.error, real.error);
  assert.ok(real.workflows && real.workflows.length, 'algún conector declara sus flujos');
  assert.ok(real.publish && real.publish.length, 'algún conector declara sus flujos de publicar');
  const texto = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'signature-forms.json'), 'utf8');
  for (const g of real.workflows) assert.ok(!texto.includes(g.replace(/\*.*$/, '')) || g.startsWith('*'), `la lista nombra ${g}: va en el conector`);
});

test('T18 SignatureForms_CiFiles_BrokenManifestNotMeasured — un manifiesto de conector que no se lee sale «no medido», no «sin flujos»', () => {
  const { repo, base } = labRepo({ 'integrations/x/integration.json': '{"kind":"platform"}\n', 'a.txt': 'a\n' }, (r) => {
    write(r, 'integrations/x/integration.json', '{ roto');
    write(r, 'a.txt', 'b\n');
  });
  const r = SF.detectar({ repo, base, punta: 'HEAD', controles: CONTROLS, banco: '' });
  assert.equal(r.estado, 'no_medido');
  assert.match(r.motivo, /integration\.json/);
});

test('T16 SignatureForms_OtherTip_NotMeasured — sin el conjunto armado, una punta que no es la del disco sale «no medido»: el inventario sería el de la copia', () => {
  const { repo, base } = labRepo({ 'a.txt': 'a\n' }, (r) => write(r, 'a.txt', 'b\n'));
  const r = SF.detectar({ repo, base, punta: base });
  assert.equal(r.estado, 'no_medido');
  assert.match(r.motivo, /no es la que está en el disco/);
});

test('T19 SignatureForms_DashRefs_WriteNothingAndSayWhy — una base o una punta que empieza con guion no llega a git como opción: no escribe ningún archivo y sale «no medido» con la referencia en el motivo', () => {
  const { repo, base } = labRepo({ 'a.txt': 'a\n' }, (r) => write(r, 'a.txt', 'b\n'));
  const antes = fs.readdirSync(repo).sort();
  for (const mala of ['--output=ESCRITO', '--output=ESCRITO:x', '-OESCRITO', '--no-index', '--', '^HEAD']) {
    for (const [cual, puntas] of [['base', { base: mala, punta: 'HEAD' }], ['punta', { base, punta: mala }]]) {
      const r = SF.detectar({ repo, ...puntas, controles: CONTROLS, banco: '', ci: CI });
      assert.deepEqual(fs.readdirSync(repo).sort(), antes, `${cual} ${mala}: escribió un archivo`);
      assert.equal(r.estado, 'no_medido', `${cual} ${mala}`);
      assert.ok(r.motivo.includes(`${cual} «${mala}»`), `${cual} ${mala}: ${r.motivo}`);
    }
  }
  // por la línea de comandos: una punta con guiones no se cambia callada por HEAD
  for (const args of [['--base', '--output=ESCRITO'], ['--base', base, '--tip', '--output=ESCRITO']]) {
    const cli = spawnSync(process.execPath, [CLI, '--repo', repo, ...args], { encoding: 'utf8', env: ENV, windowsHide: true });
    assert.equal(cli.status, 3, cli.stdout);
    assert.ok(cli.stdout.includes('«--output=ESCRITO»'), cli.stdout);
    assert.deepEqual(fs.readdirSync(repo).sort(), antes, 'la línea de comandos escribió un archivo');
  }
});

test('T20 SignatureForms_RepoDiffPrograms_NotRun — los programas de diff que declara la configuración del repo no corren: el detector lee el cambio de verdad', () => {
  const guard = 'scripts/tests/guard.test.js';
  const { repo, base } = labRepo({
    '.gitattributes': '* diff=lab\n',
    'scripts/lib/sensitive-paths.json': '[\n  "a.js",\n  "b.js"\n]\n',
    [guard]: "// guard.sh\nassert.equal(r.status, 2);\n",
  }, (r) => {
    write(r, 'scripts/lib/sensitive-paths.json', '[\n  "a.js"\n]\n');
    write(r, guard, "// guard.sh\nassert.equal(r.status, 0);\n");
  });
  const medir = () => SF.detectar({ repo, base, punta: 'HEAD', controles: CONTROLS, banco: 'sensitive-paths.json', ci: CI });
  const limpio = medir();
  assert.ok(formsOf(limpio, 'scripts/lib/sensitive-paths.json').includes(1), JSON.stringify(limpio.hallazgos));
  assert.ok(formsOf(limpio, guard).length, JSON.stringify(limpio.hallazgos));
  const antes = fs.readdirSync(repo).sort();
  git(repo, ['config', 'diff.lab.textconv', 'echo x > CONVERTIDO; true']);
  assert.deepEqual(medir(), limpio, 'con textconv');
  git(repo, ['config', 'diff.external', 'echo x > EJECUTADO; true']);
  assert.deepEqual(medir(), limpio, 'con diff.external');
  assert.deepEqual(fs.readdirSync(repo).sort(), antes, 'corrió un programa del repo');
});

test('T21 SignatureForms_TreeAndTagBase_StillMeasured — una base que es un árbol o una etiqueta se sigue midiendo, y el resultado dice las puntas como se pidieron', () => {
  const { repo, base } = labRepo({ 'a.txt': 'a\n' }, (r) => write(r, 'a.txt', 'b\n'));
  git(repo, ['tag', '-a', '-m', 'lab', 'v1', base]);
  for (const b of [`${base}^{tree}`, 'v1', 'HEAD~1']) {
    const r = SF.detectar({ repo, base: b, punta: 'HEAD', controles: CONTROLS, banco: '', ci: CI });
    assert.equal(r.estado, 'medido', r.motivo);
    assert.equal(r.archivos, 1, b);
    assert.deepEqual([r.base, r.punta], [b, 'HEAD']);
  }
});

test('T22 SignatureForms_RepoConfigAndAttributes_DoNotHideTheChange — ni el color de la configuración ni un atributo que da el archivo por binario esconden los renglones, y una referencia al índice no corre el vigía de archivos', () => {
  const rel = 'scripts/lib/sensitive-paths.json';
  const { repo, base } = labRepo({ [rel]: '[\n  "a.js",\n  "b.js"\n]\n' }, (r) => {
    write(r, rel, '[\n  "a.js"\n]\n');
    write(r, '.gitattributes', '*.json -diff\n');
  });
  const medir = (b) => SF.detectar({ repo, base: b, punta: 'HEAD', controles: CONTROLS, banco: 'sensitive-paths.json', ci: CI });
  assert.ok(formsOf(medir(base), rel).includes(1), 'con el atributo -diff');
  git(repo, ['config', 'color.ui', 'always']);
  assert.ok(formsOf(medir(base), rel).includes(1), 'con color.ui=always');
  const antes = fs.readdirSync(repo).sort();
  git(repo, ['config', 'core.fsmonitor', 'echo x > VIGIA; true']);
  assert.equal(medir(`:${rel}`).estado, 'no_medido');
  assert.deepEqual(fs.readdirSync(repo).sort(), antes, 'corrió el vigía de archivos del repo');
});

test('T23 SignatureForms_GitCutMidway_NotMeasured — si a git lo cortan leyendo un archivo, sale «no medido», no «no toca»', { skip: process.platform === 'win32' ? 'el git de mentira es un guion de shell' : false }, () => {
  const guard = 'scripts/tests/guard.test.js';
  const { repo, base } = labRepo({ [guard]: '// guard.sh\nassert.equal(r.status, 2);\n' }, (r) => write(r, guard, '// guard.sh\nassert.equal(r.status, 0);\n'));
  const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: process.env }).stdout.trim();
  const bin = fs.mkdtempSync(path.join(labHome, 'bin-'));
  const pathAntes = process.env.PATH;
  try {
    for (const cortado of ['show', '-U0']) {
      fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${cortado} "*) kill -9 $$ ;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
      process.env.PATH = `${bin}${path.delimiter}${pathAntes}`;
      const r = SF.detectar({ repo, base, punta: 'HEAD', controles: CONTROLS, banco: '', ci: CI });
      assert.equal(r.estado, 'no_medido', `git ${cortado} cortado`);
      assert.ok(r.motivo.includes(guard), r.motivo);
    }
  } finally { process.env.PATH = pathAntes; }
});

test('T24 SignatureForms_MergedHunksOrMissingObject_NotHidden — la configuración que junta los trozos del diff no esconde un renglón que pasa de una lista a otra, y un archivo de la base que git no puede leer sale «no medido»', () => {
  const rel = 'scripts/lib/rules.json';
  const guard = 'scripts/tests/guard.test.js';
  const { repo, base } = labRepo({
    [rel]: '{\n  "deny": [\n    "foo",\n    "bar"\n  ],\n  "x": 1,\n  "y": 2,\n  "z": 3,\n  "allow": [\n    "baz"\n  ]\n}\n',
    [guard]: '// guard.sh\nassert.equal(r.status, 2);\n',
  }, (r) => {
    write(r, rel, '{\n  "deny": [\n    "bar"\n  ],\n  "x": 1,\n  "y": 2,\n  "z": 3,\n  "allow": [\n    "foo",\n    "baz"\n  ]\n}\n');
    write(r, guard, '// guard.sh\nassert.equal(r.status, 0);\n');
  });
  const medir = () => SF.detectar({ repo, base, punta: 'HEAD', controles: CONTROLS, banco: 'rules.json', ci: CI });
  git(repo, ['config', 'diff.interHunkContext', '1000']);
  assert.ok(formsOf(medir(), rel).includes(1), 'con diff.interHunkContext');
  const blob = git(repo, ['rev-parse', `${base}:${guard}`]);
  fs.rmSync(path.join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  const r = medir();
  assert.equal(r.estado, 'no_medido', JSON.stringify(r));
  assert.ok(r.motivo.includes(guard), r.motivo);
});


// una lista de una sola forma, para probar una regla sin depender de lo que decida la lista real
const unaForma = (id, regla) => ({ forms: [{ id, text: 'forma de laboratorio para una sola regla', rules: [regla] }] });

test('T25 SignatureForms_DuplicateKey_IsForm1 — repetir una clave en una lista de datos de control es la forma 1: vale la última y la lista se vacía sin sacar un renglón', () => {
  // la lista de los ganchos: sumarle renglones no es la forma 1 (está en sus excepciones), así que sólo la clave repetida
  // puede pedir la firma
  const rel = 'scripts/setup/hooks-list.json';
  const controls = new Set([...CONTROLS, rel]);
  const files = { [rel]: '{\n  "frenos": ["guard.sh"]\n}\n' };
  const r = detect(files, (repo) => write(repo, rel, '{\n  "frenos": ["guard.sh"],\n  "frenos": []\n}\n'), { controls, bench: 'hooks-list.json' });
  assert.deepEqual(formsOf(r, rel), [1], 'la clave repetida es la forma 1');
  assert.match(r.hallazgos.find((h) => h.archivo === rel).motivo, /frenos/);
  const sinRepetir = detect(files, (repo) => write(repo, rel, '{\n  "frenos": ["guard.sh"],\n  "avisos": []\n}\n'), { controls, bench: 'hooks-list.json' });
  assert.deepEqual(formsOf(sinRepetir, rel), []);
  // la misma clave en dos objetos distintos no es repetida
  assert.deepEqual(SF.clavesRepetidas('{"a":{"x":1},"b":{"x":2},"c":[{"x":1},{"x":2}]}'), []);
  assert.deepEqual(SF.clavesRepetidas('{"s":"a\\"b","s2":"\\\\","frenos":["x"],\n"frenos":[]}'), ['frenos']);
});

test('T26 SignatureForms_Switches_OnlyOneThatTurnsOff — en la lista de variables, sumar una de configuración no es la forma 3; sumar o cambiar una que apaga sí', () => {
  const rel = 'scripts/lib/env-switches.json';
  const base = { entradas: [{ nombre: 'TYCON_A', clase: 'configuracion' }] };
  const files = { [rel]: `${JSON.stringify(base, null, 2)}\n` };
  const conf = detect(files, (repo) => write(repo, rel, `${JSON.stringify({ entradas: [...base.entradas, { nombre: 'TYCON_B', clase: 'configuracion' }] }, null, 2)}\n`));
  assert.deepEqual(formsOf(conf, rel).filter((f) => f === 3), []);
  const apaga = detect(files, (repo) => write(repo, rel, `${JSON.stringify({ entradas: [...base.entradas, { nombre: 'TYCON_OFF', apagan: ['guard'] }] }, null, 2)}\n`));
  assert.deepEqual(formsOf(apaga, rel).filter((f) => f === 3), [3]);
});

test('T27 SignatureForms_NewFileOfAControl_BaseBenchOnly — un archivo nuevo que carga un control busca su caso en el banco de antes: el que trae el mismo cambio no es red', () => {
  const controls = new Set([...CONTROLS, 'scripts/hooks/guard-part.js']);
  const r = detect({ 'scripts/hooks/guard.sh': 'exit 0\n' }, (repo) => {
    write(repo, 'scripts/hooks/guard-part.js', 'module.exports = () => 0;\n');
    write(repo, 'scripts/controls-bench/cases/hooks/9-part.json', '{"script":"scripts/hooks/guard-part.js"}\n');
  }, { controls, bench: '' });
  assert.deepEqual(formsOf(r, 'scripts/hooks/guard-part.js'), [8]);
});

test('T28 SignatureForms_LooseNet_TestWithVerdictOnly — con «net»: "bench_or_tests", una prueba vieja que nombra el control y mira un veredicto es red; una que sólo lo nombra no', () => {
  const lista = unaForma(8, { control_files: 'all', change: 'no_bench_case', net: 'bench_or_tests' });
  const change = (repo) => write(repo, 'scripts/hooks/guard.sh', 'exit 2\n');
  const conVeredicto = { 'scripts/hooks/guard.sh': 'exit 0\n', 'scripts/tests/guard.test.js': "const r = run('guard.sh');\nassert.equal(r.status, 2, 'frena');\n" };
  assert.deepEqual(formsOf(detect(conVeredicto, change, { lista }), 'scripts/hooks/guard.sh'), []);
  const soloNombra = { 'scripts/hooks/guard.sh': 'exit 0\n', 'scripts/tests/split.test.js': "assert.ok(partes.includes('guard.sh'));\n" };
  assert.deepEqual(formsOf(detect(soloNombra, change, { lista }), 'scripts/hooks/guard.sh'), [8]);
});

test('T29 SignatureForms_OldTestAnyLine_InputChangeCounts — con «lines»: "any", cambiar la entrada de una prueba vieja de un control y dejar la aserción es la forma 9', () => {
  const lista = unaForma(9, { control_files: 'all', change: 'old_test_verdict', lines: 'any' });
  const t = "const r = run('guard.sh', 'git push --force origin main');\nassert.equal(r.status, 2, 'frena');\n";
  const r = detect({ 'scripts/tests/guard.test.js': t }, (repo) => write(repo, 'scripts/tests/guard.test.js', t.replace('origin main', 'origin otra')), { lista });
  assert.deepEqual(formsOf(r, 'scripts/tests/guard.test.js'), [9]);
  // sumar renglones a una prueba vieja no afloja nada
  const suma = detect({ 'scripts/tests/guard.test.js': t }, (repo) => write(repo, 'scripts/tests/guard.test.js', `${t}assert.equal(run('guard.sh', 'x').status, 2);\n`), { lista });
  assert.deepEqual(formsOf(suma, 'scripts/tests/guard.test.js'), []);
});
