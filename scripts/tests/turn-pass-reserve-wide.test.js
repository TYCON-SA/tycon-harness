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
 *   TPW4  el turno de sesión (T-1255): cubre todas las tandas de la sesión, ocupa un lugar mientras dure, vence a su hora,
 *         se renueva y se suelta con release --grant.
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

test('TPW4 el turno de sesión cubre todas las tandas y ocupa un lugar mientras dure (T-1255)', (t) => {
  const m = toy(t);
  const g = grantTo(m, 's-ana', { wide: true, hours: 2 });
  assert.strictEqual(g.ok, true, g.message);
  assert.match(g.message, /turno de sesión para Ana: cubre todas sus tandas pesadas/);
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
  // entre tandas, ocupa un lugar: el otro es para otra sesión, con memoria
  const ws = HT.wideHolders({ home: m.home, sid: 's-uma' });
  assert.deepStrictEqual(ws.map((w) => w.sid), ['s-ana']);
  assert.strictEqual(takeAs(m, 's-uma', proc(t), '204 suites de repo', 10).taken, false, 'debajo del piso no va de segunda');
  // la frenada quedó en la fila: con su «arrancá», toma el otro lugar (el turno de sesión de otra no lo tapa)
  assert.strictEqual(grantTo(m, 's-uma').ok, true);
  const u = takeAs(m, 's-uma', proc(t));
  assert.strictEqual(u.taken, true, u.message);
  const e = takeAs(m, 's-eva', proc(t));
  assert.strictEqual(e.taken, false);
  assert.match(e.message, /Ya corren dos .*turno de sesión/);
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
  assert.deepStrictEqual(HT.wideHolders({ home: m.home }), []);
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
