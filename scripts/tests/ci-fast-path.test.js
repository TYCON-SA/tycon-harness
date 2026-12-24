'use strict';

/**
 * ci-fast-path.test.js — cuándo una parte de la CI de un pedido hereda el verde de la ejecución de la punta anterior
 * (integrations/github/scripts/ci-fast-path.js).
 *
 * Lo que fija: hereda SÓLO un pedido de una rama de este repo, en `synchronize`, cuyo único cambio desde la punta
 * anterior es una constancia nueva, y sólo del verde de la ejecución de ESA punta, de ESE pedido, terminada y reciente,
 * con todo lo heredable en verde. Un fork, otro archivo, dos archivos, una constancia cambiada o rara, un empuje
 * forzado, un merge, otra ejecución, una cancelada, vieja o roja, una parte que lee las constancias, y cualquier
 * lectura que falla: corre entera.
 *
 * Repo de juguete con git de verdad. La API es falsa, con la forma de respuestas reales guardadas en
 * scripts/tests/fixtures/ci-fast-path/ (una ejecución de un pedido y sus trabajos): cada caso cambia sólo lo que prueba.
 * Sin red.
 *
 * Correr: node --test scripts/tests/ci-fast-path.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'integrations', 'github', 'scripts', 'ci-fast-path.js');
const fp = require(SCRIPT);
const FIX = path.join(__dirname, 'fixtures', 'ci-fast-path');
const RUNS_REAL = JSON.parse(fs.readFileSync(path.join(FIX, 'runs-real.json'), 'utf8'));
const JOBS_REAL = JSON.parse(fs.readFileSync(path.join(FIX, 'jobs-real.json'), 'utf8'));

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-fast-path-'));
test.after(() => { fs.rmSync(SCRATCH, { recursive: true, force: true }); });
const EMPTY_HOME = path.join(SCRATCH, 'home');
fs.mkdirSync(EMPTY_HOME);
const EMPTY_CONFIG = path.join(SCRATCH, 'gitconfig-vacio');
fs.writeFileSync(EMPTY_CONFIG, '[init]\n\tdefaultBranch = main\n');
const ENV = (() => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_|GITHUB_|GH_)/.test(k)) env[k] = v;
  return Object.assign(env, { HOME: EMPTY_HOME, USERPROFILE: EMPTY_HOME, GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid',
    GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' });
})();
// la biblioteca llama a git con el entorno del proceso: estas pruebas no dependen de la configuración de la máquina
for (const k of ['HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) process.env[k] = ENV[k];
// sin el mantenimiento automático de git (no deja procesos sueltos) y con fechas fijas (commits reproducibles)
const git = (dir, args, input = '') => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { encoding: 'utf8', env: ENV, input, stdio: 'pipe' }).trim();

const REPO = 'acme/arnes';
const HEX = (c) => c.repeat(64);
const CONSTANCIA = `.github/control-changes/${HEX('a')}.json`;
const JOB = 'Node 24 · suites-1-of-5';

let n = 0;
/** Un repo con una punta anterior; `cambio(dir)` arma la nueva. Devuelve { dir, before, after }. */
function repo(cambio) {
  const dir = path.join(SCRATCH, `r${++n}`);
  fs.mkdirSync(dir);
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, 'a.js'), 'module.exports = 1;\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'base']);
  const before = git(dir, ['rev-parse', 'HEAD']);
  cambio(dir, before);
  return { dir, before, after: git(dir, ['rev-parse', 'HEAD']) };
}
const escribir = (dir, rel, texto) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), texto);
};
const commit = (dir, msg = 'cambio') => { git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', msg]); };
/**
 * Un commit con un archivo de ese nombre, sin escribirlo en el disco: Windows no acepta `:` ni un salto de línea en un
 * nombre, y el guion lo lee de los commits. El árbol se arma con `mktree` y no con el índice: el git de Windows rechaza en
 * el índice un nombre que empieza como una unidad (`::…`).
 */
const commitSinDisco = (dir, nombre) => {
  const entradas = `${git(dir, ['ls-tree', '-z', 'HEAD'])}100644 blob ${git(dir, ['rev-parse', 'HEAD:a.js'])}\t${nombre}\0`;
  const arbol = git(dir, ['mktree', '-z'], entradas);
  git(dir, ['update-ref', 'HEAD', git(dir, ['commit-tree', arbol, '-p', 'HEAD', '-m', 'cambio'])]);
};
const CUERPO = `{"hash":"${HEX('a')}","rules":[]}\n`;
const soloConstancia = (dir) => { escribir(dir, CONSTANCIA, CUERPO); commit(dir, 'chore: constancia'); };
// la rama del pedido: la de la ejecución real que dejamos en los datos
const RAMA = RUNS_REAL.workflow_runs[0].head_branch;

const evento = (r, extra = {}) => ({
  action: 'synchronize', before: r.before, after: r.after,
  pull_request: { number: 77, base: { ref: 'main' }, head: { ref: RAMA, repo: { full_name: REPO } } },
  ...extra,
});

/** La API falsa: la forma real, con la ejecución apuntada a la punta anterior y el título del pedido. */
function apiFalsa(r, { runs, jobs, ahora = Date.parse('2026-12-09T18:00:00Z'), falla } = {}) {
  const run0 = Object.assign({}, RUNS_REAL.workflow_runs[0], {
    head_sha: r.before, display_title: `fix: algo ${fp.tituloDelPedido(77, 'main')}`, created_at: new Date(ahora - 3600 * 1000).toISOString(),
    head_repository: { full_name: REPO },
  });
  const listaRuns = runs ? runs(run0) : [run0];
  const listaJobs = jobs ? jobs(JOBS_REAL.jobs.map((j) => Object.assign({}, j))) : JOBS_REAL.jobs.map((j) => Object.assign({}, j));
  const llamadas = [];
  const api = async (ruta) => {
    llamadas.push(ruta);
    if (falla && falla(ruta)) throw new Error('la API contestó 502');
    if (ruta.includes('/actions/workflows/ci.yml/runs?')) return { total_count: listaRuns.length, workflow_runs: listaRuns };
    const m = /\/actions\/runs\/(\d+)\/jobs\?filter=latest/.exec(ruta);
    if (m) return { total_count: listaJobs.length, jobs: listaJobs };
    throw new Error(`ruta inesperada: ${ruta}`);
  };
  return { api, llamadas, ahora };
}

const decidir = (r, { job = JOB, ev, ...api } = {}) => {
  const a = apiFalsa(r, api);
  return fp.decidir({ eventName: 'pull_request', event: ev || evento(r), repository: REPO, job, root: r.dir, api: a.api, ahora: a.ahora });
};

// las partes que leen las constancias (ENTERAS) y la ejecución real entera en verde: lo que corrió salió bien y lo que un
// pedido no corre quedó salteado
const ENTERAS_JOBS = ['Node 24 · checks', 'Node 24 · controls-bench-base'];
const runVerde = (run0) => [Object.assign(run0, { conclusion: 'success' })];
const jobsVerdes = (js) => js.map((j) => (j.conclusion === 'skipped' ? j : Object.assign(j, { conclusion: 'success' })));

// ── hereda ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 sólo una constancia nueva, ejecución de esa punta con lo heredable en verde y checks rojo: hereda', async () => {
  const r = repo(soloConstancia);
  const d = await decidir(r);
  assert.strictEqual(d.hereda, RUNS_REAL.workflow_runs[0].id, JSON.stringify(d));
});

test('T2 cada parte heredable hereda; checks y controls-bench-base, con checks rojo, no; los demás trabajos corren siempre', async () => {
  const r = repo(soloConstancia);
  for (const job of ['Node 24 · suites-5-of-5', 'Node 24 · controls-bench']) {
    assert.ok((await decidir(r, { job })).hereda, job);
  }
  for (const job of ENTERAS_JOBS) {
    const d = await decidir(r, { job });
    assert.ok(!d.hereda && /no salió entera en verde/.test(d.porque), `${job}: ${JSON.stringify(d)}`);
  }
  for (const job of ['Node 22 · installer-floor', 'public-ci', 'coverage-xml']) {
    const d = await decidir(r, { job });
    assert.ok(!d.hereda && /corre siempre/.test(d.porque), `${job}: ${JSON.stringify(d)}`);
  }
});

// ── las partes que leen las constancias (ENTERAS): sólo con la punta anterior entera en verde ─────────────────────────

test('T17 checks y controls-bench-base heredan si la punta anterior salió entera en verde', async () => {
  const r = repo(soloConstancia);
  for (const job of ENTERAS_JOBS) {
    const d = await decidir(r, { job, runs: runVerde, jobs: jobsVerdes });
    assert.strictEqual(d.hereda, RUNS_REAL.workflow_runs[0].id, `${job}: ${JSON.stringify(d)}`);
  }
});

test('T18 la punta anterior con un rojo: checks y controls-bench-base corren enteros, y las suites siguen heredando como antes', async () => {
  const r = repo(soloConstancia);
  const unRojo = (nombre, conclusion) => (js) => jobsVerdes(js).map((j) => (j.name === nombre ? Object.assign(j, { conclusion }) : j));
  for (const job of ENTERAS_JOBS) {
    for (const [nombre, conclusion] of [['public-ci', 'failure'], ['Node 24 · checks', 'failure'], ['Node 24 · suites-2-of-5', 'cancelled']]) {
      const d = await decidir(r, { job, runs: runVerde, jobs: unRojo(nombre, conclusion) });
      assert.ok(!d.hereda, `${job} con ${nombre} ${conclusion}: ${JSON.stringify(d)}`);
      assert.match(d.porque, new RegExp(`no salió verde: .*${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), job);
    }
    const d = await decidir(r, { job, jobs: jobsVerdes });
    assert.match(d.porque, /no salió entera en verde \(failure\)/, `${job}: la conclusión de la ejecución manda aunque los trabajos se vean verdes`);
  }
  assert.ok((await decidir(r, { runs: runVerde, jobs: unRojo('public-ci', 'failure') })).hereda, 'una suite hereda aunque public-ci saliera rojo');
});

test('T19 la punta anterior con un trabajo sin terminar: checks y controls-bench-base corren enteros', async () => {
  const r = repo(soloConstancia);
  const sinTerminar = (js) => jobsVerdes(js).map((j) => (j.name === 'public-ci' ? Object.assign(j, { status: 'in_progress', conclusion: null }) : j));
  for (const job of ENTERAS_JOBS) {
    const d = await decidir(r, { job, runs: runVerde, jobs: sinTerminar });
    assert.ok(!d.hereda && /no salió verde: public-ci/.test(d.porque), `${job}: ${JSON.stringify(d)}`);
    const enCurso = await decidir(r, { job, runs: (run0) => [Object.assign(run0, { status: 'in_progress', conclusion: null })], jobs: jobsVerdes });
    assert.ok(!enCurso.hereda && /no terminó/.test(enCurso.porque), `${job}: ${JSON.stringify(enCurso)}`);
    // la parte misma salteada en la punta anterior (con todo lo demás verde): no midió nada, corre entera
    const salteada = (js) => jobsVerdes(js).map((j) => (j.name === job ? Object.assign(j, { conclusion: 'skipped' }) : j));
    const s = await decidir(r, { job, runs: runVerde, jobs: salteada });
    assert.ok(!s.hereda && new RegExp(`«${job}» no salió verde \\(skipped\\)`).test(s.porque), `${job}: ${JSON.stringify(s)}`);
  }
});

test('T20 un archivo más además de la constancia: checks y controls-bench-base corren enteros', async () => {
  const r = repo((dir) => { escribir(dir, CONSTANCIA, CUERPO); escribir(dir, 'a.js', 'module.exports = 2;\n'); commit(dir); });
  for (const job of ENTERAS_JOBS) {
    const d = await decidir(r, { job, runs: runVerde, jobs: jobsVerdes });
    assert.ok(!d.hereda && /cambia 2 archivo/.test(d.porque), `${job}: ${JSON.stringify(d)}`);
  }
});

test('T3 un escenario de Windows en cada pedido hereda si estaba verde; con checks rojo (el caso real de la firma) quedó salteado entero y corre', async () => {
  const r = repo(soloConstancia);
  const job = 'Windows en cada pedido · install-pwsh';
  const conWindows = (js) => js.concat([{ id: 1, name: job, status: 'completed', conclusion: 'success' }]);
  assert.ok((await decidir(r, { job, jobs: conWindows })).hereda);
  const d = await decidir(r, { job, jobs: (js) => js });
  assert.match(d.porque, /no tiene un único trabajo/);
});

test('T3b la calidad del pedido (T-862) hereda si estaba verde, también con checks rojo por la firma; en rojo, nadie hereda', async () => {
  const r = repo(soloConstancia);
  const job = 'Calidad del pedido';
  const con = (conclusion) => (js) => js.concat([{ id: 1, name: job, status: 'completed', conclusion }])
    .map((j) => (/checks$/.test(j.name) ? Object.assign(j, { conclusion: 'failure' }) : j));
  assert.ok((await decidir(r, { job, jobs: con('success') })).hereda);
  assert.match((await decidir(r, { job, jobs: con('failure') })).porque, /no salió verde: Calidad del pedido/);
  assert.match((await decidir(r, { jobs: con('failure') })).porque, /no salió verde: Calidad del pedido/);
});

test('T3c la calidad como paso de public-ci (T-2091): hereda si el paso salió verde, también con checks rojo; rojo o salteado, nadie hereda @ficha-T-2091', async () => {
  // 🔴 mutación: mirar sólo los trabajos (partesDe sin los pasos): «no tiene un único trabajo Calidad del pedido» y el
  // commit de la constancia vuelve a esperar el análisis entero; o heredar con el paso salteado
  const r = repo(soloConstancia);
  const job = 'Calidad del pedido';
  const con = (conclusion, status = 'completed') => (js) => js
    .filter((j) => j.name !== 'public-ci')
    .map((j) => (/checks$/.test(j.name) ? Object.assign(j, { conclusion: 'failure' }) : j))
    .concat([{ id: 2, name: 'public-ci', status: 'completed', conclusion: 'failure', steps: [
      { name: 'El verde de la punta anterior, si este commit sólo suma una constancia', status: 'completed', conclusion: 'skipped' },
      { name: job, status, conclusion },
      { name: 'Todos los jobs terminaron bien', status: 'completed', conclusion: 'skipped' },
    ] }]);
  assert.ok((await decidir(r, { job, jobs: con('success') })).hereda, 'el paso verde se hereda');
  assert.ok((await decidir(r, { jobs: con('success') })).hereda, 'las suites heredan con el paso verde');
  assert.match((await decidir(r, { job, jobs: con('failure') })).porque, /no salió verde: Calidad del pedido/);
  assert.match((await decidir(r, { jobs: con('failure') })).porque, /no salió verde: Calidad del pedido/, 'con la calidad roja, las suites tampoco');
  assert.match((await decidir(r, { job, jobs: con('skipped') })).porque, /no salió verde: Calidad del pedido/, 'salteada no se hereda');
  assert.match((await decidir(r, { job, jobs: con(null, 'in_progress') })).porque, /no salió verde: Calidad del pedido/);
  // un paso con otro nombre no es una parte: public-ci sigue corriendo siempre
  assert.match((await decidir(r, { job: 'public-ci', jobs: con('success') })).porque, /corre siempre/);
  // dos partes con el mismo nombre (el trabajo y el paso) no son «una sola»: corre entera
  const doble = (js) => con('success')(js).concat([{ id: 3, name: job, status: 'completed', conclusion: 'success' }]);
  assert.match((await decidir(r, { job, jobs: doble })).porque, /no tiene un único trabajo/);
});

test('T4 vale la última ejecución de la punta anterior (un borrador que pasó a listo deja dos)', async () => {
  const r = repo(soloConstancia);
  const runs = (run0) => [Object.assign({}, run0, { id: 1, run_number: 1, conclusion: 'cancelled' }), Object.assign({}, run0, { id: 2, run_number: 2 })];
  assert.strictEqual((await decidir(r, { runs })).hereda, 2);
  const alReves = (run0) => [Object.assign({}, run0, { id: 2, run_number: 2, conclusion: 'cancelled' }), Object.assign({}, run0, { id: 1, run_number: 1 })];
  assert.match((await decidir(r, { runs: alReves })).porque, /cancelada/);
});

// ── el evento ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T5 un fork nunca hereda, aunque todo lo demás cumpla', async () => {
  const r = repo(soloConstancia);
  const ev = evento(r, { pull_request: { number: 77, base: { ref: 'main' }, head: { repo: { full_name: 'otro/arnes' } } } });
  const a = apiFalsa(r);
  const d = await fp.decidir({ eventName: 'pull_request', event: ev, repository: REPO, job: JOB, root: r.dir, api: a.api, ahora: a.ahora });
  assert.match(d.porque, /fork/);
  assert.strictEqual(a.llamadas.length, 0, 'un fork no llega a la API');
  const sinRepo = evento(r, { pull_request: { number: 77, base: { ref: 'main' }, head: {} } });
  assert.match((await decidir(r, { ev: sinRepo })).porque, /fork/);
});

test('T6 otros eventos y acciones corren enteros', async () => {
  const r = repo(soloConstancia);
  for (const action of ['opened', 'reopened', 'ready_for_review']) {
    assert.match((await decidir(r, { ev: evento(r, { action }) })).porque, /no synchronize/, action);
  }
  for (const eventName of ['merge_group', 'push', undefined]) {
    const a = apiFalsa(r);
    const d = await fp.decidir({ eventName, event: evento(r), repository: REPO, job: JOB, root: r.dir, api: a.api, ahora: a.ahora });
    assert.match(d.porque, /no un pedido/, String(eventName));
  }
  assert.match((await decidir(r, { ev: evento(r, { before: 'x' }) })).porque, /punta anterior/);
});

// ── el cambio ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T7 otro archivo, dos archivos o una constancia cambiada o borrada: corre entera', async () => {
  const otro = repo((d) => { escribir(d, 'a.js', 'module.exports = 2;\n'); commit(d); });
  assert.match((await decidir(otro)).porque, /no es nuevo/);
  const nuevo = repo((d) => { escribir(d, 'b.js', 'x\n'); commit(d); });
  assert.match((await decidir(nuevo)).porque, /no es una constancia/);
  const dos = repo((d) => { escribir(d, CONSTANCIA, '{}\n'); escribir(d, 'b.js', 'x\n'); commit(d); });
  assert.match((await decidir(dos)).porque, /2 archivo/);
  const dosConstancias = repo((d) => { escribir(d, CONSTANCIA, '{}\n'); escribir(d, `.github/control-changes/${HEX('b')}.json`, '{}\n'); commit(d); });
  assert.match((await decidir(dosConstancias)).porque, /2 archivo/);
  const cambiada = repo((d, before) => {
    escribir(d, CONSTANCIA, '{}\n'); commit(d);
    // la punta anterior es la que ya tenía la constancia: el cambio la modifica
    git(d, ['tag', 'anterior']);
    escribir(d, CONSTANCIA, '{"otra":1}\n'); commit(d);
  });
  cambiada.before = git(cambiada.dir, ['rev-parse', 'anterior']);
  assert.match((await decidir(cambiada)).porque, /no es nuevo \(M\)/);
  const borrada = repo((d) => { escribir(d, CONSTANCIA, '{}\n'); commit(d); git(d, ['tag', 'anterior']); git(d, ['rm', '-q', CONSTANCIA]); commit(d); });
  borrada.before = git(borrada.dir, ['rev-parse', 'anterior']);
  assert.match((await decidir(borrada)).porque, /no es nuevo \(D\)/);
});

test('T8 una constancia rara (otro nombre, subcarpeta, enlace, ejecutable, \\r\\n, JSON roto, enorme, vacía): corre entera', async () => {
  const casos = [
    [(d) => { escribir(d, '.github/control-changes/x.json', '{}\n'); commit(d); }, /no es una constancia/],
    [(d) => { escribir(d, `.github/control-changes/sub/${HEX('a')}.json`, '{}\n'); commit(d); }, /no es una constancia/],
    [(d) => { escribir(d, `.github/control-changes/${HEX('a')}.sh`, 'echo\n'); commit(d); }, /no es una constancia/],
    [(d) => { escribir(d, `.github/control-changes/${HEX('A')}.json`, '{}\n'); commit(d); }, /no es una constancia/],
    [(d) => { fs.mkdirSync(path.join(d, '.github/control-changes'), { recursive: true }); fs.symlinkSync('../../a.js', path.join(d, CONSTANCIA)); commit(d); }, /modo 100644/],
    // el bit de ejecución también en el índice: en Windows git no lo lee del disco (core.filemode=false)
    [(d) => { escribir(d, CONSTANCIA, '{}\n'); fs.chmodSync(path.join(d, CONSTANCIA), 0o755); git(d, ['add', '-A']); git(d, ['update-index', '--cacheinfo', `100755,${git(d, ['rev-parse', `:${CONSTANCIA}`])},${CONSTANCIA}`]); commit(d); }, /modo 100644/],
    [(d) => { escribir(d, CONSTANCIA, '{}\r\n'); commit(d); }, /retornos de carro/],
    [(d) => { escribir(d, CONSTANCIA, '{ roto\n'); commit(d); }, /JSON/],
    [(d) => { escribir(d, CONSTANCIA, `{"x":"${'y'.repeat(fp.MAX_BYTES)}"}\n`); commit(d); }, /bytes/],
    [(d) => { escribir(d, CONSTANCIA, ''); commit(d); }, /bytes/],
    [(d) => { escribir(d, CONSTANCIA, '[1]\n'); commit(d); }, /objeto con el hash/],
    [(d) => { escribir(d, CONSTANCIA, `{"hash":"${HEX('b')}"}\n`); commit(d); }, /objeto con el hash/],
    [(d) => { escribir(d, CONSTANCIA, '{"hash":"x"}\n'); commit(d); }, /objeto con el hash/],
  ];
  for (const [armar, esperado] of casos) {
    const r = repo(armar);
    const d = await decidir(r);
    assert.ok(!d.hereda && esperado.test(d.porque), `${esperado}: ${JSON.stringify(d)}`);
  }
});

test('T9 un empuje forzado (la punta anterior no es ancestro) o un merge en el tramo: corre entera', async () => {
  const forzado = repo((d, before) => { git(d, ['checkout', '-q', '--orphan', 'otra']); escribir(d, CONSTANCIA, '{}\n'); commit(d); });
  assert.match((await decidir(forzado)).porque, /no es ancestro/);
  const conMerge = repo((d, before) => {
    git(d, ['checkout', '-q', '-b', 'lado']);
    escribir(d, CONSTANCIA, '{}\n'); commit(d);
    git(d, ['checkout', '-q', 'main']);
    git(d, ['merge', '-q', '--no-ff', '-m', 'merge', 'lado']);
  });
  assert.match((await decidir(conMerge)).porque, /merge/);
  const ausente = repo(soloConstancia);
  const ev = evento(ausente, { before: 'b'.repeat(40) });
  assert.match((await decidir(ausente, { ev })).porque, /no es ancestro/);
});

// ── la ejecución anterior ────────────────────────────────────────────────────────────────────────────────────────────

test('T10 sin ejecución de ESA punta y de ESTE pedido: corre entera', async () => {
  const r = repo(soloConstancia);
  assert.match((await decidir(r, { runs: () => [] })).porque, /no hay una ejecución/);
  const otroSha = (run0) => [Object.assign({}, run0, { head_sha: 'c'.repeat(40) })];
  assert.match((await decidir(r, { runs: otroSha })).porque, /no hay una ejecución/);
  const otroPedido = (run0) => [Object.assign({}, run0, { display_title: `fix: algo ${fp.tituloDelPedido(78, 'main')}` })];
  assert.match((await decidir(r, { runs: otroPedido })).porque, /no hay una ejecución/);
  const otraBase = (run0) => [Object.assign({}, run0, { display_title: `fix: algo ${fp.tituloDelPedido(77, 'release')}` })];
  assert.match((await decidir(r, { runs: otraBase })).porque, /no hay una ejecución/);
  const sinTitulo = (run0) => [Object.assign({}, run0, { display_title: RUNS_REAL.workflow_runs[0].display_title })];
  assert.match((await decidir(r, { runs: sinTitulo })).porque, /no hay una ejecución/);
  const otroEvento = (run0) => [Object.assign({}, run0, { event: 'merge_group' })];
  assert.match((await decidir(r, { runs: otroEvento })).porque, /no hay una ejecución/);
  // el título lo escribe el ci.yml de cada pedido: otro pedido de otra rama, o desde un fork, puede copiarlo
  const otraRama = (run0) => [Object.assign({}, run0, { head_branch: 'wt/otra' })];
  assert.match((await decidir(r, { runs: otraRama })).porque, /no hay una ejecución/);
  const deUnFork = (run0) => [Object.assign({}, run0, { head_repository: { full_name: 'alguien/arnes' } })];
  assert.match((await decidir(r, { runs: deUnFork })).porque, /no hay una ejecución/);
  const sinRepo = (run0) => [Object.assign({}, run0, { head_repository: null })];
  assert.match((await decidir(r, { runs: sinRepo })).porque, /no hay una ejecución/);
  // la más nueva de otra rama no le gana a la de este pedido
  const dos = (run0) => [run0, Object.assign({}, run0, { id: 9, run_number: run0.run_number + 1, head_branch: 'wt/otra' })];
  assert.strictEqual((await decidir(r, { runs: dos })).hereda, RUNS_REAL.workflow_runs[0].id);
  const sinRama = evento(r);
  sinRama.pull_request = Object.assign({}, sinRama.pull_request, { head: { repo: { full_name: REPO } } });
  assert.match((await decidir(r, { ev: sinRama })).porque, /rama del pedido/);
});

test('T11 ejecución en curso, cancelada, vieja o con fecha ilegible: corre entera', async () => {
  const r = repo(soloConstancia);
  assert.match((await decidir(r, { runs: (x) => [Object.assign({}, x, { status: 'in_progress', conclusion: null })] })).porque, /no terminó/);
  assert.match((await decidir(r, { runs: (x) => [Object.assign({}, x, { conclusion: 'cancelled' })] })).porque, /cancelada/);
  const ahora = Date.parse('2026-12-09T18:00:00Z');
  const vieja = (x) => [Object.assign({}, x, { created_at: new Date(ahora - (fp.MAX_AGE_H * 3600 + 60) * 1000).toISOString() })];
  assert.match((await decidir(r, { runs: vieja, ahora })).porque, /más de 24 h/);
  assert.match((await decidir(r, { runs: (x) => [Object.assign({}, x, { created_at: 'ayer' })] })).porque, /fecha/);
});

test('T12 algo heredable rojo, en curso o salteado en la ejecución anterior: corre entera', async () => {
  const r = repo(soloConstancia);
  for (const [nombre, cambio] of [['Node 24 · suites-3-of-5', { conclusion: 'failure' }], ['Node 24 · controls-bench', { conclusion: 'cancelled' }],
    ['Node 24 · suites-2-of-5', { status: 'in_progress', conclusion: null }], [JOB, { conclusion: 'skipped' }]]) {
    const jobs = (js) => js.map((j) => (j.name === nombre ? Object.assign(j, cambio) : j));
    assert.match((await decidir(r, { jobs })).porque, new RegExp(`no salió verde: .*${nombre.replace(/[·]/g, '.')}`), nombre);
  }
  // lo que no es heredable no cuenta: checks rojo (la firma) y controls-bench-base rojo no impiden heredar
  const firma = (js) => js.map((j) => (/checks$|controls-bench-base$/.test(j.name) ? Object.assign(j, { conclusion: 'failure' }) : j));
  assert.ok((await decidir(r, { jobs: firma })).hereda);
});

test('T13 una lectura que falla nunca es verde: la API cae, contesta otra forma o trae los trabajos a medias', async () => {
  const r = repo(soloConstancia);
  assert.match((await decidir(r, { falla: (ruta) => ruta.includes('/runs?') })).porque, /no pude leer la ejecución anterior/);
  assert.match((await decidir(r, { falla: (ruta) => ruta.includes('/jobs') })).porque, /no pude leer la ejecución anterior/);
  const mitad = (js) => { const l = js.slice(0, 3); l.total = 13; return l; };
  const a = apiFalsa(r, { jobs: mitad });
  const api = async (ruta) => { const x = await a.api(ruta); if (x.jobs) x.total_count = 13; return x; };
  const d = await fp.decidir({ eventName: 'pull_request', event: evento(r), repository: REPO, job: JOB, root: r.dir, api, ahora: a.ahora });
  assert.match(d.porque, /no pude leer todos los trabajos/);
  const raro = async () => ({ mensaje: 'otra forma' });
  const d2 = await fp.decidir({ eventName: 'pull_request', event: evento(r), repository: REPO, job: JOB, root: r.dir, api: raro, ahora: a.ahora });
  assert.match(d2.porque, /no pude leer las ejecuciones/);
  const d3 = await fp.decidir({ eventName: 'pull_request', event: evento(r), repository: REPO, job: JOB, root: path.join(SCRATCH, 'no-existe'), api: a.api, ahora: a.ahora });
  assert.ok(!d3.hereda && /no es ancestro|no pude leer el cambio/.test(d3.porque), JSON.stringify(d3));
});

// ── el guion entero, como lo llama el workflow ───────────────────────────────────────────────────────────────────────

test('T14 por línea de comandos: sin token, sin evento o sin el nombre del trabajo corre entera con salida distinta de 0', () => {
  const r = repo(soloConstancia);
  const evPath = path.join(SCRATCH, 'evento.json');
  fs.writeFileSync(evPath, JSON.stringify(evento(r)));
  const correr = (args, env) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: Object.assign({}, ENV, env) });
  const base = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: evPath, GITHUB_REPOSITORY: REPO, GITHUB_API_URL: 'http://127.0.0.1:9' };
  let x = correr(['--job', JOB, '--root', r.dir], base);
  assert.strictEqual(x.status, 1, x.stdout + x.stderr);
  assert.match(x.stdout, /^corre entera: .*token/);
  x = correr(['--job', JOB, '--root', r.dir], Object.assign({}, base, { GH_TOKEN: 't', GITHUB_EVENT_PATH: path.join(SCRATCH, 'nada.json') }));
  assert.strictEqual(x.status, 1);
  assert.match(x.stdout, /no pude leer el evento/);
  x = correr(['--root', r.dir], Object.assign({}, base, { GH_TOKEN: 't' }));
  assert.strictEqual(x.status, 2);
  x = correr(['--job', JOB, '--root', r.dir], Object.assign({}, base, { GH_TOKEN: 't', GITHUB_API_URL: '' }));
  assert.strictEqual(x.status, 1);
  assert.match(x.stdout, /falta la dirección de la API/);
  // el nombre por la variable, como lo pasa el workflow: llega a la API (que acá no contesta)
  x = correr(['--root', r.dir], Object.assign({}, base, { GH_TOKEN: 't', TYCON_CI_JOB: JOB, GITHUB_API_URL: 'http://127.0.0.1:9' }));
  assert.strictEqual(x.status, 1, x.stdout + x.stderr);
  assert.match(x.stdout, /no pude leer la ejecución anterior/);
  // una API que no contesta (puerto cerrado) es «corre entera», nunca «hereda»
  x = correr(['--job', JOB, '--root', r.dir], Object.assign({}, base, { GH_TOKEN: 't', GITHUB_API_URL: 'http://127.0.0.1:9' }));
  assert.strictEqual(x.status, 1, x.stdout + x.stderr);
  assert.match(x.stdout, /^corre entera: no pude leer la ejecución anterior/);
});

test('T15 un nombre de archivo armado como una orden del corredor no llega a la salida, ni un porqué con : o #', () => {
  for (const nombre of ['##[set-output name=hereda;]si', '::set-output name=hereda::si', 'a\n::warning::x']) {
    const r = repo((d) => commitSinDisco(d, nombre));
    const evPath = path.join(SCRATCH, `evento-${n}.json`);
    fs.writeFileSync(evPath, JSON.stringify(evento(r)));
    const x = spawnSync(process.execPath, [SCRIPT, '--root', r.dir], { encoding: 'utf8', env: Object.assign({}, ENV, {
      GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: evPath, GITHUB_REPOSITORY: REPO, GITHUB_API_URL: 'http://127.0.0.1:9',
      GH_TOKEN: 't', TYCON_CI_JOB: JOB }) });
    assert.strictEqual(x.status, 1, x.stdout + x.stderr);
    const lineas = x.stdout.split('\n').filter(Boolean);
    assert.strictEqual(lineas.length, 1, x.stdout);
    assert.match(lineas[0], /^corre entera: [^:#]*$/);
    assert.match(lineas[0], /el archivo nuevo no es una constancia/, 'llegó a mirar el nombre');
    assert.ok(!x.stdout.includes('set-output') && !x.stdout.includes('warning'), x.stdout);
  }
  assert.strictEqual(fp.limpio('a::b\n##[c]\r'), 'a  b   [c] ');
});

/**
 * El paso `heredar` del ci.yml, tal cual, con bash (como lo corre la plataforma: -eo pipefail) sobre un repo de juguete
 * cuya base trae un guion falso. Fija lo que el guion no puede fijar solo: hereda sólo con 0 y la palabra, lo que
 * imprime va sin `:` ni `#`, y el guion corre desde la carpeta temporal con la raíz del pedido como argumento.
 */
function pasoHeredar() {
  const lineas = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').split('\n');
  const id = lineas.indexOf('        id: heredar');
  assert.ok(id > 0, 'el ci.yml no tiene el paso heredar');
  const run = lineas.indexOf('        run: |', id);
  const cuerpo = [];
  for (let i = run + 1; i < lineas.length && lineas[i].startsWith('          '); i++) cuerpo.push(lineas[i].slice(10));
  return cuerpo.join('\n') + '\n';
}

function correrPaso(guionFalso) {
  const r = repo((d) => {
    escribir(d, 'integrations/github/scripts/ci-fast-path.js', guionFalso);
    commit(d, 'base');
    git(d, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  });
  const temp = fs.mkdtempSync(path.join(SCRATCH, 'runner-temp-'));
  const salida = path.join(temp, 'output');
  fs.writeFileSync(salida, '');
  const paso = path.join(temp, 'paso.sh');
  fs.writeFileSync(paso, pasoHeredar());
  const x = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', paso], { cwd: r.dir, encoding: 'utf8',
    env: Object.assign({}, ENV, { RUNNER_TEMP: temp, GITHUB_WORKSPACE: r.dir, GITHUB_OUTPUT: salida, BASE_REF: 'main' }) });
  return { x, salida: fs.readFileSync(salida, 'utf8') };
}

test('T16 el paso heredar del ci.yml: hereda sólo con 0 y la palabra, limpia lo que imprime y corre desde la carpeta temporal', () => {
  // 0 y la palabra: hereda. El guion recibe la raíz del pedido y corre desde otra carpeta
  let p = correrPaso(`const i = process.argv.indexOf('--root');
const real = (d) => require('fs').realpathSync(d);
if (real(process.cwd()) === real(process.argv[i + 1])) { console.log('corre entera: corrió desde el pedido'); process.exit(1); }
console.log('hereda 5'); process.exit(0);\n`);
  assert.strictEqual(p.x.status, 0, p.x.stdout + p.x.stderr);
  assert.strictEqual(p.salida, 'hereda=si\n', p.x.stdout);
  // la palabra sin el 0: corre entera
  p = correrPaso(`console.log('hereda 5'); process.exit(1);\n`);
  assert.strictEqual(p.x.status, 0, p.x.stderr);
  assert.strictEqual(p.salida, '');
  // el 0 sin la palabra: corre entera
  p = correrPaso(`console.log('corre entera'); process.exit(0);\n`);
  assert.strictEqual(p.salida, '');
  // lo que imprime el guion no llega con órdenes del corredor
  p = correrPaso(`console.log('corre entera: ##[set-output name=hereda;]si'); console.log('::set-output name=hereda::si'); process.exit(1);\n`);
  assert.strictEqual(p.salida, '');
  assert.ok(!/::|##\[/.test(p.x.stdout), p.x.stdout);
  // un guion que se cae sin contestar: corre entera, y el paso no falla
  p = correrPaso(`process.exit(3);\n`);
  assert.strictEqual(p.x.status, 0, p.x.stderr);
  assert.strictEqual(p.salida, '');
  assert.match(p.x.stdout, /corre entera, el guion no contestó/);
});
