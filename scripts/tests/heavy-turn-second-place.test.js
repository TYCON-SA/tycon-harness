'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (reservas y «arrancá» recién puestos).
/**
 * heavy-turn-second-place.test.js — el segundo trabajo pesado al lado de la reserva de otra sesión (T-1015).
 *
 * El 12/12 el dueño decidió dos trabajos pesados a la vez por máquina con la memoria libre en 40 % o más. El aviso de la
 * coordinadora decía «hay lugar para una segunda», pero la reserva de una sesión ocupaba la máquina entera: `grant` no
 * se daba con la reserva puesta, `take` frenaba a todas las demás y `reserve --replace` le sacaba el turno a la dueña.
 * Ahora la reserva ocupa un lugar y la coordinadora da el otro, con la memoria en el piso (el de la configuración, 40 %
 * de fábrica). Debajo del piso, o sin poder medirla, todo sigue de a uno.
 *
 *   HTS1  con memoria, el «arrancá» da el segundo lugar al lado de la reserva; la dueña toma el suyo igual; una tercera no.
 *   HTS2  debajo del piso, o sin poder medir la memoria, no hay segundo lugar: todo sigue como antes.
 *   HTS3  al lado de un pase en vuelo no va una ejecución grande, ni un pase al lado de lo reservado para otra cosa.
 *   HTS5  el segundo lugar saca un lugar vencido; la reserva propia de la coordinadora también conserva su lugar.
 *   HTS4  el piso es el de la configuración: 40 % de fábrica, la máquina lo cambia.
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
const G = require(path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'));
const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';
const GB = 1024 ** 3;

/** Una máquina de juguete: la coordinadora designada y viva, Ana, Uma y Otra vivas (este proceso), el perfil con el rol. */
function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-second-'));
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
  return { root, home, arnes };
}
function machine(m, coordination) {
  const file = TC.rutaMaquina(m.home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ coordination }));
}
// un proceso vivo que no es éste: el lugar de otra ejecución grande
function otherProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  return child.pid;
}
const memory = (pct) => { const f = () => { f.calls += 1; return { pct, why: pct == null ? 'sin comando' : null }; }; f.calls = 0; return f; };
const coordEnv = { CLAUDE_CODE_SESSION_ID: COORD };
const reserveFor = (m, to, what) => {
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: coordEnv, what, to, priorityHead: null });
  assert.strictEqual(r.ok, true, r.message);
};
const grantTo = (m, to, pct) => HT.grant({ home: m.home, arnes: m.arnes, env: coordEnv, to, priorityHead: null, readMemory: memory(pct) });
const takeAs = (m, sid, pid, pct) => HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: sid }, pid, what: '204 suites de repo', readMemory: memory(pct) });
const waitFor = (m, sid, what) => HT.noteWait(m.home, sid, what, Date.now());
// el gancho del pase sin pipeline, con la memoria de juguete
function hook(m, sid, pct) {
  const saved = process.env.TYCON_SUITE_TURN;
  process.env.TYCON_SUITE_TURN = '1';
  try {
    const r = G.responder({ tool_name: 'Workflow', tool_input: {}, session_id: sid }, {}, () => ({ ...G.lectores(m.home, Date.now()), memoria: memory(pct), anotarEspera: () => false, salirDeLaFila: () => true }));
    return r ? { status: r.fila.status, message: r.salida ? r.salida.hookSpecificOutput.permissionDecisionReason || '' : '' } : { status: 'fuera', message: '' };
  } finally {
    if (saved === undefined) delete process.env.TYCON_SUITE_TURN; else process.env.TYCON_SUITE_TURN = saved;
  }
}

// 🔴 mutación: que `grant` siga negándose con la reserva de otra sesión (el 12/12), que `take` frene al segundo lugar, o
// que el segundo lugar le saque el suyo a la dueña de la reserva.
test('HTS1 BesideReserve_GrantGivesSecondPlace @T-1015 — con memoria, el «arrancá» da el segundo lugar al lado de la reserva', (t) => {
  const m = toy();
  reserveFor(m, 's-uma', 'revisores de la 9.9');
  waitFor(m, 's-ana', '204 suites de repo');
  // la coordinadora da el segundo lugar: lo dice, con la memoria y el piso
  const g = grantTo(m, 's-ana', 55);
  assert.strictEqual(g.ok, true, g.message);
  assert.match(g.message, /segundo lugar, al lado de la reserva de Uma \(memoria libre 55 %, piso 40 %, de fábrica\)/);
  // Ana lo toma, aunque la reserva sea de Uma
  const a = takeAs(m, 's-ana', process.pid, 55);
  assert.deepStrictEqual([a.ok, a.taken], [true, true], a.message);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => [h.sid, Boolean(h.second)]), [['s-ana', true]]);
  // Uma, la dueña de la reserva, toma su lugar sin que la memoria la frene: el lugar de la reserva es suyo
  const umaPid = otherProcess(t);
  const u = takeAs(m, 's-uma', umaPid, 10);
  assert.deepStrictEqual([u.ok, u.taken], [true, true], u.message);
  assert.deepStrictEqual(HT.holders({ home: m.home }).map((h) => h.sid).sort(), ['s-ana', 's-uma']);
  // una tercera no entra: ni por la reserva, ni con dos corriendo
  const o = takeAs(m, 's-otra', otherProcess(t), 90);
  assert.strictEqual(o.ok, false);
  assert.match(o.message, /reservado para «revisores de la 9\.9» de Uma/);
  // con la ejecución de Uma corriendo bajo su reserva, el segundo lugar sigue siendo uno solo: se da a Otra sólo si Ana
  // no corre
  const v = toy();
  reserveFor(v, 's-uma', 'revisores de la 9.9');
  const umaRun = otherProcess(t);
  assert.strictEqual(takeAs(v, 's-uma', umaRun, 10).taken, true, 'la dueña corre con su reserva');
  assert.strictEqual(grantTo(v, 's-ana', 55).ok, true, 'la ejecución de la dueña es la de la reserva: queda el otro lugar');
  assert.strictEqual(takeAs(v, 's-ana', process.pid, 55).taken, true);
  const third = grantTo(v, 's-otra', 90);
  assert.strictEqual(third.ok, false);
  assert.match(third.message, /ya hay dos trabajos pesados: la reserva y Ana/);
});

// 🔴 mutación: dar el segundo lugar debajo del piso o sin medir la memoria (es un extra), o no volver a mirarla al tomarlo.
test('HTS2 BesideReserve_LowMemory_OneAtATime @T-1015 — debajo del piso, o sin poder medirla, todo sigue de a uno', () => {
  const m = toy();
  reserveFor(m, 's-uma', 'revisores de la 9.9');
  const low = grantTo(m, 's-ana', 35);
  assert.strictEqual(low.ok, false);
  assert.strictEqual(low.code, 2);
  assert.match(low.message, /No doy el «arrancá»: ya hay turno reservado para «revisores de la 9\.9» de Uma/);
  assert.match(low.message, /la memoria libre está en 35 % \(piso 40 %, de fábrica\)/);
  assert.match(low.message, /se lo das cuando la reserva se suelte/);
  const blind = grantTo(m, 's-ana', null);
  assert.strictEqual(blind.ok, false);
  assert.match(blind.message, /no pude medir la memoria libre/);
  // sin «arrancá», Ana sigue frenada por la reserva como siempre
  const a = takeAs(m, 's-ana', process.pid, 90);
  assert.strictEqual(a.ok, false);
  assert.match(a.message, /reservado para «revisores de la 9\.9» de Uma/);
  // con el segundo lugar dado y la memoria que bajó antes de tomarlo: no lo toma, y dice por qué
  assert.strictEqual(grantTo(m, 's-ana', 55).ok, true);
  const late = takeAs(m, 's-ana', process.pid, 30);
  assert.strictEqual(late.ok, false);
  assert.match(late.message, /el segundo lugar que te dio la coordinadora ya no está: la memoria libre está en 30 %/);
  assert.deepStrictEqual(HT.holders({ home: m.home }), []);
  // el «arrancá» que la memoria no dejó tomar queda marcado: al vencer no la saca de la fila (modelo HeavyTurn.tla, T4)
  const marked = HT.grantsWritten({ home: m.home }).filter((g) => g.to === 's-ana');
  assert.deepStrictEqual(marked.map((g) => Number.isFinite(g.memoryBlocked)), [true]);
});

// 🔴 mutación: dar una ejecución grande al lado de una reserva para un pase (T-853), lanzar un pase con el «arrancá» de
// segundo lugar, o dar el pase extra al lado de una reserva para otra cosa (frenaría a su dueña).
test('HTS3 BesideReserve_NoPassBesideOtherWork @T-1015 — al lado de un pase no va una ejecución grande, ni un pase al lado de otra cosa', () => {
  const m = toy();
  // la reserva para el pase de Uma, que todavía no arrancó, cuenta como una ejecución grande: hay segundo lugar (T-1217)
  reserveFor(m, 's-uma', 'pase adversarial (Workflow)');
  const g = grantTo(m, 's-ana', 90);
  assert.strictEqual(g.ok, true, g.message);
  // con el pase en vuelo, no hay segundo lugar para una ejecución grande
  const b = HT.besideReserve({ home: m.home, arnes: m.arnes, env: coordEnv, reserve: HT.reserveInForce({ home: m.home }), readMemory: memory(90), passInFlight: { sid: 's-uma' } });
  assert.strictEqual(b.open, false);
  assert.match(b.why, /un pase que ya está en vuelo, y una ejecución grande no va al lado de un pase/);
  // la reserva para revisores de Uma: lo reservado puede ser una ejecución grande, y el pase de Otra no va a su lado
  // (el extra frenaría a Uma cuando lance su portón)
  const v = toy();
  reserveFor(v, 's-uma', 'revisores de la 9.9');
  const ex = HT.extraPass({ home: v.home, arnes: v.arnes, env: coordEnv, to: 's-otra', readMemory: memory(55), totalMemory: 16 * GB, priorityHead: null });
  assert.strictEqual(ex.ok, false);
  assert.match(ex.message, /Lo reservado puede ser una ejecución grande, y un pase no va a su lado/);
  assert.strictEqual(hook(v, 's-otra', 55).status, 'freno', 'sin extra, el gancho la frena como siempre');
  // la que espera un pase no recibe el «arrancá» de segundo lugar: se le dice que va con el extra
  const p = toy();
  reserveFor(p, 's-uma', 'revisores de la 9.9');
  waitFor(p, 's-ana', 'pase adversarial (Workflow)');
  const anaPass = grantTo(p, 's-ana', 55);
  assert.strictEqual(anaPass.ok, false);
  assert.match(anaPass.message, /Ana espera un pase: al lado de la reserva va con el pase extra \(heavy-turn\.js extra-pass --to s-ana\)/);
  // un «arrancá» de segundo lugar no lanza un pase
  const w = toy();
  reserveFor(w, 's-uma', 'revisores de la 9.9');
  assert.strictEqual(grantTo(w, 's-ana', 55).ok, true);
  const launch = hook(w, 's-ana', 55);
  assert.strictEqual(launch.status, 'freno');
  assert.match(launch.message, /Tu «arrancá» es el segundo lugar para una ejecución grande, no para un pase/);
});

// 🔴 mutación: dejar el 50 % de antes, o un piso fijo que no lee la configuración.
test('HTS4 SecondFloor_FromConfig40 @T-1015 — el piso es el de la configuración: 40 % de fábrica, la máquina lo cambia', () => {
  const m = toy();
  assert.deepStrictEqual(HT.secondTurnFloor({ home: m.home, env: {}, arnes: m.arnes }), { value: 40, origin: 'sin-valor', problem: null });
  // el de fábrica es uno solo: el de la configuración y el de heavy-turn.js (si el lector cae) coinciden
  assert.strictEqual(TC.coordinacion(TC.cargar({ home: m.home, env: {}, arnes: m.arnes })).second_heavy_min_free_pct.value, HT.SECOND_HEAVY_MIN_FREE_PCT);
  reserveFor(m, 's-uma', 'revisores de la 9.9');
  assert.strictEqual(grantTo(m, 's-ana', 45).ok, true, 'con 45 % entra: el piso es 40');
  // la máquina lo sube: con 45 % ya no entra, y dice de dónde sale el piso
  const v = toy();
  machine(v, { second_heavy_min_free_pct: 55 });
  reserveFor(v, 's-uma', 'revisores de la 9.9');
  const g = grantTo(v, 's-ana', 45);
  assert.strictEqual(g.ok, false);
  assert.match(g.message, /piso 55 %, de esta máquina/);
});

// 🔴 mutación: publicar el segundo lugar sin sacar un lugar vencido (queda trabado), o que la coordinadora, con su reserva
// sin --to, quede frenada por el segundo lugar que ella misma dio.
test('HTS5 BesideReserve_StaleSlot_CoordinatorOwnReserve @T-1015 — saca el lugar vencido; la reserva propia conserva su lugar', () => {
  const m = toy();
  // un portón que murió sin soltar dejó el primer lugar escrito
  fs.mkdirSync(path.dirname(HT.slotFiles(m.home)[0]), { recursive: true });
  fs.writeFileSync(HT.slotFiles(m.home)[0], JSON.stringify({ pid: 2147483646, sid: 's-z', session: 'Zoe', what: '204 suites de repo', at: Date.now() - 60000 }));
  reserveFor(m, 's-uma', 'revisores de la 9.9');
  assert.strictEqual(grantTo(m, 's-ana', 55).ok, true);
  const a = takeAs(m, 's-ana', process.pid, 55);
  assert.deepStrictEqual([a.ok, a.taken], [true, true], a.message);
  // la coordinadora reserva para lo suyo, sin --to, y da el segundo lugar a Ana; después toma el suyo con poca memoria
  const v = toy();
  const r = HT.reserve({ home: v.home, arnes: v.arnes, env: coordEnv, what: 'revisores', priorityHead: null });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(grantTo(v, 's-ana', 55).ok, true);
  assert.strictEqual(takeAs(v, 's-ana', process.pid, 55).taken, true);
  const slot = HT.holders({ home: v.home })[0];
  assert.deepStrictEqual([slot.second, slot.beside], [true, COORD], 'el lugar dice de qué reserva es');
  const c = HT.take({ home: v.home, arnes: v.arnes, env: coordEnv, pid: 2147483645, what: '204 suites de repo', readMemory: memory(10) });
  assert.strictEqual(c.ok, true, c.message);
});
