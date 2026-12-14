'use strict';
// background-dialog.test.js — T-996 y T-1001: un cuadro abierto en una sesión de fondo.
// T-996: una sesión de fondo que abre un cuadro (AskUserQuestion, «dialog open» de Claude Code) queda esperando en una
// pestaña que nadie mira. Con los ganchos apagados el archivo de estado no lo anota, y `status` la daba sin trabajo:
// Claude Code mismo la da `waiting`, y eso alcanza para que el estado y owner-wait lo digan.
// T-1001: `relaunch` la devolvía con el mismo cuadro (Claude Code lo guarda en su ficha de fondo y lo repone). Ahora
// mira cómo vuelve y, si vuelve con el cuadro, lo dice y dice que hace falta una sesión nueva y cómo abrirla.
// Nada acá lee la casa real: cada caso arma su carpeta de juguete y la pasa como `home`, sin tocar HOME.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

// stable-data: relaunch anota la hora real del reloj al lanzar; las sesiones de juguete van relativas a esa hora
const NOW = Date.now();
const COORD = 'sid-coord';
const SID_VIEJA = 'dddddddd-0000-4000-8000-000000000000';

function toy() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cuadro-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOW).toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const t = { root, home, state, arnes, opts: { home, arnes, env: { TYCON_REPOS_ROOT: repos }, now: NOW } };
  session(t, COORD, 'COORD', { kind: 'interactive' });
  return t;
}
// un archivo de sesión como lo escribe Claude Code, viva (el pid de esta prueba)
function session(t, sid, name, extra = {}) {
  fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({
    pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: NOW - 20 * 60000, cwd: t.root, ...extra,
  }));
}
// la ficha de fondo de Claude Code; `overlay` es el cuadro que guarda pendiente (`needsOverlay`)
function job(t, jobId, { name = 'Vizcacha', cwd = t.root, overlay = null } = {}) {
  const dir = path.join(claudeDir(t.home), 'jobs', jobId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({
    state: 'stopped', respawnFlags: ['-n', name, '--permission-mode', 'auto'], name, sessionId: SID_VIEJA, cwd, ...(overlay ? { needsOverlay: overlay } : {}),
  }));
}
// la coordinadora confirmada por el dueño, como la deja su confirmación: owner-wait sólo corre para ella
function confirmar(t) {
  const DS = require(path.join(ROOT, 'scripts', 'lib', 'delegated-signing.js'));
  fs.writeFileSync(path.join(t.arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const d = { name: 'relay-designation', status: 'ok', ts: new Date(NOW).toISOString(), sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
  fs.appendFileSync(path.join(t.state, 'gates.log'), `${JSON.stringify(DS.confirmationRecord(d, new Date(NOW).toISOString()))}\n`);
}
function vuelta(t, now = NOW) {
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
  const confirmada = OA.coordinadoraConfirmada;
  OA.coordinadoraConfirmada = (casa, o = {}) => confirmada(casa, { arnes: t.arnes, ...o });
  try {
    return C.ownerWaitOnce({ ...t.opts, now, sessionId: COORD, ownerWaits: () => ({ esperas: [], problemas: [] }), signatureDestinos: () => [] });
  } finally { OA.coordinadoraConfirmada = confirmada; }
}

test('T996a Status_CuadroDeFondo: la de fondo que Claude da esperando en un cuadro es una trabada, sin ganchos; la interactiva no', () => {
  // 🔴 mutación: stalledOf mirando sólo «permission» la deja fuera, y status la da sin trabajo (Pratto-5, 1 h 30)
  const t = toy();
  job(t, 'cccc0001', { name: 'Pratto' });
  session(t, 'sid-pratto', 'Pratto', { kind: 'bg', jobId: 'cccc0001', status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: NOW - 90 * 60000 });
  job(t, 'cccc0002', { name: 'Tero' });
  session(t, 'sid-tero', 'Tero', { kind: 'bg', jobId: 'cccc0002', status: 'waiting', waitingFor: 'dialog open', statusUpdatedAt: NOW - 10 * 60000 });
  // con una persona delante, el cuadro es de ella: no es una trabada (la pregunta va por el aviso de las preguntas)
  session(t, 'sid-ana', 'Ana', { kind: 'interactive', status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: NOW - 5 * 60000 });
  // de fondo y quieta: nada
  session(t, 'sid-quieta', 'Quieta', { kind: 'bg', jobId: 'cccc0003', status: 'idle' });
  // 🔴 mutación: tomar como cuadro una de fondo esperando sin decir qué (un permiso ya resuelto que Claude Code todavía da
  // esperando) la anuncia trabada sin estarlo
  session(t, 'sid-muda', 'Muda', { kind: 'bg', jobId: 'cccc0004', status: 'waiting' });
  const s = C.status({ ...t.opts, noTranscripts: true });
  const pratto = s.stalled.find((x) => x.session === 'Pratto');
  const tero = s.stalled.find((x) => x.session === 'Tero');
  assert.ok(pratto && tero, JSON.stringify(s.stalled));
  assert.strictEqual(pratto.cuadro, 'input needed');
  assert.strictEqual(tero.cuadro, 'dialog open');
  assert.strictEqual(pratto.since, NOW - 90 * 60000, 'desde que Claude la dio esperando');
  assert.ok(!s.stalled.some((x) => ['Ana', 'Quieta', 'Muda'].includes(x.session)), JSON.stringify(s.stalled));
  assert.ok(!s.working.some((x) => x.session === 'Pratto'), 'tampoco «trabajando»');
  const txt = C.statusText(s);
  assert.match(txt, /Trabadas: .*Pratto: con un cuadro abierto en su pestaña \(«input needed»\), hace 90 min/);
  assert.doesNotMatch(txt, /Pratto: esperando un permiso/, 'un cuadro no es un permiso');
});

test('T996b OwnerWait_CuadroDeFondo: despierta a la coordinadora una vez, dice cómo entrar y qué hacer si nadie puede contestarlo', () => {
  // 🔴 mutación: sin el cuadro entre las trabadas, owner-wait no dice nada y la coordinadora no se entera
  const t = toy();
  confirmar(t);
  job(t, 'cccc0001', { name: 'Pratto', overlay: 'approve message from uds:/tmp/cc-socks/1.sock (claims name: COORD)' });
  session(t, 'sid-pratto', 'Pratto', { kind: 'bg', jobId: 'cccc0001', status: 'waiting', waitingFor: 'dialog open', statusUpdatedAt: NOW - 3 * 60000 });
  const r = vuelta(t);
  assert.strictEqual(r.wake, true, 'pide algo: la despierta');
  const txt = r.lines.join('\n');
  assert.match(txt, /Pratto tiene un cuadro abierto en su pestaña desde las \d\d:\d\d \(«dialog open»\)/);
  assert.match(txt, /Claude Code anota: «approve message from uds:\/tmp\/cc-socks\/1\.sock \(claims name: COORD\)»/, 'lo que guarda la ficha ayuda a saber qué cuadro es');
  assert.match(txt, /claude attach Pratto/);
  assert.match(txt, /relaunch no lo cierra: hace falta una sesión nueva/);
  assert.doesNotMatch(txt, /espera un permiso/);
  // la misma espera, otra vuelta: nada
  assert.deepStrictEqual(vuelta(t, NOW + 2000).lines, []);
  // contestado: lo dice sin despertar, y nombra el cuadro, no un permiso
  session(t, 'sid-pratto', 'Pratto', { kind: 'bg', jobId: 'cccc0001', status: 'busy', statusUpdatedAt: NOW + 3000 });
  const r2 = vuelta(t, NOW + 4000);
  assert.strictEqual(r2.wake, false);
  assert.deepStrictEqual(r2.lines, ['Pratto siguió: el cuadro ya no está abierto']);
});

test('T996c CapNotice_PreguntaDeFondo: con el gancho prendido, la coordinadora sin confirmar sigue viendo «le preguntó»', () => {
  // 🔴 mutación: la de fondo que va a las trabadas deja de ir a las preguntas, y la coordinadora designada sin confirmar
  // (owner-wait no le habla) no se entera
  const t = toy();
  job(t, 'cccc0001', { name: 'Pratto' });
  session(t, 'sid-pratto', 'Pratto', { kind: 'bg', jobId: 'cccc0001', status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: NOW - 4 * 60000 });
  const dir = path.join(t.state, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sid-pratto.json'), JSON.stringify({ schema: 1, session: 'sid-pratto', tool: 'claude', waitingForOwner: true, waitingFor: 'una respuesta', updatedAt: new Date(NOW - 4 * 60000).toISOString() }));
  const n = C.capNotice({ ...t.opts, sessionId: COORD }) || '';
  assert.match(n, /Coordinación: Pratto le preguntó a la persona en su pestaña, hace 4 min\./);
  assert.ok(C.status({ ...t.opts, noTranscripts: true }).stalled.some((x) => x.session === 'Pratto' && x.cuadro === 'input needed'), 'y sigue entre las trabadas');
});

// Un lanzador de juguete: anota cada llamada y deja viva la sesión relanzada con el estado que se le pide; con `despues`
// ({ ms, estado }), un proceso suelto le cambia el estado un rato después, como el cuadro que Claude Code muestra al arrancar.
function relauncher(t, estado, despues = null) {
  const script = path.join(t.root, 'relauncher.js');
  fs.writeFileSync(script, `
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(t.root, 'calls.log'))}, JSON.stringify({ argv: a }) + '\\n');
const sessions = ${JSON.stringify(path.join(t.home, '.claude', 'sessions'))};
const base = { pid: ${process.pid}, nameSource: 'user', kind: 'bg', startedAt: Date.now(), statusUpdatedAt: Date.now(), cwd: process.cwd(), ...${JSON.stringify(estado)} };
if (a[0] === 'respawn') fs.writeFileSync(path.join(sessions, 'sid-r.json'), JSON.stringify({ ...base, sessionId: 'sid-r', name: 'Vizcacha', jobId: a[1] }));
const despues = ${JSON.stringify(despues)};
if (despues && a[0] === 'respawn') {
  const file = path.join(sessions, 'sid-r.json');
  const code = 'const fs=require("fs");setTimeout(()=>{const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,"utf8"));fs.writeFileSync(f,JSON.stringify({...j,...JSON.parse(process.argv[2])}));},' + despues.ms + ')';
  require('child_process').spawn(process.execPath, ['-e', code, file, JSON.stringify(despues.estado)], { detached: true, stdio: 'ignore' }).unref();
}
`);
  return { bin: process.execPath, prefix: [script] };
}

test('T1001a Relaunch_VuelveConElCuadro: lo dice, no lo da por relanzada bien, y dice cómo abrir una sesión nueva', () => {
  // 🔴 mutación: relaunch sin mirar cómo vuelve dice «relancé» y la sesión sigue trabada en el mismo cuadro
  const t = toy();
  const work = path.join(t.root, 'work');
  fs.mkdirSync(work);
  job(t, 'dddd0001', { cwd: work, overlay: 'approve message from uds:/tmp/cc-socks/9.sock (claims name: COORD)' });
  const r = C.relaunch({ ...t.opts, env: {}, id: 'dddd0001', waitMs: 2000, dialogWaitMs: 1500, launcher: relauncher(t, { status: 'waiting', waitingFor: 'dialog open' }) });
  assert.strictEqual(r.ok, false, r.message);
  assert.match(r.message, /^Relancé «Vizcacha» \(dddd0001\), pero volvió con un cuadro abierto en su pestaña \(«dialog open»\)/);
  assert.match(r.message, /Claude Code anota: «approve message from uds:\/tmp\/cc-socks\/9\.sock \(claims name: COORD\)»/);
  assert.match(r.message, /relanzarla no lo cierra/);
  assert.match(r.message, /claude attach Vizcacha/);
  assert.match(r.message, /hace falta una sesión nueva: coordination\.js stop --name Vizcacha y después coordination\.js open .*--cwd .*work/);
  // la conversación no pasa a la nueva: su archivo, para que el encargo diga dónde quedó
  const charla = path.join(claudeDir(t.home), 'projects', work.replace(/[^A-Za-z0-9-]/g, '-'), `${SID_VIEJA}.jsonl`);
  assert.ok(r.message.includes(charla), r.message);
});

test('T1001b Relaunch_CuadroSinFichaPendiente: lo ve igual al aparecer; vuelta bien, como siempre', () => {
  // sin cuadro pendiente en la ficha no espera de más, pero si ya volvió esperando en un cuadro, lo dice
  const t = toy();
  job(t, 'dddd0001');
  const r = C.relaunch({ ...t.opts, env: {}, id: 'dddd0001', waitMs: 2000, launcher: relauncher(t, { status: 'waiting', waitingFor: 'input needed' }) });
  assert.strictEqual(r.ok, false, r.message);
  assert.match(r.message, /volvió con un cuadro abierto en su pestaña \(«input needed»\)/);
  assert.doesNotMatch(r.message, /Claude Code anota/, 'sin cuadro en la ficha no inventa uno');
  // vuelta quieta, con cuadro pendiente en la ficha: mira el rato y la da por relanzada
  const t2 = toy();
  job(t2, 'dddd0001', { overlay: 'algo' });
  const r2 = C.relaunch({ ...t2.opts, env: {}, id: 'dddd0001', waitMs: 2000, dialogWaitMs: 400, launcher: relauncher(t2, { status: 'idle' }) });
  assert.strictEqual(r2.ok, true, r2.message);
  assert.match(r2.message, /relancé «Vizcacha» \(dddd0001\)/);
  // un permiso no es un cuadro: lo dice el aviso de las trabadas, relaunch no lo confunde
  const t3 = toy();
  job(t3, 'dddd0001');
  const r3 = C.relaunch({ ...t3.opts, env: {}, id: 'dddd0001', waitMs: 2000, launcher: relauncher(t3, { status: 'waiting', waitingFor: 'permission prompt' }) });
  assert.strictEqual(r3.ok, true, r3.message);
});

test('T1001c Relaunch_CuadroQueApareceDespues: con cuadro pendiente en la ficha mira hasta que aparece; si trabaja, deja de mirar', () => {
  // 🔴 mutación: mirar sólo cómo apareció (sin el bucle) no ve el cuadro que Claude Code muestra un momento después
  const t = toy();
  job(t, 'dddd0001', { overlay: 'algo pendiente' });
  const r = C.relaunch({ ...t.opts, env: {}, id: 'dddd0001', waitMs: 2000, dialogWaitMs: 4000, launcher: relauncher(t, { status: 'idle' }, { ms: 300, estado: { status: 'waiting', waitingFor: 'dialog open' } }) });
  assert.strictEqual(r.ok, false, r.message);
  assert.match(r.message, /volvió con un cuadro abierto en su pestaña \(«dialog open»\)/);
  // ya trabajando al aparecer: no espera al cuadro que llegaría después
  const t2 = toy();
  job(t2, 'dddd0001', { overlay: 'algo pendiente' });
  const r2 = C.relaunch({ ...t2.opts, env: {}, id: 'dddd0001', waitMs: 2000, dialogWaitMs: 4000, launcher: relauncher(t2, { status: 'busy' }, { ms: 1500, estado: { status: 'waiting', waitingFor: 'dialog open' } }) });
  assert.strictEqual(r2.ok, true, r2.message);
});

// T-1137: tras un cambio de cuenta de Claude en la máquina, Claude Code no manda nada a nombre de una sesión de fondo que
// arrancó con la otra. Cada mensaje termina en un error de la API en su conversación y la sesión queda quieta, sin cuadro
// en su archivo de sesión: owner-wait no la marcaba (nueve sesiones de la MacBook, ~1,5 h, 14/12).
function conversation(t, sid, entries) {
  const dir = path.join(claudeDir(t.home), 'projects', t.root.replace(/[^A-Za-z0-9-]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`);
}
const userMsg = (min, text = 'COORD → Tero: ¿seguís?') => ({ type: 'user', timestamp: new Date(NOW - min * 60000).toISOString(), message: { role: 'user', content: text } });
const apiError = (min, text, apiError) => ({ type: 'assistant', isApiErrorMessage: true, apiError, error: 'unknown', timestamp: new Date(NOW - min * 60000).toISOString(), message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] } });
const OWNER_TEXT = 'This session belongs to another account, so nothing was sent. Send a message to choose which account to use.';

test('T1137a OwnerWait_SesionDeOtraCuenta: la de fondo que Claude Code no deja hablar por la cuenta es una trabada, y owner-wait lo dice', () => {
  // 🔴 mutación: sin mirar su conversación, la quieta de otra cuenta no sale entre las trabadas y nadie se entera
  const t = toy();
  confirmar(t);
  job(t, 'cccc0011', { name: 'Tero' });
  session(t, 'sid-tero', 'Tero', { kind: 'bg', jobId: 'cccc0011', status: 'idle', statusUpdatedAt: NOW - 40 * 60000 });
  conversation(t, 'sid-tero', [userMsg(41), apiError(40, OWNER_TEXT, 'stored_login_refused'), { type: 'system', subtype: 'turn_duration', timestamp: new Date(NOW - 40 * 60000).toISOString() }]);
  // 🔴 mutación: tomar cualquier error de la API como trabada (el tope de uso se levanta solo)
  job(t, 'cccc0012', { name: 'Tope' });
  session(t, 'sid-tope', 'Tope', { kind: 'bg', jobId: 'cccc0012', status: 'idle' });
  conversation(t, 'sid-tope', [userMsg(30), apiError(29, "You've hit your weekly limit", 'usage_limit_reached')]);
  // con una persona delante, la ve ella
  session(t, 'sid-ana', 'Ana', { kind: 'interactive', status: 'idle' });
  conversation(t, 'sid-ana', [userMsg(30), apiError(29, OWNER_TEXT, 'stored_login_refused')]);
  const s = C.status({ ...t.opts, noTranscripts: true });
  assert.deepStrictEqual(s.stalled.map((x) => x.session), ['Tero'], JSON.stringify(s.stalled));
  assert.strictEqual(s.stalled[0].cuenta, true);
  assert.strictEqual(s.stalled[0].since, NOW - 40 * 60000, 'desde el error, no desde que se puso quieta');
  assert.ok(!s.quiet.some((x) => x.session === 'Tero'), 'tampoco «quieta»: cerrarla o darle trabajo no la destraba');
  assert.match(C.statusText(s), /Trabadas: Tero: sin recibir mensajes, Claude Code no manda nada a su nombre \(«This session belongs to another account/);
  const r = vuelta(t);
  assert.strictEqual(r.wake, true);
  const txt = r.lines.join('\n');
  assert.match(txt, /^Tero no recibe mensajes desde las \d\d:\d\d: Claude Code no manda nada a su nombre \(«This session belongs to another account/);
  assert.match(txt, /Arrancó con otra cuenta de Claude que la de ahora, y lo que le escribas se pierde\. La destraba la persona: claude attach Tero y elegir la cuenta\. Si nadie puede, relaunch no alcanza: hace falta una sesión nueva/);
  assert.doesNotMatch(txt, /Tope|Ana/);
  assert.deepStrictEqual(vuelta(t, NOW + 2000).lines, [], 'una vez');
  // la persona eligió la cuenta y la sesión contestó: siguió
  conversation(t, 'sid-tero', [userMsg(41), apiError(40, OWNER_TEXT, 'stored_login_refused'), userMsg(1, 'sigo'), { type: 'assistant', timestamp: new Date(NOW).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Sigo con T-41.' }] } }]);
  const r2 = vuelta(t, NOW + 4000);
  assert.deepStrictEqual(r2.lines, ['Tero siguió: el cuadro ya no está abierto']);
});

test('T1137b Status_FichaDeFondoQueNecesitaALaPersona: lo que Claude Code anota que necesita es un cuadro; lo que la sesión anotó para el dueño, no', () => {
  // 🔴 mutación: sin mirar la ficha de fondo, un cuadro que no pasa por el archivo de sesión no se ve
  const t = toy();
  const ficha = (jobId, extra) => {
    const dir = path.join(claudeDir(t.home), 'jobs', jobId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ state: 'blocked', tempo: 'blocked', updatedAt: new Date(NOW - 15 * 60000).toISOString(), ...extra }));
  };
  ficha('cccc0021', { needs: 'choose which account to use' });
  session(t, 'sid-ficha', 'Ficha', { kind: 'bg', jobId: 'cccc0021', status: 'idle' });
  // 🔴 mutación: tomar la espera que anotó la propia sesión (needsAsk) como un cuadro
  ficha('cccc0022', { needs: 'que el dueño apruebe T-1129', needsAsk: { id: 'x', text: 'que el dueño apruebe T-1129' } });
  session(t, 'sid-propia', 'Propia', { kind: 'bg', jobId: 'cccc0022', status: 'idle' });
  const s = C.status({ ...t.opts, noTranscripts: true });
  assert.deepStrictEqual(s.stalled.map((x) => [x.session, x.cuadro, x.since]), [['Ficha', 'choose which account to use', NOW - 15 * 60000]], JSON.stringify(s.stalled));
});
