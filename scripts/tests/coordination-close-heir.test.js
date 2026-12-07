'use strict';
// coordination-close-heir.test.js — closing a session whose fixed work slot passed through other sessions after it:
// what is in the slot now belongs to them, not to the one that closes. A file of its own because coordination.test.js
// is at the size the shell gate can read whole. Nothing here reads the real HOME: every case builds its own.
// stable-data: the close reads who reached the slot first from git's reflog, which git stamps with the real clock in
// seconds; the sessions' startedAt is the real clock too, so they compare. Commit dates are never compared.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const NOW = Date.parse('2026-10-25T14:00:00.000Z');
const COORD_SID = 'coord-close';
// espera sin ceder el turno: el registro de git va por segundos, y el caso necesita momentos distintos
const esperar = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const git = (dir, ...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { encoding: 'utf8' }).stdout.trim();

// A toy machine with its coordinator and a repo with its origin (a local bare one) and main pushed.
function closeLab() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coord-heir-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOW).toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD_SID, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', '-b', 'main', origin]);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '-b', 'main', repo]);
  git(repo, 'config', 'user.email', 'a@b');
  git(repo, 'config', 'user.name', 'a');
  git(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'push', '-q', 'origin', 'main');
  return { root, home, repo, closeOpts: { home, arnes, now: NOW, env: { CLAUDE_CODE_SESSION_ID: COORD_SID, TYCON_REPOS_ROOT: repos } } };
}
function commitIn(dir, file = 'b.txt') {
  fs.writeFileSync(path.join(dir, file), 'y\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'trabajo');
}
// A background session file as Claude Code writes it, alive by default (this process's pid).
const bg = (t, name, cwd, extra = {}) => fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `sid-${name}.json`), JSON.stringify({
  pid: process.pid, sessionId: `sid-${name}`, name, nameSource: 'user', status: 'idle', statusUpdatedAt: NOW - 20 * 60000, cwd, kind: 'bg', jobId: `job-${name}`, startedAt: 1000, ...extra,
}));
// A toy launcher that keeps every call.
function closer(t) {
  const script = path.join(t.root, 'closer.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(path.join(t.root, 'closed.log'))}, process.argv.slice(2).join(' ') + '\\n');\n`);
  return { bin: process.execPath, prefix: [script] };
}
const closed = (t) => { try { return fs.readFileSync(path.join(t.root, 'closed.log'), 'utf8').trim().split('\n'); } catch { return []; } };
const closeIt = (t, name) => C.close({ ...t.closeOpts, name, launcher: closer(t) });

// 🔴 Falla con: la primera que tomó el puesto después ya terminó (no está viva) y la que lo ocupa ahora llegó tercera:
// el cierre le cobraba a la que cierra la rama de la segunda, y los archivos y el puesto de la tercera (T-541).
test('T541 Close_SlotPassedThroughTwo @T-541: el puesto que tomó otra que ya terminó y después una tercera no le carga nada de ellas', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  git(t.repo, 'worktree', 'add', '-q', '--detach', slot, 'origin/main');
  // la primera trabajó con su rama, que entró a main, y soltó el puesto
  git(slot, 'checkout', '-q', '-b', 'wt/primera');
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/primera');
  git(t.repo, 'fetch', '-q', 'origin', 'wt/primera');
  git(t.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  git(t.repo, 'push', '-q', 'origin', 'main');
  git(slot, 'fetch', '-q', 'origin');
  git(slot, 'checkout', '-q', '--detach', 'origin/main');
  bg(t, 'primera', slot);
  // la segunda lo tomó, dejó su rama sin entrar, lo soltó y terminó: ya no corre
  esperar(1100);
  bg(t, 'segunda', slot, { startedAt: Date.now(), pid: 2147483646 });
  esperar(1100);
  git(slot, 'checkout', '-q', '-b', 'wt/segunda');
  commitIn(slot, 'c.txt');
  git(slot, 'checkout', '-q', '--detach', 'origin/main');
  // la tercera, viva, lo ocupa ahora con su rama y un cambio sin commitear
  esperar(1100);
  bg(t, 'tercera', slot, { startedAt: Date.now() });
  esperar(1100);
  git(slot, 'checkout', '-q', '-b', 'wt/tercera');
  fs.writeFileSync(path.join(slot, 'a-medio-hacer.txt'), 'x\n');
  const r = closeIt(t, 'primera');
  assert.doesNotMatch(r.message, /sin commitear|wt\/segunda|wt\/tercera|sigue tomado/, `lo de las otras no es suyo: ${r.message}`);
  assert.strictEqual(r.closed, true, r.message);
  assert.deepStrictEqual(closed(t), ['stop job-primera', 'rm job-primera']);
  assert.ok(fs.existsSync(path.join(slot, 'a-medio-hacer.txt')), 'el trabajo de la tercera no se toca');
});

// Lo que sigue siendo suyo se sigue mirando: su rama sin entrar, dejada antes de que llegara la segunda.
test('T541b Close_SlotPassedThroughTwo_OwnBranchStillCounts @T-541: su propia rama sin entrar sigue frenando el cierre', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  git(t.repo, 'worktree', 'add', '-q', '--detach', slot, 'origin/main');
  git(slot, 'checkout', '-q', '-b', 'wt/primera');
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/primera');
  git(slot, 'checkout', '-q', '--detach', 'origin/main');
  bg(t, 'primera', slot);
  esperar(1100);
  bg(t, 'segunda', slot, { startedAt: Date.now(), pid: 2147483646 });
  esperar(1100);
  git(slot, 'checkout', '-q', '-b', 'wt/segunda');
  const r = closeIt(t, 'primera');
  assert.match(r.message, /la rama local wt\/primera .*no entró a main/, r.message);
  assert.doesNotMatch(r.message, /wt\/segunda/, r.message);
  assert.deepStrictEqual(closed(t), []);
});

// Una sesión que toma un puesto desde su propia carpeta (work-slots.js take) no arranca ahí: el cierre no la veía como la
// que llegó después, y le cargaba a la que arrancó en ese puesto la rama de ahora y las que pasaron por él (T-558).
const WS = require(path.join(ROOT, 'scripts', 'tools', 'work-slots.js'));
const tomar = (t, sid, branch, extra = {}) => WS.take({ home: t.home, env: { CLAUDE_CODE_SESSION_ID: sid }, repo: t.repo, branch, count: 2, ...extra });
const soltar = (t, sid, slot) => WS.release({ home: t.home, env: { CLAUDE_CODE_SESSION_ID: sid }, slot });

// 🔴 Falla con: «el puesto … sigue tomado por la rama wt/otra» y «la rama local wt/tercera … no entró a main», aunque las
// tomaron otras sesiones que arrancaron en otra carpeta, después de que la que cierra soltó el puesto.
test('T558 Close_SlotTakenFromAnotherFolder @T-558: lo que tomaron en su puesto sesiones de otra carpeta no es suyo', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  // la primera arrancó en el puesto 1, que le abrió la coordinadora con su rama
  const suyo = tomar(t, COORD_SID, 'wt/primera', { owner: { name: 'primera' } });
  assert.strictEqual(suyo.path, slot, suyo.message);
  bg(t, 'primera', slot, { startedAt: Date.now() - 1000 });
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/primera');
  git(t.repo, 'fetch', '-q', 'origin', 'wt/primera');
  git(t.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  git(t.repo, 'push', '-q', 'origin', 'main');
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  // la tercera, que arrancó en el puesto 2 y ya terminó, tomó el 1, dejó su rama sin entrar y lo soltó
  esperar(1100);
  bg(t, 'tercera', path.join(t.root, 'repo--slot-2'), { startedAt: 1000, pid: 2147483646 });
  assert.strictEqual(tomar(t, 'sid-tercera', 'wt/tercera').path, slot);
  commitIn(slot, 'c.txt');
  assert.ok(soltar(t, 'sid-tercera', slot).ok);
  // la otra, viva y con su carpeta en otro lado, lo ocupa ahora con su rama y un cambio sin commitear
  esperar(1100);
  bg(t, 'otra', t.repo, { startedAt: 1000 });
  assert.strictEqual(tomar(t, 'sid-otra', 'wt/otra').path, slot);
  commitIn(slot, 'd.txt');
  fs.writeFileSync(path.join(slot, 'a-medio-hacer.txt'), 'x\n');
  const r = closeIt(t, 'primera');
  assert.doesNotMatch(r.message, /sin commitear|wt\/tercera|wt\/otra|sigue tomado|sin empujar/, `lo de las otras no es suyo: ${r.message}`);
  assert.strictEqual(r.closed, true, r.message);
  assert.deepStrictEqual(closed(t), ['stop job-primera', 'rm job-primera']);
  assert.ok(fs.existsSync(path.join(slot, 'a-medio-hacer.txt')), 'el trabajo de la otra no se toca');
});

// Lo suyo se sigue cobrando: su rama sin entrar, aunque el puesto lo tenga ahora otra.
test('T558b Close_SlotTakenFromAnotherFolder_OwnBranchStillCounts @T-558: su rama sin entrar sigue frenando el cierre', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  tomar(t, COORD_SID, 'wt/primera', { owner: { name: 'primera' } });
  bg(t, 'primera', slot, { startedAt: Date.now() - 1000 });
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/primera');
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  esperar(1100);
  bg(t, 'otra', t.repo, { startedAt: 1000 });
  assert.strictEqual(tomar(t, 'sid-otra', 'wt/otra').path, slot);
  const r = closeIt(t, 'primera');
  assert.match(r.message, /la rama local wt\/primera .*no entró a main/, r.message);
  assert.doesNotMatch(r.message, /wt\/otra/, r.message);
  assert.deepStrictEqual(closed(t), []);
});

// Si el puesto lo volvió a tomar ella misma, lo de ahora es suyo: el registro de quién lo tomó no la exime.
test('T558c Close_SlotRetakenBySelf @T-558: el puesto que tomó ella misma sigue frenando el cierre', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  tomar(t, COORD_SID, 'wt/primera', { owner: { name: 'primera' } });
  bg(t, 'primera', slot, { startedAt: Date.now() - 1000 });
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  esperar(1100);
  assert.strictEqual(tomar(t, 'sid-primera', 'wt/primera-dos').path, slot);
  const r = closeIt(t, 'primera');
  assert.match(r.message, /sigue tomado por la rama wt\/primera-dos/, r.message);
  assert.deepStrictEqual(closed(t), []);
});

// 🔴 Falla con: «la rama local wt/tercera … no entró a main» cuando la otra toma y suelta el puesto en el mismo segundo:
// el registro de git trunca al segundo y la hora sola no separa su toma de su suelta. Lo anotado se corre adelante para
// que la hora nunca alcance, como pasaba en la CI.
test('T558d Close_SlotTakenAndReleasedSameSecond @T-558: la rama que tomó otra no es suya aunque la hora no lo separe', () => {
  const t = closeLab();
  const slot = path.join(t.root, 'repo--slot-1');
  tomar(t, COORD_SID, 'wt/primera', { owner: { name: 'primera' } });
  bg(t, 'primera', slot, { startedAt: Date.now() - 1000 });
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/primera');
  git(t.repo, 'fetch', '-q', 'origin', 'wt/primera');
  git(t.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  git(t.repo, 'push', '-q', 'origin', 'main');
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  esperar(1100);
  const adelante = Date.now() + 5000;
  assert.strictEqual(tomar(t, 'sid-tercera', 'wt/tercera', { now: adelante }).path, slot);
  commitIn(slot, 'c.txt');
  assert.ok(WS.release({ home: t.home, env: { CLAUDE_CODE_SESSION_ID: 'sid-tercera' }, slot, now: adelante + 1 }).ok);
  const r = closeIt(t, 'primera');
  assert.doesNotMatch(r.message, /wt\/tercera/, `la rama de la tercera no es suya: ${r.message}`);
  assert.strictEqual(r.closed, true, r.message);
});

// Una sesión que toma un puesto desde su carpeta de arranque y lo deja con lo suyo sin terminar no se cierra: el cierre
// miraba sólo la carpeta donde arrancó.
// 🔴 Falla con: «Cerré «primera»: quedó limpia», con su rama sin entrar en un puesto que tomó y el puesto todavía tomado.
test('T558e Close_SlotTakenAwayFromStart_StillCounts @T-558: el puesto que tomó lejos de su carpeta, todavía tomado, frena el cierre', () => {
  const t = closeLab();
  bg(t, 'primera', t.repo, { startedAt: Date.now() - 1000 });
  const slot = tomar(t, 'sid-primera', 'wt/lejos').path;
  commitIn(slot);
  const r = closeIt(t, 'primera');
  assert.match(r.message, /sigue tomado por la rama wt\/lejos/, r.message);
  assert.deepStrictEqual(closed(t), []);
});

// 🔴 Falla con: «quedó limpia», con su rama sin entrar en un puesto que tomó lejos y ya soltó. La toma se anota corrida
// adelante, como cuando la toma y la suelta caen en el mismo segundo: la hora sola no alcanza (pasaba en la CI).
test('T558f Close_SlotTakenAwayFromStart_ReleasedBranchStillCounts @T-558: su rama sin entrar en un puesto que tomó lejos y soltó frena el cierre', () => {
  const t = closeLab();
  bg(t, 'primera', t.repo, { startedAt: Date.now() - 1000 });
  const slot = tomar(t, 'sid-primera', 'wt/lejos', { now: Date.now() + 5000 }).path;
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/lejos');
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  const r = closeIt(t, 'primera');
  assert.match(r.message, /la rama local wt\/lejos .*no entró a main/, r.message);
  assert.deepStrictEqual(closed(t), []);
});

// Lo de otra que llegó después a ese puesto no es suyo, y lo suyo que entró a main no frena.
test('T558g Close_SlotTakenAwayFromStart_CleanAndOthersAfter_Closes @T-558: el puesto que tomó lejos, limpio y tomado después por otra, no frena', () => {
  const t = closeLab();
  bg(t, 'primera', t.repo, { startedAt: Date.now() - 1000 });
  const slot = tomar(t, 'sid-primera', 'wt/lejos').path;
  commitIn(slot);
  git(slot, 'push', '-q', 'origin', 'wt/lejos');
  git(t.repo, 'fetch', '-q', 'origin', 'wt/lejos');
  git(t.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  git(t.repo, 'push', '-q', 'origin', 'main');
  assert.ok(soltar(t, 'sid-primera', slot).ok);
  esperar(1100);
  bg(t, 'otra', path.join(t.root, 'repo--slot-2'), { startedAt: 1000 });
  assert.strictEqual(tomar(t, 'sid-otra', 'wt/otra').path, slot);
  commitIn(slot, 'd.txt');
  const r = closeIt(t, 'primera');
  assert.strictEqual(r.closed, true, r.message);
});

// Un nombre se repite de un día a otro: lo que tomó otra sesión con el mismo nombre antes de que ésta arrancara no es suyo.
test('T558h Close_SameNameEarlierSession_NotHers @T-558: un puesto que tomó antes otra sesión con el mismo nombre no frena', () => {
  const t = closeLab();
  const slot = tomar(t, COORD_SID, 'wt/de-ayer', { owner: { name: 'primera' }, now: Date.now() - 2 * 86400000 }).path;
  commitIn(slot);
  bg(t, 'primera', t.repo, { startedAt: Date.now() - 1000 });
  const r = closeIt(t, 'primera');
  assert.doesNotMatch(r.message, /wt\/de-ayer/, r.message);
  assert.strictEqual(r.closed, true, r.message);
});
