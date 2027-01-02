'use strict';
/**
 * test-gate-reads.test.js — una lectura interna de test-gate.sh que llega vacía o se cae nunca termina en verde.
 *
 * La puerta le pregunta a sus lectores qué correr: los repos hermanos, el proyecto que toca la historia, la herramienta,
 * los proyectos de la solución .NET. Una respuesta que no llega, leída como «no hay nada más», deja sin correr justo lo
 * que está en rojo. Repos de juguete y herramientas de mentira; sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// en Windows Node no lanza un guion sin extensión: la herramienta falsa lleva su lanzador .exe al lado
const { windowsShim } = require('../../../../scripts/tests/lib/fake-tool.js');
const { casaDePrueba } = require('../../../../scripts/lib/lab-home.js');
const NA = require('../../../../scripts/tests/lib/no-access.js');

const SCRIPTS = path.resolve(__dirname, '..');
const ROOT = path.resolve(SCRIPTS, '..', '..', '..');
const GATE = path.join(SCRIPTS, 'test-gate.sh');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tg-reads-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// la casa de prueba común; cada corrida de la puerta lleva su sesión, así una no lee el marcador de otra
const HOUSE = casaDePrueba('test-gate-reads');
test.after(HOUSE.limpiar);
const DATE = '2026-01-01T00:00:00Z';
let session = 0;
const fresh = (prefix) => fs.mkdtempSync(path.join(TMP, prefix));
const slash = (p) => p.replace(/\\/g, '/');

const PASSES = "require('node:test')('bien', () => {});\n";
const FAILS = "require('node:test')('mal', () => { throw new Error('rojo'); });\n";
const pkg = (script) => `${JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { test: script } })}\n`;
const story = (files) => `---\nstory: 9.1\ntitle: prueba\nstatus: ready-for-dev\nfiles_to_create: []\nfiles_to_modify:\n${files.map((f) => `  - ${f}\n`).join('')}---\n# prueba\n`;

function repo(files, dir = fresh('repo-')) {
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', env: { ...HOUSE.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE } });
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  return dir;
}

function run(gate, args, extra = {}, cwd = args[0]) {
  const env = { ...HOUSE.env };
  for (const k of Object.keys(env)) if (/^(TYCON_(?!TEST_RUN$|TEST_ACCOUNT_HOME$|REPOS_ROOT$)|CODEX_|TCG$|NODE_TEST_CONTEXT$|STOP_AUTONOMY$)/.test(k)) delete env[k];
  const r = spawnSync('bash', [gate, ...args], { cwd, encoding: 'utf8', timeout: 240000,
    env: { ...env, CLAUDE_CODE_SESSION_ID: `test-gate-reads-${++session}`, ...extra } });
  let art = null;
  try { art = JSON.parse(fs.readFileSync(path.join(args[0], '.advisors', 'tests-result.json'), 'utf8')); } catch { art = null; }
  return { status: r.status, out: `${r.stdout}\n${r.stderr}`, art };
}

/** El test-gate.sh de una copia del arnés hecha de enlaces, igual salvo `lib/<file>`, que trae `text`. */
function gateWith(file, text) {
  const t = fresh('arbol-');
  const mirror = (from, to, except) => {
    fs.mkdirSync(to, { recursive: true });
    for (const n of fs.readdirSync(from)) if (n !== except) fs.symlinkSync(path.join(from, n), path.join(to, n));
  };
  const scripts = path.join(t, 'skills', 'tycon-pipeline', 'scripts');
  mirror(ROOT, t, 'skills');
  mirror(path.join(ROOT, 'skills'), path.join(t, 'skills'), 'tycon-pipeline');
  mirror(path.join(ROOT, 'skills', 'tycon-pipeline'), path.dirname(scripts), 'scripts');
  mirror(SCRIPTS, scripts, 'lib');
  mirror(path.join(SCRIPTS, 'lib'), path.join(scripts, 'lib'), file);
  fs.writeFileSync(path.join(scripts, 'lib', file), text);
  return path.join(scripts, 'test-gate.sh');
}
const SILENT = { 'sale bien sin contestar': '// nada\n', 'se cae': 'process.exit(1);\n' };
const notGreen = (r, why) => {
  assert.ok(r.status !== 0 && r.status !== 3, `${why}: salió ${r.status}, que pasa por verde o por «sin pruebas»\n${r.out}`);
  assert.notEqual(r.art && r.art.suite_green, true, `${why}: quedó una constancia verde`);
  assert.match(r.out, /Cómo seguir: volvé a correrlo/, why);
};

// 🔴 Falla con: un test-scope.js que no contesta leído como «un solo proyecto»: corre las pruebas de la raíz, en verde, y
// no las del proyecto que la historia toca, en rojo.
test('T1 GateReads_ScopeWithoutAnswer_NotGreen — sin saber qué proyecto toca la historia, la puerta sale en rojo y lo dice', () => {
  const d = repo({ 'package.json': pkg('node --test test/raiz.test.js'), 'test/raiz.test.js': PASSES,
    'b/package.json': pkg('node --test'), 'b/test/b.test.js': FAILS, 'b/src.js': '1;\n', 's.md': story(['b/src.js']) });
  const s = path.join(d, 's.md');
  const sane = run(GATE, [d, s]);
  assert.equal(sane.status, 1, `con la lectura sana corre la de «b», que está en rojo\n${sane.out}`);
  for (const [why, text] of Object.entries(SILENT)) {
    const r = run(gateWith('test-scope.js', text), [d, s]);
    notGreen(r, why);
    assert.equal(r.status, 4, `${why}: es «no sé qué correr»\n${r.out}`);
    assert.match(r.out, /no pude leer qué proyecto toca la story \(lib\/test-scope\.js no contestó\)/, why);
  }
  // con el alcance escrito por quien llama, el deductor no hace falta
  const explicit = run(gateWith('test-scope.js', SILENT['se cae']), [d, s, 'b']);
  assert.doesNotMatch(explicit.out, /no pude leer qué proyecto/);
  assert.equal(explicit.status, 1, explicit.out);
});

// 🔴 Falla con: un test-runners.js que no contesta leído como «la organización no declaró ninguna».
test('T2 GateReads_RunnersWithoutAnswer_NotGreen — sin saber la herramienta del repo, la puerta sale en rojo y lo dice', () => {
  const d = repo({ 'package.json': pkg('node --test'), 'test/a.test.js': PASSES });
  for (const [why, text] of Object.entries(SILENT)) {
    const r = run(gateWith('test-runners.js', text), [d]);
    notGreen(r, why);
    assert.match(r.out, /no pude leer la herramienta de pruebas del repo \(lib\/test-runners\.js no contestó\)/, why);
  }
});

/** Un dotnet de mentira: sale en rojo con la solución entera (donde está el proyecto rojo) y en verde con uno suelto. */
function fakeDotnet() {
  const bin = fresh('bin-');
  const f = path.join(bin, 'dotnet');
  fs.writeFileSync(f, `#!/usr/bin/env bash
D=""; prev=""; for a in "$@"; do [ "$prev" = "--results-directory" ] && D="$a"; prev="$a"; done
mkdir -p "$D"; rojo=0; case "$2" in --*) rojo=1 ;; esac
printf '<?xml version="1.0"?><TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><ResultSummary outcome="Completed"><Counters total="2" executed="2" passed="%s" failed="%s"/></ResultSummary></TestRun>' $((2 - rojo)) $rojo > "$D/r$$.trx"
exit $rojo
`);
  fs.chmodSync(f, 0o755);
  windowsShim(f);
  return bin;
}
const SLN = ['tests\\A\\A.Tests.csproj', 'tests\\B\\B.Tests.csproj', 'otros\\Rojo.Tests.csproj', 'src\\Demo.csproj']
  .map((p, i) => `Project("{F}") = "P${i}", "${p}", "{${i}}"\r\nEndProject\r\n`).join('');
const dotnetRepo = (sln) => repo({ 'Demo.sln': sln, 'tests/A/A.Tests.csproj': '<Project/>', 'tests/B/B.Tests.csproj': '<Project/>', 'otros/Rojo.Tests.csproj': '<Project/>', 'src/Demo.csproj': '<Project/>' });

// 🔴 Falla con: los proyectos de la solución contados con un `grep` que no contesta: la cuenta da cero, y el proyecto de
// pruebas que está fuera de tests/, en rojo, queda sin correr con la puerta en verde.
test('T3 GateReads_SolutionCount_GrepEmptyOrDown_RunsTheWholeSolution — la cuenta del .sln no depende de un grep', () => {
  const PATH = `${fakeDotnet()}${path.delimiter}${process.env.PATH}`;
  for (const [mode, body] of [['sano', ''], ['vacío', 'cat > /dev/null 2>&1; return 1;'], ['caído', 'return 2;']]) {
    const fake = path.join(fresh('grep-'), 'grep.sh');
    fs.writeFileSync(fake, body ? `grep() { ${body} }\n` : '');
    const d = dotnetRepo(SLN);
    const r = run(GATE, [d], { PATH, BASH_ENV: slash(fake) });
    assert.match(r.out, /el \.sln declara 3 proyectos de test pero find encontró 2/, `grep ${mode}\n${r.out}`);
    assert.equal(r.status, 1, `grep ${mode}: el proyecto rojo no corrió\n${r.out}`);
  }
});

// 🔴 Falla con: una solución que no se pudo leer contada como «no falta ningún proyecto».
test('T4 GateReads_SolutionUnreadable_RunsTheWholeSolution — sin poder leer el .sln corre la solución entera, y lo dice', () => {
  const PATH = `${fakeDotnet()}${path.delimiter}${process.env.PATH}`;
  const r = run(GATE, [dotnetRepo('')], { PATH });
  assert.match(r.out, /no pude leer Demo\.sln/, r.out);
  assert.equal(r.status, 1, r.out);
});

// 🔴 Falla con: un `.csproj` o un package.json que se miran con otro programa (caído, corre otra herramienta o ninguna), el lector
// del entorno de pruebas que se cae leído como «no declara ninguno», o el árbol armado que corre sin su carpeta de skills.
test('T7 GateReads_ProjectOrEnvironmentUnknown_NotGreen — sin la búsqueda de proyectos o sin saber el entorno, no sale verde', () => {
  const bin = fresh('bin-');
  const tool = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}exit 1\n`, { mode: 0o755 }); windowsShim(path.join(bin, name)); };
  const log = path.join(bin, 'dotnet.log');
  tool('grep', ''); tool('ls', ''); tool('dotnet', `echo "$@" >> '${slash(log)}'\n`);
  const both = repo({ 'Demo.csproj': '<Project Sdk="Microsoft.NET.Sdk" />\n', 'package.json': pkg('node --test'), 'a.test.js': PASSES, 's.md': story(['Demo.csproj']) });
  const r = run(GATE, [both, path.join(both, 's.md')], { PATH: `${bin}${path.delimiter}${HOUSE.env.PATH}` });
  assert.equal(r.status, 1, `grep y ls caídos: el rojo de dotnet es el de la puerta\n${r.out}`);
  assert.ok(fs.existsSync(log), `no corrió dotnet\n${r.out}`);

  const red = repo({ 'package.json': pkg('node --test'), 'a.test.js': FAILS, 's.md': story(['a.test.js']) });
  const p = run(GATE, [red, path.join(red, 's.md')], { PATH: `${bin}${path.delimiter}${HOUSE.env.PATH}` });
  assert.equal(p.status, 1, `con grep caído no corrió node --test\n${p.out}`);

  // el público de abajo y el privado están; falta la carpeta de las skills, y sin ella las suites leerían el arnés instalado
  const thin = repo({ 'scripts/tests/suites.json': '{"suites":[]}\n', 'x.js': '// x\n', 's.md': story(['x.js']) });
  const tree = JSON.stringify({ tree: thin, private: { root: thin }, base: { root: thin, source: 'disk', commit: 'a' } });
  const s = run(gateWith('private-tree.js', `if (process.argv[2] === 'build') console.log(${JSON.stringify(tree)});\n`), [thin, path.join(thin, 's.md')]);
  notGreen(s, 'el árbol armado sin la carpeta de las skills');
  assert.match(s.out, /no pude leer los datos del árbol armado del privado/);

  const one = repo({ 'package.json': pkg('node --test'), 'a.test.js': PASSES, 's.md': story(['a.test.js']) });
  // con un verde de antes a la vista: el que no se pudo medir no lo deja
  const green = run(GATE, [one, path.join(one, 's.md')]);
  assert.equal(green.art && green.art.suite_green, true, green.out);
  const e = run(gateWith('test-environment.js', SILENT['se cae']), [one, path.join(one, 's.md')]);
  assert.equal(e.art, null, 'quedó el resultado verde de la corrida anterior');
  notGreen(e, 'el lector del entorno se cae');
  assert.match(e.out, /no pude leer si el repo declara un entorno de pruebas \(lib\/test-environment\.js no contestó\)/);
});

// 🔴 Falla con: un proyecto .NET de más adentro que no se ve por una carpeta ilegible al lado, un package.json que no está en UTF-8
// mirado con el idioma de la persona, o uno ilegible de otra carpeta que frena a toda la puerta.
test('T8 GateReads_UnreadableNeighbourOrOtherEncoding_SameTool — una carpeta ilegible o una letra rara no cambian qué se mide', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  const box = repo({ 'forms/api/App.Tests/App.Tests.csproj': '<Project />\n', 'forms/web/package.json': pkg('node --test'), 'forms/web/a.test.js': PASSES, 'forms/datos/x.txt': 'x\n' });
  NA.sinLecturaPorPermiso(path.join(box, 'forms', 'datos'));
  let r;
  try { r = run(GATE, [box, 'T-1', 'forms']); } finally { NA.devolver(path.join(box, 'forms', 'datos'), 0o755); }
  assert.equal(r.status, 4, `el proyecto .NET no se vio\n${r.out}`);

  const latin = repo({ 'a.test.js': PASSES });
  fs.writeFileSync(path.join(latin, 'package.json'), Buffer.from('{"name":"x","scripts":{"test":"node --test a.test.js caf\xe9.test.js"}}\n', 'latin1'));
  // desde otra carpeta: node no arranca con un package.json así en la suya
  const l = run(GATE, [latin, 'T-1'], { LC_ALL: 'en_US.UTF-8' }, TMP);
  assert.equal(l.art && l.art.runner, 'node-test', l.out);

  const many = repo({ 'a/package.json': pkg('node --test'), 'b/package.json': pkg('node --test'), 'b/b.test.js': PASSES });
  NA.sinLecturaPorPermiso(path.join(many, 'a', 'package.json'));
  let m;
  try { m = run(GATE, [many, 'T-1']); } finally { NA.devolver(path.join(many, 'a', 'package.json'), 0o644); }
  assert.match(m.out, /no pude leer .*a\/package\.json: no sé si ahí hay pruebas/);
  assert.equal(m.status, 0, m.out);
});

// 🔴 Falla con: la fila de un hermano que pierde su alcance vacío, o una lista que se queda en la primera.
test('T6 GateReads_TwoSiblings_TheSecondRedOneCounts — con dos hermanos corren los dos, y el rojo del segundo es el total', () => {
  const dir = fresh('hermanos-');
  repo({ 'package.json': pkg('node --test'), 'x.test.js': PASSES }, path.join(dir, 'Uno'));
  repo({ 'package.json': pkg('node --test'), 'y.test.js': FAILS }, path.join(dir, 'Dos'));
  const back = repo({ 'package.json': pkg('node --test'), 'b.test.js': PASSES, 's.md': story(['../Uno/x.test.js', '../Dos/y.test.js', 'b.test.js']),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - ../Uno\n    - ../Dos\n' }, path.join(dir, 'Back'));
  const r = run(GATE, [back, path.join(back, 's.md')]);
  assert.equal(r.status, 1, r.out);
  assert.deepStrictEqual(r.art.companions.map((c) => [path.basename(c.root), c.green]).sort(), [['Dos', false], ['Uno', true]]);
});
