'use strict';
/**
 * mode-run.js — una corrida con modo de trabajo de verdad, para las pruebas: el registro lo escribe `record` de
 * scripts/lib/work-mode-choice.js (`live: true`) con el click de la persona anotado como lo anota el gancho, y la corrida
 * la abre `pipeline.js start`. Así el `workMode` del marcador sale de leer el registro, nunca de un marcador escrito a
 * mano. El molde es el de run-mode.test.js.
 *
 * Cada `entorno()` arma su casa (con el arnés enlazado), su perfil y su repo de git en temporales; `limpiar()` los borra.
 * Los guiones que se lanzan por subproceso leen la casa de prueba como la de la cuenta (account-home-stub.js).
 *
 * stable-data: sin red; cada entorno arma su casa, su repo de git y su perfil en temporales. El reloj sólo ordena los
 * clicks del registro entre sí (vencen a los 30 minutos) y ninguna aserción compara contra una fecha fija; los commits
 * de prueba no se comparan por su fecha.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const ML_FILE = path.join(RAIZ, 'scripts', 'lib', 'modes-launch.js');
const ML = require(ML_FILE);
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
const { windowsShim } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'fake-tool.js'));
const STUB = path.join(__dirname, 'account-home-stub.js');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const temps = [];
function limpiar() { for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); }
const tmp = (pre) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre))); temps.push(d); return d; };
const ENV_GIT = sinGitDelPadre();
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Una copia del modo de fábrica `id`, para cambiarla. */
const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
/** Un modo de la organización hecho de uno de fábrica, con cambios por paso (`{ <paso>: { level, effort, on } }`). */
function modo(base, id, name, cambios = {}) {
  const m = { ...fabrica(base), id, name, default: false };
  for (const [paso, v] of Object.entries(cambios)) m.steps[paso] = { ...m.steps[paso], ...v };
  return m;
}

/** La carpeta del perfil con `work_modes`. */
function perfil(work_modes) {
  const dir = tmp('mr-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
  }, null, 2));
  return dir;
}

/** Un repo con `origin` local, la rama de trabajo, una historia y un archivo de código. */
function repoDePrueba({ rama = 'wt/a', historia = 'specs/story-9.9-prueba.md' } = {}) {
  const origin = tmp('mr-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('mr-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, historia), [
    '---', 'story: "9.9"', 'title: "prueba"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---',
    '# Story 9.9', '', '## Acceptance Criteria', '', '1. hace algo', '', '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '',
    '## Dev Agent Record', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  // el pase a fondo corre siempre: así su portón da el modelo y el esfuerzo aunque el cambio de prueba sea chico
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), 'deep_review: always\n');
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
let reloj = Date.now() - 50 * 60000;
/** El registro del modo `nombre` en la rama de `dir` (y en su `tanda`), como lo deja la entrada con el cuadro prendido. */
function elegir({ casa, dir, tree, nombre, sesion = 'ses-mr', historia = '9.9', tanda = null }) {
  reloj += 60000;
  const ahora = reloj;
  const cambio = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, historia, repo: dir };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, nombre, ahora - 30000);
  const r = WMC.record(o);
  if (!r.ok) throw new Error(`no registró ${nombre}: ${r.motivo}`);
  return r.registro;
}

/**
 * Lo que lleva en el entorno un guion que lanza una prueba para que tome `casa` como la casa de la cuenta
 * (account-home-stub.js), con la llave de los modos prendida o apagada y con modo elegido o sin él. Sin esto, el registro
 * del modo de trabajo lee la marca de ausente y escribe sus registros en la casa real de quien corre la prueba.
 * `nodeOptions` es lo que el guion ya carga (la llave, por ejemplo): se conserva. → `{ TYCON_TEST_ACCOUNT_HOME, NODE_OPTIONS }`.
 */
function cuentaDePrueba(casa, nodeOptions = process.env.NODE_OPTIONS) {
  return { TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `${nodeOptions || ''} --require ${STUB}`.trim() };
}

/**
 * Para las pruebas que no son de los modos: con la llave de los modos prendida, cada entrada (`pipeline.js start`,
 * `marker.js adhoc set`, `coordination.js open`) pregunta el modo y la prueba se frenaría ahí. Deja registrado en la rama
 * de `dir` el modo predeterminado de fábrica («Funcionalidad nueva», el arnés de hoy), con el click de la persona en
 * `casa`, como lo dejaría ella al contestar el cuadro. Se llama después de crear la rama donde arranca la ejecución.
 * → `{ registro, env }`: `env` va en el entorno de los guiones que lanza la prueba, para que lean el click en `casa` (la
 * casa de la cuenta, account-home-stub.js). Con la llave apagada en ese repo no hace nada (`{ registro: null, env: {} }`):
 * la prueba corre igual que antes.
 */
function modoPredeterminado({ casa, dir, sesion = 'ses-predeterminado', tree = null }) {
  if (!WMC.liveIn(dir)) return { registro: null, env: {} };
  const def = WM.FACTORY_MODES.find((m) => m.default);
  const registro = elegir({ casa, dir, tree, nombre: def.name, sesion });
  return { registro, env: cuentaDePrueba(casa) };
}

/**
 * Las tres fechas de los modos (modes-launch.js), todas pasadas (`on`) o todas vacías: `datesCode` es el renglón para un
 * guion (`file`, el modes-launch.js de la copia del árbol con que corre, si no es ésta), y `withModes` corre `fn` en este
 * proceso con los modos prendidos (o apagados, con `on` en false) y las deja como estaban. `modesOff` los apaga mientras
 * dura la prueba `t`, sea cual sea el día y la fecha del archivo.
 */
const datesOf = (on) => { const d = on ? '2000-01-01' : null; return { MODES_FROM_HARNESS: d, MODES_FROM_PRODUCTS: d, MODES_PLANNED_PRODUCTS: d }; };
const datesCode = (on, file = ML_FILE) => `Object.assign(require(${JSON.stringify(file)}), ${JSON.stringify(datesOf(on))});`;
/** Pone las fechas y devuelve cómo dejarlas como estaban. */
function setDates(on) {
  const before = Object.fromEntries(Object.keys(datesOf(on)).map((k) => [k, ML[k]]));
  Object.assign(ML, datesOf(on));
  return () => { Object.assign(ML, before); };
}
function withModes(fn, on = true) {
  const restore = setDates(on);
  try { return fn(); } finally { restore(); }
}
function modesOff(t) { t.after(setDates(false)); }

/**
 * La llave de los modos para los guiones que lanza una prueba, sin importar cómo está guardada: escribe en `dir` el
 * archivo que se carga antes de cada guion y la deja en `prendida`. Sirve para abrir algo con una llave y seguirlo con
 * la otra. → el `env` que va en el entorno de esos guiones.
 */
function llave({ dir, prendida }) {
  const f = path.join(dir, `llave-de-los-modos-${prendida ? 'prendida' : 'apagada'}.js`);
  fs.writeFileSync(f, `'use strict';\n${datesCode(prendida)}\n`);
  // entre comillas, por una carpeta temporal con espacios; adentro de ellas la barra invertida es un escape: va con `/`
  return { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${f.replace(/\\/g, '/')}"`.trim() };
}

/**
 * Para una prueba que mide lo mismo sin modos y con ellos, sin depender de las fechas que tenga el arnés. Con `on: false`,
 * las fechas quedan en apagado. Con `on: true`, prendidas y con el modo predeterminado ya elegido por la persona en la
 * rama de `dir`: uno por cada tanda de `batches` (`null` es la historia sin tanda), porque cada tanda elige el suyo.
 * → el `env` de los guiones que lanza la prueba. El archivo de la llave queda en `keyDir`.
 */
function fixedDates({ on, casa, dir, keyDir, batches = [null] }) {
  const { NODE_OPTIONS } = llave({ dir: keyDir, prendida: on });
  if (!on) return { NODE_OPTIONS };
  const def = WM.FACTORY_MODES.find((m) => m.default);
  for (const tanda of batches) elegir({ casa, dir, tree: null, nombre: def.name, tanda });
  return cuentaDePrueba(casa, NODE_OPTIONS);
}

/**
 * La casa de prueba con el arnés enlazado y un repo; con `modos` y `nombre`, el registro de ese modo en la rama.
 * Devuelve cómo correr un guion del pipeline en esa casa con una sesión (`correr`), abrir la corrida (`arrancar`) y leer
 * o escribir el marcador y los registros de la máquina.
 */
function entorno({ modos = null, nombre = null, env: extraEnv = {} } = {}) {
  const casa = tmp('mr-casa-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(casa, '.claude', 'tycon-harness'));
  const R = repoDePrueba();
  const tree = modos ? perfil(modos) : null;
  const registro = modos && nombre ? elegir({ casa, dir: R.dir, tree, nombre }) : null;
  const env = (sid, o = {}) => {
    const e = {
      ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
      TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_PROFILE: '0', TYCON_PACKS_DEFAULT: 'none',
      TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${STUB}`.trim(), ...extraEnv, ...(o.env || {}),
    };
    delete e.CODEX_SESSION_ID;
    if (o.codex) { delete e.CLAUDE_CODE_SESSION_ID; e.CODEX_SESSION_ID = sid; }
    return e;
  };
  const correr = (script, args, sid, o = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args],
    { encoding: 'utf8', env: env(sid, o), input: o.input === undefined ? '' : o.input, cwd: R.dir, timeout: 120000 });
  const estado = () => [path.join(casa, '.tycon', 'state'), path.join(casa, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active'))) || path.join(casa, '.tycon', 'state');
  const activo = (sid) => path.join(estado(), 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => fs.writeFileSync(activo(sid), JSON.stringify(m, null, 2));
  const arrancar = (sid, extra = []) => correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous', ...extra], sid);
  const json = (r) => { try { return JSON.parse(r.stdout); } catch (_) { return null; } };
  return { casa, tree, registro, ...R, env, correr, estado, activo, leer, escribir, arrancar, json };
}

// un `codex` de mentira: anota sus argumentos y deja el reporte en el archivo de `-o`
const CODEX_FALSO = `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ argv }) + '\\n');
fs.writeFileSync(argv[argv.indexOf('-o') + 1], '## revisor\\nVeredicto: limpio\\n');
`;

/**
 * Corre `pipeline.js reviewers-run` (el lanzador de los revisores de Codex) en la corrida de `sid` del entorno `E`, con
 * un `codex` de mentira, el perfil de cada revisor y el set de la vuelta. → `{ r, argv }`: la salida del lanzador y los
 * argumentos del primer `codex exec`.
 */
function codexDeMentira(E, sid, revisores, { conSet = true } = {}) {
  const bin = tmp('mr-bin-');
  fs.writeFileSync(path.join(bin, 'codex'), CODEX_FALSO, { mode: 0o755 });
  // en Windows, con su `.exe` al lado: sin él el lanzador no lo arranca y cada revisor sale -1
  windowsShim(path.join(bin, 'codex'));
  const codexHome = path.join(E.casa, '.codex');
  fs.mkdirSync(codexHome, { recursive: true });
  for (const a of revisores) fs.writeFileSync(path.join(codexHome, `${a}.config.toml`), 'model = "x"\n');
  const runs = path.join(E.estado(), 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ctx = path.join(E.casa, 'context.md');
  fs.writeFileSync(ctx, '# contexto\n');
  // sin `conSet`, el set de la vuelta es el que dejó `pipeline.js advisors`
  if (conSet) fs.appendFileSync(path.join(runs, `${sid}.jsonl`), JSON.stringify({ ts: new Date().toISOString(), event: 'step5-start', expected: revisores, iter: 1, context_file: ctx }) + '\n');
  const log = path.join(E.casa, 'fake-codex.jsonl');
  const r = E.correr('pipeline.js', ['reviewers-run', '--repo', E.dir, '--story', E.story], sid,
    { codex: true, env: { CODEX_HOME: codexHome, FAKE_CODEX_LOG: log, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  let argv = [];
  try { argv = JSON.parse(fs.readFileSync(log, 'utf8').split('\n')[0]).argv; } catch (_) { argv = []; }
  return { r, argv };
}

module.exports = { RAIZ, SCRIPTS, tmp, git, sha, fabrica, modo, perfil, repoDePrueba, clickear, elegir, cuentaDePrueba, modoPredeterminado, datesCode, withModes, modesOff, llave, fixedDates, entorno, codexDeMentira, limpiar };
