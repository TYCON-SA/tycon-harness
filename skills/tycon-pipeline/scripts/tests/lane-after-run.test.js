'use strict';
require('./lib/own-tmp.js');
/**
 * lane-after-run.test.js — la regla común de quién manda cuando la sesión tiene su corrida del pipeline abierta y un
 * camino corto firmado (T-1785, historia 10.36): manda el camino corto si se firmó después de que empezó la corrida y es
 * del mismo trabajo. La leen el freno de guardar, los revisores del carril, el pase del carril y las líneas de rastro
 * del commit. Antes cada pieza decidía por su cuenta: el freno pedía cerrar «Preparar el pull request» aunque la
 * persona hubiera pasado la tanda al modo ágil, y los revisores y el pase `--adhoc` se negaban con cualquier corrida.
 *
 * Laboratorio por prueba: la casa de prueba (lab-home.js), un repo con su origin desnudo local, el marcador de una
 * corrida en los revisores y el carril firmado como lo deja `marker.js adhoc set`.
 * stable-data: la hora de la corrida es fija y vieja; la del carril es la del momento (el portón la quiere vigente) o
 * una fecha fija posterior a la de hoy cuando la corrida tiene que ser más nueva que el carril.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));

const RUN_STARTED = '2026-01-10T10:00:00.000Z';
const AFTER_TODAY = '2099-01-01T00:00:00.000Z';
const BRANCH = 'story/la-prueba';

function lab(t) {
  const c = casaDePrueba('lane-after-run');
  t.after(c.limpiar);
  return { root: fs.realpathSync(c.repos), home: c.home, env: c.env, state: stateDir(c.home) };
}
const git = (dir, env, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true }).trim();
function repo(L, name) {
  const origin = path.join(L.root, `${name}-origen.git`);
  const dir = path.join(L.root, name);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: L.env, windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { env: L.env, windowsHide: true });
  git(dir, L.env, 'remote', 'add', 'origin', origin);
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  fs.writeFileSync(path.join(dir, 'specs', 'story-9.99.md'), '---\nstory_id: "9.99"\nstatus: in-progress\n---\n');
  git(dir, L.env, 'add', '-A');
  git(dir, L.env, 'commit', '-qm', 'base');
  git(dir, L.env, 'push', '-q', 'origin', 'main');
  git(dir, L.env, 'checkout', '-q', '-b', BRANCH);
  git(dir, L.env, 'push', '-q', '-u', 'origin', BRANCH);
  return dir;
}
/** El marcador de una corrida de `dir` en los revisores, con su carpeta de corrida. */
function openRun(L, sid, dir, extra = {}) {
  fs.mkdirSync(path.join(L.state, 'active'), { recursive: true });
  const marker = {
    storyId: '9.99', startedAt: RUN_STARTED, sessionId: sid, repoPath: dir, storyPath: path.join(dir, 'specs', 'story-9.99.md'),
    runDir: path.join(dir, '.tycon', 'runs', '9.99-20260110100000'), stepScheme: 2,
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'], stepsPending: ['reviewers', 'findings', 'prepare-commit'],
    lastTouch: new Date().toISOString(), ...extra,
  };
  fs.writeFileSync(path.join(L.state, 'active', `${sid}.json`), JSON.stringify(marker, null, 2));
  return marker;
}
/** El carril firmado de `dir`: la declaración con la hora de su firma y el renglón `adhoc-lane-signed` de esa hora. */
function signedLane(L, sid, dir, extra = {}) {
  const ts = new Date().toISOString();
  const file = path.join(dir, 'src', 'a.js');
  fs.mkdirSync(path.join(L.state, 'adhoc'), { recursive: true });
  const lane = { reason: 'la tanda pasa al modo ágil', maxFiles: 5, files: [], allowedFiles: [file], declaredAt: ts, lastTouch: ts, firmadaEn: ts, via: 'click',
    datos: 'sin-cambio', bases: { [dir]: { sha: git(dir, L.env, 'rev-parse', 'HEAD') } }, ...extra };
  fs.writeFileSync(path.join(L.state, 'adhoc', `${sid}.json`), JSON.stringify(lane));
  fs.appendFileSync(path.join(L.state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return io.adhocFirmado(L.state, sid, io.readAdhoc(L.state, sid));
}
const withoutRun = (L, sid) => fs.rmSync(path.join(L.state, 'active', `${sid}.json`), { force: true });

// ── la regla ────────────────────────────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: un carril de antes de la corrida, de otro repo, sólo del repo de su historia, de un rojo de CI, sin la
// firma de una persona o sin hora que la reemplaza; o uno firmado después, del mismo repo, que no la reemplaza.
test('@ficha-T-1785 @story-10.36 QuienManda_CarrilDespuesDeLaCorridaEnSuRepo_MandaElCarril', (t) => {
  const L = lab(t);
  const dir = repo(L, 'producto');
  const other = repo(L, 'vecino');
  const marker = openRun(L, 's-regla', dir);
  const lane = signedLane(L, 's-regla', dir);
  assert.ok(lane, 'el carril de la prueba tiene que leerse firmado');
  const r = io.quienManda(marker, lane);
  assert.strictEqual(r.manda, 'carril', JSON.stringify(r));
  assert.match(r.motivo, /después de la ejecución de 9\.99/);
  // la corrida más nueva que el carril: manda la corrida
  assert.strictEqual(io.quienManda({ ...marker, startedAt: AFTER_TODAY }, lane).manda, 'corrida');
  // un carril de otro repo no la reemplaza
  const foreign = signedLane(L, 's-otro', other);
  const r2 = io.quienManda(marker, foreign);
  assert.strictEqual(r2.manda, 'corrida', JSON.stringify(r2));
  assert.match(r2.motivo, /otro repo/);
  // un carril sólo en el repo de la historia no suelta el repo del código, que su lista no nombra
  assert.strictEqual(io.quienManda({ ...marker, repoPath: other }, lane).manda, 'corrida');
  // el arreglo de un rojo de CI se abre sin la firma de una persona: no la reemplaza
  const red = io.quienManda(marker, { ...lane, ciRojo: { pedido: 1 } });
  assert.strictEqual(red.manda, 'corrida', JSON.stringify(red));
  assert.match(red.motivo, /rojo de CI/);
  // abierto por delegación o por el aviso de una pestaña sin permisos: no lo firmó una persona
  for (const via of ['delegacion', 'avisado', 'propia', undefined]) {
    const r3 = io.quienManda(marker, { ...lane, via });
    assert.strictEqual(r3.manda, 'corrida', `${via}: ${JSON.stringify(r3)}`);
    assert.match(r3.motivo, /no lo firmó una persona/);
  }
  // sin hora legible, sin carril o sin corrida
  assert.strictEqual(io.quienManda({ ...marker, startedAt: 'nunca' }, lane).manda, 'corrida');
  assert.strictEqual(io.quienManda(marker, null).manda, 'corrida');
  assert.strictEqual(io.quienManda(null, lane).manda, 'carril');
  assert.strictEqual(io.quienManda(null, null).manda, null);
});

// ── el freno de guardar ─────────────────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: el pedido que sigue pidiendo «Preparar el pull request» con el carril firmado después de la corrida; uno
// de otro repo que la saltea; un pedido en un repo de la corrida que el carril no nombra que sale por el carril; o el
// cambio de camino que no queda en el registro.
test('@ficha-T-1785 @story-10.36 FrenoDeGuardar_CarrilDespuesDeLaCorrida_JuzgaComoElCarril', (t) => {
  const L = lab(t);
  const dir = repo(L, 'producto');
  const other = repo(L, 'vecino');
  const brake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
  const pr = (sid) => brake.decidir({ command: 'gh pr create --fill', cwd: dir, sid, home: L.home });
  const prepare = (r) => !!(r && r.texto && /Preparar el pull request/.test(r.texto));
  openRun(L, 's-freno', dir);
  assert.ok(prepare(pr('s-freno')), 'sin carril, la corrida pide su paso');
  // un carril de otro repo no cambia nada
  openRun(L, 's-ajeno', dir);
  signedLane(L, 's-ajeno', other);
  assert.ok(prepare(pr('s-ajeno')), JSON.stringify(pr('s-ajeno')));
  // el carril en el repo de la historia no suelta el pedido del repo del código
  openRun(L, 's-historia', dir, { storyPath: path.join(other, 'specs', 'story-9.99.md') });
  signedLane(L, 's-historia', other);
  assert.ok(prepare(pr('s-historia')), JSON.stringify(pr('s-historia')));
  // el carril en el repo del código no suelta el pedido del repo de la historia, que no nombra
  openRun(L, 's-codigo', dir, { storyPath: path.join(other, 'specs', 'story-9.99.md') });
  signedLane(L, 's-codigo', dir);
  const inStory = brake.decidir({ command: 'gh pr create --fill', cwd: other, sid: 's-codigo', home: L.home });
  assert.ok(prepare(inStory), JSON.stringify(inStory));
  // firmado después y del mismo repo: el pedido se juzga como sin la corrida
  signedLane(L, 's-freno', dir);
  const withRun = pr('s-freno');
  assert.ok(!prepare(withRun), JSON.stringify(withRun));
  assert.match(fs.readFileSync(path.join(L.state, 'gates.log'), 'utf8'), /después de la ejecución de 9\.99 y en su mismo repo: guardar se juzga por el carril/);
  withoutRun(L, 's-freno');
  assert.deepStrictEqual(withRun, pr('s-freno'));
});

// ── las líneas de rastro del commit ─────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: el commit del carril que lleva las líneas de la corrida (y el freno del commit las exige), o un carril de
// otro repo que le saca las suyas.
test('@ficha-T-1785 @story-10.36 RastroDelCommit_CarrilDespuesDeLaCorrida_LlevaLasDelCarril', (t) => {
  const L = lab(t);
  const dir = repo(L, 'producto');
  const other = repo(L, 'vecino');
  const trailers = require(path.join(SCRIPTS, 'lib', 'commit-trailers.js'));
  const of = (sid) => trailers.expectedFor({ repo: dir, sessionId: sid, env: {}, stateDir: L.state });
  openRun(L, 's-rastro', dir);
  assert.strictEqual(of('s-rastro').source, 'run');
  openRun(L, 's-vecino', dir);
  signedLane(L, 's-vecino', other);
  assert.strictEqual(of('s-vecino').source, 'run');
  signedLane(L, 's-rastro', dir);
  const r = of('s-rastro');
  assert.strictEqual(r.source, trailers.FAST_PATH, JSON.stringify(r));
  assert.ok(!r.trailers.some(([k]) => k === trailers.KEYS.story), JSON.stringify(r.trailers));
});

// ── los revisores y el pase del carril ──────────────────────────────────────────────────────────────────────────────
function run(L, sid, script, args) {
  return spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args],
    { encoding: 'utf8', env: { ...L.env, CLAUDE_CODE_SESSION_ID: sid }, timeout: 60000, windowsHide: true });
}
// 🔴 Falla con: `check-count --adhoc` o `mark-adversarial-result --adhoc` que se niegan por la corrida con el carril
// firmado después (el carril quedaba trabado), o que la saltean con un carril de antes.
test('@ficha-T-1785 @story-10.36 RevisoresYPaseDelCarril_CarrilDespuesDeLaCorrida_NoSeNieganPorLaCorrida', (t) => {
  const L = lab(t);
  const dir = repo(L, 'producto');
  openRun(L, 's-rev', dir);
  signedLane(L, 's-rev', dir);
  const count = run(L, 's-rev', 'pipeline.js', ['check-count', '--adhoc']);
  assert.doesNotMatch(count.stderr, /manda la (corrida|ejecución)/, count.stderr);
  assert.match(count.stderr, /todavía no pidió sus revisores/, count.stderr);
  const result = run(L, 's-rev', 'marker.js', ['mark-adversarial-result', '0', '--adhoc']);
  assert.doesNotMatch(result.stderr, /manda la (corrida|ejecución)/, result.stderr);
  assert.match(result.stderr, /--result/, result.stderr);
  // la corrida más nueva que el carril: manda la corrida, y lo dice
  openRun(L, 's-rev', dir, { startedAt: AFTER_TODAY });
  const old = run(L, 's-rev', 'pipeline.js', ['check-count', '--adhoc']);
  assert.match(old.stderr, /manda la ejecución \(el camino corto se firmó antes de la ejecución de 9\.99\)/, old.stderr);
});

// 🔴 Falla con: el pase lanzado en el carril que se junta como el de la corrida (sin hora ni huella) cuando el carril la
// reemplaza.
test('@ficha-T-1785 @story-10.36 LanzamientoDelPase_CarrilDespuesDeLaCorrida_EsElDelCarril', (t) => {
  const L = lab(t);
  const dir = repo(L, 'producto');
  const verdict = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'));
  openRun(L, 's-pase', dir);
  signedLane(L, 's-pase', dir, { paseLanzado: { huella: 'a'.repeat(64), at: new Date().toISOString() } });
  assert.strictEqual(verdict.lanzamientoDelPase({ stateDir: L.state, sessionId: 's-pase' }).de, 'camino-corto');
  openRun(L, 's-pase', dir, { startedAt: AFTER_TODAY });
  assert.strictEqual(verdict.lanzamientoDelPase({ stateDir: L.state, sessionId: 's-pase' }).de, 'corrida');
});
