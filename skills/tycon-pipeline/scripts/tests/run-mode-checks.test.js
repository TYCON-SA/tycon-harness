#!/usr/bin/env node
'use strict';
// run-mode-checks.test.js — los controles de adentro de cada paso, con una casilla sí/no por modo (lib/run-mode.js
// `checkOn`, `checkOnStamp`, `checksOf`, `flagCheck`, `qaGuideModeFor`): pruebas primero, mutantes, cobertura mínima,
// revisión de la historia, matriz por criterio, guía para el tester y prueba a mano. Sin registro del modo, todo como
// hoy; con registro, la casilla manda y una bandera de la corrida no apaga una casilla prendida.
//
// El registro del modo se escribe con `record` de scripts/lib/work-mode-choice.js (`live: true`) y un click anotado en la
// casa de prueba; los guiones que se lanzan por subproceso leen esa casa como la de la cuenta (tests/lib/account-home-stub.js).
//
// stable-data: sin red; cada prueba arma su casa, su repo de git y su perfil en temporales.
// Correr: node --test skills/tycon-pipeline/scripts/tests/run-mode-checks.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
// las rutas dentro del texto de un comando: en Windows, con `/` (lib/shell-path.js)
const { shellPath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'shell-path.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const { llave } = require('./lib/mode-run.js');
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');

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

// --- los modos ---------------------------------------------------------------------------------------------------------

const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
const PASO_DE = Object.fromEntries(WM.MODE_CHECKS.map((c) => [c.id, c.step]));
/** Una copia de un modo de fábrica con otro id y nombre, y algunas casillas cambiadas. */
const conCasillas = (base, id, name, casillas) => {
  const m = { ...fabrica(base), id, name, default: false };
  for (const [c, v] of Object.entries(casillas)) {
    const paso = PASO_DE[c];
    m.steps[paso] = { ...m.steps[paso], checks: { ...m.steps[paso].checks, [c]: v } };
  }
  return m;
};
// los modos de la organización de la historia (Given/Fixture)
const MODOS_ORG = {
  'mejora-sin-pruebas-primero': conCasillas('improvement', 'mejora-sin-pruebas-primero', 'Mejora sin pruebas primero', { tests_first: false }),
  'mejora-con-cobertura': conCasillas('improvement', 'mejora-con-cobertura', 'Mejora con cobertura', { coverage_min: true }),
  'chico-con-cobertura': conCasillas('small-change', 'chico-con-cobertura', 'Chico con cobertura', { coverage_min: true }),
  'nueva-sin-matriz': conCasillas('new-feature', 'nueva-sin-matriz', 'Nueva sin matriz', { criteria_matrix: false }),
  'nueva-con-prueba-a-mano': conCasillas('new-feature', 'nueva-con-prueba-a-mano', 'Nueva con prueba a mano', { manual_check: true }),
  'nueva-sin-mutantes': conCasillas('new-feature', 'nueva-sin-mutantes', 'Nueva sin mutantes', { mutation: false }),
  'nueva-sin-guia': conCasillas('new-feature', 'nueva-sin-guia', 'Nueva sin guía', { tester_guide: false }),
};
function perfil(work_modes = MODOS_ORG) {
  const dir = tmp('rmc-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
  return dir;
}

/** Un repo con `origin` local, la rama `wt/<rama>` desde main, una historia y un archivo de código (de pantalla, si se pide). */
function repoDePrueba({ rama = 'wt/a', historia = 'specs/story-9.9-prueba.md', pantalla = false } = {}) {
  const origin = tmp('rmc-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('rmc-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const codigo = pantalla ? 'src/Lista.tsx' : 'src/a.js';
  fs.writeFileSync(path.join(dir, historia), [
    '---', 'story: "9.9"', 'title: "prueba"', 'status: ready-for-dev', 'files_to_modify:', `  - ${codigo}`, '---', '# Story 9.9', '',
    '## Acceptance Criteria', '', '1. Desde la lista, el botón «Cancelar» pide confirmación.', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, codigo), 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', rama);
  return { dir, story: path.join(dir, historia), rama };
}

function clickear(casa, sesion, pregunta, respuesta, ahora) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta + ahora).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta } } };
  for (const r of registrosDe(evento, { ahora })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
}
let reloj = AHORA - 50 * 60000;
/** El registro del modo de `nombre` en la rama, como lo deja la entrada con el cuadro prendido. */
function elegir({ casa, dir, tree = perfil(), nombre, tanda = null, sesion = 'ses-rmc', historia = '9.9' }) {
  reloj += 60000;
  const ahora = reloj;
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, historia, repo: dir };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, nombre, ahora - 30000);
  const r = WMC.record(o);
  assert.ok(r.ok, `registró ${nombre}: ${r.motivo}`);
  return r.registro;
}

/** Un marcador con el `workMode` de la copia `copia` (o sin modo). */
function marcador({ copia = null, extra = {} } = {}) {
  const m = { storyId: '9.9', stepScheme: S.SCHEME, stepsCompleted: ['start'], ...extra };
  if (copia) m.workMode = RM.workModeOf({ copia, modo: copia.id, nombre: copia.name, huella_modo: sha(JSON.stringify(copia)), tanda: null });
  return m;
}

/** Con `modos: false`, los guiones corren con los modos de trabajo apagados, sea cual sea el día (modes-launch.js). */
function entorno(opts = {}) {
  const casa = tmp('rmc-casa-');
  const previas = opts.modos === undefined ? process.env.NODE_OPTIONS : llave({ dir: casa, prendida: opts.modos }).NODE_OPTIONS;
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'tycon-harness'));
  const R = repoDePrueba(opts);
  const env = (sid, extra = {}) => ({
    ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: '0',
    TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `${previas || ''} --require ${STUB}`.trim(), ...extra,
  });
  const correr = (script, args, sid, extra = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env: env(sid, extra), input: '', cwd: R.dir });
  const estado = () => require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  const activo = (sid) => path.join(estado(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m));
  const log = (f) => { try { return fs.readFileSync(path.join(estado(), f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
  const arrancar = (sid, extra = []) => correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous', ...extra], sid);
  const elegirAca = (nombre, o = {}) => elegir({ casa, dir: R.dir, nombre, ...o });
  return { casa, ...R, env, correr, leer, escribir, log, arrancar, activo, estado, elegirAca };
}
/** El marcador listo para cerrar `paso`: los anteriores del modo hechos. */
function hastaAntesDe(E, sid, paso, extra = {}) {
  const m = E.leer(sid);
  const pasos = m.workMode ? m.workMode.pasos : S.STEPS.map((s) => s.id);
  const antes = pasos.slice(0, pasos.indexOf(paso)).filter((id) => !S.byId(id).flag);
  E.escribir(sid, { ...m, stepsCompleted: antes, stepsPending: pasos.filter((id) => !antes.includes(id) && !S.byId(id).flag), ...extra });
}
const VERDE = { checks: { tests: 'green' }, checksProvenance: { tests: 'test-gate' } };

// --- la casilla, una sola fuente ----------------------------------------------------------------------------------------

test('T3 CheckOn_DelMarcador @story-9.8 @ac-3', () => {
  const E = entorno();
  E.elegirAca('Mejora');
  const r = E.arrancar('s-t3');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = E.leer('s-t3');
  assert.deepEqual(Object.keys(m.workMode.checks).sort(), WM.MODE_CHECKS.map((c) => c.id).sort(), 'todas las casillas');
  assert.equal(RM.checkOn(m, 'mutation'), true);
  assert.equal(RM.checkOn(m, 'criteria_matrix'), false, 'Mejora no tiene «Probar en vivo»');
  assert.equal(RM.checkOn({ storyId: '9.9' }, 'mutation'), null, 'sin workMode, null');
  const renglones = [];
  const viejo = { ...m, workMode: { ...m.workMode } };
  delete viejo.workMode.checks;
  assert.equal(RM.checkOn(viejo, 'mutation', { log: (l) => renglones.push(l) }), true, 'sin checks, cerrado');
  assert.ok(renglones.some((l) => l.name === 'mode-checks-missing'), JSON.stringify(renglones));
  // un marcador a medio escribir (`checks` sin la casilla, o con un valor que no es booleano) tampoco la apaga: cerrado,
  // y la bandera no sobra
  for (const checks of [{}, { ...m.workMode.checks, mutation: 'true' }]) {
    const medio = { ...m, workMode: { ...m.workMode, checks } };
    const antes = renglones.length;
    assert.equal(RM.checkOn(medio, 'mutation', { log: (l) => renglones.push(l) }), true, `checks ${JSON.stringify(checks.mutation)}: cerrado`);
    assert.ok(renglones.slice(antes).some((l) => l.name === 'mode-checks-missing' && l.casilla === 'mutation'), JSON.stringify(renglones));
  }
  assert.throws(() => RM.checkOn(m, 'no_existe'), /no_existe/);
  // `marker.js set` no cambia las casillas
  const otro = { ...m, workMode: { ...m.workMode, checks: { ...m.workMode.checks, mutation: false } } };
  const s = E.correr('marker.js', ['set', JSON.stringify(otro)], 's-t3');
  assert.equal(E.leer('s-t3').workMode.checks.mutation, true, s.stderr);
});

test('T4 UnaSolaFuente_RepoYOrganizacion @story-9.8 @ac-4', () => {
  // la guía: `qa_guide: off` no la apaga con la casilla prendida; `always` la pide aunque esté apagada
  const nueva = marcador({ copia: fabrica('new-feature') });
  assert.equal(RM.qaGuideModeFor(nueva, 'off'), 'auto');
  const sinGuia = marcador({ copia: MODOS_ORG['nueva-sin-guia'] });
  assert.equal(RM.qaGuideModeFor(sinGuia, 'always'), 'always');
  assert.equal(RM.qaGuideModeFor(sinGuia, 'auto'), 'off');
  // la prueba a mano: con la casilla prendida se pide aunque la organización no la pida (este árbol no la pide)
  const MC = require(path.join(SCRIPTS, 'lib', 'manual-checks.js'));
  const conMano = marcador({ copia: MODOS_ORG['nueva-con-prueba-a-mano'] });
  assert.equal(MC.pedida({ marker: conMano }).prendida, true);
  const R = repoDePrueba({ pantalla: true });
  const f = MC.freno({ storyPath: R.story, storyId: '9.9', runDir: tmp('rmc-run-'), stateDir: tmp('rmc-estado-'), esPantalla: true, marker: conMano });
  assert.equal(f.status, 'blocked');
});

// --- pruebas primero ----------------------------------------------------------------------------------------------------

/** Una edición de código antes de tocar una prueba, como la anota on-edit. */
function codigoPrimero(E, sid) {
  const m = E.leer(sid);
  const ev = [{ path: path.join(E.dir, 'src', 'a.js'), ts: new Date(AHORA - 120000).toISOString() },
    { path: path.join(E.dir, 'src', 'a.test.js'), ts: new Date(AHORA - 60000).toISOString() }];
  E.escribir(sid, { ...m, fileEvents: ev });
  const dir = path.join(E.estado(), 'file-events');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), ev.map((e) => JSON.stringify(e)).join('\n') + '\n');
}
function tresCapas(E, sid) {
  hastaAntesDe(E, sid, 'implement', { fileEvents: [] });
  const pre = require(path.join(SCRIPTS, 'on-atdd-preedit.js')).handle(
    { session_id: sid, tool_name: 'Write', tool_input: { file_path: path.join(E.dir, 'src', 'b.js') } }, { stateDir: E.estado(), casa: E.casa });
  codigoPrimero(E, sid);
  const cierre = E.correr('marker.js', ['complete-step', 'implement'], sid);
  fs.writeFileSync(path.join(E.dir, 'src', 'a.js'), 'module.exports = 2;\n');
  git(E.dir, 'add', 'src/a.js');
  // el mensaje con sus líneas de rastro, como lo arma una ejecución: así el gancho llega al portón de pruebas primero
  const msg = path.join(tmp('rmc-msg-'), 'mensaje.txt');
  fs.writeFileSync(msg, 'un cambio\n');
  const t = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'commit-trailers.js'), 'add', msg], { cwd: E.dir, encoding: 'utf8', env: E.env(sid) });
  assert.equal(t.status, 0, t.stderr);
  const commit = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    cwd: E.dir, encoding: 'utf8', env: { ...E.env(sid), TYCON_ATDD_COMMIT_GATE: 'block', TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
    input: JSON.stringify({ session_id: sid, cwd: E.dir, tool_name: 'Bash', tool_input: { command: `git commit -F ${shellPath(msg)}` } }),
  });
  // el portón de pruebas primero corrió (su renglón), haya frenado o no
  const renglon = E.log('gates.log').filter((l) => l.name === 'atdd-commit').pop();
  return { pre, cierre, commit, renglon };
}

/** El gancho del commit sobre un cambio de código en `dir`, con la sesión `sid` en el evento; el renglón `atdd-commit`. */
function commitEn(E, sid, dir, envExtra = {}) {
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), `module.exports = ${Math.random()};\n`);
  git(dir, 'add', 'src/a.js');
  const msg = path.join(tmp('rmc-msg-'), 'mensaje.txt');
  fs.writeFileSync(msg, 'un cambio\n');
  spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'commit-trailers.js'), 'add', msg], { cwd: dir, encoding: 'utf8', env: E.env(sid) });
  const antes = E.log('gates.log').filter((l) => l.name === 'atdd-commit').length;
  const commit = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    cwd: dir, encoding: 'utf8', env: { ...E.env(sid), TYCON_ATDD_COMMIT_GATE: '', TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off', ...envExtra },
    input: JSON.stringify({ session_id: sid, cwd: dir, tool_name: 'Bash', tool_input: { command: `git commit -F ${shellPath(msg)}` } }),
  });
  const renglones = E.log('gates.log').filter((l) => l.name === 'atdd-commit');
  return { commit, renglon: renglones.length > antes ? renglones.pop() : null };
}
/** `.tycon/atdd-gate` commiteado en `dir` con `modo`. */
function llaveDelRepo(dir, modo) {
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'atdd-gate'), `${modo}\n`);
  git(dir, 'add', '.tycon/atdd-gate');
  git(dir, 'commit', '-q', '-m', `atdd-gate ${modo}`);
}

test('T5 PruebasPrimero_Prendida_TresCapas @story-9.8 @ac-5', () => {
  const E = entorno();
  E.elegirAca('Mejora');
  assert.equal(E.arrancar('s-t5').status, 0);
  const { pre, cierre, commit, renglon } = tresCapas(E, 's-t5');
  assert.ok(pre && pre.block, 'el portón previo frena');
  assert.notEqual(cierre.status, 0, `el cierre de «Programar» frena: ${cierre.stderr}`);
  assert.ok(renglon && renglon.action === 'block' && renglon.mode === 'block', JSON.stringify(renglon));
  assert.match(commit.stderr, /tycon-atdd-commit BLOQUEADO/, commit.stderr);
  // T-1024: el cartel no le enseña al agente cómo apagarlo; saltearlo lo decide la persona
  assert.doesNotMatch(commit.stderr, /TYCON_ATDD_COMMIT_GATE/, commit.stderr);
  assert.match(commit.stderr, /lo decide la persona, no el agente/, commit.stderr);
  // con la casilla prendida, `.tycon/atdd-gate: off` del repo no apaga la capa del commit: queda en el modo de hoy sin
  // archivo (D15); la variable de máquina sigue mandando (9.19)
  llaveDelRepo(E.dir, 'off');
  let c = commitEn(E, 's-t5', E.dir);
  assert.ok(c.renglon && c.renglon.mode === 'warn', `el archivo del repo no la apaga: ${JSON.stringify(c.renglon)} ${c.commit.stderr}`);
  c = commitEn(E, 's-t5', E.dir, { TYCON_ATDD_COMMIT_GATE: 'off' });
  assert.ok(c.renglon && c.renglon.mode === 'off', `la variable de máquina es de la 9.19: ${JSON.stringify(c.renglon)}`);
});

test('T6 PruebasPrimero_Apagada_NoFrena @story-9.8 @ac-5', () => {
  const E = entorno();
  E.elegirAca('Mejora sin pruebas primero');
  assert.equal(E.arrancar('s-t6').status, 0);
  const { pre, cierre, commit, renglon } = tresCapas(E, 's-t6');
  assert.equal(pre, null, 'el portón previo no frena');
  assert.doesNotMatch(cierre.stderr, /ATDD|atdd-skip|sign-atdd-skip/, cierre.stderr);
  // el portón del commit corrió y, con la casilla apagada, quedó apagado (no avisa ni frena)
  assert.ok(renglon && renglon.mode === 'off' && renglon.action === 'pass', JSON.stringify(renglon));
  assert.doesNotMatch(commit.stderr, /tycon-atdd-commit/, commit.stderr);
  // la casilla apagada vale sólo en los repos de la corrida: un commit de esta sesión en un repo ajeno, con su
  // `.tycon/atdd-gate: block`, decide como hoy
  const ajeno = repoDePrueba({ rama: 'wt/b' });
  llaveDelRepo(ajeno.dir, 'block');
  let c = commitEn(E, 's-t6', ajeno.dir);
  assert.ok(c.renglon && c.renglon.mode === 'block', `en un repo ajeno no apaga: ${JSON.stringify(c.renglon)} ${c.commit.stderr}`);
  // una ruta relativa en `filesTouched`, o una de un repo anidado, no hace del repo ajeno uno de la corrida
  const anidado = path.join(ajeno.dir, 'vendor', 'otro');
  fs.mkdirSync(anidado, { recursive: true });
  git(anidado, 'init', '-q', '-b', 'main');
  E.escribir('s-t6', { ...E.leer('s-t6'), filesTouched: ['src/a.js', path.join(anidado, 'x.js')] });
  c = commitEn(E, 's-t6', ajeno.dir);
  assert.ok(c.renglon && c.renglon.mode === 'block', `ni relativa ni anidada: ${JSON.stringify(c.renglon)}`);
  // un archivo que la corrida editó en ese repo sí lo hace de la corrida (un hermano)
  E.escribir('s-t6', { ...E.leer('s-t6'), filesTouched: [path.join(ajeno.dir, 'src', 'a.js')] });
  c = commitEn(E, 's-t6', ajeno.dir);
  assert.ok(c.renglon && c.renglon.mode === 'off', `un hermano de la corrida: ${JSON.stringify(c.renglon)}`);
  // un solo mode-check por la casilla, del arranque, aunque los frenos corrieron varias veces
  E.correr('pipeline.js', ['next'], 's-t6');
  const mc = E.log('gates.log').filter((l) => l.name === 'mode-check' && l.casilla === 'tests_first');
  assert.equal(mc.length, 1, JSON.stringify(mc));
  assert.equal(mc[0].estado, 'apagada');
  assert.equal(mc[0].paso, 'implement');
  assert.equal(mc[0].rama, 'wt/a');
});

// --- mutantes -----------------------------------------------------------------------------------------------------------

const mut = (n) => Array.from({ length: n }, (_, i) => ({ file: 'src/a.js', line: i + 1, operator: '===', before: 'a', after: 'b' }));

test('T7 Mutantes_Prendida_FrenaComoHoy @story-9.8 @ac-6', () => {
  const { runMutationGate, MUTATION_NOTICE_UNTIL } = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js'));
  const R = repoDePrueba();
  const m = marcador({ copia: fabrica('improvement'), extra: { repoPath: R.dir, storyPath: R.story } });
  const correr = (marker, result, code, extra = {}) => {
    const log = [];
    const g = runMutationGate({ marker, appendLog: (f, l) => log.push({ f, ...l }), log: () => {}, env: {}, destinosDe: () => [R.dir],
      invokeCheck: () => ({ code, result }), ...extra });
    return { g, log };
  };
  let r = correr(m, { verdict: 'TESTS_NO_EJERCEN_EL_CODIGO', killed: 0, total: 5, survived: mut(5), runner: 'node-test' }, 1);
  assert.equal(r.g.block, true, 'cero de 5: frena');
  r = correr(m, { verdict: 'OK', killed: 3, total: 5, survived: mut(2), runner: 'node-test' }, 0);
  assert.equal(r.g.block, false);
  const l = r.log.find((x) => x.name === 'mutation');
  assert.equal(l.status, 'warn-survivors');
  assert.equal(fs.realpathSync(l.repo_corrida), fs.realpathSync(R.dir));
  assert.equal(l.rama, 'wt/a', 'el renglón lleva la rama de la corrida');
  r = correr(m, { verdict: 'SIN_MUTANTES', motivo: 'nada que mutar', killed: 0, total: 0, survived: [], runner: 'node-test' }, 0);
  assert.equal(r.g.block, false, 'sin mutantes: no medido, no frena');
  assert.equal(r.log.find((x) => x.name === 'mutation').status, 'warn-no-mutants');
  // una receta nueva en su período de aviso: con la casilla prendida frena igual (sin tercer valor «avisa»)
  const antes = new Date(Date.parse(`${MUTATION_NOTICE_UNTIL}T00:00:00Z`) - 86400000);
  const cero = { verdict: 'TESTS_NO_EJERCEN_EL_CODIGO', killed: 0, total: 4, survived: mut(4), runner: 'vitest' };
  assert.equal(correr(m, cero, 1, { today: antes }).g.block, true, 'la receta nueva frena con la casilla prendida');
  assert.equal(correr({ ...m, workMode: undefined }, cero, 1, { today: antes }).g.block, false, 'sin modo, la receta nueva avisa como hoy');
  // con la casilla prendida y el chequeo apagado por la variable de máquina, el pedido dice «no medido»: queda un
  // renglón sin medir con el repo y la rama de la corrida (sin modo, como hoy: sin renglón)
  r = correr(m, {}, 0, { env: { TYCON_MUTATION_CHECK: 'off' } });
  assert.equal(r.g.invoked, false);
  const sinMedir = r.log.find((x) => x.name === 'mutation');
  assert.ok(sinMedir && sinMedir.status === 'warn-unmeasured' && /TYCON_MUTATION_CHECK=off/.test(sinMedir.reason), JSON.stringify(r.log));
  assert.equal(fs.realpathSync(sinMedir.repo_corrida), fs.realpathSync(R.dir));
  assert.equal(sinMedir.rama, 'wt/a');
  r = correr({ ...m, workMode: undefined }, {}, 0, { env: { TYCON_MUTATION_CHECK: 'off' } });
  assert.ok(!r.log.some((x) => x.name === 'mutation'), 'sin modo, como hoy');
});

test('T8 Mutantes_Apagada_NoCorre @story-9.8 @ac-6', () => {
  const { runMutationGate } = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js'));
  const R = repoDePrueba();
  const m = marcador({ copia: MODOS_ORG['nueva-sin-mutantes'], extra: { repoPath: R.dir, storyPath: R.story } });
  let llamado = false;
  const log = [];
  const g = runMutationGate({ marker: m, appendLog: (f, l) => log.push({ f, ...l }), log: () => {}, env: { TYCON_MUTATION_CHECK: 'off' }, destinosDe: () => [R.dir],
    invokeCheck: () => { llamado = true; return { code: 0, result: {} }; } });
  assert.equal(llamado, false, 'no corre');
  assert.equal(g.block, false);
  assert.ok(!log.some((l) => l.kind === 'MUTATION_CHECK_OFF'), 'sin MUTATION_CHECK_OFF');
  assert.ok(!log.some((l) => l.name === 'mode-check'), 'el freno no escribe mode-check');
});

// --- cobertura mínima ---------------------------------------------------------------------------------------------------

function resultadoDePruebas(E, coverage) {
  fs.mkdirSync(path.join(E.dir, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(E.dir, '.advisors', 'tests-result.json'), JSON.stringify({ totals: { passed: 3, failed: 0 }, coverage }));
}
const COBERTURA_BAJA = {
  threshold: 75, threshold_source: 'por_defecto', threshold_basis: 'touched_lines', touched_lines_pct: 40, meets_threshold: false,
  touched_lines: { covered: 4, measurable: 10, per_file: {
    'src/a.js': { covered: 0, measurable: 4, pct: 0 }, 'src/b.js': { covered: 1, measurable: 3, pct: 33.3 },
    'src/c.js': { covered: 2, measurable: 2, pct: 100 }, 'src/d.js': { covered: 1, measurable: 1, pct: 100 } } },
};

test('T9 CoberturaMinima_Prendida_Frena @story-9.8 @ac-7', () => {
  const E = entorno();
  E.elegirAca('Mejora con cobertura');
  assert.equal(E.arrancar('s-t9').status, 0);
  hastaAntesDe(E, 's-t9', 'run-tests', VERDE);
  resultadoDePruebas(E, COBERTURA_BAJA);
  let r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t9');
  assert.notEqual(r.status, 0, 'no cierra');
  assert.match(r.stderr, /cobertura de lo tocado 40 % por debajo del umbral 75 % \(por_defecto\)/, r.stderr);
  assert.match(r.stderr, /src\/a\.js/);
  assert.match(r.stderr, /src\/b\.js/);
  const bloq = E.log('gates.log').find((l) => l.name === 'coverage-min' && l.status === 'blocked');
  assert.ok(bloq, 'coverage-min blocked');
  assert.equal(bloq.rama, 'wt/a');
  // con la historia en un repo y el código en un hermano: el informe del hermano (companions[].artifact) también cuenta
  const hermano = tmp('rmc-hermano-');
  fs.mkdirSync(path.join(hermano, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(hermano, '.advisors', 'tests-result.json'), JSON.stringify({ coverage: COBERTURA_BAJA }));
  hastaAntesDe(E, 's-t9', 'run-tests', VERDE);
  fs.writeFileSync(path.join(E.dir, '.advisors', 'tests-result.json'), JSON.stringify({ totals: { passed: 3, failed: 0 },
    coverage: { ...COBERTURA_BAJA, touched_lines_pct: 90, meets_threshold: true },
    companions: [{ root: hermano, artifact: path.join(hermano, '.advisors', 'tests-result.json'), green: true }] }));
  r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t9');
  assert.notEqual(r.status, 0, 'el hermano bajo el umbral frena');
  assert.match(r.stderr, new RegExp(`en ${path.basename(hermano)}`), r.stderr);
  // con el portón corrido por partes (una por proyecto tocado), la cobertura del total no mide: cuenta la de cada parte
  // (`parts[].artifact`), y una parte bajo el umbral frena
  const parte = path.join(tmp('rmc-parte-'), 'tests-result.json');
  fs.writeFileSync(parte, JSON.stringify({ coverage: COBERTURA_BAJA }));
  hastaAntesDe(E, 's-t9', 'run-tests', VERDE);
  fs.writeFileSync(path.join(E.dir, '.advisors', 'tests-result.json'), JSON.stringify({ totals: { passed: 3, failed: 0 },
    parts: [{ scope: 'web', exit: 0, green: true, artifact: parte }],
    coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null, no_cross_check: 'la cobertura está en el artefacto de cada parte (parts[].artifact)' } }));
  r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t9');
  assert.notEqual(r.status, 0, 'la parte bajo el umbral frena');
  assert.match(r.stderr, /cobertura de lo tocado 40 %.*en web/, r.stderr);
  hastaAntesDe(E, 's-t9', 'run-tests', VERDE);
  resultadoDePruebas(E, { ...COBERTURA_BAJA, touched_lines_pct: 80, meets_threshold: true });
  r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t9');
  assert.equal(r.status, 0, r.stderr);
});

test('T10 CoberturaMinima_SinCruce_NoMedido @story-9.8 @ac-8', () => {
  const E = entorno();
  E.elegirAca('Mejora con cobertura');
  assert.equal(E.arrancar('s-t10').status, 0);
  hastaAntesDe(E, 's-t10', 'run-tests', VERDE);
  resultadoDePruebas(E, { threshold: 75, threshold_source: 'por_defecto', threshold_basis: null, touched_lines_pct: null, meets_threshold: null,
    touched_no_cross_check: 'sin cruce de líneas tocadas: sin lcov' });
  let r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t10');
  assert.equal(r.status, 0, r.stderr);
  let l = E.log('gates.log').filter((x) => x.name === 'coverage-min').pop();
  assert.equal(l.status, 'no-medido');
  assert.match(l.motivo, /sin lcov/);
  // la base de los archivos nuevos no es lo tocado: un `meets_threshold: false` sobre ella no frena, y no es un verde
  hastaAntesDe(E, 's-t10', 'run-tests', VERDE);
  resultadoDePruebas(E, { threshold: 75, threshold_source: 'por_defecto', threshold_basis: 'new_files', new_files_pct: 20, touched_lines_pct: null, meets_threshold: false });
  r = E.correr('marker.js', ['complete-step', 'run-tests'], 's-t10');
  assert.equal(r.status, 0, r.stderr);
  l = E.log('gates.log').filter((x) => x.name === 'coverage-min').pop();
  assert.equal(l.status, 'no-medido');
  assert.match(l.motivo, /archivos nuevos/);
});

test('T12 CoberturaMinima_Apagada_RevisorCallado @story-9.8 @ac-10', () => {
  const ctx = require(path.join(SCRIPTS, 'lib', 'pipeline-advisor-context.js'));
  assert.equal(ctx.lineaDeCobertura(marcador({ copia: fabrica('improvement') })), 'cobertura mínima: apagada por el modo Mejora');
  assert.equal(ctx.lineaDeCobertura(marcador({ copia: MODOS_ORG['mejora-con-cobertura'] })), null);
  assert.equal(ctx.lineaDeCobertura(marcador()), null);
  // el revisor de pruebas no emite TEST-W2 con esa línea, y sus dos copias de Codex dicen lo mismo
  for (const f of ['agents/tycon-plugin-tests-coverage.md', 'adapters/codex/agents/tycon-plugin-tests-coverage.toml', 'adapters/codex/agents-native/tycon-plugin-tests-coverage.toml']) {
    assert.match(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /cobertura mínima: apagada por el modo/, f);
  }
});

// --- revisión de la historia --------------------------------------------------------------------------------------------

test('T13 RevisionDeLaHistoria_SegunLaCasilla @story-9.8 @ac-11', () => {
  const PR = require(path.join(SCRIPTS, 'lib', 'pipeline-reviewers.js'));
  const R = repoDePrueba();
  // una historia que toca más de seis archivos no es de riesgo bajo: la revisión corre hoy
  const muchos = Array.from({ length: 8 }, (_, i) => `  - src/m${i}.js`).join('\n');
  fs.writeFileSync(R.story, fs.readFileSync(R.story, 'utf8').replace('files_to_modify:\n  - src/a.js', `files_to_modify:\n${muchos}`));
  const home = tmp('rmc-home-');
  const gate = (m) => PR.computeStoryReviewGate({ story: R.story, env: {}, home, marker: m });
  assert.notEqual(PR.computeStoryReviewGate({ story: R.story, env: {}, home, marker: null }).riesgo, 'LOW', 'la historia de la prueba no es de riesgo bajo');
  const deLaHistoria = { repoPath: R.dir, storyPath: R.story };
  const mejora = gate(marcador({ copia: fabrica('improvement'), extra: deLaHistoria }));
  assert.equal(mejora.run, false);
  assert.equal(mejora.motivo, 'modo');
  assert.equal(gate(marcador({ copia: fabrica('new-feature'), extra: deLaHistoria })).run, true);
  assert.equal(gate(null).run, true, 'sin marcador, como hoy');
  // el marcador de otra historia no cuenta
  assert.equal(gate(marcador({ copia: fabrica('improvement'), extra: { repoPath: R.dir, storyPath: path.join(R.dir, 'specs', 'otra.md') } })).run, true);
  // el salteo se registra con ese motivo
  assert.ok(require(path.join(SCRIPTS, 'lib', 'story-review-record.js')).MOTIVOS.includes('modo'));
});

// --- sin registro, como hoy ---------------------------------------------------------------------------------------------

test('T1 Casillas_SinRegistro_ComoHoy @story-9.8 @ac-1', () => {
  const E = entorno({ pantalla: true, modos: false });
  assert.equal(E.arrancar('s-t1').status, 0);
  const m = E.leer('s-t1');
  assert.equal(m.workMode, undefined);
  // la bandera de mutantes no la mira el modo: va al pedido de firma de hoy (escape:no-mutation)
  hastaAntesDe(E, 's-t1', 'run-tests', VERDE);
  const r = E.correr('marker.js', ['complete-step', 'run-tests', '--no-mutation', '--reason', 'x'], 's-t1');
  assert.doesNotMatch(r.stderr, /sólo cambiando de modo|la bandera sobra/, r.stderr);
  assert.notEqual(r.status, 0, 'sin la firma de la persona no saltea');
  assert.match(r.stderr, /firma|ventana/i, r.stderr);
  const OW = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const cmd = `node ${shellPath(path.join(SCRIPTS, 'marker.js'))} complete-step run-tests --no-mutation --reason x`;
  assert.ok(OW.firmasDelComando(cmd, null, { cwd: E.dir, casa: E.casa, sesion: 's-t1' }).includes('escape:no-mutation'), 'pide la firma de hoy');
  // la guía: la del repo
  assert.equal(RM.qaGuideModeFor(m, 'off'), 'off');
  assert.equal(RM.qaGuideModeFor(m, 'auto'), 'auto');
  // la prueba a mano: la de la organización; con `qa.manual_check: required` en el perfil, frena
  const MC = require(path.join(SCRIPTS, 'lib', 'manual-checks.js'));
  const arnes = tmp('rmc-arnes-');
  fs.mkdirSync(path.join(arnes, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(RAIZ, 'scripts', 'lib'), path.join(arnes, 'scripts', 'lib'));
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ qa: { manual_check: 'required' } }));
  const home = tmp('rmc-home-');
  assert.equal(MC.pedida({ marker: m, arnes, home }).prendida, true, 'la organización la pide');
  assert.equal(MC.freno({ storyPath: E.story, storyId: '9.9', runDir: tmp('rmc-run-'), stateDir: tmp('rmc-estado-'), esPantalla: true, marker: m, arnes, home }).status, 'blocked');
  // la revisión de la historia: la regla de riesgo de hoy (esta historia, de un archivo, es de riesgo bajo: saltea)
  const PR = require(path.join(SCRIPTS, 'lib', 'pipeline-reviewers.js'));
  const g = PR.computeStoryReviewGate({ story: E.story, env: {}, home: tmp('rmc-home-'), marker: m });
  assert.equal(g.run, false);
  assert.equal(g.motivo, 'riesgo-bajo');
  // la cobertura sólo avisa: el cierre de las pruebas no la lee
  assert.equal(RM.checkOn(m, 'coverage_min'), null);
});

// --- probar en vivo -----------------------------------------------------------------------------------------------------

test('T14 Matriz_Apagada_NoFrena @story-9.8 @ac-12', () => {
  const E = entorno();
  E.elegirAca('Nueva sin matriz');
  git(E.dir, 'add', '.tycon');
  git(E.dir, 'commit', '-q', '-m', 'el modo de la rama');
  assert.equal(E.arrancar('s-t14').status, 0);
  const m = E.leer('s-t14');
  assert.equal(RM.checkOn(m, 'criteria_matrix'), false);
  let r = E.correr('marker.js', ['update-story-status', E.story, 'done'], 's-t14');
  assert.equal(r.status, 0, `con la corrida viva: ${r.stderr}`);
  assert.equal(RM.checkOnStamp({ storyPath: E.story, marker: null, casilla: 'criteria_matrix' }), false, 'la constancia dice apagada');
  fs.rmSync(E.activo('s-t14'), { force: true });
  r = E.correr('marker.js', ['update-story-status', E.story, 'done'], 's-t14-cierre');
  assert.equal(r.status, 0, `sin corrida viva: ${r.stderr}`);
  // el gancho del commit tampoco recalcula la matriz con la casilla apagada
  const src = fs.readFileSync(path.join(SCRIPTS, 'on-pre-commit.js'), 'utf8');
  assert.match(src, /checkOnStamp\(\{[^}]*casilla: 'criteria_matrix'/);
  // con la corrida viva de la historia, el gancho decide con la casilla de su modo (la tanda que el commit cierra), no
  // con la constancia de todas las tandas: una tanda posterior sin constancia no vuelve a pedir la matriz
  assert.match(src, /vivo && vivo\.workMode\s*\?\s*RMC\.checkOn\(vivo, 'criteria_matrix'\) === false/);
  // Funcionalidad nueva: frena como hoy
  const F = entorno();
  F.elegirAca('Funcionalidad nueva');
  assert.equal(F.arrancar('s-t14b').status, 0);
  assert.equal(RM.checkOnStamp({ storyPath: F.story, marker: null, casilla: 'criteria_matrix' }), true);
  // la constancia no nombra «Revisar el plan» entre sus pasos: sus miradas salen de la copia del modo
  assert.deepEqual(['suposicion_falsa', 'ac_sin_cubrir'].map((casilla) => RM.checkOnStamp({ storyPath: F.story, marker: null, casilla })), [true, false]);
  r = F.correr('marker.js', ['update-story-status', F.story, 'done'], 's-t14b');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /BLOQUEADO/);
});

test('T15 GuiaYPruebaAMano_SegunLasCasillas @story-9.8 @ac-13', () => {
  const MC = require(path.join(SCRIPTS, 'lib', 'manual-checks.js'));
  const nueva = marcador({ copia: fabrica('new-feature') });
  assert.equal(RM.qaGuideModeFor(nueva, 'auto'), 'auto', 'la guía se pide');
  assert.equal(MC.pedida({ marker: nueva }).prendida, false, 'la prueba a mano no, aunque la organización la pida');
  const conMano = marcador({ copia: MODOS_ORG['nueva-con-prueba-a-mano'] });
  assert.equal(RM.qaGuideModeFor(conMano, 'auto'), 'auto');
  assert.equal(MC.pedida({ marker: conMano }).prendida, true);
  // con la guía apagada por el modo de la corrida, `--check --no-tester-guide` saltea los chequeos de la guía (1 a 7 y
  // 11) y deja los de la pantalla; la bandera sola, sin esa corrida, no alcanza
  const E = entorno({ pantalla: true });
  E.elegirAca('Nueva sin guía');
  assert.equal(E.arrancar('s-t15').status, 0);
  const check = (sid, extra) => { const r = E.correr('qa-guide.js', ['--story', E.story, '--check', ...extra], sid); return r.stderr + r.stdout; };
  assert.match(check('s-t15', []), /\(1\) Falta el archivo de pasos-tester/, 'sin la bandera, como hoy');
  const sinGuia = check('s-t15', ['--no-tester-guide']);
  assert.doesNotMatch(sinGuia, /\(1\) Falta|\(4\) Falta|\(11\) Falta/, sinGuia);
  const sinCorrida = check('s-t15-otra', ['--no-tester-guide']);
  assert.match(sinCorrida, /no vale acá/, sinCorrida);
  assert.match(sinCorrida, /\(1\) Falta el archivo de pasos-tester/, 'la bandera sola no apaga la guía');
  // `qa_guide: always` commiteado vuelve a pedir la guía; borrarlo sin commitear no lo afloja (se lee lo commiteado)
  fs.mkdirSync(path.join(E.dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(E.dir, '.tycon', 'advisors.yaml'), 'qa_guide: always\n');
  git(E.dir, 'add', '.tycon/advisors.yaml');
  git(E.dir, 'commit', '-q', '-m', 'la guía siempre');
  fs.writeFileSync(path.join(E.dir, '.tycon', 'advisors.yaml'), '# sin qa_guide\n');
  const conAlways = check('s-t15', ['--no-tester-guide']);
  assert.match(conAlways, /no vale acá/, conAlways);
  assert.match(conAlways, /\(1\) Falta el archivo de pasos-tester/, 'always commiteado pide la guía aunque la carpeta lo borre');
  // si la configuración commiteada no se puede leer, la guía se pide: ante la duda, no se apaga (qa-guide.js y el cierre
  // de «Guardar»)
  git(E.dir, 'rm', '-q', '-f', '.tycon/advisors.yaml');
  git(E.dir, 'commit', '-q', '-m', 'sin qa_guide');
  const roto = path.join(tmp('rmc-roto-'), 'config-rota.js');
  fs.writeFileSync(roto, `require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'config-source.js'))}).textoParaFreno = () => { throw new Error('git roto'); };\n`);
  const conRoto = E.correr('qa-guide.js', ['--story', E.story, '--check', '--no-tester-guide'], 's-t15', { NODE_OPTIONS: `${E.env('s-t15').NODE_OPTIONS} --require ${roto}` });
  assert.match(conRoto.stderr + conRoto.stdout, /\(1\) Falta el archivo de pasos-tester/, `sin poder leer qa_guide, la guía se pide: ${conRoto.stderr}`);
  const CS = require(path.join(SCRIPTS, 'lib', 'config-source.js'));
  const original = CS.textoParaFreno;
  CS.textoParaFreno = () => { throw new Error('git roto'); };
  try { assert.equal(require(path.join(SCRIPTS, 'lib', 'marker-complete-step.js')).modoDeLaGuiaDelRepo(E.dir), 'always'); } finally { CS.textoParaFreno = original; }
  // el gancho del commit busca la corrida por la sesión del evento, no por la del ambiente
  const buscar = (conEvento) => spawnSync(process.execPath, ['-e', [
    `const h = require(${JSON.stringify(path.join(SCRIPTS, 'on-pre-commit.js'))});`,
    conEvento ? "h.fijarSesionDelEvento('s-t15');" : '',
    `process.stdout.write(String(Boolean(h.marcadorDeLaHistoria(${JSON.stringify(E.story)}))));`,
  ].join('\n')], { encoding: 'utf8', env: E.env('otra-sesion'), cwd: E.dir });
  assert.equal(buscar(true).stdout, 'true', buscar(true).stderr);
  assert.equal(buscar(false).stdout, 'false', 'sin la sesión del evento, la del ambiente (otra) no tiene la corrida');
  // y `main` toma la sesión del evento antes de decidir nada
  assert.match(fs.readFileSync(path.join(SCRIPTS, 'on-pre-commit.js'), 'utf8'), /const event = readEvent\(\);[\s\S]{0,120}sesionDelEvento = event\.session_id/);
  // el cierre de «Guardar» las pide por esas funciones, y los cuatro lugares de la prueba a mano por `pedida`
  const src = (f) => fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
  assert.match(src('lib/marker-complete-step.js'), /qaGuideModeFor\(marker/);
  assert.match(src('lib/marker-complete-step.js'), /freno\(\{[^}]*marker[,\s}]/);
  assert.match(src('lib/marker-signatures.js'), /mc\.pedida\(\{ marker/);
  assert.match(src('qa-guide.js'), /\.pedida\(\{ marker/);
  assert.doesNotMatch(src('lib/manual-checks.js').slice(src('lib/manual-checks.js').indexOf('function preparar')), /^\s*if \(!prendida\(/m);
});

// --- banderas -----------------------------------------------------------------------------------------------------------

test('T16 Banderas_NoApaganLaCasilla @story-9.8 @ac-14', () => {
  const E = entorno();
  E.elegirAca('Mejora');
  assert.equal(E.arrancar('s-t16').status, 0);
  hastaAntesDe(E, 's-t16', 'run-tests', VERDE);
  const antes = fs.readFileSync(E.activo('s-t16'), 'utf8');
  const negadas = [
    ['complete-step', 'run-tests', '--no-mutation', '--reason', 'x'],
    ['complete-step', 'implement', '--no-atdd', '--reason', 'x'],
    ['set-flag', 'atddBypass', 'true', '--reason', 'x'],
  ];
  for (const args of negadas) {
    const r = E.correr('marker.js', args, 's-t16');
    assert.equal(r.status, 1, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, /con el modo Mejora, .* no se saltea: sólo cambiando de modo/, r.stderr);
    assert.doesNotMatch(r.stderr, /sign-atdd-skip|escape:no-mutation/, r.stderr);
    assert.equal(fs.readFileSync(E.activo('s-t16'), 'utf8'), antes, 'no se escribió nada');
  }
  assert.equal(E.log('gates.log').filter((l) => l.name === 'mode-check-flag-refused').length, 3);
  // con la casilla apagada, la bandera sobra y sigue, sin firma
  const F = entorno();
  F.elegirAca('Nueva sin mutantes');
  assert.equal(F.arrancar('s-t16b').status, 0);
  hastaAntesDe(F, 's-t16b', 'run-tests', VERDE);
  const r = F.correr('marker.js', ['complete-step', 'run-tests', '--no-mutation', '--reason', 'x'], 's-t16b');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /la bandera sobra/);
  assert.ok(!F.log('bypass.log').some((l) => l.kind === 'MUTATION_BYPASS'), 'sin MUTATION_BYPASS');
  // el modo cambió a mitad (de una casilla apagada a una prendida): la bandera se decide con el modo releído, no con el
  // del marcador en disco, y se rechaza; el chequeo no se saltea
  elegir({ casa: F.casa, dir: F.dir, nombre: 'Funcionalidad nueva' });
  hastaAntesDe(F, 's-t16b', 'run-tests', VERDE);
  const cambio = F.correr('marker.js', ['complete-step', 'run-tests', '--no-mutation', '--reason', 'x'], 's-t16b', { TYCON_MUTATION_CHECK: '' });
  assert.equal(cambio.status, 1, cambio.stderr);
  assert.match(cambio.stderr, /no se saltea: sólo cambiando de modo/, cambio.stderr);
  assert.equal(F.log('bypass.log').filter((l) => l.kind === 'MUTATION_BYPASS').length, 0, 'sin MUTATION_BYPASS');
  // la rama cambió y el registro dejó de contar (sin modo): la bandera vuelve a pedir la firma de hoy, no sobra
  const R2 = entorno();
  R2.elegirAca('Nueva sin mutantes');
  assert.equal(R2.arrancar('s-t16d').status, 0);
  hastaAntesDe(R2, 's-t16d', 'run-tests', VERDE);
  git(R2.dir, 'checkout', '-q', '-b', 'wt/otra');
  const sinModo = R2.correr('marker.js', ['complete-step', 'run-tests', '--no-mutation', '--reason', 'x'], 's-t16d', { TYCON_MUTATION_CHECK: '' });
  assert.notEqual(sinModo.status, 0, sinModo.stderr);
  assert.doesNotMatch(sinModo.stderr, /la bandera sobra/, sinModo.stderr);
  assert.equal(R2.log('bypass.log').filter((l) => l.kind === 'MUTATION_BYPASS').length, 0, 'sin firma no saltea');
  // el chequeo de mutantes tampoco acepta la bandera con la casilla prendida, aunque le llegue
  const { runMutationGate } = require(path.join(SCRIPTS, 'lib', 'mutation-gate.js'));
  let corrio = false;
  runMutationGate({ marker: marcador({ copia: fabrica('new-feature'), extra: { repoPath: F.dir, storyPath: F.story } }), opts: ['--no-mutation'],
    appendLog: () => {}, log: () => {}, env: {}, destinosDe: () => [F.dir], invokeCheck: () => { corrio = true; return { code: 0, result: { verdict: 'OK', killed: 1, total: 1, survived: [] } }; } });
  assert.equal(corrio, true, 'con la casilla prendida, --no-mutation no saltea el chequeo');
  // el chequeo previo de la ventana de permiso tampoco pide la firma (H10); sin modo, sí
  const OW = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const cmd = `node ${shellPath(path.join(SCRIPTS, 'marker.js'))} complete-step run-tests --no-mutation --reason x`;
  assert.ok(!OW.firmasDelComando(cmd, null, { cwd: F.dir, casa: F.casa, sesion: 's-t16b' }).includes('escape:no-mutation'), 'casilla apagada: sin firma');
  const H = entorno({ modos: false });
  assert.equal(H.arrancar('s-t16c').status, 0);
  assert.ok(OW.firmasDelComando(cmd, null, { cwd: H.dir, casa: H.casa, sesion: 's-t16c' }).includes('escape:no-mutation'), 'sin modo: la firma de hoy');
});

// --- el pedido y un modo sin historia -----------------------------------------------------------------------------------

test('T17 PrLine_ControlesQueNoTuvo @story-9.8 @ac-15', () => {
  const E = entorno();
  E.elegirAca('Mejora');
  const prLine = () => WMC.prLine({ repo: E.dir, casa: E.casa }).lines;
  let lines = prLine();
  assert.ok(lines.includes('Controles que este modo no tiene: segunda revisión de la historia, un mínimo de código probado'), lines.join('\n'));
  assert.ok(lines.includes('Controles medidos: no medido en esta máquina'), lines.join('\n'));
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(E.casa);
  fs.mkdirSync(estado, { recursive: true });
  const repo = fs.realpathSync(E.dir);
  fs.writeFileSync(path.join(estado, 'gates.log'), [
    { name: 'coverage-min', status: 'no-medido', repo, rama: 'wt/a', motivo: 'sin lcov' },
    { name: 'mutation', status: 'warn-survivors', repo: '/otro/hermano', repo_corrida: repo, rama: 'wt/a', total: 5, survived: 2 },
    { name: 'mutation', status: 'warn-no-mutants', repo, repo_corrida: repo, rama: 'wt/otra', reason: 'otra rama' },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  lines = prLine();
  assert.ok(lines.includes('un mínimo de código probado: no medido (sin lcov)'), lines.join('\n'));
  assert.ok(lines.includes('Mutantes que sobrevivieron: 2 de 5'), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('otra rama')), 'ninguno de otra rama');
  // lo que cuenta es el ÚLTIMO chequeo de cada repo medido: uno posterior limpio borra los sobrevivientes y el «no
  // medido» de antes; dos repos medidos en el mismo chequeo suman sus sobrevivientes
  const escribir = (renglones) => fs.writeFileSync(path.join(estado, 'gates.log'), renglones.map((l) => JSON.stringify(l)).join('\n') + '\n');
  escribir([
    { name: 'mutation', status: 'warn-survivors', repo, repo_corrida: repo, rama: 'wt/a', total: 5, survived: 2 },
    { name: 'mutation', status: 'warn-no-mutants', repo: '/otro/hermano', repo_corrida: repo, rama: 'wt/a', reason: 'sin mutantes' },
    { name: 'coverage-min', status: 'no-medido', repo, rama: 'wt/a', motivo: 'sin lcov' },
    { name: 'mutation', status: 'pass', repo, repo_corrida: repo, rama: 'wt/a', total: 6, survived: 0 },
    { name: 'mutation', status: 'pass', repo: '/otro/hermano', repo_corrida: repo, rama: 'wt/a', total: 2, survived: 0 },
    { name: 'coverage-min', status: 'cumple', repo, rama: 'wt/a' },
  ]);
  lines = prLine();
  assert.ok(!lines.some((l) => /sobrevivieron|no medido \(/.test(l)), `el último chequeo limpio borra lo de antes: ${lines.join('\n')}`);
  escribir([
    { name: 'mutation', status: 'warn-survivors', repo: '/otro/hermano', repo_corrida: repo, rama: 'wt/a', total: 3, survived: 1 },
    { name: 'mutation', status: 'warn-survivors', repo, repo_corrida: repo, rama: 'wt/a', total: 5, survived: 2 },
  ]);
  lines = prLine();
  assert.ok(lines.includes('Mutantes que sobrevivieron: 3 de 8'), `suma los repos del mismo chequeo: ${lines.join('\n')}`);
  const F = entorno();
  F.elegirAca('Funcionalidad nueva');
  const fl = WMC.prLine({ repo: F.dir, casa: F.casa }).lines;
  // «lo aprueba una persona» apagada es un control que el modo no tiene; las miradas apagadas no (dice cuáles corrieron)
  assert.ok(fl.includes('Controles que este modo no tiene: lo aprueba una persona, un mínimo de código probado, prueba a mano por una persona'), fl.join('\n'));
});

test('T18 ChecksOf_SinHistoria_NoAplica @story-9.8 @ac-16', () => {
  const orden = WM.MODE_CHECKS.filter((c) => !c.onlyData).map((c) => c.id);
  const chico = RM.checksOf(fabrica('small-change'));
  assert.deepEqual(chico.map((c) => c.id), orden, 'en el orden de MODE_CHECKS');
  for (const c of chico) assert.ok(c.nombre && c.paso, JSON.stringify(c));
  // las miradas, «lo aprueba una persona» y las integraciones no necesitan historia: en un modo sin historia dicen «no», no
  // «no aplica»
  const integraciones = ['time_tracking', 'card_active', 'close_notice', 'status_comment'];
  const sinHistoriaTambien = ['ac_sin_cubrir', 'suposicion_falsa', 'riesgo_sin_defensa', 'prueba_que_falta', 'demasiado_complicado', 'by_person',
    'screen_mockup', 'coverage_min', 'ci_fix', 'final_summary', ...integraciones];
  assert.deepEqual(chico.filter((c) => c.estado === 'no-aplica').map((c) => c.id), orden.filter((id) => !sinHistoriaTambien.includes(id)));
  assert.equal(chico.find((c) => c.id === 'coverage_min').estado, 'no');
  assert.equal(RM.checksOf(MODOS_ORG['chico-con-cobertura']).find((c) => c.id === 'coverage_min').estado, 'si');
  // lo que no aplica sale de si hubo historia, no del modo
  const deEstado = (copia, conHistoria) => RM.checksOf(copia, { conHistoria }).filter((c) => c.estado === 'no-aplica').map((c) => c.id);
  assert.deepEqual(deEstado(fabrica('small-change'), true), []);
  assert.deepEqual(deEstado(fabrica('improvement'), false), chico.filter((c) => c.estado === 'no-aplica').map((c) => c.id));
  const mejora = RM.checksOf(fabrica('improvement'));
  assert.ok(!mejora.some((c) => c.estado === 'no-aplica'), 'un modo con historia no tiene no-aplica');
  assert.deepEqual(mejora.filter((c) => c.estado === 'si').map((c) => c.id), ['by_person', 'tests_first', 'screen_mockup', 'mutation', 'ci_fix', 'final_summary', ...integraciones]);
  // la maqueta apagada es un control que el modo no tiene, también sin historia
  const sinMaqueta = fabrica('small-change');
  sinMaqueta.steps.implement.checks.screen_mockup = false;
  assert.equal(RM.checksOf(sinMaqueta).find((c) => c.id === 'screen_mockup').estado, 'no');
  const E = entorno();
  E.elegirAca('Cambio chico', { historia: null });
  const lines = WMC.prLine({ repo: E.dir, casa: E.casa }).lines;
  const noAplican = lines.find((l) => l.startsWith('No aplican sin historia: '));
  assert.equal(noAplican, `No aplican sin historia: ${chico.filter((c) => c.estado === 'no-aplica').map((c) => c.nombre).join(', ')}`, lines.join('\n'));
  // las seis que no aplican no se cuentan como controles que no tiene; la cobertura mínima apagada, sí
  assert.ok(lines.includes('Controles que este modo no tiene: un mínimo de código probado'), lines.join('\n'));
});

// T3 ChecksOf_CiFix
// 🔴 Falla con: «arreglar la verificación sola» que sale «no aplica» en un modo sin historia (el rojo le llega igual), o
//    que no se puede apagar en un modo de la organización.
test('T3 ChecksOf_CiFix @story-9.11 @ac-3', () => {
  for (const id of ['new-feature', 'improvement', 'small-change', 'urgent']) {
    assert.equal(RM.checksOf(fabrica(id)).find((c) => c.id === 'ci_fix').estado, 'si', id);
  }
  const apagada = conCasillas('small-change', 'chico-sin-arreglo', 'Chico sin arreglo', { ci_fix: false });
  assert.equal(RM.checksOf(apagada).find((c) => c.id === 'ci_fix').estado, 'no');
  const m = (modo) => ({ storyId: '9.9', workMode: { id: modo.id, pasos: RM.stepsFor(modo), checks: Object.fromEntries(RM.checksOf(modo).map((c) => [c.id, c.estado === 'si'])) } });
  assert.equal(RM.checkOn(m(fabrica('urgent')), 'ci_fix'), true);
  assert.equal(RM.checkOn(m(apagada), 'ci_fix'), false);
  assert.equal(RM.checkOn({ storyId: '9.9' }, 'ci_fix'), null, 'sin modo, como hoy');
});

// Step11_ResumenFinal_SegunLaCasilla
// 🔴 Falla con: un cierre que pide los dos renglones sin mirar la casilla (sale también sin modos, o en «Urgencia»), o un
//    texto que ya no nombra la casilla que lee: el agente no tendría de dónde saber si van.
test('Step11_ResumenFinal_SegunLaCasilla @story-9.11 @ac-4', () => {
  const texto = fs.readFileSync(path.join(SCRIPTS, '..', 'steps', 'step-11-prepare-commit.md'), 'utf8');
  const cierre = texto.slice(texto.indexOf('## Output del pipeline al usuario'), texto.indexOf('**Reglas del cierre:**'));
  assert.match(cierre, /- Lo más difícil de deshacer:/);
  assert.match(cierre, /- Lo que decidí sin preguntarte:/);
  assert.match(cierre, /marker\.js get/, 'dice cómo leer el modo');
  assert.match(cierre, /checks\.final_summary/, 'nombra la casilla que lee');
  assert.match(cierre, /Sin `workMode`, o con\s+`false`, el cierre no los lleva/, 'sin modos, como hoy');
  // la casilla que nombra el texto existe y está donde la busca el agente
  assert.equal(WM.MODE_CHECKS.find((c) => c.id === 'final_summary').step, 'prepare-commit');
  const m = (id) => ({ storyId: '9.9', workMode: { id, pasos: RM.stepsFor(fabrica(id)), checks: Object.fromEntries(RM.checksOf(fabrica(id)).map((c) => [c.id, c.estado === 'si'])) } });
  assert.deepEqual(['new-feature', 'improvement', 'small-change', 'urgent'].map((id) => RM.checkOn(m(id), 'final_summary')), [true, true, true, false]);
});

// --- quién aprueba el plan y qué miradas lo revisan: las casillas del modo, que deciden y se ven ----------------------

const SEIS = ['ac_sin_cubrir', 'suposicion_falsa', 'riesgo_sin_defensa', 'prueba_que_falta', 'demasiado_complicado', 'by_person'];
const DEL_PLAN = WM.MODE_CHECKS.filter((c) => SEIS.includes(c.id));
const prendidas = (m) => SEIS.filter((c) => RM.checkOn(m, c, { log: () => {} }));

// CheckOn_MiradasYQuienAprueba_LasDelModo
// 🔴 Falla con: una mirada que la corrida lee siempre apagada, porque «Revisar el plan» corre adentro de «Aprobar el plan»
//    y no figura entre los pasos de la corrida.
test('CheckOn_MiradasYQuienAprueba_LasDelModo @story-9.10 @ac-22 @ac-25', () => {
  assert.deepEqual(DEL_PLAN.map((c) => c.id), SEIS, 'las seis, en el orden de MODE_CHECKS');
  const nueva = marcador({ copia: fabrica('new-feature') });
  assert.deepEqual(prendidas(nueva), ['suposicion_falsa', 'demasiado_complicado']);
  assert.deepEqual(['improvement', 'small-change', 'urgent'].map((id) => prendidas(marcador({ copia: fabrica(id) }))), [['by_person'], [], []]);
  // un marcador de antes, sin las casillas: con el paso prendido, cerrado y anotado; con el paso apagado, no corre
  const renglones = [];
  const viejo = (id) => { const m = marcador({ copia: fabrica(id) }); m.workMode.checks = { mutation: true }; return m; };
  assert.equal(RM.checkOn(viejo('new-feature'), 'ac_sin_cubrir', { log: (l) => renglones.push(l) }), true);
  assert.deepEqual(renglones.map((l) => [l.name, l.casilla]), [['mode-checks-missing', 'ac_sin_cubrir']]);
  assert.equal(RM.checkOn(viejo('improvement'), 'ac_sin_cubrir', { log: () => assert.fail('no falta: no corre') }), false);
  assert.equal(RM.checkOn({ storyId: '9.9' }, 'by_person'), null, 'sin modo, como hoy');
});

// LasSeis_CuentanEnElPedidoYLaSubida
// 🔴 Falla con: una de las seis que el modo guarda y que no se ve o no se firma: el pedido no dice qué miró la revisión,
//    apagar una mirada no cuenta como bajar, o «lo aprueba una persona» cuenta y pasar de «Mejora» a «Funcionalidad
//    nueva» deja de ser subir.
test('LasSeis_CuentanEnElPedidoYLaSubida @story-9.10 @ac-16 @ac-25', () => {
  assert.deepEqual(DEL_PLAN.filter((c) => c.onlyData).map((c) => c.id), [], 'ninguna queda como dato solo');
  const otra = conCasillas('new-feature', 'nueva-otra-mirada', 'Nueva otra mirada', { demasiado_complicado: false, ac_sin_cubrir: true, by_person: true });
  // se ven: cada una entre las casillas del modo, con su nombre
  for (const copia of [...WM.FACTORY_MODES, otra]) {
    const nombres = RM.checksOf(copia).map((c) => c.nombre);
    for (const c of DEL_PLAN) assert.ok(nombres.includes(c.name), `${copia.id}: ${c.name}`);
  }
  // subir: «lo aprueba una persona» no cuenta (Mejora → Funcionalidad nueva sigue siendo subir); una mirada sí
  assert.equal(WMC.sube(fabrica('improvement'), fabrica('new-feature')), true);
  assert.equal(WMC.sube(otra, fabrica('new-feature')), false, 'apagar «criterio sin cubrir» es bajar');
  assert.equal(WMC.sube(fabrica('new-feature'), otra), false, 'apagar «demasiado complicado» es bajar');
  assert.equal(WMC.sube(fabrica('new-feature'), fabrica('improvement')), false);
  const E = entorno();
  E.elegirAca('Funcionalidad nueva');
  const r = E.arrancar('s-pedido');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(prendidas(E.leer('s-pedido')), ['suposicion_falsa', 'demasiado_complicado'], 'la corrida las guarda');
  // el pedido dice qué miró la revisión, y no lista las miradas apagadas como controles que faltan
  const lines = WMC.prLine({ repo: E.dir, casa: E.casa }).lines;
  assert.ok(lines.includes('Qué miró la revisión del plan: no medido en esta máquina; el modo pide mirada: suposición falsa, mirada: demasiado complicado'), lines.join('\n'));
  const faltan = lines.find((l) => l.startsWith('Controles que este modo no tiene')) || '';
  for (const c of DEL_PLAN.filter((x) => x.lens)) assert.ok(!faltan.includes(c.name), faltan);
  assert.ok(faltan.includes('lo aprueba una persona'), faltan);
});
