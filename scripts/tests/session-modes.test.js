'use strict';
// session-modes.test.js — T-719: the coordinator and its background sessions in different permission modes. Claude Code
// holds the messages between sessions in different modes; the coordinator's turn notice says which sessions differ,
// owner-wait and owner-next name a held message as such (not «un permiso»), and relaunch takes the coordinator's mode.
// Nothing here reads the real HOME: every case builds its own HOME and toy launcher.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

// stable-data: relaunch anota la hora real del reloj al lanzar; las sesiones de juguete van relativas a esa hora
const NOW = Date.now();
const COORD = 'sid-coord';

function toy() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'modes-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  // la designación de la coordinadora, como la deja `marker.js designate-relay`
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
// la ficha de fondo de Claude Code: `respawnFlags` con el modo (sin modo, la opción no va)
function job(t, jobId, { mode, name = 'X', sessionId = `${jobId}-0000-4000-8000-000000000000`, cwd = t.root, raw = null, extra = ['--model', 'opus'] } = {}) {
  const dir = path.join(claudeDir(t.home), 'jobs', jobId);
  fs.mkdirSync(dir, { recursive: true });
  const flags = ['-n', name, ...(mode ? ['--permission-mode', mode] : []), '--remote-control', ...extra];
  fs.writeFileSync(path.join(dir, 'state.json'), raw != null ? raw : JSON.stringify({ state: 'working', respawnFlags: flags, name, sessionId, cwd }));
}
// una de fondo viva con su ficha
function bgIn(t, name, jobId, mode, extra = {}) {
  job(t, jobId, { mode, name });
  session(t, `sid-${name}`, name, { kind: 'bg', jobId, startedAt: NOW - 3600000, ...extra });
}
// la conversación de la coordinadora: su modo, con cada mensaje de la persona
function coordTranscript(t, mode) {
  const dir = path.join(claudeDir(t.home), 'projects', 'p');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${COORD}.jsonl`), `${JSON.stringify({ type: 'user', permissionMode: mode, message: { content: 'hola' } })}\n`);
}
const notice = (t, permissionMode) => C.capNotice({ ...t.opts, sessionId: COORD, permissionMode, readMemory: () => ({ pct: 62, why: null }) }) || '';
const modeLines = (txt) => txt.split('\n').filter((l) => /sesi(ón|ones) de fondo corre/.test(l));

test('T719a SessionModes_LeeElModoDeLaFicha: el modo sale de respawnFlags; sin la opción es default; lo que no se entiende es «no sé»', () => {
  const t = toy();
  job(t, 'aaaa0001', { mode: 'auto' });
  job(t, 'aaaa0002', {});
  job(t, 'aaaa0003', { mode: 'superModo' });
  job(t, 'aaaa0004', { raw: '{ roto' });
  job(t, 'aaaa0005', { mode: 'manual' });
  job(t, 'aaaa0006', { extra: ['--permission-mode=auto'] });
  const cd = claudeDir(t.home);
  assert.strictEqual(C.jobInfo(cd, 'aaaa0001').mode, 'auto');
  assert.strictEqual(C.jobInfo(cd, 'aaaa0002').mode, 'default');
  assert.match(C.jobInfo(cd, 'aaaa0003').problem, /no conozco/);
  assert.match(C.jobInfo(cd, 'aaaa0004').problem, /no pude leer/);
  assert.strictEqual(C.jobInfo(cd, 'aaaa0005').mode, 'default', '«manual» es el modo por defecto con otro nombre');
  assert.strictEqual(C.jobInfo(cd, 'aaaa0006').mode, 'auto', 'la forma con «=» también se lee');
  assert.match(C.jobInfo(cd, 'aaaa0009').problem, /no pude leer/);
  assert.match(C.jobInfo(cd, '../x').problem, /no tiene la forma/, 'un id raro no arma una ruta');
});

test('T719b CapNotice_SesionesEnOtroModo: el aviso del turno nombra las de fondo en otro modo, una vez por cambio, y qué hacer', () => {
  // 🔴 mutación: sin modeMismatchLines en capNotice, la coordinadora no se entera y cree que el encargo llegó
  const t = toy();
  bgIn(t, 'Vizcacha', 'bbbb0001', 'auto');
  bgIn(t, 'Lechuza', 'bbbb0002', 'bypassPermissions');
  session(t, 'sid-tab', 'Pestaña', { kind: 'interactive' });
  const l = modeLines(notice(t, 'bypassPermissions'));
  assert.strictEqual(l.length, 1, notice(t, 'bypassPermissions'));
  assert.match(l[0], /estás en modo «bypassPermissions» y una sesión de fondo corre en otro: Vizcacha \(«auto», id bbbb0001\)/);
  assert.match(l[0], /retiene los mensajes entre modos distintos/);
  assert.match(l[0], /coordination\.js stop --name Vizcacha y después coordination\.js relaunch --id bbbb0001/);
  assert.doesNotMatch(l[0], /Lechuza|Pestaña/);
  assert.deepStrictEqual(modeLines(notice(t, 'bypassPermissions')), [], 'lo mismo no se repite cada turno');
  // la coordinadora cambia de modo: ahora la despareja es la otra
  const l2 = modeLines(notice(t, 'auto'));
  assert.match(l2[0], /estás en modo «auto».*Lechuza \(«bypassPermissions», id bbbb0002\)/);
  // la de modo «manual» con la coordinadora en «default» no es despareja; la de ficha ilegible se nombra como «no sé»
  const t3 = toy();
  bgIn(t3, 'Manual', 'bbbb0003', 'manual');
  session(t3, 'sid-Rota', 'Rota', { kind: 'bg', jobId: 'bbbb0004', startedAt: NOW - 3600000 });
  job(t3, 'bbbb0004', { raw: '{ roto' });
  const l3 = notice(t3, 'default');
  assert.doesNotMatch(l3, /Manual \(/);
  assert.match(l3, /no pude leer el modo de permisos de Rota: si no es «default», Claude Code les retiene tus mensajes/);
  // en modo plan, o sin saber su modo, nada
  const t2 = toy();
  bgIn(t2, 'Vizcacha', 'bbbb0001', 'auto');
  assert.deepStrictEqual(modeLines(notice(t2, 'plan')), []);
  assert.deepStrictEqual(modeLines(notice(t2, undefined)), [], 'sin el gancho ni la conversación no sabe su modo');
  // sin el gancho, el modo sale de su conversación
  coordTranscript(t2, 'bypassPermissions');
  assert.match(modeLines(notice(t2, undefined))[0], /Vizcacha/);
});

test('T719c OwnerWait_MensajeRetenido: la trabada sin herramienta y en otro modo tiene retenido un mensaje, no un permiso', () => {
  // 🔴 mutación: stalledLine sin el modo dice «espera un permiso» y nadie sabe que es un mensaje retenido
  const t = toy();
  coordTranscript(t, 'bypassPermissions');
  bgIn(t, 'Vizcacha', 'cccc0001', 'auto', { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: NOW - 5 * 60000 });
  bgIn(t, 'Pareja', 'cccc0002', 'bypassPermissions', { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: NOW - 5 * 60000 });
  const s = C.status({ ...t.opts, noTranscripts: true });
  const viz = s.stalled.find((x) => x.session === 'Vizcacha');
  const par = s.stalled.find((x) => x.session === 'Pareja');
  assert.ok(viz && par, JSON.stringify(s.stalled));
  assert.strictEqual(JSON.stringify(viz).includes('auto'), false, 'el modo no sale en --json');
  // owner-wait, con la coordinadora confirmada (como la deja la confirmación del dueño)
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
  const DS = require(path.join(ROOT, 'scripts', 'lib', 'delegated-signing.js'));
  fs.writeFileSync(path.join(t.arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const d = { name: 'relay-designation', status: 'ok', ts: new Date(NOW).toISOString(), sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' };
  fs.appendFileSync(path.join(t.state, 'gates.log'), `${JSON.stringify(DS.confirmationRecord(d, new Date(NOW).toISOString()))}\n`);
  const confirmada = OA.coordinadoraConfirmada;
  OA.coordinadoraConfirmada = (casa, o = {}) => confirmada(casa, { arnes: t.arnes, ...o });
  let txt;
  try {
    txt = C.ownerWaitOnce({ ...t.opts, sessionId: COORD, ownerWaits: () => ({ esperas: [], problemas: [] }), signatureDestinos: () => [] }).lines.join('\n');
  } finally { OA.coordinadoraConfirmada = confirmada; }
  assert.match(txt, /Vizcacha espera desde las \d\d:\d\d un permiso sin herramienta anotada, y corre en modo «auto» y vos en «bypassPermissions»: lo más probable es que no sea un permiso de la persona sino un mensaje de otra sesión retenido/);
  assert.match(txt, /relaunch --id cccc0001/);
  assert.match(txt, /Pareja espera un permiso desde las/);
  // owner-next: la que la oficina da como «un permiso» se nombra como mensaje retenido
  const r = { tipo: 'nada', texto: 'No hay nada que espere a la persona.' };
  const read = () => ({ esperas: [{ sid: 'sid-Vizcacha', quien: 'Vizcacha', trabajo: 'T-737', espera: 'un permiso' }], problemas: [] });
  const nota = C.ownerWaitsNote({ r, sesion: COORD, read, retained: () => C.retainedWaits(t.opts, COORD) });
  const joined = nota.lineas.join('\n');
  assert.match(joined, /«Vizcacha» \(«T-737»\) espera desde las \d\d:\d\d un permiso sin herramienta anotada.*mensaje de otra sesión retenido/);
  assert.doesNotMatch(joined, /espera de la persona: «un permiso»/);
  assert.doesNotMatch(joined, /preguntale a esa sesión qué necesita/, 'la única espera ya dice qué hacer');
  // la que la oficina no listó también sale
  const nota2 = C.ownerWaitsNote({ r, sesion: COORD, read: () => ({ esperas: [], problemas: [] }), retained: () => C.retainedWaits(t.opts, COORD) });
  assert.match(nota2.lineas.join('\n'), /«Vizcacha» espera desde las .*mensaje de otra sesión retenido/);
  // sin trabadas en otro modo, como siempre
  assert.strictEqual(C.ownerWaitsNote({ r, sesion: COORD, read: () => ({ esperas: [], problemas: [] }), retained: () => new Map() }), null);
});

// Un lanzador de juguete: anota cada llamada y deja viva la sesión retomada (por su conversación) o relanzada (por su id).
function relauncher(t) {
  const script = path.join(t.root, 'relauncher.js');
  fs.writeFileSync(script, `
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(t.root, 'calls.log'))}, JSON.stringify({ argv: a, cwd: process.cwd() }) + '\\n');
const sessions = ${JSON.stringify(path.join(t.home, '.claude', 'sessions'))};
const base = { pid: ${process.pid}, nameSource: 'user', kind: 'bg', status: 'idle', startedAt: Date.now(), statusUpdatedAt: Date.now(), cwd: process.cwd() };
if (a[0] === 'respawn') fs.writeFileSync(path.join(sessions, 'sid-r.json'), JSON.stringify({ ...base, sessionId: 'sid-r', name: 'Vizcacha', jobId: a[1] }));
// como Claude Code: la retomada arranca con otra conversación y otro id de fondo
if (a[0] === '--bg') fs.writeFileSync(path.join(sessions, 'sid-retomada.json'), JSON.stringify({ ...base, sessionId: 'sid-retomada', name: a[a.indexOf('-n') + 1], jobId: 'ffff9999' }));
`);
  return { bin: process.execPath, prefix: [script] };
}
const calls = (t) => { try { return fs.readFileSync(path.join(t.root, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const RESUMED_SID = 'dddddddd-0000-4000-8000-000000000000';

test('T719d Relaunch_ConElModoDeLaCoordinadora: en otro modo se retoma con el de ella; en el mismo, respawn; desde la terminal, --mode', () => {
  // 🔴 mutación: relaunch siempre con respawn deja la sesión en su modo viejo y los mensajes retenidos
  const t = toy();
  coordTranscript(t, 'bypassPermissions');
  const work = path.join(t.root, 'work');
  fs.mkdirSync(work);
  job(t, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: work });
  const asCoord = { ...t.opts, env: { CLAUDE_CODE_SESSION_ID: COORD } };
  const r = C.relaunch({ ...asCoord, id: 'dddd0001', waitMs: 2000, launcher: relauncher(t) });
  assert.strictEqual(r.ok, true, r.message);
  assert.match(r.message, /relancé «Vizcacha» \(ffff9999, antes dddd0001\) con «bypassPermissions» \(antes «auto»\); queda como abierta por la coordinadora/, 'el id que vale ahora es el nuevo');
  const [c] = calls(t);
  // 🔴 mutación: armar la orden a mano pierde el modelo y las carpetas extra con que corría
  assert.deepStrictEqual(c.argv.slice(0, -2), ['--bg', '--resume', RESUMED_SID, '-n', 'Vizcacha', '--remote-control', '--model', 'opus', '--permission-mode', 'bypassPermissions']);
  assert.match(c.argv[c.argv.length - 1], /te relanzó en modo «bypassPermissions» \(estabas en «auto»\)/);
  assert.strictEqual(fs.realpathSync.native(c.cwd), fs.realpathSync.native(work), 'se retoma en su carpeta');
  // 🔴 mutación: buscarla por su id viejo no la encuentra (vuelve con otro) y no la anota
  assert.deepStrictEqual(C.launchedBy({ home: t.home, sid: 'sid-retomada' }), { launched: true });
  // 🔴 mutación: un segundo relaunch del mismo id no la ve viva (volvió con otro id) y la levantaría dos veces
  const otraVez = C.relaunch({ ...asCoord, id: 'dddd0001', waitMs: 300, launcher: relauncher(t) });
  assert.strictEqual(otraVez.ok, false);
  assert.match(otraVez.message, /«Vizcacha» ya está viva en .* con el id ffff9999: no relancé nada/);
  assert.strictEqual(calls(t).length, 1, 'no llegó al lanzador');
  // con el mismo modo, respawn tal cual
  const t2 = toy();
  coordTranscript(t2, 'auto');
  job(t2, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t2.root });
  const r2 = C.relaunch({ ...t2.opts, env: { CLAUDE_CODE_SESSION_ID: COORD }, id: 'dddd0001', waitMs: 2000, launcher: relauncher(t2) });
  assert.match(r2.message, /relancé «Vizcacha» \(dddd0001\) en modo «auto», el que ya tenía/);
  assert.deepStrictEqual(calls(t2).map((x) => x.argv), [['respawn', 'dddd0001']]);
  // la coordinadora no elige otro modo que el suyo
  const r3 = C.relaunch({ ...asCoord, id: 'dddd0001', mode: 'auto', waitMs: 300, launcher: relauncher(t) });
  assert.strictEqual(r3.ok, false);
  assert.match(r3.message, /desde la coordinadora la sesión se relanza con tu modo \(«bypassPermissions»\), no con «auto»/);
  // desde la terminal de una persona: --mode elige; sin --mode, el que tenía
  const t4 = toy();
  job(t4, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t4.root });
  const r4 = C.relaunch({ ...t4.opts, env: {}, id: 'dddd0001', mode: 'default', waitMs: 2000, launcher: relauncher(t4) });
  assert.strictEqual(r4.ok, true, r4.message);
  assert.match(r4.message, /con el modo por defecto \(antes «auto»\)/);
  assert.deepStrictEqual(calls(t4)[0].argv.slice(0, -2), ['--bg', '--resume', RESUMED_SID, '-n', 'Vizcacha', '--remote-control', '--model', 'opus'], 'default va sin --permission-mode');
  const t5 = toy();
  job(t5, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t5.root });
  C.relaunch({ ...t5.opts, env: {}, id: 'dddd0001', waitMs: 2000, launcher: relauncher(t5) });
  assert.deepStrictEqual(calls(t5).map((x) => x.argv), [['respawn', 'dddd0001']]);
  // un modo que no existe, o plan, no relanza
  const t7 = toy();
  job(t7, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t7.root });
  for (const m of ['plan', 'superModo']) assert.match(C.relaunch({ ...t7.opts, env: {}, id: 'dddd0001', mode: m, launcher: relauncher(t7) }).message, /no es un modo con que se pueda relanzar/, m);
  assert.deepStrictEqual(calls(t7), []);
  // la ficha ilegible con --mode: no adivina la conversación
  const t6 = toy();
  job(t6, 'dddd0001', { raw: '{ roto' });
  assert.match(C.relaunch({ ...t6.opts, env: {}, id: 'dddd0001', mode: 'auto', launcher: relauncher(t6) }).message, /no la puedo relanzar con otro modo: no pude leer/);
  assert.deepStrictEqual(calls(t6), []);
  // una ficha sin nombre en sus opciones: va con el de la ficha, o volvería sin nombre y no se la reconocería
  const t9 = toy();
  job(t9, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t9.root });
  const st = path.join(claudeDir(t9.home), 'jobs', 'dddd0001', 'state.json');
  const j9 = JSON.parse(fs.readFileSync(st, 'utf8'));
  j9.respawnFlags = j9.respawnFlags.slice(2);
  fs.writeFileSync(st, JSON.stringify(j9));
  const r9 = C.relaunch({ ...t9.opts, env: {}, id: 'dddd0001', mode: 'bypassPermissions', waitMs: 2000, launcher: relauncher(t9) });
  assert.strictEqual(r9.ok, true, r9.message);
  assert.deepStrictEqual(calls(t9)[0].argv.slice(0, 5), ['--bg', '--resume', RESUMED_SID, '-n', 'Vizcacha']);
  // su carpeta ya no existe: lo dice, sin un ENOENT que parezca que falta Claude Code
  const t8 = toy();
  job(t8, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: path.join(t8.root, 'borrada') });
  const r8 = C.relaunch({ ...t8.opts, env: {}, id: 'dddd0001', mode: 'bypassPermissions', waitMs: 300, launcher: relauncher(t8) });
  assert.strictEqual(r8.ok, false);
  assert.match(r8.message, /Su carpeta .*borrada ya no está: no relancé nada/);
  assert.deepStrictEqual(calls(t8), []);
});

// 🔴 Falla con: retomar con otro modelo a mano (claude --bg --resume --model) le daba otro número de sesión, y la sesión
//    nueva perdía su camino corto y su reserva del turno; relaunch no tenía --model (T-1553). Relanzada, la nueva sigue
//    con su trabajo sola: relaunch anota la retomada y no nombra sucesora ni mueve la reserva (@story-10.34)
test('Relaunch_NoTraspasaNada (@story-10.34 @ac-11 T14): retoma con --model, anota la retomada y no traspasa nada a mano', () => {
  const t = toy();
  coordTranscript(t, 'bypassPermissions');
  const work = path.join(t.root, 'work');
  fs.mkdirSync(work);
  job(t, 'dddd0001', { mode: 'bypassPermissions', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: work, extra: ['--model', 'fable'] });
  // su camino corto, firmado, y una reserva del turno para ella
  const firmada = new Date(NOW).toISOString();
  fs.mkdirSync(path.join(t.state, 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'adhoc', `${RESUMED_SID}.json`), JSON.stringify({ reason: 'arreglo del aviso', declaredAt: firmada, lastTouch: firmada, firmadaEn: firmada }));
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  const reserva = { sid: COORD, session: 'COORD', what: 'pase de Vizcacha', at: NOW, to: RESUMED_SID };
  fs.writeFileSync(path.join(t.state, 'coordination', 'suite-reserve.json'), JSON.stringify(reserva));
  const asCoord = { ...t.opts, env: { CLAUDE_CODE_SESSION_ID: COORD } };
  const r = C.relaunch({ ...asCoord, id: 'dddd0001', model: 'opus', waitMs: 2000, launcher: relauncher(t) });
  assert.strictEqual(r.ok, true, r.message);
  assert.match(r.message, /con el modelo «opus» \(antes «fable»\)/);
  const [c] = calls(t);
  // 🔴 mutación: con el mismo modo iba por respawn, que repite el modelo viejo
  assert.deepStrictEqual(c.argv.slice(0, -2), ['--bg', '--resume', RESUMED_SID, '-n', 'Vizcacha', '--remote-control', '--model', 'opus', '--permission-mode', 'bypassPermissions']);
  const aviso = c.argv[c.argv.length - 1];
  assert.match(aviso, /con el modelo «opus»/);
  assert.doesNotMatch(aviso, /adhoc adopt/, 'la sesión nueva no tiene que adoptar nada');
  assert.match(aviso, /tu camino corto y tu reserva del turno siguen/);
  assert.match(aviso, /pedí el cuadro otra vez/);
  // la retomada queda anotada: la nueva es la retomada de la vieja
  const filas = fs.readFileSync(path.join(t.state, 'coordination', 'resumed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(filas.map((x) => [x.de, x.a, x.por]), [[RESUMED_SID, 'sid-retomada', COORD]]);
  // no se nombra sucesora ni se mueve la reserva: las dos siguen a la cadena de retomadas
  assert.ok(!fs.existsSync(path.join(t.state, 'adhoc-successors')), 'no hay sucesora nombrada');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(t.state, 'coordination', 'suite-reserve.json'), 'utf8')), reserva, 'la reserva no se toca');
  assert.ok(fs.existsSync(path.join(t.state, 'adhoc', `${RESUMED_SID}.json`)), 'el carril queda donde estaba: lo toma la nueva');
  assert.doesNotMatch(r.message, /adhoc adopt|adhoc successor|pasó a la sesión nueva/);
  assert.match(r.message, /coordinadora\. Anoté que es la retomada de dddddddd-/);
  // el click sin usar pasa sólo en las firmas del camino corto y del pipeline; las demás piden el cuadro otra vez (10.34 B3)
  assert.match(r.message, /Un click del dueño sin usar pasa sólo en las firmas del camino corto y del pipeline; las demás piden el cuadro otra vez/);
  // con el modelo que ya tenía: respawn tal cual, sin traspaso
  const t2 = toy();
  coordTranscript(t2, 'auto');
  job(t2, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t2.root });
  const r2 = C.relaunch({ ...t2.opts, env: { CLAUDE_CODE_SESSION_ID: COORD }, id: 'dddd0001', model: 'opus', waitMs: 2000, launcher: relauncher(t2) });
  assert.match(r2.message, /con el modelo «opus», el que ya tenía/);
  assert.deepStrictEqual(calls(t2).map((x) => x.argv), [['respawn', 'dddd0001']]);
  // un nombre que no es de modelo no llega al lanzador
  const t3 = toy();
  job(t3, 'dddd0001', { mode: 'auto', name: 'Vizcacha', sessionId: RESUMED_SID, cwd: t3.root });
  const r3 = C.relaunch({ ...t3.opts, env: {}, id: 'dddd0001', model: '--dangerously', launcher: relauncher(t3) });
  assert.strictEqual(r3.ok, false);
  assert.match(r3.message, /no es un nombre de modelo/);
  assert.deepStrictEqual(calls(t3), []);
});

test('T719e Relaunch_Cli: --mode llega desde la línea de comandos y el uso lo nombra', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'coordination.js'), 'nada-de-esto'], { encoding: 'utf8' });
  assert.match(r.stderr, /relaunch --id <id> \[--mode <modo>\]/);
});

// ── Una apertura que el lanzador no llegó a crear libera su lugar en el tope ──
// El freno de sesiones anota la apertura en opened.json antes de que corra el lanzador. Con «Workspace not trusted» el
// lanzador sale sin crear la ficha de fondo, y la anotación no tiene que ocupar su lugar los diez minutos de la ventana.
function opened(t, rows) {
  const dir = path.join(stateDir(t.home), 'coordination');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'opened.json'), JSON.stringify(rows));
}
const counted = (t, now = NOW) => C.status({ ...t.opts, now, noTranscripts: true }).working.map((w) => w.session);

test('T719f OpenFailed_LiberaElTope: sin ficha de fondo pasado su plazo no cuenta; con ficha, o recién anotada, cuenta', () => {
  // 🔴 mutación: sin openFailed, «Workspace not trusted» deja la apertura en el tope diez minutos
  const t = toy();
  job(t, 'eeee0001', { mode: 'auto', name: 'Otra' });
  // la carpeta de fichas real trae archivos sueltos (pins.json): no son fichas rotas
  fs.writeFileSync(path.join(claudeDir(t.home), 'jobs', 'pins.json'), '{}');
  const cwd = path.join(t.root, 'sin-aprobar');
  opened(t, [{ name: 'Juguete', cwd, at: NOW - 60000, bg: true }]);
  assert.ok(!counted(t).includes('Juguete'), '«Workspace not trusted»: el lanzador falló y no creó la ficha');
  // sin la marca del freno (de fondo sin --bg, o sin nombre) no deja ficha que buscar: cuenta toda la ventana
  opened(t, [{ name: 'Juguete', cwd, at: NOW - 60000 }]);
  assert.ok(counted(t).includes('Juguete'), 'sin marca cuenta como siempre');
  opened(t, [{ name: 'Juguete', cwd, at: NOW - 10000, bg: true }]);
  assert.ok(counted(t).includes('Juguete'), 'dentro de su plazo cuenta: el lanzador puede estar arrancando');
  // el lanzador la creó (ficha con su nombre, desde que se anotó) pero todavía no escribió su archivo de sesión
  job(t, 'eeee0002', { mode: 'auto', name: 'Juguete', raw: JSON.stringify({ name: 'Juguete', createdAt: new Date(NOW - 50000).toISOString(), respawnFlags: [] }) });
  opened(t, [{ name: 'Juguete', cwd, at: NOW - 60000, bg: true }]);
  assert.ok(counted(t).includes('Juguete'), 'con su ficha cuenta hasta que aparezca su sesión');
  // una ficha vieja con el mismo nombre (de una sesión de ayer) no la salva
  const t2 = toy();
  job(t2, 'eeee0003', { raw: JSON.stringify({ name: 'Juguete', createdAt: new Date(NOW - 86400000).toISOString(), respawnFlags: [] }) });
  opened(t2, [{ name: 'Juguete', cwd, at: NOW - 60000, bg: true }]);
  assert.ok(!counted(t2).includes('Juguete'));
  // sin poder leer las fichas (no hay carpeta de fichas, o una está rota), sigue contando: del lado seguro
  const t3 = toy();
  opened(t3, [{ name: 'Juguete', cwd, at: NOW - 60000, bg: true }]);
  assert.ok(counted(t3).includes('Juguete'), 'sin carpeta de fichas no se sabe');
  job(t3, 'eeee0004', { raw: '{ roto' });
  assert.ok(counted(t3).includes('Juguete'), 'con una ficha que no se lee, de después de la apertura, no se sabe');
  // una ficha rota de antes de la apertura no es la suya
  const vieja = (NOW - 3600000) / 1000;
  fs.utimesSync(path.join(claudeDir(t3.home), 'jobs', 'eeee0004'), vieja, vieja);
  assert.ok(!counted(t3).includes('Juguete'), 'la rota vieja no apaga el arreglo');
  // pasados los diez minutos de siempre, tampoco cuenta (como antes)
  opened(t3, [{ name: 'Juguete', cwd, at: NOW - 11 * 60000, bg: true }]);
  assert.ok(!counted(t3).includes('Juguete'));
});
