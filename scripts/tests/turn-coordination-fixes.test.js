'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (turnos recién dados).
/**
 * turn-coordination-fixes.test.js — tres fallas del turno de tarea pesada y de la coordinación del 14/12.
 *
 *   TCF1  dos «arrancá» a la vez (T-1183): el segundo grant no pisa al primero, las dos sesiones toman su lugar y el
 *         estado de la coordinadora muestra los dos; el archivo de antes, con uno solo, se lee igual.
 *   TCF2  el pase por consola (T-1214): workflow-lite.js lo anota con su proceso; mientras vive cuenta como pase en vuelo
 *         (frena la ejecución grande y sale en holders), y al terminar el proceso deja de contar.
 *   TCF4  la exención sin respuesta de su chequeo (T-1208): no se le manda a la coordinadora, y su chequeo tiene su
 *         plazo propio, más largo que el de las demás.
 *   TCF5  holders y el estado muestran todo lo que corre, de cualquier tamaño (T-1584, T-1590), sin frenar nada más.
 * 🔴 Nada toca el HOME real: la máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const ROOT = path.join(__dirname, '..', '..');
const HT_FILE = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
const HT = require(HT_FILE);
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: la coordinadora designada y viva, Ana y Uma vivas (este proceso), el perfil con el rol. */
function toy(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-coord-fixes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(state, { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const sess = (sid, name) => fs.writeFileSync(path.join(home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now(), cwd: root }));
  sess(COORD, 'Coordinadora');
  sess('s-ana', 'Ana');
  sess('s-uma', 'Uma');
  return { root, home, arnes, state };
}
function proc(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  return child.pid;
}
const memory = (pct) => () => ({ pct, why: null });
const envOf = (sid) => ({ CLAUDE_CODE_SESSION_ID: sid });
const grantTo = (m, to) => HT.grant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to, priorityHead: null, readMemory: memory(90) });
const takeAs = (m, sid, pid, what = '204 suites de repo') => HT.take({ home: m.home, arnes: m.arnes, env: envOf(sid), pid, what, readMemory: memory(90) });
const grantFile = (m) => path.join(m.state, 'coordination', 'suite-grant.json');
// la fila: las dos esperan su turno
function waiting(m, ...sids) {
  const dir = path.join(m.state, 'coordination', 'suite-waits');
  fs.mkdirSync(dir, { recursive: true });
  for (const sid of sids) fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ sid, what: '204 suites de repo', at: Date.now() - 60000 }));
}

test('TCF1 dos «arrancá» a la vez: el segundo no pisa al primero y las dos toman su lugar (T-1183)', (t) => {
  const m = toy(t);
  waiting(m, 's-ana', 's-uma');
  const a = grantTo(m, 's-ana');
  assert.strictEqual(a.ok, true, a.message);
  const u = grantTo(m, 's-uma');
  assert.strictEqual(u.ok, true, u.message);
  assert.match(u.message, /sigue vigente el de Ana/);
  assert.deepStrictEqual(HT.grantsInForce({ home: m.home }).map((g) => g.to), ['s-ana', 's-uma']);
  // cada una ve el suyo
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana' }).to, 's-ana');
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-uma' }).to, 's-uma');
  // el estado de la coordinadora dice los dos
  const s = C.status({ home: m.home, arnes: m.arnes, env: envOf(COORD), readMemory: memory(90) });
  assert.deepStrictEqual(s.turnGrants.filter((g) => g.inForce).map((g) => g.to), ['s-ana', 's-uma']);
  // la primera toma su lugar con su «arrancá»: antes, el segundo grant la dejaba sin turno
  const ra = takeAs(m, 's-ana', proc(t));
  assert.strictEqual(ra.taken, true, ra.message);
  assert.deepStrictEqual(HT.grantsInForce({ home: m.home }).map((g) => g.to), ['s-uma'], 'al tomarlo, sólo se gasta el suyo');
  const ru = takeAs(m, 's-uma', proc(t));
  assert.strictEqual(ru.taken, true, ru.message);
  assert.strictEqual(fs.existsSync(grantFile(m)), false, 'gastados los dos, no queda archivo');
});

test('TCF1 el archivo de antes, con un solo «arrancá», se lee igual', (t) => {
  const m = toy(t);
  fs.mkdirSync(path.dirname(grantFile(m)), { recursive: true });
  fs.writeFileSync(grantFile(m), JSON.stringify({ to: 's-ana', by: COORD, at: Date.now() - 60000 }));
  assert.strictEqual(HT.grantInForce({ home: m.home }).to, 's-ana');
  assert.strictEqual(HT.lastGrant({ home: m.home, sid: 's-ana' }).inForce, true);
  waiting(m, 's-uma');
  assert.strictEqual(grantTo(m, 's-uma').ok, true);
  assert.deepStrictEqual(HT.grantsInForce({ home: m.home }).map((g) => g.to), ['s-ana', 's-uma']);
});

test('TCF2 el pase por consola cuenta como pase en vuelo mientras su proceso vive (T-1214)', (t) => {
  const m = toy(t);
  const pid = proc(t);
  const r = HT.passStarted({ home: m.home, arnes: m.arnes, env: envOf('s-ana'), pid, what: 'pase adversarial por consola' });
  assert.ok(r.file, r.error);
  assert.deepStrictEqual(HT.passesRunning({ home: m.home }).map((p) => p.sid), ['s-ana']);
  const v = HT.turnView({ home: m.home, env: envOf('s-uma'), sid: 's-uma' });
  assert.ok(v.pass, 'la vista del turno ve el pase');
  assert.strictEqual(v.pass.sid, 's-ana');
  // la ejecución grande de otra sesión no arranca al lado
  const take = takeAs(m, 's-uma', proc(t));
  assert.strictEqual(take.taken, false);
  assert.match(take.message, /pase adversarial en vuelo/);
  // y holders lo dice: antes decía «nadie»
  // casa-de-prueba: la consola tiene que ver la misma máquina de juguete donde corre el pase (toy())
  const out = spawnSync(process.execPath, [HT_FILE, 'holders'], { env: { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_HOME: '' }, encoding: 'utf8', windowsHide: true });
  assert.match(out.stdout, /pase adversarial de una sesión sin story \(Ana/);
  HT.passEnded({ home: m.home, pid });
  assert.deepStrictEqual(HT.passesRunning({ home: m.home }), []);
  assert.strictEqual(HT.turnView({ home: m.home, env: envOf('s-uma'), sid: 's-uma' }).pass, null);
});

// 🔴 mutación: un tope propio de una hora para el lugar del relevo deja arrancar una ejecución grande al lado del pase.
test('TCF2 el pase que arrancó en un relevo ocupa su lugar tres horas, como los demás, mientras su sesión viva', (t) => {
  const m = toy(t);
  const desde = Date.now();
  HT.relayPassStarted({ home: m.home, sid: 's-ana', what: 'Workflow (pase)', now: desde });
  const cuenta = (horas) => Boolean(HT.turnView({ home: m.home, env: envOf('s-uma'), sid: 's-uma', now: desde + horas * 3600000 }).pass);
  assert.deepStrictEqual([0.5, 1.1, 2.9].map(cuenta), [true, true, true]);
  assert.strictEqual(cuenta(3.1), false, 'pasado el tope deja de frenar');
  // terminado antes, su sesión lo suelta como suelta una reserva; otra sesión no. El «no» a quien espera lo dice
  HT.relayPassStarted({ home: m.home, sid: 's-ana', what: 'Workflow (pase)', now: desde });
  assert.match(grantTo(m, 's-uma').message, /pase adversarial en vuelo .*si lo lanzó en un relevo y ya terminó, lo suelte \(heavy-turn\.js release --reserve\)/);
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: envOf('s-uma') }), false);
  assert.strictEqual(cuenta(0.5), true, 'lo suelto de otra no lo toca');
  assert.strictEqual(HT.releaseReserve({ home: m.home, arnes: m.arnes, env: envOf('s-ana') }), true);
  assert.strictEqual(cuenta(0.5), false, 'suelto, deja de frenar');
  // si no lo puede borrar, lo dice: no contesta «no había reserva tuya»
  fs.mkdirSync(path.join(m.state, 'coordination', 'passes-running', 'relay-s-ana.json'));
  assert.throws(() => HT.releaseReserve({ home: m.home, arnes: m.arnes, env: envOf('s-ana') }));
});

test('TCF2 el pase de un proceso que ya no vive no cuenta, y sin coordinadora no se anota', (t) => {
  const m = toy(t);
  const dir = path.join(m.state, 'coordination', 'passes-running');
  fs.mkdirSync(dir, { recursive: true });
  const pid = deadPid();
  fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sid: 's-ana', session: 'Ana', what: 'pase', at: Date.now() }));
  assert.deepStrictEqual(HT.passesRunning({ home: m.home }), []);
  assert.strictEqual(fs.existsSync(path.join(dir, `${pid}.json`)), false, 'el vencido se borra');
  const sin = toy(t);
  fs.writeFileSync(path.join(sin.arnes, 'perfil-equipo.json'), JSON.stringify({}));
  fs.writeFileSync(path.join(sin.state, 'gates.log'), '');
  assert.strictEqual(HT.passStarted({ home: sin.home, arnes: sin.arnes, env: { ...envOf('s-ana'), TYCON_SUITE_TURN: '0' }, pid: process.pid }).file, null);
});

test('TCF2 workflow-lite.js anota el pase en el turno y lo suelta al terminar', () => {
  const src = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'workflow-lite.js'), 'utf8');
  assert.match(src, /anotarPaseEnElTurno\(\)/);
  assert.match(src, /finally \{ if \(turno\) turno\.soltar\(\); \}/);
  assert.strictEqual(typeof require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'workflow-lite.js')).anotarPaseEnElTurno, 'function');
});

// 🔴 mutación: holders que lee sólo los lugares del turno (45 y 91 suites corriendo, y decía «nadie»).
test('TCF5 holders y el estado muestran lo que corre sin ocupar el turno, y eso no frena nada (T-1584, T-1590)', (t) => {
  const m = toy(t);
  // casa-de-prueba: la consola tiene que ver la misma máquina de juguete donde corren las pruebas (toy())
  const holders = (...a) => spawnSync(process.execPath, [HT_FILE, 'holders', ...a], { env: { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_HOME: '' }, encoding: 'utf8', windowsHide: true }).stdout.trim();
  const base = { home: m.home, arnes: m.arnes };
  const [chica, liviana] = [proc(t), proc(t)];
  assert.ok(HT.gateStarted({ ...base, env: envOf('s-ana'), pid: chica, what: 'test-changed: 45 suite(s)', suites: 45 }).file);
  assert.match(holders(), /^Ana \(test-changed: 45 suite\(s\), desde las \d\d:\d\d\), sin ocupar el turno$/);
  HT.gateEnded({ home: m.home, pid: chica });
  assert.strictEqual(holders(), 'nadie');
  assert.ok(HT.lightStarted({ ...base, env: envOf('s-ana'), pid: liviana, what: 'test-changed: 163 suite(s)' }).file);
  assert.match(holders(), /^Ana \(test-changed: 163 suite\(s\), desde las \d\d:\d\d\), sin ocupar el turno$/);
  assert.deepStrictEqual(JSON.parse(holders('--json')), [], 'el --json sigue siendo la lista de ejecuciones grandes');
  const s = C.status({ home: m.home, arnes: m.arnes, env: envOf(COORD), sessionId: COORD });
  assert.match(C.statusText(s), /Pruebas en curso sin ocupar el turno: Ana \(test-changed: 163 suite\(s\), desde las \d\d:\d\d\)/);
  // sólo se muestra: el turno se reparte igual que sin ella
  assert.strictEqual(C.turnIsFree({ home: m.home, env: envOf(COORD), now: Date.now(), s }), true);
  assert.strictEqual(takeAs(m, 's-uma', proc(t)).taken, true);
  // la de un proceso que ya no vive no sale, y se borra
  HT.lightEnded({ home: m.home, pid: liviana });
  const muerta = path.join(m.state, 'coordination', 'light', `${deadPid()}.json`);
  fs.writeFileSync(muerta, JSON.stringify({ pid: Number(path.basename(muerta, '.json')), sid: 's-ana', session: 'Ana', what: 'vieja', at: Date.now() }));
  assert.doesNotMatch(holders(), /vieja/);
  assert.strictEqual(fs.existsSync(muerta), false);
  // 🔴 mutación: callar la anotación rota de un proceso vivo, o la carpeta que no se lee, dice «nadie» con algo en marcha
  const rota = path.join(path.dirname(muerta), `${process.pid}.json`);
  fs.writeFileSync(rota, '{ rota');
  assert.match(holders(), new RegExp(`no medido: las suites livianas en curso: ${process.pid}\\.json no se puede leer`));
  assert.strictEqual(fs.existsSync(rota), true, 'no se borra: su proceso vive');
  // la rota de un proceso que ya no vive se borra callada. 🔴 mutación: no mirar si vive la deja para siempre
  fs.writeFileSync(muerta, '{ rota');
  assert.doesNotMatch(holders(), new RegExp(path.basename(muerta)));
  assert.strictEqual(fs.existsSync(muerta), false);
  // el estado lo dice sin sumarlo a `problems`, que apaga los frenos de la coordinadora
  const conRota = C.status({ home: m.home, arnes: m.arnes, env: envOf(COORD), sessionId: COORD });
  assert.match(conRota.unread.join('\n'), /las suites livianas en curso: \d+\.json no se puede leer/);
  assert.match(C.statusText(conRota), /No se pudo mostrar: las suites livianas en curso/);
  assert.doesNotMatch(conRota.problems.join('\n'), /las suites livianas en curso/);
  fs.rmSync(path.dirname(muerta), { recursive: true });
  fs.writeFileSync(path.dirname(muerta), 'no es una carpeta');
  assert.match(holders(), /no medido: las suites livianas en curso .* no se pueden leer/);
});

// 🔴 mutación: sin `lightStarted` o `lightEnded` en las conexiones reales de test-changed.js, la corrida suspendida se cae.
test('TCF6 test-changed.js anota y borra de verdad la corrida grande con el modo suspendido (T-1590)', (t) => {
  const m = toy(t);
  const guion = `
    const d = require(${JSON.stringify(path.join(ROOT, 'scripts', 'tools', 'test-changed.js'))}).realDeps(${JSON.stringify(ROOT)}, process.env);
    require('fs').rmSync(d.tmpRoot, { recursive: true, force: true });
    const ver = () => require(${JSON.stringify(HT_FILE)}).lightRunning().map((g) => [g.sid, g.what, g.pid === process.pid]);
    const r = d.turn.lightStarted({ what: 'test-changed: 163 suite(s)' });
    const antes = ver();
    d.turn.lightEnded({});
    console.log(JSON.stringify({ error: r.error, antes, despues: ver() }));`;
  // casa-de-prueba: el proceso hijo tiene que anotar en la máquina de juguete (toy()), no en la real
  const r = spawnSync(process.execPath, ['-e', guion], { env: { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_HOME: '', TYCON_SUITE_TURN: '1', CLAUDE_CODE_SESSION_ID: 's-ana' }, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), { error: null, antes: [['s-ana', 'test-changed: 163 suite(s)', true]], despues: [] });
});

test('TCF4 la exención sin respuesta de su chequeo no va a la coordinadora, y su chequeo tiene plazo propio (T-1208)', () => {
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  assert.ok(OW.plazoDelChequeo('runtime-waiver', {}) > OW.plazoDelChequeo('atdd-skip', {}), 'la exención calcula la matriz: más plazo');
  // lo acota igual lo que le queda al freno
  const ahora = Date.now();
  assert.ok(OW.plazoDelChequeo('runtime-waiver', { TYCON_SAFETY_DEADLINE_S: String(Math.floor(ahora / 1000) + 10) }, ahora) <= 7000);
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'), 'utf8');
  // la regla que lo decide vive en la lista de reglas de la ventana; la tabla de los chequeos aparte, en la ventana
  const reglas = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'owner-window-rules.js'), 'utf8');
  assert.match(reglas, /c\.sinRespuesta && a\.CHEQUEO_APARTE\[firmaGuion\]/);
  assert.match(src, /'runtime-waiver': 'check-runtime-waiver'/);
});
