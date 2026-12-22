'use strict';
// github-code-scanning.test.js — el análisis de seguridad (code scanning) de cada pedido abierto de GitHub, como lo lee
// el conector: un pedido sin su análisis, con él en rojo, corriendo o con alertas abiertas nunca sale verde, y la regla
// de la rama dice si lo exige. Todo con una llamada a GitHub de mentira: ninguna prueba sale a la red.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const CR = () => require(path.join(ROOT, 'integrations', 'github', 'scripts', 'change-requests.js'));

const APP = 'github-advanced-security';
const corrida = (o = {}) => ({ __typename: 'CheckRun', name: 'CodeQL', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: { slug: APP } }, ...o });
const otra = (o = {}) => ({ __typename: 'CheckRun', name: 'public-ci', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: { slug: 'github-actions' } }, ...o });
/** Un pedido como lo devuelve la consulta GraphQL, con los controles de su punta. */
const reglas = (...tipos) => ({ rules: { totalCount: tipos.length, nodes: tipos.map((type) => ({ type })) } });
const EXIGE = reglas('MERGE_QUEUE', 'REQUIRED_STATUS_CHECKS', 'CODE_SCANNING');
const NO_EXIGE = reglas('MERGE_QUEUE', 'REQUIRED_STATUS_CHECKS');
const nodo = (n, controles, o = {}) => ({ number: n, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', id: `PR_${n}`, headRefName: `fix/${n}`, headRefOid: `c${n}`, baseRefName: 'main', baseRef: EXIGE,
  commits: { nodes: [{ commit: { committedDate: '2026-11-19T10:00:00Z', statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: controles.length, nodes: controles } } } }] }, ...o });

/** La llamada a GitHub de mentira: cada ruta, su respuesta (`{ value }` o `{ problem }`); lo que no está, 404. */
function github(rutas) {
  const llamadas = [];
  const llamar = (ctx, method, ruta) => {
    llamadas.push(ruta);
    for (const [patron, r] of rutas) if (patron.test(ruta)) return typeof r === 'function' ? r(ruta) : r;
    return { problem: { ok: false, reason: 'no_encontrado', detail: `HTTP 404 ${ruta}` } };
  };
  return { llamar, llamadas };
}
const CONFIGURADO = [/code-scanning\/default-setup$/, { value: { state: 'configured' } }];
const SIN_ALERTAS = [/code-scanning\/alerts\?ref=refs%2Fpull%2F\d+%2F(merge|head)&state=open/, { value: [] }];

function leer(nodos, rutas) {
  const g = github(rutas);
  const pedidos = nodos.map((n) => CR().deGraphql(n));
  return { pedidos: CR().conAnalisis({}, 'acme/widgets', pedidos, g.llamar), llamadas: g.llamadas };
}

test('T1 CodeScanning_SuControlVerdeSinAlertas_EsVerde — el control de la app del análisis en success y sin alertas abiertas', () => {
  const { pedidos } = leer([nodo(1, [otra(), corrida()])], [CONFIGURADO, SIN_ALERTAS]);
  assert.deepStrictEqual(pedidos[0].codeScanning, { estado: 'verde', motivo: null });
  assert.strictEqual(pedidos[0].codeScanningRequired, true);
  assert.strictEqual(pedidos[0]._rollup, undefined, 'lo leído para contar no sale del conector');
});

test('T2 CodeScanning_SinSuControl_Falta — un repo con análisis y una punta sin su control (no corrió) no es verde', () => {
  const { pedidos, llamadas } = leer([nodo(2, [otra()], { baseRef: NO_EXIGE })], [CONFIGURADO, SIN_ALERTAS]);
  assert.strictEqual(pedidos[0].codeScanning.estado, 'falta');
  assert.match(pedidos[0].codeScanning.motivo, /no corrió \(o todavía no empezó\) en la punta/);
  assert.strictEqual(pedidos[0].codeScanningRequired, false);
  assert.ok(!llamadas.some((r) => /alerts/.test(r)), 'sin el control, ni siquiera se leen las alertas');
});

test('T3 CodeScanning_EnRojoOCorriendo_NoEsVerde — failure, neutral o sin terminar', () => {
  // neutral: GitHub espera el resultado de un lenguaje (T16), no es rojo pero tampoco verde
  for (const [c, estado] of [[corrida({ conclusion: 'FAILURE' }), 'rojo'], [corrida({ conclusion: 'NEUTRAL' }), 'corriendo'], [corrida({ status: 'IN_PROGRESS', conclusion: null }), 'corriendo']]) {
    const { pedidos } = leer([nodo(3, [c])], [CONFIGURADO, SIN_ALERTAS]);
    assert.strictEqual(pedidos[0].codeScanning.estado, estado, JSON.stringify(c));
  }
});

test('T4 CodeScanning_ConAlertasAbiertas_EsRojo — el control en success pero el pedido con una alerta abierta', () => {
  const { pedidos } = leer([nodo(4, [corrida()])], [CONFIGURADO, [/code-scanning\/alerts\?ref=refs%2Fpull%2F4%2Fmerge/, { value: [{ number: 9 }] }], SIN_ALERTAS]);
  assert.strictEqual(pedidos[0].codeScanning.estado, 'rojo');
  assert.match(pedidos[0].codeScanning.motivo, /1 alerta/);
});

test('T5 CodeScanning_LoQueNoSeLee_NuncaEsVerde — las alertas, los controles o el repo que no se pudieron leer', () => {
  const ilegible = [/alerts/, { problem: { ok: false, reason: 'red', detail: 'sin red' } }];
  assert.strictEqual(leer([nodo(5, [corrida()])], [CONFIGURADO, ilegible]).pedidos[0].codeScanning.estado, 'no-se-pudo');
  const sinControles = nodo(5, [corrida()]);
  sinControles.commits.nodes[0].commit.statusCheckRollup = null;
  assert.strictEqual(leer([sinControles], [CONFIGURADO, SIN_ALERTAS]).pedidos[0].codeScanning.estado, 'no-se-pudo');
  const cortados = nodo(5, [corrida()]);
  cortados.commits.nodes[0].commit.statusCheckRollup.contexts.totalCount = 150;
  assert.strictEqual(leer([cortados], [CONFIGURADO, SIN_ALERTAS]).pedidos[0].codeScanning.estado, 'no-se-pudo', 'una lista de controles cortada no se cuenta');
  const repoIlegible = leer([nodo(5, [corrida()])], [[/default-setup|analyses/, { problem: { ok: false, reason: 'red', detail: 'sin red' } }]]).pedidos[0];
  assert.strictEqual(repoIlegible.codeScanning.estado, 'no-se-pudo');
  assert.strictEqual(repoIlegible.codeScanningRequired, null, 'sin saber si hay análisis, no se afirma nada de la regla');
});

test('T6 CodeScanning_RepoSinAnalisis_NoAplica — sin configuración ni análisis subidos, nada cambia', () => {
  const { pedidos, llamadas } = leer([nodo(6, [otra()])], [[/default-setup/, { value: { state: 'not-configured' } }], [/analyses/, { value: [] }]]);
  assert.deepStrictEqual(pedidos[0].codeScanning, { estado: 'no-aplica', motivo: null });
  assert.strictEqual(pedidos[0].codeScanningRequired, null);
  assert.ok(!llamadas.some((r) => /rules|alerts/.test(r)), 'sin análisis no se leen reglas ni alertas');
  // la configuración avanzada (un flujo propio) cuenta por sus análisis subidos
  const avanzada = leer([nodo(6, [otra()])], [[/default-setup/, { value: { state: 'not-configured' } }], [/analyses/, { value: [{ id: 1 }] }]]);
  assert.strictEqual(avanzada.pedidos[0].codeScanning.estado, 'falta');
});

test('T7 CodeScanning_SoloLosQuePuedenEntrar_LeenAlertas — borrador, en choque o en la cola: sin leer alertas, y no salen verdes', () => {
  const enCola = nodo(9, [corrida()], { mergeQueueEntry: { state: 'QUEUED' } });
  const { pedidos, llamadas } = leer([nodo(7, [corrida()], { isDraft: true }), nodo(8, [corrida()], { mergeable: 'CONFLICTING' }), enCola], [CONFIGURADO, SIN_ALERTAS]);
  assert.deepStrictEqual(pedidos.map((p) => p.codeScanning.estado), ['sin-mirar', 'sin-mirar', 'sin-mirar']);
  assert.ok(!llamadas.some((r) => /alerts|rules/.test(r)), 'ni alertas ni reglas por REST');
  // en choque, igual se ve que el análisis falta o está en rojo: eso no cuesta ninguna lectura
  assert.strictEqual(leer([nodo(8, [otra()], { mergeable: 'CONFLICTING' })], [CONFIGURADO]).pedidos[0].codeScanning.estado, 'falta');
});

test('T8 CodeScanning_LaRegla_VieneEnLaConsulta — exige, no exige, o no se supo (sin rama, o la lista de reglas cortada)', () => {
  const r = (baseRef) => leer([nodo(1, [corrida()], { baseRef })], [CONFIGURADO, SIN_ALERTAS]).pedidos[0].codeScanningRequired;
  assert.strictEqual(r(EXIGE), true);
  assert.strictEqual(r(NO_EXIGE), false);
  assert.strictEqual(r(null), null);
  assert.strictEqual(r({ rules: { totalCount: 150, nodes: [{ type: 'MERGE_QUEUE' }] } }), null, 'una lista de reglas cortada no dice «no exige»');
});

test('T9 CodeScanning_Un404Cualquiera_NoEsSinAnalisis — sólo «no analysis found» dice que el repo no tiene análisis', () => {
  const sinPermiso = [/default-setup/, { problem: { ok: false, reason: 'rechazado', detail: 'HTTP 403 Must have admin rights' } }];
  const noVe = leer([nodo(1, [corrida()])], [sinPermiso, [/analyses/, { problem: { ok: false, reason: 'no_encontrado', detail: 'HTTP 404 Not Found' } }]]).pedidos[0];
  assert.strictEqual(noVe.codeScanning.estado, 'no-se-pudo', 'una credencial que no ve los análisis no los da por inexistentes');
  const ninguno = leer([nodo(1, [otra()])], [sinPermiso, [/analyses/, { problem: { ok: false, reason: 'no_encontrado', detail: 'HTTP 404 no analysis found' } }]]).pedidos[0];
  assert.strictEqual(ninguno.codeScanning.estado, 'no-aplica');
});

test('T10 CodeScanning_SinTiempo_NoLeeYNoEsVerde — pasado el tope de la lectura, ni el repo ni las alertas se leen', () => {
  const g = github([CONFIGURADO, SIN_ALERTAS]);
  const tarde = CR().conAnalisis({}, 'acme/widgets', [CR().deGraphql(nodo(1, [corrida()]))], g.llamar, { hasta: 0, ahora: () => 1 });
  assert.strictEqual(tarde[0].codeScanning.estado, 'no-se-pudo');
  assert.deepStrictEqual(g.llamadas, [], 'no llamó a GitHub');
  // con tiempo para el repo y no para las alertas
  let t = 0;
  const g2 = github([CONFIGURADO, SIN_ALERTAS]);
  const medio = CR().conAnalisis({}, 'acme/widgets', [CR().deGraphql(nodo(1, [corrida()]))], g2.llamar, { hasta: 0.5, ahora: () => t++ });
  assert.match(medio[0].codeScanning.motivo, /no hubo tiempo de leer sus alertas/);
  assert.ok(!g2.llamadas.some((r) => /alerts/.test(r)));
});

test('T11 CodeScanning_ExigidoComoControlRequerido_CuentaComoExigido — por una regla o por la protección clásica', () => {
  const r = (baseRef) => leer([nodo(1, [corrida()], { baseRef })], [CONFIGURADO, SIN_ALERTAS]).pedidos[0].codeScanningRequired;
  const conCheck = (ctx) => ({ rules: { totalCount: 1, nodes: [{ type: 'REQUIRED_STATUS_CHECKS', parameters: { requiredStatusChecks: [{ context: ctx }] } }] } });
  assert.strictEqual(r(conCheck('CodeQL')), true);
  assert.strictEqual(r(conCheck('public-ci')), false);
  assert.strictEqual(r({ ...NO_EXIGE, branchProtectionRule: { requiredStatusCheckContexts: ['public-ci', 'CodeQL'] } }), true);
});

test('T12 CodeScanning_AlertaSoloEnLaPunta_EsRojo — una alerta anotada en refs/pull/N/head (no en /merge) también cuenta', () => {
  // así entró a main la alerta 171 del público: el análisis la anotó en la punta del pedido, y el control sólo leía /merge
  const { pedidos, llamadas } = leer([nodo(12, [corrida()])], [CONFIGURADO,
    [/code-scanning\/alerts\?ref=refs%2Fpull%2F12%2Fmerge/, { value: [] }],
    [/code-scanning\/alerts\?ref=refs%2Fpull%2F12%2Fhead/, { value: [{ number: 171 }] }]]);
  assert.strictEqual(pedidos[0].codeScanning.estado, 'rojo', JSON.stringify(pedidos[0].codeScanning));
  assert.match(pedidos[0].codeScanning.motivo, /1 alerta/);
  assert.ok(llamadas.some((r) => /refs%2Fpull%2F12%2Fhead/.test(r)), 'lee la punta');
  // la misma alerta en las dos: se cuenta una vez
  const dos = leer([nodo(12, [corrida()])], [CONFIGURADO, [/code-scanning\/alerts\?ref=refs%2Fpull%2F12%2F(merge|head)/, { value: [{ number: 171 }] }]]).pedidos[0];
  assert.match(dos.codeScanning.motivo, /^1 alerta/);
});

/**
 * Un gh de mentira para la lista con la cola: la consulta GraphQL contesta con el pedido `n` limpio y con su análisis en
 * verde; cualquier otra ruta, 404. Anota cada ruta pedida.
 */
function ghConUnPedido(n) {
  const fs = require('fs');
  const os = require('os');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-un-pedido-'));
  const bin = path.join(d, 'gh.js');
  const log = path.join(d, 'rutas.log');
  fs.writeFileSync(bin, `'use strict';
const fs = require('fs');
const a = process.argv.slice(2);
const ruta = a[a.indexOf('--method') + 4];
fs.appendFileSync(${JSON.stringify(log)}, ruta + '\\n');
if (ruta === 'graphql') {
  process.stdout.write(JSON.stringify({ data: { repository: { pullRequests: { nodes: [${JSON.stringify(nodo(n, [corrida()]))}], pageInfo: { hasNextPage: false, endCursor: null } } } } }));
  process.exit(0);
}
process.stderr.write('gh: Not Found (HTTP 404)');
process.exit(1);
`);
  return { bin, rutas: () => fs.readFileSync(log, 'utf8').trim().split('\n') };
}

// Fila 172b (24/11): `deadlineMs` es la hora límite, como en el conector de Azure DevOps y en quien llama; el análisis la
// tomaba como una duración, y su corte caía en otro siglo. Con la hora límite ya pasada, no lee el análisis y lo dice.
test('T13 CodeScanning_LaHoraLimite_EsUnaHora_YSinTiempoLoMarca — pasada la hora límite no se lee, y queda marcado sin tiempo', () => {
  const listar = (gh, deadlineMs) => CR()['change-request.list']({ queue: true, deadlineMs }, { env: { ...process.env, TYCON_GH_CMD: gh.bin }, repo: { org: 'acme', repo: 'widgets' } });
  const tarde = ghConUnPedido(13);
  // stable-data: el conector mide el corte contra el reloj de ahora; la hora límite va un segundo antes o un minuto después
  const r = listar(tarde, Date.now() - 1000);
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.value[0].codeScanning.estado, 'no-se-pudo', JSON.stringify(r.value[0].codeScanning));
  assert.match(r.value[0].codeScanning.motivo, /no hubo tiempo/);
  assert.strictEqual(r.value[0].codeScanning.sinTiempo, true, 'marcado sin tiempo: quien lee la lista lo distingue de una lectura fallida');
  assert.deepStrictEqual(tarde.rutas(), ['graphql'], 'no salió a leer el análisis');
  // con tiempo, sale a leerlo (acá GitHub contesta 404: no se pudo, por otro motivo) y no queda marcado sin tiempo
  const aTiempo = ghConUnPedido(13);
  const s = listar(aTiempo, Date.now() + 60000);
  assert.doesNotMatch(String(s.value[0].codeScanning.motivo), /no hubo tiempo/, JSON.stringify(s.value[0].codeScanning));
  assert.ok(!s.value[0].codeScanning.sinTiempo);
  assert.ok(aTiempo.rutas().some((x) => /code-scanning/.test(x)), 'leyó el análisis');
  // lo que se corta en el medio también queda marcado
  let t = 0;
  const medio = CR().conAnalisis({}, 'acme/widgets', [CR().deGraphql(nodo(1, [corrida()]))], github([CONFIGURADO]).llamar, { hasta: 0.5, ahora: () => t++ });
  assert.strictEqual(medio[0].codeScanning.sinTiempo, true, JSON.stringify(medio[0].codeScanning));
});

// ── la vuelta de CI del borrador (T-455) ─────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: la vuelta que corre en borrador (corta a propósito, `public-ci` en failure a los 4 s) marcando en rojo un
// pedido que ya tiene una vuelta más nueva sobre la misma punta. GitHub suma las dos en `statusCheckRollup.state`, y el
// cuidador avisaba «comprobaciones en rojo» y «análisis de seguridad en failure» (#2251, #2226).
const deVuelta = (id, creada, o = {}) => ({ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: creada,
  checkSuite: { app: { slug: 'github-actions' }, workflowRun: { databaseId: id, event: 'pull_request', createdAt: creada, workflow: { name: 'public-ci' } } }, ...o });
const conRollup = (n, estado, controles) => nodo(n, controles, { commits: { nodes: [{ commit: { committedDate: '2026-12-04T23:14:00Z',
  statusCheckRollup: { state: estado, contexts: { totalCount: controles.length, nodes: controles } } } }] } });
const BORRADOR = '2026-12-04T23:15:00Z';
const LISTO = '2026-12-04T23:57:30Z';

test('T14 Ci_VueltaDelBorradorVieja_NoEsRojo — una vuelta más nueva del mismo flujo sobre la misma punta manda', () => {
  const viejo = deVuelta(1, BORRADOR, { name: 'public-ci', conclusion: 'FAILURE' });
  // la nueva todavía corre (su public-ci no existe aún): no es rojo, es «corriendo»
  const corriendo = CR().deGraphql(conRollup(14, 'FAILURE', [viejo, deVuelta(2, LISTO, { name: 'Node 24 · checks' }), deVuelta(2, LISTO, { name: 'Node 24 · suites-1-of-5', status: 'IN_PROGRESS', conclusion: null })]));
  assert.strictEqual(corriendo.ciState, 'PENDING');
  // la nueva terminó los trabajos que tiene y todavía no creó su public-ci: la vuelta sigue en curso, no es verde (T-2005)
  const sinPublicCi = deVuelta(2, LISTO, { name: 'Node 24 · checks' });
  Object.assign(sinPublicCi.checkSuite, { status: 'IN_PROGRESS', conclusion: null });
  assert.strictEqual(CR().deGraphql(conRollup(14, 'FAILURE', [viejo, sinPublicCi])).ciState, 'PENDING');
  // GitHub puede dar un control en null: no tira la lista
  assert.strictEqual(CR().deGraphql(conRollup(14, 'FAILURE', [viejo, null, deVuelta(2, LISTO, { name: 'public-ci' })])).ciState, 'FAILURE');
  // la nueva terminó en verde: verde
  const verde = CR().deGraphql(conRollup(14, 'FAILURE', [viejo, deVuelta(2, LISTO, { name: 'Node 24 · checks' }), deVuelta(2, LISTO, { name: 'public-ci' })]));
  assert.strictEqual(verde.ciState, 'SUCCESS');
  // el análisis de seguridad: la corrida nueva de su app manda sobre la del borrador
  const analisis = [corrida({ conclusion: 'FAILURE', startedAt: BORRADOR }), corrida({ startedAt: LISTO }), deVuelta(2, LISTO, { name: 'public-ci' })];
  const { pedidos } = leer([conRollup(15, 'FAILURE', analisis)], [CONFIGURADO, SIN_ALERTAS]);
  assert.strictEqual(pedidos[0].ciState, 'SUCCESS');
  assert.deepStrictEqual(pedidos[0].codeScanning, { estado: 'verde', motivo: null });
});

test('T15 Ci_RojoDeLaVueltaNueva_SigueRojo — sin una vuelta más nueva, o con el rojo en la nueva, el rojo queda', () => {
  // una sola vuelta, en rojo
  assert.strictEqual(CR().deGraphql(conRollup(16, 'FAILURE', [deVuelta(2, LISTO, { name: 'public-ci', conclusion: 'FAILURE' })])).ciState, 'FAILURE');
  // la vuelta nueva también en rojo
  assert.strictEqual(CR().deGraphql(conRollup(17, 'FAILURE', [deVuelta(1, BORRADOR, { name: 'public-ci', conclusion: 'FAILURE' }),
    deVuelta(2, LISTO, { name: 'Node 24 · checks', conclusion: 'FAILURE' })])).ciState, 'FAILURE');
  // otro flujo en rojo no lo tapa la vuelta nueva de este
  assert.strictEqual(CR().deGraphql(conRollup(18, 'FAILURE', [deVuelta(1, BORRADOR, { name: 'otro', conclusion: 'FAILURE', checkSuite: { app: { slug: 'github-actions' }, workflowRun: { databaseId: 1, event: 'pull_request', createdAt: BORRADOR, workflow: { name: 'otro-flujo' } } } }),
    deVuelta(2, LISTO, { name: 'public-ci' })])).ciState, 'FAILURE');
  // de otro evento, o dos trabajos con el mismo nombre en la misma vuelta: el rojo no es viejo
  const con = (id, creada, evento, o) => { const n = deVuelta(id, creada, o); n.checkSuite.workflowRun.event = evento; return n; };
  assert.strictEqual(CR().deGraphql(conRollup(20, 'FAILURE', [con(1, BORRADOR, 'push', { name: 'public-ci', conclusion: 'FAILURE' }), con(2, LISTO, 'pull_request', { name: 'public-ci' })])).ciState, 'FAILURE');
  assert.strictEqual(CR().deGraphql(conRollup(21, 'FAILURE', [deVuelta(1, BORRADOR, { name: 'public-ci', conclusion: 'FAILURE' }),
    deVuelta(2, LISTO, { name: 'Node', conclusion: 'FAILURE' }), deVuelta(2, LISTO, { name: 'Node', startedAt: '2026-12-04T23:59:00Z' })])).ciState, 'FAILURE');
  // los controles cortados (más de los que se leyeron): GitHub manda
  const cortado = conRollup(19, 'FAILURE', [deVuelta(1, BORRADOR, { name: 'public-ci', conclusion: 'FAILURE' }), deVuelta(2, LISTO, { name: 'public-ci' })]);
  cortado.commits.nodes[0].commit.statusCheckRollup.contexts.totalCount = 150;
  assert.strictEqual(CR().deGraphql(cortado).ciState, 'FAILURE');
});

// 🔴 Falla con: tomar por rojo el «neutral» que GitHub le pone al control del análisis mientras falta subir el resultado
// de un lenguaje («1 configuration not found»); lo cambia a success cuando llega, y el aviso de rojo era una falsa alarma.
test('T16 CodeScanning_NeutralMientrasFaltaUnLenguaje_NoEsRojoNiVerde — espera, no avisa rojo y tampoco deja encolar', () => {
  const { pedidos } = leer([nodo(20, [otra(), corrida({ conclusion: 'NEUTRAL' })])], [CONFIGURADO, SIN_ALERTAS]);
  const a = pedidos[0].codeScanning;
  assert.strictEqual(a.estado, 'corriendo', JSON.stringify(a));
  assert.match(a.motivo, /neutral/);
  const keeper = require(path.join(ROOT, 'scripts', 'tools', 'pr-keeper.js'));
  assert.ok(!keeper.causesOf({ ...pedidos[0], author: 'alguien' }).includes('codeql'), 'el cuidador avisó «análisis de CodeQL en rojo»');
  // sigue sin estar listo: el aviso de pedidos trabados lo dice mientras no esté en verde
  const aviso = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  assert.match(aviso.analisisNoVerde(pedidos[0]) || '', /neutral/);
});

// ── Los hallazgos de calidad que el pedido agrega (T-818) ──────────────────────────────────────────────────────────────
// 🔴 Falla con: el paso de calidad nueva del análisis avisaba «CodeQL calidad (…)» como anotación del trabajo
// «Analyze (javascript-typescript)», que termina en verde, y el control del análisis también: el pedido salía listo y
// entraba con el hallazgo. Así entraron seis a main.
const trabajo = (o = {}) => ({ __typename: 'CheckRun', databaseId: 77, name: 'Analyze (javascript-typescript)', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: { slug: 'github-actions' }, workflowRun: { workflow: { name: 'code-scanning' } } }, ...o });
const AVISO_DE_CALIDAD = { title: 'CodeQL calidad (js/unneeded-defensive-code)', path: 'scripts/tools/coordination.js', start_line: 816, annotation_level: 'warning', message: 'This guard always evaluates to true.' };

test('T-818 Calidad_AvisoDelAnalisis_EsRojo @T-818 — una anotación «CodeQL calidad» en el trabajo del análisis deja al pedido en rojo', () => {
  const { pedidos, llamadas } = leer([nodo(6, [corrida(), trabajo()])], [CONFIGURADO, SIN_ALERTAS, [/check-runs\/77\/annotations/, { value: [AVISO_DE_CALIDAD] }]]);
  assert.strictEqual(pedidos[0].codeScanning.estado, 'rojo');
  assert.match(pedidos[0].codeScanning.motivo, /1 hallazgo\(s\) de calidad nuevo\(s\) del análisis, el primero js\/unneeded-defensive-code en scripts\/tools\/coordination\.js:816/);
  assert.ok(llamadas.includes('repos/acme/widgets/check-runs/77/annotations?per_page=100'), llamadas.join('\n'));
  // varios: cuántos y el primero
  const dos = [AVISO_DE_CALIDAD, { ...AVISO_DE_CALIDAD, title: 'CodeQL calidad (js/unused-local-variable)', start_line: 20 }];
  assert.match(leer([nodo(6, [corrida(), trabajo()])], [CONFIGURADO, SIN_ALERTAS, [/check-runs\/77\/annotations/, { value: dos }]]).pedidos[0].codeScanning.motivo, /^2 hallazgo\(s\) de calidad nuevo\(s\) del análisis, el primero js\/unneeded-defensive-code en scripts\/tools\/coordination\.js:816$/);
});

test('T-818 Calidad_SinAvisoOConOtrasAnotaciones_EsVerde @T-818 — otras anotaciones no frenan; sólo se lee el trabajo de JavaScript del flujo del análisis', () => {
  const otras = [{ title: 'Node.js 20 actions are deprecated', path: '.github', start_line: 1 }];
  // un «Analyze» de otro lenguaje o de otro flujo, aunque esté en espera, no se mira
  const ajenos = [trabajo({ databaseId: 78, name: 'Analyze (python)' }), trabajo({ databaseId: 79, status: 'QUEUED', conclusion: null, checkSuite: { app: { slug: 'github-actions' }, workflowRun: { workflow: { name: 'otro' } } } })];
  const { pedidos, llamadas } = leer([nodo(7, [corrida(), trabajo(), ...ajenos])], [CONFIGURADO, SIN_ALERTAS, [/check-runs\/77\/annotations/, { value: otras }]]);
  assert.deepStrictEqual(pedidos[0].codeScanning, { estado: 'verde', motivo: null });
  assert.deepStrictEqual(llamadas.filter((r) => /annotations/.test(r)), ['repos/acme/widgets/check-runs/77/annotations?per_page=100'], 'una lectura por pedido');
});

test('T-818 Calidad_PasoCorriendoOIlegible_NuncaEsVerde @T-818 — el trabajo sin terminar, sin número o sus avisos sin leer', () => {
  const avisos = [/check-runs\/77\/annotations/, { value: [] }];
  assert.strictEqual(leer([nodo(8, [corrida(), trabajo({ status: 'IN_PROGRESS', conclusion: null })])], [CONFIGURADO, SIN_ALERTAS, avisos]).pedidos[0].codeScanning.estado, 'corriendo', 'el control en verde con el paso de calidad todavía corriendo');
  assert.strictEqual(leer([nodo(8, [corrida(), trabajo({ databaseId: undefined })])], [CONFIGURADO, SIN_ALERTAS, avisos]).pedidos[0].codeScanning.estado, 'no-se-pudo');
  const ilegible = [/annotations/, { problem: { ok: false, reason: 'red', detail: 'sin red' } }];
  assert.strictEqual(leer([nodo(8, [corrida(), trabajo()])], [CONFIGURADO, SIN_ALERTAS, ilegible]).pedidos[0].codeScanning.estado, 'no-se-pudo');
  // no medida: el paso lo dice, o el trabajo no terminó bien (cancelado o fallado después de subir el análisis)
  const noMedida = [/check-runs\/77\/annotations/, { value: [{ title: 'Calidad de CodeQL NO MEDIDA', path: '.github', start_line: 1 }] }];
  assert.strictEqual(leer([nodo(8, [corrida(), trabajo()])], [CONFIGURADO, SIN_ALERTAS, noMedida]).pedidos[0].codeScanning.estado, 'no-se-pudo', '«NO MEDIDA» no es verde');
  // una página llena de anotaciones ajenas: el aviso que importa puede estar en la siguiente
  const llena = [/check-runs\/77\/annotations/, { value: Array.from({ length: 100 }, (_, i) => ({ title: 'otra cosa', path: 'a.js', start_line: i + 1 })) }];
  assert.strictEqual(leer([nodo(8, [corrida(), trabajo()])], [CONFIGURADO, SIN_ALERTAS, llena]).pedidos[0].codeScanning.estado, 'no-se-pudo', '100 anotaciones no es verde');
  for (const conclusion of ['CANCELLED', 'FAILURE']) {
    const r = leer([nodo(8, [corrida(), trabajo({ conclusion })])], [CONFIGURADO, SIN_ALERTAS, avisos]).pedidos[0].codeScanning;
    assert.strictEqual(r.estado, 'no-se-pudo', conclusion);
    assert.match(r.motivo, /la calidad del pedido no se midió/);
  }
});
