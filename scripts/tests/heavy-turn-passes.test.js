'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (pases y reservas recién puestos).
/**
 * heavy-turn-passes.test.js — varios pases adversariales a la vez, según la memoria de cada máquina (T-977, T-978).
 *
 * Hasta el 12/12 la máquina corría un pase por vez: el segundo esperaba aunque sobrara memoria. Ahora el primero lleva la
 * reserva (o su marcador del pipeline) y los demás corren con el «pase extra» que da la coordinadora: hasta un tope de
 * pases (automático por la memoria total, o el que configura la máquina o el perfil), con la memoria libre en el piso al
 * darlo (40 % de fábrica, configurable) y, al lanzarlo, esperando si bajó de 30 %. El tope de sesiones trabajando, sin
 * valor configurado, también crece con la memoria.
 *
 *   HTP1  el tope de pases: automático por la memoria total; el de la máquina o el perfil lo pisa.
 *   HTP2  el piso de memoria del pase extra: 40 % de fábrica; la máquina lo cambia.
 *   HTP3  el pase extra lo da sólo la coordinadora, con lugar, sin ejecución grande y con la memoria en el piso.
 *   HTP4  el gancho del pase sin pipeline lanza con el extra; con menos de 30 % libre, espera.
 *   HTP5  el turno del pase del pipeline deja pasar al que tiene el extra; sin él, espera como siempre.
 *   HTP6  el extra de otra sesión frena las ejecuciones grandes y el «arrancá», como una reserva.
 *   HTP7  owner-wait le da el extra a la primera de la fila que espera un pase, si hay lugar.
 *   HTP8  la configuración: las claves nuevas, sus variables, el tope de sesiones automático y la copia del freno.
 *   HTP9  el sitio: la sección «Las sesiones de cada máquina» trae las claves nuevas y pide la versión que las lee.
 * 🔴 Nada toca el HOME real: la máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const G = require(path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js'));
const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';
const GB = 1024 ** 3;

/** Una máquina de juguete: la coordinadora designada y viva, Ana, Uma y Otra vivas (este proceso), el perfil con el rol. */
function toy({ profile = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-passes-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(state, { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' }, ...profile }));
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
// el marcador del pipeline de una sesión con su pase lanzado hace `minutesAgo` minutos
function passMarker(m, sid, storyId, minutesAgo = 5) {
  const dir = path.join(stateDir(m.home), 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ sessionId: sid, storyId, adversarial: { launchedAt: new Date(Date.now() - minutesAgo * 60000).toISOString(), runId: 'wf_x' } }));
}
const memory = (pct) => { const f = () => { f.calls += 1; return { pct, why: pct == null ? 'sin comando' : null }; }; f.calls = 0; return f; };
const coordEnv = { CLAUDE_CODE_SESSION_ID: COORD };
const extraTo = (m, to, extra = {}) => HT.extraPass({ home: m.home, arnes: m.arnes, env: coordEnv, to, readMemory: memory(45), totalMemory: 16 * GB, priorityHead: null, ...extra });
const reservePassFor = (m, to) => {
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: coordEnv, what: 'pase adversarial', to, priorityHead: null });
  assert.strictEqual(r.ok, true, r.message);
};

// 🔴 mutación: un tope fijo de pases, o uno que ignora el configurado.
test('HTP1 PassLimit_AutoByMemory_ConfigWins @T-977 @T-978 — el tope de pases sale de la memoria total; el de la máquina o el perfil lo pisa', () => {
  const m = toy();
  const limit = (gb, env = {}) => HT.passLimit({ home: m.home, env, arnes: m.arnes, totalMemory: gb * GB });
  assert.deepStrictEqual(limit(16), { value: 2, origin: 'auto', problem: null }, 'una de 16 GB corre dos a la vez');
  assert.strictEqual(limit(264).value, 33, 'una de 264 GB corre muchos más');
  assert.strictEqual(limit(4).value, 1, 'una chica corre uno');
  assert.strictEqual(HT.PASS_MEMORY_GB, 8);
  // la máquina pisa lo automático, para arriba o para abajo
  machine(m, { max_passes: 1 });
  assert.deepStrictEqual(limit(264), { value: 1, origin: 'maquina', problem: null });
  assert.strictEqual(limit(264, { TYCON_COORDINATION_MAX_PASSES: '4' }).value, 4, 'la variable gana, con el orden de siempre');
  // el perfil del equipo da el de la organización
  const p = toy({ profile: { coordination: { max_passes: 6 } } });
  assert.deepStrictEqual(HT.passLimit({ home: p.home, env: {}, arnes: p.arnes, totalMemory: 16 * GB }), { value: 6, origin: 'perfil', problem: null });
  // uno roto vale lo automático y se dice
  machine(m, { max_passes: 'muchos' });
  const roto = limit(16);
  assert.strictEqual(roto.value, 2);
  assert.strictEqual(roto.origin, 'auto');
  assert.match(roto.problem, /max_passes/);
});

// 🔴 mutación: copiar el 50 % del segundo turno de pruebas, o un piso fijo sin la configuración.
test('HTP2 PassFloor_Factory40_MachineWins @T-977 — el piso del pase extra es 40 % de fábrica y la máquina lo cambia', () => {
  const m = toy();
  assert.deepStrictEqual(HT.passFloor({ home: m.home, env: {}, arnes: m.arnes }), { value: 40, origin: 'sin-valor', problem: null });
  assert.strictEqual(HT.PASS_MIN_FREE_PCT, 40);
  assert.strictEqual(HT.PASS_WAIT_FREE_PCT, 30);
  machine(m, { pass_min_free_pct: 55 });
  assert.deepStrictEqual(HT.passFloor({ home: m.home, env: {}, arnes: m.arnes }), { value: 55, origin: 'maquina', problem: null });
  assert.strictEqual(HT.passFloor({ home: m.home, env: { TYCON_COORDINATION_PASS_MIN_FREE_PCT: '35' }, arnes: m.arnes }).value, 35);
});

// 🔴 mutación: dar el extra sin mirar el tope, la memoria o la ejecución grande; o dejar que lo dé cualquier sesión.
test('HTP3 ExtraPass_CoordinatorOnly_RoomAndMemory @T-977 — el extra lo da la coordinadora con lugar, sin ejecución grande y con 40 % libre', () => {
  const m = toy();
  passMarker(m, 's-ana', '7.7');
  // sólo la coordinadora
  const ajena = HT.extraPass({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, to: 's-otra', readMemory: memory(90), totalMemory: 16 * GB, priorityHead: null });
  assert.strictEqual(ajena.ok, false);
  assert.strictEqual(ajena.code, 2);
  // memoria debajo del piso: no
  const justa = extraTo(m, 's-otra', { readMemory: memory(35) });
  assert.strictEqual(justa.ok, false);
  assert.strictEqual(justa.code, HT.BUSY_EXIT);
  assert.match(justa.message, /memoria libre está en 35 %/);
  assert.match(justa.message, /40 %/);
  // sin poder medirla: no (es un extra)
  const ciega = extraTo(m, 's-otra', { readMemory: memory(null) });
  assert.strictEqual(ciega.ok, false);
  assert.match(ciega.message, /no pude medir la memoria libre/);
  // con lugar y memoria: sí, y queda escrito para Otra
  const ok = extraTo(m, 's-otra');
  assert.strictEqual(ok.ok, true, ok.message);
  assert.match(ok.message, /pase extra para Otra/);
  assert.match(ok.message, /2 de 2/);
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }).map((e) => e.to), ['s-otra']);
  // repetirlo para la misma sesión no ocupa otro lugar
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  assert.strictEqual(HT.extrasInForce({ home: m.home }).length, 1);
  // el tope lleno (Ana en vuelo y Otra con su extra, de 2): Uma no entra
  const lleno = extraTo(m, 's-uma', { readMemory: memory(90) });
  assert.strictEqual(lleno.ok, false);
  assert.strictEqual(lleno.code, HT.BUSY_EXIT);
  assert.match(lleno.message, /van 2 pases a la vez como mucho/);
  // con más memoria total, entra
  assert.strictEqual(extraTo(m, 's-uma', { totalMemory: 64 * GB }).ok, true);
  // la sesión suelta su extra; la coordinadora suelta cualquiera
  assert.strictEqual(HT.releaseExtra({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-uma' }, to: 's-otra' }), false, 'no suelta el ajeno');
  assert.strictEqual(HT.releaseExtra({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-otra' } }), true);
  assert.strictEqual(HT.releaseExtra({ home: m.home, arnes: m.arnes, env: coordEnv, to: 's-uma' }), true);
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), []);
});

test('HTP3b ExtraPass_NothingInFlight_OrHeavyRun @T-977 — sin pase en vuelo es la reserva de siempre; con una ejecución grande, nada', (t) => {
  const m = toy();
  const libre = extraTo(m, 's-otra');
  assert.strictEqual(libre.ok, false);
  assert.strictEqual(libre.code, 2);
  assert.match(libre.message, /reserve --for "pase adversarial" --to s-otra/);
  // la reserva para el pase de Uma ocupa un lugar de pase, aunque todavía no lo haya lanzado
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  // una ejecución grande corriendo: el pase no va a su lado
  const v = toy();
  passMarker(v, 's-ana', '7.7');
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  fs.mkdirSync(path.dirname(HT.slotFiles(v.home)[0]), { recursive: true });
  fs.writeFileSync(HT.slotFiles(v.home)[0], JSON.stringify({ pid: child.pid, sid: 's-uma', session: 'Uma', what: '204 suites de repo', at: Date.now() }));
  const grande = extraTo(v, 's-otra');
  assert.strictEqual(grande.ok, false);
  assert.match(grande.message, /ejecución grande/);
});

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

// 🔴 mutación: que el gancho ignore el extra (frena el segundo pase) o no mire la memoria al lanzarlo.
test('HTP4 AgileHook_ExtraLaunches_WaitsUnder30 @T-977 — con el extra, el pase sin pipeline lanza; con menos de 30 % libre, espera', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(hook(m, 's-otra', 60).status, 'freno', 'sin extra, la reserva de Uma la frena como siempre');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  assert.strictEqual(hook(m, 's-otra', 35).status, 'con-turno', 'entre 30 y 40 lanza: el piso se miró al darlo');
  const baja = hook(m, 's-otra', 25);
  assert.strictEqual(baja.status, 'freno');
  assert.match(baja.message, /25 %/);
  assert.match(baja.message, /30 %/);
  // sin poder medirla, lanza: el extra ya se dio con la memoria medida
  assert.strictEqual(hook(m, 's-otra', null).status, 'con-turno');
  // la dueña de la reserva sigue lanzando con su reserva, sin mirar la memoria
  assert.strictEqual(hook(m, 's-uma', 10).status, 'con-turno');
});

// 🔴 mutación: que el turno del pipeline siga esperando a cualquier pase en vuelo aunque la sesión tenga el extra.
test('HTP5 PipelineTurn_ExtraPasses_OthersWait @T-977 — el pase del pipeline con el extra no espera al otro pase; sin él, sí', () => {
  const m = toy();
  passMarker(m, 's-ana', '7.7');
  const turnOf = (sid, pct) => C.adversarialTurn({ home: m.home, arnes: m.arnes, env: { TYCON_SUITE_TURN: '1' }, sessionId: sid, readMemory: memory(pct) });
  const sin = turnOf('s-otra', 60);
  assert.ok(sin && sin.waiting_turn, 'sin extra espera al pase de Ana');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  const con = turnOf('s-otra', 35);
  assert.ok(!con || !con.waiting_turn, `con el extra no espera: ${con && con.turn}`);
  const baja = turnOf('s-otra', 25);
  assert.ok(baja && baja.waiting_turn, 'con menos de 30 % libre, espera');
  assert.match(baja.turn, /25 %/);
  assert.match(baja.turn, /30 %/);
  // otra sesión sin extra sigue esperando
  assert.ok(turnOf('s-uma', 90).waiting_turn);
});

// 🔴 mutación: que el extra no ocupe el turno para las ejecuciones grandes (una grande arrancaría al lado de un pase que arranca).
test('HTP6 Extra_BlocksHeavyRunsOfOthers @T-977 — el extra de otra sesión frena take y el «arrancá», como una reserva', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coordEnv });
  const take = HT.take({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: 's-ana' }, pid: process.pid, what: '100 suites de repo', queue: false });
  assert.strictEqual(take.ok, false);
  assert.match(take.message, /pase extra/);
  const grant = HT.grant({ home: m.home, arnes: m.arnes, env: coordEnv, to: 's-ana', priorityHead: null });
  assert.strictEqual(grant.ok, false);
  assert.match(grant.message, /pase extra/);
  // la vista del turno lo da a cada sesión con la regla de siempre
  assert.strictEqual(HT.turnView({ home: m.home, sid: 's-otra' }).extraIs, 'for');
  assert.strictEqual(HT.turnView({ home: m.home, sid: 's-ana' }).extraIs, 'other');
});

// 🔴 mutación: que owner-wait sólo dé el turno libre del todo (el segundo pase quedaría esperando a mano).
test('HTP7 OwnerWait_GivesExtraToPassHead @T-977 — con sólo pases ocupando y lugar, la primera de la fila que espera un pase recibe el extra', () => {
  const m = toy();
  passMarker(m, 's-ana', '7.7');
  HT.noteWait(m.home, 's-otra', 'pase adversarial (Workflow)', Date.now() - 60000);
  HT.noteWait(m.home, 's-uma', '100 suites de repo', Date.now() - 120000);
  const s = { now: Date.now(), suites: [], gates: [], turnGrant: null, turnReserve: null, priorities: {}, passWaiting: [],
    suiteWaiting: [{ sid: 's-uma', session: 'Uma', since: Date.now() - 120000, what: '100 suites de repo', worked: false }, { sid: 's-otra', session: 'Otra', since: Date.now() - 60000, what: 'pase adversarial (Workflow)', worked: false }] };
  const lines = [];
  C.extraPassTurn({ arnes: m.arnes, env: {}, readMemory: memory(50), totalMemory: 16 * GB }, lines, { home: m.home, me: COORD, now: Date.now(), s });
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }).map((e) => e.to), ['s-otra'], 'el portón de Uma no recibe un extra de pase');
  assert.match(lines.join('\n'), /Otra/);
  assert.match(lines.join('\n'), /pase extra/);
  // sin lugar, calla: esperar es lo normal
  const lleno = [];
  C.extraPassTurn({ arnes: m.arnes, env: {}, readMemory: memory(50), totalMemory: 16 * GB }, lleno, { home: m.home, me: COORD, now: Date.now(), s: { ...s, suiteWaiting: [{ sid: 's-uma', session: 'Uma', since: Date.now(), what: 'pase adversarial', worked: false }] } });
  assert.deepStrictEqual(lleno, []);
});

// 🔴 mutación: claves sin variable, sin su valor de fábrica, o la copia del freno de producción sin ellas.
test('HTP8 Config_NewKeys_AutoSessionCap @T-977 @T-978 — las claves nuevas, sus variables, el tope de sesiones automático y la copia del freno', () => {
  assert.strictEqual(TC.VOCABULARIO.coordination.max_passes, 'entero:1-200');
  assert.strictEqual(TC.VOCABULARIO.coordination.pass_min_free_pct, 'entero:1-100');
  assert.deepStrictEqual(TC.VARIABLES['coordination.max_passes'], ['TYCON_COORDINATION_MAX_PASSES']);
  assert.deepStrictEqual(TC.VARIABLES['coordination.pass_min_free_pct'], ['TYCON_COORDINATION_PASS_MIN_FREE_PCT']);
  const m = toy();
  const cfg = TC.cargar({ home: m.home, env: {}, arnes: m.arnes });
  const at = (gb) => TC.coordinacion(cfg, { totalMemory: gb * GB });
  assert.deepStrictEqual(at(16).max_passes, { value: null, origin: 'sin-valor' }, 'sin valor, lo calcula heavy-turn por la memoria');
  assert.deepStrictEqual(at(16).pass_min_free_pct, { value: 40, origin: 'sin-valor' });
  // el tope de sesiones: 3 de fábrica como piso; con más memoria, más; nunca más de 20
  assert.deepStrictEqual(at(16).max_working, { value: 3, origin: 'sin-valor' });
  assert.deepStrictEqual(at(64).max_working, { value: 12, origin: 'auto' });
  assert.deepStrictEqual(at(264).max_working, { value: 20, origin: 'auto' });
  machine(m, { max_working: 8 });
  assert.deepStrictEqual(TC.coordinacion(TC.cargar({ home: m.home, env: {}, arnes: m.arnes }), { totalMemory: 264 * GB }).max_working, { value: 8, origin: 'maquina' });
  // el freno de producción acepta las claves nuevas, como las otras de coordination
  const prod = fs.readFileSync(path.join(ROOT, 'scripts', 'production', 'guard-libs', 'lib', 'tycon-config.js'), 'utf8');
  assert.match(prod, /max_passes: 'aceptada'/);
  assert.match(prod, /pass_min_free_pct: 'aceptada'/);
});

// 🔴 mutación: la sección sin las claves nuevas, o un perfil que las trae sin pedir la versión que las lee.
test('HTP9 Site_SessionsSection_NewKeys @T-978 — la sección del sitio trae las claves nuevas y pide la versión del arnés que las lee', () => {
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const s = ORG.SECCIONES.find((x) => x.id === 'coordinacion');
  assert.deepStrictEqual(s.rutas, ['coordination.max_working', 'coordination.session_names', 'coordination.max_passes', 'coordination.pass_min_free_pct']);
  const pedidas = ORG.pedidasDelPerfil({ actual: { coordination: { max_working: 3 } }, doc: { coordination: { max_working: 3, max_passes: 6 } } });
  assert.ok(pedidas.some(([k, v]) => k === 'coordination.max_passes' && v === ORG.PASSES_SINCE), JSON.stringify(pedidas));
  const piso = ORG.pedidasDelPerfil({ actual: { coordination: { max_working: 3 } }, doc: { coordination: { max_working: 3, pass_min_free_pct: 45 } } });
  assert.ok(piso.some(([k]) => k === 'coordination.pass_min_free_pct'), JSON.stringify(piso));
  // el mismo lector de la máquina revisa lo propuesto
  const ok = ORG.revisar({ seccion: 'coordinacion', texto: ORG.formatJson({ coordination: { max_working: 3 } }), borrador: { coordination: { max_working: 3, max_passes: 6, pass_min_free_pct: 45 } }, lectores: { 'harness-config': TC } });
  assert.deepStrictEqual(ok.problems, []);
  const malo = ORG.revisar({ seccion: 'coordinacion', texto: ORG.formatJson({ coordination: { max_working: 3 } }), borrador: { coordination: { max_working: 3, pass_min_free_pct: 0 } }, lectores: { 'harness-config': TC } });
  assert.ok(malo.problems.length > 0, 'un piso de 0 % no vale');
});

// ── Lo que encontró la revisión de Fable ──────────────────────────────────────────────────────────────────────────

// 🔴 mutación: sin marcador, el extra de una sesión del pipeline vuelve a valer y frena la máquina hasta 90 minutos.
test('HTP10 Extra_PipelineStoryClosed_Ends @T-977 — el extra dado a una sesión del pipeline se termina cuando su historia se cierra o saltea el pase', () => {
  const m = toy();
  passMarker(m, 's-ana', '7.7');
  const dir = path.join(stateDir(m.home), 'active');
  fs.writeFileSync(path.join(dir, 's-otra.json'), JSON.stringify({ sessionId: 's-otra', storyId: '8.8', stepsPending: ['adversarial-pass'] }));
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  assert.strictEqual(HT.extrasInForce({ home: m.home }).length, 1);
  // la historia se cerró: el marcador ya no está
  fs.unlinkSync(path.join(dir, 's-otra.json'));
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), [], 'sin su marcador, el extra del pipeline no vuelve a valer');
  // otra historia en la misma sesión tampoco lo hereda
  fs.writeFileSync(path.join(dir, 's-otra.json'), JSON.stringify({ sessionId: 's-otra', storyId: '9.9' }));
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), []);
  // saltear el pase (deepReviewDone) también lo termina
  fs.writeFileSync(path.join(dir, 's-uma.json'), JSON.stringify({ sessionId: 's-uma', storyId: '6.6' }));
  assert.strictEqual(extraTo(m, 's-uma', { totalMemory: 64 * GB }).ok, true);
  fs.writeFileSync(path.join(dir, 's-uma.json'), JSON.stringify({ sessionId: 's-uma', storyId: '6.6', deepReviewDone: true }));
  assert.deepStrictEqual(HT.extrasInForce({ home: m.home }), []);
});

// 🔴 mutación: probar sólo la primera de la fila (la que ya tiene su extra lo renueva y las de atrás no reciben).
test('HTP11 OwnerWait_SkipsWhoAlreadyHasExtra @T-977 — owner-wait no renueva el extra de la que ya lo tiene y se lo da a la siguiente', () => {
  const m = toy();
  passMarker(m, 's-ana', '7.7');
  assert.strictEqual(extraTo(m, 's-otra', { totalMemory: 64 * GB }).ok, true);
  const antes = HT.extrasInForce({ home: m.home })[0].at;
  const s = { now: Date.now(), suites: [], gates: [], turnGrant: null, turnReserve: null, priorities: {}, passWaiting: [],
    suiteWaiting: [{ sid: 's-otra', session: 'Otra', since: Date.now() - 120000, what: 'pase adversarial', worked: false }, { sid: 's-uma', session: 'Uma', since: Date.now() - 60000, what: 'pase adversarial', worked: false }] };
  const lines = [];
  C.extraPassTurn({ arnes: m.arnes, env: {}, readMemory: memory(50), totalMemory: 64 * GB }, lines, { home: m.home, me: COORD, now: Date.now() + 5000, s });
  const ex = HT.extrasInForce({ home: m.home, now: Date.now() + 5000 });
  assert.deepStrictEqual(ex.map((e) => e.to).sort(), ['s-otra', 's-uma']);
  assert.strictEqual(ex.find((e) => e.to === 's-otra').at, antes, 'el de Otra no se renovó');
  assert.match(lines.join('\n'), /Uma/);
});

// 🔴 mutación: con el extra, el gancho deja lanzar el pase encima del portón grande de la misma sesión.
test('HTP12 AgileHook_ExtraWithOwnHeavyRun_Waits @T-977 — con el extra y una ejecución grande propia, el pase espera', (t) => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  fs.mkdirSync(path.dirname(HT.slotFiles(m.home)[0]), { recursive: true });
  fs.writeFileSync(HT.slotFiles(m.home)[0], JSON.stringify({ pid: child.pid, sid: 's-otra', session: 'Otra', what: '204 suites de repo', at: Date.now() }));
  const r = hook(m, 's-otra', 80);
  assert.strictEqual(r.status, 'freno');
  assert.match(r.message, /204 suites/);
});

// 🔴 mutación: que el turno libre de owner-wait no cuente los extras (reservaría otro pase sin mirar la memoria).
test('HTP13 OwnerWait_ExtraIsNotAFreeTurn @T-977 — con un extra vigente y ningún otro pase, el turno no está libre para owner-wait', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coordEnv });
  assert.strictEqual(C.turnIsFree({ home: m.home, env: {}, now: Date.now(), s: { suites: [], gates: [], turnReserve: null, turnGrant: null } }), false);
  const v = toy();
  assert.strictEqual(C.turnIsFree({ home: v.home, env: {}, now: Date.now(), s: { suites: [], gates: [], turnReserve: null, turnGrant: null } }), true);
});

// 🔴 mutación: mirar la memoria del extra sólo si el otro pase es del pipeline (con el primero ágil, lanza con cualquiera).
test('HTP14 PipelineTurn_ExtraBesideAgilePass_ChecksMemory @T-977 — con el primer pase ágil (reserva), el pase del pipeline con extra también espera con menos de 30 %', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  const turnOf = (pct) => C.adversarialTurn({ home: m.home, arnes: m.arnes, env: { TYCON_SUITE_TURN: '1' }, sessionId: 's-otra', readMemory: memory(pct) });
  const baja = turnOf(25);
  assert.ok(baja && baja.waiting_turn, 'con 25 % espera');
  assert.match(baja.turn, /30 %/);
  const ok = turnOf(60);
  assert.ok(!ok || !ok.waiting_turn);
});

// 🔴 mutación: cortar la memoria hacia abajo sin redondear (una de 16 GB que informa 15,5 quedaría con un pase).
test('HTP15 PassLimit_RoundsReportedMemory @T-977 — una máquina de 16 GB que informa un poco menos corre dos', () => {
  const m = toy();
  assert.strictEqual(HT.passLimit({ home: m.home, env: {}, arnes: m.arnes, totalMemory: 15.5 * GB }).value, 2);
  assert.strictEqual(TC.sesionesPorMemoria(62.8 * GB), 12);
});

// 🔴 mutación: mirar la memoria del extra sin ningún otro pase en la máquina (la sesión esperaría por nada).
test('HTP16 PipelineTurn_ExtraAlone_LaunchesAsFirst @T-977 — si el otro pase ya terminó, el extra no espera por memoria: lanza como primer pase', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coordEnv });
  const t = C.adversarialTurn({ home: m.home, arnes: m.arnes, env: { TYCON_SUITE_TURN: '1' }, sessionId: 's-otra', readMemory: memory(25) });
  assert.ok(!t || !t.waiting_turn, t && t.turn);
});

// 🔴 mutación: el gancho mira la memoria del extra sin ningún otro pase en la máquina (la sesión ágil esperaría por nada).
test('HTP17 AgileHook_ExtraAlone_LaunchesAsFirst @T-977 — si el otro pase ya terminó, el pase ágil con extra no espera por memoria', () => {
  const m = toy();
  reservePassFor(m, 's-uma');
  assert.strictEqual(extraTo(m, 's-otra').ok, true);
  HT.releaseReserve({ home: m.home, arnes: m.arnes, env: coordEnv });
  assert.strictEqual(hook(m, 's-otra', 25).status, 'con-turno');
});
