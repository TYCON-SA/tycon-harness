'use strict';
/*
 * platform-assigned-mine.test.js — lo asignado a la persona del token, en toda la plataforma (`assigned.list` con
 * `mine: true`), por la capa de plataforma. Es lo que lee la máquina de cada dev con su propio token.
 *
 * ClickUp ya lee lo de la persona del token; GitHub lee los issues asignados al usuario del token en todos los repos que
 * ve; Azure DevOps consulta con `@Me` a nivel de la organización; GitLab lee los issues asignados a la persona en todo el
 * servidor. Nunca se usa la lectura por repo como si fuera la de la persona. Ningún caso toca la red: GitHub es
 * lib/fake-gh.js, Azure es lib/fake-az.sh, ClickUp es lib/fake-clickup.js y GitLab es lib/fake-glab.js.
 *
 * T5 ClickUp_Mine_ComoHoy · T6 GitHub_Mine_TodosLosRepos · T7 GitHub_SinMine_PorRepoComoHoy · T8 Azure_Mine_Categorias ·
 * T9 Azure_Mine_ProyectoSinMedir · T10 Azure_SinMine_NoSoportado · 12.1-T11b Azure_Mine_ElAzDeLaMaquina ·
 * 12.1-T13 GitLab_Mine_TodoElServidor · 12.1-T16b Azure_RespetaLaHoraLimite
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const P = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
const { arrancarClickupFalso } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-clickup.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** Un árbol con el perfil que elige la plataforma de los pedidos de trabajo, una casa de prueba y el entorno. */
function mundo(plataforma, extra = {}) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify({ integrations: { platform: { workItems: plataforma } } }));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1 }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_TREE: tree, ...extra };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|CLICKUP_TOKEN|INTEGRATIONS_DIR)$/.test(k) && !(k in extra)) delete env[k];
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'ADO_ORG']) if (!(k in extra)) delete env[k];
  return { tree, home, env, pedir: (args, opts = {}) => P().run('assigned.list', args, { env, ...opts }) };
}

// ── ClickUp ──────────────────────────────────────────────────────────────────────────────────

test('T5 ClickUp_Mine_ComoHoy @story-8.343 @ac-4: con y sin mine, la misma respuesta (ya es la de la persona del token)', async (t) => {
  const TOKEN = ['pk', '7001', 'prueba'].join('_');
  const EQUIPO = '1234567';
  const LISTA = '900100000001';
  const ana = { id: 7001, username: 'Ana' };
  const tarea = (id) => ({ id, name: `tarea ${id}`, status: { status: 'Open', type: 'open' }, list: { id: LISTA }, tags: [], assignees: [ana], parent: null, url: `https://app.clickup.com/t/${id}`, time_estimate: null });
  const api = await arrancarClickupFalso({ token: TOKEN, st: { user: ana, equipo: EQUIPO, listas: { [LISTA]: { statuses: [{ status: 'Open', type: 'open' }] } }, tareas: { a1: tarea('a1'), a2: tarea('a2') } } });
  t.after(() => api.cerrar());
  const ints = tmp('plataformas-');
  fs.cpSync(path.join(ROOT, 'integrations', 'clickup'), path.join(ints, 'clickup'), { recursive: true });
  const m = mundo('clickup', { TYCON_INTEGRATIONS_DIR: ints, TYCON_CLICKUP_API_URL: api.base, TYCON_CLICKUP_TOKEN: TOKEN });
  const repo = tmp('historias-');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'work-items.yaml'), `org: "${EQUIPO}"\nlists:\n  story: "${LISTA}"\n`);
  const sin = await m.pedir({ repoDir: repo });
  const con = await m.pedir({ repoDir: repo, mine: true });
  assert.strictEqual(con.ok, true, JSON.stringify(con));
  const orden = (r) => [...r.value].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepStrictEqual(orden(con), orden(sin));
  assert.deepStrictEqual(orden(con).map((f) => f.id), ['a1', 'a2']);
});

// ── GitHub ───────────────────────────────────────────────────────────────────────────────────

function github(estado) {
  const dir = tmp('gh-');
  const state = path.join(dir, 'estado.json');
  const log = path.join(dir, 'llamadas.log');
  fs.writeFileSync(state, JSON.stringify(estado));
  const m = mundo('github', { TYCON_GH_CMD: path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js'), FAKE_GH_STATE: state, FAKE_GH_LOG: log });
  m.llamadas = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return m;
}
const issue = (number, assignees, extra = {}) => ({ number, state: 'open', title: `issue ${number}`, body: '', labels: [], assignees, user: 'otra', created_at: '2026-12-01T10:00:00Z', ...extra });

test('T6 GitHub_Mine_TodosLosRepos @story-8.343 @ac-5: los issues asignados al usuario del token en todos los repos, sin pedir un repo', async () => {
  const m = github({ user: 'Dev-A', issues: {
    'acme/uno': [issue(1, ['Dev-A']), issue(2, ['otra']), issue(3, ['Dev-A'], { state: 'closed' })],
    'acme/dos': [issue(7, ['Dev-A', 'otra'])],
  } });
  const r = await m.pedir({ mine: true });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const filas = [...r.value].sort((a, b) => a.proyecto.localeCompare(b.proyecto) || a.id - b.id);
  assert.deepStrictEqual(filas.map((f) => [f.proyecto, f.id, f.asignado]), [['acme/dos', 7, 'dev-a'], ['acme/uno', 1, 'dev-a']], 'una fila por issue, del usuario del token');
  for (const f of filas) assert.match(f.enlace, /^https:\/\/github\.com\/acme\//);
  const rutas = m.llamadas().map((l) => l.ruta);
  assert.ok(rutas.some((x) => /^issues\?.*filter=assigned/.test(x) && /state=open/.test(x)), `la lectura de toda la plataforma (${rutas.join(' | ')})`);
  assert.ok(!rutas.some((x) => /^repos\//.test(x)), 'no lee por repo');
});

test('T7 GitHub_SinMine_PorRepoComoHoy @story-8.343 @ac-5: sin mine sigue por repo, una fila por persona asignada', async () => {
  const m = github({ user: 'Dev-A', issues: { 'acme/uno': [issue(1, ['Dev-A', 'otra']), issue(2, [])] } });
  const r = await m.pedir({}, { repo: { platform: 'github', org: 'acme', repo: 'uno' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.map((f) => [f.id, f.asignado]).sort(), [[1, 'dev-a'], [1, 'otra']]);
  assert.ok(m.llamadas().every((l) => /^repos\/acme\/uno\/issues/.test(l.ruta)), 'como hoy: la lista del repo');
  const sinRepo = await m.pedir({});
  assert.strictEqual(sinRepo.ok, false, 'sin mine y sin repo no hay lectura');
});

// ── Azure DevOps ─────────────────────────────────────────────────────────────────────────────

function azure() {
  const dir = tmp('az-');
  const fix = path.join(dir, 'fixaz');
  fs.mkdirSync(fix);
  const doble = path.join(dir, 'az');
  fs.copyFileSync(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-az.sh'), doble);
  fs.chmodSync(doble, 0o755);
  require('./lib/fake-tool.js').windowsShim(doble); // en Windows Node no lanza un guion sin extensión: el doble lleva su .exe
  const m = mundo('azure-devops', { TYCON_ADO_CMD: doble, FIXAZ: fix, TYCON_ADO_ORG: 'https://dev.azure.com/prueba' });
  m.fix = fix;
  m.llamadas = () => { try { return fs.readFileSync(path.join(fix, 'llamadas.log'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
  return m;
}
const ESTANDAR = { New: 'Proposed', Active: 'InProgress', Resolved: 'Resolved', Done: 'Completed' };
const estados = (fix, proyecto, tipo, mapa) => fs.writeFileSync(path.join(fix, `estados-${proyecto}-${tipo}.json`), JSON.stringify({ value: Object.entries(mapa).map(([name, category]) => ({ name, category })) }));
const wi = (fix, id, campos) => fs.writeFileSync(path.join(fix, `wi-${id}.json`), JSON.stringify({ id, fields: { 'System.TeamProject': 'Proyecto X', 'System.Title': `pedido ${id}`, 'System.AssignedTo': { uniqueName: 'Dev.A@Acme.Example', displayName: 'NOMBRE-VISIBLE' }, ...campos } }));

test('T8 Azure_Mine_Categorias @story-8.343 @ac-6: WIQL de la organización con @Me; abierto por la categoría del estado de su tipo', async () => {
  const m = azure();
  fs.writeFileSync(path.join(m.fix, 'wiql-organizacion.json'), JSON.stringify({ workItems: [{ id: 11 }, { id: 12 }, { id: 13 }] }));
  wi(m.fix, 11, { 'System.WorkItemType': 'Task', 'System.State': 'Active' });
  wi(m.fix, 12, { 'System.WorkItemType': 'Task', 'System.State': 'Done' });
  wi(m.fix, 13, { 'System.WorkItemType': 'Task', 'System.State': 'Desplegado' });
  estados(m.fix, 'Proyecto X', 'Task', ESTANDAR);
  const r = await m.pedir({ mine: true });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.map((f) => f.id), [11], 'sólo el abierto; el de un estado que su tipo no declara no entra');
  assert.strictEqual(r.value[0].asignado, 'dev.a@acme.example');
  assert.ok(!JSON.stringify(r.value).includes('NOMBRE-VISIBLE'), 'nunca el nombre para mostrar');
  const wiql = m.llamadas().find((l) => l.startsWith('wiql\t'));
  assert.ok(wiql, 'consultó con WIQL');
  assert.match(wiql, /@Me/);
  assert.ok(!/project=/.test(wiql) && !/@project/.test(wiql), 'sin proyecto: es de toda la organización');
  assert.match(wiql, /--org/);
});

test('T9 Azure_Mine_ProyectoSinMedir @story-8.343 @ac-6: si las categorías de un tipo no vuelven, toda la respuesta es no_medido', async () => {
  const m = azure();
  fs.writeFileSync(path.join(m.fix, 'wiql-organizacion.json'), JSON.stringify({ workItems: [{ id: 21 }, { id: 22 }] }));
  wi(m.fix, 21, { 'System.WorkItemType': 'Task', 'System.State': 'Active' });
  wi(m.fix, 22, { 'System.WorkItemType': 'Bug', 'System.State': 'Active', 'System.TeamProject': 'Proyecto Y' });
  estados(m.fix, 'Proyecto X', 'Task', ESTANDAR);
  const r = await m.pedir({ mine: true });
  assert.strictEqual(r.ok, false, 'una lista sin un proyecto no es «lo tuyo»');
  assert.strictEqual(r.reason, 'no_medido');
  assert.ok(!('value' in r));
});

test('T10 Azure_SinMine_NoSoportado @story-8.343 @ac-6 @ac-7: Azure sin mine contesta no_soportado', async () => {
  const az = azure();
  const sin = await az.pedir({});
  assert.strictEqual(sin.ok, false);
  assert.strictEqual(sin.reason, 'no_soportado', 'la noche sigue con su propio código');
  const manifiesto = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'azure-devops', 'integration.json'), 'utf8'));
  assert.ok(manifiesto.operations.includes('assigned.list'), 'el manifiesto de Azure declara assigned.list');
});

// 🔴 Falla con: que en Windows se lance `az` directo (ahí es un az.cmd, que así no se encuentra), o con otros argumentos.
test('12.1-T11b Azure_Mine_ElAzDeLaMaquina @story-12.1 @ac-11: la lista lanza el az de la máquina como la lectura, también en Windows', async () => {
  // con Windows de mentira: por la consola, con cada argumento entre comillas; en las demás, directo
  const cp = require('child_process');
  const original = cp.spawnSync;
  const archivo = require.resolve(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'assigned.js'));
  const guardado = require.cache[archivo];
  const llamadas = [];
  try {
    cp.spawnSync = (file, args, opts) => { llamadas.push({ file, args, shell: Boolean(opts.shell) }); return { status: 0, stdout: '{}', stderr: '' }; };
    delete require.cache[archivo];
    const { azDe } = require(archivo);
    for (const plataforma of ['win32', 'linux']) assert.strictEqual(azDe({ env: {} }, 'https://dev.azure.com/prueba', plataforma)(['devops', 'invoke']).ok, true);
  } finally { cp.spawnSync = original; delete require.cache[archivo]; if (guardado) require.cache[archivo] = guardado; }
  const directo = ['devops', 'invoke', '--org', 'https://dev.azure.com/prueba', '-o', 'json'];
  assert.deepStrictEqual(llamadas, [{ file: 'az', args: directo.map((a) => `"${a}"`), shell: true }, { file: 'az', args: directo, shell: false }]);

  // y con el az que se encuentra por el PATH de esta plataforma: en Windows, un az.cmd
  const bin = tmp('az-del-path-');
  const recibido = path.join(bin, 'argumentos.jsonl');
  fs.writeFileSync(path.join(bin, 'doble.js'), `const fs = require('fs');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(recibido)}, JSON.stringify({ a, consulta: fs.readFileSync(a[a.indexOf('--in-file') + 1], 'utf8') }) + '\\n');
process.stdout.write('{"workItems":[]}');
`);
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'az.cmd'), `@"${process.execPath}" "%~dp0doble.js" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'az'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'doble.js')}" "$@"\n`, { mode: 0o755 });
  const m = mundo('azure-devops', { TYCON_ADO_ORG: 'https://dev.azure.com/prueba' });
  const PATH = Object.keys(m.env).find((k) => k.toUpperCase() === 'PATH');
  const env = { ...m.env, [PATH]: `${bin}${path.delimiter}${m.env[PATH]}` };
  delete env.TYCON_ADO_CMD;
  const r = await P().run('assigned.list', { mine: true }, { env });
  assert.deepStrictEqual(r, { ok: true, value: [] });
  const { a, consulta } = JSON.parse(fs.readFileSync(recibido, 'utf8').trim());
  assert.deepStrictEqual([a[a.indexOf('--org') + 1], a[a.indexOf('--resource') + 1]], ['https://dev.azure.com/prueba', 'wiql']);
  assert.match(consulta, /@Me/, 'la consulta llega entera, por archivo');
});

// 🔴 Falla con: una llamada a az que no mira la hora límite de quien llama: la oficina cortaría el proceso entero.
test('12.1-T16b Azure_RespetaLaHoraLimite @story-12.1 @ac-16: un az que no contesta se corta en lo que queda, y pasada la hora no se lo llama', async () => {
  const dir = tmp('az-lento-');
  const llamado = path.join(dir, 'llamado');
  const lento = path.join(dir, 'az.js');
  fs.writeFileSync(lento, `require('fs').appendFileSync(${JSON.stringify(llamado)}, 'x');setTimeout(() => {}, 60000);\n`);
  const m = mundo('azure-devops', { TYCON_ADO_ORG: 'https://dev.azure.com/prueba', TYCON_ADO_CMD: lento });
  // stable-data: la hora límite se cuenta desde ahora.
  // reloj: sólo arma esa hora; no afirma cuánto tardó. Que se cortó lo dice el motivo: sin el corte, el az de mentira
  // termina solo, bien y sin contestar nada, y el motivo sería otro
  const r = await m.pedir({ mine: true }, { deadlineMs: Date.now() + 1500 });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /tope/);
  fs.rmSync(llamado, { force: true });
  const tarde = await m.pedir({ mine: true }, { deadlineMs: 1 });
  assert.deepStrictEqual([tarde.reason, fs.existsSync(llamado)], ['no_medido', false], 'pasada la hora, ninguna llamada');
});

// ── GitLab ───────────────────────────────────────────────────────────────────────────────────

const FAKE_GLAB = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-glab.js');
/** GitLab con lo que declara team-repos.json (los servidores de sus repos) y el estado del servidor de mentira. */
function gitlab(estado, repos = []) {
  const gh = (repo) => ({ platform: 'github', org: 'acme', repo });
  const dir = tmp('glab-');
  const log = path.join(dir, 'llamadas.jsonl');
  fs.writeFileSync(path.join(dir, 'estado.json'), JSON.stringify(estado));
  const m = mundo('gitlab', { TYCON_GLAB_CMD: FAKE_GLAB, FAKE_GLAB_STATE: path.join(dir, 'estado.json'), FAKE_GLAB_LOG: log });
  fs.writeFileSync(path.join(m.tree, 'team-repos.json'), JSON.stringify({ version: 1, public: gh('arnes'), profile: gh('perfil'), operations: gh('operaciones'),
    ...(repos.length ? { merge_suites: { repos: repos.map((repo) => ({ repo: { platform: 'gitlab', ...repo }, rule: 'automatico' })) } } : {}) }));
  m.llamadas = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return m;
}

// 🔴 Falla con: `no_soportado`, un merge request por una tarjeta, una sola página, o elegir un servidor entre dos.
test('12.1-T13 GitLab_Mine_TodoElServidor @story-12.1 @ac-13: los issues abiertos de la persona en todo el servidor, con su proyecto', async () => {
  const varios = Array.from({ length: 105 }, (_, i) => ({ iid: i + 1, state: 'opened', title: `uno ${i + 1}`, assignees: ['Ana'] }));
  const estado = { user: 'Ana', users: { Ana: 7, beto: 8 }, issues: { 'Grupo/uno': varios, 'grupo/sub/dos': [
    { iid: 3, state: 'opened', title: 'De las dos', assignees: ['Ana', 'beto'] }, { iid: 4, state: 'closed', title: 'cerrada', assignees: ['Ana'] }, { iid: 5, state: 'opened', title: 'de otra', assignees: ['beto'] } ] },
  mrs: { 'grupo/sub/dos': [{ iid: 3, state: 'opened', title: 'un merge request', source_branch: 'x', target_branch: 'main', assignees: ['Ana'] }] } };
  const m = gitlab(estado);
  const r = await m.pedir({ mine: true });
  assert.strictEqual(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.strictEqual(r.value.length, 106, 'las dos páginas, sin la cerrada, la de otra persona ni el merge request');
  assert.deepStrictEqual(r.value.filter((f) => f.proyecto === 'grupo/sub/dos'), [
    { tipo: 'issue', id: 3, proyecto: 'grupo/sub/dos', host: 'gitlab.com', titulo: 'De las dos', estado: 'open', asignado: 'ana', enlace: 'https://gitlab.com/grupo/sub/dos/-/issues/3', etiquetas: [] }]);
  assert.ok(m.llamadas().every((l) => l.host === 'gitlab.com'), 'sin ninguno declarado, el servidor público');
  assert.ok(m.llamadas().some((l) => /^issues\?/.test(l.ruta) && /scope=assigned_to_me/.test(l.ruta) && /state=opened/.test(l.ruta)));
  assert.ok(!m.llamadas().some((l) => /merge_requests/.test(l.ruta)), 'no pide merge requests');
  // el servidor: el pedido, el único declarado, o ninguno si hay más de uno
  const propio = { host: 'gitlab.example.com', namespace: 'producto', repo: 'servicio' };
  const host = async (x, args = {}) => { const res = await x.pedir({ mine: true, ...args }); return [res.ok, [...new Set(x.llamadas().map((l) => l.host))], res]; };
  assert.deepStrictEqual((await host(gitlab(estado, [propio, { ...propio, repo: 'otro' }]))).slice(0, 2), [true, ['gitlab.example.com']], 'el único declarado');
  assert.deepStrictEqual((await host(gitlab(estado, [propio]), { host: 'gitlab.otra.example' })).slice(0, 2), [true, ['gitlab.otra.example']], 'el pedido');
  for (const otro of [{ ...propio, host: 'gitlab.otra.example' }, { namespace: 'grupo', repo: 'web' }]) {
    const [ok, hosts, res] = await host(gitlab(estado, [propio, otro]));
    assert.deepStrictEqual([ok, hosts, res.reason], [false, [], 'sin_plataforma'], 'con dos servidores no elige');
    assert.match(res.detail, /host/, 'y dice qué falta');
  }
  assert.strictEqual((await gitlab(estado).pedir({ mine: true, host: 'https://gitlab.example.com/x' })).reason, 'rechazado', 'un servidor con forma de dirección');
  // una página que no volvió, o no saber quién es la persona, nunca es una lista más corta
  for (const falla of [{ 'GET issues': { status: 500, page: 2 } }, { 'GET user': { status: 401, message: '401 Unauthorized' } }]) assert.strictEqual((await gitlab({ ...estado, fail: falla }).pedir({ mine: true })).ok, false);
});
