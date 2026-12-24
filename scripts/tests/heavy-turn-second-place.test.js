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
// las casas de juguete se borran al terminar el archivo: el corredor cuenta lo que queda en la carpeta temporal
const TOYS = [];
test.after(() => { for (const r of TOYS) fs.rmSync(r, { recursive: true, force: true }); });
function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-second-'));
  TOYS.push(root);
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

// ── El tope de ejecuciones grandes a la vez, configurable (decisión 134): coordination.max_heavy_runs ───────────────
// De fábrica van dos; la máquina o el perfil lo cambian. De la segunda en adelante, cada una con la memoria en el piso.
const corre = (m, sid, pid, pct) => {
  const g = grantTo(m, sid, pct);
  assert.strictEqual(g.ok, true, `${sid}: ${g.message}`);
  const r = takeAs(m, sid, pid, pct);
  assert.deepStrictEqual([r.ok, r.taken], [true, true], `${sid}: ${r.message}`);
};

// 🔴 mutación: el tope fijo en dos aunque la máquina diga tres, la tercera sin mirar la memoria, o el de fábrica que no es 2.
test('HTS6 MaxHeavyRuns_TresConMemoria — decisión 134: con el tope en 3 entra una tercera con memoria; sin el tope, no', (t) => {
  const m = toy();
  assert.deepStrictEqual(HT.heavyRunLimit({ home: m.home, env: {}, arnes: m.arnes }), { value: 2, origin: 'sin-valor', problem: null });
  machine(m, { max_heavy_runs: 3 });
  assert.deepStrictEqual(HT.heavyRunLimit({ home: m.home, env: {}, arnes: m.arnes }).value, 3);
  corre(m, 's-ana', otherProcess(t), 90);
  corre(m, 's-uma', otherProcess(t), 55);
  // la tercera también con la memoria en el piso: debajo, no
  const baja = grantTo(m, 's-otra', 30);
  assert.strictEqual(baja.ok, false);
  corre(m, 's-otra', otherProcess(t), 55);
  assert.strictEqual(HT.holders({ home: m.home }).length, 3);
  // una cuarta no entra: los tres lugares están ocupados
  const cuarta = HT.take({ home: m.home, arnes: m.arnes, env: coordEnv, pid: otherProcess(t), what: '204 suites de repo', readMemory: memory(90) });
  assert.strictEqual(cuarta.ok, false);
  assert.match(cuarta.message, /tres ejecuciones grandes|3 ejecuciones grandes|los 3 lugares/);
  // de fábrica, con dos corriendo, la tercera no entra
  const v = toy();
  corre(v, 's-ana', otherProcess(t), 90);
  corre(v, 's-uma', otherProcess(t), 55);
  const tercera = grantTo(v, 's-otra', 90);
  assert.strictEqual(tercera.ok, false);
  assert.match(tercera.message, /los dos lugares están ocupados/);
});

// 🔴 mutación: el tope en 1 que deja entrar una segunda, o bajar el tope con tres corriendo que esconde la tercera (y
//    daría otro lugar encima de las que ya corren).
test('HTS7 MaxHeavyRuns_UnoYBajarElTope — decisión 134: con 1 no hay segunda; bajarlo no esconde las que corren', (t) => {
  const m = toy();
  machine(m, { max_heavy_runs: 1 });
  corre(m, 's-ana', otherProcess(t), 90);
  assert.strictEqual(grantTo(m, 's-uma', 90).ok, false, 'con el tope en 1, no hay segunda');
  const v = toy();
  machine(v, { max_heavy_runs: 3 });
  corre(v, 's-ana', otherProcess(t), 90);
  corre(v, 's-uma', otherProcess(t), 55);
  corre(v, 's-otra', otherProcess(t), 55);
  machine(v, { max_heavy_runs: 2 });
  assert.strictEqual(HT.holders({ home: v.home }).length, 3, 'las tres siguen a la vista');
  const otra = HT.take({ home: v.home, arnes: v.arnes, env: coordEnv, pid: otherProcess(t), what: '204 suites de repo', readMemory: memory(90) });
  assert.strictEqual(otra.ok, false, otra.message);
});

// 🔴 mutación: la coordinadora que con dos corriendo no ofrece la tercera aunque el tope sea 3, o que la ofrece de fábrica.
test('HTS9 MaxHeavyRuns_LoVeLaCoordinadora — decisión 134: con dos corriendo, el lugar extra se ofrece sólo con el tope en 3', (t) => {
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const dos = (m) => {
    const files = HT.slotFiles(m.home);
    fs.mkdirSync(path.dirname(files[0]), { recursive: true });
    fs.writeFileSync(files[0], JSON.stringify({ pid: otherProcess(t), sid: 's-ana', session: 'Ana', what: '204 suites de repo', at: Date.now() - 600000 }));
    fs.writeFileSync(files[1], JSON.stringify({ pid: otherProcess(t), sid: 's-uma', session: 'Uma', what: '129 suites de repo', at: Date.now() - 300000 }));
  };
  const turno = (m) => C.status({ home: m.home, arnes: m.arnes, env: {}, readMemory: memory(60) }).secondTurn;
  const fabrica = toy();
  dos(fabrica);
  assert.deepStrictEqual([turno(fabrica).open, turno(fabrica).limit], [false, 2]);
  const tres = toy();
  machine(tres, { max_heavy_runs: 3 });
  dos(tres);
  assert.deepStrictEqual([turno(tres).open, turno(tres).limit, turno(tres).freePct], [true, 3, 60]);
  // el renglón de estado lo dice: con dos corriendo y el tope en 3, hay otro lugar; de fábrica, nada nuevo
  const turnoDe = (m) => C.statusText(C.status({ home: m.home, arnes: m.arnes, env: {}, readMemory: memory(60) })).split('\n').find((l) => l.startsWith('Turno de tarea pesada:'));
  assert.match(turnoDe(tres), /Ana.* y .*Uma.*; otro lugar libre \(memoria libre 60 %/);
  assert.doesNotMatch(turnoDe(fabrica), /lugar libre|segundo turno/);
  // con el tope en 1 y una corriendo, el renglón dice el tope, no que la memoria no se pudo medir
  const uno = toy();
  machine(uno, { max_heavy_runs: 1 });
  const f = HT.slotFiles(uno.home);
  fs.mkdirSync(path.dirname(f[0]), { recursive: true });
  fs.writeFileSync(f[0], JSON.stringify({ pid: otherProcess(t), sid: 's-ana', session: 'Ana', what: '204 suites de repo', at: Date.now() - 600000 }));
  const s = C.status({ home: uno.home, arnes: uno.arnes, env: {}, readMemory: memory(60) });
  assert.deepStrictEqual([s.secondTurn.open, s.secondTurn.closedBy], [false, 'tope']);
  const renglon = C.statusText(s).split('\n').find((l) => l.startsWith('Turno de tarea pesada:'));
  assert.match(renglon, /va una ejecución grande por vez/);
  assert.doesNotMatch(renglon, /no pude medir/);
});

// 🔴 mutación: una clave rota que deja la máquina sin tope, o que no dice que usa el de fábrica.
test('HTS8 MaxHeavyRuns_ClaveRota_UsaDos — decisión 134: un valor fuera de rango usa 2 y lo dice', () => {
  const m = toy();
  machine(m, { max_heavy_runs: 12 });
  const l = HT.heavyRunLimit({ home: m.home, env: {}, arnes: m.arnes });
  assert.strictEqual(l.value, 2);
  assert.ok(l.problem, 'dice por qué no usa el de la máquina');
  // la coordinadora también lo dice, no aplica callada la de fábrica
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const s = C.status({ home: m.home, arnes: m.arnes, env: {}, readMemory: memory(60) });
  assert.strictEqual(s.secondTurn.limit, 2);
  assert.ok((s.problems || []).some((p) => /el tope de ejecuciones grandes/.test(p)), JSON.stringify(s.problems));
});

// 🔴 mutación: el aviso de la fila que con dos corriendo y tope 3 no ofrece la tercera, o que la ofrece de fábrica.
test('HTS11 MaxHeavyRuns_ElAvisoDeLaFila — decisión 134: con dos corriendo y alguien esperando, «hay lugar para otra» sólo con el tope en 3', (t) => {
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const aviso = (max) => {
    const m = toy();
    if (max) machine(m, { max_heavy_runs: max });
    const files = HT.slotFiles(m.home);
    fs.mkdirSync(path.dirname(files[0]), { recursive: true });
    fs.writeFileSync(files[0], JSON.stringify({ pid: otherProcess(t), sid: 's-uma', session: 'Uma', what: '204 suites de repo', at: Date.now() - 600000 }));
    fs.writeFileSync(files[1], JSON.stringify({ pid: otherProcess(t), sid: 's-otra', session: 'Otra', what: '129 suites de repo', at: Date.now() - 300000 }));
    // Ana espera turno, sin trabajar: libre desde que anotó la espera
    const desde = new Date(Date.now() - 600000).toISOString();
    const anaFile = path.join(m.home, '.claude', 'sessions', 's-ana.json');
    fs.writeFileSync(anaFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(anaFile, 'utf8')), status: 'idle', statusUpdatedAt: Date.now() - 1800000 }));
    const doing = path.join(stateDir(m.home), 'doing');
    fs.mkdirSync(doing, { recursive: true });
    fs.writeFileSync(path.join(doing, 's-ana.json'), JSON.stringify({ text: 'implementar la historia', at: desde, waitingFor: 'turno de suite', waitingSince: desde, waitingKind: 'turno' }));
    return C.capNotice({ home: m.home, arnes: m.arnes, env: {}, sessionId: COORD, readMemory: memory(62) });
  };
  const fabrica = aviso(null);
  assert.match(fabrica, /Coordinación: corren .*Uma.* y .*Otra.*; cuando termine una, sigue Ana\./);
  assert.doesNotMatch(fabrica, /hay lugar para otra/);
  assert.match(aviso(3), /Coordinación: corren .*Uma.* y .*Otra.*; hay lugar para otra \(memoria libre 62 %, piso 40 %\): dale el «arrancá» a Ana/);
});

// 🔴 mutación: la reserva que no cuenta como un lugar del tope, o el tope que no se lee al lado de una reserva.
test('HTS10 MaxHeavyRuns_LaReservaEsUnLugar — decisión 134: con la reserva y otra corriendo, entra una más sólo con el tope en 3', (t) => {
  const reserva = { what: '204 suites de repo', sid: 's-ana' };
  const ajena = [{ sid: 's-uma', session: 'Uma', what: '129 suites de repo', pid: otherProcess(t) }];
  const al = (max, running) => {
    const m = toy();
    if (max) machine(m, { max_heavy_runs: max });
    return HT.besideReserve({ home: m.home, env: {}, arnes: m.arnes, reserve: reserva, readMemory: memory(60), running, passInFlight: false });
  };
  assert.match(al(1, []).why, /la reserva ya ocupa el lugar/);
  assert.strictEqual(al(null, []).open, true, 'de fábrica, la reserva sola deja el otro lugar');
  assert.match(al(null, ajena).why, /ya hay dos trabajos pesados/, 'de fábrica, la reserva y otra llenan los dos');
  assert.strictEqual(al(3, ajena).open, true, 'con 3, entra una más');
});

test('HTS12 MaxHeavyRuns_PorQueNoEntra_ElTexto — decisión 134: el tope dice cuántas van, y sin heavy-turn.js no se calla', () => {
  // 🔴 rojo si: con el tope lleno el texto dice «no pude medir» o no nombra el tope, o la coordinadora se cae cuando no
  // puede cargar el texto
  assert.strictEqual(HT.closedText({ closedBy: 'tope', limit: 1 }), 'en esta máquina va una ejecución grande por vez');
  assert.strictEqual(HT.closedText({ closedBy: 'tope', limit: 3 }), 'en esta máquina van 3 ejecuciones grandes a la vez como mucho');
  assert.strictEqual(HT.closedText({ closedBy: 'pase' }), 'hay un pase adversarial en vuelo');
  assert.strictEqual(HT.closedText({ closedBy: 'ilegible' }), 'el otro lugar del turno no se puede leer');
  assert.strictEqual(HT.closedText({ freePct: 40, minFreePct: 30 }), 'memoria libre 40 %, piso 30 %');
  assert.strictEqual(HT.closedText(null), 'no pude medir la memoria libre');
  // la coordinadora lo toma de heavy-turn.js; si no lo puede cargar, dice que no pudo medir, sin caerse
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  assert.strictEqual(C.closedText({ closedBy: 'tope', limit: 3 }), 'en esta máquina van 3 ejecuciones grandes a la vez como mucho');
  const ruta = require.resolve(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
  const real = require.cache[ruta];
  require.cache[ruta] = { ...real, exports: { get closedText() { throw new Error('sin la pieza'); } } };
  try {
    assert.strictEqual(C.closedText({ closedBy: 'tope', limit: 3 }), 'no pude medir la memoria libre');
  } finally { require.cache[ruta] = real; }
});

// 🔴 mutación: sacar la suma de los portones en `besideReserve` (el «arrancá» se da con un portón ajeno al lado y el
// portón después contesta «esperá»), o contar el portón de la dueña de la reserva o el de quien recibe el lugar.
test('HTS13 BesideReserve_GrantedGate_SameCount @T-1773 — un portón anotado de otra sesión ocupa el lugar de al lado', (t) => {
  const reserva = { what: '204 suites de repo', sid: 's-uma' };
  const conPortonDe = (sid, to = null) => {
    const m = toy();
    const r = HT.gateStarted({ home: m.home, env: { CLAUDE_CODE_SESSION_ID: sid }, arnes: m.arnes, pid: otherProcess(t), what: '30 suites de repo', suites: 30 });
    assert.ok(r.file, `el portón de ${sid} quedó anotado (${r.error})`);
    return HT.besideReserve({ home: m.home, env: {}, arnes: m.arnes, reserve: reserva, readMemory: memory(60), running: [], passInFlight: false, to });
  };
  const ajeno = conPortonDe('s-otra', 's-ana');
  assert.strictEqual(ajeno.open, false);
  assert.match(ajeno.why, /ya hay dos trabajos pesados: la reserva y Otra \(30 suites, desde las \d\d:\d\d\)/);
  assert.strictEqual(conPortonDe('s-uma', 's-ana').open, true, 'el portón de la dueña es de la reserva');
  assert.strictEqual(conPortonDe('s-ana', 's-ana').open, true, 'el portón de quien recibe el lugar es lo que va a correr');
  assert.strictEqual(conPortonDe('s-ana').open, false, 'sin decir quién lo recibe, el portón de otra sesión ocupa el lugar');
  // el «arrancá» se niega con el mismo texto: no se da un segundo lugar que el portón después no deja usar
  const m = toy();
  reserveFor(m, 's-uma', 'revisores de la 9.9');
  assert.ok(HT.gateStarted({ home: m.home, env: { CLAUDE_CODE_SESSION_ID: 's-otra' }, arnes: m.arnes, pid: otherProcess(t), what: '30 suites de repo', suites: 30 }).file);
  const g = grantTo(m, 's-ana', 55);
  assert.strictEqual(g.ok, false);
  assert.match(g.message, /no hay segundo lugar: ya hay dos trabajos pesados: la reserva y Otra \(30 suites/);
  assert.match(g.message, /termine lo que corre al lado/);
});
