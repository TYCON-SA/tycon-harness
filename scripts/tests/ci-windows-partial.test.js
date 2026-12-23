'use strict';
// ci-windows-partial.test.js — la corrida parcial de Windows (windows-nightly.yml lanzada a mano sobre la rama de un
// pedido, «parcial, no cuenta como noche») no es una comprobación del pedido (T-2101). Ni el cuidador (el estado de la CI
// de la lista y el porqué de un rojo), ni la espera de la CI (pr-wait --ci), ni el aviso de pedidos listos la cuentan.
// Se la reconoce por el flujo que la corre, no por el nombre del trabajo. Un rojo de verdad del pedido sigue contando, y
// lo que no se pudo leer (la lista cortada, un control sin la ruta de su flujo, las corridas que no se leen) nunca es
// verde. Todo con un GitHub de mentira: ninguna prueba sale a la red.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const tempDirs = [];
const makeTemp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); tempDirs.push(d); return d; };
// el gh de mentira corre con la casa de prueba: nada llega a la casa real
const house = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js')).casaDePrueba('parcial-windows');
test.after(() => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); house.limpiar(); });

const CR = () => require(path.join(ROOT, 'integrations', 'github', 'scripts', 'change-requests.js'));
const keeper = () => require(path.join(ROOT, 'scripts', 'tools', 'pr-keeper.js'));
const ready = () => require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const ciRead = () => require(path.join(ROOT, 'integrations', 'github', 'scripts', 'ci-queue.js'))['ci.read'];
const ciWhy = () => require(path.join(ROOT, 'integrations', 'github', 'scripts', 'pr-fixes.js'))['ci.why'];
const verdictOf = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js')).verdictOf;
const FAKE_GH = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js');

// ── la lista de pedidos (GraphQL): de ahí leen el cuidador y el aviso de listos ────────────────────────────────────
const CREATED = '2026-12-22T19:37:31Z';
const PARTIAL_CREATED = '2026-12-22T19:40:18Z';
const PR_FLOW = '/acme/widgets/actions/workflows/ci.yml';
const PARTIAL_FLOW = '/acme/widgets/actions/workflows/windows-nightly.yml';
/** Un trabajo de la punta como lo da la consulta: `flow` es la ruta del flujo (null: la consulta no la trajo). */
const job = (name, conclusion, { flow = PR_FLOW, event = 'pull_request', runId = 1, created = CREATED, workflowName = 'public-ci' } = {}) => ({
  __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, startedAt: created,
  checkSuite: { status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, app: { slug: 'github-actions' },
    workflowRun: { databaseId: runId, event, createdAt: created, workflow: flow === null ? { name: workflowName } : { name: workflowName, resourcePath: flow } } },
});
const partialJob = (conclusion, o = {}) => job('Windows · named-suites-1-of-2 (parcial, no cuenta como noche)', conclusion,
  { flow: PARTIAL_FLOW, event: 'workflow_dispatch', runId: 9, created: PARTIAL_CREATED, workflowName: 'windows-nightly', ...o });
/** Un pedido abierto, aprobado y limpio, con los controles de su punta; `total` de más: la lista vino cortada. */
const pullRequest = (state, nodes, { total = nodes.length } = {}) => CR().deGraphql({
  number: 3259, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', id: 'PR_kwDOparcial', reviewDecision: 'APPROVED',
  headRefName: 'wt/arreglo', headRefOid: 'f'.repeat(40), baseRefName: 'main', author: { login: 'ana' },
  commits: { nodes: [{ commit: { committedDate: CREATED, statusCheckRollup: { state, contexts: { totalCount: total, nodes } } } }] },
});
/** Lo que leen de un pedido el cuidador (sus causas) y el aviso de listos (el motivo «ci» del veredicto). */
const readers = (p) => ({
  ciState: p.ciState,
  keeperRed: keeper().causesOf({ ...p, mergeState: 'clean' }).includes('ci-red'),
  readyBlockedByCi: ready().veredicto({ ...p, inQueue: false }).motivos.some((m) => m.codigo === 'ci'),
});

// 🔴 Falla con: el cuidador tomando el rojo de la parcial como rojo del pedido (el #3259: trajo main y la CI arrancó de
//    cero), o el aviso de listos callando un pedido en verde porque la parcial corre o salió en rojo.
test('T2101 PedidoConParcialDeWindows_NoCuentaElRojoNiLaEspera', () => {
  // la del pedido en verde y la parcial en rojo: verde para los dos
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), partialJob('FAILURE')])),
    { ciState: 'SUCCESS', keeperRed: false, readyBlockedByCi: false });
  // la del pedido en verde y la parcial corriendo: verde, no «corriendo»
  assert.deepStrictEqual(readers(pullRequest('PENDING', [job('public-ci', 'SUCCESS'), partialJob(null)])),
    { ciState: 'SUCCESS', keeperRed: false, readyBlockedByCi: false });
  // el caso del #3259: la del pedido todavía corre y la parcial ya salió en rojo: corre, no es rojo
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('Node 24 · checks', 'SUCCESS'), job('public-ci', null), partialJob('FAILURE')])),
    { ciState: 'PENDING', keeperRed: false, readyBlockedByCi: true });
  // sólo la parcial: la CI del pedido no apareció todavía; corre, no es verde
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [partialJob('FAILURE')])), { ciState: 'PENDING', keeperRed: false, readyBlockedByCi: true });
  // GitHub espera un control exigido que no apareció: sacar la parcial no lo vuelve verde
  assert.strictEqual(pullRequest('EXPECTED', [job('public-ci', 'SUCCESS'), partialJob(null)]).ciState, 'EXPECTED');
  assert.strictEqual(pullRequest('EXPECTED', [partialJob('FAILURE')]).ciState, 'EXPECTED');
  // los controles que mira el análisis de seguridad tampoco la llevan
  assert.deepStrictEqual(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), partialJob('FAILURE')])._rollup.nodes.map((n) => n.name), ['public-ci']);
});

// 🔴 Falla con: un verde mientras la vuelta del pedido todavía crea sus trabajos (los que tiene terminaron y ella no), o
//    con la vuelta terminada en rojo sin que ningún trabajo lo muestre.
test('T2101 VueltaDelPedidoSinTerminar_NoEsVerde', () => {
  const running = job('Node 24 · checks', 'SUCCESS');
  Object.assign(running.checkSuite, { status: 'IN_PROGRESS', conclusion: null });
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [running, partialJob('FAILURE')])), { ciState: 'PENDING', keeperRed: false, readyBlockedByCi: true });
  const failedRun = job('Node 24 · checks', 'SUCCESS');
  Object.assign(failedRun.checkSuite, { status: 'COMPLETED', conclusion: 'FAILURE' });
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [failedRun, partialJob('FAILURE')])), { ciState: 'FAILURE', keeperRed: true, readyBlockedByCi: true });
});

// 🔴 Falla con: que sacar la parcial se lleve también el rojo de verdad del pedido.
test('T2101 RojoDelPedido_SigueContandoConLaParcial', () => {
  const red = { ciState: 'FAILURE', keeperRed: true, readyBlockedByCi: true };
  // la del pedido en rojo y la parcial en verde
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'FAILURE'), partialJob('SUCCESS')])), red);
  // las dos en rojo
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'FAILURE'), partialJob('FAILURE')])), red);
  // GitHub dice ERROR: queda ERROR, y el cuidador lo cuenta
  const withError = readers(pullRequest('ERROR', [job('public-ci', 'FAILURE'), partialJob('SUCCESS')]));
  assert.deepStrictEqual([withError.ciState, withError.keeperRed], ['ERROR', true]);
  // windows-nightly.yml lanzado por un pedido es la CI del pedido: cuenta
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), partialJob('FAILURE', { event: 'pull_request' })])), red);
  // la del pedido en rojo y la parcial corriendo: GitHub dice PENDING, y el rojo del pedido manda
  assert.deepStrictEqual(readers(pullRequest('PENDING', [job('public-ci', 'FAILURE'), partialJob(null)])), red);
  // por el flujo, no por el nombre: un trabajo del pedido que se llama como la parcial cuenta
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('Windows · edges (parcial, no cuenta como noche)', 'FAILURE')])), red);
  // ni por el nombre del flujo: otro archivo que se llama windows-nightly cuenta
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'),
    partialJob('FAILURE', { flow: '/acme/widgets/actions/workflows/windows-nightly-copia.yml' })])), red);
});

// 🔴 Falla con: un verde que nadie midió — la lista de controles cortada, o un control sin la ruta de su flujo, que se
//    saltea como si fuera la parcial.
test('T2101 LoQueNoSeLeyo_NuncaEsVerde', () => {
  // la consulta no trajo la ruta del flujo: el trabajo cuenta como hoy, aunque su flujo se llame windows-nightly
  assert.deepStrictEqual(readers(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), partialJob('FAILURE', { flow: null })])),
    { ciState: 'FAILURE', keeperRed: true, readyBlockedByCi: true });
  // la lista vino cortada: no se sabe qué rojo falta leer, manda lo que dice GitHub
  assert.strictEqual(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), partialJob('FAILURE')], { total: 120 }).ciState, 'FAILURE');
  // un control que vino en null tampoco se da por verde
  assert.notStrictEqual(pullRequest('FAILURE', [job('public-ci', 'SUCCESS'), null, partialJob('FAILURE')]).ciState, 'SUCCESS');
  // sin la forma conocida (un estado de commit), manda GitHub
  assert.strictEqual(pullRequest('PENDING', [job('public-ci', 'SUCCESS'), { __typename: 'StatusContext' }, partialJob(null)]).ciState, 'PENDING');
});

// ── las lecturas de la punta (REST): la espera de la CI (pr-wait --ci) y el porqué del rojo (el cuidador) ──────────
const HEAD = 'a'.repeat(40);
const REPO = { org: 'acme', repo: 'widgets' };
/** El GitHub de mentira con la punta: el trabajo del pedido y el de la parcial, cada uno con su corrida. */
function github({ prConclusion = 'success', partialConclusion = 'failure', partialEvent = 'workflow_dispatch', partialPath = '.github/workflows/windows-nightly.yml', fail = {} } = {}) {
  const file = path.join(makeTemp('gh-parcial-'), 'estado.json');
  const run = (id, p, event, conclusion, created) => ({ id, path: p, workflow_id: id * 100, event, status: conclusion ? 'completed' : 'in_progress', conclusion,
    created_at: created, run_started_at: created, head_sha: HEAD, check_suite_id: id * 10 });
  const check = (id, name, conclusion, created) => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: created, head_sha: HEAD,
    check_suite: { id: id * 10 }, app: { slug: 'github-actions' } });
  fs.writeFileSync(file, JSON.stringify({
    user: 'arnes-bot', now: '2026-12-22T20:13:00Z', fail,
    checks: { [HEAD]: [check(1, 'public-ci', prConclusion, CREATED), check(2, 'Windows · named-suites-1-of-2 (parcial, no cuenta como noche)', partialConclusion, PARTIAL_CREATED)] },
    runs: { 'acme/widgets': [run(1, '.github/workflows/ci.yml', 'pull_request', prConclusion, CREATED), run(2, partialPath, partialEvent, partialConclusion, PARTIAL_CREATED)] },
  }));
  return { env: { ...house.env, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: file }, repo: REPO };
}
const waitVerdict = (ctx) => verdictOf()(ciRead()({ pullRequest: 3259, commit: HEAD }, ctx));

// 🔴 Falla con: «ci rojo» en pr-wait --ci por la parcial, o el cuidador relanzando o trayendo main por ella. Con una
//    parcial que no es a mano (una noche agendada sobre la misma punta) también: se la reconoce por el flujo.
test('T2101 EsperaYPorqueDelRojo_SinLaParcial', () => {
  for (const partialEvent of ['workflow_dispatch', 'schedule']) {
    assert.strictEqual(waitVerdict(github({ partialEvent })), 'verde', partialEvent);
    const why = ciWhy()({ commit: HEAD }, github({ partialEvent }));
    assert.deepStrictEqual([why.ok, why.reason], [false, 'no_encontrado'], `${partialEvent}: ${JSON.stringify(why)}`);
  }
  // la parcial corriendo no deja la espera en «corriendo»
  assert.strictEqual(waitVerdict(github({ partialEvent: 'schedule', partialConclusion: null })), 'verde');
  // el rojo del pedido sigue: la espera da rojo
  assert.strictEqual(waitVerdict(github({ prConclusion: 'failure', partialConclusion: 'success' })), 'rojo');
  // otro flujo agendado en rojo sobre la misma punta no es la parcial: cuenta
  assert.strictEqual(waitVerdict(github({ partialEvent: 'schedule', partialPath: '.github/workflows/otro.yml' })), 'rojo');
  // windows-nightly.yml lanzado por un pedido es la CI del pedido: cuenta
  assert.strictEqual(waitVerdict(github({ partialEvent: 'pull_request' })), 'rojo');
  // las corridas no se pueden leer: no se sabe cuál es la parcial, y la espera no da verde
  assert.notStrictEqual(waitVerdict(github({ fail: { 'GET repos/acme/widgets/actions/runs': { status: 500, message: 'caído' } } })), 'verde');
});

// La función que comparten todas las lecturas: la ruta del flujo, de REST o de GraphQL, y un evento que no es de un
// pedido; sin ruta o sin evento, no es la parcial.
test('T2101 EsParcialDeWindows_PorLaRutaDelFlujo', () => {
  const isPartial = CR().esParcialDeWindows;
  for (const p of ['.github/workflows/windows-nightly.yml', '/acme/widgets/actions/workflows/windows-nightly.yml']) {
    for (const e of ['workflow_dispatch', 'schedule']) assert.strictEqual(isPartial(p, e), true, `${p} ${e}`);
    for (const e of ['pull_request', 'pull_request_target', 'merge_group', '', null, undefined]) assert.strictEqual(isPartial(p, e), false, `${p} ${e}`);
  }
  for (const p of [null, undefined, '', 'windows-nightly', '.github/workflows/ci.yml', '.github/workflows/windows-nightly.yml.bak', '/x/actions/workflows/no-windows-nightly.yml']) {
    assert.strictEqual(isPartial(p, 'workflow_dispatch'), false, String(p));
  }
});
