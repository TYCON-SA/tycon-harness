#!/usr/bin/env node
'use strict';
// run-mode.test.js — la corrida con historia hace los pasos de su modo y nada más (lib/run-mode.js): los pasos y el
// orden del modo, el marcador que el agente no puede cambiar, el núcleo que no se apaga, los topes del modo, el cambio de
// modo a mitad, las tandas, el renglón del pedido, la constancia para el cierre después del merge, y que sin registro
// todo sea como hoy.
//
// El registro del modo se escribe con `record` de scripts/lib/work-mode-choice.js (`live: true`) y un click anotado de verdad en la casa de
// prueba. Los guiones que se lanzan por subproceso leen esa casa como la de la cuenta (tests/lib/account-home-stub.js).
//
// stable-data: sin red; cada prueba arma su casa, su repo de git y su perfil en temporales.
// Correr: node --test skills/tycon-pipeline/scripts/tests/run-mode.test.js < /dev/null

const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { datesCode, modesOff } = require('./lib/mode-run.js');
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');

// las señales de una corrida salen de los paquetes del arnés, que se busca por esta variable o, si falta, en la casa de quien
// corre la prueba. Donde no está instalado (la noche de Azure) no se encuentra: cuenta como «no medido» y suma los
// revisores. Se usa el de este árbol
process.env.TYCON_GUIDES_DIR = process.env.TYCON_GUIDES_DIR || RAIZ;

const AHORA = Date.now();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (pre) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre))); temps.push(d); return d; };
const ENV_GIT = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
const con = (base, id, name, cambios) => {
  const m = { ...fabrica(base), id, name, default: false };
  for (const [paso, v] of Object.entries(cambios)) m.steps[paso] = { ...m.steps[paso], ...v };
  return m;
};
// los modos de la organización de la historia (Given/Fixture)
const MODOS_ORG = {
  'sin-plan-aprobado': con('improvement', 'sin-plan-aprobado', 'Sin plan aprobado', { 'approve-plan': { on: false, checks: {} } }),
  'con-historia-sin-revisores': con('improvement', 'con-historia-sin-revisores', 'Con historia sin revisores', { reviewers: { on: false } }),
  'plan-con-tope-dos': con('new-feature', 'plan-con-tope-dos', 'Plan con tope dos', { 'plan-review': { max_rounds: 2 } }),
};
function perfil(work_modes = MODOS_ORG) {
  const dir = tmp('rm-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
  return dir;
}

/** Un repo con `origin` local, la rama `wt/<rama>` desde main, una historia y un archivo de código. */
function repoDePrueba({ rama = 'wt/a', historia = 'specs/story-9.9-prueba.md', pipelines = null } = {}) {
  const origin = tmp('rm-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('rm-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, historia), [
    '---', 'story: "9.9"', 'title: "prueba"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js',
    ...(pipelines ? ['pipelines:', ...pipelines.flatMap((t) => [`  - name: ${t}`, '    status: pending'])] : []),
    '---', '# Story 9.9', '', '## Acceptance Criteria', '', '1. hace algo', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', rama);
  return { dir, story: path.join(dir, historia), rama };
}

/** El click de la persona en el cuadro del modo, anotado como lo anota el gancho. */
function clickear(casa, sesion, pregunta, respuesta, ahora) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta + ahora).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta } } };
  for (const r of registrosDe(evento, { ahora })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
}
// avanza en cada elección y no puede pasar la hora de verdad: un click de ahora quedaría más viejo que el anterior
let reloj = AHORA - 50 * 60000;
/** El registro del modo de `nombre` en la rama, como lo deja la entrada con el cuadro prendido. */
function elegir({ casa, dir, tree = perfil(), nombre, tanda = null, sesion = 'ses-rm', historia = '9.9' }) {
  reloj += 20000;
  assert.ok(reloj < AHORA, 'el reloj de las elecciones pasó la hora de verdad: achicá su paso');
  const ahora = reloj;
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, historia, repo: dir };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, nombre, ahora - 10000);
  const r = WMC.record(o);
  assert.ok(r.ok, `registró ${nombre}: ${r.motivo}`);
  return r.registro;
}

/** Un marcador del esquema nuevo con `workMode` del modo `copia` (o sin modo). */
function marcador({ copia = null, hechos = [], pendientes = null, extra = {} } = {}) {
  const m = { storyId: '9.9', stepScheme: S.SCHEME, stepsCompleted: hechos, ...extra };
  if (copia) m.workMode = RM.workModeOf({ copia, modo: copia.id, nombre: copia.name, huella_modo: sha(JSON.stringify(copia)), tanda: null });
  const todos = copia ? m.workMode.pasos : S.STEPS.map((s) => s.id);
  m.stepsPending = pendientes || todos.filter((id) => !S.STEPS.find((s) => s.id === id).flag && !hechos.includes(id));
  return m;
}
const ONCE = S.STEPS.map((s) => s.id);
const NUEVE = S.STEPS.filter((s) => !s.flag).map((s) => s.id);
const MEJORA = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'];

// --- unidades ---------------------------------------------------------------------------------------------------------

test('T2 RunMode_FuncionalidadNueva_IgualQueHoy @story-9.7 @ac-2', () => {
  const fn = fabrica('new-feature');
  assert.deepEqual(RM.stepsFor(fn), ONCE, 'los once pasos de hoy');
  for (const s of S.STEPS) assert.deepEqual(RM.requiresFor(fn, s.id), S.ORDER_REQUIRES[s.id] || [], `el orden de hoy para ${s.id}`);
  assert.deepEqual(RM.topesOf(fn), { reviewers: 3, 'plan-review': 3, 'run-tests': 3 });
});

test('T3 RunMode_Mejora_PasosDelModo @story-9.7 @ac-3 @ac-11', () => {
  assert.deepEqual(RM.stepsFor(fabrica('improvement')), MEJORA, 'Mejora: sin el pase ni «Probar en vivo»');
  const renglones = [];
  const sinPruebas = con('improvement', 'sin-pruebas', 'Sin pruebas', { 'run-tests': { on: false }, start: { on: false }, implement: { on: false }, 'prepare-commit': { on: false } });
  const pasos = RM.stepsFor(sinPruebas, { log: (r) => renglones.push(r) });
  for (const id of ['start', 'implement', 'run-tests', 'prepare-commit']) assert.ok(pasos.includes(id), `${id} está igual (candado del núcleo)`);
  assert.deepEqual(renglones.filter((r) => r.name === 'mode-core-kept').map((r) => r.step).sort(), ['implement', 'prepare-commit', 'run-tests', 'start']);
});

test('T4 RunMode_Orden_SaltaLosApagados @story-9.7 @ac-4', () => {
  const chico = fabrica('small-change');
  assert.deepEqual(RM.requiresFor(chico, 'implement'), []);
  assert.deepEqual(RM.requiresFor(chico, 'prepare-commit'), ['run-tests']);
  assert.deepEqual(RM.requiresFor(fabrica('improvement'), 'implement'), ['approve-plan']);
  const conPlanSinAprobar = MODOS_ORG['sin-plan-aprobado'];
  assert.deepEqual(RM.requiresFor(conPlanSinAprobar, 'implement').sort(), ['plan', 'validate-story']);
});

test('T8 IsPending_BanderasFueraDelModo @story-9.7 @ac-6', () => {
  const m = marcador({ copia: fabrica('improvement'), hechos: ['start'] });
  assert.equal(S.isPending(m, 'adversarial-pass'), false);
  assert.equal(S.isPending(m, 'live-check'), false);
  assert.ok(!S.pendingSteps(m).includes('adversarial-pass') && !S.pendingSteps(m).includes('live-check'));
  const RC = require(path.join(SCRIPTS, 'lib', 'run-close.js'));
  const sin = RC.estado(m).sinCorrer;
  assert.ok(!sin.includes('adversarial-pass') && !sin.includes('live-check'), `sinCorrer sin las banderas: ${sin}`);
  // sin workMode, como hoy
  const hoy = marcador({ hechos: ['start'] });
  assert.equal(S.isPending(hoy, 'adversarial-pass'), true);
  assert.equal(S.isPending(hoy, 'live-check'), true);
});

test('T10 StopGate_LineaDePendientes_DelModo @story-9.7 @ac-6', () => {
  const m = marcador({ copia: fabrica('improvement'), hechos: MEJORA.filter((id) => !['reviewers', 'findings', 'prepare-commit'].includes(id)), pendientes: ['reviewers', 'findings', 'prepare-commit'] });
  const linea = S.stepNames(S.pendingSteps(m));
  assert.match(linea, /Revisores/);
  assert.match(linea, /Preparar el pull request/);
  assert.doesNotMatch(linea, /Revisión a fondo|Probar en vivo/);
});

test('T11 StoryGate_PlanPendiente_SegunElModo @story-9.7 @ac-8', () => {
  const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  const { dir } = repoDePrueba();
  const archivo = path.join(dir, 'src', 'a.js');
  const sinAprobar = marcador({ copia: MODOS_ORG['sin-plan-aprobado'], hechos: ['start', 'validate-story', 'plan'], extra: { repoPath: dir } });
  const r1 = gate.computeStoryGate({ filePath: archivo, repoRoot: dir, repoHasStories: true, repoHasTycon: true, marker: sinAprobar, adhoc: null, isHarness: false });
  assert.notEqual(r1.action, 'block', `sin «Aprobar el plan» en el modo, no frena: ${r1.reason}`);
  const conAprobar = marcador({ copia: fabrica('improvement'), hechos: ['start', 'validate-story', 'plan'], extra: { repoPath: dir } });
  const r2 = gate.computeStoryGate({ filePath: archivo, repoRoot: dir, repoHasStories: true, repoHasTycon: true, marker: conAprobar, adhoc: null, isHarness: false });
  assert.equal(r2.action, 'block', 'con «Aprobar el plan» pendiente frena como hoy');
});

test('T15 Topes_Revisores_DelModo @story-9.7 @ac-14', () => {
  const RR = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const { dir } = repoDePrueba();
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), 'review:\n  max_rounds: 5\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'tope 5');
  const casa = tmp('rm-casa-');
  const urgencia = marcador({ copia: fabrica('urgent') });
  const fn = marcador({ copia: fabrica('new-feature') });
  // lo que el dev puso en su repo le gana al modo (T-2396)
  assert.deepEqual(RR.tope({ repo: dir, home: casa, marker: urgencia }), { value: 5, source: 'repo', problems: [] });
  assert.deepEqual(RR.tope({ repo: dir, home: casa, marker: fn }), { value: 5, source: 'repo', problems: [] });
  assert.equal(RR.tope({ repo: dir, home: casa, marker: marcador() }).value, 5, 'sin workMode, el del repo como hoy');
  // sin ajuste en el repo, el del modo
  const { dir: sinAjuste } = repoDePrueba();
  assert.deepEqual(RR.tope({ repo: sinAjuste, home: casa, marker: urgencia }), { value: 1, source: 'modo', problems: [] });
  assert.equal(RR.tope({ repo: sinAjuste, home: casa, marker: fn }).value, 3);
  assert.equal(RR.tope({ repo: sinAjuste, home: casa, marker: fn }).source, 'modo');
  assert.equal(RR.topeSinMaquina({ repo: sinAjuste, home: casa, marker: urgencia }).value, 1, 'el renglón de run-lines lee el mismo');
  // los seis lectores le pasan el marcador: se mira en su código
  const lectores = {
    'lib/pipeline-advisor-context.js': /rr\.tope\(\{[^}]*marker:/,
    'lib/pipeline-reviewers.js': /rr\.tope\(\{[^}]*marker:/,
    'lib/pipeline-rounds.js': /rr\.tope\(\{[^}]*marker:/,
    'on-advisor-run.js': /rr\.tope\(\{[^}]*marker:/,
    'lib/marker-shared.js': /\.tope\(\{[^}]*,\s*marker\s*\}/,
    'lib/run-lines.js': /topeSinMaquina\(\{[^}]*marker:/,
  };
  for (const [f, re] of Object.entries(lectores)) assert.ok(re.test(fs.readFileSync(path.join(SCRIPTS, f), 'utf8')), `${f} le pasa el marcador al tope`);
  assert.ok(/topeDeVueltas\(\{ args: \{\}, [^}]*marcador: m,/.test(fs.readFileSync(path.join(SCRIPTS, 'on-advisor-run.js'), 'utf8')), 'la segunda llamada de on-advisor-run también');
});

test('T16 Topes_RevisarElPlan_PartirAlTope @story-9.7 @ac-15', () => {
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  const cfg = { review: { max_rounds: 3 } };
  const conTope = marcador({ copia: MODOS_ORG['plan-con-tope-dos'] });
  assert.equal(PR.topeDeRechazos(cfg, null, conTope), 2);
  assert.equal(PR.vueltaParaPartir(conTope), 2);
  assert.equal(PR.topeDeRechazos(cfg, null, marcador()), 3, 'sin modo, el de la organización');
  assert.equal(PR.vueltaParaPartir(marcador()), PR.VUELTA_PARA_PARTIR);
  // desde el marcador de la sesión en el estado; si no se deja leer, la de siempre, y lo dice
  const estado = fs.mkdtempSync(path.join(os.tmpdir(), 'partir-de-'));
  temps.push(estado);
  fs.mkdirSync(path.join(estado, 'active'));
  fs.writeFileSync(path.join(estado, 'active', 'con-tope.json'), JSON.stringify(conTope));
  fs.writeFileSync(path.join(estado, 'active', 'roto.json'), '{ no es json');
  const avisos = [];
  const escribir = process.stderr.write;
  process.stderr.write = (s) => { avisos.push(String(s)); return true; };
  let deModo; let sinMarcador; let roto;
  try {
    deModo = PR.partirDe(estado, 'con-tope');
    sinMarcador = PR.partirDe(estado, 'no-esta');
    roto = PR.partirDe(estado, 'roto');
  } finally { process.stderr.write = escribir; }
  assert.equal(deModo, 2, 'el tope del modo, leído del marcador');
  assert.equal(sinMarcador, PR.VUELTA_PARA_PARTIR, 'sin marcador, la de siempre');
  assert.equal(roto, PR.VUELTA_PARA_PARTIR, 'con el marcador ilegible, la de siempre');
  assert.equal(avisos.length, 1, `sólo el marcador ilegible avisa: ${avisos.join(' | ')}`);
  assert.match(avisos[0], /no pude leer el tope de «Revisar el plan» del modo \(no pude leer el marcador de la sesión roto/);
  assert.match(avisos[0], new RegExp(`sale en la vuelta ${PR.VUELTA_PARA_PARTIR}, la de siempre`));
});

test('T17 Topes_ProbarLoTocado_Autonomo @story-9.7 @ac-16', () => {
  assert.deepEqual(RM.capOf(marcador({ copia: fabrica('urgent') }), 'run-tests'), { value: 1, source: 'modo' });
  assert.equal(RM.capOf(marcador(), 'run-tests'), null, 'sin modo, el tope de hoy');
  const src = fs.readFileSync(path.join(SCRIPTS, 'on-stop-dod-gate.js'), 'utf8');
  assert.ok(/const CAP = 6;/.test(src), 'CAP no cambia');
  assert.ok(/capOf\(marker, 'run-tests'\)/.test(src), 'el tope de cierres seguidos sale del modo');
});

test('T18 PlanReview_Apagado_LoApruebaUnaPersona @story-9.7 @ac-17', () => {
  const m = marcador({ copia: fabrica('improvement') });
  assert.equal(m.workMode.topes['plan-review'], null, 'Mejora no tiene «Revisar el plan»');
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  assert.match(PR.sinRevisionDelModo(m) || '', /el modo de esta corrida no tiene Revisar el plan/);
  assert.equal(PR.sinRevisionDelModo(marcador({ copia: fabrica('new-feature') })), null);
  assert.equal(PR.sinRevisionDelModo(marcador()), null);
});

// --- con los guiones reales -------------------------------------------------------------------------------------------

/** La casa de prueba con el arnés enlazado, y cómo correr un guion en ella con una sesión. */
function entorno(opts = {}) {
  const casa = tmp('rm-casa-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'tycon-harness'));
  const R = repoDePrueba(opts);
  const env = (sid, { cuenta = casa } = {}) => ({
    ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: '0', TYCON_STATUS_COMMENT: '0',
    TYCON_TEST_ACCOUNT_HOME: cuenta, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${STUB}`.trim(),
  });
  const correr = (script, args, sid, o = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env: env(sid, o), input: '', cwd: R.dir });
  const estado = () => [path.join(casa, '.tycon', 'state'), path.join(casa, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active'))) || path.join(casa, '.tycon', 'state');
  const activo = (sid) => path.join(estado(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m));
  const log = (f) => { try { return fs.readFileSync(path.join(estado(), f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
  const arrancar = (sid, extra = []) => correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous', ...extra], sid);
  const siguiente = (sid) => { const r = correr('pipeline.js', ['next'], sid); return { r, j: (() => { try { return JSON.parse(r.stdout); } catch (_) { return null; } })() }; };
  return { casa, ...R, correr, leer, escribir, log, arrancar, siguiente, activo };
}

// los modos, apagados en cada guion: prendidos, el arranque sin registro pide elegir uno
test('T1 RunMode_SinRegistro_ComoHoy @story-9.7 @ac-1 @ac-21', () => conModosPrendidos(() => {
  const E = entorno();
  let r = E.arrancar('s-t1');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  let m = E.leer('s-t1');
  assert.equal(m.workMode, undefined, 'sin workMode');
  assert.deepEqual(m.stepsPending, NUEVE.filter((id) => id !== 'start'));
  const { j } = E.siguiente('s-t1');
  assert.match(j.note, /paso 2 de 11/);
  // un registro de otra máquina (su click está en otra casa): rechazado, y todo como hoy
  const otra = entorno();
  elegir({ casa: tmp('rm-otra-maquina-'), dir: otra.dir, nombre: 'Mejora' });
  r = otra.arrancar('s-t1b');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  m = otra.leer('s-t1b');
  assert.equal(m.workMode, undefined, 'el registro rechazado no da modo');
  assert.deepEqual(m.stepsPending, NUEVE.filter((id) => id !== 'start'));
  // un registro que no se puede leer: como sin registro, y queda su renglón `mode-read-failed`
  const leerDeVerdad = WMC.read;
  const renglones = [];
  WMC.read = () => { throw new Error('disco roto\nsegundo renglón'); };
  try {
    assert.equal(RM.modeOf({ repo: E.dir, tanda: 'a', log: (l) => renglones.push(l) }), null);
  } finally { WMC.read = leerDeVerdad; }
  const l = renglones.find((x) => x.name === 'mode-read-failed');
  assert.ok(l && l.status === 'warning' && l.repo === E.dir && l.tanda === 'a' && l.error === 'disco roto', JSON.stringify(renglones));
}, false));

test('T5 PipelineStart_ConRegistro_PendientesDelModo @story-9.7 @ac-3', () => {
  const E = entorno();
  const reg = elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const r = E.arrancar('s-t5');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = E.leer('s-t5');
  assert.equal(m.workMode.id, 'improvement');
  assert.equal(m.workMode.nombre, 'Mejora');
  assert.equal(m.workMode.huella_modo, reg.huella_modo);
  assert.deepEqual(m.workMode.pasos, MEJORA);
  assert.deepEqual(m.stepsPending, MEJORA.filter((id) => id !== 'start'));
});

test('T13 PipelineStart_ModoSinHistoria_ArrancaSiLoEligioUnaPersona @story-9.7 @ac-12', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const r = E.arrancar('s-t13');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = E.leer('s-t13');
  assert.equal(m.workMode.id, 'small-change');
  assert.deepEqual(m.stepsPending, ['implement', 'run-tests', 'prepare-commit']);
  // la decisión del arranque: el registro de antes, el recién escrito por la elección y el cuadro pendiente
  const chico = { copia: fabrica('small-change'), nombre: 'Cambio chico', como: 'click' };
  const deNadie = { ...chico, como: 'sin-persona' };
  assert.equal(RM.modoAlArrancar({ eleccion: null, vigente: null }), null, 'sin modo: arranca como hoy');
  assert.equal(RM.modoAlArrancar({ eleccion: null, vigente: chico }), null);
  assert.equal(RM.modoAlArrancar({ eleccion: { ok: true, registro: chico }, vigente: chico }), null);
  // el que no eligió una persona no baja una historia
  const no = RM.modoAlArrancar({ eleccion: { ok: true, registro: deNadie }, vigente: null });
  assert.equal(no.id, 'modo-sin-historia');
  assert.match(no.detail, /el modo Cambio chico no lleva historia y no lo eligió una persona/);
  const pend = RM.modoAlArrancar({ eleccion: { ok: false, motivo: 'falta el click', cuadro: { questions: [] } }, vigente: null });
  assert.equal(pend.id, 'modo-sin-elegir');
  assert.equal(pend.detail, 'falta el click', 'la indicación la trae el motivo: la pausa no la repite');
  assert.equal(RM.modoAlArrancar({ eleccion: null, vigente: { copia: fabrica('improvement'), nombre: 'Mejora' } }), null);
  // el arranque decide el modo ANTES de escribir el marcador
  const src = fs.readFileSync(path.join(SCRIPTS, 'lib', 'pipeline-start.js'), 'utf8');
  assert.ok(src.indexOf('eleccionDelModo({') < src.indexOf("[markerJs, 'set'") || src.indexOf('eleccionDelModo({') < src.indexOf('markerJs, \'set\''), 'la elección va antes del set del marcador');
});

/** Corre `fn` con los guiones que lanza viendo los modos prendidos (o apagados, con `on` en false), sin tocar el archivo: una precarga pone las fechas. */
function conModosPrendidos(fn, on = true) {
  const pre = path.join(tmp('rm-live-'), 'live.js');
  fs.writeFileSync(pre, `${datesCode(on)}\n`);
  const antes = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${antes || ''} --require ${JSON.stringify(pre)}`.trim();
  try { return fn(); } finally { if (antes === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = antes; }
}

test('T34 PipelineStart_ModosPrendidos_CuadroUnaSolaVez', () => {
  const E = entorno();
  const start = (sid) => conModosPrendidos(() => E.arrancar(sid));
  const r = start('s-t34');
  assert.equal(r.status, 1, r.stderr + r.stdout);
  const p = JSON.parse(r.stdout).pauses.find((x) => x.id === 'modo-sin-elegir');
  assert.ok(p, r.stdout);
  // la salida corta trae el cuadro que dice mostrar, y lo dice una sola vez
  assert.equal(p.cuadro.questions[0].options.length, 4, r.stdout);
  // con el sugerido por la historia que arranca
  assert.match(p.cuadro.questions[0].options[0].description, /^Sugerido: es una historia nueva, con 1 archivo de programa\. · 11 pasos$/);
  assert.equal(r.stdout.match(/cuadro tal cual/g).length, 1, r.stdout);
  assert.equal(p.detail.match(/volvé a entrar/g).length, 1, p.detail);
  // con el click arranca, y volver a correr `start` no vuelve a preguntar
  clickear(E.casa, 's-t34', p.cuadro.questions[0].question, 'Funcionalidad nueva', Date.now());
  const con = start('s-t34');
  assert.equal(con.status, 0, con.stderr + con.stdout);
  const otra = start('s-t34');
  assert.equal(otra.status, 0, otra.stderr + otra.stdout);
  assert.equal(E.leer('s-t34').workMode.id, 'new-feature');
  // recién arrancada, sin nada programado, deja pasar a un modo más liviano; con un renglón propio en el .gitignore, no
  const elegirOtro = (nombre) => {
    const o = { live: true, casa: E.casa, repo: E.dir, sesion: 's-t34', packsDir: tmp('rm-packs-') };
    clickear(E.casa, 's-t34', WMC.choose(o).cuadro.pregunta, nombre, Date.now());
    return WMC.choose(o);
  };
  assert.match(git(E.dir, 'status', '--porcelain'), /\.gitignore/, 'el arranque tocó el .gitignore');
  const baja = elegirOtro('Mejora');
  assert.equal(baja.ok, true, baja.motivo);
  fs.appendFileSync(path.join(E.dir, '.gitignore'), 'src/nuevo.js\n');
  const no = elegirOtro('Cambio chico');
  assert.equal(no.ok, false);
  assert.match(no.motivo, /el cambio ya tiene código \(\.gitignore\)/);
  // la persona contestó algo que no es un modo y se fue: arranca con el que tenía, y la línea dice qué se descartó
  clickear(E.casa, 's-t34', p.cuadro.questions[0].question, 'Rapidito', Date.now());
  require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).set({ estado: require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.casa), quien: 'coord', frase: 'me voy', ahora: Date.now() });
  const sola = start('s-t34');
  assert.equal(sola.status, 0, sola.stderr + sola.stdout);
  assert.match(sola.stdout, /MODO: registrado «Mejora» [^"]*«Rapidito» no es un modo/);
});

test('T35 PipelineStart_ModosApagados_SalidaDeHoy', (t) => {
  modesOff(t);
  assert.equal(WMC.LIVE, false);
  const E = entorno();
  const correr = (sid, ...extra) => JSON.parse(conModosPrendidos(() => E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--no-autonomous', ...extra], sid), false).stdout);
  // frenado: la pausa entera, letra por letra, en las dos salidas
  git(E.dir, 'checkout', '-q', 'main');
  const pausa = [{ id: 'PIPE-C1-branch-guard', detail: "Estás en rama protegida 'main' — NO implementar acá. Creá/checkout una rama de trabajo primero." }];
  assert.deepEqual(correr('s-t35').pauses, pausa);
  const breve = correr('s-t35', '--brief');
  assert.deepEqual(breve.pauses, pausa);
  assert.deepEqual(Object.keys(breve).filter((k) => k !== 'models_provider'), ['ready', 'story_id', 'branch', 'pauses', 'acciones', 'next', 'completo']);
  // arrancado: ni cuadro ni renglón del modo
  git(E.dir, 'checkout', '-q', E.rama);
  for (const extra of [[], ['--brief']]) {
    const out = correr('s-t35', ...extra);
    assert.equal(out.ready, true, JSON.stringify(out));
    assert.doesNotMatch(JSON.stringify(out), /MODO:|cuadro|modo-sin/, `start ${extra.join('')}`);
  }
  assert.equal(fs.existsSync(path.join(E.dir, '.tycon', 'work-mode-choices')), false, 'sin registro');
});

test('T6 CompleteStep_OrdenDelModo @story-9.7 @ac-4 @ac-8', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, tree: perfil(), nombre: 'Sin plan aprobado' });
  assert.equal(E.arrancar('s-t6').status, 0);
  const m = E.leer('s-t6');
  assert.ok(!m.workMode.pasos.includes('approve-plan'));
  E.escribir('s-t6', { ...m, stepsCompleted: ['start', 'validate-story', 'plan'], stepsPending: m.workMode.pasos.filter((id) => !['start', 'validate-story', 'plan'].includes(id) && !S.byId(id).flag) });
  const r = E.correr('marker.js', ['complete-step', 'implement'], 's-t6');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!E.log('bypass.log').some((l) => /out-of-order|MARKER_SKIPS_PLAN/i.test(JSON.stringify(l))), 'sin renglón en bypass.log');
  const BS = require(path.join(SCRIPTS, 'lib', 'batch-scope.js'));
  const vuelta = BS.volverAlPlan(E.leer('s-t6'));
  assert.ok(!vuelta.stepsPending.includes('approve-plan'), 'volverAlPlan no repone un paso que el modo no tiene');
});

test('T12 MarkerSet_NoCambiaElModo_YRepone @story-9.7 @ac-10', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(E.arrancar('s-t12').status, 0);
  const m = E.leer('s-t12');
  const ajeno = RM.workModeOf({ copia: fabrica('small-change'), modo: 'small-change', nombre: 'Cambio chico', huella_modo: 'x', tanda: null });
  let r = E.correr('marker.js', ['set', JSON.stringify({ ...m, workMode: ajeno })], 's-t12');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(E.leer('s-t12').workMode.id, 'new-feature', 'el workMode queda el del registro');
  r = E.correr('marker.js', ['set', JSON.stringify({ ...E.leer('s-t12'), stepsPending: E.leer('s-t12').stepsPending.filter((id) => !['approve-plan', 'reviewers'].includes(id)) })], 's-t12');
  assert.equal(r.status, 0, r.stderr);
  const despues = E.leer('s-t12');
  assert.ok(despues.stepsPending.includes('approve-plan') && despues.stepsPending.includes('reviewers'), 'los dos vuelven a pendientes');
  const linea = E.log('bypass.log').find((l) => l.kind === 'MARKER_MODE_RESTORED');
  assert.ok(linea, 'MARKER_MODE_RESTORED en bypass.log');
  assert.deepEqual([...linea.steps].sort(), ['approve-plan', 'reviewers']);
  // la misma corrida apuntada a otra copia con un modo más liviano: no se escribe, y queda en bypass.log
  const otra = repoDePrueba();
  elegir({ casa: E.casa, dir: otra.dir, nombre: 'Mejora' });
  const antesDeMover = E.leer('s-t12');
  r = E.correr('marker.js', ['set', JSON.stringify({ ...antesDeMover, repoPath: otra.dir })], 's-t12');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /no cambia de repo/);
  assert.equal(E.leer('s-t12').repoPath, antesDeMover.repoPath);
  assert.equal(E.leer('s-t12').workMode.id, 'new-feature');
  assert.ok(E.log('bypass.log').some((l) => l.kind === 'MARKER_REPO_MODE_REFUSED'), 'MARKER_REPO_MODE_REFUSED en bypass.log');
  // otra historia no hereda el modo de la corrida anterior (ni los revisores que el núcleo le sumó)
  E.escribir('s-t12', { ...E.leer('s-t12'), workMode: { ...E.leer('s-t12').workMode, nucleo: ['reviewers', 'findings'] } });
  const otraHistoria = path.join(E.dir, 'specs', 'story-9.8-otra.md');
  fs.writeFileSync(otraHistoria, fs.readFileSync(E.story, 'utf8').replace('story: "9.9"', 'story: "9.8"'));
  r = E.correr('marker.js', ['set', JSON.stringify({ storyId: '9.8', storyPath: otraHistoria, repoPath: E.dir, stepScheme: S.SCHEME, stepsCompleted: ['start'], stepsPending: NUEVE.filter((id) => id !== 'start') }), '--replace'], 's-t12');
  assert.equal(r.status, 0, r.stderr);
  assert.equal((E.leer('s-t12').workMode || {}).nucleo, undefined, 'sin el núcleo de la corrida anterior');
});

test('T9 EstadoDeLaHistoria_SinPruebaEnVivo @story-9.7 @ac-7', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  assert.equal(E.arrancar('s-t9').status, 0);
  let r = E.correr('marker.js', ['update-story-status', E.story, 'done'], 's-t9');
  assert.equal(r.status, 0, `sin «Probar en vivo» en el modo, pasa sin matriz: ${r.stderr}`);
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(F.arrancar('s-t9b').status, 0);
  r = F.correr('marker.js', ['update-story-status', F.story, 'done'], 's-t9b');
  assert.notEqual(r.status, 0, 'con «Probar en vivo» frena como hoy');
  assert.match(r.stderr, /BLOQUEADO/);
});

test('T19 PipelineNext_PasoNDeM @story-9.7 @ac-9', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  assert.equal(E.arrancar('s-t19').status, 0);
  // con «Aprobar el plan» hecho, la ejecución trae su aprobación anotada
  const m = { ...E.leer('s-t19'), planApproval: { mode: 'user', text: 'aprobado en la prueba', at: '2026-05-01T09:00:00.000Z' } };
  E.escribir('s-t19', { ...m, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'] });
  const { j } = E.siguiente('s-t19');
  assert.equal(j.next_step, 'implement');
  assert.match(j.note, /«Implementar» \(paso 5 de 9\)/);
  assert.equal(j.step_number, 5, 'el número del JSON es el de la etiqueta');
  assert.equal(j.step_total, 9);
  // con las pruebas hechas y sin el pase en el modo: next no pide consultar su portón
  const hasta = MEJORA.filter((id) => id !== 'prepare-commit');
  E.escribir('s-t19', { ...E.leer('s-t19'), stepsCompleted: hasta, stepsPending: ['prepare-commit'] });
  const sin = E.siguiente('s-t19').j;
  assert.equal(sin.next_step, 'prepare-commit');
  assert.equal(sin.step_number, 9);
  assert.ok(!sin.pending_action || !/porton|pase/.test(sin.pending_action.kind), JSON.stringify(sin.pending_action));
  assert.doesNotMatch(sin.note, /pase adversarial/i);
  E.escribir('s-t19', { ...E.leer('s-t19'), stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'] });
  for (const id of ['adversarial-pass', 'live-check']) assert.equal(j.steps.find((s) => s.step === id).off, true, `${id} con off: true`);
  const RL = require(path.join(SCRIPTS, 'lib', 'run-lines.js'));
  assert.equal(RL.proximoPaso(E.leer('s-t19')), 'implement');
  const hechoTodo = { ...E.leer('s-t19'), stepsCompleted: MEJORA.filter((id) => id !== 'prepare-commit'), stepsPending: ['prepare-commit'] };
  assert.equal(RL.proximoPaso(hechoTodo), 'prepare-commit', 'nunca el pase ni «Probar en vivo»');
});

test('T20 CambioDeModo_AMitad @story-9.7 @ac-18', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  assert.equal(E.arrancar('s-t20').status, 0);
  E.escribir('s-t20', { ...E.leer('s-t20'), stepsCompleted: ['start', 'validate-story', 'plan'], stepsPending: ['approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'] });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  E.siguiente('s-t20');
  let m = E.leer('s-t20');
  assert.equal(m.workMode.id, 'new-feature');
  assert.ok(S.isPending(m, 'adversarial-pass') && S.isPending(m, 'live-check'), 'sube: el pase y «Probar en vivo» se exigen');
  assert.ok(m.stepsCompleted.includes('plan'), 'plan sigue hecho');
  // baja, sin código: salen los dos
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(F.arrancar('s-t20b').status, 0);
  // el arranque deja su .gitignore: sin código del cambio, bajar de modo vale (9.5)
  fs.rmSync(path.join(F.dir, '.gitignore'), { force: true });
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Mejora' });
  F.siguiente('s-t20b');
  m = F.leer('s-t20b');
  assert.equal(m.workMode.id, 'improvement');
  assert.ok(!S.isPending(m, 'adversarial-pass') && !S.isPending(m, 'live-check'), 'baja: salen los dos');
  const cambios = [...E.log('gates.log'), ...F.log('gates.log')].filter((l) => l.name === 'mode-changed');
  assert.equal(cambios.length, 2, 'mode-changed en los dos cambios');
  // la sesión restaurada conserva su workMode
  const MS = require(path.join(SCRIPTS, 'lib', 'marker-sessions.js'));
  assert.equal(typeof MS.conservarModo, 'function');
  assert.equal(MS.conservarModo({ workMode: m.workMode }, {}).workMode.id, 'improvement');
  // el registro de otra rama que llegó al árbol (un merge, un cherry-pick) no le cambia el modo a la corrida
  const G = entorno();
  elegir({ casa: G.casa, dir: G.dir, nombre: 'Funcionalidad nueva' });
  git(G.dir, 'checkout', '-q', '-b', 'wt/b');
  elegir({ casa: G.casa, dir: G.dir, nombre: 'Mejora' });
  git(G.dir, 'checkout', '-q', G.rama);
  const otras = [];
  const vigente = RM.modeOf({ repo: G.dir, casa: G.casa, log: (l) => otras.push(l) });
  assert.equal(vigente && vigente.modo, 'new-feature', 'el de la rama, aunque el de otra sea más nuevo');
  assert.ok(otras.some((l) => l.name === 'mode-other-branch' && l.otros === 1), JSON.stringify(otras));
  // sin rama (HEAD suelto), ninguno
  git(G.dir, 'checkout', '-q', '--detach');
  assert.equal(RM.modeOf({ repo: G.dir, casa: G.casa, log: () => {} }), null);
});

test('T21 Tandas_CadaUnaSuModo @story-9.7 @ac-19', () => {
  const E = entorno({ pipelines: ['a', 'b'] });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora', tanda: 'a' });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva', tanda: 'b' });
  assert.equal(E.arrancar('s-t21a', ['--batch', 'a']).status, 0);
  assert.equal(E.arrancar('s-t21b', ['--batch', 'b']).status, 0);
  assert.deepEqual(E.leer('s-t21a').workMode.pasos, MEJORA);
  assert.equal(E.leer('s-t21a').workMode.tanda, 'a');
  assert.deepEqual(E.leer('s-t21b').workMode.pasos, ONCE);
});

test('T22 PrLine_PasosQueNoTuvoYSumados @story-9.7 @ac-20', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const prLine = (o = {}) => WMC.prLine({ repo: E.dir, casa: E.casa, ...o });
  // sin gates.log legible: no medido
  let r = prLine();
  assert.ok(r.lines.some((l) => l === 'Pasos que este modo no tiene: Revisar el plan, Revisión a fondo, Probar en vivo'), r.lines.join('\n'));
  assert.ok(r.lines.includes('Lo que sumó el núcleo: no medido en esta máquina'));
  // con renglones del núcleo: los de la rama, no los de otra
  // la carpeta del estado que resuelve el arnés para esa casa (crear otra cambiaría dónde se leen las aprobaciones)
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.casa);
  fs.mkdirSync(estado, { recursive: true });
  const rama = git(E.dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const repo = fs.realpathSync(E.dir);
  fs.writeFileSync(path.join(estado, 'gates.log'), [
    { name: 'mode-core-added', repo, rama, tanda: null, step: 'run-tests', motivo: 'migracion-destructiva', archivo: 'db/1.sql' },
    { name: 'untested-accepted', repo, rama, tanda: null, persona: 'Dev Uno', archivo: 'src/calc.go', porque: 'go sin cobertura' },
    { name: 'mode-core-added', repo, rama: 'wt/otra', tanda: null, step: 'run-tests', motivo: 'sin-detector', archivo: 'x.zig' },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  r = prLine();
  assert.ok(r.lines.includes('Se sumaron por el núcleo: Revisores (migracion-destructiva: db/1.sql)'), r.lines.join('\n'));
  assert.ok(r.lines.includes('Pruebas de lo tocado: sin medir en src/calc.go, lo aceptó Dev Uno: go sin cobertura'));
  assert.ok(!r.lines.some((l) => l.includes('x.zig')), 'ninguno de otra rama');
  // lo que el núcleo sumó por un archivo de un repo hermano también sale en el pedido de la corrida
  const hermano = repoDePrueba();
  const m = marcador({ copia: MODOS_ORG['con-historia-sin-revisores'], extra: { repoPath: E.dir, batch: null } });
  RM.addCore(m, [{ id: 'migracion-destructiva', strength: 'strong', repo: hermano.dir, file: 'db/0042.sql' }], {
    step: 'run-tests', log: (l) => fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify(l)}\n`) });
  r = prLine();
  assert.ok(r.lines.includes(`Se sumaron por el núcleo: Revisores (migracion-destructiva: (${path.basename(hermano.dir)}) db/0042.sql)`), r.lines.join('\n'));
  // el pedido se publica: una ruta de la máquina no sale en ningún renglón, y se sigue leyendo qué se sumó y por qué
  const ajena = '/Users/dev/SourceCode/app/.tycon/x.json';
  const largo = 'src/una-carpeta-de-nombre-largo/otra-carpeta-de-nombre-largo/el-archivo-que-lo-pidio.js';
  fs.appendFileSync(path.join(estado, 'gates.log'), [
    { name: 'mode-core-added', repo, rama, tanda: null, step: 'run-tests', motivo: `no pude medir: EACCES: permission denied, open '${ajena}'`, archivo: largo },
    { name: 'mode-core-added', repo, rama, tanda: null, step: 'run-tests', motivo: 'sin-detector', archivo: ajena },
    { name: 'untested-accepted', repo, rama, tanda: null, persona: 'Dev Uno', archivo: ajena, porque: `falló ${ajena}` },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  r = prLine();
  assert.ok(!/Users|SourceCode/.test(r.lines.join('\n')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('Se sumaron por el núcleo: Revisores (no pude medir: EACCES: permission denied') && l.endsWith(`: ${largo})`)), r.lines.join('\n'));
  // Funcionalidad nueva: sin el renglón de los pasos
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  assert.ok(!WMC.prLine({ repo: F.dir, casa: F.casa }).lines.some((l) => l.startsWith('Pasos que este modo no tiene')));
});

/** La corrida lista para «Preparar el pull request»: todos los pasos del modo hechos menos ése, sin pase ni prueba en vivo. */
function listaParaPreparar(E, sid, { sinHallazgos = false } = {}) {
  const m = E.leer(sid);
  const pasos = m.workMode ? m.workMode.pasos : ONCE;
  E.escribir(sid, {
    ...m, stepsCompleted: pasos.filter((id) => id !== 'prepare-commit' && !S.byId(id).flag), stepsPending: ['prepare-commit'],
    checks: { tests: 'green', advisors: 'green' }, stepTimings: { reviewers: { completedAt: new Date(AHORA - 60000).toISOString(), rounds: 1 } },
  });
  if (sinHallazgos) return;
  const w = spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'write-findings', '--story', E.story, '--findings', '-'], {
    encoding: 'utf8', input: '[]', cwd: E.dir, env: { ...process.env, HOME: E.casa, USERPROFILE: E.casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_HOME: '' } });
  assert.equal(w.status, 0, w.stderr + w.stdout);
}
const FRENOS_DE_BANDERA = /Revisión a fondo|pase adversarial|Probar en vivo|dodRuntimeChecked|deepReviewDone/;

test('T7 PrepareCommit_SinLosPasosDelModo_Cierra @story-9.7 @ac-5', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  // el registro va commiteado en la rama, como en una corrida de verdad: sin seguir, la foto del pedido frena
  const commitearRegistro = (X) => { git(X.dir, 'add', '.tycon'); git(X.dir, 'commit', '-q', '-m', 'el modo de la rama'); };
  commitearRegistro(E);
  const arranque = E.arrancar('s-t7');
  assert.equal(arranque.status, 0, arranque.stderr + arranque.stdout);
  listaParaPreparar(E, 's-t7');
  const r = E.correr('marker.js', ['complete-step', 'prepare-commit'], 's-t7');
  assert.doesNotMatch(r.stderr, FRENOS_DE_BANDERA, `Mejora no pide el pase ni «Probar en vivo»: ${r.stderr}`);
  // ni la matriz de «Probar en vivo» (DODRT-C6): cierra
  assert.doesNotMatch(r.stderr, /DODRT-C6/, r.stderr);
  assert.equal(r.status, 0, `Mejora cierra «Preparar el pull request»: ${r.stderr}`);
  // un modo sin revisores ni «Hallazgos»: no pide findings.json, y cierra
  const G = entorno();
  elegir({ casa: G.casa, dir: G.dir, nombre: 'Con historia sin revisores', tree: perfil() });
  commitearRegistro(G);
  assert.equal(G.arrancar('s-t7c').status, 0);
  assert.ok(!G.leer('s-t7c').workMode.pasos.includes('findings'));
  listaParaPreparar(G, 's-t7c', { sinHallazgos: true });
  const rg = G.correr('marker.js', ['complete-step', 'prepare-commit'], 's-t7c');
  assert.doesNotMatch(rg.stderr, /findings\.json/, rg.stderr);
  assert.equal(rg.status, 0, `sin «Hallazgos» cierra sin findings.json: ${rg.stderr}`);
  // lo cambiado después de las pruebas: el cierre de «Preparar» vuelve a medir el núcleo y trae a los revisores
  const K = entorno();
  elegir({ casa: K.casa, dir: K.dir, nombre: 'Con historia sin revisores', tree: perfil() });
  commitearRegistro(K);
  assert.equal(K.arrancar('s-t7k').status, 0);
  listaParaPreparar(K, 's-t7k', { sinHallazgos: true });
  fs.mkdirSync(path.join(K.dir, 'database', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(K.dir, 'database', 'migrations', '0099.sql'), 'ALTER TABLE t DROP COLUMN email;\n');
  fs.writeFileSync(path.join(K.dir, 'src', 'repo.zig'), 'const x = 1;\n');
  const rk = K.correr('marker.js', ['complete-step', 'prepare-commit'], 's-t7k');
  assert.notEqual(rk.status, 0, `con un cambio de datos después de las pruebas, no cierra: ${rk.stderr}`);
  assert.match(rk.stderr, /Revisores|reviewers/, rk.stderr);
  assert.ok(K.log('gates.log').some((l) => l.name === 'mode-core-added' && l.step === 'prepare-commit'), 'el renglón del núcleo, al cerrar «Preparar»');
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(F.arrancar('s-t7b').status, 0);
  listaParaPreparar(F, 's-t7b');
  const rf = F.correr('marker.js', ['complete-step', 'prepare-commit'], 's-t7b');
  assert.notEqual(rf.status, 0, 'Funcionalidad nueva frena como hoy');
  assert.match(rf.stderr, FRENOS_DE_BANDERA);
});

test('T14 Nucleo_SumaRevisores @story-9.7 @ac-13', () => {
  const senales = [
    { id: 'filtro-por-usuario', strength: 'strong', files: ['**/*.cs'], pattern: 'UserId\\s*==', says: 'un filtro por usuario' },
    { id: 'migracion-destructiva', strength: 'strong', files: ['**/*.sql'], pattern: 'DROP\\s+COLUMN', says: 'borra una columna' },
  ];
  const caso = (archivo, texto, { commitear = true } = {}) => {
    const R = repoDePrueba();
    const base = git(R.dir, 'rev-parse', 'HEAD');
    fs.mkdirSync(path.dirname(path.join(R.dir, archivo)), { recursive: true });
    fs.writeFileSync(path.join(R.dir, archivo), texto);
    if (commitear) { git(R.dir, 'add', '.'); git(R.dir, 'commit', '-q', '-m', 'cambio'); }
    return { ...R, base };
  };
  const datos = caso('src/permisos/RolUsuario.cs', 'var q = items.Where(x => x.UserId == actual);\n');
  const borra = caso('database/migrations/0042.sql', 'ALTER TABLE t DROP COLUMN email;\n');
  const nada = caso('README.md', 'hola de nuevo\n');
  const sinCommit = caso('database/migrations/0043.sql', 'ALTER TABLE t DROP COLUMN nombre;\n', { commitear: false });
  for (const [c, espera] of [[datos, 'filtro-por-usuario'], [borra, 'migracion-destructiva'], [sinCommit, 'migracion-destructiva']]) {
    const r = RM.buscarEnCorrida({ repo: c.dir, base: c.base, hermanos: [] }, senales);
    assert.ok(r.hallazgos.some((h) => h.id === espera), `${espera} en ${c.dir}: ${JSON.stringify(r)}`);
  }
  assert.equal(RM.buscarEnCorrida({ repo: nada.dir, base: nada.base, hermanos: [] }, senales).hallazgos.filter((h) => h.strength === 'strong').length, 0);
  // el código en un repo hermano (la historia en otro repo): lo mira contra su base con main
  const hermano = caso('database/migrations/0044.sql', 'ALTER TABLE t DROP COLUMN x;\n');
  const historias = repoDePrueba();
  const rh = RM.buscarEnCorrida({ repo: historias.dir, base: git(historias.dir, 'rev-parse', 'HEAD'), hermanos: [hermano.dir] }, senales);
  assert.ok(rh.hallazgos.some((h) => h.id === 'migracion-destructiva' && fs.realpathSync(h.repo) === fs.realpathSync(hermano.dir)), JSON.stringify(rh));
  // con hallazgos y un modo sin revisores, vuelven `reviewers` y `findings`, con su renglón
  const renglones = [];
  const m = marcador({ copia: MODOS_ORG['con-historia-sin-revisores'], hechos: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'], extra: { repoPath: borra.dir, batch: null } });
  assert.ok(!m.workMode.pasos.includes('reviewers'));
  const sumado = RM.addCore(m, RM.buscarEnCorrida({ repo: borra.dir, base: borra.base, hermanos: [] }, senales).hallazgos, { log: (l) => renglones.push(l), step: 'run-tests' });
  assert.ok(sumado.stepsPending.includes('reviewers') && sumado.stepsPending.includes('findings'));
  assert.ok(sumado.workMode.pasos.includes('reviewers'), 'el cierre de prepare-commit los exige');
  const l = renglones.find((x) => x.name === 'mode-core-added');
  assert.ok(l && l.repo && l.rama && l.motivo === 'migracion-destructiva' && l.archivo === 'database/migrations/0042.sql' && l.step === 'run-tests', JSON.stringify(renglones));
  // sin hallazgos, nada
  assert.deepEqual(RM.addCore(marcador({ copia: MODOS_ORG['con-historia-sin-revisores'] }), [], {}).stepsPending, marcador({ copia: MODOS_ORG['con-historia-sin-revisores'] }).stepsPending);
  // los repos hermanos que no se pueden leer: no medido, y vuelven los revisores aunque el repo propio no tenga hallazgos
  const CR = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const hechosHastaPruebas = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'];
  const sinRevisores = () => marcador({ copia: MODOS_ORG['con-historia-sin-revisores'], hechos: hechosHastaPruebas, extra: { repoPath: nada.dir, baseSha: nada.base, batch: null } });
  // las señales de la prueba y sin hermanos: el resultado no depende de los paquetes instalados en la casa que corre
  const SSN = require(path.join(SCRIPTS, 'lib', 'source-signals.js'));
  const nucleoCon = ({ cargar = () => ({ senales }), roots = () => [], buscar = null, log = () => {} } = {}) => {
    const de = { cargar: SSN.cargar, roots: CR.companionRoots, buscar: SSN.buscarEnCorrida };
    SSN.cargar = cargar;
    CR.companionRoots = roots;
    if (buscar) SSN.buscarEnCorrida = buscar;
    try { return RM.nucleo(sinRevisores(), { log, step: 'run-tests' }); } finally { SSN.cargar = de.cargar; CR.companionRoots = de.roots; SSN.buscarEnCorrida = de.buscar; }
  };
  const deControl = nucleoCon();
  assert.ok(!deControl.stepsPending.includes('reviewers'), 'con los hermanos leídos y sin hallazgos, no suma');
  const renglonesH = [];
  const conFalla = nucleoCon({ roots: () => { throw new Error('sin permiso'); }, log: (x) => renglonesH.push(x) });
  assert.ok(conFalla.stepsPending.includes('reviewers') && conFalla.stepsPending.includes('findings'), JSON.stringify(conFalla.stepsPending));
  assert.ok(renglonesH.some((x) => x.name === 'mode-core-added' && x.motivo === 'no-medido' && /no pude leer los repos hermanos: sin permiso/.test(x.archivo)), JSON.stringify(renglonesH));
  // las señales que no se cargan, y las fallas de la búsqueda: también no medido
  const conSustituto = (nombre, sustituto) => {
    const renglonesS = [];
    const m2 = nucleoCon({ ...(nombre === 'cargar' ? { cargar: sustituto } : { buscar: sustituto }), log: (x) => renglonesS.push(x) });
    return { m2, renglonesS };
  };
  for (const [nombre, sustituto, espera] of [
    ['cargar', () => { throw new Error('paquete roto'); }, /las señales no se pudieron cargar: paquete roto/],
    ['buscarEnCorrida', () => ({ hallazgos: [], fallas: ['(git diff falló en el repo)'] }), /git diff falló en el repo/],
  ]) {
    const { m2, renglonesS } = conSustituto(nombre, sustituto);
    assert.ok(m2.stepsPending.includes('reviewers') && m2.stepsPending.includes('findings'), `${nombre}: ${JSON.stringify(m2.stepsPending)}`);
    assert.ok(renglonesS.some((x) => x.name === 'mode-core-added' && x.motivo === 'no-medido' && espera.test(x.archivo)), `${nombre}: ${JSON.stringify(renglonesS)}`);
  }
  // cada repo se mide con sus propias señales, como el camino corto: las del repo de la corrida no tapan las del hermano
  const conHermano = repoDePrueba();
  const cargarDeVerdad = SSN.cargar;
  const buscarDeVerdad = SSN.buscarEnCorrida;
  const rootsDeVerdad2 = CR.companionRoots;
  let porRepo = null;
  SSN.cargar = ({ repo }) => ({ senales: [{ id: `de-${path.basename(repo)}`, strength: 'strong', files: ['**/*'], pattern: 'x', says: 'x' }] });
  SSN.buscarEnCorrida = (o, senalesDe) => { porRepo = { o, senalesDe }; return { hallazgos: [], fallas: [] }; };
  CR.companionRoots = () => [conHermano.dir];
  try { RM.nucleo(sinRevisores(), { log: () => {}, step: 'run-tests' }); } finally { SSN.cargar = cargarDeVerdad; SSN.buscarEnCorrida = buscarDeVerdad; CR.companionRoots = rootsDeVerdad2; }
  assert.equal(typeof porRepo.senalesDe, 'function', 'las señales van por repo');
  SSN.cargar = ({ repo }) => ({ senales: [{ id: `de-${path.basename(repo)}` }] });
  try {
    assert.equal(porRepo.senalesDe(nada.dir)[0].id, `de-${path.basename(nada.dir)}`);
    assert.equal(porRepo.senalesDe(conHermano.dir)[0].id, `de-${path.basename(conHermano.dir)}`);
  } finally { SSN.cargar = cargarDeVerdad; }
  // una carpeta sin seguimiento (un repo anidado, un enlace a una carpeta) no es una falla: se dice y no se lee
  const anidado = caso('README.md', 'otra vez\n');
  const adentro = path.join(anidado.dir, 'vendor', 'otro');
  fs.mkdirSync(adentro, { recursive: true });
  git(adentro, 'init', '-q');
  fs.writeFileSync(path.join(adentro, 'a.js'), 'x\n');
  fs.symlinkSync(path.join(anidado.dir, 'src'), path.join(anidado.dir, 'enlace'));
  const rc = RM.buscarEnCorrida({ repo: anidado.dir, base: anidado.base, hermanos: [] }, senales);
  assert.deepEqual(rc.fallas, [], JSON.stringify(rc));
  assert.ok(rc.avisos.some((a) => /vendor\/otro\/ .*es una carpeta/.test(a)) && rc.avisos.some((a) => /enlace .*es una carpeta/.test(a)), JSON.stringify(rc.avisos));
  // la corrida arrancada en una carpeta de adentro del repo: se mide desde la raíz, y la señal aparece
  const r2 = RM.buscarEnCorrida({ repo: path.join(borra.dir, 'database'), base: borra.base, hermanos: [] }, senales);
  assert.ok(r2.hallazgos.some((h) => h.id === 'migracion-destructiva'), JSON.stringify(r2));
  // un binario (un .sql en UTF-16) que cubre una señal fuerte: no medido, y vuelven los revisores
  const utf16 = caso('database/migrations/0045.sql', Buffer.from('﻿ALTER TABLE t DROP COLUMN email;\n', 'utf16le'));
  const rb = RM.buscarEnCorrida({ repo: utf16.dir, base: utf16.base, hermanos: [] }, senales);
  assert.ok(rb.fallas.some((f) => /0045\.sql .*es binario y lo cubre una señal fuerte/.test(f)), JSON.stringify(rb));
  // un archivo movido de una carpeta de pruebas al código se mira entero: no lo tapa el renombre
  const movido = caso('tests/0046.sql', 'ALTER TABLE t DROP COLUMN x;\n');
  const antesDeMover = git(movido.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(movido.dir, 'database'), { recursive: true });
  git(movido.dir, 'mv', 'tests/0046.sql', 'database/0046.sql');
  git(movido.dir, 'commit', '-q', '-m', 'mover');
  const rm2 = RM.buscarEnCorrida({ repo: movido.dir, base: antesDeMover, hermanos: [] }, senales);
  assert.ok(rm2.hallazgos.some((h) => h.id === 'migracion-destructiva' && h.file === 'database/0046.sql'), JSON.stringify(rm2));
  // `buscar` del camino corto no cambia: su cuerpo por repo es el mismo (sus pruebas de siempre lo cubren)
  const SS = require(path.join(SCRIPTS, 'lib', 'source-signals.js'));
  assert.equal(typeof SS.buscar, 'function');
  assert.equal(SS.buscar.length, 2);
});

test('Constancia_LaHistoriaEnUnRepoQueSePublica_SaleSinNombre_YSigueValiendo', () => {
  // la historia en un repo que se publica; el código y el registro, en uno que no
  const E = entorno();
  fs.mkdirSync(path.join(E.dir, 'scripts', 'setup'), { recursive: true });
  fs.writeFileSync(path.join(E.dir, 'scripts', 'setup', 'public-remotes.json'), '{"remotes":[]}\n');
  git(E.dir, 'add', '.');
  git(E.dir, 'commit', '-q', '-m', 'la copia publicada');
  const codigo = repoDePrueba();
  const reg = elegir({ casa: E.casa, dir: codigo.dir, nombre: 'Mejora' });
  assert.ok(reg.eligio && reg.sesion, 'el registro del código lleva el nombre');
  const r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', codigo.dir, '--brief', '--no-autonomous'], 's-pub');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const { file } = RM.stampPath({ storyPath: E.story, tanda: null });
  const texto = fs.readFileSync(file, 'utf8');
  const copia = JSON.parse(texto).registro;
  assert.deepEqual([copia.eligio, copia.sesion, copia.nota, copia.como], [null, null, null, 'click']);
  assert.ok(!texto.includes(reg.eligio) && !texto.includes(reg.sesion), texto);
  // las dos copias siguen siendo de la misma elección, y la constancia vale
  assert.deepEqual([copia.en, copia.huella_modo, copia.cuadro.aprobacion], [reg.en, reg.huella_modo, reg.cuadro.aprobacion]);
  assert.equal(RM.stampedSteps({ storyPath: E.story, tanda: null }).ok, true);
  assert.equal(RM.checkStamp(E.leer('s-pub')), null);
  // ponerla al día no la cambia
  RM.stampAdded(E.leer('s-pub'));
  assert.equal(fs.readFileSync(file, 'utf8'), texto);
});

test('T33 Constancia_CierreDespuesDelMerge @story-9.7 @ac-7 @ac-32', () => {
  // la historia en un repo y el código (y el registro) en otro
  const E = entorno();
  const codigo = repoDePrueba();
  elegir({ casa: E.casa, dir: codigo.dir, nombre: 'Mejora' });
  let r = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', codigo.dir, '--brief', '--no-autonomous'], 's-t33');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const lugar = RM.stampPath({ storyPath: E.story, tanda: null });
  assert.equal(fs.realpathSync(lugar.repo), fs.realpathSync(E.dir), 'la constancia va en el repo de la historia');
  assert.ok(fs.existsSync(lugar.file), 'el arranque deja la constancia');
  assert.equal(RM.checkStamp(E.leer('s-t33')), null, 'el cierre de prepare-commit la encuentra al día');
  // se fusiona a main y se cierra sin marcador, en otra sesión
  git(E.dir, 'add', '.');
  git(E.dir, 'commit', '-q', '-m', 'la historia con su constancia');
  git(E.dir, 'checkout', '-q', 'main');
  git(E.dir, 'merge', '-q', '--no-ff', '-m', 'merge', E.rama);
  fs.rmSync(E.activo('s-t33'), { force: true });
  assert.equal(RM.liveCheckOff({ storyPath: E.story, marker: null }), true);
  r = E.correr('marker.js', ['update-story-status', E.story, 'done'], 's-t33-cierre');
  assert.equal(r.status, 0, `Mejora pasa a done sin matriz: ${r.stderr}`);
  // el humo de staging frena igual: el atajo va después de ese freno
  const src = fs.readFileSync(path.join(SCRIPTS, 'lib', 'marker-steps.js'), 'utf8');
  const cuerpo = src.slice(src.indexOf('function frenarDoneSinMatriz'));
  assert.ok(cuerpo.indexOf('faltaStaging.length') < cuerpo.indexOf('liveCheckOff'), 'el humo de staging se mira antes que la constancia');
  // Funcionalidad nueva: frena como hoy
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(F.arrancar('s-t33b').status, 0);
  fs.rmSync(F.activo('s-t33b'), { force: true });
  assert.equal(RM.liveCheckOff({ storyPath: F.story, marker: null }), false);
  r = F.correr('marker.js', ['update-story-status', F.story, 'done'], 's-t33b-cierre');
  assert.notEqual(r.status, 0, 'con «Probar en vivo» frena');
  // escrita a mano: el freno la niega (Edit/Write y la consola)
  const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  assert.equal(gate.computeStoryGate({ filePath: lugar.file, repoRoot: E.dir, repoHasStories: true, repoHasTycon: true, marker: null, adhoc: null, isHarness: false }).action, 'block');
  const BG = require(path.join(SCRIPTS, 'lib', 'bash-gate-commands.js'));
  for (const cmd of [`cat > ${lugar.file}`, `cp /tmp/x.json ${lugar.file}`]) assert.ok(BG.eleccionesDeModoTocadas(cmd, E.dir, path.join(E.casa, '.tycon', 'state')), `la consola no la escribe: ${cmd}`);
  // alteradas: no valen
  const buena = JSON.parse(fs.readFileSync(lugar.file, 'utf8'));
  const probar = (cambiada) => { fs.writeFileSync(lugar.file, JSON.stringify(cambiada)); return RM.stampedSteps({ storyPath: E.story, tanda: null }); };
  assert.equal(probar({ ...buena, pasos: ONCE.filter((id) => id !== 'live-check') }).ok, false, 'pasos cambiados');
  assert.equal(probar({ ...buena, registro: { ...buena.registro, cambio: 'wt/otra' } }).ok, false, 'registro de otra rama');
  assert.equal(probar({ ...buena, registro: { ...buena.registro, huella_modo: 'x' } }).ok, false, 'registro alterado');
  const { registro: _r, ...sinRegistro } = buena;
  assert.equal(probar(sinRegistro).ok, false, 'sin registro');
  // con una alterada, el paso a `done` frena y queda el renglón `mode-stamp-rejected`
  const rechazadas = [];
  assert.equal(RM.liveCheckOff({ storyPath: E.story, marker: null, log: (x) => rechazadas.push(x) }), false);
  assert.ok(rechazadas.some((x) => x.name === 'mode-stamp-rejected' && x.tanda === null && x.motivo), JSON.stringify(rechazadas));
  fs.writeFileSync(lugar.file, JSON.stringify(buena));
  assert.equal(RM.stampedSteps({ storyPath: E.story, tanda: null }).ok, true);
  // la historia reabierta y corrida sin modo: el arranque la borra; repuesta, el cierre de prepare-commit frena
  const G = entorno();
  const reg = elegir({ casa: G.casa, dir: G.dir, nombre: 'Mejora' });
  assert.equal(G.arrancar('s-t33c').status, 0);
  const lugarG = RM.stampPath({ storyPath: G.story, tanda: null });
  const guardada = fs.readFileSync(lugarG.file, 'utf8');
  for (const f of fs.readdirSync(path.join(G.dir, '.tycon', 'work-mode-choices')).filter((x) => x.endsWith('.json'))) fs.rmSync(path.join(G.dir, '.tycon', 'work-mode-choices', f));
  assert.ok(reg);
  fs.rmSync(G.activo('s-t33c'), { force: true });
  // la historia quedó in-progress sin corrida: se reabre como la reabre una persona, y arranca otra corrida
  fs.writeFileSync(G.story, fs.readFileSync(G.story, 'utf8').replace(/^status: in-progress$/m, 'status: ready-for-dev'));
  let otra = G.arrancar('s-t33d');
  if (WMC.liveIn(G.dir)) {
    // con la llave prendida, el arranque sin registro pide el modo: la persona contesta otro que el de la constancia vieja
    const q = JSON.parse(otra.stdout).pauses.find((x) => x.id === 'modo-sin-elegir').cuadro.questions[0].question;
    clickear(G.casa, 's-t33d', q, 'Funcionalidad nueva', Date.now());
    otra = G.arrancar('s-t33d');
    assert.equal(otra.status, 0, otra.stderr + otra.stdout);
    assert.notEqual(fs.existsSync(lugarG.file) && fs.readFileSync(lugarG.file, 'utf8'), guardada, 'el arranque no deja la constancia vieja');
  } else {
    assert.equal(otra.status, 0, otra.stderr + otra.stdout);
    assert.equal(fs.existsSync(lugarG.file), false, 'sin modo, el arranque la borra');
  }
  fs.mkdirSync(path.dirname(lugarG.file), { recursive: true });
  fs.writeFileSync(lugarG.file, guardada);
  assert.match(RM.checkStamp(G.leer('s-t33d')) || '', /constancia del modo/, 'repuesta, el cierre frena');
  // un bloque pipelines en forma de mapa: lee sus tandas
  const H = entorno();
  fs.writeFileSync(H.story, fs.readFileSync(H.story, 'utf8').replace('files_to_modify:', 'pipelines:\n  a:\n    status: pending\n  b:\n    status: pending\nfiles_to_modify:'));
  assert.deepEqual(RM.tandasDe(H.story), ['a', 'b']);
  // «sin tandas» no es «no pude leer»: la historia que no se lee cuenta como con «Probar en vivo», con su renglón
  assert.deepEqual(RM.leerTandasDe(E.story), { ok: true, tandas: [] });
  // con CRLF y un comentario en `pipelines:`, las tandas se leen igual (no «sin tandas»)
  const crlf = path.join(H.dir, 'specs', 'story-9.9-crlf.md');
  fs.writeFileSync(crlf, ['---', 'story: "9.9"', 'pipelines: # las dos tandas', '  - name: a', '    status: pending', '  - name: b', '    status: pending', '---', '# x', ''].join('\r\n'));
  assert.deepEqual(RM.leerTandasDe(crlf), { ok: true, tandas: ['a', 'b'] });
  const perdida = path.join(H.dir, 'specs', 'story-no-existe.md');
  assert.equal(RM.leerTandasDe(perdida).ok, false);
  assert.deepEqual(RM.tandasDe(perdida), []);
  const rechazos = [];
  assert.equal(RM.liveCheckOff({ storyPath: perdida, marker: null, log: (x) => rechazos.push(x) }), false);
  assert.ok(rechazos.some((x) => x.name === 'mode-stamp-rejected' && /no se pudo leer/.test(x.motivo)), JSON.stringify(rechazos));
  // la corrida viva de una tanda mira también las constancias de las otras tandas
  const T = entorno({ pipelines: ['a', 'b'] });
  elegir({ casa: T.casa, dir: T.dir, nombre: 'Mejora', tanda: 'a' });
  elegir({ casa: T.casa, dir: T.dir, nombre: 'Mejora', tanda: 'b' });
  assert.equal(T.arrancar('s-t33e', ['--batch', 'a']).status, 0);
  const vivaA = T.leer('s-t33e');
  assert.equal(RM.liveCheckOff({ storyPath: T.story, marker: vivaA }), false, 'la tanda b todavía no tiene constancia');
  assert.equal(T.arrancar('s-t33f', ['--batch', 'b']).status, 0);
  assert.equal(RM.liveCheckOff({ storyPath: T.story, marker: vivaA }), true, 'las dos tandas sin «Probar en vivo»');
  assert.equal(RM.liveCheckOff({ storyPath: T.story, marker: { ...vivaA, workMode: { ...vivaA.workMode, pasos: 'start,implement' } } }), false, 'pasos que no son una lista');
  const V = entorno({ pipelines: ['a', 'b'] });
  elegir({ casa: V.casa, dir: V.dir, nombre: 'Mejora', tanda: 'a' });
  elegir({ casa: V.casa, dir: V.dir, nombre: 'Funcionalidad nueva', tanda: 'b' });
  assert.equal(V.arrancar('s-t33g', ['--batch', 'a']).status, 0);
  assert.equal(V.arrancar('s-t33h', ['--batch', 'b']).status, 0);
  assert.equal(RM.liveCheckOff({ storyPath: V.story, marker: V.leer('s-t33g') }), false, 'la tanda b tiene «Probar en vivo»');
});

test('T21 RunMode_CopiaDeOtraVersion_SeCompletaOSeIgnora @story-9.10 @ac-21', () => {
  const de = (copia) => ({ copia, modo: copia.id, nombre: copia.name, huella_modo: sha(JSON.stringify(copia)), tanda: null });
  const corrida = (copia) => {
    const anotado = [];
    const { huella_modo: _h, ...wm } = RM.workModeOf(de(copia), { log: (x) => anotado.push(x) });
    return { wm, anotado: anotado.filter((x) => x.name === 'mode-copy-completed') };
  };
  const entera = corrida(fabrica('new-feature'));
  assert.deepEqual(entera.anotado, []);
  // una copia de antes de una casilla y de un paso: la corrida los hace, como en el modo de fábrica, y lo anota
  const vieja = fabrica('new-feature');
  delete vieja.steps['live-check'];
  delete vieja.steps['run-tests'].checks.mutation;
  const conVieja = corrida(vieja);
  assert.deepEqual(conVieja.wm, entera.wm);
  assert.deepEqual(conVieja.anotado.map((x) => x.rutas), [['steps.run-tests.checks.mutation', 'steps.live-check']]);
  // una más nueva: lo que esta versión no conoce no entra en la corrida
  const futura = fabrica('new-feature');
  futura.steps['paso-futuro'] = { on: true };
  futura.steps['run-tests'].checks.casilla_futura = true;
  assert.deepEqual(corrida(futura), entera);
  // tampoco sus acciones: «Hallazgos» es un paso de la corrida que los modos no tienen, y correrían al cerrarlo
  futura.steps.findings = { actions: { before: [{ action: 'pk/marca', stop_on_fail: true }], after: [] } };
  assert.deepEqual(corrida(futura), entera);
  futura.steps.implement.actions.after = [{ action: 'pk/marca' }];
  assert.deepEqual(Object.keys(corrida(futura).wm.acciones), ['implement.after'], 'las de un paso que conoce siguen');
});

test('T21 Constancia_DeOtraVersion_Vale @story-9.10 @ac-21', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const r = E.arrancar('s-t21');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const { file } = RM.stampPath({ storyPath: E.story, tanda: null });
  const buena = JSON.parse(fs.readFileSync(file, 'utf8'));
  const leer = (c) => { fs.writeFileSync(file, JSON.stringify(c)); return RM.stampedSteps({ storyPath: E.story, tanda: null }); };
  const pasos = leer(buena).pasos;
  // la que deja una versión con un paso más: el que no conoce no cuenta
  const futura = leer({ ...buena, pasos: [...buena.pasos, 'paso-futuro'] });
  assert.deepEqual([futura.ok, futura.pasos], [true, pasos], futura.motivo);
  // los pasos que conoce tienen que ser los del modo
  assert.equal(leer({ ...buena, pasos: buena.pasos.filter((id) => id !== 'reviewers') }).ok, false);
  assert.equal(leer({ ...buena, pasos: [...buena.pasos, 'live-check'] }).ok, false);
  assert.equal(leer({ ...buena, pasos: 'start' }).ok, false);
});

test('T21 Constancia_ConUnaCopiaVieja_Vale @story-9.10 @ac-21', () => {
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  const r = E.arrancar('s-t21b');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const { file } = RM.stampPath({ storyPath: E.story, tanda: null });
  const buena = JSON.parse(fs.readFileSync(file, 'utf8'));
  // el registro que escribió una versión sin «Probar en vivo», con su huella y su cuadro al día
  const { cuadro, ...linea } = buena.registro;
  delete linea.copia.steps['live-check'];
  linea.huella_modo = sha(SRA.canonico(linea.copia));
  const registro = SRA.conCuadro(linea, { aprobacion: cuadro.aprobacion, firma: cuadro.firma, via: cuadro.via, aprobada_en: cuadro.aprobada_en });
  const leer = (pasos) => { fs.writeFileSync(file, JSON.stringify({ ...buena, huella_modo: linea.huella_modo, pasos, registro })); return RM.stampedSteps({ storyPath: E.story, tanda: null }); };
  // la corrida de esta versión hizo el paso; la de la versión vieja no lo tenía
  const deAhora = leer(buena.pasos);
  assert.deepEqual([deAhora.ok, deAhora.checks.criteria_matrix], [true, true], deAhora.motivo);
  const deAntes = leer(buena.pasos.filter((id) => id !== 'live-check'));
  assert.deepEqual([deAntes.ok, deAntes.checks.criteria_matrix], [true, false], deAntes.motivo);
  assert.equal(leer(buena.pasos.filter((id) => id !== 'reviewers')).ok, false);
  // a la copia vieja también le puede faltar una casilla de un paso que la corrida sí hizo: vale completa, no apagada
  const otra = JSON.parse(JSON.stringify(linea));
  delete otra.copia.steps['run-tests'].checks.mutation;
  otra.huella_modo = sha(SRA.canonico(otra.copia));
  const sinCasilla = SRA.conCuadro(otra, { aprobacion: cuadro.aprobacion, firma: cuadro.firma, via: cuadro.via, aprobada_en: cuadro.aprobada_en });
  fs.writeFileSync(file, JSON.stringify({ ...buena, huella_modo: otra.huella_modo, pasos: buena.pasos.filter((id) => id !== 'live-check'), registro: sinCasilla }));
  const conDosFaltas = RM.stampedSteps({ storyPath: E.story, tanda: null });
  assert.deepEqual([conDosFaltas.ok, conDosFaltas.checks.mutation, conDosFaltas.checks.criteria_matrix], [true, true, false], conDosFaltas.motivo);
  // y la que deja esta versión con ese registro en la rama trae el paso, con el registro tal como se escribió
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  const [nombre] = fs.readdirSync(carpeta).filter((x) => x.endsWith('.json'));
  fs.writeFileSync(path.join(carpeta, nombre), JSON.stringify(registro));
  const anotado = [];
  RM.sync(E.leer('s-t21b'), { casa: E.casa, log: (x) => anotado.push(x) });
  const sellada = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(sellada.pasos, buena.pasos);
  assert.deepEqual(sellada.registro, registro);
  assert.deepEqual(anotado.filter((x) => x.name === 'mode-copy-completed').map((x) => x.rutas), [['steps.live-check']]);
  // quien lee el modo por su registro (el reparto de los lanzamientos, el aviso del plan salteado) ve el paso
  const leido = RM.modeOf({ repo: E.dir, casa: E.casa, log: () => {} });
  assert.equal(leido.copia.steps['live-check'].on, true);
  assert.equal(leido.huella_modo, registro.huella_modo);
});

test('T21 RunMode_AccionesDeUnPasoDesconocido_NoCorren @story-9.10 @ac-21', () => {
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const EA = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'extra-actions.js'));
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  const r = E.arrancar('s-t21c');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  // otra versión deja acciones en «Hallazgos», que acá es un paso de la corrida y no de los modos
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  const [nombre] = fs.readdirSync(carpeta).filter((x) => x.endsWith('.json'));
  const { cuadro, ...linea } = JSON.parse(fs.readFileSync(path.join(carpeta, nombre), 'utf8'));
  linea.copia.steps.findings = { actions: { before: [{ action: 'pk/marca', stop_on_fail: true }], after: [] } };
  linea.huella_modo = sha(SRA.canonico(linea.copia));
  fs.writeFileSync(path.join(carpeta, nombre), JSON.stringify(SRA.conCuadro(linea, { aprobacion: cuadro.aprobacion, firma: cuadro.firma, via: cuadro.via, aprobada_en: cuadro.aprobada_en })));
  const anotado = [];
  const { marker } = RM.sync(E.leer('s-t21c'), { casa: E.casa, log: (x) => anotado.push(x) });
  assert.equal(marker.workMode.huella_modo, linea.huella_modo, 'la corrida leyó ese registro');
  assert.ok(marker.workMode.pasos.includes('findings'), 'y pasa por «Hallazgos»');
  assert.deepEqual(anotado.filter((x) => x.name === 'mode-copy-ignored').map((x) => x.rutas), [['steps.findings']]);
  assert.deepEqual(EA.forMarker({ marker, paso: 'findings', momento: 'before', log: () => {} }), { resultados: [], frenada: null });
  assert.equal(EA.pendingStop({ marker, paso: 'findings', momento: 'before' }), null);
});

test('T21 PipelineStart_RegistroSinUnPaso_QuedaAnotado @story-9.10 @ac-21', () => {
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  // el registro que dejó una versión sin «Probar en vivo»
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  const [nombre] = fs.readdirSync(carpeta).filter((x) => x.endsWith('.json'));
  const { cuadro, ...linea } = JSON.parse(fs.readFileSync(path.join(carpeta, nombre), 'utf8'));
  delete linea.copia.steps['live-check'];
  linea.huella_modo = sha(SRA.canonico(linea.copia));
  fs.writeFileSync(path.join(carpeta, nombre), JSON.stringify(SRA.conCuadro(linea, { aprobacion: cuadro.aprobacion, firma: cuadro.firma, via: cuadro.via, aprobada_en: cuadro.aprobada_en })));
  const r = E.arrancar('s-t21d');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const wm = E.leer('s-t21d').workMode;
  assert.equal(wm.huella_modo, linea.huella_modo, 'la corrida leyó ese registro');
  assert.ok(wm.pasos.includes('live-check'), 'la corrida hace el paso que faltaba');
  const anotado = E.log('gates.log').filter((x) => x.name === 'mode-copy-completed');
  assert.ok(anotado.length, 'queda en gates.log');
  assert.deepEqual(anotado[0].rutas, ['steps.live-check']);
});

test('RunMode_RegistroIlegible_QuedaAnotado', () => {
  const E = entorno();
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, 'x.json'), '{"version":1,"cam');
  const anotado = [];
  const leer = () => RM.modeOf({ repo: E.dir, casa: E.casa, log: (x) => anotado.push(x) });
  assert.equal(leer(), null);
  assert.deepEqual(anotado.map((x) => [x.name, x.error]), [['mode-read-failed', 'no pude leer x.json']]);
  // con un modo elegido vale ése, y no es «sin modo»: lo dice la entrada
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  anotado.length = 0;
  assert.equal(leer().nombre, 'Mejora');
  assert.deepEqual(anotado, []);
});

test('RunMode_CambioDeModo_LaAccionDelPasoApagadoQuedaAnotada', () => {
  const E = entorno();
  const runDir = tmp('rm-corrida-');
  const fila = (action, stop_on_fail = false) => ({ action, stop_on_fail });
  const acciones = { 'live-check.before': [fila('pk/ya'), fila('pk/antes', true)], 'live-check.after': [fila('pk/despues')], 'implement.after': [fila('pk/sigue')] };
  const nueva = marcador({ copia: fabrica('new-feature'), hechos: ['start'], extra: { repoPath: E.dir, runDir } });
  nueva.workMode.acciones = acciones;
  fs.writeFileSync(path.join(runDir, 'extra-actions.json'), JSON.stringify({ version: 1, momentos: { 'live-check.before': { 'pk/ya': { resultado: 'ok' } } } }));
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const pasar = (m) => {
    const anotado = [];
    const { marker } = RM.sync(m, { casa: E.casa, log: (x) => anotado.push(x) });
    return { marker, filas: anotado.filter((x) => x.name === 'extra-action-not-run') };
  };
  const r = pasar(nueva);
  // «Probar en vivo» salió: van las suyas que no corrieron, con el repo y la rama por los que se buscan
  assert.deepEqual(r.filas.map((x) => [x.paso, x.momento, x.accion, x.stop_on_fail]), [['live-check', 'before', 'pk/antes', true], ['live-check', 'after', 'pk/despues', false]]);
  assert.deepEqual([r.filas[0].repo, r.filas[0].rama, r.filas[0].motivo], [E.dir, E.rama, 'no corrió: el modo cambió y ese paso quedó apagado']);
  assert.deepEqual(pasar(r.marker).filas, [], 'una sola vez');
  // un paso ya hecho corrió las suyas
  const hecha = { ...nueva, stepsCompleted: ['start', 'live-check'], stepsPending: nueva.stepsPending.filter((id) => id !== 'live-check') };
  assert.deepEqual(pasar(hecha).filas, []);
  // sin poder leer los resultados no se dice que no corrió
  fs.writeFileSync(path.join(runDir, 'extra-actions.json'), '{"momen');
  assert.match(pasar(nueva).filas[0].motivo, /^no sé si corrió/);
  // el pedido lo dice con el motivo, aunque el modo nuevo no tenga acciones
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.casa);
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'gates.log'), r.filas.map((x) => `${JSON.stringify(x)}\n`).join(''));
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  assert.ok(lines.includes('Acciones extra sin correr: pk/antes (antes de Probar en vivo): el modo cambió y ese paso quedó apagado'), lines.join('\n'));
});

/** Un registro que no eligió nadie, como llega por git: el predeterminado, con los cambios de `pasos` en sus pasos. */
function llegaSolo(E, pasos, ahora = AHORA) {
  const destino = path.join(E.dir, '.tycon', 'work-mode-choices');
  const r = WMC.recordProcess({ repo: repoDePrueba().dir, cambio: E.rama, destino: tmp('rm-llega-'), casa: E.casa, tree: perfil(), ahora, fase: 'freno' });
  assert.equal(r.ok, true, r.motivo);
  const reg = JSON.parse(fs.readFileSync(r.archivo, 'utf8'));
  for (const [id, on] of Object.entries(pasos)) reg.copia.steps[id].on = on;
  reg.huella_modo = sha(require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js')).canonico(reg.copia));
  fs.mkdirSync(destino, { recursive: true });
  const archivo = path.join(destino, `llega-${sha(JSON.stringify(reg)).slice(0, 8)}.json`);
  fs.writeFileSync(archivo, JSON.stringify(reg));
  return { reg, archivo };
}

test('RunMode_LlegaSoloUnModoMasLiviano_LaCorridaSigueConElSuyo', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(E.arrancar('s-solo').status, 0);
  const suyo = E.leer('s-solo').workMode;
  llegaSolo(E, { reviewers: false, 'live-check': false });
  // al pedir el paso que sigue y al cerrar uno
  E.siguiente('s-solo');
  assert.deepEqual(E.leer('s-solo').workMode, suyo);
  E.escribir('s-solo', { ...E.leer('s-solo'), stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'] });
  E.correr('marker.js', ['complete-step', 'implement'], 's-solo');
  assert.deepEqual(E.leer('s-solo').workMode, suyo);
  assert.ok(S.isPending(E.leer('s-solo'), 'reviewers'));
  const anotado = E.log('gates.log');
  assert.ok(anotado.some((l) => l.name === 'mode-kept' && l.modo === 'new-feature'), 'queda anotado');
  assert.ok(!anotado.some((l) => l.name === 'mode-changed'));
  // los lanzamientos usan la copia de su modo, y el pedido lo dice junto al modo con que corrió
  assert.equal(RM.modeOf({ repo: E.dir, casa: E.casa, log: () => {} }).huella_modo, suyo.huella_modo);
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  assert.match(lines[0], /^Modo de trabajo: Funcionalidad nueva · eligió /);
  assert.ok(lines.includes('Registro del modo que no cuenta: «Funcionalidad nueva» no lo eligió una persona, y pide menos que el modo del cambio'), lines.join('\n'));
});

test('RunMode_ModoMasLiviano_ElegidoPorUnaPersona_Vale', () => {
  const E = entorno();
  const { reg } = llegaSolo(E, {}, AHORA - 55 * 60000);
  const de = (m) => RM.sync(m, { casa: E.casa, log: () => {} }).marker;
  const corrida = de(marcador({ hechos: ['start'], extra: { repoPath: E.dir } }));
  assert.equal(corrida.workMode.huella_modo, reg.huella_modo);
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  assert.equal(de(corrida).workMode.id, 'improvement');
  assert.ok(!WMC.prLine({ repo: E.dir, casa: E.casa }).lines.some((l) => /no cuenta/.test(l)));
});

test('RunMode_ModoMasExigente_LoElijaAlguienONo_Vale', () => {
  for (const solo of [true, false]) {
    const E = entorno();
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
    const de = (m) => RM.sync(m, { casa: E.casa, log: () => {} }).marker;
    const corrida = de(marcador({ hechos: ['start'], extra: { repoPath: E.dir } }));
    assert.equal(corrida.workMode.id, 'improvement');
    if (solo) llegaSolo(E, {}); else elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
    assert.equal(de(corrida).workMode.id, 'new-feature', `solo: ${solo}`);
  }
});

/** El registro del arreglo que abre la coordinadora por delegación en `dir`, con su firma en la máquina de `E`. */
function delegar(E, dir) {
  const ts = new Date(AHORA - 1000).toISOString();
  const f = require(path.join(RAIZ, 'scripts', 'lib', 'signature-log.js')).appendSignature({ signature: 'adhoc-lane', via: 'delegation', orderedBy: 'coord-1', target: 'ses-noche', reason: 'x', home: E.casa, now: AHORA - 1000, huella: () => ({ huella: 'm' }),
    gatesLine: { ts, name: 'adhoc-lane-signed', status: 'ok', via: 'delegacion', sesion: 'coord-1', destino: 'ses-noche', resumen: 'x' } });
  assert.equal(f.ok, true, f.error);
  const r = WMC.atEntry({ live: true, ahora: AHORA, presencia: { causa: 'owner-away' }, casa: E.casa, tree: perfil(), sesion: 'coord-1', sesionDeTrabajo: 'ses-noche', repo: dir, firma: { via: 'delegacion' }, why: 'un arreglo' });
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual([r.registro.modo, r.registro.sin_persona_por], ['small-change', 'delegacion']);
  return r;
}

test('RunMode_ArregloDelegado_NoLeBajaElModoALaHistoriaAbierta', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  assert.equal(E.arrancar('s-deleg').status, 0);
  const suyo = E.leer('s-deleg');
  // se abrió en otra copia de la misma rama, donde era el primero, y llega por git
  const otra = repoDePrueba().dir;
  const { archivo } = delegar(E, otra);
  assert.equal(WMC.read({ repo: otra, casa: E.casa }).vigente.modo, 'small-change', 'para su arreglo vale');
  fs.copyFileSync(archivo, path.join(E.dir, '.tycon', 'work-mode-choices', path.basename(archivo)));
  assert.equal(WMC.read({ repo: E.dir, casa: E.casa }).aceptados.length, 2, 'llegó y su firma está');
  E.siguiente('s-deleg');
  const m = E.leer('s-deleg');
  assert.deepEqual([m.workMode, m.stepsPending], [suyo.workMode, suyo.stepsPending]);
  const { lines } = WMC.prLine({ repo: E.dir, casa: E.casa });
  assert.match(lines[0], /^Modo de trabajo: Funcionalidad nueva · eligió /);
  assert.ok(lines.includes('Registro del modo que no cuenta: «Cambio chico» no lo eligió una persona, y pide menos que el modo del cambio'), lines.join('\n'));
});

test('RunMode_ArregloDelegado_ConUnRegistroIlegible_SeDiceYNoBajaLaCorrida', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const de = (m) => RM.sync(m, { casa: E.casa, log: () => {} }).marker;
  const corrida = de(marcador({ hechos: ['start'], extra: { repoPath: E.dir } }));
  const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
  const suyo = path.join(carpeta, fs.readdirSync(carpeta)[0]);
  const texto = fs.readFileSync(suyo, 'utf8');
  fs.writeFileSync(suyo, '<<<<<<< HEAD');
  const r = delegar(E, E.dir);
  assert.match(r.aviso, /no pude leer .+, del registro del modo/);
  assert.deepEqual(de(corrida).workMode, corrida.workMode, 'la historia abierta sigue con el suyo');
  assert.ok(WMC.prLine({ repo: E.dir, casa: E.casa }).lines.some((l) => l.startsWith('Registro del modo que no cuenta: no pude leer ')));
  // arreglado el archivo, la rama vuelve a tener el que eligió la persona
  fs.writeFileSync(suyo, texto);
  assert.equal(WMC.read({ repo: E.dir, casa: E.casa }).vigente.nombre, 'Mejora');
});

test('RunMode_PasoQueSumoUnaRegla_NoEsOtroModoNiLoHaceMasExigente', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
  const anotado = [];
  const de = (m) => RM.sync(m, { casa: E.casa, log: (l) => anotado.push(l.name) }).marker;
  const RC = require(path.join(SCRIPTS, 'lib', 'rule-check.js'));
  const antes = de(marcador({ hechos: ['start'], extra: { repoPath: E.dir } }));
  const corrida = RC.sumar(antes, { adds: ['adversarial-pass'], hits: [{ regla: 'r', nombre: 'Una regla', archivo: 'src/a.js', por: 'files', adds: ['adversarial-pass'] }] }, { log: () => {} });
  const sumado = corrida.workMode.sumados;
  assert.deepEqual([antes.workMode.pasos.includes('adversarial-pass'), corrida.workMode.pasos.includes('adversarial-pass'), sumado.length], [false, true, 1]);
  // el mismo modo con un paso más no es otro modo
  anotado.length = 0;
  const igual = de(corrida);
  assert.deepEqual([igual.workMode.pasos, igual.workMode.sumados], [corrida.workMode.pasos, sumado]);
  assert.deepEqual(anotado, []);
  // uno sin persona que pide más que «Mejora» vale aunque no traiga ese paso, y el paso sigue
  const { reg } = llegaSolo(E, { 'adversarial-pass': false });
  const nuevo = de(corrida).workMode;
  assert.deepEqual([nuevo.huella_modo, nuevo.pasos.includes('adversarial-pass'), nuevo.sumados], [reg.huella_modo, true, sumado]);
  assert.deepEqual(anotado.filter((n) => /^mode-(changed|kept)$/.test(n)), ['mode-changed']);
});

test('RunMode_RegistroQueNoSePuedeLeerOComparar_SigueConElSuyo', () => {
  const armar = () => {
    const E = entorno();
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora' });
    const anotado = [];
    const de = (m) => RM.sync(m, { casa: E.casa, log: (l) => anotado.push(l) }).marker;
    const carpeta = path.join(E.dir, '.tycon', 'work-mode-choices');
    const viejo = path.join(carpeta, fs.readdirSync(carpeta)[0]);
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
    const corrida = de(marcador({ hechos: ['start'], extra: { repoPath: E.dir, storyPath: E.story } }));
    assert.equal(corrida.workMode.id, 'new-feature');
    const suyo = fs.readdirSync(carpeta).map((f) => path.join(carpeta, f)).find((f) => f !== viejo);
    return { E, de, corrida, viejo, suyo, anotado };
  };
  const sigue = (a, que) => {
    a.anotado.length = 0;
    const { file } = RM.stampPath({ storyPath: a.E.story, tanda: null });
    const constancia = fs.readFileSync(file, 'utf8');
    // con un paso que le sacaron, vuelve: sigue siendo de su modo
    const m = a.de({ ...a.corrida, stepsPending: a.corrida.stepsPending.filter((id) => id !== 'reviewers') });
    assert.deepEqual([m.workMode, m.stepsPending], [a.corrida.workMode, a.corrida.stepsPending], que);
    assert.ok(a.anotado.some((l) => l.name === 'mode-kept'), `${que}: queda anotado`);
    assert.equal(fs.readFileSync(file, 'utf8'), constancia, `${que}: la constancia del modo no se toca`);
  };
  // el suyo cortado: ni vuelve uno anterior, ni queda sin modo
  const a = armar();
  fs.writeFileSync(a.suyo, '<<<<<<< HEAD');
  sigue(a, 'con uno anterior');
  assert.ok(WMC.prLine({ repo: a.E.dir, casa: a.E.casa }).lines.some((l) => l.startsWith('Registro del modo que no cuenta: no pude leer ')));
  fs.rmSync(a.viejo);
  sigue(a, 'sin otro');
  // lo que una persona elige después sí
  elegir({ casa: a.E.casa, dir: a.E.dir, nombre: 'Mejora' });
  assert.equal(a.de(a.corrida).workMode.id, 'improvement');
  // el suyo ya no está y llegó uno que no eligió nadie: no hay con qué compararlo
  const b = armar();
  fs.rmSync(b.suyo);
  sigue(b, 'perdido, con uno anterior');
  fs.rmSync(b.viejo);
  llegaSolo(b.E, { reviewers: false });
  sigue(b, 'sin comparar');
  // el que no se puede leer es uno más nuevo que el suyo: sigue con el suyo, y también queda anotado
  const c = armar();
  fs.writeFileSync(path.join(path.dirname(c.suyo), 'nuevo.json'), '<<<<<<< HEAD');
  sigue(c, 'uno más nuevo');
});

// --- una historia vuelta a abrir: se revisa entera, y conserva su modo y lo que se le sumó -------------------------------

const MIGRACION = 'database/migrations/0099.sql';
const LOS_TRES = ['reviewers', 'findings', 'adversarial-pass'];
/** Guarda `rel` en la rama, como lo hace una persona. */
function guardar(E, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(E.dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(E.dir, rel), texto);
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-q', '-m', rel);
}
const migrar = (E) => guardar(E, MIGRACION, 'ALTER TABLE t DROP COLUMN email;\n');
/** La corrida se suelta y la historia vuelve a su estado inicial. */
function reabrir(E, sid) {
  const c = E.correr('marker.js', ['clear'], sid);
  assert.equal(c.status, 0, c.stderr);
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace(/^status: .*$/m, 'status: ready-for-dev'));
  git(E.dir, 'add', '-A');
  git(E.dir, 'commit', '-q', '--allow-empty', '-m', 'la historia vuelve');
}
/** Abre la corrida y devuelve su marcador y lo que dijo el arranque. */
function abrir(E, sid) {
  const r = E.arrancar(sid);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return { m: E.leer(sid), dijo: r.stdout };
}
/** Una corrida que arranca sin modo: con los modos prendidos, el arranque pide el cuadro. Lo que sigue corre prendido. */
const abrirSinModo = (E, sid) => conModosPrendidos(() => abrir(E, sid), false);
const seguirConModos = (E, sid) => conModosPrendidos(() => E.siguiente(sid));
const cabeza = (E) => git(E.dir, 'rev-parse', 'HEAD');
const archivoDeLaConstancia = (E) => RM.stampPath({ storyPath: E.story, tanda: null }).file;
const constanciaDe = (E) => JSON.parse(fs.readFileSync(archivoDeLaConstancia(E), 'utf8'));
/** Los archivos del diff que reciben los revisores: miden desde la misma base que la regla. */
function loQueVen(E, m) {
  const b = require(path.join(SCRIPTS, 'lib', 'coverage-base.js')).resolver({ repo: E.dir, env: {}, marker: m });
  return git(E.dir, 'diff', '--name-only', b.ref).split('\n').filter(Boolean);
}
/** La corrida después de lo que se le suma al cerrar «Preparar»: las señales y las reglas, como marker-complete-step.js. */
const alPreparar = (m, log = () => {}) => {
  const o = { log };
  return require(path.join(SCRIPTS, 'lib', 'rule-check.js')).alCerrar(RM.nucleo(m, { ...o, step: 'prepare-commit' }), { ...o, paso: 'prepare-commit' });
};
// el pase a fondo es un paso de bandera: va en los del modo, no en los pendientes
const pideLosTres = (m) => LOS_TRES.every((p) => m.workMode.pasos.includes(p)) && ['reviewers', 'findings'].every((p) => m.stepsPending.includes(p));

for (const rama of ['wt/a', 'dev']) {
  // en `dev`, además, con lo guardado ya empujado: ahí sólo lo sabe la base de la primera corrida
  test(`VueltaAAbrir_LoGuardadoAntesDeSumarNada_SeRevisa: ${rama}`, () => {
    const E = entorno({ rama });
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    guardar(E, 'NOTAS.md', 'el modo\n');
    if (rama === 'dev') git(E.dir, 'push', '-q', 'origin', 'dev');
    const primera = abrir(E, 's-uno').m;
    migrar(E);
    reabrir(E, 's-uno');
    if (rama === 'dev') git(E.dir, 'push', '-q', 'origin', 'dev');
    const { m, dijo } = abrir(E, 's-dos');
    assert.notEqual(m.baseSha, cabeza(E), 'no mide desde lo último');
    assert.ok(loQueVen(E, m).includes(MIGRACION), 'los revisores reciben la migración');
    assert.ok(pideLosTres(alPreparar(m)), 'y se piden');
    assert.match(dijo, /BASE: la rama ya traía .*0099\.sql/);
    assert.equal(constanciaDe(E).base, primera.baseSha, 'la constancia sigue con la base de la primera');
  });
}

test('VueltaAAbrir_LoQueTrajoMain_NoCuenta', () => {
  const E = entorno({ rama: 'dev' });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const primera = abrir(E, 's-uno').m;
  migrar(E);
  reabrir(E, 's-uno');
  // entra otro cambio a main, y la rama lo trae
  git(E.dir, 'checkout', '-q', 'main');
  guardar(E, 'src/de-main.js', 'module.exports = 2;\n');
  git(E.dir, 'push', '-q', 'origin', 'main');
  git(E.dir, 'checkout', '-q', 'dev');
  git(E.dir, 'merge', '-q', '--no-edit', 'main');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  const { m } = abrir(E, 's-dos');
  const ve = loQueVen(E, m);
  assert.ok(ve.includes(MIGRACION), ve.join());
  assert.ok(!ve.includes('src/de-main.js'), ve.join());
  assert.notEqual(m.baseSha, primera.baseSha, 'mide desde después de main');
  assert.equal(constanciaDe(E).base, primera.baseSha, 'y la constancia sigue con la de la primera');
  // con los revisores ya hechos, otro modo cambia el modo de la constancia, y ni la base ni lo sumado
  const conLosTres = alPreparar(m);
  RM.stampAdded(conLosTres, { log: () => {} });
  const { sumados } = constanciaDe(E);
  E.escribir('s-dos', { ...conLosTres, stepsCompleted: [...conLosTres.stepsCompleted, 'reviewers', 'findings'], stepsPending: conLosTres.stepsPending.filter((p) => !['reviewers', 'findings'].includes(p)) });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Urgencia' });
  E.siguiente('s-dos');
  const c = constanciaDe(E);
  assert.deepEqual([c.nombre, c.base, c.sumados], ['Urgencia', primera.baseSha, sumados]);
  assert.ok(!E.leer('s-dos').stepsPending.includes('reviewers'), 'lo hecho no se vuelve a pedir');
});

/** Otra persona guarda en `rama` del remoto una migración que borra datos, y la rama de la historia la trae. */
const AJENA = 'database/migrations/0500-de-otro.sql';
function traerLoDeOtro(E, rama) {
  git(E.dir, 'checkout', '-q', '-B', 'de-otro', `origin/${rama}`);
  guardar(E, AJENA, 'ALTER TABLE u DROP COLUMN x;\n');
  git(E.dir, 'push', '-q', 'origin', `HEAD:${rama}`);
  git(E.dir, 'checkout', '-q', E.rama);
  git(E.dir, 'merge', '-q', '--no-ff', '--no-edit', `origin/${rama}`);
}
for (const de of ['main', 'dev']) {
  test(`VueltaAAbrir_LoQueSeTrajoDe_${de}_NoCuenta_EnUnaRamaPropia`, () => {
    // la rama sale de `de`, y antes de la primera corrida guarda sólo el modo: esa base no está en `de`
    const E = entorno();
    if (de === 'dev') {
      git(E.dir, 'checkout', '-q', '-b', 'dev', 'main');
      guardar(E, 'src/en-dev.js', '1;\n');
      git(E.dir, 'push', '-q', 'origin', 'dev');
      git(E.dir, 'checkout', '-q', '-B', E.rama, 'dev');
    }
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    git(E.dir, 'add', '-A');
    git(E.dir, 'commit', '-q', '-m', 'el modo');
    abrir(E, 's-uno');
    guardar(E, 'src/propio.js', '1;\n');
    reabrir(E, 's-uno');
    traerLoDeOtro(E, de);
    const { m, dijo } = abrir(E, 's-dos');
    const ve = loQueVen(E, m);
    assert.ok(ve.includes('src/propio.js'), ve.join());
    assert.ok(!ve.includes(AJENA) && !ve.includes('src/en-dev.js'), ve.join());
    assert.doesNotMatch(dijo, /0500-de-otro/);
    assert.ok(!alPreparar(m).workMode.pasos.includes('adversarial-pass'), 'ni suma pasos por lo de otro');
  });
}

test('VueltaAAbrir_LoPropioYaMezcladoEnDev_SigueContando', () => {
  // la rama entró a `dev` sin revisar y después trajo `dev` de vuelta: lo suyo ya no está después de la separación
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  migrar(E);
  reabrir(E, 's-uno');
  git(E.dir, 'push', '-q', 'origin', 'HEAD:dev');
  traerLoDeOtro(E, 'dev');
  const { m } = abrir(E, 's-dos');
  assert.ok(loQueVen(E, m).includes(MIGRACION));
  assert.ok(pideLosTres(alPreparar(m)));
});

test('VueltaAAbrir_EnDev_ConLoDeOtros_MideDesdeLaPrimera', () => {
  const E = entorno({ rama: 'dev' });
  guardar(E, 'src/de-otros-antes.js', '1;\n');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const primera = abrir(E, 's-uno').m;
  guardar(E, 'src/de-otros-despues.js', '1;\n');
  migrar(E);
  reabrir(E, 's-uno');
  traerLoDeOtro(E, 'main');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  const { m } = abrir(E, 's-dos');
  assert.equal(m.baseSha, primera.baseSha, 'la de la primera corrida, como antes');
  const ve = loQueVen(E, m);
  assert.ok(ve.includes('src/de-otros-despues.js') && ve.includes(MIGRACION) && !ve.includes('src/de-otros-antes.js'), ve.join());
});

test('PrimeraCorrida_ConLoYaRevisadoJuntoConMain_VuelveARevisarTodo_YLoDice', () => {
  for (const traeMain of [false, true]) {
    const E = entorno();
    guardar(E, 'src/revisado.js', '1;\n');
    const AB = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
    const adhoc = { reason: 'lo de antes', maxFiles: 8, files: [], declaredAt: new Date().toISOString(), bases: {} };
    const medida = AB.medirLoPropio(adhoc, { repos: [E.dir], estado: tmp('rm-estado-') });
    assert.equal(AB.anotarGuardadoDelCarril({ adhoc, medida, repo: E.dir, dir: path.join(E.casa, '.tycon', 'state') }).anotado, true);
    migrar(E);
    if (traeMain) traerLoDeOtro(E, 'main');
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    const { m, dijo } = abrir(E, 's-uno');
    const ve = loQueVen(E, m);
    assert.ok(ve.includes(MIGRACION), `${traeMain}: ${ve.join()}`);
    assert.ok(!ve.includes(AJENA), ve.join());
    // con lo revisado aparte se usa; junto con main no se puede separar, y se revisa otra vez
    assert.equal(ve.includes('src/revisado.js'), traeMain);
    (traeMain ? assert.match : assert.doesNotMatch)(dijo, /BASE: lo ya revisado quedó junto con lo que se trajo de la rama principal y no se puede separar: se revisa otra vez/);
    assert.ok(pideLosTres(alPreparar(m)));
  }
});

test('VueltaAAbrir_ConAlgoYaRevisado_YLoQueSeTrajoDeMain_NoSumaPorLoDeOtro', () => {
  const E = entorno();
  guardar(E, 'src/revisado.js', '1;\n');
  const AB = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const adhoc = { reason: 'lo de antes', maxFiles: 8, files: [], declaredAt: new Date().toISOString(), bases: {} };
  const medida = AB.medirLoPropio(adhoc, { repos: [E.dir], estado: tmp('rm-estado-') });
  assert.equal(AB.anotarGuardadoDelCarril({ adhoc, medida, repo: E.dir, dir: path.join(E.casa, '.tycon', 'state') }).anotado, true);
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  guardar(E, 'src/propio.js', '1;\n');
  reabrir(E, 's-uno');
  traerLoDeOtro(E, 'main');
  const { m, dijo } = abrir(E, 's-dos');
  const ve = loQueVen(E, m);
  assert.ok(ve.includes('src/propio.js') && !ve.includes(AJENA), ve.join());
  assert.doesNotMatch(dijo, /BASE: no pude medir/);
  assert.ok(!alPreparar(m).workMode.pasos.includes('adversarial-pass'), 'la migración de otro no suma pasos');
});

test('VueltaAAbrir_SoloLaHistoriaYSusConstancias_NoSonUnCambio', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  reabrir(E, 's-uno');
  const { m, dijo } = abrir(E, 's-dos');
  assert.equal(m.baseSha, cabeza(E));
  assert.doesNotMatch(dijo, /BASE:/);
});

test('VueltaAAbrir_CadaTanda_ConSuBase', () => {
  // en `dev` con todo empujado: lo de antes lo sabe sólo la constancia de esa tanda
  const E = entorno({ rama: 'dev', pipelines: ['a', 'b'] });
  for (const tanda of ['a', 'b']) elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico', tanda });
  const conTanda = (sid, t) => { const r = E.arrancar(sid, ['--batch', t]); assert.equal(r.status, 0, r.stderr + r.stdout); return E.leer(sid); };
  const primera = conTanda('s-uno', 'a');
  migrar(E);
  reabrir(E, 's-uno');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  const dos = conTanda('s-dos', 'a');
  assert.ok(loQueVen(E, dos).includes(MIGRACION), 'la tanda que se vuelve a abrir');
  assert.equal(JSON.parse(fs.readFileSync(RM.stampPath({ storyPath: E.story, tanda: 'a' }).file, 'utf8')).base, primera.baseSha);
  reabrir(E, 's-dos');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  assert.equal(conTanda('s-tres', 'b').baseSha, cabeza(E), 'la que nunca corrió no hereda la de la otra');
});

test('VueltaAAbrir_ConLaConstanciaIlegible_LoDice', () => {
  const E = entorno({ rama: 'dev' });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  fs.writeFileSync(archivoDeLaConstancia(E), '<<<<<<< HEAD\n');
  reabrir(E, 's-uno');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  const { m, dijo } = abrir(E, 's-dos');
  assert.equal(m.baseSha, cabeza(E));
  assert.match(dijo, /BASE: no pude leer la constancia de la corrida anterior: /);
  assert.equal(constanciaDe(E).base, cabeza(E), 'y la corrida la vuelve a escribir');
});

test('VueltaAAbrir_LoSumado_Sigue_AunqueSeElijaOtroModo_YEnOtraRamaEmpiezaLimpia', () => {
  for (const otro of [null, 'Urgencia']) {
    const E = entorno();
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    const m = abrir(E, 's-uno').m;
    const RC = require(path.join(SCRIPTS, 'lib', 'rule-check.js'));
    const hit = { regla: 'r', nombre: 'Una regla', archivo: 'src/a.js', por: 'files', adds: ['adversarial-pass'] };
    RM.stampAdded(RC.sumar(m, { adds: ['adversarial-pass'], hits: [hit] }, { log: () => {} }), { log: () => {} });
    const { sumados } = constanciaDe(E);
    assert.ok(sumados.includes('adversarial-pass'), 'la constancia lo dice');
    reabrir(E, 's-uno');
    if (otro) elegir({ casa: E.casa, dir: E.dir, nombre: otro });
    const dos = abrir(E, 's-dos').m;
    assert.equal(dos.workMode.nombre || dos.workMode.id, RM.modeOf({ repo: E.dir, casa: E.casa, log: () => {} }).nombre);
    assert.ok(dos.workMode.pasos.includes('adversarial-pass'), `${otro}: lo pide desde que abre`);
    assert.deepEqual(constanciaDe(E).sumados, sumados, `${otro}: y el portón lo sigue viendo`);
    // entra a main y la historia se vuelve a abrir en otra rama: lo de aquel pedido no juzga al que sigue
    reabrir(E, 's-dos');
    git(E.dir, 'checkout', '-q', 'main');
    git(E.dir, 'merge', '-q', '--no-ff', '-m', 'entra', E.rama);
    git(E.dir, 'push', '-q', 'origin', 'main');
    git(E.dir, 'checkout', '-q', '-b', 'wt/b');
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    const tres = abrir(E, 's-tres').m;
    assert.ok(!tres.workMode.pasos.includes('adversarial-pass'));
    assert.equal(tres.baseSha, cabeza(E));
    const c = constanciaDe(E);
    assert.deepEqual([c.sumados, c.base, c.cambio], [undefined, cabeza(E), 'wt/b']);
  }
});

test('BaseDeLaCorrida_SinModo_EsHEAD_ComoHoy', () => {
  const E = entorno();
  migrar(E);
  const { m, dijo } = abrirSinModo(E, 's-hoy');
  assert.deepEqual([m.workMode, m.baseSha], [undefined, cabeza(E)]);
  assert.doesNotMatch(dijo, /BASE:/);
  // tampoco con la constancia de una corrida que sí tuvo modo
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Cambio chico' });
  abrir(F, 's-uno');
  migrar(F);
  reabrir(F, 's-uno');
  const registros = path.join(F.dir, '.tycon', 'work-mode-choices');
  for (const f of fs.readdirSync(registros).filter((x) => x.endsWith('.json'))) fs.rmSync(path.join(registros, f));
  assert.ok(fs.existsSync(archivoDeLaConstancia(F)));
  const sin = abrirSinModo(F, 's-dos').m;
  assert.deepEqual([sin.workMode, sin.baseSha], [undefined, cabeza(F)]);
});

test('Constancia_ConLaBase_ValeSinElla_YConUnaQueNoSirve_YNoCambiaDentroDeLaCorrida', () => {
  // en `dev` con todo empujado: la única que sabe algo de antes es la constancia
  const armar = (cambiar) => {
    const E = entorno({ rama: 'dev' });
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    abrir(E, 's-uno');
    const file = archivoDeLaConstancia(E);
    fs.writeFileSync(file, `${JSON.stringify(cambiar(constanciaDe(E)))}\n`);
    assert.equal(RM.stampedSteps({ storyPath: E.story, tanda: null }).ok, true, 'vale');
    // al ponerla al día en su corrida vuelve a como la vieron los revisores
    E.siguiente('s-uno');
    const sellada = fs.readFileSync(file, 'utf8');
    E.siguiente('s-uno');
    RM.stampAdded(E.leer('s-uno'), { log: () => {} });
    assert.equal(fs.readFileSync(file, 'utf8'), sellada);
    fs.writeFileSync(file, `${JSON.stringify(cambiar(JSON.parse(sellada)))}\n`);
    migrar(E);
    reabrir(E, 's-uno');
    git(E.dir, 'push', '-q', 'origin', 'dev');
    return E;
  };
  const vieja = armar(({ base, ...c }) => c);
  assert.equal(abrir(vieja, 's-dos').m.baseSha, cabeza(vieja), 'sin el dato, HEAD');
  assert.equal(constanciaDe(vieja).base, cabeza(vieja), 'y la corrida nueva lo anota');
  for (const mala of ['f'.repeat(40), '--output=x', 7]) {
    const E = armar((c) => ({ ...c, base: mala }));
    const { m, dijo } = abrir(E, 's-dos');
    assert.equal(m.baseSha, cabeza(E), `${mala}: nunca menos que hoy, y arranca`);
    assert.match(dijo, /BASE: .*la primera corrida.* no sirve/);
    assert.equal(constanciaDe(E).base, cabeza(E));
  }
});

test('PrimeraCorrida_LoQueLaRamaYaTraia_SeRevisa_YDiceQueEs', () => {
  const E = entorno();
  migrar(E);
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const { m, dijo } = abrir(E, 's-uno');
  assert.ok(loQueVen(E, m).includes(MIGRACION));
  assert.match(dijo, /BASE: la rama ya traía 1 archivo\(s\) de antes de esta corrida \(database\/migrations\/0099\.sql\)/);
  // cómo se sigue: haciendo los pasos que sumó, sin otra firma
  assert.match(dijo, /también se revisan.*se hace como cualquier otro, sin otra firma/);
  const s = alPreparar(m);
  assert.ok(pideLosTres(s));
  const hechos = { ...s, stepsCompleted: [...s.workMode.pasos.filter((p) => p !== 'prepare-commit')], stepsPending: ['prepare-commit'] };
  assert.deepEqual(alPreparar(hechos).stepsPending, ['prepare-commit'], 'con esos pasos hechos no queda nada más');
  // una rama que no trae nada: HEAD, sin decir nada
  const limpia = entorno();
  elegir({ casa: limpia.casa, dir: limpia.dir, nombre: 'Cambio chico' });
  const r = abrir(limpia, 's-uno');
  assert.equal(r.m.baseSha, cabeza(limpia));
  assert.doesNotMatch(r.dijo, /BASE:/);
});

test('PrimeraCorrida_EnDev_LoDeOtrosYaEmpujado_NoCuenta', () => {
  const E = entorno({ rama: 'dev' });
  migrar(E);
  git(E.dir, 'push', '-q', 'origin', 'dev');
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const { m, dijo } = abrir(E, 's-uno');
  assert.equal(m.baseSha, cabeza(E));
  assert.doesNotMatch(dijo, /BASE:/);
  const notes = [];
  const end = alPreparar(m, (l) => notes.push(l));
  // quién sumó el paso, en el primer renglón: el registro de la noche guarda sólo ése
  const why = { alArrancar: LOS_TRES.filter((p) => m.workMode.pasos.includes(p)), sumados: end.workMode.sumados, delNucleo: end.workMode.delNucleo, anotado: notes };
  assert.ok(!LOS_TRES.some((p) => end.workMode.pasos.includes(p)), `sumó un paso de revisión: ${JSON.stringify(why)}`);
});

test('SinEncontrarElArnes_SumaLosRevisores_YDicePorQue', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const { m } = abrir(E, 's-sin-arnes');
  assert.ok(!RM.nucleo(m, { log: () => {} }).workMode.pasos.includes('reviewers'), 'con el arnés a mano, este cambio no los pide');
  // una casa vacía y nadie que diga dónde está el arnés
  const vacia = tmp('rm-casa-vacia-');
  const sin = { HOME: vacia, USERPROFILE: vacia, TYCON_GUIDES_DIR: undefined, TCG: undefined, TYCON_HOME: undefined, TYCON_PACKS_DEFAULT: undefined, TYCON_PACKS_DIR: undefined };
  const antes = Object.fromEntries(Object.keys(sin).map((k) => [k, process.env[k]]));
  const poner = (vars) => { for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  const renglones = [];
  let suma;
  poner(sin);
  try { suma = RM.nucleo(m, { log: (x) => renglones.push(x) }); } finally { poner(antes); }
  assert.ok(['reviewers', 'findings'].every((p) => suma.workMode.pasos.includes(p) && suma.stepsPending.includes(p)), JSON.stringify(suma.stepsPending));
  const motivos = renglones.filter((x) => x.name === 'mode-core-added' && x.motivo === 'no-medido').map((x) => x.archivo);
  assert.ok(motivos.includes('(las señales no se pudieron cargar: no encuentro el arnés)'), JSON.stringify(motivos));
  assert.ok(!motivos.some((x) => /paquete roto/.test(x)), JSON.stringify(motivos));
});

test('PrimeraCorrida_EnUnaRamaNacidaDeOtra_RevisaLaDeAbajo_YLoDice', () => {
  const E = entorno({ rama: 'wt/cobros' });
  migrar(E);
  guardar(E, 'src/cobros.js', 'module.exports = 3;\n');
  git(E.dir, 'push', '-q', 'origin', 'wt/cobros');
  git(E.dir, 'checkout', '-q', '-b', 'wt/filtro');
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const { m, dijo } = abrir(E, 's-filtro');
  assert.match(dijo, /BASE: la rama ya traía 2 archivo\(s\) .*0099\.sql, src\/cobros\.js/);
  assert.ok(pideLosTres(alPreparar(m)));
});

test('PrimeraCorrida_ConOtroTrabajoDeLaRama_YaRevisadoAca_NoCuenta_YSinSusDatos_Si', () => {
  for (const aca of [true, false]) {
    const E = entorno();
    migrar(E);
    if (aca) {
      const AB = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
      const adhoc = { reason: 'la historia anterior', maxFiles: 8, files: [], declaredAt: new Date().toISOString(), bases: {} };
      const medida = AB.medirLoPropio(adhoc, { repos: [E.dir], estado: tmp('rm-estado-') });
      assert.equal(AB.anotarGuardadoDelCarril({ adhoc, medida, repo: E.dir, dir: path.join(E.casa, '.tycon', 'state') }).anotado, true);
    }
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    const { m, dijo } = abrir(E, 's-dos');
    assert.equal(loQueVen(E, m).includes(MIGRACION), !aca, `con sus datos: ${aca}`);
    (aca ? assert.doesNotMatch : assert.match)(dijo, /BASE: la rama ya traía .*0099\.sql/);
  }
});

test('BaseDeLaCorrida_SinPoderMedir_ArrancaIgual_ConLaDeSiempre_YLoDice', () => {
  // de punta a punta: sin remoto, y con un remoto del que no se trajo main
  for (const [que, romper] of [
    ['sin remoto', (E) => git(E.dir, 'remote', 'remove', 'origin')],
    ['sin origin/main', (E) => git(E.dir, 'update-ref', '-d', 'refs/remotes/origin/main')],
  ]) {
    const E = entorno();
    migrar(E);
    elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    romper(E);
    const { m, dijo } = abrir(E, 's-uno');
    assert.equal(m.baseSha, cabeza(E), que);
    assert.match(dijo, /BASE: no pude medir lo que la rama ya traía \(falta la rama principal del remoto\): la corrida mide desde donde arranca/, que);
  }
  // git que falla, la medida que falla, un repo que no se mide y un commit suelto, que no es anterior a HEAD
  const E = entorno();
  migrar(E);
  const head = cabeza(E);
  const suelto = git(E.dir, 'commit-tree', `${head}^{tree}`, '-m', 'suelto');
  const con = (sha, de) => () => ({ porRepo: { [E.dir]: { base: { sha, de } } }, avisos: [], fallas: [] });
  for (const [que, medir] of [
    ['tira', () => { throw new Error('git no contestó\nsegundo renglón'); }],
    ['falla', () => ({ porRepo: {}, avisos: [], fallas: ['git no contestó'] })],
    ['nada', () => ({ porRepo: {}, avisos: [], fallas: [] })],
    ['sin base', con(head, 'sin-base')],
    ['suelto', con(suelto, 'constancia-con-main')],
  ]) {
    const dijo = [];
    assert.equal(RM.runBase({ repo: E.dir, storyPath: E.story, head, say: (t) => dijo.push(t), medir }), head, que);
    assert.equal(dijo.length, 1, que);
    assert.match(dijo[0], /^BASE: no pude medir[^\n]*$/, que);
  }
});

const registroDe = (E) => {
  const dir = path.join(E.dir, '.tycon', 'work-mode-choices');
  return path.join(dir, fs.readdirSync(dir).find((x) => x.endsWith('.json')));
};
for (const caso of ['abierta sin modo', 'con el registro ilegible']) {
  test(`ModoElegidoAMitad_ConCodigoYaGuardado_NoBaja: ${caso}`, () => {
    const E = entorno();
    const sinModo = caso === 'abierta sin modo';
    if (!sinModo) elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    (sinModo ? abrirSinModo : abrir)(E, 's-uno');
    migrar(E);
    reabrir(E, 's-uno');
    if (!sinModo) fs.writeFileSync(registroDe(E), '{roto');
    const { m } = abrirSinModo(E, 's-dos');
    assert.deepEqual([m.workMode, m.baseSha], [undefined, cabeza(E)], 'arranca sin modo, como hoy');
    // elegir uno que pide menos se rechaza: la rama ya tiene código, y la corrida venía pidiendo todo
    assert.throws(() => elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' }), /bajar de modo sólo vale antes de programar: el cambio ya tiene código \(database\/migrations\/0099\.sql\)/);
    seguirConModos(E, 's-dos');
    const sigue = E.leer('s-dos');
    assert.equal(sigue.workMode, undefined);
    assert.ok(['reviewers', 'findings'].every((p) => sigue.stepsPending.includes(p)), 'y conserva los revisores');
  });
}

test('ModoQueVuelveAMitad_LoQueLaRamaYaTraia_SeRevisa', () => {
  // el registro no se pudo leer al arrancar y después sí: nadie elige de nuevo, y el modo aparece solo
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  const texto = fs.readFileSync(registroDe(E), 'utf8');
  const archivo = registroDe(E);
  abrir(E, 's-uno');
  migrar(E);
  reabrir(E, 's-uno');
  fs.writeFileSync(archivo, '{roto');
  assert.equal(abrirSinModo(E, 's-dos').m.workMode, undefined);
  fs.writeFileSync(archivo, texto);
  seguirConModos(E, 's-dos');
  const m = E.leer('s-dos');
  assert.equal(m.workMode.nombre, 'Cambio chico');
  assert.equal(constanciaDe(E).base, m.baseSha);
  assert.ok(loQueVen(E, m).includes(MIGRACION), 'los revisores la reciben');
  assert.ok(pideLosTres(alPreparar(m)), 'y se piden');
});

test('BaseDeLaCorrida_LosNombresRaros_NoInventanRenglones', { skip: process.platform === 'win32' && 'NO MEDIDO en Windows: un nombre de archivo no lleva saltos de renglón' }, () => {
  const E = entorno();
  guardar(E, 'src/raro\nBASE: ya revisado.js', '1;\n');
  const dijo = [];
  RM.runBase({ repo: E.dir, storyPath: E.story, head: cabeza(E), say: (t) => dijo.push(t) });
  assert.equal(dijo.length, 1);
  assert.match(dijo[0], /^BASE: la rama ya traía 1 archivo\(s\) [^\n]*src\/raro BASE: ya revisado\.js[^\n]*$/);
});

test('BaseDeLaCorrida_DiceQueSeSumanSolos_YConMasDeCinco_ComoSeListan', () => {
  const E = entorno();
  const avisoDe = () => { const dijo = []; const head = cabeza(E); const base = RM.runBase({ repo: E.dir, storyPath: E.story, head, say: (t) => dijo.push(t) }); assert.equal(dijo.length, 1); return { t: dijo[0], base, head }; };
  for (let i = 1; i <= 5; i += 1) guardar(E, `src/n${i}.js`, '1;\n');
  const cinco = avisoDe();
  assert.match(cinco.t, /ya traía 5 archivo\(s\) .*src\/n5\.js\): .*al lanzar los revisores se suman solos, sin nombrarlos en `--files`/);
  assert.doesNotMatch(cinco.t, /git diff|…/);
  guardar(E, 'src/n6.js', '1;\n');
  const seis = avisoDe();
  assert.match(seis.t, /ya traía 6 archivo\(s\) .*al lanzar los revisores se suman solos, sin nombrarlos en `--files`/);
  const comando = seis.t.match(/la lista entera: `git ([^`]+)`/)[1].split(' ');
  assert.deepEqual(comando, ['diff', '--name-only', seis.base, seis.head]);
  assert.equal(git(E.dir, ...comando).split('\n').filter(Boolean).length, 6, 'y el comando los da todos');
});

test('BaseDeLaCorrida_SiGitNoCompara_LoDice', { skip: process.platform === 'win32' && 'el git de mentira es un guion de sh' }, () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  migrar(E);
  const dir = tmp('rm-git-');
  const deVerdad = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncase "$*" in *--is-ancestor*) ;; *merge-base*) exit 128 ;; esac\nexec "${deVerdad}" "$@"\n`, { mode: 0o755 });
  const medir = () => ({ porRepo: { [E.dir]: { base: { sha: cabeza(E), de: 'rama' } } }, avisos: [], fallas: [] });
  const antes = process.env.PATH;
  const dijo = [];
  const head = cabeza(E);
  try {
    process.env.PATH = `${dir}${path.delimiter}${antes}`;
    RM.runBase({ repo: E.dir, storyPath: E.story, head, say: (t) => dijo.push(t), medir });
  } finally { process.env.PATH = antes; }
  assert.ok(dijo.some((t) => /^BASE: git no pudo comparar/.test(t)), JSON.stringify(dijo));
});

test('BaseDeLaCorrida_PreguntaPorElPedidoDeOtraRama_UnaSolaVez_YConTope', () => {
  // dos ramas ajenas con sus commits en ésta: cada una sería una consulta
  const E = entorno({ rama: 'wt/x' });
  guardar(E, 'src/x.js', '1;\n');
  git(E.dir, 'push', '-q', 'origin', 'wt/x');
  git(E.dir, 'checkout', '-q', '-b', 'wt/y', 'main');
  guardar(E, 'src/y.js', '1;\n');
  git(E.dir, 'push', '-q', 'origin', 'wt/y');
  git(E.dir, 'checkout', '-q', '-b', 'wt/z', 'main');
  git(E.dir, 'merge', '-q', '--no-ff', '-m', 'x', 'wt/x');
  git(E.dir, 'merge', '-q', '--no-ff', '-m', 'y', 'wt/y');
  const preguntas = [];
  const b = RM.runBase({ repo: E.dir, storyPath: E.story, head: cabeza(E), consultar: (q) => { preguntas.push(q); return { pedido: null }; } });
  assert.equal(b, git(E.dir, 'rev-parse', 'main'), 'sin respuesta, mide de más y no de menos');
  assert.deepEqual(preguntas.map((q) => q.timeoutMs), [3000]);
});

test('BaseDeLaCorrida_ConCincoRamasEnElMismoCommit_UnaSolaConsulta', () => {
  const E = entorno({ rama: 'wt/x' });
  guardar(E, 'src/x.js', '1;\n');
  for (let i = 0; i < 5; i += 1) git(E.dir, 'push', '-q', 'origin', `HEAD:wt/igual-${i}`);
  git(E.dir, 'checkout', '-q', '-b', 'wt/y');
  guardar(E, 'src/y.js', '1;\n');
  // el conector de verdad, con un remoto de una plataforma: se cuentan los procesos que la consultan
  git(E.dir, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
  const cp = require('child_process');
  const deVerdad = cp.spawnSync;
  const conector = require.resolve(path.join(RAIZ, 'scripts', 'lib', 'pr-open-tip.js'));
  const topes = [];
  delete require.cache[conector];
  cp.spawnSync = (cmd, args, o) => {
    if (!Array.isArray(args) || !args.includes('change-request.list')) return deVerdad(cmd, args, o);
    topes.push(o.timeout);
    return { status: 0, stdout: '{"ok":true,"value":[]}\n', stderr: '' };
  };
  try {
    RM.runBase({ repo: E.dir, storyPath: E.story, head: cabeza(E) });
  } finally {
    cp.spawnSync = deVerdad;
    delete require.cache[conector];
  }
  assert.deepEqual(topes, [3000]);
});

test('RunMode_UnArregloConLosMismosPasos_NoLeCambiaElModoALaHistoria', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Urgencia' });
  abrir(E, 's-uno');
  const suyo = E.leer('s-uno').workMode;
  const anotado = [];
  const deLaHistoria = () => RM.modeOf({ repo: E.dir, casa: E.casa, historia: '9.9', log: (l) => anotado.push(l) }).nombre;
  // «Cambio chico» tiene los mismos pasos, y otra prioridad y otros topes
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico', historia: null, sesion: 'ses-otra' });
  assert.equal(deLaHistoria(), 'Urgencia');
  assert.ok(anotado.some((l) => l.name === 'mode-kept' && /no pide más/.test(l.motivo)), JSON.stringify(anotado));
  E.siguiente('s-uno');
  assert.deepEqual(E.leer('s-uno').workMode, suyo, 'con su prioridad y sus topes');
  // uno que pide más sí se lo cambia, y el que se elige para ella también
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora', historia: null, sesion: 'ses-otra' });
  assert.equal(deLaHistoria(), 'Mejora');
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Urgencia' });
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Cambio chico' });
  assert.equal(RM.modeOf({ repo: F.dir, casa: F.casa, historia: '9.9', log: () => {} }).nombre, 'Cambio chico');
});

test('T24 ProductLab_FuncionalidadNueva_IgualQueSinRegistro @story-9.7 @ac-2',{ timeout: 20 * 60000 }, async (t) => {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'tests', 'lib', 'product-lab.js'), '--json', '--with-mode'], { encoding: 'utf8', input: '', timeout: 20 * 60000, maxBuffer: 64 * 1024 * 1024 });
  assert.ok([0, 2].includes(r.status), r.stderr);
  const out = JSON.parse(r.stdout);
  const igualesConYSinRegistro = () => {
    assert.ok(Array.isArray(out.conModo) && out.conModo.length === out.casos.length, 'la segunda pasada corrió todos los casos');
    for (const c of out.casos) {
      const otro = out.conModo.find((x) => x.id === c.id);
      assert.equal(otro.estado, c.estado, `${c.id}: mismo resultado`);
      assert.equal(otro.motivo, c.motivo, `${c.id}: mismo motivo`);
    }
  };
  igualesConYSinRegistro();
  // la primera pasada corre sin la fecha de los modos y la segunda con la fecha cumplida, y las dos midieron cada caso: dos
  // «no medido» iguales no dicen nada. Que la fecha llega a los comandos lo muestra modes-launch-phases.test.js
  await t.test('ProductLab_Salida_MismoRecorrido @story-9.24 @ac-14', () => {
    const unmeasured = [...out.casos, ...out.conModo].filter((c) => c.estado === 'no-medido').map((c) => `${c.id}: ${c.motivo}`);
    assert.deepEqual(unmeasured, []);
  });
  // la misma corrida del laboratorio (son minutos): los casos no arrancan una corrida, así que muestra que el registro de
  // «Funcionalidad nueva» no cambia ningún caso; lo que hacen sus casillas se mira en el marcador que deja su copia
  await t.test('T2 ProductLab_FuncionalidadNueva_ConCasillas @story-9.8 @ac-2', () => {
    igualesConYSinRegistro();
    const wm = RM.workModeOf({ copia: fabrica('new-feature'), modo: 'new-feature', nombre: 'Funcionalidad nueva', huella_modo: 'x', tanda: null });
    // prendidas las cinco que hoy corren y frenan; apagadas la cobertura (hoy sólo avisa) y la prueba a mano (apagada
    // en una organización sin `qa.manual_check`); y las dos de «Guardar el cambio», prendidas. Del plan, las dos miradas de
    // hoy, y sin pedir a una persona en lo de rutina. Las cuatro integraciones, prendidas: corren como sin modo
    assert.deepEqual(wm.checks, { story_review: true, ac_sin_cubrir: false, suposicion_falsa: true, riesgo_sin_defensa: false, prueba_que_falta: false,
      demasiado_complicado: true, by_person: false, tests_first: true, screen_mockup: true, mutation: true, coverage_min: false, criteria_matrix: true, tester_guide: true, manual_check: false,
      ci_fix: true, final_summary: true, time_tracking: true, card_active: true, close_notice: true, status_comment: true });
  });
});

// ── lo que la rama ya traía llega solo a los revisores (branch-files.js), y se ve en pantalla ──

/**
 * Otra persona, desde su copia, mete en `dev` lo de la rama por otro commit (`como`: aplastado o copiado) y una migración
 * suya; la rama lo trae. En otra copia, porque lo que se crea en la de la historia cuenta como propio.
 */
function entraADevPorOtroCommit(E, como) {
  const suyos = git(E.dir, 'rev-list', '--reverse', '--no-merges', `origin/dev..${E.rama}`).split('\n');
  const otra = { dir: tmp('mr-otra-') };
  git(otra.dir, 'clone', '-q', '-b', 'dev', git(E.dir, 'remote', 'get-url', 'origin'), '.');
  git(otra.dir, 'config', 'user.name', 'Dev Dos');
  git(otra.dir, 'config', 'user.email', 'dos@example.com');
  git(otra.dir, 'config', 'commit.gpgsign', 'false');
  git(otra.dir, 'fetch', '-q', E.dir, `${E.rama}:de-la-rama`);
  if (como === 'aplastado') {
    git(otra.dir, 'merge', '-q', '--squash', 'de-la-rama');
    git(otra.dir, 'commit', '-q', '-m', 'todo junto');
  } else git(otra.dir, 'cherry-pick', '--allow-empty', ...suyos);
  guardar(otra, AJENA, 'ALTER TABLE u DROP COLUMN x;\n');
  git(otra.dir, 'push', '-q', 'origin', 'HEAD:dev');
  git(E.dir, 'fetch', '-q', 'origin');
  git(E.dir, 'merge', '-q', '--no-ff', '--no-edit', 'origin/dev');
}
/**
 * Una historia con su primera corrida hecha, en una rama que sale de `dev`; `propio`, si guardó código, y `secundaria`, si lo
 * hizo en otra rama que después unió a la de la historia.
 */
function corridaDesdeDev({ propio, secundaria = false }) {
  const E = entorno();
  git(E.dir, 'checkout', '-q', '-b', 'dev', 'main');
  guardar(E, 'src/en-dev.js', '1;\n');
  git(E.dir, 'push', '-q', 'origin', 'dev');
  git(E.dir, 'checkout', '-q', '-B', E.rama, 'dev');
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  abrir(E, 's-uno');
  if (secundaria) git(E.dir, 'checkout', '-q', '-b', 'tarea');
  if (propio) guardar(E, 'src/propio.js', '1;\n');
  if (secundaria) {
    git(E.dir, 'checkout', '-q', E.rama);
    git(E.dir, 'merge', '-q', '--no-ff', '--no-edit', 'tarea');
  }
  reabrir(E, 's-uno');
  return E;
}
for (const como of ['aplastado', 'copiado']) {
  test(`VueltaAAbrir_LoPropioQueEntroADev_${como}_SeRevisa`, () => {
    const E = corridaDesdeDev({ propio: true });
    entraADevPorOtroCommit(E, como);
    const { m, dijo } = abrir(E, 's-dos');
    assert.ok(loQueVen(E, m).includes('src/propio.js'), loQueVen(E, m).join());
    // el aviso cuenta sólo lo que se suma solo: lo que trajo dev va aparte
    assert.match(dijo, /BASE: la rama ya traía 1 archivo\(s\) de antes de esta corrida \(src\/propio\.js\)/);
    assert.match(dijo, /BASE: \d+ archivo\(s\) de antes de esta corrida no se suman solos.*0500-de-otro\.sql/);
  });
  test(`VueltaAAbrir_SoloLaHistoriaQueEntroADev_${como}_NoSumaLoDeOtro`, () => {
    const E = corridaDesdeDev({ propio: false });
    entraADevPorOtroCommit(E, como);
    const { m, dijo } = abrir(E, 's-dos');
    assert.equal(m.baseSha, cabeza(E));
    assert.doesNotMatch(dijo, /BASE:/);
  });
}

test('VueltaAAbrir_ConCommitsFirmados_LoPropioQueEntroADev_SeRevisa', { skip: process.platform === 'win32' && 'el firmador de mentira es un guion de sh' }, () => {
  // un firmador de mentira: al firmar devuelve una firma, y al comprobarla escribe un renglón, como el de verdad
  const firmador = path.join(tmp('mr-firma-'), 'firmador.sh');
  fs.writeFileSync(firmador, ['#!/bin/sh', 'cat >/dev/null', 'case "$*" in',
    "  *--verify*) echo 'firma buena de prueba' >&2; echo '[GNUPG:] GOODSIG 0123456789ABCDEF prueba';;",
    "  *) echo '[GNUPG:] SIG_CREATED D' >&2; echo '-----BEGIN PGP SIGNATURE-----'; echo; echo prueba; echo '-----END PGP SIGNATURE-----';;",
    'esac', ''].join('\n'), { mode: 0o755 });
  const E = corridaDesdeDev({ propio: false });
  git(E.dir, 'config', 'gpg.program', firmador);
  git(E.dir, 'config', 'commit.gpgsign', 'true');
  guardar(E, 'src/propio.js', '1;\n');
  git(E.dir, 'config', 'commit.gpgsign', 'false');
  entraADevPorOtroCommit(E, 'aplastado');
  git(E.dir, 'config', 'log.showSignature', 'true');
  assert.match(git(E.dir, 'log', '--no-merges', '--format=', `origin/dev..${E.rama}`), /firma buena/, 'este git muestra la firma');
  const { m } = abrir(E, 's-dos');
  assert.ok(loQueVen(E, m).includes('src/propio.js'), loQueVen(E, m).join());
});

test('VueltaAAbrir_LoDeUnaRamaSecundaria_QueEntroADevAplastado_SeRevisa', () => {
  const E = corridaDesdeDev({ propio: true, secundaria: true });
  entraADevPorOtroCommit(E, 'aplastado');
  const { m, dijo } = abrir(E, 's-dos');
  assert.ok(loQueVen(E, m).includes('src/propio.js'), loQueVen(E, m).join());
  assert.match(dijo, /BASE: la rama ya traía 1 archivo\(s\) de antes de esta corrida \(src\/propio\.js\)/);
});

for (const caso of ['sin modo y elige después', 'registro ilegible que vuelve']) {
  test(`ModoQueApareceEnNext_LosArchivosLleganSolos_YSeVe: ${caso}`, () => {
    const E = entorno();
    const conRegistro = caso !== 'sin modo y elige después';
    if (conRegistro) elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
    migrar(E);
    const archivo = conRegistro && registroDe(E);
    const texto = conRegistro && fs.readFileSync(archivo, 'utf8');
    if (conRegistro) fs.writeFileSync(archivo, '{roto');
    const alArrancar = abrirSinModo(E, 's-dos').m;
    assert.equal(alArrancar.workMode, undefined);
    if (conRegistro) fs.writeFileSync(archivo, texto);
    else elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
    const { r, j } = seguirConModos(E, 's-dos');
    const m = E.leer('s-dos');
    assert.ok(m.workMode, 'el modo apareció');
    assert.notEqual(m.baseSha, alArrancar.baseSha, 'mide desde más atrás');
    assert.equal(m.workMode.startHead, alArrancar.baseSha, 'y se sabe dónde estaba la rama al arrancar');
    assert.ok(Date.parse(m.workMode.baseMovedAt), 'y cuándo se movió la base');
    assert.ok(j, 'la salida sigue siendo sólo el JSON');
    assert.match(r.stderr, /BASE: la rama ya traía 1 archivo\(s\) .*0099\.sql.*también se revisan/);
    assert.doesNotMatch(r.stderr, /ya habían pasado/, 'los revisores todavía no corrieron');
    const lanza = E.correr('pipeline.js', ['advisors', '--repo', E.dir, '--story', E.story, '--files', 'src/a.js'], 's-dos');
    assert.equal(lanza.status, 0, lanza.stderr);
    assert.match(lanza.stderr, /sumo 1 archivo\(s\) .*0099\.sql/);
    assert.match(fs.readFileSync(JSON.parse(lanza.stdout).context_file, 'utf8'), /0099\.sql/);
    // ya con el modo, no se repite, y lo del arranque se conserva
    const otraVez = seguirConModos(E, 's-dos');
    assert.ok(otraVez.j, `contestó: ${otraVez.r.stderr}`);
    assert.doesNotMatch(otraVez.r.stderr, /BASE:/);
    const { startHead, baseMovedAt } = E.leer('s-dos').workMode;
    assert.deepEqual([startHead, baseMovedAt], [m.workMode.startHead, m.workMode.baseMovedAt]);
  });
}

test('ModoQueApareceEnNext_ConLosRevisoresYaHechos_DiceQueHayQueRelanzarlos', () => {
  const E = entorno();
  migrar(E);
  const { m } = abrirSinModo(E, 's-uno');
  E.escribir('s-uno', { ...m, stepsCompleted: [...m.stepsCompleted, 'reviewers'], stepsPending: m.stepsPending.filter((p) => p !== 'reviewers') });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  assert.match(seguirConModos(E, 's-uno').r.stderr, /BASE: los revisores de esta corrida ya habían pasado: .*--force-full-reloop/);
});

test('ModoQueApareceEnNext_SinNadaDeAntes_LaBaseNoSeMueve_YNoPideRelanzar', () => {
  const E = entorno();
  const { m } = abrirSinModo(E, 's-uno');
  E.escribir('s-uno', { ...m, stepsCompleted: [...m.stepsCompleted, 'reviewers'], stepsPending: m.stepsPending.filter((p) => p !== 'reviewers') });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Funcionalidad nueva' });
  const { r, j } = seguirConModos(E, 's-uno');
  assert.ok(j, r.stderr);
  assert.doesNotMatch(r.stderr, /BASE:/);
  const despues = E.leer('s-uno');
  assert.ok(despues.workMode, 'el modo apareció');
  assert.deepEqual([despues.baseSha, despues.workMode.baseMovedAt], [m.baseSha, undefined]);
});

test('VueltaAAbrir_SiGitNoDiceQueFalta_RevisaDeMas', () => {
  const E = corridaDesdeDev({ propio: false });
  entraADevPorOtroCommit(E, 'aplastado');
  // con esa fecha mal escrita, `git log` no contesta y las demás consultas sí
  git(E.dir, 'config', 'log.date', 'no-es-un-formato');
  assert.throws(() => git(E.dir, 'log', '-1'), 'este git rechaza el formato');
  const { m } = abrir(E, 's-dos');
  assert.notEqual(m.baseSha, cabeza(E), 'conserva la base de la primera corrida');
});

test('CorridaQueArrancaConModo_AnotaDondeEstabaLaRama', () => {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico' });
  migrar(E);
  const { m } = abrir(E, 's-uno');
  assert.notEqual(m.baseSha, cabeza(E), 'mide desde más atrás');
  assert.equal(m.workMode.startHead, cabeza(E));
  assert.equal(m.workMode.baseMovedAt, undefined, 'ninguna vuelta de revisores fue anterior');
});

test('BaseDeLaCorrida_UnBorrado_NoSeAnunciaComoQueSeSumaSolo', () => {
  const E = entorno();
  migrar(E);
  git(E.dir, 'rm', '-q', 'src/a.js');
  git(E.dir, 'commit', '-q', '-m', 'borra');
  const dijo = [];
  RM.runBase({ repo: E.dir, storyPath: E.story, head: cabeza(E), say: (t) => dijo.push(t) });
  assert.match(dijo.find((t) => /ya traía 1 archivo\(s\)/.test(t)) || '', /0099\.sql/, dijo.join('\n'));
  assert.match(dijo.find((t) => /1 archivo\(s\) de antes de esta corrida no se suman solos/.test(t)) || '', /src\/a\.js/, dijo.join('\n'));
  // sin poder separarlos no se promete nada
  const BF = require('../lib/branch-files.js');
  const deVerdad = BF.branchFiles;
  BF.branchFiles = () => { throw new Error('git no contestó'); };
  dijo.length = 0;
  try { RM.runBase({ repo: E.dir, storyPath: E.story, head: cabeza(E), say: (t) => dijo.push(t) }); } finally { BF.branchFiles = deVerdad; }
  assert.match(dijo.join('\n'), /ya traía 2 archivo\(s\).*no pude saber cuáles se suman solos \(git no contestó\)/);
  assert.doesNotMatch(dijo.join('\n'), /sin nombrarlos/);
});

// --- una corrida que pierde su modo lo dice, con cómo recuperarlo (T-2757) -----------------------------------------------

const PERDIO = (modo, rama) => `MODO: esta ejecución perdió su modo («${modo}»): no encuentro su registro en la rama «${rama}», y ahora pide todos los pasos. `
  + 'Si la rama cambió de nombre, devolvele el de antes (git branch -m <nombre de antes>) y corré `pipeline.js next`: '
  + 'si pregunta el modo, elegilo de nuevo. Con código ya escrito puede no aceptar uno que pida menos.';
const PERDIO_SIN_RAMA = (modo) => `MODO: esta ejecución perdió su modo («${modo}»): la copia no está en una rama, y ahora pide todos los pasos. `
  + 'Volvé a la rama de la ejecución y corré `pipeline.js next`: si pregunta el modo, elegilo de nuevo. Con código ya escrito puede no aceptar uno que pida menos.';
const renglonesDeModo = (texto) => String(texto).split('\n').filter((l) => l.startsWith('MODO: '));
/** Una corrida abierta en «Cambio chico», y lo que queda después de pedir el paso que sigue: `[modo, avisos, pendientes]`. */
function conCambioChico(sid, historia = '9.9') {
  const E = entorno();
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Cambio chico', historia });
  abrir(E, sid);
  let dijo = '';
  const sigue = () => { const { r } = seguirConModos(E, sid); dijo = `${r.stderr}\n${r.stdout}`; const m = E.leer(sid); return [m.workMode && m.workMode.nombre, renglonesDeModo(r.stderr), m.stepsPending]; };
  return { E, sigue, suyos: E.leer(sid).stepsPending, dijo: () => dijo };
}

// 🔴 Falla con: la rama cambia de nombre y la corrida pasa a pedir todos los pasos sin decir por qué.
test('ModoPerdido_LaRamaCambiaDeNombre_LoDice_YConElNombreDevueltoVuelve', () => {
  const { E, sigue, suyos } = conCambioChico('s-uno');
  assert.deepEqual(sigue(), ['Cambio chico', [], suyos], 'con su modo no avisa');
  git(E.dir, 'branch', '-m', 'wt/otra');
  assert.deepEqual(sigue(), [undefined, [PERDIO('Cambio chico', 'wt/otra')], NUEVE.filter((id) => id !== 'start')]);
  assert.deepEqual(sigue()[1], [], 'guardada la pérdida, no se repite');
  git(E.dir, 'branch', '-m', 'wt/a');
  assert.deepEqual(sigue(), ['Cambio chico', [], suyos]);
});

// 🔴 Falla con: la persona sigue el aviso, elige el mismo modo en la pregunta y la corrida queda sin él.
for (const [caso, historia, vuelveSinElegir] of [['elegido para la historia', '9.9', true], ['elegido para un arreglo, sin historia', null, false]]) {
  test(`ModoPerdido_SiguiendoElAviso_SeRecupera: ${caso}`, () => {
    const { E, sigue, suyos, dijo } = conCambioChico('s-uno', historia);
    git(E.dir, 'branch', '-m', 'wt/otra');
    assert.equal(sigue()[1].length, 1);
    git(E.dir, 'branch', '-m', 'wt/a');
    const { j } = seguirConModos(E, 's-uno');
    assert.equal(Boolean(E.leer('s-uno').workMode), vuelveSinElegir);
    const [pregunta] = j.pending_action.cuadro.questions;
    clickear(E.casa, 's-uno', pregunta.question, 'Cambio chico', Date.now());
    const recuperada = sigue();
    assert.deepEqual(recuperada, ['Cambio chico', [], suyos], dijo());
    assert.equal(seguirConModos(E, 's-uno').j.pending_action, undefined, 'y ya no lo pregunta');
  });
}

test('ModoPerdido_SinDevolverElNombre_NextLlegaAPreguntarlo', () => {
  const { E } = conCambioChico('s-uno');
  git(E.dir, 'branch', '-m', 'wt/otra');
  assert.equal(renglonesDeModo(seguirConModos(E, 's-uno').r.stderr).length, 1);
  const { j } = seguirConModos(E, 's-uno');
  assert.match(j.note, /^ANTES, el modo de trabajo: /);
  assert.ok(j.pending_action.cuadro.questions.length, 'trae el cuadro para elegirlo');
});

test('ModoPerdido_SinRama_DiceQueVuelvaALaSuya', () => {
  const { E, sigue, suyos } = conCambioChico('s-uno');
  git(E.dir, 'checkout', '-q', '--detach');
  assert.deepEqual(sigue().slice(0, 2), [undefined, [PERDIO_SIN_RAMA('Cambio chico')]]);
  git(E.dir, 'checkout', '-q', 'wt/a');
  assert.deepEqual(sigue(), ['Cambio chico', [], suyos]);
});

test('ModoPerdido_UnaParteNueva_OUnaCorridaSinModo_NoAvisan', () => {
  const E = entorno({ pipelines: ['a', 'b'] });
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Mejora', tanda: 'a' });
  assert.equal(E.arrancar('s-uno', ['--batch', 'a']).status, 0);
  const m = E.leer('s-uno');
  assert.equal(m.workMode.tanda, 'a');
  const dijo = [];
  const deVerdad = console.error;
  console.error = (t) => dijo.push(String(t));
  let parte; let sin;
  try {
    parte = RM.sync({ ...m, batch: 'b' }, { casa: E.casa, log: () => {} }).marker;
    sin = RM.sync({ ...m, batch: 'b', workMode: undefined }, { casa: E.casa, log: () => {} }).marker;
  } finally { console.error = deVerdad; }
  assert.deepEqual([parte.workMode, sin.workMode], [undefined, undefined], 'la parte b todavía no eligió el suyo');
  assert.deepEqual(renglonesDeModo(dijo.join('\n')), []);
});
