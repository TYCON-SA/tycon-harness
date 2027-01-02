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
const { repoFiles } = require('./lib/repo-files.js');
const { STEPS } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-modes.js');

/**
 * Los archivos de código del repo, sin los de `fuera` ni los de `.advisors`, que guarda la evidencia de cada historia: un
 * guion de ahí no es una pieza del arnés, aunque git lo tenga guardado.
 */
function codigoDelRepo(fuera) {
  const archivos = repoFiles(ROOT, '*.js', '*.cjs', '*.mjs').filter((f) => !fuera.test(f) && !/(^|\/)\.advisors\//.test(f));
  assert.ok(archivos.length > 300, `git listó ${archivos.length} archivos de código: así no se mira nada`);
  return archivos;
}
const SIN_PRUEBAS = /^(scripts|skills\/tycon-pipeline\/scripts)\/tests\//;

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
  const integraciones = ['time_tracking', 'card_active', 'close_notice', 'status_comment'];

  // ningún modo de fábrica delega hasta tener pruebas que lo aconsejen; prenderla es de quien elige sus modos
  assert.deepEqual(WM.FACTORY_MODES.filter((m) => m.delegate).map((m) => m.id), [], 'de fábrica no delega ninguno @story-9.13');
  const nf = factory('new-feature');
  assert.deepEqual([nf.story, nf.delegate, nf.priority, nf.default], ['full', false, false, true]);
  assert.deepEqual(onSteps(nf), WM.STEP_IDS, 'funcionalidad nueva: todos los pasos');
  assert.deepEqual(rounds(nf), [3]);
  assert.deepEqual(tuning(nf), flat({ 'plan-review': 'strong/high', 'adversarial-pass': 'max/high' }));
  assert.deepEqual(onChecks(nf), ['story_review', 'suposicion_falsa', 'demasiado_complicado', 'tests_first', 'mutation', 'criteria_matrix', 'tester_guide', 'ci_fix', 'final_summary', ...integraciones]);

  const im = factory('improvement');
  assert.deepEqual([im.story, im.delegate, im.priority, im.default], ['short', false, false, false]);
  assert.deepEqual(onSteps(im), ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'prepare-commit']);
  assert.deepEqual(rounds(im), [3]);
  assert.deepEqual(tuning(im), flat());
  assert.deepEqual(onChecks(im), ['by_person', 'tests_first', 'mutation', 'ci_fix', 'final_summary', ...integraciones]);

  const sc = factory('small-change');
  assert.deepEqual([sc.story, sc.delegate, sc.priority, sc.default], ['none', false, false, false]);
  assert.deepEqual(onSteps(sc), CORE);
  assert.deepEqual(rounds(sc), [3]);
  assert.deepEqual(tuning(sc), flat());
  assert.deepEqual(onChecks(sc), ['ci_fix', 'final_summary', 'time_tracking'], 'sin historia, de las integraciones sólo las horas');

  const ur = factory('urgent');
  assert.deepEqual([ur.story, ur.delegate, ur.priority, ur.default], ['none', false, true, false]);
  assert.deepEqual(onSteps(ur), CORE);
  assert.deepEqual(rounds(ur), [1]);
  assert.deepEqual(tuning(ur), flat());
  assert.deepEqual(onChecks(ur), ['ci_fix', 'time_tracking']);
});

test('T3 WorkModes_FuncionalidadNueva_IgualAStepsJs @story-9.1 @ac-3', () => {
  assert.deepEqual(WM.stepsOf(factory('new-feature')), STEPS.map((s) => s.id), 'si steps.js suma un paso y el modo no lo trae, falla');
  assert.deepEqual(WM.stepsOf(factory('small-change')), CORE, 'sin revisiones no corre findings');
});

test('T4 WorkModes_Organizacion_ReemplazaYSuma @story-9.1 @ac-4', () => {
  // la casilla «delega» se prende en cualquier modo: uno de fábrica con historia y uno propio sin ella
  const nf = { ...factory('new-feature'), delegate: true };
  const hotfix = { ...factory('urgent'), id: 'hotfix-nocturno', name: 'Hotfix nocturno', default: false, delegate: true };
  const r = WM.readModes({ tree: withModes({ 'new-feature': nf, 'hotfix-nocturno': hotfix }) });
  assert.deepEqual(r.problems, []);
  assert.equal(r.active.length, 5);
  assert.deepEqual(ids(r.active), ['new-feature', 'improvement', 'small-change', 'urgent', 'hotfix-nocturno']);
  const got = (id) => r.active.find((m) => m.id === id);
  assert.equal(got('new-feature').delegate, true);
  assert.equal(got('hotfix-nocturno').delegate, true);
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
    [{ ...base, story: 'media' }, /story: .*full.*\(es "media"\)/],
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
  const roto = { ...factory('small-change'), id: 'roto', name: 'Roto', story: 'dulce' };
  const r = WM.readModes({ tree: withModes({ 'turno-noche': { ...uno, default: false }, retoque: { ...dos, default: false }, roto: { ...roto, default: false } }) });
  assert.ok(ids(r.active).includes('turno-noche') && ids(r.active).includes('retoque'));
  assert.ok(!ids(r.all).includes('roto'));
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /«roto».*story.*dulce/);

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
    ['un modo roto', withModes({ 'new-feature': { ...factory('new-feature'), story: 1 } }), 1],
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
  // llaman las entradas del encargo, todas desde la fecha de modes-launch.js, y run-mode.js. Los
  // frenos de la corrida leen el modo sólo a través de run-mode.js, que responde sólo con un registro aceptado
  // los que sólo ANOTAN los modos, sin que cambie nada de lo que se hace: «Corrió con» guarda cuáles estaban activos al
  // arrancar una ejecución
  // y los que sólo VALIDAN contra los modos: las reglas que suman controles (9.9) leen los ids de los modos para decir
  // si una regla nombra uno que existe, y la versión que pide la capa; no deciden nada por el modo de una corrida
  // la pestaña Configuración del sitio valida lo que se propone, y mode-changes.js escribe lo que se cambió en la página de
  // los modos; ninguno decide nada de una corrida
  // y los que sólo MUESTRAN los modos: la pestaña «Cómo trabaja» del sitio (9.18, criterio 14) los lee para decir qué
  // pasos hace cada uno, desde que se prende algún grupo, mode-log.js, quién los cambió, y mode-cost.js, cuánto gastan; no deciden nada de
  // una corrida
  const soloAnotan = new Set([path.join(ROOT, 'scripts', 'lib', 'ran-with.js'), path.join(ROOT, 'scripts', 'lib', 'work-rules.js'), path.join(ROOT, 'scripts', 'site', 'mode-log.js'), path.join(ROOT, 'scripts', 'site', 'mode-cost.js'),
    path.join(ROOT, 'scripts', 'site', 'tabs', 'config.js'), path.join(ROOT, 'scripts', 'site', 'mode-changes.js'), path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js')]);
  // y el que los ESCRIBE a mano: pasa las opciones viejas del perfil a los modos. Lo corre quien mantiene el perfil y
  // ninguna otra pieza lo nombra (`llaman`, abajo): no decide nada en una corrida
  const CONVIERTE = path.join(ROOT, 'scripts', 'tools', 'convert-to-modes.js');
  soloAnotan.add(CONVIERTE);
  const llaman = [];
  const found = { 'work-modes': [], 'work-mode-choice': [] };
  for (const rel of codigoDelRepo(SIN_PRUEBAS)) {
    if (soloAnotan.has(path.join(ROOT, rel))) continue;
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (src.includes('convert-to-modes')) llaman.push(rel);
    for (const mod of Object.keys(found)) {
      if (rel === `scripts/lib/${mod}.js`) continue;
      if (new RegExp(`(require\\s*\\(|import\\s*\\(|from\\s+)[^;\\n]*${mod}(\\.js)?['"\`]`).test(src)) found[mod].push(rel);
    }
  }
  assert.deepEqual(llaman, [], 'el programa que convierte lo corre una persona: ninguna pieza lo llama');
  // el aviso del día en que se prenden los modos los nombra una vez, para contar si hay más de uno que elegir
  const AVISO = 'scripts/hooks/extension-notices.js';
  const aviso = fs.readFileSync(path.join(ROOT, AVISO), 'utf8');
  assert.deepEqual(aviso.match(/^.*work-mode-choice\.js.*$/gm).map((l) => l.replace(/^.*(\{ activeModes:)/, '$1').trim()), ["{ activeModes: () => require('../lib/work-mode-choice.js').modosActivos().length });"], 'el aviso sólo cuenta los modos, con la lista del cuadro');
  // leen los modos el registro de la elección, la corrida y el portón del modo (work-mode-gate.js, para verificar el
  // registro en la CI: desde la fecha del grupo del repo)
  const RUN_MODE = 'skills/tycon-pipeline/scripts/lib/run-mode.js';
  const PORTON = 'scripts/lib/work-mode-gate.js';
  // step-runners.js lee de work-modes.js sólo la tabla de pasos (MODE_STEPS); el modo de la corrida lo toma de
  // run-mode.js (`modeOf`), es decir del registro aceptado
  const STEP_RUNNERS = 'skills/tycon-pipeline/scripts/lib/step-runners.js';
  assert.deepEqual(found['work-modes'].sort(), ['scripts/lib/work-mode-choice.js', PORTON, RUN_MODE, STEP_RUNNERS].sort(), 'leen los modos el registro de la elección, la corrida, el portón del modo y quién hace cada paso (salvo los que sólo los anotan)');
  const sr = fs.readFileSync(path.join(ROOT, STEP_RUNNERS), 'utf8');
  assert.match(sr, /require\('\.\/run-mode\.js'\)\.modeOf\(/, 'step-runners.js toma el modo de la corrida del registro, por run-mode.js');
  assert.ok(!/readModes\(/.test(sr), 'step-runners.js no lee los modos de la organización');
  // las tres entradas del encargo, la constancia de Codex que la persona da en su terminal, la corrida y el portón del
  // modo (que usa el renglón y la tabla de claves del registro, detrás de su fecha)
  const entradas = ['scripts/lib/harness-sign.js', 'scripts/tools/coordination.js', 'skills/tycon-pipeline/scripts/lib/marker-adhoc.js', 'skills/tycon-pipeline/scripts/lib/pipeline-start.js'];
  // y el gancho del cuadro, que deja la ficha de la tarea con prioridad, también detrás de LIVE
  const gancho = 'scripts/hooks/owner-approval-record.js';
  // y el cierre de una historia, que sólo pregunta si un registro es bueno (`read`), para no contarlo como un cambio ajeno
  // y sumarlo al commit: no mira qué modo es ni decide nada por él
  const cierre = ['skills/tycon-pipeline/scripts/lib/marker-complete-step.js', 'skills/tycon-pipeline/scripts/lib/undeclared-changes.js'];
  for (const rel of cierre) assert.deepEqual(fs.readFileSync(path.join(ROOT, rel), 'utf8').match(/'work-mode-choice\.js'\)\)\S*/g).map((x) => x.replace(/^.*\)\)/, '').replace(/\(.*$/, '')), ['.read'], `${rel} sólo pregunta si el registro es bueno`);
  // y la lista de lo que la rama ya traía, que sólo usa `una` para limpiar un nombre de archivo en un aviso: no lee el registro
  const limpia = 'skills/tycon-pipeline/scripts/lib/branch-files.js';
  assert.deepEqual(fs.readFileSync(path.join(ROOT, limpia), 'utf8').match(/work-mode-choice\.js'\)[^\s(]*/g), ["work-mode-choice.js').una"], `${limpia} sólo limpia nombres`);
  assert.deepEqual(found['work-mode-choice'].sort(), [gancho, AVISO, ...entradas, ...cierre, limpia, RUN_MODE, PORTON].sort(), 'el registro lo llaman las entradas del encargo, la constancia de Codex, run-mode.js, el gancho del cuadro, el aviso del día, el portón del modo, el cierre de una historia y la lista de lo que la rama ya traía');
  // la elección en la terminal de Codex anda también con los modos apagados: el sello sólo lo da una sesión que la pide
  // las entradas que saben el repo no pasan `live`: decide la fecha de su grupo
  for (const rel of entradas.slice(1)) assert.deepEqual([...new Set(fs.readFileSync(path.join(ROOT, rel), 'utf8').match(/\blive:\s*WMC\.\w+/g))], rel.endsWith('coordination.js') ? ['live: WMC.LIVE'] : [], rel);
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
  const LEE = /workMode\s*\.\s*checks\b|workMode\s*\[\s*['"]checks['"]|\.steps\b[^;\n]{0,80}?\.checks\b|\bsteps\s*\[[^\]\n]+\]\s*\.\s*checks\b/;
  const quienes = codigoDelRepo(SIN_PRUEBAS).filter((rel) => LEE.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  // work-mode-gate.js (el portón de CI del modo, 9.6) lee la copia del registro para escribir «No tuvo: …» en el
  // pedido, como work-mode-choice.js: no es un freno que decida con el marcador
  // convert-to-modes.js mira las casillas para pasarles las opciones viejas del perfil: lo corre una persona (T23)
  // mode-changes.js escribe las que quien mantiene cambió en la página de los modos: no decide nada de una corrida
  const PERMITIDOS = ['scripts/lib/work-mode-choice.js', 'scripts/lib/work-modes.js', 'scripts/lib/work-mode-gate.js', 'scripts/site/mode-changes.js', 'scripts/tools/convert-to-modes.js', 'skills/tycon-pipeline/scripts/lib/run-mode.js'];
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
  assert.deepEqual(WM.MODE_CHECKS.map((c) => [c.id, c.step]), [['story_review', 'validate-story'],
    ['ac_sin_cubrir', 'plan-review'], ['suposicion_falsa', 'plan-review'], ['riesgo_sin_defensa', 'plan-review'], ['prueba_que_falta', 'plan-review'],
    ['demasiado_complicado', 'plan-review'], ['by_person', 'approve-plan'], ['tests_first', 'implement'], ['mutation', 'run-tests'],
    ['coverage_min', 'run-tests'], ['criteria_matrix', 'live-check'], ['tester_guide', 'live-check'], ['manual_check', 'live-check'],
    ['ci_fix', 'prepare-commit'], ['final_summary', 'prepare-commit'],
    ['time_tracking', 'start'], ['card_active', 'start'], ['close_notice', 'prepare-commit'], ['status_comment', 'prepare-commit']]);
});

// T1 WorkModes_CasillaCiFix
// 🔴 Falla con: un modo de fábrica sin «arreglar la verificación sola», o la casilla atada a la historia o a los revisores.
//    Va prendida en los cuatro: ningún modo pierde el arreglo sin click que hoy tiene.
test('T1 WorkModes_CasillaCiFix @story-9.11 @ac-1 @ac-2', () => {
  const def = WM.MODE_CHECKS.find((c) => c.id === 'ci_fix');
  assert.equal(def.step, 'prepare-commit', 'vive en «Preparar el pull request», un paso del núcleo');
  assert.equal(Boolean(def.needsStory), false, 'un modo sin historia también la tiene');
  assert.equal(def.needsCheck, undefined, 'no depende de otra casilla ni de los revisores');
  for (const id of ['new-feature', 'improvement', 'small-change', 'urgent']) {
    assert.equal(factory(id).steps['prepare-commit'].checks.ci_fix, true, `${id}: prendida`);
  }
  // un modo propio de la organización que no la escribe la recibe prendida (lo que cuida)
  const propio = WM.completeMode({ name: 'Propio', steps: {} }, { key: 'propio' }).mode;
  assert.equal(propio.steps['prepare-commit'].checks.ci_fix, true);
});

// WorkModes_CasillaResumenFinal
// 🔴 Falla con: el resumen final apagado en un modo que lo pide, o prendido en «Urgencia», donde el dueño no lo quiere.
test('WorkModes_CasillaResumenFinal @story-9.11 @ac-4', () => {
  const def = WM.MODE_CHECKS.find((c) => c.id === 'final_summary');
  assert.equal(def.step, 'prepare-commit');
  assert.equal(Boolean(def.needsStory), false, '«Cambio chico» no tiene historia y la lleva');
  const valor = (id) => factory(id).steps['prepare-commit'].checks.final_summary;
  assert.deepEqual(['new-feature', 'improvement', 'small-change', 'urgent'].map(valor), [true, true, true, false]);
});

// Casillas_CopiaSinLaClave_ValorDeFabrica
// 🔴 Falla con: un modo guardado antes de las dos casillas que deja de valer, o que las recibe con otro valor que el del
//    modo de fábrica del mismo nombre.
test('Casillas_CopiaSinLaClave_ValorDeFabrica @story-9.11 @ac-5', () => {
  const viejo = factory('urgent');
  delete viejo.steps['prepare-commit'].checks.ci_fix;
  delete viejo.steps['prepare-commit'].checks.final_summary;
  const r = WM.completeMode(viejo, { key: 'urgent' });
  assert.deepEqual(r.problems, [], 'sigue valiendo');
  assert.equal(r.mode.steps['prepare-commit'].checks.ci_fix, true, 'urgente de fábrica la tiene prendida');
  assert.equal(r.mode.steps['prepare-commit'].checks.final_summary, false, 'urgente de fábrica no la tiene');
  assert.deepEqual(r.completed.map((c) => c.ruta).sort(), ['steps.prepare-commit.checks.ci_fix', 'steps.prepare-commit.checks.final_summary']);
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
    for (const s of WM.STEP_IDS) assert.deepEqual(m.steps[s].actions, { before: [], after: [] }, `${m.id}.${s}: listas vacías`);
    assert.deepEqual(WM.validateMode(m, { key: m.id }), [], `${m.id} de fábrica vale`);
  }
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

test('T3 WorkModes_Actions_EnLosOncePasos @story-9.14 @ac-3', () => {
  assert.deepEqual([...WM.CONTROL_STEPS], ['validate-story', 'plan-review', 'run-tests', 'reviewers', 'adversarial-pass', 'live-check']);
  assert.equal(WM.STEP_IDS.length, 11);
  for (const paso of WM.STEP_IDS) {
    for (const momento of ['before', 'after']) {
      assert.deepEqual(WM.validateMode(conAccion('new-feature', paso, momento, [{ action: 'p/a', stop_on_fail: true }]), { key: 'new-feature' }), [], `${paso}.${momento}`);
    }
  }
});

test('WorkModes_PasosDelModo_SalenDeLaTablaDePasos — los mismos pasos y dependencias que antes de la tabla, con los nombres de las pantallas', () => {
  // la lista de los modos sale de skills/tycon-pipeline/scripts/lib/steps.js (`mode`, `modePart`, `control`): sumar o
  // sacar un paso se hace ahí; esta es la lista de antes, escrita a mano, para que mudarla no cambie ningún modo
  // por el texto: también el orden de las claves, que ve quien la vuelca
  // `cuida`, el valor con que un paso entra en un modo que no lo escribe, lo mira WorkModes_ValorQueCuida_Declarado
  assert.equal(JSON.stringify(WM.MODE_STEPS, (k, v) => (k === 'cuida' ? undefined : v)), JSON.stringify([
    { id: 'start', name: 'Arranque', runs: ['start'], core: true },
    { id: 'validate-story', name: 'Validar la historia', runs: ['validate-story'], needsStory: true },
    { id: 'plan', name: 'Armar el plan', runs: ['plan'] },
    { id: 'plan-review', name: 'Revisar el plan', runs: [], needs: 'plan' },
    { id: 'approve-plan', name: 'Aprobar el plan', runs: ['approve-plan'], needs: 'plan' },
    { id: 'implement', name: 'Implementar', runs: ['implement'], core: true },
    { id: 'run-tests', name: 'Correr las pruebas', runs: ['run-tests'], core: true },
    { id: 'reviewers', name: 'Revisores', runs: ['reviewers', 'findings'] },
    { id: 'adversarial-pass', name: 'Revisión a fondo', runs: ['adversarial-pass', 'findings'] },
    { id: 'live-check', name: 'Probar en vivo', runs: ['live-check'] },
    { id: 'prepare-commit', name: 'Preparar el pull request', runs: ['prepare-commit'], core: true },
  ]));
  assert.ok(Object.isFrozen(WM.MODE_STEPS) && WM.MODE_STEPS.every(Object.isFrozen), 'la lista y cada paso, congelados');
  // cada paso de la tabla de la ejecución que un modo corre sale de algún paso del modo; Hallazgos, sólo con una revisión
  const corridos = new Set(WM.MODE_STEPS.flatMap((s) => s.runs));
  assert.deepEqual(STEPS.map((s) => s.id).filter((id) => !corridos.has(id)), []);
});

test('T34 WorkModes_AccionEnPasoApagado_QuedaPuesta @story-9.14 @ac-34', () => {
  // el modo sigue valiendo y conserva la acción: corre el día que el paso se prende
  for (const momento of ['before', 'after']) {
    const m = conAccion('improvement', 'live-check', momento, [{ action: 'p/a', stop_on_fail: true }]);
    assert.equal(m.steps['live-check'].on, false, 'control: «Mejora» no prueba en vivo');
    const r = WM.completeMode(m, { key: 'improvement' });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.mode.steps['live-check'].actions[momento], [{ action: 'p/a', stop_on_fail: true }]);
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
  const EA = 'skills/tycon-pipeline/scripts/lib/extra-actions.js';
  const lectores = [];
  for (const rel of codigoDelRepo(/(^|\/)(tests|examples|controls-bench)\//)) {
    if (rel === 'scripts/lib/work-modes.js') continue;   // la que define y valida la forma
    // `actions` de otra cosa que un modo: lo que devuelve el despliegue de las skills compartidas
    if (rel === 'build/deploy-shared-skills.js') continue;
    // `actions` de otra cosa que un modo: los permisos de un espacio de seguridad de Azure DevOps
    if (rel === 'integrations/azure-devops/scripts/grant-new-product-permissions.js') continue;
    // no las corre: las conserva al escribir un modo desde su página, también las de un paso apagado, y las nombra al revisar
    if (rel === 'scripts/site/mode-changes.js') continue;
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (/\.actions\b|\[['"]actions['"]\]/.test(src)) lectores.push(rel);
  }
  assert.deepEqual(lectores, [EA], 'sólo extra-actions.js lee las acciones de un modo');
  const src = fs.readFileSync(path.join(ROOT, EA), 'utf8');
  assert.doesNotMatch(src, /require\([^)]*work-modes(\.js)?['"]/, 'no lee los modos del perfil');
  assert.doesNotMatch(src, /require\([^)]*work-mode-choice(\.js)?['"]/, 'no lee el registro por su cuenta');
  assert.match(src, /require\([^)]*run-mode(\.js)?['"]/, 'la copia sale de run-mode.js');
});

// --- la regla del paso nuevo: lo que falta entra completado, lo que no conoce se ignora ----------------------------------

/** Los cuatro de fábrica guardados por una organización, cada uno cambiado por `f`. */
const guardados = (f) => Object.fromEntries(WM.FACTORY_MODES.map((m) => { const c = factory(m.id); f(c); return [m.id, c]; }));
/** Un modo inventado por la organización, con los pasos de `desde`. */
const propio = (desde = 'new-feature') => ({ ...factory(desde), id: 'propio', name: 'Propio', default: false });
const deLaOrg = (r, id) => {
  const m = r.active.find((x) => x.id === id);
  assert.equal(m && m.source, 'organization', `${id}: sigue el de la organización (${JSON.stringify(r.problems)})`);
  return m;
};

test('T17 WorkModes_ValorQueCuida_Declarado @story-9.10 @ac-17', () => {
  const sinValor = (lista) => lista.filter((x) => typeof x.cuida !== 'boolean').map((x) => x.id);
  assert.deepEqual(sinValor(WM.MODE_STEPS), [], 'cada paso dice su valor que cuida (`cuida` en steps.json)');
  assert.deepEqual(sinValor(WM.MODE_CHECKS), [], 'cada casilla dice su valor que cuida');
  assert.deepEqual(sinValor([...WM.MODE_CHECKS, { id: 'casilla_de_prueba' }]), ['casilla_de_prueba'], 'una sin declarar se nombra');
  // un paso sin el suyo en steps.json llega a esa cuenta: se le saca a uno, en memoria y en otro proceso
  const sinUno = spawnSync(process.execPath, ['-e', `const [datos, modos] = process.argv.slice(1);
    delete require(datos).steps.find((s) => s.id === 'live-check').mode.cuida;
    console.log(JSON.stringify(require(modos).MODE_STEPS.filter((s) => typeof s.cuida !== 'boolean').map((s) => s.id)));`,
  path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.json'), path.join(ROOT, 'scripts', 'lib', 'work-modes.js')], { encoding: 'utf8', windowsHide: true });
  assert.equal(sinUno.stdout.trim(), '["live-check"]', sinUno.stderr);
  // cada clave: un modo propio que no escribe nada queda entero y vale
  const vacio = WM.completeMode({}, { key: 'propio' });
  assert.deepEqual(vacio.problems, []);
  // la frase y dónde se ofrece son optativos: un modo propio sin los suyos no los recibe
  assert.deepEqual(Object.keys(vacio.mode).sort(), WM.MODE_KEYS.filter((k) => !['purpose', 'offered_in'].includes(k)).sort());
  for (const s of WM.STEP_IDS) {
    assert.deepEqual(Object.keys(vacio.mode.steps[s]).sort(), [...WM.STEP_KEYS].sort(), s);
    const { checks, ...paso } = vacio.mode.steps[s];
    assert.deepEqual(paso, { on: true, max_rounds: 3, level: 'balanced', effort: 'medium', actions: { before: [], after: [] } }, `${s}: prendido, el valor que cuida`);
    assert.ok(checks);
  }
  const { steps, ...claves } = vacio.mode;
  assert.ok(steps);
  assert.deepEqual(claves, { version: 1, id: 'propio', name: 'propio', default: false, archived: false, delegate: false, priority: false, story: 'full' });
  assert.deepEqual(onChecks(vacio.mode), WM.MODE_CHECKS.map((c) => c.id), 'las casillas, prendidas');
  // y uno de fábrica que no escribe nada es el de fábrica, salvo la frase: la de fábrica no se completa (una copia
  // guardada sin frase no cambia al leerla, ni su huella)
  const sinFrase = (id) => { const f = factory(id); delete f.purpose; return f; };
  for (const m of WM.FACTORY_MODES) assert.deepEqual(WM.completeMode({}, { key: m.id }).mode, sinFrase(m.id), m.id);
});

test('T18 WorkModes_LoQueFalta_EntraCompletado @story-9.10 @ac-18', () => {
  const sinAcciones = factory('improvement'); delete sinAcciones.steps.reviewers.actions;
  const sinPruebasPrimero = factory('small-change'); delete sinPruebasPrimero.steps.implement.checks.tests_first;
  const sinClave = factory('urgent'); delete sinClave.priority;
  const sinPaso = factory('new-feature'); delete sinPaso.steps['live-check'];
  const inventado = propio(); delete inventado.steps['live-check']; delete inventado.steps['run-tests'].checks.coverage_min;
  const antes = JSON.stringify(sinPaso);
  WM.completeMode(sinPaso, { key: 'new-feature' });
  assert.equal(JSON.stringify(sinPaso), antes, 'no cambia lo que le pasan');
  const r = WM.readModes({ tree: withModes({ improvement: sinAcciones, 'small-change': sinPruebasPrimero, urgent: sinClave, 'new-feature': sinPaso, propio: inventado }) });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.ignored, []);
  // con el nombre de uno de fábrica, el valor de ese modo
  assert.deepEqual(deLaOrg(r, 'improvement').steps.reviewers.actions, { before: [], after: [] });
  assert.equal(deLaOrg(r, 'small-change').steps.implement.checks.tests_first, false);
  assert.equal(deLaOrg(r, 'urgent').priority, true);
  assert.deepEqual(deLaOrg(r, 'new-feature').steps['live-check'], factory('new-feature').steps['live-check']);
  // en uno inventado, el valor que cuida
  const p = deLaOrg(r, 'propio');
  assert.equal(p.steps['live-check'].on, true);
  assert.deepEqual(p.steps['live-check'].checks, { criteria_matrix: true, tester_guide: true, manual_check: true });
  assert.equal(p.steps['run-tests'].checks.coverage_min, true);
  // un renglón por cada cosa que faltaba; un paso entero es uno solo
  assert.deepEqual(r.completed.map((c) => `${c.modo} ${c.ruta}`).sort(), ['improvement steps.reviewers.actions', 'new-feature steps.live-check',
    'propio steps.live-check', 'propio steps.run-tests.checks.coverage_min', 'small-change steps.implement.checks.tests_first', 'urgent priority']);
  assert.equal(r.completed.find((c) => c.ruta === 'priority').valor, true);
});

test('T18 WorkModes_LoQueElModoNoPuedeTener_EntraApagado @story-9.10 @ac-18', () => {
  const sinHistoria = propio('small-change');
  for (const s of ['validate-story', 'approve-plan', 'plan-review']) delete sinHistoria.steps[s];
  delete sinHistoria.steps['live-check'].checks.criteria_matrix;
  delete sinHistoria.steps['run-tests'].checks.mutation;
  delete sinHistoria.steps.start.checks.time_tracking;
  delete sinHistoria.steps['prepare-commit'].checks.close_notice;
  const c = WM.completeMode(sinHistoria, { key: 'propio' });
  assert.deepEqual(c.problems, []);
  assert.deepEqual(['validate-story', 'approve-plan', 'plan-review'].map((s) => c.mode.steps[s].on), [false, false, false], 'sin historia y sin plan');
  assert.equal(c.mode.steps['live-check'].checks.criteria_matrix, false, 'su paso está apagado');
  assert.equal(c.mode.steps['run-tests'].checks.mutation, false, 'necesita una historia');
  assert.deepEqual([c.mode.steps.start.checks.time_tracking, c.mode.steps['prepare-commit'].checks.close_notice], [true, false], 'las integraciones, como en los de fábrica sin historia: sólo las horas');
  // lo mismo con el nombre de uno de fábrica; y lo que el modo apaga a propósito queda apagado
  for (const id of ['small-change', 'urgent']) {
    const m = factory(id);
    delete m.steps.start.checks.time_tracking;
    assert.equal(WM.completeMode(m, { key: id }).mode.steps.start.checks.time_tracking, true, id);
    m.steps.start.checks.time_tracking = false;
    assert.equal(WM.completeMode(m, { key: id }).mode.steps.start.checks.time_tracking, false, `${id}, apagada a propósito`);
  }
  const sinGuia = propio(); sinGuia.steps['live-check'].checks.tester_guide = false; delete sinGuia.steps['live-check'].checks.manual_check;
  assert.equal(WM.completeMode(sinGuia, { key: 'propio' }).mode.steps['live-check'].checks.manual_check, false, 'necesita la guía');
  // también con el nombre de uno de fábrica: «Mejora» sin plan no recibe «Aprobar el plan», que fábrica prende
  const sinPlan = factory('improvement'); sinPlan.steps.plan.on = false; delete sinPlan.steps['approve-plan'];
  const s = WM.completeMode(sinPlan, { key: 'improvement' });
  assert.deepEqual([s.problems, s.mode.steps['approve-plan'].on], [[], false]);
  // las casillas de un paso apagado, en un modo con historia: fábrica las prende
  const sinVivo = factory('new-feature'); Object.assign(sinVivo.steps['live-check'], { on: false, checks: {} });
  const v = WM.completeMode(sinVivo, { key: 'new-feature' });
  assert.deepEqual([v.problems, v.mode.steps['live-check'].checks], [[], { criteria_matrix: false, tester_guide: false, manual_check: false }]);
  // un paso del núcleo que falta entra prendido
  const sinNucleo = factory('small-change'); delete sinNucleo.steps.implement;
  assert.equal(WM.completeMode(sinNucleo, { key: 'small-change' }).mode.steps.implement.on, true);
});

test('T19 WorkModes_LoQueNoConoce_SeIgnora @story-9.10 @ac-19', () => {
  const futuro = factory('improvement');
  futuro.clave_del_modo = 1;
  futuro.steps['paso-futuro'] = { on: true };
  futuro.steps.plan.checks.casilla_futura = true;
  futuro.steps.plan.clave_futura = 'x';
  const roto = factory('urgent'); roto.steps.plan.max_rounds = 99; roto.steps['paso-futuro'] = { on: true };
  const r = WM.readModes({ tree: withModes({ improvement: futuro, urgent: roto }) });
  const m = deLaOrg(r, 'improvement');
  assert.deepEqual(r.ignored.filter((x) => x.modo === 'improvement').map((x) => x.ruta).sort(),
    ['clave_del_modo', 'steps.paso-futuro', 'steps.plan.checks.casilla_futura', 'steps.plan.clave_futura']);
  assert.deepEqual(WM.stepsOf(m), WM.stepsOf(factory('improvement')), 'lo que no conoce no cambia los pasos');
  // la copia lo conserva: el registro que sale de acá lo puede leer una máquina que sí lo conoce
  assert.equal(m.steps.plan.checks.casilla_futura, true);
  // lo que conoce y está mal escrito deja el modo afuera, como siempre
  assert.equal(r.active.find((x) => x.id === 'urgent').source, 'factory');
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /«urgent» no se usa.*max_rounds.*\(es 99\)/);
  // una casilla que conoce, puesta en el paso de otra, no es de una versión más nueva: está mal escrita
  for (const [paso, motivo] of [['run-tests', /run-tests\.checks\.tester_guide: no es una casilla de este paso/], ['plan', /plan\.checks\.tester_guide: este paso no tiene casillas/]]) {
    const enOtro = factory('new-feature'); enOtro.steps[paso].checks.tester_guide = true;
    const c = WM.completeMode(enOtro, { key: 'new-feature' });
    assert.match(c.problems.join(), motivo);
    assert.deepEqual(c.ignored, []);
  }
  // ni un paso, una casilla o una clave del paso que conoce, escritos en otro nivel
  const fuera = [
    [(m) => { m['adversarial-pass'] = { on: true }; }, /adversarial-pass: no va acá: su lugar es steps\.adversarial-pass/],
    [(m) => { m.steps.mutation = true; }, /steps\.mutation: no va acá: su lugar es steps\.run-tests\.checks\.mutation/],
    [(m) => { m.steps['run-tests'].coverage_min = true; }, /steps\.run-tests\.coverage_min: no va acá: su lugar es steps\.run-tests\.checks\.coverage_min/],
    [(m) => { m.steps['run-tests'].checks.reviewers = true; }, /checks\.reviewers: no va acá: su lugar es steps\.reviewers/],
    [(m) => { m.steps['run-tests'].checks.max_rounds = 5; }, /checks\.max_rounds: no va acá: su lugar es steps\.run-tests\.max_rounds/],
  ];
  for (const [f, motivo] of fuera) {
    const m = factory('new-feature'); f(m);
    assert.match(WM.validateMode(m, { key: 'new-feature' }).join(), motivo);
  }
});

test('T20 WorkModes_ModoQueNoSeUsa_NoDiceQueVale @story-9.10 @ac-20', () => {
  // dos modos con el mismo nombre: el segundo no se usa, y de él no se dice cuánto vale lo que le falta
  const propio = (id) => ({ ...factory('improvement'), id, name: 'Repetido' });
  const segundo = { ...propio('bb'), extra: 1 }; delete segundo.priority;
  const primero = propio('aa'); delete primero.delegate;
  const r = WM.readModes({ tree: withModes({ aa: primero, bb: segundo }) });
  assert.match(r.problems.join(), /«bb» no se usa/);
  assert.deepEqual([r.completed.map((c) => c.modo), r.ignored], [['aa'], []]);
  // y si el que no se usa reemplazaba a uno de fábrica, vuelve el de fábrica, al que no le falta nada
  const chico = { ...factory('small-change'), name: 'Mejora', extra: 1 }; delete chico.priority;
  const f = WM.readModes({ tree: withModes({ 'small-change': chico }) });
  assert.match(f.problems.join(), /«small-change» no se usa \(queda el de fábrica\)/);
  assert.deepEqual([f.completed, f.ignored], [[], []]);
});

test('T20 WorkModesCli_Check_CompletadosEIgnorados @story-9.10 @ac-20', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'work-modes-home-'));
  temps.push(home);
  const check = (modes) => spawnSync(process.execPath, [CLI, 'check', '--tree', withModes(modes)], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, windowsHide: true });
  const incompleto = factory('improvement'); delete incompleto.steps['run-tests'].checks.mutation; delete incompleto.steps['live-check']; delete incompleto.story;
  const futuro = factory('urgent'); futuro.steps.plan.checks.casilla_futura = true;
  const r = check({ improvement: incompleto, urgent: futuro });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /el modo «improvement» no tiene «steps\.run-tests\.checks\.mutation»: vale prendido hasta que el perfil lo escriba/);
  assert.match(r.stdout, /el modo «improvement» no tiene «steps\.live-check»: vale apagado hasta que el perfil lo escriba/);
  assert.match(r.stdout, /el modo «improvement» no tiene «story»: vale "short" hasta que el perfil lo escriba/);
  assert.match(r.stdout, /el modo «urgent» trae «steps\.plan\.checks\.casilla_futura», que esta versión no conoce: lo ignoro/);
  assert.match(r.stdout, /sin problemas/);
  // una casilla mal escrita se nombra dos veces: la que no conoce y la que falta, con el valor que toma
  const mal = factory('new-feature'); const casillas = mal.steps['run-tests'].checks;
  casillas.coverge_min = true; delete casillas.coverage_min;
  const conError = check({ 'new-feature': mal });
  assert.equal(conError.status, 0, conError.stdout + conError.stderr);
  assert.match(conError.stdout, /«new-feature» trae «steps\.run-tests\.checks\.coverge_min», que esta versión no conoce/);
  assert.match(conError.stdout, /«new-feature» no tiene «steps\.run-tests\.checks\.coverage_min»: vale apagado/);
  // lo que escribe el perfil sale en un solo renglón y sin las marcas con que una compilación recibe órdenes
  const orden = factory('urgent'); orden['x\n##vso[task.complete]\r::error::'] = 1;
  const saneado = check({ urgent: orden });
  assert.match(saneado.stdout, /«urgent» trae «x #vso\[task\.complete\] :error:»/);
  assert.doesNotMatch(saneado.stdout, /##|::/);
  // con el valor escrito, el renglón ya no sale
  const escrito = check({ improvement: factory('improvement'), urgent: factory('urgent') });
  assert.equal(escrito.status, 0, escrito.stdout + escrito.stderr);
  assert.doesNotMatch(escrito.stdout, /hasta que el perfil|no conoce/);
});

/** El `team-repos.json` de una organización inventada, con otra sección además de los modos. */
const perfilEntero = (work_modes) => tree({ 'team-repos.json': goodTeam({ plan_review: { owner_away_minutes: 120 }, work_modes }) });

test('WorkModes_PerfilReal_UnaCasillaMenos_NoSeDescarta @story-9.10 @ac-18', () => {
  const r = WM.readModes({ tree: perfilEntero(guardados((m) => { delete m.steps['run-tests'].checks.coverage_min; })) });
  assert.deepEqual(r.problems, []);
  assert.equal(r.defaultSource, 'organization');
  for (const f of WM.FACTORY_MODES) {
    const m = deLaOrg(r, f.id);
    assert.equal(m.steps['run-tests'].checks.coverage_min, false, `${f.id}: apagada, como en fábrica`);
    assert.deepEqual(m, { ...factory(f.id), source: 'organization' }, `${f.id}: nada más cambia`);
  }
  assert.equal(r.completed.length, 4);
  // un perfil escrito antes de que los pasos llevaran acciones: sin la clave en ningún paso de los cuatro
  const sinAcciones = WM.readModes({ tree: perfilEntero(guardados((m) => { for (const s of WM.STEP_IDS) delete m.steps[s].actions; })) });
  assert.deepEqual(sinAcciones.problems, []);
  for (const f of WM.FACTORY_MODES) assert.deepEqual(deLaOrg(sinAcciones, f.id).steps, factory(f.id).steps, f.id);
});

test('WorkModes_MaquinaAtrasada_CasillaFutura_SeIgnora @story-9.10 @ac-19', () => {
  const r = WM.readModes({ tree: perfilEntero(guardados((m) => { m.steps['run-tests'].checks.casilla_futura = true; })) });
  assert.deepEqual(r.problems, []);
  for (const f of WM.FACTORY_MODES) assert.deepEqual(WM.stepsOf(deLaOrg(r, f.id)), WM.stepsOf(f), f.id);
  assert.deepEqual(r.ignored, WM.FACTORY_MODES.map((f) => ({ modo: f.id, ruta: 'steps.run-tests.checks.casilla_futura' })));
});

test('WorkModes_Precio_LaFrase @story-9.18 @ac-20 — la lista de lo que no trae se lee bien con cero, uno, dos y más', () => {
  const line = (off) => { const m = factory('new-feature'); for (const id of off) m.steps[id].on = false; return WM.priceLine(m).split(' · ')[1]; };
  assert.equal(line([]), undefined);
  assert.equal(line(['live-check']), 'no trae Probar en vivo');
  assert.equal(line(['adversarial-pass', 'live-check']), 'no trae Revisión a fondo ni Probar en vivo');
  assert.equal(line(['reviewers', 'adversarial-pass', 'live-check']), 'no trae Revisores, Revisión a fondo ni Probar en vivo');
  // la prioridad se dice en el modo que la tiene, también en uno propio de la organización
  const says = (id, priority) => WM.priceLine({ ...factory(id), priority }).startsWith('pasa primero en la fila · ');
  assert.deepEqual([says('urgent', true), says('urgent', false), says('improvement', true)], [true, false, true]);
});

// --- quién aprueba el plan y qué miradas lo revisan ---------------------------------------------------------------------

const PIPELINE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const { PLAN_LENSES } = require(path.join(PIPELINE, 'lib', 'review-policy.js'));
const PLAN_REVIEW = require(path.join(PIPELINE, 'lib', 'plan-review.js'));
const checksIn = (step) => WM.MODE_CHECKS.filter((c) => c.step === step);
const lensesOn = (m) => checksIn('plan-review').filter((c) => m.steps['plan-review'].checks[c.id]).map((c) => c.lens);
const byPerson = (m) => m.steps['approve-plan'].checks.by_person;
/** Un modo guardado antes de que existieran estas casillas. */
const before = (m) => { m.steps['plan-review'].checks = {}; m.steps['approve-plan'].checks = {}; return m; };
/** Lo que hace hoy una corrida con ese modo, según las funciones que lo deciden: quién aprueba el plan y con qué miradas. */
const today = (m) => {
  const cfg = PLAN_REVIEW.configUsada({}).plan_review;
  const reviews = m.steps['plan-review'].on;
  const marker = { workMode: { id: m.id, nombre: m.name, topes: { 'plan-review': reviews ? m.steps['plan-review'].max_rounds : null } } };
  return { person: m.steps['approve-plan'].on && (Boolean(PLAN_REVIEW.sinRevisionDelModo(marker)) || cfg.routine_approval !== 'review'),
    lenses: reviews ? PLAN_LENSES.filter((l) => cfg.lenses.includes(l)) : [] };
};
const says = (m) => ({ person: byPerson(m), lenses: lensesOn(m) });

test('T1 WorkModes_ByPerson_CasillaDelPaso @story-9.10 @ac-1', () => {
  assert.deepEqual(checksIn('approve-plan').map((c) => [c.id, c.name, c.cuida]), [['by_person', 'lo aprueba una persona', true]]);
  assert.deepEqual(WM.MODE_KEYS, ['version', 'id', 'name', 'purpose', 'default', 'archived', 'delegate', 'priority', 'offered_in', 'story', 'steps']);
  assert.deepEqual(WM.STEP_KEYS, ['on', 'checks', 'max_rounds', 'level', 'effort', 'actions']);
});

test('T2 WorkModes_Fabrica_ByPerson @story-9.10 @ac-2', () => {
  assert.deepEqual(WM.FACTORY_MODES.map((m) => [m.id, byPerson(m)]), [['new-feature', false], ['improvement', true], ['small-change', false], ['urgent', false]]);
});

test('WorkModes_Fabrica_FraseDePara @story-9.18 — cada modo de fábrica dice para qué conviene; la del modo propio se conserva', () => {
  assert.deepEqual(WM.FACTORY_MODES.map((m) => [m.id, m.purpose]), [
    ['new-feature', 'Para algo nuevo que va a usar alguien.'],
    ['improvement', 'Para mejorar algo que ya existe y ya se usa.'],
    ['small-change', 'Para un arreglo chico que no necesita historia.'],
    ['urgent', 'Para algo roto que no puede esperar: pasa primero.'],
  ]);
  for (const m of WM.FACTORY_MODES) {
    const c = WM.completeMode(JSON.parse(JSON.stringify(m)));
    assert.deepEqual([c.problems, c.ignored, c.completed], [[], [], []], m.id);
  }
  // la frase que escribió la organización queda; un modo con el id de fábrica y sin frase no toma la de fábrica
  const propia = WM.completeMode({ ...JSON.parse(JSON.stringify(WM.FACTORY_MODES[1])), purpose: 'La nuestra.' });
  assert.equal(propia.mode.purpose, 'La nuestra.');
  const sinFrase = JSON.parse(JSON.stringify(WM.FACTORY_MODES[1]));
  delete sinFrase.purpose;
  const c = WM.completeMode(sinFrase);
  assert.equal('purpose' in c.mode, false);
  assert.deepEqual(c.completed, []);
});

// 🔴 Falla con: un modo de fábrica que dice otra cosa que la que hace hoy una corrida con ese modo.
test('WorkModes_Fabrica_ComoDecideHoy @story-9.10 @ac-2 @ac-23', () => {
  for (const m of WM.FACTORY_MODES) assert.deepEqual(says(m), today(m), m.id);
});

test('T3 WorkModes_RevisionSinRevisarElPlan_Problema @story-9.10 @ac-3', () => {
  const m = factory('new-feature');
  m.steps['plan-review'].on = false;
  for (const c of checksIn('plan-review')) m.steps['plan-review'].checks[c.id] = false;
  const ps = WM.validateMode(m, { key: 'new-feature' });
  assert.equal(ps.length, 1, ps.join(' | '));
  assert.match(ps[0], /«new-feature».*steps\.approve-plan\.checks\.by_person.*no puede aprobar un plan que el modo no revisa.*«Revisar el plan».*«lo aprueba una persona»/);
  m.steps['approve-plan'].checks.by_person = true;
  assert.deepEqual(WM.validateMode(m, { key: 'new-feature' }), []);
  const sinPaso = factory('small-change');
  sinPaso.steps['approve-plan'].checks.by_person = true;
  assert.match(WM.validateMode(sinPaso, { key: 'small-change' }).join(), /«by_person» está prendida y su paso «approve-plan» está apagado/);
});

test('T4 WorkModes_SinByPerson_VaUnaPersona @story-9.10 @ac-4', () => {
  const chico = { ...before(factory('small-change')), id: 'chico', name: 'Chico', default: false };
  const dir = withModes({ propio: before(propio()), chico });
  const r = WM.readModes({ tree: dir });
  assert.deepEqual(r.problems, []);
  assert.equal(byPerson(deLaOrg(r, 'propio')), true, 'en un modo inventado, el valor que cuida');
  assert.equal(byPerson(deLaOrg(r, 'chico')), false, 'su paso está apagado');
  const cli = spawnSync(process.execPath, [CLI, 'check', '--tree', dir], { encoding: 'utf8', windowsHide: true });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /«propio» no tiene «steps\.approve-plan\.checks\.by_person»: vale prendido/);
});

// 🔴 Falla con: un modo guardado antes de estas casillas que deja de valer, o que cambia quién aprueba o qué miradas corren,
//    porque la organización prendió o apagó «Revisar el plan» y el de fábrica del mismo nombre lo tiene al revés.
test('WorkModes_GuardadoSinLasCasillas_SigueIgual @story-9.10 @ac-4 @ac-23', () => {
  const r = WM.readModes({ tree: withModes(guardados(before)) });
  assert.deepEqual(r.problems, []);
  for (const m of WM.FACTORY_MODES) assert.deepEqual(deLaOrg(r, m.id), { ...factory(m.id), source: 'organization' }, m.id);
  for (const { id } of WM.FACTORY_MODES) {
    for (const reviews of [true, false]) {
      const m = before(factory(id));
      for (const s of ['plan', 'approve-plan']) m.steps[s].on = true;
      m.steps['plan-review'].on = reviews;
      const c = WM.completeMode(m, { key: id });
      assert.deepEqual([c.problems, says(c.mode)], [[], today(m)], `${id}, «Revisar el plan» ${reviews ? 'prendido' : 'apagado'}`);
    }
  }
  // «Mejora» con sólo ese paso prendido, como lo escribe convert-to-modes.js: las dos miradas de hoy
  const c = WM.completeMode({ steps: { 'plan-review': { on: true } } }, { key: 'improvement' });
  assert.deepEqual([c.problems, lensesOn(c.mode)], [[], PLAN_REVIEW.configUsada({}).plan_review.lenses]);
});

test('T22 WorkModes_Miradas_SonLasDelPase @story-9.10 @ac-22', () => {
  const guion = fs.readFileSync(path.join(PIPELINE, 'adversarial-verify.workflow.js'), 'utf8');
  const lista = /const LENTES_PLAN = \[\n([\s\S]*?)\n {2}\]/.exec(guion)[1];
  assert.deepEqual([...lista.matchAll(/^ {4}\{ key: '([a-z-]+)'/gm)].map((x) => x[1]), PLAN_LENSES, 'las del guion del pase');
  assert.deepEqual(checksIn('plan-review').map((c) => c.lens), PLAN_LENSES);
  for (const c of checksIn('plan-review')) {
    assert.equal(c.id, c.lens.replace(/-/g, '_'));
    assert.match(c.name, /^mirada: /);
    assert.equal(c.cuida, true, c.id);
  }
});

test('T23 WorkModes_Fabrica_Miradas @story-9.10 @ac-23', () => {
  assert.deepEqual(WM.FACTORY_MODES.map(lensesOn), [['suposicion-falsa', 'demasiado-complicado'], [], [], []]);
});

test('T24 WorkModes_RevisarElPlanSinMiradas_Problema @story-9.10 @ac-24', () => {
  const m = factory('new-feature');
  for (const c of checksIn('plan-review')) m.steps['plan-review'].checks[c.id] = false;
  const ps = WM.validateMode(m, { key: 'new-feature' });
  assert.equal(ps.length, 1, ps.join(' | '));
  assert.match(ps[0], /«new-feature».*steps\.plan-review\.checks: «Revisar el plan» sin ninguna mirada no revisa nada: prendé al menos una/);
  const mejora = factory('improvement');
  mejora.steps['plan-review'].checks.suposicion_falsa = true;
  assert.match(WM.validateMode(mejora, { key: 'improvement' }).join(), /«suposicion_falsa» está prendida y su paso «plan-review» está apagado/);
});

// 🔴 Falla con: un modo que pretende que algo delicado no pida a una persona y entra sin que nadie se entere. Ninguna
//    casilla apaga esa regla: lo mal escrito deja el modo afuera, y una clave inventada se ignora y se dice.
test('WorkModes_SacarALaPersonaDeLoDelicado_NoEntraCallado @story-9.10 @ac-13', () => {
  const nunca = factory('new-feature');
  nunca.steps['approve-plan'].checks.by_person = 'never';
  assert.match(WM.readModes({ tree: withModes({ 'new-feature': nunca }) }).problems.join(),
    /«new-feature» no se usa \(queda el de fábrica\).*by_person: tiene que ser true o false \(es "never"\)/);
  const inventada = factory('new-feature');
  inventada.steps['approve-plan'].checks.production_without_person = true;
  assert.deepEqual(WM.readModes({ tree: withModes({ 'new-feature': inventada }) }).ignored,
    [{ modo: 'new-feature', ruta: 'steps.approve-plan.checks.production_without_person' }]);

});

// La guía de los modos (guides/work-modes.md y su inglés) cuenta los de fábrica en una tabla y nombra los pasos que
// ningún modo apaga. Las dos cosas salen de los modos de acá: si cambia un modo de fábrica y no la guía, la prueba dice
// qué renglón corregir.
const GUIDE_WORDS = Object.freeze({
  es: {
    file: 'work-modes.md', story: { full: 'completa', short: 'corta', none: 'sin historia' }, yes: 'sí', no: 'no', core: '**En todos los modos:**',
    header: '| Modo |', ids: '- cambiar uno de fábrica', isDefault: 'es el predeterminado', withStory: '- **Con historia**', withoutStory: '- **Sin historia**',
  },
  en: {
    file: 'work-modes.en.md', story: { full: 'full', short: 'short', none: 'none' }, yes: 'yes', no: 'no', core: '**In every mode:**',
    header: '| Mode |', ids: '- change one of the four', isDefault: 'is the default', withStory: '- **With a story**', withoutStory: '- **Without a story**',
  },
});
const readGuide = (lang) => fs.readFileSync(path.join(ROOT, 'guides', GUIDE_WORDS[lang].file), 'utf8');
// el texto de una celda sin negritas ni la traducción entre paréntesis del inglés
const plainCell = (cell) => cell.replace(/\*\*/g, '').replace(/\s*\([^)]*\)/g, '').trim();
/** Lo que la guía en `lang` dice distinto de `modes`: un renglón por diferencia, vacío si coinciden. */
function guideProblems(text, lang, modes = WM.FACTORY_MODES) {
  const words = GUIDE_WORDS[lang];
  const problems = [];
  const names = modes.map((m) => m.name);
  const lines = text.split(/\r?\n/);
  // las filas de la tabla de los modos: desde su encabezado, salteando el separador, hasta el primer renglón sin «|»
  const header = lines.findIndex((line) => line.startsWith(words.header));
  const tableLines = [];
  for (let i = header + 2; header >= 0 && i < lines.length && lines[i].startsWith('|'); i++) tableLines.push(lines[i]);
  const rows = tableLines.map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  if (rows.length !== modes.length) problems.push(`${words.file}: la tabla tiene ${rows.length} filas y los modos de fábrica son ${modes.length}`);
  for (const cells of rows) {
    if (!names.includes(plainCell(cells[0]))) problems.push(`${words.file}: la fila «${plainCell(cells[0])}» no es un modo de fábrica`);
  }
  for (const mode of modes) {
    const found = rows.filter((cells) => plainCell(cells[0]) === mode.name);
    if (found.length !== 1) { problems.push(`${words.file}: «${mode.name}» sale ${found.length} veces en la tabla, y va una`); continue; }
    const [, story, steps, missing, priority] = found[0];
    const wantMissing = WM.MODE_STEPS.filter((s) => WM.CONTROL_STEPS.includes(s.id) && mode.steps[s.id].on !== true).map((s) => s.name);
    const gotMissing = missing === '—' ? [] : missing.split(',').map(plainCell);
    const want = { story: words.story[mode.story], steps: String(WM.stepsOf(mode).length), missing: wantMissing.join(', ') || '—', priority: mode.priority ? words.yes : words.no };
    const got = { story, steps, missing: gotMissing.join(', ') || '—', priority };
    for (const key of Object.keys(want)) {
      if (got[key] !== want[key]) problems.push(`${words.file}: «${mode.name}», columna ${key}: dice «${got[key]}» y el modo da «${want[key]}»`);
    }
  }
  // el párrafo o la viñeta que empieza con `prefix`, hasta el renglón vacío o la viñeta siguiente
  const block = (prefix) => {
    const start = lines.findIndex((line) => line.startsWith(prefix));
    if (start < 0) return '';
    const end = lines.findIndex((line, i) => i > start && (!line.trim() || line.startsWith('- ')));
    return lines.slice(start, end < 0 ? undefined : end).join(' ');
  };
  const quoted = (prefix) => [...block(prefix).matchAll(/«([^»]+)»/g)].map((m) => m[1].replace(/\s+/g, ' '));
  const same = (what, got, want) => {
    if (got.join(', ') !== want.join(', ')) problems.push(`${words.file}: ${what} dice ${got.join(', ') || 'nada'} y el código da ${want.join(', ') || 'nada'}`);
  };
  same(`«${words.core}»`, quoted(words.core), WM.MODE_STEPS.filter((s) => s.core).map((s) => s.name));
  same(`«${words.withStory}»`, quoted(words.withStory).filter((n) => names.includes(n)), modes.filter((m) => m.story !== 'none').map((m) => m.name));
  same(`«${words.withoutStory}»`, quoted(words.withoutStory).filter((n) => names.includes(n)), modes.filter((m) => m.story === 'none').map((m) => m.name));
  // las casillas de «Preparar el pull request»: cada una con su viñeta, que nombra los modos que la traen prendida
  for (const check of WM.MODE_CHECKS.filter((c) => c.step === 'prepare-commit')) {
    const bullet = `- «${check.name[0].toUpperCase()}${check.name.slice(1)}»`;
    if (!block(bullet)) { problems.push(`${words.file}: falta la viñeta ${bullet}`); continue; }
    same(bullet, quoted(bullet).filter((n) => names.includes(n)), modes.filter((m) => m.steps[check.step].checks[check.id] === true).map((m) => m.name));
  }
  same(`«${words.ids}»`, [...block(words.ids).matchAll(/`([^`]+)`/g)].map((m) => m[1]), modes.map((m) => m.id));
  const defaultLine = lines.find((line) => line.includes(words.isDefault)) || '';
  const defaultMode = modes.find((m) => m.default === true);
  if (!defaultMode || !defaultLine.includes(`«${defaultMode.name}»`)) problems.push(`${words.file}: el renglón «${words.isDefault}» no nombra al predeterminado del código`);
  return problems;
}

test('T5 WorkModesDocs_Guia_ValoresDeFabrica @story-9.23 @ac-7 — la tabla y los pasos fijos de la guía, en los dos idiomas, salen de los modos de fábrica', () => {
  for (const lang of Object.keys(GUIDE_WORDS)) assert.deepEqual(guideProblems(readGuide(lang), lang), [], lang);
});

test('WorkModesDocs_Guia_UnValorDistinto_Falla @story-9.23 @ac-7 — una guía o un modo de juguete con un valor cambiado dan un problema', () => {
  const text = readGuide('es');
  const toyGuides = [
    ['un paso menos', text.replace('| Mejora | corta | 9 |', '| Mejora | corta | 8 |')],
    ['otra historia', text.replace('| Mejora | corta |', '| Mejora | completa |')],
    ['sin prioridad', text.replace(/\| sí \|$/m, '| no |')],
    ['trae un control más', text.replace('| Revisar el plan, Revisión a fondo, Probar en vivo |', '| Revisar el plan, Probar en vivo |')],
    ['otro nombre', text.replace('| Cambio chico |', '| Cambio menor |')],
    ['un paso fijo menos', text.replace('«Implementar», ', '')],
    ['una quinta fila', text.replace('| Urgencia |', '| Prototipo | sin historia | 3 | — | no |\n| Urgencia |')],
    ['otro predeterminado', text.replace('«Funcionalidad nueva» es el predeterminado', '«Mejora» es el predeterminado')],
    ['un id de más', text.replace('o `urgent`', '`urgent` o `prototype`')],
    ['la historia en otro modo', text.replace('(«Funcionalidad nueva» y «Mejora»)', '(«Funcionalidad nueva»)')],
    ['una casilla en otro modo', text.replace('«Mejora» y «Cambio\n  chico». En un trabajo', '«Mejora». En un trabajo')],
    ['sin la viñeta de una casilla', text.replace('- «Arreglar la verificación sola»', '- Arreglar la verificación sola')],
    ['fines de renglón de Windows y una fila de más', text.replace(/\n/g, '\r\n').replace('| Urgencia |', '| Otro | sin historia | 4 | — | no |\r\n| Urgencia |')],
  ];
  // los mismos fines de renglón de Windows, sin otro cambio, no dan problemas
  assert.deepEqual(guideProblems(text.replace(/\n/g, '\r\n'), 'es'), []);
  for (const [what, toy] of toyGuides) {
    assert.notEqual(toy, text, `la copia «${what}» no cambió nada`);
    assert.ok(guideProblems(toy, 'es').length > 0, what);
  }
  // y del otro lado: un modo de fábrica de juguete que cambia y la guía que no
  const toyModes = WM.FACTORY_MODES.map((m) => factory(m.id));
  toyModes.find((m) => m.id === 'improvement').steps['adversarial-pass'].on = true;
  for (const lang of Object.keys(GUIDE_WORDS)) assert.ok(guideProblems(readGuide(lang), lang, toyModes).length > 0, lang);
});

// Las dos portadas cuentan los modos en corto: la tabla nombra los de fábrica, en su orden, y enlaza la guía. Y dicen lo
// mismo: las mismas secciones y el mismo diagrama, con otras palabras.
const COVERS = Object.freeze([
  { file: 'README.es.md', header: '| Modo |', guide: '](guides/work-modes.md)' },
  { file: 'README.md', header: '| Mode |', guide: '](guides/work-modes.en.md)' },
]);
const readCover = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
/** Lo que una portada no cuenta bien de los modos: un renglón por problema, vacío si está bien. */
function coverProblems(text, { file, header, guide }) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(header));
  const rows = [];
  for (let i = start + 2; start >= 0 && i < lines.length && lines[i].startsWith('|'); i++) rows.push(plainCell(lines[i].split('|')[1]));
  const names = WM.FACTORY_MODES.map((m) => m.name);
  const problems = [];
  if (rows.join(', ') !== names.join(', ')) problems.push(`${file}: la tabla de los modos nombra ${rows.join(', ') || 'nada'} y los de fábrica son ${names.join(', ')}`);
  if (!text.includes(guide)) problems.push(`${file}: no enlaza la guía de los modos`);
  return problems;
}
/** La forma de una portada: el nivel de cada sección y, del diagrama, sus flechas y el color de cada nodo, sin los textos. */
function coverShape(text) {
  const diagram = (text.match(/```mermaid\n([\s\S]*?)```/) || [])[1] || '';
  const bare = diagram.replace(/"[^"]*"/g, '');
  return {
    sections: [...text.matchAll(/^(#{2,3}) /gm)].map((m) => m[1]),
    arrows: [...bare.matchAll(/^\s*(\w+)\S*\s*(?:--\s*)?-->\s*(\w+)/gm)].map((m) => `${m[1]}>${m[2]}`),
    colors: [...bare.matchAll(/^\s*class (\S+) (\w+)$/gm)].map((m) => `${m[1]} ${m[2]}`),
  };
}

test('T2 T3 WorkModesDocs_Portadas_CuentanLosModos @story-9.23 @ac-1 @ac-3 — nombran los de fábrica, enlazan la guía y tienen la misma forma en los dos idiomas', () => {
  for (const cover of COVERS) assert.deepEqual(coverProblems(readCover(cover.file), cover), []);
  const [es, en] = COVERS.map(({ file }) => coverShape(readCover(file)));
  assert.ok(es.arrows.includes('pedir>modo') && es.arrows.length > 10 && es.colors.length > 0, `el diagrama se leyó: ${es.arrows.join(' ')}`);
  assert.deepEqual(en, es);
});

test('WorkModesDocs_Portadas_UnaDistinta_Falla @story-9.23 @ac-3 — una portada de juguete con algo cambiado da un problema', () => {
  const [cover] = COVERS;
  const text = readCover(cover.file);
  for (const [what, toy] of [
    ['un modo menos', text.replace(/^\| \*\*Urgencia\*\* .*\n/m, '')],
    ['otro nombre', text.replace('| **Mejora** |', '| **Arreglo** |')],
    ['sin el enlace', text.split(cover.guide).join('](guides/otra.md)')],
  ]) {
    assert.notEqual(toy, text, `la copia «${what}» no cambió nada`);
    assert.ok(coverProblems(toy, cover).length > 0, what);
  }
  for (const [what, toy] of [
    ['una sección de más', text.replace(/^## /m, '## Otra\n\n## ')],
    ['una flecha menos', text.replace(/^ {2}h5 --> .*\n/m, '')],
    ['una flecha con texto a otro nodo', text.replace(/^( {2}hay -- "No" --> )r1/m, '$1h4')],
    ['otro color', text.replace(/^( {2}class \S+),g3 decide$/m, '$1 decide')],
  ]) {
    assert.notEqual(toy, text, `la copia «${what}» no cambió nada`);
    assert.notDeepEqual(coverShape(toy), coverShape(text), what);
  }
});

// El índice (INDEX.md) se carga en cada sesión. Sin fecha para ningún grupo (modes-launch.js) no nombra la guía de
// los modos ni la de las acciones extra, que sólo corren con un modo elegido: el agente no le ofrece a un dev algo que
// todavía no existe. El pedido que pone la fecha pone también los dos renglones, y esta prueba se los pide desde ese
// pedido: mira si hay fecha, no si el día llegó, así da lo mismo cualquier día que corra.
const INDEX_GUIDES = Object.freeze([
  { guide: 'guides/work-modes.md', pattern: /guides\/work-modes(?:\.en)?\.md/ },
  { guide: 'guides/extra-actions.md', pattern: /guides\/extra-actions(?:\.en)?\.md/ },
]);
/** Lo que el índice dice de más (modos apagados) o de menos (prendidos): un renglón por diferencia, vacío si está bien. */
function indexProblems(text, live) {
  const problems = INDEX_GUIDES.filter(({ pattern }) => pattern.test(text) !== live)
    .map(({ guide }) => (live ? `INDEX.md: con los modos prendidos falta el renglón de ${guide}` : `INDEX.md: nombra ${guide} con los modos apagados`));
  if (!live && /\bmodos? de trabajo\b/i.test(text)) problems.push('INDEX.md: nombra los modos de trabajo con los modos apagados');
  return problems;
}

test('WorkModesDocs_Indice_SoloConLosModosPrendidos — el índice nombra las guías de los modos sólo con los modos prendidos', () => {
  const ML = require(path.join(ROOT, 'scripts', 'lib', 'modes-launch.js'));
  const dated = ML.MODES_FROM_HARNESS != null || ML.MODES_FROM_PRODUCTS != null;
  assert.deepEqual(indexProblems(fs.readFileSync(path.join(ROOT, 'INDEX.md'), 'utf8'), dated), []);
});

test('WorkModesDocs_Indice_DeJuguete — un índice con los renglones y los modos apagados, o sin ellos y prendidos, da problemas', () => {
  const withRows = '| Qué hace cada modo de trabajo | `guides/work-modes.md` |\n| Una acción extra | `guides/extra-actions.md` |\n';
  const without = '| Otra cosa | `guides/otra.md` |\n';
  assert.deepEqual(indexProblems(withRows, true), []);
  assert.deepEqual(indexProblems(without, false), []);
  assert.equal(indexProblems(withRows, false).length, 3);
  assert.equal(indexProblems(without, true).length, 2);
  // la guía en inglés sola también cuenta, y la frase suelta también
  assert.equal(indexProblems('| x | `guides/work-modes.en.md` |\n', false).length, 1);
  assert.equal(indexProblems('| Elegir el modo de trabajo | `guides/otra.md` |\n', false).length, 1);
});

// --- dónde se ofrece cada modo ------------------------------------------------------------------------------------------

const PLACES = ['local', 'cloud'];
/** Lo que da `fn` en una sesión de ese sistema, con la variable de la nube o sin ella; después queda todo como estaba. */
function inSession(platform, remote, fn) {
  const before = [WM.PLATFORM, process.env.CLAUDE_CODE_REMOTE];
  const set = (v) => { if (v == null) delete process.env.CLAUDE_CODE_REMOTE; else process.env.CLAUDE_CODE_REMOTE = v; };
  WM.PLATFORM = platform; set(remote);
  try { return fn(); } finally { WM.PLATFORM = before[0]; set(before[1]); }
}
const offered = (r, place) => ids(r.active.filter((m) => WM.offeredIn(m, place, r.default)));

// 🔴 Falla con: la marca completada en un modo que no la trae (cambiaría las copias guardadas), o un modo sin ella que
// deja de ofrecerse en un lado.
test('WorkModes_SinLaMarca_SeOfreceEnLosDosLados', () => {
  for (const dir of [tree(), withModes({ improvement: { ...factory('improvement'), name: 'Mejora nuestra' }, propio: { id: 'propio', name: 'Propio' } })]) {
    const r = WM.readModes({ tree: dir });
    assert.deepEqual(r.problems, []);
    for (const place of PLACES) assert.deepEqual(offered(r, place), ids(r.active), place);
    assert.ok(r.all.every((m) => !('offered_in' in m)), 'la copia de un modo no cambia');
    assert.ok(!r.completed.some((c) => c.ruta === 'offered_in'));
  }
});

// 🔴 Falla con: la marca leída al revés, o el predeterminado que deja de ofrecerse en el lado que no nombra.
test('WorkModes_ConLaMarca_SeOfreceDondeDice_YElPredeterminadoSiempre', () => {
  const r = WM.readModes({ tree: withModes({
    'new-feature': { ...factory('new-feature'), offered_in: ['cloud'] },
    'small-change': { ...factory('small-change'), offered_in: ['cloud'] },
    urgent: { ...factory('urgent'), offered_in: ['local'] },
    improvement: { ...factory('improvement'), offered_in: ['cloud', 'local'] },
  }) });
  assert.deepEqual([r.problems, r.ignored], [[], []]);
  assert.deepEqual(offered(r, 'local'), ['new-feature', 'improvement', 'urgent']);
  assert.deepEqual(offered(r, 'cloud'), ['new-feature', 'improvement', 'small-change']);
  // con dos predeterminados rige el de fábrica: a los otros les vale su marca
  const dos = WM.readModes({ tree: withModes({ 'new-feature': { ...factory('new-feature'), default: false }, improvement: { ...factory('improvement'), default: true }, urgent: { ...factory('urgent'), default: true, offered_in: ['cloud'] } }) });
  assert.equal(dos.defaultSource, 'fallback');
  assert.deepEqual([offered(dos, 'local').includes('urgent'), offered(dos, 'cloud').includes('urgent')], [false, true]);
});

// 🔴 Falla con: una marca vacía o mal escrita que se toma por buena, y el modo desaparece o aparece sin que nadie lo diga.
test('WorkModes_MarcaMalEscrita_ElModoNoSeUsaYSeDice', () => {
  const MAL = /offered_in: tiene que ser una lista con "local", "cloud" o los dos, sin repetir/;
  const VACIA = /offered_in: .*para que no se ofrezca en ningún lado, archivalo/;
  for (const [marca, dice] of [[[], VACIA], [['nube'], MAL], [['local', 'local'], MAL], ['cloud', MAL], [null, MAL], [{}, MAL]]) {
    const r = WM.readModes({ tree: withModes({ propio: { ...factory('improvement'), id: 'propio', name: 'Propio', offered_in: marca }, urgent: { ...factory('urgent'), name: 'Apuro', offered_in: marca } }) });
    const caso = JSON.stringify(marca);
    assert.deepEqual(ids(r.active), ids(WM.FACTORY_MODES), caso);
    assert.equal(r.problems.length, 2, caso);
    for (const p of r.problems) assert.match(p, dice, caso);
    // en el lugar de uno de fábrica cambiado vuelve el de fábrica, que se ofrece en los dos
    assert.match(r.problems.find((p) => p.includes('«urgent»')), /queda el de fábrica/);
    assert.equal(r.active.find((m) => m.id === 'urgent').name, 'Urgencia', caso);
  }
});

// 🔴 Falla con: la variable sola tomada por la nube. En una Mac o en Windows la puede poner cualquier comando.
test('WorkModes_DondeCorre_LaNubeEsLinuxConSuVariable', () => {
  const casos = [['linux', 'true', 'cloud'], ['linux', null, 'local'], ['linux', 'false', 'local'], ['darwin', 'true', 'local'], ['win32', 'true', 'local'], ['darwin', null, 'local']];
  for (const [platform, remote, place] of casos) assert.equal(inSession(platform, remote, () => WM.placeNow()), place, `${platform} ${remote}`);
  assert.equal(WM.PLATFORM, process.platform);
});

// 🔴 Falla con: la marca metida en lo que el modo hace: sus pasos, sus casillas, sus topes o su precio.
test('WorkModes_LaMarcaNoCambiaQueHaceElModo', () => {
  for (const f of WM.FACTORY_MODES) {
    const con = WM.completeMode({ ...factory(f.id), offered_in: ['local'] }).mode;
    const { offered_in, ...resto } = con;
    assert.deepEqual(offered_in, ['local']);
    assert.deepEqual(resto, factory(f.id), f.id);
    assert.deepEqual([WM.stepsOf(con), WM.priceLine(con)], [WM.stepsOf(f), WM.priceLine(f)], f.id);
  }
});

// 🔴 Falla con: un predeterminado con marca que se calla (quien la puso creería que rige), o una marca que `check` no muestra.
test('WorkModesCli_Check_DiceDondeSeOfreceCadaUno', () => {
  const run = (modes) => spawnSync(process.execPath, [CLI, 'check', '--tree', withModes(modes)], { encoding: 'utf8', windowsHide: true });
  const r = run({ 'new-feature': { ...factory('new-feature'), offered_in: ['cloud'] }, urgent: { ...factory('urgent'), offered_in: ['local'] }, 'small-change': { ...factory('small-change'), offered_in: ['cloud'] } });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /· urgent — Urgencia \(de la organización\), sólo en una computadora$/m);
  assert.match(r.stdout, /· small-change — Cambio chico \(de la organización\), sólo en la nube$/m);
  assert.match(r.stdout, /★ new-feature — Funcionalidad nueva \(de la organización\)$/m);
  assert.match(r.stdout, /el predeterminado se ofrece siempre en los dos lados: la marca «offered_in» de «new-feature» no rige mientras lo sea/);
  const sin = run({ 'new-feature': { ...factory('new-feature'), offered_in: PLACES } });
  assert.doesNotMatch(sin.stdout, /offered_in|sólo en/, 'con los dos lados no hay nada que avisar');
});

// 🔴 Falla con: un arnés de antes que descarta el modo marcado. Es este mismo lector sin la marca entre lo que conoce.
test('WorkModes_MaquinaAtrasada_IgnoraLaMarcaYOfreceElModo', () => {
  const src = fs.readFileSync(CLI, 'utf8').replace(", 'offered_in'", '');
  assert.ok(src.length < fs.readFileSync(CLI, 'utf8').length, 'la marca salió de lo que conoce');
  const Module = require('module');
  const old = new Module(CLI, module);
  old.filename = CLI;
  old.paths = Module._nodeModulePaths(path.dirname(CLI));
  old._compile(src.replace(/^#!.*/, ''), CLI);
  const r = old.exports.readModes({ tree: withModes({ urgent: { ...factory('urgent'), offered_in: ['cloud'] } }) });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(ids(r.active), ids(WM.FACTORY_MODES));
  assert.deepEqual(r.ignored, [{ modo: 'urgent', ruta: 'offered_in' }]);
});
