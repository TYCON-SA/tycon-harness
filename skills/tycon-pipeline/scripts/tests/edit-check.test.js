'use strict';
/**
 * edit-check.test.js — el chequeo de después de cada edición: dice a la sesión, en el mismo turno, si lo editado no carga
 * o suma un hallazgo de lint, y calla si está bien.
 *
 *   T1  EditCheck_BrokenJs_ReportsFileAndLine
 *   T2  EditCheck_RawU2028InRegex_Reports
 *   T3  EditCheck_BrokenSh_ReportsBashN
 *   T4  EditCheck_CleanFile_Silent
 *   T5  EditCheck_NewLintFinding_Reports
 *   T6  EditCheck_BaselineFinding_Silent
 *   T7  EditCheck_CoveringTests_Line
 *   T8  EditCheck_Audience_SessionOnly
 *   T9  EditCheck_NotHarnessRepo_DoesNotRun
 *   T10 EditCheck_OutOfScope_DoesNotRun
 *   T11 EditCheck_OwnFailure_OpenAndLogged
 *   T12 EditCheck_LintNotMeasured_NoInstall
 *   T13 Dispatch_PostEdit_OrderKept
 *
 * 🔴 Falla con: un error de sintaxis que no llega a la sesión, un aviso cuando todo está bien, un aviso a la pantalla de
 *    la persona, una instalación del lint desde una edición, o una falla propia que no queda anotada.
 * Las pruebas del lint toman ESLint de la carpeta compartida de la máquina (sólo lectura); sin él salen NO MEDIDO.
 * stable-data: repos de juguete con su propio git en el temporal; un npm de mentira; sin red.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ROOT = path.join(SCRIPTS, '..', '..', '..');
const EC = require(path.join(SCRIPTS, 'lib', 'edit-check.js'));
const LINT = path.join(ROOT, 'scripts', 'ci', 'lint-baseline.js');
const { casaDePrueba, casaDeLaCuenta } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const WIN = process.platform === 'win32';

let skipped = 0;
process.on('exit', (code) => { if (code === 0 && skipped) { console.log(`NO MEDIDO edit-check: ${skipped} caso(s) sin ESLint`); process.exitCode = 77; } });

function realTools() {
  // el ESLint compartido vive en la casa verdadera de la cuenta, no en la de prueba de la suite: se pide explícito
  try { return require(LINT).findTools({ root: ROOT, home: casaDeLaCuenta() }); } catch { return null; }
}
function needsEslint(t) {
  const dir = realTools();
  if (!dir) { skipped++; t.skip('NO MEDIDO: sin ESLint instalado (node scripts/ci/lint-baseline.js install)'); return null; }
  return dir;
}

function house(t) {
  const c = casaDePrueba('edit-check');
  t.after(c.limpiar);
  return c;
}
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
function git(dir, env, ...a) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
/** Un repo de juguete en la casa de prueba, con `files` commiteados. */
function toyRepo(c, files = {}) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(c.repos, 'repo-')));
  git(d, c.env, 'init', '-q', '-b', 'main');
  put(d, 'README.md', 'x\n');
  for (const [rel, text] of Object.entries(files)) put(d, rel, text);
  git(d, c.env, 'add', '-A');
  git(d, c.env, 'commit', '-q', '-m', 'base');
  return d;
}
const edit = (file) => ({ tool_name: 'Edit', tool_input: { file_path: file } });
const deps = (c, extra = {}) => ({ isHarnessRepo: () => true, home: c.home, env: c.env, ...extra });
const errorsLog = (c) => {
  const p = path.join(require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(c.home), 'hook-errors.log');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};
/** Un repo con el lint del arnés: sus reglas, su paquete y una línea de base; `tools` enlaza las herramientas. */
function lintRepo(c, { baseline = {}, files = {}, tools = null, baselineText = null } = {}) {
  const lintFiles = {
    'build/lint/rules.cjs': fs.readFileSync(path.join(ROOT, 'build', 'lint', 'rules.cjs'), 'utf8'),
    'build/lint/package.json': fs.readFileSync(path.join(ROOT, 'build', 'lint', 'package.json'), 'utf8'),
    'build/lint/package-lock.json': fs.readFileSync(path.join(ROOT, 'build', 'lint', 'package-lock.json'), 'utf8'),
    'build/lint/baseline.json': baselineText !== null ? baselineText : `${JSON.stringify({ version: 1, files: baseline }, null, 2)}\n`,
  };
  const d = toyRepo(c, { ...lintFiles, ...files });
  if (tools) fs.symlinkSync(tools, path.join(d, 'build', 'lint', 'node_modules'), WIN ? 'junction' : 'dir');
  return d;
}
const lintDeps = (c, extra = {}) => deps(c, { lintScript: () => LINT, ...extra });

test('@story-10.5 @ac-1 T1 EditCheck_BrokenJs_ReportsFileAndLine — un .js del alcance con un paréntesis sin cerrar', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/tools/a.js': "'use strict';\nconst x = 1;\nconsole.log((x);\n" });
  const r = EC.check(edit(path.join(d, 'scripts/tools/a.js')), deps(c));
  assert.ok(r && r.reminder, 'avisa');
  assert.match(r.reminder, /scripts\/tools\/a\.js no carga \(node --check\)/);
  assert.match(r.reminder, /a\.js:3/, 'trae el renglón');
  assert.match(r.reminder, /SyntaxError/);
});

test('@story-10.5 @ac-1 T2 EditCheck_RawU2028InRegex_Reports — un U+2028 crudo dentro de una expresión regular', (t) => {
  const c = house(t);
  const sep = String.fromCharCode(0x2028);
  const d = toyRepo(c, { 'scripts/lib/b.js': `'use strict';\nconst ok = 1;\nconst re = /a${sep}b/;\nmodule.exports = { re, ok };\n` });
  const r = EC.check(edit(path.join(d, 'scripts/lib/b.js')), deps(c));
  assert.ok(r && r.reminder, 'avisa');
  assert.match(r.reminder, /Invalid regular expression/);
  assert.match(r.reminder, /b\.js:3/);
});

test('@story-10.5 @ac-2 T3 EditCheck_BrokenSh_ReportsBashN — un .sh con un if sin fi', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/ci/c.sh': '#!/usr/bin/env bash\nif true; then\n  echo hola\n' });
  const r = EC.check(edit(path.join(d, 'scripts/ci/c.sh')), deps(c));
  assert.ok(r && r.reminder, 'avisa');
  assert.match(r.reminder, /scripts\/ci\/c\.sh no carga \(bash -n\)/);
  assert.match(r.reminder, /c\.sh: line \d+|c\.sh: línea \d+|syntax error/);
});

test('@story-10.5 @ac-3 T4 EditCheck_CleanFile_Silent — un .js y un .sh sanos', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/tools/ok.js': "'use strict';\nmodule.exports = 1;\n", 'scripts/ci/ok.sh': '#!/usr/bin/env bash\necho hola\n' });
  assert.equal(EC.check(edit(path.join(d, 'scripts/tools/ok.js')), deps(c)), null);
  assert.equal(EC.check(edit(path.join(d, 'scripts/ci/ok.sh')), deps(c)), null);
  assert.equal(errorsLog(c), '', 'sin el lint en el repo, calla y no anota nada');
});

test('@story-10.5 @ac-4 T5 EditCheck_NewLintFinding_Reports — uno más que la línea de base, con la marca y en menos de 2 s', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const c = house(t);
  const d = lintRepo(c, {
    tools,
    baseline: { 'scripts/tools/u.js': { 'no-undef': 1 } },
    files: { 'scripts/tools/u.js': "'use strict';\nmodule.exports = () => fantasma;\n" },
  });
  put(d, 'scripts/tools/u.js', "'use strict';\nmodule.exports = () => fantasma;\nmodule.exports.otro = () => espectro;\n");
  const t0 = performance.now();
  const r = EC.check(edit(path.join(d, 'scripts/tools/u.js')), lintDeps(c));
  const ms = performance.now() - t0;
  assert.ok(r && r.reminder, 'avisa');
  assert.match(r.reminder, /no-undef: 2 \(la línea de base tiene 1\)/);
  assert.match(r.reminder, /u\.js:2:\d+ +no-undef/);
  assert.match(r.reminder, /u\.js:3:\d+ +no-undef .*← renglón del cambio/);
  assert.doesNotMatch(r.reminder, /u\.js:2:\d+ +no-undef .*← renglón del cambio/);
  // en Windows cada proceso que arranca (el lint, node) lo revisa el antivirus: el mismo trabajo tarda más, con el
  // doble de tope
  const tope = WIN ? 4000 : 2000;
  assert.ok(ms < tope, `tardó ${Math.round(ms)} ms (tope ${tope})`);
});

test('@story-10.5 @ac-3 @ac-4 T6 EditCheck_BaselineFinding_Silent — un hallazgo que la línea de base ya tiene', (t) => {
  const tools = needsEslint(t); if (!tools) return;
  const c = house(t);
  const d = lintRepo(c, {
    tools,
    baseline: { 'scripts/tools/u.js': { 'no-undef': 1 } },
    files: { 'scripts/tools/u.js': "'use strict';\nmodule.exports = () => fantasma;\n" },
  });
  put(d, 'scripts/tools/u.js', "'use strict';\n// un comentario nuevo\nmodule.exports = () => fantasma;\n");
  assert.equal(EC.check(edit(path.join(d, 'scripts/tools/u.js')), lintDeps(c)), null);
  assert.equal(errorsLog(c), '');
});

test('@story-10.5 @ac-5 T7 EditCheck_CoveringTests_Line — siete pruebas, dos y ninguna', (t) => {
  const c = house(t);
  const files = {};
  for (let i = 1; i <= 7; i++) files[`scripts/tests/siete-${i}.test.js`] = "require('../lib/muchas.js');\n";
  files['skills/tycon-pipeline/scripts/tests/dos-1.test.js'] = "require('../../../../scripts/lib/pocas.js');\n";
  files['scripts/tests/dos-2.test.sh'] = 'node scripts/lib/pocas.js\n';
  const d = toyRepo(c, files);
  const opts = { cwd: d, env: c.env, deadline: performance.now() + 3000, now: () => performance.now() };
  const siete = EC.coveringTestsLine(d, 'scripts/lib/muchas.js', opts);
  assert.match(siete, /muchas\.js: (scripts\/tests\/siete-\d\.test\.js, ){4}scripts\/tests\/siete-\d\.test\.js y 2 más\.$/);
  const dos = EC.coveringTestsLine(d, 'scripts/lib/pocas.js', opts);
  assert.equal(dos, 'Pruebas que nombran pocas.js: scripts/tests/dos-2.test.sh, skills/tycon-pipeline/scripts/tests/dos-1.test.js.');
  assert.equal(EC.coveringTestsLine(d, 'scripts/lib/sola.js', opts), 'Pruebas que nombran sola.js: ninguna prueba lo nombra.');
  // y en el aviso de un error, la línea va al final
  put(d, 'scripts/lib/muchas.js', 'const = 1;\n');
  const r = EC.check(edit(path.join(d, 'scripts/lib/muchas.js')), deps(c));
  assert.match(r.reminder, /\nPruebas que nombran muchas\.js: .* y 2 más\.$/);
});

test('@story-10.5 @ac-6 T8 EditCheck_Audience_SessionOnly — el aviso va sólo a la sesión', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/tools/a.js': 'const = 1;\n' });
  const r = EC.check(edit(path.join(d, 'scripts/tools/a.js')), deps(c));
  assert.ok(r.reminder);
  assert.equal(r.systemMessage, undefined);
  assert.deepEqual(Object.keys(r), ['reminder']);
});

test('@story-10.5 @ac-7 T9 EditCheck_NotHarnessRepo_DoesNotRun — un .js roto en un repo que no es del arnés', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/tools/a.js': 'const = 1;\n' });
  let preguntado = null;
  const r = EC.check(edit(path.join(d, 'scripts/tools/a.js')), deps(c, {
    isHarnessRepo: (p) => { preguntado = p; return false; },
    node: path.join(c.dir, 'no-existe', 'node'),
  }));
  assert.equal(r, null);
  assert.equal(preguntado, path.join(d, 'scripts/tools/a.js'), 'le pregunta al criterio del arnés por el archivo');
  assert.equal(errorsLog(c), '', 'no corrió: el node que no existe no se intentó');
});

test('@story-10.5 @ac-2 @ac-8 T10 EditCheck_OutOfScope_DoesNotRun — guías, json, pruebas, fixtures, workflow y .sh fuera de las carpetas', (t) => {
  const c = house(t);
  const rotos = {
    'guides/a.md': 'const = 1;\n',
    'scripts/lib/a.json': '{',
    'scripts/lib/a.test.js': 'const = 1;\n',
    'scripts/ci/a.test.sh': 'if true; then\n',
    'scripts/tests/fixtures/a.js': 'const = 1;\n',
    'scripts/lib/fixtures/b.sh': 'if true; then\n',
    'scripts/vendor/c.js': 'const = 1;\n',
    'scripts/tools/d.workflow.js': 'const = 1;\n',
    'docs/e.sh': 'if true; then\n',
    'otra/f.js': 'const = 1;\n',
  };
  const d = toyRepo(c, rotos);
  for (const rel of Object.keys(rotos)) {
    assert.equal(EC.check(edit(path.join(d, rel)), deps(c, { node: path.join(c.dir, 'no'), bash: path.join(c.dir, 'no') })), null, rel);
  }
  assert.equal(errorsLog(c), '', 'ni intentó correr la sintaxis');
  for (const rel of Object.keys(rotos)) assert.equal(EC.kindOf(rel), null, rel);
  assert.equal(EC.kindOf('scripts/lib/a.js'), 'js');
  assert.equal(EC.kindOf('integrations/x/y.cjs'), 'js');
  assert.equal(EC.kindOf('build/z.sh'), 'sh');
});

test('@story-10.5 @ac-9 @ac-11 T11 EditCheck_OwnFailure_OpenAndLogged — node que no arranca y un tope vencido', (t) => {
  const c = house(t);
  const d = toyRepo(c, { 'scripts/tools/a.js': 'const = 1;\n' });
  const file = path.join(d, 'scripts/tools/a.js');
  // node que no arranca: no tira y queda anotado
  assert.equal(EC.check(edit(file), deps(c, { node: path.join(c.dir, 'no-existe', 'node') })), null);
  assert.match(errorsLog(c), /dispatch handler "edit-check" FAILED OPEN: scripts\/tools\/a\.js: node --check no arrancó/);
  // el tope vencido: un reloj que salta el tope después de buscar la raíz (1: el tope, 2: la raíz, 3: la sintaxis)
  let llamadas = 0;
  const reloj = () => (llamadas++ < 2 ? 0 : 10000);
  assert.equal(EC.check(edit(file), deps(c, { now: reloj })), null);
  assert.match(errorsLog(c), /edit-check" FAILED OPEN: scripts\/tools\/a\.js: pasó el tope de 3 s/);
  // un archivo que no se lee
  assert.equal(EC.check(edit(path.join(d, 'scripts/tools/borrado.js')), deps(c)), null);
  assert.match(errorsLog(c), /edit-check" FAILED OPEN: no pude leer .*borrado\.js/);
  // y por el despachador: una entrada `open`, que si tirara se anota y la cadena sigue
  const { CHAINS } = require(path.join(SCRIPTS, 'dispatch.js'));
  assert.equal(CHAINS['post-edit'].find((h) => h.name === 'edit-check').failMode, 'open');
});

test('@story-10.5 @ac-10 T12 EditCheck_LintNotMeasured_NoInstall — sin herramientas no instala ni habla; línea de base ilegible se anota', (t) => {
  const c = house(t);
  // un npm de mentira que anota si lo llaman
  const bin = path.join(c.dir, 'bin');
  const marca = path.join(c.dir, 'npm-llamado');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho llamado >> "${marca}"\nexit 0\n`, { mode: 0o755 });
  const env = { ...c.env, PATH: `${bin}${path.delimiter}${c.env.PATH || ''}` };
  const d = lintRepo(c, { files: { 'scripts/tools/u.js': "'use strict';\nmodule.exports = () => fantasma;\n" } });
  put(d, 'scripts/tools/u.js', "'use strict';\nmodule.exports = () => fantasma + espectro;\n");
  assert.equal(EC.check(edit(path.join(d, 'scripts/tools/u.js')), lintDeps(c, { env })), null, 'sin herramientas calla');
  assert.equal(fs.existsSync(marca), false, 'no llamó a npm');
  assert.equal(errorsLog(c), '', 'sin herramientas no es una falla');
  // la sintaxis se mira igual
  put(d, 'scripts/tools/u.js', 'const = 1;\n');
  const roto = EC.check(edit(path.join(d, 'scripts/tools/u.js')), lintDeps(c, { env }));
  assert.match(roto.reminder, /no carga \(node --check\)/);
  assert.equal(fs.existsSync(marca), false);

  // línea de base ilegible: una línea en el registro y nunca «sin hallazgos»
  const tools = needsEslint(t); if (!tools) return;
  const e = lintRepo(c, { tools, baselineText: '{ no es json', files: { 'scripts/tools/v.js': "'use strict';\nmodule.exports = 1;\n" } });
  put(e, 'scripts/tools/v.js', "'use strict';\nmodule.exports = 2;\n");
  const r = EC.check(edit(path.join(e, 'scripts/tools/v.js')), lintDeps(c, { env }));
  assert.equal(r, null);
  assert.match(errorsLog(c), /edit-check" FAILED OPEN: scripts\/tools\/v\.js: el lint no midió \(exit 3\)/);
  assert.doesNotMatch(errorsLog(c), /sin hallazgos/);
});

test('@story-10.5 @ac-12 T13 Dispatch_PostEdit_OrderKept — después de on-edit y antes de on-config-lint, open', () => {
  const { CHAINS } = require(path.join(SCRIPTS, 'dispatch.js'));
  const names = CHAINS['post-edit'].map((h) => h.name);
  const i = names.indexOf('edit-check');
  assert.ok(i > 0, 'está en la cadena');
  assert.equal(names[i - 1], 'on-edit');
  assert.equal(names[i + 1], 'on-config-lint');
  const h = CHAINS['post-edit'][i];
  assert.equal(h.failMode, 'open');
  assert.equal(h.effect, 'warns');
  assert.equal(path.basename(h.path), 'edit-check.js');
  // los demás, en el mismo orden que antes
  assert.deepEqual(names.filter((n) => n !== 'edit-check').slice(0, 4), ['on-edit', 'on-config-lint', 'on-publish-write', 'on-deprecated-edit']);
});
