'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (turnos recién tomados o vencidos): no dependen del día ni del huso.
// heavy-turn.test.js — el turno de las ejecuciones grandes (scripts/tools/heavy-turn.js): con coordinadora, una por vez en
// la máquina; la segunda no arranca y dice quién tiene el lugar. Sin coordinadora, nada cambia. Un turno de un proceso
// muerto se libera solo; el de otro no se suelta. Y el corredor de suites.json lo pide según cuántas suites corren. Un
// portón acotado corre al lado de un pase en vuelo sólo si es chico, va uno solo y hay memoria libre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const ROOT = path.join(__dirname, '..', '..');
const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const RUNNER = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-suites-json.js');
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { placePath } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: HOME con la coordinadora designada y viva (este proceso), y el perfil con el rol. */
function toy({ designated = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(state, { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  if (designated) fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const sess = (sid, name) => fs.writeFileSync(path.join(home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now(), cwd: root }));
  sess(COORD, 'Coordinadora');
  sess('s-uma', 'Uma');
  return { root, home, arnes };
}
// El arnés instalado de esa máquina, con el perfil del equipo: lo que un clon de trabajo no trae.
function installed(m) {
  const dir = path.join(m.root, 'instalado');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh'), '');
  fs.writeFileSync(path.join(dir, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.mkdirSync(path.dirname(placePath(m.home)), { recursive: true });
  fs.symlinkSync(dir, placePath(m.home));
}
// El entorno de quien corre desde un clon del público en esa máquina: sin ninguna variable del arnés.
function machineEnv(m) {
  const env = { ...process.env, HOME: m.home, USERPROFILE: m.home };
  for (const k of Object.keys(env)) if (/^TYCON_/.test(k) || k === 'CLAUDE_CODE_SESSION_ID') delete env[k];
  return env;
}
// Un repo de juguete con `n` suites que nombran lib/x.js y el módulo del turno de este árbol.
function repoConSuites(m, n, nombran = n) {
  const repo = path.join(m.root, 'repo');
  const tests = path.join(repo, 'scripts', 'tests');
  fs.mkdirSync(tests, { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts', 'tools'), { recursive: true });
  const rutas = Array.from({ length: n }, (_, i) => `tests/s${i}.test.js`);
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({ diarias: rutas.map((ruta) => ({ raiz: 'arnes', ruta, requiere: ['x'] })) }));
  rutas.forEach((ruta, i) => fs.writeFileSync(path.join(repo, 'scripts', ruta), `${i < nombran ? '// lib/x.js\n' : ''}process.exit(0)\n`));
  fs.writeFileSync(path.join(repo, 'scripts', 'tools', 'heavy-turn.js'), `module.exports = require(${JSON.stringify(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'))});\n`);
  return { repo, primera: rutas[0] };
}
// Ejecución acotada: lo tocado se conoce, y todas las suites del repo de juguete lo nombran.
function acotada(m, repo, out, extra = []) {
  const touched = path.join(m.root, 'tocado.json');
  fs.writeFileSync(touched, JSON.stringify({ known: true, files: ['lib/x.js'], sources: {}, reason: null }));
  // con el tope de la máquina de fábrica (60) una acotada no llega a pedir turno: acá el tope va en 200
  return [RUNNER, repo, out, '--touched', touched, '--scoped-by-repo', 'la CI', '--max-suites', '200', ...extra];
}
const POSIX = { skip: process.platform === 'win32' ? 'enlaces simbólicos y bash' : false };
// Un solo turno, como antes de la 8.291: con el piso en 100 la segunda nunca entra, sea cual sea la memoria de la
// máquina. Lo usan las pruebas que miden «la segunda espera» con el turno de otro.
const ONE_TURN = { TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: '100' };
// permisos de carpeta: sin efecto en Windows ni para root
const POSIX_PERMS = { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permisos POSIX' : false };
// un proceso vivo que no es éste: el «otro» corredor
function otherProcess(t) {
  const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => { try { c.kill('SIGKILL'); } catch { /* ya terminó */ } });
  return c.pid;
}

test('HT1 SuiteTurn_SecondFullSuite_StopsAndSaysWho — con el turno de otra sesión viva, la segunda no lo toma y dice quién', (t) => {
  const m = toy();
  const other = otherProcess(t);
  const a = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'suites portables' });
  assert.deepStrictEqual([a.ok, a.taken], [true, true]);
  const b = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'suites.json' });
  assert.strictEqual(b.ok, false);
  assert.match(b.message, /Ya corre una ejecución grande de pruebas en esta máquina: Uma \(suites portables, desde las \d\d:\d\d\)/);
  assert.match(b.message, /pedile turno a la coordinadora/);
  // el mismo proceso lo vuelve a pedir: sigue siendo suyo
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: other }).ok, true);
  // soltar el de otro no hace nada; el propio, sí
  assert.strictEqual(HT.release({ home: m.home, pid: process.pid }), false);
  assert.ok(HT.holder({ home: m.home }));
  assert.strictEqual(HT.release({ home: m.home, pid: other }), true);
  assert.strictEqual(HT.holder({ home: m.home }), null);
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: process.pid }).taken, true);
});

test('HT2 SuiteTurn_DeadHolder_Frees — un turno cuyo proceso ya no vive se libera solo', () => {
  const m = toy();
  const dead = String(deadPid());
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: Number(dead), session: 'Vieja', what: 'x', at: Date.now() }));
  assert.strictEqual(HT.holder({ home: m.home }), null);
  const r = HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: process.pid });
  assert.deepStrictEqual([r.ok, r.taken], [true, true]);
});

// Crear el candado mientras otro termina de borrarlo: en Windows da EPERM un momento, no EEXIST. `fail(n)`
// hace fallar los próximos `n` intentos y `tries` los cuenta; el resto de las carpetas se crea como siempre. La espera
// corre con un reloj simulado: la prueba no tarda ni depende de la carga.
function lockBeingDeleted(t) {
  const LOCK = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'lock.js'));
  const real = { mkdir: fs.mkdirSync, wait: { ...LOCK.forTests } };
  const lock = { tries: 0, times: 0, fail(n) { lock.tries = 0; lock.times = n; } };
  let clock = 0;
  Object.assign(LOCK.forTests, { platform: () => 'win32', now: () => clock, nap: (ms) => { clock += ms; } });
  fs.mkdirSync = (p, ...rest) => {
    if (!String(p).endsWith('.evict')) return real.mkdir(p, ...rest);
    lock.tries += 1;
    if (lock.tries <= lock.times) throw Object.assign(new Error(`EPERM: operation not permitted, mkdir '${p}'`), { code: 'EPERM' });
    return real.mkdir(p, ...rest);
  };
  t.after(() => { fs.mkdirSync = real.mkdir; Object.assign(LOCK.forTests, real.wait); });
  return lock;
}

// 🔴 Falla con: un candado que sólo espera «ya existe» (la toma se cae con EPERM), o uno que se calla el permiso que falta.
test('HT2a Lock_BeingDeletedByAnother_WaitsInsteadOfCrashing — dos que piden el turno a la vez: el candado que se está borrando se espera', (t) => {
  const expired = (m) => {
    fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
    fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: deadPid(), session: 'Vieja', what: 'x', at: Date.now() }));
  };
  const take = (m) => HT.take({ home: m.home, arnes: m.arnes, env: ONE_TURN, pid: process.pid, what: 'x' });
  const reserved = (m) => {
    fs.mkdirSync(path.dirname(coordFile(m, 'x')), { recursive: true });
    fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: COORD, to: 's-ana', what: 'pase', at: Date.now() }));
  };
  const launch = (m) => HT.markReserveLaunched({ home: m.home, sid: 's-ana' });
  const lock = lockBeingDeleted(t);

  const m = toy();
  expired(m);
  lock.fail(3);
  assert.strictEqual(take(m).taken, true, 'saca el turno vencido y lo toma');
  assert.ok(lock.tries > 3, `reintentó: ${lock.tries}`);

  const r = toy();
  reserved(r);
  lock.fail(3);
  assert.strictEqual(launch(r), true, 'reescribe la reserva bajo el candado');
  assert.ok(lock.tries > 3, `reintentó: ${lock.tries}`);

  const denied = toy();
  expired(denied);
  reserved(denied);
  lock.fail(Infinity);
  assert.throws(() => launch(denied), { code: 'EPERM' }, 'sin el permiso de verdad, sale el error al reescribir');
  fs.unlinkSync(coordFile(denied, 'suite-reserve.json'));
  assert.throws(() => take(denied), { code: 'EPERM' }, 'y al sacar el turno vencido');
});

test('HT3 SuiteTurn_NoCoordinator_NothingChanges — sin coordinadora designada, o apagado, no se toma ni se frena', (t) => {
  const m = toy({ designated: false });
  const other = otherProcess(t);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  assert.deepStrictEqual(HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: process.pid }), { ok: true, taken: false, message: null });
  const d = toy();
  fs.mkdirSync(path.dirname(HT.turnFile(d.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(d.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  assert.strictEqual(HT.take({ home: d.home, arnes: d.arnes, env: { TYCON_SUITE_TURN: '0' }, pid: process.pid }).ok, true);
});

test('HT4 SuiteTurn_FromAWorkingClone_ReadsTheInstalledProfile — el perfil está en el arnés instalado: la CLI de un clon igual frena', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'suites portables', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN };
  const cli = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
  const r = spawnSync(process.execPath, [cli, 'take', '--what', 'x', '--process', String(process.pid)], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, HT.BUSY_EXIT, r.stderr);
  assert.match(r.stderr, /Ya corre una ejecución grande de pruebas en esta máquina: Uma/);
  assert.match(r.stderr, new RegExp(`release --process ${other}`), 'dice cómo destrabarla');
  spawnSync(process.execPath, [cli, 'release', '--process', String(process.pid)], { env, encoding: 'utf8' });
  assert.strictEqual(JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8')).pid, other, 'el turno ajeno sigue');
  // el árbol que arma el nocturno trae su propio perfil: desde ahí siempre hay rol, y este caso no se puede medir
  if (['team-profile.json', 'perfil-equipo.json'].some((f) => fs.existsSync(path.join(ROOT, f)))) return;
  // sin el perfil instalado la designada ordena igual, con el rol de fábrica: el turno se pide
  const sin = toy();
  fs.mkdirSync(path.dirname(HT.turnFile(sin.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(sin.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  const pide = spawnSync(process.execPath, [cli, 'take', '--what', 'x', '--process', String(process.pid)], { env: { ...machineEnv(sin), ...ONE_TURN }, encoding: 'utf8' });
  assert.strictEqual(pide.status, HT.BUSY_EXIT, pide.stderr);
  assert.match(pide.stderr, /pedile turno a la coordinadora/);
  // sin designada no hay a quién pedirle turno: corre
  const nadie = toy({ designated: false });
  fs.mkdirSync(path.dirname(HT.turnFile(nadie.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(nadie.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  assert.strictEqual(spawnSync(process.execPath, [cli, 'take', '--what', 'x', '--process', String(process.pid)], { env: machineEnv(nadie), encoding: 'utf8' }).status, 0);
});

test('HT5 Turno_GrandeSinAcotar_NoArrancaConElTurnoAjeno — sin acotar y grande no corre con el turno ajeno; una sola suite, sí', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo, primera } = repoConSuites(m, 100);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'suites portables', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const out = path.join(m.root, 'resumen.json');
  const full = spawnSync(process.execPath, [RUNNER, repo, out], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(full.status, HT.BUSY_EXIT, `${full.stdout}\n${full.stderr}`);
  assert.match(full.stderr, /Ya corre una ejecución grande de pruebas en esta máquina: Uma/);
  assert.match(JSON.parse(fs.readFileSync(out, 'utf8')).no_medido, /Uma/);
  const one = spawnSync(process.execPath, [RUNNER, repo, out, '--suite', primera], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(one.status, 0, `${one.stdout}\n${one.stderr}`);
  // sin el turno ajeno, la grande corre y al terminar lo suelta
  fs.unlinkSync(HT.turnFile(m.home));
  const ok = spawnSync(process.execPath, [RUNNER, repo, out], { env, encoding: 'utf8', timeout: 120000 });
  assert.strictEqual(ok.status, 0, `${ok.stdout}\n${ok.stderr}`);
  assert.ok(!fs.existsSync(HT.turnFile(m.home)), 'al terminar soltó el turno');
});

// 🔴 mutación: pedirlo sólo sin acotar deja correr cientos de suites junto a otro portón, y eso satura la máquina.
test('HT5a Turno_AcotadaGrande_NoArrancaConElTurnoAjeno — acotada o no, con 100 suites no corre y dice quién', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo } = repoConSuites(m, 100);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: '279 suites de otro', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const out = path.join(m.root, 'resumen.json');
  const r = spawnSync(process.execPath, acotada(m, repo, out), { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, HT.BUSY_EXIT, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /Uma \(279 suites de otro, desde las/);
  assert.match(JSON.parse(fs.readFileSync(out, 'utf8')).no_medido, /Uma/);
  assert.strictEqual(JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8')).pid, other, 'el turno ajeno sigue');
});

// 🔴 mutación: contar las declaradas en vez de las que corren frena una acotada chica porque el repo tiene muchas suites.
test('HT5g Turno_MuchasDeclaradasPocasPorCorrer_NoLoPide — las diferidas no cuentan', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo } = repoConSuites(m, 150, 5);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const out = path.join(m.root, 'resumen.json');
  const r = spawnSync(process.execPath, acotada(m, repo, out), { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(out, 'utf8')).corridas, 5);
  assert.strictEqual(JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8')).pid, other, 'el turno ajeno sigue');
});

// 🔴 mutación: tragarse el error del módulo deja sin turno a una ejecución grande sin que nadie se entere.
test('HT5h Turno_ModuloQueNoCarga_LoDiceYCorre — no poder mirar el turno no frena, y se dice', POSIX, () => {
  const m = toy();
  installed(m);
  const { repo } = repoConSuites(m, 100);
  fs.writeFileSync(path.join(repo, 'scripts', 'tools', 'heavy-turn.js'), 'throw new Error("módulo roto");\n');
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const r = spawnSync(process.execPath, acotada(m, repo, path.join(m.root, 'resumen.json')), { env, encoding: 'utf8', timeout: 120000 });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /no pude cargar el turno de las ejecuciones grandes \(módulo roto\): corro igual/);
});

// 🔴 mutación: bajar el corte frena una acotada chica que no satura la máquina.
test('HT5d Turno_AcotadaChica_CorreConElTurnoAjeno — con 99 suites corre', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo } = repoConSuites(m, 99);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const r = spawnSync(process.execPath, acotada(m, repo, path.join(m.root, 'resumen.json')), { env, encoding: 'utf8', timeout: 120000 });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8')).pid, other, 'el turno ajeno sigue');
});

// 🔴 mutación: no decir cuántas corren deja a `holder` y a la negativa sin el dato con que se decide esperar; no soltarlo frena a los demás.
test('HT5e Turno_AcotadaGrande_LoTomaYLoSuelta — mientras corre se ve con su cantidad; al terminar, nadie', POSIX, () => {
  const m = toy();
  installed(m);
  const { repo } = repoConSuites(m, 100);
  const cli = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
  // una suite que anota quién tiene el turno mientras corre
  fs.writeFileSync(path.join(repo, 'scripts', 'tests', 's0.test.js'), `// lib/x.js\nconst r = require('child_process').spawnSync(process.execPath, [${JSON.stringify(cli)}, 'holder'], { encoding: 'utf8' });\nrequire('fs').writeFileSync(${JSON.stringify(path.join(m.root, 'visto.txt'))}, r.stdout);\n`);
  const env = { ...machineEnv(m), TYCON_SKILLS_DIR: path.join(ROOT, 'skills'), CLAUDE_CODE_SESSION_ID: 's-uma' };
  const r = spawnSync(process.execPath, acotada(m, repo, path.join(m.root, 'resumen.json')), { env, encoding: 'utf8', timeout: 120000, cwd: repo });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(fs.readFileSync(path.join(m.root, 'visto.txt'), 'utf8'), /Uma \(100 suites de repo, desde las/);
  assert.ok(!fs.existsSync(HT.turnFile(m.home)), 'al terminar soltó el turno');
});

// 🔴 mutación: seguir pidiéndolo por «sin acotar» frena una liviana de tres suites porque otra sesión corre algo grande.
test('HT5f Turno_LivianaDePocas_NoLoPide — sin acotar, con pocas suites por correr, no lo pide', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo } = repoConSuites(m, 3);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills') };
  const r = spawnSync(process.execPath, [RUNNER, repo, path.join(m.root, 'resumen.json')], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
});

test('HT6 SuiteTurn_PortablesFull_StopsForReal — las portables enteras, con el turno ajeno, no corren y dicen quién lo tiene', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'suites portables', at: Date.now() }));
  const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'tests', 'portable-suites.test.sh')], { env: { ...machineEnv(m), ...ONE_TURN }, encoding: 'utf8', timeout: 60000, cwd: path.join(ROOT, 'scripts') });
  assert.strictEqual(r.status, HT.BUSY_EXIT, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /Ya corre una ejecución grande de pruebas en esta máquina: Uma/);
  assert.match(r.stdout, /NO MEDIDO suites-portables/);
  assert.strictEqual(JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8')).pid, other, 'el turno ajeno sigue');
});

// Lo primero que contesta un proceso, `{ said, notes }`, o cómo terminó sin contestar, `{ died }`. Esperar sólo la
// respuesta deja la prueba colgada si el proceso se cae. `notes()` da lo que escribió en el canal de errores, desde el
// error (arriba, Node repite el código fuente) y en un renglón. A uno vivo y mudo lo corta el plazo de quien llama.
function answerOrDeath(c) {
  let err = '';
  c.stderr.on('data', (d) => { err += d; });
  const notes = () => (/^\w*Error\b[^]*/m.exec(err) || [err])[0].trim().replace(/\s*\n\s*/g, ' | ').slice(0, 1500) || '(nada en el canal de errores)';
  return new Promise((resolve) => {
    c.stdout.once('data', (d) => resolve({ said: String(d), notes }));
    c.once('error', (e) => resolve({ died: `no arrancó: ${e.code || e.message}` }));
    c.once('close', (code, signal) => resolve({ died: `salió ${code}${signal ? ` (${signal})` : ''} sin contestar: ${notes()}` }));
  });
}

test('HT7a AnswerOrDeath_ProcessThatDies_SaysHowAndEnds — el que contesta da su respuesta; el que se cae, su salida y su error', { timeout: 30000 }, async () => {
  const run = (code) => answerOrDeath(spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] }));
  const fine = await run("console.error('una nota'); setTimeout(() => process.stdout.write('1'), 200)");
  assert.deepStrictEqual([fine.said, fine.notes()], ['1', 'una nota']);
  assert.deepStrictEqual(await run("console.error('ocupado'); process.exitCode = 3"), { died: 'salió 3 sin contestar: ocupado' });
  const thrown = await run("throw Object.assign(new Error('EPERM: ocupado'), { code: 'EPERM' })");
  assert.match(thrown.died, /^salió 1 sin contestar: Error: EPERM: ocupado \| at .*code: 'EPERM'/);
});

test('HT7 SuiteTurn_TakenAtOnce_OneOwner — varios procesos a la vez, con o sin un turno muerto: uno solo lo tiene', { timeout: 120000 }, async (t) => {
  const m = toy();
  // también si vence el plazo: con uno vivo, el proceso de la prueba no termina nunca
  const alive = new Set();
  const killAll = () => { for (const c of alive) c.kill('SIGKILL'); alive.clear(); };
  t.after(killAll);
  const mod = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SUITE_TURN: '1' };
  // cada uno espera la misma hora, intenta y dice si lo tomó. Sigue vivo hasta que probaron todos: si muere antes, otro
  // toma legítimamente un turno muerto y parecería un segundo dueño (con la máquina cargada, el arranque tarda).
  const racer = (at) => {
    const c = spawn(process.execPath, ['-e', `const H=require(${JSON.stringify(mod)});setTimeout(()=>{const r=H.take({what:'x'});process.stdout.write(r.ok&&r.taken?'1':'0');setInterval(()=>{},1000);},Math.max(0,${at}-Date.now()));`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    alive.add(c);
    return answerOrDeath(c);
  };
  const dead = deadPid();
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  for (const withDead of [false, true]) {
    for (let round = 0; round < 6; round += 1) {
      fs.rmSync(HT.turnFile(m.home), { force: true });
      if (withDead) fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: dead, what: 'vieja', at: Date.now() }));
      const at = Date.now() + 350;
      const racers = Array.from({ length: 6 }, () => racer(at));
      const got = await Promise.all(racers);
      const fell = [...alive].filter((c) => c.exitCode !== null || c.signalCode !== null).length;
      killAll();
      const where = `${withDead ? 'con un turno muerto' : 'sin turno'}, ronda ${round}`;
      const died = got.map((g, i) => (g.died ? `el ${i + 1} de ${got.length} ${g.died}` : '')).filter(Boolean);
      assert.deepStrictEqual(died, [], `${where}: ${died.join(' · ')}`);
      assert.strictEqual(got.filter((g) => g.said === '1').length, 1, `${where}: ${got.map((g) => `${g.said} (${g.notes()})`).join(', ')}`);
      assert.strictEqual(fell, 0, `${where}: ${fell} contestaron y se cayeron antes de que terminara la ronda: ${got.map((g) => g.notes()).join(' · ')}`);
    }
  }
  assert.deepStrictEqual(fs.readdirSync(path.dirname(HT.turnFile(m.home))).filter((f) => /\.(tmp|evict)$/.test(f)), [], 'no deja temporales');
});

test('HT5b Turno_PortonGrande_Sale75 — por el portón de verdad: con el turno ajeno sale 75, dice quién, y no deja un verde viejo', POSIX, (t) => {
  const m = toy();
  installed(m);
  const other = otherProcess(t);
  const { repo } = repoConSuites(m, 100);
  spawnSync('git', ['init', '-q', repo]);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'suites portables', at: Date.now() }));
  const gate = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'test-gate.sh');
  const env = { ...machineEnv(m), ...ONE_TURN, TYCON_SKILLS_DIR: path.join(ROOT, 'skills'), TYCON_GATE_ALL_SUITES: '1' };
  const r = spawnSync('bash', [gate, repo], { env, encoding: 'utf8', timeout: 90000, cwd: repo });
  assert.strictEqual(r.status, 75, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /Ya corre una ejecución grande de pruebas en esta máquina: Uma/);
  assert.match(r.stderr, /otra sesión tiene el turno de las ejecuciones grandes/);
  assert.ok(!fs.existsSync(path.join(repo, '.advisors', 'tests-result.json')), 'no queda un resultado que se lea como de esta corrida');
});

test('HT5c SuiteTurn_ClosedCoordinator_StillTakes_AndCliErrors (T-1348) — con la coordinadora cerrada el turno se sigue pidiendo; la línea de comandos dice lo que está mal', (t) => {
  const m = toy();
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', `${COORD}.json`), JSON.stringify({ pid: deadPid(), sessionId: COORD, name: 'Coordinadora', nameSource: 'user', status: 'idle', statusUpdatedAt: Date.now(), cwd: m.root }));
  const other = otherProcess(t);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() }));
  assert.strictEqual(HT.relayGap({ home: m.home, arnes: m.arnes, env: {} }), true);
  // la segunda toma el otro lugar y lo publica: sin lugar publicado, la coordinadora nueva lo vería libre
  const r = HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: process.pid, readMemory: () => ({ pct: 90 }) });
  assert.strictEqual(r.taken, true, r.message);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.pid).sort(), [other, process.pid].sort());
  HT.release({ home: m.home, pid: process.pid });
  const cli = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { env: machineEnv(m), encoding: 'utf8' });
  assert.strictEqual(run('take', '--process', 'abc').status, 2);
  assert.strictEqual(run('nada').status, 2);
  assert.match(run('holder').stdout, /Uma \(x, desde las/);
  assert.strictEqual(JSON.parse(run('holder', '--json').stdout).pid, other);
});

test('HT8 SuiteTurn_OlderThanThreeHours_Frees — una suite colgada no frena para siempre', (t) => {
  const m = toy();
  const other = otherProcess(t);
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid: other, session: 'Uma', what: 'x', at: Date.now() - 3 * 3600000 - 1000 }));
  assert.strictEqual(HT.holder({ home: m.home }), null);
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: {}, pid: process.pid }).taken, true);
});

test('HT9 Take_ClearsTheNotedWait — al tomar el turno de la suite, la espera anotada de esa sesión se borra sola', (t) => {
  const m = toy();
  const doing = path.join(stateDir(m.home), 'doing');
  fs.mkdirSync(doing, { recursive: true });
  const at = new Date(Date.now() - 600000).toISOString();
  fs.writeFileSync(path.join(doing, 's-uma.json'), JSON.stringify({ at, waitingFor: 'turno de suite (N.º 2)', waitingSince: at, waitingKind: 'turno' }));
  fs.writeFileSync(path.join(doing, 's-ana.json'), JSON.stringify({ at, waitingFor: 'turno de suite (N.º 3)', waitingSince: at, waitingKind: 'turno' }));
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: 'suite' }).taken, true);
  assert.ok(!fs.existsSync(path.join(doing, 's-uma.json')), 'la espera de quien toma el turno ya no está');
  assert.ok(fs.existsSync(path.join(doing, 's-ana.json')), 'la de otra sesión no se toca');
  HT.release({ home: m.home, pid: process.pid });
  // con texto propio, la nota queda y sólo se va la espera
  fs.writeFileSync(path.join(doing, 's-uma.json'), JSON.stringify({ text: 'mido el banco de controles', at, waitingFor: 'turno de suite', waitingSince: at, waitingKind: 'turno' }));
  HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: 'suite' });
  const note = JSON.parse(fs.readFileSync(path.join(doing, 's-uma.json'), 'utf8'));
  assert.strictEqual(note.text, 'mido el banco de controles');
  assert.strictEqual(note.waitingFor, undefined);
  assert.strictEqual(note.waitingSince, undefined);
  // y su clase: una clase sin espera no es una espera, pero dejarla engaña a quien lea la nota
  assert.strictEqual(note.waitingKind, undefined);
  HT.release({ home: m.home, pid: process.pid });
});

// ── The adversarial pass holds the same turn: its probes run on the machine ──────────────────────────────────────

// A session file of the toy machine; alive with this process's pid unless another one is given.
function addSession(m, sid, name, pid = process.pid) {
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid, sessionId: sid, name, nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now(), cwd: m.root }));
}
// The run marker of a session with its pass launched `minutesAgo` minutes ago; `extra` adds the result fields.
function passMarker(m, sid, storyId, minutesAgo, extra = {}) {
  const dir = path.join(stateDir(m.home), 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ sessionId: sid, storyId, adversarial: { launchedAt: new Date(Date.now() - minutesAgo * 60000).toISOString(), runId: 'wf_x' }, ...extra }));
}
const result = (minutesAgo, veredicto) => ({ ts: new Date(Date.now() - minutesAgo * 60000).toISOString(), tipo: '5b', veredicto });
const takeAs = (m, sid, extra = {}) => HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: sid }, pid: process.pid, what: '100 suites de repo', ...extra });

// 🔴 mutación: mirar sólo las suites deja correr una grande al lado del pase, que es lo que agotó la memoria.
test('HT10 HeavyTurn_AdversarialInFlight_FullSuiteWaits @story-8.228 @ac-1 — con un pase de otra sesión en vuelo, la grande no arranca y dice de quién', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const r = takeAs(m, 's-uma');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.holder.kind, 'pass');
  assert.match(r.message, /pase adversarial de la 7\.7 \(Ana, desde las \d\d:\d\d\)/);
  assert.ok(!fs.existsSync(HT.turnFile(m.home)), 'no publicó el turno');
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'take', '--process', String(process.pid), '--what', 'x'], { env: { ...machineEnv(m), TYCON_SUITE_TURN: '1', CLAUDE_CODE_SESSION_ID: 's-uma' }, encoding: 'utf8' });
  assert.strictEqual(cli.status, HT.BUSY_EXIT, cli.stderr);
  assert.match(cli.stderr, /pase adversarial de la 7\.7/);
});

// 🔴 mutación: excluir la sesión propia (como entre dos pases) deja a un re-loop correr sus vecinas al lado de su pase.
test('HT11 HeavyTurn_OwnSessionPass_AlsoCounts @story-8.228 @ac-1 — el pase de la misma sesión también frena: el turno es de la máquina', () => {
  const m = toy();
  passMarker(m, 's-uma', '7.7', 5);
  const r = takeAs(m, 's-uma');
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /pase adversarial de la 7\.7 \(Uma/);
});

// 🔴 mutación: mirar `deepReviewDone` en vez del resultado posterior al lanzamiento deja trabado el turno con un no-medido.
test('HT12 HeavyTurn_PassResultNoted_TurnFree @story-8.228 @ac-3 — con su resultado anotado el turno queda libre; relanzado, vuelve a frenar', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 30, { adversarialPasses: [result(2, 'listo')], deepReviewDone: true });
  assert.strictEqual(takeAs(m, 's-uma').taken, true, 'medido');
  HT.release({ home: m.home, pid: process.pid });
  passMarker(m, 's-ana', '7.7', 30, { adversarialPasses: [result(2, 'no-medido')], deepReviewDone: false });
  assert.strictEqual(takeAs(m, 's-uma').taken, true, 'no-medido: su workflow ya terminó');
  HT.release({ home: m.home, pid: process.pid });
  passMarker(m, 's-ana', '7.7', 1, { adversarialPasses: [result(2, 'no-medido')], deepReviewDone: false });
  assert.strictEqual(takeAs(m, 's-uma').ok, false, 'relanzado después del no-medido');
});

// The run record Claude Code leaves for the pass's Workflow, in the folder of the session that launched it.
function workflowRecord(m, sid, status) {
  const dir = path.join(m.home, '.claude', 'projects', '-repo', sid, 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'wf_x.json'), JSON.stringify({ runId: 'wf_x', status }));
}

// 🔴 mutación: soltar el pase por cualquier registro deja correr una grande al lado de un pase que todavía corre.
test('HT12b HeavyTurn_FinishedPassWithoutResult_TurnFree @story-8.277 @ac-10 @ac-12 — un pase con su Workflow terminado y sin resultado anotado no frena la grande, de otra sesión ni de la propia; uno corriendo, sí', () => {
  for (const [owner, name] of [['s-ana', 'Ana'], ['s-uma', 'Uma']]) {
    const m = toy();
    if (owner !== 's-uma') addSession(m, owner, name);
    passMarker(m, owner, '7.7', 5);
    workflowRecord(m, owner, 'running');
    assert.strictEqual(takeAs(m, 's-uma').ok, false, `${name}: corriendo, frena`);
    workflowRecord(m, owner, 'completed');
    sinFila(m, 's-uma');
    assert.strictEqual(takeAs(m, 's-uma').taken, true, `${name}: terminado, libre`);
    HT.release({ home: m.home, pid: process.pid });
  }
});

// 🔴 mutación: sin el tope, un pase colgado traba las suites para siempre; sin mirar la sesión, uno abandonado. Con la
// sesión viva el tope es de tres horas (T-1351, modelo HeavyTurn.tla T3): a la hora y pico un pase vivo sigue frenando.
test('HT13 HeavyTurn_StaleOrDeadPass_DoesNotBlock @story-8.228 @ac-6 @T-1351 — un pase de sesión viva frena hasta tres horas; uno más viejo o de una sesión cerrada no frena', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 100);
  const vivo = takeAs(m, 's-uma');
  assert.strictEqual(vivo.taken, false, 'un pase de 100 min con su sesión viva frena');
  assert.strictEqual(vivo.holder.kind, 'pass');
  sinFila(m, 's-uma');
  passMarker(m, 's-ana', '7.7', 181);
  const r = takeAs(m, 's-uma');
  assert.strictEqual(r.taken, true);
  assert.match(r.note, /hace más de una hora \(de tres, con su sesión viva\).*no frena/);
  HT.release({ home: m.home, pid: process.pid });
  addSession(m, 's-ana', 'Ana', deadPid());
  passMarker(m, 's-ana', '7.7', 5);
  const dead = takeAs(m, 's-uma');
  assert.strictEqual(dead.taken, true);
  assert.strictEqual(dead.note, null);
  HT.release({ home: m.home, pid: process.pid });
});

// 🔴 mutación: tragarse el error de lectura deja correr la grande sin que nadie sepa que no se miró.
test('HT14 HeavyTurn_MarkersUnreadable_RunsAndSays @story-8.228 @ac-7 — sin poder leer los marcadores corre igual y lo dice', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permisos POSIX' : false }, (t) => {
  const m = toy();
  const dir = path.join(stateDir(m.home), 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o000);
  t.after(() => fs.chmodSync(dir, 0o700));
  const r = takeAs(m, 's-uma');
  assert.strictEqual(r.taken, true);
  assert.match(r.note, /no pude ver si hay un pase en vuelo: /);
  HT.release({ home: m.home, pid: process.pid });
});

// 🔴 mutación: mirar el pase antes que la coordinadora frena en la CI y en la nube.
test('HT15 HeavyTurn_NoCoordinator_PassIgnored @story-8.228 @ac-8 — sin coordinadora, o apagado, un pase en vuelo no cambia nada', () => {
  const m = toy({ designated: false });
  passMarker(m, 's-uma', '7.7', 5);
  assert.deepStrictEqual(takeAs(m, 's-uma'), { ok: true, taken: false, message: null });
  const off = toy();
  passMarker(off, 's-uma', '7.7', 5);
  assert.deepStrictEqual(takeAs(off, 's-uma', { env: { CLAUDE_CODE_SESSION_ID: 's-uma', TYCON_SUITE_TURN: '0' } }), { ok: true, taken: false, message: null });
});

// 🔴 mutación: contar en la duda como viva a una sesión sin archivo frena las suites hasta una hora por un archivo roto ajeno.
test('HT17 HeavyTurn_UnsureIfAlive_DoesNotBlockAndSays @story-8.228 @ac-7 — con un archivo de sesión ilegible, el pase de una sesión sin archivo no frena la suite, y se dice', () => {
  const m = toy();
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', 'rota.json'), '{}');
  passMarker(m, 's-sin-archivo', '9.9', 1);
  const r = takeAs(m, 's-uma');
  assert.strictEqual(r.taken, true, r.message || '');
  assert.match(r.note, /no sé si vive la sesión del pase de la 9\.9.*no frena/);
  HT.release({ home: m.home, pid: process.pid });
  // con una sesión que sí se sabe viva, frena igual
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  assert.strictEqual(takeAs(m, 's-uma').ok, false);
});

test('HT16 Guides_HeavyTurn_SuiteAndPassNotTogether @story-8.228 @ac-5 — las dos guías dicen que no van juntos, por qué y cómo se libera cada turno', () => {
  const section = (file, heading) => {
    const text = fs.readFileSync(path.join(ROOT, 'guides', file), 'utf8');
    const start = text.indexOf(heading);
    assert.ok(start >= 0, `${file}: falta «${heading}»`);
    const end = text.indexOf('\n## ', start + 1);
    // el corte de renglón de la guía no cambia lo que dice
    return text.slice(start, end < 0 ? undefined : end).replace(/\s+/g, ' ');
  };
  const es = section('coordination.md', '## Lo pesado, con turno');
  assert.doesNotMatch(es, /corren en la nube|pueden ir juntos|puede correr a la vez \*\*una suite completa y un pase/);
  assert.match(es, /sondas/);
  for (const k of ['mark-adversarial-result', 'mark-adversarial-skipped', 'tres horas']) assert.ok(es.includes(k), `es: ${k}`);
  const en = section('coordination.en.md', '## Heavy work takes turns');
  assert.doesNotMatch(en, /run in the cloud|can run at the same time \*\*one full suite and one adversarial pass/);
  assert.match(en, /probes/);
  for (const k of ['mark-adversarial-result', 'mark-adversarial-skipped', 'three hours']) assert.ok(en.includes(k), `en: ${k}`);
});

// ── El portón acotado al lado del pase (8.286) ────────────────────────────────────────────────────────────────────

// El registro de un portón que corre sin turno, como lo deja gateStarted, de un proceso vivo.
function gateOf(m, pid, fields) {
  const dir = path.join(stateDir(m.home), 'coordination', 'gates');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sid: 's-ana', session: 'Ana', what: `${fields.suites} suites de repo`, at: Date.now() - 60000, ...fields }));
}
const memory = (pct) => { const r = () => { r.calls += 1; return { pct, why: null }; }; r.calls = 0; return r; };
const besideAs = (m, suites, readMemory, extra = {}) => HT.besidePass({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, suites, readMemory, ...extra });
// la salida de errores de una llamada, sin ensuciar la de la prueba
function said(fn) {
  const out = [];
  const write = process.stderr.write;
  process.stderr.write = (s) => { out.push(String(s)); return true; };
  try { return { r: fn(), text: out.join('') }; } finally { process.stderr.write = write; }
}

// 🔴 mutación: frenar todo portón con un pase en vuelo (como hoy la guía) deja la sesión parada por unas pocas suites.
test('HT18 BesidePass_SmallGate_Runs @story-8.286 @ac-1 — con un pase en vuelo, un portón de 40 suites corre y se anota con cuántas', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const r = besideAs(m, 40, memory(60));
  assert.strictEqual(r.ok, true, r.message);
  assert.ok(r.pass, 'dice que hay un pase al lado');
  const g = HT.gateStarted({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: '40 suites de repo', suites: 40 });
  assert.ok(g.file, g.error);
  assert.strictEqual(JSON.parse(fs.readFileSync(g.file, 'utf8')).suites, 40);
});

// 🔴 mutación: comparar con el corte de 100 deja correr al lado del pase un portón que dura dos pases.

// 🔴 Falla con: una suite liviana (sin turno ni portón) no deja rastro, y la espera de suite que anotó su sesión la deja
// en la fila de la coordinadora mientras corre.
test('A335 HT LightRun_CuentaComoCorriendo_NoComoPorton: una suite liviana anotada está en runningSids mientras vive, no en los portones, y se borra al terminar', () => {
  const m = toy();
  const l = HT.lightStarted({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: '12 suites de repo' });
  assert.ok(l.file, l.error);
  assert.ok(HT.runningSids({ state: stateDir(m.home) }).has('s-uma'));
  assert.deepStrictEqual(HT.gatesRunning({ home: m.home }), []);
  HT.lightEnded({ home: m.home, pid: process.pid });
  assert.ok(!fs.existsSync(l.file));
  assert.ok(!HT.runningSids({ state: stateDir(m.home) }).has('s-uma'));
});
test('HT19 BesidePass_MediumGate_Waits @story-8.286 @ac-2 — con un pase en vuelo, uno de 41 suites espera y dice por qué', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const r = besideAs(m, 41, memory(90));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(HT.BUSY_EXIT, 77);
  assert.match(r.message, /pase adversarial de la 7\.7 \(Ana, desde las \d\d:\d\d\)/);
  assert.match(r.message, /41 suites/);
  assert.match(r.message, /40 suites o menos/);
  assert.match(r.message, /pedile turno a la coordinadora/);
});

// 🔴 mutación: no mirar los portones ya anotados deja dos al lado del pase.
test('HT20 BesidePass_SecondSmallGate_Waits @story-8.286 @ac-3 — al lado del pase va uno solo: el segundo dice cuál ya está', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  gateOf(m, otherProcess(t), { suites: 10, session: 'Bea' });
  const r = besideAs(m, 5, memory(90));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Bea \(10 suites, desde las \d\d:\d\d\)/);
  assert.match(r.message, /uno solo/);
  // 🔴 mutación: leer los portones sin juntar los problemas deja pasar callado lo que no se pudo ver (AC 14)
  const gates = path.join(stateDir(m.home), 'coordination', 'gates');
  fs.rmSync(gates, { recursive: true, force: true });
  fs.writeFileSync(gates, 'no es una carpeta');
  const { r: r2, text } = said(() => besideAs(m, 5, memory(90)));
  assert.strictEqual(r2.ok, true, 'no poder leer los portones no frena');
  assert.match(text, /no pude ver los portones en curso/);
  assert.match(said(() => HT.besideRecheck({ home: m.home, pid: process.pid })).text, /no pude ver los portones en curso/);
});

// 🔴 mutación: aplicar la regla sin pase en vuelo frena portones que hoy corren, y mira la memoria de más.
test('HT21 NoPass_GatesAsToday @story-8.286 @ac-4 — sin pase, los portones corren como hoy y la memoria no se mira', (t) => {
  const m = toy();
  const mem = memory(5);
  assert.strictEqual(besideAs(m, 90, mem).ok, true);
  gateOf(m, otherProcess(t), { suites: 90 });
  assert.strictEqual(besideAs(m, 30, mem).ok, true);
  assert.strictEqual(mem.calls, 0, 'sin pase no se lee la memoria');
});

// 🔴 mutación: no mirar la memoria deja correr el portón con la máquina ya justa, que es lo que cerró sesiones.
test('HT22 BesidePass_LowMemory_Waits @story-8.286 @ac-9 — con poca memoria libre el portón espera y dice cuánta hay y el piso', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const r = besideAs(m, 5, memory(35));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /35 %/);
  assert.match(r.message, /40 %/);
});

// 🔴 mutación: tratar «no pude medir» como poca memoria frena para siempre donde no se puede medir (Windows).
test('HT23 MemoryUnreadable_DoesNotBlockAndSays @story-8.286 @ac-10 — sin poder medir la memoria corre y lo dice', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const { r, text } = said(() => besideAs(m, 5, () => { throw new Error('sin comando'); }));
  assert.strictEqual(r.ok, true, r.message);
  assert.match(text, /no pude medir la memoria libre: sin comando/);
  const { r: r2, text: t2 } = said(() => besideAs(m, 5, () => ({ pct: null, why: 'no hay número' })));
  assert.strictEqual(r2.ok, true);
  assert.match(t2, /no pude medir la memoria libre: no hay número/);
});

// 🔴 mutación: leer `MemFree` en vez de `MemAvailable`, o el primer porcentaje de memory_pressure, mide de menos.
test('HT24 MemoryReader_ParsesPlatforms @story-8.286 @ac-9 @ac-10 — macOS y Linux dan el porcentaje; lo ilegible, null con el motivo', () => {
  const mac = HT.freeMemory({ platform: 'darwin', run: () => 'The system has 17179869184 (1048576 pages with a page size of 16384).\nPages free: 6117.\nSystem-wide memory free percentage: 66%\n' });
  assert.strictEqual(mac.pct, 66);
  const linux = HT.freeMemory({ platform: 'linux', readFile: () => 'MemTotal:       16000000 kB\nMemFree:          100000 kB\nMemAvailable:    4000000 kB\n' });
  assert.strictEqual(linux.pct, 25);
  const garbage = HT.freeMemory({ platform: 'darwin', run: () => 'nada que leer' });
  assert.strictEqual(garbage.pct, null);
  assert.ok(garbage.why, 'dice por qué');
  const failed = HT.freeMemory({ platform: 'darwin', run: () => { throw new Error('ENOENT memory_pressure'); } });
  assert.strictEqual(failed.pct, null);
  assert.match(failed.why, /ENOENT/);
  assert.strictEqual(HT.freeMemory({ platform: 'win32' }).pct, null);
});

// 🔴 mutación: volver a mirar la memoria y cortar el portón ya arrancado deja corridas a medias sin resultado.
test('HT26 BesidePass_MemoryReadOnce_GateNotCut @story-8.286 @ac-11 — la memoria se mira una vez; si baja después, el portón sigue', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  let pct = 60;
  const mem = () => { mem.calls += 1; return { pct, why: null }; };
  mem.calls = 0;
  assert.strictEqual(besideAs(m, 5, mem).ok, true);
  HT.gateStarted({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: '5 suites de repo', suites: 5 });
  pct = 20;
  assert.strictEqual(HT.besideRecheck({ home: m.home, pid: process.pid }).ok, true);
  assert.deepStrictEqual(HT.gatesRunning({ home: m.home }).map((g) => g.pid), [process.pid]);
  assert.strictEqual(mem.calls, 1);
});

// 🔴 mutación: dejar pasar por memoria o por el corte nuevo una ejecución de 100 suites rompe la exclusión de la 8.228.
test('HT27 BesidePass_FullGate_StillExclusive @story-8.286 @ac-16 — una de 100 suites sigue esperando al pase, con memoria de sobra', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const r = takeAs(m, 's-uma', { readMemory: memory(90) });
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /pase adversarial de la 7\.7/);
});

// 🔴 mutación: sin la relectura, dos portones que arrancan a la vez quedan los dos al lado del pase.
test('HT28 BesidePass_TwoGatesAtOnce_OneRuns @story-8.286 @ac-3 — de dos anotados a la vez sigue el de menor proceso; el otro se baja', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const [a, b] = [otherProcess(t), otherProcess(t)].sort((x, y) => x - y);
  const at = Date.now() - 1000;
  gateOf(m, a, { suites: 5, session: 'Primera', at });
  gateOf(m, b, { suites: 5, session: 'Segunda', at });
  const lost = HT.besideRecheck({ home: m.home, pid: b });
  assert.strictEqual(lost.ok, false);
  assert.match(lost.message, /Primera \(5 suites/);
  assert.ok(!fs.existsSync(path.join(stateDir(m.home), 'coordination', 'gates', `${b}.json`)), 'el que pierde borra su registro');
  assert.strictEqual(HT.besideRecheck({ home: m.home, pid: a }).ok, true);
});

// 🔴 mutación: dejar la guía con «tampoco una de cada una» hace que la coordinadora siga frenando todo portón.
test('HT25 Guides_SmallGateBesidePass @story-8.286 @ac-13 — las guías y el paso de pruebas cuentan la regla del portón al lado del pase', () => {
  const flat = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ');
  const section = (text, heading) => { const s = text.indexOf(heading); assert.ok(s >= 0, `falta «${heading}»`); const e = text.indexOf(' ## ', s + 1); return text.slice(s, e < 0 ? undefined : e); };
  const esAll = flat('guides/coordination.md');
  const es = section(esAll, '## Lo pesado, con turno');
  for (const k of ['40 suites', 'uno por vez', 'memoria libre', 'portón completo']) assert.ok(es.includes(k), `es: ${k}`);
  assert.doesNotMatch(es, /tampoco una de cada una/);
  assert.doesNotMatch(esAll, /el examen de revisores y el portón corren de a uno/);
  const en = section(flat('guides/coordination.en.md'), '## Heavy work takes turns');
  for (const k of ['40 suites', 'one at a time', 'free memory', 'full gate']) assert.ok(en.includes(k), `en: ${k}`);
  const step = flat('skills/tycon-pipeline/steps/step-06-run-tests.md');
  assert.match(step, /pase adversarial en vuelo/);
  assert.match(step, /40 suites/);
});

// ── El segundo turno de ejecución grande, con la memoria libre en el piso (8.291) ───────────────────────────────────

// Un lugar del turno tomado por `pid`, escrito como lo publica `take`: el primero (0) o el segundo (1).
function slotOf(m, i, pid, fields = {}) {
  const file = HT.slotFiles(m.home)[i];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid, sid: `s-${i}`, session: i ? 'Segunda' : 'Primera', what: '204 suites de repo', at: Date.now() - (2 - i) * 60000, ...fields }));
  return file;
}
const inForce = (m) => HT.holders({ home: m.home }).map((h) => h.pid);
const secondAs = (m, pid, readMemory, env = {}) => HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma', ...env }, pid, what: '204 suites de repo', readMemory });

// 🔴 mutación: no dar el segundo lugar (como antes), o darlo sin decir la memoria y el piso.
test('HT29 SecondTurn_FreeMemory_Takes @story-8.291 @ac-1 — con la memoria libre en el piso o arriba, la segunda toma el otro lugar', (t) => {
  const m = toy();
  const first = otherProcess(t);
  slotOf(m, 0, first);
  const doing = path.join(stateDir(m.home), 'doing');
  fs.mkdirSync(doing, { recursive: true });
  fs.writeFileSync(path.join(doing, 's-uma.json'), JSON.stringify({ at: new Date().toISOString(), waitingFor: 'turno de suite', waitingSince: new Date().toISOString(), waitingKind: 'turno' }));
  const mem = memory(62);
  const { r, text } = said(() => secondAs(m, process.pid, mem));
  assert.deepStrictEqual([r.ok, r.taken], [true, true], r.message);
  assert.deepStrictEqual(inForce(m), [first, process.pid]);
  assert.strictEqual(mem.calls, 1, 'la memoria se mide una vez');
  assert.match(text, /segunda ejecución grande: memoria libre 62 %, piso 40 %/);
  assert.ok(!fs.existsSync(path.join(doing, 's-uma.json')), 'la espera anotada de la sesión se borró');
  const mine = JSON.parse(fs.readFileSync(HT.slotFiles(m.home)[1], 'utf8'));
  assert.deepStrictEqual(Object.keys(mine).sort(), ['at', 'pid', 'session', 'sid', 'what']);
});

// 🔴 mutación: comparar al revés, o tomar el lugar igual con poca memoria (lo que cerró sesiones en la 8.228).
test('HT30 SecondTurn_LowMemory_Waits @story-8.291 @ac-2 — debajo del piso espera, dice la memoria, el piso, su origen y quién corre', (t) => {
  const m = toy();
  const first = otherProcess(t);
  slotOf(m, 0, first);
  const r = secondAs(m, process.pid, memory(35));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Ya corre una ejecución grande de pruebas en esta máquina: Primera \(204 suites de repo, desde las \d\d:\d\d\)/);
  assert.match(r.message, /35 %/);
  assert.match(r.message, /piso 40 %, de fábrica/);
  assert.match(r.message, new RegExp(`release --process ${first}`));
  assert.ok(!fs.existsSync(HT.slotFiles(m.home)[1]), 'no escribió el segundo lugar');
  // por la línea de comandos sale 77; el lector de memoria real no se puede inyectar ahí: el piso en 100 lo cierra igual
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'take', '--process', String(process.pid), '--what', 'x'], { env: { ...machineEnv(m), ...ONE_TURN, TYCON_SUITE_TURN: '1' }, encoding: 'utf8' });
  assert.strictEqual(cli.status, HT.BUSY_EXIT, cli.stderr);
});

// 🔴 mutación: tratar «no pude medir» como en besidePass (deja pasar): el segundo turno es un extra.
test('HT31 SecondTurn_MemoryUnreadable_Waits @story-8.291 @ac-3 — sin poder medir la memoria no se da el segundo turno', (t) => {
  const m = toy();
  slotOf(m, 0, otherProcess(t));
  for (const reader of [() => { throw new Error('sin comando'); }, () => ({ pct: null, why: 'memory_pressure no dio el porcentaje' })]) {
    const r = secondAs(m, process.pid, reader);
    assert.strictEqual(r.ok, false);
    assert.match(r.message, /no pude medir la memoria libre: (sin comando|memory_pressure no dio el porcentaje); sin medirla no se da el segundo turno/);
    assert.ok(!fs.existsSync(HT.slotFiles(m.home)[1]), 'nada escrito');
  }
});

// 🔴 mutación: un tercer lugar, o medir la memoria con los dos ocupados.
test('HT32 ThirdRun_Waits_NamesBoth_NoMemoryRead @story-8.291 @ac-4 — con dos corriendo, la tercera espera y nombra a las dos', (t) => {
  const m = toy();
  const [a, b] = [otherProcess(t), otherProcess(t)];
  slotOf(m, 0, a);
  slotOf(m, 1, b);
  const mem = memory(95);
  const r = secondAs(m, process.pid, mem);
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Primera \(204 suites de repo/);
  assert.match(r.message, /Segunda \(204 suites de repo/);
  assert.match(r.message, new RegExp(`release --process ${a}`));
  assert.match(r.message, new RegExp(`release --process ${b}`));
  assert.strictEqual(mem.calls, 0, 'con dos corriendo la memoria no se mide');
});

// 🔴 mutación: publicar el segundo lugar sin link, o que quien pierde el primero quede segundo sin medir.
test('HT33 SecondTurn_TwoAtOnce_OneTakes @story-8.291 @ac-5 — dos piden el segundo lugar: lo toma uno; dos piden el primero con poca memoria: queda uno', (t) => {
  const m = toy();
  slotOf(m, 0, otherProcess(t));
  const [x, y] = [otherProcess(t), otherProcess(t)];
  const rx = secondAs(m, x, memory(70));
  const ry = secondAs(m, y, memory(70));
  assert.deepStrictEqual([rx.taken, ry.ok], [true, false]);
  assert.match(ry.message, /Primera \(204 suites/);
  assert.match(ry.message, /Segunda|204 suites de repo, desde/);
  assert.match(ry.message, new RegExp(`release --process ${x}`));
  // la máquina vacía y poca memoria: el que llega segundo encuentra el primer lugar recién publicado y mide
  const v = toy();
  const memA = memory(35);
  const memB = memory(35);
  const [p, q] = [otherProcess(t), otherProcess(t)];
  assert.strictEqual(secondAs(v, p, memA).taken, true);
  const lost = secondAs(v, q, memB);
  assert.strictEqual(lost.ok, false);
  assert.match(lost.message, /35 %/);
  assert.strictEqual(memA.calls, 0, 'el primero no mide');
  assert.strictEqual(memB.calls, 1, 'el que llega segundo mide');
  assert.deepStrictEqual(inForce(v), [p]);
});

// 🔴 mutación: decidir por qué archivo queda libre en vez de por cuántas corren.
test('HT34 FirstFree_SecondHeld_CountsAsSecond @story-8.291 @ac-6 — con sólo el segundo lugar tomado, la que llega cuenta como segunda', (t) => {
  const m = toy();
  const b = otherProcess(t);
  slotOf(m, 1, b);
  assert.strictEqual(secondAs(m, process.pid, memory(35)).ok, false);
  assert.ok(!fs.existsSync(HT.slotFiles(m.home)[0]), 'no tomó el primer archivo con poca memoria');
  const c = otherProcess(t);
  sinFila(m, 's-uma');
  assert.strictEqual(secondAs(m, c, memory(62)).taken, true);
  assert.deepStrictEqual(inForce(m).sort(), [b, c].sort());
});

// 🔴 mutación: que la memoria de sobra deje correr una grande al lado de un pase.
test('HT35 PassInFlight_NoTurnEvenWithMemory @story-8.291 @ac-7 — con un pase en vuelo no hay turno, haya una corriendo o no, y la memoria no se mide', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const mem = memory(90);
  const a = secondAs(m, process.pid, mem);
  assert.strictEqual(a.ok, false);
  assert.match(a.message, /pase adversarial de la 7\.7/);
  slotOf(m, 0, otherProcess(t));
  const b = secondAs(m, process.pid, mem);
  assert.strictEqual(b.ok, false);
  assert.match(b.message, /pase adversarial de la 7\.7/);
  assert.strictEqual(mem.calls, 0);
});

// 🔴 mutación: soltar el lugar ajeno, cortar la que corre si baja la memoria, o no vencer el segundo lugar muerto.
test('HT36 Release_OnlyOwnSlot_StaleFreed_NotCut @story-8.291 @ac-9 @ac-13 — se suelta sólo el propio; los muertos se van solos; la memoria baja y nadie se corta', (t) => {
  const m = toy();
  const [a, b] = [otherProcess(t), otherProcess(t)];
  assert.strictEqual(secondAs(m, a, memory(62)).taken, true);
  assert.strictEqual(secondAs(m, b, memory(62)).taken, true);
  const low = memory(20);
  assert.deepStrictEqual(inForce(m), [a, b]);
  assert.strictEqual(secondAs(m, process.pid, low).ok, false);
  assert.deepStrictEqual(inForce(m), [a, b], 'con 20 % siguen las dos');
  assert.strictEqual(HT.release({ home: m.home, pid: a }), true);
  assert.deepStrictEqual(inForce(m), [b]);
  assert.strictEqual(HT.release({ home: m.home, pid: process.pid }), false, 'no suelta lo que no es suyo');
  // un lugar de un proceso muerto y otro de hace más de tres horas se liberan solos al pedir el turno
  const dead = deadPid();
  const v = toy();
  slotOf(v, 0, dead);
  slotOf(v, 1, otherProcess(t), { at: Date.now() - 3 * 3600000 - 1000 });
  const mem = memory(10);
  assert.strictEqual(secondAs(v, process.pid, mem).taken, true);
  assert.strictEqual(mem.calls, 0, 'vencidos los dos, es la primera');
  assert.deepStrictEqual(inForce(v), [process.pid]);
});

// 🔴 mutación: contar el propio lugar como otra ejecución (ocupa los dos y mide de más).
test('HT40 SamePid_Retake_NoSecondSlot @story-8.291 @ac-1 — quien ya tiene un lugar y lo vuelve a pedir no ocupa el otro', (t) => {
  const m = toy();
  const a = otherProcess(t);
  slotOf(m, 0, a);
  const mem = memory(62);
  assert.strictEqual(secondAs(m, a, mem).taken, true);
  assert.strictEqual(mem.calls, 0);
  assert.deepStrictEqual(inForce(m), [a]);
  assert.ok(!fs.existsSync(HT.slotFiles(m.home)[1]));
});

// 🔴 mutación: un piso fijo en el código, sin la configuración.
test('HT37 SecondTurn_FloorFromConfig @story-8.291 @ac-10 — el piso de la máquina y el de la variable mandan', (t) => {
  const m = toy();
  const { rutaMaquina } = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  fs.mkdirSync(path.dirname(rutaMaquina(m.home)), { recursive: true });
  fs.writeFileSync(rutaMaquina(m.home), JSON.stringify({ coordination: { second_heavy_min_free_pct: 70 } }));
  slotOf(m, 0, otherProcess(t));
  const r = secondAs(m, process.pid, memory(62));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /70 %/);
  assert.match(r.message, /máquina/);
  assert.deepStrictEqual(HT.secondTurnFloor({ home: m.home, env: {}, arnes: m.arnes }).value, 70);
  sinFila(m, 's-uma');
  assert.strictEqual(secondAs(m, process.pid, memory(62), { TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: '60' }).taken, true);
});

// 🔴 mutación: dejar en las guías que la segunda nunca arranca, o no contar el piso y cómo se cambia.
test('HT38 Guides_SecondHeavyTurn @story-8.291 @ac-16 — las guías y el paso de pruebas cuentan el segundo turno', () => {
  const flat = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ');
  const section = (text, heading) => { const s = text.indexOf(heading); assert.ok(s >= 0, `falta «${heading}»`); const e = text.indexOf(' ## ', s + 1); return text.slice(s, e < 0 ? undefined : e); };
  const esAll = flat('guides/coordination.md');
  const es = section(esAll, '## Lo pesado, con turno');
  for (const k of ['dos ejecuciones grandes', '40 %', 'coordination.second_heavy_min_free_pct', 'sin poder medirla, una', 'nunca al lado del pase', 'no se corta']) assert.ok(es.includes(k), `es: ${k}`);
  assert.doesNotMatch(esAll, /La segunda ejecución grande no arranca/);
  assert.doesNotMatch(esAll, /el portón completo corre de a uno/);
  const en = section(flat('guides/coordination.en.md'), '## Heavy work takes turns');
  for (const k of ['two large runs', '40 %', 'coordination.second_heavy_min_free_pct', 'cannot be measured, one', 'never beside the pass', 'is not cut']) assert.ok(en.includes(k), `en: ${k}`);
  assert.doesNotMatch(en, /The second large run does not start/);
  const step = flat('skills/tycon-pipeline/steps/step-06-run-tests.md');
  assert.match(step, /ya corren dos/);
  assert.match(step, /la memoria no alcanza para la segunda/);
  assert.match(step, /40 %/, 'el paso de pruebas dice el piso');
});

// 🔴 mutación: mover el primer lugar de archivo o de formato, o repetir el 50 como número suelto.
test('HT39 FirstSlot_FormatAndHolder_Unchanged @story-8.291 @ac-17 — el primer lugar, holder y holder --json como antes; el piso vive en un solo lugar', (t) => {
  const m = toy();
  assert.strictEqual(HT.slotFiles(m.home)[0], HT.turnFile(m.home));
  assert.strictEqual(path.basename(HT.turnFile(m.home)), 'suite-turn.json');
  const a = otherProcess(t);
  assert.strictEqual(secondAs(m, a, memory(62)).taken, true);
  const first = JSON.parse(fs.readFileSync(HT.turnFile(m.home), 'utf8'));
  assert.deepStrictEqual(Object.keys(first).sort(), ['at', 'pid', 'session', 'sid', 'what']);
  // la segunda, un segundo después: en el mismo milisegundo la más vieja se desempata por el proceso menor
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: process.pid, what: '204 suites de repo', readMemory: memory(62), now: first.at + 1000 }).taken, true);
  assert.strictEqual(HT.holder({ home: m.home }).pid, a, 'holder es la más vieja');
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'holder', '--json'], { env: machineEnv(m), encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(cli.stdout), first);
  const both = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'holders', '--json'], { env: machineEnv(m), encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(both.stdout).map((h) => h.pid), [a, process.pid]);
  assert.strictEqual(HT.SECOND_HEAVY_MIN_FREE_PCT, 40);
  // el código sin sus comentarios: un número en un comentario no es un número suelto
  const code = (file) => fs.readFileSync(path.join(ROOT, 'scripts', 'tools', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  assert.match(code('heavy-turn.js'), /const SECOND_HEAVY_MIN_FREE_PCT = 40;/);
  // el piso del segundo trabajo pesado no se escribe suelto: sale de la constante o de la configuración (T-1015)
  assert.doesNotMatch(code('heavy-turn.js').replace(/const SECOND_HEAVY_MIN_FREE_PCT = 40;/, ''), /(second_heavy_min_free_pct|secondTurnFloor|SECOND_HEAVY)[^,;\n]*\b(40|50)\b/);
  assert.doesNotMatch(code('coordination.js'), /(second_heavy_min_free_pct|minFreePct|secondTurn|besideReserve)[^,;\n]*\b(40|50)\b/);
});

// 🔴 mutación: buscar el error del piso sólo por la clave con punto: un valor malo puesto por variable se ignora callado.
test('HT41 SecondTurnFloor_BadEnvValue_SaysSo @story-8.291 @ac-10 @ac-14 — un piso inválido por variable cae al de fábrica y lo dice', (t) => {
  const m = toy();
  for (const bad of ['abc', '0', '101']) {
    const f = HT.secondTurnFloor({ home: m.home, env: { TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: bad }, arnes: m.arnes });
    assert.deepStrictEqual([f.value, f.origin], [HT.SECOND_HEAVY_MIN_FREE_PCT, 'sin-valor'], bad);
    assert.match(String(f.problem), /TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT/, `${bad}: dice qué valor no vale`);
  }
  // al decidir el segundo turno, el aviso sale por la salida de errores
  slotOf(m, 0, otherProcess(t));
  const { text } = said(() => secondAs(m, process.pid, memory(62), { TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: 'abc' }));
  assert.match(text, /uso el piso de fábrica/);
});

// 🔴 mutación: tragar cualquier error al soltar el lugar: uno que no se pudo borrar quedaría tomado hasta tres horas, callado.
test('HT42 Release_CannotDelete_SaysSo @story-8.291 @ac-9 — si el lugar propio no se puede borrar, se dice', POSIX_PERMS, () => {
  const m = toy();
  const file = slotOf(m, 1, process.pid);
  const dir = path.dirname(file);
  fs.chmodSync(dir, 0o555);
  try {
    const { r, text } = said(() => HT.release({ home: m.home, pid: process.pid }));
    assert.strictEqual(r, false);
    assert.match(text, /no pude soltar el lugar del turno .*suite-turn-2\.json/);
  } finally { fs.chmodSync(dir, 0o755); }
  assert.strictEqual(HT.release({ home: m.home, pid: process.pid }), true);
});

// 🔴 mutación: que la línea de comandos no mida la memoria de verdad, o no publique el segundo lugar. Con el piso en 1 %
// la memoria real de cualquier máquina que la mide lo pasa: la prueba no depende de cuánta haya.
test('HT43 Cli_SecondTurn_RealMemory @story-8.291 @ac-1 @ac-2 @ac-9 — por la línea de comandos, con la memoria real: la segunda entra con piso 1 y espera con piso 100', { skip: ['darwin', 'linux'].includes(process.platform) ? false : 'la memoria se mide en macOS y Linux' }, (t) => {
  const m = toy();
  const first = otherProcess(t);
  slotOf(m, 0, first);
  const cli = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
  const env = (floor) => ({ ...machineEnv(m), TYCON_SUITE_TURN: '1', TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: floor });
  const closed = spawnSync(process.execPath, [cli, 'take', '--process', String(process.pid), '--what', 'x'], { env: env('100'), encoding: 'utf8' });
  assert.strictEqual(closed.status, HT.BUSY_EXIT, closed.stderr);
  assert.match(closed.stderr, /memoria libre en el piso o arriba, y está en \d+ % \(piso 100 %, de una variable\)/);
  const open = spawnSync(process.execPath, [cli, 'take', '--process', String(process.pid), '--what', 'x'], { env: env('1'), encoding: 'utf8' });
  assert.strictEqual(open.status, 0, open.stderr);
  assert.match(open.stderr, /segunda ejecución grande: memoria libre \d+ %, piso 1 %, de una variable/);
  assert.deepStrictEqual(inForce(m), [first, process.pid]);
  spawnSync(process.execPath, [cli, 'release', '--process', String(process.pid)], { env: env('1'), encoding: 'utf8' });
  assert.deepStrictEqual(inForce(m), [first], 'soltó sólo el suyo');
});

// Quién corre una prueba pesada según el registro de turnos, para que la espera de turno de esa sesión pierda contra él:
// la fila de la coordinadora y /wip lo leen. Sólo los registros vivos; lo que no se lee se dice.
// 🔴 mutación: aceptar la espera de un pase, contar un portón de un proceso muerto o un turno vencido, o callar uno roto.
test('HT44 RunningSids_SoloLosVivos_YLaEsperaDeTurno: los vivos cuentan, los muertos y vencidos no, el ilegible se dice; la espera de un pase no es de turno', () => {
  // la espera de turno es la declarada (`--kind turno`), no la que dice «turno» o «suite»: «espera turno de empuje» no pone
  // en la fila a quien sólo espera lugar para empujar. 🔴 mutación: volver a mirar las palabras de la nota
  const turno = (waitingFor) => ({ waitingFor, waitingKind: 'turno' });
  assert.strictEqual(HT.isTurnWait(turno('portón final de pruebas de la 9.9')), true);
  assert.strictEqual(HT.isTurnWait(turno('el turno de la suite')), true);
  assert.strictEqual(HT.isTurnWait(turno('el turno del pase adversarial')), false, 'la espera de un pase no es de este registro');
  assert.strictEqual(HT.isTurnWait({ waitingFor: 'espera turno de empuje de COORD' }), false, 'una nota libre no pide el turno');
  assert.strictEqual(HT.isTurnWait({ waitingFor: 'el turno de la suite', waitingKind: 'session' }), false);
  assert.strictEqual(HT.isTurnWait('el turno de la suite'), false, 'un texto suelto tampoco');
  assert.strictEqual(HT.isTurnWait(turno('  ')), false);
  assert.strictEqual(HT.isTurnWait(undefined), false);
  const state = stateDir(toy().home);
  const gates = path.join(state, 'coordination', 'gates');
  fs.mkdirSync(gates, { recursive: true });
  const dead = deadPid();
  const now = Date.now();
  fs.writeFileSync(path.join(gates, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sid: 's-viva', at: now }));
  fs.writeFileSync(path.join(gates, `${dead}.json`), JSON.stringify({ pid: dead, sid: 's-muerta', at: now }));
  fs.writeFileSync(path.join(gates, `${process.ppid}.json`), '{ esto no es json');
  fs.writeFileSync(path.join(state, 'coordination', 'suite-turn.json'), JSON.stringify({ pid: process.pid, sid: 's-vencida', at: now - 4 * 3600000 }));
  fs.writeFileSync(path.join(state, 'coordination', 'suite-turn-2.json'), JSON.stringify({ pid: process.pid, sid: 's-turno', at: now }));
  const problems = [];
  assert.deepStrictEqual([...HT.runningSids({ state, now, problems })].sort(), ['s-turno', 's-viva']);
  assert.ok(problems.some((p) => p.includes(`${process.ppid}.json`)), `el portón ilegible se dice: ${JSON.stringify(problems)}`);
  assert.deepStrictEqual([...HT.runningSids({ state: path.join(state, 'no-existe'), now })], [], 'sin registro, nadie');
});

// ── El turno no se toma solo con coordinadora: el «arrancá» y la reserva ─────────────────────────────────────────────

const coordFile = (m, name) => path.join(stateDir(m.home), 'coordination', name);
const waitFile = (m, sid) => path.join(stateDir(m.home), 'coordination', 'suite-waits', `${sid}.json`);
const asSid = (m, sid, extra = {}) => HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: sid, ...ONE_TURN }, pid: process.pid, what: '120 suites de repo', ...extra });
const grantAs = (m, by, to, extra = {}) => HT.grant({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: by }, to, ...extra });
// La sesión sale de la fila, como si la coordinadora le hubiera dado el «arrancá»: lo usan las pruebas que reintentan
// con la misma sesión después de un 77 y miden otra cosa (el pase, los lugares, el piso).
function sinFila(m, sid) { fs.rmSync(path.join(stateDir(m.home), 'coordination', 'suite-waits', `${sid}.json`), { force: true }); }

// 🔴 mutación: dejar la espera de antes del «arrancá» vencido (la sesión seguiría primera en la fila con su hora vieja), o
// borrarla sin anotarla de nuevo: con el turno libre se lo llevaría sin «arrancá», delante de las que esperan.
test('Turno_ArrancaVencido_ReanotaConLaHoraDeAhora @T-1044', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  fs.mkdirSync(path.dirname(waitFile(m, 's-ana')), { recursive: true });
  fs.writeFileSync(waitFile(m, 's-ana'), JSON.stringify({ sid: 's-ana', what: '120 suites de repo', at: Date.now() - 30 * 60000 }));
  const vencido = Date.now() - 11 * 60000;
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-ana', by: COORD, at: vencido }));
  const r = asSid(m, 's-ana');
  assert.deepStrictEqual([r.ok, r.taken], [false, false]);
  assert.match(r.message, /esperá el «arrancá» de la coordinadora/i);
  assert.strictEqual(HT.holder({ home: m.home }), null);
  const w = JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8'));
  assert.ok(w.at > vencido, `anotada otra vez después del «arrancá» vencido (${w.at} > ${vencido})`);
  // una espera anotada después del «arrancá» vencido no se toca
  const despues = Date.now() - 5 * 60000;
  fs.writeFileSync(waitFile(m, 's-ana'), JSON.stringify({ sid: 's-ana', what: '120 suites de repo', at: despues }));
  asSid(m, 's-ana');
  assert.strictEqual(JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8')).at, despues);
});

// 🔴 mutación: que el «no» de las pruebas del empuje anote a la sesión en la fila (esperar la CI la metía en la fila del
// turno pesado), o que salteen la fila: la que ya espera no toma el turno libre sin su «arrancá».
test('Turno_DesdeElEmpuje_RespetaLaFilaSinAnotarse @T-1044', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const other = otherProcess(t);
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'portables' }).taken, true);
  assert.strictEqual(asSid(m, 's-bea', { enqueue: false }).ok, false);
  assert.ok(!fs.existsSync(waitFile(m, 's-bea')), 'el 77 del empuje no la anota');
  HT.release({ home: m.home, pid: other });
  // Ana ya esperaba: con el turno libre y sin «arrancá», el empuje tampoco lo toma
  fs.mkdirSync(path.dirname(waitFile(m, 's-ana')), { recursive: true });
  fs.writeFileSync(waitFile(m, 's-ana'), JSON.stringify({ sid: 's-ana', what: 'x', at: Date.now() - 60000 }));
  const ana = asSid(m, 's-ana', { enqueue: false });
  assert.deepStrictEqual([ana.ok, ana.taken], [false, false]);
  assert.match(ana.message, /esperá el «arrancá»/i);
  // Bea, que no esperaba, tampoco se adelanta a Ana (T-1176): respeta la fila sin anotarse
  const bea = asSid(m, 's-bea', { enqueue: false });
  assert.deepStrictEqual([bea.ok, bea.taken], [false, false]);
  assert.match(bea.message, /En la fila espera Ana/);
  assert.ok(!fs.existsSync(waitFile(m, 's-bea')));
  // sin nadie en la fila, lo toma libre como siempre
  sinFila(m, 's-ana');
  assert.strictEqual(asSid(m, 's-bea', { enqueue: false }).taken, true);
  HT.release({ home: m.home, pid: process.pid });
});

// 🔴 mutación: tomar el turno libre en el próximo intento (como hoy) se superpone con lo que la coordinadora ya lanzó.
test('Turno_ConCoordinadora_EsperaElArranca (T10) @story-8.274 @ac-12 @ac-14', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const other = otherProcess(t);
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'portables' }).taken, true);
  // Ana recibe 77 y queda anotada
  assert.strictEqual(asSid(m, 's-ana').ok, false);
  assert.strictEqual(JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8')).sid, 's-ana');
  HT.release({ home: m.home, pid: other });
  // con el turno libre, no lo toma sola: espera el «arrancá»
  const sola = asSid(m, 's-ana');
  assert.deepStrictEqual([sola.ok, sola.taken], [false, false]);
  assert.match(sola.message, /esperá el «arrancá» de la coordinadora/i);
  assert.match(sola.message, /heavy-turn\.js grant --to s-ana/);
  assert.strictEqual(HT.holder({ home: m.home }), null);
  // el «arrancá» lo da sólo la coordinadora
  assert.strictEqual(grantAs(m, 's-bea', 's-ana').ok, false);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')));
  // un «arrancá» vigente a nombre de Ana frena a quien no estaba anotada
  assert.strictEqual(grantAs(m, COORD, 'Ana').ok, true, 'se puede dar por nombre');
  const bea = asSid(m, 's-bea');
  assert.strictEqual(bea.ok, false);
  assert.match(bea.message, /le dio el «arrancá» a Ana/);
  assert.ok(fs.existsSync(waitFile(m, 's-bea')), 'su 77 la anota en la fila');
  fs.rmSync(waitFile(m, 's-bea'));
  // con su «arrancá», Ana lo toma, y se borran el «arrancá» y su anotación
  assert.strictEqual(asSid(m, 's-ana').taken, true);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')));
  assert.ok(!fs.existsSync(waitFile(m, 's-ana')));
  HT.release({ home: m.home, pid: process.pid });
  // un «arrancá» a una sesión muerta, o a una viva que no lo tomó en 10 minutos, vence: no frena a nadie
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-muerta', by: COORD, at: Date.now() }));
  assert.strictEqual(asSid(m, 's-bea').taken, true);
  HT.release({ home: m.home, pid: process.pid });
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-ana', by: COORD, at: Date.now() - 11 * 60000 }));
  assert.strictEqual(asSid(m, 's-bea').taken, true);
  HT.release({ home: m.home, pid: process.pid });
  assert.strictEqual(HT.grantInForce({ home: m.home }), null);
  assert.strictEqual(JSON.parse(fs.readFileSync(coordFile(m, 'suite-grant.json'), 'utf8')).to, 's-ana', 'el vencido queda escrito para la fila');
  // la segunda ejecución grande tampoco entra sin «arrancá» para una anotada, aunque haya memoria
  fs.writeFileSync(waitFile(m, 's-ana'), JSON.stringify({ sid: 's-ana', what: 'x', at: Date.now() - 60000 }));
  slotOf(m, 0, other);
  const segunda = said(() => secondAs(m, process.pid, memory(90), { CLAUDE_CODE_SESSION_ID: 's-ana' })).r;
  assert.strictEqual(segunda.ok, false);
  assert.match(segunda.message, /esperá el «arrancá»/i);
  assert.ok(!fs.existsSync(HT.slotFiles(m.home)[1]));
  // una espera de más de tres horas no cuenta: se borra (sin Ana en la fila, que la frenaría por estar antes, T-1176)
  const anaWait = fs.readFileSync(waitFile(m, 's-ana'));
  sinFila(m, 's-ana');
  fs.writeFileSync(waitFile(m, 's-bea'), JSON.stringify({ sid: 's-bea', what: 'x', at: Date.now() - 3 * 3600000 - 1000 }));
  assert.strictEqual(said(() => secondAs(m, process.pid, memory(90), { CLAUDE_CODE_SESSION_ID: 's-bea' })).r.taken, true);
  HT.release({ home: m.home, pid: process.pid });
  fs.writeFileSync(waitFile(m, 's-ana'), anaWait);
  fs.rmSync(HT.slotFiles(m.home)[0]);
  // la suite rápida del arranque no es un portón: su 77 no la anota, su espera no la frena y no gasta el «arrancá»
  slotOf(m, 0, other);
  assert.strictEqual(asSid(m, 's-cami', { queue: false }).ok, false);
  assert.ok(!fs.existsSync(waitFile(m, 's-cami')));
  fs.rmSync(HT.slotFiles(m.home)[0]);
  assert.strictEqual(grantAs(m, COORD, 's-ana').ok, true);
  assert.strictEqual(asSid(m, 's-ana', { queue: false }).taken, true);
  assert.ok(fs.existsSync(coordFile(m, 'suite-grant.json')), 'el «arrancá» sigue siendo del portón');
  assert.ok(fs.existsSync(waitFile(m, 's-ana')));
  HT.release({ home: m.home, pid: process.pid });
  // ni la nota de espera de su sesión: es la del portón
  const doing = path.join(stateDir(m.home), 'doing');
  fs.mkdirSync(doing, { recursive: true });
  fs.writeFileSync(path.join(doing, 's-ana.json'), JSON.stringify({ at: new Date().toISOString(), waitingFor: 'turno de portón', waitingSince: new Date().toISOString(), waitingKind: 'turno' }));
  assert.strictEqual(asSid(m, 's-ana', { queue: false }).taken, true);
  assert.ok(fs.existsSync(path.join(doing, 's-ana.json')));
  HT.release({ home: m.home, pid: process.pid });
  // con el turno prendido a mano y nadie designado, no hay fila: nadie podría dar el «arrancá»
  const manual = toy({ designated: false });
  const ocupa = otherProcess(t);
  slotOf(manual, 0, ocupa);
  assert.strictEqual(asSid(manual, 's-uma', { env: { CLAUDE_CODE_SESSION_ID: 's-uma', TYCON_SUITE_TURN: '1', ...ONE_TURN } }).ok, false);
  assert.ok(!fs.existsSync(waitFile(manual, 's-uma')));
  fs.rmSync(HT.slotFiles(manual.home)[0]);
  assert.strictEqual(asSid(manual, 's-uma', { env: { CLAUDE_CODE_SESSION_ID: 's-uma', TYCON_SUITE_TURN: '1' } }).taken, true);
  HT.release({ home: manual.home, pid: process.pid });
  // con la coordinadora cerrada (el hueco del relevo, T-1348) no hay fila ni «arrancá»: el portón en espera toma el
  // turno libre y publica su lugar
  addSession(m, COORD, 'Coordinadora', deadPid());
  const enElHueco = asSid(m, 's-ana');
  assert.strictEqual(enElHueco.taken, true, enElHueco.message);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.sid), ['s-ana']);
  HT.release({ home: m.home, pid: process.pid });
});

// T-1348 (modelo HeavyTurn.tla, T1): en el hueco del relevo de la coordinadora (la vieja cerrada, la nueva sin designar)
// `take` devolvía ok sin tomar ni publicar lugar. Contraejemplos de TLC: dos corriendo → relevo → arranca una tercera
// (AtMostTwo); una corriendo → relevo → el pase arranca a su lado (NoRunBesidePass).
// 🔴 mutación: volver a pedir la coordinadora viva en `coordinator` deja correr la tercera y no frena el pase.
test('HT-T1348 Relevo_ElTurnoSeSiguePidiendo — en el hueco del relevo no corren más de dos ni una al lado del pase', (t) => {
  const m = toy();
  addSession(m, COORD, 'Coordinadora', deadPid());
  const a = otherProcess(t);
  const b = otherProcess(t);
  slotOf(m, 0, a);
  slotOf(m, 1, b);
  // AtMostTwo: con dos corriendo, la tercera espera, también en el relevo
  const tercera = asSid(m, 's-uma', { readMemory: () => ({ pct: 90 }) });
  assert.strictEqual(tercera.ok, false, 'una tercera en el hueco del relevo');
  assert.match(tercera.message, /Ya corren dos ejecuciones grandes/);
  // sin fila: nadie podría dar el «arrancá»
  assert.ok(!fs.existsSync(waitFile(m, 's-uma')), 'en el relevo nadie anota la fila');
  // NoRunBesidePass, del lado del pase: con una corriendo, el turno del pase (pipeline) frena
  fs.rmSync(HT.slotFiles(m.home)[1]);
  const COORDJS = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const turno = COORDJS.adversarialTurn({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' } });
  assert.ok(turno && turno.waiting_turn, 'el pase espera a la ejecución grande en el relevo');
  assert.match(turno.turn, /relevo/);
  // y del lado de la ejecución: con un pase en vuelo, en el relevo no arranca
  fs.rmSync(HT.slotFiles(m.home)[0]);
  assert.strictEqual(COORDJS.adversarialTurn({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' } }), null, 'sin nada corriendo, el pase sale');
  addSession(m, 's-otra', 'Otra');
  passMarker(m, 's-otra', '9.9', 5);
  const alLado = asSid(m, 's-uma');
  assert.strictEqual(alLado.ok, false, 'una ejecución al lado de un pase en el relevo');
  assert.match(alLado.message, /pase adversarial en vuelo/);
  // el pase ágil (sin proceso) que salió en el relevo publica su lugar: el take de otra sesión lo ve y espera
  fs.rmSync(path.join(stateDir(m.home), 'active', 's-otra.json'));
  assert.strictEqual(asSid(m, 's-uma').taken, true, 'sin pase, la ejecución toma su lugar');
  HT.release({ home: m.home, pid: process.pid });
  HT.relayPassStarted({ home: m.home, sid: 's-otra', what: 'Workflow (pase)' });
  const trasElAgil = asSid(m, 's-uma');
  assert.strictEqual(trasElAgil.ok, false, 'una ejecución al lado del pase ágil del relevo');
  assert.match(trasElAgil.message, /pase adversarial en vuelo/);
  // uno por sesión: cada agente del abanico pisa el mismo lugar, no suma otro
  HT.relayPassStarted({ home: m.home, sid: 's-otra', what: 'Workflow (pase)' });
  assert.deepStrictEqual(fs.readdirSync(path.join(stateDir(m.home), 'coordination', 'passes-running')), ['relay-s-otra.json']);
  // con el archivo de la sesión del pase a medio escribir, en la duda cuenta: no se borra y la ejecución espera
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', 's-otra.json'), '{"pid": ');
  assert.strictEqual(asSid(m, 's-uma').ok, false, 'con la sesión del pase ilegible');
  assert.ok(fs.existsSync(path.join(stateDir(m.home), 'coordination', 'passes-running', 'relay-s-otra.json')), 'el lugar sigue');
  // con la sesión del pase cerrada, deja de contar: la ejecución toma su lugar
  addSession(m, 's-otra', 'Otra', deadPid());
  const trasElCierre = asSid(m, 's-uma');
  assert.strictEqual(trasElCierre.taken, true, trasElCierre.message);
  HT.release({ home: m.home, pid: process.pid });
  // sin designación ninguna (la nube, la CI) sigue sin pedirse
  const libre = toy({ designated: false });
  slotOf(libre, 0, a);
  slotOf(libre, 1, b);
  assert.deepStrictEqual(HT.take({ home: libre.home, arnes: libre.arnes, env: {}, pid: process.pid }), { ok: true, taken: false, message: null });
});

// 🔴 mutación: una reserva como un lugar con proceso vence al instante (el de `reserve` termina enseguida).
test('Turno_ReservaDeLaCoordinadora_FrenaAlPorton (T11) @story-8.274 @ac-13 @ac-14', (t) => {
  const m = toy();
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores 9.9' });
  assert.strictEqual(r.ok, true, r.message);
  const gate = asSid(m, 's-uma');
  assert.strictEqual(gate.ok, false);
  assert.match(gate.message, /reservado .*revisores 9\.9/);
  // también frena el segundo lugar
  assert.strictEqual(said(() => secondAs(m, process.pid, memory(90))).r.ok, false);
  // a los 90 minutos vence (Uma quedó anotada por su 77: fuera de la fila, para que no vaya antes, T-1176)
  sinFila(m, 's-uma');
  assert.strictEqual(asSid(m, 's-bea', { now: Date.now() + 91 * 60000 }).taken, true);
  HT.release({ home: m.home, pid: process.pid });
  // con la sesión que reservó cerrada, a los 10 minutos
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-muerta', session: 'Vieja', what: 'pase 9.8', at: Date.now() - 5 * 60000 }));
  assert.strictEqual(asSid(m, 's-dani').ok, false);
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-muerta', session: 'Vieja', what: 'pase 9.8', at: Date.now() - 11 * 60000 }));
  // (Dani quedó anotada por su 77: la que prueba el vencimiento es otra, sin anotar, con la fila vacía, T-1176)
  sinFila(m, 's-dani');
  assert.strictEqual(asSid(m, 's-eva').taken, true);
  HT.release({ home: m.home, pid: process.pid });
  // release --reserve la suelta; sólo la coordinadora reserva
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, what: 'x' }).ok, false);
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores 9.9' }).ok, true);
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } }), true);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')));
  // con una suite corriendo, la reserva no la pisa: sale 77 y dice quién la tiene
  const other = otherProcess(t);
  sinFila(m, 's-uma');
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'portables' }).taken, true);
  const pisada = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores 9.9' });
  assert.deepStrictEqual([pisada.ok, pisada.code], [false, HT.BUSY_EXIT]);
  assert.match(pisada.message, /Uma \(portables/);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')));
  // por la línea de comandos: reserva y «arrancá» de la coordinadora, y otra sesión no puede
  HT.release({ home: m.home, pid: other });
  const cli = (sid, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), ...a], { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8' });
  installed(m);
  assert.strictEqual(cli(COORD, 'reserve', '--for', 'pase 9.9').status, 0);
  assert.strictEqual(cli(COORD, 'release', '--reserve').status, 0);
  assert.strictEqual(cli(COORD, 'grant', '--to', 's-uma').status, 0);
  assert.strictEqual(cli('s-uma', 'grant', '--to', 's-uma').status, 2);
});

// 🔴 mutación: guardar la reserva sin la sesión que lanza lo reservado (agile-pass-turn.js no la reconoce), o aceptar una
// sesión que no está viva.
test('Turno_ReservaConSesion_DiceDeQuienEs (fila 126 a)', () => {
  const m = toy();
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'el pase de Uma', to: 's-uma' });
  assert.strictEqual(r.ok, true, r.message);
  assert.match(r.message, /turno reservado para «el pase de Uma» de Uma/);
  const guardada = JSON.parse(fs.readFileSync(coordFile(m, 'suite-reserve.json'), 'utf8'));
  assert.deepStrictEqual([guardada.sid, guardada.to, guardada.toSession], [COORD, 's-uma', 'Uma']);
  assert.strictEqual(HT.reserveInForce({ home: m.home }).to, 's-uma');
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } }), true);
  // una sesión que no está viva no recibe la reserva, y no queda nada reservado
  const nadie = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'x', to: 'nadie-vivo' });
  assert.deepStrictEqual([nadie.ok, nadie.code], [false, 2]);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')));
  // sin --to, como siempre: sin sesión
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores' }).ok, true);
  assert.strictEqual(HT.reserveInForce({ home: m.home }).to, undefined);
  // por la línea de comandos
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } });
  installed(m);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'reserve', '--for', 'pase', '--to', 's-uma'],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: COORD }, encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.strictEqual(JSON.parse(fs.readFileSync(coordFile(m, 'suite-reserve.json'), 'utf8')).to, 's-uma');
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } });
  // `--to` sin su sesión, al final o seguido de otra opción, falla y no reserva: no es una reserva sin sesión
  for (const args of [['--for', 'pase', '--to'], ['--to', '--for', 'pase']]) {
    const sin = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'reserve', ...args],
      { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: COORD }, encoding: 'utf8' });
    assert.strictEqual(sin.status, 2, `${args.join(' ')}: ${sin.stdout}${sin.stderr}`);
    assert.match(sin.stderr, /falta --to <sesión>/);
    assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')), args.join(' '));
  }
});

// 🔴 mutación: la reserva con --to que frena a la sesión que nombra (le contestaba «esperá que lo suelte» y había que
// soltarla y dar el «arrancá»), que deja pasar a otra, o que a la nombrada que ya esperaba le pide además el «arrancá».
test('Turno_ReservaConSesion_LaTomaLaNombrada (fila 130)', () => {
  const m = toy();
  // Uma quedó anotada en la fila por un «esperá» anterior
  fs.mkdirSync(path.dirname(waitFile(m, 's-uma')), { recursive: true });
  fs.writeFileSync(waitFile(m, 's-uma'), JSON.stringify({ sid: 's-uma', what: 'su portón', at: Date.now() - 60000 }));
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'el pase de Uma', to: 's-uma' }).ok, true);
  const bea = asSid(m, 's-bea');
  assert.strictEqual(bea.ok, false, 'otra sesión espera');
  assert.match(bea.message, /reservado .*«el pase de Uma»/);
  sinFila(m, 's-bea');
  const uma = asSid(m, 's-uma');
  assert.strictEqual(uma.taken, true, uma.message);
  assert.ok(!fs.existsSync(waitFile(m, 's-uma')), 'sale de la fila');
  HT.release({ home: m.home, pid: process.pid });
  // un «arrancá» vigente para otra sesión no le quita a Uma lo que le reservaron (dado antes de la reserva: con ella
  // vigente, `grant` ya no lo da)
  addSession(m, 's-bea', 'Bea');
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-bea', by: COORD, at: Date.now() }));
  assert.strictEqual(HT.grantInForce({ home: m.home }).to, 's-bea');
  const conArranca = asSid(m, 's-uma');
  assert.strictEqual(conArranca.taken, true, conArranca.message);
  HT.release({ home: m.home, pid: process.pid });
  // una reserva sin --to no es de nadie: la sesión espera
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } }), true);
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores' }).ok, true);
  const sinTo = asSid(m, 's-uma');
  assert.strictEqual(sinTo.ok, false);
  assert.match(sinTo.message, /reservado .*«revisores»/);
});

// 🔴 mutación: `take` sin --process que ata el turno a la consola del comando (el proceso padre, que termina enseguida):
// salía 0, el lugar se soltaba solo y holder decía «nadie». Lo mismo con `release` sin --process.
test('Turno_TakeSinProcess_FallaYLoDice (fila 131)', () => {
  const m = toy();
  installed(m);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'take', '--what', 'una suite grande'],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: 's-uma' }, encoding: 'utf8' });
  assert.strictEqual(cli.status, 2, cli.stderr);
  assert.match(cli.stderr, /falta --process <pid>, el proceso que corre lo pesado \(en un guion, --process \$\$\)/);
  assert.strictEqual(HT.holder({ home: m.home }), null, 'no tomó nada');
  // con --process, como siempre
  const con = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'take', '--what', 'una suite grande', '--process', String(process.pid)],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: 's-uma' }, encoding: 'utf8' });
  assert.strictEqual(con.status, 0, con.stderr);
  assert.strictEqual(Number(HT.holder({ home: m.home }).pid), process.pid);
  // `release` sin --process tampoco: soltaba el lugar de la consola (ninguno), salía 0 y el turno seguía tomado
  const suelta = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'release'],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: 's-uma' }, encoding: 'utf8' });
  assert.strictEqual(suelta.status, 2, suelta.stderr);
  assert.match(suelta.stderr, /release: falta --process <pid>, el proceso que tomó el turno/);
  assert.strictEqual(Number(HT.holder({ home: m.home }).pid), process.pid, 'el turno sigue de quien lo tomó');
  HT.release({ home: m.home, pid: process.pid });
});

// T-447: una sesión que recibió un 77 y abandonó (no va a correr) quedaba en la fila hasta vencer a las tres horas:
// `release --process` no tocaba su espera, y `dropWait` no estaba en la línea de comandos.
// 🔴 mutación: `release` sin borrar la espera de su sesión, o `drop-wait` sin existir, la dejan en la fila.
test('Turno_ReleaseYDropWait_SacanLaEsperaDeLaFila (T-447)', (t) => {
  const m = toy();
  installed(m);
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const other = otherProcess(t);
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'portables' }).taken, true);
  assert.strictEqual(asSid(m, 's-ana').ok, false);
  assert.strictEqual(asSid(m, 's-bea').ok, false);
  assert.ok(fs.existsSync(waitFile(m, 's-ana')) && fs.existsSync(waitFile(m, 's-bea')), 'las dos quedaron en la fila');
  const cli = (sid, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), ...a],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8' });
  // `release --process` de Ana saca su espera; la de Bea no se toca, y el turno de otro tampoco
  const suelta = cli('s-ana', 'release', '--process', String(process.pid));
  assert.strictEqual(suelta.status, 0, suelta.stderr);
  assert.ok(!fs.existsSync(waitFile(m, 's-ana')), 'release saca la espera de su sesión');
  assert.ok(fs.existsSync(waitFile(m, 's-bea')), 'la de otra sesión queda');
  assert.strictEqual(Number(HT.holder({ home: m.home }).pid), other, 'el turno de otro proceso sigue tomado');
  // `drop-wait` saca la propia
  const propia = cli('s-bea', 'drop-wait');
  assert.strictEqual(propia.status, 0, propia.stderr);
  assert.match(propia.stdout, /espera de Bea borrada/);
  assert.ok(!fs.existsSync(waitFile(m, 's-bea')));
  assert.match(cli('s-bea', 'drop-wait').stdout, /Bea no estaba en la fila/);
  // la de otra sesión, sólo la coordinadora
  assert.strictEqual(asSid(m, 's-ana').ok, false);
  const ajena = cli('s-bea', 'drop-wait', '--session', 's-ana');
  assert.strictEqual(ajena.status, 2);
  assert.match(ajena.stderr, /sólo la coordinadora saca de la fila a otra sesión/);
  assert.ok(fs.existsSync(waitFile(m, 's-ana')));
  const coord = cli(COORD, 'drop-wait', '--session', 'Ana');
  assert.strictEqual(coord.status, 0, coord.stderr);
  assert.ok(!fs.existsSync(waitFile(m, 's-ana')), 'la coordinadora la saca, también por nombre');
  // sin sesión ni --session no hay a quién sacar
  assert.strictEqual(cli('', 'drop-wait').status, 2);
  HT.release({ home: m.home, pid: other });
});

// ── La reserva que vence y el turno que se da solo (@T-580) ──────────────────────────────────────────────────────────

// 🔴 mutación: tratar la reserva vencida como si no existiera (nadie se entera de que venció), o leer `null` un archivo
// escrito en Windows con la marca de orden de bytes.
test('HT-T580a LastReserve_VigenteVencidaPorTiempoOPorSesion_YLeeArchivosDeWindows @T-580', () => {
  const m = toy();
  const at = Date.now();
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase 9.9', to: 's-uma', now: at }).ok, true);
  const vigente = HT.lastReserve({ home: m.home, now: at + 60000 });
  assert.deepStrictEqual([vigente.inForce, vigente.vencio, vigente.venceAt, vigente.to], [true, null, at + HT.RESERVE_MS, 's-uma']);
  // a los 90 minutos vence por tiempo y queda escrita: nadie la soltó
  const vencida = HT.lastReserve({ home: m.home, now: at + HT.RESERVE_MS + 1000 });
  assert.deepStrictEqual([vencida.inForce, vencida.vencio], [false, 'tiempo']);
  assert.ok(fs.existsSync(coordFile(m, 'suite-reserve.json')));
  // con la sesión que reservó cerrada, vence a los 10 minutos
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-muerta', session: 'Vieja', what: 'x', at: Date.now() - 11 * 60000 }));
  assert.strictEqual(HT.lastReserve({ home: m.home }).vencio, 'sesion');
  // sin reserva, null
  fs.rmSync(coordFile(m, 'suite-reserve.json'));
  assert.strictEqual(HT.lastReserve({ home: m.home }), null);
  // un archivo con la marca de orden de bytes y renglones CRLF (PowerShell, un editor de Windows) se lee igual
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), `\uFEFF{\r\n  "sid": "${COORD}",\r\n  "what": "pase 9.9",\r\n  "to": "s-uma",\r\n  "at": ${Date.now()}\r\n}\r\n`);
  assert.deepStrictEqual([HT.lastReserve({ home: m.home }).inForce, HT.reserveInForce({ home: m.home }).to], [true, 's-uma']);
  fs.mkdirSync(path.dirname(waitFile(m, 's-ana')), { recursive: true });
  fs.writeFileSync(waitFile(m, 's-ana'), `\uFEFF{"sid":"s-ana","what":"pase adversarial","at":${Date.now()}}\r\n`);
  assert.strictEqual(HT.readWait(m.home, 's-ana').what, 'pase adversarial');
  // una sesión con barras de Windows en el id no sale de la carpeta de la fila, y el «:», que Windows no deja en un
  // nombre, va como «_»
  HT.noteWait(m.home, 'C:\\Users\\dev\\ses', 'portón', Date.now());
  assert.ok(fs.existsSync(path.join(path.dirname(waitFile(m, 'x')), 'C__Users_dev_ses.json')));
  assert.strictEqual(HT.readWait(m.home, 'C:\\Users\\dev\\ses').sid, 'C:\\Users\\dev\\ses');
  // donde el «:» sí entra en un nombre (Mac y Linux), la espera anotada antes con el nombre viejo se sigue leyendo y sacando
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(path.dirname(waitFile(m, 'x')), 'C:_Users_dev_vieja.json'), JSON.stringify({ sid: 'C:\\Users\\dev\\vieja', what: 'portón', at: Date.now() }));
    assert.strictEqual(HT.readWait(m.home, 'C:\\Users\\dev\\vieja').what, 'portón', 'la espera con el nombre viejo se lee');
    HT.noteWait(m.home, 'C:\\Users\\dev\\vieja', 'otra cosa', Date.now());
    assert.ok(!fs.existsSync(path.join(path.dirname(waitFile(m, 'x')), 'C__Users_dev_vieja.json')), 'no se anota dos veces');
    assert.strictEqual(HT.dropWait(m.home, 'C:\\Users\\dev\\vieja'), true, 'la espera con el nombre viejo se saca');
    assert.strictEqual(HT.readWait(m.home, 'C:\\Users\\dev\\vieja'), null);
  }
});

// 🔴 mutación: darle el «arrancá» a quien espera un pase (vence a los 10 minutos con el pase corriendo), dejar a la sesión
// en la fila después de reservarle el turno, o no dejar que la sesión para la que es suelte su reserva.
test('HT-T580b GiveTurn_PaseConReserva_PortonConArranca_SoloLaCoordinadora @T-580', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const coord = { CLAUDE_CODE_SESSION_ID: COORD };
  HT.noteWait(m.home, 's-ana', 'pase adversarial (Workflow)', Date.now());
  const pase = HT.giveTurn({ home: m.home, arnes: m.arnes, env: coord, to: 's-ana', what: 'pase adversarial (Workflow)' });
  assert.deepStrictEqual([pase.ok, pase.como], [true, 'reserva'], pase.message);
  assert.deepStrictEqual([HT.reserveInForce({ home: m.home }).to, HT.grantInForce({ home: m.home })], ['s-ana', null]);
  assert.ok(!fs.existsSync(waitFile(m, 's-ana')), 'con la reserva, sale de la fila');
  // la suelta la sesión para la que es; otra, no
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-bea' } }), false);
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-ana' } }), true);
  // un portón recibe el «arrancá»
  const porton = HT.giveTurn({ home: m.home, arnes: m.arnes, env: coord, to: 's-bea', what: '120 suites de repo' });
  assert.deepStrictEqual([porton.ok, porton.como, HT.grantInForce({ home: m.home }).to], [true, 'arranca', 's-bea']);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')));
  // sólo la coordinadora da el turno
  const otra = HT.giveTurn({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-bea' }, to: 's-ana', what: 'pase' });
  assert.deepStrictEqual([otra.ok, otra.code], [false, 2]);
});

// ── La reserva viva se ve y no se pisa sin decirlo (T-693) ───────────────────────────────────────────────────────────

// 🔴 mutación: `holders` que dice «nadie» con una reserva vigente (el 8/12 la coordinadora le creyó y pisó la reserva de
// otra sesión), `reserve` que reemplaza callada la reserva de otra sesión, o `--replace` que no dice a quién le quitó el
// turno.
test('HT-T693 Holders_MuestraLaReserva_Y_ReserveNoPisaUnaAjenaSinReplace @T-693', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  installed(m);
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), ...a],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: COORD }, encoding: 'utf8', windowsHide: true });
  const coord = { CLAUDE_CODE_SESSION_ID: COORD };
  const saved = () => JSON.parse(fs.readFileSync(coordFile(m, 'suite-reserve.json'), 'utf8'));
  assert.strictEqual(cli('holders').stdout.trim(), 'nadie');
  // la reserva para el pase de Uma: holders la muestra, de quién es, para qué y hasta cuándo
  assert.strictEqual(cli('reserve', '--for', 'pase T-645', '--to', 's-uma').status, 0);
  const seen = cli('holders').stdout;
  assert.doesNotMatch(seen, /nadie/);
  assert.match(seen, /reservado para «pase T-645» de Uma \(la puso Coordinadora, desde las \d\d:\d\d; vale hasta las \d\d:\d\d o hasta release --reserve\)/);
  const hm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  assert.match(seen, new RegExp(`desde las ${hm(saved().at)}; vale hasta las ${hm(saved().at + HT.RESERVE_MS)} `), 'el plazo es el de reserveInForce');
  assert.deepStrictEqual(JSON.parse(cli('holders', '--json').stdout), [], 'el --json sigue siendo la lista de ejecuciones');
  // reservar para otra sesión no la pisa: dice de quién es y cómo reemplazarla a conciencia
  const pisa = HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-649', to: 's-ana' });
  assert.deepStrictEqual([pisa.ok, pisa.code], [false, HT.BUSY_EXIT]);
  assert.match(pisa.message, /«pase T-645» de Uma/);
  assert.match(pisa.message, /--replace/);
  assert.strictEqual(saved().to, 's-uma');
  // tampoco una reserva sin sesión encima de la de Uma
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'revisores' }).ok, false);
  assert.strictEqual(saved().to, 's-uma');
  // para la misma sesión es renovarla, como siempre
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-645, vuelta 4', to: 's-uma' }).ok, true);
  assert.strictEqual(saved().what, 'pase T-645, vuelta 4');
  // el reemplazo pedido a conciencia sale bien y dice a quién avisarle
  const repl = HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-649', to: 's-ana', replace: true });
  assert.strictEqual(repl.ok, true, repl.message);
  assert.match(repl.message, /reemplaza la de «pase T-645, vuelta 4» de Uma: avisale que ya no tiene el turno/);
  assert.strictEqual(saved().to, 's-ana');
  // el turno libre que da owner-wait tampoco pisa una reserva viva
  assert.strictEqual(HT.giveTurn({ home: m.home, arnes: m.arnes, env: coord, to: 's-uma', what: 'pase adversarial' }).ok, false);
  assert.strictEqual(saved().to, 's-ana');
  // por la línea de comandos: 77 y de quién es; con --replace, sale
  const sin = cli('reserve', '--for', 'pase T-645', '--to', 's-uma');
  assert.strictEqual(sin.status, HT.BUSY_EXIT, sin.stdout + sin.stderr);
  assert.match(sin.stderr, /«pase T-649» de Ana/);
  const con = cli('reserve', '--for', 'pase T-645', '--to', 's-uma', '--replace');
  assert.strictEqual(con.status, 0, con.stderr);
  assert.match(con.stdout, /de Ana: avisale/);
  // vencida sin soltar tampoco se pisa callada: lo reservado puede seguir corriendo
  const later = saved().at + HT.RESERVE_MS + 1000;
  const vencida = HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-649', to: 's-ana', now: later });
  assert.deepStrictEqual([vencida.ok, vencida.code], [false, HT.BUSY_EXIT]);
  assert.match(vencida.message, /«pase T-645» de Uma .*vencida a las \d\d:\d\d sin soltarse.*Preguntale a Uma si terminó/);
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-649', to: 's-ana', now: later, replace: true }).ok, true);
  // la propia de la coordinadora, sin --to, la cambia ella sin --replace, y lo dice
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coord }), true);
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'revisores' }).ok, true);
  const deRevisores = HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-645', to: 's-uma' });
  assert.strictEqual(deRevisores.ok, true, deRevisores.message);
  assert.match(deRevisores.message, /reemplaza tu reserva para «revisores»/);
  // con la sesión de la reserva cerrada no hay a quién avisarle: se reemplaza y lo dice
  addSession(m, 's-uma', 'Uma', deadPid());
  const cerrada = HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase T-649', to: 's-ana' });
  assert.strictEqual(cerrada.ok, true, cerrada.message);
  assert.match(cerrada.message, /reemplaza la de «pase T-645» de Uma, cuya sesión ya se cerró/);
  // holders muestra también la vencida sin soltar
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ ...saved(), at: saved().at - HT.RESERVE_MS - 60000 }));
  assert.match(cli('holders').stdout, /reserva para «pase T-649» de Ana .*vencida a las \d\d:\d\d sin soltarse/);
});

// ── La prioridad de un modo de trabajo ─────────────────────────────────────────────────────────────────
// La ficha de la sesión con prioridad la escribe `record` prendido, con el click anotado como lo anota el gancho.
const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const APPROVAL_HOOK = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
/** `sid` eligió Urgencia para su cambio hace `minutesAgo` minutos: un repo en su rama y el registro con su ficha. */
function withPriority(m, sid, minutesAgo) {
  const at = Date.now() - minutesAgo * 60000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-prio-'));
  for (const a of [['init', '-q', '-b', 'main'], ['checkout', '-q', '-b', `wt/${sid}`], ['remote', 'add', 'origin', `https://github.com/acme/${sid}.git`]]) {
    assert.strictEqual(spawnSync('git', a, { cwd: dir }).status, 0);
  }
  const o = { live: true, presencia: null, casa: m.home, tree: fs.mkdtempSync(path.join(os.tmpdir(), 'ht-tree-')), sesion: sid, cambio: `wt/${sid}`, ahora: at };
  const pregunta = WMC.askFor(o).pregunta;
  for (const r of APPROVAL_HOOK.registrosDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sid, tool_use_id: `t-${sid}`, tool_response: { answers: { [pregunta]: 'Urgencia' } } }, { ahora: at - 60000 })) OA.anotar(m.home, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  const r = WMC.record({ ...o, repo: dir });
  assert.strictEqual(r.ok, true, r.motivo);
}
/** `sid` espera su pase adversarial: quieta, con el pase pedido y sin lanzar. */
function owesPass(m, sid, name) {
  fs.writeFileSync(path.join(m.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: Date.now(), cwd: m.root }));
  fs.mkdirSync(path.join(stateDir(m.home), 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir(m.home), 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: '9.99', stepsPending: ['adversarial-pass'], adversarialGate: { run: true }, lastTouch: new Date().toISOString() }));
}

test('T13 HeavyTurn_Grant_PrioridadPrimero @story-9.12 @ac-13 @ac-17: con una sesión con prioridad en la fila, el «arrancá» va primero para ella', () => {
  const m = toy();
  addSession(m, 's-pri', 'Pri');
  addSession(m, 's-pri2', 'PriNueva');
  HT.noteWait(m.home, 's-uma', 'suite completa', Date.now() - 30 * 60000);
  HT.noteWait(m.home, 's-pri', 'suite completa', Date.now() - 5 * 60000);
  HT.noteWait(m.home, 's-pri2', 'suite completa', Date.now() - 4 * 60000);
  withPriority(m, 's-pri', 40);
  withPriority(m, 's-pri2', 20);
  const otra = grantAs(m, COORD, 's-uma');
  assert.strictEqual(otra.code, 2, otra.message);
  assert.match(otra.message, /^en la fila hay una sesión con prioridad: Pri \(modo Urgencia, desde \d\d:\d\d\): el «arrancá» va primero para ella/);
  assert.strictEqual(grantAs(m, COORD, 's-pri2').code, 2, 'la de prioridad más nueva tampoco (criterio 17)');
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')) || JSON.parse(fs.readFileSync(coordFile(m, 'suite-grant.json'), 'utf8')).to !== 's-uma');
  const ella = grantAs(m, COORD, 's-pri');
  assert.strictEqual(ella.code, 0, ella.message);
  assert.match(ella.message, /«arrancá» para Pri/);
  // por la consola: el mismo freno (el módulo cargado entero aunque coordination.js lo pida de vuelta)
  const m2 = toy();
  installed(m2);
  addSession(m2, 's-pri', 'Pri');
  HT.noteWait(m2.home, 's-uma', 'suite completa', Date.now() - 30 * 60000);
  HT.noteWait(m2.home, 's-pri', 'suite completa', Date.now() - 5 * 60000);
  withPriority(m2, 's-pri', 40);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'grant', '--to', 's-uma'], { env: { ...machineEnv(m2), CLAUDE_CODE_SESSION_ID: COORD }, encoding: 'utf8' });
  assert.strictEqual(cli.status, 2, `${cli.stdout}${cli.stderr}`);
  assert.match(cli.stderr, /sesión con prioridad: Pri/);
  // sin fichas, como hoy
  const m3 = toy();
  HT.noteWait(m3.home, 's-uma', 'suite completa', Date.now() - 30 * 60000);
  assert.strictEqual(grantAs(m3, COORD, 's-uma').code, 0);
});

test('T14 HeavyTurn_Reserve_PrioridadPrimero @story-9.12 @ac-14: con una sesión con prioridad esperando su pase, la reserva es para ella', () => {
  const m = toy();
  owesPass(m, 's-pri', 'Pri');
  withPriority(m, 's-pri', 40);
  const reserve = (to) => HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase adversarial', ...(to ? { to } : {}) });
  const sinTo = reserve();
  assert.strictEqual(sinTo.code, 2, sinTo.message);
  assert.match(sinTo.message, /el turno es para Pri/);
  assert.strictEqual(reserve('s-uma').code, 2);
  const ella = reserve('s-pri');
  assert.strictEqual(ella.code, 0, ella.message);
  // por la consola
  const m2 = toy();
  installed(m2);
  owesPass(m2, 's-pri', 'Pri');
  withPriority(m2, 's-pri', 40);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), 'reserve', '--for', 'revisores'], { env: { ...machineEnv(m2), CLAUDE_CODE_SESSION_ID: COORD }, encoding: 'utf8' });
  assert.strictEqual(cli.status, 2, `${cli.stdout}${cli.stderr}`);
  assert.match(cli.stderr, /el turno es para Pri/);
  // 🔴 mutación: proponer la reserva con el motivo de quien llama («revisores») o un «arrancá» para la que espera su pase
  assert.match(cli.stderr, /reserve --for "pase adversarial" --to s-pri/);
  const g = HT.grant({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, to: 's-uma' });
  assert.strictEqual(g.code, 2, g.message);
  assert.match(g.message, /el turno va primero para su pase \(heavy-turn\.js reserve --for "pase adversarial" --to s-pri\)/);
});

// 🔴 Falla con: con un pase adversarial en vuelo, `grant` daba el «arrancá» («el turno libre es suyo»), y la sesión no lo
// podía tomar porque el pase frena toda tarea pesada: la coordinadora y la sesión daban vueltas (T-789)
test('HT-T789 Grant_PassInFlight_NoArranca (T-789) — con un pase en vuelo no se da el «arrancá»: dice de quién es el pase', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '9.8', 5);
  const g = grantAs(m, COORD, 's-uma');
  assert.strictEqual(g.ok, false, g.message);
  assert.strictEqual(g.code, 2, g.message);
  assert.match(g.message, /pase adversarial de la 9\.8/);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')), 'no escribió un «arrancá» que no se puede tomar');
  // con el resultado del pase anotado, el «arrancá» se da como siempre
  passMarker(m, 's-ana', '9.8', 30, { adversarialPasses: [result(2, 'listo')], deepReviewDone: true });
  assert.strictEqual(grantAs(m, COORD, 's-uma').ok, true);
  // un pase de más de tres horas con su sesión viva (T-1351), o de una sesión cerrada, no frena take: tampoco el «arrancá»
  const viejo = toy();
  addSession(viejo, 's-ana', 'Ana');
  passMarker(viejo, 's-ana', '9.8', 181);
  assert.strictEqual(grantAs(viejo, COORD, 's-uma').ok, true, 'un pase de más de tres horas');
  const cerrada = toy();
  passMarker(cerrada, 's-cerrada', '9.8', 5);
  assert.strictEqual(grantAs(cerrada, COORD, 's-uma').ok, true, 'el pase de una sesión cerrada');
});

// ── La reserva manda: ni «arrancá» encima, ni el relevo la vence, ni un portón grande al lado (T-789, T-854, T-853) ──

// 🔴 Falla con: con el turno reservado para el pase de otra sesión, `grant` daba el «arrancá» («el turno libre es suyo»), y
// la sesión no lo podía tomar porque `take` frena con la reserva ajena (T-789).
test('HT-T789b Grant_ReservaAjenaVigente_NoArranca (T-789) — con el turno reservado para otra sesión no se da el «arrancá»; para la dueña de la reserva, sí', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  const coord = { CLAUDE_CODE_SESSION_ID: COORD };
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: coord, what: 'pase adversarial', to: 's-ana' }).ok, true);
  // sin memoria para un segundo lugar (con ella, la reserva de un pase que no arrancó lo deja: T-1217)
  const g = grantAs(m, COORD, 's-uma', { readMemory: () => ({ pct: 10, why: null }) });
  assert.deepStrictEqual([g.ok, g.code], [false, 2], g.message);
  assert.match(g.message, /reservado para «pase adversarial» de Ana/);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')), 'no escribió un «arrancá» que no se puede tomar');
  // a la dueña de la reserva no le hace falta, pero no se le niega
  assert.strictEqual(grantAs(m, COORD, 's-ana').ok, true);
  fs.rmSync(coordFile(m, 'suite-grant.json'), { force: true });
  // suelta la reserva, el «arrancá» se da como siempre
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coord }), true);
  assert.strictEqual(grantAs(m, COORD, 's-uma').ok, true);
});

// 🔴 Falla con: la coordinadora saliente reservó el turno para el pase de Moreno y se cerró; la reserva vencía a los 10
// minutos «por sesión cerrada» con el pase de Moreno en marcha, y el turno quedaba libre para otra (T-854).
test('HT-T854 Reserva_SobreviveAlRelevoDeLaCoordinadora (T-854) — la reserva con --to vive mientras viva su sesión, aunque se cierre la que la puso', () => {
  const m = toy();
  addSession(m, 's-mor', 'Moreno');
  // la puso la coordinadora de antes (su sesión ya no tiene archivo: cerrada) hace 20 minutos
  const at = Date.now() - 20 * 60000;
  fs.mkdirSync(path.dirname(coordFile(m, 'suite-reserve.json')), { recursive: true });
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-vieja', session: 'Coordinadora vieja', what: 'pase T-845', at, to: 's-mor', toSession: 'Moreno' }));
  const r = HT.reserveInForce({ home: m.home });
  assert.ok(r, 'la reserva sigue vigente');
  assert.strictEqual(r.to, 's-mor');
  assert.deepStrictEqual([HT.lastReserve({ home: m.home }).inForce, HT.lastReserve({ home: m.home }).vencio], [true, null]);
  // sigue frenando a las demás, nombrada por su dueña, y la toma Moreno
  const otra = takeAs(m, 's-uma');
  assert.strictEqual(otra.ok, false);
  assert.match(otra.message, /reservado para «pase T-845» de Moreno/);
  const moreno = takeAs(m, 's-mor');
  assert.strictEqual(moreno.taken, true, moreno.message);
  HT.release({ home: m.home, pid: process.pid });
  // vale lo de siempre: a los 90 minutos vence por tiempo
  assert.strictEqual(HT.lastReserve({ home: m.home, now: at + HT.RESERVE_MS + 1000 }).vencio, 'tiempo');
  // la coordinadora nueva la puede soltar
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } }), true);
  // con las dos sesiones cerradas, vence a los 10 minutos como antes, y dice que se cerró su sesión
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-vieja', session: 'Coordinadora vieja', what: 'pase T-845', at, to: 's-cerrada', toSession: 'Cerrada' }));
  const vencida = HT.lastReserve({ home: m.home });
  assert.deepStrictEqual([vencida.inForce, vencida.vencio], [false, 'sesion']);
  assert.match(HT.describeReserve(m.home, vencida), /vencida porque se cerró su sesión sin soltarse/);
  // sin --to es de quien la puso: con ella cerrada vence a los 10 minutos, aunque haya otra coordinadora designada y viva
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: 's-vieja', session: 'Coordinadora vieja', what: 'revisores', at }));
  assert.strictEqual(HT.reserveInForce({ home: m.home }), null);
  assert.strictEqual(HT.lastReserve({ home: m.home }).vencio, 'sesion');
});

// 🔴 Falla con: con el turno reservado para el pase de Moreno (y su pase todavía sin anotar), un portón acotado de 84 suites
// corrió al lado y llevó la carga de la máquina a 42: el pase se cortó (T-853).
test('HT-T853 BesideReserve_PortonGrandeEspera_ChicoCorre (T-853) — con el turno reservado para otra sesión, un portón de más de 40 suites espera; uno chico corre', (t) => {
  const m = toy();
  addSession(m, 's-mor', 'Moreno');
  assert.strictEqual(HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase T-845', to: 's-mor' }).ok, true);
  const grande = besideAs(m, 84, memory(90));
  assert.strictEqual(grande.ok, false, 'el de 84 suites espera');
  assert.match(grande.message, /reservado para «pase T-845» de Moreno/);
  assert.match(grande.message, /84 suites/);
  assert.match(grande.message, /40 suites o menos/);
  const chico = besideAs(m, 40, memory(90));
  assert.strictEqual(chico.ok, true, chico.message);
  assert.ok(chico.reserve, 'dice que corre al lado de una reserva: se vuelve a mirar después de anotarse');
  // con poca memoria libre, el chico también espera
  assert.strictEqual(besideAs(m, 10, memory(20)).ok, false);
  // al lado de lo reservado va un solo portón: con otro ya anotado, el segundo espera y dice cuál
  const otroPid = otherProcess(t);
  gateOf(m, otroPid, { suites: 12 });
  const segundo = besideAs(m, 10, memory(90));
  assert.strictEqual(segundo.ok, false);
  assert.match(segundo.message, /ya corre otro portón: Ana \(12 suites/);
  fs.rmSync(path.join(stateDir(m.home), 'coordination', 'gates', `${otroPid}.json`));
  // la coordinadora que la puso para Moreno no es la dueña: su portón grande espera igual
  const coord = HT.besidePass({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, pid: process.pid, suites: 84, readMemory: memory(90) });
  assert.strictEqual(coord.ok, false, 'el portón grande de la coordinadora que reservó para otra');
  // la dueña de la reserva corre lo suyo sin tope
  assert.strictEqual(HT.besidePass({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-mor' }, pid: process.pid, suites: 84, readMemory: memory(90) }).ok, true);
  // con un pase en vuelo además de la reserva, manda el pase: el mensaje habla de él
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 5);
  const ambos = besideAs(m, 84, memory(90));
  assert.strictEqual(ambos.ok, false);
  assert.match(ambos.message, /pase adversarial de la 7\.7/);
  assert.strictEqual(ambos.reserve, null);
  fs.rmSync(path.join(stateDir(m.home), 'active', 's-ana.json'));
  // sin reserva, como siempre
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } }), true);
  assert.strictEqual(besideAs(m, 84, memory(90)).ok, true);
});

// 🔴 Falla con: correr pruebas en un repo suspendido que todavía pide el turno pesado (T-1295), un pase que lo sigue
// pidiendo o que lanza con la memoria debajo del piso (T-1304), o una casa de prueba que lee la suspensión del perfil instalado.
test('HT-T1295 SuiteTurn_Suspended_RunsWithoutTurn — con el modo suspendido en el repo, las pruebas corren sin turno; un pase, no', (t) => {
  const m = toy();
  const other = otherProcess(t);
  const a = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, pid: other, what: 'suites portables' });
  assert.deepStrictEqual([a.ok, a.taken], [true, true]);
  const suspendida = () => ({ hasta: '2026-12-22' });
  const b = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'suites.json', suspended: suspendida });
  assert.deepStrictEqual([b.ok, b.taken, b.suspended], [true, false, '2026-12-22']);
  // el turno de la otra sigue siendo suyo: la suspensión no lo pisa
  assert.strictEqual(HT.holder({ home: m.home }).pid, other);
  // un pase tampoco pide turno (T-1304): sólo espera con la memoria libre debajo del piso del pase
  const p = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'pase adversarial', suspended: suspendida, readMemory: memory(80) });
  assert.deepStrictEqual([p.ok, p.taken, p.suspended], [true, false, '2026-12-22']);
  const pb = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'pase adversarial', suspended: suspendida, readMemory: memory(10) });
  assert.strictEqual(pb.ok, false);
  assert.match(pb.message, /memoria libre está en 10 %/);
  assert.strictEqual(HT.suspendedPass({ home: m.home, arnes: m.arnes, suspended: () => null }), null, 'sin suspensión, nada');
  assert.strictEqual(HT.suspendedPass({ home: m.home, arnes: m.arnes, suspended: suspendida, readMemory: () => ({ pct: null }) }).ok, true, 'sin poder medir, lanza');
  // sin suspensión inyectada, un pase frena como siempre
  assert.strictEqual(HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'pase adversarial' }).ok, false);
  // el portón al lado de lo que haya, también sin turno
  assert.strictEqual(HT.besidePass({ home: m.home, arnes: m.arnes, env: {}, suites: 500, suspended: suspendida }).ok, true);
  // sin suspensión inyectada, la casa de prueba no lee la del perfil instalado: frena como siempre
  const c = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 'otra', ...ONE_TURN }, pid: process.pid, what: 'suites.json' });
  assert.strictEqual(c.ok, false);
  assert.ok(!fs.existsSync(path.join(stateDir(m.home), 'suspension')), 'la casa de prueba no anota nada');
});

// T-1349 (modelo HeavyTurn.tla, T2, PassGetsTurn): la reserva del pase sale sólo con el turno libre del todo. Si `grant`
// no mira el orden de la fila, dos portones que llegaron después del pase y se turnan el «arrancá» lo dejan esperando
// para siempre. Con el «arrancá» sólo para la primera de la fila, el pase siempre llega.
// 🔴 mutación: sin mirar en `grant` las que van antes (coordination.js `turnAhead`), el «arrancá» a quien llegó después del pase sale.
test('HT-T1349 Grant_PaseEnLaFila_VaPrimero — con la primera de la fila esperando un pase, el «arrancá» a quien llegó después se niega salvo --replace', () => {
  const m = toy();
  addSession(m, 's-pase', 'Pase');
  addSession(m, 's-ana', 'Ana');
  const now = Date.now();
  const coord = { CLAUDE_CODE_SESSION_ID: COORD };
  HT.noteWait(m.home, 's-pase', 'pase adversarial de la 9.9', now - 10 * 60000);
  HT.noteWait(m.home, 's-uma', '120 suites de repo', now - 5 * 60000);
  const negado = grantAs(m, COORD, 's-uma', { priorityHead: null });
  assert.strictEqual(negado.ok, false, 'el «arrancá» a quien llegó después del pase');
  assert.strictEqual(negado.code, 2);
  assert.match(negado.message, /primero espera Pase su pase/);
  assert.match(negado.message, /--replace/);
  assert.ok(!fs.existsSync(coordFile(m, 'suite-grant.json')), 'no se escribió el «arrancá»');
  // el turno de sesión tampoco se le adelanta
  assert.strictEqual(grantAs(m, COORD, 's-uma', { priorityHead: null, wide: true }).ok, false);
  // pasarla es explícito
  const pisado = grantAs(m, COORD, 's-uma', { priorityHead: null, replace: true });
  assert.strictEqual(pisado.ok, true, pisado.message);
  HT.releaseGrant({ home: m.home, arnes: m.arnes, env: coord, to: 's-uma' });
  // quien llegó antes que el pase va en orden
  HT.noteWait(m.home, 's-ana', '80 suites de repo', now - 20 * 60000);
  const enOrden = grantAs(m, COORD, 's-ana', { priorityHead: null });
  assert.strictEqual(enOrden.ok, true, enOrden.message);
  HT.releaseGrant({ home: m.home, arnes: m.arnes, env: coord, to: 's-ana' });
  HT.dropWait(m.home, 's-ana');
  // sin espera anotada, quien pide el «arrancá» llegó último: va detrás del pase
  assert.strictEqual(grantAs(m, COORD, 's-ana', { priorityHead: null }).ok, false, 'sin espera anotada');
  // la primera de la fila, con su pase, recibe la reserva (owner-wait)
  const reserva = HT.giveTurn({ home: m.home, arnes: m.arnes, env: coord, to: 's-pase', what: 'pase adversarial de la 9.9', priorityHead: null });
  assert.strictEqual(reserva.ok, true, reserva.message);
  assert.strictEqual(reserva.como, 'reserva');
});

// 🔴 mutación: mirar sólo la cabeza de la fila deja pasar el «arrancá» con un pase detrás de un portón; tomar la hora del
// destino sólo de suite-waits/ le niega el «arrancá» a quien se anotó con la nota de espera de turno antes que el pase.
test('HT-T1349b Grant_PaseNoCabeza_YDestinoConNota — el pase detrás de un portón también va primero; la nota de espera cuenta la hora del destino', () => {
  const m = toy();
  addSession(m, 's-pase', 'Pase');
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const now = Date.now();
  // fila: Ana (portón, hace 20 min), Pase (hace 10), Uma (portón, hace 5)
  HT.noteWait(m.home, 's-ana', '80 suites de repo', now - 20 * 60000);
  HT.noteWait(m.home, 's-pase', 'pase adversarial de la 9.9', now - 10 * 60000);
  HT.noteWait(m.home, 's-uma', '120 suites de repo', now - 5 * 60000);
  const negado = grantAs(m, COORD, 's-uma', { priorityHead: null });
  assert.strictEqual(negado.ok, false, 'Uma llegó después del pase, aunque la cabeza sea un portón');
  assert.match(negado.message, /primero espera Pase su pase/);
  // Ana llegó antes que el pase: va en orden
  const ana = grantAs(m, COORD, 's-ana', { priorityHead: null });
  assert.strictEqual(ana.ok, true, ana.message);
  // Bea se anotó sólo con la nota de espera de turno, antes que el pase, y desde entonces está quieta: también va en orden
  // (la que sigue trabajando no está en la fila, como para owner-wait)
  const beaFile = path.join(m.home, '.claude', 'sessions', 's-bea.json');
  fs.writeFileSync(beaFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(beaFile, 'utf8')), status: 'idle' }));
  const doing = path.join(stateDir(m.home), 'doing');
  fs.mkdirSync(doing, { recursive: true });
  const hace15 = new Date(now - 15 * 60000).toISOString();
  fs.writeFileSync(path.join(doing, 's-bea.json'), JSON.stringify({ at: hace15, waitingFor: 'turno de portón', waitingSince: hace15, waitingKind: 'turno' }));
  // with Ana's turn not yet taken, Bea's goes to the second place, which needs measured free memory: fixed here, as in the
  // other tests (Windows does not measure it, and without the measure there is no second place)
  const bea = grantAs(m, COORD, 's-bea', { priorityHead: null, readMemory: memory(62) });
  assert.strictEqual(bea.ok, true, bea.message);
});

// Modelo HeavyTurn.tla, T4 (GatesGetTurn): el portón con su «arrancá», una ejecución corriendo y la memoria debajo del piso
// del segundo lugar no lo puede tomar. El «arrancá» vencía y lo sacaba de la fila; al pedir de nuevo quedaba atrás, y si la
// memoria acompañaba en contra cada vez, no entraba nunca.
// 🔴 mutación: no marcar el «arrancá» que frenó la memoria, o no mirar la marca en la fila de heavy-turn o en la de la
// coordinadora, saca al portón de la fila o lo anota de nuevo atrás.
test('Turno_ArrancaQueFrenoLaMemoria_AlVencerNoSacaDeLaFila', (t) => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  slotOf(m, 0, otherProcess(t));
  const desde = Date.now() - 30 * 60000;
  fs.mkdirSync(path.dirname(waitFile(m, 's-ana')), { recursive: true });
  fs.writeFileSync(waitFile(m, 's-ana'), JSON.stringify({ sid: 's-ana', what: '120 suites de repo', at: desde }));
  const dado = Date.now() - 60000;
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-ana', by: COORD, at: dado }));
  const baja = asSid(m, 's-ana', { readMemory: () => ({ pct: 10 }) });
  assert.deepStrictEqual([baja.ok, baja.taken], [false, false]);
  assert.match(baja.message, /memoria libre/);
  const marcado = JSON.parse(fs.readFileSync(coordFile(m, 'suite-grant.json'), 'utf8'));
  assert.ok(Number.isFinite(marcado.memoryBlocked), 'el «arrancá» queda marcado como frenado por la memoria');
  // vence: pasan los 10 minutos con la marca puesta
  const vencido = Date.now() - 11 * 60000;
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ ...marcado, at: vencido }));
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-uma', Date.now()).map((w) => w.sid), ['s-ana'], 'sigue en la fila de heavy-turn');
  // la fila de la coordinadora, con los «arrancá» como los pasa su estado (la marca tiene que llegar hasta ahí)
  const COORDJS = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const { turnGrants } = COORDJS.status({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, readMemory: () => ({ pct: 10 }) });
  const deAna = turnGrants.filter((g) => g.to === 's-ana');
  assert.deepStrictEqual(deAna.map((g) => [g.inForce, Number.isFinite(g.memoryBlocked)]), [[false, true]]);
  const fila = COORDJS.turnQueue({ suiteWaiting: [{ sid: 's-ana', since: desde, worked: false }], turnGrants }, COORD, null);
  assert.deepStrictEqual(fila.map((x) => x.sid), ['s-ana'], 'sigue en la fila de la coordinadora');
  // al pedir de nuevo, conserva su hora: no pasa atrás
  asSid(m, 's-ana', { readMemory: () => ({ pct: 10 }) });
  assert.strictEqual(JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8')).at, desde);
  // el que venció sin que lo intentara sí la saca, como siempre (T-1044)
  fs.writeFileSync(coordFile(m, 'suite-grant.json'), JSON.stringify({ to: 's-ana', by: COORD, at: vencido }));
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-uma', Date.now()).map((w) => w.sid), []);
});

// Modelo HeavyTurn.tla, T3 (NoRunBesidePass), el pase ágil: su reserva vencía a los 90 min con el pase corriendo, y desde
// ahí nada frenaba a una ejecución grande. Decisión (T-1351): la reserva de un pase lanzado vale hasta tres horas mientras
// su sesión viva, y pasada la hora y media el estado de la coordinadora lo dice para soltarlo a mano.
// 🔴 mutación: dejar el tope de 90 min para el pase lanzado, alargarlo también al que no se lanzó o al de una sesión
// cerrada, o no decir el pase largo en el estado.
test('Turno_PaseAgilLargo_LaReservaSigueConSuSesionViva @T-1351', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  const at = Date.now() - 100 * 60000;
  fs.mkdirSync(path.dirname(coordFile(m, 'suite-reserve.json')), { recursive: true });
  const reserva = (extra) => fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: COORD, session: 'Coordinadora', to: 's-ana', toSession: 'Ana', what: 'pase adversarial (Workflow)', at, ...extra }));
  reserva({ launchedAt: at + 60000 });
  assert.ok(HT.reserveInForce({ home: m.home }), 'lanzado y con su sesión viva, a los 100 min sigue');
  const uma = takeAs(m, 's-uma');
  assert.strictEqual(uma.taken, false, 'una ejecución grande no arranca al lado');
  assert.strictEqual(uma.holder.kind, 'reserve');
  const COORDJS = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const text = COORDJS.statusText(COORDJS.status({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, readMemory: () => ({ pct: 90 }) }));
  assert.match(text, /pase de Ana corriendo hace 99 min: si quedó colgado, soltalo con heavy-turn\.js release --reserve/);
  // sin lanzar, el tope sigue en 90 min
  reserva({});
  assert.strictEqual(HT.reserveInForce({ home: m.home }), null);
  // a las tres horas vence aunque su sesión viva
  fs.writeFileSync(coordFile(m, 'suite-reserve.json'), JSON.stringify({ sid: COORD, to: 's-ana', what: 'pase adversarial (Workflow)', at: Date.now() - 181 * 60000, launchedAt: Date.now() - 180 * 60000 }));
  assert.strictEqual(HT.reserveInForce({ home: m.home }), null);
  // con su sesión cerrada, como siempre: a los 10 min
  addSession(m, 's-ana', 'Ana', deadPid());
  reserva({ launchedAt: at + 60000 });
  assert.strictEqual(HT.reserveInForce({ home: m.home }), null);
});

// El pase extra (un segundo pase ágil) tenía el mismo tope de 90 min que la reserva (T-1351).
// 🔴 mutación: no marcar el extra al lanzarse, o dejarle el tope de 90 min ya lanzado con su sesión viva.
test('Turno_PaseExtraLargo_LanzadoSigueConSuSesionViva @T-1351', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  const file = path.join(stateDir(m.home), 'coordination', 'pass-extra', 's-ana.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ sid: COORD, session: 'Coordinadora', to: 's-ana', toSession: 'Ana', what: 'pase adversarial', at: Date.now() - 100 * 60000 }));
  assert.strictEqual(HT.extrasInForce({ home: m.home, now: Date.now() - 50 * 60000 }).length, 1, 'a los 50 min vale');
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), [], 'sin lanzar, vence a los 90 min como siempre');
  assert.strictEqual(HT.markExtraLaunched({ home: m.home, sid: 's-ana' }), true);
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }).map((e) => e.to), ['s-ana'], 'lanzado y con su sesión viva, a los 100 min sigue');
  addSession(m, 's-ana', 'Ana', deadPid());
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), [], 'con su sesión cerrada, no');
});

// El pase del pipeline de más de hora y media, con su sesión viva, sigue frenando y el estado lo dice (T-1351).
test('Turno_PasePipelineLargo_ElEstadoLoDice @T-1351', () => {
  const m = toy();
  addSession(m, 's-ana', 'Ana');
  passMarker(m, 's-ana', '7.7', 95);
  const COORDJS = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const text = COORDJS.statusText(COORDJS.status({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, readMemory: () => ({ pct: 90 }) }));
  assert.match(text, /Turno de tarea pesada: pase adversarial de la 7\.7 \(Ana, desde las \d\d:\d\d; pase de Ana corriendo hace 9[45] min: si quedó colgado, que su sesión anote el resultado o lo saltee\)/);
  // a los 30 min no se dice
  passMarker(m, 's-ana', '7.7', 30);
  const corto = COORDJS.statusText(COORDJS.status({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, readMemory: () => ({ pct: 90 }) }));
  assert.doesNotMatch(corto, /corriendo hace/);
});

// T-1458: una sesión pidió el turno por mensaje a la coordinadora; la fila sólo conocía a quien lo pedía corriendo, y al
// liberarse el turno nadie se lo dio: quedó quieta 139 minutos.
// 🔴 mutación: sin `ask`, el pedido por mensaje no deja nada en `suite-waits/` y la fila no la ve.
test('Turno_Ask_AnotaEnLaFilaSinCorrer (T-1458)', (t) => {
  const m = toy();
  installed(m);
  addSession(m, 's-ana', 'Ana');
  addSession(m, 's-bea', 'Bea');
  const cli = (sid, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'), ...a],
    { env: { ...machineEnv(m), CLAUDE_CODE_SESSION_ID: sid, CODEX_SESSION_ID: '' }, encoding: 'utf8', windowsHide: true });
  // la propia sesión se anota sin correr nada
  const ask = cli('s-ana', 'ask', '--for', 'las pruebas de lo tocado, 120 suites');
  assert.strictEqual(ask.status, 0, ask.stderr);
  assert.match(ask.stdout, /Ana en la fila del turno desde las \d\d:\d\d .*primera/);
  assert.ok(fs.existsSync(waitFile(m, 's-ana')), 'quedó en suite-waits');
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-bea', Date.now()).map((w) => w.sid), ['s-ana']);
  // repetirlo conserva su hora
  const at = JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8')).at;
  assert.strictEqual(cli('s-ana', 'ask', '--for', 'otra cosa').status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(waitFile(m, 's-ana'), 'utf8')).at, at);
  // a otra sesión la anota sólo la coordinadora, también por nombre, y queda detrás
  const ajena = cli('s-ana', 'ask', '--to', 's-bea', '--for', 'portón');
  assert.strictEqual(ajena.status, 2);
  assert.match(ajena.stderr, /sólo la coordinadora anota en la fila a otra sesión/);
  assert.ok(!fs.existsSync(waitFile(m, 's-bea')));
  const coord = cli(COORD, 'ask', '--to', 'Bea', '--for', 'portón de la 10.25');
  assert.strictEqual(coord.status, 0, coord.stderr);
  assert.match(coord.stdout, /Bea en la fila del turno .*detrás de Ana .*grant --to s-bea/);
  assert.ok(fs.existsSync(waitFile(m, 's-bea')));
  // con el turno libre, el «arrancá» de la coordinadora le llega a la anotada y lo toma
  assert.strictEqual(grantAs(m, COORD, 's-ana').ok, true);
  assert.strictEqual(asSid(m, 's-ana').taken, true);
  HT.release({ home: m.home, pid: process.pid });
  // mal llamado: sin --for, sin sesión, o a una sesión que no existe
  assert.strictEqual(cli('s-ana', 'ask').status, 2);
  assert.strictEqual(cli('', 'ask', '--for', 'algo').status, 2);
  assert.strictEqual(cli(COORD, 'ask', '--to', 'Nadie', '--for', 'algo').status, 2);
  assert.strictEqual(cli(COORD, 'ask', '--to', '--for', 'algo').status, 2);
  // quien ya tiene el «arrancá» no se anota; sin coordinadora viva no hay fila
  assert.strictEqual(grantAs(m, COORD, 's-bea').ok, true);
  const conArranca = HT.joinQueue({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-bea' }, what: 'portón' });
  assert.deepStrictEqual([conArranca.ok, conArranca.queued], [true, false]);
  const sola = toy({ designated: false });
  const sinFilaAqui = HT.joinQueue({ home: sola.home, arnes: sola.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, what: 'portón' });
  assert.deepStrictEqual([sinFilaAqui.ok, sinFilaAqui.queued], [true, false]);
  assert.match(sinFilaAqui.message, /no hay fila/);
});

// ── @story-10.34: la reserva sigue al trabajo ───────────────────────────────────────────────────────────────────────
const retomadas = require(path.join(ROOT, 'scripts', 'lib', 'resumed-sessions.js'));
const { trabajoDe } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'work-id.js'));
// la copia de trabajo de Uma, en la rama feat/x, y su conversación de Claude diciendo que trabaja ahí
function copiaDeUma(m) {
  const repo = path.join(m.root, 'copia');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'init', '-q', '-b', 'feat/x', repo], { encoding: 'utf8' });
  fs.mkdirSync(path.join(m.home, '.claude', 'projects', '-copia'), { recursive: true });
  fs.writeFileSync(path.join(m.home, '.claude', 'projects', '-copia', 's-uma.jsonl'), `${JSON.stringify({ type: 'user', cwd: repo, sessionId: 's-uma' })}\n`);
  return repo;
}

// 🔴 Falla con: la reserva quedaba a nombre del número viejo; retomada con otro número, la sesión no la tenía y, cerrada
// la vieja, vencía a los 10 minutos. relaunch la movía a mano, y sin relaunch se perdía
test('Reserva_SigueAlTrabajo_SinMoveReserve (@story-10.34 @ac-8 T11)', () => {
  const m = toy();
  const repo = copiaDeUma(m);
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'el pase de Uma', to: 's-uma' });
  assert.strictEqual(r.ok, true, r.message);
  assert.doesNotMatch(r.message, /reserva por sesión/);
  const escrita = () => JSON.parse(fs.readFileSync(path.join(stateDir(m.home), 'coordination', 'suite-reserve.json'), 'utf8'));
  assert.deepStrictEqual(escrita().trabajo, { clave: trabajoDe(repo).clave, carpeta: repo });
  // Uma se retoma con otro número; la vieja se cierra
  addSession(m, 's-uma', 'Uma', 2147483646);
  addSession(m, 's-uma2', 'Uma');
  assert.ok(retomadas.anotarRetomada(stateDir(m.home), { de: 's-uma', a: 's-uma2', por: COORD }).ok);
  const hoy = HT.reserveInForce({ home: m.home, now: Date.now() + 11 * 60000 });
  assert.ok(hoy, 'sigue vigente: vive la sesión de hoy');
  assert.strictEqual(hoy.to, 's-uma2');
  assert.strictEqual(HT.reserveRelation(hoy, 's-uma2'), 'for');
  assert.strictEqual(HT.turnView({ home: m.home, sid: 's-uma2' }).reserveIs, 'for');
  // lo que se muestra dice el trabajo y la sesión que lo lleva hoy
  // la carpeta va en un renglón de hasta 80 caracteres: con una ruta corta se ve entera; con una larga, como la carpeta
  // temporal del portón, «…» y su final
  const visto = repo.length <= 80 ? repo : `…${repo.slice(-79)}`;
  assert.ok(HT.describeReserve(m.home, hoy).includes(`trabajo en ${visto}`), HT.describeReserve(m.home, hoy));
  // y lo que se ve distingue esta carpeta de una hermana: si el corte las igualara, la prueba da rojo, nunca pasa en falso
  const hermana = { ...hoy, trabajo: { ...hoy.trabajo, carpeta: path.join(path.dirname(repo), 'otra') } };
  assert.notStrictEqual(HT.describeReserve(m.home, hermana), HT.describeReserve(m.home, hoy), 'el texto no distingue la carpeta de su hermana');
  // lo mismo con rutas fijas, sin depender de dónde corra la suite: dos hermanas de prefijo largo se ven distintas y una
  // ruta corta sale entera
  const largo = `/${'carpeta-de-un-nombre-largo/'.repeat(4)}repo--wt`;
  const con = (carpeta) => HT.describeReserve(m.home, { ...hoy, trabajo: { ...hoy.trabajo, carpeta } });
  assert.ok(con(`${largo}-uno`).includes('trabajo en …') && con(`${largo}-uno`).includes('repo--wt-uno'), con(`${largo}-uno`));
  assert.ok(con(`${largo}-dos`).includes('repo--wt-dos'), con(`${largo}-dos`));
  assert.ok(con('/x/corta').includes('trabajo en /x/corta,') || con('/x/corta').includes('trabajo en /x/corta ('), con('/x/corta'));
  assert.strictEqual(escrita().to, 's-uma', 'el archivo no se reescribe');
  assert.strictEqual(HT.moveReserve, undefined, 'ya no hay traspaso a mano');
  // una cadena ambigua no se sigue, y se dice
  assert.ok(retomadas.anotarRetomada(stateDir(m.home), { de: 's-uma', a: 's-otra' }).ok);
  const ambigua = HT.lastReserve({ home: m.home });
  assert.strictEqual(ambigua.to, 's-uma');
  assert.match(HT.describeReserve(m.home, ambigua), /no sigo la cadena de retomadas: s-uma figura retomada por/);
  // un registro que no se puede leer no se toma como «sin retomadas»: la reserva lo dice
  fs.renameSync(retomadas.archivoDe(stateDir(m.home)), `${retomadas.archivoDe(stateDir(m.home))}.bak`);
  fs.mkdirSync(retomadas.archivoDe(stateDir(m.home)));
  assert.match(HT.describeReserve(m.home, HT.lastReserve({ home: m.home })), /no sigo la cadena de retomadas: no pude leer el registro de retomadas/);
  fs.rmdirSync(retomadas.archivoDe(stateDir(m.home)));
  fs.renameSync(`${retomadas.archivoDe(stateDir(m.home))}.bak`, retomadas.archivoDe(stateDir(m.home)));
  // la suelta la sesión de hoy
  fs.rmSync(retomadas.archivoDe(stateDir(m.home)));
  retomadas.anotarRetomada(stateDir(m.home), { de: 's-uma', a: 's-uma2' });
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma2' } }), true);
});

// 🔴 Falla con: la carpeta del trabajo de una reserva mostrada sin limpiar (un salto de renglón partía la línea; un
// carácter de control o un «<» llegaban al aviso de la coordinadora), o un corte que se pasa de 80 o que corta a 80 una
// ruta que entra entera (T-1921)
test('Reserva_CarpetaDelTrabajo_LimpiaYCortadaEn80 (@story-10.34 T-1921)', () => {
  const m = toy();
  // stable-data: una hora fija; sólo se mira cómo se muestra la carpeta
  const reserva = { what: 'el pase', session: 'Coordinadora', sid: 's-reserva', at: Date.parse('2030-01-01T12:00:00Z') };
  const vista = (carpeta) => {
    const texto = HT.describeReserve(m.home, { ...reserva, trabajo: { clave: 'k', carpeta } });
    const m1 = /, trabajo en (.*) \(desde las /.exec(texto);
    assert.ok(m1, texto);
    return m1[1];
  };
  const cc = (n) => String.fromCharCode(n);
  // los espacios (salto, tabulación) quedan en uno; los de control y los de formato se van, y también «<» y «>»
  assert.strictEqual(vista(`/a/b${cc(10)}c${cc(9)}d<e>f${cc(7)}g${cc(0x200b)}h`), '/a/b c defgh');
  assert.strictEqual(vista(`  /con/bordes${cc(13)}${cc(10)}`), '/con/bordes', 'sin espacios en los bordes');
  // 80 entra entera; 81 sale con «…» y sus últimos 79: 80 en total
  const ochenta = `/${'a'.repeat(78)}z`;
  assert.strictEqual(ochenta.length, 80);
  assert.strictEqual(vista(ochenta), ochenta, '80 entra entera');
  const ochentaYUno = `/x${'a'.repeat(78)}z`;
  assert.strictEqual(ochentaYUno.length, 81);
  assert.strictEqual(vista(ochentaYUno), `…${ochentaYUno.slice(-79)}`, '81: «…» y el final');
  assert.strictEqual(vista(ochentaYUno).length, 80);
  // el límite se cuenta después de limpiar: 81 escritos con dos saltos seguidos son 80 limpios y entran enteros
  const conSalto = `/${'a'.repeat(39)}${cc(10)}${cc(10)}${'b'.repeat(38)}z`;
  assert.strictEqual(conSalto.length, 81);
  assert.strictEqual(vista(conSalto), `/${'a'.repeat(39)} ${'b'.repeat(38)}z`);
});

test('Reserva_SinTrabajo_QuedaPorSesionYLoDice (@story-10.34 @ac-8 T23)', () => {
  const m = toy();
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores', cwd: m.root });
  assert.strictEqual(r.ok, true, r.message);
  assert.match(r.message, /reserva por sesión: no sé de qué trabajo es, .*no está dentro de un repo.*; si la sesión cambia de número, la pierde/);
  const escrita = JSON.parse(fs.readFileSync(path.join(stateDir(m.home), 'coordination', 'suite-reserve.json'), 'utf8'));
  assert.strictEqual(escrita.trabajo, undefined);
  assert.strictEqual(escrita.sid, COORD);
  // desde una cabeza suelta: tampoco hay trabajo, y lo dice
  const suelta = path.join(m.root, 'suelta');
  fs.mkdirSync(suelta);
  const g = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', suelta, ...a], { encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
  g('init', '-q', '-b', 'feat/x');
  g('-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'base');
  g('checkout', '-q', '--detach');
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } });
  const r2 = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores', cwd: suelta });
  assert.strictEqual(r2.ok, true, r2.message);
  assert.match(r2.message, /reserva por sesión: no sé de qué trabajo es, .*rama/);
  // con git que no contesta: tampoco, y lo dice
  if (process.platform !== 'win32') {
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const mudo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-mudo-'));
    fs.writeFileSync(path.join(mudo, 'git'), `#!/bin/sh\ncase "$*" in *--git-common-dir*) echo "fatal: algo raro" >&2; exit 129;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
    HT.releaseReserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD } });
    const antes = process.env.PATH;
    process.env.PATH = `${mudo}${path.delimiter}${antes}`;
    let r3;
    try { r3 = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores', cwd: suelta }); } finally { process.env.PATH = antes; }
    assert.strictEqual(r3.ok, true, r3.message);
    assert.match(r3.message, /reserva por sesión: no sé de qué trabajo es, git no contestó/);
  }
});

// 🔴 Falla con: mirar en `reserve` sólo a quien espera su pase. La sesión con prioridad que espera una suite perdía el
// turno con la primera reserva de otra. Da lo mismo con los modos apagados y prendidos: las fechas las pone la prueba.
test('T14b HeavyTurn_Reserve_PrioridadEsperaUnaSuite @story-9.12 @ac-14: con una sesión con prioridad esperando una suite, la reserva es para ella', () => {
  const { withModes } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));
  for (const on of [false, true]) {
    withModes(() => {
      const m = toy();
      addSession(m, 's-pri', 'Pri');
      HT.noteWait(m.home, 's-uma', 'suite completa', Date.now() - 30 * 60000);
      HT.noteWait(m.home, 's-pri', 'suite completa', Date.now() - 5 * 60000);
      withPriority(m, 's-pri', 40);
      const reserve = (to) => HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase adversarial', ...(to ? { to } : {}) });
      for (const [who, r] of [['sin --to', reserve()], ['para otra', reserve('s-uma')]]) {
        assert.strictEqual(r.code, 2, `${who}: ${r.message}`);
        // lo que se propone reservar es lo que espera ella (la suite), no lo que pidió quien llama
        assert.match(r.message, /sesión con prioridad: Pri \(modo Urgencia, desde \d\d:\d\d\): el turno es para Pri\. Reservaselo con heavy-turn\.js reserve --for "suite completa" --to s-pri$/, who);
      }
      assert.ok(!fs.existsSync(coordFile(m, 'suite-reserve.json')), 'una reserva frenada no deja nada escrito');
      const hers = reserve('s-pri');
      assert.strictEqual(hers.code, 0, hers.message);
      assert.strictEqual(JSON.parse(fs.readFileSync(coordFile(m, 'suite-reserve.json'), 'utf8')).to, 's-pri');
    }, on);
  }
});
