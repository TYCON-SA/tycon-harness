'use strict';
// work-modes.test.js — los modos de trabajo como dato (scripts/lib/work-modes.js): los cuatro de fábrica, la sección
// `work_modes` de team-repos.json con los modos de la organización, su validación y la línea de comandos.
//
// stable-data: sin red; cada prueba arma su carpeta del perfil en una temporal, y la línea de comandos corre con un HOME
// temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const { STEPS } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-modes.js');

const azure = (repo) => ({ platform: 'azure', org: 'acme', project: 'Main Project', repo });
const github = (repo) => ({ platform: 'github', org: 'acme', repo });
const goodTeam = (extra = {}) => ({ version: 1, public: github('harness'), profile: azure('team-profile'), operations: azure('team-operations'), ...extra });

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
/** Una carpeta del perfil con estos archivos (`null` no lo escribe; un texto va tal cual; lo demás, como JSON). */
function tree(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'work-modes-'));
  temps.push(dir);
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return dir;
}
const withModes = (work_modes) => tree({ 'team-repos.json': goodTeam({ work_modes }) });
const factory = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
const ids = (list) => list.map((m) => m.id);
const onSteps = (m) => WM.STEP_IDS.filter((s) => m.steps[s].on);
const onChecks = (m) => WM.MODE_CHECKS.map((c) => c.id).filter((c) => m.steps[WM.MODE_CHECKS.find((x) => x.id === c).step].checks[c]);
const CORE = ['start', 'implement', 'run-tests', 'prepare-commit'];

test('T1 WorkModes_SinSeccion_DaLosCuatroDeFabrica @story-9.1 @ac-1', () => {
  const casos = { 'sin team-repos.json': tree(), 'sin work_modes': tree({ 'team-repos.json': goodTeam() }), 'con work_modes vacía': withModes({}) };
  for (const [caso, dir] of Object.entries(casos)) {
    const r = WM.readModes({ tree: dir });
    assert.deepEqual(ids(r.all), ['new-feature', 'improvement', 'small-change', 'urgent'], caso);
    assert.deepEqual(ids(r.active), ids(r.all), caso);
    assert.deepEqual(r.active.map((m) => m.name), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia'], caso);
    assert.ok(r.all.every((m) => m.source === 'factory'), caso);
    assert.equal(r.default.id, 'new-feature', caso);
    assert.deepEqual(r.problems, [], caso);
  }
});

test('T2 WorkModes_Fabrica_PasosYCasillasDeLaTabla @story-9.1 @ac-2', () => {
  for (const m of WM.FACTORY_MODES) assert.deepEqual(WM.validateMode(m, { key: m.id }), [], `${m.id} de fábrica vale`);
  const rounds = (m) => [...new Set(WM.STEP_IDS.map((s) => m.steps[s].max_rounds))];
  const tuning = (m) => Object.fromEntries(WM.STEP_IDS.map((s) => [s, `${m.steps[s].level}/${m.steps[s].effort}`]));
  const flat = (except = {}) => Object.fromEntries(WM.STEP_IDS.map((s) => [s, except[s] || 'balanced/medium']));

  const nf = factory('new-feature');
  assert.deepEqual([nf.story, nf.delegate, nf.priority, nf.default], ['full', true, false, true]);
  assert.deepEqual(onSteps(nf), WM.STEP_IDS, 'funcionalidad nueva: todos los pasos');
  assert.deepEqual(rounds(nf), [3]);
  assert.deepEqual(tuning(nf), flat({ 'plan-review': 'strong/high', 'adversarial-pass': 'max/high' }));
  assert.deepEqual(onChecks(nf), ['story_review', 'tests_first', 'mutation', 'criteria_matrix', 'tester_guide']);

  const im = factory('improvement');
  assert.deepEqual([im.story, im.delegate, im.priority, im.default], ['short', true, false, false]);
  assert.deepEqual(onSteps(im), ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'prepare-commit']);
  assert.deepEqual(rounds(im), [3]);
  assert.deepEqual(tuning(im), flat());
  assert.deepEqual(onChecks(im), ['tests_first', 'mutation']);

  const sc = factory('small-change');
  assert.deepEqual([sc.story, sc.delegate, sc.priority, sc.default], ['none', false, false, false]);
  assert.deepEqual(onSteps(sc), CORE);
  assert.deepEqual(rounds(sc), [3]);
  assert.deepEqual(tuning(sc), flat());
  assert.deepEqual(onChecks(sc), []);

  const ur = factory('urgent');
  assert.deepEqual([ur.story, ur.delegate, ur.priority, ur.default], ['none', false, true, false]);
  assert.deepEqual(onSteps(ur), CORE);
  assert.deepEqual(rounds(ur), [1]);
  assert.deepEqual(tuning(ur), flat());
  assert.deepEqual(onChecks(ur), []);
});

test('T3 WorkModes_FuncionalidadNueva_IgualAStepsJs @story-9.1 @ac-3', () => {
  assert.deepEqual(WM.stepsOf(factory('new-feature')), STEPS.map((s) => s.id), 'si steps.js suma un paso y el modo no lo trae, falla');
  assert.deepEqual(WM.stepsOf(factory('small-change')), CORE, 'sin revisiones no corre findings');
});

test('T4 WorkModes_Organizacion_ReemplazaYSuma @story-9.1 @ac-4', () => {
  const nf = { ...factory('new-feature'), delegate: false };
  const hotfix = { ...factory('urgent'), id: 'hotfix-nocturno', name: 'Hotfix nocturno', default: false };
  const r = WM.readModes({ tree: withModes({ 'new-feature': nf, 'hotfix-nocturno': hotfix }) });
  assert.deepEqual(r.problems, []);
  assert.equal(r.active.length, 5);
  assert.deepEqual(ids(r.active), ['new-feature', 'improvement', 'small-change', 'urgent', 'hotfix-nocturno']);
  const got = (id) => r.active.find((m) => m.id === id);
  assert.equal(got('new-feature').delegate, false);
  assert.equal(got('new-feature').source, 'organization');
  assert.equal(got('hotfix-nocturno').source, 'organization');
  assert.equal(got('improvement').source, 'factory');
  assert.equal(r.default.id, 'new-feature');
  assert.equal(r.defaultSource, 'organization');
});

test('T5 WorkModes_Archivado_FueraDeActivos @story-9.1 @ac-4', () => {
  const r = WM.readModes({ tree: withModes({ improvement: { ...factory('improvement'), archived: true } }) });
  assert.deepEqual(r.problems, []);
  assert.ok(ids(r.all).includes('improvement'), 'conserva su historial');
  assert.ok(!ids(r.active).includes('improvement'), 'no se ofrece');
});

test('T6 WorkModes_Esquema_ClavesYValores @story-9.1 @ac-5 @ac-9', () => {
  const base = { ...factory('improvement'), id: 'revision', name: 'Revisión', default: false };
  assert.deepEqual(WM.validateMode(base, { key: 'revision' }), []);
  const step = (patch) => ({ ...base, steps: { ...base.steps, reviewers: { ...base.steps.reviewers, ...patch } } });
  const variantes = [
    [{ ...base, color: 'rojo' }, /color: clave desconocida.*"rojo"/],
    [step({ max_rounds: 7 }), /steps\.reviewers\.max_rounds: .*1 a 6 \(es 7\)/],
    [step({ effort: 'extremo' }), /steps\.reviewers\.effort: .*\(es "extremo"\)/],
    [step({ level: 'opus' }), /steps\.reviewers\.level: .*economy.*\(es "opus"\)/],
    [base, /id: tiene que ser igual a su clave en la sección, «otra» \(es "revision"\)/, 'otra'],
  ];
  for (const [mode, re, key = 'revision'] of variantes) {
    const ps = WM.validateMode(mode, { key });
    assert.ok(ps.some((p) => re.test(p)), `${re} en ${JSON.stringify(ps)}`);
  }
  const sinChecks = { ...base, steps: { ...base.steps, plan: { ...base.steps.plan, checks: { mutation: true } } } };
  assert.ok(WM.validateMode(sinChecks, { key: 'revision' }).some((p) => /steps\.plan\.checks\.mutation: este paso no tiene casillas/.test(p)));
  const { story, ...sinStory } = base; // eslint-disable-line no-unused-vars
  assert.ok(WM.validateMode(sinStory, { key: 'revision' }).some((p) => /story: falta/.test(p)));
});

test('T7 WorkModes_NombreRepetido_Problema @story-9.1 @ac-5', () => {
  const otra = { ...factory('small-change'), id: 'mejora-chica', name: 'mejora', default: false };
  const r = WM.readModes({ tree: withModes({ 'mejora-chica': otra }) });
  const p = r.problems.find((x) => /se llama igual/.test(x));
  assert.ok(p, JSON.stringify(r.problems));
  assert.match(p, /«mejora-chica»/);
  assert.match(p, /«improvement»/);
});

test('T10 WorkModes_NucleoApagado_Problema @story-9.1 @ac-7', () => {
  for (const s of CORE) {
    const m = factory('small-change');
    m.steps[s].on = false;
    const ps = WM.validateMode(m, { key: 'small-change' });
    assert.ok(ps.some((p) => p.includes('small-change') && p.includes(`«${s}»`) && p.includes('es del núcleo: no se apaga')), `${s}: ${JSON.stringify(ps)}`);
  }
});

test('T11 WorkModes_PasoSinElQueNecesita_Problema @story-9.1 @ac-8', () => {
  const sinPlan = factory('improvement'); sinPlan.steps.plan.on = false;
  assert.ok(WM.validateMode(sinPlan, { key: 'improvement' }).some((p) => /«approve-plan».*necesita «plan»/.test(p)));

  const historiaSinHistoria = factory('small-change'); historiaSinHistoria.steps['validate-story'].on = true;
  assert.ok(WM.validateMode(historiaSinHistoria, { key: 'small-change' }).some((p) => /«validate-story».*sin historia/.test(p)));

  const matrizSinHistoria = factory('small-change');
  matrizSinHistoria.steps['live-check'].on = true; matrizSinHistoria.steps['live-check'].checks.criteria_matrix = true;
  assert.ok(WM.validateMode(matrizSinHistoria, { key: 'small-change' }).some((p) => /«criteria_matrix».*sin historia/.test(p)));

  const guiaSinPaso = factory('improvement'); guiaSinPaso.steps['live-check'].checks.tester_guide = true;
  assert.ok(WM.validateMode(guiaSinPaso, { key: 'improvement' }).some((p) => /«tester_guide».*«live-check» está apagado/.test(p)));

  const apagadaEnApagado = factory('improvement'); apagadaEnApagado.steps['live-check'].checks.manual_check = false;
  assert.deepEqual(WM.validateMode(apagadaEnApagado, { key: 'improvement' }), [], 'una casilla apagada en un paso apagado no es problema');
});

test('T12 WorkModes_ModoRoto_NoRompeLosDemas @story-9.1 @ac-10', () => {
  const uno = { ...factory('urgent'), id: 'turno-noche', name: 'Turno noche' };
  const dos = { ...factory('small-change'), id: 'retoque', name: 'Retoque' };
  const roto = { ...factory('small-change'), id: 'roto', name: 'Roto', sabor: 'dulce' };
  const r = WM.readModes({ tree: withModes({ 'turno-noche': { ...uno, default: false }, retoque: { ...dos, default: false }, roto: { ...roto, default: false } }) });
  assert.ok(ids(r.active).includes('turno-noche') && ids(r.active).includes('retoque'));
  assert.ok(!ids(r.all).includes('roto'));
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /«roto».*sabor/);

  const ilegible = WM.readModes({ tree: tree({ 'team-repos.json': '{ "version": 1, ' }) });
  assert.deepEqual(ids(ilegible.active), ['new-feature', 'improvement', 'small-change', 'urgent']);
  assert.ok(ilegible.problems.some((p) => /team-repos\.json no se pudo leer/.test(p)), JSON.stringify(ilegible.problems));
});

test('T13 WorkModes_SinPredeterminadoODos_CaeEnFabrica @story-9.1 @ac-11', () => {
  const casos = {
    ninguno: { 'new-feature': { ...factory('new-feature'), default: false } },
    dos: { improvement: { ...factory('improvement'), default: true } },
    archivado: { 'new-feature': { ...factory('new-feature'), default: true, archived: true } },
  };
  for (const [caso, modes] of Object.entries(casos)) {
    const r = WM.readModes({ tree: withModes(modes) });
    assert.ok(r.problems.length > 0, caso);
    assert.equal(r.default.id, 'new-feature', caso);
    assert.equal(r.default.source, 'factory', caso);
    assert.equal(r.defaultSource, 'fallback', caso);
  }
  assert.ok(WM.readModes({ tree: withModes(casos.dos) }).problems.some((p) => /2 modos predeterminados/.test(p)));
  assert.ok(WM.readModes({ tree: withModes(casos.archivado) }).problems.some((p) => /predeterminado «new-feature» está archivado/.test(p)));
});

test('T14 WorkModes_TodosArchivados_QuedaFabrica @story-9.1 @ac-12', () => {
  const modes = Object.fromEntries(WM.FACTORY_MODES.map((m) => [m.id, { ...factory(m.id), archived: true }]));
  const r = WM.readModes({ tree: withModes(modes) });
  assert.ok(r.problems.some((p) => /todos los modos están archivados/.test(p)), JSON.stringify(r.problems));
  assert.deepEqual(ids(r.active), ['new-feature']);
  assert.equal(r.active[0].source, 'factory');
});

test('T16 WorkModesCli_Check_CodigosDeSalida @story-9.1 @ac-13 @ac-14', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'work-modes-home-'));
  temps.push(home);
  const run = (dir) => spawnSync(process.execPath, [CLI, 'check', '--tree', dir], { encoding: 'utf8', env: { ...process.env, HOME: home }, windowsHide: true });
  const sano = { 'new-feature': { ...factory('new-feature'), delegate: false } };
  const pideViejo = '2026.10.13.10';
  const casos = [
    ['sana', withModes(sano), 0],
    ['sin team-repos.json', tree(), 0],
    ['work_modes vacía', withModes({}), 0],
    ['un modo roto', withModes({ 'new-feature': { ...factory('new-feature'), sabor: 1 } }), 1],
    ['work_modes como lista', withModes([factory('urgent')]), 1],
    ['repo del perfil que pide menos', tree({ 'team-repos.json': goodTeam({ work_modes: sano }), 'team-layer.json': { schema: 1, name: 'acme', requires: { harness: `>= ${pideViejo}` } } }), 1],
    ['árbol instalado que pide menos', tree({ 'team-repos.json': goodTeam({ work_modes: sano }), '.tycon-team.json': { schema: 1, requires: pideViejo } }), 1],
    ['repo del perfil que pide lo justo', tree({ 'team-repos.json': goodTeam({ work_modes: sano }), 'team-layer.json': { schema: 1, name: 'acme', requires: { harness: `>= ${ORG.WORK_MODES_SINCE}` } } }), 0],
    ['ruta que no existe', path.join(os.tmpdir(), 'work-modes-no-existe-9-1'), 2],
  ];
  for (const [caso, dir, code] of casos) {
    const r = run(dir);
    assert.equal(r.status, code, `${caso}: ${r.stdout}${r.stderr}`);
    if (code === 2) continue;
    assert.match(r.stdout, /new-feature — Funcionalidad nueva/, caso);
    assert.match(r.stdout, code ? /problema\(s\):\n {2}✖ / : /sin problemas/, caso);
  }
  assert.match(run(casos[5][1]).stdout, /work_modes lo conoce desde/);
  const list = spawnSync(process.execPath, [CLI, 'list', '--json', '--tree', casos[0][1]], { encoding: 'utf8', env: { ...process.env, HOME: home }, windowsHide: true });
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(JSON.parse(list.stdout), JSON.parse(JSON.stringify(WM.readModes({ tree: casos[0][1] }))));
});

test('T23 WorkModes_LectoresDetrasDelRegistro @story-9.1 @ac-15 @story-9.5 @ac-21 @story-9.7 @ac-21', () => {
  // los modos los leen el registro de la elección (work-mode-choice.js) y la corrida (run-mode.js); el registro lo
  // llaman las entradas del encargo, todas detrás de su LIVE (apagado hasta que salgan los modos), y run-mode.js. Los
  // frenos de la corrida leen el modo sólo a través de run-mode.js, que responde sólo con un registro aceptado
  const SKIP = new Set(['.git', 'node_modules', '.claude']);
  const tests = [path.join(ROOT, 'scripts', 'tests'), path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests')];
  // los que sólo ANOTAN los modos, sin que cambie nada de lo que se hace: «Corrió con» guarda cuáles estaban activos al
  // arrancar una ejecución
  // y los que sólo VALIDAN contra los modos: las reglas que suman controles (9.9) leen los ids de los modos para decir
  // si una regla nombra uno que existe, y la versión que pide la capa; no deciden nada por el modo de una corrida
  const soloAnotan = new Set([path.join(ROOT, 'scripts', 'lib', 'ran-with.js'), path.join(ROOT, 'scripts', 'lib', 'work-rules.js')]);
  const found = { 'work-modes': [], 'work-mode-choice': [] };
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !tests.includes(p)) walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name) || soloAnotan.has(p)) continue;
      const src = fs.readFileSync(p, 'utf8');
      for (const mod of Object.keys(found)) {
        if (p === path.join(ROOT, 'scripts', 'lib', `${mod}.js`)) continue;
        if (new RegExp(`(require\\s*\\(|import\\s*\\(|from\\s+)[^;\\n]*${mod}(\\.js)?['"\`]`).test(src)) found[mod].push(path.relative(ROOT, p).split(path.sep).join('/'));
      }
    }
  };
  walk(ROOT);
  // leen los modos el registro de la elección, la corrida y el portón del modo (work-mode-gate.js, para verificar el
  // registro en la CI: detrás de su propia fecha, MODE_GATE_FROM, que nace en null)
  const RUN_MODE = 'skills/tycon-pipeline/scripts/lib/run-mode.js';
  const PORTON = 'scripts/lib/work-mode-gate.js';
  // step-runners.js lee de work-modes.js sólo la tabla de pasos (MODE_STEPS); el modo de la corrida lo toma de
  // run-mode.js (`modeOf`), es decir del registro aceptado
  const STEP_RUNNERS = 'skills/tycon-pipeline/scripts/lib/step-runners.js';
  assert.deepEqual(found['work-modes'].sort(), ['scripts/lib/work-mode-choice.js', PORTON, RUN_MODE, STEP_RUNNERS].sort(), 'leen los modos el registro de la elección, la corrida, el portón del modo y quién hace cada paso (salvo los que sólo los anotan)');
  assert.equal(require(path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js')).MODE_GATE_FROM, null, 'el portón del modo está apagado de fábrica');
  const sr = fs.readFileSync(path.join(ROOT, STEP_RUNNERS), 'utf8');
  assert.match(sr, /require\('\.\/run-mode\.js'\)\.modeOf\(/, 'step-runners.js toma el modo de la corrida del registro, por run-mode.js');
  assert.ok(!/readModes\(/.test(sr), 'step-runners.js no lee los modos de la organización');
  // las tres entradas del encargo, la constancia de Codex que la persona da en su terminal, la corrida y el portón del
  // modo (que usa el renglón y la tabla de claves del registro, detrás de su fecha)
  const entradas = ['scripts/lib/harness-sign.js', 'scripts/tools/coordination.js', 'skills/tycon-pipeline/scripts/lib/marker-adhoc.js', 'skills/tycon-pipeline/scripts/lib/pipeline-start.js'];
  // y el gancho del cuadro, que deja la ficha de la tarea con prioridad, también detrás de LIVE
  const gancho = 'scripts/hooks/owner-approval-record.js';
  assert.deepEqual(found['work-mode-choice'].sort(), [gancho, ...entradas, RUN_MODE, PORTON].sort(), 'el registro lo llaman las entradas del encargo, la constancia de Codex, run-mode.js, el gancho del cuadro y el portón del modo');
  for (const rel of entradas) assert.match(fs.readFileSync(path.join(ROOT, rel), 'utf8'), /live:\s*WMC\.LIVE\b/, `${rel} llama detrás de LIVE`);
  assert.match(fs.readFileSync(path.join(ROOT, gancho), 'utf8'), /typeof live === 'boolean' \? live : WMC\.LIVE\b/, `${gancho} escribe detrás de LIVE`);
  // run-mode.js lee el registro con `read`, que sólo devuelve registros aceptados (vigente sale de los aceptados)
  assert.match(fs.readFileSync(path.join(ROOT, RUN_MODE), 'utf8'), /\.read\(\{/, 'run-mode.js lee el modo por `read` del registro');
});

test('T19 ValidateMode_CasillasQueNecesitan @story-9.8 @ac-17', () => {
  // un modo sin historia no prende las casillas que necesitan una historia
  for (const c of ['tests_first', 'mutation', 'tester_guide', 'manual_check']) {
    const m = factory('small-change');
    const def = WM.MODE_CHECKS.find((x) => x.id === c);
    m.steps[def.step].on = true;
    m.steps[def.step].checks[c] = true;
    if (c === 'manual_check') m.steps[def.step].checks.tester_guide = true;
    const ps = WM.validateMode(m, { key: 'chico' });
    assert.ok(ps.some((p) => p.includes(`checks.${c}`) && /necesita una historia/.test(p)), `${c}: ${ps.join(' | ')}`);
  }
  // la prueba a mano necesita la guía para el tester
  const sinGuia = factory('new-feature');
  sinGuia.steps['live-check'].checks.manual_check = true;
  sinGuia.steps['live-check'].checks.tester_guide = false;
  const ps = WM.validateMode(sinGuia, { key: 'nueva' });
  assert.ok(ps.some((p) => p.includes('checks.manual_check') && /tester_guide/.test(p) && /guía para el tester/.test(p)), ps.join(' | '));
  for (const m of WM.FACTORY_MODES) assert.deepEqual(WM.validateMode(m, { key: m.id }), [], `${m.id} de fábrica sigue sin problemas`);
});

test('T20 WorkModes_CasillasDetrasDeRunMode @story-9.8 @ac-18', () => {
  // las casillas de un modo las leen sólo los modos, el registro de la elección y la corrida; los frenos preguntan a
  // run-mode.js (`checkOn`, `checkOnStamp`, `qaGuideModeFor`, `flagCheck`)
  const SKIP = new Set(['.git', 'node_modules', '.claude']);
  const tests = [path.join(ROOT, 'scripts', 'tests'), path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests')];
  const LEE = /workMode\s*\.\s*checks\b|workMode\s*\[\s*['"]checks['"]|\.steps\b[^;\n]{0,80}?\.checks\b|\bsteps\s*\[[^\]\n]+\]\s*\.\s*checks\b/;
  const quienes = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !tests.includes(p)) walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name)) continue;
      if (LEE.test(fs.readFileSync(p, 'utf8'))) quienes.push(path.relative(ROOT, p).split(path.sep).join('/'));
    }
  };
  walk(ROOT);
  // work-mode-gate.js (el portón de CI del modo, 9.6) lee la copia del registro para escribir «No tuvo: …» en el
  // pedido, como work-mode-choice.js: no es un freno que decida con el marcador
  const PERMITIDOS = ['scripts/lib/work-mode-choice.js', 'scripts/lib/work-modes.js', 'scripts/lib/work-mode-gate.js', 'skills/tycon-pipeline/scripts/lib/run-mode.js'];
  assert.deepEqual(quienes.filter((f) => !PERMITIDOS.includes(f)), [], 'nadie más lee las casillas de un modo');
  const P = (f) => fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', f), 'utf8');
  const frenos = {
    'lib/mutation-gate.js': /checkOn\(marker, 'mutation'/,
    'on-atdd-preedit.js': /checkOn\(marker, 'tests_first'/,
    'lib/marker-complete-step.js': /checkOn\(marker, 'coverage_min'/,
    'lib/marker-steps.js': /checkOnStamp\(/,
    'lib/manual-checks.js': /checkOn\(marker, 'manual_check'/,
    'lib/pipeline-reviewers.js': /checkOn\([^)]*'story_review'/,
    'lib/pipeline-advisor-context.js': /checkOn\([^)]*'coverage_min'/,
    'on-pre-commit.js': /checkOn\([^)]*'tests_first'/,
  };
  for (const [f, re] of Object.entries(frenos)) assert.match(P(f), re, `${f} pregunta a run-mode.js`);
  // la ventana de permiso sólo mira si la corrida tiene modo (no lee casillas) y no carga run-mode.js: así no suma una
  // carga a las bibliotecas del click (base-controls T115c)
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'), 'utf8'), /run-mode\.js['"]/, 'owner-window.js no carga run-mode.js');
  // MODE_CHECKS no cambia de ids ni de pasos
  assert.deepEqual(WM.MODE_CHECKS.map((c) => [c.id, c.step]), [['story_review', 'validate-story'], ['tests_first', 'implement'], ['mutation', 'run-tests'],
    ['coverage_min', 'run-tests'], ['criteria_matrix', 'live-check'], ['tester_guide', 'live-check'], ['manual_check', 'live-check']]);
});

// T18 WorkModes_ReemplazoConNombreRepetido_VuelveElDeFabrica
// 🔴 Falla con: descartar el modo de la organización que reemplaza a uno de fábrica y choca de nombre con otro activo, sin
//    devolver el de fábrica. La organización perdía «Urgencia» entera por un nombre repetido; con un modo inválido, el de
//    fábrica quedaba.
test('T18 WorkModes_ReemplazoConNombreRepetido_VuelveElDeFabrica @story-9.1 @ac-5 @ac-10', () => {
  const choca = { ...factory('urgent'), name: 'Mejora' };
  const r = WM.readModes({ tree: withModes({ urgent: choca }) });
  const urgent = r.active.find((m) => m.id === 'urgent');
  assert.ok(urgent, `el modo urgent sigue: ${JSON.stringify(ids(r.active))}`);
  assert.equal(urgent.source, 'factory', 'vuelve el de fábrica');
  assert.equal(urgent.name, 'Urgencia');
  assert.match(r.problems.join('\n'), /modo «urgent» no se usa \(queda el de fábrica\): se llama igual que «improvement»/);
  // uno nuevo, sin uno de fábrica atrás, sigue quedando afuera
  const nuevo = WM.readModes({ tree: withModes({ 'otra-mejora': { ...factory('small-change'), id: 'otra-mejora', name: 'Mejora', default: false } }) });
  assert.ok(!ids(nuevo.active).includes('otra-mejora'));
  assert.match(nuevo.problems.join('\n'), /modo «otra-mejora» no se usa: se llama igual/);
  // el de fábrica no vuelve si su nombre ya lo usa otro activo: nunca dos activos con el mismo nombre
  const dos = WM.readModes({ tree: withModes({ improvement: { ...factory('improvement'), name: 'Urgencia' }, urgent: { ...factory('urgent'), name: 'Urgencia' } }) });
  assert.equal(dos.active.filter((m) => m.name === 'Urgencia').length, 1, JSON.stringify(dos.active.map((m) => [m.id, m.name])));
  assert.ok(!ids(dos.active).includes('urgent'));
  // ni desplaza a un modo que vale y viene después con ese nombre
  const desplaza = WM.readModes({ tree: withModes({ improvement: { ...factory('improvement'), name: 'Funcionalidad nueva' }, 'x-nuevo': { ...factory('small-change'), id: 'x-nuevo', name: 'Mejora', default: false } }) });
  assert.ok(ids(desplaza.active).includes('x-nuevo'), `el modo nuevo queda: ${JSON.stringify(ids(desplaza.active))}`);
  assert.ok(!ids(desplaza.active).includes('improvement'));
});

// T19 WorkModes_NombreCasiIgual_EsRepetido
// 🔴 Falla con: comparar los nombres sólo sin mayúsculas: «Cambio  chico» (dos espacios) o una «é» escrita como «e» más la
//    tilde aparte pasaban como nombres distintos y quien elige veía dos modos con el mismo nombre.
test('T19 WorkModes_NombreCasiIgual_EsRepetido @story-9.1 @ac-5', () => {
  for (const [caso, name] of [['dos espacios', 'Cambio  chico'], ['espacio al borde', ' cambio chico '], ['tilde aparte', 'Mejora rápida'.normalize('NFD')]]) {
    const base = caso === 'tilde aparte' ? { 'mejora-rapida': { ...factory('small-change'), id: 'mejora-rapida', name: 'Mejora rápida', default: false } } : {};
    const r = WM.readModes({ tree: withModes({ ...base, 'otro-modo': { ...factory('small-change'), id: 'otro-modo', name, default: false } }) });
    assert.ok(!ids(r.active).includes('otro-modo'), `${caso}: «${name}» es el mismo nombre que otro activo`);
    assert.match(r.problems.join('\n'), /modo «otro-modo» no se usa: se llama igual/, caso);
  }
});

// T20 WorkModes_TopeDelNombre_CuentaLetras
// 🔴 Falla con: contar el largo del nombre en unidades de texto del lenguaje y no en letras: 25 emojis se rechazaban por
//    pasar las 40 letras.
test('T20 WorkModes_TopeDelNombre_CuentaLetras @story-9.1 @ac-5', () => {
  const con = (name) => WM.validateMode({ ...factory('small-change'), id: 'x', name, default: false }, { key: 'x' }).filter((p) => /name/.test(p));
  assert.deepEqual(con('🚀'.repeat(40)), [], '40 emojis son 40 letras');
  assert.equal(con('🚀'.repeat(41)).length, 1, '41 pasan el tope');
  assert.deepEqual(con('ñ'.repeat(40)), []);
  assert.deepEqual(con('é'.normalize('NFD').repeat(40)), [], 'una tilde escrita aparte no cuenta como otra letra');
});

// T21 WorkModesCli_List_SaleComoCheck
// 🔴 Falla con: que `list --json` salga 0 cuando la capa pide una versión del arnés que no conoce la sección, mientras
//    `check` sale 1 con la misma carpeta: la cabecera promete el mismo código de salida para la línea de comandos.
test('T21 WorkModesCli_List_SaleComoCheck @story-9.1 @ac-14', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'work-modes-home-'));
  temps.push(home);
  const sano = { 'new-feature': { ...factory('new-feature'), delegate: false } };
  const pideViejo = tree({ 'team-repos.json': goodTeam({ work_modes: sano }), 'team-layer.json': { schema: 1, name: 'acme', requires: { harness: '>= 2026.10.13.10' } } });
  const run = (cmd) => spawnSync(process.execPath, [CLI, ...cmd, '--tree', pideViejo], { encoding: 'utf8', env: { ...process.env, HOME: home }, windowsHide: true });
  assert.equal(run(['check']).status, 1);
  const list = run(['list', '--json']);
  assert.equal(list.status, 1, 'sale como check');
  assert.match(list.stderr, /work_modes lo conoce desde/, 'y dice por qué');
  assert.deepEqual(JSON.parse(list.stdout), JSON.parse(JSON.stringify(WM.readModes({ tree: pideViejo }))), 'imprime lo mismo que readModes');
});

// --- las acciones extra de un paso (9.14) ------------------------------------------------------------------------------

const conAccion = (base, paso, momento, renglones) => {
  const m = factory(base);
  m.steps[paso].actions = { ...m.steps[paso].actions, [momento]: renglones };
  return m;
};

test('T2 WorkModes_Actions_Forma @story-9.14 @ac-2', () => {
  for (const m of WM.FACTORY_MODES) {
    // sin acciones de paquetes; las del arnés (las integraciones de hoy) las mira WorkModes_FabricaConLasDeHoy
    const sinArnes = (l) => l.filter((r) => !String(r.action).startsWith(`${WM.HARNESS_PACK}/`));
    for (const s of WM.STEP_IDS) assert.deepEqual({ before: sinArnes(m.steps[s].actions.before), after: sinArnes(m.steps[s].actions.after) }, { before: [], after: [] }, `${m.id}.${s}: listas vacías`);
    assert.deepEqual(WM.validateMode(m, { key: m.id }), [], `${m.id} de fábrica vale`);
  }
  const sinClave = factory('improvement'); delete sinClave.steps.plan.actions;
  assert.ok(WM.validateMode(sinClave, { key: 'improvement' }).some((p) => /steps\.plan\.actions: falta/.test(p)));
  const repetida = conAccion('improvement', 'plan', 'after', [{ action: 'p/a' }, { action: 'p/a', stop_on_fail: true }]);
  assert.ok(WM.validateMode(repetida, { key: 'improvement' }).some((p) => /steps\.plan\.actions\.after: .*«p\/a».*repetida/.test(p)));
  const seis = conAccion('improvement', 'plan', 'before', [1, 2, 3, 4, 5, 6].map((n) => ({ action: `p/a${n}` })));
  assert.ok(WM.validateMode(seis, { key: 'improvement' }).some((p) => /steps\.plan\.actions\.before: hasta 5 acciones por momento \(son 6\)/.test(p)));
  const siTexto = conAccion('improvement', 'plan', 'after', [{ action: 'p/a', stop_on_fail: 'si' }]);
  assert.ok(WM.validateMode(siTexto, { key: 'improvement' }).some((p) => /steps\.plan\.actions\.after\[0\]\.stop_on_fail: .*true o false/.test(p)));
  const otraForma = factory('improvement'); otraForma.steps.plan.actions = { before: [], after: [], during: [] };
  assert.ok(WM.validateMode(otraForma, { key: 'improvement' }).some((p) => /steps\.plan\.actions\.during: clave desconocida/.test(p)));
  const claveDeMas = conAccion('improvement', 'plan', 'after', [{ action: 'p/a', cuando: 'siempre' }]);
  assert.ok(WM.validateMode(claveDeMas, { key: 'improvement' }).some((p) => /steps\.plan\.actions\.after\[0\]\.cuando: clave desconocida/.test(p)));
  // un modo con una acción mal escrita queda afuera, como cualquier modo roto
  const r = WM.readModes({ tree: withModes({ improvement: repetida }) });
  assert.ok(r.problems.length > 0);
  assert.equal(r.active.find((m) => m.id === 'improvement').source, 'factory', 'vuelve el de fábrica');
});

test('T3 WorkModes_Actions_PasosDeControl @story-9.14 @ac-3', () => {
  assert.deepEqual([...WM.CONTROL_STEPS], ['validate-story', 'plan-review', 'run-tests', 'reviewers', 'adversarial-pass', 'live-check']);
  for (const paso of WM.CONTROL_STEPS) {
    const ps = WM.validateMode(conAccion('new-feature', paso, 'after', [{ action: 'p/a' }]), { key: 'new-feature' });
    assert.ok(ps.some((p) => p.includes(`${paso}: es un paso de control: no lleva acciones extra`)), `${paso}: ${JSON.stringify(ps)}`);
  }
  const permitidos = WM.STEP_IDS.filter((s) => !WM.CONTROL_STEPS.includes(s));
  assert.deepEqual(permitidos, ['start', 'plan', 'approve-plan', 'implement', 'prepare-commit']);
  for (const paso of permitidos) {
    for (const momento of ['before', 'after']) {
      assert.deepEqual(WM.validateMode(conAccion('new-feature', paso, momento, [{ action: 'p/a', stop_on_fail: true }]), { key: 'new-feature' }), [], `${paso}.${momento}`);
    }
  }
});

test('T4 WorkModes_Actions_SoloNombre @story-9.14 @ac-4', () => {
  for (const malo of ['node x.js', '../x', 'pack sin barra', 'p/', '/a', 'P/a', 'p/a/b']) {
    const ps = WM.validateMode(conAccion('improvement', 'plan', 'after', [{ action: malo }]), { key: 'improvement' });
    assert.ok(ps.some((p) => /steps\.plan\.actions\.after\[0\]\.action: .*<paquete>\/<id>/.test(p)), `${malo}: ${JSON.stringify(ps)}`);
  }
  assert.deepEqual(WM.validateMode(conAccion('improvement', 'plan', 'after', [{ action: 'extra-action-example/write-note' }]), { key: 'improvement' }), [],
    'válido aunque el paquete no esté instalado');
});

test('T28 WorkModes_LectoresDeLasAcciones @story-9.14 @ac-28', () => {
  // fuera de pruebas, sólo extra-actions.js lee `actions` de un modo, y lo lee de la copia que da run-mode.js
  const SKIP = new Set(['.git', 'node_modules', '.claude', 'tests', 'examples', 'controls-bench']);
  const EA = 'skills/tycon-pipeline/scripts/lib/extra-actions.js';
  const lectores = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name)) continue;
      const rel = path.relative(ROOT, p).split(path.sep).join('/');
      if (rel === 'scripts/lib/work-modes.js') continue;   // la que define y valida la forma
      // `actions` de otra cosa que un modo: lo que devuelve el despliegue de las skills compartidas
      if (rel === 'build/deploy-shared-skills.js') continue;
      const src = fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/\.actions\b|\[['"]actions['"]\]/.test(src)) lectores.push(rel);
    }
  };
  walk(ROOT);
  assert.deepEqual(lectores, [EA], 'sólo extra-actions.js lee las acciones de un modo');
  const src = fs.readFileSync(path.join(ROOT, EA), 'utf8');
  assert.doesNotMatch(src, /require\([^)]*work-modes(\.js)?['"]/, 'no lee los modos del perfil');
  assert.doesNotMatch(src, /require\([^)]*work-mode-choice(\.js)?['"]/, 'no lee el registro por su cuenta');
  assert.match(src, /require\([^)]*run-mode(\.js)?['"]/, 'la copia sale de run-mode.js');
});

// --- historia 9.15: las acciones del arnés y la casilla del comentario vivo --------------------------------------------

const deFabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
function conRenglon(base, paso, momento, renglones, extra = {}) {
  const m = { ...deFabrica(base), ...extra };
  for (const st of Object.values(m.steps)) st.actions = { before: [], after: [] };
  m.steps[paso].actions[momento] = renglones;
  return m;
}

test('T4 WorkModes_HarnessMomentoUnico @story-9.15 @ac-4', () => {
  const p1 = WM.validateMode(conRenglon('new-feature', 'implement', 'after', [{ action: 'harness/notify-run-closed' }]), { key: 'new-feature' });
  assert.ok(p1.some((p) => /harness\/notify-run-closed: va sólo después de Guardar el cambio/.test(p)), p1.join('\n'));
  const p2 = WM.validateMode(conRenglon('new-feature', 'start', 'before', [{ action: 'harness/time-tracking-start' }]), { key: 'new-feature' });
  assert.ok(p2.some((p) => /harness\/time-tracking-start: va sólo después del Arranque/.test(p)), p2.join('\n'));
  const p3 = WM.validateMode(conRenglon('small-change', 'start', 'after', [{ action: 'harness/time-tracking-start' }]), { key: 'small-change' });
  assert.ok(p3.some((p) => /harness\/time-tracking-start: el camino corto no tiene esa parte/.test(p)), p3.join('\n'));
  const p4 = WM.validateMode(conRenglon('new-feature', 'implement', 'after', [{ action: 'harness/no-existe' }]), { key: 'new-feature' });
  assert.ok(p4.some((p) => /harness\/no-existe: no es una acción del arnés/.test(p)), p4.join('\n'));
  const bien = conRenglon('new-feature', 'start', 'after', [{ action: 'harness/time-tracking-start' }, { action: 'harness/work-item-activate', stop_on_fail: true }]);
  bien.steps['prepare-commit'].actions.after = [{ action: 'harness/notify-run-closed' }];
  assert.deepEqual(WM.validateMode(bien, { key: 'new-feature' }), [], 'las tres en su momento');
  assert.deepEqual(WM.HARNESS_ACTIONS.map((a) => [a.id, a.moment.step, a.moment.when]), [
    ['time-tracking-start', 'start', 'after'], ['work-item-activate', 'start', 'after'], ['notify-run-closed', 'prepare-commit', 'after'],
  ]);
});

test('T5 WorkModes_FabricaConLasDeHoy @story-9.15 @ac-5', () => {
  const acciones = (m, paso, momento) => m.steps[paso].actions[momento];
  for (const id of ['new-feature', 'improvement']) {
    const m = WM.FACTORY_MODES.find((x) => x.id === id);
    assert.deepEqual(acciones(m, 'start', 'after'), [{ action: 'harness/time-tracking-start', stop_on_fail: false }, { action: 'harness/work-item-activate', stop_on_fail: false }], id);
    assert.deepEqual(acciones(m, 'prepare-commit', 'after'), [{ action: 'harness/notify-run-closed', stop_on_fail: false }], id);
    assert.equal(m.status_comment, true, id);
  }
  for (const id of ['small-change', 'urgent']) {
    const m = WM.FACTORY_MODES.find((x) => x.id === id);
    for (const st of Object.values(m.steps)) assert.deepEqual(st.actions, { before: [], after: [] }, id);
    assert.equal(m.status_comment, false, id);
  }
  for (const m of WM.FACTORY_MODES) assert.deepEqual(WM.validateMode(m, { key: m.id }), [], m.id);
});

test('T14 WorkModes_StatusComment @story-9.15 @ac-14', () => {
  const p1 = WM.validateMode({ ...deFabrica('new-feature'), status_comment: 'si' }, { key: 'new-feature' });
  assert.ok(p1.some((p) => /status_comment: tiene que ser true o false/.test(p)), p1.join('\n'));
  const p2 = WM.validateMode({ ...deFabrica('small-change'), status_comment: true }, { key: 'small-change' });
  assert.ok(p2.some((p) => /status_comment: el camino corto no escribe comentario vivo/.test(p)), p2.join('\n'));
  assert.deepEqual(WM.validateMode({ ...deFabrica('new-feature'), status_comment: false }, { key: 'new-feature' }), []);
  const sinClave = deFabrica('new-feature');
  delete sinClave.status_comment;
  assert.deepEqual(WM.validateMode(sinClave, { key: 'new-feature' }), [], 'un modo guardado sin la clave sigue válido');
  assert.equal(WM.statusCommentOf(sinClave), true, 'sin la clave, con historia: true');
  const corto = deFabrica('small-change');
  delete corto.status_comment;
  assert.equal(WM.statusCommentOf(corto), false, 'sin la clave, sin historia: false');
  assert.ok(WM.OPTIONAL_MODE_KEYS.includes('status_comment'));
  assert.ok(!WM.MODE_KEYS.includes('status_comment'), 'opcional: fuera de las que se exigen');
});

test('T20 WorkModes_LectoresDetrasDelRegistro @story-9.15 @ac-20', () => {
  // fuera de pruebas, sólo extra-actions.js (con la copia de run-mode.js) y work-modes.js nombran las acciones del arnés
  // o leen la casilla del comentario vivo de un modo
  const SKIP = new Set(['.git', 'node_modules', '.claude', 'tests', 'examples', 'controls-bench']);
  const nombran = [];
  const leen = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name)) continue;
      const rel = path.relative(ROOT, p).split(path.sep).join('/');
      const src = fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // la referencia entera o el id suelto de una de las tres
      if (/['"`]harness\/[a-z]|['"`](time-tracking-start|work-item-activate|notify-run-closed)['"`]/.test(src)) nombran.push(rel);
      // la clave de la copia, o la casilla ya leída en el marcador (run-mode.js la escribe, no la lee)
      if (/\b(copia|mode|modo|copy)\.status_comment\b|\[['"]status_comment['"]\]|\bworkMode\.statusComment\b|\bwm\.statusComment\b/.test(src)) leen.push(rel);
    }
  };
  walk(ROOT);
  const permitidos = ['scripts/lib/work-modes.js', 'skills/tycon-pipeline/scripts/lib/extra-actions.js'];
  assert.deepEqual(nombran.filter((r) => !permitidos.includes(r)), [], 'nadie más nombra las acciones del arnés');
  assert.deepEqual(leen.filter((r) => ![...permitidos, 'skills/tycon-pipeline/scripts/lib/run-mode.js'].includes(r)), [], 'nadie más lee status_comment de un modo');
  assert.ok(leen.includes('skills/tycon-pipeline/scripts/lib/extra-actions.js'), 'extra-actions.js la lee');
});
