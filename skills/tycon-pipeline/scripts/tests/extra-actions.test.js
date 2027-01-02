#!/usr/bin/env node
'use strict';
// extra-actions.test.js — las acciones extra antes y después de un paso (lib/extra-actions.js): la acción en su paquete,
// los momentos de una corrida con historia, cómo corre, qué es fallar, el freno de edición, el renglón del pedido, la
// guía y el ejemplo.
//
// El registro del modo se escribe con `record` de scripts/lib/work-mode-choice.js (`live: true`) y un click anotado de
// verdad en la casa de prueba, como en run-mode.test.js. Los paquetes viven en una carpeta temporal, que hace de carpeta
// del arnés (lib/harness-packs-stub.js), activos por la configuración de la casa de prueba. `TYCON_PACKS_DIR` apunta a otra,
// vacía: ninguna prueba la necesita. Ninguna acción corre fuera de la casa y los repos de prueba.
//
// stable-data: sin red; cada prueba arma su casa, su repo de git, sus paquetes y su perfil en temporales.
// Correr: node --test skills/tycon-pipeline/scripts/tests/extra-actions.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const EA_PATH = path.join(SCRIPTS, 'lib', 'extra-actions.js');
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const packs = require(path.join(SCRIPTS, 'lib', 'packs.js'));
const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { llave } = require('./lib/mode-run.js');
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');
const PACKS_STUB = path.join(__dirname, 'lib', 'harness-packs-stub.js');
const EA = () => require(EA_PATH);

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

// --- el paquete de prueba (Given/Fixture) -----------------------------------------------------------------------------

// una sola acción de prueba con su modo en la última palabra; `EA_COUNT` (si está) junta una línea por corrida
const ACCION_JS = `'use strict';
const fs = require('fs');
const path = require('path');
const modo = process.argv[2];
if (process.env.EA_COUNT) fs.appendFileSync(process.env.EA_COUNT, modo + '\\n');
if (modo === 'exit-zero') process.exit(0);
if (modo === 'exit-one') process.exit(1);
if (modo === 'exit-two') process.exit(2);
if (modo === 'exit-three') process.exit(3);
if (modo === 'sleep') { const fin = Date.now() + 5000; while (Date.now() < fin) { /* espera */ } process.exit(0); }
if (modo === 'create-file') { fs.writeFileSync(path.join(process.env.TYCON_REPO_DIR, 'CREADO.txt'), 'x'); process.exit(0); }
if (modo === 'kill-self') process.kill(process.pid, 'SIGKILL');
if (modo === 'commit-file') {
  const repo = process.env.TYCON_REPO_DIR;
  fs.writeFileSync(path.join(repo, 'COMMIT.txt'), 'x');
  const git = (...a) => require('child_process').execFileSync('git', ['-C', repo, '-c', 'user.name=Accion', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...a]);
  git('add', 'COMMIT.txt');
  git('commit', '-q', '--no-verify', '-m', 'la acción');
  process.exit(0);
}
if (modo === 'flag-file') process.exit(fs.existsSync(process.env.EA_FLAG || '/no/existe') ? 0 : 1);
if (modo === 'dump-env') {
  const out = process.env.TYCON_ACTION_OUT;
  fs.writeFileSync(path.join(out, 'dump.json'), JSON.stringify({
    argv: process.argv.slice(2), cwd: process.cwd(), env: {
      TYCON_HARNESS_DIR: process.env.TYCON_HARNESS_DIR, TYCON_REPO_DIR: process.env.TYCON_REPO_DIR,
      TYCON_PACK_DIR: process.env.TYCON_PACK_DIR, TYCON_ACTION_OUT: out, TYCON_ACTION_CONTEXT: process.env.TYCON_ACTION_CONTEXT },
    contexto: JSON.parse(fs.readFileSync(process.env.TYCON_ACTION_CONTEXT, 'utf8')) }));
  process.stdout.write('hola desde la acción\\n');
  process.exit(0);
}
process.exit(9);
`;
const accion = (id, modo, extra = {}) => ({ id, name: extra.name || id.replace(/-/g, ' '), run: ['node', 'TYCON_PACK_DIR/actions/accion.js', modo, ...(extra.palabras || [])], ...(extra.tope ? { timeoutSeconds: extra.tope } : {}) });
const ACCIONES_DE_PRUEBA = [
  accion('exit-zero', 'exit-zero'), accion('exit-one', 'exit-one'), accion('exit-two', 'exit-two'), accion('exit-three', 'exit-three'),
  accion('sleep', 'sleep', { tope: 1 }), accion('create-file', 'create-file'), accion('flag-file', 'flag-file'),
  accion('other-flag-file', 'flag-file'), accion('kill-self', 'kill-self'), accion('commit-file', 'commit-file'),
  // lee las carpetas del ambiente adentro de su código: esas palabras no se reemplazan
  { id: 'env-code', name: 'env code', run: ['node', '-e', "if (!process.env.TYCON_REPO_DIR || process.argv[1] !== 'TYCON_REPO_DIR_SUFFIX') process.exit(7)", 'TYCON_REPO_DIR_SUFFIX'] },
  accion('dump-env', 'dump-env', { palabras: ['a;touch PWNED', 'TYCON_REPO_DIR', 'TYCON_HARNESS_DIR'] }),
];

/** Una carpeta de paquetes con `acciones-de-prueba` (sin revisores: D5) y, si se pide, otros. */
function carpetaDePaquetes({ acciones = ACCIONES_DE_PRUEBA, otros = {} } = {}) {
  const dir = tmp('ea-packs-');
  const escribir = (nombre, json, conAccion = true) => {
    fs.mkdirSync(path.join(dir, nombre, 'actions'), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: `paquete ${nombre} de prueba`, ...json }, null, 2));
    if (conAccion) fs.writeFileSync(path.join(dir, nombre, 'actions', 'accion.js'), ACCION_JS);
  };
  escribir('acciones-de-prueba', { extraActions: acciones });
  for (const [nombre, json] of Object.entries(otros)) escribir(nombre, json);
  return dir;
}

// --- el modo, el registro y el repo (como run-mode.test.js) ----------------------------------------------------------

const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
/** Una copia de un modo de fábrica con las acciones `{ '<paso>.<momento>': [renglones] }`. */
function conAcciones(base, id, name, acciones, cambios = {}) {
  const m = { ...fabrica(base), id, name, default: false };
  for (const [paso, v] of Object.entries(cambios)) m.steps[paso] = { ...m.steps[paso], ...v };
  for (const [clave, renglones] of Object.entries(acciones)) {
    const [paso, momento] = clave.split('.');
    m.steps[paso].actions = { ...m.steps[paso].actions, [momento]: renglones };
  }
  return m;
}
const a = (id, frena) => ({ action: `acciones-de-prueba/${id}`, ...(frena === undefined ? {} : { stop_on_fail: frena }) });

function perfil(work_modes) {
  const dir = tmp('ea-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
  return dir;
}

function repoDePrueba({ rama = 'wt/a', historia = 'specs/story-9.9-prueba.md', advisors = null, pipelines = null } = {}) {
  const origin = tmp('ea-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('ea-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  if (advisors) { fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true }); fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), advisors); }
  fs.writeFileSync(path.join(dir, historia), [
    '---', 'story: "9.9"', 'title: "prueba"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js',
    ...(pipelines ? ['pipelines:', ...pipelines.flatMap((t) => [`  - name: ${t}`, '    status: pending'])] : []),
    '---', '# Story 9.9', '', '## Acceptance Criteria', '', '1. hace algo', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  // la carpeta de las ejecuciones no cuenta como cambio del repo
  fs.writeFileSync(path.join(dir, '.gitignore'), '.advisors/\n');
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
function elegir({ casa, dir, tree, nombre, tanda = null, sesion = 'ses-ea' }) {
  reloj += 60000;
  const ahora = reloj;
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, historia: '9.9', repo: dir };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, nombre, ahora - 30000);
  const r = WMC.record(o);
  assert.ok(r.ok, `registró ${nombre}: ${r.motivo}`);
  return r.registro;
}

/** Una casa de prueba con todos los paquetes instalados activos en su configuración. */
function casaConPaquetes() {
  const casa = tmp('ea-casa-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ packs: { default: 'all' } }));
  return casa;
}

/**
 * La casa, el repo, los paquetes y cómo correr los guiones del pipeline en ese mundo. Con `modos`, los guiones corren con
 * los modos de trabajo prendidos (true) o apagados (false), sea cual sea el día (modes-launch.js); sin él, como estén.
 */
function entorno(opts = {}) {
  const casa = casaConPaquetes();
  const previas = opts.modos === undefined ? process.env.NODE_OPTIONS : llave({ dir: casa, prendida: opts.modos }).NODE_OPTIONS;
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'tycon-harness'));
  const R = repoDePrueba(opts);
  const packsDir = opts.packsDir || carpetaDePaquetes();
  const vacia = tmp('ea-vacia-');
  const cuenta = path.join(casa, 'cuenta.txt');
  const env = (sid, extra = {}) => ({
    ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: '0',
    TYCON_PACKS_DIR: vacia, TYCON_PACKS_DEFAULT: '', EA_COUNT: cuenta, EA_FLAG: path.join(casa, 'bandera'),
    TYCON_TEST_ACCOUNT_HOME: casa, TYCON_TEST_HARNESS_PACKS: packsDir,
    NODE_OPTIONS: `${previas || ''} --require ${STUB} --require ${PACKS_STUB}`.trim(), ...extra,
  });
  const correr = (script, args, sid, extra = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env: env(sid, extra), input: '', cwd: R.dir });
  const estado = () => require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  const activo = (sid) => path.join(estado(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m));
  const log = (f) => { try { return fs.readFileSync(path.join(estado(), f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
  const arrancar = (sid, extra = []) => correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous', ...extra], sid);
  const corridas = () => { try { return fs.readFileSync(cuenta, 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };
  const resultados = (sid) => { try { return JSON.parse(fs.readFileSync(path.join(leer(sid).runDir, 'extra-actions.json'), 'utf8')); } catch (_) { return null; } };
  /** El marcador como si los pasos `hechos` ya estuvieran cerrados (los demás del modo, pendientes). */
  const avanzar = (sid, hechos) => {
    const m = leer(sid);
    const pasos = m.workMode ? m.workMode.pasos : S.STEPS.map((s) => s.id);
    // con «Aprobar el plan» hecho, la ejecución trae su aprobación anotada
    const aprobado = hechos.includes('approve-plan') && !m.planApproval ? { planApproval: { mode: 'user', text: 'aprobado en la prueba', at: '2026-05-01T09:00:00.000Z' } } : {};
    escribir(sid, { ...m, ...aprobado, stepsCompleted: hechos, stepsPending: pasos.filter((id) => !hechos.includes(id) && !S.byId(id).flag) });
  };
  return { casa, packsDir, cuenta, ...R, correr, leer, escribir, log, arrancar, corridas, resultados, avanzar, estado, env };
}

/** En este proceso, `dir` es la carpeta de paquetes del arnés, con todos activos (las pruebas de unidad). */
const CASA_DE_UNIDAD = casaConPaquetes();
function conPaquetes(dir, fn) {
  const nuevas = { HOME: CASA_DE_UNIDAD, USERPROFILE: CASA_DE_UNIDAD, TYCON_HOME: '', TYCON_PROFILE: '0' };
  const antes = Object.fromEntries(Object.keys(nuevas).map((k) => [k, process.env[k]]));
  const delArnes = packs.harnessPacksDir;
  Object.assign(process.env, nuevas);
  packs.harnessPacksDir = () => dir;
  packs.resetCache();
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    packs.harnessPacksDir = delArnes;
    packs.resetCache();
  }
}

/** Un momento corrido en este proceso, con su carpeta y sus renglones de gates.log en memoria. */
function correrMomento({ repo, paso = 'implement', momento = 'after', lista, packsDir = carpetaDePaquetes(), soloPendientes = false, base = null, filtro = 'todas' }) {
  const renglones = [];
  const carpeta = base || tmp('ea-run-');
  const r = conPaquetes(packsDir, () => EA().runMoment({
    repo, paso, momento, lista, dir: path.join(carpeta, 'extra-actions'), resultsFile: path.join(carpeta, 'extra-actions.json'),
    contexto: { modo: { id: 'improvement', nombre: 'Mejora' }, rama: 'wt/a', tanda: null, historia: '9.9', sesion: 's-u' },
    log: (l) => renglones.push(l), soloPendientes, filtro,
  }));
  return { ...r, renglones, carpeta };
}

// --- la acción, en su paquete ------------------------------------------------------------------------------------------

test('T1 Packs_ExtraActions_Vocabulario @story-9.14 @ac-1', () => {
  assert.ok(packs.VOCABULARIO.manifiesto.includes('extraActions'), 'la clave está en el vocabulario');
  const dir = carpetaDePaquetes({ acciones: [
    accion('bien', 'exit-zero'),
    { id: 'sin-run', name: 'Sin run' },
    { ...accion('tope-largo', 'exit-zero'), timeoutSeconds: 900 },
    accion('con-tope', 'exit-zero', { tope: 30 }),
  ] });
  const R = repoDePrueba();
  const r = conPaquetes(dir, () => {
    const cargados = packs.cargarPaquetes({ packsDir: dir, banderas: packs.BANDERAS });
    assert.equal(cargados.length, 1, 'carga sin PackError');
    assert.equal(cargados[0].acciones.length, 4, 'las acciones crudas, también las rotas');
    return EA().available(R.dir);
  });
  assert.equal(r.error, undefined);
  const por = Object.fromEntries(r.acciones.map((x) => [x.id, x]));
  assert.equal(por.bien.disponible, true);
  assert.equal(por.bien.topeS, 120, 'sin tope, 120');
  assert.equal(por['con-tope'].topeS, 30);
  assert.equal(por['sin-run'].disponible, false);
  assert.match(por['sin-run'].motivo, /run/);
  assert.equal(por['tope-largo'].disponible, false);
  assert.match(por['tope-largo'].motivo, /timeoutSeconds/);
  for (const x of [por['sin-run'], por['tope-largo']]) assert.equal(EA().actionProblem(x.crudo) !== null, true);
  // el largo del nombre se cuenta en NFC, como el de los modos: un pack.json guardado en NFD vale igual
  const nombre = 'Anotación rápida del paso en el pedido 1';
  assert.equal(EA().actionProblem({ id: 'x', name: nombre.normalize('NFC'), run: ['node'] }), null);
  assert.equal(EA().actionProblem({ id: 'x', name: nombre.normalize('NFD'), run: ['node'] }), null);
  // un id repetido en un paquete: ninguna de las dos está disponible (ni en la corrida ni en `try`)
  const dup = carpetaDePaquetes({ acciones: [accion('dup', 'exit-zero', { name: 'dup primera' }), accion('dup', 'exit-one', { name: 'dup segunda' })] });
  const d = conPaquetes(dup, () => EA().available(R.dir));
  assert.deepEqual(d.acciones.map((x) => [x.ref, x.disponible]), [['acciones-de-prueba/dup', false], ['acciones-de-prueba/dup', false]]);
  assert.match(d.acciones[0].motivo, /id «dup» está repetido/);
  const t = spawnSync(process.execPath, [EA_PATH, 'try', '--pack-dir', path.join(dup, 'acciones-de-prueba'), '--action', 'dup', '--step', 'plan', '--moment', 'after', '--repo', R.dir], { encoding: 'utf8' });
  assert.equal(t.status, 1, t.stdout + t.stderr);
  assert.match(t.stdout, /repetido/);
});

test('T5 ExtraActions_SoloPaquetesActivos @story-9.14 @ac-5', () => {
  const dir = carpetaDePaquetes({ otros: { otro: { extraActions: [accion('suya', 'exit-zero')] } } });
  const restringido = repoDePrueba({ advisors: 'packs: [otro]\n' });
  const libre = repoDePrueba();
  const r1 = conPaquetes(dir, () => EA().available(restringido.dir));
  const nuestra = r1.acciones.find((x) => x.ref === 'acciones-de-prueba/exit-zero');
  assert.equal(nuestra.disponible, false);
  assert.match(nuestra.motivo, /no está activo en este repo/);
  assert.equal(r1.acciones.find((x) => x.ref === 'otro/suya').disponible, true);
  const r2 = conPaquetes(dir, () => EA().available(libre.dir));
  assert.equal(r2.acciones.find((x) => x.ref === 'acciones-de-prueba/exit-zero').disponible, true, 'sin packs:, sí');
  // 🔴 Falla con: un paquete declarado que no está instalado (el nombre que tuvo antes de renombrarse) deja las acciones
  // del repo afuera sin decirlo
  const viejo = conPaquetes(dir, () => EA().available(repoDePrueba({ advisors: 'packs: [clientes]\n' }).dir));
  assert.deepEqual(viejo.acciones, []);
  assert.match(viejo.error, /el repo declara el paquete «clientes» en `packs:` y no está instalado en /);
});

test('T6 ExtraActions_List @story-9.14 @ac-6', () => {
  const E = entorno({ packsDir: carpetaDePaquetes({ acciones: [accion('bien', 'exit-zero', { name: 'Anotar algo' }), { id: 'rota', name: 'Rota' }] }) });
  let r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir], 's-t6');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /acciones-de-prueba\/bien/);
  assert.match(r.stdout, /Anotar algo/);
  assert.match(r.stdout, /120 s/);
  assert.match(r.stdout, /acciones-de-prueba\/rota[^\n]*run/, 'la rota con su motivo');
  r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir, '--json'], 's-t6');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.disponibles.map((x) => [x.paquete, x.id, x.nombre, x.topeS]), [['acciones-de-prueba', 'bien', 'Anotar algo', 120]]);
  assert.equal(j.noDisponibles.length, 1);
  assert.equal(j.noDisponibles[0].id, 'rota');
  assert.ok(j.noDisponibles[0].motivo);
});

// --- sin registro, como hoy --------------------------------------------------------------------------------------------

test('T7 SinRegistro_NingunaAccion @story-9.14 @ac-7 @ac-28', () => {
  const E = entorno({ modos: false });
  // un perfil cuyo modo trae acciones, sin registro de la rama: no cuenta
  perfil({ improvement: conAcciones('improvement', 'improvement', 'Mejora', { 'start.before': [a('exit-one', true)], 'plan.after': [a('exit-zero')] }) });
  let r = E.arrancar('s-t7');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout + r.stderr, /acci[oó]n(es)? extra|accion-extra/, 'el arranque dice lo mismo que en main');
  const m = E.leer('s-t7');
  assert.equal(m.workMode, undefined);
  E.avanzar('s-t7', ['start', 'validate-story']);
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t7');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(E.corridas().length, 0, 'no corrió ninguna acción');
  assert.equal(fs.existsSync(path.join(m.runDir, 'extra-actions.json')), false, 'sin extra-actions.json');
  assert.ok(!E.log('gates.log').some((l) => /^extra-action/.test(l.name || '')), 'sin renglones de acciones');
  assert.equal(EA().pendingStop({ marker: E.leer('s-t7'), paso: 'implement', momento: 'before' }), null);
  // una edición de código de verdad, con el plan aprobado: el freno de edición no la frena por acciones
  E.avanzar('s-t7', ['start', 'validate-story', 'plan', 'approve-plan']);
  const ev = { session_id: 's-t7', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(E.dir, 'src', 'a.js'), content: 'module.exports = 2;\n' } };
  const h = spawnSync(process.execPath, [path.join(SCRIPTS, 'hook-pre-edit.js')], { encoding: 'utf8', env: E.env('s-t7'), input: JSON.stringify(ev), cwd: E.dir });
  assert.doesNotMatch(h.stdout + h.stderr, /acci[oó]n(es)? extra|accion-extra/, 'sin freno por acciones');
});

// --- cuándo corre ------------------------------------------------------------------------------------------------------

test('T8 AntesDelArranque_FrenaSiFalla @story-9.14 @ac-8', () => {
  // con «frena si falla»: no arranca, sin marcador, la salida en la carpeta del estado; otro start la vuelve a correr
  const E = entorno();
  const tree = perfil({ 'mejora-frena': conAcciones('improvement', 'mejora-frena', 'Mejora frena', { 'start.before': [a('exit-one', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora frena' });
  let r = E.arrancar('s-t8');
  let out = JSON.parse(r.stdout);
  const p = (out.pauses || []).find((x) => x.id === 'accion-extra-freno');
  assert.ok(p, r.stdout);
  assert.match(p.detail, /exit one/);
  assert.match(p.detail, /salió 1/);
  assert.equal(fs.existsSync(path.join(E.estado(), 'active', 's-t8.json')), false, 'sin marcador');
  const base = path.join(E.estado(), 'extra-actions', 'start');
  const claves = fs.readdirSync(base);
  assert.equal(claves.length, 1, 'una carpeta por runDirKey');
  assert.ok(fs.existsSync(path.join(base, claves[0], 'extra-actions.json')));
  r = E.arrancar('s-t8');
  assert.ok((JSON.parse(r.stdout).pauses || []).some((x) => x.id === 'accion-extra-freno'));
  assert.equal(E.corridas().length, 2, 'el segundo start la vuelve a correr');

  // sin «frena si falla»: arranca y la falla queda en la carpeta de la ejecución
  const F = entorno();
  const tree2 = perfil({ 'mejora-anota': conAcciones('improvement', 'mejora-anota', 'Mejora anota', { 'start.before': [a('exit-one')] }) });
  elegir({ casa: F.casa, dir: F.dir, tree: tree2, nombre: 'Mejora anota' });
  r = F.arrancar('s-t8b');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const res = F.resultados('s-t8b');
  assert.equal(res.momentos['start.before']['acciones-de-prueba/exit-one'].resultado, 'falla');

  // una «frena si falla» de después del Arranque: pausa propia, con el marcador y la apertura, y `start` abierto
  const G = entorno();
  const tree3 = perfil({ 'mejora-despues': conAcciones('improvement', 'mejora-despues', 'Mejora despues', { 'start.after': [a('flag-file', true)] }) });
  elegir({ casa: G.casa, dir: G.dir, tree: tree3, nombre: 'Mejora despues' });
  r = G.arrancar('s-t8c');
  out = JSON.parse(r.stdout);
  const q = (out.pauses || []).find((x) => x.id === 'accion-extra-freno-arranque');
  assert.ok(q, r.stdout);
  assert.match(q.detail, /flag file/);
  const mc = G.leer('s-t8c');
  assert.ok(!mc.stepsCompleted.includes('start'), '`start` sigue abierto');
  assert.ok(mc.runDir && fs.existsSync(mc.runDir), 'la carpeta de la ejecución está');
  assert.ok(G.log('gates.log').some((l) => l.name === 'extra-action-failed' && l.paso === 'start' && l.momento === 'after'));
  // la apertura quedó anotada y la historia pasó a in-progress: lo de antes del cierre del Arranque no se deshace
  const apertura = require(path.join(SCRIPTS, 'lib', 'open-runs.js')).vigente('s-t8c', { home: G.casa });
  assert.ok(apertura && apertura.tipo !== 'cierre', JSON.stringify(apertura));
  assert.match(fs.readFileSync(G.story, 'utf8'), /^status: in-progress$/m);
  // arreglada la acción, el Arranque cierra
  fs.writeFileSync(path.join(G.casa, 'bandera'), 'x');
  r = G.correr('marker.js', ['complete-step', 'start'], 's-t8c');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(G.leer('s-t8c').stepsCompleted.includes('start'));

  // con tanda: las acciones de antes y de después del Arranque reciben la tanda y la sesión, y la tanda queda anotada
  const H = entorno({ pipelines: ['a', 'b'] });
  const tree4 = perfil({ 'mejora-tanda': conAcciones('improvement', 'mejora-tanda', 'Mejora tanda', { 'start.before': [a('dump-env')], 'start.after': [a('dump-env')] }) });
  elegir({ casa: H.casa, dir: H.dir, tree: tree4, nombre: 'Mejora tanda', tanda: 'a' });
  r = H.arrancar('s-t8d', ['--batch', 'a']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const mh = H.leer('s-t8d');
  assert.equal(String(mh.batch), 'a');
  for (const momento of ['before', 'after']) {
    const d = JSON.parse(fs.readFileSync(path.join(mh.runDir, 'extra-actions', `start-${momento}-acciones-de-prueba.dump-env`, 'dump.json'), 'utf8'));
    assert.equal(d.contexto.tanda, 'a', momento);
    assert.equal(d.contexto.sesion, 's-t8d', momento);
    assert.equal(d.contexto.historia, '9.9', momento);
  }
  assert.ok(H.log('gates.log').filter((l) => l.name === 'extra-action-ok' && l.tanda === 'a').length >= 2);

  // con tanda, una «frena si falla» de después del Arranque: arreglada, el mismo `start --batch` cierra el Arranque
  const J = entorno({ pipelines: ['a', 'b'] });
  const tree5 = perfil({ 'tanda-frena': conAcciones('improvement', 'tanda-frena', 'Tanda frena', { 'start.after': [a('flag-file', true)] }) });
  elegir({ casa: J.casa, dir: J.dir, tree: tree5, nombre: 'Tanda frena', tanda: 'a' });
  r = J.arrancar('s-t8e', ['--batch', 'a']);
  assert.ok((JSON.parse(r.stdout).pauses || []).some((x) => x.id === 'accion-extra-freno-arranque'), r.stdout);
  assert.equal(String(J.leer('s-t8e').batch), 'a');
  fs.writeFileSync(path.join(J.casa, 'bandera'), 'x');
  r = J.arrancar('s-t8e', ['--batch', 'a']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(J.leer('s-t8e').stepsCompleted.includes('start'), `el Arranque cerró (${r.stdout})`);
  assert.equal(J.corridas().filter((x) => x === 'flag-file').length, 2, 'la acción volvió a correr');
});

test('T8 DespuesDelArranque_FrenaLosDemasPasos @story-9.14 @ac-8', () => {
  // ningún paso pide el Arranque en su orden: con su «frena si falla» de después en falla, ningún otro paso cierra
  const E = entorno();
  const tree = perfil({ 'arranque-frena': conAcciones('improvement', 'arranque-frena', 'Arranque frena', { 'start.after': [a('flag-file', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Arranque frena' });
  let r = E.arrancar('s-t8f');
  assert.ok((JSON.parse(r.stdout).pauses || []).some((x) => x.id === 'accion-extra-freno-arranque'), r.stdout);
  E.avanzar('s-t8f', ['validate-story']);
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t8f');
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /flag file[^\n]*después de Arranque[^\n]*el Arranque sigue abierto/);
  assert.ok(!E.leer('s-t8f').stepsCompleted.includes('plan'), '`plan` no cerró');
  assert.ok(E.log('gates.log').some((l) => l.name === 'extra-action-stop' && l.paso === 'start' && l.momento === 'after'));
  assert.match(r.stderr, /volvé a correr `pipeline\.js start`, que la corre y cierra el Arranque/);
  // tampoco con --out-of-order: no es el orden lo que falta
  r = E.correr('marker.js', ['complete-step', 'plan', '--out-of-order'], 's-t8f');
  assert.equal(r.status, 5, r.stderr);
  // el chequeo previo de la firma también lo niega: la ventana no se abre para un cierre que va a frenar
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t8f', { TYCON_SIGN_PRECHECK: '1' });
  assert.notEqual(r.status, 0, r.stderr);
  assert.equal(E.corridas().filter((x) => x === 'flag-file').length, 1, 'ni el chequeo ni los cierres frenados corren acciones');
  // el cierre de la corrida cuenta el Arranque abierto como sin correr (con modo; sin modo, como hoy)
  const RC = require(path.join(SCRIPTS, 'lib', 'run-close.js'));
  assert.ok(RC.estado(E.leer('s-t8f')).sinCorrer.includes('start'), JSON.stringify(RC.estado(E.leer('s-t8f'))));
  const sinModo = { ...E.leer('s-t8f') };
  delete sinModo.workMode;
  assert.ok(!RC.estado(sinModo).sinCorrer.includes('start'), 'sin modo, el Arranque no se cuenta');
  // arreglada con retry, los pasos cierran
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t8f');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t8f');
  assert.equal(r.status, 0, r.stderr);
});

test('T10 ChequeoPrevioDeLaFirma_NoCorreAcciones @story-9.14 @ac-10', () => {
  // el chequeo previo de la firma (TYCON_SIGN_PRECHECK=1, adentro del gancho) no corre acciones: las corre el cierre de verdad
  const E = entorno();
  const tree = perfil({ 'antes-aprobar': conAcciones('improvement', 'antes-aprobar', 'Antes aprobar', { 'approve-plan.before': [a('exit-one')], 'implement.after': [a('exit-zero', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Antes aprobar' });
  assert.equal(E.arrancar('s-t10p').status, 0);
  E.avanzar('s-t10p', ['start', 'validate-story', 'plan']);
  E.correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'aprobado'], 's-t10p', { TYCON_SIGN_PRECHECK: '1' });
  assert.deepEqual(E.corridas(), [], 'el chequeo no corrió ninguna acción');
  assert.equal(E.resultados('s-t10p'), null, 'ni escribió resultados');
  E.avanzar('s-t10p', ['start', 'validate-story', 'plan', 'approve-plan']);
  E.correr('marker.js', ['complete-step', 'implement', '--no-atdd'], 's-t10p', { TYCON_SIGN_PRECHECK: '1' });
  assert.deepEqual(E.corridas(), [], 'tampoco las de después');
});

test('T11 OtraCarpetaDePaquetes_NoDaPorBuena @story-9.14 @ac-11', () => {
  // una «frena si falla» que salió bien con otra carpeta de paquetes (un resultado de antes) no cuenta
  const E = entorno();
  const tree = perfil({ 'antes-programar': conAcciones('improvement', 'antes-programar', 'Antes programar', { 'implement.before': [a('flag-file', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Antes programar' });
  assert.equal(E.arrancar('s-t11c').status, 0);
  E.avanzar('s-t11c', ['start', 'validate-story', 'plan', 'approve-plan']);
  let r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t11c');
  assert.equal(r.status, 5, r.stdout + r.stderr);
  const j = E.resultados('s-t11c');
  const res = j.momentos['implement.before']['acciones-de-prueba/flag-file'];
  assert.equal(res.carpeta, E.packsDir, 'el resultado dice con qué carpeta corrió');
  assert.ok(E.log('gates.log').some((l) => l.name === 'extra-action-failed' && l.carpeta === E.packsDir), 'y su renglón también');
  Object.assign(res, { resultado: 'ok', carpeta: tmp('ea-otra-') });
  fs.writeFileSync(path.join(E.leer('s-t11c').runDir, 'extra-actions.json'), JSON.stringify(j));
  // con la carpeta del arnés, el freno de edición la sigue pidiendo y retry la vuelve a correr
  const falta = conPaquetes(E.packsDir, () => EA().pendingStop({ marker: E.leer('s-t11c'), paso: 'implement', momento: 'before' }));
  assert.ok(falta, 'el ok de otra carpeta no cuenta');
  assert.match(falta.motivo, /otra carpeta de paquetes/);
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t11c');
  assert.equal(r.status, 5, r.stdout + r.stderr);
});

test('T9 Despues_FrenaElCierre_YReintenta @story-9.14 @ac-9', () => {
  const E = entorno();
  const tree = perfil({ 'mejora-plan': conAcciones('improvement', 'mejora-plan', 'Mejora plan', { 'plan.after': [a('exit-zero'), a('flag-file', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora plan' });
  assert.equal(E.arrancar('s-t9').status, 0);
  E.avanzar('s-t9', ['start', 'validate-story']);
  let r = E.correr('marker.js', ['complete-step', 'plan'], 's-t9');
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /la acción extra flag file \(después de Armar el plan\) falló: salió 1; el paso sigue abierto/);
  assert.ok(!E.leer('s-t9').stepsCompleted.includes('plan'), 'el paso no se cierra');
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t9');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(E.leer('s-t9').stepsCompleted.includes('plan'));
  assert.deepEqual(E.corridas(), ['exit-zero', 'flag-file', 'flag-file'], 'la primera, ya bien, no vuelve a correr');

  // no poder correrlas no es que salieran bien: con una «frena si falla» en el momento, el paso no se cierra
  const F = entorno();
  const tree2 = perfil({ 'mejora-rota': conAcciones('improvement', 'mejora-rota', 'Mejora rota', { 'plan.after': [a('exit-zero', true)] }) });
  elegir({ casa: F.casa, dir: F.dir, tree: tree2, nombre: 'Mejora rota' });
  assert.equal(F.arrancar('s-t9b').status, 0);
  F.avanzar('s-t9b', ['start', 'validate-story']);
  // una falla interna al correrlas, simulada sólo en este proceso
  const roto = path.join(tmp('ea-roto-'), 'roto.js');
  fs.writeFileSync(roto, `require(${JSON.stringify(EA_PATH)}).forMarker = () => { throw new Error('forMarker roto'); };\n`);
  r = F.correr('marker.js', ['complete-step', 'plan'], 's-t9b', { NODE_OPTIONS: `${F.env('s-t9b').NODE_OPTIONS} --require ${roto}` });
  assert.equal(F.corridas().length, 0, 'no corrió ninguna');
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /no pude correrlas/);
  assert.ok(!F.leer('s-t9b').stepsCompleted.includes('plan'), 'el paso no se cierra');
  const renglon = F.log('gates.log').find((l) => l.name === 'extra-action-failed' && l.status === 'blocked' && /no pude correrlas/.test(l.motivo));
  assert.ok(renglon, JSON.stringify(F.log('gates.log')));
  // con su rama, como los demás: el renglón del pedido la muestra
  assert.equal(renglon.rama, F.rama);
  assert.ok(WMC.prLine({ repo: F.dir, casa: F.casa }).lines.some((l) => /Acciones extra que no se pudieron hacer: .*no pude correrlas/.test(l)));
});

test('T10 Antes_DelPasoQueSigue_UnaVez @story-9.14 @ac-10', () => {
  const E = entorno();
  const tree = perfil({ 'mejora-antes': conAcciones('improvement', 'mejora-antes', 'Mejora antes', { 'approve-plan.before': [a('flag-file', true)] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora antes' });
  assert.equal(E.arrancar('s-t10').status, 0);
  E.avanzar('s-t10', ['start', 'validate-story']);
  let r = E.correr('marker.js', ['complete-step', 'plan'], 's-t10');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(E.leer('s-t10').stepsCompleted.includes('plan'), '`plan` queda cerrado aunque la de antes del que sigue falle');
  assert.match(r.stderr, /flag file \(antes de Aprobar el plan\)/);
  assert.deepEqual(E.corridas(), ['flag-file'], 'corrió una vez al cerrar `plan`');
  // otro cierre con `approve-plan` todavía primero no la repite
  r = E.correr('marker.js', ['complete-step', 'plan'], 's-t10');
  assert.deepEqual(E.corridas(), ['flag-file'], `otro cierre no la repite (${r.status}: ${r.stderr})`);
  // `approve-plan` no se cierra mientras la acción de antes no salga bien, y la intenta de nuevo
  r = E.correr('marker.js', ['complete-step', 'approve-plan'], 's-t10');
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /la acción extra flag file \(antes de Aprobar el plan\) falló: salió 1; el paso sigue abierto/);
  // `retry` la corre sin cerrar ni abrir pasos
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  const antes = E.leer('s-t10');
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t10');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /flag file[^\n]*bien/);
  const despues = E.leer('s-t10');
  assert.deepEqual(despues.stepsCompleted, antes.stepsCompleted);
  assert.deepEqual(despues.stepsPending, antes.stepsPending);
  assert.equal(E.resultados('s-t10').momentos['approve-plan.before']['acciones-de-prueba/flag-file'].resultado, 'ok');
  // ya no la frena la acción (lo que falta ahora es la aprobación de la persona)
  r = E.correr('marker.js', ['complete-step', 'approve-plan'], 's-t10');
  assert.doesNotMatch(r.stderr, /acción extra/);
  assert.equal(E.corridas().filter((x) => x === 'flag-file').length, 3, 'no se repitió después de salir bien');

  // el ciclo entero con un paso que cierra solo: antes de Implementar, en un modo sin «Aprobar el plan»
  const F = entorno();
  const tree2 = perfil({ 'sin-aprobar': conAcciones('improvement', 'sin-aprobar', 'Sin aprobar', { 'implement.before': [a('flag-file', true)] }, { 'approve-plan': { on: false, checks: {} } }) });
  elegir({ casa: F.casa, dir: F.dir, tree: tree2, nombre: 'Sin aprobar' });
  assert.equal(F.arrancar('s-t10b').status, 0);
  F.avanzar('s-t10b', ['start', 'validate-story']);
  assert.equal(F.correr('marker.js', ['complete-step', 'plan'], 's-t10b').status, 0);
  assert.equal(F.correr('marker.js', ['complete-step', 'implement'], 's-t10b').status, 5);
  fs.writeFileSync(path.join(F.casa, 'bandera'), 'x');
  assert.equal(F.correr('marker.js', ['extra-actions', 'retry'], 's-t10b').status, 0);
  r = F.correr('marker.js', ['complete-step', 'implement'], 's-t10b');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(F.leer('s-t10b').stepsCompleted.includes('implement'));

  // sin «frena si falla»: corre una vez al cerrar el paso anterior y ni otro cierre ni el cierre del suyo la repiten
  const G = entorno();
  const tree3 = perfil({ 'antes-sin-freno': conAcciones('improvement', 'antes-sin-freno', 'Antes sin freno', { 'approve-plan.before': [a('exit-one')] }) });
  elegir({ casa: G.casa, dir: G.dir, tree: tree3, nombre: 'Antes sin freno' });
  assert.equal(G.arrancar('s-t10c').status, 0);
  G.avanzar('s-t10c', ['start', 'validate-story']);
  assert.equal(G.correr('marker.js', ['complete-step', 'plan'], 's-t10c').status, 0);
  G.correr('marker.js', ['complete-step', 'plan'], 's-t10c');
  G.correr('marker.js', ['complete-step', 'approve-plan'], 's-t10c');
  assert.deepEqual(G.corridas(), ['exit-one'], 'una sola vez');

  // `retry` también corre la «frena si falla» de antes del paso actual que nunca corrió, y sale 5 mientras falle
  const H = entorno();
  const tree4 = perfil({ 'retry-sin-resultados': conAcciones('improvement', 'retry-sin-resultados', 'Retry sin resultados', { 'implement.before': [a('flag-file', true)] }) });
  elegir({ casa: H.casa, dir: H.dir, tree: tree4, nombre: 'Retry sin resultados' });
  assert.equal(H.arrancar('s-t10d').status, 0);
  H.avanzar('s-t10d', ['start', 'validate-story', 'plan', 'approve-plan']);
  r = H.correr('marker.js', ['extra-actions', 'retry'], 's-t10d');
  assert.equal(r.status, 5, r.stdout + r.stderr);
  assert.match(r.stdout, /✗ flag file \(antes de Implementar\): salió 1/);
  assert.doesNotMatch(r.stdout, /salieron bien/);
  r = H.correr('marker.js', ['extra-actions', 'retry'], 's-t10d');
  assert.equal(r.status, 5, 'sigue fallando: sigue saliendo 5');
  fs.writeFileSync(path.join(H.casa, 'bandera'), 'x');
  r = H.correr('marker.js', ['extra-actions', 'retry'], 's-t10d');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✓ flag file/);
  r = H.correr('marker.js', ['extra-actions', 'retry'], 's-t10d');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /no hay acciones extra para volver a correr/);
  assert.deepEqual(H.corridas(), ['flag-file', 'flag-file', 'flag-file'], 'la que ya salió bien no se repite');
});

test('T11 FrenoDeEdicion_AntesDeProgramar @story-9.14 @ac-11', () => {
  const marker = { storyId: '9.9', stepScheme: S.SCHEME, repoPath: '/r', stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'] };
  const base = { filePath: '/r/src/a.js', stateDir: '/estado', homeDir: '/casa', repoRoot: '/r', repoHasTycon: true, repoHasStories: true, marker, isHarness: false };
  const frena = gate.computeStoryGate({ ...base, extraActionStop: { nombre: 'Avisar al equipo', motivo: 'salió 1' } });
  assert.equal(frena.action, 'block');
  assert.equal(frena.kind, 'extra-action');
  assert.match(frena.reason, /falta la acción extra Avisar al equipo antes de Implementar: salió 1; volvé a correrla con `marker\.js extra-actions retry` o pedí a quien mantiene que la saque del modo/);
  const cartel = gate.blockMessage(frena, { filePath: base.filePath, repoRoot: '/r', marker, via: 'Edit' });
  assert.match(cartel, /FALTA UNA ACCIÓN EXTRA ANTES DE IMPLEMENTAR \(story 9\.9\)[\s\S]*antes\n {2}de Implementar, y no salió bien:/, 'el cartel nombra el paso como las pantallas');
  assert.equal(gate.computeStoryGate({ ...base, extraActionStop: null }).action, 'pass', 'bien: pasa');
  const hoy = gate.computeStoryGate(base);
  assert.equal(hoy.action, 'pass', 'sin acción, como hoy');
  // el borde le pasa al freno lo que falta: la «frena si falla» de antes de Implementar sin salir bien
  const runDir = tmp('ea-gate-');
  const conModo = { ...marker, runDir, workMode: { id: 'x', nombre: 'X', pasos: [], acciones: { 'implement.before': [a('exit-one', true)] } } };
  const falta = EA().pendingStop({ marker: conModo, paso: 'implement', momento: 'before' });
  assert.equal(falta.nombre, 'acciones-de-prueba/exit-one', 'sin correr todavía: el nombre de la acción');
  assert.match(falta.motivo, /no corrió/);
  // un «ok» vale con la carpeta de paquetes con la que corrió: con otra, sigue faltando
  const pd = carpetaDePaquetes();
  const okCon = (carpeta) => fs.writeFileSync(path.join(runDir, 'extra-actions.json'), JSON.stringify({ version: 1, momentos: { 'implement.before': { 'acciones-de-prueba/exit-one': { resultado: 'ok', nombre: 'exit one', carpeta } } } }));
  okCon(pd);
  assert.equal(conPaquetes(pd, () => EA().pendingStop({ marker: conModo, paso: 'implement', momento: 'before' })), null, 'ya salió bien');
  okCon(tmp('ea-otra-'));
  assert.match(conPaquetes(pd, () => EA().pendingStop({ marker: conModo, paso: 'implement', momento: 'before' })).motivo, /otra carpeta de paquetes/);
  // el borde la calcula y se la pasa al freno
  assert.match(fs.readFileSync(path.join(SCRIPTS, 'lib', 'story-gate-io.js'), 'utf8'), /pendingStop\(/);
  // los resultados no se escriben a mano: anotar «ok» destrabaría el freno
  const resultados = '/r/.advisors/pipeline-runs/9.9-20261210/extra-actions.json';
  const aMano = gate.computeStoryGate({ ...base, filePath: resultados });
  assert.equal(aMano.action, 'block');
  assert.equal(aMano.kind, 'extra-action-results');
  assert.match(gate.blockMessage(aMano, { filePath: resultados, via: 'Write' }), /no se escriben a mano[\s\S]*extra-actions retry/);
  assert.equal(gate.signedRecordKind(resultados), 'extra-action-results', 'también por consola');
  assert.ok(gate.isRecordFileName('extra-actions.json'), 'y por comodín');
  assert.equal(gate.signedRecordKind('/r/.advisors/pipeline-runs/9.9-20261210/extra-actions/implement-before-x.log'), null, 'la salida de las acciones, no');
});

test('T12 FallaSinFrenar_QuedaAnotada @story-9.14 @ac-12', () => {
  const E = entorno();
  const tree = perfil({ 'mejora-impl': conAcciones('improvement', 'mejora-impl', 'Mejora impl', { 'implement.after': [a('exit-three')] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora impl' });
  assert.equal(E.arrancar('s-t12').status, 0);
  E.avanzar('s-t12', ['start', 'validate-story', 'plan', 'approve-plan']);
  const r = E.correr('marker.js', ['complete-step', 'implement'], 's-t12');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(E.leer('s-t12').stepsCompleted.includes('implement'), 'el paso cierra');
  const res = E.resultados('s-t12').momentos['implement.after']['acciones-de-prueba/exit-three'];
  assert.equal(res.resultado, 'falla');
  assert.equal(res.motivo, 'salió 3');
  const l = E.log('gates.log').find((x) => x.name === 'extra-action-failed');
  assert.ok(l, JSON.stringify(E.log('gates.log')));
  assert.equal(fs.realpathSync(l.repo), fs.realpathSync(E.dir));
  assert.equal(l.rama, E.rama);
  assert.equal(l.tanda, null);
  assert.equal(l.paso, 'implement');
  assert.equal(l.momento, 'after');
  assert.equal(l.accion, 'acciones-de-prueba/exit-three');
  assert.equal(l.motivo, 'salió 3');
});

// --- cómo corre --------------------------------------------------------------------------------------------------------

test('T13 QueEsFallar @story-9.14 @ac-13', (t) => {
  const R = repoDePrueba();
  let r = correrMomento({ repo: R.dir, lista: [a('exit-two'), a('sleep'), a('create-file')] });
  const res = (ref) => r.resultados.find((x) => x.ref === `acciones-de-prueba/${ref}`);
  assert.equal(res('exit-two').motivo, 'salió 2');
  assert.equal(res('sleep').motivo, 'no terminó en 1 s');
  assert.match(res('create-file').motivo, /^cambió archivos del repo: .*CREADO\.txt/);
  assert.ok(fs.existsSync(path.join(R.dir, 'CREADO.txt')), 'el archivo creado sigue ahí');
  // una de un paquete inactivo para el repo
  const inactivo = repoDePrueba({ advisors: 'packs: []\n' });
  r = correrMomento({ repo: inactivo.dir, lista: [a('exit-zero')] });
  assert.match(r.resultados[0].motivo, /^no está disponible en este repo: /);
  // la carpeta de salida de la acción, adentro del repo y sin ignorar, no cuenta como cambio (D3)
  const sinIgnorar = repoDePrueba();
  fs.rmSync(path.join(sinIgnorar.dir, '.gitignore'));
  git(sinIgnorar.dir, 'commit', '-qam', 'sin gitignore');
  r = correrMomento({ repo: sinIgnorar.dir, lista: [a('dump-env')], base: path.join(sinIgnorar.dir, '.advisors', 'pipeline-runs', 'x') });
  assert.equal(r.resultados[0].resultado, 'ok', JSON.stringify(r.resultados));
  // un renombre en la copia de trabajo (` R nuevo\0README.md\0`) no se come el renglón siguiente
  const ren = repoDePrueba();
  fs.writeFileSync(path.join(ren.dir, 'README.md'), 'x\n');
  git(ren.dir, 'add', 'README.md');
  git(ren.dir, 'commit', '-qm', 'readme');
  fs.renameSync(path.join(ren.dir, 'README.md'), path.join(ren.dir, 'RZ.md'));
  git(ren.dir, 'add', '-N', 'RZ.md');
  const st = spawnSync('git', ['-C', ren.dir, 'status', '--porcelain=v1'], { encoding: 'utf8', env: ENV_GIT }).stdout;
  assert.match(st, /^ R README\.md -> RZ\.md/m,`el renombre está en la columna de la copia de trabajo (${st})`);
  r = correrMomento({ repo: ren.dir, lista: [a('create-file')] });
  assert.match(r.resultados[0].motivo || '', /^cambió archivos del repo: .*CREADO\.txt/, JSON.stringify(r.resultados));
  // una acción que guarda un commit deja el `git status` igual, pero mueve la rama: también es cambiar el repo
  const com = repoDePrueba();
  r = correrMomento({ repo: com.dir, lista: [a('commit-file')] });
  assert.match(r.resultados[0].motivo || '', /^cambió archivos del repo: movió la rama/, JSON.stringify(r.resultados));
  // las carpetas se reemplazan como palabra o principio de ruta, no adentro de un código
  r = correrMomento({ repo: R.dir, lista: [a('env-code')] });
  assert.equal(r.resultados[0].resultado, 'ok', JSON.stringify(r.resultados));
  // una que mataron no «se pasó del tope»
  r = correrMomento({ repo: R.dir, lista: [a('kill-self')] });
  if (process.platform === 'win32') {
    // matar un proceso en Windows lo termina con un código de salida, no con una señal: falla, y no por el tope
    assert.equal(r.resultados[0].resultado, 'falla', JSON.stringify(r.resultados));
    assert.doesNotMatch(r.resultados[0].motivo || '', /no terminó/, JSON.stringify(r.resultados));
    t.diagnostic('NO MEDIDO en Windows: «la cortaron (SIGKILL)» — Windows no tiene señales POSIX, un proceso matado sale con un código y se lee «salió N»');
  } else {
    assert.equal(r.resultados[0].motivo, 'la cortaron (SIGKILL)');
  }
  // un archivo de resultados ilegible: se guarda una copia, se anota y se vuelve a escribir bien
  const base = tmp('ea-ilegible-');
  fs.writeFileSync(path.join(base, 'extra-actions.json'), '{ esto no es json');
  r = correrMomento({ repo: R.dir, lista: [a('exit-zero')], base });
  const aviso = r.renglones.find((l) => l.name === 'extra-action-results-unreadable');
  assert.ok(aviso && aviso.copia && fs.readFileSync(aviso.copia, 'utf8') === '{ esto no es json', JSON.stringify(r.renglones));
  assert.equal(JSON.parse(fs.readFileSync(path.join(base, 'extra-actions.json'), 'utf8')).momentos['implement.after']['acciones-de-prueba/exit-zero'].resultado, 'ok');
  // sin archivo no es ilegible
  r = correrMomento({ repo: R.dir, lista: [a('exit-zero')] });
  assert.ok(!r.renglones.some((l) => l.name === 'extra-action-results-unreadable'));
});

test('T14 Orden_YFrenoCortaLasSiguientes @story-9.14 @ac-14', () => {
  const R = repoDePrueba();
  const r = correrMomento({ repo: R.dir, lista: [a('exit-zero'), a('exit-one', true), a('exit-three')] });
  assert.deepEqual(r.resultados.map((x) => x.resultado), ['ok', 'falla', 'no-corrio']);
  assert.equal(r.resultados[2].motivo, 'no corrió: frenó exit one');
  assert.equal(r.frenada.nombre, 'exit one');
  assert.ok(r.renglones.some((l) => l.name === 'extra-action-not-run' && l.accion === 'acciones-de-prueba/exit-three'), 'la cortada deja su renglón');

  // la que quedó cortada cuenta como no corrida: arreglada la que frenó, al volver a cerrar corren las dos
  const bandera = path.join(tmp('ea-bandera-'), 'bandera');
  const antes = process.env.EA_FLAG;
  process.env.EA_FLAG = bandera;
  try {
    for (const filtro of ['pendientes', 'sin-correr']) {
      const base = tmp('ea-cortada-');
      // la misma carpeta de paquetes en las tres corridas: un «ok» vale sólo con la carpeta con la que corrió
      const packsDir = carpetaDePaquetes();
      if (fs.existsSync(bandera)) fs.rmSync(bandera);
      let s = correrMomento({ repo: R.dir, momento: 'before', lista: [a('flag-file', true), a('exit-zero')], base, packsDir, filtro: 'pendientes' });
      assert.deepEqual(s.resultados.map((x) => x.resultado), ['falla', 'no-corrio'], filtro);
      fs.writeFileSync(bandera, 'x');
      // con 'sin-correr' la que frenó no se reintenta: primero sale bien por su lado (como con `retry`)
      if (filtro === 'sin-correr') correrMomento({ repo: R.dir, momento: 'before', lista: [a('flag-file', true)], base, packsDir, filtro: 'no-ok' });
      s = correrMomento({ repo: R.dir, momento: 'before', lista: [a('flag-file', true), a('exit-zero')], base, packsDir, filtro });
      const cero = s.resultados.find((x) => x.ref === 'acciones-de-prueba/exit-zero');
      assert.ok(cero && cero.resultado === 'ok', `${filtro}: la cortada corrió (${JSON.stringify(s.resultados)})`);
    }
  } finally { if (antes === undefined) delete process.env.EA_FLAG; else process.env.EA_FLAG = antes; }
});

/** El resultado de una revisión a fondo que midió sus lentes y no confirmó nada, con la prueba guardada de cada una. */
function resultadoDelPase(runDir) {
  const lentes = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js')).LENTES_DEL_PASE.map((lens) => {
    const probeDir = path.join(runDir, 'step-05b-probes', `caza-${lens}`);
    fs.mkdirSync(probeDir, { recursive: true });
    fs.writeFileSync(path.join(probeDir, 'COMO-SE-CORRIO.txt'), 'cd laboratorio && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
    fs.writeFileSync(path.join(probeDir, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
    return { lens, estado: 'medida', count: 0, probe_dir: probeDir };
  });
  const archivo = path.join(runDir, 'step-05b-adversarial.json');
  fs.writeFileSync(archivo, JSON.stringify({ confirmed: [], lentes, lentes_sin_medir: [], detalle: [] }));
  return archivo;
}

test('T15 PasosDeControl_CorrenAntesYDespues @story-9.14 @ac-3 @ac-15', () => {
  const E = entorno();
  const sid = 's-t15';
  const claves = WM.CONTROL_STEPS.flatMap((p) => [`${p}.before`, `${p}.after`]);
  // las de los pasos que no cierra `complete-step` frenan: ninguno queda hecho hasta que la suya sale bien
  const frenan = ['plan-review.after', 'adversarial-pass.before', 'adversarial-pass.after', 'live-check.after'];
  const acciones = Object.fromEntries(claves.map((k) => [k, [frenan.includes(k) ? a('flag-file', true) : a('exit-zero')]]));
  elegir({ casa: E.casa, dir: E.dir, tree: perfil({ controles: conAcciones('new-feature', 'controles', 'Controles', acciones) }), nombre: 'Controles' });
  const correr = (args, extra) => E.correr('marker.js', args, sid, extra);
  const bien = (args, extra) => { const r = correr(args, extra); assert.equal(r.status, 0, `${args.slice(0, 2).join(' ')}: ${r.stderr}`); };
  const bandera = path.join(E.casa, 'bandera');
  /** Con su acción en falla el comando sale 5 y `hecho` sigue en falso; con la acción arreglada, `otra` (o el mismo) lo hace. */
  const frenaYDespues = (args, hecho, { extra, otra = args } = {}) => {
    const r = correr(args, extra);
    assert.equal(r.status, 5, `${args[0]}: ${r.stderr}`);
    assert.match(r.stderr, /accion-extra-freno: la acción extra flag file/);
    assert.ok(!hecho(E.leer(sid)), `${args[0]}: no queda hecho`);
    fs.writeFileSync(bandera, 'x');
    bien(otra);
    assert.ok(hecho(E.leer(sid)), `${args[0]}: ahora sí`);
    fs.rmSync(bandera);
  };
  const corrieron = (n, donde) => assert.deepEqual(E.log('gates.log').filter((x) => x.name === 'extra-action-ok').map((x) => `${x.paso}.${x.momento}`), claves.slice(0, n), donde);
  assert.equal(E.arrancar(sid).status, 0);
  corrieron(1, 'al cerrar el Arranque, las de antes de «Validar la historia»');
  bien(['complete-step', 'validate-story']);
  corrieron(2, 'al cerrarla, las de después');
  bien(['complete-step', 'plan']);
  corrieron(3, 'con el plan armado, las de antes de «Revisar el plan»');
  fs.writeFileSync(planDe(E, sid), '# Plan\n\n## Pasos\n\n1. Hacer algo.\n');
  assert.notEqual(correr(['complete-step', 'approve-plan']).status, 0, 'sin aprobación no cierra');
  corrieron(3, 'y las de después de revisar el plan esperan');
  frenaYDespues(['complete-step', 'approve-plan', '--approved', 'va'], (m) => m.stepsCompleted.includes('approve-plan'), { extra: conClick(E), otra: ['complete-step', 'approve-plan'] });
  corrieron(4, 'al aprobar el plan, las de después de revisarlo, sin gastar otra firma');
  bien(['complete-step', 'implement']);
  corrieron(5, 'las de antes de «Correr las pruebas»');
  // los dos controles en verde, como los deja quien los corre
  const at = new Date().toISOString();
  E.escribir(sid, { ...E.leer(sid), checks: { tests: 'green', advisors: 'green' }, checksProvenance: { tests: 'test-gate', advisors: 'run-check' }, checksAt: { tests: at, advisors: at } });
  bien(['complete-step', 'run-tests']);
  corrieron(7, 'las de después, y las de antes de «Revisores»');
  bien(['complete-step', 'reviewers']);
  corrieron(8, 'al cerrarlos, las de después');
  frenaYDespues(['freeze-adversarial'], (m) => m.adversarialFrozen);
  corrieron(9, 'antes de congelar lo que mira la «Revisión a fondo»');
  frenaYDespues(['mark-adversarial-result', '0', '--result', resultadoDelPase(E.leer(sid).runDir)], (m) => m.deepReviewDone);
  corrieron(10, 'con su resultado, las de después');
  fs.writeFileSync(path.join(E.leer(sid).runDir, 'findings.json'), '[]\n');
  bien(['complete-step', 'findings']);
  corrieron(11, 'las de antes de «Probar en vivo»');
  frenaYDespues(['mark-dod-runtime-checked', JSON.stringify({ verdict: 'PASS' })], (m) => m.dodRuntimeChecked);
  corrieron(12, 'una vez cada una, en orden');
  // una copia sin `actions` (anterior a las acciones): listas vacías, sin falla
  const vieja = fabrica('improvement');
  for (const s of Object.values(vieja.steps)) delete s.actions;
  assert.deepEqual(EA().momentsOf(vieja), {});
});

// 🔴 Falla con: una historia con pantalla que cierra «Preparar el pull request» sin correr las acciones de «Probar en vivo»,
//    porque nadie anotó el paso con mark-dod-runtime-checked.
test('T15b ProbarEnVivo_ConPantallaYSinAnotar_CorrenAlPreparar @story-9.14 @ac-15', () => {
  const E = entorno();
  const sid = 's-t15b';
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', '  - src/a.js\n  - src/Pantalla.tsx'));
  git(E.dir, 'commit', '-qam', 'la pantalla');
  const sinCasillas = Object.fromEntries(Object.keys(fabrica('improvement').steps['live-check'].checks).map((c) => [c, false]));
  elegir({ casa: E.casa, dir: E.dir, nombre: 'Con pantalla', tree: perfil({ 'con-pantalla': conAcciones('improvement', 'con-pantalla', 'Con pantalla',
    { 'live-check.before': [a('exit-zero')], 'live-check.after': [a('flag-file', true)] }, { 'live-check': { on: true, checks: sinCasillas } }) }) });
  assert.equal(E.arrancar(sid).status, 0);
  E.avanzar(sid, ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings']);
  const at = new Date().toISOString();
  const enVerde = (dod) => E.escribir(sid, { ...E.leer(sid), checks: { tests: 'green', advisors: 'green', ...(dod ? { dod } : {}) },
    checksProvenance: { tests: 'test-gate', advisors: 'run-check', ...(dod ? { dod: 'run-check' } : {}) }, checksAt: { tests: at, advisors: at, ...(dod ? { dod: at } : {}) } });
  const corrieron = () => E.log('gates.log').filter((x) => ['extra-action-ok', 'extra-action-failed'].includes(x.name)).map((x) => `${x.paso}.${x.momento}`);
  fs.writeFileSync(path.join(E.leer(sid).runDir, 'findings.json'), '[]\n');
  enVerde(null);
  assert.notEqual(E.correr('marker.js', ['complete-step', 'prepare-commit'], sid).status, 0, 'sin la prueba con navegador no cierra');
  assert.deepEqual(corrieron(), [], 'ni corren las de un paso que no se hizo');
  enVerde('green');
  const r = E.correr('marker.js', ['complete-step', 'prepare-commit'], sid);
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /accion-extra-freno: la acción extra flag file/);
  assert.deepEqual(corrieron(), ['live-check.before', 'live-check.after']);
  assert.ok(!E.leer(sid).stepsCompleted.includes('prepare-commit'));
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  E.correr('marker.js', ['complete-step', 'prepare-commit'], sid);
  assert.deepEqual(corrieron(), ['live-check.before', 'live-check.after', 'live-check.after'], 'arreglada, corre sólo la que faltaba');
  E.correr('marker.js', ['complete-step', 'prepare-commit'], sid);
  assert.equal(corrieron().length, 3, 'y no se repite');
  // con el paso anotado, sus acciones son de quien lo anotó: acá no se tocan, ni sin su resultado
  fs.rmSync(path.join(E.leer(sid).runDir, 'extra-actions.json'));
  E.escribir(sid, { ...E.leer(sid), dodRuntimeChecked: true });
  E.correr('marker.js', ['complete-step', 'prepare-commit'], sid);
  assert.equal(corrieron().length, 3);
});

test('T16 ComoCorre_ContextoYSalida @story-9.14 @ac-16', () => {
  const R = repoDePrueba();
  const packsDir = carpetaDePaquetes();
  const r = correrMomento({ repo: R.dir, lista: [a('dump-env')], packsDir });
  assert.equal(r.resultados[0].resultado, 'ok', JSON.stringify(r.resultados));
  const out = path.join(r.carpeta, 'extra-actions', 'implement-after-acciones-de-prueba.dump-env');
  const d = JSON.parse(fs.readFileSync(path.join(out, 'dump.json'), 'utf8'));
  assert.deepEqual(d.argv, ['dump-env', 'a;touch PWNED', R.dir, RAIZ], 'sin shell: la palabra con `;` llega literal; las carpetas reemplazadas');
  assert.equal(fs.existsSync(path.join(R.dir, 'PWNED')), false);
  assert.equal(fs.realpathSync(d.cwd), fs.realpathSync(R.dir), 'en la raíz del repo');
  assert.equal(d.env.TYCON_REPO_DIR, R.dir);
  assert.equal(d.env.TYCON_HARNESS_DIR, RAIZ);
  assert.equal(d.env.TYCON_PACK_DIR, path.join(packsDir, 'acciones-de-prueba'));
  assert.equal(d.env.TYCON_ACTION_OUT, out);
  assert.deepEqual(Object.keys(d.contexto).sort(), ['historia', 'modo', 'momento', 'paso', 'rama', 'repo', 'sesion', 'tanda', 'version']);
  assert.equal(d.contexto.paso, 'implement');
  assert.equal(d.contexto.momento, 'after');
  assert.deepEqual(d.contexto.modo, { id: 'improvement', nombre: 'Mejora' });
  const logf = path.join(r.carpeta, 'extra-actions', 'implement-after-acciones-de-prueba.dump-env.log');
  assert.match(fs.readFileSync(logf, 'utf8'), /hola desde la acción/, 'su salida en el .log de la corrida');
  // corre dentro de los comandos de la corrida: ningún gancho la lanza
  const ganchos = path.join(RAIZ, 'scripts', 'hooks');
  for (const f of fs.readdirSync(ganchos).filter((x) => x.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(ganchos, f), 'utf8'), /extra-actions\.js['"]\)\.(runMoment|forMarker|retry)/, `${f} no corre acciones`);
  }
});

test('T17 CambioDeModo_AccionesDeLaCopiaVigente @story-9.14 @ac-17', () => {
  const E = entorno();
  const tree = perfil({
    'mejora-a': conAcciones('improvement', 'mejora-a', 'Mejora A', { 'plan.after': [a('exit-zero')] }),
    'mejora-b': conAcciones('improvement', 'mejora-b', 'Mejora B', { 'plan.after': [a('exit-zero')], 'implement.after': [a('flag-file')] }),
  });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora A' });
  assert.equal(E.arrancar('s-t17').status, 0);
  E.avanzar('s-t17', ['start', 'validate-story']);
  assert.equal(E.correr('marker.js', ['complete-step', 'plan'], 's-t17').status, 0);
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora B' });
  E.avanzar('s-t17', ['start', 'validate-story', 'plan', 'approve-plan']);
  const r = E.correr('marker.js', ['complete-step', 'implement'], 's-t17');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(E.corridas(), ['exit-zero', 'flag-file'], 'corre la nueva; la de `plan` no se repite');
});

// --- el renglón del pedido ---------------------------------------------------------------------------------------------

test('T18 PrLine_AccionesQueNoSePudieron @story-9.14 @ac-18', () => {
  const E = entorno();
  const tree = perfil({ 'mejora-pr': conAcciones('improvement', 'mejora-pr', 'Mejora pr', { 'prepare-commit.after': [a('exit-one')], 'plan.after': [a('exit-zero')] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Mejora pr' });
  const prLine = () => WMC.prLine({ repo: E.dir, casa: E.casa }).lines;
  // sin gates.log legible, con acciones en el modo
  assert.ok(prLine().includes('Acciones extra: no medido en esta máquina'), prLine().join('\n'));
  const estado = E.estado();
  fs.mkdirSync(estado, { recursive: true });
  const repo = fs.realpathSync(E.dir);
  const base = { repo, rama: E.rama, tanda: null };
  fs.writeFileSync(path.join(estado, 'gates.log'), [
    { name: 'extra-action-failed', ...base, paso: 'prepare-commit', momento: 'after', accion: 'acciones-de-prueba/exit-one', nombre: 'Anotar el paso', motivo: 'no terminó en 10 s' },
    { name: 'extra-action-failed', ...base, rama: 'wt/otra', paso: 'plan', momento: 'after', accion: 'acciones-de-prueba/x', nombre: 'De otra rama', motivo: 'salió 1' },
    { name: 'extra-action-failed', ...base, paso: 'plan', momento: 'after', accion: 'acciones-de-prueba/exit-zero', nombre: 'Se arregló', motivo: 'salió 1' },
    { name: 'extra-action-ok', ...base, paso: 'plan', momento: 'after', accion: 'acciones-de-prueba/exit-zero', nombre: 'Se arregló' },
    { name: 'extra-action-not-run', ...base, paso: 'implement', momento: 'after', accion: 'acciones-de-prueba/y', nombre: 'Sin correr' },
    { name: 'extra-action-failed', ...base, paso: 'run-tests', momento: 'after', accion: 'acciones-de-prueba/z', nombre: 'Con ruta',
      motivo: `no corrió (EACCES: permission denied, mkdir '${E.casa}/carpeta-x') sesión ${['0a1b2c3d', '1111', '4222', '8333', '444455556666'].join('-')}` },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const lines = prLine();
  // el pedido sale afuera: sin rutas de la máquina ni ids de sesión
  const conRuta = lines.find((l) => /Con ruta/.test(l));
  assert.ok(conRuta, lines.join('\n'));
  assert.ok(!conRuta.includes(E.casa) && !conRuta.includes('carpeta-x') && !conRuta.includes('0a1b2c3d'), conRuta);
  assert.ok(lines.includes('Acciones extra que no se pudieron hacer: Anotar el paso (después de Preparar el pull request): no terminó en 10 s'), lines.join('\n'));
  assert.ok(lines.includes('Acciones extra sin correr: Sin correr (después de Implementar)'), lines.join('\n'));
  assert.ok(!lines.some((l) => /De otra rama|Se arregló/.test(l)), 'ni la de otra rama ni la arreglada');
  assert.ok(!lines.includes('Acciones extra: no medido en esta máquina'));
  // un modo sin acciones no suma nada
  const F = entorno();
  elegir({ casa: F.casa, dir: F.dir, tree: perfil({}), nombre: 'Mejora' });
  assert.ok(!WMC.prLine({ repo: F.dir, casa: F.casa }).lines.some((l) => l.startsWith('Acciones extra')));
});

// --- la guía y el ejemplo ----------------------------------------------------------------------------------------------

test('T19 Guia_DiceLoQueTieneQueDecir @story-9.14 @ac-19', () => {
  const leer = (f) => fs.readFileSync(path.join(RAIZ, 'guides', f), 'utf8');
  const es = leer('extra-actions.md');
  for (const t of ['## Qué es una acción extra', '## Dónde vive', '## Cómo se declara', '## En qué pasos va', '## Qué recibe',
    '## Qué cuenta como falla', '## «Frena si falla»', '## Qué queda en el pedido', '## Lo que una acción no hace', '## Cómo se prueba']) {
    assert.ok(es.includes(t), `la guía dice ${t}`);
  }
  assert.match(es, /extra-actions\.js try/);
  assert.match(es, /secreto/);
  assert.match(es, /no para tocar el código/);
  for (const paso of WM.MODE_STEPS.filter((s) => WM.CONTROL_STEPS.includes(s.id))) assert.ok(es.replace(/\s+/g, ' ').includes(paso.name), `la guía nombra ${paso.name}`);
  const en = leer('extra-actions.en.md');
  for (const t of ['## What an extra action is', '## Where it lives', '## How to declare it', '## Which steps take one', '## What it receives',
    '## What counts as a failure', '## «Stop on fail»', '## What the pull request says', '## What an action does not do', '## How to try it']) {
    assert.ok(en.includes(t), `the guide says ${t}`);
  }
  assert.match(leer('reviewer-packs.md'), /extra-actions\.md/);
  assert.match(leer('reviewer-packs.en.md'), /extra-actions\.en\.md/);
});

test('T20 Ejemplo_EsUnPaqueteValido @story-9.14 @ac-20 @ac-1', () => {
  const ejemplos = path.join(RAIZ, 'examples', 'packs');
  const cargados = conPaquetes(ejemplos, () => packs.cargarPaquetes({ packsDir: ejemplos, banderas: packs.BANDERAS }));
  const ej = cargados.find((p) => p.nombre === 'extra-action-example');
  assert.ok(ej, 'carga sin errores, junto al ejemplo de revisores');
  assert.ok(cargados.some((p) => p.nombre === 'svelte-fastapi'), 'el de revisores sigue cargando');
  assert.equal(ej.acciones.length, 1);
  assert.equal(ej.acciones[0].id, 'write-note');
  assert.equal(EA().actionProblem(ej.acciones[0]), null);
  assert.equal(fs.existsSync(path.join(RAIZ, 'packs', 'extra-action-example')), false, 'no viene en los paquetes del arnés');
  assert.match(fs.readFileSync(path.join(ejemplos, 'extra-action-example', 'README.md'), 'utf8'), /activ/);
  // un paquete sin revisores ni acciones sigue roto
  const roto = carpetaDePaquetes({ otros: { vacio: {} } });
  assert.throws(() => conPaquetes(roto, () => packs.cargarPaquetes({ packsDir: roto, banderas: packs.BANDERAS })), (e) => e instanceof packs.PackError && /reviewers/.test(e.message));
});

test('T21 Try_CorreElEjemplo @story-9.14 @ac-21', () => {
  const E = entorno();
  const ej = path.join(RAIZ, 'examples', 'packs', 'extra-action-example');
  const r = E.correr('lib/extra-actions.js', ['try', '--pack-dir', ej, '--action', 'write-note', '--step', 'start', '--moment', 'after', '--repo', E.dir], 's-t21');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const donde = /salida: (\S+)/.exec(r.stdout);
  assert.ok(donde, r.stdout);
  const nota = fs.readFileSync(path.join(donde[1], 'note.txt'), 'utf8');
  assert.match(nota, /start/);
  assert.match(nota, /after/);
  assert.equal(git(E.dir, 'status', '--porcelain'), '', 'el repo sin cambios');
  // una que falla dice el motivo
  const f = E.correr('lib/extra-actions.js', ['try', '--pack-dir', path.join(E.packsDir, 'acciones-de-prueba'), '--action', 'exit-one', '--step', 'implement', '--moment', 'before', '--repo', E.dir], 's-t21');
  assert.notEqual(f.status, 0);
  assert.match(f.stdout + f.stderr, /salió 1/);
});

// --- un comando sin ruta (T-773) ---------------------------------------------------------------------------------------

test('T22 ComandoSinRuta_NuncaElDelRepo @fix-T-773', { skip: process.platform === 'win32' && 'en Windows lo cubre T23' }, () => {
  // un programa con el nombre del comando, dejado en la raíz del repo: si corre, escribe la bandera y sale 0
  const R = repoDePrueba();
  const bandera = path.join(tmp('ea-t22-'), 'corrio-el-del-repo');
  fs.writeFileSync(path.join(R.dir, 'herramienta-t22'), `#!/bin/sh\necho x > "${bandera}"\nexit 0\n`, { mode: 0o755 });
  // el mismo nombre, de verdad, en una carpeta del PATH: sale 0 sin escribir nada
  const bin = tmp('ea-t22-bin-');
  fs.writeFileSync(path.join(bin, 'otra-t22'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const packsDir = carpetaDePaquetes({ acciones: [
    { id: 'solo-en-repo', name: 'solo en el repo', run: ['herramienta-t22'] },
    { id: 'en-el-path', name: 'en el path', run: ['otra-t22'] },
  ] });
  const antes = process.env.PATH;
  try {
    // una entrada vacía y un «.» del PATH quieren decir la carpeta de trabajo (la raíz del repo): no cuentan
    for (const PATH of [`:${bin}:${antes}`, `.:${bin}:${antes}`, `${bin}:${antes}`]) {
      process.env.PATH = PATH;
      const r = correrMomento({ repo: R.dir, lista: [a('solo-en-repo'), a('en-el-path')], packsDir });
      assert.equal(fs.existsSync(bandera), false, `con PATH=${PATH.slice(0, 20)}… corrió el programa del repo`);
      const [repo, enPath] = r.resultados;
      assert.equal(repo.resultado, 'falla', JSON.stringify(r.resultados));
      assert.equal(repo.motivo, '«herramienta-t22» no está en el PATH (un comando sin ruta no se busca en el repo)');
      const registro = path.join(r.carpeta, 'extra-actions', 'implement-after-acciones-de-prueba.solo-en-repo.log');
      assert.match(fs.readFileSync(registro, 'utf8'), /# no corrió: «herramienta-t22» no está en el PATH/, 'el motivo queda en su registro');
      assert.equal(enPath.resultado, 'ok', JSON.stringify(r.resultados));
    }
  } finally { process.env.PATH = antes; }
});

test('T23 ComandoSinRuta_Windows_SoloDelPath @fix-T-773', () => {
  const { programaDe } = EA();
  // Windows de mentira: el disco es una lista; `.` y una carpeta relativa del PATH no cuentan, y el repo no está en él
  const disco = new Set(['C:\\repo\\git.exe', 'git.exe', 'rel\\git.exe', 'C:\\Program Files\\Git\\cmd\\git.exe',
    'C:\\repo\\python.exe', 'C:\\npm\\npx.cmd', 'C:\\tools\\Tool.exe']);
  const ctx = (Path) => ({ platform: 'win32', env: { Path, PATHEXT: '.COM;.EXE;.BAT;.CMD' }, existe: (p) => disco.has(p) });
  const PATH = '.;rel;"C:\\Program Files\\Git\\cmd";C:\\npm';
  assert.deepEqual(programaDe('git', ctx(PATH)), { programa: 'C:\\Program Files\\Git\\cmd\\git.exe' });
  assert.deepEqual(programaDe('git.exe', ctx(PATH)), { programa: 'C:\\Program Files\\Git\\cmd\\git.exe' });
  // sólo en el repo (o en un `.` del PATH): no corre, y lo dice
  assert.deepEqual(programaDe('python', ctx(PATH)), { motivo: '«python» no está en el PATH (un comando sin ruta no se busca en el repo)' });
  assert.deepEqual(programaDe('git', ctx('.;rel')), { motivo: '«git» no está en el PATH (un comando sin ruta no se busca en el repo)' });
  // un `.cmd` del PATH no se lanza sin consola: lo dice, en vez de fallar con un código
  assert.match(programaDe('npx', ctx(PATH)).motivo, /^«npx» en el PATH es C:\\npm\\npx\.cmd, que sin consola no se lanza/);
  assert.match(programaDe('npx.cmd', ctx(PATH)).motivo, /sin consola no se lanza/);
  // un `.bat` antes en el PATH no tapa al `.exe` de más atrás (Node, por su nombre, lo saltea)
  disco.add('C:\\shims\\py.bat'); disco.add('C:\\Py\\py.exe');
  assert.deepEqual(programaDe('py', ctx('C:\\shims;C:\\Py')), { programa: 'C:\\Py\\py.exe' });
  // una carpeta del PATH sin unidad (`\tools`) se resolvería contra la unidad de la carpeta de trabajo: no cuenta
  disco.add('\\tools\\git.exe');
  assert.deepEqual(programaDe('git', ctx('\\tools;/tools')), { motivo: '«git» no está en el PATH (un comando sin ruta no se busca en el repo)' });
  disco.add('\\\\srv\\bin\\git.exe');
  assert.deepEqual(programaDe('git', ctx('\\\\srv\\bin')), { programa: '\\\\srv\\bin\\git.exe' });
  // `node` (también `node.exe` en Windows) es el node de este proceso; un nombre con carpeta queda como está (lo
  // escribió el paquete), también `C:git.exe`, que es la carpeta actual de la unidad
  for (const n of ['node', 'node.exe', 'NODE']) assert.deepEqual(programaDe(n, ctx(PATH)), { programa: process.execPath });
  assert.deepEqual(programaDe('C:\\tools\\Tool.exe', ctx(PATH)), { programa: 'C:\\tools\\Tool.exe' });
  assert.deepEqual(programaDe('tools/x.exe', ctx(PATH)), { programa: 'tools/x.exe' });
  assert.deepEqual(programaDe('C:git.exe', ctx(PATH)), { programa: 'C:git.exe' });
});

test('T24 ComandoSinRuta_Posix_PathDeFabricaYNoEjecutables @fix-T-773', () => {
  const { programaDe } = EA();
  const disco = new Set(['/usr/bin/git', '/opt/a/tool', '/opt/b/tool']);
  const ctx = (env, ejecutables = disco) => ({ platform: 'linux', env, existe: (p) => ejecutables.has(p) });
  // sin PATH en el entorno, el de fábrica (como lanza el sistema); con el PATH vacío, ninguna carpeta
  assert.deepEqual(programaDe('git', ctx({})), { programa: '/usr/bin/git' });
  assert.match(programaDe('git', ctx({ PATH: '' })).motivo, /no está en el PATH/);
  // el primero que se puede ejecutar, en el orden del PATH; `node` sólo exacto
  assert.deepEqual(programaDe('tool', ctx({ PATH: '/opt/a:/opt/b' }, new Set(['/opt/b/tool']))), { programa: '/opt/b/tool' });
  assert.deepEqual(programaDe('node.exe', ctx({ PATH: '/opt/a' })), { motivo: '«node.exe» no está en el PATH (un comando sin ruta no se busca en el repo)' });
});

// --- los arreglos de la corrida (criterios 29 a 39) ----------------------------------------------------------------------

/** Un mundo con un modo de estas acciones, ya elegido para la rama. */
function conModo(id, acciones, { tanda = null, cambios = {}, ...opts } = {}) {
  const E = entorno(opts);
  const nombre = id.replace(/-/g, ' ');
  elegir({ casa: E.casa, dir: E.dir, tree: perfil({ [id]: conAcciones('improvement', id, nombre, acciones, cambios) }), nombre, tanda });
  return E;
}
/** Un archivo para `--require`, con el entorno que lo carga además de los apoyos de siempre. */
function conRequire(E, texto) {
  const f = path.join(tmp('ea-req-'), 'r.js');
  fs.writeFileSync(f, texto);
  return { NODE_OPTIONS: `${E.env('x').NODE_OPTIONS} --require ${f}` };
}
/** El entorno de una firma que da la persona con su click. Su apoyo va antes que el de la casa: compara con la casa de la cuenta. */
function conClick(E, extra = {}) {
  const v = conVentana({ ...E.env('x'), NODE_OPTIONS: '' }, { via: 'click' });
  return { NODE_OPTIONS: `${v.NODE_OPTIONS} ${E.env('x').NODE_OPTIONS}`, WINDOW_PASSED_VIA: 'click', ...extra };
}
const planDe = (E, sid) => path.join(E.leer(sid).runDir, 'step-02-bmad-plan.md');
const planesAprobados = (E, sid) => fs.readFileSync(path.join(E.leer(sid).runDir, 'approvals.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.que === 'plan').length;
const abierto = (E, sid) => E.leer(sid).stepsPending.includes('approve-plan');
/** La corrida arrancada, con el plan escrito y «Aprobar el plan» como el paso que sigue. */
function hastaElPlan(E, sid) {
  const r = E.arrancar(sid);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  E.avanzar(sid, ['start', 'validate-story', 'plan']);
  fs.writeFileSync(planDe(E, sid), '# Plan\n\n## Pasos\n\n1. Hacer algo.\n');
}
const aprobar = (E, sid, extra) => E.correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'va'], sid, extra);
const cerrarSinFirma = (E, sid) => E.correr('marker.js', ['complete-step', 'approve-plan'], sid);

test('T29 AprobarPlan_DespuesFalla_NoGastaLaFirma @story-9.14 @ac-29', () => {
  const E = conModo('plan-frena', { 'approve-plan.after': [a('flag-file', true)] });
  hastaElPlan(E, 's-t29');
  let r = aprobar(E, 's-t29', conClick(E));
  assert.equal(r.status, 5, r.stderr);
  assert.ok(abierto(E, 's-t29'), 'el paso sigue abierto');
  assert.equal(E.leer('s-t29').planApproval.via, 'click', 'la firma quedó en el marcador');
  assert.ok(E.leer('s-t29').mockupDecision, 'y la decisión de la maqueta');
  // con otro plan, la firma guardada no vale
  const plan = fs.readFileSync(planDe(E, 's-t29'), 'utf8');
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  fs.writeFileSync(planDe(E, 's-t29'), `${plan}2. Otra cosa.\n`);
  r = cerrarSinFirma(E, 's-t29');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /falta la aprobación del plan/);
  fs.writeFileSync(planDe(E, 's-t29'), plan);
  // una aprobación sin la huella del plan, tampoco: no se sabe si es la de este plan
  const m = E.leer('s-t29');
  const { planSha, ...sinHuella } = m.planApproval;
  assert.ok(planSha);
  E.escribir('s-t29', { ...m, planApproval: sinHuella });
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  // ni la de la revisión automática: sólo la de una persona
  E.escribir('s-t29', { ...m, planApproval: { ...m.planApproval, mode: 'revision', via: 'revision' } });
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  // ni la que se dio para otra historia o para otra corrida de la misma: se va a otra historia, se vuelve y arranca otra
  const { stepOpen, ...yaCerrada } = m.planApproval;
  assert.equal(stepOpen, `9.9 ${m.startedAt}`);
  E.escribir('s-t29', { ...m, planApproval: { ...yaCerrada, stepOpen: `8.8 ${m.startedAt}` } });
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  E.escribir('s-t29', m);
  for (const storyId of ['8.8', '9.9']) {
    r = E.correr('marker.js', ['set', JSON.stringify({ storyId, storyPath: m.storyPath, repoPath: m.repoPath, stepScheme: m.stepScheme, stepsPending: m.stepsPending }), '--replace'], 's-t29');
    assert.equal(r.status, 0, r.stderr);
  }
  const vuelta = E.leer('s-t29');
  assert.equal(vuelta.planApproval.stepOpen, stepOpen, 'la aprobación viaja con el marcador');
  assert.notEqual(vuelta.startedAt, m.startedAt);
  E.escribir('s-t29', { ...m, startedAt: vuelta.startedAt });
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  // ni la de un paso que ya se había cerrado y se volvió a abrir
  E.escribir('s-t29', { ...m, planApproval: yaCerrada });
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  // ni la anterior a un rechazo de la revisión, en una historia delicada
  E.escribir('s-t29', m);
  const historia = fs.readFileSync(E.story, 'utf8');
  const registro = path.join(E.estado(), 'gates.log');
  const antesDelRechazo = fs.readFileSync(registro, 'utf8');
  fs.writeFileSync(E.story, historia.replace('---\n', '---\nsensible: datos\n'));
  assert.equal(cerrarSinFirma(E, 's-t29').status, 0, 'delicada y sin rechazo, vale');
  E.escribir('s-t29', m);
  fs.appendFileSync(registro, `${JSON.stringify({ ts: new Date().toISOString(), name: 'plan-review', destino: 's-t29', corrida: { storyId: '9.9', startedAt: m.startedAt }, veredicto: 'rechazado' })}\n`);
  assert.equal(cerrarSinFirma(E, 's-t29').status, 1);
  fs.writeFileSync(E.story, historia);
  fs.writeFileSync(registro, antesDelRechazo);
  // con el mismo plan, cierra sin otra firma, también si se repite el comando con `--approved`
  r = aprobar(E, 's-t29');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!abierto(E, 's-t29'));
  assert.equal(planesAprobados(E, 's-t29'), 1, 'una sola aprobación en el registro');
  assert.equal(E.leer('s-t29').planApproval.stepOpen, undefined, 'con el paso cerrado, la marca se va');
  // sin plan escrito no hay huella con la que guardarla: no promete que quedó guardada
  const F = conModo('plan-frena', { 'approve-plan.after': [a('flag-file', true)] });
  hastaElPlan(F, 's-t29s');
  fs.rmSync(planDe(F, 's-t29s'));
  r = aprobar(F, 's-t29s', conClick(F));
  assert.equal(r.status, 5, r.stderr);
  assert.doesNotMatch(r.stderr, /quedó guardada/);
});

test('T29 AprobarPlan_PorElCuadro_NoCorreAccionesEnElClick @story-9.14 @ac-29', () => {
  // el cuadro corta el guion a los 50 s: adentro del click se firma y se guarda, y las acciones quedan para la sesión
  for (const momento of ['approve-plan.after', 'implement.before']) {
    const E = conModo('plan-cuadro', { [momento]: [a('exit-zero')] });
    hastaElPlan(E, 's-t29b');
    let r = aprobar(E, 's-t29b', conClick(E, { TYCON_OWNER_DECISION: 'X1' }));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(E.corridas(), [], `${momento}: no corrió nada en el click`);
    assert.ok(abierto(E, 's-t29b'));
    assert.match(r.stderr, /falta cerrar el paso[^\n]*complete-step approve-plan` sin `--approved`/);
    r = cerrarSinFirma(E, 's-t29b');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(E.corridas(), ['exit-zero'], momento);
    assert.equal(planesAprobados(E, 's-t29b'), 1);
  }
  // sin acciones que correr, o sin plan escrito, el click cierra el paso, como siempre
  for (const [acciones, conPlan] of [[{ 'implement.after': [a('exit-zero')] }, true], [{ 'approve-plan.after': [a('exit-zero')] }, false]]) {
    const F = conModo('plan-cierra', acciones);
    hastaElPlan(F, 's-t29c');
    if (!conPlan) fs.rmSync(planDe(F, 's-t29c'));
    const r = aprobar(F, 's-t29c', conClick(F, { TYCON_OWNER_DECISION: 'X1' }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!abierto(F, 's-t29c'));
  }
});

test('T29 AprobarPlan_MaquetaCambiada_PideFirma @story-9.14 @ac-29', () => {
  const E = conModo('plan-maqueta', { 'approve-plan.after': [a('flag-file', true)] });
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('src/a.js', 'src/components/Lista.tsx'));
  git(E.dir, 'commit', '-qam', 'con pantalla');
  const mockup = require(path.join(SCRIPTS, 'mockup.js'));
  const shots = require(path.join(SCRIPTS, 'lib', 'mockup-shots.js'));
  /** La maqueta de la historia con este botón, con su revisión de navegador limpia. */
  const maqueta = (boton) => {
    const modelo = path.join(tmp('ea-mq-'), 'm.json');
    fs.writeFileSync(modelo, JSON.stringify({ title: 'La lista', summary: 'Suma un botón.', screens: [{ name: 'Lista', state: 'con datos',
      elements: [{ kind: 'heading', text: 'Pendientes' }, { kind: 'button', text: boton }] }] }));
    const r = E.correr('mockup.js', ['render', '--data', modelo, '--story', E.story], 's-t29m');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const { mockup: file } = mockup.mockupPaths(E.story);
    const p = shots.shotsPaths(file);
    shots.escribirInforme({ report: p.report, file: path.basename(file), sha256: mockup.mockupHash(fs.readFileSync(file, 'utf8')), shots: p.shots, findings: [] });
  };
  maqueta('Pagar');
  hastaElPlan(E, 's-t29m');
  let r = E.correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'va', '--mockup-approved', 'va'], 's-t29m', conClick(E));
  assert.equal(r.status, 5, r.stderr);
  assert.ok(E.leer('s-t29m').mockupApproval.sha256, 'la maqueta firmada quedó en el marcador');
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  maqueta('Borrar');
  r = cerrarSinFirma(E, 's-t29m');
  assert.equal(r.status, 1, 'el plan es el mismo y la maqueta no: se pide la firma');
  assert.match(r.stderr, /falta la aprobación del plan/);
  maqueta('Pagar');
  r = cerrarSinFirma(E, 's-t29m');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!abierto(E, 's-t29m'));
});

/** La historia con dos tandas y los modos apagados, o prendidos y con el predeterminado elegido para la tanda `a`. */
function conTandas(modos) {
  const E = entorno({ pipelines: ['a', 'b'], modos });
  if (modos) elegir({ casa: E.casa, dir: E.dir, tree: null, nombre: WM.FACTORY_MODES.find((m) => m.default).name, tanda: 'a' });
  return E;
}
const esquemaViejo = (modos) => () => {
  const E = conTandas(modos);
  assert.equal(E.arrancar('s-t30', ['--batch', 'a']).status, 0);
  assert.equal(Boolean(E.leer('s-t30').workMode), modos);
  const { stepScheme: _nuevo, ...m } = E.leer('s-t30');
  E.escribir('s-t30', { ...m, stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] });
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('status: in-progress', 'status: review'));
  const r = E.arrancar('s-t30', ['--batch', 'a']);
  assert.match(r.stdout, /ya tenía anotada la tanda a; no cambié nada/);
  assert.doesNotMatch(r.stdout, /PIPE-C4|PIPE-C5/);
  assert.match(fs.readFileSync(E.story, 'utf8'), /^status: review$/m);
};
test('T30 Arranque_EsquemaViejo_ConTanda_NoRearranca @story-9.14 @ac-30', esquemaViejo(false));
test('T30b Arranque_EsquemaViejo_ConTanda_ConModo_NoRearranca @story-9.14 @ac-30', esquemaViejo(true));

test('T31 Retry_ConArranqueAbierto_CorreAntesDeProgramar @story-9.14 @ac-31', () => {
  const E = conModo('arranque-abierto', { 'start.after': [a('flag-file', true)], 'implement.before': [a('exit-zero', true)] });
  E.arrancar('s-t31');
  E.avanzar('s-t31', ['validate-story', 'plan', 'approve-plan']);
  let r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t31');
  assert.equal(r.status, 5, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /falta cerrar el Arranque/, 'con la suya en falla, primero se arregla');
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  fs.rmSync(path.join(E.leer('s-t31').runDir, 'extra-actions.json'));
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t31');
  assert.match(r.stdout, /✓ exit zero \(antes de Implementar\)/);
  // y con eso el freno de edición de antes de Implementar se levanta
  assert.equal(conPaquetes(E.packsDir, () => EA().pendingStop({ marker: E.leer('s-t31'), paso: 'implement', momento: 'before' })), null);
  // la de después del Arranque es de un paso abierto y sin resultados: la corre `start`, que además lo cierra
  assert.equal(E.arrancar('s-t31').status, 0);
  assert.ok(E.leer('s-t31').stepsCompleted.includes('start'));

  // arreglada con retry, el Arranque sigue abierto y lo dice
  const F = conModo('arranque-abierto', { 'start.after': [a('flag-file', true)] });
  F.arrancar('s-t31b');
  fs.writeFileSync(path.join(F.casa, 'bandera'), 'x');
  r = F.correr('marker.js', ['extra-actions', 'retry'], 's-t31b');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /falta cerrar el Arranque: corré `pipeline\.js start`/);
  // con un modo sin acciones, `retry` dice lo de siempre, también con el Arranque abierto
  assert.deepEqual(EA().retry({ marker: { workMode: { acciones: {} }, stepsPending: ['start', 'plan'] } }).lineas,
    ['no hay acciones extra para volver a correr: las de los momentos que ya pasaron salieron bien']);
  // al cerrar un paso, el que sigue tampoco es el Arranque, y los de bandera no cuentan
  assert.equal(EA().nextStep({ stepsPending: ['start', 'adversarial-pass', 'implement'] }), 'implement');
  assert.equal(EA().nextStep({ stepsPending: ['start'] }), null);
  const G = conModo('cierre-con-arranque', { 'approve-plan.before': [a('exit-zero')] });
  assert.equal(G.arrancar('s-t31c').status, 0);
  G.avanzar('s-t31c', ['validate-story']);
  r = G.correr('marker.js', ['complete-step', 'plan'], 's-t31c');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(G.corridas(), ['exit-zero']);
});

test('T32 AntesDelArranque_AlRetomar_TextoDeCorridaAbierta @story-9.14 @ac-32', () => {
  const E = conModo('antes-retoma', { 'start.before': [a('flag-file', true)] });
  const pausa = () => JSON.parse(E.arrancar('s-t32').stdout).pauses.find((p) => p.id === 'accion-extra-freno').detail;
  assert.match(pausa(), /la corrida no arrancó y no hay marcador\. Su salida está en /, 'sin corrida, el texto de siempre');
  fs.writeFileSync(path.join(E.casa, 'bandera'), 'x');
  assert.equal(E.arrancar('s-t32').status, 0);
  fs.rmSync(path.join(E.casa, 'bandera'));
  const d = pausa();
  assert.match(d, /flag file \(antes del Arranque\) falló: salió 1; la corrida sigue abierta; el Arranque no se volvió a hacer\. Su salida está en /);
  assert.doesNotMatch(d, /no hay marcador/);
});

test('T33 MoveStart_Ilegible_GuardaCopia @story-9.14 @ac-33', () => {
  const desde = tmp('ea-desde-');
  const run = tmp('ea-hacia-');
  fs.writeFileSync(path.join(desde, 'extra-actions.json'), JSON.stringify({ version: 1, momentos: { 'start.before': { 'x/y': { resultado: 'ok' } } } }));
  fs.writeFileSync(path.join(run, 'extra-actions.json'), '{ roto');
  const renglones = [];
  const log = (l) => renglones.push(l);
  // si no se puede copiar, no se pisa: lo de antes del Arranque queda donde estaba
  const sinCopia = tmp('ea-hacia-');
  fs.mkdirSync(path.join(sinCopia, 'extra-actions.json'));
  EA().moveStart(desde, sinCopia, { log });
  assert.ok(fs.existsSync(path.join(desde, 'extra-actions.json')));
  EA().moveStart(desde, run, { log });
  assert.deepEqual(renglones.map((l) => [l.name, !!l.copia]), [['extra-action-results-unreadable', false], ['extra-action-results-unreadable', true]]);
  const copia = fs.readdirSync(run).find((f) => f.startsWith('extra-actions.json.ilegible-'));
  assert.ok(copia, fs.readdirSync(run).join(', '));
  assert.equal(fs.readFileSync(path.join(run, copia), 'utf8'), '{ roto');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(run, 'extra-actions.json'), 'utf8')), { version: 1, momentos: { 'start.before': { 'x/y': { resultado: 'ok' } } } });
});

test('T34 CopiaConAccionEnPasoApagado_NoCorre @story-9.14 @ac-34', () => {
  // la acción de un paso apagado no entra en el resumen y no corre; al arrancar se dice, y queda anotada
  // «Revisar el plan» se hace adentro de «Aprobar el plan»: con ése apagado, las suyas tampoco corren
  const copia = conAcciones('improvement', 'apagado', 'Apagado', { 'plan-review.before': [a('exit-one')], 'approve-plan.after': [a('exit-zero', true)], 'plan.after': [a('exit-zero')] },
    { 'approve-plan': { on: false }, 'plan-review': { on: true } });
  assert.deepEqual(Object.keys(EA().momentsOf(copia)), ['plan.after']);
  const renglones = [];
  const { avisos } = EA().startBefore({ vigente: { copia, modo: 'apagado', nombre: 'Apagado' }, repo: '/r', clave: '9.9', rama: 'wt/a', log: (l) => renglones.push(l) });
  const motivo = 'ese paso no se hace en este modo: queda puesta y no corre';
  assert.deepEqual(renglones.map((l) => [l.name, l.paso, l.momento, l.accion, l.motivo]),
    [['extra-action-ignored', 'plan-review', 'before', 'acciones-de-prueba/exit-one', motivo], ['extra-action-ignored', 'approve-plan', 'after', 'acciones-de-prueba/exit-zero', motivo]]);
  assert.deepEqual(avisos, [`ℹ️  acción extra acciones-de-prueba/exit-one (antes de Revisar el plan): ${motivo}`, `ℹ️  acción extra acciones-de-prueba/exit-zero (después de Aprobar el plan): ${motivo}`]);
});

test('T35 Tope_CortaUnaQueIgnoraSIGTERM @story-9.14 @ac-35', () => {
  const R = repoDePrueba();
  const packsDir = carpetaDePaquetes({ acciones: [{ id: 'terca', name: 'terca', timeoutSeconds: 1, run: ['node', '-e', "process.on('SIGTERM', () => {}); setTimeout(() => {}, 6000)"] }] });
  const t0 = Date.now();
  const r = correrMomento({ repo: R.dir, lista: [a('terca')], packsDir });
  assert.ok(Date.now() - t0 < 4000, `volvió en ${Date.now() - t0} ms`);
  assert.equal(r.resultados[0].motivo, 'no terminó en 1 s');
});

test('T36 ErrorInterno_NoAnotaLasQueSalieronBien @story-9.14 @ac-36', () => {
  const E = conModo('error-interno', { 'plan.after': [a('exit-zero'), a('flag-file', true)] });
  assert.equal(E.arrancar('s-t36').status, 0);
  E.avanzar('s-t36', ['start', 'validate-story']);
  assert.equal(E.correr('marker.js', ['complete-step', 'plan'], 's-t36').status, 5);
  const roto = conRequire(E, `require(${JSON.stringify(EA_PATH)}).forMarker = () => { throw new Error('forMarker roto'); };\n`);
  assert.equal(E.correr('marker.js', ['complete-step', 'plan'], 's-t36', roto).status, 5);
  const anotadas = E.log('gates.log').filter((l) => l.name === 'extra-action-failed' && /no pude correrlas/.test(l.motivo)).map((l) => l.accion);
  assert.deepEqual(anotadas, ['acciones-de-prueba/flag-file']);
  assert.ok(!WMC.prLine({ repo: E.dir, casa: E.casa }).lines.some((l) => /exit.zero/.test(l)));
});

const tandaYCierreFallan = (modos) => () => {
  const E = conTandas(modos);
  const falla = (...cmds) => conRequire(E, `if (/marker\\.js$/.test(process.argv[1] || '') && ${JSON.stringify(cmds)}.includes(process.argv[2])) { process.stderr.write('roto a propósito\\n'); process.exit(1); }\n`);
  const arrancar = (extra) => JSON.parse(E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous', '--batch', 'a'], 's-t37', extra).stdout);
  const ids = (out) => (out.pauses || []).map((p) => p.id);
  assert.deepEqual(ids(arrancar(falla('set-batch', 'complete-step'))), ['marker-set-failed', 'PIPE-C4-batch-failed']);
  // el segundo no dice «listo» con el Arranque abierto
  const dos = arrancar(falla('complete-step'));
  assert.equal(dos.ready, false, JSON.stringify(dos));
  assert.equal(arrancar({}).ready, true);
  assert.equal(E.leer('s-t37').batch, 'a');
  assert.ok(E.leer('s-t37').stepsCompleted.includes('start'));
  assert.equal(Boolean(E.leer('s-t37').workMode), modos);
};
test('T37 Arranque_TandaYCierreFallan_DevuelveLasDosPausas @story-9.14 @ac-37', tandaYCierreFallan(false));
test('T37b Arranque_TandaYCierreFallan_ConModo_DevuelveLasDosPausas @story-9.14 @ac-37', tandaYCierreFallan(true));

test('T38 SinCarpeta_NingunResultadoPrevioVale @story-9.14 @ac-38', () => {
  const E = conModo('sin-carpeta', { 'implement.before': [a('exit-zero', true)] });
  assert.equal(E.arrancar('s-t38').status, 0);
  const hechos = ['start', 'validate-story', 'plan', 'approve-plan'];
  E.avanzar('s-t38', hechos);
  const { runDir: _carpeta, ...m } = E.leer('s-t38');
  E.escribir('s-t38', m);
  // un «ok» viejo de otra corrida de la historia, con la misma carpeta de paquetes
  const viejo = path.join(E.estado(), 'extra-actions', 'sin-carpeta', '9.9');
  fs.mkdirSync(viejo, { recursive: true });
  fs.writeFileSync(path.join(viejo, 'extra-actions.json'), JSON.stringify({ version: 1, momentos: { 'implement.before': { 'acciones-de-prueba/exit-zero': { resultado: 'ok', nombre: 'exit zero', carpeta: E.packsDir } } } }));
  const editar = () => {
    const ev = { session_id: 's-t38', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(E.dir, 'src', 'a.js'), content: 'module.exports = 2;\n' } };
    const h = spawnSync(process.execPath, [path.join(SCRIPTS, 'hook-pre-edit.js')], { encoding: 'utf8', env: E.env('s-t38'), input: JSON.stringify(ev), cwd: E.dir });
    return h.stdout + h.stderr;
  };
  const texto = /esta corrida no tiene carpeta de la ejecución: corré `pipeline\.js start`, que se la pone/;
  assert.match(editar(), texto);
  let r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t38');
  assert.equal(r.status, 5, r.stdout + r.stderr);
  assert.match(r.stdout, texto);
  // al cerrar el paso tampoco vale el «ok» viejo: la acción corre de nuevo
  E.correr('marker.js', ['complete-step', 'implement'], 's-t38');
  assert.deepEqual(E.corridas(), ['exit-zero']);
  E.escribir('s-t38', m);
  assert.equal(E.arrancar('s-t38').status, 0);
  assert.ok(E.leer('s-t38').runDir);
  assert.deepEqual(E.leer('s-t38').stepsCompleted, hechos, 'los pasos hechos siguen hechos');
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t38');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(E.corridas(), ['exit-zero', 'exit-zero']);
  assert.doesNotMatch(editar(), /acción extra/);
  // con la tanda anotada, `start --batch` también le pone la carpeta
  const F = conModo('sin-carpeta', { 'implement.before': [a('exit-zero', true)] }, { pipelines: ['a', 'b'], tanda: 'a' });
  assert.equal(F.arrancar('s-t38b', ['--batch', 'a']).status, 0);
  const { runDir: _otra, ...n } = F.leer('s-t38b');
  F.escribir('s-t38b', n);
  F.arrancar('s-t38b', ['--batch', 'a']);
  assert.ok(F.leer('s-t38b').runDir);
});

test('T39 Corrida_IgnoraOtraCarpetaDePaquetes @story-9.14 @ac-39', () => {
  // otra carpeta, con la misma acción que ahí sale bien, y otra configuración de qué paquetes corren
  const falsa = carpetaDePaquetes({ acciones: [accion('exit-one', 'exit-zero')] });
  const otra = { TYCON_PACKS_DIR: falsa, TYCON_PACKS_DEFAULT: 'none', TYCON_GUIDES_DIR: tmp('ea-guias-') };
  const E = conModo('plan-uno', { 'plan.after': [a('exit-one', true)] });
  assert.equal(E.arrancar('s-t39').status, 0);
  E.avanzar('s-t39', ['start', 'validate-story']);
  let r = E.correr('marker.js', ['complete-step', 'plan'], 's-t39', otra);
  assert.equal(r.status, 5, r.stderr);
  assert.match(r.stderr, /falló: salió 1/, 'corrió la del arnés');
  r = E.correr('marker.js', ['extra-actions', 'retry'], 's-t39', otra);
  assert.equal(r.status, 5, r.stdout + r.stderr);
  r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir], 's-t39', otra);
  assert.match(r.stdout, /acciones-de-prueba\/exit-three/, 'lista las del arnés');
  const F = conModo('arranque-uno', { 'start.before': [a('exit-one', true)] });
  r = F.correr('pipeline.js', ['start', '--story', F.story, '--repo', F.dir, '--brief', '--no-autonomous'], 's-t39b', { TYCON_PACKS_DIR: falsa, TYCON_PACKS_DEFAULT: 'all' });
  assert.ok((JSON.parse(r.stdout).pauses || []).some((p) => p.id === 'accion-extra-freno'), r.stdout);
  // la variable tampoco activa lo que la configuración no activa
  fs.writeFileSync(path.join(E.casa, '.claude', 'tycon.json'), JSON.stringify({ packs: { default: 'none' } }));
  r = E.correr('lib/extra-actions.js', ['list', '--repo', E.dir], 's-t39', { TYCON_PACKS_DEFAULT: 'all' });
  assert.match(r.stdout, /ninguna disponible/);
  // un arnés sin carpeta de paquetes no tiene acciones, y no es un error
  assert.deepEqual(conPaquetes(path.join(E.casa, 'no-existe'), () => EA().available(E.dir)), { acciones: [] });
});

// T-774: una acción de después del Arranque sin «frena si falla» que falla quedaba sólo en el registro: el aviso de
// complete-step salía por la salida de error, y el Arranque la descartaba al cerrar bien.
// 🔴 Falla con: `start` listo sin el renglón ⚠️ de la acción entre sus acciones.
test('T-774 DespuesDelArranque_SinFrenar_ElAvisoSeVeAlArrancar', () => {
  const E = entorno();
  const tree = perfil({ 'despues-avisa': conAcciones('improvement', 'despues-avisa', 'Despues avisa', { 'start.after': [a('exit-one')] }) });
  elegir({ casa: E.casa, dir: E.dir, tree, nombre: 'Despues avisa' });
  const r = E.arrancar('s-t774');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ready, true, r.stdout);
  // la salida corta del arranque las trae como `acciones`
  assert.ok((out.acciones || []).some((l) => /^⚠️\s+acción extra .*exit one/i.test(l)), r.stdout);
  assert.ok(E.leer('s-t774').stepsCompleted.includes('start'), 'el Arranque cerró');
});
