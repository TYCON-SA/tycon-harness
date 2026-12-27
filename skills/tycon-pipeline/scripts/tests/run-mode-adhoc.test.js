#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * run-mode-adhoc.test.js — el camino corto con el modo de trabajo (@story-9.7, tanda b, etapa 2).
 *
 *   T22  un registro de un modo con historia («Mejora») no abre el camino corto y no escribe el carril
 *   T23  uno sin historia («Cambio chico») abre y deja el modo escrito en el carril
 *   T7c  el arreglo de un rojo de CI no mira el modo (9.11, criterio 7)
 *   T26  con modo, `adhoc test` sin comando corre el portón con la base del carril y anota lo tocado; con un comando
 *        corre el de la sesión, y en un producto el guardado lo cuenta como lo tocado sin medir (una sola regla, la del
 *        freno de guardar, juzga qué repo es del arnés)
 *   T27  sin pruebas de lo tocado: de entrada el freno de guardar lo anota y guarda; con «frenar», no guarda
 *   T28  lo tocado sin medir: lo mismo, con su motivo
 *   T29  un archivo sin líneas tocadas medibles no cuenta
 *   T38  la decisión no carga nada de arriba, y el freno decide con el carril aunque se borre el registro del modo
 *   T41  un carril abierto con modo sigue con él aunque se saque el registro (la fecha de salida, 9.24)
 *   T31  sin registro del modo, el camino corto es el de hoy: sin modo en el carril, el comando de la sesión, sin
 *        cruce con lo tocado y el mismo guardado
 *
 * El portón de verdad no corre: un archivo que se carga antes del guion (`--require`) reemplaza `correr` de
 * lib/lane-test-gate.js por uno que devuelve el informe que deja la prueba al lado del repo.
 *
 * stable-data: crea repos de git, casas y perfiles en carpetas temporales; el reloj es el de la máquina porque el click
 * del modo se mira contra él; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/run-mode-adhoc.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
require('./lib/core-signals-pack.js').instalar();
const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const LANE = path.join(SCRIPTS, 'lib', 'lane-test-gate.js');
const DECISION = path.join(SCRIPTS, 'lib', 'adhoc-touched-tests.js');
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const decision = require(DECISION);
const laneGate = require(LANE);
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const oa = require(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { sinLaMaquina } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const CUENTA = path.join(__dirname, 'lib', 'account-home-stub.js');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', msg);
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

/** Un repo de producto con su origen, `main` empujada y la rama de trabajo. */
function repo(raiz, nombre = 'producto', rama = 'wt/arreglo') {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'remote', 'set-head', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', rama);
  return dir;
}

/** El perfil del equipo, con los modos de fábrica. */
function perfil() {
  const dir = tmp('rma-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes: {},
  }, null, 2));
  return dir;
}

// reloj: el click del modo vence a los minutos y el guion lo mira contra la hora de la máquina; no mide cuánto tarda nada
let reloj = Date.now() - 50 * 60000;
/** El registro aceptado del modo `nombre` en la rama, con el click anotado como lo anota el gancho. */
function elegir(casa, dir, nombre, sesion = 'ses-rma') {
  reloj += 60000;
  const ahora = reloj;
  const o = { live: true, ahora, presencia: null, casa, tree: perfil(), sesion, cambio: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), tanda: null, historia: null, repo: dir };
  const c = WMC.askFor(o);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(c.pregunta + nombre + ahora).slice(0, 6)}`, tool_response: { answers: { [c.pregunta]: nombre } } };
  for (const r of registrosDe(evento, { ahora: ahora - 30000 })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  const r = WMC.record(o);
  assert.ok(r.ok, `registró ${nombre}: ${r.motivo}`);
  return r;
}

/** El archivo que reemplaza el portón: devuelve lo que la prueba dejó al lado del repo y anota con qué lo llamaron. */
function portonFalso(raiz) {
  const f = path.join(raiz, 'porton-falso.js');
  fs.writeFileSync(f, [
    "'use strict';",
    `const m = require(${JSON.stringify(LANE)});`,
    "const fs = require('fs');",
    'm.correr = (o) => {',
    "  fs.writeFileSync(`${o.repo}-llamado.json`, JSON.stringify(o));",
    "  return JSON.parse(fs.readFileSync(`${o.repo}-porton.json`, 'utf8'));",
    '};',
    '',
  ].join('\n'));
  return f;
}
const informe = (dir, o) => fs.writeFileSync(`${dir}-porton.json`, JSON.stringify(o));
const llamado = (dir) => { try { return JSON.parse(fs.readFileSync(`${dir}-llamado.json`, 'utf8')); } catch (_) { return null; } };

const estadoDe = (h) => path.join(h, '.claude', '.tycon-pipeline');
const carrilDe = (h, sid) => { try { return JSON.parse(fs.readFileSync(path.join(estadoDe(h), 'adhoc', `${sid}.json`), 'utf8')); } catch (_) { return null; } };
const gates = (h) => { try { return fs.readFileSync(path.join(estadoDe(h), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

// la casa de la cuenta de cada casa de prueba, aparte: el click del modo se busca en la de la cuenta, y la ventana de la
// firma no firma con el estado en ella
const CUENTAS = new Map();
const cuentaDe = (h) => { if (!CUENTAS.has(h)) CUENTAS.set(h, tmp('cuenta-')); return CUENTAS.get(h); };
/** El entorno de un guion: la casa de prueba y, aparte, la de la cuenta (el click del modo se busca ahí). */
function entorno(h, sid, { preload = [] } = {}) {
  const env = { ...sinLaMaquina(process.env, h), CLAUDE_CODE_SESSION_ID: sid, TYCON_TEST_ACCOUNT_HOME: cuentaDe(h), TYCON_LANE_LLM: '0' };
  env.NODE_OPTIONS = [CUENTA, ...preload].map((p) => `--require ${p}`).join(' ');
  return env;
}
function pedir(h, sid, dir, pedido, o = {}) {
  const repos = path.join(h, 'raiz-de-repos');
  fs.mkdirSync(repos, { recursive: true });
  const env = conVentana({ ...entorno(h, sid, o), TYCON_REPOS_ROOT: repos });
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(pedido)], { cwd: dir, encoding: 'utf8', env, windowsHide: true });
}
function marker(h, sid, args, dir, o = {}) {
  return spawnSync(process.execPath, [MARKER, ...args], { cwd: dir, encoding: 'utf8', env: entorno(h, sid, o), windowsHide: true, input: '' });
}

/** Un carril firmado con el archivo de código tocado y, si se pide, el modo escrito al abrir. */
function conCarril(h, sid, dir, extra = {}) {
  const state = estadoDe(h);
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const a = path.join(dir, 'src', 'a.js');
  fs.writeFileSync(a, 'module.exports = 2;\n');
  git(dir, 'add', '.');
  const carril = { reason: 'arreglo del combo de clientes', maxFiles: 5, allowedFiles: [a], files: [a], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', cwd: dir,
    bases: { [dir]: { sha: git(dir, 'rev-parse', 'origin/main'), traida: true, origen: git(dir, 'remote', 'get-url', 'origin') } }, ...extra };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(carril));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return a;
}
const CAMBIO_CHICO = { id: 'small-change', nombre: 'Cambio chico', historia: 'none' };
const guardar = (dir, sid, h) => saveBrake.decidir({ command: 'git commit -m x', cwd: dir, sid, home: h });
const SALIDA_VERDE = '✔ combo (1.2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n';
const conTocado = (porArchivo, extra = {}) => ({ codigo: 0, salida: SALIDA_VERDE, tocado: { porArchivo, sinDatos: [], sinCruce: null, ...extra } });

// --- la decisión y lo que se lee del portón ---------------------------------------------------------------------------

test('T27 Decision_SinPruebasDeLoTocado_DeEntradaAnota @story-9.7 @ac-27', () => {
  assert.equal(decision.AL_FALTAR, 'anotar', 'de entrada se anota: frenar lo decide el dueño');
  const d = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: { 'src/a.js': { cubiertas: 0, medibles: 3 }, 'src/b.js': { cubiertas: 2, medibles: 2 } }, sinDatos: [] } } });
  assert.equal(d.estado, 'sin-pruebas');
  assert.deepEqual(d.archivos, ['src/a.js']);
  assert.equal(d.accion, 'anotar');
  assert.match(d.texto, /sin pruebas de lo tocado: src\/a\.js — ninguna prueba pasa por las líneas que cambiaste/);
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: { 'src/b.js': { cubiertas: 1, medibles: 2 } }, sinDatos: [] } } }), null, 'con una línea ejecutada, probado');
  const siete = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => [`src/${x}.js`, { cubiertas: 0, medibles: 1 }]));
  const muchos = decision.decidir({ modo: { id: 'urgent' }, pruebas: { tocado: { porArchivo: siete, sinDatos: [] } } });
  assert.equal(muchos.archivos.length, 7);
  assert.match(muchos.texto, /src\/e\.js y 2 más —/);
  assert.match(decision.decidir({ modo: { id: 'urgent' }, pruebas: { codigo: 0 } }).texto, /en el modo urgent/, 'sin nombre, el id');
});

test('T28 Decision_SinMedir_ConSuMotivo @story-9.7 @ac-28', () => {
  const sinDatos = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: {}, sinDatos: ['Views/Home.cshtml'] } } });
  assert.equal(sinDatos.estado, 'sin-medir');
  assert.deepEqual(sinDatos.archivos, ['Views/Home.cshtml']);
  assert.match(sinDatos.texto, /sin medir: Views\/Home\.cshtml \(sin datos de cobertura\)/);
  const sinCruce = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: {}, sinDatos: [], sinCruce: 'el corredor no mide cobertura' } } });
  assert.equal(sinCruce.estado, 'sin-medir');
  assert.match(sinCruce.texto, /el corredor no mide cobertura/);
  const sinTocado = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { codigo: 0 } });
  assert.equal(sinTocado.estado, 'sin-medir', 'una corrida sin lo tocado no se da por probada');
});

test('T29 Decision_SinLineasMedibles_NoCuenta @story-9.7 @ac-29', () => {
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: { 'src/a.js': { cubiertas: 0, medibles: 0 } }, sinDatos: [] } } }), null);
  assert.equal(decision.decidir({ modo: null, pruebas: { tocado: { porArchivo: { 'src/a.js': { cubiertas: 0, medibles: 3 } } } } }), null, 'sin modo, nada');
});

test('T26a LaneTestGate_LoTocadoDelInforme @story-9.7 @ac-26', () => {
  const t = laneGate.tocadoDe({ coverage: { touched_lines: { covered: 1, measurable: 4, per_file: { 'src/a.js': { covered: 1, measurable: 3, pct: 33.3 }, 'src/b.js': { covered: 0, measurable: 1, pct: 0 } } }, touched_lines_pct: 25, touched_files_without_coverage_data: ['x.cshtml'] } });
  assert.deepEqual(t.porArchivo, { 'src/a.js': { cubiertas: 1, medibles: 3 }, 'src/b.js': { cubiertas: 0, medibles: 1 } });
  assert.deepEqual(t.sinDatos, ['x.cshtml']);
  assert.equal(t.sinCruce, null);
  assert.equal(t.porcentaje, 25);
  assert.match(laneGate.tocadoDe({}).sinCruce, /no dejó la cobertura/);
  assert.equal(laneGate.tocadoDe({ coverage: { touched_no_cross_check: 'sin cruce: no hubo base' } }).sinCruce, 'sin cruce: no hubo base');
  // un archivo tocado que el portón no pudo leer cuenta como sin datos (hallazgo confirmado del pase)
  const ilegible = laneGate.tocadoDe({ coverage: { touched_lines: { per_file: {} }, touched_files_without_coverage_data: [], touched_files_unreadable: ['nuevo.js'] } });
  assert.deepEqual(ilegible.sinDatos, ['nuevo.js']);
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: ilegible } }).estado, 'sin-medir');
  // con cobertura pero sin lo tocado no está probado: sin cruce
  assert.match(laneGate.tocadoDe({ coverage: { touched_lines_pct: 100 } }).sinCruce, /no trae lo tocado/);
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: laneGate.tocadoDe({ coverage: { lines: 90 } }) } }).estado, 'sin-medir');
  assert.equal(laneGate.baseDelCarril({ bases: { '/r': { sha: 'abc1234' } } }, '/r'), 'abc1234');
  assert.equal(laneGate.baseDelCarril({ bases: { '/r': { sha: null } } }, '/r'), null);
});

/** Un portón de mentira con la forma del de verdad: anota la base que recibió y deja el informe según `modo-falso.txt`. */
function portonDeGuion(raiz) {
  const f = path.join(raiz, 'porton.sh');
  fs.writeFileSync(f, [
    '#!/usr/bin/env bash',
    'repo="$1"',
    'mkdir -p "$repo/.advisors"',
    'printf "%s" "${TYCON_COVERAGE_BASE:-sin-base}" > "$repo/base-vista.txt"',
    'printf "%s" "${TYCON_TEST_SCOPE:-}${TYCON_TEST_GATE_PART:-}${TYCON_TEST_GATE_OUT_FILE:-}${REPO_RUN:-}${GENERICO:-}${BASH_ENV:-}" > "$repo/ajeno-visto.txt"',
    'case "$(cat "$repo/modo-falso.txt" 2>/dev/null)" in',
    '  roto) printf "{" > "$repo/.advisors/tests-result.json"; exit 1 ;;',
    '  nada) exit 3 ;;',
    '  *) printf "%s" \'{"coverage":{"touched_lines":{"per_file":{"src/a.js":{"covered":1,"measurable":2}}}}}\' > "$repo/.advisors/tests-result.json" ;;',
    'esac',
    'echo "corrio el porton"',
    '',
  ].join('\n'));
  return f;
}

test('T26b LaneTestGate_CorreElPortonConLaBaseDelCarril @story-9.7 @ac-26', () => {
  const raiz = tmp('t26b-');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(dir);
  const porton = portonDeGuion(raiz);
  const vista = () => fs.readFileSync(path.join(dir, 'base-vista.txt'), 'utf8');
  const AJENAS = { TYCON_COVERAGE_BASE: 'HEAD', TYCON_TEST_SCOPE: 'nada', TYCON_TEST_GATE_PART: '9', TYCON_TEST_GATE_OUT_FILE: '/dev/null', REPO_RUN: '/otra', GENERICO: '1', BASH_ENV: '/dev/null' };
  const antes = Object.fromEntries(Object.keys(AJENAS).map((k) => [k, process.env[k]]));
  // lo que traiga la sesión en su entorno no llega al portón: podría dejarlo sin nada tocado
  Object.assign(process.env, AJENAS);
  try {
    let r = laneGate.correr({ repo: dir, base: 'abc1234', porton });
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /corrio el porton/);
    assert.equal(vista(), 'abc1234', 'con la base del carril');
    assert.equal(fs.readFileSync(path.join(dir, 'ajeno-visto.txt'), 'utf8'), '', 'ni el alcance, ni la parte, ni la salida de la sesión');
    assert.deepEqual(r.tocado.porArchivo, { 'src/a.js': { cubiertas: 1, medibles: 2 } });
    r = laneGate.correr({ repo: dir, porton });
    assert.equal(vista(), 'sin-base', 'sin base en el carril, el portón busca la suya');
    // un informe roto no cuenta
    fs.writeFileSync(path.join(dir, 'modo-falso.txt'), 'roto');
    r = laneGate.correr({ repo: dir, porton });
    assert.equal(r.codigo, 1);
    assert.match(r.tocado.sinCruce, /no dejó su informe \(salió con 1\)/);
    // un informe que quedó de antes no es de esta corrida
    fs.writeFileSync(path.join(dir, '.advisors', 'tests-result.json'), JSON.stringify({ coverage: { touched_lines: { per_file: {} } } }));
    fs.writeFileSync(path.join(dir, 'modo-falso.txt'), 'nada');
    r = laneGate.correr({ repo: dir, porton });
    assert.equal(r.codigo, 3);
    assert.match(r.tocado.sinCruce, /no dejó su informe \(salió con 3\)/);
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('T26c LaneTestGate_EnWindowsConElBashDeGit @story-9.7 @ac-26', () => {
  const raiz = tmp('t26c-');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(dir);
  const porton = portonDeGuion(raiz);
  // en Windows, `bash` a secas pasa a ser el bash de Git, como en `marker.js run-check`; sin él, no se lanza
  const sinGit = laneGate.correr({ repo: dir, porton, lanzamiento: { platform: 'win32', findGitBash: () => ({ path: null, reason: 'no está' }) } });
  assert.equal(sinGit.codigo, 127);
  assert.match(sinGit.tocado.sinCruce, /el portón no se pudo lanzar: .*lanzador de WSL/);
  assert.equal(fs.existsSync(path.join(dir, 'base-vista.txt')), false);
  if (process.platform === 'win32') return;
  const conGit = laneGate.correr({ repo: dir, porton, lanzamiento: { platform: 'win32', findGitBash: () => ({ path: '/bin/bash' }) } });
  assert.equal(conGit.codigo, 0, conGit.salida);
  assert.deepEqual(conGit.tocado.porArchivo, { 'src/a.js': { cubiertas: 1, medibles: 2 } });
});

test('T38a Carril_LaDecisionNoCargaNadaDeArriba @story-9.7', () => {
  const fuente = fs.readFileSync(DECISION, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.deepEqual(fuente.match(/require\s*\(/g) || [], [], 'la capa de las decisiones no carga el portón, el modo ni el informe');
});

// --- abrir --------------------------------------------------------------------------------------------------------

test('T22 AdhocSet_ModoConHistoria_NoAbre @story-9.7 @ac-22', () => {
  const raiz = tmp('t22-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Mejora');
  const r = pedir(h, 's22', dir, { reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /el modo Mejora lleva historia: arrancá la corrida con `pipeline\.js start`/);
  assert.equal(carrilDe(h, 's22'), null, 'no escribe el carril');
});

test('T23 AdhocSet_ModoSinHistoria_ElModoQuedaEnElCarril @story-9.7 @ac-23', () => {
  const raiz = tmp('t23-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Cambio chico');
  const r = pedir(h, 's23', dir, { reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  assert.equal(r.status, 0, r.stderr);
  const c = carrilDe(h, 's23');
  assert.equal(c.modo, undefined);
  // la misma forma que el marcador de una corrida con historia: `run-mode.workModeOf`
  assert.equal(c.workMode.id, 'small-change');
  assert.equal(c.workMode.nombre, 'Cambio chico');
  assert.match(c.workMode.huella_modo, /^[0-9a-f]{64}$/);
  assert.ok(Array.isArray(c.workMode.pasos));
  const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
  assert.deepEqual(Object.keys(c.workMode).sort(), Object.keys(RM.workModeOf(RM.modeOf({ repo: dir, casa: cuentaDe(h), log: () => {} }) || { copia: {} })).sort());
});

test('T7c AdhocSet_RojoDeCI_NoMiraElModo @story-9.11 @ac-7', () => {
  const marcadorAdhoc = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const leer = () => { throw new Error('no tenía que leer el modo'); };
  assert.equal(marcadorAdhoc.modoParaAbrir({ ciRojo: { pedido: 17 }, actual: null, otraCopia: false, leer }), null);
  const mejora = { workMode: { id: 'improvement', nombre: 'Mejora' }, historia: 'short' };
  assert.deepEqual(marcadorAdhoc.modoParaAbrir({ ciRojo: null, actual: null, otraCopia: false, leer: () => mejora }), mejora);
  // el carril que ya estaba abierto en esta copia conserva el suyo, también sin modo
  assert.equal(marcadorAdhoc.modoParaAbrir({ ciRojo: null, actual: { reason: 'x' }, otraCopia: false, leer }), null);
  assert.deepEqual(marcadorAdhoc.modoParaAbrir({ ciRojo: null, actual: { workMode: CAMBIO_CHICO }, otraCopia: false, leer }), { workMode: CAMBIO_CHICO, historia: 'none' });
});

// --- las pruebas y el guardado -----------------------------------------------------------------------------------

test('T26 AdhocTest_ConModo_CorreElPortonYAnotaLoTocado @story-9.7 @ac-26 @ac-34', () => {
  const raiz = tmp('t26-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's26', dir, { workMode: CAMBIO_CHICO });
  const falso = portonFalso(raiz);
  // con un comando corre el de la sesión, sin el portón; en un producto, al guardar cuenta como lo tocado sin medir (el
  // freno de guardar es el único que juzga qué repo es del arnés)
  const conComando = marker(h, 's26', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir, { preload: [falso] });
  assert.equal(conComando.status, 0, conComando.stderr);
  assert.equal(llamado(dir), null, 'no corrió el portón');
  assert.equal(carrilDe(h, 's26').pruebas.porton, undefined);
  assert.ok(!(guardar(dir, 's26', h) || {}).texto, 'de entrada anota y guarda');
  const sinMedir = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(sinMedir.length, 1, JSON.stringify(gates(h)));
  assert.equal(sinMedir[0].estado, 'sin-medir');
  assert.match(sinMedir[0].reason, /la corrida no midió lo tocado — en el modo Cambio chico las pruebas las corre `adhoc test` sin comando/);
  informe(dir, conTocado({ 'src/a.js': { cubiertas: 1, medibles: 1 } }));
  const r = marker(h, 's26', ['adhoc', 'test'], dir, { preload: [falso] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(llamado(dir).repo, dir);
  assert.equal(llamado(dir).base, git(dir, 'rev-parse', 'origin/main'), 'con la base del carril');
  const p = carrilDe(h, 's26').pruebas;
  assert.equal(p.porton, true);
  assert.deepEqual(p.tocado.porArchivo, { 'src/a.js': { cubiertas: 1, medibles: 1 } });
  assert.match(p.huella, /^[0-9a-f]{64}$/);
  const g = guardar(dir, 's26', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
});

test('T27b Guardar_SinPruebasDeLoTocado_AnotaYGuarda @story-9.7 @ac-27', () => {
  const raiz = tmp('t27-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's27', dir, { workMode: CAMBIO_CHICO });
  informe(dir, conTocado({ 'src/a.js': { cubiertas: 0, medibles: 1 } }));
  assert.equal(marker(h, 's27', ['adhoc', 'test'], dir, { preload: [portonFalso(raiz)] }).status, 0);
  const g = guardar(dir, 's27', h);
  assert.ok(!(g && (g.texto || g.pregunta)), `de entrada guarda: ${JSON.stringify(g)}`);
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1, JSON.stringify(gates(h)));
  assert.equal(anotado[0].status, 'noted');
  assert.equal(anotado[0].estado, 'sin-pruebas');
  assert.deepEqual(anotado[0].archivos, ['src/a.js']);
});

test('T27c Guardar_SinPruebasDeLoTocado_ConFrenar_NoGuarda @story-9.7 @ac-27', (t) => {
  const raiz = tmp('t27c-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's27c', dir, { workMode: CAMBIO_CHICO });
  informe(dir, conTocado({ 'src/a.js': { cubiertas: 0, medibles: 1 } }));
  assert.equal(marker(h, 's27c', ['adhoc', 'test'], dir, { preload: [portonFalso(raiz)] }).status, 0);
  // la otra respuesta del dueño es un renglón de la pieza de la decisión: se compila con ese renglón cambiado y el freno
  // de guardar la carga como siempre
  const Module = require('module');
  const fuente = fs.readFileSync(DECISION, 'utf8');
  const RENGLON = /^const AL_FALTAR = ANOTAR;$/m;
  assert.equal((fuente.match(new RegExp(RENGLON.source, 'gm')) || []).length, 1, 'la respuesta del dueño es un solo renglón');
  const frenar = new Module(DECISION, module);
  frenar.filename = DECISION;
  frenar.paths = Module._nodeModulePaths(path.dirname(DECISION));
  frenar._compile(fuente.replace(RENGLON, 'const AL_FALTAR = FRENAR;'), DECISION);
  frenar.loaded = true;
  const original = require.cache[DECISION];
  require.cache[DECISION] = frenar;
  t.after(() => { require.cache[DECISION] = original; });
  const g = guardar(dir, 's27c', h);
  assert.ok(g && /sin pruebas de lo tocado: src\/a\.js/.test(g.texto), JSON.stringify(g));
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1);
  assert.equal(anotado[0].status, 'blocked');
  // «sin medir» con «frenar» tampoco guarda: una corrida con el comando de la sesión
  const h2 = tmp('home-');
  const dir2 = repo(tmp('t27c2-'));
  conCarril(h2, 's27d', dir2, { workMode: CAMBIO_CHICO });
  assert.equal(marker(h2, 's27d', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir2).status, 0);
  const g2 = guardar(dir2, 's27d', h2);
  assert.ok(g2 && /sin medir: la corrida no midió lo tocado/.test(g2.texto), JSON.stringify(g2));
  assert.equal(gates(h2).filter((x) => x.name === 'touched-tests')[0].status, 'blocked');
});

test('T28b Guardar_SinMedir_AnotaYGuarda @story-9.7 @ac-28', () => {
  const raiz = tmp('t28-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's28', dir, { workMode: CAMBIO_CHICO });
  informe(dir, conTocado({}, { sinDatos: ['src/a.js'] }));
  assert.equal(marker(h, 's28', ['adhoc', 'test'], dir, { preload: [portonFalso(raiz)] }).status, 0);
  const g = guardar(dir, 's28', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1);
  assert.equal(anotado[0].estado, 'sin-medir');
});

test('T28c Guardar_ModoIlegible_NoAfloja @story-9.7 @ac-28', () => {
  const raiz = tmp('t28c-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's28c', dir, { workMode: 'roto' });
  assert.equal(marker(h, 's28c', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir).status, 0);
  guardar(dir, 's28c', h);
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1, JSON.stringify(gates(h)));
  assert.equal(anotado[0].estado, 'sin-medir');
  assert.equal(anotado[0].modo, 'ilegible');
});

test('T30 Guardar_VariosRepos_LoTocadoPorRepo @story-9.7 @ac-30', () => {
  const raiz = tmp('t30-');
  const h = tmp('home-');
  const uno = repo(raiz, 'uno');
  const otro = repo(raiz, 'otro');
  conCarril(h, 's30', uno, { workMode: CAMBIO_CHICO });
  const b = path.join(otro, 'src', 'a.js');
  fs.writeFileSync(b, 'module.exports = 3;\n');
  git(otro, 'add', '.');
  const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const c0 = carrilDe(h, 's30');
  const c = { ...c0, allowedFiles: [...c0.allowedFiles, b], files: [...c0.files, b],
    bases: { ...c0.bases, [otro]: { sha: git(otro, 'rev-parse', 'origin/main'), traida: true, origen: git(otro, 'remote', 'get-url', 'origin') } } };
  const m = base.medirLoPropio(c);
  const corrida = (r, cubiertas) => ({ comando: laneGate.PORTON, codigo: 0, at: new Date().toISOString(), huella: base.huellaDelCarril(c, m, { repo: r }), salida: SALIDA_VERDE, cuantas: 1,
    porton: true, tocado: { porArchivo: { 'src/a.js': { cubiertas, medibles: 1 } }, sinDatos: [], sinCruce: null } });
  c.pruebasPorRepo = { [uno]: corrida(uno, 1), [otro]: corrida(otro, 0) };
  fs.writeFileSync(path.join(estadoDe(h), 'adhoc', 's30.json'), JSON.stringify(c));
  const g = guardar(uno, 's30', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1, JSON.stringify(gates(h)));
  assert.equal(anotado[0].repo, 'otro', 'cada repo con lo suyo');
  assert.equal(anotado[0].estado, 'sin-pruebas');
  assert.match(anotado[0].reason, /sin pruebas de lo tocado en otro: src\/a\.js/);
});

// --- de punta a punta, con el portón de verdad ------------------------------------------------------------------------

const A_BASE = "'use strict';\nfunction f(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\nmodule.exports = { f };\n";
/** Un producto de juguete con su suites.json: una prueba que pasa por la rama `x` de lib/a.js; lib/c.js no la carga nadie. */
function repoConPruebas(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  const escribir = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  escribir('scripts/tests/suites.json', JSON.stringify({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }], semanales: [] }));
  escribir('lib/a.js', A_BASE);
  escribir('lib/c.js', "'use strict';\nmodule.exports = 3;\n");
  escribir('scripts/tests/a.test.js', "'use strict';\nconst { test } = require('node:test');\nconst assert = require('node:assert');\nconst { f } = require('../../lib/a.js');\ntest('f', () => { assert.equal(f(true), 1); });\n");
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', 'wt/arreglo');
  return dir;
}
/** El cambio de cada resultado: una línea que la prueba ejecuta, una que no, o un archivo que ninguna prueba carga. */
const CAMBIOS = {
  probado: (dir) => fs.writeFileSync(path.join(dir, 'lib', 'a.js'), A_BASE.replace('return 1;', 'return 1 + 0;')),
  'sin-pruebas': (dir) => fs.writeFileSync(path.join(dir, 'lib', 'a.js'), A_BASE.replace('return 2;', 'return 2 + 0;')),
  'sin-medir': (dir) => fs.writeFileSync(path.join(dir, 'lib', 'c.js'), "'use strict';\nmodule.exports = 4;\n"),
};
/** Un carril firmado con modo sobre los repos de juguete, con lib/a.js y lib/c.js de cada uno en la lista. */
function carrilDeJuguete(h, sid, dirs) {
  const state = estadoDe(h);
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const files = dirs.flatMap((d) => [path.join(d, 'lib', 'a.js'), path.join(d, 'lib', 'c.js')]);
  const bases = Object.fromEntries(dirs.map((d) => [d, { sha: git(d, 'rev-parse', 'origin/main'), traida: true, origen: git(d, 'remote', 'get-url', 'origin') }]));
  const carril = { reason: 'arreglo del combo de clientes', maxFiles: 5, allowedFiles: files, files, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', cwd: dirs[0], bases, workMode: CAMBIO_CHICO };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(carril));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
}

test('T26d DePuntaAPunta_ElPortonDeVerdad_LosTresResultados @story-9.7 @ac-26 @ac-27 @ac-28', () => {
  const esperado = { probado: null, 'sin-pruebas': ['lib/a.js'], 'sin-medir': ['lib/c.js'] };
  for (const [caso, archivos] of Object.entries(esperado)) {
    const raiz = tmp(`t26d-${caso}-`);
    const h = tmp('home-');
    const dir = repoConPruebas(raiz, 'producto');
    carrilDeJuguete(h, `s26d-${caso}`, [dir]);
    CAMBIOS[caso](dir);
    git(dir, 'add', '.');
    // sin el portón falso: `adhoc test` corre test-gate.sh --touched sobre el repo
    const r = marker(h, `s26d-${caso}`, ['adhoc', 'test'], dir);
    assert.equal(r.status, 0, `${caso}: ${r.stderr}`);
    const p = carrilDe(h, `s26d-${caso}`).pruebas;
    assert.equal(p.porton, true, caso);
    assert.match(p.comando, /test-gate\.sh .* --touched$/, caso);
    const g = guardar(dir, `s26d-${caso}`, h);
    assert.ok(!(g && (g.texto || g.pregunta)), `${caso}: de entrada anota y guarda: ${JSON.stringify(g)}`);
    const anotado = gates(h).filter((x) => x.name === 'touched-tests');
    if (!archivos) {
      assert.deepEqual(anotado, [], `${caso}: la prueba pasa por la línea cambiada: ${JSON.stringify(p.tocado)}`);
      assert.deepEqual(p.tocado.porArchivo, { 'lib/a.js': { cubiertas: 1, medibles: 1 } });
      continue;
    }
    assert.equal(anotado.length, 1, `${caso}: ${JSON.stringify(p.tocado)}`);
    assert.equal(anotado[0].estado, caso);
    assert.deepEqual(anotado[0].archivos, archivos);
    assert.equal(anotado[0].status, 'noted');
  }
});

test('T30b DePuntaAPunta_ElPortonDeVerdad_DosRepos @story-9.7 @ac-30', () => {
  const raiz = tmp('t30b-');
  const h = tmp('home-');
  const uno = repoConPruebas(raiz, 'uno');
  const otro = repoConPruebas(raiz, 'otro');
  carrilDeJuguete(h, 's30b', [uno, otro]);
  CAMBIOS.probado(uno);
  git(uno, 'add', '.');
  CAMBIOS['sin-pruebas'](otro);
  git(otro, 'add', '.');
  // cada repo con su corrida del portón, por `--repo`
  for (const d of [uno, otro]) {
    const r = marker(h, 's30b', ['adhoc', 'test', '--repo', d], uno);
    assert.equal(r.status, 0, r.stderr);
  }
  const c = carrilDe(h, 's30b');
  assert.deepEqual(Object.keys(c.pruebasPorRepo).sort(), [otro, uno].sort());
  assert.deepEqual(c.pruebasPorRepo[uno].tocado.porArchivo, { 'lib/a.js': { cubiertas: 1, medibles: 1 } });
  assert.deepEqual(c.pruebasPorRepo[otro].tocado.porArchivo, { 'lib/a.js': { cubiertas: 0, medibles: 1 } });
  const g = guardar(uno, 's30b', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1, JSON.stringify(anotado));
  assert.equal(anotado[0].repo, 'otro');
  assert.equal(anotado[0].estado, 'sin-pruebas');
});

test('T7d CiRojo_ConModo_ElCaminoDeHoy @story-9.7 @story-9.11', () => {
  const raiz = tmp('t7d-');
  const h = tmp('home-');
  const dir = repo(raiz);
  // el arreglo de un rojo de CI no mira el modo: ni el portón al probar ni lo tocado al guardar
  conCarril(h, 's7d', dir, { workMode: CAMBIO_CHICO, ciRojo: { pedido: 1, control: 'pruebas', repo: dir } });
  const falso = portonFalso(raiz);
  const sinComando = marker(h, 's7d', ['adhoc', 'test'], dir, { preload: [falso] });
  assert.notEqual(sinComando.status, 0);
  assert.equal(llamado(dir), null, 'no corrió el portón');
  const r = marker(h, 's7d', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir, { preload: [falso] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's7d').pruebas.porton, undefined);
  assert.equal(llamado(dir), null);
  guardar(dir, 's7d', h);
  assert.deepEqual(gates(h).filter((x) => x.name === 'touched-tests'), []);
});

test('T41 Carril_ConModo_SigueAunqueSeSaqueElRegistro @story-9.7 @story-9.24', () => {
  const raiz = tmp('t41-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const reg = elegir(cuentaDe(h), dir, 'Cambio chico');
  assert.equal(pedir(h, 's41', dir, { reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['src/a.js'] }).status, 0);
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 2;\n');
  // se saca la fecha de los modos: ya no hay registro que leer
  fs.rmSync(reg.archivo, { force: true });
  assert.equal(require(path.join(SCRIPTS, 'lib', 'run-mode.js')).modeOf({ repo: dir, casa: cuentaDe(h), log: () => {} }), null);
  informe(dir, conTocado({ 'src/a.js': { cubiertas: 0, medibles: 1 } }));
  const r = marker(h, 's41', ['adhoc', 'test'], dir, { preload: [portonFalso(raiz)] });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(llamado(dir), 'corrió el portón: el modo es el del carril');
  // T38: el freno decide con el carril, sin el registro
  guardar(dir, 's41', h);
  assert.equal(gates(h).filter((x) => x.name === 'touched-tests').length, 1);
});

test('T31 SinModo_ElCaminoCortoDeHoy @story-9.7 @ac-31', () => {
  const raiz = tmp('t31-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const r = pedir(h, 's31', dir, { reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's31').workMode, undefined, 'sin modo en el carril');
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 2;\n');
  // sin comando, el uso de hoy; con comando, el comando de la sesión, sin portón ni cruce con lo tocado
  const falso = portonFalso(raiz);
  const sinComando = marker(h, 's31', ['adhoc', 'test'], dir, { preload: [falso] });
  assert.equal(sinComando.status, 2);
  assert.match(sinComando.stderr, /uso — adhoc test -- <comando de pruebas>/);
  const t = marker(h, 's31', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir, { preload: [falso] });
  assert.equal(t.status, 0, t.stderr);
  assert.equal(llamado(dir), null, 'no corrió el portón');
  const p = carrilDe(h, 's31').pruebas;
  assert.equal(p.porton, undefined);
  assert.equal(p.tocado, undefined);
  const g = guardar(dir, 's31', h);
  assert.ok(!(g && (g.texto || g.pregunta)), JSON.stringify(g));
  assert.equal(gates(h).filter((x) => x.name === 'touched-tests').length, 0);
});
