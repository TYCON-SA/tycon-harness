'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (turnos y esperas recién anotados).
/**
 * heavy-turn-second-rule.test.js — la regla del segundo turno, una sola, y la fila al liberarse el turno (T-1176).
 *
 * El 14/12, con una ejecución grande corriendo y la memoria sobre el piso, el aviso de la coordinadora mandaba reservar
 * el segundo turno para el Workflow de una sesión, y `reserve` lo negaba porque ya corría otra. El «arrancá» sí se daba,
 * y el pase entraba al lado de la ejecución grande. Ese mismo día una sesión encadenó otra tanda con el turno libre unos
 * segundos, aunque otra esperaba en la fila desde hacía media hora. Ahora:
 *
 *   HTS1  grant no da el segundo lugar a la que espera un pase; a la que espera una ejecución grande, sí.
 *   HTS2  con el turno libre, quien no está en la fila no se adelanta a la que espera: sale 77 y queda anotada detrás.
 *         La coordinadora no frena; sin nadie en la fila, toma como siempre.
 *   HTS3  lo mismo con el segundo lugar libre y memoria de sobra.
 *   HTS4  next no guarda el lugar con otra esperando en la fila.
 *   HTS5  la fila no cuenta a una sesión cerrada ni a la que dejó vencer su «arrancá».
 *   HTS6  la espera declarada con la nota (--kind turno) también es fila; las pruebas del empuje la respetan sin anotarse.
 *   HTS7  la coordinadora guarda su lugar con next aunque haya fila.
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
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: la coordinadora designada y viva, Ana, Uma y Otra vivas (este proceso), el perfil con el rol. */
function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-second-rule-'));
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
const takeAs = (m, sid, pid, pct, what = '204 suites de repo') => HT.take({ home: m.home, arnes: m.arnes, env: envOf(sid), pid, what, readMemory: memory(pct) });
const waitFile = (m, sid) => path.join(m.state, 'coordination', 'suite-waits', `${sid}.json`);
function wait(m, sid, what, minutesAgo = 30) {
  fs.mkdirSync(path.dirname(waitFile(m, sid)), { recursive: true });
  fs.writeFileSync(waitFile(m, sid), JSON.stringify({ sid, what, at: Date.now() - minutesAgo * 60000 }));
}
const grantTo = (m, to) => HT.grant({ home: m.home, arnes: m.arnes, env: envOf(COORD), to, priorityHead: null, readMemory: memory(62) });

test('HTS1 Grant_NoSecondPlaceForAPass @T-1176 — el «arrancá» al lado de una ejecución grande no es para un pase', (t) => {
  const m = toy();
  assert.strictEqual(takeAs(m, 's-uma', proc(t), 90).taken, true, 'Uma corre');
  wait(m, 's-ana', 'pase adversarial (Workflow)');
  const no = grantTo(m, 's-ana');
  assert.strictEqual(no.code, 2, no.message);
  assert.match(no.message, /No doy el «arrancá»: corre Uma .*Ana espera «pase adversarial \(Workflow\)»: un pase no va al lado de una ejecución grande\. Cuando termine, reservale el turno/);
  assert.ok(!fs.existsSync(path.join(m.state, 'coordination', 'suite-grant.json')), 'no quedó un «arrancá» escrito');
  wait(m, 's-ana', 'test-changed: 40 suite(s)');
  const ok = grantTo(m, 's-ana');
  assert.strictEqual(ok.code, 0, ok.message);
  // la regla es una sola, la que usa el aviso
  assert.strictEqual(HT.secondTurnBlocked({ what: 'pase adversarial (Workflow)' }), 'un pase no va al lado de una ejecución grande');
  assert.strictEqual(HT.secondTurnBlocked({ what: 'x', pass: true }), 'un pase no va al lado de una ejecución grande');
  assert.strictEqual(HT.secondTurnBlocked({ what: 'test-changed: 40 suite(s)' }), null);
});

test('HTS2 Take_FreeTurn_RespectsTheQueue @T-1176 — quien no está en la fila no se adelanta a la que espera', (t) => {
  const m = toy();
  wait(m, 's-ana', 'pase adversarial (Workflow)');
  const r = takeAs(m, 's-otra', proc(t), 90, 'test-changed: 229 suite(s)');
  assert.strictEqual(r.ok, false, 'no toma el turno libre');
  assert.match(r.message, /El turno de las ejecuciones grandes está libre\. En la fila espera Ana \(desde las \d\d:\d\d\): el turno que se libera es para la fila/);
  assert.ok(fs.existsSync(waitFile(m, 's-otra')), 'Otra quedó anotada detrás');
  assert.deepStrictEqual(HT.holders({ home: m.home }), [], 'nadie tomó el turno');
  // la coordinadora reparte el turno: no la frena la fila
  assert.strictEqual(takeAs(m, COORD, proc(t), 90).taken, true, 'la coordinadora toma');
});

test('HTS2b Take_EmptyQueue_TakesAsAlways @T-1176 — sin nadie en la fila, el turno libre se toma como siempre', (t) => {
  const m = toy();
  assert.strictEqual(takeAs(m, 's-otra', proc(t), 90).taken, true);
});

test('HTS3 Take_SecondPlace_RespectsTheQueue @T-1176 — con el segundo lugar libre, la fila va primero', (t) => {
  const m = toy();
  assert.strictEqual(takeAs(m, 's-uma', proc(t), 90).taken, true, 'Uma corre');
  wait(m, 's-ana', 'test-changed: 40 suite(s)');
  const r = takeAs(m, 's-otra', proc(t), 90, 'test-changed: 229 suite(s)');
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Hay lugar para una segunda, pero: En la fila espera Ana/);
  // con su «arrancá», Ana sí entra
  assert.strictEqual(grantTo(m, 's-ana').code, 0);
  assert.strictEqual(takeAs(m, 's-ana', proc(t), 90, 'test-changed: 40 suite(s)').taken, true);
});

test('HTS4 KeepNext_NotWithSomeoneQueued @T-1176 — next no guarda el lugar con otra esperando', (t) => {
  const m = toy();
  assert.strictEqual(takeAs(m, 's-otra', proc(t), 90, 'repetición del corpus').taken, true);
  wait(m, 's-ana', 'pase adversarial (Workflow)');
  const r = HT.keepNext({ home: m.home, arnes: m.arnes, env: envOf('s-otra'), what: 'test-changed', priorityHead: null });
  assert.strictEqual(r.code, 2, r.message);
  assert.match(r.message, /^next: en la fila espera Ana \(desde las \d\d:\d\d\): cuando termine lo tuyo, el turno va para la fila; no guardo el lugar/);
  fs.unlinkSync(waitFile(m, 's-ana'));
  assert.strictEqual(HT.keepNext({ home: m.home, arnes: m.arnes, env: envOf('s-otra'), what: 'test-changed', priorityHead: null }).code, 0);
});

test('HTS5 QueueAhead_SkipsClosedAndLapsedGrant @T-1176 — una sesión cerrada o con su «arrancá» vencido no frena', () => {
  const m = toy();
  wait(m, 's-cerrada', 'test-changed: 5 suite(s)');
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-otra', Date.now()), [], 'la sesión cerrada no cuenta');
  wait(m, 's-ana', 'test-changed: 5 suite(s)', 30);
  fs.writeFileSync(path.join(m.state, 'coordination', 'suite-grant.json'), JSON.stringify({ to: 's-ana', by: COORD, at: Date.now() - 20 * 60000 }));
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-otra', Date.now()), [], 'el «arrancá» vencido la pasa detrás');
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-ana', Date.now()), [], 'la propia espera no cuenta');
  // con la nota vieja y el «arrancá» vencido, la espera anotada después dice que volvió a pedir: está en la fila
  const doing = path.join(m.state, 'doing');
  fs.mkdirSync(doing, { recursive: true });
  const old = new Date(Date.now() - 30 * 60000).toISOString();
  fs.writeFileSync(path.join(doing, 's-ana.json'), JSON.stringify({ at: old, waitingFor: 'turno de suite', waitingSince: old, waitingKind: 'turno' }));
  wait(m, 's-ana', 'test-changed: 5 suite(s)', 5);
  assert.deepStrictEqual(HT.queueAhead(m.home, 's-otra', Date.now()).map((w) => w.session), ['Ana']);
});

test('HTS6 QueueAhead_CountsTheDeclaredWait @T-1176 — la espera declarada con la nota también es fila, como en el aviso', (t) => {
  const m = toy();
  const doing = path.join(m.state, 'doing');
  fs.mkdirSync(doing, { recursive: true });
  const since = new Date(Date.now() - 20 * 60000).toISOString();
  fs.writeFileSync(path.join(doing, 's-ana.json'), JSON.stringify({ text: 'implementar', at: since, waitingFor: 'turno de suite', waitingSince: since, waitingKind: 'turno' }));
  const r = takeAs(m, 's-otra', proc(t), 90, 'test-changed: 229 suite(s)');
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /En la fila espera Ana/);
  // las pruebas del empuje (enqueue: false) respetan la fila sin anotarse, y no dicen que quedaron anotadas
  fs.unlinkSync(waitFile(m, 's-otra'));
  const e = HT.take({ home: m.home, arnes: m.arnes, env: envOf('s-uma'), pid: proc(t), what: 'x', readMemory: memory(90), enqueue: false });
  assert.strictEqual(e.ok, false);
  assert.doesNotMatch(e.message, /Quedaste anotada/);
  assert.ok(!fs.existsSync(waitFile(m, 's-uma')), 'no se anotó');
});

test('HTS7 KeepNext_CoordinatorNotHeld @T-1176 — la coordinadora guarda su lugar aunque haya fila', (t) => {
  const m = toy();
  assert.strictEqual(takeAs(m, COORD, proc(t), 90, 'repetición del corpus').taken, true);
  wait(m, 's-ana', 'test-changed: 5 suite(s)');
  const r = HT.keepNext({ home: m.home, arnes: m.arnes, env: envOf(COORD), what: 'test-changed', priorityHead: null });
  assert.strictEqual(r.code, 0, r.message);
});
