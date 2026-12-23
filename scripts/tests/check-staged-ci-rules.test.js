#!/usr/bin/env node
'use strict';
// check-staged-ci-rules.test.js — el freno de antes del commit que mira las tres reglas de la CI pública sobre lo que el
// commit trae (scripts/ci/check-staged-ci-rules.js).
// stable-data: los textos de laboratorio nombran las formas a propósito; los commits de la prueba fijan sus fechas y apagan el mantenimiento.
// casa-de-prueba: los textos de laboratorio cambian HOME a propósito; la prueba no arma ninguna casa.
// puerto-fijo: los textos de laboratorio abren un puerto fijo a propósito; la prueba no abre ninguno.
// tmp-de-la-maquina: los textos de laboratorio usan /tmp a propósito; la prueba escribe sólo en carpetas de mkdtemp.
// reloj: los textos de laboratorio miden el reloj a propósito; la prueba no mide ninguna duración.
//
// Lo que no se puede perder:
//   · cada regla frena con archivo, línea y arreglo, y no frena lo que no es el caso;
//   · mira el ÍNDICE, no el disco: lo que se arregló sin `git add` sigue frenando;
//   · una prueba de la lista de las que ya existían pasa, y si ya cumple pide salir de la lista;
//   · el conteo del catálogo corre sólo si el commit toca agents/ o el catálogo, y sobre el catálogo del índice;
//   · «no pude mirar» sale 2, nunca 0;
//   · la prueba y el freno usan el mismo módulo (no hay una segunda copia de cada regla), y el hook lo llama.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { gitQuotedName } = require('./lib/disk-names.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const FRENO = path.join(RAIZ, 'scripts', 'ci', 'check-staged-ci-rules.js');
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};
delete ENV.GIT_DIR; delete ENV.GIT_INDEX_FILE; delete ENV.GIT_WORK_TREE;

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
const LABS = [];
test.after(() => { for (const d of LABS) fs.rmSync(d, { recursive: true, force: true }); });
function tmpdir(prefix) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); LABS.push(d); return d; }
function lab() {
  const dir = tmpdir('staged-ci-rules-');
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
  return dir;
}
function put(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
function stage(dir, rel, text) { put(dir, rel, text); git(dir, 'add', '--', rel); }
function run(dir) {
  const r = spawnSync(process.execPath, [FRENO, '--repo', dir], { env: ENV, encoding: 'utf8' });
  return { rc: r.status, out: `${r.stdout}${r.stderr}` };
}

const MALO_SH = '#!/usr/bin/env bash\nset -uo pipefail\necho "$S" | grep -q x && echo si\n';
const COMMIT_SIN_FECHAS = '#!/usr/bin/env bash\nset -u\ngit -C "$R" commit -q -m x\n';
const RELOJ_JS = "'use strict';\nconst x = 1;\nconst t = Date.now();\n";

test('StagedCiRules_NothingRelevant_SilentZero — un commit sin guiones, pruebas ni catálogo no dice nada', () => {
  const d = lab();
  stage(d, 'guides/una.md', 'texto con | grep -q y Date.now()\n');
  stage(d, 'otro/x.sh', MALO_SH);
  const r = run(d);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(r.out, '');
});

test('StagedCiRules_GrepQPipefail_RedWithFileLineAndFix', () => {
  const d = lab();
  stage(d, 'scripts/tools/x.sh', MALO_SH);
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /scripts\/tools\/x\.sh:3 — tubería a `grep -q` con pipefail/);
  assert.match(r.out, /Arreglo: cambiala a `\| grep … >\/dev\/null`/);
  const sinPipefail = lab();
  stage(sinPipefail, 'scripts/tools/y.sh', '#!/usr/bin/env bash\necho "$S" | grep -q x\n');
  assert.strictEqual(run(sinPipefail).rc, 0, 'sin pipefail no es el caso');
});

test('StagedCiRules_OddPathNames — una ruta con comillas o espacios no se saltea', () => {
  const d = lab();
  const nombre = gitQuotedName(gitQuotedName('con ', 'comillas'), ' y espacio.sh');
  stage(d, `scripts/tools/${nombre}`, MALO_SH);
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.ok(r.out.includes(`${nombre}:3`), r.out);
});

test('StagedCiRules_ReadsTheIndexNotTheDisk — arreglado en el disco sin git add sigue frenando', () => {
  const d = lab();
  stage(d, 'skills/s/x.sh', MALO_SH);
  put(d, 'skills/s/x.sh', '#!/usr/bin/env bash\nset -uo pipefail\necho "$S" | grep x >/dev/null\n');
  assert.strictEqual(run(d).rc, 1);
  git(d, 'add', '--', 'skills/s/x.sh');
  assert.strictEqual(run(d).rc, 0);
});

test('StagedCiRules_StableData_CommitsAndClock', () => {
  const d = lab();
  stage(d, 'scripts/tests/a.test.sh', COMMIT_SIN_FECHAS);
  stage(d, 'skills/s/tests/b.test.js', RELOJ_JS);
  stage(d, 'scripts/lib/no-es-prueba.js', RELOJ_JS);
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /scripts\/tests\/a\.test\.sh:3 — crea commits sin GIT_AUTHOR_DATE, GIT_COMMITTER_DATE, el mantenimiento automático de git apagado/);
  assert.match(r.out, /skills\/s\/tests\/b\.test\.js:3 — lee el reloj sin inyectar la fecha\. Arreglo: inyectá la fecha/);
  assert.doesNotMatch(r.out, /no-es-prueba/, 'fuera de una carpeta tests no es una prueba');

  const bien = lab();
  stage(bien, 'scripts/tests/a.test.sh', 'export GIT_AUTHOR_DATE=1 GIT_COMMITTER_DATE=1\ngit -c maintenance.auto=false -C "$R" commit -q -m x\n');
  stage(bien, 'scripts/tests/b.test.js', `// stable-data: mide cuánto tarda\n${RELOJ_JS}`);
  stage(bien, 'scripts/tests/c.test.js', `const env = { TYCON_TODAY: '2026-10-15' };\n${RELOJ_JS}`);
  const rb = run(bien);
  assert.strictEqual(rb.rc, 0, rb.out);
});

test('StagedCiRules_StableData_Baseline — la de la lista pasa; si ya cumple, pide salir', () => {
  const d = lab();
  stage(d, 'scripts/tests/fixtures/stable-test-data-baseline.json', JSON.stringify({ commits: ['scripts/tests/vieja.test.sh', 'scripts/tests/ya-cumple.test.sh'], reloj: [] }));
  stage(d, 'scripts/tests/vieja.test.sh', COMMIT_SIN_FECHAS);
  assert.strictEqual(run(d).rc, 0, 'la de la lista pasa, como en la prueba');
  stage(d, 'scripts/tests/ya-cumple.test.sh', '# nada que commitear\necho hola\n');
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /scripts\/tests\/ya-cumple\.test\.sh — ya cumple la regla de los commits y sigue en scripts\/tests\/fixtures\/stable-test-data-baseline\.json/);
  // borrada y todavía en la lista
  stage(d, 'scripts/tests/fixtures/stable-test-data-baseline.json', JSON.stringify({ commits: ['scripts/tests/vieja.test.sh'], reloj: [] }));
  git(d, 'rm', '-q', '--cached', '--', 'scripts/tests/ya-cumple.test.sh');
  git(d, 'commit', '-q', '-m', 'lista');
  git(d, 'rm', '-q', '--', 'scripts/tests/vieja.test.sh');
  const rb = run(d);
  assert.strictEqual(rb.rc, 1, rb.out);
  assert.match(rb.out, /scripts\/tests\/vieja\.test\.sh — el commit la saca y sigue en scripts\/tests\/fixtures\/stable-test-data-baseline\.json/);
});

const CASA_A_MANO = "'use strict';\nconst x = 1;\nspawnSync(node, [g], { env: { ...process.env, HOME: tmp } });\n";

test('StagedCiRules_TestHouse — una prueba nueva que arma su casa a mano frena; con la casa, declarada o en la lista, pasa', () => {
  const d = lab();
  stage(d, 'scripts/tests/a.test.js', CASA_A_MANO);
  stage(d, 'skills/s/tests/b.test.sh', '#!/usr/bin/env bash\nset -u\nHOME="$T" node x.js\n');
  stage(d, 'scripts/lib/no-es-prueba.js', CASA_A_MANO);
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /scripts\/tests\/a\.test\.js:3 — arma su casa a mano \(cambia HOME\)\. Arreglo: usá la casa de prueba: `casaDePrueba\(\)`/);
  assert.match(r.out, /skills\/s\/tests\/b\.test\.sh:3 — arma su casa a mano/);
  assert.doesNotMatch(r.out, /no-es-prueba/, 'fuera de una carpeta tests no es una prueba');

  const bien = lab();
  stage(bien, 'scripts/tests/a.test.js', "const c = casaDePrueba('a');\nspawnSync(node, [g], { env: c.env });\n");
  stage(bien, 'scripts/tests/b.test.js', `// casa-de-prueba: prueba qué pasa sin HOME\n${CASA_A_MANO}`);
  stage(bien, 'scripts/tests/fixtures/test-house-baseline.json', JSON.stringify({ casa: ['scripts/tests/vieja.test.js', 'scripts/tests/ya-cumple.test.js'] }));
  stage(bien, 'scripts/tests/vieja.test.js', CASA_A_MANO);
  const rb = run(bien);
  assert.strictEqual(rb.rc, 0, rb.out);
  stage(bien, 'scripts/tests/ya-cumple.test.js', "const c = casaDePrueba('x');\n");
  const rc = run(bien);
  assert.strictEqual(rc.rc, 1, rc.out);
  assert.match(rc.out, /scripts\/tests\/ya-cumple\.test\.js — ya usa la casa de prueba y sigue en scripts\/tests\/fixtures\/test-house-baseline\.json/);
});

test('StagedCiRules_Catalog_OnlyWhenTouched_AndOnTheIndex', () => {
  const d = lab();
  const real = fs.readFileSync(path.join(RAIZ, 'guides', 'advisor-rules-catalog.md'), 'utf8');
  fs.cpSync(path.join(RAIZ, 'adapters', 'codex', 'agents'), path.join(d, 'adapters', 'codex', 'agents'), { recursive: true });
  const pack = path.join(RAIZ, 'packs', 'clients', 'pack.json');
  if (fs.existsSync(pack)) put(d, 'packs/clients/pack.json', fs.readFileSync(pack, 'utf8'));
  stage(d, 'guides/advisor-rules-catalog.md', real);
  git(d, 'commit', '-q', '-m', 'catalogo');
  // una fila más, en un commit que no toca agents/ ni el catálogo: no corre
  put(d, 'guides/advisor-rules-catalog.md', real.replace(/\n## /, '\n| **ZZZ-C1** | de más | nada |\n\n## '));
  stage(d, 'scripts/lib/otra.js', '1\n');
  assert.strictEqual(run(d).rc, 0, 'sin tocar el catálogo no cuenta');
  // tocar agents/ corre el conteo sobre el catálogo del ÍNDICE (todavía el real)
  stage(d, 'agents/x.md', '# x\n');
  const ok = run(d);
  assert.strictEqual(ok.rc, 0, ok.out);
  // ahora la fila de más entra al índice
  const rows = real.match(/^\|\s*\*\*[A-Z0-9]+-[CW]\d/m);
  assert.ok(rows, 'el catálogo real tiene filas de reglas');
  put(d, 'guides/advisor-rules-catalog.md', real.replace(rows[0], `| **ZZZQ-C1** | de más | nada |\n${rows[0]}`));
  git(d, 'add', '--', 'guides/advisor-rules-catalog.md');
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /guides\/advisor-rules-catalog\.md — conteo del catálogo de reglas: filas=\d+, esperaba \d+ — si el catálogo creció, actualizá el número en scripts\/lib\/rules-catalog-count\.js/);
});

test('StagedCiRules_Catalog_SkipIsSaid — sin padrón de revisores en ningún lado el conteo se saltea y lo dice, como C5', () => {
  const d = lab();
  put(d, 'guides/advisor-rules-catalog.md', '# catálogo\n');
  const { check } = require('../lib/rules-catalog-count.js');
  assert.match(String(check({ root: d }).skipped), /padrón de revisores/);
  assert.match(String(check({ root: d, reviewersFrom: tmpdir('staged-ci-rules-sin-arnes-') }).skipped), /padrón de revisores/);
});

test('StagedCiRules_Catalog_ThinRepo — un repo sin los .toml cuenta con el padrón del arnés que corre, no frena de más', () => {
  const d = lab();
  const real = fs.readFileSync(path.join(RAIZ, 'guides', 'advisor-rules-catalog.md'), 'utf8');
  const pack = path.join(RAIZ, 'packs', 'clients', 'pack.json');
  if (fs.existsSync(pack)) put(d, 'packs/clients/pack.json', fs.readFileSync(pack, 'utf8'));
  stage(d, 'guides/advisor-rules-catalog.md', real);
  stage(d, 'adapters/codex/agents/MANIFEST.json', '{}\n');
  const r = run(d);
  assert.strictEqual(r.rc, 0, r.out);
  assert.doesNotMatch(r.out, /no pude mirar|saltado/);
  assert.match(r.out, /el padrón de revisores sale de .*: este repo no trae los \.toml/);
  // y el padrón prestado no tapa un catálogo que no cuadra
  const rows = real.match(/^\|\s*\*\*[A-Z0-9]+-[CW]\d/m);
  stage(d, 'guides/advisor-rules-catalog.md', real.replace(rows[0], `| **ZZZQ-C1** | de más | nada |\n${rows[0]}`));
  const mal = run(d);
  assert.strictEqual(mal.rc, 1, mal.out);
  assert.match(mal.out, /conteo del catálogo de reglas: filas=\d+, esperaba \d+/);
});

test('StagedCiRules_Catalog_ComposedInThinRepo — el catálogo que el adelgazado compone se cuenta compuesto con el del arnés', () => {
  const d = lab();
  const pack = path.join(RAIZ, 'packs', 'clients', 'pack.json');
  if (fs.existsSync(pack)) put(d, 'packs/clients/pack.json', fs.readFileSync(pack, 'utf8'));
  const forms = { layout: 'thin', own: { 'guides/advisor-rules-catalog.md': { reason: 'registro', merge: 'sections' } } };
  stage(d, '.tycon/internal-forms.json', `${JSON.stringify(forms, null, 2)}\n`);
  // la copia del adelgazado trae sólo su sección propia, sin filas de reglas
  stage(d, 'guides/advisor-rules-catalog.md', '## Lo propio del equipo\n\nUna sección que el público no trae.\n');
  const r = run(d);
  assert.strictEqual(r.rc, 0, r.out);
  assert.doesNotMatch(r.out, /no pude mirar|saltado/);
  assert.match(r.out, /el catálogo se compone: el del arnés que corre más las secciones propias de este repo/);
  // compuesto, una fila de más en la sección propia sigue frenando
  stage(d, 'guides/advisor-rules-catalog.md', '## Lo propio del equipo\n\n| **ZZZQ-C1** | de más | nada |\n');
  const mal = run(d);
  assert.strictEqual(mal.rc, 1, mal.out);
  assert.match(mal.out, /conteo del catálogo de reglas: filas=\d+, esperaba \d+/);
  // sin la declaración, la copia sola se cuenta como antes: no se compone por su cuenta
  stage(d, '.tycon/internal-forms.json', '{}\n');
  stage(d, 'guides/advisor-rules-catalog.md', '## Lo propio del equipo\n\nUna sección que el público no trae.\n');
  assert.strictEqual(run(d).rc, 2);
});

test('StagedCiRules_CouldNotLook_IsTwo — fuera de un repo no es verde', () => {
  const d = tmpdir('staged-ci-rules-sin-git-');
  const r = spawnSync(process.execPath, [FRENO, '--repo', d], { env: { ...ENV, GIT_CEILING_DIRECTORIES: path.dirname(d) }, encoding: 'utf8' });
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude mirar/);
});

const PUERTO_FIJO = "'use strict';\nconst x = 1;\nserver.listen(8080, '127.0.0.1');\n";

test('T17 FrenoDelCommit_TraeLasReglasNuevas @story-10.33 @ac-12 @ac-13 @ac-14 @ac-21 — puerto, carpeta temporal y reloj de la máquina', () => {
  const d = lab();
  stage(d, 'scripts/tests/a.test.js', PUERTO_FIJO);
  stage(d, 'skills/s/tests/b.test.sh', '#!/usr/bin/env bash\nset -u\ncd /tmp && ls\n');
  stage(d, 'scripts/tests/c.test.js', "'use strict';\nconst t0 = performance.now();\n");
  stage(d, 'scripts/lib/no-es-prueba.js', PUERTO_FIJO);
  const r = run(d);
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /scripts\/tests\/a\.test\.js:3 — abre un servidor en un puerto que no es el 0\. Arreglo: abrilo en 0 y leé `address\(\)\.port`/);
  assert.match(r.out, /skills\/s\/tests\/b\.test\.sh:3 — usa la carpeta temporal de la máquina\. Arreglo:/);
  assert.match(r.out, /scripts\/tests\/c\.test\.js:2 — mide el reloj de pared\. Arreglo: .*time-budget\.js/);
  assert.doesNotMatch(r.out, /no-es-prueba/, 'fuera de una carpeta tests no es una prueba');

  const bien = lab();
  stage(bien, 'scripts/tests/a.test.js', "server.listen(0, '127.0.0.1');\n");
  stage(bien, 'scripts/tests/b.test.js', `// puerto-fijo: el puerto de descarte, que nunca contesta\n${PUERTO_FIJO}`);
  stage(bien, 'scripts/tests/fixtures/test-machine-baseline.json', JSON.stringify({ puerto: ['scripts/tests/vieja.test.js', 'scripts/tests/ya-cumple.test.js'], tmp: [], reloj: [] }));
  stage(bien, 'scripts/tests/vieja.test.js', PUERTO_FIJO);
  const rb = run(bien);
  assert.strictEqual(rb.rc, 0, rb.out);
  stage(bien, 'scripts/tests/ya-cumple.test.js', "server.listen(0);\n");
  const rc = run(bien);
  assert.strictEqual(rc.rc, 1, rc.out);
  assert.match(rc.out, /scripts\/tests\/ya-cumple\.test\.js — ya cumple la regla «puerto» y sigue en scripts\/tests\/fixtures\/test-machine-baseline\.json/);
  // borrada y todavía en la lista
  git(bien, 'commit', '-q', '-m', 'lista');
  git(bien, 'rm', '-q', '--', 'scripts/tests/vieja.test.js');
  const rd = run(bien);
  assert.strictEqual(rd.rc, 1, rd.out);
  assert.match(rd.out, /scripts\/tests\/vieja\.test\.js — el commit la saca y sigue en scripts\/tests\/fixtures\/test-machine-baseline\.json \(«puerto»\)/);
});

test('StagedCiRules_OneLogic — las pruebas usan el módulo del freno y el hook lo llama antes del filtro', () => {
  const t1 = fs.readFileSync(path.join(__dirname, 'grep-q-pipefail.test.js'), 'utf8');
  const t2 = fs.readFileSync(path.join(__dirname, 'stable-test-data.test.js'), 'utf8');
  const t3 = fs.readFileSync(path.join(__dirname, 'rules-catalog.test.sh'), 'utf8');
  assert.match(t1, /require\('\.\.\/lib\/grep-q-pipefail\.js'\)/);
  assert.doesNotMatch(t1, /const PIPE_A_GREP_Q\s*=/, 'el patrón vive en el módulo, no en la prueba');
  assert.match(t2, /require\('\.\.\/lib\/stable-test-data\.js'\)/);
  assert.doesNotMatch(t2, /const CREA_COMMIT\s*=/, 'los patrones viven en el módulo, no en la prueba');
  const t4 = fs.readFileSync(path.join(__dirname, 'test-house.test.js'), 'utf8');
  assert.match(t4, /scripts', 'lib', 'test-house-rule\.js'/, 'la prueba de la casa usa el módulo del freno');
  assert.doesNotMatch(t4, /const SETS_HOME/, 'los patrones viven en el módulo, no en la prueba');
  const t5 = fs.readFileSync(path.join(__dirname, 'test-machine-rules.test.js'), 'utf8');
  assert.match(t5, /'scripts', 'lib', 'test-machine-rules\.js'/, 'la prueba de las reglas de la máquina usa el módulo del freno');
  assert.match(fs.readFileSync(FRENO, 'utf8'), /require\('\.\.\/lib\/test-machine-rules\.js'\)/, 'el freno usa el mismo módulo');
  assert.match(t3, /scripts\/lib\/rules-catalog-count\.js/);
  const { EXPECTED } = require('../lib/rules-catalog-count.js');
  assert.ok(!t3.includes(`"${EXPECTED.filas}"`) && !t3.includes(`"${EXPECTED.reglas}"`), 'los números del catálogo real viven en el módulo, no en la prueba');
  const hook = fs.readFileSync(path.join(RAIZ, '.githooks', 'pre-commit-checks'), 'utf8');
  const call = hook.indexOf('node "$CI_RULES" --repo "$REPO_ROOT"');
  assert.ok(call > 0, 'el hook llama al freno');
  assert.ok(call < hook.indexOf('if ! grep -qE "$RELEVANTES"'), 'antes del filtro RELEVANTES, que saltea casi todos los commits');
});

// ── El commit con el mensaje por la entrada no cuelga el paso del inventario ─────────────────────────────────────────
// Con el pre-commit real y un cambio al inventario preparado, `git commit -F -` termina. Las dos son de no-regresión:
// si un `git` de este paso vuelve a leer la entrada heredada, se cuelgan y el tope las corta.

const PI = require(path.join(RAIZ, 'scripts', 'lib', 'private-inventory.js'));
const INVENTARIO_DE_JUGUETE = JSON.stringify({
  hook: '.githooks/pre-commit-checks',
  passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
  controls: [{ name: 'toy', script: 'scripts/ci/toy.js', rules: [] }],
  content: [], workflows: [], approvals: [],
}, null, 2);

/** Un público de juguete con su inventario, un privado declarado en la casa del arnés y el inventario cambiado y preparado. */
function conInventario() {
  const pub = lab();
  put(pub, 'scripts/ci/run-base-controls.sh', fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh'), 'utf8'));
  put(pub, 'scripts/ci/toy.js', "'use strict';\nprocess.exit(0);\n");
  put(pub, '.githooks/pre-commit-checks', '#!/usr/bin/env bash\nnode "$REPO_ROOT/scripts/ci/toy.js"\n');
  put(pub, PI.INVENTORY, INVENTARIO_DE_JUGUETE);
  git(pub, 'add', '-A');
  git(pub, 'commit', '-q', '-m', 'inventario');
  const origen = tmpdir('staged-inv-origen-');
  git(origen, 'init', '-q', '-b', 'main');
  put(origen, '.githooks/pre-commit-checks', '#!/usr/bin/env bash\nnode "$REPO_ROOT/scripts/ci/toy.js"\n');
  put(origen, '.tycon/internal-forms.json', JSON.stringify({ layout: 'thin', own: { '.githooks/pre-commit-checks': 'el suyo' }, mirror: {} }));
  git(origen, 'add', '-A');
  git(origen, 'commit', '-q', '-m', 'privado');
  const clon = path.join(tmpdir('staged-inv-priv-'), 'clon');
  assert.strictEqual(spawnSync('git', ['clone', '-q', origen, clon], { env: ENV, encoding: 'utf8' }).status, 0);
  const casa = tmpdir('staged-inv-casa-');
  fs.writeFileSync(path.join(casa, 'config.json'), JSON.stringify({ paths: { maintainers: clon } }));
  // el cambio al inventario, preparado
  stage(pub, PI.INVENTORY, `${INVENTARIO_DE_JUGUETE}\n`);
  return { pub, env: { ...ENV, TYCON_HOME: casa } };
}

/** Corre `args` con la entrada abierta (`cerrar: false`) o con `texto` y cerrada; corta a los `topeMs`. */
function conTope(cmd, args, { cwd, env, texto = '', cerrar = true, topeMs = 60000 }) {
  return new Promise((resolve) => {
    const p = require('child_process').spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    if (texto) p.stdin.write(texto);
    if (cerrar) p.stdin.end();
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve({ colgado: true, out }); }, topeMs);
    p.on('close', (rc) => { clearTimeout(t); if (!cerrar) p.stdin.destroy(); resolve({ colgado: false, rc, out }); });
  });
}

// T9 CiRules_CommitMessageOnStdin_DoesNotHang — @story-8.288 @ac-11 (no-regresión: el cuelgue no se reprodujo)
// 🔴 Falla con: que el paso del inventario vuelva a esperar la entrada en un `git commit -F -`.
test('T9 CiRules_CommitMessageOnStdin_DoesNotHang (no-regresión) @story-8.288 @ac-11', async () => {
  const { pub, env } = conInventario();
  put(pub, '.githooks/pre-commit', `#!/usr/bin/env bash\nexec node ${JSON.stringify(FRENO)} --repo "$(git rev-parse --show-toplevel)"\n`);
  fs.chmodSync(path.join(pub, '.githooks', 'pre-commit'), 0o755);
  const r = await conTope('git', ['-C', pub, '-c', 'core.hooksPath=.githooks', 'commit', '-F', '-'], { env, texto: 'prueba: el inventario\n' });
  assert.strictEqual(r.colgado, false, `el commit con el mensaje por la entrada se colgó:\n${r.out}`);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /el inventario de los controles contra el pre-commit del privado/, 'el paso del inventario corrió');
});

// T10 CiRules_RealCause_Reproduced — @story-8.288 @ac-12 (no-regresión: los `git` de los dos guiones no leen la entrada)
// 🔴 Falla con: un `git` de check-staged-ci-rules.js o de private-inventory.js que herede la entrada del proceso.
test('T10 CiRules_RealCause_Reproduced (no-regresión) @story-8.288 @ac-12', async () => {
  const { pub, env } = conInventario();
  const r = await conTope(process.execPath, [FRENO, '--repo', pub], { env, cerrar: false, topeMs: 30000 });
  assert.strictEqual(r.colgado, false, `con la entrada abierta, el freno se colgó:\n${r.out}`);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /el inventario de los controles contra el pre-commit del privado/);
});

// ── Las dos reglas que veía sólo el empuje: la lista de suites y la guarda del piso de Node ──
// Un repo de juguete del arnés (con la lista blanca de publicación) con las dos suites de juguete. Corren sobre una copia
// de lo que entra al commit: dejan su marca en la carpeta LAB_MARKS del laboratorio, y la de la lista falla si en la
// carpeta donde corre hay un borrador sin agregar o si su suites.json no nombra la prueba nueva (cuando la hay).
const regla = (nombre, salida, texto) => `'use strict';
const fs = require('fs'); const path = require('path');
fs.writeFileSync(path.join(process.env.LAB_MARKS, 'corrio-${nombre}'), process.cwd());
${nombre === 'listed' ? `if (fs.existsSync('scripts/tests/borrador.test.js')) { console.log('falta registrar scripts/tests/borrador.test.js'); process.exitCode = 1; }
else if (fs.existsSync('scripts/tests/nueva.test.js') && !fs.readFileSync('scripts/tests/suites.json', 'utf8').includes('nueva')) { console.log('falta registrar scripts/tests/nueva.test.js en suites.json'); process.exitCode = 1; }` : ''}
${salida ? `console.log(${JSON.stringify(texto)}); process.exitCode = ${salida};` : ''}
`;
function arnesDeJuguete({ floor = 0, sinListed = false } = {}) {
  const d = lab();
  put(d, 'scripts/publishing/allowlist.json', '{}\n');
  put(d, 'scripts/tests/suites.json', '{"diarias":[]}\n');
  if (!sinListed) put(d, 'scripts/tests/suites-listed.test.js', regla('listed', 0, ''));
  put(d, 'scripts/tests/node-floor.test.js', regla('floor', floor, 'scripts/tools/nuevo.js no arranca por la guarda del piso de Node'));
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'el arnés de juguete');
  const marcas = tmpdir('staged-ci-rules-marcas-');
  return { d, marcas, correr: () => { const r = spawnSync(process.execPath, [FRENO, '--repo', d], { env: { ...ENV, LAB_MARKS: marcas }, encoding: 'utf8' }); return { rc: r.status, out: `${r.stdout}${r.stderr}` }; } };
}
const corrio = (lab_, nombre) => fs.existsSync(path.join(lab_.marcas, `corrio-${nombre}`));

test('PreCommit_SuiteSinListar_NoEntra @story-10.3 @ac-18 — T18 de la 10.3: una prueba nueva sin su renglón frena el commit', () => {
  const a = arnesDeJuguete();
  stage(a.d, 'scripts/tests/nueva.test.js', "'use strict';\nconsole.log('una prueba');\n");
  const r = a.correr();
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /falta registrar scripts\/tests\/nueva\.test\.js/);
  assert.match(r.out, /scripts\/tests\/suites\.json/);
  // el renglón escrito en suites.json pero sin agregar al commit no cuenta: la regla mira lo que entra
  put(a.d, 'scripts/tests/suites.json', '{"diarias":[{"ruta":"tests/nueva.test.js"}]}\n');
  assert.strictEqual(a.correr().rc, 1, 'contó un renglón que no entra al commit');
  git(a.d, 'add', 'scripts/tests/suites.json');
  assert.strictEqual(a.correr().rc, 0, 'con el renglón agregado tiene que entrar');
});

test('PreCommit_GuionSinGuardaDeNode_NoEntra @story-10.3 @ac-19 — T19 de la 10.3: un guion nuevo sin la guarda frena el commit', () => {
  const a = arnesDeJuguete({ floor: 1 });
  stage(a.d, 'scripts/tools/nuevo.js', "'use strict';\nconsole.log('un guion');\n");
  const r = a.correr();
  assert.strictEqual(r.rc, 1, r.out);
  assert.match(r.out, /no arranca por la guarda del piso de Node/);
  assert.match(r.out, /node-floor\.js/);
});

test('PreCommit_SinPruebasNiGuiones_NoCorrenLasReglas @story-10.3 @ac-20 — T20 de la 10.3: un commit de prosa no las corre; una prueba, un guion, la lista o una prueba borrada sí', () => {
  const prosa = arnesDeJuguete({ floor: 1 });
  stage(prosa.d, 'guides/una.md', 'sólo prosa\n');
  const r = prosa.correr();
  assert.strictEqual(r.rc, 0, r.out);
  assert.ok(!corrio(prosa, 'listed') && !corrio(prosa, 'floor'), 'corrieron las reglas en un commit sin pruebas ni guiones');
  for (const [que, hacer] of [
    ['un guion .js', (d) => stage(d, 'scripts/tools/nuevo.js', "'use strict';\n")],
    ['un guion .sh', (d) => stage(d, 'scripts/tools/nuevo.sh', '#!/usr/bin/env bash\necho hola\n')],
    ['la lista de suites sola', (d) => stage(d, 'scripts/tests/suites.json', '{"diarias":[],"semanales":[]}\n')],
    ['una prueba borrada', (d) => git(d, 'rm', '-q', 'scripts/tests/node-floor.test.js', '--cached')],
  ]) {
    const a = arnesDeJuguete();
    hacer(a.d);
    a.correr();
    assert.ok(corrio(a, 'listed'), `con ${que} no corrió la regla de la lista`);
  }
  // un borrador sin agregar no entra al commit y no lo frena
  const b = arnesDeJuguete();
  put(b.d, 'scripts/tests/borrador.test.js', "'use strict';\n");
  stage(b.d, 'scripts/tools/nuevo.js', "'use strict';\n");
  const rb = b.correr();
  assert.strictEqual(rb.rc, 0, `un borrador sin agregar frenó el commit:\n${rb.out}`);
  assert.notStrictEqual(fs.readFileSync(path.join(b.marcas, 'corrio-listed'), 'utf8'), b.d, 'corrió sobre el árbol y no sobre lo que entra');
});

test('PreCommit_SinElGuionDeLaRegla_Frena @story-10.3 @ac-21 — T21 de la 10.3: en el arnés, sin una de las dos no es verde', () => {
  const a = arnesDeJuguete({ sinListed: true });
  stage(a.d, 'scripts/tools/nuevo.js', "'use strict';\n");
  const r = a.correr();
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /suites-listed\.test\.js/);
  assert.match(r.out, /No medido no es verde/);
  // fuera del arnés (sin la lista blanca), sin las suites no hay nada que correr
  const fuera = lab();
  stage(fuera, 'scripts/tools/nuevo.js', "'use strict';\n");
  assert.strictEqual(run(fuera).rc, 0);
  // una copia parcial con la lista blanca y sin scripts/tests/ (los laboratorios de los ganchos) tampoco frena
  const parcial = lab();
  put(parcial, 'scripts/publishing/allowlist.json', '{}\n');
  stage(parcial, 'scripts/tools/nuevo.js', "'use strict';\n");
  const rp = run(parcial);
  assert.strictEqual(rp.rc, 0, rp.out);
});

// T-1585 (17/12): los git de este freno corrían sin tope; uno colgado dejaba el commit esperando sin fin. Con su tope,
// un git que no termina sale «no pude mirar» (2) y lo dice.
// En Windows node no corre un git falso de bash (busca git.exe): ahí no hay cómo colgar el git desde la prueba.
test('T-1585 StagedCiRules_HungGit_IsTwoNotForever — un git que no termina corta en su tope: 2, nunca verde ni espera sin fin', { skip: process.platform === 'win32' ? 'el git falso de bash no corre en Windows' : false }, () => {
  const d = lab();
  stage(d, 'nota.md', 'hola\n');
  const bin = tmpdir('staged-cuelga-');
  const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  put(bin, 'git', `#!/usr/bin/env bash\ncase " $* " in *" diff "*) exec sleep 30 ;; esac\nexec '${real}' "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const t = Date.now();
  const r = spawnSync(process.execPath, [FRENO, '--repo', d, '--git-timeout-ms', '1000'], { env: { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH}` }, encoding: 'utf8' });
  assert.ok(Date.now() - t < 15000, `el tope no cortó (${Date.now() - t} ms)`);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(`${r.stdout}${r.stderr}`, /git diff pasó su tope de 1 s[\s\S]*No medido no es verde/);
});
