'use strict';
// coordination-fill-gate.test.js — the brake that keeps the coordinator from closing her turn with a free slot, free
// memory and a ready story: the Stop hook, `fillCheck`, `keep-free` and the written reason. Nothing here reads the real
// HOME: every case builds its own HOME, team profile, sessions and project reading, and an empty repos root
// (TYCON_REPOS_ROOT): without it the review count (scripts/lib/review-load.js) walks the real repos next to the harness
// clone. The in-process cases hand the role through `arnes`; the hook as a child process gets the same profile through
// TYCON_PROFILE, like session-cap-guard.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const FS = require(path.join(ROOT, 'scripts', 'lib', 'free-slots.js'));
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'coordination-fill-gate.js');
const G = require(HOOK);
const COORDINATION = path.join(ROOT, 'scripts', 'tools', 'coordination.js');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

// stable-data: the in-process cases run with a fixed clock; the hook as a child process reads the real one, so its
// toys are dated relative to the moment they are built (the brake compares against its own clock).
const NOW = Date.parse('2026-11-18T14:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const COORD = 'coord-sid-1';
const REMOTE = 'https://github.com/acme/repo.git';
const POSIX_PERMS = { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permisos POSIX' : false };
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

/** A toy machine: HOME, the pipeline state, the team profile (role and cap) and the coordinator's folder with a remote. */
function toy({ cap = 6, designated = COORD, remote = REMOTE, nowMs = NOW } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fill-gate-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(claudeDir(home), 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.mkdirSync(path.join(state, 'pruned'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  const profile = path.join(arnes, 'perfil-equipo.json');
  fs.writeFileSync(profile, JSON.stringify({ approvals: { relay_session: 'coordinadora' }, coordination: { max_working: cap } }));
  if (designated) {
    fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: iso(nowMs), name: 'relay-designation', status: 'ok', sesion: designated, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  }
  const cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd);
  git(cwd, 'init', '-q');
  if (remote) git(cwd, 'remote', 'add', 'origin', remote);
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  const t = { root, home, state, arnes, profile, cwd, nowMs, env: { TYCON_REPOS_ROOT: repos } };
  session(t, COORD, 'Coordinadora', { status: 'busy', statusUpdatedAt: nowMs });
  return t;
}
/** A session file as Claude Code writes it, alive (this process's pid) unless `pid` says otherwise. */
function session(t, sid, name, extra = {}) {
  fs.writeFileSync(path.join(claudeDir(t.home), 'sessions', `${sid}.json`), JSON.stringify({
    pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'idle', statusUpdatedAt: t.nowMs - 20 * 60000, cwd: t.root, kind: 'bg', ...extra,
  }));
}
const busy = (t, sid, name, minutesAgo = 10) => session(t, sid, name, { status: 'busy', statusUpdatedAt: t.nowMs - minutesAgo * 60000 });
const storyFile = (t, id, status = 'in-progress') => {
  const f = path.join(t.root, `story-${id}.md`);
  fs.writeFileSync(f, `---\nstory: "${id}"\ntitle: "La historia ${id}"\nstatus: ${status}\n---\n`);
  return f;
};
/** A stopped run with its plan signed: the marker in `active/` (or `pruned/`) and the story it points to. */
function stoppedRun(t, sid, id, { where = 'active', status = 'in-progress' } = {}) {
  const storyPath = storyFile(t, id, status);
  fs.writeFileSync(path.join(t.state, where, `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: id, storyPath, repoPath: t.root, stepsPending: ['implement'], stepsCompleted: ['start', 'plan', 'approve-plan'], planApproval: { at: iso(t.nowMs - 60 * 60000) }, lastTouch: iso(t.nowMs - 30 * 60000), startedAt: iso(t.nowMs - 90 * 60000) }));
  return storyPath;
}
const story = (id, extra = {}) => ({ id, archivo: `story-${id}.md`, titulo: `La historia ${id}`, estado: 'ready-for-dev', prioridad: 'P2', trabajo: null, ...extra });
const proyecto = (historias, extra = {}) => ({ nombre: 'acme', traidoAt: null, deTuCopia: false, sinLeer: 0, repos: ['github/acme/repo'], historias, ...extra });
function snapshot(t, proyectos, { ageMin = 5 } = {}) {
  const dir = path.join(t.state, 'office');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project-stories.json'), JSON.stringify({ at: iso(t.nowMs - ageMin * 60000), proyectos, sinHistorias: [], commitsPropios: { medido: true, motivo: null } }));
}
function board(t, rows) {
  const f = path.join(t.state, 'coordination', 'tablero.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof rows === 'string' ? rows : JSON.stringify({ pendientes: rows }));
}
const row = (historia, estado, extra = {}) => ({ id: `T-${Math.floor(Math.random() * 1000) + 1}`, titulo: `fila ${historia}`, estado, grupo: 'Hoy', historia, quien: '', ...extra });
function opened(t, name, minutesAgo) {
  const f = path.join(t.state, 'coordination', 'opened.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* vacío */ }
  fs.writeFileSync(f, JSON.stringify([...list, { name, cwd: t.root, at: t.nowMs - minutesAgo * 60000 }]));
}
const mem = (pct) => () => ({ pct, why: pct == null ? 'no se pudo' : null });
const opts = (t, extra = {}) => ({ home: t.home, arnes: t.arnes, env: t.env, now: t.nowMs, sessionId: COORD, cwd: t.cwd, readMemory: mem(48), refreshLauncher: () => {}, ...extra });
const keysOf = (r) => (r.work || []).map((w) => w.key).sort();
const countFile = (t, sid = COORD) => path.join(t.state, 'coordination', `fill-gate-${sid}.count`);
const freeSlots = (t) => FS.read(t.state);

/** The hook as Claude Code runs it: the event on stdin, the toy HOME and profile, the memory as an argument. */
function runHook(t, event, { memory = 48, input } = {}) {
  const args = memory == null ? [HOOK] : [HOOK, '--memory-pct', String(memory)];
  const r = spawnSync(process.execPath, args, {
    input: input !== undefined ? input : JSON.stringify(event), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: t.home, USERPROFILE: t.home, TYCON_PROFILE: t.profile, ...t.env },
  });
  let decision = null;
  try { decision = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { decision = { unparsed: r.stdout }; }
  return { code: r.status, out: r.stdout, err: r.stderr, decision };
}
const stopEvent = (t, sid = COORD, extra = {}) => ({ hook_event_name: 'Stop', session_id: sid, cwd: t.cwd, stop_hook_active: false, ...extra });
/** The hook in process, with the toy's clock and memory. */
const runIn = (t, extra = {}) => G.run({ event: stopEvent(t), home: t.home, arnes: t.arnes, env: t.env, now: t.nowMs, readMemory: mem(48), refreshLauncher: () => {}, ...extra });

// ── Cuándo frena (AC 1-4) ───────────────────────────────────────────────────────────────────────────────────────────

test('T1 FillGate_LugarMemoriaYTrabajo_Frena @story-8.307 @ac-1: el gancho real frena con lugar, memoria y dos historias listas, sin nombrar la detenida', () => {
  const t = toy({ nowMs: Date.now() });
  busy(t, 's-a', 'Uno');
  busy(t, 's-b', 'Dos');
  stoppedRun(t, 'dead-1', '8.290');
  session(t, 'dead-1', 'Muerta', { pid: deadPid() });
  snapshot(t, [proyecto([story('8.232', { prioridad: 'P2', titulo: 'La segunda' }), story('8.294', { prioridad: 'P1', titulo: 'La primera' })])]);
  const r = runHook(t, stopEvent(t));
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.decision && r.decision.decision === 'block', `frena: ${r.out} ${r.err}`);
  const reason = r.decision.reason;
  assert.match(reason, /2 otras trabajando de un tope de 6; vos no contás/);
  assert.match(reason, /memoria libre 48 %/);
  assert.ok(reason.indexOf('8.294') < reason.indexOf('8.232'), `la P1 antes que la P2: ${reason}`);
  assert.match(reason, /8\.294 «La primera» \(P1\)/);
  assert.match(reason, /8\.232 «La segunda» \(P2\)/);
  assert.match(reason, /nada pesado sin turno/);
  assert.match(reason, /keep-free --reason/);
  assert.doesNotMatch(reason, /8\.290/, 'la detenida no se nombra');
  assert.doesNotMatch(reason, /respawn|open --/);
  assert.match(reason, /Bloqueo 1\/3/);
});

// T-809: la cuenta es la de open y el aviso, sin la coordinadora: con tope 6 hay lugar con 5 otras, no con 6
// 🔴 mutación: volver a contar a la coordinadora (con 5 otras ya no hay lugar)
test('T2 FillGate_CuentaComoOpen_NoFrenaEnElTopeReal @story-8.307 @ac-2 @T-809: con 5 otras hay lugar; con 6 no, y no mide la memoria', () => {
  const t = toy();
  snapshot(t, [proyecto([story('8.232')])]);
  for (let i = 0; i < 5; i += 1) busy(t, `s-${i}`, `S${i}`);
  let calls = 0;
  const counting = () => { calls += 1; return { pct: 48, why: null }; };
  const four = C.fillCheck(opts(t, { readMemory: counting }));
  assert.strictEqual(four.block, true, JSON.stringify(four));
  assert.strictEqual(four.working, 5);
  assert.strictEqual(four.cap, 6);
  assert.strictEqual(calls, 1);
  busy(t, 's-5', 'S5');
  const five = C.fillCheck(opts(t, { readMemory: counting }));
  assert.strictEqual(five.block, false);
  assert.strictEqual(five.why, 'sin-lugar');
  assert.strictEqual(calls, 1, 'sin lugar no se mide la memoria');
});

test('T3 FillGate_MemoriaBajaOSinMedir_NoFrena @story-8.307 @ac-3: 39 % y sin medir no frenan; 40 % frena; sin trabajo no mide', () => {
  const t = toy();
  snapshot(t, [proyecto([story('8.232')])]);
  busy(t, 's-a', 'Uno');
  assert.strictEqual(C.fillCheck(opts(t, { readMemory: mem(39) })).why, 'memoria');
  assert.strictEqual(C.fillCheck(opts(t, { readMemory: mem(null) })).why, 'memoria');
  const ok = C.fillCheck(opts(t, { readMemory: mem(40) }));
  assert.strictEqual(ok.block, true);
  assert.strictEqual(ok.memoryPct, 40);
  // a heavy run noted in the turn: `status` would measure the second turn with the reader it gets; the brake does not
  let calls = 0;
  const t2 = toy();
  busy(t2, 's-a', 'Uno');
  const r = C.fillCheck(opts(t2, { readMemory: () => { calls += 1; return { pct: 48, why: null }; } }));
  assert.strictEqual(r.why, 'sin-trabajo');
  assert.strictEqual(calls, 0, 'sin trabajo listo no se mide la memoria');
});

test('T4 FillGate_OtraSesion_NoHaceNada @story-8.307 @ac-4: otra sesión, ninguna designada o sin session_id: 0, salida vacía, sin archivos', () => {
  const t = toy({ nowMs: Date.now() });
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('8.232')])]);
  const before = () => JSON.stringify(fs.readdirSync(t.state).sort()) + JSON.stringify((fs.existsSync(path.join(t.state, 'coordination')) ? fs.readdirSync(path.join(t.state, 'coordination')) : []).sort());
  // la designación sembrada en gates.log se pasa al registro común en la primera lectura de cualquiera; lo que se mira
  // es que el gancho no escriba nada suyo
  require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js')).convertirSucesos(t.state);
  const snap = before();
  const other = runHook(t, stopEvent(t, 's-a'));
  assert.strictEqual(other.code, 0, other.err);
  assert.strictEqual(other.out, '');
  const none = runHook(t, { hook_event_name: 'Stop', cwd: t.cwd });
  assert.strictEqual(none.code, 0);
  assert.strictEqual(none.out, '');
  const t2 = toy({ designated: null, nowMs: Date.now() });
  snapshot(t2, [proyecto([story('8.232')])]);
  const undesignated = runHook(t2, stopEvent(t2));
  assert.strictEqual(undesignated.code, 0);
  assert.strictEqual(undesignated.out, '');
  assert.strictEqual(before(), snap, 'no escribió nada en la carpeta de estado');
});

// ── Qué cuenta como trabajo listo (AC 5-9) ──────────────────────────────────────────────────────────────────────────

test('T5 FillGate_DetenidasNoCuentan_StatusIgual @story-8.307 @ac-5 @ac-19: una detenida con plan firmado no es trabajo listo y status queda igual', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  stoppedRun(t, 'dead-1', '8.290');
  session(t, 'dead-1', 'Muerta', { pid: deadPid() });
  stoppedRun(t, 'dead-2', '8.294', { where: 'pruned' });
  const r = C.fillCheck(opts(t));
  assert.strictEqual(r.block, false);
  assert.strictEqual(r.why, 'sin-trabajo');
  const k = C.keepFree(opts(t, { reason: 'espero el merge de la 8.288 antes de abrir' }));
  assert.strictEqual(k.code, 1, k.message);
  const s = C.status({ home: t.home, arnes: t.arnes, env: {}, now: t.nowMs });
  assert.ok(!('stoppedProblems' in s), 'status no suma campos');
  assert.strictEqual(s.stopped, null, 'las detenidas se buscan sólo con la fila del portón larga, como hoy');
});

test('T6 FillGate_Historias_SoloLasLibresDelProyecto @story-8.307 @ac-6: cuentan la libre, la de corrida podada y las de filas sin-empezar o hecho; el resto no', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  // B has a run on this machine; C has a pruned one (counts: the pruning closed it as abandoned)
  fs.writeFileSync(path.join(t.state, 'active', 'run-b.json'), JSON.stringify({ sessionId: 'run-b', storyId: 'B', storyPath: path.join(t.root, 'story-B.md'), lastTouch: iso(t.nowMs) }));
  fs.writeFileSync(path.join(t.state, 'pruned', 'run-c.json'), JSON.stringify({ sessionId: 'run-c', storyId: 'C', storyPath: path.join(t.root, 'story-C.md'), lastTouch: iso(t.nowMs - 7 * 3600000), prunedAt: iso(t.nowMs) }));
  snapshot(t, [
    proyecto([
      story('A'), story('B'), story('C'),
      story('D', { estado: 'in-progress' }),
      story('E', { pendientes: ['8.297'] }),
      story('F', { pausa: '2027-01-05' }),
      story('I'), story('J'), story('K'),
    ]),
    proyecto([story('G')], { nombre: 'otro', repos: ['github/otro/x'] }),
    proyecto([story('H')], { nombre: 'copia', deTuCopia: true }),
    proyecto([story('L')], { nombre: 'acme · docs' }),
  ]);
  board(t, [row('I', 'curso', { quien: 'Ana' }), row('J', 'sin-empezar'), row('K', 'hecho', { quien: 'Ana' })]);
  const r = C.fillCheck(opts(t));
  assert.strictEqual(r.block, true, JSON.stringify(r));
  assert.deepStrictEqual(keysOf(r), ['story:A', 'story:C', 'story:J', 'story:K', 'story:L']);
  // a story of yesterday's pause counts again
  snapshot(t, [proyecto([story('F', { pausa: '2026-11-17' })])]);
  assert.deepStrictEqual(keysOf(C.fillCheck(opts(t))), ['story:F']);
  // the same number in two places of the remote (found by the adversarial pass): whatever order the reading has, the brake
  // names the most urgent one, so its text does not change between refreshes
  const vieja = proyecto([story('M', { titulo: 'La vieja', prioridad: 'P3' })]);
  const nueva = proyecto([story('M', { titulo: 'La nueva', prioridad: 'P0' }), story('N')], { nombre: 'acme · docs' });
  snapshot(t, [vieja, nueva]);
  const ab = C.fillCheck(opts(t));
  snapshot(t, [nueva, vieja]);
  const ba = C.fillCheck(opts(t));
  assert.strictEqual(ab.reason, ba.reason, 'el texto del freno no depende del orden de la lectura');
  assert.deepStrictEqual(ab.work.map((w) => `${w.id} ${w.titulo}`), ['M La nueva', 'N La historia N']);
});

test('T7 FillGate_RecienAbiertas_Descuentan @story-8.307 @ac-8: una sesión abierta hace 5 min descuenta una historia; a los 11 min ya no', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A')])]);
  opened(t, 'Nueva', 5);
  const one = C.fillCheck(opts(t));
  assert.strictEqual(one.block, false);
  assert.strictEqual(one.why, 'recien-abiertas');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  const two = C.fillCheck(opts(t));
  assert.strictEqual(two.block, true);
  assert.strictEqual(two.recent, 1);
  assert.match(two.reason, /1 ya se abri/);
  const t2 = toy();
  busy(t2, 's-a', 'Uno');
  snapshot(t2, [proyecto([story('A')])]);
  opened(t2, 'Vieja', 11);
  assert.strictEqual(C.fillCheck(opts(t2)).block, true);
});

test('T8 FillGate_LecturaVencida_NoFrenaYRefresca @story-8.307 @ac-9: sin lectura, vieja o sin remoto no frena; la de 40 min cuenta y se refresca; sin lugar no se lanza', () => {
  const launches = [];
  const launcher = () => launches.push(1);
  const t = toy();
  busy(t, 's-a', 'Uno');
  // no reading: no block, refresh launched
  assert.strictEqual(C.fillCheck(opts(t, { refreshLauncher: launcher })).why, 'sin-trabajo');
  assert.strictEqual(launches.length, 1);
  snapshot(t, [proyecto([story('A')])], { ageMin: 120 });
  assert.strictEqual(C.fillCheck(opts(t, { refreshLauncher: launcher })).why, 'sin-trabajo');
  assert.strictEqual(launches.length, 2);
  snapshot(t, [proyecto([story('A')])], { ageMin: 40 });
  const forty = C.fillCheck(opts(t, { refreshLauncher: launcher }));
  assert.strictEqual(forty.block, true, JSON.stringify(forty));
  assert.strictEqual(launches.length, 3, 'de 30 a 60 minutos cuenta y además se refresca');
  snapshot(t, [proyecto([story('A')])], { ageMin: 5 });
  assert.strictEqual(C.fillCheck(opts(t, { refreshLauncher: launcher })).block, true);
  assert.strictEqual(launches.length, 3, 'una lectura fresca no se refresca');
  // without `repos`, the stories don't count
  snapshot(t, [{ nombre: 'acme', traidoAt: null, deTuCopia: false, sinLeer: 0, historias: [story('A')] }]);
  assert.strictEqual(C.fillCheck(opts(t)).why, 'sin-trabajo');
  // a board that exists and cannot be read: no stories
  snapshot(t, [proyecto([story('A')])]);
  board(t, '{ roto');
  const broken = C.fillCheck(opts(t));
  assert.strictEqual(broken.block, false);
  assert.ok(broken.problems.some((p) => /tablero/.test(p)), JSON.stringify(broken.problems));
  fs.unlinkSync(path.join(t.state, 'coordination', 'tablero.json'));
  assert.strictEqual(C.fillCheck(opts(t)).block, true, 'sin tablero es un tablero vacío');
  // the coordinator's folder without a remote
  const t2 = toy({ remote: null });
  busy(t2, 's-a', 'Uno');
  snapshot(t2, [proyecto([story('A')])]);
  assert.strictEqual(C.fillCheck(opts(t2)).why, 'sin-trabajo');
  // no room: the launcher does not run
  const t3 = toy();
  for (let i = 0; i < 6; i += 1) busy(t3, `s-${i}`, `S${i}`);
  const l3 = [];
  assert.strictEqual(C.fillCheck(opts(t3, { refreshLauncher: () => l3.push(1) })).why, 'sin-lugar');
  assert.strictEqual(l3.length, 0);
  // a run that cannot be read: in doubt no story counts, and the brake says what it could not read
  const t4 = toy();
  busy(t4, 's-a', 'Uno');
  snapshot(t4, [proyecto([story('A')])]);
  fs.mkdirSync(path.join(t4.state, 'timing-history'), { recursive: true });
  fs.writeFileSync(path.join(t4.state, 'timing-history', 'x.json'), '{ roto');
  const doubt = C.fillCheck(opts(t4));
  assert.strictEqual(doubt.block, false);
  assert.ok(doubt.problems.some((p) => /x\.json/.test(p)), JSON.stringify(doubt.problems));
  const trace = runIn(t4).stderr;
  assert.match(trace, /x\.json/);
  assert.strictEqual(trace.trim().split('\n').length, 1, 'el rastro va en una sola línea');
  // without a reading the hook does not block, and leaves a trace of what it could not read
  const t5 = toy();
  busy(t5, 's-a', 'Uno');
  const quiet = runIn(t5);
  assert.strictEqual(quiet.stdout, '');
  assert.match(quiet.stderr, /lectura de proyectos/);
});

// ── El motivo (AC 10-12) ────────────────────────────────────────────────────────────────────────────────────────────

test('T9 KeepFree_AnotaYSeRespeta @story-8.307 @ac-10 @ac-11: el motivo se anota con todos sus campos, vale 30 minutos, lo vence una clave nueva y se renueva', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  const k = C.keepFree(opts(t, { reason: 'espero el merge de la 8.288 antes de abrir otra' }));
  assert.strictEqual(k.code, 0, k.message);
  assert.match(k.message, /vale hasta las \d\d:\d\d/);
  const { record } = freeSlots(t);
  assert.strictEqual(record.kind, 'reason');
  assert.strictEqual(record.sid, COORD);
  assert.strictEqual(record.session, 'Coordinadora');
  assert.strictEqual(record.reason, 'espero el merge de la 8.288 antes de abrir otra');
  assert.strictEqual(record.working, 1);
  assert.strictEqual(record.cap, 6);
  assert.strictEqual(record.memoryPct, 48);
  assert.deepStrictEqual([...record.work].sort(), ['story:A', 'story:B']);
  assert.strictEqual(Date.parse(record.expiresAt) - Date.parse(record.at), 30 * 60000);
  const log = fs.readFileSync(FS.files(t.state).log, 'utf8').trim().split('\n');
  assert.strictEqual(log.length, 1);
  // covered now, at 29 minutes, and with fewer keys; not at 31 nor with a new key
  assert.strictEqual(runIn(t).code, 0);
  assert.strictEqual(runIn(t).stdout, '');
  assert.strictEqual(runIn(t, { now: t.nowMs + 29 * 60000 }).stdout, '');
  snapshot(t, [proyecto([story('A')])]);
  assert.strictEqual(runIn(t).stdout, '', 'menos trabajo que antes no lo vence');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  assert.match(runIn(t, { now: t.nowMs + 31 * 60000 }).stdout, /"decision":"block"/);
  snapshot(t, [proyecto([story('A'), story('B'), story('C')])]);
  assert.match(runIn(t).stdout, /"decision":"block"/, 'una clave nueva lo vence');
  // another keep-free with the motive still current renews it: the new one replaces, the log keeps both
  const k2 = C.keepFree(opts(t, { reason: 'ahora espero también la firma del dueño' }));
  assert.strictEqual(k2.code, 0, k2.message);
  assert.strictEqual(freeSlots(t).record.reason, 'ahora espero también la firma del dueño');
  assert.deepStrictEqual([...freeSlots(t).record.work].sort(), ['story:A', 'story:B', 'story:C']);
  assert.strictEqual(fs.readFileSync(FS.files(t.state).log, 'utf8').trim().split('\n').length, 2);
});

test('T10 KeepFree_RechazaLoQueNoCorresponde @story-8.307 @ac-12: otra sesión, motivo corto, sin motivo, sin lugar o sin trabajo: no escribe nada', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A')])]);
  const nothing = () => assert.strictEqual(fs.existsSync(FS.files(t.state).current), false, 'no escribió el motivo');
  assert.strictEqual(C.keepFree(opts(t, { sessionId: 's-a', reason: 'un motivo bastante largo para contar' })).code, 1);
  nothing();
  assert.strictEqual(FS.reasonLength('catorce letras.'), 14);
  assert.strictEqual(C.keepFree(opts(t, { reason: 'catorce letras.' })).code, 2);
  nothing();
  assert.strictEqual(C.keepFree(opts(t, { reason: undefined })).code, 2);
  nothing();
  // `<` and `>` are stripped from the saved reason, so they do not count as letters (found by the adversarial pass)
  assert.strictEqual(FS.reasonLength('<<<<<<<<<<<<<<<<'), 0);
  assert.strictEqual(C.keepFree(opts(t, { reason: '<<<<<<<<<<<<<<<<' })).code, 2, 'un motivo de solo < y > queda vacío: se rechaza');
  nothing();
  const full = toy();
  for (let i = 0; i < 6; i += 1) busy(full, `s-${i}`, `S${i}`);
  snapshot(full, [proyecto([story('A')])]);
  const noRoom = C.keepFree(opts(full, { reason: 'un motivo bastante largo para contar' }));
  assert.strictEqual(noRoom.code, 1);
  assert.match(noRoom.message, /lugar/);
  assert.strictEqual(fs.existsSync(FS.files(full.state).current), false);
  const empty = toy();
  busy(empty, 's-a', 'Uno');
  const noWork = C.keepFree(opts(empty, { reason: 'un motivo bastante largo para contar' }));
  assert.strictEqual(noWork.code, 1);
  assert.match(noWork.message, /trabajo/);
  assert.strictEqual(fs.existsSync(FS.files(empty.state).current), false);
  // fifteen letters without spaces is the floor: accepted
  assert.strictEqual(FS.reasonLength('quince letras ok.'), 15);
  assert.strictEqual(C.keepFree(opts(t, { reason: 'quince letras ok.' })).code, 0, 'quince letras es el piso');
  // a valid motive with angle brackets is stored without them
  const ok = C.keepFree(opts(t, { reason: 'espero <b>la firma</b> del dueño para la 8.288' }));
  assert.strictEqual(ok.code, 0, ok.message);
  assert.strictEqual(freeSlots(t).record.reason, 'espero bla firma/b del dueño para la 8.288');
  // the command line: without --reason it exits 2 and touches nothing
  const cli = spawnSync(process.execPath, [COORDINATION, 'keep-free'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: empty.home, USERPROFILE: empty.home, TYCON_PROFILE: empty.profile, CLAUDE_CODE_SESSION_ID: COORD, ...empty.env } });
  assert.strictEqual(cli.status, 2, cli.stderr);
  assert.match(cli.stderr, /--reason/);
  assert.strictEqual(fs.existsSync(FS.files(empty.state).current), false);
});

// ── El tope del freno (AC 14-16) ────────────────────────────────────────────────────────────────────────────────────

test('T11 FillGate_TopeDeBloqueos_DejaCerrarYLoAnota @story-8.307 @ac-14 @ac-15: tres bloqueos seguidos; el cuarto deja cerrar y lo anota; el cierre limpio borra el contador', () => {
  const t = toy({ nowMs: Date.now() });
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  for (let i = 1; i <= 3; i += 1) {
    const r = runHook(t, stopEvent(t));
    assert.ok(r.decision && r.decision.decision === 'block', `bloqueo ${i}: ${r.out} ${r.err}`);
    assert.match(r.decision.reason, new RegExp(`Bloqueo ${i}/3`));
    assert.strictEqual(fs.readFileSync(countFile(t), 'utf8').trim(), String(i));
  }
  const fourth = runHook(t, stopEvent(t));
  assert.strictEqual(fourth.code, 0, fourth.err);
  assert.strictEqual(fourth.out, '', 'el cuarto deja cerrar');
  assert.match(fourth.err, /sin abrir ni motivo/);
  const { record } = freeSlots(t);
  assert.strictEqual(record.kind, 'closed-without-reason');
  assert.strictEqual(record.reason, 'cerró sin abrir ni motivo');
  assert.deepStrictEqual([...record.work].sort(), ['story:A', 'story:B']);
  assert.strictEqual(Date.parse(record.expiresAt) - Date.parse(record.at), 30 * 60000);
  assert.strictEqual(fs.existsSync(countFile(t)), false, 'el contador vuelve a 0');
  const fifth = runHook(t, stopEvent(t));
  assert.strictEqual(fifth.out, '', 'el registro del cierre lo cubre');
  // a new key brings the brake back; stop_hook_active does not skip it
  snapshot(t, [proyecto([story('A'), story('B'), story('C')])]);
  assert.ok(runHook(t, stopEvent(t)).decision.decision === 'block');
  const active = runHook(t, stopEvent(t, COORD, { stop_hook_active: true }));
  assert.ok(active.decision && active.decision.decision === 'block', 'stop_hook_active frena igual');
  assert.strictEqual(fs.readFileSync(countFile(t), 'utf8').trim(), '2');
  // a clean close (no work) deletes the counter
  snapshot(t, [proyecto([])]);
  const clean = runHook(t, stopEvent(t));
  assert.strictEqual(clean.out, '');
  assert.strictEqual(fs.existsSync(countFile(t)), false);
  // after the clean close the count starts again from 0: three more blocks, 1/3 to 3/3
  snapshot(t, [proyecto([story('A'), story('B'), story('C')])]);
  for (let i = 1; i <= 3; i += 1) {
    const r = runHook(t, stopEvent(t));
    assert.ok(r.decision && r.decision.decision === 'block', `bloqueo ${i} tras el cierre limpio: ${r.out} ${r.err}`);
    assert.match(r.decision.reason, new RegExp(`Bloqueo ${i}/3`));
  }
});

test('T14 FillGate_ErrorPropio_NoFrena @story-8.307 @ac-16: un marcador roto, un evento ilegible o la carpeta sin permiso: sale 0 sin frenar y lo dice', (ctx) => {
  const t = toy({ nowMs: Date.now() });
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A')])]);
  fs.writeFileSync(path.join(t.state, 'active', 'roto.json'), '{ roto');
  const broken = runHook(t, stopEvent(t));
  assert.strictEqual(broken.code, 0);
  assert.strictEqual(broken.out, '');
  assert.match(broken.err, /roto\.json|no pude leer|estado/i);
  fs.unlinkSync(path.join(t.state, 'active', 'roto.json'));
  const garbage = runHook(t, stopEvent(t), { input: '{ no es json' });
  assert.strictEqual(garbage.code, 0);
  assert.strictEqual(garbage.out, '');
  assert.ok(garbage.err.length > 0, 'dice que no pudo leer el evento');
  if (POSIX_PERMS.skip) { ctx.diagnostic(`salteado: ${POSIX_PERMS.skip}`); return; }
  // before the cap, with the coordination folder read-only: the count cannot be written, so it does not block and says so
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.chmodSync(path.join(t.state, 'coordination'), 0o555);
  try {
    const r0 = runHook(t, stopEvent(t));
    assert.strictEqual(r0.code, 0);
    assert.strictEqual(r0.out, '', 'sin poder anotar el bloqueo no frena');
    assert.match(r0.err, /no pude anotar el bloqueo/);
    assert.strictEqual(fs.existsSync(countFile(t)), false);
  } finally { fs.chmodSync(path.join(t.state, 'coordination'), 0o755); }
  // at the cap, with the coordination folder read-only: the record cannot be written; it lets the turn close and says so
  fs.writeFileSync(countFile(t), '3');
  fs.chmodSync(path.join(t.state, 'coordination'), 0o555);
  try {
    const r = runHook(t, stopEvent(t));
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out, '');
    assert.match(r.err, /no pude anotar|EACCES|permiso/i);
  } finally { fs.chmodSync(path.join(t.state, 'coordination'), 0o755); }
});

test('T15 FillGate_MismaFoto_DecideIgualQueStatus @story-8.307 @ac-1 @ac-2 @ac-6: status --json, keep-free y el gancho coinciden en la cuenta y en la lista', () => {
  const t = toy({ nowMs: Date.now() });
  busy(t, 's-a', 'Uno');
  busy(t, 's-b', 'Dos');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  const env = { PATH: process.env.PATH, HOME: t.home, USERPROFILE: t.home, TYCON_PROFILE: t.profile, CLAUDE_CODE_SESSION_ID: COORD, ...t.env };
  const cli = spawnSync(process.execPath, [COORDINATION, 'status', '--json'], { encoding: 'utf8', env });
  assert.strictEqual(cli.status, 0, cli.stderr);
  const s = JSON.parse(cli.stdout);
  const f = C.fillCheck(opts(t));
  assert.strictEqual(f.working, s.working.filter((w) => w.sid !== COORD).length);
  assert.strictEqual(f.cap, s.cap.value);
  const hook = runHook(t, stopEvent(t));
  assert.ok(hook.decision && hook.decision.decision === 'block', hook.err);
  assert.match(hook.decision.reason, new RegExp(`${f.working} otras trabajando de un tope de ${f.cap}; vos no contás`));
  const named = [...hook.decision.reason.matchAll(/historia lista: (\S+) «/g)].map((m) => `story:${m[1]}`).sort();
  assert.deepStrictEqual(named, keysOf(f), 'el gancho nombra las mismas historias que fillCheck');
  const k = C.keepFree(opts(t, { reason: 'espero el merge de la 8.288 antes de abrir otra' }));
  assert.strictEqual(k.code, 0, 'keep-free acepta exactamente cuando el gancho frena');
  assert.deepStrictEqual([...k.record.work].sort(), named);
  // without work: the hook stays quiet and keep-free refuses
  const t2 = toy();
  busy(t2, 's-a', 'Uno');
  assert.strictEqual(runIn(t2).stdout, '');
  assert.strictEqual(C.keepFree(opts(t2, { reason: 'espero el merge de la 8.288 antes de abrir otra' })).code, 1);
});

test('T16 FillGate_MotivoIlegible_NoCalla @story-8.159: un motivo de lugares libres roto no cubre el trabajo: el gancho frena y la cuenta lo dice', () => {
  // 🔴 mutación: tomar el motivo que no se pudo leer como vigente (el cierre pasa callado con lugar, memoria y trabajo)
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A'), story('B')])]);
  const f = FS.files(t.state).current;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '{ roto');
  const r = C.fillCheck(opts(t));
  assert.strictEqual(r.block, true, JSON.stringify(r));
  assert.ok(r.problems.some((p) => /motivo de los lugares libres/.test(p)), JSON.stringify(r.problems));
  assert.match(runIn(t).stdout, /"decision":"block"/);
});

// ── Instalación (AC 17) ─────────────────────────────────────────────────────────────────────────────────────────────

test('T17 FillGate_Registrado @story-8.307 @ac-17: el gancho está en cada lista del instalador, en Codex como asimetría, en la guía de instalación, en el sitio, en las suites y en el banco', () => {
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  const hooks = JSON.parse(read('scripts', 'setup', 'hooks-list.json')).hooks;
  const h = hooks.find((x) => x.spec === '@tcg:coordination-fill-gate.js');
  assert.ok(h, 'hooks-list.json');
  assert.deepStrictEqual([h.event, h.effect, h.when, h.platforms.windows, h.steps], ['Stop', 'blocks', 'always', true, ['all']]);
  const effects = JSON.parse(read('scripts', 'setup', 'install-effects.json')).effects;
  const e = effects.find((x) => x.id === 'Stop:@tcg:coordination-fill-gate.js');
  assert.ok(e, 'install-effects.json');
  assert.deepStrictEqual([e.switch, e.blocks, e.profiles, e.windows], [null, 'any-repo', ['full'], true]);
  assert.ok(e.en && e.en.title && e.en.does);
  const pieces = JSON.parse(read('scripts', 'tests', 'fixtures', 'harness-managed-pieces.json'));
  assert.ok(JSON.stringify(pieces).includes('"Stop:@tcg:coordination-fill-gate.js"'), 'harness-managed-pieces.json');
  const codex = JSON.parse(read('adapters', 'codex', 'hooks.json'));
  assert.ok(codex.divergences.some((d) => (d.scripts || []).includes('coordination-fill-gate.js') && /ASIMETR/i.test(d.verdict)), 'la asimetría de Codex');
  assert.ok(JSON.stringify(codex.hooks).includes('coordination-fill-gate.js') === false, 'Codex no lo registra');
  assert.match(read('INSTALL.md'), /\| `coordination-fill-gate\.js` \| Stop \|/);
  assert.match(read('scripts', 'site', 'texts.js'), /'control\.@tcg:coordination-fill-gate\.js': \{ es: '[^']+', en: '[^']+' \}/);
  const suites = JSON.parse(read('scripts', 'tests', 'suites.json'));
  assert.ok(suites.diarias.some((s) => s.ruta === 'tests/coordination-fill-gate.test.js'), 'suites.json');
  assert.match(read('scripts', 'tests', 'harness-profile.test.sh'), /scripts\/hooks\/coordination-fill-gate\.js/);
  const bench = JSON.parse(read('scripts', 'controls-bench', 'cases', 'hooks', '92-coordination-fill-gate.json'));
  assert.deepStrictEqual(bench.hooks[0].tools, ['claude']);
  assert.ok(bench.hooks[0].asymmetry);
  assert.ok(bench.hooks[0].cases.some((c) => c.type === 'must-block') && bench.hooks[0].cases.some((c) => c.type === 'must-not-block'));
  const baseline = JSON.parse(read('scripts', 'controls-bench', 'baseline', 'claude.json'));
  for (const c of bench.hooks[0].cases) assert.ok(`coordination-fill-gate.js::${c.id}` in baseline.cases, `baseline: ${c.id}`);
  // the bench itself: the real case blocks and a working session's close stays quiet
  const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fill-gate-bench-')), 'bench.json');
  const benchRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'controls-bench', 'runner.js'), '--tool', 'claude', '--only', 'coordination-fill-gate.js', '--json', report], { encoding: 'utf8', env: process.env });
  assert.strictEqual(benchRun.status, 0, `${benchRun.stdout}\n${benchRun.stderr}`);
  const measured = JSON.parse(fs.readFileSync(report, 'utf8'));
  // the gate's cases live in more than one bench file and some run on one system only: count the ones that apply here
  const casesDir = path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'hooks');
  const expected = fs.readdirSync(casesDir).filter((f) => f.endsWith('.json'))
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(casesDir, f), 'utf8')).hooks || [])
    .filter((h) => String(h.script || '').endsWith('/coordination-fill-gate.js'))
    .flatMap((h) => (h.cases || []).filter((c) => { const so = c.so || h.so; const tools = c.tools || h.tools || ['claude', 'codex']; return (!so || so.includes(process.platform)) && tools.includes('claude'); }));
  assert.ok(expected.length >= 2, 'casos del banco para el gancho');
  assert.strictEqual(measured.ran, expected.length, benchRun.stdout);
  assert.strictEqual(Object.keys(measured.failed || {}).length, 0, benchRun.stdout);
});

// ── Nadie quieto: una sesión quieta o esperando no se deja sin trabajo liviano ──
// La conversación de la coordinadora: un pedido de la persona y, si se pasa, un mensaje a `to` en ese turno.
function transcript(t, to = null) {
  const f = path.join(t.root, 'coord.jsonl');
  const rows = [{ type: 'user', message: { role: 'user', content: 'seguí' } }];
  if (to) rows.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'SendMessage', input: { to, message: 'tomá esto' } }] } });
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
const listaLiviana = (t) => { const f = path.join(t.root, 'lista.md'); fs.writeFileSync(f, '# Lista\n\n- ~~hecho~~\n- Un defecto chico\n- Otro defecto\n'); return f; };
const idleRun = (t, extra = {}) => G.run({ event: stopEvent(t, COORD, { transcript_path: extra.transcript }), home: t.home, arnes: t.arnes, env: { TYCON_COORDINATION_LIGHT_LIST: listaLiviana(t) }, now: t.nowMs, readMemory: mem(10), refreshLauncher: () => {}, ...extra.run });

test('NadieQuieto_QuietaConListaSinMensaje_Frena: una quieta hace 20 min, la lista con algo y ningún mensaje en el turno: frena y dice cómo salir', () => {
  // 🔴 mutación: no mirar a las quietas al cerrar → la coordinadora cierra con Uma quieta y la lista llena
  const t = toy({ nowMs: Date.now() });
  session(t, 's-u', 'Uma');
  const r = idleRun(t, { transcript: transcript(t) });
  const d = r.stdout ? JSON.parse(r.stdout) : null;
  assert.strictEqual(d && d.decision, 'block', r.stderr);
  assert.match(d.reason, /Uma \(quieta hace 20 min\)/);
  assert.match(d.reason, /«Un defecto chico», «Otro defecto»/);
  assert.match(d.reason, /keep-idle --reason/);
  assert.doesNotMatch(d.reason, /hecho/);
});

test('NadieQuieto_ConMensajeOMotivo_NoFrena: un mensaje a esa sesión en el turno, o el motivo anotado, la liberan; sin lista, no frena', () => {
  // 🔴 mutación: no leer los mensajes del turno → frena aunque la coordinadora le dio trabajo
  const t = toy({ nowMs: Date.now() });
  session(t, 's-u', 'Uma');
  assert.strictEqual(idleRun(t, { transcript: transcript(t, 'Uma') }).stdout, '', 'con un mensaje a Uma en el turno');
  // el motivo: corto no vale; con motivo, no frena
  const C = require('../tools/coordination.js');
  const base = { home: t.home, arnes: t.arnes, env: { TYCON_COORDINATION_LIGHT_LIST: listaLiviana(t) }, now: t.nowMs, sessionId: COORD };
  assert.strictEqual(C.keepIdle({ ...base, reason: 'no' }).code, 2);
  assert.strictEqual(C.keepIdle({ ...base, reason: 'tope de máquina, espero que libere' }).code, 0);
  assert.strictEqual(idleRun(t, { transcript: transcript(t) }).stdout, '', 'con el motivo vigente');
  // sin lista ni filas livianas, no hay trabajo que dar
  const t2 = toy({ nowMs: Date.now() });
  session(t2, 's-u', 'Uma');
  assert.strictEqual(G.run({ event: stopEvent(t2, COORD, { transcript_path: transcript(t2) }), home: t2.home, arnes: t2.arnes, env: {}, now: t2.nowMs, readMemory: mem(10), refreshLauncher: () => {} }).stdout, '');
});

test('NadieQuieto_TurnoNoSeCortaAMitad: el aviso del freno, una tarea de fondo o un recordatorio no empiezan otro turno; otra persona sí', () => {
  // 🔴 mutación: cortar el turno en cualquier mensaje que no sea un resultado → pierde el mensaje a Ana mandado antes
  //    del primer bloqueo y vuelve a frenar por ella; contar un subagente → calla a una sesión que nadie avisó
  const C = require('../tools/coordination.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turno-'));
  const send = (to, extra = {}) => ({ type: 'assistant', ...extra, message: { role: 'assistant', content: [{ type: 'tool_use', id: `t-${to}`, name: 'SendMessage', input: { to } }] } });
  const result = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } };
  const write = (rows) => { const f = path.join(root, `${Math.random()}.jsonl`); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n')); return f; };
  const prompt = { type: 'user', message: { role: 'user', content: 'seguí' } };
  const mitad = [
    { type: 'user', isMeta: true, message: { role: 'user', content: 'Stop hook feedback: no dejes quieta a ninguna sesión' } },
    { type: 'user', message: { role: 'user', content: '<task-notification><task-id>x</task-id></task-notification>' } },
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>algo</system-reminder>' }] } },
  ];
  for (const m of mitad) assert.deepStrictEqual([...C.messagedThisTurn(write([prompt, send('Ana'), result, m, send('Beto'), result])).to].sort(), ['Ana', 'Beto'], JSON.stringify(m));
  assert.deepStrictEqual([...C.messagedThisTurn(write([prompt, send('Ana'), result, { type: 'user', message: { role: 'user', content: 'otra cosa' } }, send('Beto')])).to], ['Beto'], 'un mensaje nuevo de la persona empieza otro turno');
  assert.deepStrictEqual([...C.messagedThisTurn(write([prompt, send('Zoe', { isSidechain: true }), send('Ana')])).to], ['Ana'], 'lo que manda un subagente no cuenta');
  fs.rmSync(root, { recursive: true, force: true });
});

test('NadieQuieto_NuncaTraba: tres bloqueos seguidos y al cuarto deja cerrar; sin poder leer la conversación, no frena', () => {
  const t = toy({ nowMs: Date.now() });
  session(t, 's-u', 'Uma');
  const tr = transcript(t);
  for (let i = 1; i <= G.MAX_BLOCKS; i++) assert.match(idleRun(t, { transcript: tr }).stdout, new RegExp(`Bloqueo ${i}/${G.MAX_BLOCKS}`));
  const cuarto = idleRun(t, { transcript: tr });
  assert.strictEqual(cuarto.stdout, '', 'al cuarto deja cerrar');
  assert.match(cuarto.stderr, /dejo cerrar/);
  const t2 = toy({ nowMs: Date.now() });
  session(t2, 's-u', 'Uma');
  const r = idleRun(t2, { transcript: path.join(t2.root, 'no-esta.jsonl') });
  assert.strictEqual(r.stdout, '');
  assert.match(r.stderr, /nadie quieto: no freno \(conversacion-ilegible\)/);
});

test('NadieQuieto_RecordatorioAdelante_EmpiezaTurno: un mensaje de la persona con recordatorios adelante empieza el turno; uno con sólo recordatorios, no', () => {
  // 🔴 mutación: mirar el texto entero, recordatorios incluidos → el «seguí» con un <system-reminder> adelante no corta el
  //    turno y los mensajes de turnos anteriores cuentan como de éste: la sesión que nadie avisó sale avisada y no frena
  const C = require('../tools/coordination.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turno-rec-'));
  const send = (to) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t-${to}`, name: 'SendMessage', input: { to } }] } });
  const result = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } };
  const user = (content) => ({ type: 'user', message: { role: 'user', content } });
  const write = (rows) => { const f = path.join(root, `${Math.random()}.jsonl`); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n')); return f; };
  const prompt = user('antes');
  const dest = (rows) => [...C.messagedThisTurn(write(rows)).to].sort();
  // el caso del pase: el recordatorio en un bloque y el texto de la persona en otro
  assert.deepStrictEqual(dest([send('vieja'), user([{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }, { type: 'text', text: 'seguí' }]), send('nueva')]), ['nueva'], 'bloques separados');
  // el recordatorio y el texto en un mismo bloque
  assert.deepStrictEqual(dest([send('vieja'), user([{ type: 'text', text: '<system-reminder>ctx\nmás</system-reminder>\nseguí' }]), send('nueva')]), ['nueva'], 'un solo bloque');
  assert.deepStrictEqual(dest([send('vieja'), user('<system-reminder>ctx</system-reminder>\nseguí'), send('nueva')]), ['nueva'], 'texto suelto');
  // sólo recordatorios (o un recordatorio y el aviso de una tarea de fondo): mitad de turno, sigue hacia atrás
  assert.deepStrictEqual(dest([prompt, send('vieja'), result, user([{ type: 'text', text: '<system-reminder>a</system-reminder>' }, { type: 'text', text: '<system-reminder>b</system-reminder>' }]), send('nueva')]), ['nueva', 'vieja'], 'sólo recordatorios');
  assert.deepStrictEqual(dest([prompt, send('vieja'), result, user([{ type: 'text', text: '<system-reminder>a</system-reminder>' }, { type: 'text', text: '<task-notification>x</task-notification>' }]), send('nueva')]), ['nueva', 'vieja'], 'recordatorio y tarea de fondo');
  fs.rmSync(root, { recursive: true, force: true });
  // de punta a punta: Uma recibió un mensaje en el turno anterior, la persona escribió «seguí» con un recordatorio
  // adelante y en este turno nadie le escribió: frena por ella
  const t = toy({ nowMs: Date.now() });
  session(t, 's-u', 'Uma');
  const tr = path.join(t.root, 'coord-rec.jsonl');
  fs.writeFileSync(tr, [prompt, send('Uma'), result, user([{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }, { type: 'text', text: 'seguí' }])].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const r = idleRun(t, { transcript: tr });
  const d = r.stdout ? JSON.parse(r.stdout) : null;
  assert.strictEqual(d && d.decision, 'block', r.stderr);
  assert.match(d.reason, /Uma \(quieta hace 20 min\)/);
});

// Los bordes del inicio de turno: una conversación [la persona, mensaje a A, resultado, `content`, mensaje a B]. Si
// `content` empieza el turno, sólo cuenta B; si no, A y B.
function destinosConMensaje(content) {
  const C = require('../tools/coordination.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turno-bordes-'));
  const send = (to) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t-${to}`, name: 'SendMessage', input: { to } }] } });
  const user = (c) => ({ type: 'user', message: { role: 'user', content: c } });
  const result = user([{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }]);
  const f = path.join(root, 't.jsonl');
  fs.writeFileSync(f, [user('antes'), send('A'), result, user(content), send('B')].map((r) => JSON.stringify(r)).join('\n'));
  const t0 = process.hrtime.bigint();
  const to = [...C.messagedThisTurn(f).to].sort();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  fs.rmSync(root, { recursive: true, force: true });
  return { to, ms };
}
const IMAGEN = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
const REC = (t) => `<system-reminder>${t}</system-reminder>`;

test('NadieQuieto_BloqueNoTexto_EmpiezaTurno: una imagen o un documento con recordatorios es de la persona; el texto vacío, como antes', () => {
  // 🔴 mutación: mirar sólo los bloques de texto → una imagen con un recordatorio adelante no corta el turno y A sale avisada
  assert.deepStrictEqual(destinosConMensaje([IMAGEN, { type: 'text', text: REC('x') }]).to, ['B'], 'imagen y recordatorio');
  assert.deepStrictEqual(destinosConMensaje([{ type: 'text', text: REC('x') }, { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'hola' } }]).to, ['B'], 'recordatorio y documento');
  assert.deepStrictEqual(destinosConMensaje([{ type: 'text', text: '' }, IMAGEN]).to, ['B'], 'texto vacío e imagen');
  assert.deepStrictEqual(destinosConMensaje([IMAGEN]).to, ['B'], 'imagen sola');
  // el texto vacío o en blanco empezaba el turno antes de mirar los recordatorios, y lo sigue empezando
  assert.deepStrictEqual(destinosConMensaje('').to, ['B'], 'texto suelto vacío');
  assert.deepStrictEqual(destinosConMensaje([{ type: 'text', text: '' }]).to, ['B'], 'bloque de texto vacío');
  assert.deepStrictEqual(destinosConMensaje('  \n').to, ['B'], 'texto en blanco');
  // sólo recordatorios, sin nada más: sigue hacia atrás
  assert.deepStrictEqual(destinosConMensaje([{ type: 'text', text: REC('x') }]).to, ['A', 'B'], 'sólo un recordatorio');
});

test('NadieQuieto_RecordatoriosSinCierre_Lineal: 40000 aperturas sin cierre se leen rápido, y una apertura sin cierre se come el resto', () => {
  // 🔴 mutación: sacar los recordatorios con una expresión que vuelve a buscar el cierre desde cada apertura → segundos
  // se mide cómo crece (40000 aperturas contra un octavo), no contra un tope fijo: con el medidor de cobertura o la
  // máquina cargada, 500 ms no alcanzaban sin que nada fuera cuadrático (A76). Lineal da unas 8 veces; cuadrático, 64
  const crece = (armar) => {
    destinosConMensaje(armar(5000));
    const chico = destinosConMensaje(armar(5000)).ms;
    const r = destinosConMensaje(armar(40000));
    assert.ok(r.ms < chico * 24 + 300, `40000 aperturas tardaron ${Math.round(r.ms)} ms y 5000, ${Math.round(chico)} ms: no crece lineal`);
    assert.ok(r.ms < 15000, `tardaron ${Math.round(r.ms)} ms`);
    return r;
  };
  const r = crece((n) => '<system-reminder>'.repeat(n));
  assert.deepStrictEqual(r.to, ['A', 'B'], 'sólo aperturas: no hay texto de la persona');
  const r2 = crece((n) => `seguí${'<system-reminder>'.repeat(n)}`);
  assert.deepStrictEqual(r2.to, ['B'], 'el texto antes de las aperturas es de la persona');
  assert.deepStrictEqual(destinosConMensaje('<system-reminder>ctx sin cerrar\nseguí').to, ['A', 'B'], 'la apertura sin cierre se come el resto del bloque');
  assert.deepStrictEqual(destinosConMensaje([{ type: 'text', text: '<system-reminder>sin cerrar' }, { type: 'text', text: 'seguí' }]).to, ['B'], 'sólo el resto de su bloque');
});

test('NadieQuieto_RecordatorioAnidado_SeSacaEntero: un recordatorio adentro de otro no deja restos como texto', () => {
  // 🔴 mutación: cortar en el primer cierre → «c</system-reminder>» queda como texto de la persona y empieza el turno
  assert.deepStrictEqual(destinosConMensaje('<system-reminder>a<system-reminder>b</system-reminder>c</system-reminder>').to, ['A', 'B'], 'anidado solo');
  assert.deepStrictEqual(destinosConMensaje('<system-reminder>a<system-reminder>b</system-reminder>c</system-reminder>\nseguí').to, ['B'], 'anidado y texto');
  assert.deepStrictEqual(destinosConMensaje(`${REC('a')}${REC('b')}`).to, ['A', 'B'], 'dos seguidos');
});

test('NadieQuieto_EsperaConLaPalabra_NoLaRepite: una espera anotada «espera que entre…» sale una vez, no «espera espera»', () => {
  // 🔴 mutación: anteponer «espera» a lo anotado → «Wanda (espera espera que entre el pedido …)», la clase de la 8.294 AC 14
  const t = toy({ nowMs: Date.now() });
  session(t, 's-w', 'Wanda');
  const since = new Date(t.nowMs - 15 * 60000).toISOString();
  fs.mkdirSync(path.join(t.state, 'doing'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'doing', 's-w.json'), JSON.stringify({ text: 'vigilar la firma', at: since, waitingFor: 'espera la firma del dueño para la 8.1', waitingSince: since }));
  const r = idleRun(t, { transcript: transcript(t) });
  const d = r.stdout ? JSON.parse(r.stdout) : null;
  assert.strictEqual(d && d.decision, 'block', r.stderr);
  assert.match(d.reason, /Wanda \(espera la firma del dueño para la 8\.1 desde las \d\d:\d\d\)/);
  assert.doesNotMatch(d.reason, /espera espera/);
});

// 🔴 Falla con: el freno de nadie quieto le exige a la coordinadora darle trabajo liviano (otra ficha) a la sesión que dejó
//    su ficha en un pedido, quieta o esperando la CI (T-970). Esa sesión se cierra cuando el pedido entra.
test('NadieQuieto_FichaEnUnPedido_NoLaCuenta (T-970)', () => {
  const t = toy();
  session(t, 's-w', 'Wanda');
  session(t, 's-q', 'Quique');
  const since = new Date(t.nowMs - 15 * 60000).toISOString();
  fs.mkdirSync(path.join(t.state, 'doing'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'doing', 's-w.json'), JSON.stringify({ text: 'vigilar el pedido', at: since, waitingFor: 'espera que entre el pedido 12', waitingSince: since }));
  fs.appendFileSync(path.join(t.state, 'doing.log'), `${JSON.stringify({ ts: since, sessionId: 's-q', kind: 'DOING_SET', text: 'T-41: pedido abierto', waitingFor: 'CI del pedido #2601' })}\n`);
  const r = idleRun(t, { transcript: transcript(t) });
  assert.strictEqual(r.stdout ? JSON.parse(r.stdout).decision : null, null, r.stdout);
  // sin el pedido, Quique sí cuenta: el freno sigue andando
  fs.writeFileSync(path.join(t.state, 'doing.log'), '');
  const blocked = idleRun(t, { transcript: transcript(t) });
  const d = blocked.stdout ? JSON.parse(blocked.stdout) : null;
  assert.strictEqual(d && d.decision, 'block', blocked.stderr);
  assert.match(d.reason, /Quique/);
  assert.doesNotMatch(d.reason, /Wanda/);
});

// 🔴 Falla con: el freno de la coordinadora empuja a abrir lo que nadie va a revisar, o una foto escrita a mano lo afloja.
test('T12 FillCheck_RevisionLlena_NoFrena @story-8.326 @ac-12', () => {
  const RLIB = require(path.join(ROOT, 'scripts', 'lib', 'review-load.js'));
  const llena = () => ({ total: 8, partes: { firmas: 8, terminados: 0, carpetas: 0, pedidos: 0 }, noMedido: { terminados: 0, carpetas: 0 }, tope: { value: 8, origin: 'sin-valor' }, problems: [] });
  const vacia = () => ({ ...llena(), total: 0, partes: { firmas: 0, terminados: 0, carpetas: 0, pedidos: 0 } });
  for (const modo of ['warn', 'block']) {
    const antes = RLIB.MODO_TOPE_DE_REVISION;
    RLIB.MODO_TOPE_DE_REVISION = modo;
    try {
      const t = toy();
      snapshot(t, [proyecto([story('8.232')])]);
      const r = C.fillCheck(opts(t, { readMemory: mem(80), reviewLoad: llena }));
      assert.deepStrictEqual([r.block, r.why], [false, 'revision-llena'], `${modo}: ${JSON.stringify(r)}`);
    } finally { RLIB.MODO_TOPE_DE_REVISION = antes; }
  }
  // una foto escrita a mano con el tope lleno no afloja: fillCheck cuenta de nuevo
  const t = toy();
  snapshot(t, [proyecto([story('8.232')])]);
  RLIB.escribirFoto(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(t.home), llena(), t.nowMs);
  const f = C.fillCheck(opts(t, { readMemory: mem(80), reviewLoad: vacia }));
  assert.strictEqual(f.block, true, JSON.stringify(f));
  // y la cuenta se pide sólo cuando iba a frenar
  let pidio = 0;
  C.fillCheck(opts(t, { readMemory: mem(10), reviewLoad: () => { pidio += 1; return llena(); } }));
  assert.strictEqual(pidio, 0, 'con la memoria baja no se cuenta');
});

// 🔴 Falla con: `keep-free` se niega con trabajo listo porque en ese momento el freno no frenaría (la revisión llena, la
//    memoria baja o las recién abiertas). El freno cuenta de nuevo al cerrar el turno, puede ver otra cosa, y la
//    coordinadora queda sin salida: el freno le pide un motivo y el comando no lo anota (T-826).
test('T12b KeepFree_ConTrabajoListo_AnotaAunqueElFrenoNoFrenaria @story-8.326 @ac-12 @T-826', () => {
  const SD = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
  const llena = () => ({ total: 8, partes: { firmas: 8, terminados: 0, carpetas: 0, pedidos: 0 }, noMedido: { terminados: 0, carpetas: 0 }, tope: { value: 8, origin: 'sin-valor' }, problems: [] });
  const casos = [
    ['revisión llena', (t) => opts(t, { readMemory: mem(80), reviewLoad: llena }), /revisión de la persona está en su tope \(8 de 8\)/],
    ['memoria baja', (t) => opts(t, { readMemory: mem(10) }), /memoria libre no llega al piso \(10 %\)/],
    ['recién abiertas', (t) => { opened(t, 'Nueva', 3); return opts(t); }, /recién abiertas cubren el trabajo listo/],
  ];
  for (const [nombre, armar, dice] of casos) {
    const t = toy();
    snapshot(t, [proyecto([story('8.232')])]);
    const r = C.keepFree({ ...armar(t), reason: 'espero que la persona revise lo pendiente antes de abrir' });
    assert.strictEqual(r.code, 0, `${nombre}: ${JSON.stringify(r)}`);
    assert.match(r.message, /Ahora el freno no frenaría/, nombre);
    assert.match(r.message, dice, nombre);
    assert.deepStrictEqual(FS.current(SD.stateDir(t.home), t.nowMs).record.work, ['story:8.232'], `${nombre}: anotó el trabajo listo`);
  }
  // con el freno frenando, el mensaje no dice que no frenaría
  const t = toy();
  snapshot(t, [proyecto([story('8.232')])]);
  const ok = C.keepFree(opts(t, { readMemory: mem(80), reason: 'espero que la persona revise lo pendiente antes de abrir' }));
  assert.strictEqual(ok.code, 0, ok.message);
  assert.doesNotMatch(ok.message, /no frenaría/);
});

// 🔴 Falla con: ofrecer las historias listas de una épica congelada. La coordinadora escribía el mismo motivo en cada
//    cierre de turno porque nada decía que la épica estaba congelada (T-826).
test('T12c FillCheck_EpicaCongelada_NoOfreceSusHistorias @T-826', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([
    story('10.5', { congelada: { motivo: 'por decisión del dueño' } }),
    story('10.6', { congelada: { motivo: 'hasta 2026-11-17', hasta: '2026-11-17' } }),
    story('10.7', { congelada: { motivo: 'hasta 2026-11-18', hasta: '2026-11-18' } }),
    story('8.232'),
  ])]);
  const f = C.fillCheck(opts(t));
  assert.strictEqual(f.block, true, JSON.stringify(f));
  assert.deepStrictEqual(keysOf(f), ['story:10.6', 'story:8.232'], 'la congelada sin fecha y la que vale hasta hoy no se ofrecen; la vencida sí');
  assert.doesNotMatch(f.reason, /10\.5|10\.7/);
  // con todas congeladas no hay trabajo listo: el freno no frena y keep-free no tiene nada que anotar
  const sola = toy();
  busy(sola, 's-a', 'Uno');
  snapshot(sola, [proyecto([story('10.5', { congelada: { motivo: 'por decisión del dueño' } })])]);
  assert.strictEqual(C.fillCheck(opts(sola)).why, 'sin-trabajo');
  assert.strictEqual(C.keepFree(opts(sola, { reason: 'la 10.5 es de la épica 10, congelada' })).code, 1);
});

// 🔴 Falla con: comparar carpetas con fs.realpathSync común, que no corrige mayúsculas. En Windows (y en un disco de Mac,
//    que tampoco las distingue) una sesión puede anotar su carpeta con otra mayúscula que la del disco: `c:\lab\proyecto`
//    contra `C:\lab\proyecto`. La coordinación no la reconocía como la misma y abría otra copia (A85).
test('A85 Coordinacion_CarpetaConOtraMayuscula_EsLaMisma', (t) => {
  const C = require('../tools/coordination.js');
  const raiz = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'a85-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const real = path.join(raiz, 'Proyecto', 'Sub');
  fs.mkdirSync(real, { recursive: true });
  const otra = path.join(raiz, 'proyecto', 'sub');
  // sólo tiene sentido donde el disco no distingue mayúsculas (Windows y la Mac de siempre); en Linux son otra carpeta
  if (!fs.existsSync(otra)) return t.skip('el disco distingue mayúsculas: son dos carpetas');
  const row = { name: 'Norte', cwd: real, at: 1000 };
  const s = { name: 'Norte', cwd: otra, startedAt: 1000 };
  assert.strictEqual(C.launchedMatches(row, s), true, 'la misma carpeta escrita con otra mayúscula es la misma sesión');
});

// ── T-501: las corridas de las otras máquinas, del espejo del buzón ────────────────────────────────────────────────
// El espejo (`corridas-buzon/` de la carpeta del estado) trae, por máquina, los cierres (`<historia>-<AAAA-MM-DD>T<hhmm>.json`),
// los sin cerrar y las corridas en curso (`en-curso/`). La bajada deja `.ultima-bajada.json` con cómo le fue.
const mirror = (t) => path.join(t.state, 'corridas-buzon');
function lastDownload(t, { ageMin = 10, codigo = 0, estado = 'bajado', completo = true } = {}) {
  fs.mkdirSync(mirror(t), { recursive: true });
  fs.writeFileSync(path.join(mirror(t), '.ultima-bajada.json'), JSON.stringify({ at: iso(t.nowMs - ageMin * 60000), codigo, estado, completo }));
}
const stamp = (ms) => iso(ms).replace(/\D/g, '').slice(0, 14);
function openElsewhere(t, maq, id, startMs) {
  const d = path.join(mirror(t), maq, 'en-curso');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}-${stamp(startMs)}.json`), JSON.stringify({ archivedAt: null, enCurso: true,
    marker: { storyId: id, storyPath: `/otra/specs/story-${id}.md`, repoPath: '/otra/repo', sessionId: `s-${maq}-${id}`, startedAt: iso(startMs) } }));
}
function closedElsewhere(t, maq, id, startMs, endMs) {
  const d = path.join(mirror(t), maq);
  fs.mkdirSync(d, { recursive: true });
  const name = `${id}-${iso(endMs).slice(0, 10)}T${iso(endMs).slice(11, 13)}${iso(endMs).slice(14, 16)}.json`;
  fs.writeFileSync(path.join(d, name), JSON.stringify({ archivedAt: iso(endMs), marker: { storyId: id, storyPath: `/otra/specs/story-${id}.md`, sessionId: `s-${maq}-${id}`, startedAt: iso(startMs) } }));
}
function abandonedElsewhere(t, maq, id, startMs) {
  const d = path.join(mirror(t), maq);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}-${stamp(startMs)}-sin-cerrar.json`), JSON.stringify({ archivedAt: null, sinCerrar: true, marker: { storyId: id, sessionId: `s-${maq}-${id}`, startedAt: iso(startMs) } }));
}
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// 🔴 Falla con: el aviso que ofrece una historia que otra máquina está corriendo, o una que otra máquina ya cerró y
// sigue lista en main (está en review, esperando el visto bueno del dueño): el caso de la 8.339 del 5/12.
test('T-501 FillGate_StoryRunElsewhere_NotOffered @T-501: no ofrece la historia en curso ni la cerrada en otra máquina', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('8.339'), story('8.342'), story('8.343')])]);
  lastDownload(t);
  openElsewhere(t, 'maq-norte-0a1b2c3d', '8.342', t.nowMs - 3 * HOUR);
  closedElsewhere(t, 'maq-norte-0a1b2c3d', '8.339', t.nowMs - 2 * DAY, t.nowMs - DAY);
  const r = C.fillCheck(opts(t));
  assert.deepStrictEqual(keysOf(r), ['story:8.343'], JSON.stringify(r));
  assert.ok(!r.problems.some((p) => /buzón/.test(p)), `con la bajada al día no dice nada del buzón: ${JSON.stringify(r.problems)}`);
});

// 🔴 Falla con: una corrida en curso que ya cerró o se abandonó y sigue tapando la historia, o un cierre viejo (la
// historia volvió a estar lista) que la tapa para siempre.
test('T-501 FillGate_FinishedOrOldElsewhere_Offered @T-501: lo cerrado hace mucho y lo abandonado no tapan', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('7.57'), story('8.340'), story('8.341')])]);
  lastDownload(t);
  // en curso y después abandonada: la deja libre
  openElsewhere(t, 'maq-norte-0a1b2c3d', '7.57', t.nowMs - 3 * DAY);
  abandonedElsewhere(t, 'maq-norte-0a1b2c3d', '7.57', t.nowMs - 3 * DAY);
  // cerrada hace un mes: la historia volvió a estar lista
  closedElsewhere(t, 'maq-norte-0a1b2c3d', '8.340', t.nowMs - 31 * DAY, t.nowMs - 30 * DAY);
  // en curso y después cerrada hace una hora: sigue tapada por el cierre (está en review)
  openElsewhere(t, 'maq-norte-0a1b2c3d', '8.341', t.nowMs - 5 * HOUR);
  closedElsewhere(t, 'maq-norte-0a1b2c3d', '8.341', t.nowMs - 5 * HOUR, t.nowMs - HOUR);
  const r = C.fillCheck(opts(t));
  assert.deepStrictEqual(keysOf(r), ['story:7.57', 'story:8.340'], JSON.stringify(r));
});

// 🔴 Falla con: un buzón que no se pudo bajar (nunca, a medias o hace horas) callado: la coordinadora ofrecería como
// libre lo que otra máquina corre sin saber que no lo vio.
test('T-501 FillGate_MailboxNotRead_SaysSo @T-501: sin la bajada al día lo dice y pide la fila a mano', () => {
  for (const [nombre, armar, motivo] of [
    ['nunca', () => {}, /nunca se bajó/],
    ['a medias', (t) => lastDownload(t, { codigo: 1, estado: 'sin_permiso', completo: false }), /sin_permiso/],
    ['vieja', (t) => lastDownload(t, { ageMin: 7 * 60 }), /hace 7 h/],
  ]) {
    const t = toy();
    busy(t, 's-a', 'Uno');
    snapshot(t, [proyecto([story('8.343')])]);
    armar(t);
    const r = C.fillCheck(opts(t));
    assert.strictEqual(r.block, true, `${nombre}: sigue ofreciendo lo que sabe: ${JSON.stringify(r)}`);
    const dicho = r.problems.find((p) => /buzón/.test(p)) || '';
    assert.match(dicho, motivo, `${nombre}: ${JSON.stringify(r.problems)}`);
    assert.match(dicho, /tablero/, `${nombre}: recuerda la fila a mano`);
    assert.match(r.reason, /No pude leer: .*buzón/, `${nombre}: el aviso lo dice`);
  }
});

// 🔴 Falla con (T-577): el aviso de «historia lista» ofrecía abrir la 8.346 aunque su trabajo ya había entrado a main
// (#2363), porque sólo miraba el estado de la ficha. La lectura de proyectos la marca `enMain`, y el freno no la ofrece.
test('FillGate_TrabajoYaEnMain_NoSeOfrece — @T-577', () => {
  const t = toy();
  busy(t, 's-a', 'Uno');
  snapshot(t, [proyecto([story('A', { enMain: { commit: 'abc123def456', repo: 'repo' } }), story('B')])]);
  const r = C.fillCheck(opts(t));
  assert.strictEqual(r.block, true, JSON.stringify(r));
  assert.deepStrictEqual(keysOf(r), ['story:B'], 'la que ya entró no se ofrece');
  snapshot(t, [proyecto([story('A', { enMain: { commit: 'abc123def456', repo: 'repo' } })])]);
  assert.strictEqual(C.fillCheck(opts(t)).why, 'sin-trabajo', 'sin otra lista, no hay trabajo');
});

test('NadieQuieto_EsperaDeTurno_NoEsQuieta @T-1227: la que anotó que espera su turno pesado o su pase no está quieta ni frena; sin nota, o con la espera de más de 24 h, sí', () => {
  // 🔴 mutación: contar como quieta a la que espera el turno del pase o un turno anotado sin `--kind turno` → la
  //    coordinadora queda frenada en cada cierre y le carga trabajo liviano a la máquina que quiere vaciar
  const espera = (t, sid, nota, horas = 0.75) => {
    fs.mkdirSync(path.join(t.state, 'doing'), { recursive: true });
    fs.writeFileSync(path.join(t.state, 'doing', `${sid}.json`), JSON.stringify({ text: 'espera', at: iso(t.nowMs - horas * 3600000), waitingSince: iso(t.nowMs - horas * 3600000), ...nota }));
  };
  const casos = {
    pase: { waitingFor: 'el turno del pase que reparte la coordinadora', waitingKind: 'turno' },
    turnoSinTipo: { waitingFor: 'el turno pesado de la coordinadora' },
    suite: { waitingFor: 'el turno de suite de la coordinadora', waitingKind: 'turno' },
  };
  for (const [k, nota] of Object.entries(casos)) {
    const t = toy({ nowMs: Date.now() });
    session(t, 's-u', 'Uma', { statusUpdatedAt: t.nowMs - 50 * 60000 });
    espera(t, 's-u', nota);
    assert.strictEqual(idleRun(t, { transcript: transcript(t) }).stdout, '', `${k}: no frena`);
    const s = C.status({ home: t.home, arnes: t.arnes, env: t.env, now: t.nowMs, sessionId: COORD, noTranscripts: true, readMemory: mem(10) });
    assert.deepStrictEqual(s.quiet.map((q) => q.session), [], `${k}: no está quieta`);
  }
  // la que espera otra cosa de hace 45 min sigue contando, y una espera de turno de más de 24 h ya no protege
  for (const [k, nota, horas] of [['agente', { waitingFor: 'que vuelva mi agente' }, 0.75], ['vieja', casos.pase, 30]]) {
    const t = toy({ nowMs: Date.now() });
    session(t, 's-u', 'Uma', { statusUpdatedAt: t.nowMs - 50 * 60000 });
    espera(t, 's-u', nota, horas);
    const d = idleRun(t, { transcript: transcript(t) }).stdout;
    assert.match(d, /"block"/, `${k}: frena`);
  }
});

// ── Las caídas sin decidir (T-2191) ─────────────────────────────────────────────────────────────────────────────────
// Una sesión de fondo que Claude Code cerró: su renglón en el registro de fondo, su ficha y, si la abrió la coordinación,
// su renglón en launched.json (como lo deja `open`).
function fallen(t, short, name, { minutesAgo = 40, launched = true, sid = `${short}-sesion`, rowAgoMin = 120 } = {}) {
  fs.appendFileSync(path.join(claudeDir(t.home), 'daemon.log'), `[${iso(t.nowMs - minutesAgo * 60000)}] [bg] bg retire ${short}: idle-prompt, idle 27m [low memory]\n`);
  fs.mkdirSync(path.join(claudeDir(t.home), 'jobs', short), { recursive: true });
  fs.writeFileSync(path.join(claudeDir(t.home), 'jobs', short, 'state.json'), JSON.stringify({ state: 'working', name, sessionId: sid, daemonShort: short, cwd: t.root, createdAt: iso(t.nowMs - 3 * 3600000), respawnFlags: ['--permission-mode', 'bypassPermissions'] }));
  if (!launched) return;
  const f = path.join(t.state, 'coordination', 'launched.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const list = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
  fs.writeFileSync(f, JSON.stringify([...list, { name, cwd: t.root, at: t.nowMs - rowAgoMin * 60000, por: COORD }]));
}
// la conversación de la coordinadora con el turno que empezó otra sesión, como la escribe Claude Code
function sessionTurn(t, to = null) {
  const f = path.join(t.root, 'coord-sesion.jsonl');
  const rows = [{ type: 'user', isMeta: true, message: { role: 'user', content: 'Another Claude session sent a message:\n<cross-session-message from="uds:/run/cc-socks/1.sock" from-name="Ana">listo</cross-session-message>' } }];
  if (to) rows.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'SendMessage', input: { to, message: 'tomá esto' } }] } });
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
const fallenRun = (t, extra = {}) => G.run({ event: stopEvent(t, COORD, { transcript_path: extra.transcript || sessionTurn(t) }), home: t.home, arnes: t.arnes, env: t.env, now: extra.now || t.nowMs, readMemory: mem(10), refreshLauncher: () => {} });
const blocked = (r) => (r.stdout ? JSON.parse(r.stdout).decision === 'block' : false);
const keepBase = (t, extra = {}) => ({ home: t.home, arnes: t.arnes, env: t.env, now: t.nowMs, sessionId: COORD, ...extra });
const hhmmAt = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// 🔴 Falla con: el freno del cierre no mira las caídas → la de las 9:06 esperó 251 min sin que nadie decidiera
test('T-2191 Caida_SinDecidir_Frena: una que abrió la coordinación y cerró Claude Code frena el cierre, sin trabajo liviano, y dice las tres salidas', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  const r = fallenRun(t);
  assert.ok(blocked(r), r.stderr);
  const { reason } = JSON.parse(r.stdout);
  assert.match(reason, /se cayeron sesiones que abriste y nadie decidió qué hacer: Uma \(la cerró Claude Code a las \d\d:\d\d, hace 40 min\)/);
  assert.match(reason, /relaunch --id <id>/);
  assert.match(reason, /close --id <id>/);
  assert.match(reason, /keep-idle --reason "<por qué>" --until HH:MM \(hasta 4 h/);
  assert.match(reason, /Ids: aaaa1111\./);
  assert.doesNotMatch(reason, /trabajo liviano/, 'sin quietas no habla de lo liviano');
});

// 🔴 Falla con: contar como caída la relanzada, la cerrada o la que tiene su espera con hora → el freno no tiene salida
test('T-2191 Caida_RelanzadaCerradaOConHora_NoFrena: levantada, sin ficha o con su espera anotada no frena; la hora pasa de 4 h o no se entiende, no se anota', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  fs.appendFileSync(path.join(claudeDir(t.home), 'daemon.log'), `[${iso(t.nowMs - 60000)}] [bg] bg claimed-spare aaaa1111 (fleet)\n`);
  assert.ok(!blocked(fallenRun(t)), 'relanzada con su número');
  const t2 = toy({ nowMs: Date.now() });
  fallen(t2, 'bbbb2222', 'Beto');
  fs.rmSync(path.join(claudeDir(t2.home), 'jobs', 'bbbb2222'), { recursive: true });
  assert.ok(!blocked(fallenRun(t2)), 'cerrada: sin ficha de fondo');
  const t3 = toy({ nowMs: Date.now() });
  fallen(t3, 'cccc3333', 'Ceci');
  assert.strictEqual(C.keepIdle(keepBase(t3, { reason: 'espero que entre el pedido de la otra', until: hhmmAt(t3.nowMs + 5 * 3600000) })).code, 2, 'más de 4 h');
  assert.strictEqual(C.keepIdle(keepBase(t3, { reason: 'espero que entre el pedido de la otra', until: '25:00' })).code, 2, 'una hora que no es');
  assert.ok(!fs.existsSync(path.join(t3.state, 'coordination', 'idle-reason.json')), 'nada anotado');
  const k = C.keepIdle(keepBase(t3, { reason: 'espero que entre el pedido de la otra', until: hhmmAt(t3.nowMs + 2 * 3600000) }));
  assert.strictEqual(k.code, 0, k.message);
  assert.match(k.message, /Cubre también 1 que cerró Claude Code, hasta las \d\d:\d\d/);
  assert.ok(!blocked(fallenRun(t3)), 'con su espera anotada');
});

// 🔴 Falla con: la espera con hora vale para siempre → la caída vuelve a quedar sin decidir y nadie se entera
test('T-2191 Caida_EsperaVencida_VuelveAFrenar: pasada la hora anotada, el freno vuelve; sin --until la caída vale 30 min', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma', { minutesAgo: 5 });
  assert.strictEqual(C.keepIdle(keepBase(t, { reason: 'espero que entre el pedido de la otra', until: hhmmAt(t.nowMs + 90 * 60000) })).code, 0);
  assert.ok(!blocked(fallenRun(t, { now: t.nowMs + 60 * 60000 })), 'a la hora, sigue cubierta');
  assert.ok(blocked(fallenRun(t, { now: t.nowMs + 95 * 60000 })), 'pasada la hora, frena');
  const t2 = toy({ nowMs: Date.now() });
  fallen(t2, 'bbbb2222', 'Beto', { minutesAgo: 5 });
  assert.strictEqual(C.keepIdle(keepBase(t2, { reason: 'la miro en un rato, primero lo otro' })).code, 0);
  assert.ok(!blocked(fallenRun(t2, { now: t2.nowMs + 20 * 60000 })));
  assert.ok(blocked(fallenRun(t2, { now: t2.nowMs + 31 * 60000 })));
});

// 🔴 Falla con: pedir un motivo por cada caída → la caída masiva (13 en el mismo minuto) pide 13 comandos
test('T-2191 Caidas_TreceJuntas_UnMotivo: trece caídas salen en un solo bloqueo y un keep-idle las cubre a todas', () => {
  const t = toy({ nowMs: Date.now() });
  const ids = Array.from({ length: 13 }, (_, i) => `d0d0d0${String(i).padStart(2, '0')}`);
  ids.forEach((id, i) => fallen(t, id, `Caida${i}`));
  const r = fallenRun(t);
  assert.ok(blocked(r));
  for (const id of ids) assert.match(JSON.parse(r.stdout).reason, new RegExp(id));
  assert.strictEqual(C.keepIdle(keepBase(t, { reason: 'se cayeron por memoria, las levanto de a dos', until: hhmmAt(t.nowMs + 60 * 60000) })).code, 0);
  assert.ok(!blocked(fallenRun(t)));
});

// 🔴 Falla con: al cuarto cierre queda sólo la historia del motivo, no el vigente (Fable 4) → el turno siguiente frena
//    tres veces más por lo mismo
test('T-2191 Caida_AlCuartoCierre_QuedaUnMotivoVigente: tres bloqueos, el cuarto deja cerrar y el turno siguiente no frena', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  for (let i = 1; i <= G.MAX_BLOCKS; i++) assert.match(fallenRun(t).stdout, new RegExp(`Bloqueo ${i}/${G.MAX_BLOCKS}`));
  const cuarto = fallenRun(t);
  assert.strictEqual(cuarto.stdout, '');
  assert.match(cuarto.stderr, /nadie quieto: 3 bloqueos seguidos, dejo cerrar; quedaron quietas Uma/);
  const vigente = JSON.parse(fs.readFileSync(path.join(t.state, 'coordination', 'idle-reason.json'), 'utf8'));
  assert.deepStrictEqual(vigente.sids, ['aaaa1111']);
  assert.strictEqual(vigente.reason, 'cerró sin darles trabajo ni motivo');
  assert.strictEqual(fallenRun(t).stdout, '', 'el turno siguiente no frena');
  assert.ok(blocked(fallenRun(t, { now: t.nowMs + 31 * 60000 })), 'vencido, vuelve');
});

// 🔴 Falla con: sin launched.json se cuentan todas (Fable 6) → las sesiones que abrió el dueño frenan a la coordinadora
test('T-2191 Caida_SinRegistroDeLanzadas_NoCuenta: sin launched.json no frena; con el registro, la que no abrió la coordinación tampoco', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'DelDueno', { launched: false });
  assert.ok(!fs.existsSync(path.join(t.state, 'coordination', 'launched.json')));
  const sin = fallenRun(t);
  assert.ok(!blocked(sin), 'sin registro');
  // lo único que dice es lo del trabajo listo (la máquina de juguete no tiene lectura de proyectos): no un error
  assert.deepStrictEqual(sin.stderr.split('\n').filter((l) => l && !/^coordination-fill-gate: no freno \(sin-trabajo\)/.test(l)), [], 'sin registro no frena por no contarla, no por un error');
  fallen(t, 'bbbb2222', 'Coordinada');
  const r = fallenRun(t);
  assert.ok(blocked(r));
  assert.doesNotMatch(JSON.parse(r.stdout).reason, /DelDueno/);
});

// 🔴 Falla con: relanzada con otro modo o modelo vuelve con otro id (Fable 5) → la vieja sigue contando como caída
test('T-2191 Caida_RetomadaConOtroId_NoCuenta: con su retomada anotada, o viva otra vez con su nombre en su carpeta, no frena', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.appendFileSync(path.join(t.state, 'coordination', 'resumed.jsonl'), `${JSON.stringify({ de: 'aaaa1111-sesion', a: 'nueva-uma', por: COORD, cwd: t.root, ts: iso(t.nowMs - 60000) })}\n`);
  assert.ok(!blocked(fallenRun(t)), 'con la retomada anotada');
  const t2 = toy({ nowMs: Date.now() });
  fallen(t2, 'bbbb2222', 'Beto');
  session(t2, 'otra-de-beto', 'Beto', { status: 'busy', statusUpdatedAt: t2.nowMs, startedAt: t2.nowMs - 60000, jobId: 'cccc9999' });
  assert.ok(!blocked(fallenRun(t2)), 'viva con su nombre en su carpeta, arrancada después');
  const t3 = toy({ nowMs: Date.now() });
  fallen(t3, 'dddd4444', 'Dani');
  session(t3, 'vieja-dani', 'Dani', { status: 'busy', statusUpdatedAt: t3.nowMs, startedAt: t3.nowMs - 5 * 3600000, jobId: 'eeee5555' });
  assert.ok(blocked(fallenRun(t3)), 'una homónima que ya estaba antes de la caída no la decide');
});

// 🔴 Falla con: un renglón de launched.json de más de 24 h se poda aunque su sesión esté caída (Fable 1) → el freno
//    no la reconoce como de la coordinación
test('T-2191 Caida_RenglonDeMasDe24h_SeGuarda: abrir otra sesión no poda el renglón viejo de una caída, y el freno la sigue viendo', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma', { rowAgoMin: 30 * 60 });
  const viejo = JSON.parse(fs.readFileSync(path.join(t.state, 'coordination', 'launched.json'), 'utf8'));
  fs.writeFileSync(path.join(t.state, 'coordination', 'launched.json'), JSON.stringify([...viejo, { name: 'Vieja', cwd: t.root, at: t.nowMs - 30 * 3600000, por: COORD }]));
  C.noteLaunched({ home: t.home, now: t.nowMs, name: 'Nueva', cwd: t.root, por: COORD });
  const names = JSON.parse(fs.readFileSync(path.join(t.state, 'coordination', 'launched.json'), 'utf8')).map((r) => r.name);
  assert.ok(names.includes('Uma'), names.join(','));
  assert.ok(!names.includes('Vieja'), 'el de más de un día sin sesión viva ni caída se poda como siempre');
  assert.ok(blocked(fallenRun(t)));
});

// 🔴 Falla con: frenar en un turno que empezó la persona → la respuesta de la coordinadora deja de ser lo último que ve
test('T-2191 Caida_TurnoDeLaPersona_NoFrena: un turno que empezó la persona no frena por la caída, aunque a mitad llegue otra sesión o una tarea de fondo; uno de otra sesión o de una tarea, sí', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  assert.ok(!blocked(fallenRun(t, { transcript: transcript(t) })), 'el «seguí» de la persona');
  const write = (rows) => { const f = path.join(t.root, `${Math.random()}.jsonl`); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n')); return f; };
  const peer = { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'peer', name: 'Ana' }, prompt: '<cross-session-message from="uds:/x">listo</cross-session-message>' } };
  const persona = { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '¿qué pasó con Uma?' } };
  const tarea = { type: 'user', message: { role: 'user', content: '<task-notification><task-id>x</task-id></task-notification>' } };
  const freno = { type: 'user', isMeta: true, message: { role: 'user', content: 'Stop hook feedback: se cayeron sesiones' } };
  const seguí = { type: 'user', message: { role: 'user', content: 'seguí' } };
  // el turno anterior termina así en la conversación
  const fin = { type: 'system', subtype: 'turn_duration', durationMs: 1000 };
  assert.ok(blocked(fallenRun(t, { transcript: write([seguí, fin, peer]) })), 'un turno que empezó otra sesión');
  assert.ok(blocked(fallenRun(t, { transcript: write([seguí, fin, tarea]) })), 'un turno que empezó una tarea de fondo');
  assert.ok(!blocked(fallenRun(t, { transcript: write([seguí, peer]) })), 'otra sesión a mitad del turno de la persona');
  assert.ok(!blocked(fallenRun(t, { transcript: write([seguí, tarea]) })), 'una tarea de fondo a mitad del turno de la persona');
  assert.ok(!blocked(fallenRun(t, { transcript: write([seguí, fin, peer, persona]) })), 'la persona escribió a mitad de turno');
  assert.ok(!blocked(fallenRun(t, { transcript: write([seguí, freno]) })), 'el aviso del freno no cambia de quién es el turno');
  // así queda un cierre en la conversación: con lo que frenó otro gancho por la salida de error, o limpio
  const cierre = (hookErrors) => ({ type: 'system', subtype: 'stop_hook_summary', hookCount: 3, hookErrors, preventedContinuation: false });
  assert.ok(!blocked(fallenRun(t, { transcript: write([seguí, cierre(['⛔ otro gancho']), peer]) })), 'un cierre que frenó otro gancho no termina el turno');
  assert.ok(blocked(fallenRun(t, { transcript: write([seguí, cierre([]), peer]) })), 'un cierre limpio sí');
});

// 🔴 Falla con: el freno frena un cierre del turno de la persona por una quieta y el cierre siguiente frena por la caída
test('T-2191 Caida_TurnoDeLaPersonaFrenadoPorUnaQuieta_SigueSiendoSuyo: frenado una vez por una quieta, el cierre siguiente del mismo turno no frena por la caída', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  session(t, 's-b', 'Beto');
  const write = (rows) => { const f = path.join(t.root, `${Math.random()}.jsonl`); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n')); return f; };
  const seguí = { type: 'user', message: { role: 'user', content: 'seguí' } };
  const primero = idleRun(t, { transcript: write([seguí]) });
  assert.ok(blocked(primero), 'Beto quieta frena');
  const motivo = JSON.parse(primero.stdout).reason;
  assert.doesNotMatch(motivo, /Uma/);
  const aBeto = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu9', name: 'SendMessage', input: { to: 'Beto', message: 'tomá esto' } }] } };
  // así queda en la conversación el cierre que frenó este freno: su motivo en hookErrors, y el aviso de vuelta
  const frenado = [{ type: 'user', isMeta: true, message: { role: 'user', content: `Stop hook feedback:\n${motivo}` } }, { type: 'system', subtype: 'stop_hook_summary', hookErrors: [motivo] }];
  assert.ok(!blocked(idleRun(t, { transcript: write([seguí, ...frenado, aBeto]) })));
});

// 🔴 Falla con: con un archivo de sesión ilegible, una caída que ya volvió con otro número parece sin decidir y frena
test('T-2191 Caida_SesionIlegible_NoFrena: sin poder leer todas las sesiones vivas, la caída no frena', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  fs.writeFileSync(path.join(claudeDir(t.home), 'sessions', 'rota.json'), '{roto');
  const r = fallenRun(t);
  assert.ok(!blocked(r), r.stdout);
  assert.doesNotMatch(r.stderr, /Uma/);
  // el número de sesión de una ficha de fondo que se leería como opción de `claude --resume` no se usa
  const dir = path.join(claudeDir(t.home), 'jobs', 'bbbb2222');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ respawnFlags: ['--permission-mode', 'default'], sessionId: '--print' }));
  assert.strictEqual(C.jobInfo(claudeDir(t.home), 'bbbb2222').sessionId, null);
});

// 🔴 Falla con: un keep-idle sin hora, o el motivo del cuarto cierre, reescriben el motivo y borran la espera de la caída
test('T-2191 Caida_OtroMotivoSinHora_NoBorraSuEspera: la hora anotada de una caída sobrevive a un keep-idle sin --until y al motivo del cuarto cierre', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  assert.strictEqual(C.keepIdle(keepBase(t, { reason: 'espera el merge del pedido de Uma', until: hhmmAt(t.nowMs + 2 * 3600000) })).code, 0);
  assert.strictEqual(C.keepIdle(keepBase(t, { now: t.nowMs + 60000, reason: 'Beto espera a la persona, sin trabajo' })).code, 0);
  assert.ok(!blocked(fallenRun(t, { now: t.nowMs + 40 * 60000 })), 'pasados los 30 min del segundo, sigue la hora del primero');
  C.noteIdleReason(t.home, { at: t.nowMs + 50 * 60000, expiresAt: t.nowMs + 80 * 60000, sid: COORD, reason: 'cerró sin darles trabajo ni motivo', sids: ['s-b'] });
  assert.ok(!blocked(fallenRun(t, { now: t.nowMs + 90 * 60000 })), 'el motivo del cuarto cierre tampoco la borra');
  assert.ok(blocked(fallenRun(t, { now: t.nowMs + 2 * 3600000 + 60000 })), 'al vencer la hora, vuelve');
});

// 🔴 Falla con: un motivo ilegible cubre a la caída, o el motivo nuevo hereda una hora que no se pudo leer
test('T-2191 Caida_MotivoIlegible_NoLaCubre: con el motivo ilegible la caída frena, y el motivo siguiente no hereda su hora', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  assert.strictEqual(C.keepIdle(keepBase(t, { reason: 'espera el merge del pedido de Uma', until: hhmmAt(t.nowMs + 2 * 3600000) })).code, 0);
  const f = path.join(t.state, 'coordination', 'idle-reason.json');
  fs.writeFileSync(f, '{roto');
  const r = fallenRun(t, { now: t.nowMs + 10 * 60000 });
  assert.ok(blocked(r), 'ilegible no cubre a nadie');
  assert.match(r.stderr, /el motivo de las quietas/);
  C.noteIdleReason(t.home, { at: t.nowMs + 20 * 60000, expiresAt: t.nowMs + 50 * 60000, sid: COORD, reason: 'Uma espera la CI', sids: ['aaaa1111'] });
  assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).retiredUntil, undefined, 'no hereda la hora ilegible');
  assert.ok(!blocked(fallenRun(t, { now: t.nowMs + 40 * 60000 })), 'cubierta por el motivo nuevo');
  assert.ok(blocked(fallenRun(t, { now: t.nowMs + 60 * 60000 })), 'vencidos sus 30 min, vuelve');
});

// 🔴 Falla con: un registro de fondo que no se entiende deja podar el renglón de una caída, o el freno calla sin decirlo
test('T-2191 Caida_RegistroDeFondoIlegible_NoPodaYLoDice: el registro de lanzadas no se poda, y el freno dice que no pudo leer las caídas', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma', { rowAgoMin: 30 * 60 });
  fs.appendFileSync(path.join(claudeDir(t.home), 'daemon.log'), '[no es una fecha] [bg] bg retire bbbb2222: idle-prompt, idle 8h\n');
  const CR = require(path.join(ROOT, 'scripts', 'lib', 'claude-retired.js'));
  assert.strictEqual(CR.fallenJobs({ home: t.home, now: t.nowMs }), null);
  C.noteLaunched({ home: t.home, now: t.nowMs, name: 'Nueva', cwd: t.root, por: COORD });
  const names = JSON.parse(fs.readFileSync(path.join(t.state, 'coordination', 'launched.json'), 'utf8')).map((x) => x.name);
  assert.ok(names.includes('Uma'), names.join(','));
  const r = fallenRun(t);
  assert.ok(!blocked(r), r.stdout);
  assert.match(r.stderr, /no pude leer: .*las caídas \(no entiendo un renglón del registro de fondo/);
});

// 🔴 Falla con: una hora ya pasada se lee como de hoy → la espera vence en el acto, o se anota una de casi un día
test('T-2191 Caida_HoraYaPasada_EsDeManana: --until con una hora que ya pasó es la de mañana, y keep-idle la rechaza por pasar de 4 h', () => {
  const CR = require(path.join(ROOT, 'scripts', 'lib', 'claude-retired.js'));
  const now = new Date(2026, 11, 23, 10, 0, 0).getTime();
  assert.strictEqual(CR.untilMs('09:00', now), new Date(2026, 11, 24, 9, 0, 0).getTime());
  assert.strictEqual(CR.untilMs('11:30', now), new Date(2026, 11, 23, 11, 30, 0).getTime());
  assert.strictEqual(CR.untilMs('9h', now), null);
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  const r = C.keepIdle(keepBase(t, { reason: 'espera el merge del pedido de Uma', until: hhmmAt(t.nowMs - 3600000) }));
  assert.strictEqual(r.code, 2);
  assert.match(r.message, /pasa de 4 h/);
});

// 🔴 Falla con: sin trabajo liviano, el freno de una caída nombra también a la quieta; o con las dos, calla una parte
test('T-2191 Caida_ConUnaQuieta_CadaParteSiCorresponde: sin trabajo liviano sólo nombra la caída; con él, las dos', () => {
  const t = toy({ nowMs: Date.now() });
  fallen(t, 'aaaa1111', 'Uma');
  session(t, 's-b', 'Beto');
  const vacia = path.join(t.root, 'vacia.md');
  fs.writeFileSync(vacia, '# Lista\n\n- ~~hecho~~\n');
  const run = (lista) => G.run({ event: stopEvent(t, COORD, { transcript_path: sessionTurn(t) }), home: t.home, arnes: t.arnes, env: { ...t.env, TYCON_COORDINATION_LIGHT_LIST: lista }, now: t.nowMs, readMemory: mem(10), refreshLauncher: () => {} });
  const sola = run(vacia);
  assert.ok(blocked(sola), sola.stderr);
  const a = JSON.parse(sola.stdout).reason;
  assert.match(a, /se cayeron sesiones que abriste/);
  assert.doesNotMatch(a, /Beto|trabajo liviano/, 'sin trabajo liviano, la quieta no se nombra');
  const dos = run(listaLiviana(t));
  assert.ok(blocked(dos), dos.stderr);
  const b = JSON.parse(dos.stdout).reason;
  assert.match(b, /se cayeron sesiones que abriste y nadie decidió qué hacer: Uma/);
  assert.match(b, /no dejes quieta a ninguna sesión con trabajo liviano a mano\. Sin un mensaje tuyo en este turno: Beto/);
  assert.match(b, /Lo liviano de la fila: /);
});

// 🔴 Falla con: algo de lo nuevo corre sin coordinadora → una máquina sin coordinadora ve otro texto o frena
test('T-2191 SinCoordinadora_TodoIgual: sin coordinadora designada, con caídas, quietas y lista, el gancho sale igual que siempre: nada por ninguna salida', () => {
  const t = toy({ nowMs: Date.now(), designated: null });
  fallen(t, 'aaaa1111', 'Uma');
  session(t, 's-b', 'Beto');
  assert.deepStrictEqual(fallenRun(t), { code: 0, stdout: '', stderr: '' });
  assert.deepStrictEqual(idleRun(t, { transcript: transcript(t) }), { code: 0, stdout: '', stderr: '' });
  const h = runHook(t, stopEvent(t, COORD, { transcript_path: sessionTurn(t) }));
  assert.deepStrictEqual([h.code, h.out, h.err], [0, '', '']);
  assert.strictEqual(C.keepIdle(keepBase(t, { reason: 'espero que entre el pedido de la otra', until: hhmmAt(t.nowMs + 3600000) })).code, 1);
});
