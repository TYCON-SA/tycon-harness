'use strict';
// turn-wait-and-retired.test.js — la espera de un turno anotada con `marker.js doing --waiting-for` (no pasa al dueño a
// los 30 minutos y gana sobre la razón del freno del cierre), y las sesiones de fondo que Claude Code cerró por falta de
// memoria (se leen de su registro de fondo y se dicen en `status`, `owner-wait`, `capNotice` y la oficina).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WN = require(path.join(ROOT, 'scripts', 'hooks', 'wait-notice.js'));
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const W = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
const O = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
const R = require(path.join(ROOT, 'scripts', 'lib', 'claude-retired.js'));
const DS = require(path.join(ROOT, 'scripts', 'lib', 'delegated-signing.js'));

// La coordinadora confirmada pide approvals.relay_session en el perfil del árbol del arnés, y el clon de trabajo no lo
// trae: estos casos la leen de una carpeta con ese perfil.
const CON_CLAVE = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-wait-clave-'));
fs.writeFileSync(path.join(CON_CLAVE, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const confirmadaSinClave = OA.coordinadoraConfirmada;
OA.coordinadoraConfirmada = (casa, o = {}) => confirmadaSinClave(casa, { arnes: CON_CLAVE, ...o });
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const NOW = Date.parse('2026-11-04T14:00:00.000Z');
const mins = (n) => NOW - n * 60000;
const iso = (ms) => new Date(ms).toISOString();
const COORD = 'coord-sid-1';
const SID_NORTE = 'aaaabbbb-sesion-norte';

function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-retired-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const d = { name: 'relay-designation', status: 'ok', ts: iso(NOW), sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
  fs.writeFileSync(path.join(state, 'gates.log'), `${JSON.stringify(d)}\n${JSON.stringify(DS.confirmationRecord(d, iso(NOW)))}\n`);
  fs.writeFileSync(path.join(home, '.claude', 'sessions', `${COORD}.json`), JSON.stringify({ pid: process.pid, sessionId: COORD, name: 'Coordinadora', nameSource: 'user', status: 'busy', statusUpdatedAt: NOW, cwd: root }));
  // owner-wait también mira «Tu firma» de la oficina: acá, una lectura vacía, sin lanzar la oficina real
  return { root, home, state, arnes, opts: { home, arnes, env: {}, now: NOW, sessionId: COORD, ownerWaits: () => ({ esperas: [], problemas: [] }) } };
}
/** La nota de `marker.js doing` de una sesión. */
const note = (t, sid, body) => { fs.mkdirSync(path.join(t.state, 'doing'), { recursive: true }); fs.writeFileSync(path.join(t.state, 'doing', `${sid}.json`), JSON.stringify(body)); };
/** El registro de fondo de Claude Code y el archivo de la sesión que retiró. */
function daemon(t, lines) { fs.writeFileSync(path.join(t.home, '.claude', 'daemon.log'), `${lines.join('\n')}\n`); }
function job(t, short, name, sid) {
  fs.mkdirSync(path.join(t.home, '.claude', 'jobs', short), { recursive: true });
  fs.writeFileSync(path.join(t.home, '.claude', 'jobs', short, 'state.json'), JSON.stringify({ state: 'working', name, sessionId: sid, daemonShort: short, cwd: t.root }));
}
// owner-wait y el aviso del turno anuncian sólo las cerradas que abrió la coordinación: su renglón en launched.json
function launchedBy(t, name) {
  fs.mkdirSync(C.coordinationDir(t.home), { recursive: true });
  fs.writeFileSync(path.join(C.coordinationDir(t.home), 'launched.json'), JSON.stringify([{ name, cwd: t.root, at: mins(60), por: COORD }]));
}
const retire = (ms, short, idle) => `[${iso(ms)}] [bg] bg retire ${short}: idle-prompt, idle ${idle}m [low memory]`;
const settled = (ms, short) => `[${iso(ms)}] [bg] bg settled ${short} (done)`;
const claimed = (ms, short) => `[${iso(ms)}] [bg] bg claimed-spare ${short} (fleet)`;

// ── La espera de un turno (AC 23 a 26) ─────────────────────────────────────────────────────────────────────────────

// la nota de espera se mide contra el reloj real (su tope de 24 h): sus horas salen de ahora
// stable-data: el tope de 24 h de la espera se mide con el reloj real, sin fecha inyectable
const recien = () => new Date(Date.now() - 60000).toISOString();

test('T27 TurnWait_NotaWaitingFor_TipoTurnSinDuenoA30 @story-8.202 @ac-23', () => {
  const t = toy();
  note(t, 'ses-a', { text: '8.201: espera el turno de suite', at: recien(), waitingFor: 'el turno de suite de la coordinadora', waitingSince: recien() });
  const w = WN.waitOf({ sid: 'ses-a', marker: { storyId: '8.201' }, last: { kind: 'stop', line: 'Quedo esperando el «arrancá» de la Coordinadora' }, home: t.home });
  assert.strictEqual(w.kind, 'turn');
  assert.strictEqual(w.line, 'espera el turno de suite de la coordinadora');
  const env = { TYCON_WAIT_NOTICE_OWNER_MS: String(30 * 60000), TYCON_WAIT_NOTICE_PEER_OWNER_MS: String(120 * 60000) };
  assert.strictEqual(WN.ownerDeadlineFor('turn', { env }).ms, 120 * 60000, 'al dueño recién a los 120');
  assert.strictEqual(WN.ownerDeadlineFor('stop', { env }).ms, 30 * 60000);
});

test('T28 TurnWait_GanaSobreElFrenoDelCierre @story-8.202 @ac-24', () => {
  const t = toy();
  const marker = { storyId: '8.201', needs_human: true, escalation_reason: 'la vuelta no resolvió ninguno de los fallos de la anterior' };
  note(t, 'ses-a', { text: 'x espera', at: recien(), waitingFor: 'el turno de suite de la coordinadora', waitingSince: recien() });
  const con = WN.waitOf({ sid: 'ses-a', marker, last: { kind: 'stop', line: 'algo' }, home: t.home });
  assert.deepStrictEqual(con, { kind: 'turn', line: 'espera el turno de suite de la coordinadora' });
  // una nota de espera de hace más de 24 h no cuenta: el aviso vuelve a ser el de siempre
  note(t, 'ses-c', { text: 'x espera', at: recien(), waitingFor: 'algo de ayer', waitingSince: new Date(Date.now() - 30 * 3600000).toISOString() });
  assert.deepStrictEqual(WN.waitOf({ sid: 'ses-c', marker: {}, last: { kind: 'stop', line: 'listo' }, home: t.home }), { kind: 'stop', line: 'listo' });
  const sin = WN.waitOf({ sid: 'ses-b', marker, last: { kind: 'stop', line: 'algo' }, home: t.home });
  assert.deepStrictEqual(sin, { kind: 'stop', line: 'la vuelta no resolvió ninguno de los fallos de la anterior' });
});

test('T29 Oficina_EsperaAnotadaGanaSobreEsperaDeClaude @story-8.202 @ac-25', () => {
  const x = { kind: 'pipeline', current: 'run-tests', waitingFor: 'el turno de suite de la coordinadora' };
  assert.deepStrictEqual(W.realState(x, { status: 'waiting' }, { waitingForOwner: false }), { estado: 'espera', espera: 'el turno de suite de la coordinadora' });
  assert.deepStrictEqual(W.realState(x, { status: 'waiting' }, null), { estado: 'espera', espera: 'el turno de suite de la coordinadora' });
  assert.strictEqual(W.realState(x, { status: 'waiting' }, { waitingForOwner: true, waitingFor: 'un permiso' }).estado, 'firma', 'con cuadro, el cuadro');
  assert.strictEqual(W.realState(x, { status: 'waiting', waitingFor: 'permission prompt' }, null).estado, 'firma', 'el cuadro que dice Claude también');
  assert.strictEqual(W.realState({ kind: 'pipeline', current: 'run-tests' }, { status: 'waiting' }, null).estado, 'pregunta', 'sin nota, como hoy');
});

test('T30 TurnWait_NotaCambiada_ComoHoy @story-8.202 @ac-26', () => {
  const t = toy();
  note(t, 'ses-a', { text: 'x trabaja', at: mins(1), endAt: mins(-60) });
  assert.deepStrictEqual(WN.waitOf({ sid: 'ses-a', marker: { storyId: '1.1' }, last: { kind: 'stop', line: 'listo' }, home: t.home }), { kind: 'stop', line: 'listo' });
  assert.deepStrictEqual(WN.waitOf({ sid: 'ses-a', marker: { storyId: '1.1' }, last: { kind: 'peer', line: 'la respuesta de X' }, home: t.home }), { kind: 'peer', line: 'la respuesta de X' });
  assert.deepStrictEqual(WN.waitOf({ sid: 'ses-z', marker: { storyId: '1.1' }, last: { kind: 'stop', line: 'listo' }, home: t.home }), { kind: 'stop', line: 'listo' }, 'sin nota');
});

// ── La sesión que cerró Claude Code (AC 27 a 32) ───────────────────────────────────────────────────────────────────

test('T31 Retiradas_Status_LaLineaYJson @story-8.202 @ac-27', () => {
  const t = toy();
  daemon(t, [retire(mins(40), 'aaaabbbb', 27), settled(mins(40), 'aaaabbbb'), retire(mins(40), 'ccccdddd', 15)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  const s = C.status(t.opts);
  assert.strictEqual(s.retiredMeasured, true);
  const norte = s.retired.find((r) => r.sid === SID_NORTE);
  assert.deepStrictEqual(Object.keys(norte).sort(), ['at', 'idleMin', 'reason', 'session', 'short', 'sid']);
  assert.strictEqual(norte.session, 'trabajo-norte');
  assert.strictEqual(norte.idleMin, 27);
  const anon = s.retired.find((r) => r.short === 'ccccdddd');
  assert.strictEqual(anon.session, 'ccccdddd', 'sin su archivo, el id corto');
  const text = C.statusText(s);
  assert.match(text, /Cerradas por Claude Code: .*trabajo-norte: la cerró Claude Code a las \d\d:\d\d por falta de memoria, quieta 27 min, sin anotar qué esperaba\. Para levantarla: coordination\.js relaunch --id aaaabbbb/);
  assert.ok(!s.working.some((w) => w.sid === SID_NORTE), 'no cuenta para el tope');
});

test('T32 Retiradas_Levantada_DejaDeSalir @story-8.202 @ac-28', () => {
  const t = toy();
  daemon(t, [retire(mins(40), 'aaaabbbb', 27), settled(mins(40), 'aaaabbbb'), claimed(mins(20), 'aaaabbbb')]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  assert.deepStrictEqual(C.status(t.opts).retired, []);
  assert.doesNotMatch(C.statusText(C.status(t.opts)), /Cerradas por Claude Code/);
});

test('T33 OwnerWait_Retirada_TerminaUnaVez @story-8.202 @ac-29', () => {
  const t = toy();
  daemon(t, [retire(mins(1), 'aaaabbbb', 27)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  launchedBy(t, 'trabajo-norte');
  const r = C.ownerWaitOnce(t.opts);
  assert.deepStrictEqual(r.lines.length, 1);
  assert.match(r.lines[0], /^trabajo-norte: la cerró Claude Code a las \d\d:\d\d por falta de memoria, quieta 27 min, sin anotar qué esperaba\. Para levantarla: coordination\.js relaunch --id aaaabbbb$/);
  assert.deepStrictEqual(C.ownerWaitOnce(t.opts).lines, [], 'la segunda vez no');
});

test('T34 Oficina_Retirada_LaFila @story-8.202 @ac-30', () => {
  const wip = { rows: [], details: [], extra: [], free: [], halfway: [], unreadable: [], retired: [{ session: 'trabajo-norte', sid: SID_NORTE, short: 'aaaabbbb', at: mins(40), reason: 'falta de memoria', idleMin: 27 }] };
  const { data } = O.buildOffice({ wip, nowMs: NOW });
  const all = JSON.stringify(data);
  assert.match(all, /la cerró Claude Code \(falta de memoria\), quieta 27 min/);
  assert.match(all, /claude respawn aaaabbbb/);
  assert.doesNotMatch(all, /trabajo-norte[^}]*"estado":"trabajando"/);
  const w = W.renderRetired(wip.retired);
  assert.match(w, /trabajo-norte: la cerró Claude Code \(falta de memoria\), quieta 27 min, sin anotar qué esperaba — claude respawn aaaabbbb/);
});

test('T35 Retiradas_SinRegistroOIlegible_NoMedido @story-8.202 @ac-31 @ac-32', () => {
  const t = toy();
  let r = R.retiredSessions({ home: t.home, now: NOW });
  assert.strictEqual(r.measured, false);
  assert.match(r.why, /no hay registro/);
  assert.match(C.statusText(C.status(t.opts)), /Sesiones cerradas por Claude Code: no medido \(no hay registro/);
  assert.doesNotMatch(C.statusText(C.status(t.opts)), /cerradas por Claude Code: ninguna/i);
  daemon(t, [`[${iso(mins(5))}] [bg] bg retire aaaabbbb por algo nuevo`]);
  r = R.retiredSessions({ home: t.home, now: NOW });
  assert.strictEqual(r.measured, false, 'un retiro con otra forma no se entiende');
  assert.match(r.why, /no entiendo/);
  if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
    fs.chmodSync(path.join(t.home, '.claude', 'daemon.log'), 0o000);
    r = R.retiredSessions({ home: t.home, now: NOW });
    assert.strictEqual(r.measured, false);
    assert.match(r.why, /no se pudo leer/);
    fs.chmodSync(path.join(t.home, '.claude', 'daemon.log'), 0o600);
  }
  // un registro de 1 MB: lee sólo el final; un retiro de hace más de 12 h no cuenta
  const pad = `[${iso(mins(60))}] [supervisor] auth: token still valid ${'x'.repeat(200)}`;
  const big = [retire(mins(13 * 60), 'aaaaaaaa', 20), ...Array.from({ length: 5000 }, () => pad), retire(mins(5), 'bbbbbbbb', 30)];
  daemon(t, big);
  r = R.retiredSessions({ home: t.home, now: NOW });
  assert.strictEqual(r.measured, true);
  assert.deepStrictEqual(r.retired.map((x) => x.short), ['bbbbbbbb']);
  assert.ok(r.bytesRead <= 256 * 1024, r.bytesRead);
  // con Codex nada cambia: sin registro de Claude, no medido, sin error
  assert.doesNotThrow(() => R.retiredSessions({ home: path.join(t.root, 'no-existe'), now: NOW }));
});

test('T37 Retiradas_QuietaHorasYMotivoDesconocido_SeCuentan @story-8.202 @ac-31', () => {
  const t = toy();
  daemon(t, [
    `[${iso(mins(50))}] [bg] bg retire aaaabbbb: idle-prompt, idle 2h [low memory]`,
    `[${iso(mins(40))}] [bg] bg retire ccccdddd: idle-prompt, idle 1h5m [algo nuevo]`,
    `[${iso(mins(30))}] [bg] bg retire eeeeffff: idle-prompt, idle 45s`,
  ]);
  const r = R.retiredSessions({ home: t.home, now: NOW });
  assert.strictEqual(r.measured, true, r.why);
  assert.deepStrictEqual(r.retired.map((x) => [x.short, x.idleMin, x.reason]), [
    ['aaaabbbb', 120, 'falta de memoria'],
    ['ccccdddd', 65, 'un motivo que no conozco: algo nuevo'],
    ['eeeeffff', 0, 'llevar horas quieta'],
  ]);
});

test('T-1517 Retiradas_ConLaVersionDelProceso_SeCuentan @T-1517', () => {
  const t = toy();
  daemon(t, [
    `[${iso(mins(50))}] [bg] bg retire aaaabbbb: idle-prompt, idle 8h, worker 2.1.348`,
    `[${iso(mins(40))}] [bg] bg retire ccccdddd: idle-prompt, idle 2h, worker 2.1.348 [low memory]`,
    `[${iso(mins(30))}] [bg] bg retire eeeeffff: settled, idle 3m, worker 2.1.348, pool fleet`,
  ]);
  const r = R.retiredSessions({ home: t.home, now: NOW });
  assert.strictEqual(r.measured, true, r.why);
  assert.deepStrictEqual(r.retired.map((x) => [x.short, x.idleMin, x.reason]), [
    ['aaaabbbb', 480, 'llevar horas quieta'],
    ['ccccdddd', 120, 'falta de memoria'],
    ['eeeeffff', 3, 'settled'],
  ]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  launchedBy(t, 'trabajo-norte');
  assert.ok(C.ownerWaitOnce(t.opts).lines.some((l) => /^trabajo-norte: la cerró Claude Code a las \d\d:\d\d por llevar horas quieta, quieta 480 min/.test(l)), 'owner-wait la avisa con el comando para levantarla');
  // lo que viene detrás del tiempo quieta con otra forma sigue sin entenderse
  daemon(t, [`[${iso(mins(5))}] [bg] bg retire aaaabbbb: idle-prompt, idle 8h; worker 2.1.348`]);
  assert.strictEqual(R.retiredSessions({ home: t.home, now: NOW }).measured, false);
});

test('T-1517 OwnerWait_RetirosIlegibles_LoDiceUnaVez_YCuandoVuelve @T-1517', () => {
  const t = toy();
  daemon(t, [`[${iso(mins(5))}] [bg] bg retire aaaabbbb por algo nuevo`]);
  const first = C.ownerWaitOnce(t.opts).lines;
  assert.strictEqual(first.filter((l) => /^no puedo leer qué sesiones cerró Claude Code \(no entiendo un retiro/.test(l)).length, 1, first.join(' | '));
  assert.deepStrictEqual(C.ownerWaitOnce(t.opts).lines, [], 'el mismo motivo no se repite');
  daemon(t, [retire(mins(13 * 60), 'aaaabbbb', 27)]);
  assert.deepStrictEqual(C.ownerWaitOnce(t.opts).lines, ['ya puedo leer de nuevo qué sesiones cerró Claude Code.']);
  assert.deepStrictEqual(C.ownerWaitOnce(t.opts).lines, []);
  // sin registro (otra máquina, Codex) no es una falla: nada que decir
  fs.rmSync(path.join(t.home, '.claude', 'daemon.log'));
  assert.deepStrictEqual(C.ownerWaitOnce(t.opts).lines, []);
});

test('Adv5 Wip_Retiradas_VivaFueraEIlegibleDicho @story-8.202 @ac-30 @ac-31', () => {
  const t = toy();
  daemon(t, [retire(mins(40), 'aaaabbbb', 27), retire(mins(40), 'ccccdddd', 15)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  job(t, 'ccccdddd', 'trabajo-sur', 'ccccdddd-sesion-sur');
  // trabajo-sur volvió y está viva: no sale como cerrada
  const sessions = new Map([['ccccdddd-sesion-sur', { alive: true }]]);
  const unreadable = [];
  assert.deepStrictEqual(W.retiredNow(t.home, NOW, sessions, unreadable).map((x) => x.session), ['trabajo-norte']);
  assert.deepStrictEqual(unreadable, []);
  // un registro que no se entiende se dice, sin caracteres de control; sin registro, nada
  daemon(t, [`[${iso(mins(5))}] [bg] bg retire aaaabbbb por algo\u001b[31m nuevo`]);
  const u2 = [];
  assert.deepStrictEqual(W.retiredNow(t.home, NOW, new Map(), u2), []);
  assert.strictEqual(u2.length, 1);
  assert.match(u2[0], /no entiendo un retiro/);
  assert.doesNotMatch(u2[0], /\u001b/);
  const u3 = [];
  W.retiredNow(path.join(t.root, 'otra-casa'), NOW, new Map(), u3);
  assert.deepStrictEqual(u3, []);
  // la espera anotada se muestra en una línea, sin caracteres de control y acotada
  const r = W.realState({ kind: 'pipeline', waitingFor: `el turno\u001b[2J ${'x'.repeat(300)}` }, { status: 'waiting' }, null);
  assert.doesNotMatch(r.espera, /\u001b/);
  assert.ok(r.espera.length <= 120);
});

test('T36 CapNotice_RetiradaSinAnunciar_LaLinea @story-8.202 @ac-29', () => {
  const t = toy();
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'coordination', 'owner-wait.pid'), String(process.pid));
  daemon(t, [retire(mins(10), 'aaaabbbb', 27)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  launchedBy(t, 'trabajo-norte');
  assert.match(C.capNotice(t.opts) || '', /trabajo-norte: la cerró Claude Code .* coordination\.js relaunch --id aaaabbbb/);
  C.ownerWaitOnce(t.opts);
  assert.doesNotMatch(C.capNotice(t.opts) || '', /la cerró Claude Code/, 'ya anunciada');
});

// ── El motivo de un lugar libre a propósito, en /wip y en la oficina (@story-8.307, AC 13) ──────────────────────────

test('T12 Wip_MotivoVigente_SeVeYVencidoNo @story-8.307 @ac-13', () => {
  const FS = require(path.join(ROOT, 'scripts', 'lib', 'free-slots.js'));
  const t = toy();
  const rec = (extra = {}) => ({ at: iso(mins(10)), expiresAt: iso(NOW + 20 * 60000), sid: COORD, session: 'Coordinadora', kind: 'reason', reason: 'espero el merge de la 8.288', working: 2, cap: 6, memoryPct: 48, work: ['story:8.232'], ...extra });
  FS.write(t.state, rec());
  const u = [];
  const list = W.freeSlotsNow(t.state, NOW, u);
  assert.strictEqual(list.length, 1);
  assert.deepStrictEqual(u, []);
  assert.match(W.renderFreeSlots(list), /^\n\nLugares libres a propósito: Coordinadora, \d\d:\d\d a \d\d:\d\d: espero el merge de la 8\.288$/);
  const wip = W.buildWip({ home: t.home, now: iso(NOW) });
  assert.strictEqual(wip.freeSlots.length, 1);
  assert.match(wip.text, /Lugares libres a propósito: Coordinadora, \d\d:\d\d a \d\d:\d\d: espero el merge de la 8\.288/);
  // la oficina lee el mismo `wip` que /wip: una tarjeta `riesgo` con el mismo texto
  const office = () => JSON.stringify(O.buildOffice({ wip: W.buildWip({ home: t.home, now: iso(NOW) }), nowMs: NOW }).data);
  const all = office();
  assert.match(all, /Lugares libres a propósito: Coordinadora, \d\d:\d\d a \d\d:\d\d: espero el merge de la 8\.288/);
  assert.match(all, /"estado":"riesgo"/);
  // el cierre sin motivo se ve igual que un motivo, en /wip y en la oficina
  FS.write(t.state, rec({ kind: 'closed-without-reason', reason: 'cerró sin abrir ni motivo' }));
  assert.match(W.renderFreeSlots(W.freeSlotsNow(t.state, NOW, [])), /cerró sin abrir ni motivo/);
  assert.match(office(), /Lugares libres a propósito: Coordinadora, \d\d:\d\d a \d\d:\d\d: cerró sin abrir ni motivo/);
  // vencido no sale en ninguna de las dos; el registro lo conserva
  FS.write(t.state, rec({ expiresAt: iso(mins(1)) }));
  assert.deepStrictEqual(W.freeSlotsNow(t.state, NOW, []), []);
  assert.strictEqual(W.renderFreeSlots([]), '');
  assert.doesNotMatch(office(), /Lugares libres a propósito/);
  assert.strictEqual(fs.readFileSync(FS.files(t.state).log, 'utf8').trim().split('\n').length, 3);
  // un archivo roto no rompe /wip: va a lo que no se pudo leer
  fs.writeFileSync(FS.files(t.state).current, '{ roto');
  const u2 = [];
  assert.deepStrictEqual(W.freeSlotsNow(t.state, NOW, u2), []);
  assert.strictEqual(u2.length, 1);
  assert.match(u2[0], /lugares libres/i);
  const wip2 = W.buildWip({ home: t.home, now: iso(NOW) });
  assert.ok(wip2.text.length > 0);
  assert.ok(wip2.unreadable.some((x) => /lugares libres/i.test(x)));
});

// ── owner-wait que termina porque esta sesión dejó de ser la coordinadora (R4) ──────────────────────────────────────

test('OwnerWait_DejaDeSerCoordinadora_DicePorQueTermina', async () => {
  const t = toy();
  // la primera lectura la ve confirmada (arranca a esperar) y la siguiente ya no: la confirmación se retiró mientras esperaba
  let llamadas = 0;
  const antes = OA.coordinadoraConfirmada;
  OA.coordinadoraConfirmada = (casa, o) => (++llamadas === 1 ? antes(casa, o) : null);
  try {
    // dos lecturas que lo dicen, sin esperar los 30 s entre una y otra (T-1745)
    const r = await C.ownerWait({ ...t.opts, goneMs: 0, env: { TYCON_OWNER_WAIT_POLL_MS: '1' } });
    assert.strictEqual(r.code, 0);
    assert.match(r.text, /ya no es la coordinadora confirmada/, 'no termina mudo');
  } finally { OA.coordinadoraConfirmada = antes; }
});

// Una sesión que Claude Code cerró mientras esperaba algo: la línea dice qué esperaba (su nota de espera, o la espera
// abierta de su pipeline) y cómo levantarla. Sin nada anotado, lo dice en vez de callarlo.
test('T38 Retiradas_DicenQueEsperaban', () => {
  const t = toy();
  daemon(t, [retire(mins(40), 'aaaabbbb', 27), retire(mins(40), 'eeeeffff', 15), retire(mins(40), 'ccccdddd', 12)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  note(t, SID_NORTE, { text: 'espera', at: iso(mins(70)), waitingFor: 'la firma de la coordinadora', waitingSince: iso(mins(70)) });
  const SID_SUR = 'eeeeffff-sesion-sur';
  job(t, 'eeeeffff', 'trabajo-sur', SID_SUR);
  const waits = path.join(t.state, 'wait-notice', 'waits');
  fs.mkdirSync(waits, { recursive: true });
  fs.writeFileSync(path.join(waits, `${SID_SUR}.json`), JSON.stringify({ session: SID_SUR, story: '9.9', step: 'approve-plan', stepName: 'Aprobar el plan', kind: 'stop', waiting: '¿Apruebo el plan?', openedAt: iso(mins(60)) }));
  const s = C.status(t.opts);
  const norte = s.retired.find((r) => r.sid === SID_NORTE);
  const sur = s.retired.find((r) => r.sid === SID_SUR);
  const anon = s.retired.find((r) => r.short === 'ccccdddd');
  assert.strictEqual(norte.waited, 'la firma de la coordinadora');
  assert.match(sur.waited, /la 9\.9, Aprobar el plan: ¿Apruebo el plan\?/);
  assert.strictEqual(anon.waited, undefined, 'sin nada anotado, sin el campo');
  const text = C.statusText(s);
  assert.match(text, /trabajo-norte: la cerró Claude Code a las \d\d:\d\d por falta de memoria, quieta 27 min, esperando la firma de la coordinadora desde las \d\d:\d\d\. Para levantarla: coordination\.js relaunch --id aaaabbbb/);
  assert.match(text, /ccccdddd: la cerró Claude Code .*quieta 12 min, sin anotar qué esperaba\. Para levantarla: coordination\.js relaunch --id ccccdddd/);
  assert.match(W.renderRetired(s.retired), /trabajo-sur: la cerró Claude Code \(falta de memoria\), quieta 15 min, esperando la 9\.9, Aprobar el plan/);
  const oficina = JSON.stringify(O.buildOffice({ wip: { rows: [], details: [], extra: [], free: [], halfway: [], unreadable: [], retired: s.retired }, nowMs: NOW }).data);
  assert.match(oficina, /esperaba la firma de la coordinadora; para levantarla: claude respawn aaaabbbb/);
  assert.match(oficina, /no anotó qué esperaba; para levantarla: claude respawn ccccdddd/);
});

// ── El turno de tarea pesada en owner-wait: la reserva que vence y el turno que se da solo (@T-580) ─────────────────

const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
const viva = (t, sid, name) => fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: NOW, cwd: t.root }));
const coordDir = (t) => path.join(t.state, 'coordination');
function reserva(t, body) { fs.mkdirSync(coordDir(t), { recursive: true }); fs.writeFileSync(path.join(coordDir(t), 'suite-reserve.json'), JSON.stringify(body)); }
function espera(t, sid, what, at) { fs.mkdirSync(path.join(coordDir(t), 'suite-waits'), { recursive: true }); fs.writeFileSync(path.join(coordDir(t), 'suite-waits', `${sid}.json`), JSON.stringify({ sid, what, at })); }
const grantFile = (t) => path.join(coordDir(t), 'suite-grant.json');
const reserveFile = (t) => path.join(coordDir(t), 'suite-reserve.json');
const turnOpts = (t) => ({ ...t.opts, env: { TYCON_SUITE_TURN: '1' } });

// 🔴 mutación: no anunciar la reserva vencida (el caso de Pinola-2: 63 minutos trabada creyendo que esperaba), anunciarla
// en cada vuelta, o dar el turno con una reserva vencida sin soltar (lo reservado puede seguir corriendo).
test('T-580a OwnerWait_ReservaVencida_AvisaUnaVez_YNoDaElTurnoHastaQueLaSuelten @T-580', () => {
  const t = toy();
  viva(t, 'ses-ana', 'Pinola');
  viva(t, 'ses-bea', 'Bea');
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(91) });
  espera(t, 'ses-bea', '120 suites de repo', mins(30));
  const r = C.ownerWaitOnce(turnOpts(t));
  const linea = r.lines.find((l) => /La reserva del turno/.test(l));
  assert.ok(linea, r.lines.join('\n'));
  assert.match(linea, /«pase de la 9\.9» de Pinola venció a las \d\d:\d\d sin soltarse/);
  assert.match(linea, /Avisale a Pinola que ya no tiene el turno, y soltala o renovala/);
  assert.strictEqual(r.wake, true, 'despierta a la coordinadora');
  assert.ok(!fs.existsSync(grantFile(t)), 'con la reserva vencida sin soltar, el turno no se da solo');
  // el estado la muestra, y la segunda vuelta no la anuncia de nuevo
  assert.match(C.statusText(C.status({ ...turnOpts(t), noTranscripts: true })), /Reserva del turno: «pase de la 9\.9» de Pinola venció a las \d\d:\d\d sin soltarse: el turno no se da solo hasta que la sueltes/);
  assert.ok(!C.ownerWaitOnce(turnOpts(t)).lines.some((l) => /La reserva del turno/.test(l)));
  // el aviso del turno de la coordinadora también la dice, aunque owner-wait no corra
  assert.match(C.capNotice({ ...turnOpts(t), sessionId: COORD }) || '', /la reserva del turno «pase de la 9\.9» de Pinola venció/);
  // suelta, el turno queda libre y la primera de la fila recibe el «arrancá» sola
  fs.rmSync(reserveFile(t));
  const libre = C.ownerWaitOnce(turnOpts(t));
  assert.ok(libre.lines.some((l) => /quedó libre y le di el «arrancá» a Bea, la primera de la fila \(desde las \d\d:\d\d\): avisale que corra/.test(l)), libre.lines.join('\n'));
  assert.strictEqual(JSON.parse(fs.readFileSync(grantFile(t), 'utf8')).to, 'ses-bea');
  assert.match(C.statusText(C.status({ ...turnOpts(t), noTranscripts: true })), /«Arrancá» vigente: Bea desde las \d\d:\d\d \(vence a las \d\d:\d\d\)/);
  // con el «arrancá» vigente no se da otro
  assert.ok(!C.ownerWaitOnce(turnOpts(t)).lines.some((l) => /quedó libre/.test(l)));
});

// 🔴 mutación: dejar en la fila a la que dejó vencer su «arrancá» (sola, se le volvía a dar en cada vuelta: Armani-6,
// 13/12, 25 minutos sin correr nada), o no devolverla a la fila cuando se anota de nuevo después de ese «arrancá».
test('T-1044a OwnerWait_ArrancaVencido_NoSeRepite_YVuelveAlAnotarse @T-1044', () => {
  const t = toy();
  viva(t, 'ses-bea', 'Bea');
  espera(t, 'ses-bea', '120 suites de repo', mins(30));
  fs.mkdirSync(coordDir(t), { recursive: true });
  fs.writeFileSync(grantFile(t), JSON.stringify({ to: 'ses-bea', by: COORD, at: mins(11) }));
  const r = C.ownerWaitOnce(turnOpts(t));
  assert.ok(!r.lines.some((l) => /quedó libre/.test(l)), r.lines.join('\n'));
  assert.strictEqual(JSON.parse(fs.readFileSync(grantFile(t), 'utf8')).at, mins(11), 'no se le dio otro');
  assert.doesNotMatch(C.capNotice({ ...turnOpts(t), sessionId: COORD }) || '', /arrancá» a Bea/);
  // se anota de nuevo después del «arrancá» vencido: vuelve a la fila y lo recibe
  espera(t, 'ses-bea', '120 suites de repo', mins(2));
  const otra = C.ownerWaitOnce(turnOpts(t));
  assert.ok(otra.lines.some((l) => /quedó libre y le di el «arrancá» a Bea/.test(l)), otra.lines.join('\n'));
  // con la nota de turno (`--kind turno`), que repetida no renueva su hora: la espera que `take` volvió a anotar la trae
  viva(t, 'ses-cami', 'Cami');
  fs.rmSync(grantFile(t));
  fs.rmSync(path.join(coordDir(t), 'suite-waits', 'ses-bea.json'));
  note(t, 'ses-cami', { text: 'espero', at: iso(mins(30)), waitingFor: 'turno del portón', waitingSince: iso(mins(30)), waitingKind: 'turno' });
  fs.writeFileSync(grantFile(t), JSON.stringify({ to: 'ses-cami', by: COORD, at: mins(11) }));
  assert.ok(!C.ownerWaitOnce(turnOpts(t)).lines.some((l) => /quedó libre/.test(l)), 'vencido, con la nota sola no vuelve');
  espera(t, 'ses-cami', '120 suites de repo', mins(1));
  const cami = C.ownerWaitOnce(turnOpts(t));
  assert.ok(cami.lines.some((l) => /quedó libre y le di el «arrancá» a Cami/.test(l)), cami.lines.join('\n'));
});

// 🔴 mutación: el aviso de la fila que, con la reserva de otra sesión escrita, sugiere un «arrancá» o un `reserve --to`
// que ya no sirven (`reserve` no la pisa sin --replace), o que con su dueña cerrada dice «cuando se suelte» y nadie la
// va a soltar (@T-693).
test('T-693 Aviso_ConReservaDeOtra_DiceDeQuienEs_YNoSugierePisarla @T-693', () => {
  const t = toy();
  viva(t, 'ses-ana', 'Pinola');
  viva(t, 'ses-bea', 'Bea');
  espera(t, 'ses-bea', '120 suites de repo', mins(30));
  // sin memoria para un segundo lugar: con ella, la reserva de un pase que no arrancó lo ofrece (T-1217)
  const aviso = () => C.capNotice({ ...turnOpts(t), sessionId: COORD, readMemory: () => ({ pct: 10, why: null }) }) || '';
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(5) });
  assert.match(aviso(), /el turno está reservado para «pase de la 9\.9» de Pinola hasta las \d\d:\d\d: cuando se suelte, sigue Bea/);
  assert.match(C.capNotice({ ...turnOpts(t), sessionId: COORD, readMemory: () => ({ pct: 90, why: null }) }) || '', /hay lugar para una segunda al lado de la reserva de Pinola .*grant --to ses-bea/);
  assert.doesNotMatch(aviso(), /grant --to|reserve --for/);
  // vencida sin soltar, lo mismo, y dice que venció
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(91) });
  assert.match(aviso(), /reservado para «pase de la 9\.9» de Pinola \(venció sin soltarse\): cuando se suelte, sigue Bea/);
  // con la sesión dueña cerrada, nadie la va a soltar: la coordinadora la suelta
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(5) });
  fs.rmSync(path.join(t.home, '.claude', 'sessions', 'ses-ana.json'));
  assert.match(aviso(), /la reserva del turno para «pase de la 9\.9» es de Pinola, cuya sesión se cerró: soltala \(heavy-turn\.js release --reserve\) y sigue Bea/);
  // vencida y con la dueña cerrada: no pide avisarle a una sesión que ya no está
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(91) });
  assert.match(aviso(), /su sesión se cerró: soltala \(heavy-turn\.js release --reserve\)\./);
  assert.doesNotMatch(aviso(), /avisale a Pinola/);
});

// 🔴 mutación: darle el «arrancá» a quien espera un pase, darlo con una ejecución grande corriendo, o salteando a la más
// vieja de la fila.
test('T-580b OwnerWait_LaPrimeraDeLaFila_PaseConReserva_NoConElTurnoOcupado @T-580', () => {
  const t = toy();
  viva(t, 'ses-ana', 'Ana');
  viva(t, 'ses-bea', 'Bea');
  espera(t, 'ses-bea', '120 suites de repo', mins(10));
  espera(t, 'ses-ana', 'pase adversarial (Workflow)', mins(40));
  // con una ejecución grande corriendo, nadie recibe nada
  const slot = HT.slotFiles(t.home)[0];
  fs.mkdirSync(path.dirname(slot), { recursive: true });
  fs.writeFileSync(slot, JSON.stringify({ pid: process.pid, sid: 'ses-z', session: 'Zoe', what: 'portables', at: NOW }));
  assert.ok(!C.ownerWaitOnce(turnOpts(t)).lines.some((l) => /quedó libre/.test(l)));
  assert.ok(!fs.existsSync(grantFile(t)) && !fs.existsSync(reserveFile(t)));
  // libre: la más vieja (Ana) espera un pase y recibe la reserva, no el «arrancá»
  fs.rmSync(slot);
  const r = C.ownerWaitOnce(turnOpts(t));
  assert.ok(r.lines.some((l) => /quedó libre y se lo reservé a Ana, la primera de la fila .*lance su pase, sin take.*heavy-turn\.js release --reserve/.test(l)), r.lines.join('\n'));
  const rv = JSON.parse(fs.readFileSync(reserveFile(t), 'utf8'));
  assert.deepStrictEqual([rv.to, rv.sid, fs.existsSync(grantFile(t))], ['ses-ana', COORD, false]);
  assert.ok(!fs.existsSync(path.join(coordDir(t), 'suite-waits', 'ses-ana.json')), 'Ana sale de la fila');
  // el estado muestra la fila con lo que espera cada una y la reserva vigente
  const text = C.statusText(C.status({ ...turnOpts(t), noTranscripts: true }));
  assert.match(text, /Reserva del turno: «pase adversarial \(Workflow\)» de Ana, desde las \d\d:\d\d \(vence a las \d\d:\d\d\)/);
  assert.match(text, /Esperando turno de suite o portón: Bea desde las \d\d:\d\d/);
});
// 🔴 mutación: que owner-wait dé el segundo lugar sólo con el turno libre del todo (la coordinadora lo daba a mano más de
// quince veces el 23/12, T-2192); que lo dé con poca memoria, con la carga alta, con la primera recién arrancada, con un
// «arrancá» sin tomar, o con los dos lugares ocupados.
// stable-data: take y release usan el reloj real, sin fecha inyectable: esta prueba corre con la hora de ahora
test('T-2192 OwnerWait_ConUnaCorriendo_DaElSegundoLugarCuandoEntra @T-2192', () => {
  const t = toy();
  const AHORA = Date.now();
  const antes = (n) => AHORA - n * 60000;
  for (const [sid, name] of [['ses-zoe', 'Zoe'], ['ses-bea', 'Bea'], ['ses-cami', 'Cami']]) viva(t, sid, name);
  const slot = HT.slotFiles(t.home)[0];
  fs.mkdirSync(path.dirname(slot), { recursive: true });
  const zoe = (at) => fs.writeFileSync(slot, JSON.stringify({ pid: process.pid, sid: 'ses-zoe', session: 'Zoe', what: 'portables', at }));
  zoe(antes(2));
  espera(t, 'ses-bea', '120 suites de repo', antes(30));
  espera(t, 'ses-cami', '80 suites de repo', antes(20));
  const vuelta = (pct, load = 0) => C.ownerWaitOnce({ ...turnOpts(t), now: AHORA, readMemory: () => ({ pct, why: null }), readLoad: () => load });
  assert.ok(!vuelta(90).lines.some((l) => /arrancá/.test(l)), 'la primera arrancó hace menos de 5 min');
  zoe(antes(10));
  assert.ok(!vuelta(5).lines.some((l) => /arrancá/.test(l)), 'con poca memoria, nadie');
  assert.ok(!vuelta(90, 1000).lines.some((l) => /arrancá/.test(l)), 'con la carga alta, nadie');
  const r = vuelta(90);
  assert.ok(r.lines.some((l) => /Quedaba el segundo lugar, y le di el «arrancá» a Bea, la primera de la fila/.test(l)), r.lines.join('\n'));
  assert.ok(!vuelta(90).lines.some((l) => /arrancá/.test(l)), 'con el de Bea sin tomar, no se da otro');
  const hijo = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  const bea = HT.take({ home: t.home, arnes: t.arnes, env: { CLAUDE_CODE_SESSION_ID: 'ses-bea', TYCON_SUITE_TURN: '1' }, pid: hijo.pid, what: '120 suites de repo', readMemory: () => ({ pct: 90 }) });
  assert.strictEqual(bea.taken, true, bea.message);
  assert.ok(!vuelta(90).lines.some((l) => /arrancá/.test(l)), 'con los dos ocupados, Cami espera');
  fs.rmSync(slot);
  assert.ok(!vuelta(90).lines.some((l) => /arrancá/.test(l)), 'termina Zoe, pero Bea recién arranca');
  hijo.kill();
  HT.release({ home: t.home, pid: hijo.pid });
  assert.ok(vuelta(90).lines.some((l) => /quedó libre y le di el «arrancá» a Cami/.test(l)), 'termina Bea: Cami recibe el turno');
});

// 🔴 mutación: que el turno de sesión entre tandas tape el turno libre (el 23/12, con dos dados, nadie corría con la
// máquina libre, T-2192); o que la sesión que corrió sus pruebas en un portón chico siga en la fila y reciba el «arrancá»
// que no va a usar (ese día, tres veces).
test('T-2192 OwnerWait_TurnosDeSesionEntreTandas_NoTapanElTurnoLibre @T-2192', () => {
  const t = toy();
  for (const [sid, name] of [['ses-ana', 'Ana'], ['ses-uma', 'Uma'], ['ses-bea', 'Bea'], ['ses-cami', 'Cami']]) viva(t, sid, name);
  for (const to of ['ses-ana', 'ses-uma']) assert.strictEqual(HT.grant({ home: t.home, arnes: t.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, to, wide: true, now: NOW, priorityHead: null }).ok, true);
  // Ana, con su turno de sesión, quedó anotada antes que nadie: no espera el «arrancá» y no tapa a las de atrás
  espera(t, 'ses-ana', '204 suites de repo', mins(50));
  espera(t, 'ses-cami', '80 suites de repo', mins(40));
  espera(t, 'ses-bea', '120 suites de repo', mins(30));
  // Cami corrió sus pruebas en un portón chico: ya no espera
  HT.gateStarted({ home: t.home, arnes: t.arnes, env: { CLAUDE_CODE_SESSION_ID: 'ses-cami', TYCON_SUITE_TURN: '1' }, pid: process.pid, what: 'test-changed: 3 suite(s)', suites: 3 });
  HT.gateEnded({ home: t.home, pid: process.pid });
  assert.strictEqual(HT.readWait(t.home, 'ses-cami', NOW, { keep: true }), null, 'Cami salió de la fila');
  const r = C.ownerWaitOnce({ ...turnOpts(t), readMemory: () => ({ pct: 90, why: null }) });
  assert.ok(r.lines.some((l) => /quedó libre y le di el «arrancá» a Bea, la primera de la fila/.test(l)), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /Cami/.test(l)), r.lines.join('\n'));
});

// 🔴 mutación: que owner-wait le ponga una reserva de pase, o le dé el «arrancá», a la que espera un pase al lado de lo que
// corre (lo dice la nota de turno, sin la fila); o que se lo diga a la coordinadora en cada vuelta.
test('T-2192 OwnerWait_ConUnaCorriendo_LaQueEsperaUnPaseSigueEsperando @T-2192', () => {
  const t = toy();
  viva(t, 'ses-zoe', 'Zoe');
  viva(t, 'ses-bea', 'Bea');
  const slot = HT.slotFiles(t.home)[0];
  fs.mkdirSync(path.dirname(slot), { recursive: true });
  fs.writeFileSync(slot, JSON.stringify({ pid: process.pid, sid: 'ses-zoe', session: 'Zoe', what: 'portables', at: mins(20) }));
  note(t, 'ses-bea', { text: 'espero', at: iso(mins(30)), waitingFor: 'turno del pase', waitingSince: iso(mins(30)), waitingKind: 'turno' });
  espera(t, 'ses-bea', 'pase adversarial (Workflow)', mins(30));
  const r = C.ownerWaitOnce({ ...turnOpts(t), readMemory: () => ({ pct: 90, why: null }), readLoad: () => 0 });
  assert.ok(!r.lines.some((l) => /Bea/.test(l)), r.lines.join('\n'));
  assert.ok(!fs.existsSync(reserveFile(t)) && !fs.existsSync(grantFile(t)));
});

// 🔴 mutación: que el aviso, con la reserva de otra sesión, diga «cuando se suelte» aunque haya lugar a su lado, ofrezca
// el segundo lugar con poca memoria, o diga «hay lugar para una segunda» que la reserva no deja tomar (el 12/12, T-1015).
test('T-1015 Aviso_ConReservaDeOtra_OfreceElSegundoLugar @T-1015', () => {
  const t = toy();
  viva(t, 'ses-ana', 'Pinola');
  viva(t, 'ses-bea', 'Bea');
  espera(t, 'ses-bea', '120 suites de repo', mins(30));
  const aviso = (pct) => C.capNotice({ ...turnOpts(t), sessionId: COORD, readMemory: () => ({ pct, why: null }) }) || '';
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'revisores de la 9.9', to: 'ses-ana', toSession: 'Pinola', at: mins(5) });
  // con memoria: el segundo lugar al lado de la reserva, con el comando
  assert.match(aviso(55), /no corre ninguna suite completa y hay 1 esperando turno: hay lugar para una segunda al lado de la reserva de Pinola \(memoria libre 55 %, piso 40 %\): dale el «arrancá» a Bea: heavy-turn\.js grant --to ses-bea\./);
  // debajo del piso: como antes, cuando se suelte
  const low = aviso(30);
  assert.match(low, /el turno está reservado para «revisores de la 9\.9» de Pinola hasta las \d\d:\d\d: cuando se suelte, sigue Bea/);
  assert.doesNotMatch(low, /grant --to/);
  // la ejecución de Pinola corre con su reserva y Bea espera un pase: no hay «una segunda» que ofrecer, y dice por qué
  fs.writeFileSync(path.join(coordDir(t), 'suite-waits', 'ses-bea.json'), JSON.stringify({ sid: 'ses-bea', what: 'pase adversarial (Workflow)', at: mins(30) }));
  const slot = HT.slotFiles(t.home)[0];
  fs.writeFileSync(slot, JSON.stringify({ pid: process.pid, sid: 'ses-ana', session: 'Pinola', what: '204 suites de repo', at: mins(3) }));
  const withPass = aviso(55);
  assert.match(withPass, /corre Pinola \(204 suites de repo, desde las \d\d:\d\d\); la segunda no entra \(un pase no va al lado de una ejecución grande\): el turno está reservado para «revisores de la 9\.9» de Pinola hasta las \d\d:\d\d: cuando se suelte, sigue Bea\./);
  assert.doesNotMatch(withPass, /hay lugar para una segunda/);
});

// 🔴 mutación: no avisar a la sesión cuya reserva se reemplazó por la de otra, o avisar al renovar la de la misma sesión.
test('T-580c OwnerWait_ReservaReemplazada_AvisaALaDeAntes_RenovarNo @T-580', () => {
  const t = toy();
  viva(t, 'ses-ana', 'Ana');
  viva(t, 'ses-bea', 'Bea');
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de Ana', to: 'ses-ana', toSession: 'Ana', at: mins(20) });
  assert.deepStrictEqual(C.ownerWaitOnce(turnOpts(t)).lines.filter((l) => /reserva/i.test(l)), []);
  // renovada para la misma sesión: nada
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de Ana, otra vuelta', to: 'ses-ana', toSession: 'Ana', at: mins(5) });
  assert.deepStrictEqual(C.ownerWaitOnce(turnOpts(t)).lines.filter((l) => /reserva/i.test(l)), []);
  // reemplazada por la de otra sesión: se avisa a la de antes, una vez
  reserva(t, { sid: COORD, session: 'Coordinadora', what: 'pase de Bea', to: 'ses-bea', toSession: 'Bea', at: mins(1) });
  const r = C.ownerWaitOnce(turnOpts(t));
  assert.ok(r.lines.some((l) => /La reserva del turno para «pase de Ana, otra vuelta» \(de Ana\) se reemplazó por la de «pase de Bea» \(de Bea\): avisale a Ana que ya no tiene el turno/.test(l)), r.lines.join('\n'));
  assert.deepStrictEqual(C.ownerWaitOnce(turnOpts(t)).lines.filter((l) => /reserva/i.test(l)), []);
});

// ── owner-wait no junta memoria vuelta a vuelta ─────────────────────────────────────────────────────────────────────
// Cada vuelta relee el registro de fondo de Claude Code y arma las cerradas; la espera entre vueltas tiene que ceder al
// bucle de eventos, donde corre la recolección de basura de Node. Un proceso que no cede nunca junta esa basura y su
// memoria sube sin parar. Corre en otro proceso, con su propia casa de prueba, y mide en cada vuelta.

/** Lo que corre el proceso hijo: owner-wait real en una casa de juguete, con la memoria anotada en cada vuelta. */
function owMemoriaHijo(raiz, casaBase, vueltasPedidas) {
  const fs = require('fs');
  const path = require('path');
  const DS = require(path.join(raiz, 'scripts', 'lib', 'delegated-signing.js'));
  const OA = require(path.join(raiz, 'scripts', 'lib', 'owner-approvals.js'));
  const { stateDir } = require(path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
  const C = require(path.join(raiz, 'scripts', 'tools', 'coordination.js'));
  const home = path.join(casaBase, 'home');
  const arnes = path.join(casaBase, 'arnes');
  fs.mkdirSync(arnes, { recursive: true });
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const ahora = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const coord = 'coord-sid-1';
  const d = { name: 'relay-designation', status: 'ok', ts: iso(ahora), sesion: coord, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
  fs.writeFileSync(path.join(state, 'gates.log'), `${JSON.stringify(d)}\n${JSON.stringify(DS.confirmationRecord(d, iso(ahora)))}\n`);
  fs.writeFileSync(path.join(home, '.claude', 'sessions', `${coord}.json`), JSON.stringify({ pid: process.pid, sessionId: coord, name: 'Coordinadora', status: 'busy', statusUpdatedAt: ahora, cwd: casaBase }));
  // el registro de fondo de un día de trabajo: muchas sesiones levantadas y 90 que Claude Code cerró
  const renglones = [];
  for (let i = 0; i < 3600; i += 1) renglones.push(`[${iso(ahora - (3600 - i) * 20000)}] [bg] bg claimed-spare ${(0x10000000 + i).toString(16)} (fleet)`);
  for (let i = 0; i < 90; i += 1) {
    const corto = (0xa0000000 + i).toString(16);
    renglones.push(`[${iso(ahora - (90 - i) * 600000)}] [bg] bg retire ${corto}: idle-prompt, idle 8h`);
    fs.mkdirSync(path.join(home, '.claude', 'jobs', corto), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'jobs', corto, 'state.json'), JSON.stringify({ state: 'working', name: `trabajo-${i}`, sessionId: `${corto}-sesion`, daemonShort: corto, cwd: casaBase }));
  }
  fs.writeFileSync(path.join(home, '.claude', 'daemon.log'), `${renglones.join('\n')}\n`);
  const opts = { home, arnes, sessionId: coord, goneMs: 0, env: { TYCON_OWNER_WAIT_POLL_MS: '1' }, ownerWaits: () => ({ esperas: [], problemas: [] }) };
  const confirmada = OA.coordinadoraConfirmada;
  let vueltas = -1;
  const heap = [];
  // cuántas veces la espera dejó correr el bucle de eventos: una que no cede no suma nunca
  let cedidas = 0;
  let vivo = true;
  const tic = () => { cedidas += 1; if (vivo) setImmediate(tic); };
  setImmediate(tic);
  // cada 25 vueltas, la memoria después de juntar la basura y las veces que cedió hasta ahí
  const limpio = [];
  const cedidasEn = [];
  // cada vuelta pregunta una vez quién es la coordinadora: ahí se mide, y tras las vueltas pedidas deja de serlo
  OA.coordinadoraConfirmada = (casa, o = {}) => {
    if (vueltas >= 0) {
      heap.push(process.memoryUsage().heapUsed);
      if (vueltas % 25 === 0) { global.gc(); limpio.push(process.memoryUsage().heapUsed); cedidasEn.push(cedidas); }
    }
    vueltas += 1;
    return vueltas > vueltasPedidas ? null : confirmada(casa, { arnes, ...o });
  };
  // las cerradas ya anunciadas, como en una máquina que lleva rato con owner-wait
  C.ownerWaitOnce(opts);
  vueltas = 0;
  Promise.resolve(C.ownerWait(opts)).then((r) => {
    vivo = false;
    process.stdout.write(JSON.stringify({ heap, limpio, cedidasEn, fin: r.text }));
  });
}

test('OwnerWait_MilesDeVueltas_LaMemoriaNoCrece', () => {
  const { spawnSync } = require('child_process');
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-memoria-'));
  // la casa del arnés sale de la de prueba aunque la máquina la mude con TYCON_HOME; sin medir cobertura, que haría las
  // vueltas mucho más lentas sin cambiar lo que se mide
  const env = { ...process.env, HOME: path.join(casa, 'home'), USERPROFILE: path.join(casa, 'home'), TMPDIR: casa, TYCON_HOME: '' };
  delete env.NODE_V8_COVERAGE;
  const r = spawnSync(process.execPath, ['--expose-gc', '-e', `(${owMemoriaHijo.toString()})(process.argv[1], process.argv[2], 1500)`, ROOT, casa], {
    encoding: 'utf8', timeout: 120000, env,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const { heap, limpio, cedidasEn, fin } = JSON.parse(r.stdout);
  assert.match(fin, /ya no es la coordinadora confirmada/, 'terminó por las vueltas pedidas, no por una novedad');
  assert.ok(heap.length >= 1500, `midió ${heap.length} vueltas`);
  // La memoria se mide después de juntar la basura a mano (cada 25 vueltas): sin eso la prueba mide la basura que node
  // todavía no juntó, que en Windows junta más tarde. Juntarla a mano taparía una espera que no cede al bucle de eventos,
  // así que eso se mide aparte, con las veces que el bucle corrió. Las primeras 500 vueltas (20 medidas) son el arranque:
  // cargar y compilar las piezas sube la memoria una vez. De lo que sigue, lo más bajo de la primera quinta parte contra
  // lo más bajo de la última
  const medidas = limpio.slice(20);
  const quinto = Math.floor(medidas.length / 5);
  const minimo = (xs) => Math.min(...xs) / 1048576;
  const crecio = minimo(medidas.slice(-quinto)) - minimo(medidas.slice(0, quinto));
  assert.ok(crecio < 0.5, `la memoria de JavaScript que queda tras juntar la basura creció ${crecio.toFixed(2)} MB entre la primera y la última parte de las vueltas`);
  const cedio = cedidasEn[cedidasEn.length - 1] - cedidasEn[19];
  assert.ok(cedio >= 100, `la espera cedió al bucle de eventos ${cedio} veces en 1000 vueltas: no cede`);
});

// T-1458: una sesión nombró el turno en su espera con palabras sueltas (o lo pidió sólo por mensaje): no estaba en la
// fila, la espera la callaba como quieta, y con el turno libre nadie se lo dio en 139 minutos.
// 🔴 mutación: sin el aviso, la coordinadora no se entera de que esa sesión cree haber pedido el turno.
test('T-1458 TurnWait_NombraElTurnoSinDeclararlo_LaCoordinadoraLoLeeUnaVez', () => {
  const t = toy();
  const ses = (sid, name) => fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', kind: 'bg', status: 'idle', statusUpdatedAt: mins(20), cwd: t.root }));
  ses('ses-suelta', 'Suelta');
  ses('ses-fila', 'Fila');
  ses('ses-pase', 'Pase');
  ses('ses-empuje', 'Empuje');
  note(t, 'ses-suelta', { text: '10.25: espera', at: recien(), waitingFor: 'el turno de la coordinadora para el portón', waitingSince: recien() });
  note(t, 'ses-fila', { text: '10.26: espera', at: recien(), waitingFor: 'el turno del portón', waitingSince: recien(), waitingKind: 'turno' });
  note(t, 'ses-pase', { text: '10.27: espera', at: recien(), waitingFor: 'el turno para su pase adversarial', waitingSince: recien() });
  note(t, 'ses-empuje', { text: '10.28: espera', at: recien(), waitingFor: 'su turno de empuje', waitingSince: recien() });
  const s = C.status(t.opts);
  assert.deepStrictEqual((s.turnOutsideQueue || []).map((x) => x.sid), ['ses-suelta']);
  assert.ok(s.suiteWaiting.some((x) => x.sid === 'ses-fila'), 'la declarada está en la fila');
  assert.match(C.statusText(s), /Nombran un turno en su espera y no están en la fila: Suelta \(«el turno de la coordinadora para el portón», desde las \d\d:\d\d\)/);
  const aviso = C.capNotice(t.opts) || '';
  assert.match(aviso, /Coordinación: Suelta anotó a las \d\d:\d\d que espera «el turno de la coordinadora para el portón» y no está en la fila del turno: si pide el turno pesado, anotala \(heavy-turn\.js ask --to ses-suelta --for "<qué corre>"\)/);
  assert.doesNotMatch(aviso, /Fila anotó|Pase anotó|Empuje anotó/);
  assert.doesNotMatch(C.capNotice(t.opts) || '', /Suelta anotó/, 'una vez por espera');
  // sin ninguna, el estado no trae el campo
  const limpio = toy();
  assert.ok(!('turnOutsideQueue' in C.status(limpio.opts)));
});

// 🔴 Falla con: owner-wait dice la caída una sola vez (T-2191) → la de las 9:06 esperó 251 min sin que nadie la decidiera
test('T-2191 OwnerWait_CaidaSinDecidir_VuelveCada30MinOAlVencerSuEspera', () => {
  const t = toy();
  daemon(t, [retire(mins(1), 'aaaabbbb', 27)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  launchedBy(t, 'trabajo-norte');
  const at = (min) => C.ownerWaitOnce({ ...t.opts, now: NOW + min * 60000 }).lines;
  assert.strictEqual(at(0).length, 1, 'la primera vez, como siempre');
  assert.deepStrictEqual(at(29), [], 'antes de los 30 min no vuelve');
  const otra = at(31);
  assert.strictEqual(otra.length, 1);
  assert.match(otra[0], /^trabajo-norte: la cerró Claude Code .* Sigue sin decidir \(cayó hace 32 min\): relanzala, cerrala con coordination\.js close --id aaaabbbb, o anotá por qué espera: keep-idle --reason "<por qué>" --until HH:MM \(hasta 4 h\)\.$/);
  // con su espera anotada hasta una hora, no vuelve antes de esa hora
  fs.writeFileSync(path.join(C.coordinationDir(t.home), 'idle-reason.json'), JSON.stringify({ at: NOW + 31 * 60000, expiresAt: NOW + 61 * 60000, retiredUntil: NOW + 150 * 60000, sid: COORD, reason: 'espero el pedido', sids: ['aaaabbbb'] }));
  assert.deepStrictEqual(at(100), [], 'cubierta por la espera');
  assert.strictEqual(at(151).length, 1, 'vencida la espera, vuelve');
});

// 🔴 Falla con: repetir también las que no abrió la coordinación, o las de sin registro (Fable 6) → el aviso nombra cada
//    30 min las sesiones del dueño
test('T-2191 OwnerWait_SinRegistroOAjena_NoVuelve: sin launched.json la caída sale una vez y no vuelve; la de otro nombre no sale', () => {
  const t = toy();
  daemon(t, [retire(mins(1), 'aaaabbbb', 27)]);
  job(t, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  assert.strictEqual(C.ownerWaitOnce(t.opts).lines.length, 1);
  assert.deepStrictEqual(C.ownerWaitOnce({ ...t.opts, now: NOW + 40 * 60000 }).lines, []);
  const t2 = toy();
  daemon(t2, [retire(mins(1), 'aaaabbbb', 27)]);
  job(t2, 'aaaabbbb', 'trabajo-norte', SID_NORTE);
  launchedBy(t2, 'otra-sesion');
  assert.deepStrictEqual(C.ownerWaitOnce(t2.opts).lines, []);
  assert.deepStrictEqual(C.ownerWaitOnce({ ...t2.opts, now: NOW + 40 * 60000 }).lines, []);
});
