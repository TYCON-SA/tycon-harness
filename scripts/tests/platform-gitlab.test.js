'use strict';
// platform-gitlab.test.js — el conector de GitLab (integrations/gitlab/) y lo que el núcleo aprende para usarlo: la forma
// de la identidad de un repo (host, namespace con grupos anidados, repo) y la deducción de un remoto por el conector.
//
// Lo que no se puede perder:
//   · el host público lo pone el conector, nunca el núcleo; el host y la ruta codificada entera llegan a glab;
//   · una lectura cortada, un glab que no está o la red caída no son una lista vacía;
//   · un remoto de un host que nadie declaró sigue siendo de otro servidor;
//   · merge-pr no le pregunta por un repo de GitLab a la CLI de otra plataforma.
// Las pruebas de GitHub y de Azure DevOps (team-repos, platform-contract, platform-github-only, merge-pr) siguen
// corriendo sin cambios en sus aserciones: es la otra mitad de la cobertura de este cambio.
//
// stable-data: no toca la red; habla con scripts/tests/lib/fake-glab.js y con repos de git de juguete.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const P = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
const GITLAB = path.join(ROOT, 'integrations', 'gitlab');
const FAKE_GLAB = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-glab.js');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
// `merge-pr.js plan` crea la carpeta del usuario en la temporal y la deja: acá la temporal es una propia, que se borra
const OWN_TMP = tmp('gitlab-test-');
for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = OWN_TMP;

const github = (repo) => ({ platform: 'github', org: 'acme', repo });
const GL = { platform: 'gitlab', host: 'gitlab.example.com', namespace: 'producto/plataforma', repo: 'servicio' };
const GL_PUBLIC = { platform: 'gitlab', namespace: 'grupo', repo: 'web' };
const PROYECTO = 'producto/plataforma/servicio';
const RUTA = 'projects/producto%2Fplataforma%2Fservicio';
const teamDoc = (repos = [GL, GL_PUBLIC], extra = {}) => ({
  version: 1, public: github('arnes'), profile: github('perfil'), operations: github('operaciones'),
  merge_suites: { repos: repos.map((repo) => ({ repo, rule: 'automatico' })) }, ...extra,
});

/**
 * Un árbol con su perfil y su team-repos.json, una casa vacía, el glab de mentira con su estado y su registro, y una
 * carpeta de historias cuyos issues van al proyecto de prueba.
 */
function mundo({ platform = { default: 'gitlab' }, estado = {}, team = teamDoc() } = {}) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  const ints = tmp('plataformas-');
  fs.cpSync(GITLAB, path.join(ints, 'gitlab'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'integrations', 'github'), path.join(ints, 'github'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify(platform ? { integrations: { platform } } : {}));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify(team));
  const state = path.join(tmp('glab-'), 'estado.json');
  fs.writeFileSync(state, JSON.stringify(estado));
  const log = path.join(path.dirname(state), 'llamadas.jsonl');
  const historias = tmp('historias-');
  fs.mkdirSync(path.join(historias, '.tycon'));
  fs.writeFileSync(path.join(historias, '.tycon', 'work-items.yaml'), `repo: ${PROYECTO}\ntype: "Historia"\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_INTEGRATIONS_DIR: ints, TYCON_TREE: tree,
    TYCON_GLAB_CMD: FAKE_GLAB, FAKE_GLAB_STATE: state, FAKE_GLAB_LOG: log };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE)$/.test(k)) delete env[k];
  const llamadas = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const guardado = () => JSON.parse(fs.readFileSync(state, 'utf8'));
  return { env, tree, historias, llamadas, guardado };
}
const pedir = (m, op, args = {}, repo = GL) => P().run(op, args, { env: m.env, repo });
const deTrabajo = (m, op, args = {}) => P().run(op, { repoDir: m.historias, ...args }, { env: m.env });

// ── la identidad en team-repos.json ──────────────────────────────────────────────────────────────────────────────────

test('T1 TeamRepos_GitlabIdentity_Valid @ac-1', () => {
  const r = TEAM.parse(JSON.stringify({ ...teamDoc([GL]), story_index: { repos: [{ repo: GL, mode: 'manual' }] } }));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(TEAM.connectorOf('gitlab'), 'gitlab');
  assert.deepStrictEqual(r.data.merge_suites.repos[0].repo, GL, 'conserva host, namespace con sus grupos y repo');
  assert.deepStrictEqual(r.data.story_index.repos[0].repo, GL);
  // los repos del propio arnés y los de las herramientas de prueba los leen piezas que identifican un repo por org y
  // project: ahí un repo de GitLab se rechaza diciendo dónde sí va, en vez de aceptarse y pisarse con otro
  for (const [doc, ruta] of [
    [{ ...teamDoc([]), operations: GL }, 'operations.platform'], [{ ...teamDoc([]), public: GL }, 'public.platform'],
    [{ ...teamDoc([]), maintainers: GL }, 'maintainers.platform'], [{ ...teamDoc([]), harness_copies: [GL] }, 'harness_copies.0.platform'],
  ]) {
    const mal = TEAM.parse(JSON.stringify(doc));
    assert.strictEqual(mal.data, null, ruta);
    const p = mal.problems.find((x) => x.path === ruta);
    assert.ok(p, `${ruta}: ${JSON.stringify(mal.problems)}`);
    assert.match(p.message, /merge_suites y en story_index/);
  }
  // una herramienta de prueba con el detalle de un repo de GitLab: antes de aceptarse sin que nadie lo lea, se rechaza
  const runner = { name: 'pytest-org', detect: 'pytest.ini', command: 'pytest {args} --junitxml={results}/r.xml', results: { format: 'junit', path: '{results}/r.xml' }, args_default: 'x', repos: [{ repo: GL, args: 'y' }] };
  const conRunner = TEAM.parse(JSON.stringify({ ...teamDoc([]), stack: { test_runners: [runner] } }));
  const todos = [...conRunner.problems, ...Object.values(conRunner.sectionProblems || {}).flat()];
  assert.ok(todos.some((x) => /test_runners\.0\.repos\.0\.repo\.platform$/.test(x.path) && /merge_suites y en story_index/.test(x.message)), JSON.stringify(todos).slice(0, 600));
  // la capa lo encuentra por su nombre, con o sin sus grupos, y elige su conector
  const m = mundo();
  for (const nombre of ['servicio', PROYECTO]) assert.deepStrictEqual(P().identityByName(nombre, { env: m.env }), GL, nombre);
  for (const repo of [PROYECTO, GL]) assert.strictEqual(P().choose('ci.read', { env: m.env, repo }).value.connector, 'gitlab');
  // y lo nombra con su namespace cuando no sabe qué hacer con él
  const sinPerfil = mundo({ platform: null });
  const desconocido = P().choose('ci.read', { env: sinPerfil.env, repo: 'otro/grupo/repo' });
  assert.strictEqual(desconocido.reason, 'sin_plataforma');
  assert.match(desconocido.detail, /otro\/grupo\/repo/);
});

test('T2 TeamRepos_GitlabNoHost_Valid @ac-2', () => {
  const r = TEAM.parse(JSON.stringify(teamDoc([GL_PUBLIC])));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(r.data.merge_suites.repos[0].repo, 'host'), false, 'el lector no inventa el host');
  // dos identidades se comparan por las claves declaradas
  assert.notStrictEqual(TEAM.identityKey(GL_PUBLIC), TEAM.identityKey({ ...GL_PUBLIC, host: 'gitlab.example.com' }));
  assert.strictEqual(TEAM.identityKey(GL), TEAM.identityKey({ ...GL, namespace: 'Producto/Plataforma' }));
});

test('T3 Gitlab_DefaultHost_FromConnector @ac-2', async () => {
  const m = mundo();
  const r = await pedir(m, 'ci.read', { branch: 'main' }, GL_PUBLIC);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const hosts = [...new Set(m.llamadas().map((l) => l.host))];
  assert.deepStrictEqual(hosts, ['gitlab.com']);
});

test('T4 TeamRepos_GitlabBadNamespace_Rejected @ac-3', () => {
  for (const namespace of ['', '/grupo', 'grupo/', 'grupo//sub', 'grupo/../sub', undefined]) {
    const repo = { ...GL };
    if (namespace === undefined) delete repo.namespace; else repo.namespace = namespace;
    const r = TEAM.parse(JSON.stringify(teamDoc([repo])));
    assert.strictEqual(r.ok, false, JSON.stringify(namespace));
    assert.strictEqual(r.data, null, 'sin datos a medias');
    const p = r.problems.find((x) => x.path === 'merge_suites.repos.0.repo.namespace');
    assert.ok(p, `${JSON.stringify(namespace)}: ${JSON.stringify(r.problems)}`);
    assert.ok(p.message.length > 3);
  }
  const malHost = TEAM.parse(JSON.stringify(teamDoc([{ ...GL, host: 'https://gitlab.example.com/x' }])));
  assert.deepStrictEqual(malHost.problems.map((x) => x.path), ['merge_suites.repos.0.repo.host']);
});

test('T5 TeamRepos_GitlabUnknownKey_Rejected @ac-3', () => {
  for (const clave of ['org', 'project']) {
    const r = TEAM.parse(JSON.stringify(teamDoc([{ ...GL, [clave]: 'acme' }])));
    assert.strictEqual(r.data, null);
    const p = r.problems.find((x) => x.path === `merge_suites.repos.0.repo.${clave}`);
    assert.ok(p, JSON.stringify(r.problems));
    assert.match(p.message, /namespace/, 'dice qué claves lleva un repo de GitLab');
  }
});

// ── el contrato ──────────────────────────────────────────────────────────────────────────────────────────────────────

const SIN_SESION = { status: 401, message: '401 Unauthorized' };

test('T6 Gitlab_Conformance_DeclaredOps @ac-4', async () => {
  const m = mundo({ estado: { fail: { 'GET projects': SIN_SESION, 'POST projects': SIN_SESION, 'PUT projects': SIN_SESION, 'GET users': SIN_SESION } } });
  for (const repo of [undefined, GL]) {
    const r = await P().conformance('gitlab', { env: m.env, repo });
    assert.deepStrictEqual(r.problems, [], JSON.stringify(r));
  }
});

test('T7 Gitlab_NoSession_SinCredencial @ac-4', async () => {
  const m = mundo({ estado: { fail: { 'GET projects': SIN_SESION } } });
  for (const [op, args] of [['ci.read', { branch: 'main' }], ['change-request.read', { number: 1 }], ['change-request.list', {}]]) {
    const r = await pedir(m, op, args);
    assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_credencial'], `${op}: ${JSON.stringify(r)}`);
    assert.match(r.detail, /glab auth login --hostname gitlab\.example\.com/);
  }
  const w = await deTrabajo(m, 'work-item.read', { id: 1 });
  assert.strictEqual(w.reason, 'sin_credencial', JSON.stringify(w));
});

test('T8 Gitlab_UndeclaredOps_NoSoportado @ac-5', async () => {
  const m = mundo();
  for (const op of ['queue.read', 'deployments.read']) {
    const r = await P().run(op, {}, { env: m.env });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_soportado'], `${op}: ${JSON.stringify(r)}`);
  }
  assert.deepStrictEqual(m.llamadas(), [], 'la capa contesta sola: glab no se entera');
});

// ── el pedido de trabajo ─────────────────────────────────────────────────────────────────────────────────────────────

test('T9 Gitlab_WorkItemCycle_Issues @ac-6', async () => {
  const m = mundo();
  const creado = await deTrabajo(m, 'work-item.create', { title: 'Una historia', description: 'El texto', tags: ['story-1.1'], epic: 12, priority: 2, estimate: { value: 16, unit: 'hours' } });
  assert.strictEqual(creado.ok, true, JSON.stringify(creado));
  const id = creado.value.id;
  assert.strictEqual(id, 1);
  assert.deepStrictEqual(creado.value.unsupported.map((u) => u.field).sort(), ['Prioridad', 'Épica']);
  assert.strictEqual(creado.value.estimateAs, 'field');
  let issue = m.guardado().issues[PROYECTO][0];
  assert.deepStrictEqual([...issue.labels].sort(), ['story-1.1', 'tipo:Historia']);
  assert.strictEqual(issue.time_estimate, 16 * 3600, 'la estimación es el tiempo estimado nativo');
  assert.match(creado.summary, /#1 creado en GitLab/);

  const cambiado = await deTrabajo(m, 'work-item.update', { id, state: 'en curso' });
  assert.deepStrictEqual([cambiado.value.changed, cambiado.value.estado, cambiado.value.previo], [true, 'en curso', 'abierto'], JSON.stringify(cambiado));
  assert.ok(m.guardado().issues[PROYECTO][0].labels.includes('estado:en curso'));

  const cerrado = await deTrabajo(m, 'work-item.close', { id, hours: 3 });
  assert.strictEqual(cerrado.ok, true, JSON.stringify(cerrado));
  assert.deepStrictEqual([cerrado.value.hours, cerrado.value.hoursAs], [3, 'field']);
  issue = m.guardado().issues[PROYECTO][0];
  assert.deepStrictEqual([issue.state, issue.total_time_spent], ['closed', 3 * 3600], 'las horas son tiempo trabajado nativo');
  assert.doesNotMatch(cerrado.summary, /como comentario/);

  const hallado = await deTrabajo(m, 'work-item.find', { tag: 'story-1.1' });
  assert.deepStrictEqual(hallado.value.ids, [1], JSON.stringify(hallado));
  const leido = await deTrabajo(m, 'work-item.read', { id });
  assert.deepStrictEqual([leido.value.estado, leido.value.cerrado], ['cerrado', true], JSON.stringify(leido));
  // todo fue al host declarado para ese proyecto, con la ruta codificada entera
  for (const l of m.llamadas()) assert.strictEqual(l.host, 'gitlab.example.com', l.ruta);
  assert.ok(m.llamadas().every((l) => l.ruta.startsWith('users') || l.ruta.startsWith(RUTA)));
  // con team-repos.json roto no se sabe en qué servidor vive el proyecto: no se manda nada al público
  const roto = mundo();
  fs.writeFileSync(path.join(roto.tree, 'team-repos.json'), JSON.stringify({ ...teamDoc(), version: 99 }));
  for (const [op, args] of [['work-item.create', { title: 'x' }], ['work-item.read', { id: 1 }], ['work-item.find', { tag: 'x' }]]) {
    const r = await P().run(op, { repoDir: roto.historias, ...args }, { env: roto.env });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], `${op}: ${JSON.stringify(r)}`);
    assert.match(r.detail, /team-repos\.json/);
  }
  assert.deepStrictEqual(roto.llamadas(), [], 'glab no se entera');
  // sin el archivo, el proyecto es del servidor público
  const sinArchivo = mundo();
  fs.rmSync(path.join(sinArchivo.tree, 'team-repos.json'));
  await P().run('work-item.read', { repoDir: sinArchivo.historias, id: 1 }, { env: sinArchivo.env });
  assert.deepStrictEqual(sinArchivo.llamadas().map((l) => l.host), ['gitlab.com']);
});

const muchos = (n, hacer) => Array.from({ length: n }, (_, i) => hacer(i + 1));

test('T10 Gitlab_WorkItemFind_AllPages @ac-6', async () => {
  const issues = muchos(150, (iid) => ({ iid, state: iid % 2 ? 'opened' : 'closed', title: `i${iid}`, labels: iid === 150 ? ['otra'] : ['story-9'] }));
  const m = mundo({ estado: { issues: { [PROYECTO]: issues } } });
  const r = await deTrabajo(m, 'work-item.find', { tag: 'story-9' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.value.ids.length, 149, 'abiertos y cerrados, de las dos páginas');
  assert.deepStrictEqual([r.value.ids[0], r.value.ids[148]], [1, 149]);
});

// ── el pedido de cambio ──────────────────────────────────────────────────────────────────────────────────────────────

const ABRIR = { sourceBranch: 'story/x', targetBranch: 'main', text: 'Un cambio\n\nCon su detalle', deleteSourceBranch: true, waitMinutes: 0, pollSeconds: 0 };

test('T11 Gitlab_ChangeRequestOpen_AutoMerge @ac-7', async () => {
  const m = mundo({ estado: { pipelines: { 'story/x': 'running' } } });
  const r = await pedir(m, 'change-request.open', ABRIR);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual([r.value.id, r.value.modo, r.value.merged, r.value.conflict], [1, 'auto', false, undefined]);
  const mr = m.guardado().mrs[PROYECTO][0];
  assert.deepStrictEqual([mr.title, mr.force_remove_source_branch, mr.merge_when_pipeline_succeeds, mr.state], ['Un cambio', true, true, 'opened']);
  // abrirlo otra vez reusa el mismo pedido
  const otra = await pedir(m, 'change-request.open', { ...ABRIR, text: 'Otro título' });
  assert.deepStrictEqual([otra.value.id, otra.value.reused], [1, true], JSON.stringify(otra));
  assert.strictEqual(m.guardado().mrs[PROYECTO].length, 1);
  // sin pipeline, espera los estados de la punta y mergea atado a ella, con commit de merge
  const sha = 'b'.repeat(40);
  const w = mundo({ estado: { shas: { 'story/x': sha }, statuses: { [`${PROYECTO}@${sha}`]: [{ id: 1, name: 'build', status: 'success', created_at: '2030-01-15T12:00:00Z' }] } } });
  const esperado = await pedir(w, 'change-request.open', ABRIR);
  assert.deepStrictEqual([esperado.ok, esperado.value && esperado.value.modo, esperado.value && esperado.value.merged], [true, 'espera-y-mergea', true], JSON.stringify(esperado));
  const mergeo = w.llamadas().find((l) => l.method === 'PUT' && /\/merge$/.test(l.ruta));
  assert.deepStrictEqual([mergeo.cuerpo.sha, mergeo.cuerpo.squash, mergeo.cuerpo.should_remove_source_branch], [sha, false, true]);
  // un trabajo que GitLab deja fallar y uno manual sin disparar no frenan a un pipeline que pasó
  const opcionales = mundo({ estado: { shas: { 'story/x': sha }, statuses: { [`${PROYECTO}@${sha}`]: [
    { id: 1, name: 'build', status: 'success', created_at: '2030-01-15T12:00:00Z' },
    { id: 2, name: 'lint-opcional', status: 'failed', allow_failure: true, created_at: '2030-01-15T12:00:00Z' },
    { id: 3, name: 'deploy-manual', status: 'manual', allow_failure: true, created_at: '2030-01-15T12:00:00Z' },
  ] } } });
  const conOpcionales = await pedir(opcionales, 'change-request.open', ABRIR);
  assert.deepStrictEqual([conOpcionales.ok, conOpcionales.value && conOpcionales.value.merged], [true, true], JSON.stringify(conOpcionales));
  // uno que falla sin ese permiso sí lo frena
  const rojo = mundo({ estado: { shas: { 'story/x': sha }, statuses: { [`${PROYECTO}@${sha}`]: [{ id: 1, name: 'build', status: 'failed', created_at: '2030-01-15T12:00:00Z' }] } } });
  const frenado = await pedir(rojo, 'change-request.open', ABRIR);
  assert.deepStrictEqual([frenado.ok, frenado.reason], [false, 'rechazado'], JSON.stringify(frenado));
  assert.match(frenado.detail, /build terminó en failed/);
  // y sin ningún estado en el tiempo de espera, queda abierto y no se dice que entró
  const nada = await pedir(mundo(), 'change-request.open', ABRIR);
  assert.deepStrictEqual([nada.ok, nada.reason], [false, 'no_medido'], JSON.stringify(nada));
});

test('Gitlab_ChangeRequestOpen_HeldRequest_IsNotTouched @T-2752', async () => {
  // «No encolar» lo retiene a propósito: volver a publicar su rama no le escribe nada. GitLab guarda el borrador en el
  // título («Draft: …»), así que uno retenido y en borrador también se reconoce
  const sha = 'b'.repeat(40);
  const pasos = [{ pipelines: { 'story/x': 'running' } }, { statuses: { [`${PROYECTO}@${sha}`]: [{ id: 1, name: 'build', status: 'success', created_at: '2030-01-15T12:00:00Z' }] } }];
  const RETENIDO = 'su título dice «No encolar»';
  const SIN_TITULO = 'no pude leer su título, y puede decir «No encolar»: sin saberlo no lo encolo';
  const titulos = [['No encolar: espera al martes', RETENIDO], ['Draft: No encolar: espera al martes', RETENIDO], ['[Draft] No encolar: espera al martes', RETENIDO],
    ['(Draft) No encolar: espera al martes', RETENIDO], ['Draft: Draft: No encolar: espera al martes', RETENIDO],
    ['[draft] (Draft)DRAFT:  No encolar: espera al martes', RETENIDO], [null, SIN_TITULO]];
  for (const [title, motivo] of titulos) {
    for (const estado of pasos) {
      const mr = { iid: 4, state: 'opened', title, description: 'el de antes', source_branch: 'story/x', target_branch: 'main', sha, has_conflicts: false, head_pipeline: estado.pipelines ? { status: 'running' } : null };
      const m = mundo({ estado: { ...estado, mrs: { [PROYECTO]: [mr] } } });
      const r = await pedir(m, 'change-request.open', ABRIR);
      assert.deepStrictEqual(m.llamadas().filter((l) => l.method !== 'GET').map((l) => `${l.method} ${l.ruta}`), [], `${title}: no escribe nada`);
      assert.deepStrictEqual(m.guardado().mrs[PROYECTO], [mr], `${title}: queda como estaba`);
      assert.deepStrictEqual([r.ok, r.reason, r.detail], [false, 'rechazado', `pedido !4: ${motivo}: no lo toqué, sigue abierto`], JSON.stringify(r));
    }
  }
});

test('Gitlab_ChangeRequestOpen_ForkRequest_IsNotTaken @T-2768', async () => {
  // dos proyectos pueden tener una rama con el mismo nombre: el pedido de una copia ajena (fork) no es el de este repo
  const deLaRama = (iid, extra) => ({ iid, state: 'opened', title: `pedido ${iid}`, description: 'el de antes', source_branch: 'story/x', target_branch: 'main', sha: 'b'.repeat(40), head_pipeline: { status: 'running' }, ...extra });
  const AJENO = deLaRama(4, { source_project_id: 99 });
  const conPedidos = (...mrs) => mundo({ estado: { pipelines: { 'story/x': 'running' }, mrs: { [PROYECTO]: mrs } } });
  const escrituras = (m) => m.llamadas().filter((l) => l.method !== 'GET').map((l) => `${l.method} ${l.ruta}`);
  const queda = (r) => [r.ok, r.value && r.value.id, r.value && r.value.reused];

  // sólo el ajeno: queda como estaba, y se abre uno propio. Tampoco lo retiene su título
  for (const title of ['el de otra persona', 'No encolar: el de otra persona']) {
    const ajeno = { ...AJENO, title };
    const m = conPedidos(ajeno);
    const r = await pedir(m, 'change-request.open', ABRIR);
    assert.deepStrictEqual(m.guardado().mrs[PROYECTO][0], ajeno, 'el ajeno queda como estaba');
    assert.deepStrictEqual(queda(r), [true, 5, false], JSON.stringify(r));
    assert.deepStrictEqual(escrituras(m), [`POST ${RUTA}/merge_requests`, `PUT ${RUTA}/merge_requests/5/merge`]);
  }

  // el ajeno primero y el propio después: se toma el propio
  const dos = conPedidos(AJENO, deLaRama(6));
  const propio = await pedir(dos, 'change-request.open', ABRIR);
  assert.deepStrictEqual(queda(propio), [true, 6, true], JSON.stringify(propio));
  assert.deepStrictEqual(escrituras(dos), [`PUT ${RUTA}/merge_requests/6`, `PUT ${RUTA}/merge_requests/6/merge`]);

  // sin saber de qué proyecto sale, o a cuál va, no se toca ni se abre otro: es un «no» con su número
  for (const falta of [{ source_project_id: null }, { target_project_id: null }, { source_project_id: null, target_project_id: null }]) {
    const dudoso = deLaRama(4, falta);
    const m = conPedidos(dudoso);
    const r = await pedir(m, 'change-request.open', ABRIR);
    assert.deepStrictEqual(escrituras(m), [], `${JSON.stringify(falta)}: no escribe nada`);
    assert.deepStrictEqual([r.ok, r.reason, r.detail], [false, 'no_medido', 'pedido !4: GitLab no dijo de qué proyecto sale, y puede ser de una copia ajena (fork) con la misma rama: no lo toqué, sigue abierto'], JSON.stringify(r));
    // con el propio a la vista, el dudoso no estorba y queda como estaba
    const conPropio = conPedidos(dudoso, deLaRama(6));
    const s = await pedir(conPropio, 'change-request.open', ABRIR);
    assert.deepStrictEqual(queda(s), [true, 6, true], JSON.stringify(s));
    assert.deepStrictEqual(conPropio.guardado().mrs[PROYECTO][0], dudoso);
  }
});

test('T12 Gitlab_ChangeRequestOpen_Conflict @ac-7', async () => {
  const m = mundo({ estado: { pipelines: { 'story/x': 'running' }, conflicts: ['story/x'] } });
  const r = await pedir(m, 'change-request.open', ABRIR);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual([r.value.id, r.value.conflict, r.value.merged], [1, true, false]);
  assert.ok(!m.llamadas().some((l) => /\/merge$/.test(l.ruta)), 'con un choque no se pide la entrada');
});

const MR = (iid, extra = {}) => ({ iid, state: 'opened', title: `pedido ${iid}`, source_branch: `rama-${iid}`, target_branch: 'main', sha: String(iid).repeat(40).slice(0, 40), author: 'ana', ...extra });

test('T13 Gitlab_ChangeRequestListReadVote @ac-7', async () => {
  const MERGED = '2030-01-10T10:00:00Z';
  const m = mundo({ estado: { mrs: { [PROYECTO]: [
    MR(1), MR(2, { draft: true, has_conflicts: true }), MR(3, { state: 'merged', merged_at: MERGED, merge_commit_sha: 'd'.repeat(40), description: 'Lo que hace.', commits: [{ message: 'fix: x\n\nCierra: T-5' }] }), MR(4, { state: 'closed' }),
  ] }, statuses: { [`${PROYECTO}@${MR(1).sha}`]: [{ id: 1, name: 'build', status: 'running', created_at: '2030-01-15T12:00:00Z' }] } } });
  const lista = await pedir(m, 'change-request.list', {});
  assert.strictEqual(lista.ok, true, JSON.stringify(lista));
  assert.deepStrictEqual(lista.value.map((p) => p.number), [1, 2], 'sólo los abiertos');
  const [uno, dos] = lista.value;
  assert.deepStrictEqual([uno.sourceBranch, uno.sourceCommit, uno.author, uno.title, uno.draft, uno.mergeState, uno.ciRunning], ['rama-1', MR(1).sha, 'ana', 'pedido 1', false, 'clean', true]);
  assert.deepStrictEqual([dos.draft, dos.mergeState, dos.ciRunning], [true, 'conflict', false]);
  const deRama = await pedir(m, 'change-request.list', { sourceBranch: 'rama-2', checks: false });
  assert.deepStrictEqual(deRama.value.map((p) => [p.number, p.ciRunning]), [[2, null]]);

  const entro = await pedir(m, 'change-request.read', { number: 3 });
  assert.deepStrictEqual(entro.value, { number: 3, state: 'merged', draft: false, autoComplete: false, inQueue: false, mergedAt: MERGED, mergeCommit: 'd'.repeat(40), title: 'pedido 3', commitMessages: ['fix: x\n\nCierra: T-5'] });
  assert.strictEqual((await pedir(m, 'change-request.read', { number: 4 })).value.state, 'closed');
  const abierto = (await pedir(m, 'change-request.read', { number: 1 })).value;
  assert.deepStrictEqual([abierto.state, abierto.commitMessages], ['open', null], 'los commits se leen sólo de uno que entró');
  const noEsta = await pedir(m, 'change-request.read', { number: 99 });
  assert.deepStrictEqual([noEsta.ok, noEsta.reason], [false, 'no_encontrado'], JSON.stringify(noEsta));

  const voto = await pedir(m, 'change-request.vote', { number: 1, vote: 'approve' });
  assert.deepStrictEqual([voto.ok, voto.value && voto.value.number, voto.value && voto.value.vote], [true, 1, 'approve'], JSON.stringify(voto));
  assert.strictEqual(m.guardado().mrs[PROYECTO][0].approved, true);
  const otroVoto = await pedir(m, 'change-request.vote', { number: 1, vote: 'reject' });
  assert.strictEqual(otroVoto.reason, 'no_soportado', JSON.stringify(otroVoto));
});

// ── la CI ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T14 Gitlab_CiRead_FromCommitStatuses @ac-8', async () => {
  const s = (id, name, status, hora) => ({ id, name, status, created_at: `2030-01-15T${hora}:00:00Z` });
  const m = mundo({ estado: { statuses: {
    [`${PROYECTO}@bien`]: [s(1, 'build', 'success', '10'), s(2, 'pruebas', 'success', '10')],
    [`${PROYECTO}@corre`]: [s(1, 'build', 'success', '10'), s(2, 'pruebas', 'running', '10')],
    [`${PROYECTO}@mal`]: [s(1, 'build', 'failed', '10'), s(2, 'pruebas', 'success', '10')],
    // el mismo contexto dos veces: vale el más nuevo, venga en el orden que venga
    [`${PROYECTO}@repetido`]: [s(1, 'build', 'failed', '10'), s(2, 'build', 'success', '11')],
    [`${PROYECTO}@repetido-al-reves`]: [s(2, 'build', 'failed', '11'), s(1, 'build', 'success', '10')],
    // un trabajo que GitLab deja fallar y uno manual sin disparar: el pipeline de esa punta pasó
    [`${PROYECTO}@opcionales`]: [s(1, 'build', 'success', '10'), { ...s(2, 'lint-opcional', 'failed', '10'), allow_failure: true }, { ...s(3, 'deploy-manual', 'manual', '10'), allow_failure: true }],
    [`${PROYECTO}@cancelado`]: [s(1, 'build', 'canceled', '10')],
    [`${PROYECTO}@en-cola`]: [s(1, 'build', 'success', '10'), s(2, 'despues', 'scheduled', '10')],
  }, shas: { 'story/x': 'mal', rara: '..' }, gone: ['borrada'] } });
  const estado = async (commit) => { const r = await pedir(m, 'ci.read', { commit }); assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.value; };
  assert.deepStrictEqual(await estado('bien'), { state: 'succeeded', stages: [{ pipeline: null, name: 'build', result: 'success' }, { pipeline: null, name: 'pruebas', result: 'success' }] });
  assert.strictEqual((await estado('corre')).state, 'running');
  assert.strictEqual((await estado('corre')).stages.find((x) => x.name === 'pruebas').result, null, 'lo que no terminó no tiene resultado');
  assert.strictEqual((await estado('mal')).state, 'failed');
  assert.deepStrictEqual(await estado('repetido'), { state: 'succeeded', stages: [{ pipeline: null, name: 'build', result: 'success' }] });
  assert.strictEqual((await estado('repetido-al-reves')).state, 'failed');
  const opcionales = await estado('opcionales');
  assert.strictEqual(opcionales.state, 'succeeded');
  assert.deepStrictEqual(opcionales.stages.map((x) => x.result), ['success', 'failed', 'manual'], 'cada etapa conserva su resultado');
  assert.strictEqual((await estado('cancelado')).state, 'failed');
  assert.strictEqual((await estado('en-cola')).state, 'running');
  assert.deepStrictEqual(await estado('sin-nada'), { state: 'none', stages: [] });
  // por rama: GitLab da los estados de un commit, y con el nombre de una rama contesta una lista vacía; la rama se
  // resuelve primero a su commit
  const porRama = await pedir(m, 'ci.read', { branch: 'story/x' });
  assert.deepStrictEqual([porRama.ok, porRama.value && porRama.value.state], [true, 'failed'], JSON.stringify(porRama));
  const rutas = m.llamadas().map((l) => l.ruta);
  assert.ok(rutas.includes(`${RUTA}/repository/commits/story%2Fx`), 'pide el commit de la rama');
  assert.ok(!rutas.some((r) => r.startsWith(`${RUTA}/repository/commits/story%2Fx/statuses`)), 'y no los estados por el nombre de la rama');
  // una rama que no está no es «ninguna CI»
  const noEsta = await pedir(m, 'ci.read', { branch: 'borrada' });
  assert.deepStrictEqual([noEsta.ok, noEsta.reason], [false, 'no_encontrado'], JSON.stringify(noEsta));
  // lo que el servidor devuelve como commit va en la ruta siguiente: algo que no puede ser un commit no se usa
  const rara = await pedir(m, 'ci.read', { branch: 'rara' });
  assert.deepStrictEqual([rara.ok, rara.reason], [false, 'no_medido'], JSON.stringify(rara));
  // y un control que lo lee concluye lo mismo que con cualquier otra plataforma
  const { verdictOf } = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));
  assert.deepStrictEqual([verdictOf(await pedir(m, 'ci.read', { commit: 'bien' })), verdictOf(await pedir(m, 'ci.read', { commit: 'corre' }))], ['verde', 'corriendo']);
});

test('T15 Gitlab_ReadCut_NoMedido @ac-9', async () => {
  const CAIDA = { status: 500, message: '500 Internal Server Error', page: 2 };
  const estado = {
    issues: { [PROYECTO]: muchos(120, (iid) => ({ iid, state: 'opened', title: `i${iid}`, labels: ['story-9'], assignees: ['ana'] })) },
    mrs: { [PROYECTO]: muchos(120, (n) => MR(1000 + n)) },
    statuses: { [`${PROYECTO}@punta`]: muchos(120, (id) => ({ id, name: `c${id}`, status: 'success', created_at: '2030-01-15T10:00:00Z' })) },
    users: { ana: 7 },
    fail: { [`GET ${RUTA}/issues`]: CAIDA, [`GET ${RUTA}/merge_requests`]: CAIDA, [`GET ${RUTA}/repository/commits`]: CAIDA },
  };
  const m = mundo({ estado });
  const cortadas = [
    await deTrabajo(m, 'work-item.find', { tag: 'story-9' }),
    await pedir(m, 'change-request.list', { checks: false }),
    await pedir(m, 'assigned.list', {}),
    await pedir(m, 'ci.read', { commit: 'punta' }),
  ];
  for (const r of cortadas) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r).slice(0, 300));
    assert.strictEqual(r.value, undefined, 'nunca la lista cortada');
    assert.ok(r.detail.length > 5);
  }
  // un error del servidor en la primera página tampoco es una lista vacía
  const caido = mundo({ estado: { fail: { 'GET projects': { status: 502, message: '502 Bad Gateway' } } } });
  for (const r of [await pedir(caido, 'change-request.list', {}), await pedir(caido, 'assigned.list', {}), await pedir(caido, 'ci.read', { branch: 'main' }), await deTrabajo(caido, 'work-item.find', { tag: 'x' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  }
  // el tope de pedidos en una lectura, igual
  const tope = mundo({ estado: { fail: { 'GET projects': { status: 429, message: '429 Too Many Requests' } } } });
  for (const r of [await pedir(tope, 'change-request.list', {}), await pedir(tope, 'assigned.list', {}), await pedir(tope, 'ci.read', { branch: 'main' }), await deTrabajo(tope, 'work-item.find', { tag: 'x' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  }
});

// ── el remoto ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T16 Gitlab_RemoteIdentity_DeclaredHostOnly @ac-10 @ac-2', () => {
  const C = require(path.join(GITLAB, 'scripts', 'connector.js'));
  const declarados = [GL, GL_PUBLIC];
  for (const url of [
    'git@gitlab.example.com:producto/plataforma/servicio.git', 'ssh://git@gitlab.example.com:2222/producto/plataforma/servicio.git',
    'https://gitlab.example.com/producto/plataforma/servicio.git', 'https://usuario:clave@GitLab.Example.com/Producto/Plataforma/servicio',
    'git@gitlab.example.com:/producto/plataforma/servicio.git',
  ]) assert.deepStrictEqual(C.identityFromRemote(url, declarados), GL, url);
  // otro repo del mismo host declarado: la identidad sale de la dirección
  assert.deepStrictEqual(C.identityFromRemote('git@gitlab.example.com:otro/grupo/mas/repo.git', declarados), { platform: 'gitlab', host: 'gitlab.example.com', namespace: 'otro/grupo/mas', repo: 'repo' });
  // el declarado sin host vuelve sin host
  assert.deepStrictEqual(C.identityFromRemote('git@gitlab.com:grupo/web.git', declarados), GL_PUBLIC);
  // otro repo del servidor público, sin declarar: trae el servidor de su dirección, para que no se lo tome por un repo
  // de servidor desconocido (con un servidor propio declarado, uno sin host se rechaza)
  assert.deepStrictEqual(C.identityFromRemote('https://gitlab.com/grupo/otro.git', declarados), { platform: 'gitlab', host: 'gitlab.com', namespace: 'grupo', repo: 'otro' });
  // un host que nadie declaró, o una dirección sin grupo, no es de esta plataforma
  for (const url of ['https://gitlab.otro.example/producto/plataforma/servicio.git', 'git@gitlab.example.com:servicio.git', 'https://gitlab.com/grupo/web.git', '', '/una/carpeta']) {
    assert.strictEqual(C.identityFromRemote(url, [GL]), null, url);
  }
  // por la capa: lee los declarados de team-repos.json y le pregunta al conector
  const m = mundo();
  assert.deepStrictEqual(P().identityOfRemoteUrl('https://gitlab.example.com/producto/plataforma/servicio.git', { env: m.env }), GL);
  assert.strictEqual(P().identityOfRemoteUrl('https://gitlab.otro.example/producto/plataforma/servicio.git', { env: m.env }), null);
  assert.strictEqual(P().identityOfRemoteUrl('https://gitlab.example.com/a/b.git', { env: mundo({ team: teamDoc([]) }).env }), null, 'sin ningún repo de GitLab declarado');
  assert.deepStrictEqual(P().identityFromRemote({ host: 'platform', identity: GL }), GL);
  // «no pude mirar» no es «no es de ninguna»: un archivo que no valida o un conector que falla se dicen
  const roto = mundo();
  fs.writeFileSync(path.join(roto.tree, 'team-repos.json'), JSON.stringify({ ...teamDoc(), version: 99 }));
  assert.throws(() => P().identityOfRemoteUrl('https://gitlab.example.com/producto/plataforma/servicio.git', { env: roto.env }), /team-repos\.json/);
  const sinConector = mundo();
  fs.writeFileSync(path.join(sinConector.env.TYCON_INTEGRATIONS_DIR, 'gitlab', 'scripts', 'connector.js'), 'module.exports = { run() {}, identityFromRemote() { throw new Error("roto"); } };\n');
  assert.throws(() => P().identityOfRemoteUrl('https://gitlab.example.com/producto/plataforma/servicio.git', { env: sinConector.env }), /el conector gitlab/);
});

const gitEnv = () => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) env[k] = v;
  return Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid' });
};
/** Un clon de laboratorio cuyo `origin` es sólo una dirección, con la configuración de merge que se le pase. */
function clon(url, config) {
  const dir = tmp('clon-');
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', dir], { env: gitEnv() });
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url], { env: gitEnv() });
  if (config) { fs.mkdirSync(path.join(dir, '.tycon')); fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), config); }
  return dir;
}

test('T17 MergePr_GitlabRemote_UsesConnector @ac-10', () => {
  const M = require(path.join(ROOT, 'scripts', 'tools', 'merge-pr.js'));
  const espia = () => { const f = (args) => { f.calls.push(args); return { status: 1, stdout: '', stderr: 'no se le pregunta' }; }; f.calls = []; return f; };
  const con = (team) => ({ env: gitEnv(), az: espia(), gh: espia(), teamRepos: () => TEAM.parse(JSON.stringify(team)) });
  const PR = 'merge:\n  mode: pr\n  check: "validacion"\n';
  const dir = clon('git@gitlab.example.com:producto/plataforma/servicio.git', PR);
  // con la regla automatico y un pipeline declarado: la pregunta «qué exige la rama» no va a la CLI de otra plataforma
  const declarado = { ...teamDoc([]), merge_suites: { repos: [{ repo: GL, rule: 'automatico', full_tests_pipeline: 'build' }] } };
  const deps = con(declarado);
  const p = M.plan({ repo: dir, source: 'story/x', target: 'main' }, deps);
  assert.strictEqual(p.code, 0, JSON.stringify(p));
  assert.deepStrictEqual([p.host, p.mode, p.step], ['platform', 'pr', '9b'], JSON.stringify(p));
  assert.deepStrictEqual(p.repo, GL, 'el plan trae la identidad para el paso del pedido de cambio');
  assert.deepStrictEqual([p.suites, p.suitesRule, p.platform.answer], ['machine', 'automatico', 'could-not-ask'], JSON.stringify(p));
  assert.deepStrictEqual([deps.az.calls, deps.gh.calls], [[], []]);
  // con confiar-en-el-servidor va por pedido igual, diciendo que no se pudo confirmar
  const confia = con({ ...teamDoc([]), merge_suites: { repos: [{ repo: GL, rule: 'confiar-en-el-servidor' }] } });
  const c = M.plan({ repo: clon('https://gitlab.example.com/producto/plataforma/servicio.git'), source: 'story/x', target: 'main' }, confia);
  assert.deepStrictEqual([c.host, c.mode, c.step, c.suites], ['platform', 'pr', '9b', 'server'], JSON.stringify(c));
  assert.match(c.suitesReason, /no pude confirmar/);
  assert.deepStrictEqual([confia.az.calls, confia.gh.calls], [[], []]);
  // un host que nadie declaró sigue siendo de otro servidor: empuje directo
  const otro = M.plan({ repo: clon('https://gitlab.otro.example/producto/plataforma/servicio.git', PR), source: 'story/x', target: 'main' }, con(declarado));
  assert.deepStrictEqual([otro.host, otro.step, otro.repo], ['other', '9', undefined], JSON.stringify(otro));
  // y sin team-repos.json, también
  const sin = M.plan({ repo: dir, source: 'story/x', target: 'main' }, { env: gitEnv(), az: espia(), gh: espia(), teamRepos: () => ({ absent: true }) });
  assert.deepStrictEqual([sin.code, sin.host, sin.step], [0, 'other', '9']);
  // con el archivo ilegible no se sabe si el remoto es de una plataforma declarada: con el merge por pedido no se baja
  // a empuje directo; con el merge por empuje, nada cambia
  const ilegible = { env: gitEnv(), az: espia(), gh: espia(), teamRepos: () => ({ ok: false, data: null, problems: [{ path: 'version', message: 'no es 1' }] }) };
  const duda = M.plan({ repo: dir, source: 'story/x', target: 'main' }, ilegible);
  assert.strictEqual(duda.code, 2, JSON.stringify(duda));
  assert.match(duda.reason, /no sé si origin .* es de una plataforma que la organización declara: team-repos\.json: version: no es 1/);
  const empuja = M.plan({ repo: clon('git@gitlab.example.com:producto/plataforma/servicio.git'), source: 'story/x', target: 'main' }, ilegible);
  assert.deepStrictEqual([empuja.code, empuja.host, empuja.mode, empuja.step], [0, 'other', 'push', '9'], JSON.stringify(empuja));
});

test('T21 StoryIndex_GitlabRemote_ReadsMode @ac-10', () => {
  const archivo = path.join(tmp('equipo-'), 'team-repos.json');
  fs.writeFileSync(archivo, JSON.stringify({ ...teamDoc([GL]), story_index: { repos: [{ repo: GL, mode: 'generated' }] } }));
  const modo = (url) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'story-index.js'), '--repo', clon(url), '--mode', '--team-repos', archivo], { encoding: 'utf8', env: gitEnv() });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim();
  };
  assert.strictEqual(modo('git@gitlab.example.com:producto/plataforma/servicio.git'), 'generated');
  assert.strictEqual(modo('https://gitlab.example.com/producto/plataforma/servicio.git'), 'generated');
  assert.strictEqual(modo('https://gitlab.otro.example/producto/plataforma/servicio.git'), 'manual');
  assert.strictEqual(modo('git@gitlab.example.com:producto/plataforma/otro.git'), 'manual', 'un repo sin entrada en story_index');
});

// ── la neutralidad del núcleo ────────────────────────────────────────────────────────────────────────────────────────

test('T18 Core_Neutrality_StillGreen @ac-11', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'check-core-neutrality.js'), '--repo', ROOT], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const manifiesto = JSON.parse(fs.readFileSync(path.join(GITLAB, 'integration.json'), 'utf8'));
  for (const t of ['glab mr create --fill', 'glab api projects/1', 'glab issue close 3', 'https://gitlab.com/grupo/repo', 'un host /api/v4/projects']) {
    assert.ok(manifiesto.hardSignals.some((s) => new RegExp(s).test(t)), `ninguna señal declarada reconoce «${t}»`);
  }
  // la capa reconoce los comandos crudos del conector, también por sus alias (que el freno de guardar los pase por la
  // ventana lo mide T19)
  for (const cmd of ['glab mr create --fill', 'glab mr new', 'glab mr merge 5', 'glab mr accept 5', 'glab issue create -t x', 'glab issue new -t x', 'glab issue close 3']) {
    assert.strictEqual(P().rawCommandOf(cmd), 'gitlab', cmd);
  }
  assert.strictEqual(P().rawCommandOf('glab mr view 5'), null, 'una lectura no es un comando que la capa reemplaza');
  // ninguna casa hoy con una línea del núcleo: la lista de permitidos no nombra a GitLab
  const lista = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'neutrality-allowlist.json'), 'utf8'));
  assert.ok(!JSON.stringify(lista.entries).toLowerCase().includes('gitlab'));
});

// 🔴 Falla con: un pedido de GitLab escrito a mano (`glab mr create`, `glab mr merge`) que el freno de guardar no lee
// como pedido, y que en una corrida sale sin pasar por la ventana de la persona; o un issue o una lectura que sí pasa
test('T19 Gitlab_RawChangeRequest_SaveBrakeAsks @ac-11', () => {
  const freno = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'));
  const pedidos = (cmd) => freno.comandosQueGuardan(cmd, os.tmpdir()).filter((c) => c.tipo === 'pr');
  for (const [cmd, forma] of [['glab mr create --fill', 'glab mr create'], ['glab mr new -t x', 'glab mr new'], ['glab mr merge 5', 'glab mr merge'], ['glab mr accept 5', 'glab mr accept'], ['glab -R grupo/repo mr create --fill', 'glab mr create']]) {
    assert.deepStrictEqual(pedidos(cmd).map((c) => c.forma), [forma], cmd);
  }
  for (const cmd of ['glab issue create -t x', 'glab issue close 3', 'glab mr view 5', 'glab mr list']) {
    assert.deepStrictEqual(pedidos(cmd), [], `${cmd}: no crea ni junta un pedido`);
  }
  // el programa escondido en una variable: no se sabe qué corre, y una palabra de pedido lo vuelve opaco (pide la
  // ventana), como `$X pr create`
  for (const cmd of ['$X mr create --fill', 'V=glab; $V mr merge 1']) {
    assert.ok(freno.comandosQueGuardan(cmd, os.tmpdir()).some((c) => c.opaco), cmd);
  }
});

test('T20 Gitlab_NestedNamespace_EncodedPath @ac-13', async () => {
  const A = require(path.join(GITLAB, 'scripts', 'glab-api.js'));
  assert.strictEqual(A.projectPath(GL), RUTA);
  assert.strictEqual(A.projectPath({ namespace: 'grupo', repo: 'web.site' }), 'projects/grupo%2Fweb.site');
  for (const mal of [{ namespace: 'a/../b', repo: 'x' }, { namespace: '', repo: 'x' }, { namespace: 'a', repo: 'x/y' }, { namespace: 'a', repo: '-x' }, { org: '..', repo: 'x' }, { repo: 'x' }, null]) {
    assert.strictEqual(A.projectPath(mal), null, JSON.stringify(mal));
  }
  // un repo sin declarar que llega por su nombre: con dos tramos o con más, va al mismo proyecto
  const porDefecto = mundo({ team: teamDoc([]) });
  for (const [nombre, ruta] of [['grupo/proyecto', 'projects/grupo%2Fproyecto'], ['grupo/sub/proyecto', 'projects/grupo%2Fsub%2Fproyecto']]) {
    const r = await P().run('ci.read', { branch: 'main' }, { env: porDefecto.env, repo: nombre });
    assert.strictEqual(r.ok, true, `${nombre}: ${JSON.stringify(r)}`);
    assert.ok(porDefecto.llamadas().some((l) => l.host === 'gitlab.com' && l.ruta.startsWith(`${ruta}/`)), nombre);
  }
  const m = mundo();
  await pedir(m, 'change-request.read', { number: 1 });
  const [llamada] = m.llamadas();
  assert.deepStrictEqual([llamada.host, llamada.ruta], ['gitlab.example.com', `${RUTA}/merge_requests/1`]);
  // un host con forma de opción no llega a la línea de comandos
  const r = await pedir(m, 'change-request.read', { number: 1 }, { ...GL, host: '--evil' });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
});

// ── lo asignado, y lo que no es una respuesta vacía ──────────────────────────────────────────────────────────────────

test('T22 Gitlab_AssignedList_IssuesAndMergeRequests @ac-14', async () => {
  const m = mundo({ estado: { users: { ana: 7, beto: 8 },
    issues: { [PROYECTO]: [
      { iid: 1, state: 'opened', title: 'con dos', assignees: ['ana', 'beto'] }, { iid: 2, state: 'opened', title: 'sin nadie' },
      { iid: 3, state: 'closed', title: 'cerrado', assignees: ['ana'] },
    ] },
    mrs: { [PROYECTO]: [MR(10, { assignees: ['Beto'] }), MR(11), MR(12, { state: 'merged', assignees: ['ana'] })] } } });
  const r = await pedir(m, 'assigned.list', {});
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.map((f) => [f.tipo, f.id, f.asignado]), [['issue', 1, 'ana'], ['issue', 1, 'beto'], ['merge request', 10, 'beto']]);
  for (const f of r.value) assert.deepStrictEqual(Object.keys(f).sort(), ['asignado', 'enlace', 'estado', 'id', 'tipo', 'titulo']);
  assert.deepStrictEqual([r.value[0].titulo, r.value[0].estado], ['con dos', 'open']);
  assert.match(r.value[2].enlace, /merge_requests\/10$/);
});

// ── Historia 1.7: los pedidos abiertos y lo asignado con la credencial de la fuente, por HTTP directo ────────────────
// La noche del tablero no tiene glab: con `args.credential`, change-request.list y assigned.list leen la API v4 por HTTP
// (gitlab-http.js), con el token en la cabecera, contra el servidor del repo. El laboratorio es un servidor https propio
// (certificado de una corrida); el conector corre en un proceso aparte, con NODE_EXTRA_CA_CERTS y un glab que no está.
test('T14 Conector_PedidosConCredencial @story-1.7 @ac-5 @ac-6 — con la credencial, por HTTP y sin glab', async (t) => {
  const https = require('https');
  const { spawn } = require('child_process');
  const d = tmp('gl-17-t14-');
  const key = path.join(d, 'key.pem'); const crt = path.join(d, 'cert.pem');
  const o = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { encoding: 'utf8' });
  if (o.status !== 0) { if (process.env.CI) assert.fail(`sin openssl no hay laboratorio https: ${o.stderr}`); t.skip('no medido: sin openssl no hay laboratorio https'); return; }
  const TOKEN = `tok-${require('crypto').randomBytes(6).toString('hex')}`;
  const P17 = 'grupo%2Fsub%2Fweb';
  const pedidos = [];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, (req, res) => {
    const u = new URL(req.url, 'https://localhost');
    pedidos.push({ path: req.url.split('?')[0], token: req.headers['private-token'] });
    if (req.headers['private-token'] !== TOKEN) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"message":"401 Unauthorized"}'); return; }
    const pagina = Number(u.searchParams.get('page') || '1');
    const json = (lista, siguiente = '') => { res.writeHead(200, { 'content-type': 'application/json', 'x-next-page': siguiente }); res.end(JSON.stringify(lista)); };
    if (req.url.startsWith(`/api/v4/projects/${P17}/merge_requests?`)) {
      // dos páginas: la lectura sigue la cabecera de la siguiente
      if (pagina === 1) return json([{ iid: 7, state: 'opened', draft: false, merge_when_pipeline_succeeds: false, has_conflicts: false, detailed_merge_status: 'mergeable', source_branch: 'rama-7', sha: 'a'.repeat(40), created_at: '2026-09-10T10:00:00Z', title: 'pedido 7', author: { username: 'Ana' }, assignees: [{ username: 'Beto' }], web_url: 'https://gitlab.example/grupo/sub/web/-/merge_requests/7' }], '2');
      return json([{ iid: 8, state: 'opened', draft: true, source_branch: 'rama-8', sha: 'b'.repeat(40), created_at: '2026-09-11T10:00:00Z', title: 'pedido 8', author: { username: 'carla' }, assignees: [], web_url: 'https://gitlab.example/grupo/sub/web/-/merge_requests/8' }]);
    }
    if (req.url.startsWith(`/api/v4/projects/${P17}/issues?`)) return json([{ iid: 3, state: 'opened', title: 'issue 3', assignees: [{ username: 'Ana' }], web_url: 'https://gitlab.example/grupo/sub/web/-/issues/3' }]);
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const m = mundo();
    const env = { ...m.env, NODE_EXTRA_CA_CERTS: crt, TYCON_GITLAB_PORT: String(server.address().port), TYCON_GLAB_CMD: path.join(d, 'no-esta', 'glab') };
    const repo = JSON.stringify({ platform: 'gitlab', host: 'localhost', namespace: 'grupo/sub', repo: 'web' });
    const correr = (op, args) => new Promise((resolve) => {
      const c = spawn(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'), op, '--repo', repo, '--args', JSON.stringify(args)], { env });
      let out = ''; let err = '';
      c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { err += b; });
      c.on('close', (code) => { const i = out.lastIndexOf('\n{'); resolve({ code, out, err, r: JSON.parse(i >= 0 ? out.slice(i + 1) : out.slice(out.indexOf('{'))) }); });
    });
    const lista = await correr('change-request.list', { checks: false, credential: TOKEN });
    assert.strictEqual(lista.r.ok, true, `${lista.out} ${lista.err}`);
    assert.deepStrictEqual(lista.r.value.map((p) => [p.number, p.draft, p.author, p.sourceBranch, p.createdAt, p.ciRunning]), [[7, false, 'ana', 'rama-7', '2026-09-10T10:00:00Z', null], [8, true, 'carla', 'rama-8', '2026-09-11T10:00:00Z', null]], 'las dos páginas');
    assert.strictEqual(lista.r.value[0].url, 'https://gitlab.example/grupo/sub/web/-/merge_requests/7', 'el enlace del pedido');
    const asig = await correr('assigned.list', { credential: TOKEN });
    assert.strictEqual(asig.r.ok, true, `${asig.out} ${asig.err}`);
    assert.deepStrictEqual(asig.r.value.map((f) => [f.tipo, f.id, f.asignado]), [['issue', 3, 'ana'], ['merge request', 7, 'beto']]);
    assert.ok(pedidos.length >= 4 && pedidos.every((p) => p.token === TOKEN && p.path.startsWith(`/api/v4/projects/${P17}/`)), `por HTTP, con el token en la cabecera: ${JSON.stringify(pedidos.map((p) => p.path))}`);
    for (const x of [lista, asig]) assert.ok(!x.out.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n').includes(TOKEN) && !x.err.includes(TOKEN), 'el token no sale');
    // una credencial que el servidor rechaza es un «no» del contrato, nunca una lista vacía
    const mala = await correr('change-request.list', { checks: false, credential: 'otro' });
    assert.deepStrictEqual([mala.r.ok, mala.r.reason], [false, 'rechazado'], JSON.stringify(mala.r));
  } finally { await new Promise((r) => server.close(r)); }
});

test('T23 Gitlab_NoBinaryOrNoNetwork_NotEmpty @ac-15', async () => {
  const m = mundo();
  m.env.TYCON_GLAB_CMD = path.join(m.tree, 'no-esta', 'glab');
  for (const r of [await pedir(m, 'change-request.list', {}), await pedir(m, 'ci.read', { branch: 'main' }), await deTrabajo(m, 'work-item.find', { tag: 'x' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
    assert.match(r.detail, /no se pudo ejecutar/);
  }
  const sinRed = mundo({ estado: { fail: { 'GET projects': { red: true }, 'POST projects': { red: true } } } });
  for (const r of [await pedir(sinRed, 'change-request.list', {}), await pedir(sinRed, 'assigned.list', {}), await pedir(sinRed, 'change-request.read', { number: 1 }),
    await deTrabajo(sinRed, 'work-item.create', { title: 'x' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'red'], JSON.stringify(r));
  }
  // una conexión que se corta al mergear tampoco es «GitLab lo rechazó»: no se sabe si entró
  const sha = 'e'.repeat(40);
  const cortada = mundo({ estado: { shas: { 'story/x': sha }, statuses: { [`${PROYECTO}@${sha}`]: [{ id: 1, name: 'build', status: 'success', created_at: '2030-01-15T12:00:00Z' }] },
    fail: { [`PUT ${RUTA}/merge_requests/1/merge`]: { red: 'ERROR: Get "https://gitlab.example.com/api": read tcp 10.0.0.2:51716->10.0.0.1:443: read: connection reset by peer' } } } });
  const m2 = await pedir(cortada, 'change-request.open', ABRIR);
  assert.deepStrictEqual([m2.ok, m2.reason], [false, 'red'], JSON.stringify(m2));
  assert.match(m2.detail, /pedido !1/);
  for (const texto of ['dial tcp 10.0.0.1:443: connect: connection refused', 'net/http: TLS handshake timeout', 'context deadline exceeded', 'Post "x": EOF']) {
    const caida = mundo({ estado: { fail: { 'GET projects': { red: texto } } } });
    const r = await pedir(caida, 'change-request.read', { number: 1 });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'red'], `${texto}: ${JSON.stringify(r)}`);
  }
});

// ── un repo sin declarar, el skill de merge y el lector del repo de la capa ─────────────────────────────────────────

test('T24 Gitlab_UndeclaredRepo_DeclaredHosts_Refused @ac-2', async () => {
  // team-repos.json declara un repo con su propio servidor: uno sin declarar no se manda al público
  const m = mundo();
  const otro = { platform: 'gitlab', namespace: 'otro', repo: 'x' };
  const rechazado = (r, quien) => {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma'], `${quien}: ${JSON.stringify(r)}`);
    assert.match(r.detail, /otro\/x/, quien);
    assert.match(r.detail, /team-repos\.json/, quien);
    assert.match(r.detail, /host/, quien);
  };
  rechazado(await pedir(m, 'ci.read', { branch: 'main' }, otro), 'por su identidad');
  rechazado(await pedir(m, 'change-request.list', {}, 'otro/x'), 'por su nombre');
  fs.writeFileSync(path.join(m.historias, '.tycon', 'work-items.yaml'), 'repo: otro/x\ntype: "Historia"\n');
  rechazado(await deTrabajo(m, 'work-item.create', { title: 'Una historia' }), 'como proyecto de los issues');
  assert.deepStrictEqual(m.llamadas(), [], 'glab no se llama');
  // con su servidor explícito va a ese servidor
  const r = await pedir(m, 'ci.read', { branch: 'main' }, { ...otro, host: 'gitlab.otro.example' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual([...new Set(m.llamadas().map((l) => l.host))], ['gitlab.otro.example']);
  // pedido por su nombre con el servidor en la mano: va a ese servidor, aunque el nombre esté declarado en otro
  const conHost = await pedir(m, 'change-request.list', { checks: false }, JSON.stringify({ namespace: 'producto/plataforma', repo: 'servicio', host: 'gitlab.otro.example' }));
  assert.strictEqual(conHost.ok, true, JSON.stringify(conHost));
  assert.strictEqual(m.llamadas().at(-1).host, 'gitlab.otro.example');
  // el mismo proyecto declarado en dos servidores: pedido por su nombre es un «no», en cualquier orden del archivo
  const B = { ...GL, host: 'gitlab.b.example' };
  for (const orden of [[GL, B], [B, GL], [GL_PUBLIC, { ...GL_PUBLIC, host: 'gitlab.b.example' }]]) {
    const dos = mundo({ team: teamDoc(orden) });
    const r2 = await pedir(dos, 'change-request.list', { checks: false }, `${orden[0].namespace}/${orden[0].repo}`);
    assert.deepStrictEqual([r2.ok, r2.reason], [false, 'rechazado'], JSON.stringify(r2));
    assert.match(r2.detail, /más de un servidor/);
    assert.deepStrictEqual(dos.llamadas(), []);
  }
  // un repo de GitLab declarado sólo en story_index también se encuentra por su nombre
  const indice = mundo({ platform: { default: 'github' }, team: teamDoc([], { story_index: { repos: [{ repo: GL, mode: 'manual' }] } }) });
  const ri = await pedir(indice, 'change-request.list', { checks: false }, PROYECTO);
  assert.strictEqual(ri.ok, true, JSON.stringify(ri));
  assert.ok(indice.llamadas().some((l) => l.host === 'gitlab.example.com' && l.ruta.startsWith(`${RUTA}/`)));
  // un remoto del público sin declarar trae su servidor, y con un servidor propio declarado no se rechaza
  const remoto = P().identityOfRemoteUrl('git@gitlab.com:grupo/otro.git', { env: m.env });
  const rr = await pedir(m, 'ci.read', { branch: 'main' }, remoto);
  assert.strictEqual(rr.ok, true, JSON.stringify(rr));
  assert.strictEqual(m.llamadas().at(-1).host, 'gitlab.com');
  // sin ningún servidor declarado, el público sigue valiendo
  const publico = mundo({ team: teamDoc([GL_PUBLIC]) });
  const p = await pedir(publico, 'ci.read', { branch: 'main' }, otro);
  assert.strictEqual(p.ok, true, JSON.stringify(p));
  assert.deepStrictEqual([...new Set(publico.llamadas().map((l) => l.host))], ['gitlab.com']);
});

test('T25 MergeSkill_PlatformHost_StepUsesPlanRepo @ac-16', () => {
  const STEPS = path.join(ROOT, 'skills', 'tycon-merge-to-main', 'steps');
  const cero = fs.readFileSync(path.join(STEPS, 'step-00-preflight.md'), 'utf8');
  const nueveB = fs.readFileSync(path.join(STEPS, 'step-09b-create-change-request.md'), 'utf8');
  assert.match(cero, /`platform`[^\n]*`9b`|`9b`[^\n]*`platform`/, 'el paso 0 dice que 9b también es el de host platform');
  // el renglón de host platform de la lista del --repo usa el campo repo del plan, no un placeholder armado a mano
  const renglon = nueveB.split('\n').find((l) => /^- .*host `platform`/.test(l) || /^- Una plataforma por la capa/.test(l));
  assert.ok(renglon, 'el 9b trae el renglón del --repo de host platform');
  assert.match(renglon, /`repo` del plan/);
  for (const [nombre, texto] of [['paso 0', cero], ['paso 9b', nueveB]]) {
    assert.doesNotMatch(texto, /\bglab\b|gitlab/i, `${nombre}: no nombra comandos ni la plataforma`);
  }
});

test('T26 RepoOf_NestedRepo_LayerReader @ac-17', () => {
  assert.deepStrictEqual(P().repoOf('acme/portal'), { org: 'acme', repo: 'portal' }, 'el lector de la capa se exporta');
  // una barra al final no cambia de repo
  assert.deepStrictEqual(P().repoOf(`${PROYECTO}/`), { namespace: 'producto/plataforma', repo: 'servicio' });
  assert.deepStrictEqual(P().repoOf('acme/portal/'), { org: 'acme', repo: 'portal' });
});

// ── los pendientes del equipo (T-596) ───────────────────────────────────────────────────────────────────────────────

// 🔴 Mutaciones: crear sin buscar la clave abierta (duplica en cada noche); devolver la lista cortada o una lista vacía
// cuando falla una página; cerrar un issue que no es un pendiente; mandar los pendientes a la carpeta actual en vez del
// lugar que elige el perfil.
const LUGAR = { project: PROYECTO };
const pendiente = (m, op, args = {}) => P().run(op, { place: LUGAR, ...args }, { env: m.env });
const mundoDePendientes = (estado = {}) => mundo({ platform: { default: 'github', pending: 'gitlab' }, estado });

test('T27 Gitlab_Pending_CreateOnceListClose @fix-T-596', async () => {
  const m = mundoDePendientes({ issues: { [PROYECTO]: [{ iid: 1, state: 'opened', title: 'un issue cualquiera', labels: ['story-9'] }] } });
  // crear: el issue lleva su etiqueta y la clave al principio del título, en el proyecto del perfil
  const a = await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-12', title: 'falta la prueba de Windows', detail: 'el detalle', story: '9.5' });
  assert.deepStrictEqual([a.ok, a.value && a.value.created], [true, true], JSON.stringify(a));
  const creado = m.guardado().issues[PROYECTO].find((i) => String(i.iid) === a.value.id);
  assert.strictEqual(creado.title, 'DEF-12 · falta la prueba de Windows');
  assert.deepStrictEqual(creado.labels, ['pendiente/deuda']);
  assert.match(creado.description, /el detalle[\s\S]*Historia: 9\.5/);
  assert.ok(m.llamadas().every((c) => c.host === 'gitlab.example.com'), 'el servidor del proyecto en team-repos.json');
  // la misma clave abierta devuelve el mismo pendiente, sin crear otro
  const b = await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-12', title: 'otra redacción' });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  assert.strictEqual(m.guardado().issues[PROYECTO].length, 2);
  await pendiente(m, 'pending.create', { kind: 'propuesta-guia', key: 'G-3', title: 'una guía' });
  // un título largo se recorta a lo que acepta GitLab, con la clave entera, y va entero en la descripción
  const largo = 'x'.repeat(300);
  const t3 = await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-300', title: largo });
  const issue = m.guardado().issues[PROYECTO].find((i) => String(i.iid) === t3.value.id);
  assert.ok([...issue.title].length <= 255 && issue.title.startsWith('DEF-300 · x'), issue.title.length);
  assert.ok(issue.description.includes(largo));
  assert.deepStrictEqual((await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-300', title: largo })).value, { id: t3.value.id, created: false });
  await pendiente(m, 'pending.close', { id: t3.value.id, outcome: 'descartado', reason: 'era de prueba' });
  // listar: sólo los pendientes abiertos, de todas las clases o de una
  let l = await pendiente(m, 'pending.list', {});
  assert.strictEqual(l.ok, true, JSON.stringify(l));
  assert.deepStrictEqual(l.value.map((x) => `${x.kind} ${x.key} ${x.title} ${x.state}`).sort(), ['deuda DEF-12 falta la prueba de Windows abierto', 'propuesta-guia G-3 una guía abierto']);
  // la historia vuelve al listar: crear la escribe al final de la descripción
  assert.deepStrictEqual(l.value.map((x) => [x.key, x.story]).sort(), [['DEF-12', '9.5'], ['G-3', undefined]]);
  l = await pendiente(m, 'pending.list', { kind: 'propuesta-guia' });
  assert.deepStrictEqual(l.value.map((x) => x.key), ['G-3']);
  // cerrar: comenta el motivo y lo cierra; ya no se lista, y cerrarlo otra vez no falla
  const c = await pendiente(m, 'pending.close', { id: a.value.id, outcome: 'hecho', reason: 'se sumó la prueba' });
  assert.deepStrictEqual(c.value, { id: a.value.id, outcome: 'hecho' });
  assert.deepStrictEqual(m.guardado().notes[`${PROYECTO}#${a.value.id}`], ['Cerrado como hecho: se sumó la prueba']);
  assert.deepStrictEqual((await pendiente(m, 'pending.list', { kind: 'deuda' })).value, []);
  assert.strictEqual((await pendiente(m, 'pending.close', { id: a.value.id, outcome: 'hecho', reason: 'otra vez' })).ok, true);
  // la clave cerrada se puede volver a abrir como un pendiente nuevo
  const d = await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-12', title: 'volvió' });
  assert.deepStrictEqual([d.value.created, d.value.id !== a.value.id], [true, true]);
  // un issue que no es un pendiente no se cierra por esta puerta; un número que no es número, tampoco
  const ajeno = await pendiente(m, 'pending.close', { id: '1', outcome: 'descartado', reason: 'no' });
  assert.deepStrictEqual([ajeno.ok, ajeno.reason], [false, 'rechazado']);
  assert.strictEqual(m.guardado().issues[PROYECTO].find((i) => i.iid === 1).state, 'opened');
  assert.strictEqual((await pendiente(m, 'pending.close', { id: 'abc', outcome: 'hecho', reason: 'x' })).reason, 'rechazado');
  // un número que no existe es no_encontrado, sin comentar ni cerrar nada
  const antes = m.llamadas().length;
  const nada = await pendiente(m, 'pending.close', { id: '999', outcome: 'hecho', reason: 'x' });
  assert.deepStrictEqual([nada.ok, nada.reason], [false, 'no_encontrado'], JSON.stringify(nada));
  assert.deepStrictEqual(m.llamadas().slice(antes).map((x) => x.method), ['GET']);
});

test('T28 Gitlab_Pending_PlaceAndCutRead @fix-T-596', async () => {
  // sin lugar en el perfil no se escribe en ningún proyecto, ni en el de la carpeta actual
  const m = mundoDePendientes();
  for (const place of [undefined, {}, { project: '' }]) {
    const r = await P().run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 't', place }, { env: m.env });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma'], JSON.stringify(r));
  }
  assert.deepStrictEqual(m.llamadas(), []);
  // un proyecto con otra forma se rechaza
  assert.strictEqual((await pendiente(m, 'pending.list', { place: { project: 'a b/../c' } })).reason, 'rechazado');
  // una lista cortada en la segunda página es no_medido, nunca la mitad ni una lista vacía; crear tampoco sigue a ciegas
  const llenos = muchos(120, (iid) => ({ iid, state: 'opened', title: `DEF-${iid} · t`, labels: ['pendiente/deuda'] }));
  const cortado = mundoDePendientes({ issues: { [PROYECTO]: llenos }, fail: { [`GET ${RUTA}/issues`]: { status: 500, message: '500', page: 2 } } });
  for (const r of [await pendiente(cortado, 'pending.list', {}), await pendiente(cortado, 'pending.create', { kind: 'deuda', key: 'DEF-500', title: 't' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r).slice(0, 300));
    assert.strictEqual(r.value, undefined);
  }
  assert.strictEqual(cortado.guardado().issues[PROYECTO].length, 120, 'no creó nada sin haber leído la lista entera');
});

test('T29 Gitlab_Pending_WindowsGlab @fix-T-596', async () => {
  // en Windows glab vive en una carpeta con espacios y contesta con \r\n: el pendiente se crea y se encuentra igual, con
  // el «·» del título intacto
  const m = mundoDePendientes();
  const dir = path.join(tmp('glab-win-'), 'Program Files', 'glab');
  fs.mkdirSync(dir, { recursive: true });
  const envoltura = path.join(dir, 'glab.js');
  fs.writeFileSync(envoltura, [
    "'use strict';",
    "const { spawnSync } = require('child_process');",
    `const r = spawnSync(process.execPath, [${JSON.stringify(FAKE_GLAB)}, ...process.argv.slice(2)], { encoding: 'utf8', env: process.env });`,
    "process.stdout.write(String(r.stdout || '').replace(/\\n/g, '\\r\\n'));",
    "process.stderr.write(String(r.stderr || '').replace(/\\n/g, '\\r\\n'));",
    'process.exit(r.status == null ? 1 : r.status);',
  ].join('\n'));
  m.env.TYCON_GLAB_CMD = envoltura;
  const a = await pendiente(m, 'pending.create', { kind: 'propuesta-guia', key: 'G-7', title: 'guía · con punto medio' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  const b = await pendiente(m, 'pending.create', { kind: 'propuesta-guia', key: 'G-7', title: 'guía · con punto medio' });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  const l = await pendiente(m, 'pending.list', { kind: 'propuesta-guia' });
  assert.deepStrictEqual(l.value.map((x) => [x.key, x.title]), [['G-7', 'guía · con punto medio']]);
});

test('T30 Gitlab_Pending_ThroughTheDoor @fix-T-596', async () => {
  // por la puerta: el perfil elige GitLab y su proyecto, y la puerta lo pasa al conector; nadie más lo pasa
  const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));
  const m = mundo({ platform: { default: 'github', pending: 'gitlab', pending_place: { project: PROYECTO } } });
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-30', title: 'por la puerta' }, { env: m.env });
  assert.deepStrictEqual([a.ok, a.connector, a.value && a.value.created], [true, 'gitlab', true], JSON.stringify(a));
  assert.deepStrictEqual(m.guardado().issues[PROYECTO].map((i) => [i.title, i.labels]), [['DEF-30 · por la puerta', ['pendiente/deuda']]]);
  const b = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-30', title: 'otra vez' }, { env: m.env });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  const l = await PD.run('pending.list', { kind: 'deuda' }, { env: m.env });
  assert.deepStrictEqual(l.value.map((x) => x.key), ['DEF-30']);
  const c = await PD.run('pending.close', { id: a.value.id, outcome: 'hecho', reason: 'listo' }, { env: m.env });
  assert.deepStrictEqual(c.value, { id: a.value.id, outcome: 'hecho' }, JSON.stringify(c));
  // un lugar que trae quien llama no llega al conector
  const ajeno = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-31', title: 't', place: { project: 'otro/proyecto' } }, { env: m.env });
  assert.deepStrictEqual([ajeno.ok, ajeno.reason], [false, 'rechazado']);
  assert.ok(!m.llamadas().some((x) => /otro%2Fproyecto/.test(x.ruta)));
});

// 🔴 Falla con (T-631, revisión a posteriori del #2404): una cuenta con permiso bajo crea el issue y GitLab descarta la
//    etiqueta callado; el conector no avisaba, el pendiente no se encuentra por su etiqueta y se crea otra vez cada noche.
test('T31 Gitlab_Pending_TagDropped_Warns @T-631', async () => {
  const m = mundoDePendientes({ sinEtiquetas: true });
  const a = await pendiente(m, 'pending.create', { kind: 'deuda', key: 'DEF-21', title: 'sin etiqueta' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.ok((a.value.warnings || []).some((w) => /quedó sin la etiqueta pendiente\/deuda/.test(w)), JSON.stringify(a.value));
  const n = mundoDePendientes();
  const b = await pendiente(n, 'pending.create', { kind: 'deuda', key: 'DEF-22', title: 'con etiqueta' });
  assert.deepStrictEqual(b.value.warnings, [], JSON.stringify(b.value));
});
