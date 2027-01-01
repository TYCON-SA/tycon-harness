'use strict';

/**
 * touched-filter.test.js — «Correr las pruebas» corre con filtro (`test-gate.sh --touched`) y la suite completa corre
 * una sola vez al salir de los revisores (T-1199).
 *
 * Mide: el filtro de cada herramienta (lib/touched-filter.js), el portón con vitest y dotnet falsos en el PATH (qué
 * argumentos reciben y qué dice la constancia), que suite-freshness.js pida la completa con un verde filtrado, que una
 * parte filtrada no valga por una completa y que «Preparar el pull request» frene con la constancia filtrada.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { windowsShim } = require('../../../../scripts/tests/lib/fake-tool.js');

const SCRIPTS = path.resolve(__dirname, '..');
const TEST_GATE = path.join(SCRIPTS, 'test-gate.sh');
const TF = require(path.join(SCRIPTS, 'lib', 'touched-filter.js'));
const FRESH = require(path.join(SCRIPTS, 'lib', 'suite-freshness.js'));
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
/** La casa de una prueba, sin la máquina; se borra al terminar el archivo. */
function casa() {
  const c = casaDePrueba('touched-filter');
  process.once('exit', c.limpiar);
  return c;
}

const DEL_ENTORNO = ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_TEST_SCOPE', 'TYCON_TEST_GATE',
  'TYCON_TEST_GATE_COMPANION', 'TYCON_TEST_GATE_PART', 'TYCON_EVIDENCE_DIR', 'TYCON_EVIDENCE_KEY', 'TYCON_EVIDENCE_KEY_FAILED',
  'TYCON_COVERAGE_BASE', 'TYCON_GUIDES_DIR', 'TCG', 'TYCON_COVERAGE_MIN', 'TYCON_TEST_GATE_FILTER'];

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

/** Un repo con git y los archivos dados; `tocar` queda cambiado sin commitear. Devuelve la carpeta y el commit base. */
function repo(archivos, tocar = []) {
  const d = tmp('tf-repo-');
  const fecha = '2026-01-01T00:00:00Z';
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', d, ...a], {
    encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha }, windowsHide: true,
  });
  git('init', '-q'); git('config', 'user.email', 'prueba@ejemplo.invalid'); git('config', 'user.name', 'prueba');
  for (const [rel, c] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), c);
  }
  git('add', '-A'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD').stdout.trim();
  for (const rel of tocar) fs.appendFileSync(path.join(d, rel), '\n// tocado\n');
  return { dir: d, base };
}

/** Herramientas falsas que anotan sus argumentos en ARGS_LOG. `casos` es lo que cuenta el informe que dejan. */
function herramientas(casos) {
  const bin = tmp('tf-bin-');
  const sh = (nombre, cuerpo) => { const f = path.join(bin, nombre); fs.writeFileSync(f, `#!/usr/bin/env bash\n${cuerpo}\n`); fs.chmodSync(f, 0o755); windowsShim(f); };
  sh('npx', `
printf '%s\\n' "$*" >> "$ARGS_LOG"
prev=""; for a in "$@"; do [ "$prev" = "--outputFile" ] && O="$a"; prev="$a"; done
printf '{"numTotalTests":${casos},"numPassedTests":${casos},"numFailedTests":0,"numPendingTests":0,"numTodoTests":0}' > "$O"; exit 0`);
  sh('dotnet', `
printf '%s\\n' "$*" >> "$ARGS_LOG"
R=""; prev=""; for a in "$@"; do [ "$prev" = "--results-directory" ] && R="$a"; prev="$a"; done
[ -n "$R" ] || exit 0
mkdir -p "$R/run"
printf '<?xml version="1.0"?><TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><ResultSummary outcome="Completed"><Counters total="${casos}" executed="${casos}" passed="${casos}" failed="0" /></ResultSummary></TestRun>' > "$R/run/r.trx"
exit 0`);
  return bin;
}

function correr({ dir, base }, { bin, touched = true }) {
  const env = { ...casa().env };
  for (const k of DEL_ENTORNO) delete env[k];
  const argsLog = path.join(tmp('tf-log-'), 'args.log');
  const r = spawnSync('bash', [TEST_GATE, dir, ...(touched ? ['--touched'] : [])], {
    encoding: 'utf8', cwd: dir, windowsHide: true,
    // con el separador de la máquina: en Windows un `:` deja la carpeta de los juguetes fuera del PATH que ve node, y
    // el dotnet que lanza run-check sería el de la máquina
    env: { ...env, CLAUDE_CODE_SESSION_ID: 'tf-touched', PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      TYCON_COVERAGE_BASE: base, ARGS_LOG: argsLog },
  });
  let art = null;
  try { art = JSON.parse(fs.readFileSync(path.join(dir, '.advisors', 'tests-result.json'), 'utf8')); } catch (_) { art = null; }
  let args = '';
  try { args = fs.readFileSync(argsLog, 'utf8'); } catch (_) { args = ''; }
  return { status: r.status, out: `${r.stdout}\n${r.stderr}`, art, args };
}

test('@ficha-T-1199 TouchedFilter_PerRunner_ArgsAndFullCases', () => {
  const v = TF.filterFor('vitest', ['src/b.ts', 'src/a.ts', 'README.md']);
  assert.equal(v.mode, 'filtered');
  assert.deepStrictEqual(v.args, ['src/a.ts', 'src/b.ts'], 'sólo el código, ordenado');
  const d = TF.filterFor('dotnet', ['App/Pedido.cs', 'App.Tests/FacturaTests.cs']);
  assert.equal(d.mode, 'filtered');
  assert.deepStrictEqual(d.args, ['--filter', 'FullyQualifiedName~FacturaTests|FullyQualifiedName~PedidoTests']);
  // lo que cambia todas las pruebas corre entero, con el motivo
  for (const [runner, f] of [['vitest', 'vitest.config.ts'], ['jest', 'package.json'], ['dotnet', 'App/App.csproj'],
    ['dotnet', 'db/001_alta.sql']]) {
    const r = TF.filterFor(runner, ['src/a.ts', 'App/A.cs', f]);
    assert.equal(r.mode, 'full', `${runner} con ${f}`);
    assert.match(r.reason, new RegExp(f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
  }
  assert.equal(TF.filterFor('node-test', ['a.js']).mode, 'full', 'una herramienta sin filtro corre entero');
  assert.equal(TF.filterFor('dotnet', ['docs/x.md']).mode, 'full', 'sin código de la herramienta, entero');
  assert.equal(TF.filterFor('dotnet', ['App/Raro-Nombre.cs']).mode, 'full', 'un nombre que no es de clase, entero');
});

test('TouchedFilter_DotnetPartialClass_FiltersByClass', () => {
  const clases = (...archivos) => {
    const r = TF.filterFor('dotnet', archivos);
    assert.equal(r.mode, 'filtered', `${archivos}: ${r.reason}`);
    assert.deepStrictEqual(r.args, ['--filter', r.classes.map((c) => `FullyQualifiedName~${c}`).join('|')]);
    return r.classes;
  };
  // una clase partida en varios archivos: las pruebas de la clase y las de la parte
  assert.deepStrictEqual(clases('App/Pedido.Alta.cs'), ['PedidoAltaTests', 'PedidoTests']);
  assert.deepStrictEqual(clases('App/Pedido.Alta.Interna.cs'), ['PedidoAltaInternaTests', 'PedidoAltaTests', 'PedidoTests']);
  // una clase de pruebas partida corre entera, por el nombre de la clase
  assert.deepStrictEqual(clases('App.Tests/PedidoTests.Alta.cs'), ['PedidoTests']);
  // una interfaz: las suyas y las de la clase que la implementa; una palabra que empieza con I no es una interfaz
  assert.deepStrictEqual(clases('App/IPedido.cs'), ['IPedidoTests', 'PedidoTests']);
  assert.deepStrictEqual(clases('App/Informe.cs'), ['InformeTests']);
  // un archivo partido entre otros ya no hace correr todo
  assert.deepStrictEqual(clases('App/Cliente.cs', 'App/Pedido.cs', 'App/Pedido.Alta.cs'), ['ClienteTests', 'PedidoAltaTests', 'PedidoTests']);
  assert.deepStrictEqual(clases('App/IPedido.Alta.cs'), ['IPedidoAltaTests', 'IPedidoTests', 'PedidoAltaTests', 'PedidoTests']);
  // lo generado, lo que acompaña a una página, un tramo que no es un nombre y una prueba con el nombre en el segundo
  // tramo: entero, y el motivo nombra el archivo
  for (const f of ['App/Pedido.g.cs', 'App/Pedido.g.i.cs', 'App/Pedido.Designer.cs', 'App/Pedido.designer.cs', 'App/Pedido.generated.cs',
    'App/Pedido.Alta.g.cs', 'App/Index.cshtml.cs', 'App/2024.Alta.cs', 'App/Pedido.Alta-2.cs', 'App/Pedido..cs', 'App.Tests/Pedido.AltaTests.cs',
    'App.Tests/PedidoTests.AltaTests.cs', 'App.Tests/Pedido.Spec.cs', 'App.UnitTests/Pedido.Spec.cs', 'AppTests/Alta/Pedido.Spec.cs',
    'tests/App/Pedido.Spec.cs', 'App.Specs/Pedido.Alta.cs', 'App.Tests.Unit/Pedido.Spec.cs']) {
    const r = TF.filterFor('dotnet', ['App/Cliente.cs', f]);
    assert.equal(r.mode, 'full', `${f}: ${r.args}`);
    assert.ok(r.reason.startsWith(`${f} `), r.reason);
  }
  // el portón parado adentro del proyecto de pruebas: la ruta llega sin la carpeta, y vale el nombre de la que corre
  const d = repo({ 'App.UnitTests/Pedido.Spec.cs': 'x\n', 'App.Latest/Pedido.Spec.cs': 'x\n' });
  const t = path.join(tmp('tf-t-'), 'touched.json');
  fs.writeFileSync(t, JSON.stringify({ known: true, files: ['App.UnitTests/Pedido.Spec.cs', 'App.Latest/Pedido.Spec.cs'] }));
  assert.equal(TF.decide('dotnet', path.join(d.dir, 'App.UnitTests'), t).mode, 'full');
  assert.equal(TF.decide('dotnet', path.join(d.dir, 'App.Latest'), t).mode, 'filtered', 'una carpeta que sólo termina parecido');
  // el tope cuenta las clases que pide el filtro, no los archivos: 101 archivos partidos piden 202
  const muchos = Array.from({ length: 101 }, (_, i) => `App/Pedido${i}.Alta.cs`);
  assert.equal(TF.filterFor('dotnet', muchos.slice(1)).mode, 'filtered');
  assert.match(TF.filterFor('dotnet', muchos).reason, /el filtro pide 202 clases/);
});

test('@ficha-T-1199 TouchedFilter_UnknownTouched_RunsFull', () => {
  const t = path.join(tmp('tf-t-'), 'touched.json');
  fs.writeFileSync(t, JSON.stringify({ known: false, reason: 'sin base' }));
  const r = TF.decide('vitest', os.tmpdir(), t);
  assert.equal(r.mode, 'full');
  assert.match(r.reason, /no se sabe qué se tocó/);
});

test('@ficha-T-1199 TestGate_Touched_Vitest_RelatedAndFilteredRun', () => {
  const bin = herramientas(4);
  const r = repo({ 'package.json': '{"devDependencies":{"vitest":"1"}}', 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'x\n' }, ['src/a.ts']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  assert.match(c.args, /^vitest related src\/a\.ts --run --passWithNoTests --coverage /m, c.args);
  assert.deepStrictEqual(c.art.filtered_run.files, ['src/a.ts']);
  assert.equal(c.art.filtered_run.full_suite_pending, true);
  assert.equal(c.art.suite_green, true);
  // la salida de los revisores pide la completa aunque el código no cambió
  const f = FRESH.checkFreshness(r.dir);
  assert.equal(f.status, 'stale', f.reason);
  assert.match(f.reason, /con filtro/);
  // sin --touched corre entero y la constancia ya no es filtrada: la salida queda fresca
  const full = correr(r, { bin, touched: false });
  assert.equal(full.status, 0, full.out);
  assert.match(full.args, /^vitest run --coverage /m);
  assert.equal(full.art.filtered_run, undefined);
  assert.equal(FRESH.checkFreshness(r.dir).status, 'fresh');
});

test('@ficha-T-1199 TestGate_Touched_NoTestReadsIt_NotRed', () => {
  const bin = herramientas(0);
  const r = repo({ 'package.json': '{"devDependencies":{"vitest":"1"}}', 'src/a.ts': 'export const a = 1\n' }, ['src/a.ts']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  assert.equal(c.art.filtered_run.none_matched, true);
  assert.match(c.out, /ninguna prueba lee lo tocado/);
});

test('@ficha-T-1199 TestGate_Touched_ConfigTouched_RunsFull', () => {
  const bin = herramientas(3);
  const r = repo({ 'package.json': '{"devDependencies":{"vitest":"1"}}', 'vitest.config.ts': 'export default {}\n', 'src/a.ts': 'x\n' },
    ['src/a.ts', 'vitest.config.ts']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  assert.match(c.args, /^vitest run --coverage /m);
  assert.match(c.out, /corre entero: se tocó vitest\.config\.ts/);
  assert.equal(c.art.filtered_run, undefined);
});

test('@ficha-T-1199 TestGate_Touched_Dotnet_FilterByClass', () => {
  const bin = herramientas(2);
  const r = repo({ 'App.sln': '', 'App/App.csproj': '<Project />', 'App/Pedido.cs': 'class Pedido {}\n' }, ['App/Pedido.cs']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  assert.match(c.args, /^test --filter FullyQualifiedName~PedidoTests --collect:XPlat Code Coverage /m, c.args);
  assert.deepStrictEqual(c.art.filtered_run.classes, ['PedidoTests']);
});

test('TestGate_Touched_DotnetPartialClass_FilteredRun', () => {
  const bin = herramientas(2);
  const r = repo({ 'App.sln': '', 'App/App.csproj': '<Project />', 'App/Pedido.Alta.cs': 'partial class Pedido {}\n' }, ['App/Pedido.Alta.cs']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  assert.match(c.args, /^test --filter FullyQualifiedName~PedidoAltaTests\|FullyQualifiedName~PedidoTests --collect:/m, c.args);
  assert.deepStrictEqual(c.art.filtered_run.classes, ['PedidoAltaTests', 'PedidoTests']);
});

test('TestGate_Touched_DotnetNoneMatched_FullSuiteStillPending', () => {
  const bin = herramientas(0);
  const r = repo({ 'App.sln': '', 'App/App.csproj': '<Project />', 'App/Pedido.Alta.cs': 'partial class Pedido {}\n' }, ['App/Pedido.Alta.cs']);
  const c = correr(r, { bin });
  assert.equal(c.status, 0, c.out);
  // el filtro no encontró ninguna: la constancia lo dice y no vale por la suite completa
  assert.equal(c.art.filtered_run.none_matched, true);
  assert.equal(c.art.filtered_run.full_suite_pending, true);
  assert.equal(FRESH.checkFreshness(r.dir).status, 'stale');
});

test('@ficha-T-1199 PartKeep_FilteredGreen_NotKept', () => {
  const PK = require(path.join(SCRIPTS, 'lib', 'part-keep.js'));
  const r = PK.decide({ prev: { suite_green: true, filtered_run: { files: ['a.ts'] } }, current: { fingerprint: 'x' }, story: '1.1', branch: 'b' });
  assert.equal(r.keep, false);
  assert.match(r.why, /con filtro/);
});

test('@ficha-T-1199 PrepareCommit_FilteredArtifact_Blocks', () => {
  const r = repo({ 'a.txt': 'x\n' });
  fs.mkdirSync(path.join(r.dir, '.advisors'), { recursive: true });
  const escribir = (art) => fs.writeFileSync(path.join(r.dir, '.advisors', 'tests-result.json'), JSON.stringify(art));
  const cerrar = () => spawnSync(process.execPath, ['-e', `
    const m = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-complete-step.js'))});
    m.frenarFiltrada({ repoPath: ${JSON.stringify(r.dir)}, storyId: '1.1' }, 'prepare-commit');
    process.stdout.write('pasa');`], { encoding: 'utf8', cwd: r.dir, windowsHide: true,
    env: { ...casa().env, CLAUDE_CODE_SESSION_ID: 'tf-prep' } });
  escribir({ suite_green: true, filtered_run: { files: ['a.ts'], full_suite_pending: true } });
  const frena = cerrar();
  assert.equal(frena.status, 1, frena.stderr);
  assert.match(frena.stderr, /falta la suite completa/);
  escribir({ suite_green: true });
  const pasa = cerrar();
  assert.equal(pasa.status, 0, pasa.stderr);
  assert.equal(pasa.stdout, 'pasa');
});
