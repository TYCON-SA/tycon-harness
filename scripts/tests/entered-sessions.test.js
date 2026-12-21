'use strict';
/**
 * entered-sessions.test.js — la oficina recuerda las sesiones cerradas cuyo trabajo ya vio entrar a main, y quien sólo
 * lee «Tu firma» no recorre las carpetas de las sesiones cerradas (scripts/lib/entered-sessions.js y «A medio camino»
 * de scripts/tools/work-in-progress.js, T-1905).
 *
 * Con git de verdad: un remoto desnudo y su clon en la carpeta temporal; la carpeta de estado y el HOME son de prueba.
 * Sin red.
 *
 * Correr: node --test scripts/tests/entered-sessions.test.js
 *
 * stable-data: la hora de la foto va fija (`now`); el tope de «A medio camino» lee el reloj de la máquina, y el caso
 * del tope lo pone en cero para que venza siempre.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const ES = require(path.join(ROOT, 'scripts', 'lib', 'entered-sessions.js'));
const { buildWip } = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));

const NOW = '2026-12-21T15:00:00.000Z';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'entered-sessions-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

function g(dir, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Una máquina de prueba con una sesión cerrada (sin archivo de sesión) que dejó un camino corto anotado sobre un
 * archivo de su carpeta de trabajo, cuya rama ya entró a main.
 */
function maquina() {
  const base = path.join(tmp, `m${++n}`);
  const state = path.join(base, 'state');
  const sessions = path.join(base, 'sessions');
  const home = path.join(base, 'home');
  for (const d of [path.join(state, 'adhoc'), path.join(state, 'active'), sessions, path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true });
  const bare = path.join(base, 'remoto.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const repo = path.join(base, 'repo');
  spawnSync('git', ['clone', '-q', bare, repo]);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'uno');
  g(repo, 'push', '-q', 'origin', 'HEAD:main');
  g(repo, 'checkout', '-qb', 'wt/cerrada');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'trabajo');
  g(repo, 'push', '-q', 'origin', 'HEAD:main');
  g(repo, 'fetch', '-q', 'origin');
  fs.writeFileSync(path.join(state, 'adhoc', 'sid-cerrada.json'), JSON.stringify({ reason: 'lo de la cerrada', files: [path.join(repo, 'b.txt')], declaredAt: NOW, lastTouch: NOW }));
  return { base, state, sessions, home, repo };
}
const foto = (m, extra = {}) => buildWip({ home: m.home, stateDir: m.state, sessionsDir: m.sessions, now: NOW, ...extra });
const deLaCerrada = (w) => w.halfwayItems.find((h) => h.text === 'lo de la cerrada');

test('T-1905 Memoria_Huella_CambiaConLoMirado @ficha-T-1905 — la huella no depende del orden y cambia con los archivos o con la hora del último tocado', () => {
  const a = ES.signature(['/r/x', '/r/y'], 10);
  assert.strictEqual(a, ES.signature(['/r/y', '/r/x', '/r/x'], 10));
  assert.notStrictEqual(a, ES.signature(['/r/x'], 10));
  assert.notStrictEqual(a, ES.signature(['/r/x', '/r/y'], 11));
});

test('T-1905 Memoria_RecuerdaYOlvidaLoViejo @ficha-T-1905 — recuerda por sesión y huella, olvida pasados los 14 días, y un archivo roto no recuerda nada', () => {
  const sdir = path.join(tmp, `estado-${++n}`);
  const t0 = Date.parse(NOW);
  ES.remember(sdir, 'vieja', 'h1', t0 - ES.KEEP_MS - 1000);
  ES.remember(sdir, 'nueva', 'h2', t0);
  const memo = ES.read(sdir);
  assert.ok(ES.seen(memo, 'nueva', 'h2'));
  assert.ok(!ES.seen(memo, 'nueva', 'otra'), 'otra huella es otro trabajo');
  assert.ok(!ES.seen(memo, 'vieja', 'h1'), 'lo de hace más de 14 días se olvida');
  fs.writeFileSync(ES.fileOf(sdir), '{roto');
  assert.deepStrictEqual(ES.read(sdir), {});
});

// 🔴 Falla con: cada lectura de la oficina volvía a preguntarle a git por cada sesión cerrada, aunque ya hubiera visto
// entrar su trabajo (T-1905: 108 llamadas a git en una lectura de «Tu firma»).
test('T-1905 MedioCamino_LoQueYaEntro_NoVuelveAGit @ficha-T-1905 — la primera lectura lo ve entrar y lo recuerda; la siguiente no mira la carpeta', () => {
  const m = maquina();
  const primera = deLaCerrada(foto(m));
  assert.strictEqual(primera.entered, true, JSON.stringify(primera));
  assert.ok(Object.keys(ES.read(m.state)).includes('sid-cerrada'), 'no lo recordó');
  // la carpeta cambia después: si la lectura volviera a git, ya no diría que entró
  fs.writeFileSync(path.join(m.repo, 'suelto.txt'), 'x\n');
  const segunda = deLaCerrada(foto(m));
  assert.strictEqual(segunda.entered, true, 'volvió a mirar la carpeta con git');
  // sin lo recordado, la misma carpeta sí se mira (y ahora tiene algo sin guardar)
  fs.rmSync(ES.fileOf(m.state));
  assert.notStrictEqual(deLaCerrada(foto(m)).entered, true);
});

test('T-1905 MedioCamino_SesionRetomada_SeVuelveAMirar @ficha-T-1905 — si su lista de archivos cambia, lo recordado no vale', () => {
  const m = maquina();
  assert.strictEqual(deLaCerrada(foto(m)).entered, true);
  fs.writeFileSync(path.join(m.repo, 'suelto.txt'), 'x\n');
  const f = path.join(m.state, 'adhoc', 'sid-cerrada.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), files: [path.join(m.repo, 'b.txt'), path.join(m.repo, 'c.txt')] }));
  assert.notStrictEqual(deLaCerrada(foto(m)).entered, true, 'usó lo recordado de otra lista de archivos');
});

// 🔴 Falla con: la lectura de «Tu firma» de la coordinadora recorría con git las carpetas de todas las sesiones cerradas,
// y tardaba más cuantas más carpetas viejas había (T-1905).
test('T-1905 TuFirma_NoMiraLasCarpetasDeLasCerradas @ficha-T-1905 — con leftovers:false no pregunta a git ni escribe nada', () => {
  const m = maquina();
  const h = deLaCerrada(foto(m, { leftovers: false }));
  assert.ok(h, 'el trabajo de la cerrada tiene que seguir en la lista');
  for (const k of ['entered', 'left', 'folders', 'unknown']) assert.ok(!(k in h), `miró la carpeta (${k}): ${JSON.stringify(h)}`);
  assert.ok(!fs.existsSync(ES.fileOf(m.state)), 'escribió la memoria sin mirar nada');
});

test('T-1905 MedioCamino_TopeTotal @ficha-T-1905 — pasado el tope de todo «A medio camino», lo que falta sale como «no se pudo saber», sin preguntar', () => {
  const m = maquina();
  const h = deLaCerrada(foto(m, { halfwayBudgetMs: -1 }));
  assert.notStrictEqual(h.entered, true, JSON.stringify(h));
  assert.strictEqual(h.unknown, true, JSON.stringify(h));
});
