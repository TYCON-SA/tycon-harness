'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (turnos recién dados).
/**
 * turn-pass-reserve-wide.test.js — la reserva de un pase que no arrancó, la espera del freno del pase y el turno de sesión.
 *
 *   TPW1  la reserva de un pase que todavía no arrancó cuenta como una ejecución grande (T-1217): deja el segundo lugar a
 *         otra sesión si hay memoria; con el pase en vuelo, no.
 *   TPW2  el freno del pase con el turno en la mano espera a que termine la ejecución grande de otra sesión (T-1217).
 *   TPW3  el freno del pase, con el turno libre, espera a que owner-wait le ponga la reserva antes de frenar, y lee el
 *         «arrancá» de su propia sesión (T-1247).
 *   TPW4  el turno de sesión (T-1255): cubre todas las tandas de la sesión, entre tandas no ocupa lugar (T-2192), vence a
 *         su hora, se renueva y se suelta con release --grant.
 *   TPW5  grant y take hacen la misma pregunta (`fits`, T-2192): grant no promete lo que take niega, y lo dice con la hora.
 *   TPW6  una máquina sin coordinadora no nota nada.
 * 🔴 Nada toca el HOME real: la máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const APT = require(path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: la coordinadora designada y viva, Ana, Uma y Eva vivas (este proceso), el perfil con el rol. */
function toy(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-pass-wide-'));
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
  sess('s-eva', 'Eva');
  return { root, home, arnes, state };
}
function proc(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  return child.pid;
}
const memory = (pct) => () => ({ pct, why: null });
const envOf = (sid) => ({ CLAUDE_CODE_SESSION_ID: sid });
const grantTo = (m, to, extra = {}) => HT.grant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to, priorityHead: null, readMemory: memory(90), ...extra });
const takeAs = (m, sid, pid, what = '204 suites de repo', pct = 90) => HT.take({ home: m.home, arnes: m.arnes, env: envOf(sid), pid, what, readMemory: memory(pct) });
const reservePass = (m, to) => HT.reserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), what: 'pase adversarial', to, priorityHead: null });

test('TPW1 la reserva de un pase que no arrancó deja el segundo lugar a otra sesión (T-1217)', (t) => {
  const m = toy(t);
  assert.strictEqual(reservePass(m, 's-ana').ok, true);
  // la dueña de la reserva corre sus pruebas antes del pase: es el lugar de la reserva
  const anaPid = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', anaPid).taken, true);
  const rv = HT.reserveInForce({ home: m.home });
  const b = HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(90) });
  assert.strictEqual(b.open, true, b.why);
  const g = grantTo(m, 's-uma');
  assert.strictEqual(g.ok, true, g.message);
  assert.match(g.message, /segundo lugar, al lado de la reserva de Ana/);
  const u = takeAs(m, 's-uma', proc(t));
  assert.strictEqual(u.taken, true, u.message);
  // la memoria debajo del piso no lo da
  assert.strictEqual(HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(10), running: [] }).open, false);
});

test('TPW1 con el pase de la reserva en vuelo, no hay segundo lugar', (t) => {
  const m = toy(t);
  assert.strictEqual(reservePass(m, 's-ana').ok, true);
  const rv = HT.reserveInForce({ home: m.home });
  const passPid = proc(t);
  assert.ok(HT.passStarted({ home: m.home, arnes: m.arnes, env: envOf('s-ana'), pid: passPid, what: 'pase adversarial' }).file);
  const b = HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(90) });
  assert.strictEqual(b.open, false);
  assert.match(b.why, /ya está en vuelo/);
  // quien ya lo miró lo pasa, y no poder mirarlo no lo da
  assert.strictEqual(HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(90), passInFlight: { sid: 's-ana' } }).open, false);
  HT.passEnded({ home: m.home, pid: passPid });
  assert.strictEqual(HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(90) }).open, true);
});

/** Los lectores de juguete del freno del pase: todo vacío salvo lo que la prueba pisa. */
function readers(over = {}) {
  return {
    coordinadora: () => COORD,
    tieneCorrida: () => false,
    suspension: () => null,
    arranca: () => null,
    reserva: () => null,
    extras: () => [],
    propias: () => [],
    propios: () => [],
    corriendo: () => [],
    pases: () => [],
    foreignRuns: () => [],
    wideOthers: () => [],
    anotarEspera: () => true,
    awaitTurn: () => false,
    ...over,
  };
}
const launch = (d, sid = 's-ana') => APT.decidir({ toolName: 'Workflow', toolInput: {}, sid }, d);

test('TPW2 con su reserva y una ejecución grande de otra sesión corriendo, el pase espera (T-1217)', () => {
  const reserva = () => ({ what: 'pase adversarial', to: 's-ana', toSession: 'Ana', sid: COORD });
  const blocked = launch(readers({ reserva, foreignRuns: () => ['Uma (204 suites de repo, desde las 10:00)'] }));
  assert.strictEqual(blocked.status, 'freno');
  assert.match(blocked.message, /corre Uma .*de otra sesión: un pase no va al lado de una ejecución grande/);
  assert.strictEqual(launch(readers({ reserva })).status, 'con-turno');
  // el «arrancá» de la coordinadora también espera
  assert.strictEqual(launch(readers({ arranca: () => ({ to: 's-ana' }), foreignRuns: () => ['Uma (x)'] })).status, 'freno');
});

test('TPW3 con el turno libre, el freno espera la reserva de owner-wait antes de frenar (T-1247)', () => {
  let asked = 0;
  const ok = launch(readers({ awaitTurn: (sid) => { asked += 1; assert.strictEqual(sid, 's-ana'); return true; } }));
  assert.strictEqual(ok.status, 'con-turno');
  assert.strictEqual(asked, 1);
  // sin la reserva a tiempo (o sin owner-wait), frena como siempre
  const no = launch(readers());
  assert.strictEqual(no.status, 'freno');
  assert.match(no.message, /Nadie lo tiene/);
  // con alguien en el turno no espera: owner-wait no se lo daría
  let waited = false;
  const busy = launch(readers({ corriendo: () => ['Uma (x)'], awaitTurn: () => { waited = true; return true; } }));
  assert.strictEqual(busy.status, 'freno');
  assert.strictEqual(waited, false);
  assert.ok(APT.RESERVE_WAIT_MS > 4000 && APT.RESERVE_WAIT_MS < 50000, 'más que los 4 s medidos y debajo del reloj del freno');
});

test('TPW3 los lectores del freno ven el «arrancá» de su sesión, no el más nuevo de otra', (t) => {
  const m = toy(t);
  assert.strictEqual(grantTo(m, 's-ana').ok, true);
  assert.strictEqual(grantTo(m, 's-uma').ok, true);
  assert.strictEqual(APT.lectores(m.home, Date.now(), undefined, 's-ana').arranca().to, 's-ana');
  assert.strictEqual(APT.lectores(m.home, Date.now(), undefined, 's-uma').arranca().to, 's-uma');
  // sin owner-wait vivo, no espera
  const t0 = Date.now();
  assert.strictEqual(APT.lectores(m.home, Date.now(), undefined, 's-eva').awaitTurn('s-eva'), false);
  assert.ok(Date.now() - t0 < 1000);
});

// 🔴 mutación (T-2192): que el turno de sesión ocupe un lugar entre tandas (el 23/12, con dos dados, nadie corría con la
// máquina libre); o que su tanda vaya de segunda sin mirar la memoria.
test('TPW4 el turno de sesión cubre todas las tandas, y entre tandas no ocupa lugar (T-1255, T-2192)', (t) => {
  const m = toy(t);
  const g = grantTo(m, 's-ana', { wide: true, hours: 2 });
  assert.strictEqual(g.ok, true, g.message);
  assert.match(g.message, /turno de sesión para Ana: cubre todas sus tandas pesadas.*entre tandas no ocupa ninguno/);
  // dos tandas seguidas con el mismo turno: no se gasta
  for (let i = 0; i < 2; i += 1) {
    const pid = proc(t);
    const r = takeAs(m, 's-ana', pid);
    assert.strictEqual(r.taken, true, r.message);
    // una tanda a la vez: el lugar es uno
    assert.strictEqual(takeAs(m, 's-ana', proc(t)).taken, false);
    HT.release({ home: m.home, pid });
  }
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana' }).wide, true);
  assert.strictEqual(HT.readWait(m.home, 's-ana', Date.now(), { keep: true }), null, 'su tanda frenada no la pone en la fila');
  // entre tandas no ocupa lugar: Uma y Eva toman los dos
  assert.strictEqual(takeAs(m, 's-uma', proc(t), '204 suites de repo', 10).taken, true, 'el primero, sin mirar la memoria');
  const eva = proc(t);
  assert.strictEqual(takeAs(m, 's-eva', eva).taken, true);
  const full = takeAs(m, 's-ana', proc(t));
  assert.strictEqual(full.taken, false);
  assert.match(full.message, /^Tenés el turno de sesión, pero los dos lugares están ocupados: Uma .* y Eva /);
  // con uno libre, su tanda va de segunda con la memoria en el piso, como cualquiera
  HT.release({ home: m.home, pid: eva });
  // el «arrancá» sin tomar de otra ocupa el lugar libre: la tanda no se lo lleva
  assert.strictEqual(grantTo(m, 's-eva').ok, true);
  const pend = takeAs(m, 's-ana', proc(t));
  assert.strictEqual(pend.taken, false);
  assert.match(pend.message, /los dos lugares están ocupados: Uma .* y Eva \(«arrancá» sin tomar/);
  assert.strictEqual(HT.releaseGrant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to: 's-eva' }).ok, true);
  const low = takeAs(m, 's-ana', proc(t), '204 suites de repo', 10);
  assert.strictEqual(low.taken, false);
  assert.match(low.message, /^Tenés el turno de sesión, pero corre Uma .* y la memoria libre está en 10 %/);
  assert.strictEqual(takeAs(m, 's-ana', proc(t)).taken, true);
  // el estado de la coordinadora lo dice con su hora
  const s = C.status({ home: m.home, arnes: m.arnes, env: envOf(COORD), readMemory: memory(90) });
  const wide = s.turnGrants.find((x) => x.to === 's-ana');
  assert.strictEqual(wide.wide, true);
  assert.ok(wide.venceAt > Date.now() + 3600000);
});

test('TPW4 el turno de sesión vence a su hora, se renueva, se suelta y tiene tope', (t) => {
  const m = toy(t);
  assert.strictEqual(grantTo(m, 's-ana', { wide: true, hours: 9 }).ok, false, 'más del tope');
  assert.strictEqual(grantTo(m, 's-ana', { hours: 2 }).ok, false, '--hours va con --session-wide');
  assert.strictEqual(grantTo(m, 's-ana', { wide: true, hours: 1 }).ok, true);
  const g = HT.grantInForce({ home: m.home, sid: 's-ana' });
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana', now: g.until + 1000 }), null, 'vencido a su hora');
  assert.match(grantTo(m, 's-ana', { wide: true }).message, /renovado/);
  assert.ok(HT.grantInForce({ home: m.home, sid: 's-ana' }).until >= g.at + 8 * 3600000 - 1000, '8 h de fábrica');
  // otra sesión no lo suelta; la coordinadora y la propia, sí
  assert.strictEqual(HT.releaseGrant({ home: m.home, arnes: m.arnes, env: envOf('s-uma'), to: 's-ana' }).ok, false);
  assert.strictEqual(HT.releaseGrant({ home: m.home, arnes: m.arnes, env: envOf('s-ana') }).ok, true);
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana' }), null);
  assert.strictEqual(grantTo(m, 's-ana', { wide: true }).ok, true);
  assert.strictEqual(HT.releaseGrant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to: 's-ana' }).ok, true);
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana' }), null);
});

// 🔴 mutación (T-2192): que grant dé el «arrancá» que take después niega: con la memoria debajo del piso, con dos
// corriendo, o con otro «arrancá» sin tomar que ya ocupa el segundo lugar; o que lo niegue sin el motivo y la hora.
test('TPW5 grant y take hacen la misma pregunta, y grant niega con el motivo y la hora (T-2192)', (t) => {
  const m = toy(t);
  assert.strictEqual(takeAs(m, 's-uma', proc(t)).taken, true);
  const low = grantTo(m, 's-ana', { readMemory: memory(10) });
  assert.strictEqual(low.ok, false);
  assert.match(low.message, /^No doy el «arrancá»: corre Uma \(204 suites de repo, desde las \d\d:\d\d\) y la memoria libre está en 10 %/);
  const ana = grantTo(m, 's-ana');
  assert.strictEqual(ana.ok, true, ana.message);
  assert.match(ana.message, /el segundo lugar \(memoria libre 90 %/);
  // el «arrancá» de Ana sin tomar ocupa el segundo lugar: el de Eva no se promete
  const g = HT.grantInForce({ home: m.home, sid: 's-ana' });
  const vence = new Date(g.at + HT.GRANT_MS);
  const hora = `${String(vence.getHours()).padStart(2, '0')}:${String(vence.getMinutes()).padStart(2, '0')}`;
  const eva = grantTo(m, 's-eva');
  assert.strictEqual(eva.ok, false);
  assert.ok(eva.message.includes(`los dos lugares están ocupados: Uma (204 suites de repo, desde las `) && eva.message.includes(`Ana («arrancá» sin tomar, vence a las ${hora})`), eva.message);
  // el que da owner-wait solo espera a que la primera lleve 5 min corriendo, y lo dice con la hora
  assert.strictEqual(HT.releaseGrant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to: 's-ana' }).ok, true);
  const auto = HT.grant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to: 's-eva', priorityHead: null, readMemory: memory(90), auto: true, load: () => 0 });
  assert.strictEqual(auto.ok, false);
  assert.match(auto.message, /todavía no lleva 5 min\. Eva no lo podría tomar: se lo das a las \d\d:\d\d, cuando se libera/);
  assert.strictEqual(takeAs(m, 's-eva', proc(t), '204 suites de repo', 10).taken, false, 'con la memoria baja, take dice lo mismo que grant');
});

// 🔴 mutación (T-2192): que una máquina sin coordinadora note algo: take pide la fila, o el portón chico escribe en la
// carpeta de la coordinación.
test('TPW6 sin coordinadora, take y el portón chico no anotan nada (T-2192)', (t) => {
  const m = toy(t);
  fs.rmSync(path.join(m.state, 'gates.log'));
  const r = takeAs(m, 's-ana', proc(t), '204 suites de repo', 5);
  assert.deepStrictEqual([r.ok, r.taken], [true, false], r.message);
  assert.strictEqual(HT.gateStarted({ home: m.home, arnes: m.arnes, env: envOf('s-ana'), pid: proc(t), what: 'test-changed: 3 suite(s)', suites: 3 }).file, null);
  assert.ok(!fs.existsSync(path.join(m.state, 'coordination')), 'nada en la carpeta de la coordinación');
  assert.strictEqual(grantTo(m, 's-ana').ok, false, 'sin coordinadora no hay «arrancá»');
});

test('TPW4 con dos lugares ocupados no se da el turno de sesión, y su pase espera una ejecución ajena', (t) => {
  const m = toy(t);
  assert.strictEqual(takeAs(m, 's-uma', proc(t)).taken, true);
  assert.strictEqual(takeAs(m, 's-eva', proc(t)).taken, true);
  const g = grantTo(m, 's-ana', { wide: true });
  assert.strictEqual(g.ok, false);
  assert.match(g.message, /los dos lugares están ocupados/);
  // el turno de sesión es para tandas de pruebas: el pase va con la reserva
  const p = launch(readers({ arranca: () => ({ to: 's-ana', wide: true }) }));
  assert.strictEqual(p.status, 'freno');
  assert.match(p.message, /Tu turno de sesión es para tus tandas de pruebas, no para un pase/);
});

test('TPW4 un «arrancá» de un uso no pisa el turno de sesión', (t) => {
  const m = toy(t);
  assert.strictEqual(grantTo(m, 's-ana', { wide: true }).ok, true);
  const g = grantTo(m, 's-ana');
  assert.strictEqual(g.ok, false);
  assert.match(g.message, /ya tiene el turno de sesión/);
  assert.strictEqual(HT.grantInForce({ home: m.home, sid: 's-ana' }).wide, true);
});

test('TPW1 el pase lanzado con la reserva la marca, y ya no da el segundo lugar; el pase propio de la coordinadora tampoco', (t) => {
  const m = toy(t);
  assert.strictEqual(reservePass(m, 's-ana').ok, true);
  // el freno deja pasar el pase de Ana con su reserva y la marca como lanzada
  const d = { ...APT.lectores(m.home, Date.now(), undefined, 's-ana'), coordinadora: () => COORD, tieneCorrida: () => false, suspension: () => null };
  const r = APT.responder({ tool_name: 'Workflow', tool_input: {}, session_id: 's-ana' }, {}, () => d);
  assert.strictEqual(r.fila.status, 'con-turno');
  const rv = HT.reserveInForce({ home: m.home });
  assert.ok(rv.launchedAt, 'la reserva quedó marcada');
  const b = HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: rv, readMemory: memory(90) });
  assert.strictEqual(b.open, false);
  assert.match(b.why, /ya se lanzó/);
  // la reserva de la coordinadora para su propio pase, sin --to: su pase no pasa por el freno, no hay segundo lugar
  const own = { sid: COORD, session: 'Coordinadora', what: 'pase adversarial', at: Date.now() };
  assert.strictEqual(HT.besideReserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), reserve: own, readMemory: memory(90) }).open, false);
});

test('TPW1 con la reserva lanzada, ni el turno de sesión va al lado; renovarla no borra la marca', (t) => {
  const m = toy(t);
  assert.strictEqual(reservePass(m, 's-ana').ok, true);
  assert.strictEqual(HT.markReserveLaunched({ home: m.home, sid: 's-ana' }), true);
  assert.strictEqual(HT.markReserveLaunched({ home: m.home, sid: 's-uma' }), false, 'otra sesión no la marca');
  assert.strictEqual(reservePass(m, 's-ana').ok, true, 'la coordinadora la renueva');
  assert.ok(HT.reserveInForce({ home: m.home }).launchedAt, 'la renovación conserva la marca');
  assert.strictEqual(grantTo(m, 's-uma', { wide: true }).ok, false, 'sin segundo lugar al lado del pase lanzado');
  // un turno de sesión dado antes de la reserva no corre al lado del pase lanzado
  const v = toy(t);
  assert.strictEqual(grantTo(v, 's-uma', { wide: true }).ok, true);
  assert.strictEqual(reservePass(v, 's-ana').ok, true);
  assert.strictEqual(HT.markReserveLaunched({ home: v.home, sid: 's-ana' }), true);
  const r = takeAs(v, 's-uma', proc(t));
  assert.strictEqual(r.taken, false);
  assert.match(r.message, /ya se lanzó/);
});

test('TPW3 la reserva que llega en la espera queda marcada como lanzada', () => {
  let marked = null;
  const d = readers({ awaitTurn: () => 'reserve', markLaunched: (sid) => { marked = sid; } });
  const r = APT.responder({ tool_name: 'Workflow', tool_input: {}, session_id: 's-ana' }, {}, () => d);
  assert.strictEqual(r.fila.status, 'con-turno');
  assert.strictEqual(r.fila.waitedForReserve, true);
  assert.strictEqual(marked, 's-ana');
  // con su turno de sesión no espera: owner-wait no ve el turno libre
  let waited = false;
  launch(readers({ arranca: () => ({ to: 's-ana', wide: true }), awaitTurn: () => { waited = true; return 'reserve'; } }));
  assert.strictEqual(waited, false);
});
