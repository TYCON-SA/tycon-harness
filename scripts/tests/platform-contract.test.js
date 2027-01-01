'use strict';
// platform-contract.test.js — la capa de plataforma (scripts/lib/platform/platform.js): el contrato de las operaciones,
// quién elige la plataforma de cada una, los motivos cerrados, los conectores (el de mentira y los dos de verdad) y la
// elección en el perfil del equipo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const P = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
const C = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));
const INT = require(path.join(ROOT, 'scripts', 'lib', 'integrations.js'));
const FAKE = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-platform');
const FAKE_AZ = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-az.sh');
const FAKE_GH = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const copiar = (de, a) => fs.cpSync(de, a, { recursive: true });

/** Una carpeta de integraciones con el conector de mentira y los dos de verdad (copias: la prueba no toca el árbol). */
function integraciones(extra = {}) {
  const d = tmp('plataformas-');
  copiar(FAKE, path.join(d, 'fake-platform'));
  for (const n of ['azure-devops', 'github']) copiar(path.join(ROOT, 'integrations', n), path.join(d, n));
  for (const [n, m] of Object.entries(extra)) { fs.mkdirSync(path.join(d, n, 'scripts'), { recursive: true }); fs.writeFileSync(path.join(d, n, 'integration.json'), JSON.stringify(m)); }
  return d;
}
/**
 * Un árbol con su perfil y su team-repos.json (`teamRepos: false`: sin el archivo), una casa vacía y el entorno que los
 * apunta. Los repos de `repos` van como repos de merge_suites, que es donde team-repos.json declara repos de producto.
 */
function mundo({ platform, repos = [], operations = { platform: 'github', org: 'acme', repo: 'operaciones' }, teamRepos = true, extraInt } = {}) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  const perfil = {};
  if (platform !== undefined) perfil.integrations = { platform };
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify(perfil));
  if (teamRepos) {
    const doc = { version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: { platform: 'github', org: 'acme', repo: 'perfil' }, operations };
    if (repos.length) doc.merge_suites = { repos: repos.map((repo) => ({ repo, rule: 'automatico' })) };
    fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify(doc));
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_INTEGRATIONS_DIR: integraciones(extraInt), TYCON_TREE: tree };
  // lo que trae quien corre la prueba no entra: TYCON_PROFILE (las portables lo ponen en 0) apagaría el perfil del caso
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|FAKE_PLATFORM_TOKEN)$|^FAKE_PLATFORM_/.test(k)) delete env[k];
  env.TYCON_HOME = path.join(home, '.tycon');
  return { tree, home, env };
}
/** Un estado del gh de mentira en un archivo temporal. */
const estadoGh = (estado) => { const f = path.join(tmp('gh-'), 'estado.json'); fs.writeFileSync(f, JSON.stringify(estado)); return f; };
const AZ = { platform: 'azure', org: 'acme', project: 'Producto', repo: 'Backend' };
const GH = { platform: 'github', org: 'acme', repo: 'portal' };

test('Platform_UndeclaredOp_ReturnsNoSoportado @story-8.85 @ac-1', async () => {
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  const r = await P().run('change-request.vote', { id: 7, voto: 'approve' }, { env: m.env, repo: { ...GH, platform: undefined } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no_soportado');
  assert.match(r.detail, /Plataforma de mentira no declara change-request\.vote/);
});

test('Platform_OperationsList_MatchesContract @story-8.85 @ac-1', () => {
  const ops = C().OPERATIONS;
  // el lector de configuración guarda su copia de las áreas: tienen que ser las mismas del contrato
  assert.deepStrictEqual([...require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js')).AREAS_PLATAFORMA], [...C().AREAS]);
  assert.strictEqual(ops.length, 27, 'las veintisiete operaciones del dominio (T-818: los hallazgos de calidad de la rama principal)');
  // las dos de fuente (repos.list y repos.clone) no van por un área del perfil: las elige la plataforma de la fuente
  assert.deepStrictEqual([...C().SOURCE_OPERATIONS], ['repos.list', 'repos.clone']);
  for (const o of C().SOURCE_OPERATIONS) assert.strictEqual(C().areaOf(o), null, o);
  for (const n of ['azure-devops', 'github']) {
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', n, 'integration.json'), 'utf8'));
    assert.strictEqual(man.kind, 'platform', n);
    assert.ok(man.operations.length > 0, `${n} declara algo`);
    for (const o of man.operations) assert.ok(ops.includes(o), `${n}: ${o} está en el contrato`);
    assert.ok(man.operations.includes('deployments.read'), `${n}: la tanda A trae la lectura de despliegues`);
  }
});

test('Platform_Resolve_ByRepoIdentity @story-8.85 @ac-2', () => {
  const m = mundo({ platform: { default: 'github' }, repos: [AZ, GH] });
  const de = (repo) => P().choose('ci.read', { env: m.env, repo });
  assert.deepStrictEqual(de(AZ).value, { connector: 'azure-devops', origin: 'repo' });
  assert.deepStrictEqual(de(GH).value, { connector: 'github', origin: 'repo' });
  // la traducción de team-repos.json al nombre del conector vive en un solo lugar
  const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  assert.deepStrictEqual([TR.connectorOf('azure'), TR.connectorOf('github'), TR.connectorOf('bitbucket')], ['azure-devops', 'github', null]);
  // una operación de repo sin repo es un uso incorrecto, no una elección
  const sinRepo = P().choose('ci.read', { env: m.env });
  assert.strictEqual(sinRepo.ok, false);
  assert.strictEqual(sinRepo.reason, 'sin_plataforma');
  assert.match(sinRepo.detail, /--repo/);
});

test('Platform_NoDuplicatedDerivation @story-8.85 @ac-2', () => {
  const leer = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  // merge-pr.js: la identidad del repo sale de la capa, no de su propio «host === azure»
  const mp = leer('scripts/tools/merge-pr.js');
  assert.match(mp, /'platform', 'platform\.js'/);
  assert.doesNotMatch(mp, /identity = \{ platform: 'azure'/);
  // work-items.js: elige por la capa (el área de los pedidos de trabajo), no por operations.platform a mano
  const wi = leer('scripts/nightly/dependencies/work-items.js');
  assert.match(wi, /platform\/platform\.js/);
  assert.doesNotMatch(wi, /plataforma: r\.data\.operations\.platform/);
  // harness-repo.js sólo lee direcciones: no arma identidades con plataforma ni elige
  assert.doesNotMatch(leer('scripts/lib/harness-repo.js'), /platform: '(azure|github)'/);
  // el sitio no adivina: un repo sin plataforma no se muestra como Azure
  const oc = leer('scripts/lib/org-config.js');
  assert.doesNotMatch(oc, /r\.platform === 'github' \? 'github' : 'azure'/);
});

test('Platform_ProfileChooses_NoCredsInProfile @story-8.85 @ac-3', () => {
  const m = mundo({ platform: { default: 'github' } });
  m.env.PATH = '/usr/bin:/bin';
  const r = P().choose('work-item.create', { env: m.env });
  assert.deepStrictEqual(r.value, { connector: 'github', origin: 'perfil:default' });
  // el lector de configuración acepta la elección del perfil y la devuelve; sin ado.org en la máquina no hay error
  const CFG0 = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const c = CFG0.cargar({ env: m.env, home: m.home, arnes: m.tree });
  assert.deepStrictEqual(c.errores, [], JSON.stringify(c.errores));
  assert.deepStrictEqual(CFG0.plataforma(c).value, { default: 'github' });
  // con GitHub elegido, el aviso de Azure DevOps no dice «apagado»: dice que la organización eligió otra plataforma
  assert.doesNotMatch(CFG0.comoSePrende('ado', m.home, c), /apagad/);
  assert.match(CFG0.comoSePrende('ado', m.home, c), /eligió github/);
  // el perfil no tiene ni pide credenciales
  const perfil = fs.readFileSync(path.join(m.tree, 'team-profile.json'), 'utf8');
  assert.doesNotMatch(perfil, /token|secret|password/i);
  // una credencial en integrations.platform es un error del lector
  const CFG = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  assert.ok(CFG.validarTipo('plataforma', { default: 'github', token: 'x' }), 'una clave fuera de las áreas es un error');
  assert.strictEqual(CFG.validarTipo('plataforma', { default: 'github', workItems: 'azure-devops', queue: 'github' }), null);
});

test('Platform_NoneChosen_SaysHowAndContinues @story-8.85 @ac-4', () => {
  const m = mundo({ teamRepos: false });
  const r = P().choose('work-item.create', { env: m.env });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'sin_plataforma');
  assert.match(r.detail, /integrations\.platform/);
  // un repo sin plataforma y sin valor por defecto: tampoco elige, ni por el remoto ni por costumbre
  const sinNada = P().choose('ci.read', { env: m.env, repo: { org: 'acme', repo: 'sin-plataforma' } });
  assert.strictEqual(sinNada.reason, 'sin_plataforma');
  // con un valor por defecto en el perfil, ese repo lo usa
  const conDefault = mundo({ platform: { default: 'github' } });
  assert.deepStrictEqual(P().choose('ci.read', { env: conDefault.env, repo: { org: 'acme', repo: 'sin-plataforma' } }).value, { connector: 'github', origin: 'perfil:default' });
  // la línea de comandos sale 0 y lo dice en JSON
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'), 'work-item.create'], { env: m.env, encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.strictEqual(JSON.parse(cli.stdout).reason, 'sin_plataforma');
  // un uso incorrecto sale 2
  assert.strictEqual(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'), 'no-existe'], { env: m.env }).status, 2);
});

test('Platform_Reasons_ClosedVocabulary @story-8.85 @ac-5', async () => {
  const R = C().REASONS;
  assert.deepStrictEqual([...R].sort(), ['no_encontrado', 'no_medido', 'no_soportado', 'rechazado', 'red', 'sin_credencial', 'sin_plataforma'].sort());
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  // un conector que inventa un motivo: la capa lo convierte en no_medido, con el motivo inventado en el detalle
  m.env.FAKE_PLATFORM_ANSWERS = JSON.stringify({ 'queue.read': { ok: false, reason: 'se_rompio', detail: 'x' }, 'assigned.list': { ok: true }, 'ci.read': 'nada' });
  for (const op of ['queue.read', 'assigned.list']) {
    const r = await P().run(op, {}, { env: m.env });
    assert.strictEqual(r.ok, false, op);
    assert.ok(R.includes(r.reason), `${op}: ${r.reason}`);
    assert.strictEqual(r.reason, 'no_medido', op);
  }
  // los dos conectores de verdad, sin credencial o sin poder leer: también dentro del vocabulario
  for (const plat of ['azure-devops', 'github']) {
    const w = mundo({ platform: { default: plat } });
    w.env.TYCON_ADO_CMD = '/no/existe/az'; w.env.TYCON_GH_CMD = '/no/existe/gh';
    const r = await P().run('deployments.read', { entrada: { pipeline: 'P/publicar', stages: ['Prod'], repo: 'acme/portal', environment: 'production' }, entorno: 'production', org: 'https://dev.azure.com/acme' }, { env: w.env });
    assert.strictEqual(r.ok, false, plat);
    assert.ok(R.includes(r.reason), `${plat}: ${r.reason}`);
  }
});

test('Platform_ReadFailure_IsNoMedidoNeverEmpty @story-8.85 @ac-5', async () => {
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  m.env.FAKE_PLATFORM_THROW = 'change-request.list';
  const r = await P().run('change-request.list', {}, { env: m.env, repo: { org: 'acme', repo: 'x' } });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido']);
  assert.match(r.detail, /falla de mentira/);
  // las lecturas de verdad con el az y el gh de mentira que fallan: no_medido, nunca una lista vacía
  for (const [plat, env] of [['azure-devops', { TYCON_ADO_CMD: FAKE_AZ, FIXAZ: tmp('fixaz-'), TYCON_AZ_FAIL: 'definiciones', TYCON_ADO_ORG: 'https://dev.azure.com/acme' }], ['github', { TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estadoGh({ fail: { 'GET repos/acme/portal/deployments': { status: 500, message: 'caído' } } }) }]]) {
    const w = mundo({ platform: { default: plat } });
    Object.assign(w.env, env);
    const x = await P().run('deployments.read', { entrada: { pipeline: 'P/publicar', stages: ['Prod'], repo: 'acme/portal', environment: 'production' }, entorno: 'production', org: 'https://dev.azure.com/acme' }, { env: w.env });
    assert.strictEqual(x.ok, false, `${plat}: ${JSON.stringify(x)}`);
    assert.strictEqual(x.reason, 'no_medido', `${plat}: ${x.detail}`);
    assert.ok(x.value === undefined, 'sin valor cuando no se pudo leer');
  }
});

test('FakePlatform_PassesConformance @story-8.85 @ac-6', async () => {
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  m.env.FAKE_PLATFORM_LOG = path.join(tmp('registro-'), 'llamadas');
  const r = await P().conformance('fake-platform', { env: m.env });
  assert.deepStrictEqual(r.problems, [], JSON.stringify(r));
  const llamadas = fs.readFileSync(m.env.FAKE_PLATFORM_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l).operacion);
  const declaradas = JSON.parse(fs.readFileSync(path.join(FAKE, 'integration.json'), 'utf8')).operations;
  assert.deepStrictEqual([...new Set(llamadas)].sort(), [...declaradas].sort(), 'registra cada operación que declara');
});

test('Conformance_AzureAndGithub_DeclaredOps @story-8.85 @ac-6', async () => {
  for (const plat of ['azure-devops', 'github']) {
    const m = mundo({ platform: { default: plat } });
    Object.assign(m.env, { TYCON_ADO_CMD: FAKE_AZ, FIXAZ: tmp('fixaz-'), TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estadoGh({}), TYCON_ADO_ORG: 'https://dev.azure.com/acme' });
    const r = await P().conformance(plat, { env: m.env });
    assert.deepStrictEqual(r.problems, [], `${plat}: ${JSON.stringify(r)}`);
    // lo que no declara contesta no_soportado
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', plat, 'integration.json'), 'utf8'));
    for (const op of C().OPERATIONS.filter((o) => !man.operations.includes(o))) {
      // una operación de fuente se elige por la fuente: la de la misma plataforma
      const args = C().SOURCE_OPERATIONS.includes(op) ? { source: plat === 'github' ? { platform: 'github', org: 'acme' } : { platform: 'azure', org: 'acme', project: 'Producto' } } : {};
      const x = await P().run(op, args, { env: m.env, repo: plat === 'github' ? GH : AZ });
      assert.strictEqual(x.reason, 'no_soportado', `${plat} ${op}`);
    }
  }
});

// Contrato_DoceOperaciones_Conformidad @story-4.11 @ac-42
// 🔴 Falla con: que buscar o leer un pedido no sean operaciones del contrato, que no vayan por el área del pedido de
//    trabajo del perfil, que un conector de verdad no las declare, o que la conformidad de los dos no pase con ellas.
test('T94 Contrato_DoceOperaciones_Conformidad', async () => {
  const c = C();
  for (const op of ['work-item.find', 'work-item.read']) {
    assert.ok(c.OPERATIONS.includes(op), `${op} está en el contrato`);
    assert.strictEqual(c.areaOf(op), 'workItems', `${op} la elige el área del pedido de trabajo`);
    assert.ok(!c.REPO_OPERATIONS.includes(op), `${op} no es de un repo`);
  }
  for (const plat of ['azure-devops', 'github']) {
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', plat, 'integration.json'), 'utf8'));
    for (const op of ['work-item.find', 'work-item.read']) assert.ok(man.operations.includes(op), `${plat} declara ${op}`);
  }
  // el perfil que elige otra plataforma para el pedido de trabajo también decide buscar y leer
  const m = mundo({ platform: { default: 'azure-devops', workItems: 'github' } });
  for (const op of ['work-item.find', 'work-item.read']) assert.strictEqual(P().choose(op, { env: m.env }).value.connector, 'github', op);
  // el de mentira declara todo menos votar y los pendientes (los prueba scripts/tests/pending-door.test.js): también las dos nuevas
  const fake = JSON.parse(fs.readFileSync(path.join(FAKE, 'integration.json'), 'utf8'));
  assert.deepStrictEqual([...fake.operations].sort(), c.OPERATIONS.filter((o) => o !== 'change-request.vote' && !o.startsWith('pending.')).sort());
});

test('Credentials_Missing_SaysCommandNeverPrints @story-8.85 @ac-28', async () => {
  const marcada = ['MARCA', 'secreta', '7731'].join('-');
  // sin la organización de Azure DevOps: sin_credencial con el comando para ponerla
  const az = mundo({ platform: { default: 'azure-devops' } });
  const r1 = await P().run('deployments.read', { entrada: { pipeline: 'P/publicar', stages: ['Prod'] }, entorno: 'production' }, { env: az.env });
  assert.deepStrictEqual([r1.ok, r1.reason], [false, 'sin_credencial']);
  assert.match(r1.detail, /harness\.js config set ado\.org/);
  // la organización nunca sale de un argumento (llevaría la credencial de az a otro host): sin ado.org, igual falta
  const conArg = await P().run('deployments.read', { org: 'https://ajeno.example', entrada: { pipeline: 'P/publicar', stages: ['Prod'] }, entorno: 'production' }, { env: az.env });
  assert.strictEqual(conArg.reason, 'sin_credencial');
  // GitHub sin sesión: gh contesta 401 → sin_credencial con cómo iniciarla
  const gh = mundo({ platform: { default: 'github' } });
  Object.assign(gh.env, { TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estadoGh({ fail: { 'GET repos/acme/portal': { status: 401, message: 'Bad credentials' } } }) });
  const r0 = await P().run('deployments.read', { entrada: { repo: 'acme/portal', environment: 'production' }, entorno: 'production' }, { env: gh.env });
  assert.deepStrictEqual([r0.ok, r0.reason], [false, 'sin_credencial'], JSON.stringify(r0));
  assert.match(r0.detail, /gh auth login|GH_TOKEN/);
  // el secreto declarado por el conector de mentira: falta → sin_credencial y su comando
  const m = mundo({ platform: { default: 'fake-platform' } });
  const r2 = await P().run('queue.read', {}, { env: m.env });
  assert.deepStrictEqual([r2.ok, r2.reason], [false, 'sin_credencial']);
  assert.match(r2.detail, /harness\.js config set fake-platform\.token/);
  // se pone con la escritura de secretos de las integraciones: va a secrets/fake-platform.json y config.json no cambia
  // un config.json de la máquina que ya existe: guardar el secreto no lo toca
  const cfg = path.join(m.home, '.claude', 'tycon.json');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ ado: { org: 'https://dev.azure.com/acme' } }));
  const antes = fs.readFileSync(cfg, 'utf8');
  INT.writeSecret('fake-platform.token', marcada, { env: m.env, dir: m.env.TYCON_INTEGRATIONS_DIR });
  const archivo = INT.secretsFile('fake-platform', m.env);
  assert.ok(fs.existsSync(archivo));
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(archivo).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.dirname(archivo)).mode & 0o777, 0o700);
  }
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), antes, 'config.json no cambia');
  m.env.FAKE_PLATFORM_LOG = path.join(tmp('registro-'), 'llamadas');
  const r3 = await P().run('queue.read', {}, { env: m.env });
  assert.strictEqual(r3.ok, true);
  // la marcada no sale nunca: ni en la salida de la línea de comandos ni en el registro
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'), 'queue.read'], { env: m.env, encoding: 'utf8' });
  assert.ok(!(cli.stdout + cli.stderr).includes(marcada));
  assert.ok(!fs.readFileSync(m.env.FAKE_PLATFORM_LOG, 'utf8').includes(marcada));
});

test('Platform_UnknownValue_TreatedAsNone @story-8.85 @ac-29', () => {
  const m = mundo({ platform: { default: 'bitbucket' } });
  const r = P().choose('work-item.create', { env: m.env });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma']);
  assert.match(r.detail, /plataforma desconocida: «bitbucket»/);
});

test('Connector_FolderMissing_SaysWhich @story-8.85 @ac-29', () => {
  const m = mundo({ platform: { default: 'github' } });
  fs.rmSync(path.join(m.env.TYCON_INTEGRATIONS_DIR, 'github'), { recursive: true, force: true });
  const r = P().choose('work-item.create', { env: m.env });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma']);
  assert.match(r.detail, /el conector github no está instalado/);
});

test('MixedOrg_ResolvesPerOperation @story-8.85 @ac-30', () => {
  const m = mundo({ platform: { default: 'github', workItems: 'azure-devops' }, repos: [AZ, GH] });
  const de = (op, repo) => P().choose(op, { env: m.env, repo }).value.connector;
  assert.strictEqual(de('change-request.open', AZ), 'azure-devops');
  assert.strictEqual(de('change-request.open', GH), 'github');
  assert.strictEqual(de('ci.read', AZ), 'azure-devops');
  assert.strictEqual(de('work-item.create'), 'azure-devops');
  assert.strictEqual(de('queue.read'), 'github', 'sin área propia, la cola va al valor por defecto');
});

test('Manifest_PlatformKind_ValidatedByReader @story-8.85 @ac-32', () => {
  const ok = { name: 'buena', label: 'Buena', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'], capabilities: {}, rawCommands: ['x pr create'] };
  const d = tmp('manifiestos-');
  const poner = (n, m) => { fs.mkdirSync(path.join(d, n), { recursive: true }); fs.writeFileSync(path.join(d, n, 'integration.json'), JSON.stringify({ ...m, name: n })); };
  poner('buena', ok);
  poner('afuera', { ...ok, connector: '../otra/connector.js' });
  poner('opdesconocida', { ...ok, operations: ['ci.read', 'cafe.read'] });
  poner('mayusculas', { ...ok, kind: 'Platform' });
  poner('sinconector', { ...ok, connector: undefined });
  copiar(path.join(ROOT, 'integrations', 'clockify'), path.join(d, 'clockify'));
  const r = INT.listManifests({ dir: d });
  const de = (n) => (r.problems.find((x) => x.name === n) || {}).reasons;
  const buena = INT.find('buena', { kind: 'platform', dir: d });
  assert.ok(buena, JSON.stringify(r));
  assert.deepStrictEqual([buena.connector, buena.operations, buena.rawCommands], ['scripts/connector.js', ['ci.read'], ['x pr create']]);
  for (const [n, rx] of [['afuera', /«connector» es un \.js dentro de la carpeta/], ['opdesconocida', /operación desconocida: cafe\.read/], ['mayusculas', /«kind» se escribe platform/], ['sinconector', /falta «connector»/]]) {
    assert.ok(!INT.find(n, { kind: 'platform', dir: d }), `${n} no se carga`);
    assert.match(JSON.stringify(de(n) || r.problems), rx, n);
  }
  assert.ok(INT.find('clockify', { kind: 'timeTracking', dir: d }), 'el de horas se lee igual que antes');
});

// 🔴 Falla con: un manifiesto corregido que se sigue leyendo como estaba, porque el reloj del disco le puso la misma fecha
// (en Windows, dos escrituras seguidas pueden caer en la misma). La fecha se fija a mano: así pasa siempre y en todos lados.
test('Manifest_SameDate_ReadAgain: dos escrituras con la misma fecha se distinguen, también con el mismo largo', (t) => {
  const d = tmp('manifiestos-');
  const archivo = path.join(d, 'buena', 'integration.json');
  fs.mkdirSync(path.dirname(archivo));
  const poner = (m) => {
    const texto = JSON.stringify({ name: 'buena', label: 'Buena', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'], ...m });
    fs.writeFileSync(archivo, texto);
    fs.utimesSync(archivo, 1700000000, 1700000000);
    return [texto.length, fs.statSync(archivo).mtimeMs];
  };
  const leido = () => INT.listManifests({ dir: d });
  const primera = poner({ capabilities: { assignedPlace: { org: { pattern: '^a$' } } } });
  assert.strictEqual(leido().manifests[0].capabilities.assignedPlace.org.pattern, '^a$');
  assert.strictEqual(leido(), leido(), 'sin cambios no se vuelve a validar');
  // el mismo largo y la misma fecha
  assert.deepStrictEqual(poner({ capabilities: { assignedPlace: { org: { pattern: '^b$' } } } }), primera, 'la prueba mide lo que dice');
  assert.strictEqual(leido().manifests[0].capabilities.assignedPlace.org.pattern, '^b$', 'con el mismo largo');
  // otro largo, y uno que pasa a estar roto
  poner({ capabilities: { assignedPlace: { org: { required: true } } } });
  assert.deepStrictEqual(leido().manifests[0].capabilities.assignedPlace, { org: { required: true } }, 'con otro largo');
  poner({ operations: ['cafe.read'] });
  assert.deepStrictEqual([leido().manifests.length, leido().problems.map((p) => p.name)], [0, ['buena']], 'el que pasa a estar roto deja de usarse');

  // los ganchos la llaman en cada comando: cuánto tarda con los conectores de verdad
  const dir = path.join(ROOT, 'integrations');
  INT.listManifests({ dir });
  const porVez = (f) => { const desde = process.hrtime.bigint(); for (let i = 0; i < 200; i++) f(); return (Number(process.hrtime.bigint() - desde) / 200e6).toFixed(3); };
  const soloFechas = () => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => fs.statSync(path.join(dir, e.name, 'integration.json'), { throwIfNoEntry: false }));
  t.diagnostic(`los conectores ya leídos: ${porVez(() => INT.listManifests({ dir }))} ms por vez (mirar sólo sus fechas: ${porVez(soloFechas)})`);
});

test('Manifest_HardSignals_ValidatedByReader @story-8.85 @ac-25', () => {
  // las señales de una plataforma las declara su conector: una lista de patrones que compilan; lo demás es manifiesto roto
  const ok = { name: 'buena', label: 'Buena', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'], hardSignals: ['\\bx\\s+pr\\b', 'api\\.x\\.example'] };
  const d = tmp('manifiestos-');
  const poner = (n, m) => { fs.mkdirSync(path.join(d, n), { recursive: true }); fs.writeFileSync(path.join(d, n, 'integration.json'), JSON.stringify({ ...m, name: n })); };
  poner('buena', ok);
  poner('nolista', { ...ok, hardSignals: 'x pr' });
  poner('nocompila', { ...ok, hardSignals: ['(sin cerrar'] });
  poner('vacio', { ...ok, hardSignals: [''] });
  poner('horas', { name: 'horas', label: 'Horas', kind: 'timeTracking', hardSignals: ['x'] });
  const r = INT.listManifests({ dir: d });
  const de = (n) => JSON.stringify((r.problems.find((x) => x.name === n) || {}).reasons || r.problems);
  assert.deepStrictEqual(INT.find('buena', { kind: 'platform', dir: d }).hardSignals, ok.hardSignals);
  for (const [n, rx] of [['nolista', /«hardSignals» es una lista/], ['nocompila', /«hardSignals».*no compila/], ['vacio', /«hardSignals».*vacío/], ['horas', /«hardSignals» es sólo de un conector de plataforma/]]) {
    assert.ok(!INT.find(n, { dir: d }), `${n} no se carga`);
    assert.match(de(n), rx, n);
  }
  // los conectores de verdad declaran sus señales
  const juntas = ['azure-devops', 'github', 'gitlab'].flatMap((n) => INT.find(n, { kind: 'platform', dir: path.join(ROOT, 'integrations') }).hardSignals);
  for (const t of ['az repos pr create', 'https://dev.azure.com/acme', '_apis/build', 'System.Title', 'Microsoft.VSTS.Scheduling', '.tycon/ado-config.yaml', 'AZURE_DEVOPS_EXT_PAT', 'SYSTEM_ACCESSTOKEN', 'gh pr view', 'gh api repos', 'https://api.github.com/x', 'glab mr create', 'glab api projects/1', 'https://gitlab.com/grupo/repo']) {
    assert.ok(juntas.some((p) => new RegExp(p).test(t)), `ninguna señal declarada reconoce «${t}»`);
  }
});

test('Layer_PlatformChange_RaisesRequiresHarness @story-8.85 @ac-33', () => {
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const actual = { version: 1, integrations: {} };
  const doc = { version: 1, integrations: { platform: { default: 'github' } } };
  const vieja = ORG.timeTrackingLayer({ layerText: JSON.stringify({ requires: { harness: '>= 2026.01.01.1' } }), actual, doc });
  assert.ok(vieja && vieja.archivo === 'team-layer.json', JSON.stringify(vieja));
  assert.match(JSON.parse(vieja.contenido).requires.harness, new RegExp(`>= ${ORG.PLATFORM_SINCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const nueva = ORG.timeTrackingLayer({ layerText: JSON.stringify({ requires: { harness: `>= ${ORG.PLATFORM_SINCE}` } }), actual, doc });
  assert.strictEqual(nueva, null, 'la capa ya pide esa versión: no se toca');
  assert.strictEqual(ORG.timeTrackingLayer({ layerText: JSON.stringify({ requires: { harness: '>= 2026.01.01.1' } }), actual, doc: actual }), null, 'sin cambiar la plataforma, nada');
});

test('Site_Integrations_PlatformByArea_NeverGuesses @story-8.85 @ac-3 @ac-33', async () => {
  // la pantalla de Integraciones: la plataforma del equipo y, aparte, la de los pedidos de trabajo y la de la cola, con los
  // conectores que trae el árbol; sin elegir no muestra ninguna, y elegir una escribe sólo su área
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const creados = [];
  const nodo = (tag) => { const n = { tag, hijos: [], textContent: '', attrs: {}, on: {}, setAttribute(k, v) { n.attrs[k] = v; }, appendChild(c) { n.hijos.push(c); return c; }, addEventListener(e, f) { n.on[e] = f; }, replaceChildren(...cs) { n.hijos = cs; } }; creados.push(n); return n; };
  const app = nodo('div');
  const document = { querySelector: () => null, getElementById: (id) => (id === 'config-app' ? app : null), createElement: (t) => nodo(t) };
  const pedidos = [];
  const seccion = { id: 'integraciones', titulo: 'i', repo: 'perfil', archivo: 'team-profile.json', estado: 'cargado', soloLectura: false, motivo: null, problems: [], avisos: [],
    borrador: { integrations: {} }, extras: { horas: [], plataformas: [{ name: 'azure-devops', label: 'Azure DevOps' }, { name: 'github', label: 'GitHub' }] } };
  const respuesta = { ok: true, secciones: [seccion], proponer: {}, versiones: [], productos: [] };
  new Function('document', 'fetch', ORG.pantalla())(document, (ruta, o) => { pedidos.push({ ruta, cuerpo: o && o.body ? JSON.parse(o.body) : null }); return Promise.resolve({ status: 200, json: () => Promise.resolve(ruta === '/api/config' ? respuesta : { ok: true, texto: '', diferencias: [] }) }); });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const sel = (area) => creados.filter((n) => n.tag === 'select' && n.attrs['data-path'] === `integrations.platform.${area}`).pop();
  for (const a of ['default', 'workItems', 'queue']) assert.ok(sel(a), `el selector de ${a}`);
  assert.strictEqual(sel('default').value, '', 'sin elegir no muestra ninguna');
  assert.deepStrictEqual(sel('default').hijos.map((o) => o.attrs.value), ['', 'azure-devops', 'github']);
  sel('default').on.change({ target: { value: 'github' } });
  sel('workItems').on.change({ target: { value: 'azure-devops' } });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  const boton = creados.filter((n) => n.tag === 'button' && n.textContent === 'Revisar cambios').pop();
  boton.on.click({});
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const enviado = pedidos.filter((x) => x.ruta === '/api/config/revisar').pop().cuerpo.borrador;
  assert.deepStrictEqual(enviado.integrations.platform, { default: 'github', workItems: 'azure-devops' });
});

test('Platform_DetailsSanitized_AndUnreadableIsNotAbsent @story-8.85 @ac-5 @ac-28', async () => {
  // todo detalle que sale de la capa va saneado, venga de un conector o de una excepción
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  const largo = ['A', 'b'.repeat(40)].join('');
  m.env.FAKE_PLATFORM_ANSWERS = JSON.stringify({ 'queue.read': { ok: false, reason: 'red', detail: `falló contra https://dev.azure.com/acme con Bearer ${largo} de ana@acme.example` } });
  const r = await P().run('queue.read', {}, { env: m.env });
  assert.strictEqual(r.reason, 'red');
  for (const x of ['https://', largo, 'ana@acme.example']) assert.ok(!r.detail.includes(x), `${x} no sale: ${r.detail}`);
  // un team-repos.json roto no se lee como «nadie eligió»: se dice que está roto
  const roto = mundo({ teamRepos: false });
  fs.writeFileSync(path.join(roto.tree, 'team-repos.json'), '{ roto');
  const c = P().choose('work-item.create', { env: roto.env });
  assert.strictEqual(c.reason, 'sin_plataforma');
  assert.match(c.detail, /team-repos\.json no valida/);
  assert.ok(!c.sinEleccion, 'no es «nadie eligió»');
  // y sin nada de nada, sí lo es (es lo que lee work-items.js para seguir con Azure DevOps diciéndolo)
  const nada = mundo({ teamRepos: false });
  assert.strictEqual(P().choose('work-item.create', { env: nada.env }).sinEleccion, true);
});

// ── los bordes de la elección: otro archivo de repos, un perfil roto, la variable, el aviso, el inventario ──────────
test('Adversarial_TeamReposFile_OtherName_IsHonored @story-8.85 @ac-2', () => {
  // work-items.js --team-repos <otro nombre>: la elección lee ESE archivo, no el team-repos.json de su carpeta
  const m = mundo({ teamRepos: false });
  const otro = path.join(tmp('cfg-'), 'repos-equipo.json');
  fs.writeFileSync(otro, JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: { platform: 'github', org: 'acme', repo: 'perfil' }, operations: { platform: 'github', org: 'acme', repo: 'operaciones' } }));
  const W = require(path.join(ROOT, 'scripts', 'nightly', 'dependencies', 'work-items.js'));
  const r = W.elegirPlataforma(['node', 'work-items.js', 'run', '--team-repos', otro], { env: m.env });
  assert.deepStrictEqual([r.plataforma, r.aviso], ['github', undefined], JSON.stringify(r));
});

test('Adversarial_BrokenProfile_IsBrokenNotUnchosen @story-8.85 @ac-4', () => {
  // un perfil que no se puede leer pudo haber elegido otra plataforma: no se cae a operations.platform
  const m = mundo({ operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'operaciones' } });
  fs.writeFileSync(path.join(m.tree, 'team-profile.json'), '{"integrations":{"platform":{"default":"github"}}');
  const r = P().choose('work-item.create', { env: m.env });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma'], JSON.stringify(r));
  assert.match(r.detail, /rota/);
});

test('Adversarial_EnvPlatform_OnlyDefault_KeepsAreas @story-8.85 @ac-3 @ac-30', () => {
  // TYCON_PLATFORM cambia el valor por defecto de la máquina; las áreas del perfil se quedan
  const m = mundo({ platform: { workItems: 'azure-devops' } });
  m.env.TYCON_PLATFORM = 'github';
  assert.strictEqual(P().choose('work-item.create', { env: m.env }).value.connector, 'azure-devops');
  assert.strictEqual(P().choose('queue.read', { env: m.env }).value.connector, 'github');
  m.env.TYCON_PLATFORM = 'Git Lab!';
  assert.match(P().choose('queue.read', { env: m.env }).detail, /TYCON_PLATFORM/);
});

test('Adversarial_AdoNotice_UsedByCallers @story-8.85 @ac-3', () => {
  // el aviso «Azure DevOps no es la plataforma de tu organización» lo ven quienes preguntan por la integración
  const m = mundo({ platform: { default: 'github' } });
  const CFG = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const r = CFG.integracionParaComando('ado', { env: m.env, home: m.home, arnes: m.tree });
  assert.strictEqual(r.prendida, false);
  assert.match(r.apagada, /no es la plataforma de tu organización/);
});

test('Adversarial_Golden_CommandMovedToConnector_StillCounted @story-8.85 @ac-27', () => {
  // el inventario de comandos az mira también las integraciones: un comando mudado al conector sigue contado, y la
  // lista de comandos crudos del manifiesto (una declaración, no una llamada) no cuenta
  const G = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'record-platform-golden.js'));
  const repo = tmp('foto-repo-');
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '-q');
  fs.mkdirSync(path.join(repo, 'integrations', 'azure-devops', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'integrations', 'azure-devops', 'scripts', 'connector.js'), "spawn('az repos pr list --org x');\n");
  fs.writeFileSync(path.join(repo, 'integrations', 'azure-devops', 'integration.json'), '{"rawCommands": ["az repos pr create"]}\n');
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'otro.js'), "const x = 'nada de az acá';\n");
  // el núcleo es lo que git sigue: sin ningún archivo seguido no hay nada que revisar, y eso es rojo
  assert.throws(() => G.literales({ root: repo }), /no se midió/, 'sin núcleo, rojo');
  git('add', '-A');
  const l = G.literales({ root: repo });
  assert.deepStrictEqual(Object.keys(l), ['integrations/azure-devops/scripts/connector.js']);
  assert.deepStrictEqual(l['integrations/azure-devops/scripts/connector.js'], ["spawn('az repos pr list --org x');"]);
});

test('Adversarial_TreeWithoutPlatformFolder_SecretsStillRead @story-8.85 @ac-32', () => {
  // un árbol sin scripts/lib/platform/ (una instalación a medias, o una copia que sólo trae los archivos sueltos de
  // scripts/lib/): el lector de integraciones carga igual, sigue conociendo los secretos, y del conector dice qué falta
  const arbol = tmp('arbol-sin-capa-');
  fs.mkdirSync(path.join(arbol, 'scripts', 'lib'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts', 'lib'))) if (/\.(js|json)$/.test(f)) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', f), path.join(arbol, 'scripts', 'lib', f));
  const d = integraciones();
  copiar(path.join(ROOT, 'integrations', 'notify'), path.join(d, 'notify'));
  const r = spawnSync(process.execPath, ['-e', `
    const I = require(${JSON.stringify(path.join(arbol, 'scripts', 'lib', 'integrations.js'))});
    const l = I.listManifests({ dir: ${JSON.stringify(d)} });
    console.log(JSON.stringify({ secreto: I.isSecretKey('notify.slack_webhook', { dir: ${JSON.stringify(d)} }), azure: (l.problems.find((p) => p.name === 'azure-devops') || {}).reasons }));
  `], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.strictEqual(o.secreto, true, 'los secretos se siguen conociendo');
  assert.match(o.azure.join(' '), /no pude cargar scripts\/lib\/platform\/contract\.js/, 'el conector dice qué le falta');
});

// ── change-request.list en Azure DevOps ─────────────────────────────────────────────────────────────────────────────
/** Un pedido como lo devuelve Azure en la lista del proyecto. */
function prAzure(n, o = {}) {
  return {
    pullRequestId: n, isDraft: false, mergeStatus: 'succeeded', status: 'active', title: `pedido ${n}`,
    sourceRefName: `refs/heads/story/${n}`, creationDate: '2026-10-25T10:00:00Z',
    lastMergeSourceCommit: { commitId: `${n}`.padStart(40, 'a') }, repository: { name: 'Backend', project: { name: 'Producto' } }, ...o,
  };
}
/** Un mundo de Azure con las páginas de pedidos en el az de mentira: `paginas[i]` va en prs-<i*99>.json (las páginas se
 *  pisan en un pedido: el primero de cada una es el último de la anterior). */
function mundoAzure(paginas) {
  const m = mundo({ platform: { default: 'azure-devops' } });
  const fix = tmp('fixaz-');
  paginas.forEach((v, i) => fs.writeFileSync(path.join(fix, `prs-${i * 99}.json`), JSON.stringify({ count: v.length, value: v })));
  // el doble va copiado y ejecutable: en git no lleva el bit de ejecución
  const az = path.join(tmp('az-'), 'az');
  fs.copyFileSync(FAKE_AZ, az);
  fs.chmodSync(az, 0o755);
  require('./lib/fake-tool.js').windowsShim(az); // en Windows Node no lanza un guion sin extensión: el doble lleva su .exe
  Object.assign(m.env, { TYCON_ADO_CMD: az, FIXAZ: fix });
  return { ...m, fix };
}

test('AdoList_MapsFields @story-8.131 @ac-12', async () => {
  const w = mundoAzure([[
    prAzure(7, { isDraft: true, mergeStatus: 'conflicts', autoCompleteSetBy: { id: 'x' } }),
    prAzure(8, { mergeStatus: 'queued' }),
    prAzure(9, { mergeStatus: 'rejectedByPolicy', autoCompleteSetBy: { id: 'y' } }),
    prAzure(10, { repository: { name: 'Otro', project: { name: 'Producto' } } }),
    prAzure(11, { repository: { name: 'backend', project: { name: 'Producto' } } }),
  ]]);
  const r = await P().run('change-request.list', {}, { env: w.env, repo: AZ });
  assert.strictEqual(C().shapeProblem(r), null, JSON.stringify(r));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.map((p) => p.number), [7, 8, 9, 11], 'el pedido de otro repo del proyecto queda afuera; el nombre no distingue mayúsculas');
  const [a, b, c] = r.value;
  assert.deepStrictEqual(a, { number: 7, draft: true, autoComplete: true, mergeState: 'conflict', sourceBranch: 'story/7', sourceCommit: '7'.padStart(40, 'a'), createdAt: '2026-10-25T10:00:00Z', title: 'pedido 7', author: null, ciRunning: null, autoCompleteCommand: `az repos pr update --id 7 --auto-complete true --org https://dev.azure.com/${AZ.org}` });
  assert.strictEqual(b.mergeState, 'pending');
  assert.strictEqual(b.autoComplete, false);
  assert.strictEqual(c.mergeState, 'unknown');
  const llamadas = fs.readFileSync(path.join(w.fix, 'llamadas.log'), 'utf8');
  assert.match(llamadas, /searchCriteria\.status=active/);
  assert.match(llamadas, /project=Producto/);
});

test('AdoList_AzFails_NoMedido @story-8.131 @ac-12', async () => {
  const w = mundoAzure([[prAzure(7)]]);
  w.env.TYCON_AZ_FAIL = 'prs';
  const r = await P().run('change-request.list', {}, { env: w.env, repo: AZ });
  assert.strictEqual(r.ok, false);
  assert.notStrictEqual(r.reason, undefined);
  assert.ok(['no_medido', 'rechazado', 'sin_credencial', 'red'].includes(r.reason), r.reason);
  assert.ok(!Array.isArray(r.value), 'nunca una lista vacía');
  const basura = mundoAzure([[prAzure(7)]]);
  basura.env.TYCON_AZ_GARBAGE = 'prs';
  const g = await P().run('change-request.list', {}, { env: basura.env, repo: AZ });
  assert.deepStrictEqual([g.ok, g.reason], [false, 'no_medido']);
});

test('AdoList_Paginates @story-8.131 @ac-12', async () => {
  const uno = Array.from({ length: 100 }, (_, i) => prAzure(i + 1));
  const dos = Array.from({ length: 51 }, (_, i) => prAzure(i + 100));
  const w = mundoAzure([uno, dos]);
  const r = await P().run('change-request.list', {}, { env: w.env, repo: AZ });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.value.length, 150);
});

test('AdoList_ShiftBetweenPages_NoMedido @story-8.131 @ac-12', async () => {
  // entre una página y la otra se cerró un pedido más nuevo: la lista corrió un lugar y el del borde (el 100) no
  // aparece en ninguna. Leerla como entera borraría su reloj
  const uno = Array.from({ length: 100 }, (_, i) => prAzure(i + 1));
  const dos = Array.from({ length: 50 }, (_, i) => prAzure(i + 101));
  const w = mundoAzure([uno, dos]);
  const r = await P().run('change-request.list', {}, { env: w.env, repo: AZ });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /cambió mientras se leía/);
  assert.strictEqual(r.value, undefined, 'nunca la lista con un hueco');
});

test('AdoList_Windows_AzThroughConsole @story-8.131 @ac-12', () => {
  // en Windows `az` es az.cmd, que node sólo corre por la consola: los argumentos van entre comillas
  const { llamadaAz } = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'change-requests.js'));
  const args = ['devops', 'invoke', '--route-parameters', 'project=Mi Proyecto', '$top=100', '--org', 'https://dev.azure.com/acme'];
  const win = llamadaAz('az', args, 'win32');
  assert.strictEqual(win.shell, true);
  assert.deepStrictEqual(win.args, args.map((a) => `"${a}"`));
  assert.deepStrictEqual(llamadaAz('az', args, 'darwin'), { file: 'az', args, shell: false });
  assert.deepStrictEqual(llamadaAz('/x/fake-az', args, 'win32'), { file: '/x/fake-az', args, shell: false }, 'un doble con ruta no pasa por la consola');
  // un doble `.js` corre con Node en cualquier sistema: en Windows un guion sin extensión no se puede lanzar directo
  for (const so of ['win32', 'darwin']) {
    assert.deepStrictEqual(llamadaAz('/x/az.js', args, so), { file: process.execPath, args: ['/x/az.js', ...args], shell: false }, `doble .js en ${so}`);
  }
  assert.match(llamadaAz('az', ['project=a&b'], 'win32').problem, /no seguros/);
  assert.strictEqual(Object.keys(require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'change-requests.js'))).includes('llamadaAz'), false,
    'no es una operación del conector');
});

test('AdoList_PageCap_NoMedido @story-8.131 @ac-12', async () => {
  const lleno = (base) => Array.from({ length: 100 }, (_, i) => prAzure(base + i + 1));
  const w = mundoAzure([lleno(0), lleno(99), lleno(198)]);
  const r = await P().run('change-request.list', { maxPages: 2 }, { env: w.env, repo: AZ });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /tope/);
  assert.strictEqual(r.value, undefined, 'nunca la lista cortada');
});

test('T122 PrRead_ContractAndConnectors @story-2.81 @ac-65', async () => {
  const c = C();
  assert.ok(c.OPERATIONS.includes('change-request.read'));
  assert.ok(c.REPO_OPERATIONS.includes('change-request.read'), 'va por la plataforma del repo');
  for (const plat of ['azure-devops', 'github']) {
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', plat, 'integration.json'), 'utf8'));
    assert.ok(man.operations.includes('change-request.read'), `${plat} la declara`);
  }
  const MERGED = '2026-11-01T18:30:00Z';
  // GitHub
  const estado = estadoGh({
    pulls: { 'acme/portal': [
      { number: 11, state: 'open', title: 'abierto', head: { ref: 'a', sha: 'a1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' }, merge_queue: { state: 'QUEUED' } },
      { number: 12, state: 'open', draft: true, title: 'borrador', head: { ref: 'b', sha: 'b1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
      { number: 13, state: 'open', title: 'fuera', head: { ref: 'c', sha: 'c1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
      { number: 14, state: 'closed', merged_at: MERGED, title: 'entró', body: 'Lo que hace.', commits: ['fix: x\n\nCierra: T-5'], head: { ref: 'd', sha: 'd1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
      { number: 15, state: 'closed', merged_at: null, title: 'cerrado', head: { ref: 'e', sha: 'e1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
    ] },
  });
  const m = mundo({ platform: { default: 'github' } });
  const env = { ...m.env, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estado };
  const gh = (number) => P().run('change-request.read', { number }, { env, repo: GH });
  let r = await gh(11);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(
    { number: r.value.number, state: r.value.state, draft: r.value.draft, inQueue: r.value.inQueue, mergedAt: r.value.mergedAt },
    { number: 11, state: 'open', draft: false, inQueue: true, mergedAt: null },
  );
  r = await gh(12);
  assert.deepStrictEqual([r.value.state, r.value.draft], ['open', true]);
  r = await gh(13);
  assert.deepStrictEqual([r.value.state, r.value.inQueue, r.value.autoComplete, r.value.commitMessages], ['open', false, false, null], 'los commits, sólo de uno que entró');
  r = await gh(14);
  assert.deepStrictEqual([r.value.state, r.value.mergedAt, r.value.commitMessages], ['merged', MERGED, ['fix: x\n\nCierra: T-5']], 'con los commits (T-941)');
  r = await gh(15);
  assert.deepStrictEqual([r.value.state, r.value.mergedAt], ['closed', null]);
  r = await gh(999);
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_encontrado'], JSON.stringify(r));
  // sin número no se pregunta
  r = await gh('12; rm');
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
  // Azure DevOps
  const w = mundoAzure([[]]);
  fs.writeFileSync(path.join(w.fix, 'repos-pr.json'), JSON.stringify([
    prAzure(21, { autoCompleteSetBy: { id: 'quien' } }),
    prAzure(22, { isDraft: true }),
    prAzure(23),
    prAzure(24, { status: 'completed', closedDate: MERGED, description: 'Lo que hace.', repository: { id: 'r-1', name: 'Backend', project: { name: 'Producto' } } }),
    prAzure(25, { status: 'abandoned', closedDate: MERGED }),
    prAzure(26, { repository: { name: 'OtroRepo', project: { name: 'Producto' } } }),
    // el mismo nombre de repo en otro proyecto de la organización: el número es de toda la organización
    prAzure(27, { repository: { name: 'Backend', project: { name: 'OtroProyecto' } } }),
  ]));
  const az = (number) => P().run('change-request.read', { number }, { env: w.env, repo: AZ });
  r = await az(21);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual({ number: r.value.number, state: r.value.state, draft: r.value.draft, autoComplete: r.value.autoComplete, mergedAt: r.value.mergedAt }, { number: 21, state: 'open', draft: false, autoComplete: true, mergedAt: null });
  r = await az(22);
  assert.deepStrictEqual([r.value.state, r.value.draft], ['open', true]);
  r = await az(23);
  assert.deepStrictEqual([r.value.state, r.value.autoComplete], ['open', false]);
  fs.writeFileSync(path.join(w.fix, 'commits-pr-24.json'), JSON.stringify({ count: 1, value: [{ commitId: 'c'.repeat(40), comment: 'fix: x\n\nCloses: T-5' }] }));
  r = await az(24);
  assert.deepStrictEqual([r.value.state, r.value.mergedAt, r.value.commitMessages], ['merged', MERGED, ['fix: x\n\nCloses: T-5']], 'con los commits (T-941)');
  // Azure corta en la lista el mensaje de un commit con cuerpo: se lee entero por su id
  fs.writeFileSync(path.join(w.fix, 'commits-pr-24.json'), JSON.stringify({ count: 1, value: [{ commitId: 'c'.repeat(40), comment: 'fix: x…', commentTruncated: true }] }));
  fs.writeFileSync(path.join(w.fix, `commit-${'c'.repeat(40)}.json`), JSON.stringify({ commitId: 'c'.repeat(40), comment: 'fix: x\n\nlo largo del cuerpo\n\nCierra: T-5' }));
  assert.deepStrictEqual((await az(24)).value.commitMessages, ['fix: x\n\nlo largo del cuerpo\n\nCierra: T-5']);
  // si el entero no se lee, no hay commits: quien lee no lo toma por «no declara nada»
  fs.unlinkSync(path.join(w.fix, `commit-${'c'.repeat(40)}.json`));
  assert.strictEqual((await az(24)).value.commitMessages, null);
  r = await az(25);
  assert.deepStrictEqual([r.value.state, r.value.mergedAt], ['closed', null]);
  for (const n of [999, 26, 27]) {
    r = await az(n);
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_encontrado'], `${n}: ${JSON.stringify(r)}`);
  }
  // el proyecto se compara sin mayúsculas, y un repo sin proyecto en su identidad no lo mira
  r = await P().run('change-request.read', { number: 23 }, { env: w.env, repo: { ...AZ, project: 'producto' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});


// T-952: Azure corta el mensaje de cada commit con cuerpo y cada entero es un az aparte, que tarda en arrancar. Uno tras
// otro, ocho no entraban en el tope de quien lee (la oficina: 15 s) y el pedido quedaba sin decidir
test('T122b PrRead_AzureManyTruncatedCommits_ReadTogether — ocho commits cortados entran en un tope que uno tras otro no alcanza (T-952)', async () => {
  const MERGED = '2026-11-01T18:30:00Z';
  const w = mundoAzure([[]]);
  fs.writeFileSync(path.join(w.fix, 'repos-pr.json'), JSON.stringify([prAzure(24, { status: 'completed', closedDate: MERGED, repository: { id: 'r-1', name: 'Backend', project: { name: 'Producto' } } })]));
  const ids = Array.from({ length: 8 }, (_, i) => String(i + 1).repeat(40));
  const enteros = ids.map((_, i) => `fix: ${i}\n\nel cuerpo\n\nCierra: T-${i + 1}`);
  fs.writeFileSync(path.join(w.fix, 'commits-pr-24.json'), JSON.stringify({ count: 9, value: [{ commitId: 'a'.repeat(40), comment: 'chore: sin cuerpo' }, ...ids.map((id) => ({ commitId: id, comment: 'fix: …', commentTruncated: true }))] }));
  ids.forEach((id, i) => fs.writeFileSync(path.join(w.fix, `commit-${id}.json`), JSON.stringify({ commitId: id, comment: enteros[i] })));
  // cada lectura tarda 900 ms: uno tras otro son más de 7 s, y el tope es de 5
  fs.writeFileSync(path.join(w.fix, 'commit-demora-ms.txt'), '900');
  const ahora = () => performance.timeOrigin + performance.now();
  const r = await P().run('change-request.read', { number: 24, deadlineMs: ahora() + 5000 }, { env: w.env, repo: AZ });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.commitMessages, ['chore: sin cuerpo', ...enteros], 'los enteros, en el orden del pedido');
  // si uno no se lee, no hay commits: quien lee no lo toma por «no declara nada»
  fs.unlinkSync(path.join(w.fix, `commit-${ids[5]}.json`));
  fs.writeFileSync(path.join(w.fix, 'commit-demora-ms.txt'), '0');
  assert.strictEqual((await P().run('change-request.read', { number: 24 }, { env: w.env, repo: AZ })).value.commitMessages, null);
});

// T-952: el az de Homebrew es un guion que corre Python sin reemplazarse. Al vencer el tope, matar sólo al guion dejaba
// vivo lo que lanzó, con la salida abierta: la capa no salía hasta que eso terminaba, y quien la lanza perdía la respuesta
test('T122c PrRead_AzureCommitTimeout_KillsWhatAzLaunched — al vencer el tope no queda vivo lo que lanzó el az y la capa sale (T-952)', { skip: process.platform === 'win32' }, () => {
  const MERGED = '2026-11-01T18:30:00Z';
  const w = mundoAzure([[]]);
  fs.writeFileSync(path.join(w.fix, 'repos-pr.json'), JSON.stringify([prAzure(24, { status: 'completed', closedDate: MERGED, repository: { id: 'r-1', name: 'Backend', project: { name: 'Producto' } } })]));
  const ids = ['1'.repeat(40), '2'.repeat(40)];
  fs.writeFileSync(path.join(w.fix, 'commits-pr-24.json'), JSON.stringify({ count: 2, value: ids.map((id) => ({ commitId: id, comment: 'fix: …', commentTruncated: true })) }));
  ids.forEach((id) => fs.writeFileSync(path.join(w.fix, `commit-${id}.json`), JSON.stringify({ commitId: id, comment: 'fix: x\n\nCierra: T-1' })));
  fs.writeFileSync(path.join(w.fix, 'commit-demora-ms.txt'), '30000');
  // un az que lanza al de mentira sin reemplazarse, como el guion de Homebrew a Python
  const envoltorio = path.join(tmp('envoltorio-'), 'az');
  fs.writeFileSync(envoltorio, `#!/bin/sh\n"${w.env.TYCON_ADO_CMD}" "$@"\n`, { mode: 0o755 });
  require('./lib/fake-tool.js').windowsShim(envoltorio); // en Windows Node no lanza un guion sin extensión: lleva su .exe
  const capa = path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js');
  const codigo = `require(${JSON.stringify(capa)}).run('change-request.read', { number: 24, deadlineMs: performance.timeOrigin + performance.now() + 2500 }, ` +
    `{ env: process.env, repo: ${JSON.stringify(AZ)} }).then((r) => process.stdout.write(JSON.stringify(r.value ? r.value.commitMessages : r)));`;
  const t0 = performance.now();
  const r = spawnSync(process.execPath, ['-e', codigo], { env: { ...w.env, TYCON_ADO_CMD: envoltorio }, encoding: 'utf8', timeout: 25000, windowsHide: true });
  const ms = performance.now() - t0;
  assert.strictEqual(r.stdout, 'null', `sin los enteros a tiempo, null: ${r.stdout} ${r.stderr}`);
  assert.ok(ms < 12000, `la capa tardó ${Math.round(ms)} ms en salir: quedó vivo lo que lanzó el az`);
});
test('T22 Conector_LeerPedido_DevuelveMergeCommit @story-8.205 @ac-3', async () => {
  const FUSION = 'abcdef1234567890abcdef1234567890abcdef12';
  const PRUEBA = '1111111111111111111111111111111111111111';
  // GitHub da merge_commit_sha también con el pedido abierto (el commit de prueba): sólo cuenta con merged_at
  const pr = (number, o) => ({ number, title: `pedido ${number}`, head: { ref: `r${number}`, sha: 'a1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' }, ...o });
  const m = mundo({ platform: { default: 'github' } });
  const env = { ...m.env, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estadoGh({ pulls: { 'acme/portal': [
    pr(31, { state: 'open', merge_commit_sha: PRUEBA }),
    pr(32, { state: 'closed', merged_at: '2026-11-01T18:30:00Z', merge_commit_sha: FUSION }),
    pr(33, { state: 'closed', merged_at: null, merge_commit_sha: PRUEBA }),
    pr(34, { state: 'closed', merged_at: '2026-11-01T18:30:00Z', merge_commit_sha: 'no es un commit' }),
  ] } }) };
  const gh = async (number) => { const r = await P().run('change-request.read', { number }, { env, repo: GH }); assert.strictEqual(r.ok, true, JSON.stringify(r)); return [r.value.state, r.value.mergeCommit]; };
  assert.deepStrictEqual(await gh(31), ['open', null]);
  assert.deepStrictEqual(await gh(32), ['merged', FUSION]);
  assert.deepStrictEqual(await gh(33), ['closed', null]);
  assert.deepStrictEqual(await gh(34), ['merged', null], 'un commit ilegible no se da');
  // Azure DevOps
  const w = mundoAzure([[]]);
  fs.writeFileSync(path.join(w.fix, 'repos-pr.json'), JSON.stringify([
    prAzure(41, { lastMergeCommit: { commitId: PRUEBA } }),
    prAzure(42, { status: 'completed', closedDate: '2026-11-01T18:30:00Z', lastMergeCommit: { commitId: FUSION.toUpperCase() } }),
    prAzure(43, { status: 'abandoned', closedDate: '2026-11-01T18:30:00Z', lastMergeCommit: { commitId: PRUEBA } }),
    prAzure(44, { status: 'completed', closedDate: '2026-11-01T18:30:00Z' }),
  ]));
  const az = async (number) => { const r = await P().run('change-request.read', { number }, { env: w.env, repo: AZ }); assert.strictEqual(r.ok, true, JSON.stringify(r)); return [r.value.state, r.value.mergeCommit]; };
  assert.deepStrictEqual(await az(41), ['open', null]);
  assert.deepStrictEqual(await az(42), ['merged', FUSION], 'en minúsculas');
  assert.deepStrictEqual(await az(43), ['closed', null]);
  assert.deepStrictEqual(await az(44), ['merged', null], 'completado sin su commit');
});

test('T30 Contrato_EstimateEnCreateYUpdate @story-2.75 @ac-27', async () => {
  const { estimateProblem, ESTIMATE_OPERATIONS } = C();
  assert.deepStrictEqual([...ESTIMATE_OPERATIONS], ['work-item.create', 'work-item.update']);
  assert.strictEqual(estimateProblem({ value: 16, unit: 'hours', hours: 16, level: 'historia', version: 2 }), null);
  assert.strictEqual(estimateProblem({ value: 5, unit: 'points' }), null, 'hours, level y version son opcionales');
  for (const malo of [{ value: 0, unit: 'hours' }, { value: 3, unit: 'weeks' }, '16 h', null, [16], { value: 2, unit: 'days', hours: -1 }, { value: 2, unit: 'days', version: 1.5 }]) {
    assert.strictEqual(typeof estimateProblem(malo), 'string', `sin forma: ${JSON.stringify(malo)}`);
  }
  // la capa contesta rechazado sin llamar al conector; en una operación que no lleva estimación, la ignora
  const m = mundo({ platform: { default: 'fake-platform' } });
  m.env.TYCON_FAKE_PLATFORM_TOKEN = ['tok', 'falso'].join('-');
  m.env.FAKE_PLATFORM_LOG = path.join(tmp('log-'), 'llamadas.log');
  const r = await P().run('work-item.create', { title: 'x', estimate: { value: 0, unit: 'hours' } }, { env: m.env });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
  assert.match(r.detail, /estimación/);
  const u = await P().run('work-item.update', { id: 1, estimate: { value: 3, unit: 'weeks' } }, { env: m.env });
  assert.deepStrictEqual([u.ok, u.reason], [false, 'rechazado']);
  assert.strictEqual(fs.existsSync(m.env.FAKE_PLATFORM_LOG), false, 'el conector no se llamó');
  const k = await P().run('work-item.close', { id: 1, estimate: { value: 0, unit: 'weeks' } }, { env: m.env });
  assert.strictEqual(k.ok, true, 'cerrar no lleva estimación: se ignora');
  // el núcleo no nombra campos de ninguna herramienta
  const texto = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'), 'utf8');
  assert.doesNotMatch(texto, /Microsoft\.VSTS|OriginalEstimate|StoryPoints|ProjectV2/);
});

test('DependencyNotices_LoDeAzureViveEnSuConector: work-items.js queda neutro y lo de Azure DevOps va a su conector', () => {
  const AZ = path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'dependency-notices.js');
  assert.ok(fs.existsSync(AZ), 'está en integrations/azure-devops/scripts/');
  const m = require(AZ);
  for (const f of ['main', 'hablar', 'volcar', 'crearAz', 'cacheDeCategorias']) assert.strictEqual(typeof m[f], 'function', f);
  const wi = fs.readFileSync(path.join(ROOT, 'scripts', 'nightly', 'dependencies', 'work-items.js'), 'utf8');
  // la entrada no elige por el nombre de una plataforma ni habla con ninguna
  assert.doesNotMatch(wi, /=== '(github|azure)'|'azure-devops'|Microsoft\.VSTS|TYCON_ADO_CMD|Project Administrators/);
  const lista = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'neutrality-allowlist.json'), 'utf8'));
  assert.ok(!JSON.stringify(lista).includes('scripts/nightly/dependencies/work-items.js'), 'work-items.js sale de la lista de neutralidad');
});

// 🔴 Falla con: un conector que no devuelve la rama de origen del pedido (el freno de pedidos la necesita para juzgar
// `--delete-source-branch` en un `update`).
test('T123 PrRead_GivesTheSourceBranch — leer un pedido devuelve su rama de origen, en las dos plataformas', async () => {
  const m = mundo({ platform: { default: 'github' } });
  const env = { ...m.env, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: estadoGh({ pulls: { 'acme/portal': [
    { number: 51, state: 'open', title: 'a', head: { ref: 'story/8.1-algo', sha: 'a1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
    { number: 52, state: 'open', title: 'b', head: { sha: 'b1' }, base: { repo: { full_name: 'acme/portal' } }, user: { login: 'x', type: 'User' } },
  ] } }) };
  const gh = async (number) => (await P().run('change-request.read', { number }, { env, repo: GH })).value.sourceBranch;
  assert.strictEqual(await gh(51), 'story/8.1-algo');
  assert.strictEqual(await gh(52), null, 'sin rama, null');
  const w = mundoAzure([[]]);
  fs.writeFileSync(path.join(w.fix, 'repos-pr.json'), JSON.stringify([prAzure(61), prAzure(62, { sourceRefName: 'refs/heads/dev' }), prAzure(63, { sourceRefName: 'refs/pull/63/merge' })]));
  const az = async (number) => (await P().run('change-request.read', { number }, { env: w.env, repo: AZ })).value.sourceBranch;
  assert.strictEqual(await az(61), 'story/61');
  assert.strictEqual(await az(62), 'dev');
  assert.strictEqual(await az(63), null, 'algo que no es una rama, null');
});

// 🔴 Falla con: un conector cuyos comandos crudos de pedido (crear o juntar) el freno de guardar no lee como pedido —
// salen de una corrida sin la ventana de la persona—, o un manifiesto que declara como pedido un comando que no está en
// su lista de comandos crudos.
test('T124 ChangeRequestCommands_SaveBrakeAsks — cada comando de pedido que declara un conector pasa por el freno de guardar', () => {
  const freno = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'));
  const leidas = INT.listManifests();
  assert.deepStrictEqual(leidas.problems, []);
  // los que atienden alguna operación de pedido de cambio (abrir, juntar, votar...) tienen que declarar sus comandos;
  // uno que sólo lleva las tarjetas no atiende ninguna, y entonces no declara comandos de pedido
  const deTodas = leidas.manifests.filter((m) => m.kind === 'platform');
  const plataformas = deTodas.filter((m) => m.operations.some((o) => o.startsWith('change-request.')));
  for (const m of deTodas.filter((x) => !plataformas.includes(x))) {
    assert.deepStrictEqual(m.changeRequestCommands || [], [], `${m.name}: no atiende pedidos de cambio y declara comandos de pedido`);
  }
  assert.ok(plataformas.length >= 2, 'hay conectores de plataforma que medir');
  for (const m of plataformas) {
    assert.ok(m.changeRequestCommands.length, `${m.name}: declara qué comandos crudos crean o juntan un pedido`);
    for (const c of m.changeRequestCommands) {
      const leidos = freno.comandosQueGuardan(`${c} --title x`, os.tmpdir()).filter((x) => x.tipo === 'pr');
      assert.deepStrictEqual(leidos.map((x) => x.forma), [c.trim()], `${m.name}: «${c}» pasa por la ventana`);
    }
  }
  // un comando de pedido que no está entre los crudos es un manifiesto roto
  const dir = tmp('int-');
  const origen = plataformas[0];
  copiar(origen.dir, path.join(dir, origen.name));
  const archivo = path.join(dir, origen.name, 'integration.json');
  const man = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  man.changeRequestCommands = [...man.changeRequestCommands, 'otro pedido create'];
  fs.writeFileSync(archivo, JSON.stringify(man));
  const rota = INT.listManifests({ dir });
  assert.ok(rota.problems.some((p) => p.name === origen.name && p.reasons.some((r) => /changeRequestCommands.*otro pedido create.*no está en «rawCommands»/.test(r))), JSON.stringify(rota.problems));
});

// 🔴 Falla con: un conector cuyo borrador o cuyo «marcar listo» el freno de guardar no puede leer (lo declara mal y el
// lector lo deja pasar), GitLab con un borrador que el freno no sabe cerrar, o el núcleo del freno nombrando la
// herramienta de una plataforma.
test('PlatformContract_DraftFields (T8) @story-8.332 @ac-8', () => {
  const leidas = INT.listManifests();
  assert.deepStrictEqual(leidas.problems, []);
  const de = (n) => leidas.manifests.find((m) => m.name === n);
  for (const n of ['github', 'azure-devops']) {
    const m = de(n);
    assert.ok(m.draftOptions.length, `${n}: declara cómo es un borrador`);
    assert.ok(m.readyCommands.length, `${n}: declara cómo se marca listo`);
    for (const d of m.draftOptions) assert.ok(m.changeRequestCommands.includes(d.command), `${n}: «${d.command}» crea un pedido`);
  }
  const gitlab = INT.listManifests({ dir: path.join(ROOT, 'integrations') }).manifests.find((m) => m.name === 'gitlab');
  assert.ok(gitlab, 'el conector de GitLab se lee');
  assert.deepStrictEqual([gitlab.draftOptions, gitlab.readyCommands], [[], []], 'GitLab no declara borrador ni listo');
  // rawCommands() los devuelve: el borrador en el comando que crea, el listo aparte, que no es un comando crudo
  const crudos = P().rawCommands();
  const crear = crudos.find((c) => c.name === 'github' && c.words.join(' ') === 'gh pr create');
  assert.ok(crear && crear.draft && crear.draft.options.some((o) => o.name === '--draft'), JSON.stringify(crear));
  const listo = crudos.find((c) => c.name === 'github' && c.ready);
  assert.ok(listo && listo.words.join(' ') === 'gh pr ready' && listo.ready.unless.length, JSON.stringify(listo));
  const update = crudos.find((c) => c.name === 'azure-devops' && c.ready);
  assert.ok(update && update.ready.when.some((o) => o.name === '--draft' && o.separateValue === true) && update.ready.abbreviations === true, JSON.stringify(update));
  // az cambia `@archivo` por lo que trae antes de leer sus opciones: el conector lo declara en los dos campos
  assert.strictEqual(update.ready.argumentFiles, '@', JSON.stringify(update));
  // completar el pedido lo mergea: el conector lo declara como un valor de `--status`
  assert.ok(update.ready.when.some((o) => o.name === '--status' && Array.isArray(o.values) && o.values.includes('completed')), JSON.stringify(update));
  assert.strictEqual(crudos.find((c) => c.name === 'azure-devops' && c.draft).draft.argumentFiles, '@');
  assert.ok(!crudos.some((c) => c.name === 'gitlab' && (c.draft || c.ready)), 'GitLab, ninguno');
  assert.strictEqual(P().rawCommandOf('gh pr ready 12'), null, 'marcar listo no es un comando que la capa reemplaza');
  // un campo mal formado deja el manifiesto roto, con su motivo; sin los campos es válido
  const ok = { name: 'buena', label: 'Buena', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'],
    rawCommands: ['x pr create', 'x pr update'], changeRequestCommands: ['x pr create'] };
  const opcion = { name: '--draft', separateValue: false };
  const d = tmp('manifiestos-');
  const poner = (n, m) => { fs.mkdirSync(path.join(d, n), { recursive: true }); fs.writeFileSync(path.join(d, n, 'integration.json'), JSON.stringify({ ...m, name: n })); };
  poner('buena', ok);
  poner('completa', { ...ok, draftOptions: [{ command: 'x pr create', options: [opcion, { name: '-d', separateValue: false }], abbreviations: false }],
    readyCommands: [{ command: 'x pr ready', unless: [{ name: '--undo', separateValue: false }] }, { command: 'x pr update', when: [opcion], abbreviations: true }] });
  const MALOS = [
    ['nolista', { draftOptions: { command: 'x pr create' } }, /«draftOptions» es una lista/],
    ['noescrea', { draftOptions: [{ command: 'x pr update', options: [opcion] }] }, /«draftOptions»: «x pr update» no está en «changeRequestCommands»/],
    ['sinopciones', { draftOptions: [{ command: 'x pr create', options: [] }] }, /«draftOptions»: «x pr create» lleva una lista de opciones/],
    ['nombremalo', { draftOptions: [{ command: 'x pr create', options: [{ name: 'draft', separateValue: false }] }] }, /la opción «draft» se escribe/],
    ['separadomalo', { draftOptions: [{ command: 'x pr create', options: [{ name: '--draft', separateValue: 'no' }] }] }, /«separateValue» es true o false/],
    ['abreviamalo', { draftOptions: [{ command: 'x pr create', options: [opcion], abbreviations: 'si' }] }, /«abbreviations» es true o false/],
    ['archivomalo', { draftOptions: [{ command: 'x pr create', options: [opcion], argumentFiles: '@@' }] }, /«argumentFiles» es un solo signo/],
    ['valoresmalos', { readyCommands: [{ command: 'x pr update', when: [{ name: '--status', separateValue: true, values: [] }] }] }, /«values» es una lista de valores escritos/],
    ['archivoletra', { readyCommands: [{ command: 'x pr ready', argumentFiles: 'a' }] }, /«argumentFiles» es un solo signo/],
    ['repetido', { draftOptions: [{ command: 'x pr create', options: [opcion] }, { command: 'x pr create', options: [opcion] }] }, /«draftOptions»: «x pr create» está dos veces/],
    ['listonolista', { readyCommands: 'x pr ready' }, /«readyCommands» es una lista/],
    ['losdos', { readyCommands: [{ command: 'x pr ready', when: [opcion], unless: [opcion] }] }, /«readyCommands»: «x pr ready» lleva «when» o «unless», no los dos/],
    ['whenvacio', { readyCommands: [{ command: 'x pr ready', when: [] }] }, /«readyCommands»: «x pr ready»: «when» es una lista de opciones/],
    ['listoquecrea', { readyCommands: [{ command: 'x pr create' }] }, /«readyCommands»: «x pr create» crea un pedido/],
    ['sinverbo', { readyCommands: [{ command: 'x' }] }, /«readyCommands»: un comando con su programa y su verbo/],
  ];
  for (const [n, extra] of MALOS) poner(n, { ...ok, ...extra });
  poner('otrotipo', { name: 'otrotipo', label: 'Otro', kind: 'notify', draftOptions: [], readyCommands: [] });
  const r = INT.listManifests({ dir: d });
  const motivos = (n) => JSON.stringify((r.problems.find((x) => x.name === n) || {}).reasons || null);
  assert.ok(INT.find('buena', { kind: 'platform', dir: d }), `sin los campos es válido: ${motivos('buena')}`);
  const completa = INT.find('completa', { kind: 'platform', dir: d });
  assert.ok(completa, `con los campos bien escritos es válido: ${motivos('completa')}`);
  assert.deepStrictEqual(completa.readyCommands.map((c) => c.command), ['x pr ready', 'x pr update']);
  for (const [n, , rx] of MALOS) {
    assert.ok(!INT.find(n, { kind: 'platform', dir: d }), `${n} no se carga`);
    assert.match(motivos(n), rx, n);
  }
  assert.match(motivos('otrotipo'), /«draftOptions» es sólo de un conector de plataforma/);
  assert.match(motivos('otrotipo'), /«readyCommands» es sólo de un conector de plataforma/);
  // el freno lee lo que declaran los conectores: no nombra ninguna herramienta
  const freno = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'), 'utf8');
  assert.deepStrictEqual(freno.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\b(gh|az|glab)\b/i.test(l)).map(([i, l]) => `${i}: ${l.trim()}`), [],
    'save-brake.js no nombra gh, az ni glab');
});

test('T14 Conformance_ClickUp_DeclaredOps @story-1.9 @ac-13 — sin token, cada operación contesta dentro del contrato y sin red', async (t) => {
  const { arrancarClickupFalso } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-clickup.js'));
  const api = await arrancarClickupFalso({ token: 'no-se-usa' });
  t.after(() => api.cerrar());
  const m = mundo({ platform: { workItems: 'clickup', pending: 'clickup' } });
  copiar(path.join(ROOT, 'integrations', 'clickup'), path.join(m.env.TYCON_INTEGRATIONS_DIR, 'clickup'));
  delete m.env.TYCON_CLICKUP_TOKEN;
  m.env.TYCON_CLICKUP_API_URL = api.base;
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'clickup', 'integration.json'), 'utf8'));
  assert.ok(man.operations.length > 0, 'declara operaciones');
  const r = await P().conformance('clickup', { env: m.env });
  assert.deepStrictEqual(r.problems, [], JSON.stringify(r));
  // sin token, ninguna llama a la API: cada una contesta sin_credencial
  for (const op of man.operations) {
    // el comentario vivo (T-539) lleva su clave y su marca: sin ellas la capa lo rechaza antes del conector
    const vivo = op === 'work-item.status-comment' ? { key: 'k1', text: require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js')).statusMarker('k1') } : {};
    // los pendientes (T-596) llevan su lugar, su clase y su clave: sin ellos el conector no llega a pedir el token
    const pendiente = op.startsWith('pending.') ? { place: { list: '900100000077' }, kind: 'deuda', key: 'DEF-1', outcome: 'hecho', reason: 'r' } : {};
    const x = await P().run(op, { id: 'abc123', tag: 'story-1.9', title: 'x', ...vivo, ...pendiente }, { env: m.env });
    assert.strictEqual(x.reason, 'sin_credencial', `${op}: ${JSON.stringify(x)}`);
  }
  assert.deepStrictEqual(api.llamadas, [], 'ninguna llamada a la API');
});

// 🔴 Falla con: una operación nueva que acepta el conector nombrado sin que nadie lo haya decidido, o un perfil roto que
// impide leer de la herramienta que se nombra.
test('12.1-T14b Platform_NamedConnector_OnlyReads @story-12.1 @ac-14 — nombrar el conector vale para leer lo asignado y una tarjeta; con las demás, rechazado', () => {
  const m = mundo({ platform: 'no-existe' });
  for (const op of C().OPERATIONS) {
    const r = P().choose(op, { env: m.env, connector: 'github', repo: GH, source: { platform: 'github' } });
    if (['work-item.read', 'assigned.list'].includes(op)) assert.deepStrictEqual(r, { ok: true, value: { connector: 'github', origin: 'pedido' } }, op);
    else assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], op);
  }
  assert.strictEqual(P().choose('work-item.read', { env: m.env }).reason, 'sin_plataforma', 'sin nombrarlo decide el perfil, y está roto');
});

test('Platform_DesdeUnaCopiaDeTrabajo_LeeElPerfilYTeamReposDelArbolInstalado (T-943) — una copia del arnés (un puesto, un worktree) no trae los archivos del equipo: valen los del arbol instalado', (t) => {
  // 🔴 rojo si: corrida desde una copia sin team-profile.json ni team-repos.json, la capa de plataforma lee la copia y
  //    queda «sin plataforma» aunque el arnés instalado de la misma casa los tenga
  const tienePropios = ['team-repos.json', 'team-profile.json', 'perfil-equipo.json'].some((n) => fs.existsSync(path.join(ROOT, n)));
  if (tienePropios) { t.skip('este árbol trae sus propios archivos del equipo: no es una copia de trabajo'); return; }
  const m = mundo({ platform: { default: 'github' } });
  // el árbol del mundo es el instalado: el lugar del arnés de la casa apunta a él, y es un clon (trae el instalador)
  fs.mkdirSync(path.join(m.tree, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(m.tree, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  fs.mkdirSync(path.join(m.home, '.claude'), { recursive: true });
  fs.symlinkSync(m.tree, path.join(m.home, '.claude', 'tycon-harness'));
  const env = { ...m.env };
  delete env.TYCON_TREE;
  const r = P().chosen({ env, home: m.home });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(r.value, ['github'], 'la plataforma que eligió el perfil instalado y la de los repos de su team-repos.json');
  assert.strictEqual(P().profileChoice({ env, home: m.home }).value.default, 'github');
  // el mismo árbol para las herramientas que lo calculan por su cuenta (el cuidador, la oficina, la aprobación de ramas)
  assert.strictEqual(P().teamTree({ env, home: m.home }), fs.realpathSync(m.tree));
  assert.strictEqual(P().teamTree({ env, home: tmp('casa-sin-arnes-') }), ROOT, 'sin arnés instalado, la copia');
  // quien nombra el árbol lo lee tal cual: un árbol sin archivos sigue sin ellos
  const vacio = tmp('arbol-vacio-');
  const nombrado = P().chosen({ env: { ...env, TYCON_TREE: vacio }, home: m.home });
  assert.deepStrictEqual(nombrado.value, [], JSON.stringify(nombrado));
  // una casa sin arnés instalado: la copia, como antes
  const sinLugar = P().chosen({ env: { ...env, HOME: tmp('casa-sin-arnes-') }, home: tmp('casa-sin-arnes-') });
  assert.deepStrictEqual(sinLugar.value, [], JSON.stringify(sinLugar));
});
