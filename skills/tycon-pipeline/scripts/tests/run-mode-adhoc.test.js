#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * run-mode-adhoc.test.js — el camino corto con el modo de trabajo (@story-9.7, tanda b, etapa 2).
 *
 *   T22  un registro de un modo con historia («Mejora») no abre el camino corto y no escribe el carril
 *   T23  uno sin historia («Cambio chico») abre y deja el modo escrito en el carril
 *   T7c  el arreglo de un rojo de CI no mira el modo (9.11, criterio 7)
 *   T42  el modo se registra después de la firma, con su vía, y antes de escribir el carril; con historia, no lo escribe
 *   T10  con --for-session, el click del cuadro es de la sesión que corre el comando; T10b: repetir el pedido después
 *        del click registra el modo, y el cuadro ofrece sólo los modos sin historia; T10c: ampliar un carril viejo sin
 *        la persona no elige un modo
 *   T9   el segundo arreglo de la rama abre: el registro del modo no cuenta como archivo fuera de la lista
 *   T26  con modo, `adhoc test` sin comando corre el portón con la base del carril y anota lo tocado; con un comando
 *        corre el de la sesión, y en un producto el guardado lo cuenta como lo tocado sin medir (una sola regla, la del
 *        freno de guardar, juzga qué repo es del arnés)
 *   T27  sin pruebas de lo tocado: de entrada el freno de guardar lo anota y guarda; con «frenar», no guarda
 *   T28  lo tocado sin medir: lo mismo, con su motivo
 *   T29  un archivo sin líneas tocadas medibles no cuenta
 *   T32  decisión 345: el código de datos que una prueba simula y la pantalla fuera de la cobertura o sin pruebas no se
 *        anotan; T33 la decisión los saca de lo anotado; T34 sin poder leer las pruebas, no se anota; T35 el portón suma
 *        lo que no se exige a lo tocado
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
const { datesCode } = require('./lib/mode-run.js');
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
function perfil(workModes = {}) {
  const dir = tmp('rma-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes: workModes,
  }, null, 2));
  return dir;
}
/** Un modo de la organización sin historia, como «Cambio chico», con los pasos de `prendidos` encendidos. */
function modoSinHistoriaCon(id, nombre, prendidos) {
  const m = JSON.parse(JSON.stringify(require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js')).FACTORY_MODES.find((x) => x.id === 'small-change')));
  m.id = id;
  m.name = nombre;
  for (const p of prendidos) m.steps[p].on = true;
  return { [id]: m };
}

// reloj: el click del modo vence a los minutos y el guion lo mira contra la hora de la máquina; no mide cuánto tarda nada
let reloj = Date.now() - 50 * 60000;
/** El registro aceptado del modo `nombre` en la rama, con el click anotado como lo anota el gancho. */
function elegir(casa, dir, nombre, sesion = 'ses-rma', tree = perfil(), tanda = null) {
  reloj += 60000;
  const ahora = reloj;
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), tanda, historia: null, repo: dir };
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
const adhocLog = (h) => { try { return fs.readFileSync(path.join(estadoDe(h), 'adhoc.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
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
  const env = conVentana({ ...entorno(h, sid, o), TYCON_REPOS_ROOT: repos }, o.ventana);
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(pedido), ...(o.args || [])], { cwd: dir, encoding: 'utf8', env, windowsHide: true });
}
/** El archivo que se carga antes del guion y prende los modos (la fecha de salida, 9.24): en el arnés siguen apagados. */
function modosPrendidos(raiz) {
  const f = path.join(raiz, 'modos-prendidos.js');
  fs.writeFileSync(f, `'use strict';\n${datesCode(true)}\n`);
  return f;
}
/**
 * El click en el cuadro que arma `adhoc set` (sólo los modos sin historia, con su renglón), anotado como lo anota el
 * gancho para `sesion`, sin registrar nada todavía.
 */
function clickDelCuadro(casa, dir, nombre, sesion, modos = WMC.modosActivos(perfil()).filter((m) => m.story === 'none').map((m) => m.id)) {
  const ahora = Date.now();
  const tree = perfil();
  const { CUADRO_SIN_HISTORIA } = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const c = WMC.askFor({ live: true, ahora, presencia: null, casa, tree, sesion, cambio: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), tanda: null, historia: null, repo: dir, modos, porque: CUADRO_SIN_HISTORIA });
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(c.pregunta + nombre + ahora).slice(0, 6)}`, tool_response: { answers: { [c.pregunta]: nombre } } };
  for (const r of registrosDe(evento, { ahora: ahora - 5000 })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
}
const registrosDelModo = (dir) => { try { return fs.readdirSync(path.join(dir, '.tycon', 'work-mode-choices')).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
const PEDIDO = { reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['src/a.js'] };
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
const CAMBIO_CHICO = { id: 'small-change', nombre: 'Cambio chico', historia: 'none', pasos: ['start', 'implement', 'run-tests', 'prepare-commit'] };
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

// --- lo que no se exige (decisión 345) --------------------------------------------------------------------------------

/** Un repo de producto con código de datos, pantallas y sus pruebas: lo que cada una simula o no. */
function repoConDobles(raiz) {
  const dir = path.join(raiz, 'producto');
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  const escribir = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  escribir('src/Data/AcmeRepository.cs', 'public class AcmeRepository : IAcmeRepository { }\n');
  escribir('tests/Data.Tests/AcmeRepositoryTests.cs', 'public class AcmeRepositoryTests { void T() { var repo = new Mock<IAcmeRepository>(); } }\n');
  escribir('src/Data/BetaRepository.cs', 'public class BetaRepository { }\n');
  escribir('tests/Data.Tests/BetaTests.cs', 'class BetaTests { void T() { o.UseInMemoryDatabase("x"); var r = new BetaRepository(ctx); } }\n');
  // una prueba que nombra la clase sin doble ni base de prueba no la simula
  escribir('src/Data/GammaRepository.cs', 'public class GammaRepository { }\n');
  escribir('tests/Data.Tests/GammaTests.cs', 'class GammaTests { void T() { var r = new GammaRepository(); } }\n');
  escribir('src/Security/RolesConstants.cs', 'public static class RolesConstants { }\n');
  escribir('web/src/api/clientes.ts', 'export const listar = () => 1;\n');
  escribir('web/src/api/clientes.test.ts', "import { listar } from './clientes';\njest.mock('axios');\n");
  escribir('web/src/api/pagos.ts', 'export const pagar = () => 1;\n');
  escribir('web/src/api/pagos.spec.ts', "import { pagar } from './pagos';\nvi.mock('../http');\n");
  escribir('web/src/api/deudas.ts', 'export const deber = () => 1;\n');
  escribir('web/src/api/deudas.test.ts', "import { setupServer } from 'msw/node';\nimport { deber } from './deudas';\n");
  escribir('web/src/api/otros.ts', 'export const otro = () => 1;\n');
  escribir('Views/Home.cshtml', '<h1>x</h1>\n');
  escribir('web/src/Pantalla.tsx', 'export const Pantalla = () => null;\n');
  escribir('web/src/Lista.tsx', 'export const Lista = () => null;\n');
  escribir('web/src/Lista.test.tsx', "import { Lista } from './Lista';\n");
  // el código de un proyecto de pantallas que el repo no mide es parte de la pantalla; un guion suelto, no
  escribir('forms/alta/package.json', JSON.stringify({ dependencies: { react: '^18.0.0' } }));
  escribir('forms/alta/src/api.service.ts', 'export const traer = () => 1;\n');
  escribir('scripts/tarea.mjs', 'export const t = 1;\n');
  // el package.json de la raíz, sin framework de pantallas: corta la búsqueda; uno ilegible no cuenta; el de afuera del
  // repo no se mira
  escribir('package.json', JSON.stringify({ devDependencies: { eslint: '^9.0.0' } }));
  escribir('forms/vista/package.json', JSON.stringify({ devDependencies: { vue: '^3.0.0' } }));
  escribir('forms/vista/a.ts', 'export const a = 1;\n');
  escribir('forms/roto/package.json', '{');
  escribir('forms/roto/b.ts', 'export const b = 1;\n');
  fs.writeFileSync(path.join(raiz, 'package.json'), JSON.stringify({ dependencies: { react: '^18.0.0' } }));
  // un módulo con punto en el nombre se importa sin su extensión; una prueba con `[` en el nombre es una ruta literal
  escribir('web/src/api/cuentas.service.ts', 'export const c = 1;\n');
  escribir('web/src/api/cuentas.service.test.ts', "import { c } from './cuentas.service';\njest.mock('axios');\n");
  escribir('src/Data/DeltaRepository.cs', 'public class DeltaRepository : IDeltaRepository { }\n');
  escribir('tests/Data.Tests/Delta[1]Tests.cs', 'class DeltaTests { void T() { var r = new Mock<IDeltaRepository>(); } }\n');
  // una prueba con tilde o eñe en su ruta: git la cita si no se le pide la ruta tal cual (hallazgo confirmado del pase)
  escribir('src/Data/EpsilonRepository.cs', 'public class EpsilonRepository : IEpsilonRepository { }\n');
  escribir('tests/Data.Tests/EpsilonCaféTests.cs', 'class EpsilonTests { void T() { var r = new Mock<IEpsilonRepository>(); } }\n');
  escribir('web/src/api/zeta.ts', 'export const z = 1;\n');
  escribir('web/src/ñandú/zeta.test.ts', "import { z } from '../api/zeta';\njest.mock('axios');\n");
  git(dir, 'add', '.');
  commitear(dir, 'base');
  return dir;
}
const NO_CUBIERTO = { cubiertas: 0, medibles: 2 };
const TOCADO_DE_DOBLES = {
  porArchivo: Object.fromEntries(['src/Data/AcmeRepository.cs', 'src/Data/GammaRepository.cs', 'src/Security/RolesConstants.cs',
    'web/src/api/clientes.ts', 'web/src/api/pagos.ts', 'web/src/api/deudas.ts', 'web/src/api/otros.ts', 'web/src/Pantalla.tsx', 'web/src/Lista.tsx',
    'web/src/api/cuentas.service.ts', 'src/Data/DeltaRepository.cs', 'src/Data/EpsilonRepository.cs', 'web/src/api/zeta.ts'].map((f) => [f, NO_CUBIERTO])),
  sinDatos: ['Views/Home.cshtml', 'src/Data/BetaRepository.cs', 'forms/alta/src/api.service.ts', 'scripts/tarea.mjs', 'forms/vista/a.ts', 'forms/roto/b.ts', '../fuera/x.ts'],
  sinCruce: null,
};

test('T32 LaneTestGate_LoQueUnaPruebaSimula_NoSeExige @story-9.7 @ac-32', () => {
  const dir = repoConDobles(tmp('t32-'));
  // una prueba nueva todavía sin agregar también cuenta
  fs.writeFileSync(path.join(dir, 'web', 'src', 'api', 'nuevo.ts'), 'export const n = 1;\n');
  fs.writeFileSync(path.join(dir, 'web', 'src', 'api', 'nuevo.test.ts'), "import { n } from './nuevo';\njest.mock('axios');\n");
  const tocado = { ...TOCADO_DE_DOBLES, porArchivo: { ...TOCADO_DE_DOBLES.porArchivo, 'web/src/api/nuevo.ts': NO_CUBIERTO } };
  const r = laneGate.loQueNoSeExige({ repo: dir, tocado });
  assert.deepEqual(r.simuladas, ['src/Data/AcmeRepository.cs', 'src/Data/BetaRepository.cs', 'src/Data/DeltaRepository.cs', 'src/Data/EpsilonRepository.cs', 'web/src/api/clientes.ts',
    'web/src/api/cuentas.service.ts', 'web/src/api/deudas.ts', 'web/src/api/nuevo.ts', 'web/src/api/pagos.ts', 'web/src/api/zeta.ts'],
  'la clase o su interfaz con un doble o una base de prueba; el módulo importado con jest.mock, vi.mock o msw');
  assert.deepEqual(r.noExigidas, ['Views/Home.cshtml', 'forms/alta/src/api.service.ts', 'forms/vista/a.ts', 'web/src/Pantalla.tsx'], 'una pantalla fuera de la cobertura o sin pruebas');
  assert.equal(r.sinSaber, null);
  // sin lo no cubierto, lo sin datos que queda (el guion suelto) se anota sin medir
  const soloSinDatos = { porArchivo: {}, sinDatos: TOCADO_DE_DOBLES.sinDatos, sinCruce: null };
  const m = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { ...soloSinDatos, ...laneGate.loQueNoSeExige({ repo: dir, tocado: soloSinDatos }) } } });
  assert.equal(m.estado, 'sin-medir');
  assert.deepEqual(m.archivos, ['../fuera/x.ts', 'forms/roto/b.ts', 'scripts/tarea.mjs'], 'el guion suelto, el proyecto con un package.json ilegible y lo de afuera del repo');
  const d = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { ...tocado, ...r } } });
  assert.equal(d.estado, 'sin-pruebas');
  assert.deepEqual(d.archivos, ['src/Data/GammaRepository.cs', 'src/Security/RolesConstants.cs', 'web/src/Lista.tsx', 'web/src/api/otros.ts'],
    'se anota sólo el código medible que ninguna prueba alcanza ni simula');
  assert.equal(d.motivo, 'ninguna prueba pasa por las líneas que cambiaste');
});

test('T33 Decision_LoNoExigido_SaleDeLoAnotado @story-9.7 @ac-32', () => {
  // con todo lo no cubierto simulado o no exigido, no queda nada que anotar
  const tocado = { porArchivo: { 'src/R.cs': NO_CUBIERTO, 'web/P.tsx': NO_CUBIERTO }, sinDatos: ['Views/H.cshtml'], sinCruce: null, simuladas: ['src/R.cs'], noExigidas: ['web/P.tsx', 'Views/H.cshtml'] };
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado } }), null);
  // lo sin datos que queda se anota sin medir, con su motivo
  const d = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { ...tocado, sinDatos: ['Views/H.cshtml', 'src/Otro.cs'] } } });
  assert.equal(d.estado, 'sin-medir');
  assert.deepEqual(d.archivos, ['src/Otro.cs']);
  assert.equal(d.motivo, 'sin datos de cobertura');
  // una corrida sin cruce sigue sin medir: no hay archivo que sacar, aunque no se hayan podido leer las pruebas
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: {}, sinDatos: [], sinCruce: 'sin base', simuladas: [], noExigidas: [] } } }).estado, 'sin-medir');
  assert.equal(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: { 'src/R.cs': NO_CUBIERTO }, sinDatos: [], sinCruce: 'sin base', sinSaber: 'no pude leer las pruebas de x' } } }).estado, 'sin-medir');
  // listas que no se entienden no sacan nada
  assert.deepEqual(decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { porArchivo: { 'src/R.cs': NO_CUBIERTO }, sinDatos: [], simuladas: 'src/R.cs', noExigidas: { a: 1 } } } }).archivos, ['src/R.cs']);
});

test('T34 LaneTestGate_SinPoderLeerLasPruebas_NoSeAnota @story-9.7 @ac-32', () => {
  const dir = tmp('t34-');
  const tocado = { porArchivo: { 'src/R.cs': NO_CUBIERTO }, sinDatos: ['src/S.cs'], sinCruce: null };
  const r = laneGate.loQueNoSeExige({ repo: dir, tocado });
  assert.match(r.sinSaber, /no pude leer las pruebas/);
  assert.deepEqual(r.simuladas, []);
  // cuando no se puede saber, no se anota ningún archivo, pero queda escrito por qué; nunca frena
  const d = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: { ...tocado, ...r } }, accion: decision.FRENAR });
  assert.equal(d.estado, 'no-se-sabe');
  assert.deepEqual(d.archivos, []);
  assert.equal(d.accion, decision.ANOTAR);
  assert.match(d.motivo, /no pude leer las pruebas/);
  assert.match(d.texto, /no se sabe qué simulan .*no se anota ningún archivo/);
  // nada no cubierto: ni lee el repo
  assert.deepEqual(laneGate.loQueNoSeExige({ repo: dir, tocado: { porArchivo: { 'a.js': { cubiertas: 1, medibles: 1 } }, sinDatos: [] } }), { simuladas: [], noExigidas: [], sinSaber: null });
});

test('T35 LaneTestGate_CorrerSumaLoQueNoSeExige @story-9.7 @ac-32', () => {
  const raiz = tmp('t35-');
  const dir = repoConDobles(raiz);
  const porton = path.join(raiz, 'porton.sh');
  const informeDelPorton = JSON.stringify({ coverage: { touched_lines: { per_file: { 'src/Data/AcmeRepository.cs': { covered: 0, measurable: 2 }, 'src/Security/RolesConstants.cs': { covered: 0, measurable: 1 } } } } });
  fs.writeFileSync(porton, ['#!/usr/bin/env bash', 'mkdir -p "$1/.advisors"', `printf '%s' '${informeDelPorton}' > "$1/.advisors/tests-result.json"`, ''].join('\n'), { mode: 0o755 });
  const r = laneGate.correr({ repo: dir, porton });
  assert.equal(r.codigo, 0, r.salida);
  assert.deepEqual(r.tocado.simuladas, ['src/Data/AcmeRepository.cs']);
  assert.deepEqual(r.tocado.noExigidas, []);
  const d = decision.decidir({ modo: CAMBIO_CHICO, pruebas: { tocado: r.tocado } });
  assert.deepEqual(d.archivos, ['src/Security/RolesConstants.cs']);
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
    'printf "%s" "${TYCON_TEST_SCOPE:-}${TYCON_TEST_GATE_PART:-}${TYCON_TEST_GATE_OUT_FILE:-}${REPO_RUN:-}${GENERICO:-}${BASH_ENV:-}${TYCON_GATE_ALL_SUITES:-}${TYCON_COVERAGE_MIN:-}${TYCON_FULL_SUITE:-}" > "$repo/ajeno-visto.txt"',
    'case "$(cat "$repo/modo-falso.txt" 2>/dev/null)" in',
    '  roto) printf "{" > "$repo/.advisors/tests-result.json"; exit 1 ;;',
    '  nada) exit 3 ;;',
    '  *) printf "%s" \'{"coverage":{"touched_lines":{"per_file":{"src/a.js":{"covered":1,"measurable":2}}}}}\' > "$repo/.advisors/tests-result.json" ;;',
    'esac',
    'echo "corrio el porton"',
    '',
  ].join('\n'), { mode: 0o755 });
  return f;
}

test('T26b LaneTestGate_CorreElPortonConLaBaseDelCarril @story-9.7 @ac-26', () => {
  const raiz = tmp('t26b-');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(dir);
  const porton = portonDeGuion(raiz);
  const vista = () => fs.readFileSync(path.join(dir, 'base-vista.txt'), 'utf8');
  const AJENAS = { TYCON_COVERAGE_BASE: 'HEAD', TYCON_TEST_SCOPE: 'nada', TYCON_TEST_GATE_PART: '9', TYCON_TEST_GATE_OUT_FILE: '/dev/null', REPO_RUN: '/otra', GENERICO: '1', BASH_ENV: '/dev/null',
    // también lo que cambia cuánto corre o con qué umbral mide
    TYCON_GATE_ALL_SUITES: '1', TYCON_COVERAGE_MIN: '0', TYCON_FULL_SUITE: '1' };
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
    assert.equal(r.codigo, 0, r.salida);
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
  // sin consola y sin «bash» por su nombre: el guion como programa, y en Windows el bash encontrado con el guion primero
  assert.deepEqual(laneGate.lanzamientoDelPorton(porton, dir, { platform: 'linux' }), { file: porton, args: [dir, '--touched'] });
  assert.deepEqual(laneGate.lanzamientoDelPorton(porton, dir, { platform: 'win32', findGitBash: () => ({ path: 'C:/Git/bin/bash.exe' }) }),
    { file: 'C:/Git/bin/bash.exe', args: [porton, dir, '--touched'] });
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

// --- el registro del modo al abrir: después de la firma y antes de escribir el carril ------------------------------

test('T42 AdhocSet_ElModoSeRegistraConLaViaDeLaFirma @story-9.7 @ac-22', () => {
  const MA = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const visto = [];
  const activos = () => [{ id: 'new-feature', story: 'full' }, { id: 'improvement', story: 'short' }, { id: 'small-change', story: 'none' }];
  const fake = (registro, modosActivos = activos) => ({ liveIn: () => true, modosActivos, delegacionNoBaja: () => null, atEntry: (o) => { visto.push(o); return registro; } });
  const sinHistoria = { workMode: CAMBIO_CHICO, historia: 'none' };
  const comun = { repo: '/r', propia: 'ses-coord', sid: 'ses-d', destino: 'ses-d', firma: { via: 'delegacion', automatica: true } };
  // registra con la vía de la firma y la sesión que corre el comando (la que ve el cuadro), y el carril lleva lo leído
  const r = MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true, registro: { nombre: 'Cambio chico' } }), ciRojo: null, yaElegido: null, leer: () => sinHistoria });
  assert.deepEqual(r.modoDelCarril, sinHistoria);
  assert.equal(visto[0].sesion, 'ses-coord');
  assert.equal(visto[0].sesionDeTrabajo, 'ses-d');
  assert.deepEqual(visto[0].firma, { via: 'delegacion', automatica: true });
  assert.equal(visto[0].presente, undefined, 'al abrir, la persona ausente cuenta');
  assert.deepEqual(visto[0].modos, ['small-change'], 'el cuadro ofrece sólo los modos sin historia');
  assert.match(r.texto, /el camino corto lo lleva/);
  // un carril que ya estaba: sólo con el click
  MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: false, motivo: 'falta elegir' }), ciRojo: null, yaElegido: null, soloConClick: true, leer: () => null });
  assert.equal(visto[1].presente, true);
  assert.deepEqual(visto[1].presencia, { causa: null });
  visto.length = 0;
  assert.match(r.texto, /registrado «Cambio chico»/);
  // en la terminal de la persona, sin sesión propia, la del pedido (como hoy)
  MA.modoTrasLaFirma({ ...comun, propia: '_nosession', WMC: fake({ ok: true, registro: { nombre: 'x' } }), ciRojo: null, yaElegido: null, leer: () => sinHistoria });
  assert.equal(visto[0].sesion, 'ses-d');
  // registrado el predeterminado, de historia completa: abre como hoy, sin modo
  const nueva = MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true, registro: { nombre: 'Funcionalidad nueva' } }), ciRojo: null, yaElegido: null, leer: () => ({ workMode: { id: 'new-feature' }, historia: 'full' }) });
  assert.equal(nueva.modoDelCarril.comoHoy, true, 'abre como hoy, y el carril lo anota');
  assert.equal(nueva.negado, undefined);
  assert.match(nueva.texto, /pide historia: el camino corto abre como hoy, sin modo/);
  // registrado pero sin leerlo en la rama: lo dice, y abre sin modo
  const sinLeer = MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true, registro: { nombre: 'Cambio chico' } }), ciRojo: null, yaElegido: null, leer: () => null });
  assert.equal(sinLeer.modoDelCarril, null);
  assert.match(sinLeer.texto, /no lo leo en la rama: el camino corto abre sin modo/);
  // la elección que se descartó sin la persona se dice, también si el modo no abre el camino corto
  const conAviso = (historia) => MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true, registro: { nombre: 'x' }, aviso: 'la elección «Urgencia» venció' }), ciRojo: null, yaElegido: null, leer: () => ({ workMode: CAMBIO_CHICO, historia }) }).texto;
  assert.match(conAviso('none'), /registrado «x» — la elección «Urgencia» venció — el camino corto lo lleva/);
  assert.match(conAviso('short'), /la elección «Urgencia» venció/);
  // sin saber qué modos no piden historia no se ofrece el cuadro (ofrecería todos), y lo dice
  const antes = visto.length;
  const sinModos = MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true }, () => { throw new Error('perfil roto'); }), ciRojo: null, yaElegido: null, leer: () => sinHistoria });
  assert.equal(visto.length, antes, 'no llama al registro');
  assert.equal(sinModos.modoDelCarril, null);
  assert.match(sinModos.texto, /no ofrezco el cuadro: no pude leer qué modos no piden historia \(perfil roto\)/);
  // un registro sin la lista de los modos (otra versión, o el doble de otras pruebas): el cuadro sin filtrar, como antes
  const sinLista = { liveIn: () => true, atEntry: (o) => { visto.push(o); return { ok: true, registro: { nombre: 'Cambio chico' } }; } };
  const n0 = visto.length;
  assert.deepEqual(MA.modoTrasLaFirma({ ...comun, WMC: sinLista, ciRojo: null, yaElegido: null, leer: () => sinHistoria }).modoDelCarril, sinHistoria);
  assert.equal(visto.length, n0 + 1);
  assert.equal(visto[n0].modos, undefined);
  // uno de historia corta: se niega, sin carril
  const mejora = { workMode: { id: 'improvement', nombre: 'Mejora' }, historia: 'short' };
  assert.deepEqual(MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true, registro: { nombre: 'Mejora' } }), ciRojo: null, yaElegido: null, leer: () => mejora }).negado, mejora);
  // sin click todavía: el cuadro, y el carril abre sin modo
  const cuadro = MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: false, motivo: 'falta elegir', cuadro: { questions: [1] } }), ciRojo: null, yaElegido: null, leer: () => { throw new Error('no lee'); } });
  assert.equal(cuadro.modoDelCarril, null);
  assert.match(cuadro.texto, /cuadro/);
  // con un modo ya elegido (en el carril o en la rama) no registra otro; el rojo de CI no lo mira; apagado, nada
  const n = visto.length;
  assert.deepEqual(MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true }), ciRojo: null, yaElegido: sinHistoria, leer: () => null }).modoDelCarril, sinHistoria);
  assert.deepEqual(MA.modoTrasLaFirma({ ...comun, WMC: fake({ ok: true }), ciRojo: { pedido: 17 }, yaElegido: null, leer: () => sinHistoria }), { modoDelCarril: null });
  assert.equal(visto.length, n, 'ni con un modo elegido ni en el rojo de CI pasa por el registro');
  // elegido uno sin historia, otra tanda con uno de historia corta no deja abrir por delegación; de historia completa, sí
  const conOtra = (historia, o = {}) => MA.modoTrasLaFirma({ ...comun, WMC: { ...fake({ ok: true }), delegacionNoBaja: () => ({ historia, motivo: 'la rama ya tiene otro' }) }, ciRojo: null, yaElegido: sinHistoria, leer: () => null, ...o });
  assert.deepEqual(conOtra('short'), { modoDelCarril: null, negado: {}, texto: 'modo de trabajo: la rama ya tiene otro' });
  assert.deepEqual(conOtra('full'), { modoDelCarril: sinHistoria });
  assert.deepEqual(conOtra('short', { firma: { via: 'click', automatica: false } }), { modoDelCarril: sinHistoria });
  assert.deepEqual(MA.modoTrasLaFirma({ ...comun, WMC: null, ciRojo: null, yaElegido: null, leer: () => sinHistoria }), { modoDelCarril: null });
});

/** La marca de la persona ausente en la casa de la cuenta, donde la busca el registro del modo. */
function ausente(casa) {
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'owner-away.json'), JSON.stringify({ setAt: new Date().toISOString(), quien: 'prueba', frase: 'me voy' }));
}

// lo que la delegación deja abrir en un producto: documentación, de riesgo bajo
const DE_NOCHE = { ...PEDIDO, reason: 'arreglo de la guía de clientes', allowedFiles: ['README.md'] };
/** De noche: la marca puesta y el registro de firmas de la casa de prueba, visto también desde la de la cuenta (en la máquina son la misma). */
function deNoche(h) {
  const SL = require(path.join(RAIZ, 'scripts', 'lib', 'signature-log.js'));
  ausente(cuentaDe(h));
  fs.mkdirSync(path.dirname(SL.logPath(h)), { recursive: true });
  fs.writeFileSync(SL.logPath(h), '');
  fs.linkSync(SL.logPath(h), SL.logPath(cuentaDe(h)));
}
/** Lo que se carga antes del guion: el aviso a la persona sale entregado, que sin él la delegación no abre en un producto. */
function avisoEntregado(raiz) {
  const f = path.join(raiz, 'aviso-entregado.js');
  fs.writeFileSync(f, `'use strict';\nrequire(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'notify.js'))}).avisar = () => ({ resultados: [{ canal: 'telegram', entregado: true }] });\n`);
  return f;
}
const elRegistro = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.tycon', 'work-mode-choices', registrosDelModo(dir)[0]), 'utf8'));

test('AdhocSet_Delegado_DuenoAusente_CambioChico', () => {
  const raiz = tmp('noche-');
  for (const [caso, ventana, propuso, frase] of [
    ['la coordinadora', { delegadaPor: 'ses-coord' }, 'coordinadora', /Cambio chico · lo abrió la coordinadora por tu delegación/],
    ['la firma de trámite', { via: 'automatica' }, null, /Cambio chico · lo abrió la sesión con la delegación del perfil/],
  ]) {
    const h = tmp('home-');
    const dir = repo(raiz, propuso || 'tramite');
    deNoche(h);
    const o = { preload: [avisoEntregado(raiz), modosPrendidos(raiz)], ventana };
    const r = pedir(h, 's-noche', dir, DE_NOCHE, o);
    assert.equal(r.status, 0, `${caso}: ${r.stderr}`);
    assert.match(r.stderr, /registrado «Cambio chico» — el camino corto lo lleva/, caso);
    assert.equal(carrilDe(h, 's-noche').workMode.id, 'small-change', caso);
    const reg = elRegistro(dir);
    assert.deepEqual([reg.modo, reg.como, reg.eligio, reg.propuso, reg.sin_persona_por, reg.sesion, reg.nota],
      ['small-change', 'sin-persona', null, propuso, 'delegacion', 's-noche', DE_NOCHE.reason], caso);
    assert.equal(adhocLog(h).find((l) => l.kind === 'ADHOC_SET').abrioConHistoria, undefined, caso);
    // lo que muestra el pedido
    assert.match(WMC.prLine({ repo: dir, casa: cuentaDe(h) }).lines[0], frase, caso);
    // terminado ése, otra sesión abre otro arreglo en la misma rama: usa el que ya está
    fs.unlinkSync(path.join(estadoDe(h), 'adhoc', 's-noche.json'));
    git(dir, 'add', '.');
    commitear(dir, 'el modo de la rama');
    const otro = pedir(h, 's-otra', dir, { ...DE_NOCHE, reason: 'otro arreglo de la noche' }, o);
    assert.equal(otro.status, 0, `${caso}: ${otro.stderr}`);
    assert.equal(carrilDe(h, 's-otra').workMode.id, 'small-change', caso);
    assert.equal(registrosDelModo(dir).length, 1, caso);
  }
});

test('AdhocSet_Delegado_Apagado_NadaCambia', () => {
  const raiz = tmp('noche-');
  const h = tmp('home-');
  const dir = repo(raiz);
  deNoche(h);
  const r = pedir(h, 's-noche', dir, DE_NOCHE, { preload: [avisoEntregado(raiz)], ventana: { delegadaPor: 'ses-coord' } });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /modo de trabajo/);
  assert.equal(carrilDe(h, 's-noche').workMode, undefined);
  assert.deepEqual(registrosDelModo(dir), []);
});

test('AdhocSet_SinLaFirma_NoAbreSinPersona', () => {
  const raiz = tmp('noche-');
  const h = tmp('home-');
  const dir = repo(raiz);
  deNoche(h);
  // el pedido sin ninguna firma: ni carril ni registro
  const env = { ...entorno(h, 's-noche', { preload: [avisoEntregado(raiz), modosPrendidos(raiz)] }), TYCON_REPOS_ROOT: raiz };
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(DE_NOCHE)], { cwd: dir, encoding: 'utf8', env, windowsHide: true, input: '' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.equal(carrilDe(h, 's-noche'), null);
  assert.deepEqual(registrosDelModo(dir), []);
});

test('AdhocSet_Delegado_QueNoVale_NoAbre', () => {
  const raiz = tmp('noche-');
  const elegidoEnOtraMaquina = (nombre) => (h, dir) => elegir(tmp('cuenta-'), dir, nombre);
  // el perfil sin un modo sin historia ni prioridad: queda «Urgencia», que nunca va sola
  const sinCambioChico = path.join(raiz, 'sin-cambio-chico.js');
  fs.writeFileSync(sinCambioChico, [`const WM = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'))});`, 'const leer = WM.readModes;',
    "WM.readModes = (o) => { const x = leer(o); return { ...x, active: x.active.filter((m) => m.id !== 'small-change') }; };", ''].join('\n'));
  for (const [caso, antes, extra, abre, motivo] of [
    ['Mejora elegida en otra máquina', elegidoEnOtraMaquina('Mejora'), [], false, /la rama ya tiene «Mejora», que lleva historia/],
    // «Funcionalidad nueva» es el arnés de hoy: abre sin modo, y no la baja
    ['Funcionalidad nueva elegida en otra máquina', elegidoEnOtraMaquina('Funcionalidad nueva'), [], true, /la rama ya tiene «Funcionalidad nueva»/],
    ['sin un modo sin historia', () => {}, [sinCambioChico], false, /no hay un modo activo sin historia y sin prioridad/],
  ]) {
    const h = tmp('home-');
    const dir = repo(raiz, `p${sha(caso).slice(0, 6)}`);
    deNoche(h);
    antes(h, dir);
    const previos = registrosDelModo(dir).length;
    const r = pedir(h, 's-noche', dir, DE_NOCHE, { preload: [...extra, avisoEntregado(raiz), modosPrendidos(raiz)], ventana: { delegadaPor: 'ses-coord' } });
    assert.equal(r.status, abre ? 0 : 2, `${caso}: ${r.stderr}`);
    assert.match(r.stderr, motivo, caso);
    const c = carrilDe(h, 's-noche');
    assert.equal(abre ? c.workMode : c, abre ? undefined : null, caso);
    assert.equal(registrosDelModo(dir).length, previos, `${caso}: no escribe otro registro`);
    assert.equal(gates(h).some((g) => g.name === 'adhoc-mode' && g.status === 'denied'), !abre, caso);
  }
});

test('AdhocSet_Delegado_MejoraEnOtraTanda_NoAbreElSegundo', () => {
  // la rama ya tiene «Cambio chico» de un arreglo delegado, y después una persona elige «Mejora» para otra tanda
  const raiz = tmp('noche-');
  const h = tmp('home-');
  const dir = repo(raiz);
  deNoche(h);
  const o = { preload: [avisoEntregado(raiz), modosPrendidos(raiz)], ventana: { delegadaPor: 'ses-coord' } };
  assert.equal(pedir(h, 's-noche', dir, DE_NOCHE, o).status, 0);
  fs.unlinkSync(path.join(estadoDe(h), 'adhoc', 's-noche.json'));
  elegir(tmp('cuenta-'), dir, 'Mejora', 'ses-rma', perfil(), 'b1');
  git(dir, 'add', '.');
  commitear(dir, 'los modos de la rama');
  const r = pedir(h, 's-otra', dir, { ...DE_NOCHE, reason: 'otro arreglo de la noche' }, o);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /la rama ya tiene «Mejora», que lleva historia/);
  assert.equal(carrilDe(h, 's-otra'), null);
  // apagados, el registro de la rama sigue valiendo como sin esto
  const apagado = pedir(h, 's-otra', dir, DE_NOCHE, { ...o, preload: [avisoEntregado(raiz)] });
  assert.equal(apagado.status, 0, apagado.stderr);
  assert.equal(carrilDe(h, 's-otra').workMode.id, 'small-change');
});

test('AdhocSet_CiRed_NoTocaElModo', () => {
  const raiz = tmp('noche-');
  const h = tmp('home-');
  const dir = repo(raiz);
  deNoche(h);
  const guion = [
    `const MA = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'))});`,
    `const W = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))});`,
    datesCode(true),
    `for (const via of ['propia', 'delegacion']) MA.modoTrasLaFirma({ WMC: W, ciRojo: { pedido: 17 }, yaElegido: null, repo: ${JSON.stringify(dir)}, propia: 's', sid: 's', destino: 's', firma: { via, automatica: false }, leer: () => null });`,
  ].join('\n');
  const x = spawnSync(process.execPath, ['-e', guion], { cwd: dir, encoding: 'utf8', env: entorno(h, 's'), windowsHide: true, input: '' });
  assert.equal(x.status, 0, x.stderr);
  assert.deepEqual(registrosDelModo(dir), []);
});

test('T24a AdhocSet_ModoSinHistoriaConRevisores_AbreComoHoy @story-9.7 @ac-24', () => {
  // un modo de la organización sin historia con revisores prendidos: el camino corto todavía no los pide, así que abre
  // como hoy, sin modo en el carril, y anota qué pedía el modo
  const raiz = tmp('t24a-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Cambio revisado', 'ses-rma', perfil(modoSinHistoriaCon('reviewed-change', 'Cambio revisado', ['reviewers'])));
  const r = pedir(h, 's24a', dir, PEDIDO);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's24a').workMode, undefined, 'el carril no lleva un modo cuyos revisores no pasan');
  assert.deepEqual(adhocLog(h).find((l) => l.kind === 'ADHOC_SET').abrioConHistoria, { modo: 'reviewed-change', como: 'click', pide: ['reviewers'] });
});
test('T24d AdhocSet_ModoSinHistoriaConPlanYPruebaEnVivo_AbreComoHoy @story-9.7 @ac-24', () => {
  // el carril lleva el modo sólo si todos sus pasos prendidos son los que el camino corto corre: el plan y la prueba en
  // vivo tampoco corren ahí, aunque no sean revisores ni pase
  const raiz = tmp('t24d-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Cambio planeado', 'ses-rma', perfil(modoSinHistoriaCon('planned-change', 'Cambio planeado', ['plan', 'live-check'])));
  const r = pedir(h, 's24d', dir, PEDIDO);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's24d').workMode, undefined, 'el carril no lleva un modo cuyos pasos no corren');
  assert.deepEqual(adhocLog(h).find((l) => l.kind === 'ADHOC_SET').abrioConHistoria, { modo: 'planned-change', como: 'click', pide: ['live-check', 'plan'] });
  // y el cuadro no ofrece un modo con pasos de más, sea cual sea el paso
  const MA = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const visto = [];
  const activos = () => [{ id: 'small-change', story: 'none', steps: { start: { on: true }, implement: { on: true } } },
    { id: 'planned-change', story: 'none', steps: { start: { on: true }, plan: { on: true } } },
    { id: 'checked-change', story: 'none', steps: { 'live-check': { on: true } } }];
  const fake = { liveIn: () => true, modosActivos: activos, atEntry: (o) => { visto.push(o); return { ok: false, motivo: 'falta elegir' }; } };
  MA.modoTrasLaFirma({ WMC: fake, ciRojo: null, yaElegido: null, repo: '/r', propia: 's', sid: 's', destino: 's', firma: null, leer: () => null });
  assert.deepEqual(visto[0].modos, ['small-change']);
});
test('T24b ModoSinHistoriaConPase_NoDependeDeQuienElige_NiSeOfrece @story-9.7 @ac-24', () => {
  const MA = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const visto = [];
  const conPase = { workMode: { id: 'reviewed-change', nombre: 'Cambio revisado' }, historia: 'none', como: 'sin-persona', pide: ['adversarial-pass'] };
  const activos = () => [{ id: 'new-feature', story: 'full' }, { id: 'small-change', story: 'none', steps: { reviewers: { on: false } } },
    { id: 'reviewed-change', story: 'none', steps: { 'adversarial-pass': { on: true } } }];
  const fake = { liveIn: () => true, modosActivos: activos, atEntry: (o) => { visto.push(o); return { ok: true, registro: { nombre: 'Cambio revisado' } }; } };
  const r = MA.modoTrasLaFirma({ WMC: fake, ciRojo: null, yaElegido: null, repo: '/r', propia: 's', sid: 's', destino: 's', firma: null, leer: () => conPase });
  // el cuadro no lo ofrece: elegirlo gastaría el click en un modo que el camino corto no lleva
  assert.deepEqual(visto[0].modos, ['small-change']);
  // elegido sin persona también abre como hoy: no depende de la respuesta del dueño sobre la noche
  assert.equal(r.negado, undefined);
  assert.equal(r.modoDelCarril.comoHoy, true);
  assert.match(r.texto, /pide adversarial-pass, que el camino corto no corre: abre como hoy, sin modo, y queda anotado/);
});
test('T24c AdhocSet_RepetirDespuesDelClick_ModoSinHistoriaConRevisores_NoLoSuma @story-9.7 @ac-24', () => {
  // si el cuadro llegara a ofrecer un modo sin historia que en su copia prende revisores (aquí, una lectura de los modos
  // que los muestra apagados), repetir el pedido después del click lo registra pero el carril sigue sin modo
  const raiz = tmp('t24c-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const torcido = path.join(raiz, 'urgencia-con-revisores.js');
  const conRevisores = (on) => `(m) => (m && m.id === 'urgent' ? { ...m, steps: { ...m.steps, reviewers: { ...m.steps.reviewers, on: ${on} } } } : m)`;
  fs.writeFileSync(torcido, [
    "'use strict';",
    `const WM = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'))});`,
    `const prender = ${conRevisores(true)};`,
    'const leerModos = WM.readModes;',
    'WM.readModes = (o) => { const x = leerModos(o); return { ...x, all: x.all.map(prender), active: x.active.map(prender), default: prender(x.default) }; };',
    `const W = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))});`,
    datesCode(true),
    `const apagar = ${conRevisores(false)};`,
    'const leer = W.modosActivos;',
    'W.modosActivos = (t) => leer(t).map(apagar);',
    '',
  ].join('\n'));
  const primero = pedir(h, 's24c', dir, PEDIDO, { preload: [torcido] });
  assert.equal(primero.status, 0, primero.stderr);
  const antes = carrilDe(h, 's24c');
  clickDelCuadro(cuentaDe(h), dir, 'Urgencia', 's24c', ['small-change', 'urgent']);
  const otra = pedir(h, 's24c', dir, PEDIDO, { preload: [torcido] });
  assert.equal(otra.status, 0, otra.stderr);
  assert.equal(registrosDelModo(dir).length, 1, 'el click quedó registrado');
  assert.match(otra.stderr, /no cambié nada/);
  assert.deepEqual(carrilDe(h, 's24c'), antes, 'el carril no suma un modo cuyos revisores no pasan');
});
test('T42b AdhocSet_ModosPrendidos_SinPersona_ElPredeterminado_AbreComoHoy @story-9.7 @ac-2 @ac-22', () => {
  const raiz = tmp('t42b-');
  const h = tmp('home-');
  const dir = repo(raiz);
  // sin persona, el registro elige el predeterminado («Funcionalidad nueva») después de la firma: es el arnés de hoy, y
  // el camino corto abre sin modo en el carril
  ausente(cuentaDe(h));
  const r = pedir(h, 's42b', dir, PEDIDO, { preload: [modosPrendidos(raiz)] });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /modo de trabajo: registrado «Funcionalidad nueva»/);
  assert.equal(carrilDe(h, 's42b').workMode, undefined);
  assert.equal(registrosDelModo(dir).length, 1);
  assert.ok(!gates(h).some((g) => g.name === 'adhoc-mode'));
  assert.deepEqual(adhocLog(h).find((l) => l.kind === 'ADHOC_SET').abrioConHistoria, { modo: 'new-feature', como: 'sin-persona' });
});

test('T22b AdhocSet_FuncionalidadNueva_AbreComoSinRegistro @story-9.7 @ac-2', () => {
  const raiz = tmp('t22b-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Funcionalidad nueva');
  const r = pedir(h, 's22b', dir, PEDIDO);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's22b').workMode, undefined, 'el predeterminado es el camino corto de hoy');
  // la anotación del carril dice que abrió con un modo que pide historia, y quién lo eligió: para contarlo
  const abierto = adhocLog(h).find((l) => l.kind === 'ADHOC_SET');
  assert.deepEqual(abierto.abrioConHistoria, { modo: 'new-feature', como: 'click' });
});

test('T42c Noche_LaRespuestaNoEsUnRenglon @story-9.7 @ac-22', () => {
  // lo que decide el dueño mañana: si el predeterminado elegido sin persona abre como hoy. «No» es un renglón
  const MA_JS = path.join(SCRIPTS, 'lib', 'marker-adhoc.js');
  const Module = require('module');
  const fuente = fs.readFileSync(MA_JS, 'utf8');
  const RENGLON = /^const SIN_PERSONA_ABRE_COMO_HOY = true;$/m;
  assert.equal((fuente.match(new RegExp(RENGLON.source, 'gm')) || []).length, 1, 'la respuesta del dueño es un solo renglón');
  const conNo = new Module(MA_JS, module);
  conNo.filename = MA_JS;
  conNo.paths = Module._nodeModulePaths(path.dirname(MA_JS));
  // compilado aparte: no entra en require.cache
  conNo._compile(fuente.replace(RENGLON, 'const SIN_PERSONA_ABRE_COMO_HOY = false;'), MA_JS);
  const MA = require(MA_JS);
  const fake = { liveIn: () => true, modosActivos: () => [], atEntry: () => ({ ok: true, registro: { nombre: 'Funcionalidad nueva' } }) };
  const comun = { WMC: fake, ciRojo: null, yaElegido: null, repo: '/r', propia: 's', sid: 's', destino: 's', firma: null };
  const sinPersona = { workMode: { id: 'new-feature', nombre: 'Funcionalidad nueva' }, historia: 'full', como: 'sin-persona' };
  const porClick = { ...sinPersona, como: 'click' };
  // hoy («sí»): abre como hoy, con la marca para la anotación
  assert.equal(MA.modoTrasLaFirma({ ...comun, leer: () => sinPersona }).modoDelCarril.comoHoy, true);
  // con «no»: el elegido sin persona se niega; el que eligió una persona sigue abriendo como hoy (criterio 2)
  assert.deepEqual(conNo.exports.modoTrasLaFirma({ ...comun, leer: () => sinPersona }).negado, sinPersona);
  assert.equal(conNo.exports.modoTrasLaFirma({ ...comun, leer: () => porClick }).modoDelCarril.comoHoy, true);
  // un modo sin historia con revisores, elegido sin persona, abre como hoy también con «no»: no es el predeterminado
  const conRevisores = { workMode: { id: 'reviewed-change' }, historia: 'none', como: 'sin-persona', pide: ['reviewers'] };
  assert.equal(conNo.exports.modoTrasLaFirma({ ...comun, leer: () => conRevisores }).modoDelCarril.comoHoy, true);
});

test('T10 AdhocSet_ForSession_ElClickEsDeQuienLlama @story-9.7 @ac-23', () => {
  const raiz = tmp('t10-');
  const h = tmp('home-');
  const dir = repo(raiz);
  // la coordinadora contesta el cuadro en su pestaña: el click lleva su sesión, no la del arreglo. El registro de verdad,
  // en un proceso con la casa de prueba (la firma por otra sesión pide un aviso entregado: la cubren sus propias pruebas)
  clickDelCuadro(cuentaDe(h), dir, 'Cambio chico', 'ses-coord');
  const correr = (propia) => {
    const guion = [
      `const MA = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'))});`,
      `const W = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))});`,
      datesCode(true),
      `const r = MA.modoTrasLaFirma({ WMC: W, ciRojo: null, yaElegido: null, repo: ${JSON.stringify(dir)}, propia: ${JSON.stringify(propia)}, sid: 'ses-d', destino: 'ses-d', firma: { via: 'delegacion', automatica: false }, leer: () => null });`,
      'process.stdout.write(JSON.stringify(r));',
    ].join('\n');
    const x = spawnSync(process.execPath, ['-e', guion], { cwd: dir, encoding: 'utf8', env: entorno(h, propia), windowsHide: true, input: '' });
    assert.equal(x.status, 0, x.stderr);
    return JSON.parse(x.stdout);
  };
  // buscado con la sesión del arreglo (lo de antes), el click no aparece y sale otra vez el cuadro
  assert.match(correr('_nosession').texto, /cuadro/);
  assert.deepEqual(registrosDelModo(dir), []);
  // con la sesión que corre el comando, registra lo que eligió la persona
  assert.match(correr('ses-coord').texto, /registrado «Cambio chico»/);
  assert.equal(registrosDelModo(dir).length, 1);
});

test('T10b AdhocSet_RepetirDespuesDelClick_RegistraElModo @story-9.7 @ac-23', () => {
  const raiz = tmp('t10b-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const prendidos = modosPrendidos(raiz);
  const primero = pedir(h, 's10b', dir, PEDIDO, { preload: [prendidos] });
  assert.equal(primero.status, 0, primero.stderr);
  assert.equal(carrilDe(h, 's10b').workMode, undefined, 'sin click, abre sin modo');
  // el cuadro ofrece sólo los modos sin historia, y dice que los demás se empiezan como historia
  const cuadro = JSON.parse(primero.stderr.split('— cuadro: ')[1].split('\n')[0]);
  assert.deepEqual(cuadro.questions[0].options.map((o) => o.label).sort(), ['Cambio chico', 'Urgencia']);
  assert.match(cuadro.questions[0].question, /los demás se empiezan como historia/);
  clickDelCuadro(cuentaDe(h), dir, 'Cambio chico', 's10b');
  const otra = pedir(h, 's10b', dir, PEDIDO, { preload: [prendidos] });
  assert.equal(otra.status, 0, otra.stderr);
  assert.equal(carrilDe(h, 's10b').workMode && carrilDe(h, 's10b').workMode.id, 'small-change', otra.stderr);
  // ampliar con el modo ya en el carril no registra otro
  const tercera = pedir(h, 's10b', dir, PEDIDO, { preload: [prendidos] });
  assert.equal(tercera.status, 0, tercera.stderr);
  assert.equal(registrosDelModo(dir).length, 1);
});

test('T10d AdhocSet_RepetirDespuesDelClick_ModoConHistoria_NoLoSuma @story-9.7 @ac-22', () => {
  // si el cuadro llegara a ofrecer un modo de historia corta (aquí, una lectura de los modos que lo da por «sin
  // historia» y con sólo los pasos del camino corto), repetir el pedido después del click lo registra pero no lo suma al
  // carril: sale 2 y el carril queda igual
  const raiz = tmp('t10d-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const torcido = path.join(raiz, 'modos-torcidos.js');
  const apagar = "(s) => Object.fromEntries(Object.entries(s).map(([id, p]) => [id, ['start', 'implement', 'run-tests', 'prepare-commit'].includes(id) ? p : { ...p, on: false }]))";
  fs.writeFileSync(torcido, `'use strict';\nconst W = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))});\n${datesCode(true)}\nconst leer = W.modosActivos;\nconst apagar = ${apagar};\nW.modosActivos = (t) => leer(t).map((m) => (m.id === 'improvement' ? { ...m, story: 'none', steps: apagar(m.steps) } : m));\n`);
  const primero = pedir(h, 's10d', dir, PEDIDO, { preload: [torcido] });
  assert.equal(primero.status, 0, primero.stderr);
  const antes = carrilDe(h, 's10d');
  clickDelCuadro(cuentaDe(h), dir, 'Mejora', 's10d', ['improvement', 'small-change', 'urgent']);
  const otra = pedir(h, 's10d', dir, PEDIDO, { preload: [torcido] });
  assert.equal(otra.status, 2, otra.stderr);
  assert.match(otra.stderr, /el modo Mejora lleva historia: este camino corto sigue sin modo/);
  assert.deepEqual(carrilDe(h, 's10d'), antes, 'el carril no cambia');
});

test('T10c AdhocSet_CarrilViejo_AmpliarSinPersona_NoEligeUnModo @story-9.7 @story-9.24', () => {
  const raiz = tmp('t10c-');
  const h = tmp('home-');
  const dir = repo(raiz);
  // un carril abierto antes de la salida de los modos, sin modo; después se prenden y la persona se va
  const abierto = pedir(h, 's10c', dir, PEDIDO);
  assert.equal(abierto.status, 0, abierto.stderr);
  ausente(cuentaDe(h));
  const ampliado = pedir(h, 's10c', dir, { ...PEDIDO, allowedFiles: ['src/a.js', 'README.md'] }, { preload: [modosPrendidos(raiz)] });
  assert.equal(ampliado.status, 0, ampliado.stderr);
  assert.equal(carrilDe(h, 's10c').workMode, undefined);
  assert.deepEqual(registrosDelModo(dir), [], 'ampliar no elige un modo por nadie');
});

test('Carril_SinModo_GuardaYEsperaEnElPedido @story-9.24 @ac-27', () => {
  // abierto antes de la fecha, sin modo; la fecha llega con el arreglo a medio hacer
  const raiz = tmp('t24-');
  const h = tmp('home-');
  const dir = repo(raiz);
  const abrir = (sid, o) => { const r = pedir(h, sid, dir, PEDIDO, o); assert.equal(r.status, 0, r.stderr); return r.stderr; };
  assert.doesNotMatch(abrir('s24'), /modo de trabajo/, 'sin la fecha no pregunta');
  const antes = carrilDe(h, 's24');
  const prendidos = { preload: [modosPrendidos(raiz)] };
  // con la persona, el cuadro sale con «Cambio chico» primero y el arreglo sigue abierto igual
  const dicho = abrir('s24', prendidos);
  const q = JSON.parse(dicho.match(/cuadro: (\{.*\})/)[1]).questions[0];
  assert.equal(q.options[0].label, 'Cambio chico');
  assert.deepEqual(carrilDe(h, 's24'), antes);
  // sin la persona no elige solo
  const estadoDeLaCuenta = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(cuentaDe(h));
  const ausencia = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).set({ estado: estadoDeLaCuenta, quien: 'coord', frase: 'me voy', ahora: Date.now() });
  assert.ok(ausencia);
  abrir('s24', prendidos);
  assert.deepEqual(carrilDe(h, 's24'), antes);
  assert.deepEqual(registrosDelModo(dir), [], 'nadie eligió: lo espera el pedido');
});
test('Carril_SinModo_SePruebaSeGuardaYSeCierraIgual @story-9.24 @ac-27', (t) => {
  // el mismo camino corto sin modo, sin la fecha y con la fecha pasada: da lo mismo en cada paso
  const ML = require(path.join(RAIZ, 'scripts', 'lib', 'modes-launch.js'));
  const deFabrica = { ...ML };
  t.after(() => { Object.assign(ML, deFabrica); });
  const recorrer = (on) => {
    const raiz = tmp('t24-');
    const h = tmp('home-');
    const dir = repo(raiz);
    // las fechas se fijan en los dos casos, en los guiones y en este proceso: no dependen de las de fábrica
    const fechas = path.join(raiz, 'fechas.js');
    fs.writeFileSync(fechas, `'use strict';\n${datesCode(on)}\n`);
    const o = { preload: [fechas] };
    Object.assign(ML, { MODES_FROM_HARNESS: null, MODES_FROM_PRODUCTS: on ? '2000-01-01' : null });
    conCarril(h, 's24', dir);
    const pruebas = marker(h, 's24', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], dir, o);
    assert.equal(pruebas.status, 0, pruebas.stderr);
    const g = guardar(dir, 's24', h);
    assert.ok(!(g && g.texto), `guarda: ${JSON.stringify(g)}`);
    commitear(dir, 'el arreglo');
    const cierre = marker(h, 's24', ['adhoc', 'clear'], dir, o);
    assert.equal(cierre.status, 0, cierre.stderr);
    assert.equal(carrilDe(h, 's24'), null, 'cerrado');
    assert.doesNotMatch(pruebas.stderr + cierre.stderr, /modo de trabajo/);
    assert.deepEqual(registrosDelModo(dir), []);
    return Boolean(g && g.pregunta);
  };
  assert.equal(recorrer(true), recorrer(false), 'guardar pregunta lo mismo que hoy');
});
test('Carril_ComoHoyConModoRegistrado_NoVuelveAPreguntar @story-9.24 @ac-27', () => {
  const raiz = tmp('t24-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Funcionalidad nueva');
  const prendidos = { preload: [modosPrendidos(raiz)] };
  for (const vez of ['al abrir', 'al repetirlo']) {
    const r = pedir(h, 's24', dir, PEDIDO, prendidos);
    assert.equal(r.status, 0, `${vez}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /cuadro: \{/, vez);
  }
  assert.equal(carrilDe(h, 's24').workMode, undefined, 'abre como hoy, sin modo');
  assert.equal(registrosDelModo(dir).length, 1);
});
test('T9 AdhocSet_SegundoArregloDeLaRama_Abre @story-9.7', () => {
  const raiz = tmp('t9-');
  const h = tmp('home-');
  const dir = repo(raiz);
  elegir(cuentaDe(h), dir, 'Cambio chico');
  git(dir, 'add', '.');
  commitear(dir, 'el modo de la rama');
  const r = pedir(h, 's9', dir, PEDIDO);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(carrilDe(h, 's9').workMode.id, 'small-change');
  // otro archivo de .tycon/ que la rama guardó sigue contando
  const h2 = tmp('home-');
  fs.writeFileSync(path.join(dir, '.tycon', 'otro.json'), '{}\n');
  git(dir, 'add', '.');
  commitear(dir, 'otro');
  const otro = pedir(h2, 's9b', dir, PEDIDO);
  assert.equal(otro.status, 2, otro.stderr);
  assert.match(otro.stderr, /\.tycon\/otro\.json/);
  assert.doesNotMatch(otro.stderr, /work-mode-choices/);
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

test('T26d Guardar_PortonSinPruebas_DiceLaSalidaConElComandoDelDev @story-9.7 @ac-26', () => {
  // el portón no encontró ninguna prueba: repetirlo da lo mismo. El mensaje de guardar dice la salida, con su comando
  // entero: correr las pruebas del proyecto con el comando del dev, que guarda y queda anotado «sin medir»
  const raiz = tmp('t26d-');
  const h = tmp('home-');
  const dir = repo(raiz);
  conCarril(h, 's26d', dir, { workMode: CAMBIO_CHICO });
  const falso = portonFalso(raiz);
  informe(dir, { codigo: 0, salida: 'ℹ tests 0\nℹ pass 0\nℹ fail 0\n', tocado: { porArchivo: {}, sinDatos: ['src/a.js'], sinCruce: null } });
  const r = marker(h, 's26d', ['adhoc', 'test'], dir, { preload: [falso] });
  assert.equal(r.status, 1, r.stderr);
  const g = guardar(dir, 's26d', h);
  const texto = (g && g.texto) || '';
  assert.match(texto, /faltan las pruebas/, JSON.stringify(g));
  assert.match(texto, /no corrió ninguna prueba/);
  const salida = `node ${require(path.join(SCRIPTS, 'lib', 'story-gate.js')).MARKER_JS} adhoc test -- <el comando de todas las pruebas del proyecto`;
  assert.ok(texto.includes(salida), `falta la salida con su comando entero:\n${texto}`);
  assert.match(texto, /queda anotado «sin medir»/);
  assert.ok(!texto.includes(`adhoc test -- ${laneGate.PORTON}`), `no manda a repetir el portón:\n${texto}`);
  // y esa salida guarda, anotada «sin medir»
  assert.equal(marker(h, 's26d', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 3\\nℹ pass 3")'], dir, { preload: [falso] }).status, 0);
  const g2 = guardar(dir, 's26d', h);
  assert.ok(!(g2 && (g2.texto || g2.pregunta)), JSON.stringify(g2));
  const anotado = gates(h).filter((x) => x.name === 'touched-tests');
  assert.equal(anotado.length, 1, JSON.stringify(gates(h)));
  assert.equal(anotado[0].estado, 'sin-medir');
});

test('T26e TextoFaltanLasPruebas_CeroPruebas_ArnesYVariosRepos @story-9.7 @ac-26', () => {
  const PRUEBAS = 'node scripts/tools/test-changed.js --lane';
  // en el repo del arnés el comando sigue siendo las pruebas de lo tocado, aunque la corrida no haya corrido ninguna
  const arnes = saveBrake.textoFaltanLasPruebas({ archivos: ['a.js'], comando: PRUEBAS, harness: true, cero: true });
  assert.ok(arnes.includes(`adhoc test -- ${PRUEBAS}`), arnes);
  assert.doesNotMatch(arnes, /Repetir esa corrida da lo mismo/);
  // en un carril de varios repos, la salida nombra el repo
  const varios = saveBrake.textoFaltanLasPruebas({ archivos: ['src/a.js'], comando: `${laneGate.PORTON} /x --touched`, repo: 'F', cero: true });
  assert.match(varios, /faltan las pruebas de F/);
  assert.ok(varios.includes('adhoc test --repo F -- <el comando de todas las pruebas del proyecto'), varios);
  assert.ok(!varios.includes(laneGate.PORTON), varios);
  // con una corrida en rojo, sigue mandando a repetir su comando
  const rojo = saveBrake.textoFaltanLasPruebas({ archivos: ['src/a.js'], comando: 'npm test', cero: false });
  assert.ok(rojo.includes('adhoc test -- npm test'), rojo);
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
  // un carril de un solo repo también anota cuál, para contar lo anotado por repo y por motivo
  assert.equal(anotado[0].repo, 'producto');
  assert.equal(anotado[0].motivo, 'ninguna prueba pasa por las líneas que cambiaste');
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
