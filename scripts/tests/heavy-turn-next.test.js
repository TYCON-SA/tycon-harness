'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (turnos recién tomados).
/**
 * heavy-turn-next.test.js — el lugar guardado para el paso siguiente de una misma sesión (T-1123).
 *
 * El 14/12 una sesión encadenó dos tareas pesadas (la repetición del corpus y después las pruebas de lo tocado). Cada una
 * tomaba y soltaba su lugar del turno con su propio proceso: el «arrancá» de la coordinadora se gastaba en la primera, y
 * la segunda salía con 77 porque el otro lugar estaba ocupado y la memoria no alcanzaba para un segundo. La reserva
 * tampoco servía: no se pone mientras corre una ejecución grande. Ahora la sesión que corre con turno guarda su lugar para
 * el paso siguiente (`heavy-turn.js next --for "<qué>"`): al soltarlo, el lugar queda suyo 10 minutos y su próxima toma
 * lo usa. Las tres condiciones de la coordinadora: un solo paso siguiente, nunca un pase al lado de una ejecución grande,
 * y el lugar sin usar se libera solo a los 10 minutos y lo dice.
 *
 *   HTN1  la segunda tarea de la sesión usa el lugar guardado aunque la memoria no alcance para un segundo; sin guardarlo,
 *         sale con 77 como antes.
 *   HTN2  un solo paso siguiente: la tarea que entró con el lugar guardado no lo guarda de nuevo.
 *   HTN3  ni un pase al lado de una ejecución grande: no se guarda para un pase, el lugar guardado frena el pase de la
 *         sesión, y con su pase en vuelo la segunda tarea no arranca.
 *   HTN4  sin usarse en 10 minutos se libera solo, y la toma siguiente lo dice.
 *   HTN5  el lugar guardado es de la sesión: otra no lo toma, ni con el número del primer paso; lo suelta su sesión con
 *         release --held. Su proceso es el de la sesión, vivo: una copia de antes de este cambio no lo saca.
 *   HTN6  se guarda sólo con una ejecución propia corriendo; sin coordinadora no hay nada que guardar; la reserva de la
 *         coordinadora para una sesión que corre dice que el paso siguiente lo guarda ella.
 *   HTN7  desde la consola: next --for guarda el lugar y sale 0; sin --for, 2; release --held lo suelta.
 *   HTN8  quien reescribe un lugar respeta el candado: next no pisa un lugar trabado, y el lugar guardado se usa hasta
 *         el último segundo.
 * 🔴 Nada toca el HOME real: la máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HT_FILE = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
const HT = require(HT_FILE);
const G = require(path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: la coordinadora designada y viva, Ana, Uma y Otra vivas (este proceso), el perfil con el rol. */
function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-next-'));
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
  sess('s-otra', 'Otra');
  return { root, home, arnes, state };
}
// un proceso vivo que no es éste: el de una tarea pesada
function proc(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  return child.pid;
}
const memory = (pct) => () => ({ pct, why: pct == null ? 'sin comando' : null });
const envOf = (sid) => ({ CLAUDE_CODE_SESSION_ID: sid });
const takeAs = (m, sid, pid, pct, what = '204 suites de repo', now = Date.now()) => HT.take({ home: m.home, arnes: m.arnes, env: envOf(sid), pid, what, readMemory: memory(pct), now });
const keep = (m, sid, what, extra = {}) => HT.keepNext({ home: m.home, arnes: m.arnes, env: envOf(sid), what, priorityHead: null, ...extra });
const sids = (m, now) => HT.holders({ home: m.home, now }).map((h) => `${h.sid}${h.hold ? ' (guardado)' : ''}`).sort();
// Otra ya corre en un lugar; Ana corre en el otro, con la memoria que había al tomarlo
function twoRunning(t, m) {
  assert.strictEqual(takeAs(m, 's-otra', proc(t), 90).taken, true, 'Otra corre');
  const a = proc(t);
  const r = takeAs(m, 's-ana', a, 55, 'repetición del corpus');
  assert.strictEqual(r.taken, true, r.message);
  return a;
}
// el marcador del pipeline de una sesión con su pase lanzado hace unos minutos
function passMarker(m, sid, storyId) {
  const dir = path.join(m.state, 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ sessionId: sid, storyId, adversarial: { launchedAt: new Date(Date.now() - 5 * 60000).toISOString(), runId: 'wf_x' } }));
}
// el gancho del pase sin pipeline, con la memoria de juguete
function hook(m, sid) {
  const saved = process.env.TYCON_SUITE_TURN;
  process.env.TYCON_SUITE_TURN = '1';
  try {
    const r = G.responder({ tool_name: 'Workflow', tool_input: {}, session_id: sid }, {}, () => ({ ...G.lectores(m.home, Date.now()), memoria: memory(90), anotarEspera: () => false, salirDeLaFila: () => true }));
    return r ? { status: r.fila.status, message: r.salida ? r.salida.hookSpecificOutput.permissionDecisionReason || '' : '' } : { status: 'fuera', message: '' };
  } finally {
    if (saved === undefined) delete process.env.TYCON_SUITE_TURN; else process.env.TYCON_SUITE_TURN = saved;
  }
}

// 🔴 Falla con: la segunda tarea encadenada de una sesión salía con 77 (el otro lugar ocupado y la memoria debajo del
// piso), y no había cómo guardar el lugar para ella (el 14/12, dos veces).
test('HTN1 ChainedTasks_SecondKeepsThePlace @T-1123 — la segunda tarea de la sesión usa el lugar guardado', (t) => {
  // sin guardarlo: como antes, la segunda tarea compite por un segundo lugar y la memoria no alcanza
  const before = toy();
  const first = twoRunning(t, before);
  HT.release({ home: before.home, pid: first });
  const lost = takeAs(before, 's-ana', proc(t), 10, 'pruebas de lo tocado');
  assert.strictEqual(lost.ok, false, 'sin guardar el lugar, la segunda sale con 77');
  assert.match(lost.message, /memoria libre/);
  // guardándolo mientras corre la primera: al soltarla, el lugar queda de Ana, y su segunda tarea lo usa sin la memoria
  const m = toy();
  const a = twoRunning(t, m);
  const k = keep(m, 's-ana', 'pruebas de lo tocado');
  assert.strictEqual(k.ok, true, k.message);
  assert.match(k.message, /pruebas de lo tocado/);
  assert.match(k.message, /10 min/);
  HT.release({ home: m.home, pid: a });
  assert.deepStrictEqual(sids(m), ['s-ana (guardado)', 's-otra'], 'el lugar de Ana sigue tomado, sin proceso');
  const second = takeAs(m, 's-ana', proc(t), 10, 'pruebas de lo tocado');
  assert.deepStrictEqual([second.ok, second.taken], [true, true], second.message);
  assert.deepStrictEqual(sids(m), ['s-ana', 's-otra'], 'el lugar guardado pasó a la segunda tarea');
  // también sin otro corriendo: el lugar guardado es suyo aunque la coordinadora le haya dado el «arrancá» a otra
  const solo = toy();
  const p = proc(t);
  assert.strictEqual(takeAs(solo, 's-ana', p, 90).taken, true);
  assert.strictEqual(keep(solo, 's-ana', 'pruebas de lo tocado').ok, true);
  HT.release({ home: solo.home, pid: p });
  HT.noteWait(solo.home, 's-uma', '204 suites de repo', Date.now());
  assert.strictEqual(HT.grant({ home: solo.home, arnes: solo.arnes, env: envOf(COORD), to: 's-uma', priorityHead: null, readMemory: memory(10) }).ok, true);
  assert.strictEqual(takeAs(solo, 's-ana', proc(t), 10).taken, true, 'el lugar guardado no espera el «arrancá»');
});

// 🔴 Falla con: que la tarea que entró con el lugar guardado lo guarde de nuevo (la sesión se quedaría el turno sin fin).
test('HTN2 OneNextStepOnly @T-1123 — el lugar se guarda para un solo paso siguiente', (t) => {
  const m = toy();
  const a = twoRunning(t, m);
  assert.strictEqual(keep(m, 's-ana', 'pruebas de lo tocado').ok, true);
  // guardarlo dos veces mientras corre la primera cambia sólo para qué es
  const again = keep(m, 's-ana', 'portón acotado');
  assert.strictEqual(again.ok, true, again.message);
  HT.release({ home: m.home, pid: a });
  assert.match(HT.holders({ home: m.home }).find((h) => h.hold).what, /portón acotado/);
  const b = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', b, 10, 'portón acotado').taken, true);
  const third = keep(m, 's-ana', 'otra tarea más');
  assert.strictEqual(third.ok, false);
  assert.strictEqual(third.code, 2);
  assert.match(third.message, /un solo paso siguiente/);
  assert.match(third.message, /coordinadora/);
  // al soltar la segunda, el lugar se libera: no queda guardado
  HT.release({ home: m.home, pid: b });
  assert.deepStrictEqual(sids(m), ['s-otra']);
});

// 🔴 Falla con: guardar el lugar para un pase, dejar lanzar el pase de la sesión con su lugar guardado, o arrancar la
// segunda tarea con el pase de la misma sesión en vuelo.
test('HTN3 NoPassBesideHeavyRun @T-1123 — el lugar guardado nunca deja un pase y una ejecución grande a la vez', (t) => {
  const m = toy();
  const a = twoRunning(t, m);
  const forPass = keep(m, 's-ana', 'pase adversarial de la 9.9');
  assert.strictEqual(forPass.ok, false);
  assert.strictEqual(forPass.code, 2);
  assert.match(forPass.message, /pase/);
  assert.match(forPass.message, /reserva/);
  assert.ok(!HT.holders({ home: m.home }).some((h) => h.next), 'no quedó guardado');
  assert.strictEqual(keep(m, 's-ana', 'pruebas de lo tocado').ok, true);
  HT.release({ home: m.home, pid: a });
  // un pase no entra por el lugar guardado, aunque se pida con take
  const viaHold = takeAs(m, 's-ana', proc(t), 10, 'pase adversarial de la 9.9');
  assert.strictEqual(viaHold.ok, false, 'el pase no toma el lugar guardado');
  assert.match(viaHold.message, /no para un pase/);
  assert.deepStrictEqual(sids(m), ['s-ana (guardado)', 's-otra'], 'el lugar sigue guardado para su paso');
  // con el lugar guardado, el pase de la propia sesión frena (es una ejecución grande suya)
  const h = hook(m, 's-ana');
  assert.notStrictEqual(h.status, 'con-turno', h.message);
  assert.match(h.message, /pruebas de lo tocado/);
  // y si el pase de la sesión ya está en vuelo, la segunda tarea no arranca, aunque el lugar sea suyo
  passMarker(m, 's-ana', '9.9');
  const second = takeAs(m, 's-ana', proc(t), 90, 'pruebas de lo tocado');
  assert.strictEqual(second.ok, false);
  assert.match(second.message, /pase adversarial en vuelo/);
});

// 🔴 Falla con: un lugar guardado que no vence (frenaría la máquina), o que vence callado.
test('HTN4 HeldPlaceLapses_AndSaysSo @T-1123 — sin usarse en 10 minutos se libera solo, y se dice', (t) => {
  const m = toy();
  const p = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', p, 90).taken, true);
  assert.strictEqual(keep(m, 's-ana', 'pruebas de lo tocado').ok, true);
  const at = Date.now();
  HT.release({ home: m.home, pid: p, now: at });
  assert.deepStrictEqual(sids(m, at + HT.HOLD_MS - 1000), ['s-ana (guardado)'], 'vale hasta los 10 min');
  assert.strictEqual(HT.HOLD_MS, 10 * 60000);
  const later = at + HT.HOLD_MS + 1000;
  assert.deepStrictEqual(sids(m, later), [], 'a los 10 min ya no cuenta');
  // la toma siguiente lo dice: quién lo guardó, para qué, y que venció sin usarse
  const u = takeAs(m, 's-uma', proc(t), 90, '204 suites de repo', later);
  assert.strictEqual(u.taken, true, u.message);
  assert.match(u.note || '', /Ana/);
  assert.match(u.note || '', /pruebas de lo tocado/);
  assert.match(u.note || '', /venció sin usarse/);
  // la propia sesión que llega tarde también se entera de que lo perdió
  const late = toy();
  const q = proc(t);
  assert.strictEqual(takeAs(late, 's-ana', q, 90).taken, true);
  assert.strictEqual(keep(late, 's-ana', 'pruebas de lo tocado').ok, true);
  HT.release({ home: late.home, pid: q, now: at });
  const mine = takeAs(late, 's-ana', proc(t), 90, 'pruebas de lo tocado', later);
  assert.strictEqual(mine.taken, true);
  assert.match(mine.note || '', /venció sin usarse/);
});

// 🔴 Falla con: que otra sesión use el lugar guardado, o que no haya cómo soltarlo.
test('HTN5 HeldPlaceIsTheSessions @T-1123 — otra sesión no lo toma; lo suelta su sesión', (t) => {
  const m = toy();
  const a = twoRunning(t, m);
  assert.strictEqual(keep(m, 's-ana', 'pruebas de lo tocado').ok, true);
  HT.release({ home: m.home, pid: a });
  const held = HT.holders({ home: m.home }).find((h) => h.hold);
  // el proceso del lugar guardado es el de la sesión (vivo): una copia de antes lo ve corriendo y no lo saca
  assert.deepStrictEqual([held.pid, held.step], [process.pid, a]);
  const u = takeAs(m, 's-uma', proc(t), 90);
  assert.strictEqual(u.ok, false, 'el lugar guardado ocupa uno de los dos');
  assert.match(u.message, /Ya corren dos/);
  assert.match(u.message, /guarda el lugar para «pruebas de lo tocado»/);
  assert.match(u.message, /release --held/);
  // un proceso con el número del primer paso no se confunde con el lugar guardado: ni lo toma ni lo suelta
  const reuse = takeAs(m, 's-uma', a, 90);
  assert.strictEqual(reuse.ok, false, 'el número del primer paso no es el lugar guardado');
  HT.release({ home: m.home, pid: a });
  assert.deepStrictEqual(sids(m), ['s-ana (guardado)', 's-otra'], 'release --process del primer paso no lo suelta');
  // otra sesión no lo suelta; la suya sí
  assert.strictEqual(HT.releaseHeld({ home: m.home, env: envOf('s-uma') }), false);
  assert.strictEqual(HT.releaseHeld({ home: m.home, env: envOf('s-ana') }), true);
  assert.deepStrictEqual(sids(m), ['s-otra']);
});

// 🔴 Falla con: guardar un lugar que la sesión no tiene, pedir turno sin coordinadora, o que la reserva para una sesión
// que corre no diga cómo guardar su paso siguiente.
test('HTN6 KeepNeedsOwnRun @T-1123 — se guarda sólo con una ejecución propia corriendo', (t) => {
  const m = toy();
  const none = keep(m, 's-uma', 'pruebas de lo tocado');
  assert.deepStrictEqual([none.ok, none.code], [false, 2]);
  assert.match(none.message, /no tenés una ejecución grande corriendo/);
  assert.strictEqual(HT.keepNext({ home: m.home, arnes: m.arnes, env: {}, what: 'x', priorityHead: null }).code, 2, 'sin sesión no se sabe de quién es');
  const off = HT.keepNext({ home: m.home, arnes: m.arnes, env: { ...envOf('s-ana'), TYCON_SUITE_TURN: '0' }, what: 'x', priorityHead: null });
  assert.deepStrictEqual([off.ok, off.code], [true, 0]);
  assert.match(off.message, /sin coordinadora/);
  assert.strictEqual(keep(m, 's-ana', '').code, 2, 'falta para qué');
  // una sesión con prioridad en la fila va primero
  const p = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', p, 90).taken, true);
  const head = { sid: 's-uma', session: 'Uma', nombre: 'urgente', desde: Date.now(), what: '204 suites', pass: false };
  const pr = keep(m, 's-ana', 'pruebas de lo tocado', { priorityHead: head });
  assert.deepStrictEqual([pr.ok, pr.code], [false, 2]);
  assert.match(pr.message, /prioridad/);
  // la coordinadora que quiere reservarle el paso siguiente a una sesión que corre: que lo guarde ella
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: envOf(COORD), what: 'pruebas de lo tocado', to: 's-ana', priorityHead: null });
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /next --for/);
});

test('HTN7 KeepNext_Cli @T-1123 — next --for guarda el lugar desde la consola', (t) => {
  const m = toy();
  const p = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', p, 90).taken, true);
  // casa-de-prueba: la consola tiene que ver la misma máquina de juguete donde la prueba tomó el turno (toy())
  const env = { ...process.env, HOME: m.home, USERPROFILE: m.home, CLAUDE_CODE_SESSION_ID: 's-ana', TYCON_SUITE_TURN: '1', TYCON_TEMP_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0' };
  delete env.TYCON_STATE_DIR;
  delete env.CODEX_SESSION_ID;
  const ok = spawnSync(process.execPath, [HT_FILE, 'next', '--for', 'pruebas de lo tocado'], { env, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /pruebas de lo tocado/);
  assert.ok(HT.holders({ home: m.home }).some((h) => h.next && h.next.what === 'pruebas de lo tocado'));
  const bad = spawnSync(process.execPath, [HT_FILE, 'next'], { env, encoding: 'utf8' });
  assert.strictEqual(bad.status, 2);
  assert.match(bad.stderr, /falta --for/);
  HT.release({ home: m.home, pid: p });
  const rel = spawnSync(process.execPath, [HT_FILE, 'release', '--held'], { env, encoding: 'utf8' });
  assert.strictEqual(rel.status, 0, rel.stderr);
  assert.match(rel.stdout, /lugar guardado suelto/);
  assert.deepStrictEqual(sids(m), []);
});

// 🔴 Falla con: reescribir un lugar sin el candado (next podía pisar el turno que otra sesión acababa de publicar), o
// dejar de usar el lugar guardado en sus últimos segundos (la dueña competía contra su propio lugar).
test('HTN8 LockAndLastSecond @T-1123 — next respeta el candado; el lugar guardado se usa hasta el final', (t) => {
  const m = toy();
  const p = proc(t);
  assert.strictEqual(takeAs(m, 's-ana', p, 90).taken, true);
  const file = HT.slotFiles(m.home)[0];
  fs.mkdirSync(`${file}.evict`);
  const locked = keep(m, 's-ana', 'pruebas de lo tocado');
  assert.deepStrictEqual([locked.ok, locked.code], [false, 2]);
  assert.match(locked.message, /candado/);
  assert.ok(!HT.holders({ home: m.home }).some((h) => h.next), 'con el lugar trabado no escribe');
  fs.rmdirSync(`${file}.evict`);
  assert.strictEqual(keep(m, 's-ana', 'pruebas de lo tocado').ok, true);
  const at = Date.now();
  HT.release({ home: m.home, pid: p, now: at });
  // a un segundo de vencer, sigue siendo suyo
  const last = takeAs(m, 's-ana', proc(t), 10, 'pruebas de lo tocado', at + HT.HOLD_MS - 1000);
  assert.deepStrictEqual([last.ok, last.taken], [true, true], last.message);
});
