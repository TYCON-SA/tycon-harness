'use strict';
/**
 * coordination-close-trash.test.js — cerrar una sesión de fondo manda su carpeta de trabajo a la Papelera cuando su
 * trabajo ya entró a main (coordination.js close, T-1905). Un archivo aparte porque coordination.test.js está en el
 * tamaño que el freno de escrituras lee entero. Nada lee el HOME real: cada caso arma el suyo.
 *
 * Correr: node --test scripts/tests/coordination-close-trash.test.js
 *
 * stable-data: la hora del cierre va fija (`now`); el registro de git de los puestos usa el reloj real, y estos casos
 * no lo comparan.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { trashDir } = require(path.join(ROOT, 'scripts', 'lib', 'trash-folder.js'));

// el cierre lee el interruptor del barrido del ambiente de este proceso: una casa de prueba lo trae en 0
delete process.env.TYCON_WORKTREE_SWEEP;
const NOW = Date.parse('2026-12-21T15:00:00.000Z');
const COORD_SID = 'coord-close-trash';
const git = (dir, ...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=a', '-c', 'user.email=a@b', '-C', dir, ...a], { encoding: 'utf8' }).stdout.trim();

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coord-trash-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

/** Una máquina con su coordinadora y un repo con su origin; `wt`, una carpeta de trabajo con su rama ya en main. */
function lab() {
  const root = path.join(tmp, `l${++n}`);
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
  git(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
  const wt = path.join(root, 'repo--wt-sesion');
  git(repo, 'worktree', 'add', '-q', '-b', 'wt/sesion', wt, 'origin/main');
  fs.writeFileSync(path.join(wt, 'b.txt'), 'y\n');
  git(wt, 'add', '.');
  git(wt, 'commit', '-qm', 'trabajo');
  git(wt, 'push', '-q', 'origin', 'HEAD:main');
  git(wt, 'push', '-q', '-u', 'origin', 'wt/sesion');
  git(repo, 'fetch', '-q', 'origin');
  const closer = path.join(root, 'closer.js');
  fs.writeFileSync(closer, `require('fs').appendFileSync(${JSON.stringify(path.join(root, 'closed.log'))}, process.argv.slice(2).join(' ') + '\\n');\n`);
  return { root, home, repo, wt, opts: { home, arnes, now: NOW, cwd: root, env: { CLAUDE_CODE_SESSION_ID: COORD_SID, TYCON_REPOS_ROOT: repos }, launcher: { bin: process.execPath, prefix: [closer] }, ...STOPS } };
}
// el lanzador de juguete no para nada: el proceso de la sesión, el de esta prueba, se da por terminado tras la orden
const STOPS = { pidAlive: () => false };
// una sesión de fondo, viva (el pid de esta prueba) y quieta, en `cwd`
const bg = (t, name, cwd, extra = {}) => fs.writeFileSync(path.join(t.home, '.claude', 'sessions', `sid-${name}.json`), JSON.stringify({
  pid: process.pid, sessionId: `sid-${name}`, name, nameSource: 'user', status: 'idle', statusUpdatedAt: NOW - 20 * 60000, cwd, kind: 'bg', jobId: `job-${name}`, startedAt: 1000, ...extra,
}));

// 🔴 Falla con: cerrar una sesión dejaba su carpeta en el disco aunque su trabajo hubiera entrado; se juntaban decenas
// y la oficina las recorría con git en cada lectura de «Tu firma» (T-1905).
test('T-1905 Close_TrabajoEntrado_CarpetaALaPapelera @ficha-T-1905 — la cierra, su carpeta va a la Papelera y el mensaje lo dice', () => {
  const t = lab();
  bg(t, 'Tatu', t.wt);
  const r = C.close({ ...t.opts, name: 'Tatu' });
  assert.strictEqual(r.closed, true, r.message);
  assert.match(r.message, /Su carpeta fue a la Papelera/, r.message);
  assert.ok(!fs.existsSync(t.wt), 'la carpeta sigue en su lugar');
  const papelera = trashDir({ home: t.home, stateDir: stateDir(t.home) }).files;
  assert.ok(fs.existsSync(path.join(papelera, 'repo--wt-sesion', 'b.txt')), 'la carpeta no está en la Papelera');
  assert.ok(!git(t.repo, 'worktree', 'list').includes('repo--wt-sesion'), 'el repo sigue anotando la carpeta');
});

test('T-1905 Close_PestanaInteractiva_NoTocaLaCarpeta @ficha-T-1905 — una pestaña la cierra la persona: su carpeta queda', () => {
  const t = lab();
  bg(t, 'Puma', t.wt, { kind: 'interactive' });
  const r = C.close({ ...t.opts, name: 'Puma' });
  assert.strictEqual(r.closed, false, r.message);
  assert.ok(fs.existsSync(t.wt), 'movió la carpeta de una pestaña que sigue abierta');
});

test('T-1905 Close_OtraSesionEnLaCarpeta_Queda @ficha-T-1905 — con otra sesión viva en la misma carpeta, la carpeta queda y el mensaje dice por qué', () => {
  const t = lab();
  bg(t, 'Tero', t.wt);
  const calls = [];
  const r = C.close({ ...t.opts, name: 'Tero', trashFolder: (dir, o) => { calls.push({ dir, o }); return { trashed: false, why: 'es la carpeta de una sesión viva: Otra (sid-otra)' }; } });
  assert.strictEqual(r.closed, true, r.message);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].dir, t.wt);
  assert.strictEqual(calls[0].o.salvoSesion, 'sid-Tero', 'no le dijo cuál es la sesión que se cierra');
  assert.match(r.message, /Su carpeta quedó: es la carpeta de una sesión viva: Otra/, r.message);
});
