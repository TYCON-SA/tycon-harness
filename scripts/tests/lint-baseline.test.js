'use strict';
/**
 * lint-baseline.test.js — el lint de corrección del arnés (ESLint), con su línea de base: frena sólo lo nuevo.
 *
 *   T1  Lint_NewUndefinedVariable_Red — una variable sin definir nueva da rojo con archivo, renglón y regla
 *   T2  Lint_NewMissingRequire_Red — un require literal a un archivo que no está, nuevo, da rojo
 *   T3  Lint_SuperLinearRegex_OnlyInBrakes — la regla de expresiones que pueden colgarse frena sólo en los frenos
 *   T4  Lint_FindingInBaseline_Green — lo que ya está en la línea de base no frena
 *   T5  Lint_OneMoreThanBaseline_Red — uno más que la línea de base frena y marca el del renglón nuevo
 *   T6  Lint_BaselineRaised_Shown — subir la línea de base pasa, y lo dice
 *   T7  Lint_UpdateRefusesIncrease — `update` no sube la línea de base sin --allow-increase
 *   T8  Lint_UpdateLowersAlways — `update` baja siempre y saca lo que queda en cero
 *   T9  Lint_StaleBaseline_Warns — una línea de base más alta que lo que hay avisa, con el comando
 *   T10 Lint_Scope_SkipsTestsFixturesVendor — pruebas, fixtures y vendor no son del alcance
 *   T11 Lint_WorkflowFile_OutOfScope — un `.workflow.js` (el cuerpo de un guion de Workflow) no es del alcance
 *   T12 Lint_RealTree_ConfigAndZeroUndef — la configuración del repo: sus reglas, y el árbol en verde contra su línea de base
 *   T13 Lint_LazyInstall_SharedFolder — sin herramientas, se instalan una vez en la carpeta compartida
 *   T14 Lint_InstallFails_PassesNotReviewed — sin npm, npm que falla o que pasa el tope: «no revisado», sale 3
 *   T15 Lint_Install_AtomicAndConcurrent — dos instalaciones a la vez no se pisan, y la temporal vieja de una matada se barre
 *   T16 Lint_ReadOnly_NoInstall — en sólo lectura no instala
 *   T18 PreCommit_Lint_InCI_Skips — en la CI el tramo del pre-commit no mira: lo mira el paso lint
 *   T19 Lint_ParseError_IsFinding — un archivo que no parsea es un hallazgo
 *   T20 Lint_ToolCrashOrBadBaseline_Exit3 — configuración rota, línea de base ausente o ilegible: sale 3
 *   T21 Lint_PackagingAndWorkflowShape — sin package.json en la raíz, node_modules ignorado, versiones exactas, --ignore-scripts
 *   T22 PreCommit_Lint_OnlyStagedScope — el tramo calla sin .js del alcance, mira lo stageado y respeta _checks_only
 *   T23 Lint_ConfigFromBase_PrCannotLoosenItself — con --config-from mandan las reglas de la base, no las del pedido
 *   T24 Lint_RenamedFile_KeepsItsBaseline — un archivo movido se lleva su entrada de la línea de base
 *   T25 Lint_InlineComments_DoNotSilence — un `eslint-disable` o un `global` dentro del archivo no apaga una regla
 *   T26 Lint_NodeTooOld_NotMeasured — un Node que ESLint no acepta es «no medido»
 *   T27 Lint_File_OneFileAgainstBaseline — `--file`: un archivo del árbol contra la línea de base, con la marca
 *   T28 Lint_File_NoTools_Exit4NoInstall — `--file` sin herramientas sale 4 y no instala
 *   T29 Lint_GuardLibs_InstalledNeighbors_OnlyThoseTwo — las dos vecinas instaladas de las copias del freno de producción
 *       se buscan en las compartidas, sólo desde su carpeta; otra carga sin archivo, o la misma desde otra carpeta, marca
 *   (T17 vive en public-ci.test.sh)
 *
 * 🔴 Falla con: un hallazgo nuevo que pasa, uno viejo que frena, una línea de base que sube sin decirlo, una instalación
 *    a medias que queda con el nombre final, o un «no pude mirar» que sale verde.
 * Las pruebas que necesitan ESLint lo toman de build/lint/node_modules o de la carpeta compartida de la máquina (sólo
 * lectura); sin ninguna de las dos, salen NO MEDIDO (saltadas, y la suite sale 77).
 * stable-data: repos de juguete con su propio git en el temporal; un npm de mentira; sin red.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'lint-baseline.js');
const CONFIG = path.join(ROOT, 'build', 'lint', 'rules.cjs');
const PKG = path.join(ROOT, 'build', 'lint', 'package.json');
const LOCK = path.join(ROOT, 'build', 'lint', 'package-lock.json');
const HOOK = path.join(ROOT, '.githooks', 'pre-commit-checks');
const lib = () => require(SCRIPT);
const WIN = process.platform === 'win32';
// lo que Windows necesita para lanzar cmd.exe y git con un ambiente armado a mano
const WIN_ENV = WIN ? Object.fromEntries(['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'windir'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) : {};
const linkDir = (src, dst) => fs.symlinkSync(src, dst, WIN ? 'junction' : 'dir');

let skipped = 0;
process.on('exit', (code) => { if (code === 0 && skipped) { console.log(`NO MEDIDO lint-baseline: ${skipped} caso(s) sin ESLint`); process.exitCode = 77; } });

// La carpeta compartida vive en la casa verdadera de la cuenta, no en la de prueba de la suite: se pide explícito.
const casaVerdadera = () => require(path.join(__dirname, '..', 'lib', 'lab-home.js')).casaDeLaCuenta();
// ESLint instalado: el del repo o el de la carpeta compartida de la máquina (sólo se lee).
function realTools() {
  try {
    const L = lib();
    return L.findTools({ root: ROOT, home: casaVerdadera() });
  } catch { return null; }
}
function needsEslint(t) {
  const dir = realTools();
  if (!dir) { skipped++; t.skip('NO MEDIDO: sin ESLint instalado (node scripts/ci/lint-baseline.js install)'); return null; }
  return dir;
}

const tmp = (t, p = 'lint-') => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// Un repo de juguete con la configuración y el paquete del repo de verdad, y una línea de base.
function toyRepo(t, { baseline = {}, files = {} } = {}) {
  const d = tmp(t);
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'build/lint/rules.cjs', fs.readFileSync(CONFIG, 'utf8'));
  put(d, 'build/lint/package.json', fs.readFileSync(PKG, 'utf8'));
  put(d, 'build/lint/package-lock.json', fs.readFileSync(LOCK, 'utf8'));
  put(d, 'build/lint/baseline.json', JSON.stringify({ version: 1, files: baseline }, null, 2) + '\n');
  for (const [rel, text] of Object.entries(files)) put(d, rel, text);
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'base');
  return d;
}
// Corre el guion con una casa de juguete; `tools` deja las herramientas en build/lint/node_modules como en la CI.
function run(args, { cwd, home, env = {}, tools } = {}) {
  if (tools && cwd && !fs.existsSync(path.join(cwd, 'build', 'lint', 'node_modules'))) {
    linkDir(tools, path.join(cwd, 'build', 'lint', 'node_modules'));
  }
  const h = home || fs.mkdtempSync(path.join(os.tmpdir(), 'lint-casa-'));
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd, encoding: 'utf8', timeout: 120000,
    env: { ...WIN_ENV, PATH: process.env.PATH, HOME: h, USERPROFILE: h, TMPDIR: os.tmpdir(), ...env },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const stage = (d, rel, text) => { put(d, rel, text); git(d, 'add', rel); };

test('@story-10.4 @ac-1 T1 Lint_NewUndefinedVariable_Red — una variable sin definir nueva da rojo con archivo, renglón y regla', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = () => fooNoDefinida;\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/nuevo\.js:2/);
  assert.match(r.out, /no-undef/);
});

test('@story-10.4 @ac-1 T2 Lint_NewMissingRequire_Red — un require literal a un archivo que no está da rojo', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = require('./no-existe.js');\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /n\/no-missing-require/);
});

test('@story-10.4 @ac-1 @ac-8 T3 Lint_SuperLinearRegex_OnlyInBrakes — la regla de expresiones frena sólo en los frenos', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  const src = "'use strict';\nmodule.exports = (s) => /^(a+)+$/.test(s);\n";
  stage(d, 'scripts/hooks/freno.js', src);
  stage(d, 'scripts/lib/otra.js', src);
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/hooks\/freno\.js:2.*regexp\/no-super-linear-backtracking/);
  assert.doesNotMatch(r.out, /scripts\/lib\/otra\.js/);
});

test('@story-10.4 @ac-2 T4 Lint_FindingInBaseline_Green — lo que ya está en la línea de base no frena', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/viejo.js': { 'no-undef': 1 } }, files: { 'scripts/lib/viejo.js': "'use strict';\nmodule.exports = () => fooViejo;\n" } });
  stage(d, 'scripts/lib/viejo.js', "'use strict';\n// otro renglón\nmodule.exports = () => fooViejo;\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
});

test('@story-10.4 @ac-3 T5 Lint_OneMoreThanBaseline_Red — uno más que la línea de base frena y marca el renglón nuevo', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/viejo.js': { 'no-undef': 1 } }, files: { 'scripts/lib/viejo.js': "'use strict';\nmodule.exports = () => fooViejo;\n" } });
  stage(d, 'scripts/lib/viejo.js', "'use strict';\nmodule.exports = () => fooViejo;\nmodule.exports.b = () => barNuevo;\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/viejo\.js:3.*no-undef.*renglón del cambio/);
  assert.match(r.out, /scripts\/lib\/viejo\.js:2/, 'lista también el que ya estaba');
});

test('@story-10.4 @ac-4 T6 Lint_BaselineRaised_Shown — subir la línea de base pasa, y lo dice', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = () => fooNoDefinida;\n");
  stage(d, 'build/lint/baseline.json', JSON.stringify({ version: 1, files: { 'scripts/lib/nuevo.js': { 'no-undef': 1 } } }, null, 2) + '\n');
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /la línea de base sube.*scripts\/lib\/nuevo\.js.*no-undef.*\+1/s);
});

test('@story-10.4 @ac-5 T7 Lint_UpdateRefusesIncrease — update no sube la línea de base sin --allow-increase', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, { files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = () => fooA;\n" } });
  const antes = fs.readFileSync(path.join(d, 'build/lint/baseline.json'), 'utf8');
  const r = run(['update', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/a\.js.*no-undef/);
  assert.equal(fs.readFileSync(path.join(d, 'build/lint/baseline.json'), 'utf8'), antes, 'no escribió');
  const r2 = run(['update', '--root', d, '--allow-increase'], { cwd: d, tools });
  assert.equal(r2.code, 0, r2.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'build/lint/baseline.json'), 'utf8')).files, { 'scripts/lib/a.js': { 'no-undef': 1 } });
});

test('@story-10.4 @ac-5 T8 Lint_UpdateLowersAlways — update baja siempre y saca lo que queda en cero', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, {
    baseline: { 'scripts/lib/a.js': { 'no-undef': 2 }, 'scripts/lib/b.js': { 'no-undef': 1 } },
    files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = () => fooA;\n", 'scripts/lib/b.js': "'use strict';\nmodule.exports = 1;\n" },
  });
  const r = run(['update', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'build/lint/baseline.json'), 'utf8')).files, { 'scripts/lib/a.js': { 'no-undef': 1 } });
});

test('@story-10.4 @ac-6 T9 Lint_StaleBaseline_Warns — una línea de base más alta que lo que hay avisa con el comando', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/a.js': { 'no-undef': 3 } }, files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = () => fooA;\n" } });
  const r = run(['check', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /scripts\/lib\/a\.js.*no-undef.*3.*1/);
  assert.match(r.out, /lint-baseline\.js update/);
});

test('@story-10.4 @ac-7 T10 Lint_Scope_SkipsTestsFixturesVendor — pruebas, fixtures y vendor no son del alcance', () => {
  const { inScope } = lib();
  for (const yes of ['scripts/lib/a.js', 'scripts/hooks/b.cjs', 'skills/tycon-pipeline/scripts/c.js', 'build/check.js', 'integrations/github/scripts/d.js']) {
    assert.equal(inScope(yes), true, yes);
  }
  for (const no of ['scripts/tests/a.js', 'scripts/lib/a.test.js', 'scripts/tests/fixtures/x/b.js', 'scripts/tools/office/vendor/ws/c.js', 'skills/otra/scripts/d.js', 'scripts/lib/a.mjs', 'guides/a.md', 'build/lint/node_modules/x/y.js', 'scripts/test/a.js', 'skills/tycon-pipeline/scripts/x.workflow.js']) {
    assert.equal(inScope(no), false, no);
  }
});

// un guion de la herramienta Workflow es el cuerpo de una función: `export` y `return` arriba. No es Node: no se mira
test('@story-10.4 @ac-7 T11 Lint_WorkflowFile_OutOfScope — un .workflow.js no es del alcance', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'skills/tycon-pipeline/scripts/x.workflow.js', "export const meta = { name: 'x' };\nreturn await agent(fooNoDefinida);\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /x\.workflow\.js/);
});

test('@story-10.4 @ac-8 @ac-9 T12 Lint_RealTree_ConfigAndZeroUndef — la configuración del repo y el árbol contra su línea de base', (t) => {
  const text = fs.readFileSync(CONFIG, 'utf8');
  const fake = { n: { rules: {} }, regexp: { rules: {} }, globals: { node: {}, browser: {} } };
  const cfg = require(CONFIG)(fake);
  const everywhere = cfg.find((c) => c.rules && c.rules['no-undef']);
  assert.deepEqual(Object.keys(everywhere.rules).sort(), ['n/no-missing-require', 'no-constant-condition', 'no-dupe-keys', 'no-empty', 'no-fallthrough', 'no-redeclare', 'no-undef', 'no-unreachable', 'no-unused-vars', 'valid-typeof']);
  const brakes = cfg.find((c) => c.rules && c.rules['regexp/no-super-linear-backtracking']);
  assert.deepEqual(brakes.files, ['scripts/hooks/**/*.js', 'scripts/production/**/*.js', 'skills/tycon-pipeline/scripts/hook-*.js', 'skills/tycon-pipeline/scripts/on-*.js']);
  assert.ok(!cfg.some((c) => c.rules && 'no-shadow' in c.rules), 'no-shadow no está');
  for (const rule of Object.keys(everywhere.rules)) {
    const i = text.indexOf(`'${rule}'`);
    assert.match(text.slice(text.lastIndexOf('\n', text.lastIndexOf('\n', i) - 1), i), /\/\/ /, `${rule} trae su motivo`);
  }
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'lint', 'baseline.json'), 'utf8')).files;
  for (const [file, rules] of Object.entries(base)) {
    assert.ok(!rules['no-undef'] && !rules['n/no-missing-require'], `${file}: no-undef y n/no-missing-require en cero`);
  }
  const tools = needsEslint(t); if (!tools) return;
  const r = run(['check', '--root', ROOT], { cwd: ROOT, home: casaVerdadera() });
  assert.equal(r.code, 0, r.out);
});

// Un npm de mentira: `npm ci` copia las herramientas de verdad si hay, o deja un eslint de juguete con la versión fija.
function fakeNpm(t, { mode = 'ok', sleepMs = 0 } = {}) {
  const bin = tmp(t, 'lint-npm-');
  const src = realTools() || '';
  const code = `const fs = require('fs'); const path = require('path');
const mode = ${JSON.stringify(mode)}; const src = ${JSON.stringify(src)};
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('11.0.0'); process.exit(0); }
fs.appendFileSync(path.join(__dirname, 'calls.log'), args.join(' ') + '\\n');
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
wait(${sleepMs});
const nm = path.join(process.cwd(), 'node_modules');
if (mode === 'fail') { fs.mkdirSync(path.join(nm, 'a-medias'), { recursive: true }); process.exit(1); }
if (src) fs.cpSync(src, nm, { recursive: true, dereference: true });
else {
  const v = require(path.join(process.cwd(), 'package.json')).dependencies.eslint;
  fs.mkdirSync(path.join(nm, 'eslint'), { recursive: true });
  fs.writeFileSync(path.join(nm, 'eslint', 'package.json'), JSON.stringify({ name: 'eslint', version: v }));
}
`;
  fs.writeFileSync(path.join(bin, 'npm.js'), code);
  // npm se llama por su .cmd en Windows (con el shell) y por un guion en los demás: los dos corren el mismo npm.js
  if (WIN) fs.writeFileSync(path.join(bin, 'npm.cmd'), `@"${process.execPath}" "${path.join(bin, 'npm.js')}" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'npm.js')}" "$@"\n`, { mode: 0o755 });
  return bin;
}
// un PATH sin npm: ni el que viene al lado de node ni el de una carpeta del sistema. En Windows, la carpeta de git (la
// de Git para Windows no trae npm, y un enlace a un .exe pide permisos); en los demás, una con enlaces a node y git
const GIT = spawnSync(WIN ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0] || '/usr/bin/git';
const bare = (t) => {
  if (WIN) return path.dirname(GIT);
  const b = tmp(t, 'lint-path-'); fs.symlinkSync(process.execPath, path.join(b, 'node')); fs.symlinkSync(GIT, path.join(b, 'git')); return b;
};

test('@story-10.4 @ac-10 @lint-install T13 Lint_LazyInstall_SharedFolder — sin herramientas se instalan una vez en la carpeta compartida', (t) => {
  const d = toyRepo(t);
  const home = tmp(t, 'lint-casa-');
  const bin = fakeNpm(t);
  const env = { PATH: `${bin}${path.delimiter}${bare(t)}` };
  const r = run(['install', '--root', d], { cwd: d, home, env });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /instal/i);
  const dir = lib().sharedToolsDir(home, fs.readFileSync(LOCK, 'utf8'));
  assert.ok(fs.existsSync(path.join(dir, 'node_modules', 'eslint', 'package.json')), dir);
  assert.match(fs.readFileSync(path.join(bin, 'calls.log'), 'utf8'), /^ci --ignore-scripts/m);
  const r2 = run(['install', '--root', d], { cwd: d, home, env });
  assert.equal(r2.code, 0, r2.out);
  assert.equal(fs.readFileSync(path.join(bin, 'calls.log'), 'utf8').trim().split('\n').length, 1, 'la segunda vez no instala');
});

test('@story-10.4 @ac-11 @lint-install T14 Lint_InstallFails_PassesNotReviewed — sin npm, npm que falla o que pasa el tope: no revisado, sale 3', (t) => {
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = 1;\n");
  const casos = [
    ['sin npm', `${bare(t)}`],
    ['npm que falla', `${fakeNpm(t, { mode: 'fail' })}${path.delimiter}${bare(t)}`],
    ['npm que pasa el tope', `${fakeNpm(t, { sleepMs: 3000 })}${path.delimiter}${bare(t)}`],
  ];
  for (const [caso, PATH] of casos) {
    const home = tmp(t, 'lint-casa-');
    const r = run(['check', '--staged', '--root', d, '--install-timeout-ms', '800'], { cwd: d, home, env: { PATH } });
    assert.equal(r.code, 3, `${caso}: ${r.out}`);
    assert.match(r.out, /no revisado/, caso);
    assert.match(r.out, /lint-baseline\.js install/, caso);
    const dir = lib().sharedToolsDir(home, fs.readFileSync(LOCK, 'utf8'));
    assert.ok(!fs.existsSync(dir), `${caso}: no quedó la carpeta final`);
    assert.deepEqual(fs.existsSync(path.dirname(dir)) ? fs.readdirSync(path.dirname(dir)) : [], [], `${caso}: no quedó nada a medias`);
  }
});

test('@story-10.4 @ac-12 @lint-install T15 Lint_Install_AtomicAndConcurrent — dos instalaciones a la vez, y lo que dejó una matada', async (t) => {
  const d = toyRepo(t);
  const home = tmp(t, 'lint-casa-');
  const bin = fakeNpm(t, { sleepMs: 300 });
  // lo que deja una instalación matada (no llega a su finally): una temporal vieja, que se barre, y una reciente, que
  // puede ser de otra copia de trabajo instalando ahora y no se toca
  const dir0 = lib().sharedToolsDir(home, fs.readFileSync(LOCK, 'utf8'));
  fs.mkdirSync(`${dir0}.tmp-111-aaaaaaaa/node_modules`, { recursive: true });
  const vieja = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(`${dir0}.tmp-111-aaaaaaaa`, vieja, vieja);
  const sweep = tmp(t, 'lint-barrer-');
  fs.mkdirSync(path.join(sweep, 'x.tmp-1-aaaaaaaa')); fs.utimesSync(path.join(sweep, 'x.tmp-1-aaaaaaaa'), vieja, vieja);
  fs.mkdirSync(path.join(sweep, 'x.tmp-2-bbbbbbbb'));
  lib().sweepStaleTemps(sweep);
  assert.deepEqual(fs.readdirSync(sweep), ['x.tmp-2-bbbbbbbb'], 'barre la vieja y deja la reciente');
  // con las variables de Windows, como run(): sin ellas no hay cmd.exe para el npm de mentira
  const env = { ...WIN_ENV, PATH: `${bin}${path.delimiter}${bare(t)}`, HOME: home, USERPROFILE: home, TMPDIR: os.tmpdir() };
  const uno = () => new Promise((res) => {
    const p = spawn(process.execPath, [SCRIPT, 'install', '--root', d], { cwd: d, env });
    let out = ''; p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { out += b; });
    p.on('close', (code) => res({ code, out }));
  });
  const [a, b] = await Promise.all([uno(), uno()]);
  assert.equal(a.code, 0, a.out); assert.equal(b.code, 0, b.out);
  const dir = lib().sharedToolsDir(home, fs.readFileSync(LOCK, 'utf8'));
  assert.ok(fs.existsSync(path.join(dir, 'node_modules', 'eslint', 'package.json')));
  assert.deepEqual(fs.readdirSync(path.dirname(dir)), [path.basename(dir)], 'no quedaron carpetas temporales');
});

test('@story-10.4 @ac-13 @lint-install T16 Lint_ReadOnly_NoInstall — en sólo lectura no instala', (t) => {
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = 1;\n");
  const home = tmp(t, 'lint-casa-');
  const bin = fakeNpm(t);
  const r = run(['check', '--staged', '--root', d, '--read-only'], { cwd: d, home, env: { PATH: `${bin}${path.delimiter}${bare(t)}` } });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /no revisado \(sólo lectura\)/);
  assert.ok(!fs.existsSync(path.join(bin, 'calls.log')), 'no llamó a npm');
});

// El tramo del lint del pre-commit de verdad, cortado hasta su `fi` de primer nivel, con lo que necesita de arriba.
function hookSection() {
  const text = fs.readFileSync(HOOK, 'utf8');
  const start = text.indexOf('# ── El lint de corrección');
  assert.ok(start >= 0, 'el pre-commit tiene el tramo del lint');
  const lines = text.slice(start).split('\n');
  const end = lines.findIndex((l) => l === 'fi');
  const fn = (name) => { const i = text.indexOf(`${name}() {`); return text.slice(i, text.indexOf('\n}\n', i) + 3); };
  return `${fn('solo_lectura')}\n_checks_wanted() { local _c; for _c in "$@"; do case "$_checks_only" in *" $_c "*) return 0 ;; esac; done; return 1; }\n${lines.slice(0, end + 1).join('\n')}\necho FIN-DEL-TRAMO\n`;
}
function runSection(t, d, { env = {}, checksOnly = '' } = {}) {
  const sh = path.join(tmp(t, 'lint-tramo-'), 'tramo.sh');
  fs.writeFileSync(sh, `set -uo pipefail\nREPO_ROOT=${JSON.stringify(d)}\nTCG=${JSON.stringify(ROOT)}\n_checks_only=${JSON.stringify(checksOnly)}\ncd "$REPO_ROOT"\nSTAGED_ACMR="$(git -c core.quotePath=false diff --cached --name-only --diff-filter=ACMR)"\n${hookSection()}`);
  const home = tmp(t, 'lint-casa-');
  const t0 = Date.now();
  const r = spawnSync('bash', [sh], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: os.tmpdir(), ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, ms: Date.now() - t0 };
}

// Cuántas veces ESLint solo puede tardar el tramo: arranca bash, git, el guion y ESLint una vez cada uno
const SECTION_OVER_ESLINT = 3;
/** Lo que tarda acá un Node que carga ESLint con las reglas del repo de juguete `d` y mira su archivo stageado. */
function bareEslintMs(d) {
  const code = `const { createRequire } = require('module'); const path = require('path');
const req = createRequire(path.join(process.cwd(), 'build', 'lint', 'package.json'));
const overrideConfig = require(path.join(process.cwd(), 'build', 'lint', 'rules.cjs'))({ n: req('eslint-plugin-n'), regexp: req('eslint-plugin-regexp'), globals: req('globals') });
new (req('eslint').ESLint)({ cwd: process.cwd(), overrideConfigFile: true, overrideConfig }).lintFiles(['scripts/lib/nuevo.js']).then((r) => { if (r.length !== 1 || !r[0].messages.length) process.exit(9); });`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['-e', code], { cwd: d, encoding: 'utf8' });
  const ms = Date.now() - t0;
  assert.equal(r.status, 0, `la vara no midió nada: ${r.stderr}`);
  return ms;
}

test('@story-10.4 @ac-16 T18 PreCommit_Lint_InCI_Skips — en la CI el tramo no mira: lo mira el paso lint', (t) => {
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = () => fooNoDefinida;\n");
  const r = runSection(t, d, { env: { GITHUB_ACTIONS: 'true' } });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /FIN-DEL-TRAMO/);
  assert.match(r.out, /en la CI lo mira el paso lint/);
});

test('@story-10.4 @ac-17 T19 Lint_ParseError_IsFinding — un archivo que no parsea es un hallazgo', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/roto.js', "'use strict';\nmodule.exports = (;\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/roto\.js:2.*parse/);
});

test('@story-10.4 @ac-18 T20 Lint_ToolCrashOrBadBaseline_Exit3 — configuración rota o línea de base ilegible: sale 3', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const casos = {
    'configuración rota': (d) => put(d, 'build/lint/rules.cjs', "module.exports = () => [{ rules: { 'regla-que-no-existe': 'error' } }];\n"),
    'sin línea de base': (d) => fs.rmSync(path.join(d, 'build/lint/baseline.json')),
    'línea de base ilegible': (d) => put(d, 'build/lint/baseline.json', '{ esto no es json'),
  };
  for (const [caso, romper] of Object.entries(casos)) {
    const d = toyRepo(t, { files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = 1;\n" } });
    romper(d);
    const r = run(['check', '--root', d], { cwd: d, tools });
    assert.equal(r.code, 3, `${caso}: ${r.out}`);
    assert.match(r.out, /no medido/, caso);
  }
});

test('@story-10.4 @ac-14 @ac-19 @ac-20 T21 Lint_PackagingAndWorkflowShape — sin package.json en la raíz, versiones exactas, --ignore-scripts', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'package.json')), 'la raíz del arnés no trae package.json');
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^build\/lint\/node_modules\/$/m);
  const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'));
  assert.equal(pkg.private, true);
  for (const [name, v] of Object.entries(pkg.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, `${name} con versión exacta`);
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, 'el lock es el del package.json');
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(wf, /npm ci --ignore-scripts --no-audit --no-fund --prefix build\/lint/);
  assert.match(fs.readFileSync(SCRIPT, 'utf8'), /'ci', '--ignore-scripts'/);
});

test('@story-10.4 @ac-15 T23 Lint_ConfigFromBase_PrCannotLoosenItself — con --config-from mandan las reglas de la base', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  const cfg = fs.readFileSync(path.join(d, 'build/lint/rules.cjs'), 'utf8');
  put(d, 'build/lint/rules.cjs', cfg.replace("'no-undef': 'error'", "'no-undef': 'off'"));
  put(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = () => fooNoDefinida;\n");
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'afloja y agrega');
  const suya = run(['check', '--root', d, '--base', 'HEAD~1'], { cwd: d, tools });
  assert.equal(suya.code, 0, `con sus reglas pasa: ${suya.out}`);
  const base = run(['check', '--root', d, '--base', 'HEAD~1', '--config-from', 'HEAD~1'], { cwd: d, tools });
  assert.equal(base.code, 1, base.out);
  assert.match(base.out, /scripts\/lib\/nuevo\.js:2.*no-undef.*renglón del cambio/);
  assert.match(base.out, /el cambio toca las reglas/);
});

test('@story-10.4 @ac-1 @ac-21 @ac-22 @ac-23 T22 PreCommit_Lint_OnlyStagedScope — calla sin .js, mira lo stageado, respeta _checks_only', (t) => {
  const d = toyRepo(t);
  stage(d, 'guides/a.md', '# nada\n');
  stage(d, 'scripts/tests/otra.test.js', 'module.exports = fooEnUnaPrueba;\n');
  stage(d, 'scripts/tests/fixtures/x/y.js', 'module.exports = fooEnUnFixture;\n');
  const calla = runSection(t, d);
  assert.equal(calla.code, 0, calla.out);
  assert.doesNotMatch(calla.out, /lint/i, 'sin .js del alcance (una guía, una prueba, un fixture) no dice nada');
  stage(d, 'scripts/lib/nuevo.js', "'use strict';\nmodule.exports = () => fooNoDefinida;\n");
  const otro = runSection(t, d, { checksOnly: ' scripts/ci/otro.js ' });
  assert.equal(otro.code, 0, otro.out);
  assert.doesNotMatch(otro.out, /lint/i, 'con _checks_only sin el guion, se saltea');
  const tools = needsEslint(t); if (!tools) return;
  linkDir(tools, path.join(d, 'build', 'lint', 'node_modules'));
  const mira = runSection(t, d);
  assert.equal(mira.code, 1, mira.out);
  assert.match(mira.out, /COMMIT RECHAZADO/);
  assert.match(mira.out, /scripts\/lib\/nuevo\.js:2.*no-undef/);
  // los 2 s son en la máquina de quien commitea. En una más lenta, o que corre otras suites a la vez, el tope sale de lo
  // que tarda ahí lo mínimo: un Node que carga ESLint y mira el mismo archivo, sin pasar por el tramo ni por su guion. Nunca
  // pasa de 6 s: reglas que vuelvan lento a ESLint también agrandan esa medida, y no tienen que esconderse en ella.
  // Cuenta el mejor de tres de cada uno, medidos de a pares: una carga pasajera de la máquina no es el tramo lento
  let ms = mira.ms; let vara = bareEslintMs(d);
  const tope = () => Math.min(6000, Math.max(2000, vara * SECTION_OVER_ESLINT));
  for (let i = 0; i < 2 && ms >= tope(); i++) { ms = Math.min(ms, runSection(t, d).ms); vara = Math.min(vara, bareEslintMs(d)); }
  t.diagnostic(`el tramo ${ms} ms, ESLint solo ${vara} ms, tope ${tope()} ms`);
  assert.ok(ms < tope(), `tardó ${ms} ms (el mejor de tres): el tramo con las herramientas instaladas tiene que tardar menos de ${tope()} ms (ESLint solo: ${vara} ms)`);
});

test('@story-10.4 @ac-3 T24 Lint_RenamedFile_KeepsItsBaseline — un archivo movido se lleva su entrada de la línea de base', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const src = "'use strict';\nmodule.exports = () => fooViejo;\n";
  const d = toyRepo(t, { baseline: { 'scripts/lib/viejo.js': { 'no-undef': 1 } }, files: { 'scripts/lib/viejo.js': src } });
  git(d, 'mv', 'scripts/lib/viejo.js', 'scripts/lib/nuevo-nombre.js');
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(lib().carryRenames({ 'a.js': { x: 1 } }, 'R100\0a.js\0b.js\0'), { 'a.js': { x: 1 }, 'b.js': { x: 1 } });
});

test('@story-10.4 @ac-9 T25 Lint_InlineComments_DoNotSilence — un comentario dentro del archivo no apaga una regla', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/a.js', "'use strict';\n/* eslint-disable */\nmodule.exports = () => fooA;\n");
  stage(d, 'scripts/lib/b.js', "'use strict';\n/* global fooB */\nmodule.exports = () => fooB;\n");
  const r = run(['check', '--staged', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/a\.js:3.*no-undef/);
  assert.match(r.out, /scripts\/lib\/b\.js:3.*no-undef/);
});

test('@story-10.4 @ac-18 T26 Lint_NodeTooOld_NotMeasured — un Node que ESLint no acepta es «no medido», con su versión', () => {
  const { nodeFitsEslint } = lib();
  for (const ok of ['20.19.0', '22.13.1', '24.0.0', '26.1.0']) assert.equal(nodeFitsEslint(ok), true, ok);
  for (const no of ['20.18.3', '21.7.0', '22.12.0', '23.11.0', '18.20.0']) assert.equal(nodeFitsEslint(no), false, no);
});

test('@story-10.5 @ac-4 T27 Lint_File_OneFileAgainstBaseline — un archivo del árbol: lo nuevo, con la marca; sin rastrear marca todo', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/a.js': { 'no-undef': 1 } }, files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = () => fooA;\n" } });
  put(d, 'scripts/lib/a.js', "'use strict';\nmodule.exports = () => fooA;\nmodule.exports.b = () => fooB;\n");
  // otro archivo con hallazgos que no se mira: sólo el pedido
  put(d, 'scripts/lib/otro.js', "'use strict';\nmodule.exports = () => fooOtro;\n");
  const r = run(['check', '--file', 'scripts/lib/a.js', '--root', d], { cwd: d, tools });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/a\.js · no-undef: 2 \(la línea de base tiene 1\)/);
  assert.match(r.out, /a\.js:3:\d+ +no-undef .*← renglón del cambio/);
  assert.doesNotMatch(r.out, /a\.js:2:\d+ +no-undef .*← renglón del cambio/);
  assert.doesNotMatch(r.out, /otro\.js/);
  const nuevo = run(['check', '--file', 'scripts/lib/otro.js', '--root', d], { cwd: d, tools });
  assert.equal(nuevo.code, 1, nuevo.out);
  assert.match(nuevo.out, /otro\.js:2:\d+ +no-undef .*← renglón del cambio/, 'sin rastrear: todos sus renglones cuentan como cambiados');
  // lo que la línea de base tiene de más no se dice acá: es del commit
  put(d, 'scripts/lib/a.js', "'use strict';\nmodule.exports = 1;\n");
  const limpio = run(['check', '--file', 'scripts/lib/a.js', '--root', d], { cwd: d, tools });
  assert.equal(limpio.code, 0, limpio.out);
  assert.doesNotMatch(limpio.out, /más alta/);
  // fuera del alcance: no mira nada
  assert.equal(run(['check', '--file', 'scripts/tests/x.test.js', '--root', d], { cwd: d, tools }).code, 0);
  // un archivo movido desde el último commit se lleva su entrada: lo viejo no sale como nuevo
  put(d, 'scripts/lib/a.js', "'use strict';\nmodule.exports = () => fooA;\n");
  git(d, 'mv', 'scripts/lib/a.js', 'scripts/lib/movido.js');
  const movido = run(['check', '--file', 'scripts/lib/movido.js', '--root', d], { cwd: d, tools });
  assert.equal(movido.code, 0, movido.out);
});

test('@story-10.5 @ac-10 T28 Lint_File_NoTools_Exit4NoInstall — sin herramientas sale 4 y no llama a npm', (t) => {
  const d = toyRepo(t, { files: { 'scripts/lib/a.js': "'use strict';\nmodule.exports = 1;\n" } });
  const bin = tmp(t, 'lint-npm-');
  const marca = path.join(bin, 'llamado');
  fs.writeFileSync(path.join(bin, WIN ? 'npm.cmd' : 'npm'), WIN ? `@echo llamado>> "${marca}"\r\n` : `#!/bin/sh\necho llamado >> "${marca}"\n`, { mode: 0o755 });
  const r = run(['check', '--file', 'scripts/lib/a.js', '--root', d], { cwd: d, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, lib().NO_TOOLS, r.out);
  assert.match(r.out, /no medido/);
  assert.equal(fs.existsSync(marca), false, 'no instaló');
  // --file no va con --staged ni con otro comando
  assert.equal(run(['check', '--staged', '--file', 'scripts/lib/a.js', '--root', d], { cwd: d }).code, 2);
  assert.equal(run(['update', '--file', 'scripts/lib/a.js', '--root', d], { cwd: d }).code, 2);
});

test('@ficha-T-2105 T29 Lint_GuardLibs_InstalledNeighbors_OnlyThatOne — la vecina instalada de las copias del freno no marca; lo demás sí', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const shared = "'use strict';\nmodule.exports = {};\n";
  const d = toyRepo(t, { files: { 'scripts/lib/skills-dir.js': shared } });
  const copies = 'scripts/production/guard-libs/lib';
  // en la carpeta de las copias la vecina no está: sólo la compartida de scripts/lib
  put(d, `${copies}/repos-root.js`, "'use strict';\nconst a = require('./skills-dir.js');\nconst b = require('./no-existe.js');\nmodule.exports = { a, b };\n");
  put(d, `${copies}/tycon-config.js`, "'use strict';\nmodule.exports = require('./skills-dir.js');\n");
  // las mismas cargas desde otra carpeta
  put(d, 'scripts/production/otra/copia.js', "'use strict';\nconst a = require('./skills-dir.js');\nmodule.exports = { a, b: require('./skills-dir.js') };\n");
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'copias');
  assert.equal(fs.existsSync(path.join(d, copies, 'skills-dir.js')), false);
  // el camino de la CI: las reglas de la base, leídas desde una carpeta temporal
  const home = tmp(t, 'lint-casa-');
  const lintCi = () => run(['check', '--root', d, '--base', 'HEAD~1', '--config-from', 'HEAD~1', '--ci'], { cwd: d, home, tools });
  const missing = (out) => out.split(/\r?\n/).filter((l) => /n\/no-missing-require/.test(l) && /:\d+:\d+/.test(l)).map((l) => l.trim().split(/\s+/)[0].replace(/:\d+$/, '')).sort();
  const r = lintCi();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(missing(r.out), [`${copies}/repos-root.js:3`, 'scripts/production/otra/copia.js:2', 'scripts/production/otra/copia.js:3'], r.out);
  assert.doesNotMatch(r.out, /el cambio toca las reglas/, 'las reglas de la base son las mismas');
  // sin la compartida, la carga de la copia vuelve a marcar
  fs.rmSync(path.join(d, 'scripts/lib/skills-dir.js'));
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'sin la compartida');
  const sin = lintCi();
  assert.equal(sin.code, 1, sin.out);
  assert.ok(missing(sin.out).includes(`${copies}/tycon-config.js:2`), sin.out);
});
