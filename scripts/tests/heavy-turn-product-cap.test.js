'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre, o de un reloj de prueba.
/**
 * heavy-turn-product-cap.test.js — el tope de pruebas a la vez de un dev de producto (historia 9.29).
 *
 * Sin coordinadora, dos o tres sesiones de un dev podían correr las pruebas de sus productos juntas y congelarle la
 * máquina. Con `coordination.max_heavy_runs` escrita, el portón de pruebas de un producto toma un lugar del turno
 * (heavy-turn.js take --wait): con el tope lleno espera, dice quién corre y arranca solo; a los 30 minutos corre igual y
 * queda anotado. Sin la clave, o con una coordinadora designada (viva o en el hueco del relevo), nada cambia.
 *
 *   T1  sin la clave no espera, no dice nada ni deja nada, con y sin coordinadora; el portón de verdad, igual.
 *   T2  con tope 1, dos portones de verdad: el segundo espera, dice quién corre y arranca al terminar el primero.
 *   T3  la máquina gana al perfil del equipo.
 *   T4  un valor roto es sin tope, y se dice una vez por sesión.
 *   T5  un proceso muerto suelta su lugar; un portón que murió deja de esperar.
 *   T6  el lugar que toma el portón lo ve vivo Node (en Windows, con el número de Windows).
 *   T7  con coordinadora viva, en el hueco del relevo o con el turno del arnés prendido a mano, el producto no espera, y
 *       el turno del arnés sigue igual.
 *   T8  la espera vence a los 30 minutos: corre con un lugar de más y deja el renglón en gates.log.
 *   T10 un repo hermano no espera al portón que lo lanzó.
 *   T11 la espera cortada y repetida sigue la cuenta; otra tanda empieza de cero; la nota de la sesión no queda colgada.
 *   T12 la espera cortada por una señal no corre nada ni lanza los hermanos.
 *   T13 las suites del arnés no esperan el tope.
 *   T14 toma el lugar la espera viva más vieja.
 *   T15 dos portones que entran a la vez no pasan el tope: el que lo ve pasado suelta su lugar y espera.
 *   T16 las pruebas que se repiten sobre la base para juzgar lo heredado corren con el lugar todavía tomado.
 *   T17 sin id de sesión, dos terminales vivas en el mismo repo esperan cada una la suya.
 *   T18 con lugar y nadie delante, un lugar que no se pudo tomar no deja la lista del aviso vacía.
 *   T19 dos portones que entran a la vez: el otro toma su lugar entre la cuenta y la segunda mirada de éste, que lo ve
 *       pasado, suelta el suyo y espera.
 *   T20 el portón de una sesión de Codex espera al de Claude Code, lo dice y arranca solo.
 * 🔴 Nada toca el HOME real: cada máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { deadPid } = require('./lib/dead-process.js');
const { esperarHasta } = require('./lib/time-budget.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'test-gate.sh');
const COORD = 'coord-sid-1';
const POSIX = { skip: process.platform === 'win32' ? 'señales y bash de POSIX' : false };
const PKG_NODE_TEST = `${JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'node --test' } })}\n`;
const PRUEBA_VERDE = "const {test}=require('node:test');test('ok',()=>{});\n";

const TOYS = [];
test.after(() => { for (const house of TOYS) house.limpiar(); });
/** Una máquina de juguete: Ana y Uma vivas (este proceso); con `designated`, la coordinadora designada y viva. */
function toy({ designated = false } = {}) {
  const house = casaDePrueba('heavy-turn-cap');
  TOYS.push(house);
  const root = fs.realpathSync(house.dir);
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
  sess('s-ana', 'Ana');
  sess('s-uma', 'Uma');
  return { root, home, arnes, state, env: house.env };
}
function machine(m, coordination) {
  const file = TC.rutaMaquina(m.home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ coordination }));
}
function profile(m, coordination) {
  fs.writeFileSync(path.join(m.arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' }, coordination }));
}
// un proceso vivo que no es éste: el de otra tanda de pruebas
function otherProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},120000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  return child.pid;
}
// el primer lugar del turno, tomado por `pid`
function slot(m, pid, fields = {}) {
  fs.mkdirSync(path.dirname(HT.turnFile(m.home)), { recursive: true });
  fs.writeFileSync(HT.turnFile(m.home), JSON.stringify({ pid, sid: 's-uma', session: 'Uma', what: 'pruebas de otro', at: Date.now(), ...fields }));
}
const lines = () => { const a = []; const f = (s) => a.push(s); f.lines = a; return f; };
const fakeClock = (start) => { let t = start; const c = () => t; c.advance = (ms) => { t += ms; }; return c; };
const capAs = (m, sid, opts = {}) => HT.capWait({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: sid }, pid: process.pid, what: 'pruebas de prod', repo: m.root, scope: '', pollMs: 1, ...opts });
const waits = (m) => { try { return fs.readdirSync(HT.capWaitsDir(m.home)).filter((n) => n.startsWith('espera-')); } catch { return []; } };
const readWaitRec = (m) => JSON.parse(fs.readFileSync(path.join(HT.capWaitsDir(m.home), waits(m)[0]), 'utf8'));

// ── el portón de verdad ───────────────────────────────────────────────────────────────────────────────────────────────
function gitRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.email=prueba@ejemplo.invalid', '-c', 'user.name=prueba', 'commit', '-q', '-m', 'base');
  return dir;
}
// Un producto con una prueba que anota cuándo empieza y cuándo termina, y dura `ms`.
// reloj: dos procesos distintos anotan su hora de pared para saber si sus pruebas corrieron juntas o una detrás de otra
// El programa de la prueba es fijo: sus datos van en un archivo al lado (cfg.json), no pegados en el código.
const SLOW_TEST = "const fs=require('fs');const path=require('path');const {test}=require('node:test');const c=JSON.parse(fs.readFileSync(path.join(__dirname,'cfg.json'),'utf8'));test('lenta',async()=>{fs.appendFileSync(c.log,c.name+' start '+Date.now()+'\\n');await new Promise((r)=>setTimeout(r,c.ms));fs.appendFileSync(c.log,c.name+' end '+Date.now()+'\\n');});\n";
function product(m, name, ms, log) {
  return gitRepo(path.join(m.root, name), { 'package.json': PKG_NODE_TEST, 'test/a.test.js': SLOW_TEST, 'test/cfg.json': JSON.stringify({ name, ms, log }) });
}
// Una prueba que anota en `cfg.json → log` su texto `cfg.json → text`.
const NOTE_TEST = "const fs=require('fs');const path=require('path');const c=JSON.parse(fs.readFileSync(path.join(__dirname,'cfg.json'),'utf8'));fs.appendFileSync(c.log,c.text+'\\n');\n";
// El entorno de una sesión en la máquina de juguete: el de la casa de prueba, sin las variables del arnés que trae quien
// corre la prueba. `sid` es el id de una sesión de Claude Code, o `{ codex: <id> }` para una de Codex.
function gateEnv(m, sid, extra = {}) {
  const env = { ...m.env };
  for (const k of Object.keys(env)) {
    if ((/^TYCON_/.test(k) && k !== 'TYCON_TEST_RUN' && process.env[k] === env[k]) || ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT', 'TCG'].includes(k)) delete env[k];
  }
  const session = sid && sid.codex ? { CODEX_SESSION_ID: sid.codex } : { CLAUDE_CODE_SESSION_ID: sid };
  return { ...env, ...session, TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0', ...extra };
}
// El portón de fondo: `{ child, done, out() }`; `done` da `{ status, signal, out }`.
function gate(m, repo, sid, args = [], extra = {}) {
  const child = spawn('bash', [GATE, repo, ...args], { cwd: repo, env: gateEnv(m, sid, extra), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const done = new Promise((resolve) => child.on('close', (status, signal) => resolve({ status, signal, out })));
  return { child, done, out: () => out };
}
const until = (fn, ms, what) => esperarHasta(fn, { que: what, tope: ms, intervalo: 100 });
const CAP_TEXT = /tope de pruebas/;

test('@story-9.29 @ac-1 T1 TopeDePruebas_SinClave_ComoHoy — sin la clave, con y sin coordinadora, no espera, no dice nada ni deja nada', { timeout: 180000 }, async (t) => {
  for (const designated of [false, true]) {
    const m = toy({ designated });
    const other = otherProcess(t);
    slot(m, other);
    const out = lines();
    let slept = 0;
    const r = capAs(m, 's-ana', { out, sleep: () => { slept += 1; } });
    const where = designated ? 'con coordinadora' : 'sin coordinadora';
    assert.strictEqual(r.code, HT.CAP_RUN_FREE, where);
    assert.strictEqual(slept, 0, where);
    assert.deepStrictEqual(out.lines, [], where);
    assert.ok(!fs.existsSync(HT.capWaitsDir(m.home)), `${where}: no anota nada`);
    assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.pid), [other], `${where}: no toma lugar`);
  }
  // el portón de verdad, en un producto: verde, sin un renglón del tope y sin un lugar tomado
  const m = toy();
  const p = product(m, 'prod', 10, path.join(m.root, 'log.txt'));
  const r = await gate(m, p, 's-ana').done;
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.out, CAP_TEXT);
  assert.doesNotMatch(r.out, /heavy-turn: /);
  assert.deepStrictEqual(HT.holders({ home: m.home }), []);
});

test('@story-9.29 @ac-2 @ac-6 T2 TopeDePruebas_Uno_LaSegundaEspera — con tope 1, el segundo portón espera, dice quién corre y arranca al terminar el primero', { timeout: 240000 }, async () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const log = path.join(m.root, 'log.txt');
  const a = product(m, 'prod-a', 8000, log);
  const b = product(m, 'prod-b', 500, log);
  const ga = gate(m, a, 's-ana');
  await until(() => fs.existsSync(log) && /prod-a start/.test(fs.readFileSync(log, 'utf8')), 90000, 'que arranquen las pruebas del primero');
  const gb = gate(m, b, 's-uma');
  const [ra, rb] = await Promise.all([ga.done, gb.done]);
  assert.strictEqual(ra.status, 0, ra.out);
  assert.strictEqual(rb.status, 0, rb.out);
  assert.match(rb.out, /tope de pruebas — espera: corren 1 de 1 \(Ana, desde las \d\d:\d\d\)/);
  assert.match(rb.out, /tope de pruebas: arranco \(esperé desde las \d\d:\d\d\)/);
  assert.doesNotMatch(ra.out, CAP_TEXT, 'el primero no espera');
  const at = (what) => Number((fs.readFileSync(log, 'utf8').match(new RegExp(`${what} (\\d+)`)) || [])[1]);
  assert.ok(at('prod-b start') >= at('prod-a end'), `corrieron juntas: ${fs.readFileSync(log, 'utf8')}`);
  assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'los dos soltaron su lugar');
  assert.deepStrictEqual(waits(m), [], 'no queda la espera');
});

test('@story-9.29 @ac-3 T3 TopeDePruebas_LaMaquinaGanaAlEquipo — la clave de la máquina gana a la del perfil', () => {
  const m = toy();
  profile(m, { max_heavy_runs: 3 });
  assert.strictEqual(HT.productCap({ home: m.home, arnes: m.arnes, env: {} }).limit, 3, 'sólo el perfil');
  machine(m, { max_heavy_runs: 1 });
  assert.strictEqual(HT.productCap({ home: m.home, arnes: m.arnes, env: {} }).limit, 1, 'la máquina gana');
});

test('@story-9.29 @ac-4 T4 TopeDePruebas_ValorRoto_SinTopeYAvisa — «dos», 0 y 99 son sin tope, y se dice una vez por sesión', (t) => {
  for (const bad of ['dos', 0, 99]) {
    const m = toy();
    machine(m, { max_heavy_runs: bad });
    slot(m, otherProcess(t));
    const out = lines();
    for (const sid of ['s-ana', 's-ana', 's-uma']) {
      const r = capAs(m, sid, { out, sleep: () => assert.fail(`con ${JSON.stringify(bad)} no espera`) });
      assert.strictEqual(r.code, HT.CAP_RUN_FREE, `con ${JSON.stringify(bad)}`);
    }
    assert.strictEqual(out.lines.length, 2, `con ${JSON.stringify(bad)}, uno por sesión: ${out.lines.join(' | ')}`);
    assert.match(out.lines[0], /las pruebas corren sin tope/);
  }
});

test('@story-9.29 @ac-5 T5 TopeDePruebas_ProcesoMuerto_SueltaElLugar — el lugar de un proceso muerto no cuenta; un portón muerto deja de esperar', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  // muerto desde antes: toma enseguida, sin decir nada
  slot(m, deadPid());
  const quiet = lines();
  const r1 = capAs(m, 's-ana', { out: quiet, sleep: () => assert.fail('no espera a un muerto') });
  assert.strictEqual(r1.code, 0);
  assert.deepStrictEqual(quiet.lines, []);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.pid), [process.pid]);
  HT.release({ home: m.home, pid: process.pid });
  // muere mientras espera: arranca
  slot(m, otherProcess(t));
  const out = lines();
  const r2 = capAs(m, 's-ana', { out, sleep: () => slot(m, deadPid()) });
  assert.strictEqual(r2.code, 0, out.lines.join(' | '));
  assert.match(out.lines[0], /espera: corren 1 de 1 \(Uma, desde las/);
  assert.match(out.lines[1], /arranco/);
  HT.release({ home: m.home, pid: process.pid });
  // el portón que esperaba murió: la espera termina sola y no toma nada
  slot(m, otherProcess(t));
  const r3 = capAs(m, 's-ana', { pid: deadPid(), out: lines(), sleep: () => assert.fail('no espera por un muerto') });
  assert.strictEqual(r3.code, HT.CAP_DONT_RUN);
  assert.strictEqual(HT.holders({ home: m.home }).length, 1);
});

test('@story-9.29 @ac-6 T6 TopeDePruebas_Windows — el lugar que toma el portón lo ve vivo Node mientras corren las pruebas', { timeout: 180000 }, async () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const seen = path.join(m.root, 'visto.txt');
  const coord = path.join(m.state, 'coordination');
  const body = "const fs=require('fs');const path=require('path');const {test}=require('node:test');const c=JSON.parse(fs.readFileSync(path.join(__dirname,'cfg.json'),'utf8'));test('mira',()=>{const d=c.dir;const mine=fs.readdirSync(d).filter((n)=>/^suite-turn(-\\d+)?\\.json$/.test(n)).map((n)=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'))).filter((t)=>t.cap);let v=mine.length?'muerto':'sin lugar';for(const t of mine){try{process.kill(Number(t.pid),0);v='vivo';}catch(e){if(e.code==='EPERM')v='vivo';}}fs.writeFileSync(c.seen,v);});\n";
  const p = gitRepo(path.join(m.root, 'prod'), { 'package.json': PKG_NODE_TEST, 'test/a.test.js': body, 'test/cfg.json': JSON.stringify({ dir: coord, seen }) });
  const r = await gate(m, p, 's-ana').done;
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(fs.readFileSync(seen, 'utf8'), 'vivo');
  assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'lo soltó al terminar');
});

test('@story-9.29 @ac-7 T7 TopeDePruebas_ConCoordinadora_MandaElDelArnes — con coordinadora viva el producto no espera, y el turno del arnés da lo de siempre', (t) => {
  const m = toy({ designated: true });
  machine(m, { max_heavy_runs: 1 });
  slot(m, otherProcess(t));
  const out = lines();
  const r = capAs(m, 's-ana', { out, sleep: () => assert.fail('con coordinadora no espera') });
  assert.strictEqual(r.code, HT.CAP_RUN_FREE);
  assert.deepStrictEqual(out.lines, []);
  assert.ok(!fs.existsSync(HT.capWaitsDir(m.home)));
  // el turno del arnés: el mismo tope de la coordinadora, con su «esperá»
  const h = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-ana' }, pid: process.pid, what: '204 suites de repo', readMemory: () => ({ pct: 90 }) });
  assert.strictEqual(h.ok, false);
  assert.match(h.message, /Va una por vez/);
  // el hueco del relevo (la designada se cerró): sigue el relevo de siempre, y el producto tampoco toma lugar
  fs.rmSync(path.join(m.home, '.claude', 'sessions', `${COORD}.json`));
  assert.strictEqual(HT.relayGap({ home: m.home, arnes: m.arnes, env: {} }), true);
  assert.strictEqual(capAs(m, 's-ana', { sleep: () => assert.fail('en el relevo no espera') }).code, HT.CAP_RUN_FREE);
  // el turno del arnés prendido a mano, sin coordinadora: el producto tampoco toma lugar
  const m2 = toy();
  machine(m2, { max_heavy_runs: 1 });
  slot(m2, otherProcess(t));
  assert.strictEqual(capAs(m2, 's-ana', { env: { CLAUDE_CODE_SESSION_ID: 's-ana', TYCON_SUITE_TURN: '1' }, sleep: () => assert.fail('con el turno del arnés prendido no espera') }).code, HT.CAP_RUN_FREE);
  assert.strictEqual(HT.holders({ home: m.home }).filter((x) => x.cap).length + HT.holders({ home: m2.home }).filter((x) => x.cap).length, 0);
});

test('@story-9.29 @ac-8 T8 TopeDePruebas_EsperaVence_CorreYAnota — a los 30 min corre igual, con un lugar de más, y queda el renglón', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const other = otherProcess(t);
  slot(m, other);
  const clock = fakeClock(Date.now());
  const start = clock();
  const out = lines();
  const r = capAs(m, 's-ana', { clock, out, sleep: () => clock.advance(60000) });
  assert.deepStrictEqual({ code: r.code, took: r.took, overdue: r.overdue }, { code: 0, took: true, overdue: true });
  assert.strictEqual(clock() - start, HT.CAP_WAIT_MS);
  assert.match(out.lines[out.lines.length - 1], /pasaron 30 min esperando .*corro igual, con un lugar de más, y queda anotado/);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.pid).sort(), [other, process.pid].sort());
  const last = fs.readFileSync(path.join(m.state, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).pop();
  assert.deepStrictEqual({ name: last.name, status: last.status, sesion: last.sesion, waitedMin: last.waitedMin, limit: last.limit, running: last.running }, { name: 'heavy-run-cap', status: 'overdue', sesion: 's-ana', waitedMin: 30, limit: 1, running: 1 });
  assert.deepStrictEqual(waits(m), [], 'la espera se borra');
  HT.release({ home: m.home, pid: process.pid });
});

test('@story-9.29 @ac-2 T10 TopeDePruebas_RepoHermano_NoSeEsperaASiMismo — con tope 1, el portón suelta su lugar antes de lanzar el repo hermano', { timeout: 240000 }, async () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const story = ['---', 'epic: 9', 'story: "9.29"', 'title: "dos repos"', 'status: in-progress', 'files_to_create:', '  - app/src/x.js',
    'files_to_modify:', '  - Front/app/tests/x.test.js', '---', '', '# Story 9.29', ''].join('\n');
  const back = gitRepo(path.join(m.root, 'Back'), { 'package.json': PKG_NODE_TEST, 'test/b.test.js': PRUEBA_VERDE, 'specs/s.md': story, '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n' });
  const front = gitRepo(path.join(m.root, 'Front'), { 'app/package.json': PKG_NODE_TEST, 'app/tests/x.test.js': PRUEBA_VERDE });
  fs.mkdirSync(path.join(front, 'app', 'src'), { recursive: true });
  fs.writeFileSync(path.join(front, 'app', 'src', 'x.js'), 'module.exports = 1;\n');
  const r = await gate(m, back, 's-ana', [path.join(back, 'specs', 's.md')]).done;
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.out, CAP_TEXT, 'nadie espera');
  assert.ok(fs.existsSync(path.join(front, 'app', '.advisors', 'tests-result.json')) || fs.existsSync(path.join(front, '.advisors', 'tests-result.json')), `el hermano corrió:\n${r.out}`);
  assert.deepStrictEqual(HT.holders({ home: m.home }), []);
});

test('@story-9.29 @ac-8 T11 TopeDePruebas_EsperaCortada_SigueLaCuenta — repetida enseguida sigue la cuenta; otra tanda no la hereda', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  slot(m, otherProcess(t));
  const clock = fakeClock(Date.now());
  const start = clock();
  // la herramienta de la sesión corta el comando a los 20 min
  assert.throws(() => capAs(m, 's-ana', { clock, out: lines(), sleep: () => { clock.advance(60000); if (clock() - start >= 20 * 60000) throw new Error('cortada'); } }), /cortada/);
  assert.strictEqual(readWaitRec(m).at, start, 'la espera queda anotada con su hora');
  const note = () => { try { return JSON.parse(fs.readFileSync(path.join(m.state, 'doing', 's-ana.json'), 'utf8')).waitingFor || null; } catch { return null; } };
  assert.match(String(note()), /^tope de pruebas: /, 'la espera cortada no alcanza a sacar su nota');
  // repetida enseguida: sigue la cuenta, la nota dice que sigue, y corre igual a los 30 min del principio
  const out = lines();
  let during = null;
  const r = capAs(m, 's-ana', { clock, out, sleep: () => { during = during || note(); clock.advance(60000); } });
  assert.strictEqual(r.overdue, true);
  assert.strictEqual(clock() - start, HT.CAP_WAIT_MS);
  assert.match(out.lines[0], /sigo la espera que empezó a las/);
  assert.match(String(during), /^tope de pruebas: sigo la espera/);
  assert.strictEqual(note(), null, 'al correr, la nota de la espera se va');
  HT.release({ home: m.home, pid: process.pid });
  // cortada otra vez y repetida cuando ya hay lugar: arranca sin esperar y la nota que quedó se va
  assert.throws(() => capAs(m, 's-ana', { clock, out: lines(), sleep: () => { throw new Error('cortada'); } }), /cortada/);
  assert.match(String(note()), /^tope de pruebas: /);
  fs.rmSync(HT.turnFile(m.home), { force: true });
  assert.strictEqual(capAs(m, 's-ana', { clock, out: lines(), sleep: () => assert.fail('no debía esperar') }).code, 0);
  assert.strictEqual(note(), null, 'la nota de la espera cortada no queda colgada');
  HT.release({ home: m.home, pid: process.pid });
  // otra tanda, cuando la espera de antes ya no late: empieza de cero
  const m2 = toy();
  machine(m2, { max_heavy_runs: 1 });
  slot(m2, otherProcess(t));
  const c2 = fakeClock(Date.now());
  const s2 = c2();
  assert.throws(() => capAs(m2, 's-ana', { clock: c2, out: lines(), sleep: () => { c2.advance(60000); if (c2() - s2 >= 20 * 60000) throw new Error('cortada'); } }), /cortada/);
  c2.advance(5 * 60000);
  const fresh = c2();
  assert.throws(() => capAs(m2, 's-ana', { clock: c2, out: lines(), sleep: () => { throw new Error('cortada'); } }), /cortada/);
  assert.strictEqual(readWaitRec(m2).at, fresh, 'la tanda nueva no hereda la cuenta');
});

test('@story-9.29 @ac-2 T12 TopeDePruebas_EsperaCortada_NoLanzaHermanos — una señal en la espera no corre las pruebas ni los repos hermanos', { ...POSIX, timeout: 240000 }, async (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  slot(m, otherProcess(t));
  const story = ['---', 'epic: 9', 'story: "9.29"', 'title: "dos repos"', 'status: in-progress', 'files_to_modify:', '  - Front/app/tests/x.test.js', '---', '', '# Story 9.29', ''].join('\n');
  const log = path.join(m.root, 'log.txt');
  const back = gitRepo(path.join(m.root, 'Back'), { 'package.json': PKG_NODE_TEST, 'test/b.test.js': `${NOTE_TEST}${PRUEBA_VERDE}`, 'test/cfg.json': JSON.stringify({ log, text: 'back corrió' }),'specs/s.md': story, '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n' });
  const front = gitRepo(path.join(m.root, 'Front'), { 'app/package.json': PKG_NODE_TEST, 'app/tests/x.test.js': `${NOTE_TEST}${PRUEBA_VERDE}`, 'app/tests/cfg.json': JSON.stringify({ log, text: 'front corrió' }) });
  const g = gate(m, back, 's-ana', [path.join(back, 'specs', 's.md')]);
  await until(() => /tope de pruebas — espera/.test(g.out()), 90000, 'que el portón espere');
  g.child.kill('SIGTERM');
  const r = await g.done;
  assert.strictEqual(r.status, 143, r.out);
  assert.match(r.out, /la espera del tope de pruebas se cortó/);
  assert.ok(!fs.existsSync(log), `corrió algo: ${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''}`);
  assert.ok(!fs.existsSync(path.join(front, 'app', '.advisors')) && !fs.existsSync(path.join(front, '.advisors')), 'no lanzó el hermano');
  assert.strictEqual(waits(m).length, 1, 'la espera queda para seguir la cuenta');
});

test('@story-9.29 @ac-1 T13 TopeDePruebas_SuitesDelArnes_NoEsperan — con la clave y sin coordinadora, las suites del arnés no esperan el tope', { ...POSIX, timeout: 180000 }, async (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  slot(m, otherProcess(t));
  const repo = path.join(m.root, 'arnes-de-juguete');
  const rutas = ['tests/s0.test.js', 'tests/s1.test.js'];
  const files = { 'scripts/tests/suites.json': JSON.stringify({ diarias: rutas.map((ruta) => ({ raiz: 'arnes', ruta, requiere: ['x'] })) }),
    'scripts/tools/heavy-turn.js': "module.exports = require(require('./heavy-turn-target.json').path);\n",
    'scripts/tools/heavy-turn-target.json': JSON.stringify({ path: path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js') }) };
  for (const ruta of rutas) files[`scripts/${ruta}`] = 'process.exit(0)\n';
  gitRepo(repo, files);
  const r = await gate(m, repo, 's-ana', [], { TYCON_SKILLS_DIR: path.join(ROOT, 'skills'), TYCON_GATE_ALL_SUITES: '1' }).done;
  assert.doesNotMatch(r.out, CAP_TEXT, r.out);
  assert.notStrictEqual(r.status, 75, r.out);
  assert.match(r.out, /suites\.json — corriendo/);
  assert.ok(!fs.existsSync(HT.capWaitsDir(m.home)));
});

test('@story-9.29 @ac-2 T14 TopeDePruebas_TomaLaMasVieja — con lugar libre, la tanda nueva no se adelanta a la que ya espera', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const older = path.join(HT.capWaitsDir(m.home), 'espera-0000000000000001.json');
  fs.mkdirSync(path.dirname(older), { recursive: true });
  fs.writeFileSync(older, JSON.stringify({ sid: 's-uma', session: 'Uma', pid: otherProcess(t), at: Date.now() - 60000, beat: Date.now() }));
  const out = lines();
  let slept = 0;
  const r = capAs(m, 's-ana', { out, sleep: () => {
    slept += 1;
    assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'no tomó el lugar de la que espera');
    fs.rmSync(older);
  } });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(slept, 1);
  assert.match(out.lines[0], /hay lugar, pero antes espera Uma \(desde las \d\d:\d\d\)/);
  HT.release({ home: m.home, pid: process.pid });
});

test('@story-9.29 @ac-2 T15 TopeDePruebas_DosALaVez_NoPasanElTope — si otro portón entró a la vez y el tope quedó pasado, el último suelta su lugar y espera', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 2 });
  const files = HT.slotFiles(m.home);
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  const put = (file, pid, session) => fs.writeFileSync(file, JSON.stringify({ pid, sid: 's-uma', session, what: 'pruebas de otro', at: Date.now(), cap: true }));
  // una espera vencida corre con un lugar de más, fuera de los dos primeros
  put(files[2], otherProcess(t), 'Uma');
  // otro portón publica entre la cuenta de éste y su segunda mirada (la tercera vez que mira la hora)
  const base = Date.now();
  let calls = 0;
  const clock = () => { calls += 1; if (calls === 3) put(files[1], otherProcess(t), 'Eva'); return base; };
  const out = lines();
  assert.throws(() => capAs(m, 's-ana', { clock, out, sleep: () => {
    assert.ok(!HT.holders({ home: m.home }).some((x) => Number(x.pid) === process.pid), 'soltó el lugar que lo pasaba del tope');
    throw new Error('cortada');
  } }), /cortada/);
  assert.match(out.lines[0], /espera: corren 2 de 2/);
  assert.strictEqual(waits(m).length, 1, 'queda en la fila');
});

test('@story-9.29 @ac-8 T17 TopeDePruebas_DosTerminalesSinSesion_CadaUnaSuEspera — sin id de sesión, otra terminal viva en el mismo repo no se queda con la espera de la primera', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  slot(m, otherProcess(t));
  const clock = fakeClock(Date.now());
  const noSession = (pid, opts) => HT.capWait({ home: m.home, arnes: m.arnes, env: {}, pid, what: 'pruebas de prod', repo: m.root, scope: '', pollMs: 1, clock, ...opts });
  const cut = () => { throw new Error('cortada'); };
  const first = otherProcess(t);
  assert.throws(() => noSession(first, { out: lines(), sleep: cut }), /cortada/);
  const firstFile = path.join(HT.capWaitsDir(m.home), waits(m)[0]);
  clock.advance(10000);
  const out = lines();
  assert.throws(() => noSession(process.pid, { out, sleep: cut }), /cortada/);
  assert.doesNotMatch(out.lines[0], /sigo la espera/);
  assert.match(out.lines[0], /espera: corren 1 de 1/);
  assert.strictEqual(waits(m).length, 2, 'cada terminal tiene su espera');
  assert.strictEqual(Number(JSON.parse(fs.readFileSync(firstFile, 'utf8')).pid), first, 'la espera de la primera sigue siendo suya');
  // la segunda se corta (su portón ya no corre) y se repite con la primera todavía viva: sigue su propia cuenta
  const secondFile = waits(m).map((n) => path.join(HT.capWaitsDir(m.home), n)).find((f) => f !== firstFile);
  const secondAt = JSON.parse(fs.readFileSync(secondFile, 'utf8')).at;
  fs.writeFileSync(secondFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(secondFile, 'utf8')), pid: deadPid() }));
  clock.advance(10000);
  const repeated = lines();
  assert.throws(() => noSession(otherProcess(t), { out: repeated, sleep: cut }), /cortada/);
  assert.match(repeated.lines[0], /sigo la espera que empezó a las/);
  assert.strictEqual(waits(m).length, 2, 'no abre una tercera espera');
  assert.strictEqual(JSON.parse(fs.readFileSync(secondFile, 'utf8')).at, secondAt, 'sigue la cuenta de la segunda');
  assert.strictEqual(Number(JSON.parse(fs.readFileSync(firstFile, 'utf8')).pid), first, 'la primera no se toca');
  // el portón de la primera ya no corre: repetida enseguida, sigue la cuenta como siempre
  for (const n of waits(m)) if (path.join(HT.capWaitsDir(m.home), n) !== firstFile) fs.rmSync(path.join(HT.capWaitsDir(m.home), n));
  fs.writeFileSync(firstFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(firstFile, 'utf8')), pid: deadPid() }));
  const again = lines();
  assert.throws(() => noSession(process.pid, { out: again, sleep: cut }), /cortada/);
  assert.match(again.lines[0], /sigo la espera que empezó a las/);
});

test('@story-9.29 @ac-2 T18 TopeDePruebas_LugarQueNoSeToma_DiceQuePasa — con lugar y sin nadie delante, si no lo pudo tomar no deja la lista vacía', () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const first = HT.slotFiles(m.home)[0];
  fs.mkdirSync(path.dirname(first), { recursive: true });
  fs.writeFileSync(first, '{roto');
  const out = lines();
  const r = capAs(m, 's-ana', { out, sleep: () => fs.rmSync(first, { force: true }) });
  assert.strictEqual(r.code, 0);
  assert.match(out.lines[0], /hay lugar, pero no lo pude tomar todavía/);
  assert.doesNotMatch(out.lines[0], /esperan? \./);
  HT.release({ home: m.home, pid: process.pid });
});

test('@story-9.29 @ac-2 T16 TopeDePruebas_BaseMedida_DentroDelLugar — las pruebas que se repiten sobre la base corren con el lugar todavía tomado', { ...POSIX, timeout: 180000 }, async () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const log = path.join(m.root, 'visto.txt');
  // un jest falso: «vieja» falla siempre (también en la base), y cada vez anota si el lugar del portón sigue vivo
  const bin = path.join(m.root, 'bin');
  fs.mkdirSync(bin);
  const look = `const fs=require('fs');const path=require('path');const d=process.env.FAKE_TURN_DIR;let v='sin lugar';try{for(const n of fs.readdirSync(d).filter((x)=>/^suite-turn(-\\d+)?\\.json$/.test(x))){const t=JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));if(!t.cap)continue;try{process.kill(Number(t.pid),0);v='vivo';}catch(e){if(e.code==='EPERM')v='vivo';}}}catch(e){}fs.appendFileSync(process.env.FAKE_LOG,v+'\\n');`;
  const write = `const r={numTotalTests:1,numFailedTests:1,numPassedTests:0,success:false,testResults:[{name:require('path').resolve('a.test.js'),status:'failed',assertionResults:[{fullName:'vieja',status:'failed'}]}]};require('fs').writeFileSync(process.env.OUT_FILE,JSON.stringify(r));`;
  fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\nprev=""; for a in "$@"; do [ "$prev" = "--outputFile" ] && O="$a"; prev="$a"; done\nnode -e ${JSON.stringify(look)}\nOUT_FILE="$O" node -e ${JSON.stringify(write)}\nexit 1\n`);
  fs.chmodSync(path.join(bin, 'npx'), 0o755);
  // un producto con jest, su rama principal publicada en un remoto local y un cambio encima
  const repo = gitRepo(path.join(m.root, 'prod'), { 'package.json': `${JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'jest' }, devDependencies: { jest: '29.0.0' } })}\n`, 'a.test.js': '\n', '.gitignore': 'node_modules\n' });
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', windowsHide: true });
  const origin = path.join(m.root, 'origen.git');
  spawnSync('git', ['clone', '-q', '--bare', repo, origin], { windowsHide: true });
  git('remote', 'add', 'origin', origin);
  git('fetch', '-q', 'origin');
  git('remote', 'set-head', 'origin', 'main');
  git('switch', '-q', '-c', 'historia');
  fs.writeFileSync(path.join(repo, 'nuevo.txt'), 'x\n');
  git('add', '-A');
  git('-c', 'user.email=prueba@ejemplo.invalid', '-c', 'user.name=prueba', 'commit', '-q', '-m', 'historia');
  const r = await gate(m, repo, 's-ana', [], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_LOG: log, FAKE_TURN_DIR: path.join(m.state, 'coordination') }).done;
  const seen = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  assert.ok(seen.length >= 2, `no corrió la base: ${seen.join(', ')}\n${r.out}`);
  assert.deepStrictEqual(seen, seen.map(() => 'vivo'), `cada corrida, también la de la base, con el lugar tomado: ${seen.join(', ')}`);
  assert.match(r.out, /ya fallaba en la base/);
  assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'lo soltó al terminar');
});

// 🔴 Falla con: un portón que se queda con su lugar aunque, al mirar de nuevo, el tope quedó pasado porque otro entró
// entre su cuenta y su segunda mirada.
test('@story-9.29 @ac-2 T19 TopeDePruebas_DosEntranALaVez_ElSegundoEntreLaCuentaYLaMirada — si otro portón toma su lugar entre la cuenta y la segunda mirada, el que ve el tope pasado suelta el suyo y espera', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 2 });
  const files = HT.slotFiles(m.home);
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  const put = (file, pid, session) => fs.writeFileSync(file, JSON.stringify({ pid, sid: 's-uma', session, what: 'pruebas de otro', at: Date.now(), cap: true }));
  // una espera vencida corre con un lugar de más: cuenta 1 de 2 y hay lugar
  put(files[2], otherProcess(t), 'Uma');
  // la cuarta vez que mira la hora es la segunda mirada: éste ya publicó su lugar, y otro portón publica el suyo
  const base = Date.now();
  let calls = 0;
  let heldWhenRaced = null;
  const clock = () => {
    calls += 1;
    if (calls === 4) {
      heldWhenRaced = HT.holders({ home: m.home }).some((x) => Number(x.pid) === process.pid);
      put(files[1], otherProcess(t), 'Eva');
    }
    return base;
  };
  const out = lines();
  assert.throws(() => capAs(m, 's-ana', { clock, out, sleep: () => {
    assert.ok(!HT.holders({ home: m.home }).some((x) => Number(x.pid) === process.pid), 'soltó el lugar que lo pasaba del tope');
    throw new Error('cortada');
  } }), /cortada/);
  assert.strictEqual(heldWhenRaced, true, 'el otro entró después de que éste publicó su lugar, no antes de la cuenta');
  assert.match(out.lines[0], /espera: corren 2 de 2/);
  assert.strictEqual(HT.holders({ home: m.home }).length, 2, 'quedan los dos otros, dentro del tope más el de más');
  assert.strictEqual(waits(m).length, 1, 'queda en la fila');
});

// 🔴 Falla con: un portón que no toma el id de una sesión de Codex: su espera no es de nadie y no sigue la cuenta.
test('@story-9.29 @ac-6 T20 TopeDePruebas_SesionDeCodex_EsperaComoLasDemas — con tope 1, el portón de una sesión de Codex espera al de Claude Code, lo dice y arranca solo', { timeout: 240000 }, async () => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  const log = path.join(m.root, 'log.txt');
  const a = product(m, 'prod-a', 8000, log);
  const b = product(m, 'prod-b', 500, log);
  const ga = gate(m, a, 's-ana');
  await until(() => fs.existsSync(log) && /prod-a start/.test(fs.readFileSync(log, 'utf8')), 90000, 'que arranquen las pruebas del primero');
  const gb = gate(m, b, { codex: 'codex-1' });
  await until(() => /tope de pruebas — espera/.test(gb.out()), 90000, 'que el portón de Codex espere');
  assert.strictEqual(readWaitRec(m).sid, 'codex-1', 'la espera es de la sesión de Codex');
  const [ra, rb] = await Promise.all([ga.done, gb.done]);
  assert.strictEqual(ra.status, 0, ra.out);
  assert.strictEqual(rb.status, 0, rb.out);
  assert.match(rb.out, /tope de pruebas — espera: corren 1 de 1 \(Ana, desde las \d\d:\d\d\)/);
  assert.match(rb.out, /tope de pruebas: arranco \(esperé desde las \d\d:\d\d\)/);
  const at = (what) => Number((fs.readFileSync(log, 'utf8').match(new RegExp(`${what} (\\d+)`)) || [])[1]);
  assert.ok(at('prod-b start') >= at('prod-a end'), `corrieron juntas: ${fs.readFileSync(log, 'utf8')}`);
  assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'los dos soltaron su lugar');
});
