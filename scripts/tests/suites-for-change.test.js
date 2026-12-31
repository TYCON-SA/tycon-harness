'use strict';

/**
 * suites-for-change.test.js — qué suites corre el control de cada cambio en Azure.
 *
 * El control de `main` corre las ~190 suites una por una y tiene un tope de 45 minutos: las suites más lentas
 * declaran en `suites.json` «gate_only_when_touching» y corren en el control sólo si el cambio
 * toca su carpeta (o la suite misma). Igual corren todas las noches en el banco: no se pierde la medición.
 *
 * Lo que no puede pasar: que una suite deje de correr porque no se pudo saber qué tocó el cambio. «No
 * pude mirar» corre TODO, nunca menos.
 *
 * Correr: node --test scripts/tests/suites-for-change.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'ci', 'suites-for-change.js');
// la regla de las carpetas vive en agent-skills (la del portón de las stories): sin agent-skills, esto no se mide.
// Dónde están las skills lo dice LA función: la variable › este clon si es unido › lo instalado.
const SKILLS = require(path.resolve(__dirname, '..', 'lib', 'skills-dir.js')).resolveSkillsDirs(process.env.TYCON_SKILLS_DIR || '').skills;
const HAS_RULE = fs.existsSync(path.join(SKILLS, 'tycon-pipeline', 'scripts', 'lib', 'touched-files.js'));
const NO_RULE = !HAS_RULE && 'NO MEDIDO — sin agent-skills (la regla de las carpetas)';

function lab(changed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-'));
  const suites = {
    diarias: [
      { raiz: 'arnes', ruta: 'tests/fast.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/slow-copy.test.sh', requiere: ['agent-skills'], gate_only_when_touching: ['scripts/publishing/**'] },
      { raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/x.test.js', requiere: [] },
    ],
    semanales: [{ raiz: 'arnes', ruta: 'tests/weekly.test.js', requiere: [] }],
  };
  fs.writeFileSync(path.join(dir, 'suites.json'), JSON.stringify(suites));
  if (changed !== null) fs.writeFileSync(path.join(dir, 'changed.txt'), changed.join('\n') + (changed.length ? '\n' : ''));
  return dir;
}
function run(dir, extra = []) {
  const args = [SCRIPT, '--suites', path.join(dir, 'suites.json'), '--scripts', '/R/scripts', '--skills', SKILLS, ...extra];
  if (fs.existsSync(path.join(dir, 'changed.txt'))) args.push('--changed', path.join(dir, 'changed.txt'));
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter(Boolean);
  return { code: r.status, err: r.stderr, run: lines.filter((l) => l.startsWith('RUN\t')).map((l) => l.slice(4)), skip: lines.filter((l) => l.startsWith('SKIP\t')) };
}

test('SuitesForChange_ChangeOutsideTheGate_SkipsTheSlowSuiteAndSaysWhy', { skip: NO_RULE }, () => {
  const r = run(lab(['guides/x.md', 'scripts/hooks/a.js']));
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.run, ['/R/scripts/tests/fast.test.js', path.join(SKILLS, 'tycon-pipeline/scripts/tests/x.test.js'), '/R/scripts/tests/weekly.test.js']);
  assert.strictEqual(r.skip.length, 1);
  assert.match(r.skip[0], /^SKIP\tslow-copy\.test\.sh\t.*scripts\/publishing\/\*\*/, 'nombra la suite y la carpeta que la dispara');
});

test('SuitesForChange_ChangeInsideTheGate_RunsIt', { skip: NO_RULE }, () => {
  const r = run(lab(['scripts/publishing/export.js']));
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.run.includes('/R/scripts/tests/slow-copy.test.sh'));
  assert.deepStrictEqual(r.skip, []);
});

test('SuitesForChange_ChangeTouchesTheSuiteItself_RunsIt', { skip: NO_RULE }, () => {
  const r = run(lab(['scripts/tests/slow-copy.test.sh']));
  assert.ok(r.run.includes('/R/scripts/tests/slow-copy.test.sh'), 'quien cambia la suite la quiere ver correr');
});

test('SuitesForChange_UnknownChange_RunsEverything', () => {
  // sin lista de cambios (no se pudo calcular el diff): corre todo y lo dice
  const r = run(lab(null));
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.run.length, 4);
  assert.deepStrictEqual(r.skip, []);
  assert.match(r.err, /corre todo/);
});

test('SuitesForChange_UnreadableChangeList_RunsEverything', () => {
  const dir = lab(null);
  const r = run(dir, ['--changed', path.join(dir, 'no-existe.txt')]);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.run.length, 4);
  assert.match(r.err, /corre todo/);
});

test('SuitesForChange_BadGatePattern_RunsTheSuite', { skip: NO_RULE }, () => {
  // un patrón que no es «<carpeta>/**» no se interpreta: la suite corre (nunca se difiere por un patrón roto)
  const dir = lab(['guides/x.md']);
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'suites.json'), 'utf8'));
  s.diarias[1].gate_only_when_touching = ['scripts/*/publishing'];
  fs.writeFileSync(path.join(dir, 'suites.json'), JSON.stringify(s));
  const r = run(dir);
  assert.ok(r.run.includes('/R/scripts/tests/slow-copy.test.sh'));
  assert.match(r.err, /no es una lista de «<carpeta>\/\*\*»/);
});

test('SuitesForChange_UnreadableSuitesJson_Exit2', () => {
  const dir = lab([]);
  fs.writeFileSync(path.join(dir, 'suites.json'), '{ roto');
  const r = run(dir);
  assert.strictEqual(r.code, 2, 'sin la lista de suites no hay qué correr: «no pude mirar»');
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
// T11: la raíz `agent-skills` sale de LA función (`resolveSkillsDirs()` de
// scripts/lib/skills-dir.js: la variable › el propio clon si es unido › lo instalado), no de una ruta escrita en
// quien llama. Sin esto, en un clon de trabajo del repo unido la lista apunta a las suites INSTALADAS en la
// máquina y el control da verde sin haber corrido el cambio.
// El «propio clon» sale de dónde vive el guion: cada caso arma un clon de juguete con su copia y una HOME de juguete.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
const LIB = path.resolve(__dirname, '..', 'lib');
const CANARY = 'tycon-pipeline/scripts/tests/canary.test.js';

/**
 * Un clon de trabajo de juguete (con el guion y su biblioteca) y una HOME de juguete.
 *   unified: el clon trae skills/ y agents/, con la canario ROJA · installed: la HOME trae un agent-skills con la canario VERDE
 */
const clones = [];
test.after(() => { for (const d of clones) fs.rmSync(d, { recursive: true, force: true }); });
function workClone({ unified = true, installed = true, suites = null } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-clone-')));
  clones.push(dir);
  const clone = path.join(dir, 'clone');
  const home = path.join(dir, 'home');
  const put = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
  fs.mkdirSync(path.join(clone, 'scripts', 'ci'), { recursive: true });
  fs.mkdirSync(path.join(clone, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(clone, 'scripts', 'ci', 'suites-for-change.js'));
  for (const f of ['skills-dir.js', 'canonical-path.js', 'legacy-names.js', 'clean-git-env.js']) fs.copyFileSync(path.join(LIB, f), path.join(clone, 'scripts', 'lib', f));
  put(path.join(clone, 'scripts', 'tests', 'fast.test.js'), 'process.exit(0)\n');
  put(path.join(clone, 'scripts', 'tests', 'suites.json'), JSON.stringify(suites || { diarias: [
    { raiz: 'arnes', ruta: 'tests/fast.test.js', requiere: [] },
    { raiz: 'agent-skills', ruta: CANARY, requiere: [] },
  ] }));
  if (unified) {
    put(path.join(clone, 'skills', CANARY), 'console.error("canario del CLON de trabajo: rojo a propósito"); process.exit(1)\n');
    fs.mkdirSync(path.join(clone, 'agents'), { recursive: true });
    // la regla del portón de las stories viaja con las skills del clon (un enlace a la biblioteca de verdad: la
    // regla importa a sus vecinas)
    if (HAS_RULE) fs.symlinkSync(path.join(SKILLS, 'tycon-pipeline', 'scripts', 'lib'), path.join(clone, 'skills', 'tycon-pipeline', 'scripts', 'lib'), 'junction');
  }
  fs.mkdirSync(home, { recursive: true });
  const inst = path.join(home, '.claude', 'agent-skills', 'skills');
  if (installed) put(path.join(inst, CANARY), 'console.log("canario INSTALADO: verde"); process.exit(0)\n');
  return { dir, clone, home, inst };
}
function plan(w, { extra = [], variable, changed } = {}) {
  const env = { ...process.env, HOME: w.home, USERPROFILE: w.home };
  delete env.TYCON_SKILLS_DIR;
  if (variable !== undefined) env.TYCON_SKILLS_DIR = variable;
  const args = [path.join(w.clone, 'scripts', 'ci', 'suites-for-change.js'), '--suites', path.join(w.clone, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(w.clone, 'scripts'), ...extra];
  if (changed) { fs.writeFileSync(path.join(w.dir, 'changed.txt'), changed.join('\n') + '\n'); args.push('--changed', path.join(w.dir, 'changed.txt')); }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env });
  const lines = r.stdout.split('\n').filter(Boolean);
  return { code: r.status, err: r.stderr, run: lines.filter((l) => l.startsWith('RUN\t')).map((l) => l.slice(4)),
    skip: lines.filter((l) => l.startsWith('SKIP\t')), root: lines.filter((l) => l.startsWith('ROOT\t')).map((l) => l.split('\t')), env };
}

test('T11 Suites_CanaryInWorkClone_RunsOwnTree_NotInstalled — sin variable ni --skills, la canario que se lista es la del CLON (roja), no la instalada (verde)', () => {
  // 🔴 Con la raíz escrita en quien llama ($HOME/.claude/agent-skills/skills) se lista la instalada y la
  //    corrida da verde con la canario del clon en rojo.
  const w = workClone();
  const r = plan(w);
  assert.strictEqual(r.code, 0, r.err);
  const mine = path.join(w.clone, 'skills', CANARY);
  assert.deepStrictEqual(r.run, [path.join(w.clone, 'scripts', 'tests', 'fast.test.js'), mine]);
  // la línea dice de qué raíz salió
  assert.deepStrictEqual(r.root, [['ROOT', 'agent-skills', path.join(w.clone, 'skills'), 'own-clone', 'ok']]);
  // y corrida como la corre el control (node <ruta>), sale ROJA: corrió la del clon
  const ran = spawnSync(process.execPath, [r.run[1]], { encoding: 'utf8', env: r.env });
  assert.strictEqual(ran.status, 1, 'la canario del clon de trabajo es roja');
  assert.match(ran.stderr, /canario del CLON de trabajo/);
});

test('T11 — el espejo: con dos repos físicos (el clon sin skills/) se lista la instalada, como siempre, y sale verde', () => {
  const w = workClone({ unified: false });
  const r = plan(w);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.run[1], path.join(w.inst, CANARY));
  assert.deepStrictEqual(r.root, [['ROOT', 'agent-skills', w.inst, 'installed', 'ok']]);
  assert.strictEqual(spawnSync(process.execPath, [r.run[1]], { encoding: 'utf8', env: r.env }).status, 0);
});

test('T11 — la variable gana al propio clon; y --skills, pasado a mano, gana a las dos (y la línea lo dice)', () => {
  const w = workClone();
  const v = plan(w, { variable: path.join(w.home, '.claude', 'agent-skills') });
  assert.strictEqual(v.run[1], path.join(w.inst, CANARY));
  assert.deepStrictEqual(v.root, [['ROOT', 'agent-skills', w.inst, 'variable', 'ok']]);
  const o = plan(w, { extra: ['--skills', w.inst], variable: path.join(w.clone, 'skills') });
  assert.strictEqual(o.run[1], path.join(w.inst, CANARY));
  assert.deepStrictEqual(o.root, [['ROOT', 'agent-skills', w.inst, '--skills', 'ok']]);
});

test('T12 Suites_MissingRoot_NotMeasuredWithReason — la raíz agent-skills no existe: sus suites NO se callan ni se dan por ejecuciones, y se dice el motivo', () => {
  // 🔴 Listar igual y callar deja a quien corre la lista viendo sólo «no está»; sacar la suite de la
  //    lista es peor: un salteo en silencio. La suite se lista (quien la corre la marca «NO se midió» y cuenta como falla) y
  //    acá queda dicho POR QUÉ no está: la raíz y de qué regla salió.
  const w = workClone({ unified: false, installed: false });
  const r = plan(w);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.run.length, 2, 'la suite sigue en la lista: no se saltea en silencio');
  assert.ok(!fs.existsSync(r.run[1]), 'y su archivo no existe: quien corre la lista la cuenta como no medida');
  assert.deepStrictEqual(r.root, [['ROOT', 'agent-skills', w.inst, 'installed', 'missing']]);
  assert.match(r.err, /NO MEDIDA/);
  assert.ok(r.err.includes(w.inst), `nombra la raíz que buscó: ${r.err}`);
  assert.match(r.err, /installed/);
  assert.match(r.err, /1 suite/);
  // el espejo: con la raíz en su lugar no hay aviso
  assert.doesNotMatch(plan(workClone()).err, /NO MEDIDA/);
});

test('T11 — en el repo unido, cambiar la propia suite de skills/ la hace correr aunque no toque su carpeta', { skip: NO_RULE }, () => {
  // 🔴 Si «la propia suite» sólo se reconociera para la raíz `arnes` (scripts/<ruta>), esta no correría.
  const suites = { diarias: [
    { raiz: 'arnes', ruta: 'tests/fast.test.js', requiere: [] },
    { raiz: 'agent-skills', ruta: CANARY, requiere: [], gate_only_when_touching: ['scripts/publishing/**'] },
  ] };
  const w = workClone({ suites });
  const other = plan(w, { changed: ['guides/x.md'] });
  assert.strictEqual(other.code, 0, other.err);
  assert.strictEqual(other.run.length, 1, 'el cambio no toca su carpeta ni la suite: se difiere');
  assert.match(other.skip[0], /^SKIP\tcanary\.test\.js\t/);
  const own = plan(w, { changed: [`skills/${CANARY}`] });
  assert.ok(own.run.includes(path.join(w.clone, 'skills', CANARY)), 'quien cambia la suite la quiere ver correr');
});

// ── la propia suite con `--skills` apuntando a una carpeta de enlaces ──────────────────────────────────────────────────────
// «La propia suite» se busca resolviendo a su ruta real el ARCHIVO entero, no sólo la RAÍZ de las skills. Con `--skills`
// apuntando a una carpeta real que trae un enlace por skill (la forma de `~/.claude/skills` en la máquina de un solo
// árbol), la raíz resuelta es ella misma; resolviendo sólo la raíz, la ruta propia daría `../…` y la suite editada se DIFERIRÍA.
const GATED = { diarias: [
  { raiz: 'arnes', ruta: 'tests/fast.test.js', requiere: [] },
  { raiz: 'agent-skills', ruta: CANARY, requiere: [], gate_only_when_touching: ['scripts/publishing/**'] },
] };
/** Una carpeta REAL fuera del clon, con un enlace por skill hacia las del clon de trabajo. */
function folderWithOneLinkPerSkill(w) {
  const folder = path.join(w.dir, 'skills-by-link');
  fs.mkdirSync(folder);
  fs.symlinkSync(path.join(w.clone, 'skills', 'tycon-pipeline'), path.join(folder, 'tycon-pipeline'), 'junction');
  return folder;
}

test('5b-6c Suites_OwnSuiteTouched_SkillsFolderWithOneLinkPerSkill_Runs — --skills es una carpeta real con un enlace por skill: editar la propia suite la hace correr', { skip: NO_RULE }, () => {
  // 🔴 Con `path.relative(repoRoot, path.join(realDir(skillsRoot), s.ruta))` la ruta sale `../skills-by-link/…` y la suite se saltea.
  const w = workClone({ suites: GATED });
  const folder = folderWithOneLinkPerSkill(w);
  const r = plan(w, { extra: ['--skills', folder], changed: [`skills/${CANARY}`] });
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.skip, [], 'quien cambia la suite la quiere ver correr');
  assert.deepStrictEqual(r.run, [path.join(w.clone, 'scripts', 'tests', 'fast.test.js'), path.join(folder, CANARY)]);
  assert.deepStrictEqual(r.root, [['ROOT', 'agent-skills', folder, '--skills', 'ok']]);
});

test('5b-6c — los espejos sanos: por esa carpeta lo no tocado se sigue difiriendo; una suite que ya no está en disco sigue corriendo por la raíz enlazada; y con dos repos físicos no se confunde', { skip: NO_RULE }, () => {
  const w = workClone({ suites: GATED });
  const folder = folderWithOneLinkPerSkill(w);
  // un cambio que no toca ni la carpeta del portón ni la suite: diferida, como siempre
  const other = plan(w, { extra: ['--skills', folder], changed: ['guides/x.md'] });
  assert.strictEqual(other.code, 0, other.err);
  assert.strictEqual(other.run.length, 1);
  assert.match(other.skip[0], /^SKIP\tcanary\.test\.js\t/);
  // y tocar la carpeta del portón la hace correr por cualquier forma de la raíz
  assert.deepStrictEqual(plan(w, { extra: ['--skills', folder], changed: ['scripts/publishing/x.js'] }).skip, []);
  // la suite que el cambio BORRÓ (sigue en suites.json, ya no está en disco), con la raíz entera por un enlace: no hay
  // archivo que resolver, pero la raíz resuelta alcanza. Sigue en la lista: quien la corre la cuenta como no medida.
  const gone = 'tycon-pipeline/scripts/tests/deleted.test.js';
  const w2 = workClone({ suites: { diarias: [{ raiz: 'agent-skills', ruta: gone, requiere: [], gate_only_when_touching: ['scripts/publishing/**'] }] } });
  const link = path.join(w2.dir, 'skills-link');
  fs.symlinkSync(path.join(w2.clone, 'skills'), link, 'junction');
  const deleted = plan(w2, { extra: ['--skills', link], changed: [`skills/${gone}`] });
  assert.deepStrictEqual([deleted.run, deleted.skip], [[path.join(link, gone)], []]);
  // dos repos físicos: una ruta `skills/…` tocada en el repo medido no es la suite del OTRO repo
  const w3 = workClone({ suites: GATED });
  fs.symlinkSync(path.join(SKILLS, 'tycon-pipeline', 'scripts', 'lib'), path.join(w3.inst, 'tycon-pipeline', 'scripts', 'lib'), 'junction');   // la regla del portón viaja con esas skills
  const two = plan(w3, { extra: ['--skills', w3.inst], changed: [`skills/${CANARY}`] });
  assert.strictEqual(two.code, 0, two.err);
  assert.match(two.skip[0], /^SKIP\tcanary\.test\.js\t/);
});

test('SuitesForChange_WithoutTheGateRule_RunsEverything', () => {
  // sin la regla del portón (agent-skills ausente o roto) no se difiere nada: corre todo y lo dice
  const dir = lab(['guides/x.md']);
  const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(dir, 'suites.json'), '--scripts', '/R/scripts',
    '--skills', path.join(dir, 'no-skills'), '--changed', path.join(dir, 'changed.txt')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.split('\n').filter((l) => l.startsWith('RUN\t')).length, 4);
  assert.match(r.stderr, /no encontré la regla[^\n]*corre todo/);
});

test('SuitesForChange_RealList_ThroughAPipe_EverySuiteIsPrinted', () => {
  // Con `process.exit()` la salida por una tubería se cortaría a los 8 KB: con la lista real saldrían 140 de 219 líneas y
  // las últimas suites —la copia pública, la máquina limpia— no aparecerían ni como RUN ni como SKIP.
  const real = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'suites.json'), 'utf8'));
  const total = [...real.diarias, ...(real.semanales || [])].filter((s) => s && typeof s.ruta === 'string').length;
  const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.resolve(__dirname, 'suites.json'), '--scripts', '/R/scripts',
    '--skills', path.join(os.tmpdir(), 'sin-skills-de-laboratorio')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.split('\n').filter((l) => /^(RUN|SKIP)\t/.test(l)).length, total, 'una línea por suite, ninguna perdida');
});

// ── `--deps`: una suite sin criterio propio corre sólo si el cambio toca algo de lo que usa su
// código (scripts/ci/suite-deps.js). Un repo de juguete con suites que dependen de cosas distintas; la foto nocturna es de juguete.
const DEPS_SKIP = /el cambio no toca nada de lo que usa su código \(scripts\/ci\/suite-deps\.js\): la corre el banco nocturno$/;
const HOUR = 3600 * 1000;
function depsRepo({ whole = true, missing = false, gated = false, legacy = false, heavy = false, heavyDeps = false } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-deps-')));
  clones.push(dir);
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('scripts/ci/suites-for-change.js', fs.readFileSync(SCRIPT, 'utf8'));
  const depsLib = path.join(path.dirname(SCRIPT), 'suite-deps.js');
  if (fs.existsSync(depsLib)) put('scripts/ci/suite-deps.js', fs.readFileSync(depsLib, 'utf8'));
  for (const f of ['skills-dir.js', 'canonical-path.js', 'legacy-names.js', 'clean-git-env.js']) put(`scripts/lib/${f}`, fs.readFileSync(path.join(LIB, f), 'utf8'));
  put('scripts/lib/util.js', 'module.exports = 1;\n');
  put('scripts/hooks/guard.js', "require('./guard-lib.js');\n");
  put('scripts/hooks/guard-lib.js', 'module.exports = 2;\n');
  put('scripts/setup/install.sh', 'echo instala\n');
  put('scripts/sin-uso.js', 'module.exports = 0;\n');
  put('guides/bizuit/a.md', '# a\n');
  put('scripts/publishing/export.js', 'module.exports = 3;\n');
  const names = ['a.test.js', 'b.test.sh', 'd.test.js'];
  put('scripts/tests/a.test.js', "require('../lib/util.js'); const g = 'scripts/hooks/guard.js';\n");
  put('scripts/tests/b.test.sh', 'bash "$RAIZ/scripts/setup/install.sh"; ls "$RAIZ/guides/bizuit"; # antes llamaba a scripts/old/gone.js\n');
  put('scripts/tests/d.test.js', "const e = path.join(ROOT, 'scripts', 'publishing', 'export.js');\n");
  if (whole) { names.push('c.test.js'); put('scripts/tests/c.test.js', "spawnSync('git', ['ls-files']);\n"); }
  const entries = names.map((n) => ({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] }));
  if (missing) entries.push({ raiz: 'arnes', ruta: 'tests/e.test.js', requiere: [] });
  if (gated) {
    put('scripts/tests/g.test.js', "require('../lib/util.js');\n");
    entries.push({ raiz: 'arnes', ruta: 'tests/g.test.js', requiere: [], gate_only_when_touching: ['scripts/hooks/**'] });
  }
  if (legacy) {
    put('scripts/renames.json', '{}\n');
    put('scripts/tests/legacy-names-x.test.sh', 'jq . "$RAIZ/scripts/renames.json"\n');
    entries.push({ raiz: 'arnes', ruta: 'tests/legacy-names-x.test.sh', requiere: [] });
  }
  const heavyJson = { suites: {} };
  if (heavy) {
    // las pesadas de juguete, con la misma forma que las de verdad: la copia pública mira los .md que viajan
    put('scripts/tests/export-real.test.sh', 'echo copia\n');
    put('scripts/tests/harness-install.test.sh', 'echo instala\n');
    entries.push({ raiz: 'arnes', ruta: 'tests/export-real.test.sh', requiere: [] }, { raiz: 'arnes', ruta: 'tests/harness-install.test.sh', requiere: [] });
    heavyJson.shared = { patterns: ['scripts/publishing/**', 'scripts/lib/**'] };
    heavyJson.suites['export-real.test.sh'] = { patterns: ['scripts/**', 'guides/**'], reads_md: true };
    heavyJson.suites['harness-install.test.sh'] = { patterns: ['scripts/tests/harness-install.test.sh', 'guides/**'] };
  }
  if (heavyDeps) {
    // las pesadas con su campo `deps`. La red (`shared`) es sólo lo del instalador de juguete; la del
    // laboratorio usa lo que nombra su código; la que arma la copia va con su lista (`false`); y la que lista
    // un repo de juguete (`ls-files` de su laboratorio) usa el grafo sin el «depende de todo» (`"graph"`), al lado de
    // otra igual sin el campo, que sigue dependiendo de todo.
    put('scripts/publishing/allow.json', '{}\n');
    put('scripts/tests/export-real.test.sh', 'node "$RAIZ/scripts/publishing/export.js" --allow scripts/publishing/allow.json\n');
    // la del laboratorio nombra, en rutas de juguete, carpetas de datos del repo (como harness-lab.sh y los hooks)
    put('.advisors/dod-runtime/keep.md', '# x\n');
    put('.engram/manifest.json', '{}\n');
    put('scripts/tests/harness-plan.test.sh', 'node "$RAIZ/scripts/lib/util.js"; mkdir -p "$LAB/.advisors/dod-runtime"; cat "$LAB/.engram/manifest.json"\n');
    // una pesada que mira .md y elige por el grafo (como prod-access-guard): su código lee una guía
    put('guides/guard.md', '# guía\n');
    put('scripts/tests/prod-access-guard.test.sh', 'grep -q freno "$RAIZ/guides/guard.md"\n');
    put('scripts/tests/clean-machine.test.sh', 'node "$RAIZ/scripts/lib/util.js"\n');
    put('scripts/tests/harness-profile.test.sh', 'harness_lab_git "$LAB" ls-files; node "$RAIZ/scripts/hooks/guard.js"\n');
    put('scripts/tests/harness-channel.test.sh', 'harness_lab_git "$LAB" ls-files; node "$RAIZ/scripts/hooks/guard.js"\n');
    for (const n of ['export-real.test.sh', 'harness-plan.test.sh', 'clean-machine.test.sh', 'harness-profile.test.sh', 'harness-channel.test.sh', 'prod-access-guard.test.sh']) entries.push({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] });
    heavyJson.shared = { patterns: ['scripts/setup/**'] };
    heavyJson.suites['export-real.test.sh'] = { patterns: ['scripts/publishing/**', 'scripts/tests/export-real.test.sh'], deps: false, reads_md: true };
    heavyJson.suites['harness-plan.test.sh'] = { patterns: ['scripts/tests/harness-plan.test.sh'] };
    heavyJson.suites['clean-machine.test.sh'] = { patterns: ['scripts/tests/clean-machine.test.sh', 'scripts/hooks/**'], deps: false };
    // la huella de sus líneas que recorren algo, con la función del lector (sin ella todavía, sin huella)
    const reader = fs.existsSync(depsLib) ? require(depsLib) : {};
    const profileSha = reader.wholeRepoSha ? reader.wholeRepoSha(fs.readFileSync(path.join(dir, 'scripts/tests/harness-profile.test.sh'), 'utf8')) : undefined;
    heavyJson.suites['harness-profile.test.sh'] = { patterns: ['scripts/tests/harness-profile.test.sh'], deps: 'graph', graph_whole_lines: 1, graph_whole_sha: profileSha };
    heavyJson.suites['prod-access-guard.test.sh'] = { patterns: ['scripts/tests/prod-access-guard.test.sh'], reads_md: true };
    heavyJson.deps_ignore = { patterns: ['.engram/**', '.advisors/**'] };
    heavyJson.suites['harness-channel.test.sh'] = { patterns: ['scripts/tests/harness-channel.test.sh'] };
  }
  put('scripts/ci/heavy-suites.json', JSON.stringify(heavyJson));
  put('scripts/tests/suites.json', JSON.stringify({ diarias: entries, semanales: [] }));
  nightly(dir, { complete: true, ageHours: 10 });
  return dir;
}
function nightly(dir, { complete, ageHours, raw }) {
  const f = path.join(dir, 'nightly.json');
  fs.writeFileSync(f, raw !== undefined ? raw : JSON.stringify({ kind: 'bash-tests', ts: new Date(Date.now() - ageHours * HOUR).toISOString(), complete, failures: [] }));
}
function depsPlan(dir, changed, { deps = true, docs = null, photo = true, list = true, over = null } = {}) {
  fs.writeFileSync(path.join(dir, 'changed.txt'), `${changed.join('\n')}\n`);
  const args = [path.join(dir, 'scripts', 'ci', 'suites-for-change.js'), '--suites', path.join(dir, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(dir, 'scripts'), '--skills', SKILLS, '--heavy', path.join(dir, 'scripts', 'ci', 'heavy-suites.json')];
  if (list) args.push('--changed', path.join(dir, 'changed.txt'));
  if (docs) { fs.writeFileSync(path.join(dir, 'changed-docs.txt'), `${docs.join('\n')}\n`); args.push('--changed-with-docs', path.join(dir, 'changed-docs.txt')); }
  if (deps) args.push('--deps');
  if (deps && photo) args.push('--nightly', path.join(dir, 'nightly.json'));
  // la lista de las que pasan de 45 s (`over` es el contenido del archivo; con `false`, la ruta de uno que no está)
  if (over !== null) {
    const limitFile = path.join(dir, 'scripts', 'ci', 'suites-over-limit.json');
    if (over === false) fs.rmSync(limitFile, { force: true });
    else fs.writeFileSync(limitFile, typeof over === 'string' ? over : JSON.stringify(over));
    args.push('--over-limit', limitFile);
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  return { run: lines.filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.slice(4))), skip: lines.filter((l) => l.startsWith('SKIP\t')), err: r.stderr };
}

test('T12 SuiteDeps_RunsOnlyWhatTheChangeTouches — lo que carga, lo que nombra, la carpeta, path.join, la suite misma, otra suite y una legacy-names', { skip: NO_RULE }, () => {
  const dir = depsRepo({ legacy: true });
  const cases = [
    [['scripts/lib/util.js'], ['a.test.js', 'c.test.js'], 'lo que la suite carga (require)'],
    [['scripts/hooks/guard-lib.js'], ['a.test.js', 'c.test.js'], 'lo que carga un guion que la suite nombra'],
    [['guides/bizuit/nueva.md'], ['b.test.sh', 'c.test.js'], 'un archivo nuevo en una carpeta que la suite nombra'],
    [['scripts/publishing/export.js'], ['d.test.js', 'c.test.js'], 'una ruta armada con path.join de pedazos literales'],
    [['scripts/tests/otra.test.js'], ['c.test.js'], 'otra suite: no arrastra a las demás; la que lista el repo corre siempre'],
    [['scripts/tests/b.test.sh'], ['b.test.sh', 'c.test.js'], 'la suite misma'],
    [['scripts/renames.json'], ['c.test.js', 'legacy-names-x.test.sh'], 'una legacy-names corre si el cambio toca lo que usa'],
  ];
  for (const [changed, want, why] of cases) {
    const p = depsPlan(dir, changed);
    assert.deepStrictEqual(p.run.sort(), want.sort(), `${why} (${changed})\n${p.err}`);
    for (const s of p.skip) assert.match(s, DEPS_SKIP, `el motivo exacto (${why})`);
  }
  assert.ok(depsPlan(dir, ['scripts/lib/util.js']).skip.some((s) => s.startsWith('SKIP\tlegacy-names-x.test.sh\t')), 'y si no lo toca, la legacy-names se saltea como cualquiera');
  assert.strictEqual(depsPlan(dir, ['scripts/lib/util.js'], { deps: false }).run.length, 5, 'sin --deps, como siempre: corren todas');
});

// La suite que revisa todos los lanzamientos (la ventana oculta) no nombra los archivos que revisa: con --deps se salteaba
// aunque el cambio agregara un lanzamiento, y el rojo salía recién en la cola de merge (#3225). La regla es la del camino
// corto (T-1293), una sola para los dos, y sólo suma suites.
// 🔴 mutación: sacar la regla de `depsSkip` → con un archivo que carga child_process, h.test.js queda en SKIP.
test('T-2077 SuiteDeps_TouchedFileLaunches_RunsTheLaunchesSuite — lo tocado que carga child_process corre la suite que lo declara', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('scripts/tests/h.test.js', '// lane-covers-launches: recorre todo el árbol\nconst x = 1;\n');
  put('scripts/lib/lanza.js', "const { spawnSync } = require('child_process');\n");
  const suitesFile = path.join(dir, 'scripts', 'tests', 'suites.json');
  const suites = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
  suites.diarias.push({ raiz: 'arnes', ruta: 'tests/h.test.js', requiere: [] });
  fs.writeFileSync(suitesFile, JSON.stringify(suites));
  const lanza = depsPlan(dir, ['scripts/lib/lanza.js']);
  assert.ok(lanza.run.includes('h.test.js'), `un archivo que lanza procesos no eligió la suite de los lanzamientos\n${lanza.err}`);
  const quieto = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(!quieto.run.includes('h.test.js') && quieto.skip.some((s) => s.startsWith('SKIP\th.test.js\t')), 'sin lanzamientos, la suite se saltea como cualquiera');
  assert.ok(quieto.run.includes('a.test.js'), 'la regla sacó una suite que corría');
  // la regla compartida: sólo código, un archivo borrado no lanza nada, y la respuesta se guarda por cambio
  const { coversTouchedLaunches } = require(SCRIPT);
  const textos = { 'scripts/lib/lanza.js': "require('child_process')", 'guides/x.md': 'child_process' };
  const leer = (f) => { if (!(f in textos)) throw new Error('no está'); return textos[f]; };
  const marca = '// lane-covers-launches';
  assert.strictEqual(coversTouchedLaunches(marca, ['scripts/lib/lanza.js'], leer), true);
  assert.strictEqual(coversTouchedLaunches('// otra suite', ['scripts/lib/lanza.js'], leer), false);
  assert.strictEqual(coversTouchedLaunches(marca, ['guides/x.md'], leer), false, 'un .md que nombra child_process no lanza nada');
  assert.strictEqual(coversTouchedLaunches(marca, ['scripts/lib/borrado.js'], leer), false);
  const memo = {};
  let lecturas = 0;
  const contar = (f) => { lecturas++; return leer(f); };
  coversTouchedLaunches(marca, ['scripts/lib/lanza.js'], contar, memo);
  coversTouchedLaunches(marca, ['scripts/lib/lanza.js'], contar, memo);
  assert.strictEqual(lecturas, 1, 'releyó lo tocado en cada suite');
});

// Un pedazo suelto de un `path.join` (`'ci'` en `path.join(__dirname, '..', 'ci', 'x.sh')`) o un valor de una palabra
// (`'ci'` como nombre de modo) no nombra una carpeta: sólo la encuentra el intento con `scripts/` o `skills/` delante.
// Contarlo hacía depender a la suite de toda esa carpeta: cualquier cambio en scripts/ci/ corría las del instalador.
// Lo que sí se nombra, la ruta armada entera y la carpeta escrita como ruta, sigue contando.
// 🔴 mutación: contar la palabra suelta como carpeta → el cambio en scripts/ci/otro.js la toca.
test('T12b SuiteDeps_LoosePathPiece_NotTheWholeFolder — la palabra suelta que sólo es carpeta con scripts/ delante no cuenta como carpeta', () => {
  const { suiteDeps, touchedBy } = require(path.join(path.dirname(SCRIPT), 'suite-deps.js'));
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suite-deps-suelta-')));
  clones.push(dir);
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('scripts/ci/run.sh', 'echo corre\n');
  put('scripts/ci/otro.js', 'module.exports = 1;\n');
  put('guides/g.md', '# g\n');
  put('scripts/lib/w.js', "const s = path.join(__dirname, '..', 'ci', 'run.sh'); const modo = 'ci';\n");
  put('scripts/tests/s.test.js', "require('../lib/w.js');\n");
  const d = suiteDeps(dir, 'scripts/tests/s.test.js');
  assert.ok(d.files.has('scripts/ci/run.sh'), 'la ruta armada entera cuenta como el archivo que nombra');
  assert.ok(!d.dirs.has('scripts/ci'), `la palabra suelta no cuenta como la carpeta (${[...d.dirs]})`);
  assert.strictEqual(touchedBy(d, ['scripts/ci/otro.js']), false, 'otro archivo de esa carpeta no la toca');
  assert.strictEqual(touchedBy(d, ['scripts/ci/run.sh']), true, 'el archivo que usa sí');
  // la carpeta nombrada como ruta, entera o armada, sigue contando; y la palabra que es carpeta tal como está escrita
  put('scripts/lib/w.js', "const a = path.join(ROOT, 'scripts', 'ci'); const b = 'guides';\n");
  const d2 = suiteDeps(dir, 'scripts/tests/s.test.js');
  assert.ok(d2.dirs.has('scripts/ci'), 'la carpeta armada con path.join cuenta');
  assert.ok(d2.dirs.has('guides'), 'la palabra que es carpeta desde la raíz cuenta');
});

test('T13 SuiteDeps_WhenInDoubtRuns — cómo se elige, un borrado, una suite ausente, la que lista el repo, sin lista y sin ninguna', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  const all = ['a.test.js', 'b.test.sh', 'c.test.js', 'd.test.js'];
  // (a) el cambio toca cómo se elige: corre todo, y lo dice
  for (const f of ['scripts/ci/suites-for-change.js', 'scripts/ci/suite-deps.js', 'scripts/ci/heavy-suites.json', 'scripts/ci/suites-over-limit.json', 'pipelines/azure-pipelines-maintainers-pr.yml']) {
    const p = depsPlan(dir, [f]);
    assert.deepStrictEqual(p.run.sort(), all, `(a) ${f}: corre todo`);
    assert.ok(p.err.includes(`toca cómo se eligen las suites (${f}): corre todo`), `(a) ${f}: con el motivo\n${p.err}`);
  }
  // (b) un archivo borrado o movido: corre la suite cuyo código lo nombra
  assert.deepStrictEqual(depsPlan(dir, ['scripts/old/gone.js']).run.sort(), ['b.test.sh', 'c.test.js'], '(b) archivo borrado');
  // (d) la que lista el repo entero corre con cualquier cambio
  assert.ok(depsPlan(dir, ['scripts/tests/otra.test.js']).run.includes('c.test.js'), '(d) git ls-files: siempre');
  // (e) sin lista de cambios: corre todo
  assert.deepStrictEqual(depsPlan(dir, [], { list: false }).run.sort(), all, '(e) sin lista');
  // (c) una suite que no está en disco: RUN (quien la corre dice «NO se midió»)
  const miss = depsRepo({ missing: true });
  assert.ok(depsPlan(miss, ['scripts/lib/util.js']).run.includes('e.test.js'), '(c) suite ausente: RUN');
  // (f) con --deps no queda ninguna: corre todo, con el motivo
  const none = depsRepo({ whole: false });
  const f = depsPlan(none, ['scripts/sin-uso.js']);
  assert.deepStrictEqual(f.run.sort(), ['a.test.js', 'b.test.sh', 'd.test.js'], `(f) ninguna queda: corre todo\n${f.err}`);
  assert.match(f.err, /con --deps no quedaba ninguna suite: corre todo/, '(f) con el motivo');
  assert.strictEqual(f.skip.length, 0);
});

test('T14 SuiteDeps_IncompleteOrOldNightly_SkipsNothing — sin foto completa y reciente del nocturno, --deps no saltea nada', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  const motive = /el nocturno no midió todo: no hay red para lo salteado/;
  const cases = [
    [{ complete: false, ageHours: 10 }, 'foto incompleta'],
    [{ complete: true, ageHours: 40 }, 'foto de hace 40 h'],
    [{ raw: '{ esto no es json' }, 'foto ilegible'],
  ];
  for (const [photo, why] of cases) {
    nightly(dir, photo);
    const p = depsPlan(dir, ['scripts/lib/util.js']);
    assert.strictEqual(p.run.length, 4, `${why}: no saltea nada\n${p.err}`);
    assert.match(p.err, motive, `${why}: con el motivo`);
  }
  const noPhoto = depsPlan(dir, ['scripts/lib/util.js'], { photo: false });
  assert.strictEqual(noPhoto.run.length, 4, 'sin foto: no saltea nada');
  assert.match(noPhoto.err, motive);
  nightly(dir, { complete: true, ageHours: 10 });
  const ok = depsPlan(dir, ['scripts/lib/util.js']);
  assert.deepStrictEqual(ok.run.sort(), ['a.test.js', 'c.test.js'], `foto de hace 10 h y completa: --deps saltea\n${ok.err}`);
  assert.doesNotMatch(ok.err, motive);
});

test('T15 SuiteDeps_OwnGateRulesOverDeps — una suite con gate_only_when_touching sigue su criterio, no --deps', { skip: NO_RULE }, () => {
  const dir = depsRepo({ gated: true });
  const p = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(p.skip.some((s) => /^SKIP\tg\.test\.js\tel cambio no toca scripts\/hooks\/\*\*/.test(s)), `fuera de su criterio pero dentro de lo que usa: manda su criterio\n${p.skip.join('\n')}\n${p.err}`);
  assert.ok(depsPlan(dir, ['scripts/hooks/nuevo.js']).run.includes('g.test.js'), 'dentro de su criterio aunque no use el archivo: corre');
});

test('T11 SuitesForChange_MdDoesNotChoose_ExceptHeavyThatReadsMd — un README de la copia no arrastra las pesadas del instalador', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavy: true });
  const p = depsPlan(dir, ['scripts/ci/x.js'], { docs: ['scripts/ci/x.js', 'scripts/publishing/sample-papers/README.md', 'guides/nueva.md'] });
  assert.ok(p.run.includes('export-real.test.sh'), `la copia pública mira los .md que viajan: corre\n${p.err}`);
  assert.ok(p.skip.some((s) => s.startsWith('SKIP\tharness-install.test.sh\t')), `la del instalador no corre por un README ni por una guía\n${p.skip.join('\n')}\n${p.err}`);
  // la copia corre por el .md aunque la lista de código no le toque nada
  const onlyDocs = depsPlan(dir, ['adapters/x.json'], { docs: ['adapters/x.json', 'guides/x.md'] });
  assert.ok(onlyDocs.run.includes('export-real.test.sh'), `la copia corre por la guía (.md) de la lista entera\n${onlyDocs.err}`);
  // espejo: sin el .md en la lista entera, la copia no corre por ese cambio
  assert.ok(depsPlan(dir, ['adapters/x.json'], { docs: ['adapters/x.json'] }).skip.some((s) => s.startsWith('SKIP\texport-real.test.sh\t')));
  const real = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'ci', 'heavy-suites.json'), 'utf8'));
  // Las que leen el texto de un .md real del repo, y sólo ésas: la máquina limpia (INSTALL.md y la portada) y el
  // freno de producción (su guía, T33), que corre en cuatro partes con el mismo criterio. La copia pública armada
  // (export-real) no está en la lista: el arnés se escribe en GitHub y de ningún repo sale una copia.
  const readers = Object.entries(real.suites).filter(([, e]) => e.reads_md !== undefined).map(([n]) => n).sort();
  assert.deepStrictEqual(readers, ['clean-machine.test.sh', ...[1, 2, 3, 4].map((k) => `prod-access-guard.p${k}.test.sh`)], 'las pesadas que declaran mirar .md');
  for (const n of readers) assert.strictEqual(real.suites[n].reads_md, true, `${n} declara que mira .md`);
});

// Dos huecos de «ante la duda, corre»:
// (b) un borrado o movido se busca por el nombre del archivo CON y SIN extensión: un `require('./state')` o una suite
//     que nombra la CARPETA que se movió tienen que verlo, o la suite rota se saltea;
// (c) una suite (o un archivo que carga) que existe pero no se deja leer no se lee como texto vacío: sin dependencias, SKIP.
const putIn = (dir, rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
const addSuite = (dir, name) => {
  const file = path.join(dir, 'scripts', 'tests', 'suites.json');
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  s.diarias.push({ raiz: 'arnes', ruta: `tests/${name}`, requiere: [] });
  fs.writeFileSync(file, JSON.stringify(s));
};
const CAN_LOCK = process.platform !== 'win32' && !(process.getuid && process.getuid() === 0);

test('5b SuiteDeps_DeletedOrMoved_RequireWithoutExtensionOrWholeFolder_Runs — un borrado se busca también sin extensión y por la carpeta que se fue', { skip: NO_RULE }, () => {
  const dir = depsRepo({ whole: false });
  // require sin extensión de un módulo que la rama renombra (state.js → store.js) sin tocar a quien lo carga
  putIn(dir, 'scripts/nightly/x/main.js', "const s = require('./state');\n");
  putIn(dir, 'scripts/nightly/x/store.js', 'module.exports = 1;\n');
  putIn(dir, 'scripts/tests/main.test.js', "require('../nightly/x/main.js');\n");
  addSuite(dir, 'main.test.js');
  const renamed = depsPlan(dir, ['scripts/nightly/x/state.js', 'scripts/nightly/x/store.js', 'scripts/lib/util.js']);
  assert.ok(renamed.run.includes('main.test.js'), `require('./state') de un módulo que ya no está: corre\n${renamed.skip.join('\n')}`);
  // una suite que recorre una carpeta entera que la rama movió a otro lado
  putIn(dir, 'scripts/gadgets/alpha.js', 'module.exports = 1;\n');
  putIn(dir, 'scripts/tests/widgets.test.sh', 'for f in "$ROOT/scripts/widgets"/*.js; do node "$f"; done\n');
  addSuite(dir, 'widgets.test.sh');
  const moved = depsPlan(dir, ['scripts/widgets/alpha.js', 'scripts/widgets/beta.js', 'scripts/gadgets/alpha.js', 'scripts/lib/util.js']);
  assert.ok(moved.run.includes('widgets.test.sh'), `la carpeta que nombra se movió: corre\n${moved.skip.join('\n')}`);
  // espejo: lo que no nombra nada de lo borrado sigue salteándose
  assert.ok(moved.skip.some((s) => s.startsWith('SKIP\td.test.js\t')), 'd.test.js no nombra nada de eso: se saltea');
});

test('5b SuiteDeps_UnreadableSuiteOrDependency_Runs — una suite o un archivo que carga que existe y no se deja leer corre, y se dice', { skip: NO_RULE || (!CAN_LOCK && 'NO MEDIDO — sin permisos POSIX para dejar un archivo ilegible (Windows o root)') }, () => {
  const dir = depsRepo({ whole: false });
  putIn(dir, 'scripts/tests/locked.test.sh', 'node "$RAIZ/scripts/lib/thing.js"\n');
  putIn(dir, 'scripts/lib/thing.js', 'module.exports = 1;\n');
  addSuite(dir, 'locked.test.sh');
  putIn(dir, 'scripts/tests/carga.test.js', "require('../lib/cerrada.js');\n");
  const locked = putIn(dir, 'scripts/lib/cerrada.js', "require('./thing.js');\n");
  addSuite(dir, 'carga.test.js');
  const suite = path.join(dir, 'scripts', 'tests', 'locked.test.sh');
  fs.chmodSync(suite, 0o000);
  fs.chmodSync(locked, 0o000);
  try {
    const p = depsPlan(dir, ['scripts/lib/util.js']);
    assert.ok(p.run.includes('locked.test.sh'), `la suite que no se deja leer: RUN\n${p.skip.join('\n')}`);
    assert.ok(p.run.includes('carga.test.js'), `la suite que carga un archivo que no se deja leer: RUN\n${p.skip.join('\n')}`);
    assert.match(p.err, /no se deja leer/, 'y lo dice');
  } finally {
    fs.chmodSync(suite, 0o644);
    fs.chmodSync(locked, 0o644);
  }
});

test('5b SuiteDeps_SuiteOverTheSizeCap_Runs — una suite de más de 2 MB no se lee entera: corre', { skip: NO_RULE }, () => {
  const dir = depsRepo({ whole: false });
  putIn(dir, 'scripts/tests/enorme.test.sh', `# nombra scripts/lib/thing.js\n${'#'.repeat(2 * 1024 * 1024 + 10)}\n`);
  addSuite(dir, 'enorme.test.sh');
  const p = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(p.run.includes('enorme.test.sh'), `no se pudo leer entera: corre\n${p.skip.join('\n')}`);
});

test('5b SuitesForChange_UnreadableDocsList_SaysSo — la lista entera ilegible: las pesadas que miran .md corren y se dice', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavy: true });
  fs.writeFileSync(path.join(dir, 'changed.txt'), 'adapters/x.json\n');
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'ci', 'suites-for-change.js'), '--suites', path.join(dir, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(dir, 'scripts'), '--skills', SKILLS, '--heavy', path.join(dir, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', path.join(dir, 'changed.txt'), '--changed-with-docs', path.join(dir, 'no-existe.txt')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /--changed-with-docs[^\n]*no se deja leer/, 'lo dice');
  assert.match(r.stdout, /^RUN\t[^\n]*export-real\.test\.sh$/m, 'la que mira .md corre: no sabe qué .md cambiaron');
});

// T17 — la contraprueba con la historia: rojos reales del banco nocturno cuyo merge
// causante se identificó leyendo las fotos (`scripts/controls-bench/ultimo-suites.json`) y el commit que los arregló.
// Por cada uno: el árbol de ESE merge (sus suites como eran), el cambio de ESE merge (`<merge>^1..<merge>`) y el selector
// actual con --deps. La suite que se puso roja tiene que estar en RUN. Los rojos de entorno quedan afuera.
// Cada suite va con su nombre actual: el que tenía en ese merge, si se renombró, lo dice OLD_SUITES.
const HISTORY_REDS = [
  // [merge que la rompió, suite roja (nombre actual), motivo en una línea]
  ['428a980ed3b69f89c4eda5fc0dbf5fc6335f53e1', 'legacy-names-c4.test.js', 'un merge movió carpetas en scripts/lib/renames.json'],
  ['428a980ed3b69f89c4eda5fc0dbf5fc6335f53e1', 'legacy-names.test.js', 'el mismo cambio de renames.json'],
  ['61b88a81544cf26df7fb91736f65adfdbf6e6c3a', 'legacy-names-c0.test.js', 'un merge editó renames.json'],
  ['61b88a81544cf26df7fb91736f65adfdbf6e6c3a', 'legacy-names-c3.test.js', 'un merge editó la suite misma'],
  ['93ffc52b292daa2e279611c380121cc629fbb346', 'legacy-names-env.test.js', 'un merge tocó scripts/install-tycon-hooks.sh, que la suite audita'],
  ['7bc9af180e611c8c399fd1df3e3f19149dd28ad6', 'harness-install.test.sh', 'un merge editó el instalador y la suite'],
  // (export-real.test.sh, la copia pública armada, no está en la lista)
  ['5b3b1db06d079cbc5bc733e11c1f66cf3a149c10', 'clean-machine.test.sh', 'un merge editó INSTALL.md (T37)'],
  ['a4d71e835915e878be24007ccdffe8529148e98e', 'suites-coverage.test.js', 'un merge tocó suites.json sin registrar las suites nuevas'],
  ['70804576878a75e024d5cf6f7bf2cbd160e92450', 'install-guard.test.sh', 'story 6.1 trajo el freno de producción con su suite'],
  ['70804576878a75e024d5cf6f7bf2cbd160e92450', 'tycon-prod-sql.test.sh', 'la misma story 6.1'],
];
const REPO = path.resolve(__dirname, '..', '..');
// nombre actual → el que tenía la suite en el árbol de su merge. Se arma por partes: escrito entero lo cuenta el control
// de menciones viejas. Si falta uno, T17 da rojo: el selector corre la suite con un nombre que nadie busca.
const OLD_SUITES = { 'install-guard.test.sh': ['instalar', 'freno.test.sh'].join('-'), 'suites-coverage.test.js': ['suites', 'cobertura.test.js'].join('-') };
const namesOf = (suite) => [suite, OLD_SUITES[suite]].filter(Boolean);
const gitOut =(args) => spawnSync('git', ['-C', REPO, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const NO_HISTORY = HISTORY_REDS.some(([c]) => gitOut(['cat-file', '-e', `${c}^{commit}`]).status !== 0)
  && 'NO MEDIDO — este clon no trae los merges de la historia (clon superficial o de otro repo)';

// Una suite partida (`x.p1.test.sh`, `x.p2.test.sh`) era, en un árbol viejo, el archivo entero `x.test.sh`. Ese archivo
// lleva la entrada de pesada de sus partes, con el patrón de cada parte pasado al archivo entero (así nunca queda sin
// patrón propio): el selector lo juzga como la pesada que era, y no como una común que corre por cualquier cambio.
function heavyWithWholeFiles(heavy) {
  const h = JSON.parse(JSON.stringify(heavy));
  for (const [name, entry] of Object.entries(heavy.suites)) {
    const m = name.match(/^(.*)\.p\d+\.test\.(sh|js)$/);
    const whole = m && `${m[1]}.test.${m[2]}`;
    if (whole && !h.suites[whole]) h.suites[whole] = { ...entry, patterns: [...new Set((entry.patterns || []).map((p) => p.replace(/\.p\d+\.test\./, '.test.')))] };
  }
  return h;
}
const HEAVY_FILE = path.resolve(__dirname, '..', 'ci', 'heavy-suites.json');

// Los rojos de `reds` que el selector actual, con --deps y el heavy-suites.json del repo, habría salteado en la rama.
function historyMissed(reds) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-history-')));
  clones.push(base);
  fs.writeFileSync(path.join(base, 'nightly.json'), JSON.stringify({ ts: new Date().toISOString(), complete: true, failures: [] }));
  const heavyFile = path.join(base, 'heavy-suites.json');
  fs.writeFileSync(heavyFile, JSON.stringify(heavyWithWholeFiles(JSON.parse(fs.readFileSync(HEAVY_FILE, 'utf8')))));
  const missed = [];
  for (const merge of [...new Set(reds.map(([c]) => c))]) {
    const tree = path.join(base, merge.slice(0, 8));
    fs.mkdirSync(tree);
    const tar = spawnSync('git', ['-C', REPO, 'archive', '--format=tar', merge, '--', '.', ':!.engram'], { maxBuffer: 512 * 1024 * 1024 });
    assert.strictEqual(tar.status, 0, String(tar.stderr));
    const x = spawnSync('tar', ['-x', '-C', tree], { input: tar.stdout });
    assert.strictEqual(x.status, 0, String(x.stderr));
    const diff = gitOut(['diff', '--name-only', '--no-renames', `${merge}^1`, merge]);
    assert.strictEqual(diff.status, 0, diff.stderr);
    const all = diff.stdout.split('\n').filter(Boolean);
    const code = all.filter((f) => !f.endsWith('.md') || /^(agents|skills|packs)\//.test(f));
    fs.writeFileSync(path.join(tree, '..', `${merge}-all.txt`), `${all.join('\n')}\n`);
    fs.writeFileSync(path.join(tree, '..', `${merge}-code.txt`), `${code.join('\n')}\n`);
    const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(tree, 'scripts', 'tests', 'suites.json'), '--scripts', path.join(tree, 'scripts'),
      '--skills', SKILLS, '--changed', path.join(base, `${merge}-code.txt`), '--changed-with-docs', path.join(base, `${merge}-all.txt`),
      '--heavy', heavyFile, '--deps', '--nightly', path.join(base, 'nightly.json')], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /toca cómo se eligen las suites/, `${merge}: el caso no mide nada si el cambio toca el selector (corre todo)`);
    const run = r.stdout.split('\n').filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.slice(4)));
    // que --deps esté saltando algo en ese árbol: si corriera todo, el caso pasaría sin medir nada
    assert.ok(r.stdout.split('\n').some((l) => DEPS_SKIP.test(l)), `${merge}: --deps no salteó ninguna suite — el caso no mide nada\n${r.stderr}`);
    for (const [c, suite, why] of reds) if (c === merge && !namesOf(suite).some((n) => run.includes(n))) missed.push(`${suite} (${merge.slice(0, 8)}: ${why})`);
    fs.rmSync(tree, { recursive: true, force: true });
  }
  return missed;
}

// Rearmar los árboles cuesta ~25 s: T17 y T27 comparten una sola corrida sobre todos los casos.
let historyResult = null;
const historyAll = () => historyResult || (historyResult = historyMissed(HISTORY_REDS));

test('T17 SuiteDeps_HistoryReds_WouldHaveRun — cada rojo real del nocturno con su merge causante habría corrido en la rama', { skip: NO_RULE || NO_HISTORY }, () => {
  assert.deepStrictEqual(historyAll(), [], 'rojos del nocturno que --deps habría salteado en la rama');
});

test('T11 — un reads_md que no es true ni false es un archivo roto: corre todo', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavy: true });
  const file = path.join(dir, 'scripts', 'ci', 'heavy-suites.json');
  const h = JSON.parse(fs.readFileSync(file, 'utf8'));
  h.suites['export-real.test.sh'].reads_md = 'si';
  fs.writeFileSync(file, JSON.stringify(h));
  const p = depsPlan(dir, ['adapters/x.json'], { deps: false });
  assert.strictEqual(p.skip.length, 0, p.err);
  assert.match(p.err, /reads_md/);
});

// Las pesadas también se eligen por lo que usan. Corren si el cambio toca sus
// patrones, la red de `shared` o lo que su código usa (scripts/ci/suite-deps.js). Cada pesada declara `deps`: sin poner,
// el grafo entero; `false`, sólo sus patrones (las que recorren lo que se publica o se instala); `"graph"`, el grafo sin
// el «depende de todo» de un `ls-files`/`grep` que corre sobre un repo de juguete. Sin --deps utilizable corren todas.
const HEAVY_DEPS_SKIP = /\tel cambio no toca lo que mide \([^)]*heavy-suites\.json\) ni nada de lo que usa su código \(scripts\/ci\/suite-deps\.js\): la corre el banco nocturno$/;
const HEAVIES = ['export-real.test.sh', 'harness-plan.test.sh', 'clean-machine.test.sh', 'harness-profile.test.sh', 'harness-channel.test.sh', 'prod-access-guard.test.sh'];
const skipOf = (p, name) => p.skip.find((s) => s.startsWith(`SKIP\t${name}\t`)) || '';

test('T24 SuiteDeps_HeavyRunsOnlyIfItUsesTheChange — la pesada del laboratorio corre por lo que usa, no por la publicación', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  // un .json de la publicación no arrastra a todas las pesadas por `shared`
  const pub = depsPlan(dir, ['scripts/publishing/allow.json']);
  assert.ok(pub.run.includes('export-real.test.sh'), `la copia pública lo usa: corre\n${pub.err}`);
  assert.match(skipOf(pub, 'harness-plan.test.sh'), HEAVY_DEPS_SKIP, `la del laboratorio no lo usa: se saltea, con el motivo\n${pub.skip.join('\n')}`);
  // lo que la pesada usa (su código lo nombra) la corre aunque no esté en sus patrones ni en la red
  const lib = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(lib.run.includes('harness-plan.test.sh'), `scripts/lib/util.js: la del laboratorio lo usa, corre\n${lib.skip.join('\n')}`);
  // `deps: false`: sólo sus patrones — lo que su código nombra no la corre, lo de sus patrones sí
  assert.match(skipOf(lib, 'clean-machine.test.sh'), /\tel cambio no toca lo que mide \([^)]*heavy-suites\.json\): la corre el banco nocturno$/, 'deps: false no mira el grafo');
  assert.ok(depsPlan(dir, ['scripts/hooks/nuevo.js']).run.includes('clean-machine.test.sh'), 'deps: false corre por sus patrones');
  // `deps: "graph"`: el `ls-files` de su laboratorio no la hace depender de todo; lo que nombra, sí la corre
  assert.match(skipOf(lib, 'harness-profile.test.sh'), HEAVY_DEPS_SKIP, `"graph": no depende de todo\n${lib.skip.join('\n')}`);
  assert.ok(depsPlan(dir, ['scripts/hooks/guard-lib.js']).run.includes('harness-profile.test.sh'), '"graph": lo que carga un guion que nombra la corre');
  // la misma suite sin el campo sigue dependiendo de todo (el lector no sabe que el repo es de juguete)
  assert.ok(lib.run.includes('harness-channel.test.sh'), 'sin `deps`, un ls-files en la suite la corre siempre');
});

test('T25 SuiteDeps_HeavySharedNet_StillRuns — la red corre todas; sin --deps utilizable, también', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  const net = depsPlan(dir, ['scripts/setup/install.sh']);
  for (const n of HEAVIES) assert.ok(net.run.includes(n), `un cambio en la red (scripts/setup/**): ${n} corre\n${net.skip.join('\n')}`);
  // sin --deps, sin foto, con la foto vieja o tocando la selección: los patrones solos no alcanzan, corren todas
  const cases = [
    [depsPlan(dir, ['scripts/publishing/allow.json'], { deps: false }), 'sin --deps'],
    [depsPlan(dir, ['scripts/publishing/allow.json'], { photo: false }), 'sin foto nocturna'],
    [depsPlan(dir, ['scripts/publishing/allow.json', 'scripts/ci/suite-deps.js']), 'el cambio toca la selección'],
  ];
  nightly(dir, { complete: false, ageHours: 10 });
  cases.push([depsPlan(dir, ['scripts/publishing/allow.json']), 'foto incompleta']);
  for (const [p, why] of cases) {
    for (const n of HEAVIES) assert.ok(p.run.includes(n), `${why}: ${n} corre\n${p.skip.join('\n')}\n${p.err}`);
    assert.match(p.err, /sin --deps utilizable, \d+ pesada\(s\) que no tocan lo que miden corren igual: sus patrones ya no alcanzan solos \(/, `${why}: y lo dice`);
  }
  // `deps` con otro valor: el archivo está roto, corre todo y se dice
  nightly(dir, { complete: true, ageHours: 10 });
  const file = path.join(dir, 'scripts', 'ci', 'heavy-suites.json');
  const h = JSON.parse(fs.readFileSync(file, 'utf8'));
  h.suites['harness-plan.test.sh'].deps = 'a veces';
  fs.writeFileSync(file, JSON.stringify(h));
  const broken = depsPlan(dir, ['scripts/publishing/allow.json']);
  assert.strictEqual(broken.skip.length, 0, broken.err);
  assert.match(broken.err, /«harness-plan\.test\.sh» trae «deps» que no es true, false ni "graph"/);
});

test('T27 SuiteDeps_HistoryHeavyReds_WouldHaveRun — los rojos de pesadas de la historia, con la red achicada', { skip: NO_RULE || NO_HISTORY }, () => {
  const real = JSON.parse(fs.readFileSync(HEAVY_FILE, 'utf8'));
  for (const p of ['scripts/lib/**', 'scripts/publishing/**', 'pipelines/**', 'skills/**', 'agents/**']) {
    assert.ok(!real.shared.patterns.includes(p), `la contraprueba mide la red achicada: ${p} ya no está en shared`);
  }
  // una pesada partida cuenta por sus partes, como la juzga historyMissed en el árbol viejo
  const heavy = heavyWithWholeFiles(real);
  const heavyReds = HISTORY_REDS.filter(([, suite]) => namesOf(suite).some((n) => heavy.suites[n]));
  // tres: el instalador, la máquina limpia y el freno de producción
  assert.ok(heavyReds.length >= 3, `los rojos de pesadas de la historia (${heavyReds.length})`);
  const missed = historyAll().filter((m) => heavyReds.some(([, suite]) => m.startsWith(`${suite} (`)));
  assert.deepStrictEqual(missed, [], 'rojos de pesadas que la rama habría salteado con la red achicada');
});

test('T38 SuiteDeps_ManualModePrintsDepsAndVerdict — el modo a mano lista lo que usa y dice si el cambio la toca', () => {
  const dir = depsRepo();
  const tool = path.join(dir, 'scripts', 'ci', 'suite-deps.js');
  const run = (...a) => spawnSync(process.execPath, [tool, ...a], { encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'ch.txt'), 'scripts/lib/util.js\n');
  const hit = run(dir, 'scripts/tests/a.test.js', '--changed', path.join(dir, 'ch.txt'));
  assert.strictEqual(hit.status, 0, hit.stderr);
  assert.match(hit.stdout, /^scripts\/tests\/a\.test\.js: \d+ archivo\(s\), \d+ carpeta\(s\)$/m);
  assert.match(hit.stdout, /^ {2}archivo {2}scripts\/lib\/util\.js$/m, 'lista lo que carga');
  assert.match(hit.stdout, /^el cambio la toca: corre$/m);
  fs.writeFileSync(path.join(dir, 'ch.txt'), 'scripts/sin-uso.js\n');
  assert.match(run(dir, 'scripts/tests/a.test.js', '--changed', path.join(dir, 'ch.txt')).stdout, /^el cambio no la toca$/m);
  assert.match(run(dir, 'scripts/tests/c.test.js').stdout, /TODO el repo \(lista los archivos\)/, 'la que lista el repo lo dice');
  const usage = run();
  assert.strictEqual(usage.status, 2);
  assert.match(usage.stderr, /^uso: suite-deps\.js/);
});

// Las carpetas de datos no eligen pesadas por el grafo
// (`deps_ignore`); un borrado de un .md se busca también para la pesada que mira .md; un `"graph"` cuyo código cambió
// (`graph_whole_lines` no coincide) vuelve a depender de todo y lo dice.
test('5b SuiteDeps_HeavyDataFoldersDoNotChoose — .engram/ y .advisors/ no corren pesadas por lo que su código nombra', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  for (const f of ['.advisors/dod-runtime/keep.md', '.advisors/pipeline-runs/x/findings.json', '.engram/manifest.json']) {
    const p = depsPlan(dir, [f], { docs: [f] });
    assert.match(skipOf(p, 'harness-plan.test.sh'), HEAVY_DEPS_SKIP, `${f}: la del laboratorio no corre por una carpeta de datos\n${p.skip.join('\n')}\n${p.err}`);
  }
  // espejo: lo que sí usa, la sigue corriendo
  assert.ok(depsPlan(dir, ['scripts/lib/util.js']).run.includes('harness-plan.test.sh'));
  // y una pesada que pone esa carpeta en sus patrones, corre
  const file = path.join(dir, 'scripts', 'ci', 'heavy-suites.json');
  const h = JSON.parse(fs.readFileSync(file, 'utf8'));
  h.suites['harness-plan.test.sh'].patterns.push('.engram/**');
  fs.writeFileSync(file, JSON.stringify(h));
  assert.ok(depsPlan(dir, ['.engram/manifest.json']).run.includes('harness-plan.test.sh'), 'en sus patrones: corre');
});

test('5b SuiteDeps_HeavyThatReadsMd_DeletedMdRuns — borrar o mover una guía que la pesada lee la corre', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  fs.rmSync(path.join(dir, 'guides', 'guard.md'));
  const p = depsPlan(dir, ['scripts/lib/util.js'], { docs: ['scripts/lib/util.js', 'guides/guard.md', 'guides/guard-nueva.md'] });
  assert.ok(p.run.includes('prod-access-guard.test.sh'), `la guía que lee ya no está: corre\n${p.skip.join('\n')}`);
  // espejo: con la guía en su lugar y sin tocarla, se saltea
  fs.writeFileSync(path.join(dir, 'guides', 'guard.md'), '# guía\n');
  assert.match(skipOf(depsPlan(dir, ['scripts/lib/util.js'], { docs: ['scripts/lib/util.js'] }), 'prod-access-guard.test.sh'), HEAVY_DEPS_SKIP);
});

test('SuiteDeps_GraphLinesChanged_DependsOnEverythingAndSaysSo — un «graph» cuyo código cambió vuelve a depender de todo', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  assert.match(skipOf(depsPlan(dir, ['scripts/lib/util.js']), 'harness-profile.test.sh'), HEAVY_DEPS_SKIP, 'con el número de hoy: graph');
  fs.appendFileSync(path.join(dir, 'scripts', 'tests', 'harness-profile.test.sh'), 'git ls-files "$RAIZ" | wc -l\n');
  const p = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(p.run.includes('harness-profile.test.sh'), `una línea nueva que recorre el repo: depende de todo\n${p.skip.join('\n')}`);
  assert.match(p.err, /harness-profile\.test\.sh: graph_whole_lines dice 1 y su código tiene 2 línea\(s\) que recorren el repo: depende de todo hasta que alguien la revise/);
});

// Los caminos de error de los dos campos nuevos y de la revisión del «graph».
test('SuiteDeps_HeavyNewFieldsBrokenOrUnreadable_RunEverythingAndSaySo — deps_ignore o graph_whole_lines mal escritos, un graph sin número o ilegible', { skip: NO_RULE }, () => {
  const file = (dir) => path.join(dir, 'scripts', 'ci', 'heavy-suites.json');
  const edit = (dir, fn) => { const h = JSON.parse(fs.readFileSync(file(dir), 'utf8')); fn(h); fs.writeFileSync(file(dir), JSON.stringify(h)); };
  // archivo roto: corre todo y nombra la clave
  for (const [fn, why] of [
    [(h) => { h.deps_ignore = { patterns: '.engram/**' }; }, /«deps_ignore» no trae una lista «patterns»/],
    [(h) => { h.deps_ignore = { patterns: ['/abs/**'] }; }, /«deps_ignore» trae patrones que no se pueden interpretar/],
    [(h) => { h.suites['harness-profile.test.sh'].graph_whole_lines = '1'; }, /«harness-profile\.test\.sh» trae «graph_whole_lines» que no es un entero desde 0/],
    [(h) => { h.suites['harness-profile.test.sh'].graph_whole_sha = 'abc'; }, /«harness-profile\.test\.sh» trae «graph_whole_sha» que no son 12 caracteres hexadecimales/],
  ]) {
    const dir = depsRepo({ heavyDeps: true });
    edit(dir, fn);
    const p = depsPlan(dir, ['scripts/lib/util.js']);
    assert.strictEqual(p.skip.length, 0, `${why}: corre todo\n${p.err}`);
    assert.match(p.err, why);
  }
  // un «graph» sin número: depende de todo y lo dice
  const none = depsRepo({ heavyDeps: true });
  edit(none, (h) => { delete h.suites['harness-profile.test.sh'].graph_whole_lines; });
  const n = depsPlan(none, ['scripts/lib/util.js']);
  assert.ok(n.run.includes('harness-profile.test.sh'), `sin graph_whole_lines: corre\n${n.skip.join('\n')}`);
  assert.match(n.err, /harness-profile\.test\.sh: graph_whole_lines dice nada y su código tiene 1 línea\(s\) que recorren el repo: depende de todo/);
});

test('SuiteDeps_GraphSuiteUnreadable_RunsAndSaysSo — un «graph» cuyo archivo no se deja leer corre', { skip: NO_RULE || (!CAN_LOCK && 'NO MEDIDO — sin permisos POSIX para dejar un archivo ilegible (Windows o root)') }, () => {
  const dir = depsRepo({ heavyDeps: true });
  const suite = path.join(dir, 'scripts', 'tests', 'harness-profile.test.sh');
  fs.chmodSync(suite, 0o000);
  try {
    const p = depsPlan(dir, ['scripts/lib/util.js']);
    assert.ok(p.run.includes('harness-profile.test.sh'), `ilegible: corre\n${p.skip.join('\n')}`);
    assert.match(p.err, /harness-profile\.test\.sh: graph_whole_lines dice 1 y su código tiene ¿\?/);
  } finally {
    fs.chmodSync(suite, 0o644);
  }
});

// El «graph» se revisa por el contenido de esas líneas, no sólo por cuántas son.
test('SuiteDeps_GraphLineReplaced_DependsOnEverythingAndSaysSo — reemplazar una línea que recorre el repo por otra, mismo número', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  const suite = path.join(dir, 'scripts', 'tests', 'harness-profile.test.sh');
  const before = depsPlan(dir, ['scripts/lib/util.js']);
  assert.match(skipOf(before, 'harness-profile.test.sh'), HEAVY_DEPS_SKIP, `con la huella de hoy: graph\n${before.err}`);
  fs.writeFileSync(suite, fs.readFileSync(suite, 'utf8').replace('harness_lab_git "$LAB" ls-files', 'git -C "$RAIZ" ls-files'));
  const p = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(p.run.includes('harness-profile.test.sh'), `la línea cambió (mismo número): depende de todo\n${p.skip.join('\n')}`);
  assert.match(p.err, /harness-profile\.test\.sh: las líneas que recorren el repo cambiaron \(graph_whole_sha\): depende de todo hasta que alguien la revise/);
});

// ── las que pasan de 45 s y van al nocturno no corren en la rama ──────────────────────────
const OVER_SKIP = /^SKIP\t[^\t]+\tpasa de 45 s: la corre el nocturno$/;
const overOf = (suites) => ({ limit_seconds: 45, weight_set: 'pr', suites });
const TO_NIGHTLY = { nightly: true, why: 'un solo paso largo que no se parte: la corre el banco nocturno' };

test('T29 SuitesOverLimit_NightlyOnes_SkippedInBranch — una suite marcada «nightly» se saltea aunque el cambio la toque, con su motivo', { skip: NO_RULE }, () => {
  const dir = depsRepo({ gated: true, heavy: true });
  // (1) una común, que el cambio toca por lo que carga y por ella misma
  const over = overOf({ 'a.test.js': TO_NIGHTLY });
  for (const changed of [['scripts/lib/util.js'], ['scripts/tests/a.test.js']]) {
    const p = depsPlan(dir, changed, { over });
    assert.ok(!p.run.includes('a.test.js'), `${changed}: no corre en la rama\n${p.err}`);
    assert.match(skipOf(p, 'a.test.js'), OVER_SKIP, `${changed}: el motivo exacto`);
  }
  // el espejo: sin la marca, ese mismo cambio la corre; y otra suite no se entera
  assert.ok(depsPlan(dir, ['scripts/lib/util.js'], { over: overOf({}) }).run.includes('a.test.js'), 'sin la marca corre');
  assert.ok(depsPlan(dir, ['scripts/publishing/export.js'], { over }).run.includes('d.test.js'), 'las demás siguen su criterio');
  // (2) una con criterio propio y una pesada, tocadas en lo que miden
  const p2 = depsPlan(dir, ['scripts/hooks/guard.js', 'scripts/publishing/export.js'], { over: overOf({ 'g.test.js': TO_NIGHTLY, 'export-real.test.sh': TO_NIGHTLY }) });
  assert.match(skipOf(p2, 'g.test.js'), OVER_SKIP, 'la de gate_only_when_touching');
  assert.match(skipOf(p2, 'export-real.test.sh'), OVER_SKIP, 'la pesada');
  assert.doesNotMatch(p2.err, /export-real\.test\.sh, que no está en suites\.json/, 'la pesada salteada no se da por renombrada');
  // (3) una excepción firmada NO saltea: la suite corre como siempre
  const signed = overOf({ 'a.test.js': { exception: { signed_by: 'el dueño del arnés', date: '2026-10-07', why: 'espera al laboratorio común' } } });
  assert.ok(depsPlan(dir, ['scripts/lib/util.js'], { over: signed }).run.includes('a.test.js'), 'con excepción firmada corre');
});

test('T29 — sin saber qué cambió corre también la del nocturno; y con el plan vacío, la del nocturno sigue salteada', { skip: NO_RULE }, () => {
  // sin la suite que lista el repo entero, que corre siempre: así el plan puede quedar vacío
  const dir = depsRepo({ whole: false });
  const over = overOf({ 'a.test.js': TO_NIGHTLY });
  const all = depsPlan(dir, [], { list: false, over });
  assert.ok(all.run.includes('a.test.js'), `sin lista de cambios no se saltea nada\n${all.skip.join('\n')}`);
  // caso (f): nadie usa lo que cambió → corre todo, menos lo que la rama no corre nunca
  const nobody = depsPlan(dir, ['scripts/sin-uso.js'], { over });
  assert.match(nobody.err, /con --deps no quedaba ninguna suite: corre todo/);
  assert.ok(!nobody.run.includes('a.test.js') && nobody.run.includes('b.test.sh'), `corre todo salvo la del nocturno: ${nobody.run}`);
  assert.match(skipOf(nobody, 'a.test.js'), OVER_SKIP);
});

test('T29 — una lista que no se deja leer, mal formada o que no está no saltea ninguna, y se dice', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  for (const [what, over] of [
    ['no es JSON', '{ "suites": '],
    ['una excepción sin firma', overOf({ 'a.test.js': TO_NIGHTLY, 'b.test.sh': { exception: { date: '2026-10-07', why: 'x' } } })],
    ['no está', false],
  ]) {
    const p = depsPlan(dir, ['scripts/lib/util.js'], { over });
    assert.ok(p.run.includes('a.test.js'), `${what}: la marcada corre igual`);
    assert.match(p.err, /suites-over-limit\.json.*no salteo ninguna por el límite/, `${what}: se dice\n${p.err}`);
  }
});

// ── una PARTE se elige por su archivo entero ─────────────
// Una suite partida es un archivo entero con todas sus pruebas y N partes de una línea. Lo registrado son las partes,
// y el selector no las puede mirar como si fueran toda la suite: «la propia suite» es el archivo entero, y el lector
// de dependencias arranca en el entero (con todos sus niveles y su «recorre el repo entero»), no en la parte.
// Sin esto, editar el archivo entero de una suite partida saltea sus partes, y una partida sin criterio propio deja
// de correr con cambios en lo que su código usa.
const PARTS_LIB = path.resolve(__dirname, 'lib');
function partsRepo() {
  const dir = depsRepo({ whole: false });
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  for (const f of ['suite-parts.js', 'suite-parts.sh']) put(`scripts/tests/lib/${f}`, fs.readFileSync(path.join(PARTS_LIB, f), 'utf8'));
  put('scripts/tests/suite-parts.json', JSON.stringify({ suites: { 'gated.test.js': { parts: 2, seconds: {} }, 'plain.test.js': { parts: 2, seconds: {} } } }));
  // con criterio propio (gate_only_when_touching) · sin criterio: nombra un guion que carga otro · una que recorre el
  // repo entero · una pesada. Las partes, de UNA línea y sin comentario: quien las ata al entero es su nombre.
  put('scripts/tests/gated.test.js', "const test = require('./lib/suite-parts.js').test;\nconst e = path.join(ROOT, 'scripts', 'publishing', 'export.js');\n");
  put('scripts/tests/plain.test.js', "const test = require('./lib/suite-parts.js').test;\nspawnSync('node', ['scripts/hooks/guard.js']);\nspawnSync('bash', ['scripts/setup/install.sh']);\n");
  put('scripts/setup/install.sh', 'node "$RAIZ/scripts/sin-uso.js"\n');
  put('scripts/tests/lister.test.sh', '. "$DIR/lib/suite-parts.sh"\nsuite_parts 2\nif suite_part 1; then git -C "$RAIZ" ls-files; fi\nif suite_part 2; then echo b; fi\n');
  put('scripts/tests/heavyp.test.sh', '. "$DIR/lib/suite-parts.sh"\nsuite_parts 2\nif suite_part 1; then node "$RAIZ/scripts/hooks/guard.js"; fi\nif suite_part 2; then echo b; fi\n');
  const added = [];
  for (const [base, gate] of [['gated.test.js', ['scripts/setup/**']], ['plain.test.js', null], ['lister.test.sh', null], ['heavyp.test.sh', null]]) {
    for (const k of [1, 2]) {
      const part = base.replace(/\.test\./, `.p${k}.test.`);
      put(`scripts/tests/${part}`, base.endsWith('.js') ? "require('./lib/suite-parts.js').runPart(__filename);\n"
        : `#!/usr/bin/env bash\nSUITE_PART=${k}/2 exec bash "$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)/${base}"\n`);
      added.push({ raiz: 'arnes', ruta: `tests/${part}`, requiere: [], ...(gate ? { gate_only_when_touching: gate } : {}) });
    }
  }
  const suitesFile = path.join(dir, 'scripts/tests/suites.json');
  const suites = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
  suites.diarias.push(...added);
  fs.writeFileSync(suitesFile, JSON.stringify(suites));
  // la pesada: sus partes llevan sólo su propio archivo como patrón (el entero NO está entre los patrones)
  fs.writeFileSync(path.join(dir, 'scripts/ci/heavy-suites.json'), JSON.stringify({ shared: { patterns: ['scripts/nada/**'] }, suites: {
    'heavyp.p1.test.sh': { patterns: ['scripts/tests/heavyp.p1.test.sh'] }, 'heavyp.p2.test.sh': { patterns: ['scripts/tests/heavyp.p2.test.sh'] } } }));
  return dir;
}
const partsOf = (p, stem) => p.run.filter((n) => n.startsWith(`${stem}.p`)).sort();
const both = (stem, ext) => [`${stem}.p1.test.${ext}`, `${stem}.p2.test.${ext}`];

test('5b SuiteParts_WholeFileTouched_RunsItsParts — editar el archivo entero corre sus partes: con criterio propio, sin él, y pesada', { skip: NO_RULE }, () => {
  const dir = partsRepo();
  for (const [changed, stem, ext, why] of [
    [['scripts/tests/gated.test.js'], 'gated', 'js', 'con gate_only_when_touching: antes las dos partes salían SKIP'],
    [['scripts/tests/plain.test.js'], 'plain', 'js', 'sin criterio propio'],
    [['scripts/tests/lister.test.sh'], 'lister', 'sh', 'de consola'],
    [['scripts/tests/heavyp.test.sh'], 'heavyp', 'sh', 'pesada, sin el entero entre sus patrones'],
  ]) {
    const p = depsPlan(dir, changed);
    assert.deepStrictEqual(partsOf(p, stem), both(stem, ext), `${why} (${changed})\n${p.skip.join('\n')}\n${p.err}`);
  }
  // sin --deps, la de criterio propio también: ese camino no pasa por las dependencias
  assert.deepStrictEqual(partsOf(depsPlan(dir, ['scripts/tests/gated.test.js'], { deps: false }), 'gated'), both('gated', 'js'), 'sin --deps');
});

test('5b SuiteParts_PartsMachineryTouched_RunsEveryPart — cambiar el reparto o la biblioteca de partes corre las partes que dependen de eso', { skip: NO_RULE }, () => {
  const dir = partsRepo();
  const registry = depsPlan(dir, ['scripts/tests/suite-parts.json']);
  assert.deepStrictEqual(partsOf(registry, 'gated'), both('gated', 'js'), `el reparto (suite-parts.json), con criterio propio\n${registry.skip.join('\n')}`);
  assert.deepStrictEqual(partsOf(registry, 'plain'), both('plain', 'js'), 'el reparto, sin criterio');
  const libJs = depsPlan(dir, ['scripts/tests/lib/suite-parts.js']);
  assert.deepStrictEqual([...partsOf(libJs, 'gated'), ...partsOf(libJs, 'plain')], [...both('gated', 'js'), ...both('plain', 'js')], `la biblioteca de Node\n${libJs.skip.join('\n')}`);
  const libSh = depsPlan(dir, ['scripts/tests/lib/suite-parts.sh']);
  assert.deepStrictEqual([...partsOf(libSh, 'heavyp'), ...partsOf(libSh, 'lister')], [...both('heavyp', 'sh'), ...both('lister', 'sh')], `la biblioteca de consola\n${libSh.skip.join('\n')}`);
});

test('5b SuiteParts_DepsAreTheWholeFiles — una parte depende de lo que usa su archivo entero, a la misma profundidad que una suite sin partir', { skip: NO_RULE }, () => {
  const dir = partsRepo();
  // el entero nombra guard.js, que carga guard-lib.js: desde la parte eso queda un nivel más abajo y tiene que seguirse
  const lib = depsPlan(dir, ['scripts/hooks/guard-lib.js']);
  assert.deepStrictEqual(partsOf(lib, 'plain'), both('plain', 'js'), `lo que carga un guion que el entero nombra\n${lib.skip.join('\n')}`);
  assert.deepStrictEqual(partsOf(lib, 'heavyp'), both('heavyp', 'sh'), 'la pesada, por lo que usa su entero');
  assert.deepStrictEqual(partsOf(lib, 'gated'), [], 'la de criterio propio sigue su criterio: no toca scripts/setup/**');
  // el entero nombra install.sh: lo que ESE guion nombra (sin-uso.js) cuenta, como en una suite sin partir
  const named = depsPlan(dir, ['scripts/sin-uso.js']);
  assert.deepStrictEqual(partsOf(named, 'plain'), both('plain', 'js'), `lo que nombra un guion que el entero nombra\n${named.skip.join('\n')}`);
  // el entero recorre el repo (ls-files): sus partes dependen de todo, como dependía él
  const any = depsPlan(dir, ['scripts/publishing/export.js']);
  assert.deepStrictEqual(partsOf(any, 'lister'), both('lister', 'sh'), `la que lista el repo corre con cualquier cambio\n${any.skip.join('\n')}`);
  // y el espejo: lo que el entero no usa no corre sus partes
  assert.deepStrictEqual(partsOf(any, 'plain'), [], 'un cambio que el entero no usa no la corre');
  assert.deepStrictEqual(partsOf(any, 'heavyp'), [], 'ni a la pesada');
});

// Caso: el archivo entero BORRADO o movido en el mismo cambio. Las partes siguen registradas
// y ya no tienen qué cargar: tienen que correr (y salir rojas), no saltearse hasta el nocturno.
test('5b SuiteParts_WholeFileDeleted_RunsItsParts — borrar o mover el archivo entero corre sus partes, que quedaron sin qué cargar', { skip: NO_RULE }, () => {
  for (const [stem, ext] of [['gated', 'js'], ['plain', 'js'], ['heavyp', 'sh']]) {
    const dir = partsRepo();
    fs.rmSync(path.join(dir, 'scripts', 'tests', `${stem}.test.${ext}`));
    const p = depsPlan(dir, [`scripts/tests/${stem}.test.${ext}`]);
    assert.deepStrictEqual(partsOf(p, stem), both(stem, ext), `${stem}: el entero se fue\n${p.skip.join('\n')}\n${p.err}`);
  }
});

// Qué ES una parte no lo dice sólo el nombre.
test('5b SuiteParts_NameLooksLikeAPartButIsNot_KeepsItsOwnDeps — una suite que sólo se LLAMA como una parte se mira por su propio código', { skip: NO_RULE }, () => {
  const dir = partsRepo();
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  // una suite común y corriente que se llama odd.p1.test.js, al lado de un odd.test.js que no tiene nada que ver
  put('scripts/tests/odd.p1.test.js', "require('../lib/util.js');\n");
  put('scripts/tests/odd.test.js', "const e = path.join(ROOT, 'scripts', 'publishing', 'export.js');\n");
  const suitesFile = path.join(dir, 'scripts/tests/suites.json');
  const suites = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
  suites.diarias.push({ raiz: 'arnes', ruta: 'tests/odd.p1.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/odd.test.js', requiere: [] });
  fs.writeFileSync(suitesFile, JSON.stringify(suites));
  const mine = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(mine.run.includes('odd.p1.test.js'), `usa util.js de verdad: antes se la ataba a odd.test.js y salía SKIP\n${mine.skip.join('\n')}`);
  const theirs = depsPlan(dir, ['scripts/publishing/export.js']);
  assert.ok(!theirs.run.includes('odd.p1.test.js') && theirs.run.includes('odd.test.js'), 'y lo que usa la otra no la corre a ella');
});

test('5b SuiteParts_PartFileMissing_Runs — una parte registrada que no está en disco corre (y quien la corre dice «NO se midió»), aunque su entero esté', { skip: NO_RULE }, () => {
  const dir = partsRepo();
  fs.rmSync(path.join(dir, 'scripts/tests/plain.p1.test.js'));
  const p = depsPlan(dir, ['scripts/publishing/export.js']);
  assert.ok(p.run.includes('plain.p1.test.js'), `la que falta corre\n${p.skip.join('\n')}`);
  assert.ok(!p.run.includes('plain.p2.test.js'), 'la que está sigue su criterio');
});

test('5b SuiteParts_SkillsRoot_WholeFileTouched_RunsItsParts — una suite partida de la carpeta de skills también se mira por su archivo entero', { skip: NO_RULE }, () => {
  const PARTE = 'tycon-pipeline/scripts/tests/sk.p1.test.js';
  const w = workClone({ suites: { diarias: [
    { raiz: 'arnes', ruta: 'tests/fast.test.js', requiere: [] },
    { raiz: 'agent-skills', ruta: PARTE, requiere: [], gate_only_when_touching: ['scripts/publishing/**'] },
  ] } });
  const put = (rel, body) => { const f = path.join(w.clone, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put(`skills/${PARTE}`, "require('./lib/suite-parts.js').runPart(__filename);\n");
  put('skills/tycon-pipeline/scripts/tests/sk.test.js', "const test = require('./lib/suite-parts.js').test;\n");
  const other = plan(w, { changed: ['guides/x.md'] });
  assert.match(other.skip.join('\n'), /^SKIP\tsk\.p1\.test\.js\t/m, 'lo que no la toca la difiere');
  const whole = plan(w, { changed: ['skills/tycon-pipeline/scripts/tests/sk.test.js'] });
  assert.ok(whole.run.includes(path.join(w.clone, 'skills', PARTE)), `editar el entero corre la parte\n${whole.skip.join('\n')}`);
});

// --groups-alone: la CI de GitHub no tiene foto nocturna, así que --deps no se puede usar. Con esta opción las suites de
// un grupo (`"group"` en heavy-suites.json) se eligen sólo por los patrones del grupo y los suyos, que es todo su criterio;
// el resto de las pesadas corre como sin --deps. Tocar cómo se elige corre todo.
function groupRepo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-group-')));
  clones.push(dir);
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('scripts/ci/suites-for-change.js', fs.readFileSync(SCRIPT, 'utf8'));
  for (const f of ['skills-dir.js', 'canonical-path.js', 'legacy-names.js', 'clean-git-env.js']) put(`scripts/lib/${f}`, fs.readFileSync(path.join(LIB, f), 'utf8'));
  for (const n of ['fast.test.js', 'inst.test.sh', 'pub.test.sh']) put(`scripts/tests/${n}`, 'echo x\n');
  put('scripts/tests/suites.json', JSON.stringify({ diarias: ['fast.test.js', 'inst.test.sh', 'pub.test.sh'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] })), semanales: [] }));
  put('scripts/ci/heavy-suites.json', JSON.stringify({
    groups: { installer: { patterns: ['scripts/setup/**'] } },
    suites: {
      'inst.test.sh': { group: 'installer', patterns: ['scripts/tests/inst.test.sh'] },
      'pub.test.sh': { patterns: ['scripts/publishing/**'], deps: false, shared: false },
    },
  }));
  return dir;
}
function groupPlan(dir, changed, { alone = true, direct = false } = {}) {
  const args = [path.join(dir, 'scripts', 'ci', 'suites-for-change.js'), '--suites', path.join(dir, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(dir, 'scripts'), '--skills', SKILLS, '--heavy', path.join(dir, 'scripts', 'ci', 'heavy-suites.json')];
  if (changed) { fs.writeFileSync(path.join(dir, 'changed.txt'), `${changed.join('\n')}\n`); args.push('--changed', path.join(dir, 'changed.txt')); }
  if (alone) args.push('--groups-alone');
  if (direct) args.push('--direct', '--changed-with-docs', path.join(dir, 'changed.txt'));
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  return { run: lines.filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.slice(4))), skip: lines.filter((l) => l.startsWith('SKIP\t')), err: r.stderr };
}

test('SuitesForChange_GroupsAlone_SkipsTheGroupWhenTheChangeDoesNotTouchIt — sin --deps, las del grupo se eligen por sus patrones', { skip: NO_RULE }, () => {
  const dir = groupRepo();
  const other = groupPlan(dir, ['guides/x.md']);
  assert.match(other.skip.join('\n'), /^SKIP\tinst\.test\.sh\tel cambio no toca lo que mide \([^)]*heavy-suites\.json\): la corre el banco nocturno$/m, other.err);
  assert.ok(other.run.includes('pub.test.sh'), `una pesada sin grupo sigue corriendo sin --deps\n${other.skip.join('\n')}`);
  assert.ok(other.run.includes('fast.test.js'));
  assert.ok(groupPlan(dir, ['scripts/setup/a.sh']).run.includes('inst.test.sh'), 'tocar el instalador la corre');
  assert.ok(groupPlan(dir, ['scripts/tests/inst.test.sh']).run.includes('inst.test.sh'), 'tocar la suite misma la corre');
});

test('SuitesForChange_GroupsAlone_WhenInDoubtRuns — sin la opción, sin lista o tocando cómo se elige: corre', { skip: NO_RULE }, () => {
  const dir = groupRepo();
  assert.ok(groupPlan(dir, ['guides/x.md'], { alone: false }).run.includes('inst.test.sh'), 'sin --groups-alone, como hoy');
  assert.ok(groupPlan(dir, null).run.includes('inst.test.sh'), 'sin lista de cambios');
  for (const f of ['scripts/ci/heavy-suites.json', 'scripts/ci/suites-for-change.js']) {
    const p = groupPlan(dir, ['guides/x.md', f]);
    assert.ok(p.run.includes('inst.test.sh'), `tocar ${f} corre el grupo\n${p.skip.join('\n')}`);
  }
});

// ── `--direct`: cada pedido corre sólo las suites que NOMBRAN lo que tocó (su propio código lo menciona, o es la suite
// misma); la noche corre todas y es la red, suite por suite. La foto entera ya
// no tiene que estar completa —una suite que la noche no midió corre en el pedido—; sin foto de las últimas 36 h, o si el
// cambio toca cómo se elige, el pipeline, el instalador, el portón o los ganchos de git, corre todo.
const DIRECT_SKIP = /^SKIP\t[^\t]+\tsu código no nombra nada de lo que tocó el cambio: la corre el banco nocturno$/;
function nightlyRan(dir, { ran, unmeasured = [], ageHours = 10, complete = false }) {
  fs.writeFileSync(path.join(dir, 'nightly.json'), JSON.stringify({ kind: 'bash-tests', ts: new Date(Date.now() - ageHours * HOUR).toISOString(),
    complete, failures: unmeasured.map((n) => `${n}(no-medida)`), unmeasured: unmeasured.map((n) => `${n}(no-medida)`), ran }));
}
// `addedRemoved`: lo que el cambio agrega o borra; null = la validación no pudo calcularlo (no pasa la lista).
// `docs`: los .md del cambio; van, con lo de `changed`, en la lista entera (`--changed-with-docs`), como en la CI pública.
function directPlan(dir, changed, { photo = true, addedRemoved = [], queue = false, env = process.env, docs = null } = {}) {
  fs.writeFileSync(path.join(dir, 'changed.txt'), `${changed.join('\n')}\n`);
  const args = [path.join(dir, 'scripts', 'ci', 'suites-for-change.js'), '--suites', path.join(dir, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(dir, 'scripts'), '--skills', SKILLS, '--heavy', path.join(dir, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', path.join(dir, 'changed.txt'), '--direct'];
  if (docs) {
    fs.writeFileSync(path.join(dir, 'with-docs.txt'), `${changed.concat(docs).join('\n')}\n`);
    args.push('--changed-with-docs', path.join(dir, 'with-docs.txt'));
  }
  if (photo) args.push('--nightly', path.join(dir, 'nightly.json'));
  if (queue) args.push('--net-queue');
  if (addedRemoved) {
    fs.writeFileSync(path.join(dir, 'added-removed.txt'), addedRemoved.length ? `${addedRemoved.join('\n')}\n` : '');
    args.push('--added-removed', path.join(dir, 'added-removed.txt'));
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  return { run: lines.filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.slice(4))), skip: lines.filter((l) => l.startsWith('SKIP\t')), err: r.stderr };
}
const ALL4 = ['a.test.js', 'b.test.sh', 'c.test.js', 'd.test.js'];

test('Direct_RunsOnlyTheSuitesThatNameTheChange — lo que nombra su código, no lo que carga de segunda mano ni la que lista el repo', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  nightlyRan(dir, { ran: ALL4, complete: true });
  const cases = [
    // c recorre el repo: corre siempre (mira el contenido de cada archivo)
    [['scripts/lib/util.js'], ['a.test.js', 'c.test.js'], 'la suite que lo carga por su nombre'],
    [['scripts/hooks/guard-lib.js', 'scripts/lib/util.js'], ['a.test.js', 'c.test.js'], 'lo que carga un guion que la suite nombra: de segunda mano, no corre'],
    [['scripts/publishing/export.js'], ['c.test.js', 'd.test.js'], 'una ruta armada con path.join nombra el archivo'],
    [['scripts/tests/b.test.sh'], ['b.test.sh', 'c.test.js'], 'la suite misma'],
    [['scripts/old/gone.js'], ['b.test.sh', 'c.test.js'], 'un archivo borrado: corre la que lo nombra, y la que lista el repo', ['scripts/old/gone.js']],
  ];
  for (const [changed, want, why, addedRemoved] of cases) {
    const p = directPlan(dir, changed, { addedRemoved: addedRemoved || [] });
    assert.deepStrictEqual(p.run.sort(), want.sort(), `${why} (${changed})\n${p.err}`);
    for (const s of p.skip) assert.match(s, DIRECT_SKIP, `el motivo exacto (${why})`);
  }
});

test('Direct_ShortName_OnlyWithItsExtensionOrPath — un nombre de menos de 4 letras no se busca suelto', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'w.js'), 'module.exports = 9;\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'a.test.js'), "require('../lib/util.js'); const w = 1; // w suelta\n");
  nightlyRan(dir, { ran: ALL4, complete: true });
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/w.js', 'scripts/lib/util.js']).run.sort(), ['a.test.js', 'c.test.js'], 'la letra suelta no nombra el archivo');
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'd.test.js'), "require('../lib/w.js');\n");
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/w.js', 'scripts/lib/util.js']).run.sort(), ['a.test.js', 'c.test.js', 'd.test.js'], 'con su extensión sí');
});

test('Direct_NameInsideAnotherWord_DoesNotName — el nombre pegado a otra palabra no nombra el archivo; suelto, en su ruta o con comillas sí', { skip: NO_RULE }, () => {
  // 🔴 mutación: volver a buscar el nombre como pedazo de texto (lo de antes) → DATABASE, BASE_URL y estate.js hacen
  //    correr b, c y d; pedir la palabra entera también en el resto del renglón → $BASE o 'BASE' dejan
  //    de nombrar el archivo y la suite que lo lee de verdad se saltea.
  const dir = depsRepo();
  fs.mkdirSync(path.join(dir, 'scripts', 'tests', 'fixtures', 'lab'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'fixtures', 'lab', 'BASE'), 'x\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'state.js'), 'module.exports = 1;\n');
  const put = (n, t) => fs.writeFileSync(path.join(dir, 'scripts', 'tests', n), t);
  put('a.test.js', "require('../lib/util.js');\n");
  put('b.test.sh', 'DATABASE=1; echo "$BASE_URL"\n');
  put('c.test.js', "const e = 'lib/estate.js'; const f = 'statement.js';\n");
  put('d.test.js', "const db = 'MY_DATABASE';\n");
  nightlyRan(dir, { ran: ALL4, complete: true });
  // con util.js tocado, a.test.js corre (un plan vacío correría todo): las otras tres no nombran nada de lo tocado
  const lejos = directPlan(dir, ['scripts/tests/fixtures/lab/BASE', 'scripts/lib/state.js', 'scripts/lib/util.js']);
  assert.deepStrictEqual(lejos.run, ['a.test.js'], `sólo a.test.js nombra lo tocado\n${lejos.err}`);
  // la palabra entera, como la escribe una suite de verdad
  put('a.test.js', "const p = path.join(dir, 'BASE');\n");
  put('b.test.sh', 'cat "$LAB/fixtures/lab/BASE"\n');
  put('c.test.js', "require('../lib/state.js');\n");
  put('d.test.js', "const { x } = require('../lib/state');\n");
  const cerca = directPlan(dir, ['scripts/tests/fixtures/lab/BASE', 'scripts/lib/state.js']);
  assert.deepStrictEqual(cerca.run.sort(), ALL4, `las cuatro nombran lo tocado\n${cerca.err}`);
  // un archivo que de verdad se llama DATABASE lo nombra quien dice DATABASE
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'fixtures', 'lab', 'DATABASE'), 'x\n');
  put('b.test.sh', 'DATABASE=1\n');
  assert.ok(directPlan(dir, ['scripts/tests/fixtures/lab/DATABASE']).run.includes('b.test.sh'), 'DATABASE nombra a DATABASE');
});

test('Direct_StemOnlyAsAFileName — el nombre sin extensión suelto, como palabra, no nombra el archivo; escrito como el de un archivo sí', { skip: NO_RULE }, () => {
  // 🔴 mutación: volver a buscar el nombre sin extensión como palabra suelta → «repos» en prosa hace correr b, c y d (lo
  //    que hacía correr 378 suites por un repos.json); no aceptarlo tras una barra o una comilla → la que lo carga con
  //    require('../lib/repos') se saltea.
  const dir = depsRepo();
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'repos.json'), '{}\n');
  const put = (n, t) => fs.writeFileSync(path.join(dir, 'scripts', 'tests', n), t);
  put('a.test.js', "require('../lib/util.js');\n");
  put('b.test.sh', 'echo "los repos de la organización"\n');
  put('c.test.js', 'const repos = listar(); for (const r of repos) {}\n');
  put('d.test.js', '// recorre los repos hermanos\n');
  nightlyRan(dir, { ran: ALL4, complete: true });
  const suelto = directPlan(dir, ['scripts/lib/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(suelto.run, ['a.test.js'], `«repos» suelto no nombra repos.json\n${suelto.err}`);
  put('b.test.sh', 'cat "$ROOT/scripts/lib/repos.json"\n');
  put('c.test.js', "const r = require('../lib/repos');\n");
  put('d.test.js', "const f = path.join(lib, 'repos.json');\n");
  const cerca = directPlan(dir, ['scripts/lib/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(cerca.run.sort(), ALL4, `las cuatro lo nombran como archivo\n${cerca.err}`);
});

test('Direct_RepeatedName_NeedsItsFolder — un nombre que se repite en el repo cuenta con su carpeta, no solo', { skip: NO_RULE }, () => {
  // 🔴 mutación: contar el nombre repetido solo → b y c corren por otro repos.json; no aceptar la carpeta como palabra
  //    → la suite que arma la ruta con path.join se saltea; no aceptar la misma carpeta → la vecina que lo lee se saltea.
  const dir = depsRepo();
  fs.mkdirSync(path.join(dir, 'scripts', 'nightly', 'deps'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts', 'other'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'nightly', 'deps', 'repos.json'), '{}\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'other', 'repos.json'), '{}\n');
  for (const a of [['init', '-q'], ['add', '-A']]) assert.strictEqual(spawnSync('git', ['-C', dir, ...a]).status, 0, `git ${a[0]}`);
  const put = (n, t) => fs.writeFileSync(path.join(dir, 'scripts', 'tests', n), t);
  put('a.test.js', "require('../lib/util.js');\n");
  put('b.test.sh', 'cat "$X/other/repos.json"\n');
  put('c.test.js', "const f = 'repos.json';\n");
  put('d.test.js', "require('../lib/util.js');\n");
  nightlyRan(dir, { ran: ALL4, complete: true });
  const lejos = directPlan(dir, ['scripts/nightly/deps/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(lejos.run.sort(), ['a.test.js', 'd.test.js'], `el otro repos.json no cuenta\n${lejos.err}`);
  put('b.test.sh', 'cat "$X/deps/repos.json"\n');
  put('c.test.js', "const f = path.join(root, 'scripts', 'nightly', 'deps', 'repos.json');\n");
  const cerca = directPlan(dir, ['scripts/nightly/deps/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(cerca.run.sort(), ALL4, `con su carpeta sí\n${cerca.err}`);
  // por una ruta relativa desde la suite, que no dice la carpeta: también (resuelta desde scripts/tests)
  fs.writeFileSync(path.join(dir, 'scripts', 'repos.json'), '{}\n');
  assert.strictEqual(spawnSync('git', ['-C', dir, 'add', '-A']).status, 0);
  put('b.test.sh', 'echo nada\n');
  put('c.test.js', "const f = require('../repos.json');\n");
  const relativa = directPlan(dir, ['scripts/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(relativa.run.sort(), ['a.test.js', 'c.test.js', 'd.test.js'], `la ruta relativa la nombra\n${relativa.err}`);
  // sin git en el repo: el nombre solo cuenta, como antes
  fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
  put('b.test.sh', 'cat "$X/other/repos.json"\n');
  put('c.test.js', "const f = 'repos.json';\n");
  const sinGit = directPlan(dir, ['scripts/nightly/deps/repos.json', 'scripts/lib/util.js']);
  assert.deepStrictEqual(sinGit.run.sort(), ALL4, sinGit.err);
  assert.match(sinGit.err, /no pude listar el repo con git/);
});

test('Direct_NothingNamesTheChange_RunsEverything — un plan vacío la validación lo cuenta como «no se midió»: corre todo', { skip: NO_RULE }, () => {
  // sin la suite que recorre el repo, que corre siempre
  const dir = depsRepo({ whole: false });
  nightlyRan(dir, { ran: ALL4, complete: true });
  const p = directPlan(dir, ['scripts/hooks/guard-lib.js']);
  assert.deepStrictEqual(p.run.sort(), ['a.test.js', 'b.test.sh', 'd.test.js'], p.err);
  assert.match(p.err, /con --direct no quedaba ninguna suite: corre todo/);
});

test('Direct_IncompleteNight_SkipsAnyway_ButRunsWhatTheNightDidNotMeasure — la red es por suite', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  nightlyRan(dir, { ran: ALL4, unmeasured: ['b.test.sh'] });
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js']).run.sort(), ['a.test.js', 'b.test.sh', 'c.test.js'], 'la que la noche no midió corre en el pedido');
  nightlyRan(dir, { ran: ['a.test.js', 'b.test.sh', 'c.test.js'] });
  assert.ok(directPlan(dir, ['scripts/lib/util.js']).run.includes('d.test.js'), 'la que la noche no corrió tampoco se saltea');
});

test('Direct_WhenInDoubt_RunsEverything — sin foto, foto vieja, foto sin la lista de lo que corrió, o tocar cómo se elige', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  nightlyRan(dir, { ran: ALL4, ageHours: 40 });
  let p = directPlan(dir, ['scripts/lib/util.js']);
  assert.deepStrictEqual(p.run.sort(), ALL4, `foto de hace 40 h\n${p.err}`);
  assert.match(p.err, /--direct no saltea nada/);
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js'], { photo: false }).run.sort(), ALL4, 'sin foto');
  fs.writeFileSync(path.join(dir, 'nightly.json'), JSON.stringify({ kind: 'bash-tests', ts: new Date().toISOString(), complete: true, failures: [] }));
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js']).run.sort(), ALL4, 'una foto que no dice qué corrió no es red por suite');
  nightlyRan(dir, { ran: ALL4, complete: true });
  for (const f of ['scripts/ci/suites-for-change.js', 'scripts/ci/suite-deps.js', 'pipelines/azure-pipelines-maintainers-pr.yml',
    'pipelines/templates/run-suites.yml', 'scripts/setup/install.sh', 'install-tycon-hooks.sh', 'scripts/ci/tycon-ci-gate.js', '.githooks/pre-commit',
    'scripts/production/install-guard.sh', 'skills/tycon-pipeline/scripts/lib/touched-files.js']) {
    p = directPlan(dir, [f]);
    assert.deepStrictEqual(p.run.sort(), ALL4, `tocar ${f} corre todo\n${p.err}`);
    assert.match(p.err, /corre todo/, f);
  }
});

// En un pedido del repo público la red de lo salteado es la cola de merge, que corre todas antes de main (T-625)
test('Direct_NetQueue_SkipsWithoutPhoto_AndSaysTheQueueRunsThem @T-625 — con la cola de red no hace falta la foto nocturna', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  const p = directPlan(dir, ['scripts/lib/util.js'], { photo: false, queue: true });
  assert.deepStrictEqual(p.run.sort(), ['a.test.js', 'c.test.js'], `sin foto, con la cola: corre sólo lo que nombra el cambio\n${p.err}`);
  assert.ok(p.skip.length, 'saltea algo');
  for (const s of p.skip) assert.match(s, /^SKIP\t[^\t]+\tsu código no nombra nada de lo que tocó el cambio: la corre la cola de merge antes de main$/);
  assert.match(p.err, /la red de lo salteado es la cola de merge/);
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js'], { photo: false }).run.sort(), ALL4, 'sin la cola y sin foto, como siempre: corre todo');
  const elige = directPlan(dir, ['scripts/ci/suites-for-change.js'], { photo: false, queue: true });
  assert.deepStrictEqual(elige.run.sort(), ALL4, `tocar cómo se elige corre todo también con la cola\n${elige.err}`);
});

test('Direct_NightlyPipeline_RunsItsOwnSuites — un YAML nocturno o a mano no cambia qué corre un pedido; el del pedido, el pre-commit y las plantillas sí', { skip: NO_RULE }, () => {
  // 🔴 rojo: tocar el YAML del banco nocturno (o uno de operaciones) hacía correr todas las suites del pedido
  const dir = depsRepo();
  nightlyRan(dir, { ran: ALL4, complete: true });
  const nocturnos = ['pipelines/azure-pipelines-banco.yml', 'pipelines/azure-pipelines-tablero.yml', 'pipelines/azure-pipelines-windows.yml',
    'pipelines/azure-pipelines.yml', 'pipelines/azure-pipelines-comportamiento.yml', 'pipelines/operations/team-dashboard.yml', 'pipelines/operations/github/site-update.yml'];
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'a.test.js'), `require('../lib/util.js'); const y = [${nocturnos.map((n) => `'${n}'`).join(', ')}];\n`);
  // d recorre la carpeta sin nombrar ningún YAML (arma los nombres por partes): también los prueba, y corre
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'd.test.js'), "const e = path.join(ROOT, 'scripts', 'publishing', 'export.js'); const dir = path.join(ROOT, 'pipelines'); const n = ['', '-x'].map((s) => `azure${s}.yml`);\n");
  for (const f of nocturnos) {
    const p = directPlan(dir, [f]);
    assert.deepStrictEqual(p.run.sort(), ['a.test.js', 'c.test.js', 'd.test.js'], `${f}: corren la suite que lo nombra, la que recorre la carpeta y la que recorre el repo\n${p.err}`);
    assert.doesNotMatch(p.err, /cómo se eligen o corren las pruebas/, f);
  }
  // la que recorre la carpeta no corre por un cambio que no es de un YAML
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js']).run.sort(), ['a.test.js', 'c.test.js'], 'un cambio que no toca pipelines/');
  // los que eligen o corren las pruebas de un pedido, o lo dejan pasar, siguen corriendo todo; también un YAML que no
  // está en la lista de los que no (ante la duda, corre)
  for (const f of ['pipelines/azure-pipelines-maintainers-pr.yml', 'pipelines/azure-pipelines-precommit-pr.yml', 'pipelines/templates/run-suites.yml',
    'pipelines/templates/fetch-repos.yml', 'pipelines/templates/nueva.yml', 'pipelines/azure-pipelines-nuevo.yml', '.github/workflows/ci.yml']) {
    const p = directPlan(dir, [f]);
    assert.deepStrictEqual(p.run.sort(), ALL4, `${f}: corre todo\n${p.err}`);
    assert.match(p.err, /cómo se eligen o corren las pruebas/, f);
  }
});

test('Direct_WithoutTheFlag_DepsAsBefore — --deps no cambia', { skip: NO_RULE }, () => {
  const dir = depsRepo();
  assert.deepStrictEqual(depsPlan(dir, ['scripts/hooks/guard-lib.js']).run.sort(), ['a.test.js', 'c.test.js'], 'por dependencias, la de segunda mano sigue corriendo');
});

test('Direct_HeavyChosenByItsPatterns_RunsWhenTheNightDidNotMeasureIt — la red por suite vale también para las pesadas', { skip: NO_RULE }, () => {
  const dir = depsRepo({ heavyDeps: true });
  const heavyNames = ['export-real.test.sh', 'harness-plan.test.sh', 'clean-machine.test.sh', 'harness-profile.test.sh', 'harness-channel.test.sh', 'prod-access-guard.test.sh'];
  nightlyRan(dir, { ran: [...ALL4, ...heavyNames] });
  assert.ok(!directPlan(dir, ['scripts/lib/util.js']).run.includes('clean-machine.test.sh'), 'medida anoche y sin tocar sus patrones: se saltea');
  nightlyRan(dir, { ran: [...ALL4, ...heavyNames], unmeasured: ['clean-machine.test.sh'] });
  assert.ok(directPlan(dir, ['scripts/lib/util.js']).run.includes('clean-machine.test.sh'), 'sin medir anoche: corre en el pedido');
});

test('Direct_RepoWalker_RunsOnAnyChange — una suite que recorre el repo mira el contenido de cada archivo: corre también si sólo se modificó', { skip: NO_RULE }, () => {
  // 🔴 mutación: volver a correrla sólo con altas o bajas → un archivo modificado que rompe un barrido del repo (el
  //    repos.json que escribía la dirección del repo público, pedido 6917) pasa sin la suite que lo frena.
  const dir = depsRepo();
  nightlyRan(dir, { ran: ALL4, complete: true });
  const mod = directPlan(dir, ['scripts/lib/util.js']);
  assert.deepStrictEqual(mod.run.sort(), ['a.test.js', 'c.test.js'], `sólo se modificó: corre igual\n${mod.err}`);
  assert.match(mod.err, /corren las suites que recorren el repo/);
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'nuevo.js'), 'module.exports = 1;\n');
  const added = directPlan(dir, ['scripts/lib/util.js', 'scripts/lib/nuevo.js'], { addedRemoved: ['scripts/lib/nuevo.js'] });
  assert.deepStrictEqual(added.run.sort(), ['a.test.js', 'c.test.js'], added.err);
  assert.deepStrictEqual(directPlan(dir, ['scripts/lib/util.js'], { addedRemoved: null }).run.sort(), ['a.test.js', 'c.test.js'], 'sin la lista de altas y bajas');
});

test('Direct_FolderWalker_RunsWhenTheChangeIsInsideTheFolderItReads @T-801 — una suite que lee una carpeta con readdir corre si el cambio cae adentro', { skip: NO_RULE }, () => {
  // 🔴 mutación: sacar la regla → human-words.test.js (que barre scripts/lib y otras con readdirSync) se salteaba en el
  //    pedido con un texto nuevo en scripts/lib/work-mode-choice.js, y lo frenaba recién la cola de merge.
  const dir = depsRepo({ whole: false });
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  // w lee scripts/hooks entera; n nombra la carpeta sin leerla; x lee una carpeta demasiado amplia (`scripts`)
  put('scripts/tests/w.test.js', "for (const d of ['scripts/hooks', 'scripts/setup']) for (const e of fs.readdirSync(path.join(ROOT, d))) mirar(e);\n");
  put('scripts/tests/n.test.js', "const d = 'scripts/hooks'; console.log(d);\n");
  put('scripts/tests/x.test.js', "for (const e of fs.readdirSync(path.join(ROOT, 'scripts'))) mirar(e);\n");
  // r lee scripts/hooks nombrada desde su propia carpeta
  put('scripts/tests/r.test.js', "for (const e of fs.readdirSync(path.join(__dirname, '..', 'hooks'))) mirar(e);\n");
  // s la arma con una suma, con la barra adelante
  put('scripts/tests/s.test.js', "for (const e of fs.readdirSync(ROOT + '/scripts/hooks')) mirar(e);\n");
  const suites = JSON.parse(fs.readFileSync(path.join(dir, 'scripts/tests/suites.json'), 'utf8'));
  for (const n of ['w.test.js', 'n.test.js', 'x.test.js', 'r.test.js', 's.test.js']) suites.diarias.push({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] });
  fs.writeFileSync(path.join(dir, 'scripts/tests/suites.json'), JSON.stringify(suites));
  const todas = ['a.test.js', 'b.test.sh', 'd.test.js', 'w.test.js', 'n.test.js', 'x.test.js', 'r.test.js', 's.test.js'];
  nightlyRan(dir, { ran: todas, complete: true });
  const dentro = directPlan(dir, ['scripts/hooks/guard-lib.js']);
  assert.ok(dentro.run.includes('w.test.js'), `el cambio cae en una carpeta que w lee: corre\n${dentro.err}`);
  assert.ok(dentro.run.includes('r.test.js'), 'también nombrada desde la carpeta de la suite');
  assert.ok(dentro.run.includes('s.test.js'), 'también armada con una suma (`ROOT + \'/scripts/hooks\'`)');
  assert.ok(!dentro.run.includes('n.test.js'), 'nombrar la carpeta sin leerla no alcanza');
  assert.ok(!dentro.run.includes('x.test.js'), 'una carpeta demasiado amplia no cuenta, como en suite-deps.js');
  assert.ok(directPlan(dir, ['scripts/setup/install.sh']).run.includes('w.test.js'), 'cualquiera de las carpetas que lee');
  const fuera = directPlan(dir, ['scripts/lib/util.js']);
  assert.ok(!fuera.run.includes('w.test.js') && !fuera.run.includes('r.test.js'), `fuera de sus carpetas se saltea como siempre\n${fuera.err}`);
  assert.ok(fuera.skip.some((s) => s.startsWith('SKIP\tw.test.js\t')), 'y lo dice en el plan');
});

// 🔴 Falla con: los .md no entran en la regla de las carpetas (sólo la lista de código). El #3063 agrandó una ficha de
//    guides/pieces/ por encima de su tope, el pedido salteó pieces-cards.test.js (que lee esa carpeta) y el rojo salió
//    recién en la cola de merge (T-1831).
test('Direct_FolderWalker_MdInsideTheFolderItReads @T-1831 — un .md dentro de una carpeta que la suite lee la corre', { skip: NO_RULE }, () => {
  const dir = depsRepo({ whole: false });
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('guides/pieces/ci.md', '# CI\n');
  put('guides/suelta.md', '# suelta\n');
  // p lee guides/pieces escrita en la llamada; v la lee por una variable; t lee guides entera escrita en la llamada;
  // g nombra guides para armar la ruta de una guía y lee otra carpeta
  put('scripts/tests/p.test.js', "for (const f of fs.readdirSync(path.join(ROOT, 'guides', 'pieces'))) leer(f);\n");
  put('scripts/tests/v.test.js', "for (const d of ['guides/pieces']) for (const e of fs.readdirSync(path.join(ROOT, d))) mirar(e);\n");
  put('scripts/tests/t.test.js', "for (const f of fs.readdirSync(path.join(ROOT, 'guides'))) leer(f);\n");
  put('scripts/tests/g.test.js', "const una = path.join(ROOT, 'guides', 'otra.md'); for (const e of fs.readdirSync(lugar)) mirar(e);\n");
  const suites = JSON.parse(fs.readFileSync(path.join(dir, 'scripts/tests/suites.json'), 'utf8'));
  for (const n of ['p.test.js', 'v.test.js', 't.test.js', 'g.test.js']) suites.diarias.push({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] });
  fs.writeFileSync(path.join(dir, 'scripts/tests/suites.json'), JSON.stringify(suites));
  nightlyRan(dir, { ran: ['a.test.js', 'b.test.sh', 'd.test.js', 'p.test.js', 'v.test.js', 't.test.js', 'g.test.js'], complete: true });
  const ficha = directPlan(dir, ['scripts/lib/util.js'], { docs: ['guides/pieces/ci.md'] });
  assert.ok(ficha.run.includes('p.test.js'), `una ficha de la carpeta que p lee: corre\n${ficha.skip.join('\n')}`);
  assert.ok(ficha.run.includes('v.test.js'), 'también leída por una variable, con la carpeta de dos tramos nombrada');
  assert.ok(ficha.run.includes('t.test.js'), 'y la que lee la carpeta de arriba escrita en la llamada');
  assert.ok(!ficha.run.includes('g.test.js'), '«guides» para armar la ruta de una guía no es leer la carpeta');
  const suelta = directPlan(dir, ['scripts/lib/util.js'], { docs: ['guides/suelta.md'] });
  assert.ok(suelta.run.includes('t.test.js'), 'una guía suelta: la que lee guides escrita en la llamada');
  assert.ok(!suelta.run.includes('p.test.js') && !suelta.run.includes('v.test.js') && !suelta.run.includes('g.test.js'), `fuera de sus carpetas se saltea\n${suelta.err}`);
  // sin la lista entera (quien llama sin --changed-with-docs) nada cambia: sólo la lista de código
  assert.ok(!directPlan(dir, ['scripts/lib/util.js']).run.includes('p.test.js'), 'sin la lista entera, como antes');
});

// 🔴 Falla con: la suite real que lee las fichas no se elige al tocar una (el caso del #3063, T-1831). Se mira sin su marca
//    de censo: con ella corre siempre, y la regla de las carpetas quedaría sin medir.
test('Direct_PiecesCard_ElectsPiecesCards @T-1831 — en el repo real, tocar una ficha de guides/pieces/ corre pieces-cards.test.js', { skip: NO_RULE }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-pieces-'));
  clones.push(tmp);
  fs.writeFileSync(path.join(tmp, 'code.txt'), '');
  const suites = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts', 'tests', 'suites.json'), 'utf8'));
  for (const s of suites.diarias) if (s.ruta === 'tests/pieces-cards.test.js') delete s.census;
  fs.writeFileSync(path.join(tmp, 'suites.json'), JSON.stringify(suites));
  const plan = (doc) => {
    fs.writeFileSync(path.join(tmp, 'docs.txt'), `${doc}\n`);
    const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(tmp, 'suites.json'), '--scripts', path.join(REPO, 'scripts'),
      '--skills', SKILLS, '--heavy', path.join(REPO, 'scripts', 'ci', 'heavy-suites.json'),
      '--changed', path.join(tmp, 'code.txt'), '--changed-with-docs', path.join(tmp, 'docs.txt'), '--direct', '--net-queue'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.split('\n').filter((l) => /pieces-cards/.test(l)).join('\n');
  };
  assert.match(plan('guides/pieces/ci.md'), /^RUN\t.*[\\/]pieces-cards\.test\.js$/m);
  assert.match(plan('README.md'), /^SKIP\tpieces-cards\.test\.js\t/m, 'fuera de las fichas se saltea: la eligió la carpeta');
});

// 🔴 Falla con: la suite de censo real se saltea cuando el pedido mueve una comparación de rutas a un archivo nuevo que
//    ella no nombra (el caso del #3053: owner-window.js bajó y owner-window-rules.js quedó sin entrada en la base), y el
//    rojo sale recién en la cola de merge (T-1846).
test('Direct_CensusSuite_RunsWithoutNamingTheChange @T-1846 — en el repo real, brakes-path-shape corre aunque no nombre lo tocado', { skip: NO_RULE }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-census-'));
  clones.push(tmp);
  const changed = 'scripts/lib/owner-window.js\nscripts/lib/owner-window-rules.js\n';
  fs.writeFileSync(path.join(tmp, 'code.txt'), changed);
  fs.writeFileSync(path.join(tmp, 'docs.txt'), changed);
  const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(REPO, 'scripts', 'tests', 'suites.json'), '--scripts', path.join(REPO, 'scripts'),
    '--skills', SKILLS, '--heavy', path.join(REPO, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', path.join(tmp, 'code.txt'), '--changed-with-docs', path.join(tmp, 'docs.txt'), '--direct', '--net-queue'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^SKIP\t/m, `el plan saltea algo: si corre todo, la prueba no mide nada\n${r.stderr}`);
  assert.match(r.stdout, /^RUN\t.*[\\/]brakes-path-shape\.test\.js$/m, r.stdout.split('\n').filter((l) => /brakes-path-shape/.test(l)).join('\n'));
  // las otras dos de la familia: cuentan quién carga las partes de quién firma (rule-places) y las reglas de cada prueba
  // contra su lista (test-machine-rules); un freno o una prueba nuevos cambian lo que cuentan sin que lo nombren
  for (const n of ['rule-places', 'test-machine-rules']) {
    assert.match(r.stdout, new RegExp(`^RUN\\t.*[\\\\/]${n}\\.test\\.js$`, 'm'), r.stdout.split('\n').filter((l) => l.includes(n)).join('\n'));
  }
});

// 🔴 Falla con: tocar una suite vigilada sin que corra la que la vigila (el caso del #3289: cambió periodic-exam.test.js y
//    slow-suites-goal, que compara sus casos y sus saltos con los de antes, quedó para la cola de merge; T-2145).
test('Direct_WatchedSuite_ElectsItsWatchers @T-2145 — en el repo real, tocar una suite vigilada corre las que cuentan en todo el árbol', { skip: NO_RULE }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-watchers-'));
  clones.push(tmp);
  const watched = 'scripts/tests/periodic-exam.test.js';
  assert.ok(fs.existsSync(path.join(REPO, 'scripts', 'tests', 'slow-suites-goal', 'periodic-exam.test.js.json')), 'slow-suites-goal ya no vigila esta suite: elegí otra de su carpeta');
  const changed = path.join(tmp, 'changed.txt');
  fs.writeFileSync(changed, `${watched}\n`);
  const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(REPO, 'scripts', 'tests', 'suites.json'), '--scripts', path.join(REPO, 'scripts'),
    '--skills', SKILLS, '--heavy', path.join(REPO, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', changed, '--changed-with-docs', changed, '--direct', '--net-queue'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^SKIP\t/m, `el plan saltea algo: si corre todo, la prueba no mide nada\n${r.stderr}`);
  const run = r.stdout.split('\n').filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.split('\t')[1]));
  const watchers = ['slow-suites-goal', 'suites-listed', 'pieces-cards', 'platform-neutrality', 'work-modes'];
  assert.deepStrictEqual(watchers.filter((n) => !run.includes(`${n}.test.js`)), [], 'cuentan en el árbol entero y quedaron para la cola');
});

// 🔴 mutación: sacar la línea de `census` en depsSkip → k.test.js sale SKIP con --direct y con --deps.
test('Census_NeverSkipped @T-1846 — una suite con census: true corre con --direct y con --deps aunque no nombre nada del cambio', { skip: NO_RULE }, () => {
  const dir = depsRepo({ whole: false });
  fs.writeFileSync(path.join(dir, 'scripts', 'tests', 'k.test.js'), "const base = require('./fixtures/k-baseline.json');\n");
  const suitesFile = path.join(dir, 'scripts', 'tests', 'suites.json');
  const suites = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
  const write = (census) => fs.writeFileSync(suitesFile, JSON.stringify({ ...suites,
    diarias: [...suites.diarias, { raiz: 'arnes', ruta: 'tests/k.test.js', requiere: [], ...(census ? { census: true } : {}) }] }));
  nightlyRan(dir, { ran: [...ALL4, 'k.test.js'], complete: true });
  write(false);
  assert.ok(!directPlan(dir, ['scripts/lib/util.js'], { queue: true }).run.includes('k.test.js'), 'sin la marca, se saltea: el juguete es el hueco de verdad');
  write(true);
  const direct = directPlan(dir, ['scripts/lib/util.js'], { queue: true });
  assert.ok(direct.run.includes('k.test.js'), `con --direct\n${direct.err}`);
  assert.ok(direct.run.includes('a.test.js') && !direct.run.includes('d.test.js'), 'las demás siguen su regla');
  const deps = depsPlan(dir, ['scripts/lib/util.js']);
  assert.ok(deps.run.includes('k.test.js'), `con --deps\n${deps.err}`);
});

test('Direct_DoesNotAskTheDiskForEveryNamedPath — elegir no le pregunta al disco por cada ruta que nombran las suites (T-907)', { skip: NO_RULE }, () => {
  // 🔴 mutación: volver a armar las dependencias enteras (`suiteDeps`) para saber si una suite recorre el repo, o mirar en
  //    el disco cada carpeta nombrada antes de saber si el cambio cae adentro. Con el repo entero son cientos de miles de
  //    preguntas: elegir tardaba 60 de los 90 s que tiene el empuje para correr las pruebas.
  const dir = depsRepo({ whole: false });
  const rutas = Array.from({ length: 400 }, (_, i) => `'scripts/carpeta${i}/hoja${i}'`);
  fs.writeFileSync(path.join(dir, 'scripts/tests/d.test.js'), `for (const d of [${rutas.join(', ')}]) fs.readdirSync(d);\n`);
  nightlyRan(dir, { ran: ALL4, complete: true });
  const cuenta = path.join(dir, 'cuenta.js');
  const salida = path.join(dir, 'cuenta.txt');
  fs.writeFileSync(cuenta, `const fs = require('fs'); const de = fs.statSync; let n = 0;
fs.statSync = function (f, ...o) { if (/carpeta\\d+/.test(String(f))) n += 1; return de.call(this, f, ...o); };
process.on('exit', () => fs.writeFileSync(${JSON.stringify(salida)}, String(n)));\n`);
  const p = directPlan(dir, ['scripts/lib/util.js'], { env: { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(cuenta)}` } });
  assert.ok(!p.run.includes('d.test.js'), p.err);
  assert.strictEqual(Number(fs.readFileSync(salida, 'utf8')), 0, 'preguntas al disco por carpetas donde no cae el cambio');
});

test('T11 GroupCriterion_Incluye @story-8.299 @ac-2 — incluye dice si una suite es del grupo; skips no cambia', () => {
  // 🔴 mutación: un incluye que devuelva siempre false deja a las suites del grupo sin volver por sus carpetas; skips
  // devuelve false para una suite de afuera, y eso no dice si es del grupo.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-group-'));
  const heavy = path.join(dir, 'heavy-suites.json');
  fs.writeFileSync(heavy, JSON.stringify({ groups: { installer: { patterns: ['installer/**'] } },
    suites: { 'i.test.sh': { group: 'installer', patterns: ['scripts/tests/i.test.sh'] }, 'other.test.sh': { patterns: ['lib/**'] } } }));
  const crit = require(SCRIPT).groupCriterion(heavy, 'installer');
  assert.equal(crit.problem, undefined, String(crit.problem));
  assert.equal(typeof crit.incluye, 'function', 'groupCriterion trae incluye');
  assert.equal(crit.incluye('i.test.sh'), true);
  assert.equal(crit.incluye('other.test.sh'), false);
  assert.equal(crit.incluye('no-esta.test.sh'), false);
  assert.equal(crit.skips('other.test.sh', ['lib/x.js']), false, 'fuera del grupo nunca se difiere por el grupo');
  assert.equal(crit.skips('i.test.sh', ['lib/x.js']), true, 'del grupo y sin tocar el instalador: se difiere');
  assert.equal(crit.skips('i.test.sh', ['installer/x.sh']), false, 'del grupo y con el instalador tocado: corre');
});

// 🔴 Falla con: un cambio en el pipeline o en cómo corren las pruebas (el «corre todo» de --direct) que arrastra a las
//    suites del laboratorio del instalador aunque no toque el instalador: ~115 de los 325 minutos de la validación 170.
//    El grupo se elige por sus patrones; sólo tocar su propio criterio (heavy-suites.json o este selector) lo corre.
test('SuitesForChange_Direct_CorreTodo_ElGrupoDelInstaladorSoloSiLoToca', { skip: NO_RULE }, () => {
  const dir = groupRepo();
  const plan = (changed) => groupPlan(dir, changed, { alone: false, direct: true });
  for (const f of ['pipelines/templates/run-suites.yml', 'pipelines/azure-pipelines-maintainers-pr.yml', '.githooks/pre-commit']) {
    const p = plan([f]);
    assert.match(p.err, /corre todo/, `${f} sigue corriendo todo lo demás`);
    assert.ok(p.run.includes('fast.test.js') && p.run.includes('pub.test.sh'), `${f}: lo demás corre\n${p.skip.join('\n')}`);
    assert.match(p.skip.join('\n'), /^SKIP\tinst\.test\.sh\t/m, `${f}: el grupo del instalador va a la noche\n${p.err}`);
  }
  for (const f of ['scripts/setup/a.sh', 'scripts/tests/inst.test.sh', 'scripts/ci/heavy-suites.json', 'scripts/ci/suites-for-change.js']) {
    assert.ok(plan(['pipelines/templates/run-suites.yml', f]).run.includes('inst.test.sh'), `tocar ${f} corre el grupo`);
  }
  assert.ok(groupPlan(dir, null, { alone: false, direct: true }).run.includes('inst.test.sh'), 'sin lista de cambios, corre');
});

// 🔴 Falla con: un comentario que nombra la carpeta del sitio entera (`scripts/site`) en un archivo que el instalador
// recorre hace depender a las suites del instalador (installer-ps1, ~250 s) de cualquier cambio del sitio, y la
// validación las corre sin que el cambio las toque.
test('A349 Installer_NoDependeDeLaCarpetaDelSitioEntera: installer-ps1 depende de los archivos del sitio que usa, no de la carpeta', () => {
  const D = require(path.join(__dirname, '..', 'ci', 'suite-deps.js'));
  const repo = path.resolve(__dirname, '..', '..');
  const deps = D.suiteDeps(repo, 'scripts/tests/installer-ps1.test.sh');
  const carpetas = [...(deps.dirs || [])].map(String).filter((d) => /^scripts\/site\/?$/.test(d));
  assert.deepStrictEqual(carpetas, []);
  assert.strictEqual(D.touchedBy({ ...deps, wholeRepo: false }, ['scripts/site/check-deploy.js']), false, 'un cambio sólo de check-deploy.js toca installer-ps1');
});

// ── Lo que una suite usa sin nombrarlo: un comando de pipeline.js o marker.js, o una copia del arnés (T-2661) ──────────
const DEPS = require(path.join(__dirname, '..', 'ci', 'suite-deps.js'));
const PARTS = 'skills/tycon-pipeline/scripts/lib';

// 🔴 Falla con: un comando nuevo, o uno que pasa a escribirse de otra forma, que la tabla no lee. Sin él en la tabla, la
//    parte que lo atiende se toca y las suites que lo corren quedan para la cola de merge sin que nada lo diga.
test('CommandTable_HasEveryCommandOfTheRealPrograms @T-2661 — la tabla sale del texto: se compara con los comandos de cada programa', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const usage = (program, arg) => {
    const r = spawnSync(process.execPath, [path.join(REPO, program), arg], { encoding: 'utf8', windowsHide: true, cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home } });
    return `${r.stdout}\n${r.stderr}`;
  };
  const [pipeline, marker] = DEPS.DISPATCHERS;
  const written = {
    // lo que el programa dice de sí mismo, corrido de verdad, más cada comando que su código compara
    [pipeline]: (text) => [...usage(pipeline, '--help').matchAll(/^\s*node pipeline\.js ([a-z][\w-]*)/gm), ...text.matchAll(/cmd === '([\w-]+)'/g)].map((m) => m[1]),
    [marker]: (text) => [...(/<([\w|-]+)>/.exec(usage(marker, 'no-es-un-comando')) || ['', ''])[1].split('|'), ...[...text.matchAll(/^ {2}case '([\w-]+)':/gm)].map((m) => m[1])],
  };
  for (const program of DEPS.DISPATCHERS) {
    const text = fs.readFileSync(path.join(REPO, program), 'utf8');
    const table = DEPS.commandTable(program, text);
    const known = new Set(table.map((c) => c.command));
    const real = new Set(written[program](text));
    assert.ok(real.size > 20, `${program}: leí sólo ${real.size} comandos del programa: la prueba no mide nada`);
    assert.deepStrictEqual([...real].filter((c) => !known.has(c)), [], `${program}: comandos que la tabla no lee`);
    assert.deepStrictEqual(table.filter((c) => !fs.existsSync(path.join(REPO, c.part))), [], `${program}: partes que no están`);
  }
});

// 🔴 Falla con: el pedido 3670. Tocaba dos partes de pipeline.js, su CI dio verde y la cola lo rechazó por estas dos suites.
//    Mutación: sacar `reach.elects` de directSkip.
test('Direct_CommandOfATouchedPart_RunsTheSuitesOf3670 @T-2661 — en el repo real, tocar la parte que atiende un comando corre las suites que lo usan', { skip: NO_RULE }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-for-change-command-'));
  clones.push(tmp);
  const touched = [`${PARTS}/pipeline-advisor-context.js`, `${PARTS}/pipeline-findings.js`];
  const changed = path.join(tmp, 'changed.txt');
  fs.writeFileSync(changed, `${touched.join('\n')}\n`);
  const r = spawnSync(process.execPath, [SCRIPT, '--suites', path.join(REPO, 'scripts', 'tests', 'suites.json'), '--scripts', path.join(REPO, 'scripts'),
    '--skills', SKILLS, '--heavy', path.join(REPO, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', changed, '--changed-with-docs', changed, '--direct', '--net-queue'], { encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^SKIP\t/m, `el plan saltea algo: si corre todo, la prueba no mide nada\n${r.stderr}`);
  const run = r.stdout.split('\n').filter((l) => l.startsWith('RUN\t')).map((l) => path.basename(l.split('\t')[1]));
  const { names } = require(SCRIPT);
  for (const n of ['criticals-to-confirm.test.js', 'findings-disposition.test.js']) {
    const rel = `skills/tycon-pipeline/scripts/tests/${n}`;
    const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.ok(!touched.some((f) => names(text, f, { rel })), `${n} ya nombra lo tocado: con la regla de antes también corría, elegí otro caso`);
    assert.ok(run.includes(n), `${n} quedó para la cola de merge`);
  }
});

// Un arnés de juguete con los dos despachadores, y suites que llegan a una parte de cada forma.
function commandRepo() {
  const dir = depsRepo({ whole: false });
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('skills/tycon-pipeline/scripts/pipeline.js', [
    "const CARGAS = { 'pipeline-findings.js': () => require('./lib/pipeline-findings.js') };",
    "if (args.adhoc && ['advisors'].includes(cmd)) {\n  cargar('pipeline-lane.js').cmdLane(cmd);\n}",
    "if (cmd === 'write-findings') return cargar('pipeline-findings.js').cmdWrite(cmd);",
    "if (cmd === 'smart-reloop') return cargar('pipeline-rounds.js').cmdReloop(cmd);", ''].join('\n'));
  put('skills/tycon-pipeline/scripts/marker.js', [
    "const cmdSetCheck = (...a) => parte(() => require('./lib/marker-checks.js'), 'marker-checks.js').cmdSetCheck(...a);",
    'switch (cmd) {', "  case 'set-check':", '    cmdSetCheck(arg1);', '    break;', '  default:', '}', ''].join('\n'));
  put(`${PARTS}/pipeline-findings.js`, 'module.exports = {};\n');
  put(`${PARTS}/pipeline-lane.js`, 'module.exports = {};\n');
  put(`${PARTS}/pipeline-rounds.js`, "const C = require('./pipeline-context.js');\nconst E = require(path.join(ROOT, 'scripts', 'lib', 'estimates.js'));\n");
  put(`${PARTS}/pipeline-context.js`, 'module.exports = {};\n');
  put(`${PARTS}/marker-checks.js`, "const A = require('./check-io.js');\n");
  put(`${PARTS}/check-io.js`, "const B = require('./check-store.js');\n");
  // a tres cargas de la parte, y en círculo con ella
  put(`${PARTS}/check-store.js`, "const C = require('./marker-checks.js');\nconst T = require('../../../../scripts/lib/tariffs.js');\n");
  put('scripts/lib/tariffs.js', 'module.exports = {};\n');
  put('scripts/lib/estimates.js', 'module.exports = {};\n');
  put('scripts/tests/lib/run-check.js', "// lo carga './lab.js'\nexports.check = () => spawnSync('node', [path.join(S, 'marker.js'), 'set-check', 'x']);\n");
  put('scripts/tests/lib/lab.js', "exports.check = require('./run-check.js').check;\n");
  const suites = {
    'writes.test.js': "const P = path.join(S, 'pipeline.js'); run([P, 'write-findings', '--story', s]);\n",
    'shell.test.sh': 'P="$S/pipeline.js"\nnode "$P" write-findings --story "$ST"\n',
    'template.test.js': 'const P = "pipeline.js"; sh(`node ${P} write-findings`);\n',
    'reloop.test.js': "const P = path.join(S, 'pipeline.js'); run([P, 'smart-reloop']);\n",
    'lane.test.js': "const P = path.join(S, 'pipeline.js'); run([P, 'advisors', '--adhoc']);\n",
    'helper.test.js': "require('./lib/lab.js').check();\n",
    'word.test.js': "// la palabra write-findings, sin el programa, no corre nada\nconst x = 'write-findings';\n",
  };
  const file = path.join(dir, 'scripts', 'tests', 'suites.json');
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [n, body] of Object.entries(suites)) { put(`scripts/tests/${n}`, body); list.diarias.push({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] }); }
  fs.writeFileSync(file, JSON.stringify(list));
  return { dir, put, suites: Object.keys(suites) };
}

// 🔴 Falla con: una de las formas de llegar a la parte sin nombrarla (en Node, en consola, en un texto armado, por la lista
//    `[…].includes(cmd)`, por otra parte que la carga, por un ayudante de pruebas que carga otro) que no elige la suite.
test('Direct_CommandOfATouchedPart_EachWayToReachIt @T-2661 — sólo las suites del comando que atiende la parte tocada', { skip: NO_RULE }, () => {
  const { dir, suites } = commandRepo();
  const cases = [
    ['pipeline-findings.js', ['shell.test.sh', 'template.test.js', 'writes.test.js'], 'la parte que atiende el comando'],
    ['pipeline-context.js', ['reloop.test.js'], 'una parte que carga la que atiende el comando'],
    ['pipeline-lane.js', ['lane.test.js'], 'un comando de una lista'],
    ['marker-checks.js', ['helper.test.js'], 'por un ayudante que carga otro'],
  ];
  for (const [part, want, why] of cases) {
    const p = directPlan(dir, [`${PARTS}/${part}`, 'scripts/lib/util.js'], { queue: true });
    assert.deepStrictEqual(p.run.filter((n) => suites.includes(n)).sort(), want, `${why} (${part})\n${p.err}`);
    assert.doesNotMatch(p.err, /pueden usar lo tocado/, 'no hay nada que avisar: se sabe cuáles son');
  }
});

// 🔴 Falla con: lo tocado es una biblioteca que carga una parte y nadie dice que hay suites que la pueden usar y no corren.
test('Direct_LibraryOfAPart_SaysHowManyMayUseIt @T-2661 — cuando no se puede saber, un renglón con la cuenta y sin la lista', { skip: NO_RULE }, () => {
  const { dir, put, suites } = commandRepo();
  const p = directPlan(dir, ['scripts/lib/estimates.js', 'scripts/lib/util.js'], { queue: true });
  assert.deepStrictEqual(p.run.filter((n) => suites.includes(n)), [], 'no se sabe si la usan: no corren');
  const said = p.err.split('\n').filter((l) => /pueden usar lo tocado/.test(l));
  assert.deepStrictEqual(said, ['ℹ️  1 suite(s) pueden usar lo tocado por un comando y no corren acá: las corre la cola de merge antes de main']);
  // con la noche de red, el renglón nombra a la noche
  nightlyRan(dir, { ran: ['a.test.js', 'b.test.sh', 'd.test.js', ...suites], complete: true });
  assert.match(directPlan(dir, ['scripts/lib/estimates.js', 'scripts/lib/util.js']).err, /^ℹ️ {2}1 suite\(s\) pueden usar .*: las corre el banco nocturno$/m);
  // lo que carga lo que ella carga, a cualquier distancia, también cuenta
  assert.match(directPlan(dir, ['scripts/lib/tariffs.js', 'scripts/lib/util.js'], { queue: true }).err, /^ℹ️ {2}1 suite\(s\) pueden usar/m);
  // y escrito sin su extensión
  put(`${PARTS}/check-store.js`, "const T = require('../../../../scripts/lib/tariffs');\n");
  assert.match(directPlan(dir, ['scripts/lib/tariffs.js', 'scripts/lib/util.js'], { queue: true }).err, /^ℹ️ {2}1 suite\(s\) pueden usar/m);
  // lo que ninguna parte carga no dice nada
  assert.doesNotMatch(directPlan(dir, ['scripts/lib/util.js'], { queue: true }).err, /pueden usar lo tocado/);
});

// 🔴 Falla con: un despachador, una parte o un ayudante que está y no se lee vale como «no usa nada»: las suites se saltean
//    sin que nada lo diga. Mutación: que `read` devuelva '' sin anotarlo en `unread`.
test('Direct_WhatCannotBeRead_RunsMoreAndSaysSo @T-2661 — ante la duda suma suites, nunca calla', { skip: NO_RULE }, () => {
  const { dir, put, suites } = commandRepo();
  const plan = () => directPlan(dir, [`${PARTS}/pipeline-findings.js`, 'scripts/lib/util.js'], { queue: true });
  const mine = (p) => p.run.filter((n) => suites.includes(n)).sort();
  const known = ['shell.test.sh', 'template.test.js', 'writes.test.js'];
  const big = `// ${'x'.repeat(2 * 1024 * 1024)}\n`;
  const dispatcher = 'skills/tycon-pipeline/scripts/pipeline.js';
  const before = fs.readFileSync(path.join(dir, dispatcher), 'utf8');
  // con otro reparto, o más grande que lo que se lee, no se sabe qué parte atiende a quién: corren todas las que lo nombran
  for (const body of ["const TABLA = { 'write-findings': 'pipeline-findings.js' };\n", big]) {
    put(dispatcher, body);
    const p = plan();
    assert.deepStrictEqual(mine(p), ['lane.test.js', 'reloop.test.js', ...known], p.err);
    assert.match(p.err, /^ℹ️ {2}no pude leer skills\/tycon-pipeline\/scripts\/pipeline\.js: /m);
    // con una biblioteca tocada no corren, pero se cuentan: el renglón no promete lo que no hace
    const l = directPlan(dir, ['scripts/lib/tariffs.js', 'scripts/lib/util.js'], { queue: true });
    assert.deepStrictEqual(mine(l), []);
    assert.match(l.err, /^ℹ️ {2}6 suite\(s\) pueden usar/m, 'las cinco que lo nombran y la de marker.js');
  }
  put(dispatcher, before);
  const markerJs = 'skills/tycon-pipeline/scripts/marker.js';
  const markerBefore = fs.readFileSync(path.join(dir, markerJs), 'utf8');
  put(markerJs, 'const TABLA = {};\n');
  assert.deepStrictEqual(mine(plan()), ['helper.test.js', ...known], 'lo mismo con marker.js');
  put(markerJs, markerBefore);
  assert.deepStrictEqual(mine(plan()), known, 'leído otra vez, sólo las del comando');
  put(`${PARTS}/pipeline-rounds.js`, big);
  assert.deepStrictEqual(mine(plan()), ['reloop.test.js', ...known], 'una parte que no se lee puede cargar lo tocado');
  put('scripts/tests/lib/run-check.js', big);
  const p = plan();
  assert.deepStrictEqual(mine(p), ['helper.test.js', 'reloop.test.js', ...known], 'un ayudante que no se lee puede correr el comando');
  assert.match(p.err, /no pude leer .*pipeline-rounds\.js, .*run-check\.js/);
  // una suite más grande que lo que se lee corre
  put('scripts/tests/lane.test.js', big);
  assert.ok(mine(plan()).includes('lane.test.js'));
});

// 🔴 Falla con: el pedido 3391. shell-parse-texts.js pasó a cargar tycon-home.js, de otra carpeta; manual-checks copiaba
//    scripts/lib y el pipeline a un arnés de juguete, y el freno no cargó ahí. Su CI dio verde y la cola lo rechazó.
test('Direct_CopyWithoutWhatTheProgramLoads_RunsTheSuiteOf3391 @T-2661 — la copia a la que le va a faltar un archivo corre; la que lo trae, no', { skip: NO_RULE }, () => {
  const { dir, put } = commandRepo();
  // los dos renglones con que manual-checks.test.js armaba su copia en ese pedido, y los del arreglo
  const before = ["fs.cpSync(path.join(REAL, 'skills', 'tycon-pipeline'), path.join(d, 'skills', 'tycon-pipeline'), { recursive: true });",
    "fs.cpSync(path.join(REAL, 'scripts', 'lib'), path.join(d, 'scripts', 'lib'), { recursive: true });", ''].join('\n');
  const fixed = `${before}fs.copyFileSync(path.join(REAL, 'scripts', 'setup', 'harness', 'tycon-home.js'), path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js'));\n`;
  const bodies = {
    'copy-before.test.js': before,
    'copy-fixed.test.js': fixed,
    'copy-shell.test.sh': 'cp -R "$ROOT/scripts/lib" "$LAB/scripts/" 2>/dev/null\n',
    'copy-inside.test.sh': 'cp -r "$ROOT/scripts/lib/." "$T/lib/"\n',
    'copy-all.test.js': "fs.cpSync(path.join(ROOT, 'scripts'), path.join(d, 'scripts'), { recursive: true });\n",
    'copy-other.test.js': "fs.cpSync(path.join(ROOT, 'scripts', 'hooks'), path.join(d, 'x'), { recursive: true });\n",
    'copy-loop.test.js': "for (const d of ['scripts/lib', 'scripts/hooks']) {\n  fs.cpSync(path.join(ROOT, d), path.join(lab, d), { recursive: true });\n}\n",
    'copy-helper.test.js': "require('./lib/lab-copy.js').build();\n",
    'names-folder.test.js': "const lib = path.join(ROOT, 'scripts', 'lib');\n",
    // copia otra cosa, y lejos de ahí arma una ruta con la carpeta
    'copy-template.test.js': "fs.cpSync(template.dir, dir, { recursive: true });\n\n\n\n\nfs.mkdirSync(path.join(dir, 'scripts/lib'));\n",
  };
  put('scripts/tests/lib/lab-copy.js', "exports.build = () => fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(d, 'scripts', 'lib'), { recursive: true });\n");
  const file = path.join(dir, 'scripts', 'tests', 'suites.json');
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [n, body] of Object.entries(bodies)) { put(`scripts/tests/${n}`, body); list.diarias.push({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] }); }
  fs.writeFileSync(file, JSON.stringify(list));
  put('scripts/setup/harness/tycon-home.js', 'module.exports = {};\n');
  const chosen = () => directPlan(dir, ['scripts/lib/shell-parse-texts.js', 'scripts/lib/util.js'], { queue: true }).run.filter((n) => bodies[n]).sort();
  put('scripts/lib/shell-parse-texts.js', "const S = require('./util.js');\n");
  assert.deepStrictEqual(chosen(), [], 'lo que carga está en la misma carpeta: viaja con la copia');
  put('scripts/lib/shell-parse-texts.js', "const casa = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));\n");
  assert.deepStrictEqual(chosen(), ['copy-before.test.js', 'copy-helper.test.js', 'copy-inside.test.sh', 'copy-loop.test.js', 'copy-shell.test.sh']);
  // un programa tocado que no se lee puede cargar cualquier cosa: corren todas las que copian su carpeta
  put('scripts/lib/shell-parse-texts.js', `// ${'x'.repeat(2 * 1024 * 1024)}\n`);
  assert.deepStrictEqual(chosen(), ['copy-all.test.js', 'copy-before.test.js', 'copy-fixed.test.js', 'copy-helper.test.js', 'copy-inside.test.sh', 'copy-loop.test.js', 'copy-shell.test.sh']);
  // en una suite de una skill, `scripts/lib` es la carpeta de la skill
  put(`${PARTS}/check-io.js`, "const T = require('../../../../scripts/setup/harness/tycon-home.js');\n");
  const text = "fs.cpSync(path.join(SKILL, 'scripts', 'lib'), dest, { recursive: true });\n";
  const skill = DEPS.reach(dir, [`${PARTS}/check-io.js`]);
  assert.strictEqual(skill.elects(text, 'skills/tycon-pipeline/scripts/tests/x.test.js'), true);
  assert.strictEqual(skill.elects(text, 'skills/otra/scripts/tests/x.test.js'), false);
});
